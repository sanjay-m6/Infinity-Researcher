use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::Utc;
use image::{ImageFormat, RgbImage};
use lopdf::Document;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tokio::sync::{oneshot, RwLock, Semaphore};
use tokio_util::sync::CancellationToken;
#[cfg(target_os = "windows")]
use tracing::debug;
use tracing::warn;
use uuid::Uuid;

use crate::database::Database;
use crate::domain::ai::{GenerateRequestInput, PageTextItem};
use crate::domain::ocr::{
    BatchOcrSummary, OcrBoundingBox, OcrCapabilities, OcrDocumentResult, OcrEngineMode,
    OcrJobSummary, OcrPageResult, OcrProgressEvent, OcrRenderRequestEvent, OcrRenderedPageInput,
    OcrTextLine,
};
use crate::errors::AppError;
use crate::repositories::{AiRepository, OcrRepository, PaperRepository};
use crate::services::pdf_render;
use crate::services::{AiProviderService, AiRagService};

const NATIVE_PAGE_MIN_NON_WS_CHARS: usize = 40;
const HYBRID_VISION_FALLBACK_MIN_CHARS: usize = 25;
const HYBRID_VISION_FALLBACK_MIN_CONF: f64 = 0.45;
const WEBVIEW_BRIDGE_BATCH_SIZE: usize = 4;
const WEBVIEW_BRIDGE_TIMEOUT_SECS: u64 = 90;

#[derive(Debug, Clone, Default)]
pub struct OcrRunOptions {
    pub paper_id: Option<String>,
    pub page_numbers: Option<Vec<i64>>,
    pub engine_mode_override: Option<String>,
    pub language_override: Option<String>,
    pub force_refresh: bool,
    pub index_rag: bool,
    pub pre_rendered_pages: Vec<OcrRenderedPageInput>,
}

/// Global Hybrid Tiered PDF OCR Service.
///
/// Orchestrates:
/// 1. SQLite `pdf_ocr_pages` hash-keyed deduplication & persistence cache
/// 2. Per-page hybrid triage (native `lopdf` digital text vs sparse scanned pages)
/// 3. Multi-source rasterization (Pdfium -> pdftoppm -> `lopdf` XObjects -> WebView `pdfjs-dist` bridge)
/// 4. Tier 1 Offline OS / Local CLI OCR (Windows WinRT `OcrEngine`, macOS Vision, Tesseract CLI)
/// 5. Tier 2 Privacy-Guarded Multimodal AI Vision Upgrade (`AiProviderService::generate_with_images`)
pub struct OcrService {
    active_jobs: Arc<RwLock<HashMap<String, CancellationToken>>>,
    render_waiters:
        Arc<RwLock<HashMap<String, oneshot::Sender<Result<Vec<OcrRenderedPageInput>, String>>>>>,
    pending_render_paths: Arc<RwLock<HashMap<String, PathBuf>>>,
    job_semaphore: Arc<Semaphore>,
}

impl Default for OcrService {
    fn default() -> Self {
        Self::new()
    }
}

impl OcrService {
    pub fn new() -> Self {
        Self {
            active_jobs: Arc::new(RwLock::new(HashMap::new())),
            render_waiters: Arc::new(RwLock::new(HashMap::new())),
            pending_render_paths: Arc::new(RwLock::new(HashMap::new())),
            job_semaphore: Arc::new(Semaphore::new(2)),
        }
    }

    pub async fn active_job_count(&self) -> usize {
        self.active_jobs.read().await.len()
    }

    pub async fn cancel_job(&self, job_id: &str) -> bool {
        let map = self.active_jobs.read().await;
        if let Some(token) = map.get(job_id) {
            token.cancel();
            true
        } else {
            false
        }
    }

    pub async fn cancel_all(&self) {
        let map = self.active_jobs.read().await;
        for token in map.values() {
            token.cancel();
        }
    }

    pub fn cancel_all_sync(&self) {
        if let Ok(map) = self.active_jobs.try_read() {
            for token in map.values() {
                token.cancel();
            }
        }
    }

    /// Resolves an active WebView `pdfjs-dist` canvas rasterization request.
    pub async fn submit_rendered_pages(
        &self,
        request_id: &str,
        pages: Vec<OcrRenderedPageInput>,
        error: Option<String>,
    ) -> Result<(), AppError> {
        {
            let mut paths = self.pending_render_paths.write().await;
            paths.remove(request_id);
        }
        let tx = {
            let mut waiters = self.render_waiters.write().await;
            waiters.remove(request_id)
        };
        let Some(sender) = tx else {
            return Err(AppError::Validation(format!(
                "No pending OCR render request matching id '{}'",
                request_id
            )));
        };
        if let Some(err_msg) = error.filter(|s| !s.trim().is_empty()) {
            let _ = sender.send(Err(err_msg));
        } else {
            let _ = sender.send(Ok(pages));
        }
        Ok(())
    }

    /// Reads raw PDF bytes strictly for an active WebView `ocr:render-pages-request` ID.
    pub async fn read_render_source_bytes(&self, request_id: &str) -> Result<Vec<u8>, AppError> {
        let path = {
            let paths = self.pending_render_paths.read().await;
            paths.get(request_id).cloned()
        }
        .ok_or_else(|| {
            AppError::Validation(format!(
                "No active OCR render source registered for '{}'",
                request_id
            ))
        })?;

        tokio::task::spawn_blocking(move || fs::read(&path))
            .await
            .map_err(|e| AppError::Internal(format!("PDF byte reader task failed: {e}")))?
            .map_err(|e| AppError::Storage(format!("Failed reading PDF bytes for OCR: {e}")))
    }

    /// Detects host OCR engines, language packs, rasterizers, and AI vision readiness.
    pub async fn get_capabilities(
        &self,
        db_opt: Option<&Database>,
        has_app_handle: bool,
    ) -> OcrCapabilities {
        let settings = db_opt
            .and_then(|db| db.lock().ok())
            .and_then(|conn| OcrRepository::load_settings(&conn).ok())
            .unwrap_or_default();

        let (winrt_langs, tesseract_path, tesseract_langs, pymupdf_ok) =
            tokio::task::spawn_blocking({
                let custom_tess = settings.tesseract_path.clone();
                move || {
                    let winrt = list_winrt_languages();
                    let tess_path = resolve_tesseract_binary(custom_tess.as_deref());
                    let tess_langs = tess_path
                        .as_deref()
                        .map(list_tesseract_languages)
                        .unwrap_or_default();
                    let pymupdf = probe_python_pymupdf();
                    (winrt, tess_path, tess_langs, pymupdf)
                }
            })
            .await
            .unwrap_or_default();

        let (vision_ready, vision_provider) = db_opt
            .and_then(|db| db.lock().ok())
            .map(|conn| {
                let providers = AiRepository::list_providers(&conn).unwrap_or_default();
                let found = providers.into_iter().find(|p| {
                    p.is_enabled
                        && matches!(
                            p.id.as_str(),
                            "in_app_local"
                                | "nvidia_nim"
                                | "openai"
                                | "gemini"
                                | "anthropic"
                                | "ollama"
                                | "openrouter"
                        )
                });
                match found {
                    Some(p) => (true, Some(p.display_name)),
                    None => (false, None),
                }
            })
            .unwrap_or((false, None));

        OcrCapabilities {
            os: std::env::consts::OS.to_string(),
            winrt_ocr_available: !winrt_langs.is_empty(),
            winrt_languages: winrt_langs,
            macos_vision_available: cfg!(target_os = "macos")
                && Path::new("/usr/bin/swift").exists(),
            tesseract_available: tesseract_path.is_some(),
            tesseract_path: tesseract_path.map(|p| p.to_string_lossy().to_string()),
            tesseract_languages: tesseract_langs,
            pdfium_available: pdf_render::is_pdfium_available(),
            pdftoppm_available: pdf_render::is_pdftoppm_available(),
            pymupdf_available: pymupdf_ok,
            webview_canvas_bridge_ready: has_app_handle,
            vision_ai_ready: vision_ready,
            vision_ai_provider: vision_provider,
        }
    }

    /// Reads cached OCR pages (plus native pages if PDF file exists) or executes OCR on demand.
    pub async fn run_ocr_on_file(
        &self,
        db: &Database,
        ai_service: &AiProviderService,
        app_handle: Option<&AppHandle>,
        file_path: &Path,
        opts: OcrRunOptions,
    ) -> Result<OcrDocumentResult, AppError> {
        if !file_path.exists() || !file_path.is_file() {
            return Err(AppError::Validation(format!(
                "PDF file does not exist: {}",
                file_path.display()
            )));
        }

        let settings = {
            let conn = db.lock()?;
            OcrRepository::load_settings(&conn)?
        };
        if !settings.enabled {
            return Err(AppError::Validation(
                "Global PDF OCR is disabled in Settings.".to_string(),
            ));
        }

        let mode = opts
            .engine_mode_override
            .as_deref()
            .map(OcrEngineMode::from_str_lossy)
            .unwrap_or_else(|| OcrEngineMode::from_str_lossy(&settings.engine_mode));
        let language = opts
            .language_override
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&settings.language)
            .to_string();

        let (file_hash, total_pages, native_map) = tokio::task::spawn_blocking({
            let path_owned = file_path.to_path_buf();
            move || inspect_pdf_pages(&path_owned)
        })
        .await
        .map_err(|e| AppError::Internal(format!("PDF inspection worker failed: {e}")))??;

        if let Some(ref pid) = opts.paper_id {
            if let Ok(conn) = db.lock() {
                let _ = OcrRepository::link_hash_pages_to_paper(&conn, &file_hash, pid);
            }
        }

        let cached_map: HashMap<i64, OcrPageResult> = if opts.force_refresh {
            HashMap::new()
        } else {
            let conn = db.lock()?;
            OcrRepository::get_cached_pages_by_hash(&conn, &file_hash)?
                .into_iter()
                .map(|p| (p.page_number, p))
                .collect()
        };

        // Decide which pages need OCR vs already covered by native digital text or cache
        let target_page_set: Vec<i64> = if let Some(ref explicit) = opts.page_numbers {
            let mut list: Vec<i64> = explicit
                .iter()
                .copied()
                .filter(|&p| p >= 1 && p <= total_pages)
                .collect();
            list.sort_unstable();
            list.dedup();
            list
        } else {
            (1..=total_pages).collect()
        };

        let mut final_pages: HashMap<i64, OcrPageResult> = HashMap::new();
        let mut pages_to_ocr: Vec<i64> = Vec::new();
        let mut native_pages_count = 0i64;
        let mut cached_pages_count = 0i64;

        for &p in &target_page_set {
            let native_text = native_map.get(&p).cloned().unwrap_or_default();
            let non_ws = native_text.chars().filter(|c| !c.is_whitespace()).count();
            if non_ws >= NATIVE_PAGE_MIN_NON_WS_CHARS {
                native_pages_count += 1;
                final_pages.insert(
                    p,
                    OcrPageResult {
                        page_number: p,
                        text: native_text,
                        word_count: 0,
                        char_count: non_ws as i64,
                        confidence: Some(1.0),
                        ocr_engine: "native_pdf".to_string(),
                        language_tag: language.clone(),
                        lines: Vec::new(),
                        image_width: None,
                        image_height: None,
                        from_cache: false,
                    },
                );
            } else if let Some(cached) = cached_map.get(&p) {
                cached_pages_count += 1;
                final_pages.insert(p, cached.clone());
            } else {
                pages_to_ocr.push(p);
            }
        }

        // Respect max_pages cap unless caller explicitly specified target pages
        let mut warnings = Vec::new();
        if opts.page_numbers.is_none() && pages_to_ocr.len() > settings.max_pages as usize {
            warnings.push(format!(
                "OCR capped to first {} of {} scanned pages (adjustable in Global OCR Settings).",
                settings.max_pages,
                pages_to_ocr.len()
            ));
            pages_to_ocr.truncate(settings.max_pages as usize);
        }

        let job_id = Uuid::new_v4().to_string();
        let file_name = file_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("document.pdf")
            .to_string();

        // Fast return if everything needed was native digital text or already cached
        if pages_to_ocr.is_empty() {
            let result = self.finalize_document_result(
                db,
                &job_id,
                opts.paper_id.as_deref(),
                &file_hash,
                file_path,
                total_pages,
                native_pages_count,
                cached_pages_count,
                0,
                &final_pages,
                warnings,
                false,
                opts.index_rag,
            )?;
            return Ok(result);
        }

        let _permit = self
            .job_semaphore
            .acquire()
            .await
            .map_err(|_| AppError::Internal("OCR concurrency semaphore closed".into()))?;

        let cancel_token = CancellationToken::new();
        {
            let mut guard = self.active_jobs.write().await;
            guard.insert(job_id.clone(), cancel_token.clone());
        }

        let now = Utc::now().to_rfc3339();
        let mut job_row = OcrJobSummary {
            id: job_id.clone(),
            paper_id: opts.paper_id.clone(),
            file_hash: Some(file_hash.clone()),
            file_path: file_path.to_string_lossy().to_string(),
            file_name: file_name.clone(),
            status: "running".to_string(),
            engine_mode: mode.as_str().to_string(),
            engine_used: None,
            language_tag: language.clone(),
            total_pages: pages_to_ocr.len() as i64,
            completed_pages: 0,
            failed_pages: 0,
            avg_confidence: None,
            error_message: None,
            started_at: Some(now.clone()),
            completed_at: None,
            created_at: now.clone(),
            updated_at: now,
        };
        if let Ok(conn) = db.lock() {
            let _ = OcrRepository::create_job(&conn, &job_row);
        }

        emit_ocr_event(
            app_handle,
            "ocr:job_started",
            OcrProgressEvent {
                job_id: job_id.clone(),
                paper_id: opts.paper_id.clone(),
                file_name: file_name.clone(),
                status: "running".to_string(),
                current_page: pages_to_ocr[0],
                total_pages: pages_to_ocr.len() as i64,
                completed_pages: 0,
                engine_used: None,
                confidence: None,
                message: Some(format!(
                    "Preparing OCR for {} page(s)...",
                    pages_to_ocr.len()
                )),
            },
        );

        let mut pre_map: HashMap<i64, RgbImage> = HashMap::new();
        for item in opts.pre_rendered_pages {
            if let Ok(img) = decode_base64_image(&item.image_base64) {
                pre_map.insert(item.page_number, img);
            }
        }

        let mut remaining_to_render: Vec<u32> = pages_to_ocr
            .iter()
            .filter(|p| !pre_map.contains_key(p))
            .filter_map(|&p| u32::try_from(p).ok())
            .collect();

        // Multi-source rasterization for un-rendered scanned pages
        let scale = (settings.render_dpi as f32 / 72.0).clamp(1.25, 4.2);
        if !remaining_to_render.is_empty() && !cancel_token.is_cancelled() {
            if let Ok(native_imgs) = pdf_render::render_specific_pages(
                file_path,
                &remaining_to_render,
                scale,
                None,
                &cancel_token,
            )
            .await
            {
                for (p, img) in native_imgs {
                    pre_map.insert(i64::from(p), img);
                }
            }
            remaining_to_render.retain(|p| !pre_map.contains_key(&i64::from(*p)));
        }

        // WebView `pdfjs-dist` canvas bridge fallback for remaining pages
        if !remaining_to_render.is_empty() && !cancel_token.is_cancelled() {
            if let Some(app) = app_handle {
                for chunk in remaining_to_render.chunks(WEBVIEW_BRIDGE_BATCH_SIZE) {
                    if cancel_token.is_cancelled() {
                        break;
                    }
                    let req_pages: Vec<i64> = chunk.iter().copied().map(i64::from).collect();
                    match self
                        .request_webview_rasterization(
                            app,
                            &job_id,
                            file_path,
                            req_pages,
                            settings.render_dpi,
                            &cancel_token,
                        )
                        .await
                    {
                        Ok(rendered) => {
                            for item in rendered {
                                if let Ok(img) = decode_base64_image(&item.image_base64) {
                                    pre_map.insert(item.page_number, img);
                                }
                            }
                        }
                        Err(bridge_err) => {
                            warn!(error = %bridge_err, "WebView OCR canvas bridge batch failed");
                            warnings.push(format!(
                                "Canvas page rendering fallback warning: {}",
                                bridge_err
                            ));
                        }
                    }
                }
            } else {
                warnings.push(
                    "Headless environment without Pdfium/pdftoppm or active WebView bridge; skipped complex vector page rasterization."
                        .to_string(),
                );
            }
        }

        // Execute Tier 1 / Tier 2 OCR page-by-page
        let mut completed_ocr = 0i64;
        let mut failed_ocr = 0i64;
        let mut engines_used: HashSet<String> = HashSet::new();
        let mut conf_sum = 0.0f64;
        let mut conf_cnt = 0usize;

        for &page_num in &pages_to_ocr {
            if cancel_token.is_cancelled() {
                break;
            }

            let Some(rgb_img) = pre_map.remove(&page_num) else {
                failed_ocr += 1;
                continue;
            };

            let tess_override = settings.tesseract_path.clone();
            let lang_clone = language.clone();
            let paper_id_opt = opts.paper_id.clone();

            let page_res = match mode {
                OcrEngineMode::OfflineOnly => {
                    run_tier1_offline_ocr(&rgb_img, page_num, &lang_clone, tess_override.as_deref())
                        .await
                }
                OcrEngineMode::VisionAi => {
                    match run_tier2_vision_ocr(
                        db,
                        ai_service,
                        paper_id_opt.as_deref(),
                        &rgb_img,
                        page_num,
                        &lang_clone,
                    )
                    .await
                    {
                        Ok(res) => Ok(res),
                        Err(vis_err) => {
                            warnings.push(format!(
                                "Page {} AI Vision OCR unavailable ({}); used offline OCR.",
                                page_num, vis_err
                            ));
                            run_tier1_offline_ocr(
                                &rgb_img,
                                page_num,
                                &lang_clone,
                                tess_override.as_deref(),
                            )
                            .await
                        }
                    }
                }
                OcrEngineMode::HybridAuto => {
                    let tier1 = run_tier1_offline_ocr(
                        &rgb_img,
                        page_num,
                        &lang_clone,
                        tess_override.as_deref(),
                    )
                    .await;
                    match tier1 {
                        Ok(mut t1) => {
                            let low_conf = t1
                                .confidence
                                .is_some_and(|c| c < HYBRID_VISION_FALLBACK_MIN_CONF);
                            let too_sparse =
                                t1.char_count < HYBRID_VISION_FALLBACK_MIN_CHARS as i64;
                            if (low_conf || too_sparse) && !cancel_token.is_cancelled() {
                                if let Ok(v2) = run_tier2_vision_ocr(
                                    db,
                                    ai_service,
                                    paper_id_opt.as_deref(),
                                    &rgb_img,
                                    page_num,
                                    &lang_clone,
                                )
                                .await
                                {
                                    if v2.char_count > t1.char_count {
                                        t1 = v2;
                                    }
                                }
                            }
                            Ok(t1)
                        }
                        Err(t1_err) => {
                            match run_tier2_vision_ocr(
                                db,
                                ai_service,
                                paper_id_opt.as_deref(),
                                &rgb_img,
                                page_num,
                                &lang_clone,
                            )
                            .await
                            {
                                Ok(v2) => Ok(v2),
                                Err(_) => Err(t1_err),
                            }
                        }
                    }
                }
            };

            match page_res {
                Ok(page_ocr) => {
                    engines_used.insert(page_ocr.ocr_engine.clone());
                    if let Some(c) = page_ocr.confidence {
                        conf_sum += c;
                        conf_cnt += 1;
                    }
                    if let Ok(conn) = db.lock() {
                        let _ = OcrRepository::upsert_page(
                            &conn,
                            &file_hash,
                            opts.paper_id.as_deref(),
                            &page_ocr,
                        );
                    }
                    completed_ocr += 1;
                    job_row.completed_pages = completed_ocr;
                    job_row.engine_used = Some(page_ocr.ocr_engine.clone());
                    job_row.updated_at = Utc::now().to_rfc3339();
                    if let Ok(conn) = db.lock() {
                        let _ = OcrRepository::update_job(&conn, &job_row);
                    }

                    emit_ocr_event(
                        app_handle,
                        "ocr:job_progress",
                        OcrProgressEvent {
                            job_id: job_id.clone(),
                            paper_id: opts.paper_id.clone(),
                            file_name: file_name.clone(),
                            status: "running".to_string(),
                            current_page: page_num,
                            total_pages: pages_to_ocr.len() as i64,
                            completed_pages: completed_ocr,
                            engine_used: Some(page_ocr.ocr_engine.clone()),
                            confidence: page_ocr.confidence,
                            message: Some(format!(
                                "OCR page {} ({} words)",
                                page_num, page_ocr.word_count
                            )),
                        },
                    );

                    final_pages.insert(page_num, page_ocr);
                }
                Err(err_msg) => {
                    failed_ocr += 1;
                    warnings.push(format!("Page {} OCR failed: {}", page_num, err_msg));
                }
            }
        }

        {
            let mut guard = self.active_jobs.write().await;
            guard.remove(&job_id);
        }

        let cancelled = cancel_token.is_cancelled();
        let avg_conf = (conf_cnt > 0).then(|| conf_sum / conf_cnt as f64);
        let engine_summary = if engines_used.is_empty() {
            mode.as_str().to_string()
        } else {
            let mut list: Vec<String> = engines_used.into_iter().collect();
            list.sort();
            list.join("+")
        };

        job_row.status = if cancelled {
            "cancelled".to_string()
        } else if completed_ocr == 0 && failed_ocr > 0 {
            "failed".to_string()
        } else if failed_ocr > 0 {
            "completed_with_warnings".to_string()
        } else {
            "completed".to_string()
        };
        job_row.engine_used = Some(engine_summary);
        job_row.failed_pages = failed_ocr;
        job_row.avg_confidence = avg_conf;
        job_row.completed_at = Some(Utc::now().to_rfc3339());
        job_row.updated_at = Utc::now().to_rfc3339();
        if let Ok(conn) = db.lock() {
            let _ = OcrRepository::update_job(&conn, &job_row);
        }

        let result = self.finalize_document_result(
            db,
            &job_id,
            opts.paper_id.as_deref(),
            &file_hash,
            file_path,
            total_pages,
            native_pages_count,
            cached_pages_count,
            failed_ocr,
            &final_pages,
            warnings,
            cancelled,
            opts.index_rag,
        )?;

        let event_name = if cancelled {
            "ocr:job_cancelled"
        } else if result.ocr_pages_count == 0 && failed_ocr > 0 {
            "ocr:job_failed"
        } else {
            "ocr:job_completed"
        };
        emit_ocr_event(
            app_handle,
            event_name,
            OcrProgressEvent {
                job_id: job_id.clone(),
                paper_id: opts.paper_id.clone(),
                file_name,
                status: job_row.status.clone(),
                current_page: result.total_pages,
                total_pages: pages_to_ocr.len() as i64,
                completed_pages: completed_ocr,
                engine_used: Some(result.engine_used.clone()),
                confidence: result.avg_confidence,
                message: if cancelled {
                    Some("OCR cancelled by user.".to_string())
                } else {
                    Some(format!(
                        "OCR complete: {} page(s) processed.",
                        result.ocr_pages_count
                    ))
                },
            },
        );

        Ok(result)
    }

    /// Runs OCR directly on rasterized page buffers submitted by `EmbeddedPdfViewer` or callers.
    pub async fn run_ocr_on_rendered_pages(
        &self,
        db: &Database,
        ai_service: &AiProviderService,
        app_handle: Option<&AppHandle>,
        paper_id: Option<&str>,
        file_hash: &str,
        pages: Vec<OcrRenderedPageInput>,
        engine_mode_override: Option<&str>,
        language_override: Option<&str>,
        index_rag: bool,
    ) -> Result<OcrDocumentResult, AppError> {
        let settings = {
            let conn = db.lock()?;
            OcrRepository::load_settings(&conn)?
        };
        let mode = engine_mode_override
            .map(OcrEngineMode::from_str_lossy)
            .unwrap_or_else(|| OcrEngineMode::from_str_lossy(&settings.engine_mode));
        let language = language_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&settings.language)
            .to_string();

        let effective_hash = if file_hash.trim().is_empty() {
            paper_id
                .map(|p| format!("paper:{p}"))
                .unwrap_or_else(|| format!("transient:{}", Uuid::new_v4()))
        } else {
            file_hash.trim().to_string()
        };

        let mut results_map: HashMap<i64, OcrPageResult> = HashMap::new();
        let mut warnings = Vec::new();
        let mut failed = 0i64;
        let job_id = Uuid::new_v4().to_string();
        let total = pages.len() as i64;

        for (idx, item) in pages.into_iter().enumerate() {
            let img = match decode_base64_image(&item.image_base64) {
                Ok(img) => img,
                Err(e) => {
                    failed += 1;
                    warnings.push(format!(
                        "Page {} invalid image payload: {e}",
                        item.page_number
                    ));
                    continue;
                }
            };

            let res = match mode {
                OcrEngineMode::OfflineOnly => {
                    run_tier1_offline_ocr(
                        &img,
                        item.page_number,
                        &language,
                        settings.tesseract_path.as_deref(),
                    )
                    .await
                }
                OcrEngineMode::VisionAi => {
                    match run_tier2_vision_ocr(
                        db,
                        ai_service,
                        paper_id,
                        &img,
                        item.page_number,
                        &language,
                    )
                    .await
                    {
                        Ok(r) => Ok(r),
                        Err(vis_err) => {
                            warnings.push(format!(
                                "Page {} Vision AI unavailable ({}); fell back to offline OCR.",
                                item.page_number, vis_err
                            ));
                            run_tier1_offline_ocr(
                                &img,
                                item.page_number,
                                &language,
                                settings.tesseract_path.as_deref(),
                            )
                            .await
                        }
                    }
                }
                OcrEngineMode::HybridAuto => {
                    match run_tier1_offline_ocr(
                        &img,
                        item.page_number,
                        &language,
                        settings.tesseract_path.as_deref(),
                    )
                    .await
                    {
                        Ok(mut t1) => {
                            let low_conf = t1
                                .confidence
                                .is_some_and(|c| c < HYBRID_VISION_FALLBACK_MIN_CONF);
                            let too_sparse =
                                t1.char_count < HYBRID_VISION_FALLBACK_MIN_CHARS as i64;
                            if low_conf || too_sparse {
                                if let Ok(v2) = run_tier2_vision_ocr(
                                    db,
                                    ai_service,
                                    paper_id,
                                    &img,
                                    item.page_number,
                                    &language,
                                )
                                .await
                                {
                                    if v2.char_count > t1.char_count {
                                        t1 = v2;
                                    }
                                }
                            }
                            Ok(t1)
                        }
                        Err(e) => run_tier2_vision_ocr(
                            db,
                            ai_service,
                            paper_id,
                            &img,
                            item.page_number,
                            &language,
                        )
                        .await
                        .map_err(|_| e),
                    }
                }
            };

            match res {
                Ok(page_ocr) => {
                    if let Ok(conn) = db.lock() {
                        let _ =
                            OcrRepository::upsert_page(&conn, &effective_hash, paper_id, &page_ocr);
                    }
                    emit_ocr_event(
                        app_handle,
                        "ocr:job_progress",
                        OcrProgressEvent {
                            job_id: job_id.clone(),
                            paper_id: paper_id.map(str::to_string),
                            file_name: paper_id.unwrap_or("Document Viewer").to_string(),
                            status: "running".to_string(),
                            current_page: item.page_number,
                            total_pages: total,
                            completed_pages: (idx + 1) as i64,
                            engine_used: Some(page_ocr.ocr_engine.clone()),
                            confidence: page_ocr.confidence,
                            message: Some(format!("OCR page {} ready", item.page_number)),
                        },
                    );
                    results_map.insert(item.page_number, page_ocr);
                }
                Err(e) => {
                    failed += 1;
                    warnings.push(format!("Page {} OCR failed: {}", item.page_number, e));
                }
            }
        }

        self.finalize_document_result(
            db,
            &job_id,
            paper_id,
            &effective_hash,
            Path::new(""),
            total,
            0,
            0,
            failed,
            &results_map,
            warnings,
            false,
            index_rag,
        )
    }

    /// Scans library papers needing OCR and runs hybrid OCR across their local PDFs.
    pub async fn run_batch_library_ocr(
        &self,
        db: &Database,
        ai_service: &AiProviderService,
        app_handle: Option<&AppHandle>,
        paper_ids: Option<Vec<String>>,
        engine_mode_override: Option<String>,
    ) -> Result<BatchOcrSummary, AppError> {
        let targets: Vec<(String, PathBuf)> = {
            let conn = db.lock()?;
            if let Some(ids) = paper_ids.filter(|v| !v.is_empty()) {
                let mut rows = Vec::new();
                for pid in ids {
                    if let Ok(Some(p)) = PaperRepository::get_by_id(&conn, &pid) {
                        if let Some(path_str) = p.local_pdf_path.filter(|s| !s.trim().is_empty()) {
                            let pb = PathBuf::from(path_str);
                            if pb.is_file() {
                                rows.push((p.id, pb));
                            }
                        }
                    }
                }
                rows
            } else {
                OcrRepository::list_papers_needing_ocr(&conn, 100)?
                    .into_iter()
                    .filter_map(|c| {
                        let pb = PathBuf::from(&c.local_pdf_path);
                        pb.is_file().then_some((c.paper_id, pb))
                    })
                    .collect()
            }
        };

        let mut summary = BatchOcrSummary {
            total_targeted: targets.len(),
            ..Default::default()
        };

        for (paper_id, pdf_path) in targets {
            let opts = OcrRunOptions {
                paper_id: Some(paper_id.clone()),
                engine_mode_override: engine_mode_override.clone(),
                index_rag: true,
                ..Default::default()
            };
            match self
                .run_ocr_on_file(db, ai_service, app_handle, &pdf_path, opts)
                .await
            {
                Ok(doc_res) => {
                    if doc_res.ocr_pages_count == 0
                        && doc_res.cached_pages_count == 0
                        && doc_res.native_pages_count > 0
                    {
                        summary.skipped_already_indexed += 1;
                    } else {
                        summary.succeeded += 1;
                        summary.total_pages_ocrd += doc_res.ocr_pages_count;
                    }
                    summary.results.push(doc_res);
                }
                Err(e) => {
                    summary.failed += 1;
                    summary.warnings.push(format!("Paper {}: {}", paper_id, e));
                }
            }
        }

        Ok(summary)
    }

    #[allow(clippy::too_many_arguments)]
    fn finalize_document_result(
        &self,
        db: &Database,
        job_id: &str,
        paper_id: Option<&str>,
        file_hash: &str,
        file_path: &Path,
        total_pages: i64,
        native_pages_count: i64,
        cached_pages_count: i64,
        failed_pages_count: i64,
        pages_map: &HashMap<i64, OcrPageResult>,
        warnings: Vec<String>,
        cancelled: bool,
        index_rag: bool,
    ) -> Result<OcrDocumentResult, AppError> {
        let mut sorted: Vec<OcrPageResult> = pages_map.values().cloned().collect();
        sorted.sort_by_key(|p| p.page_number);

        let mut ocr_pages_count = 0i64;
        let mut engines = HashSet::new();
        let mut conf_sum = 0.0;
        let mut conf_cnt = 0usize;
        let mut text_blocks = Vec::with_capacity(sorted.len());

        for p in &sorted {
            if p.ocr_engine != "native_pdf" {
                ocr_pages_count += 1;
                engines.insert(p.ocr_engine.clone());
                if let Some(c) = p.confidence {
                    conf_sum += c;
                    conf_cnt += 1;
                }
            }
            if !p.text.trim().is_empty() {
                text_blocks.push(p.text.trim().to_string());
            }
        }

        let mut rag_chunks_indexed = 0usize;
        if index_rag {
            if let Some(pid) = paper_id {
                let page_items: Vec<PageTextItem> = sorted
                    .iter()
                    .filter(|p| !p.text.trim().is_empty())
                    .map(|p| PageTextItem {
                        page_number: p.page_number,
                        text: p.text.clone(),
                        section_heading: p
                            .text
                            .lines()
                            .next()
                            .map(str::trim)
                            .filter(|l| l.len() > 3 && l.len() < 80)
                            .map(str::to_string),
                    })
                    .collect();

                if !page_items.is_empty() {
                    let (title_opt, doi_opt) = db
                        .lock()
                        .ok()
                        .and_then(|conn| PaperRepository::get_by_id(&conn, pid).ok().flatten())
                        .map(|p| (Some(p.title), p.canonical_doi))
                        .unwrap_or((None, None));

                    if let Ok(chunks) = AiRagService::index_paper_pages(
                        db,
                        pid,
                        &page_items,
                        title_opt.as_deref(),
                        doi_opt.as_deref(),
                    ) {
                        rag_chunks_indexed = chunks;
                    }
                }
            }
        }

        let engine_used = if engines.is_empty() {
            if native_pages_count > 0 {
                "native_pdf".to_string()
            } else {
                "none".to_string()
            }
        } else {
            let mut list: Vec<String> = engines.into_iter().collect();
            list.sort();
            list.join("+")
        };

        Ok(OcrDocumentResult {
            job_id: job_id.to_string(),
            paper_id: paper_id.map(str::to_string),
            file_hash: file_hash.to_string(),
            file_path: file_path.to_string_lossy().to_string(),
            total_pages,
            native_pages_count,
            ocr_pages_count,
            cached_pages_count,
            failed_pages_count,
            engine_used,
            avg_confidence: (conf_cnt > 0).then(|| conf_sum / conf_cnt as f64),
            full_text: text_blocks.join("\n\n"),
            pages: sorted,
            rag_chunks_indexed,
            warnings,
            cancelled,
        })
    }

    async fn request_webview_rasterization(
        &self,
        app: &AppHandle,
        job_id: &str,
        file_path: &Path,
        page_numbers: Vec<i64>,
        dpi: u32,
        cancel: &CancellationToken,
    ) -> Result<Vec<OcrRenderedPageInput>, String> {
        let request_id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        {
            let mut waiters = self.render_waiters.write().await;
            waiters.insert(request_id.clone(), tx);
        }
        {
            let mut paths = self.pending_render_paths.write().await;
            paths.insert(request_id.clone(), file_path.to_path_buf());
        }

        let payload = OcrRenderRequestEvent {
            request_id: request_id.clone(),
            job_id: job_id.to_string(),
            file_path: file_path.to_string_lossy().to_string(),
            page_numbers,
            dpi,
        };

        if let Err(e) = app.emit("ocr:render-pages-request", payload) {
            self.render_waiters.write().await.remove(&request_id);
            self.pending_render_paths.write().await.remove(&request_id);
            return Err(format!("Failed emitting WebView render request: {e}"));
        }

        let res = tokio::select! {
            _ = cancel.cancelled() => {
                self.render_waiters.write().await.remove(&request_id);
                Err("OCR cancelled while awaiting page rendering".to_string())
            }
            _ = tokio::time::sleep(Duration::from_secs(WEBVIEW_BRIDGE_TIMEOUT_SECS)) => {
                self.render_waiters.write().await.remove(&request_id);
                Err("Timed out awaiting built-in PDF canvas rendering".to_string())
            }
            res = rx => {
                match res {
                    Ok(inner) => inner,
                    Err(_) => Err("WebView render response channel closed".to_string()),
                }
            }
        };
        self.pending_render_paths.write().await.remove(&request_id);
        res
    }

    /// Renders target PDF pages at high DPI (preferring `pdfjs-dist` WebView canvas bridge with
    /// exact text layout coordinates when `app_handle` is active, or Pdfium / pdftoppm / lopdf +
    /// offline OCR lines otherwise) so visual asset cropping gets pixel-accurate page images & anchors.
    pub async fn render_pages_with_layout(
        &self,
        app_handle: Option<&AppHandle>,
        file_path: &Path,
        page_numbers: &[u32],
        dpi: u32,
    ) -> HashMap<i64, (RgbImage, Vec<OcrTextLine>)> {
        let mut results: HashMap<i64, (RgbImage, Vec<OcrTextLine>)> = HashMap::new();
        if page_numbers.is_empty() || !file_path.is_file() {
            return results;
        }

        let mut unique_pages = page_numbers.to_vec();
        unique_pages.sort_unstable();
        unique_pages.dedup();

        let cancel = CancellationToken::new();
        let req_dpi = dpi.clamp(120, 300);
        let scale = (req_dpi as f32 / 72.0).clamp(1.5, 4.0);

        if let Some(app) = app_handle {
            for chunk in unique_pages.chunks(WEBVIEW_BRIDGE_BATCH_SIZE) {
                let req_pages: Vec<i64> = chunk.iter().copied().map(i64::from).collect();
                if let Ok(rendered) = self
                    .request_webview_rasterization(
                        app,
                        &format!("visual_{}", Uuid::new_v4()),
                        file_path,
                        req_pages,
                        req_dpi,
                        &cancel,
                    )
                    .await
                {
                    for item in rendered {
                        if let Ok(img) = decode_base64_image(&item.image_base64) {
                            results.insert(item.page_number, (img, item.lines));
                        }
                    }
                }
            }
        }

        let missing: Vec<u32> = unique_pages
            .iter()
            .copied()
            .filter(|p| !results.contains_key(&i64::from(*p)))
            .collect();

        if !missing.is_empty() {
            if let Ok(native_imgs) =
                pdf_render::render_specific_pages(file_path, &missing, scale, None, &cancel).await
            {
                for (p, img) in native_imgs {
                    results.insert(i64::from(p), (img, Vec::new()));
                }
            }
        }

        // Populate missing line bounding boxes on scanned or native-rendered pages via offline OCR
        let pages_needing_lines: Vec<i64> = results
            .iter()
            .filter(|(_, (_, lines))| lines.is_empty())
            .map(|(&p, _)| p)
            .collect();

        for page_num in pages_needing_lines {
            if let Some((img, lines)) = results.get_mut(&page_num) {
                if let Ok(ocr_page) = run_tier1_offline_ocr(img, page_num, "en-US", None).await {
                    *lines = ocr_page.lines;
                }
            }
        }

        results
    }
}

fn emit_ocr_event<S: Serialize + Clone>(app: Option<&AppHandle>, name: &str, payload: S) {
    if let Some(handle) = app {
        let _ = handle.emit(name, payload);
    }
}

/// Inspects a PDF file using `lopdf` and computes SHA-256 hash + per-page native text map.
pub fn inspect_pdf_pages(path: &Path) -> Result<(String, i64, HashMap<i64, String>), AppError> {
    let mut f = fs::File::open(path)
        .map_err(|e| AppError::Storage(format!("Cannot open PDF file for OCR: {e}")))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = f
            .read(&mut buf)
            .map_err(|e| AppError::Storage(format!("Failed reading PDF bytes: {e}")))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let file_hash = format!("{:x}", hasher.finalize());

    let doc = Document::load(path)
        .map_err(|e| AppError::Validation(format!("Failed parsing PDF for OCR: {e}")))?;
    if doc.is_encrypted() {
        return Err(AppError::Validation(
            "Encrypted/password-protected PDFs cannot be OCR'd automatically.".to_string(),
        ));
    }

    let pages_map = doc.get_pages();
    let total_pages = pages_map.len() as i64;
    let mut native_pages = HashMap::new();
    for page_num in 1..=total_pages as u32 {
        let text = doc.extract_text(&[page_num]).unwrap_or_default();
        native_pages.insert(i64::from(page_num), text);
    }

    Ok((file_hash, total_pages, native_pages))
}

fn decode_base64_image(raw_b64: &str) -> Result<RgbImage, String> {
    let payload = raw_b64
        .split_once(',')
        .map(|(_, rest)| rest)
        .unwrap_or(raw_b64)
        .trim();
    let bytes = STANDARD
        .decode(payload)
        .map_err(|e| format!("base64 decode error: {e}"))?;
    let dyn_img =
        image::load_from_memory(&bytes).map_err(|e| format!("image decode error: {e}"))?;
    Ok(dyn_img.into_rgb8())
}

// -----------------------------------------------------------------------------
// Tier 1 Offline OCR Engines (Windows WinRT, macOS Vision, Tesseract CLI)
// -----------------------------------------------------------------------------

async fn run_tier1_offline_ocr(
    img: &RgbImage,
    page_number: i64,
    language: &str,
    tesseract_override: Option<&str>,
) -> Result<OcrPageResult, String> {
    #[cfg(target_os = "windows")]
    {
        let img_clone = img.clone();
        let lang_clone = language.to_string();
        let winrt_res = tokio::task::spawn_blocking(move || {
            recognize_image_winrt(&img_clone, page_number, &lang_clone)
        })
        .await
        .map_err(|e| format!("WinRT OCR task panicked: {e}"))?;
        if let Ok(ok_res) = winrt_res {
            return Ok(ok_res);
        } else if let Err(ref werr) = winrt_res {
            debug!(page = page_number, error = %werr, "WinRT OCR unavailable, trying Tesseract CLI fallback");
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(mac_res) = recognize_image_macos_vision(img, page_number, language).await {
            return Ok(mac_res);
        }
    }

    if let Some(tess_exe) = resolve_tesseract_binary(tesseract_override) {
        return recognize_image_tesseract(&tess_exe, img, page_number, language).await;
    }

    #[cfg(target_os = "windows")]
    {
        let img_clone = img.clone();
        let lang_clone = language.to_string();
        return tokio::task::spawn_blocking(move || {
            recognize_image_winrt(&img_clone, page_number, &lang_clone)
        })
        .await
        .map_err(|e| format!("WinRT OCR failed: {e}"))?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err(
            "No offline OCR engine available on this host. Install Tesseract OCR or enable Vision AI mode in Settings."
                .to_string(),
        )
    }
}

#[cfg(target_os = "windows")]
fn list_winrt_languages() -> Vec<String> {
    use windows::Media::Ocr::OcrEngine;
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    unsafe {
        let _ = RoInitialize(RO_INIT_MULTITHREADED);
    }
    let result = (|| -> windows::core::Result<Vec<String>> {
        let langs = OcrEngine::AvailableRecognizerLanguages()?;
        let mut out = Vec::new();
        for lang in langs {
            if let Ok(tag) = lang.LanguageTag() {
                out.push(tag.to_string());
            }
        }
        Ok(out)
    })();

    result.unwrap_or_default()
}

#[cfg(not(target_os = "windows"))]
fn list_winrt_languages() -> Vec<String> {
    Vec::new()
}

#[cfg(target_os = "windows")]
fn recognize_image_winrt(
    img: &RgbImage,
    page_number: i64,
    language_tag: &str,
) -> Result<OcrPageResult, String> {
    use windows::core::HSTRING;
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    unsafe {
        let _ = RoInitialize(RO_INIT_MULTITHREADED);
    }

    let width = img.width().max(1);
    let height = img.height().max(1);
    let max_dim = OcrEngine::MaxImageDimension().unwrap_or(4096);
    let scaled_img: RgbImage = if width > max_dim || height > max_dim {
        let ratio = (max_dim as f32 / width.max(height) as f32).min(1.0);
        let nw = ((width as f32 * ratio).round() as u32).max(1);
        let nh = ((height as f32 * ratio).round() as u32).max(1);
        image::imageops::resize(img, nw, nh, image::imageops::FilterType::Triangle)
    } else {
        img.clone()
    };

    let w = scaled_img.width();
    let h = scaled_img.height();
    let mut bgra = Vec::with_capacity((w * h * 4) as usize);
    for px in scaled_img.pixels() {
        bgra.push(px[2]);
        bgra.push(px[1]);
        bgra.push(px[0]);
        bgra.push(255);
    }

    let writer = DataWriter::new().map_err(|e| format!("WinRT DataWriter failed: {e}"))?;
    writer
        .WriteBytes(&bgra)
        .map_err(|e| format!("WinRT WriteBytes failed: {e}"))?;
    let buffer = writer
        .DetachBuffer()
        .map_err(|e| format!("WinRT DetachBuffer failed: {e}"))?;

    let bitmap = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
        &buffer,
        BitmapPixelFormat::Bgra8,
        w as i32,
        h as i32,
        BitmapAlphaMode::Ignore,
    )
    .map_err(|e| format!("WinRT SoftwareBitmap creation failed: {e}"))?;

    let engine = if let Ok(lang) = Language::CreateLanguage(&HSTRING::from(language_tag)) {
        OcrEngine::TryCreateFromLanguage(&lang)
            .or_else(|_| OcrEngine::TryCreateFromUserProfileLanguages())
    } else {
        OcrEngine::TryCreateFromUserProfileLanguages()
    }
    .map_err(|e| format!("Windows OCR engine unavailable for '{language_tag}': {e}"))?;

    let ocr_res = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| format!("WinRT RecognizeAsync failed: {e}"))?
        .get()
        .map_err(|e| format!("WinRT RecognizeAsync wait failed: {e}"))?;

    let full_raw = ocr_res.Text().map(|s| s.to_string()).unwrap_or_default();
    let mut lines_out = Vec::new();
    let mut line_texts = Vec::new();

    if let Ok(lines) = ocr_res.Lines() {
        for line in lines {
            let line_str = line.Text().map(|t| t.to_string()).unwrap_or_default();
            if line_str.trim().is_empty() {
                continue;
            }
            line_texts.push(line_str.clone());

            let mut min_x = f32::MAX;
            let mut min_y = f32::MAX;
            let mut max_x = 0.0f32;
            let mut max_y = 0.0f32;
            if let Ok(words) = line.Words() {
                for word in words {
                    if let Ok(rect) = word.BoundingRect() {
                        min_x = min_x.min(rect.X);
                        min_y = min_y.min(rect.Y);
                        max_x = max_x.max(rect.X + rect.Width);
                        max_y = max_y.max(rect.Y + rect.Height);
                    }
                }
            }

            let bbox = if min_x < max_x && min_y < max_y {
                OcrBoundingBox {
                    left: (min_x / w as f32).clamp(0.0, 1.0),
                    top: (min_y / h as f32).clamp(0.0, 1.0),
                    width: ((max_x - min_x) / w as f32).clamp(0.005, 1.0),
                    height: ((max_y - min_y) / h as f32).clamp(0.005, 1.0),
                }
            } else {
                OcrBoundingBox {
                    left: 0.05,
                    top: 0.05,
                    width: 0.9,
                    height: 0.025,
                }
            };

            lines_out.push(OcrTextLine {
                text: line_str,
                bbox,
                confidence: Some(0.92),
            });
        }
    }

    let final_text = if !line_texts.is_empty() {
        line_texts.join("\n")
    } else {
        full_raw.trim().to_string()
    };
    let word_count = final_text.split_whitespace().count() as i64;
    let char_count = final_text.chars().count() as i64;
    let conf = if char_count >= 20 { 0.92 } else { 0.40 };

    Ok(OcrPageResult {
        page_number,
        text: final_text,
        word_count,
        char_count,
        confidence: Some(conf),
        ocr_engine: "windows_winrt".to_string(),
        language_tag: language_tag.to_string(),
        lines: lines_out,
        image_width: Some(w as i32),
        image_height: Some(h as i32),
        from_cache: false,
    })
}

#[cfg(target_os = "macos")]
async fn recognize_image_macos_vision(
    img: &RgbImage,
    page_number: i64,
    language: &str,
) -> Result<OcrPageResult, String> {
    if !Path::new("/usr/bin/swift").exists() {
        return Err("Swift runtime unavailable for macOS Vision OCR".to_string());
    }
    let tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let png_path = tmp.path().join(format!("p_{page_number}.png"));
    img.save_with_format(&png_path, ImageFormat::Png)
        .map_err(|e| e.to_string())?;

    let swift_src = r#"
import Foundation
import Vision
import AppKit
let path = CommandLine.arguments[1]
guard let nsImage = NSImage(contentsOfFile: path),
      let cgImage = nsImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("Failed loading image\n", stderr)
    exit(1)
}
let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.usesLanguageCorrection = true
let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
try handler.perform([req])
let lines = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }
print(lines.joined(separator: "\n"))
"#;

    let script_path = tmp.path().join("vision_ocr.swift");
    fs::write(&script_path, swift_src).map_err(|e| e.to_string())?;

    let mut cmd = tokio::process::Command::new("/usr/bin/swift");
    cmd.arg(&script_path).arg(&png_path);
    let output = tokio::time::timeout(Duration::from_secs(30), cmd.output())
        .await
        .map_err(|_| "macOS Vision OCR timed out".to_string())?
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }

    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let word_count = text.split_whitespace().count() as i64;
    let char_count = text.chars().count() as i64;
    Ok(OcrPageResult {
        page_number,
        text,
        word_count,
        char_count,
        confidence: Some(if char_count >= 20 { 0.90 } else { 0.40 }),
        ocr_engine: "macos_vision".to_string(),
        language_tag: language.to_string(),
        lines: Vec::new(),
        image_width: Some(img.width() as i32),
        image_height: Some(img.height() as i32),
        from_cache: false,
    })
}

fn resolve_tesseract_binary(custom_path: Option<&str>) -> Option<PathBuf> {
    if let Some(p) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        let pb = PathBuf::from(p);
        if pb.is_file() {
            return Some(pb);
        }
    }
    crate::platform::find_in_system_path("tesseract")
}

fn list_tesseract_languages(exe: &Path) -> Vec<String> {
    let mut cmd = std::process::Command::new(exe);
    cmd.arg("--list-langs");
    #[cfg(target_os = "windows")]
    {
        crate::platform::configure_background_process(&mut cmd);
    }
    let Ok(out) = cmd.output() else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .skip(1)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

fn to_tesseract_lang(tag: &str) -> &'static str {
    let lower = tag.trim().to_ascii_lowercase();
    if lower.starts_with("fr") {
        "fra"
    } else if lower.starts_with("de") {
        "deu"
    } else if lower.starts_with("es") {
        "spa"
    } else if lower.starts_with("zh") {
        "chi_sim"
    } else if lower.starts_with("ja") {
        "jpn"
    } else {
        "eng"
    }
}

async fn recognize_image_tesseract(
    exe: &Path,
    img: &RgbImage,
    page_number: i64,
    language_tag: &str,
) -> Result<OcrPageResult, String> {
    let tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let png_path = tmp.path().join(format!("p_{page_number}.png"));
    img.save_with_format(&png_path, ImageFormat::Png)
        .map_err(|e| e.to_string())?;

    let tess_lang = to_tesseract_lang(language_tag);
    let mut cmd = tokio::process::Command::new(exe);
    cmd.arg(&png_path)
        .arg("stdout")
        .arg("-l")
        .arg(tess_lang)
        .arg("--psm")
        .arg("1")
        .arg("tsv");

    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let out = tokio::time::timeout(Duration::from_secs(45), cmd.output())
        .await
        .map_err(|_| "Tesseract CLI timed out".to_string())?
        .map_err(|e| format!("Failed invoking Tesseract: {e}"))?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    let tsv = String::from_utf8_lossy(&out.stdout);
    let w = img.width().max(1) as f32;
    let h = img.height().max(1) as f32;
    let (lines, full_text, avg_conf) = parse_tesseract_tsv(&tsv, w, h);

    Ok(OcrPageResult {
        page_number,
        word_count: full_text.split_whitespace().count() as i64,
        char_count: full_text.chars().count() as i64,
        text: full_text,
        confidence: Some(avg_conf),
        ocr_engine: "tesseract_cli".to_string(),
        language_tag: language_tag.to_string(),
        lines,
        image_width: Some(w as i32),
        image_height: Some(h as i32),
        from_cache: false,
    })
}

fn parse_tesseract_tsv(tsv: &str, img_w: f32, img_h: f32) -> (Vec<OcrTextLine>, String, f64) {
    let mut grouped: std::collections::BTreeMap<
        (i32, i32, i32, i32),
        Vec<(String, f32, f32, f32, f32, f32)>,
    > = std::collections::BTreeMap::new();

    for line in tsv.lines().skip(1) {
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 12 {
            continue;
        }
        let level: i32 = cols[0].parse().unwrap_or(0);
        if level != 5 {
            continue;
        }
        let word = cols[11].trim();
        if word.is_empty() {
            continue;
        }
        let page_blk = (
            cols[1].parse().unwrap_or(1),
            cols[2].parse().unwrap_or(0),
            cols[3].parse().unwrap_or(0),
            cols[4].parse().unwrap_or(0),
        );
        let left: f32 = cols[6].parse().unwrap_or(0.0);
        let top: f32 = cols[7].parse().unwrap_or(0.0);
        let width: f32 = cols[8].parse().unwrap_or(10.0);
        let height: f32 = cols[9].parse().unwrap_or(10.0);
        let conf: f32 = cols[10].parse::<f32>().unwrap_or(0.0).max(0.0) / 100.0;
        grouped.entry(page_blk).or_default().push((
            word.to_string(),
            left,
            top,
            width,
            height,
            conf,
        ));
    }

    let mut out_lines = Vec::new();
    let mut line_strings = Vec::new();
    let mut conf_sum = 0.0f64;
    let mut conf_cnt = 0usize;

    for (_, words) in grouped {
        let mut texts = Vec::with_capacity(words.len());
        let mut min_x = f32::MAX;
        let mut min_y = f32::MAX;
        let mut max_x = 0.0f32;
        let mut max_y = 0.0f32;
        let mut l_conf = 0.0f32;
        for (w_str, x, y, ww, hh, c) in &words {
            texts.push(w_str.as_str());
            min_x = min_x.min(*x);
            min_y = min_y.min(*y);
            max_x = max_x.max(x + ww);
            max_y = max_y.max(y + hh);
            l_conf += *c;
            conf_sum += f64::from(*c);
            conf_cnt += 1;
        }
        let line_text = texts.join(" ");
        line_strings.push(line_text.clone());
        out_lines.push(OcrTextLine {
            text: line_text,
            bbox: OcrBoundingBox {
                left: (min_x / img_w).clamp(0.0, 1.0),
                top: (min_y / img_h).clamp(0.0, 1.0),
                width: ((max_x - min_x) / img_w).clamp(0.005, 1.0),
                height: ((max_y - min_y) / img_h).clamp(0.005, 1.0),
            },
            confidence: Some((l_conf / words.len().max(1) as f32).clamp(0.0, 1.0)),
        });
    }

    let avg_conf = if conf_cnt > 0 {
        conf_sum / conf_cnt as f64
    } else {
        0.5
    };
    (out_lines, line_strings.join("\n"), avg_conf)
}

// -----------------------------------------------------------------------------
// Tier 2 Privacy-Guarded Multimodal Vision AI OCR
// -----------------------------------------------------------------------------

async fn run_tier2_vision_ocr(
    db: &Database,
    ai_service: &AiProviderService,
    paper_id: Option<&str>,
    img: &RgbImage,
    page_number: i64,
    language_tag: &str,
) -> Result<OcrPageResult, String> {
    let tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let png_path = tmp.path().join(format!("ocr_vision_p{page_number}.png"));
    img.save_with_format(&png_path, ImageFormat::Png)
        .map_err(|e| e.to_string())?;

    let prompt = format!(
        "Perform strict optical character recognition (OCR) on this single academic PDF page (Page {}).\n\
         Primary language hint: {}.\n\
         Rules:\n\
         1. Transcribe ALL visible text verbatim in natural multi-column reading order.\n\
         2. Preserve mathematical equations as LaTeX ($...$ or $$...$$) and tables as clean Markdown tables.\n\
         3. Preserve headings, author names, DOIs, footnotes, captions, and references verbatim.\n\
         4. NEVER summarize, paraphrase, skip sections, or invent missing characters. Return ONLY the transcribed page text.",
        page_number, language_tag
    );

    let input = GenerateRequestInput {
        prompt,
        system_instruction: Some(
            "You are a precision academic OCR transcription engine. Output only faithful transcribed text without commentary."
                .to_string(),
        ),
        paper_id: paper_id.map(str::to_string),
        task_type: Some("pdf_ocr".to_string()),
        audience_level: None,
        reading_mode: Some("verbatim_ocr".to_string()),
        rag_scope: Some("paper".to_string()),
        provider_override: None,
        model_override: None,
        ui_context: Some("global_pdf_ocr".to_string()),
    };

    let response = ai_service
        .generate_with_images(db, &input, None, &[png_path])
        .await
        .map_err(|e| e.to_string())?;

    if response
        .warning
        .as_deref()
        .is_some_and(|w| w.contains("did not accept image attachments"))
    {
        return Err("Active AI model does not accept image inputs for Vision OCR".to_string());
    }

    let cleaned = response.text.trim().to_string();
    let word_count = cleaned.split_whitespace().count() as i64;
    let char_count = cleaned.chars().count() as i64;
    if char_count < 10 {
        return Err("Vision AI returned empty OCR output".to_string());
    }

    Ok(OcrPageResult {
        page_number,
        text: cleaned,
        word_count,
        char_count,
        confidence: Some(0.95),
        ocr_engine: format!("vision_ai:{}", response.provider_id),
        language_tag: language_tag.to_string(),
        lines: Vec::new(),
        image_width: Some(img.width() as i32),
        image_height: Some(img.height() as i32),
        from_cache: false,
    })
}

fn probe_python_pymupdf() -> bool {
    let Ok(py) = crate::services::PythonEngineService::resolve_python_command() else {
        return false;
    };
    let mut cmd = std::process::Command::new(py);
    cmd.args(["-c", "import pymupdf"]);
    #[cfg(target_os = "windows")]
    {
        crate::platform::configure_background_process(&mut cmd);
    }
    cmd.output().is_ok_and(|o| o.status.success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tesseract_tsv_parsing_produces_lines_and_normalized_bboxes() {
        let tsv = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n\
                   5\t1\t1\t1\t1\t1\t100\t200\t80\t20\t95\tAttention\n\
                   5\t1\t1\t1\t1\t2\t190\t200\t40\t20\t90\tIs\n";
        let (lines, full_text, avg_conf) = parse_tesseract_tsv(tsv, 1000.0, 1000.0);
        assert_eq!(lines.len(), 1);
        assert_eq!(full_text, "Attention Is");
        assert!((avg_conf - 0.925).abs() < 0.01);
        assert!((lines[0].bbox.left - 0.10).abs() < 0.001);
        assert!((lines[0].bbox.top - 0.20).abs() < 0.001);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_winrt_capabilities_probe_does_not_panic() {
        let langs = list_winrt_languages();
        assert!(
            !langs.is_empty(),
            "Expected at least one Windows WinRT OCR language"
        );
    }
}
