use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use chrono::Utc;
use lopdf::Document;
use regex::Regex;
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use tokio::process::Command;
use tokio::time::{timeout, Duration};
use tracing::{info, warn};
use uuid::Uuid;

use crate::database::Database;
use crate::domain::ai::{AiChunkCitation, AiRagContext, GenerateRequestInput, PageTextItem};
use crate::domain::literature::{
    LiteratureAssetExtractionReport, LiteratureDraftSectionResult, LiteratureExtractedAsset,
    LiteratureExtractedNote, LiteratureGapSynthesisResult, LiteratureIngestPdfResult,
    LiteratureMatrixRow, LiteraturePaperExplanation, LiteratureResearchGap,
};
use crate::domain::ocr::OcrTextLine;
use crate::domain::paper::{
    compute_clean_title_key, Author, Paper, EVIDENCE_USER_CONFIRMATION, OA_STATUS_USER_CONFIRMED,
    RETRIEVAL_LOCAL_IMPORT,
};
use crate::errors::AppError;
use crate::repositories::{AiRepository, PaperRepository, PdfWorkspaceRepository};
use crate::services::pdf_render::{crop_pdf_asset_region_from_page_image, VisualAssetCropKind};
use crate::services::{AiProviderService, AiRagService, PdfProcessor, PythonEngineService};

const MAX_EXTRACT_PAGES: usize = 30;
const MAX_EXTRACT_ASSETS: usize = 24;
const PYTHON_ASSET_TIMEOUT_SECS: u64 = 45;

#[derive(Debug, Clone, Deserialize)]
struct PythonPageText {
    page_number: i64,
    text: String,
}

#[derive(Debug, Deserialize)]
struct PythonExtractedAsset {
    asset_type: String,
    label: Option<String>,
    title: String,
    caption: String,
    page_number: i32,
    image_path: Option<String>,
    table_data: Option<Vec<Vec<String>>>,
    snippet_text: Option<String>,
    surrounding_context: Option<String>,
    extraction_method: String,
}

#[derive(Debug, Deserialize)]
struct PythonAssetReport {
    status: String,
    page_count: i32,
    #[serde(default)]
    is_encrypted: bool,
    #[serde(default)]
    is_scanned: bool,
    #[serde(default)]
    pages: Vec<PythonPageText>,
    #[serde(default)]
    assets: Vec<PythonExtractedAsset>,
    #[serde(default)]
    warnings: Vec<String>,
}

pub struct LiteratureAssetService;

impl LiteratureAssetService {
    /// Canonical base directory where cropped PDF figures/tables are persisted.
    pub fn assets_root_dir() -> PathBuf {
        crate::platform::default_app_data_dir().join("literature_assets")
    }

    /// Sanitized per-paper asset directory inside `assets_root_dir()`.
    pub fn paper_assets_dir(paper_id: &str) -> PathBuf {
        let safe: String = paper_id
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let folder = if safe.is_empty() {
            "unknown".to_string()
        } else {
            safe
        };
        Self::assets_root_dir().join(folder)
    }

    /// Ingests a local PDF into the library, indexes its text chunks for RAG, and extracts
    /// figures, tables, and equations directly from the PDF file.
    pub async fn ingest_local_pdf(
        db: &Database,
        library_dir: &Path,
        source_path: &Path,
        target_collection_id: Option<&str>,
    ) -> Result<LiteratureIngestPdfResult, AppError> {
        Self::ingest_local_pdf_with_ocr(
            db,
            None,
            None,
            None,
            library_dir,
            source_path,
            target_collection_id,
        )
        .await
    }

    pub async fn ingest_local_pdf_with_ocr(
        db: &Database,
        ocr_service: Option<&crate::services::OcrService>,
        ai_service: Option<&AiProviderService>,
        app_handle: Option<&tauri::AppHandle>,
        library_dir: &Path,
        source_path: &Path,
        target_collection_id: Option<&str>,
    ) -> Result<LiteratureIngestPdfResult, AppError> {
        if !source_path.is_file() {
            return Err(AppError::Validation(format!(
                "Selected PDF file does not exist: {}",
                source_path.display()
            )));
        }

        // Validate %PDF- header + compute SHA-256 content hash
        let (file_size, content_hash) = Self::validate_and_hash_pdf(source_path)?;

        // Deduplicate by content hash if already in library
        let existing_paper = {
            let conn = db.lock()?;
            PaperRepository::get_by_content_hash(&conn, &content_hash)
                .map_err(|e| AppError::Database(e.to_string()))?
        };

        if let Some(mut paper) = existing_paper {
            if let Some(col_id) = target_collection_id {
                let conn = db.lock()?;
                let _ = conn.execute(
                    "INSERT OR IGNORE INTO collection_papers (collection_id, paper_id, added_at, sort_order)
                     VALUES (?1, ?2, datetime('now'), 0)",
                    params![col_id, paper.id],
                );
                if !paper.collection_ids.iter().any(|c| c == col_id) {
                    paper.collection_ids.push(col_id.to_string());
                }
            }
            let extraction = Self::extract_and_persist_assets_with_ocr(
                db,
                ocr_service,
                ai_service,
                app_handle,
                &paper.id,
                false,
                false,
            )
            .await?;
            return Ok(LiteratureIngestPdfResult {
                paper,
                extraction,
                already_existed: true,
            });
        }

        // Copy PDF into managed library directory
        fs::create_dir_all(library_dir).map_err(|e| {
            AppError::Storage(format!(
                "Cannot create library PDF directory {}: {}",
                library_dir.display(),
                e
            ))
        })?;

        let paper_id = Uuid::new_v4().to_string();
        let target_filename = format!("{}.pdf", paper_id);
        let dest_path = library_dir.join(&target_filename);
        fs::copy(source_path, &dest_path).map_err(|e| {
            AppError::Storage(format!("Failed to copy PDF into library directory: {}", e))
        })?;

        let pdf_meta = PdfProcessor::process_pdf_file_with_ocr(
            Some(db),
            ocr_service,
            ai_service,
            app_handle,
            &dest_path,
            Some(&paper_id),
            false,
        )
        .await;

        let raw_stem = source_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Uploaded Research Paper")
            .trim()
            .to_string();
        let title = pdf_meta
            .title
            .clone()
            .map(|t| t.trim().to_string())
            .filter(|t| t.len() >= 4)
            .unwrap_or(raw_stem);

        let clean_title = compute_clean_title_key(&title);
        let now = Utc::now().to_rfc3339();

        let authors: Vec<Author> = if !pdf_meta.authors.is_empty() {
            pdf_meta
                .authors
                .iter()
                .enumerate()
                .map(|(idx, name)| Author {
                    id: Uuid::new_v4().to_string(),
                    full_name: name.trim().to_string(),
                    family_name: None,
                    given_name: None,
                    orcid: None,
                    affiliation: None,
                    author_order: idx as i32,
                    created_at: now.clone(),
                })
                .collect()
        } else if let Some(single_author) = pdf_meta
            .author
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            vec![Author {
                id: Uuid::new_v4().to_string(),
                full_name: single_author.to_string(),
                family_name: None,
                given_name: None,
                orcid: None,
                affiliation: None,
                author_order: 0,
                created_at: now.clone(),
            }]
        } else {
            Vec::new()
        };

        let page_count = if pdf_meta.page_count > 0 {
            Some(pdf_meta.page_count)
        } else {
            None
        };

        let paper = Paper {
            id: paper_id.clone(),
            canonical_doi: pdf_meta.doi.clone(),
            title,
            clean_title_key: clean_title,
            abstract_text: pdf_meta.abstract_text.clone(),
            publication_date: pdf_meta.publication_year.map(|y| format!("{}-01-01", y)),
            publication_year: pdf_meta.publication_year,
            venue: pdf_meta.venue.clone(),
            venue_type: Some("journal".to_string()),
            language: "en".to_string(),
            citation_count: 0,
            reference_count: 0,
            is_open_access: true,
            license: None,
            primary_landing_url: None,
            pdf_url: None,
            has_file: true,
            local_pdf_path: Some(dest_path.to_string_lossy().to_string()),
            content_hash: Some(content_hash.clone()),
            metadata_confidence: "pdf_extracted".to_string(),
            is_saved: true,
            reading_status: "unread".to_string(),
            reading_progress: 0.0,
            last_opened_at: None,
            created_at: now.clone(),
            updated_at: now.clone(),
            open_access_status: OA_STATUS_USER_CONFIRMED.to_string(),
            access_evidence_type: EVIDENCE_USER_CONFIRMATION.to_string(),
            access_evidence_note: Some("Uploaded locally in Literature Workspace".to_string()),
            license_name: None,
            license_url: None,
            source_name: Some("Local PDF Upload".to_string()),
            retrieval_method: RETRIEVAL_LOCAL_IMPORT.to_string(),
            access_confirmed_at: Some(now.clone()),
            authors,
            collection_ids: target_collection_id
                .map(str::to_string)
                .into_iter()
                .collect(),
            tags: vec!["Local PDF".to_string()],
            source_names: vec!["Local PDF Upload".to_string()],
        };

        {
            let mut conn = db.lock()?;
            PaperRepository::create(&mut conn, &paper)
                .map_err(|e| AppError::Database(format!("Failed to save paper record: {}", e)))?;

            let _ = PdfWorkspaceRepository::attach_downloaded_file(
                &conn,
                &paper_id,
                &dest_path.to_string_lossy(),
                &target_filename,
                file_size,
                &content_hash,
                page_count,
                Some("uploaded_pdf"),
                Some("verified_local"),
                Some(1.0),
                Some("Uploaded in Literature Workspace"),
            );
        }

        let extraction = Self::extract_and_persist_assets_with_ocr(
            db,
            ocr_service,
            ai_service,
            app_handle,
            &paper_id,
            true,
            false,
        )
        .await?;

        Ok(LiteratureIngestPdfResult {
            paper,
            extraction,
            already_existed: false,
        })
    }

    /// Extracts real figures, tables, equations, and full page text from a paper's PDF,
    /// indexes text chunks for RAG, and persists extracted assets into SQLite.
    pub async fn extract_and_persist_assets(
        db: &Database,
        paper_id: &str,
        force_reextract: bool,
    ) -> Result<LiteratureAssetExtractionReport, AppError> {
        Self::extract_and_persist_assets_with_ocr(
            db,
            None,
            None,
            None,
            paper_id,
            force_reextract,
            false,
        )
        .await
    }

    pub async fn extract_and_persist_assets_with_ocr(
        db: &Database,
        ocr_service: Option<&crate::services::OcrService>,
        ai_service: Option<&AiProviderService>,
        app_handle: Option<&tauri::AppHandle>,
        paper_id: &str,
        force_reextract: bool,
        force_ocr: bool,
    ) -> Result<LiteratureAssetExtractionReport, AppError> {
        let paper = {
            let conn = db.lock()?;
            PaperRepository::get_by_id(&conn, paper_id)
                .map_err(|e| AppError::Database(e.to_string()))?
                .ok_or_else(|| AppError::Validation(format!("Paper '{}' not found", paper_id)))?
        };

        if !force_reextract {
            let existing_assets = Self::list_paper_assets(db, paper_id)?;
            let has_visual_or_headless = existing_assets.iter().any(|a| a.image_path.is_some())
                || (app_handle.is_none()
                    && !crate::services::pdf_render::is_pdfium_available()
                    && !crate::services::pdf_render::is_pdftoppm_available());
            if !existing_assets.is_empty() && has_visual_or_headless {
                let indexed_chunks = {
                    let conn = db.lock()?;
                    AiRepository::count_chunks_for_paper(&conn, paper_id).unwrap_or(0) as usize
                };
                return Ok(Self::build_report(
                    paper_id,
                    0,
                    false,
                    false,
                    "cached_sqlite",
                    indexed_chunks,
                    existing_assets,
                    Vec::new(),
                ));
            }
        }

        let pdf_path_str = paper
            .local_pdf_path
            .clone()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| {
                AppError::Validation(
                    "This paper does not have a local PDF downloaded yet. Download or attach its PDF first to extract real figures, tables, and text."
                        .into(),
                )
            })?;

        let pdf_path = PathBuf::from(&pdf_path_str);
        if !pdf_path.is_file() {
            return Err(AppError::Storage(format!(
                "Local PDF file is missing on disk: {}",
                pdf_path.display()
            )));
        }

        let out_dir = Self::paper_assets_dir(paper_id);
        fs::create_dir_all(&out_dir).map_err(|e| {
            AppError::Storage(format!(
                "Failed to create asset extraction folder {}: {}",
                out_dir.display(),
                e
            ))
        })?;

        // 1) Try Python PyMuPDF visual/table extractor first; fall back to pure-Rust extraction
        let (mut report, mut method_used) = match Self::run_python_asset_extractor(
            &pdf_path, &out_dir,
        )
        .await
        {
            Ok(py_report) => (py_report, "python_pymupdf".to_string()),
            Err(py_err) => {
                warn!(
                    paper_id = %paper_id,
                    error = %py_err,
                    "Python PyMuPDF extractor unavailable or failed; falling back to pure-Rust PDF asset extractor"
                );
                let mut rust_report = tokio::task::spawn_blocking({
                    let p = pdf_path.clone();
                    move || Self::extract_assets_rust_fallback(&p)
                })
                .await
                .map_err(|e| AppError::Internal(format!("Rust extractor task failed: {}", e)))??;
                rust_report.warnings.push(format!(
                    "Visual figure image cropping requires Python PyMuPDF ({}). Extracted text, captions, and equations via built-in Rust parser.",
                    py_err
                ));
                (rust_report, "rust_lopdf_fallback".to_string())
            }
        };

        // 1b) Global OCR recovery whenever scanned/low-text PDF pages are detected
        if !report.is_encrypted
            && (report.is_scanned || report.status == "ocr_required" || force_ocr)
        {
            if let (Some(ocr), Some(ai)) = (ocr_service, ai_service) {
                let should_run = db
                    .lock()
                    .ok()
                    .and_then(|conn| crate::repositories::OcrRepository::load_settings(&conn).ok())
                    .map(|s| s.enabled && (s.auto_on_scanned || force_ocr))
                    .unwrap_or(false);

                if should_run {
                    match ocr
                        .run_ocr_on_file(
                            db,
                            ai,
                            app_handle,
                            &pdf_path,
                            crate::services::OcrRunOptions {
                                paper_id: Some(paper_id.to_string()),
                                force_refresh: force_ocr,
                                index_rag: true,
                                ..Default::default()
                            },
                        )
                        .await
                    {
                        Ok(ocr_doc) if !ocr_doc.full_text.trim().is_empty() => {
                            report.pages = ocr_doc
                                .pages
                                .iter()
                                .map(|p| PythonPageText {
                                    page_number: p.page_number,
                                    text: p.text.clone(),
                                })
                                .collect();
                            if report.assets.is_empty() {
                                report.assets =
                                    Self::extract_assets_from_plain_pages(&report.pages);
                            }
                            report.is_scanned = false;
                            report.status = "ok".to_string();
                            method_used = format!("ocr_{}", ocr_doc.engine_used);
                            report.warnings.push(format!(
                                "OCR recovered {} scanned page(s) using {}.",
                                ocr_doc.ocr_pages_count, ocr_doc.engine_used
                            ));
                        }
                        Ok(ocr_doc) if !ocr_doc.warnings.is_empty() => {
                            report.warnings.extend(ocr_doc.warnings);
                        }
                        Err(e) => {
                            report
                                .warnings
                                .push(format!("Automatic OCR attempt skipped: {}", e));
                        }
                        _ => {}
                    }
                }
            }
        }

        // 1c) Universal visual PDF cropper: render pages with layout coordinates via WebView/Pdfium/pdftoppm
        // and crop authentic Figure, Table, and Equation PNGs whenever `image_path` is missing.
        let needs_visual_crops = !report.is_encrypted
            && (report.assets.iter().any(|a| a.image_path.is_none())
                || (report.assets.is_empty() && report.page_count > 0));
        if needs_visual_crops {
            if let Some(ocr) = ocr_service {
                let mut target_pages: Vec<u32> = report
                    .assets
                    .iter()
                    .filter(|a| a.image_path.is_none() && a.page_number >= 1)
                    .filter_map(|a| u32::try_from(a.page_number).ok())
                    .collect();
                if target_pages.is_empty() && report.page_count > 0 {
                    let cap = u32::try_from(report.page_count.min(12)).unwrap_or(1);
                    target_pages.extend(1..=cap);
                }
                target_pages.sort_unstable();
                target_pages.dedup();

                if !target_pages.is_empty() {
                    let mut rendered_map = ocr
                        .render_pages_with_layout(app_handle, &pdf_path, &target_pages, 220)
                        .await;

                    // Supplement empty layout lines from cached OCR DB rows when available
                    let file_hash_opt = Self::validate_and_hash_pdf(&pdf_path).ok().map(|(_, h)| h);
                    if let Some(ref fhash) = file_hash_opt {
                        if let Ok(conn) = db.lock() {
                            if let Ok(cached_ocr) =
                                crate::repositories::OcrRepository::get_cached_pages_by_hash(
                                    &conn, fhash,
                                )
                            {
                                for cp in cached_ocr {
                                    if let Some((_, lines)) = rendered_map.get_mut(&cp.page_number)
                                    {
                                        if lines.is_empty() && !cp.lines.is_empty() {
                                            *lines = cp.lines;
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Build clean layout-based assets if lopdf yielded none
                    if report.assets.is_empty() && !rendered_map.is_empty() {
                        let mut layout_pages: Vec<PythonPageText> = rendered_map
                            .iter()
                            .map(|(&p, (_, lines))| PythonPageText {
                                page_number: p,
                                text: lines
                                    .iter()
                                    .map(|l| l.text.as_str())
                                    .collect::<Vec<_>>()
                                    .join("\n"),
                            })
                            .filter(|pt| !pt.text.trim().is_empty())
                            .collect();
                        layout_pages.sort_by_key(|p| p.page_number);
                        if !layout_pages.is_empty() {
                            if report.pages.is_empty() {
                                report.pages = layout_pages.clone();
                            }
                            report.assets = Self::extract_assets_from_plain_pages(&layout_pages);
                        }
                    }

                    let mut cropped_any = 0usize;
                    let total_assets = report.assets.len();
                    for (idx, asset) in report.assets.iter_mut().enumerate() {
                        if asset.image_path.is_some() {
                            continue;
                        }
                        let page_num = i64::from(asset.page_number.max(1));
                        let Some((page_img, lines)) = rendered_map.get(&page_num) else {
                            continue;
                        };
                        let kind = match asset.asset_type.as_str() {
                            "table" => VisualAssetCropKind::Table,
                            "equation" => VisualAssetCropKind::Equation,
                            _ => VisualAssetCropKind::Figure,
                        };
                        let Some(anchor) = Self::find_matching_anchor_line(asset, lines) else {
                            continue;
                        };
                        let prefix = match kind {
                            VisualAssetCropKind::Figure => "fig",
                            VisualAssetCropKind::Table => "tbl",
                            VisualAssetCropKind::Equation => "eq",
                        };
                        let out_file =
                            out_dir.join(format!("{prefix}_vis_p{}_{}.png", page_num, idx + 1));
                        if crop_pdf_asset_region_from_page_image(
                            page_img, anchor, lines, kind, &out_file,
                        )
                        .unwrap_or(false)
                        {
                            asset.image_path = Some(out_file.to_string_lossy().to_string());
                            if asset.extraction_method.starts_with("ocr") {
                                asset.extraction_method = "ocr_visual_crop".to_string();
                            } else if !asset.extraction_method.contains("pymupdf") {
                                asset.extraction_method = "pdf_visual_crop".to_string();
                            }
                            cropped_any += 1;
                        }
                    }

                    if cropped_any > 0 && cropped_any >= total_assets / 2 {
                        report.warnings.retain(|w| {
                            !w.contains("Visual figure image cropping requires Python PyMuPDF")
                        });
                        if !method_used.starts_with("ocr_") && !method_used.contains("pymupdf") {
                            method_used = "pdf_visual_crop".to_string();
                        }
                    }
                }
            }
        }

        // 2) Index page texts into RAG if not already indexed or if force_reextract
        let mut indexed_chunks = {
            let conn = db.lock()?;
            AiRepository::count_chunks_for_paper(&conn, paper_id).unwrap_or(0) as usize
        };

        if !report.is_encrypted && (force_reextract || indexed_chunks == 0) {
            if !report.pages.is_empty() {
                let page_items: Vec<PageTextItem> = report
                    .pages
                    .iter()
                    .map(|p| PageTextItem {
                        page_number: p.page_number,
                        text: p.text.clone(),
                        section_heading: None,
                    })
                    .collect();
                indexed_chunks = AiRagService::index_paper_pages(
                    db,
                    paper_id,
                    &page_items,
                    Some(&paper.title),
                    paper.canonical_doi.as_deref(),
                )
                .unwrap_or(0);
            }
            if indexed_chunks == 0 {
                if let Ok(n) = AiRagService::index_paper_pdf(db, paper_id, &pdf_path) {
                    indexed_chunks = n;
                }
            }
        }

        // 3) Convert to domain records & persist into SQLite inside transaction
        let now = Utc::now().to_rfc3339();
        let persisted_assets: Vec<LiteratureExtractedAsset> = report
            .assets
            .into_iter()
            .take(MAX_EXTRACT_ASSETS)
            .map(|item| {
                let asset_type = match item.asset_type.as_str() {
                    "table" => "table".to_string(),
                    "equation" => "equation".to_string(),
                    _ => "figure".to_string(),
                };
                LiteratureExtractedAsset {
                    id: Uuid::new_v4().to_string(),
                    paper_id: paper_id.to_string(),
                    asset_type,
                    label: item.label,
                    title: item.title,
                    caption: item.caption,
                    page_number: item.page_number.max(1),
                    image_path: item.image_path,
                    table_data: item.table_data,
                    snippet_text: item.snippet_text,
                    surrounding_context: item.surrounding_context,
                    ai_explanation: None,
                    ai_takeaways: Vec::new(),
                    ai_model: None,
                    extraction_method: item.extraction_method,
                    created_at: now.clone(),
                    updated_at: now.clone(),
                }
            })
            .collect();

        {
            let mut conn = db.lock()?;
            Self::replace_paper_assets_in_db(&mut conn, paper_id, &persisted_assets)?;
        }

        info!(
            paper_id = %paper_id,
            assets = persisted_assets.len(),
            chunks = indexed_chunks,
            method = %method_used,
            "Completed real PDF asset extraction"
        );

        Ok(Self::build_report(
            paper_id,
            report.page_count,
            report.is_encrypted,
            report.is_scanned || report.status == "ocr_required",
            &method_used,
            indexed_chunks,
            persisted_assets,
            report.warnings,
        ))
    }

    pub fn list_paper_assets(
        db: &Database,
        paper_id: &str,
    ) -> Result<Vec<LiteratureExtractedAsset>, AppError> {
        let conn = db.lock()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, paper_id, asset_type, label, title, caption, page_number,
                        image_path, table_json, snippet_text, surrounding_context,
                        ai_explanation, ai_takeaways_json, ai_model, extraction_method,
                        created_at, updated_at
                 FROM literature_extracted_assets
                 WHERE paper_id = ?1
                 ORDER BY page_number ASC, created_at ASC",
            )
            .map_err(|e| AppError::Database(e.to_string()))?;

        let rows = stmt
            .query_map(params![paper_id], Self::row_to_asset)
            .map_err(|e| AppError::Database(e.to_string()))?;

        let mut items = Vec::new();
        for row in rows {
            items.push(row.map_err(|e| AppError::Database(e.to_string()))?);
        }
        Ok(items)
    }

    pub fn get_paper_explanation(
        db: &Database,
        paper_id: &str,
        audience_level: &str,
    ) -> Result<Option<LiteraturePaperExplanation>, AppError> {
        let conn = db.lock()?;
        let row = conn.query_row(
            "SELECT paper_id, audience_level, simple_summary, problem_statement,
                    methodology_explained, findings_explained, limitations_explained,
                    real_world_takeaway, matrix_row_json, notes_json, model_id, updated_at
             FROM literature_paper_explanations
             WHERE paper_id = ?1 AND audience_level = ?2",
            params![paper_id, audience_level],
            |r| {
                let matrix_json: Option<String> = r.get(8)?;
                let notes_json: Option<String> = r.get(9)?;
                Ok(LiteraturePaperExplanation {
                    paper_id: r.get(0)?,
                    audience_level: r.get(1)?,
                    simple_summary: r.get(2)?,
                    problem_statement: r.get(3)?,
                    methodology_explained: r.get(4)?,
                    findings_explained: r.get(5)?,
                    limitations_explained: r.get(6)?,
                    real_world_takeaway: r.get(7)?,
                    matrix_row: matrix_json
                        .as_deref()
                        .and_then(|j| serde_json::from_str::<LiteratureMatrixRow>(j).ok()),
                    notes: notes_json
                        .as_deref()
                        .and_then(|j| serde_json::from_str::<Vec<LiteratureExtractedNote>>(j).ok())
                        .unwrap_or_default(),
                    model_id: r.get(10)?,
                    updated_at: r.get(11)?,
                    warning: None,
                })
            },
        );

        match row {
            Ok(exp) => Ok(Some(exp)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(AppError::Database(e.to_string())),
        }
    }

    /// Reads an extracted figure image securely from `literature_assets` as a base64 `data:` URI.
    pub fn read_asset_image_data_url(db: &Database, asset_id: &str) -> Result<String, AppError> {
        let image_path_str: String = {
            let conn = db.lock()?;
            conn.query_row(
                "SELECT image_path FROM literature_extracted_assets WHERE id = ?1",
                params![asset_id],
                |r| r.get::<_, Option<String>>(0),
            )
            .map_err(|e| AppError::Database(e.to_string()))?
            .ok_or_else(|| AppError::Storage("Asset has no cropped image file".into()))?
        };

        Self::encode_verified_asset_image(&Self::assets_root_dir(), Path::new(&image_path_str))
    }

    /// Generates a comprehensive, page-grounded AI explanation of the paper in SQLite
    /// (covering simple-terms summary, methodology, findings, limitations, Survey Matrix row,
    /// and grounded Key Notes). Returns cached record unless `force_regenerate = true`.
    pub async fn explain_paper_comprehensive(
        db: &Database,
        ai_service: &AiProviderService,
        paper_id: &str,
        audience_level: &str,
        force_regenerate: bool,
    ) -> Result<LiteraturePaperExplanation, AppError> {
        Self::explain_paper_comprehensive_with_provider(
            db,
            ai_service,
            paper_id,
            audience_level,
            force_regenerate,
            None,
            None,
        )
        .await
    }

    pub async fn explain_paper_comprehensive_with_provider(
        db: &Database,
        ai_service: &AiProviderService,
        paper_id: &str,
        audience_level: &str,
        force_regenerate: bool,
        provider_override: Option<&str>,
        model_override: Option<&str>,
    ) -> Result<LiteraturePaperExplanation, AppError> {
        let level = Self::normalize_audience_level(audience_level);

        if !force_regenerate {
            if let Some(cached) = Self::get_paper_explanation(db, paper_id, &level)? {
                return Ok(cached);
            }
        }

        let (paper, chunks, assets) = {
            let conn = db.lock()?;
            let paper = PaperRepository::get_by_id(&conn, paper_id)
                .map_err(|e| AppError::Database(e.to_string()))?
                .ok_or_else(|| AppError::Validation(format!("Paper '{}' not found", paper_id)))?;
            let chunks = AiRepository::get_chunks_for_paper(&conn, paper_id)
                .map_err(|e| AppError::Database(e.to_string()))?;
            drop(conn);
            let assets = Self::list_paper_assets(db, paper_id)?;
            (paper, chunks, assets)
        };

        let citations = Self::build_grounding_citations(&paper, &chunks, &assets);
        if citations.is_empty() {
            return Err(AppError::Validation(
                "No extractable PDF text or abstract is available for this paper yet. Attach/extract a readable PDF before running AI explanation."
                    .into(),
            ));
        }

        let rag_context = AiRagContext {
            query: format!("Comprehensive {} explanation for {}", level, paper.title),
            scope: "paper".to_string(),
            paper_id: Some(paper_id.to_string()),
            passages: citations.clone(),
            warnings: Vec::new(),
            is_grounded: true,
        };

        let level_instruction = match level.as_str() {
            "beginner" => {
                "Explain in SIMPLE TERMS so a first-year student or someone outside the subfield understands clearly: define technical jargon in plain everyday analogies while staying 100% faithful to the paper's actual numbers, methods, and facts."
            }
            "expert" => {
                "Explain at an EXPERT/TECHNICAL level: include mathematical formulations, algorithmic choices, experimental protocol specifics, threat-to-validity critiques, and exact page citations."
            }
            _ => {
                "Explain for a RESEARCHER: balance clear plain-English intuition with precise methodology steps, baselines, quantitative findings, limitations, and page numbers."
            }
        };

        let prompt = format!(
            "Analyze the attached paper excerpts strictly and return ONLY a valid JSON object (no markdown outside JSON) with this exact schema:\n\
{{\n\
  \"simple_summary\": \"3-5 clear sentences explaining what this paper does, why it matters, and the main result in plain words\",\n\
  \"problem_statement\": \"Clear explanation of the problem and research gap being solved\",\n\
  \"methodology_explained\": \"Step-by-step plain explanation of how the proposed method/architecture works\",\n\
  \"findings_explained\": \"Key quantitative and qualitative results observed in the paper (with page citations; state 'Not reported in extracted excerpts' if missing)\",\n\
  \"limitations_explained\": \"Explicit assumptions, failure modes, or scope limits noted in the paper\",\n\
  \"real_world_takeaway\": \"Practical takeaway for researchers or practitioners\",\n\
  \"matrix_row\": {{\n\
    \"objective\": \"concise research objective\",\n\
    \"objective_page\": 1,\n\
    \"methodology\": \"core method/model name\",\n\
    \"methodology_page\": 2,\n\
    \"dataset_or_scope\": \"datasets, benchmarks, or sample scope\",\n\
    \"dataset_page\": 4,\n\
    \"metrics\": \"reported quantitative metrics only (or 'Not stated in extracted pages')\",\n\
    \"metrics_page\": 5,\n\
    \"limitations\": \"key limitations\",\n\
    \"limitations_page\": 7,\n\
    \"verbatim_evidence\": \"short exact quote from the provided passages\",\n\
    \"evidence_page\": 1\n\
  }},\n\
  \"notes\": [\n\
    {{\n\
      \"quote\": \"verbatim short quote from passages\",\n\
      \"note_type\": \"Methodology | Result | Assumption | Contribution | Limitation\",\n\
      \"explanation\": \"concise plain-language explanation of why this point matters\",\n\
      \"page_number\": 1\n\
    }}\n\
  ]\n\
}}\n\n\
Paper Title: {}\n\
Audience Guidance: {}\n\
Rules:\n\
- NEVER invent metrics, datasets, baselines, or page numbers.\n\
- Every claim must match the provided grounded passages.\n\
- Generate 3 to 5 grounded notes in \"notes\".",
            paper.title, level_instruction
        );

        let input = GenerateRequestInput {
            prompt,
            system_instruction: Some(
                "You are a scientific paper explainer that strictly cites real extracted PDF evidence and never fabricates results."
                    .to_string(),
            ),
            paper_id: Some(paper_id.to_string()),
            task_type: Some("literature_explain_paper".to_string()),
            audience_level: Some(level.clone()),
            reading_mode: Some("structured_json".to_string()),
            rag_scope: Some("paper".to_string()),
            provider_override: provider_override.map(str::to_string),
            model_override: model_override.map(str::to_string),
            ui_context: Some("literature_workspace".to_string()),
        };

        let response = ai_service.generate(db, &input, Some(&rag_context)).await?;
        let mut parsed = Self::parse_paper_explanation_json(
            &response.text,
            paper_id,
            &level,
            &response.model_id,
        );
        parsed.warning = response.warning;

        {
            let conn = db.lock()?;
            Self::upsert_paper_explanation(&conn, &parsed)?;
        }

        Ok(parsed)
    }

    /// Explains an individual extracted Figure, Table, or Equation using multimodal vision (when
    /// an image crop exists) + surrounding page text & RAG context, persisting the explanation.
    pub async fn explain_asset(
        db: &Database,
        ai_service: &AiProviderService,
        asset_id: &str,
        audience_level: &str,
    ) -> Result<LiteratureExtractedAsset, AppError> {
        Self::explain_asset_with_provider(db, ai_service, asset_id, audience_level, None, None)
            .await
    }

    pub async fn explain_asset_with_provider(
        db: &Database,
        ai_service: &AiProviderService,
        asset_id: &str,
        audience_level: &str,
        provider_override: Option<&str>,
        model_override: Option<&str>,
    ) -> Result<LiteratureExtractedAsset, AppError> {
        let level = Self::normalize_audience_level(audience_level);

        let (mut asset, paper, chunks) = {
            let conn = db.lock()?;
            let asset = conn
                .query_row(
                    "SELECT id, paper_id, asset_type, label, title, caption, page_number,
                            image_path, table_json, snippet_text, surrounding_context,
                            ai_explanation, ai_takeaways_json, ai_model, extraction_method,
                            created_at, updated_at
                     FROM literature_extracted_assets
                     WHERE id = ?1",
                    params![asset_id],
                    Self::row_to_asset,
                )
                .map_err(|e| match e {
                    rusqlite::Error::QueryReturnedNoRows => {
                        AppError::Validation(format!("Extracted asset '{}' not found", asset_id))
                    }
                    other => AppError::Database(other.to_string()),
                })?;

            let paper = PaperRepository::get_by_id(&conn, &asset.paper_id)
                .map_err(|e| AppError::Database(e.to_string()))?
                .ok_or_else(|| AppError::Validation("Parent paper not found".into()))?;

            let chunks = AiRepository::get_chunks_for_paper(&conn, &asset.paper_id)
                .map_err(|e| AppError::Database(e.to_string()))?;
            (asset, paper, chunks)
        };

        let mut citations: Vec<AiChunkCitation> = Vec::new();
        let asset_text = format!(
            "{} (Page {}): Caption: {}. {}{}",
            asset.title,
            asset.page_number,
            asset.caption,
            asset
                .snippet_text
                .as_deref()
                .map(|s| format!("Extracted text/values: {}. ", s))
                .unwrap_or_default(),
            asset
                .surrounding_context
                .as_deref()
                .map(|c| format!("Context: {}", c))
                .unwrap_or_default(),
        );
        citations.push(AiChunkCitation {
            chunk_id: format!("asset_{}", asset.id),
            paper_id: asset.paper_id.clone(),
            paper_title: paper.title.clone(),
            page_number: asset.page_number as i64,
            section_heading: Some(asset.title.clone()),
            snippet: asset_text,
            score: 1.0,
        });

        for chunk in chunks
            .iter()
            .filter(|c| {
                c.page_number == asset.page_number as i64
                    || asset
                        .label
                        .as_deref()
                        .map(|lbl| c.content_text.contains(lbl))
                        .unwrap_or(false)
            })
            .take(4)
        {
            citations.push(AiChunkCitation {
                chunk_id: chunk.id.clone(),
                paper_id: paper.id.clone(),
                paper_title: paper.title.clone(),
                page_number: chunk.page_number,
                section_heading: chunk.section_heading.clone(),
                snippet: chunk.content_text.chars().take(900).collect(),
                score: 0.85,
            });
        }

        let rag_context = AiRagContext {
            query: format!("Explain {} on page {}", asset.title, asset.page_number),
            scope: "paper".to_string(),
            paper_id: Some(paper.id.clone()),
            passages: citations,
            warnings: Vec::new(),
            is_grounded: true,
        };

        let table_preview = asset
            .table_data
            .as_ref()
            .map(|rows| {
                rows.iter()
                    .take(12)
                    .map(|r| r.join(" | "))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();

        let prompt = format!(
            "Explain this extracted {} from the research paper \"{}\" in clear, accurate terms (audience: {}).\n\
Asset: {} (Page {})\n\
Caption: {}\n\
{}{}\n\
Return ONLY a valid JSON object:\n\
{{\n\
  \"explanation\": \"Plain-English explanation of what this figure/table/equation shows, how to read its axes/columns/symbols, and what conclusion the paper draws from it.\",\n\
  \"takeaways\": [\"Key takeaway 1\", \"Key takeaway 2\", \"Key takeaway 3\"]\n\
}}\n\
Rules: State only facts visible in the image/table/caption/excerpts. Never invent numbers.",
            asset.asset_type,
            paper.title,
            level,
            asset.title,
            asset.page_number,
            asset.caption,
            if table_preview.is_empty() {
                String::new()
            } else {
                format!("Table rows:\n{}\n", table_preview)
            },
            asset
                .snippet_text
                .as_deref()
                .map(|s| format!("Snippet/Equation:\n{}\n", s))
                .unwrap_or_default(),
        );

        let input = GenerateRequestInput {
            prompt,
            system_instruction: Some(
                "You explain research paper figures, tables, and equations faithfully using only grounded visual and textual evidence."
                    .to_string(),
            ),
            paper_id: Some(paper.id.clone()),
            task_type: Some("literature_explain_asset".to_string()),
            audience_level: Some(level),
            reading_mode: Some("structured_json".to_string()),
            rag_scope: Some("paper".to_string()),
            provider_override: provider_override.map(str::to_string),
            model_override: model_override.map(str::to_string),
            ui_context: Some("literature_workspace_figure".to_string()),
        };

        let mut image_paths = Vec::new();
        if let Some(ref p) = asset.image_path {
            let pb = PathBuf::from(p);
            if pb.is_file() {
                image_paths.push(pb);
            }
        }

        let response = if image_paths.is_empty() {
            ai_service.generate(db, &input, Some(&rag_context)).await?
        } else {
            ai_service
                .generate_with_images(db, &input, Some(&rag_context), &image_paths)
                .await?
        };

        let (explanation, takeaways) = Self::parse_asset_explanation_json(&response.text);
        let now = Utc::now().to_rfc3339();
        asset.ai_explanation = Some(explanation.clone());
        asset.ai_takeaways = takeaways.clone();
        asset.ai_model = Some(response.model_id.clone());
        asset.updated_at = now.clone();

        {
            let conn = db.lock()?;
            let takeaways_json = serde_json::to_string(&takeaways).unwrap_or_else(|_| "[]".into());
            conn.execute(
                "UPDATE literature_extracted_assets
                 SET ai_explanation = ?1, ai_takeaways_json = ?2, ai_model = ?3, updated_at = ?4
                 WHERE id = ?5",
                params![
                    explanation,
                    takeaways_json,
                    response.model_id,
                    now,
                    asset.id
                ],
            )
            .map_err(|e| AppError::Database(e.to_string()))?;
        }

        Ok(asset)
    }

    /// Synthesizes real cross-paper Research Gaps across multiple analyzed papers in a topic.
    pub async fn synthesize_cross_paper_gaps(
        db: &Database,
        ai_service: &AiProviderService,
        topic: &str,
        paper_ids: &[String],
    ) -> Result<LiteratureGapSynthesisResult, AppError> {
        Self::synthesize_cross_paper_gaps_with_provider(
            db, ai_service, topic, paper_ids, None, None,
        )
        .await
    }

    pub async fn synthesize_cross_paper_gaps_with_provider(
        db: &Database,
        ai_service: &AiProviderService,
        topic: &str,
        paper_ids: &[String],
        provider_override: Option<&str>,
        model_override: Option<&str>,
    ) -> Result<LiteratureGapSynthesisResult, AppError> {
        if paper_ids.is_empty() {
            return Err(AppError::Validation(
                "Select or add at least one paper in the collection before analyzing research gaps."
                    .into(),
            ));
        }

        let (mut cited_paper_ids, mut titles, mut passages) = {
            let conn = db.lock()?;
            Self::collect_papers_passages(&conn, paper_ids, 3, 750)?
        };

        if passages.is_empty() {
            Self::hydrate_missing_paper_chunks(db, paper_ids);
            let conn = db.lock()?;
            let refreshed = Self::collect_papers_passages(&conn, paper_ids, 3, 750)?;
            cited_paper_ids = refreshed.0;
            titles = refreshed.1;
            passages = refreshed.2;
        }

        if passages.is_empty() {
            return Err(AppError::Validation(
                "None of the active papers have extracted PDF text, OCR pages, or abstracts yet. Click 'Extract from PDF' first.".into(),
            ));
        }

        let rag_context = AiRagContext {
            query: format!("Cross-paper research gaps for {}", topic),
            scope: "library".to_string(),
            paper_id: cited_paper_ids.first().cloned(),
            passages,
            warnings: Vec::new(),
            is_grounded: true,
        };

        let prompt = format!(
            "Compare these papers on topic \"{}\" and return ONLY valid JSON identifying genuine open research gaps supported by the excerpts:\n\
{{\n\
  \"gaps\": [\n\
    {{\n\
      \"gap_title\": \"Clear open research gap\",\n\
      \"rationale\": \"Why this gap exists based on the limitations and methods in the papers\",\n\
      \"frequency_label\": \"Mentioned in X of Y analyzed papers\",\n\
      \"supporting_papers\": [\"Paper Title 1\"],\n\
      \"page_citations\": [\"Paper Title 1 (p. 7)\"]\n\
    }}\n\
  ]\n\
}}\n\n\
Papers:\n{}\n\
Rules: Output 2 to 5 grounded gaps. Never fabricate statistics or nonexistent claims.",
            topic,
            titles.join("\n")
        );

        let input = GenerateRequestInput {
            prompt,
            system_instruction: Some(
                "You synthesize cross-paper research gaps strictly from extracted manuscript evidence."
                    .to_string(),
            ),
            paper_id: paper_ids.first().cloned(),
            task_type: Some("literature_gaps".to_string()),
            audience_level: Some("researcher".to_string()),
            reading_mode: Some("structured_json".to_string()),
            rag_scope: Some("library".to_string()),
            provider_override: provider_override.map(str::to_string),
            model_override: model_override.map(str::to_string),
            ui_context: Some("literature_workspace_gaps".to_string()),
        };

        let response = ai_service.generate(db, &input, Some(&rag_context)).await?;
        let gaps = Self::parse_research_gaps_json(&response.text);

        Ok(LiteratureGapSynthesisResult {
            topic: topic.to_string(),
            gaps,
            model_id: response.model_id,
            is_grounded: response.is_grounded,
            warning: response.warning,
        })
    }

    /// Drafts a Literature Review / Related Work / Gap Synthesis section grounded strictly in
    /// the analyzed workspace papers and their extracted evidence.
    pub async fn draft_section_with_ai(
        db: &Database,
        ai_service: &AiProviderService,
        topic: &str,
        section_name: &str,
        paper_ids: &[String],
        existing_notes: Option<&str>,
    ) -> Result<LiteratureDraftSectionResult, AppError> {
        Self::draft_section_with_ai_with_provider(
            db,
            ai_service,
            topic,
            section_name,
            paper_ids,
            existing_notes,
            None,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn draft_section_with_ai_with_provider(
        db: &Database,
        ai_service: &AiProviderService,
        topic: &str,
        section_name: &str,
        paper_ids: &[String],
        existing_notes: Option<&str>,
        provider_override: Option<&str>,
        model_override: Option<&str>,
    ) -> Result<LiteratureDraftSectionResult, AppError> {
        let (mut cited_paper_ids, mut titles_block, mut passages) = {
            let conn = db.lock()?;
            Self::collect_papers_passages(&conn, paper_ids, 2, 650)?
        };

        if passages.is_empty() {
            Self::hydrate_missing_paper_chunks(db, paper_ids);
            let conn = db.lock()?;
            let refreshed = Self::collect_papers_passages(&conn, paper_ids, 2, 650)?;
            cited_paper_ids = refreshed.0;
            titles_block = refreshed.1;
            passages = refreshed.2;
        }

        if passages.is_empty() {
            return Err(AppError::Validation(
                "Add or extract readable PDF text or abstracts for at least one paper in the collection before drafting with AI."
                    .into(),
            ));
        }

        let rag_context = AiRagContext {
            query: format!("Draft {} section on {}", section_name, topic),
            scope: "library".to_string(),
            paper_id: cited_paper_ids.first().cloned(),
            passages,
            warnings: Vec::new(),
            is_grounded: true,
        };

        let notes_hint = existing_notes
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|n| format!("\nUser Key Notes to weave in:\n{}\n", n))
            .unwrap_or_default();

        let prompt = format!(
            "Write a cohesive, publication-quality academic \"{}\" section in Markdown on the topic \"{}\".\n\
Use ONLY the grounded evidence from the analyzed papers listed below; cite papers explicitly with their titles/years and page numbers where provided.{}\n\
Analyzed Papers:\n{}\n\
Rules:\n\
- Do NOT fabricate numbers, baselines, or citations not present in the provided passages.\n\
- Write clear academic prose with clear synthesis across papers (comparisons, shared findings, limitations).",
            section_name,
            topic,
            notes_hint,
            titles_block.join("\n")
        );

        let input = GenerateRequestInput {
            prompt,
            system_instruction: Some(
                "You are an academic co-author writing strictly evidence-grounded literature review sections."
                    .to_string(),
            ),
            paper_id: cited_paper_ids.first().cloned(),
            task_type: Some("literature_draft_section".to_string()),
            audience_level: Some("researcher".to_string()),
            reading_mode: Some("academic_draft".to_string()),
            rag_scope: Some("library".to_string()),
            provider_override: provider_override.map(str::to_string),
            model_override: model_override.map(str::to_string),
            ui_context: Some("literature_workspace_writer".to_string()),
        };

        let response = ai_service.generate(db, &input, Some(&rag_context)).await?;

        Ok(LiteratureDraftSectionResult {
            section_name: section_name.to_string(),
            draft_markdown: response.text,
            cited_paper_ids,
            model_id: response.model_id,
            is_grounded: response.is_grounded,
            warning: response.warning,
        })
    }

    // -------------------------------------------------------------------------
    // Internal helpers (PDF hashing, Python runner, Rust fallback, SQLite, JSON)
    // -------------------------------------------------------------------------

    fn validate_and_hash_pdf(path: &Path) -> Result<(u64, String), AppError> {
        let mut f = fs::File::open(path)
            .map_err(|e| AppError::Storage(format!("Cannot open PDF file: {}", e)))?;
        let file_size = f.metadata().map(|m| m.len()).unwrap_or(0);

        let mut header = [0u8; 32];
        let n = f
            .read(&mut header)
            .map_err(|e| AppError::Storage(format!("Cannot read PDF header: {}", e)))?;
        if !String::from_utf8_lossy(&header[..n]).contains("%PDF-") {
            return Err(AppError::Validation(
                "Selected file does not have a valid %PDF- signature.".into(),
            ));
        }

        let mut hasher = Sha256::new();
        hasher.update(&header[..n]);
        let mut buf = [0u8; 65536];
        loop {
            let read_n = f
                .read(&mut buf)
                .map_err(|e| AppError::Storage(format!("Failed hashing PDF: {}", e)))?;
            if read_n == 0 {
                break;
            }
            hasher.update(&buf[..read_n]);
        }
        let hash = format!("{:x}", hasher.finalize());
        Ok((file_size, hash))
    }

    async fn run_python_asset_extractor(
        pdf_path: &Path,
        out_dir: &Path,
    ) -> Result<PythonAssetReport, AppError> {
        let python_cmd = PythonEngineService::resolve_python_command()
            .map_err(|e| AppError::Internal(e.message))?;
        let engine_dir =
            PythonEngineService::resolve_engine_dir().map_err(|e| AppError::Internal(e.message))?;

        let mut cmd = Command::new(&python_cmd);
        cmd.arg("-m")
            .arg("paper_scraper.extractors.pdf_assets")
            .arg(pdf_path)
            .arg(out_dir)
            .arg("--max-pages")
            .arg(MAX_EXTRACT_PAGES.to_string())
            .arg("--max-assets")
            .arg(MAX_EXTRACT_ASSETS.to_string())
            .env("PYTHONPATH", &engine_dir)
            .env("PYTHONIOENCODING", "utf-8");

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let output = timeout(Duration::from_secs(PYTHON_ASSET_TIMEOUT_SECS), cmd.output())
            .await
            .map_err(|_| AppError::Internal("Python PDF asset extraction timed out".into()))?
            .map_err(|e| AppError::Internal(format!("Failed spawning Python extractor: {}", e)))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::Internal(format!(
                "Python PDF asset extractor failed (status {}): {}",
                output.status,
                stderr.trim()
            )));
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str::<PythonAssetReport>(stdout.trim()).map_err(|e| {
            AppError::Internal(format!(
                "Failed parsing Python PDF asset extractor JSON output: {}",
                e
            ))
        })
    }

    /// Pure-Rust fallback when Python or PyMuPDF is unavailable: extracts page text, figures,
    /// tables, and equations using `lopdf` cleanly without fabricating any items.
    fn extract_assets_rust_fallback(pdf_path: &Path) -> Result<PythonAssetReport, AppError> {
        let doc = Document::load(pdf_path).map_err(|e| {
            AppError::Internal(format!("Failed loading PDF in Rust fallback: {}", e))
        })?;

        if doc.is_encrypted() {
            return Ok(PythonAssetReport {
                status: "encrypted".to_string(),
                page_count: 0,
                is_encrypted: true,
                is_scanned: false,
                pages: Vec::new(),
                assets: Vec::new(),
                warnings: vec![
                    "PDF is encrypted or password-protected and cannot be read automatically."
                        .to_string(),
                ],
            });
        }

        let pages_map = doc.get_pages();
        let total_pages = pages_map.len() as i32;
        let scan_limit = (total_pages as usize).min(MAX_EXTRACT_PAGES);

        let fig_re = Regex::new(r"(?i)^(Fig(?:ure)?\.?\s*(\d+[a-z]?)\s*[:.\-–—]\s*(.+))$").unwrap();
        let tbl_re = Regex::new(r"(?i)^(Tab(?:le)?\.?\s*(\d+[a-z]?)\s*[:.\-–—]\s*(.+))$").unwrap();
        let eq_re = Regex::new(r"\((\d+(?:\.\d+)?)\)\s*$").unwrap();

        let mut pages_out = Vec::new();
        let mut assets_out = Vec::new();
        let mut seen_labels: HashSet<(String, i32)> = HashSet::new();
        let mut total_chars = 0usize;

        for page_num in 1..=scan_limit as u32 {
            let text = doc.extract_text(&[page_num]).unwrap_or_default();
            let trimmed = text.trim().to_string();
            total_chars += trimmed.len();
            if !trimmed.is_empty() {
                pages_out.push(PythonPageText {
                    page_number: page_num as i64,
                    text: trimmed.clone(),
                });
            }

            if assets_out.len() >= MAX_EXTRACT_ASSETS {
                continue;
            }

            for line in trimmed.lines() {
                if assets_out.len() >= MAX_EXTRACT_ASSETS {
                    break;
                }
                let l_clean = line.trim();
                if l_clean.is_empty() {
                    continue;
                }
                if let Some(cap) = fig_re.captures(l_clean) {
                    let num = cap.get(2).map(|m| m.as_str()).unwrap_or("?");
                    let label = format!("Figure {}", num);
                    let clean_cap = Self::clean_pdf_caption(l_clean);
                    let clean_title =
                        Self::format_asset_title(&label, cap.get(3).map(|m| m.as_str()));
                    if seen_labels.insert((label.clone(), page_num as i32)) {
                        assets_out.push(PythonExtractedAsset {
                            asset_type: "figure".to_string(),
                            label: Some(label),
                            title: clean_title,
                            caption: clean_cap,
                            page_number: page_num as i32,
                            image_path: None,
                            table_data: None,
                            snippet_text: None,
                            surrounding_context: Self::surrounding_excerpt(&trimmed, l_clean),
                            extraction_method: "rust_lopdf_caption".to_string(),
                        });
                    }
                } else if let Some(cap) = tbl_re.captures(l_clean) {
                    let num = cap.get(2).map(|m| m.as_str()).unwrap_or("?");
                    let label = format!("Table {}", num);
                    let clean_cap = Self::clean_pdf_caption(l_clean);
                    let clean_title =
                        Self::format_asset_title(&label, cap.get(3).map(|m| m.as_str()));
                    if seen_labels.insert((label.clone(), page_num as i32)) {
                        assets_out.push(PythonExtractedAsset {
                            asset_type: "table".to_string(),
                            label: Some(label),
                            title: clean_title,
                            caption: clean_cap,
                            page_number: page_num as i32,
                            image_path: None,
                            table_data: None,
                            snippet_text: Self::surrounding_excerpt(&trimmed, l_clean),
                            surrounding_context: Self::surrounding_excerpt(&trimmed, l_clean),
                            extraction_method: "rust_lopdf_caption".to_string(),
                        });
                    }
                } else if (l_clean.contains('=') || l_clean.contains('∑'))
                    && l_clean.len() >= 8
                    && l_clean.len() <= 180
                {
                    if let Some(cap) = eq_re.captures(l_clean) {
                        let eq_num = cap.get(1).map(|m| m.as_str()).unwrap_or("?");
                        let label = format!("Eq. ({})", eq_num);
                        if seen_labels.insert((label.clone(), page_num as i32)) {
                            assets_out.push(PythonExtractedAsset {
                                asset_type: "equation".to_string(),
                                label: Some(label.clone()),
                                title: format!("Equation ({})", eq_num),
                                caption: format!("Mathematical formulation on page {}.", page_num),
                                page_number: page_num as i32,
                                image_path: None,
                                table_data: None,
                                snippet_text: Some(l_clean.to_string()),
                                surrounding_context: Self::surrounding_excerpt(&trimmed, l_clean),
                                extraction_method: "rust_lopdf_equation".to_string(),
                            });
                        }
                    }
                }
            }
        }

        let is_scanned = total_pages > 0 && total_chars < 60;
        let mut warnings = Vec::new();
        if is_scanned {
            warnings.push(
                "PDF contains very little extractable text; pages may be scanned images requiring OCR."
                    .to_string(),
            );
        }

        Ok(PythonAssetReport {
            status: if is_scanned {
                "ocr_required".to_string()
            } else {
                "ok".to_string()
            },
            page_count: total_pages,
            is_encrypted: false,
            is_scanned,
            pages: pages_out,
            assets: assets_out,
            warnings,
        })
    }

    fn extract_assets_from_plain_pages(pages: &[PythonPageText]) -> Vec<PythonExtractedAsset> {
        let fig_re = Regex::new(r"(?i)^(Fig(?:ure)?\.?\s*(\d+[a-z]?)\s*[:.\-–—]\s*(.+))$").unwrap();
        let tbl_re = Regex::new(r"(?i)^(Tab(?:le)?\.?\s*(\d+[a-z]?)\s*[:.\-–—]\s*(.+))$").unwrap();
        let eq_re = Regex::new(r"\((\d+(?:\.\d+)?)\)\s*$").unwrap();

        let mut assets_out = Vec::new();
        let mut seen_labels: HashSet<(String, i32)> = HashSet::new();

        for page in pages {
            if assets_out.len() >= MAX_EXTRACT_ASSETS {
                break;
            }
            let trimmed = page.text.trim();
            if trimmed.is_empty() {
                continue;
            }
            for line in trimmed.lines() {
                if assets_out.len() >= MAX_EXTRACT_ASSETS {
                    break;
                }
                let l_clean = line.trim();
                if l_clean.is_empty() {
                    continue;
                }
                if let Some(cap) = fig_re.captures(l_clean) {
                    let num = cap.get(2).map(|m| m.as_str()).unwrap_or("?");
                    let label = format!("Figure {}", num);
                    let clean_cap = Self::clean_pdf_caption(l_clean);
                    let clean_title =
                        Self::format_asset_title(&label, cap.get(3).map(|m| m.as_str()));
                    if seen_labels.insert((label.clone(), page.page_number as i32)) {
                        assets_out.push(PythonExtractedAsset {
                            asset_type: "figure".to_string(),
                            label: Some(label),
                            title: clean_title,
                            caption: clean_cap,
                            page_number: page.page_number as i32,
                            image_path: None,
                            table_data: None,
                            snippet_text: None,
                            surrounding_context: Self::surrounding_excerpt(trimmed, l_clean),
                            extraction_method: "ocr_caption".to_string(),
                        });
                    }
                } else if let Some(cap) = tbl_re.captures(l_clean) {
                    let num = cap.get(2).map(|m| m.as_str()).unwrap_or("?");
                    let label = format!("Table {}", num);
                    let clean_cap = Self::clean_pdf_caption(l_clean);
                    let clean_title =
                        Self::format_asset_title(&label, cap.get(3).map(|m| m.as_str()));
                    if seen_labels.insert((label.clone(), page.page_number as i32)) {
                        assets_out.push(PythonExtractedAsset {
                            asset_type: "table".to_string(),
                            label: Some(label),
                            title: clean_title,
                            caption: clean_cap,
                            page_number: page.page_number as i32,
                            image_path: None,
                            table_data: None,
                            snippet_text: Self::surrounding_excerpt(trimmed, l_clean),
                            surrounding_context: Self::surrounding_excerpt(trimmed, l_clean),
                            extraction_method: "ocr_caption".to_string(),
                        });
                    }
                } else if (l_clean.contains('=') || l_clean.contains('∑') || l_clean.contains('$'))
                    && l_clean.len() >= 8
                    && l_clean.len() <= 200
                {
                    if let Some(cap) = eq_re.captures(l_clean) {
                        let eq_num = cap.get(1).map(|m| m.as_str()).unwrap_or("?");
                        let label = format!("Eq. ({})", eq_num);
                        if seen_labels.insert((label.clone(), page.page_number as i32)) {
                            assets_out.push(PythonExtractedAsset {
                                asset_type: "equation".to_string(),
                                label: Some(label.clone()),
                                title: format!("Equation ({})", eq_num),
                                caption: format!(
                                    "Mathematical formulation on page {}.",
                                    page.page_number
                                ),
                                page_number: page.page_number as i32,
                                image_path: None,
                                table_data: None,
                                snippet_text: Some(l_clean.to_string()),
                                surrounding_context: Self::surrounding_excerpt(trimmed, l_clean),
                                extraction_method: "ocr_equation".to_string(),
                            });
                        }
                    }
                }
            }
        }
        assets_out
    }

    fn clean_pdf_caption(raw: &str) -> String {
        let mut s = Regex::new(r"(\w)-\s+(\w)")
            .map(|r| r.replace_all(raw.trim(), "$1$2").into_owned())
            .unwrap_or_else(|_| raw.trim().to_string());
        s = s.split_whitespace().collect::<Vec<_>>().join(" ");
        for (pat, rep) in [
            (" .", "."),
            (" ,", ","),
            (" :", ":"),
            (" ;", ";"),
            (" )", ")"),
            ("( ", "("),
        ] {
            s = s.replace(pat, rep);
        }
        const MAX_CAP: usize = 320;
        if s.chars().count() <= MAX_CAP {
            return s;
        }
        let prefix: String = s.chars().take(MAX_CAP).collect();
        if let Some(dot_idx) = prefix.rfind(". ") {
            if dot_idx >= 48 {
                return prefix[..=dot_idx].trim().to_string();
            }
        }
        format!("{}...", prefix.trim_end())
    }

    fn format_asset_title(label: &str, suffix_opt: Option<&str>) -> String {
        let _ = suffix_opt;
        label.to_string()
    }

    fn find_matching_anchor_line<'a>(
        asset: &PythonExtractedAsset,
        lines: &'a [OcrTextLine],
    ) -> Option<&'a OcrTextLine> {
        if lines.is_empty() {
            return None;
        }
        let label = asset.label.as_deref().unwrap_or(&asset.title);
        let num_token = label
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '.')
            .filter(|s| s.chars().any(|ch| ch.is_ascii_digit()))
            .last()
            .unwrap_or("");

        match asset.asset_type.as_str() {
            "figure" => {
                let target_re = if !num_token.is_empty() {
                    Regex::new(&format!(
                        r"(?i)\bfig(?:ure)?\.?\s*{}\b",
                        regex::escape(num_token)
                    ))
                    .ok()
                } else {
                    None
                };
                if let Some(re) = target_re {
                    if let Some(found) = lines.iter().find(|l| re.is_match(&l.text)) {
                        return Some(found);
                    }
                }
            }
            "table" => {
                let target_re = if !num_token.is_empty() {
                    Regex::new(&format!(
                        r"(?i)\btab(?:le)?\.?\s*{}\b",
                        regex::escape(num_token)
                    ))
                    .ok()
                } else {
                    None
                };
                if let Some(re) = target_re {
                    if let Some(found) = lines.iter().find(|l| re.is_match(&l.text)) {
                        return Some(found);
                    }
                }
            }
            "equation" => {
                if !num_token.is_empty() {
                    let needle = format!("({})", num_token);
                    if let Some(found) = lines.iter().find(|l| {
                        let t = l.text.trim();
                        t.ends_with(&needle) || t.contains(&needle)
                    }) {
                        return Some(found);
                    }
                }
                if let Some(ref snip) = asset.snippet_text {
                    let probe: String = snip.chars().take(18).collect();
                    if probe.len() >= 6 {
                        if let Some(found) = lines.iter().find(|l| l.text.contains(&probe)) {
                            return Some(found);
                        }
                    }
                }
            }
            _ => {}
        }

        let cap_probe: String = asset.caption.chars().take(28).collect();
        if cap_probe.len() >= 8 {
            if let Some(found) = lines
                .iter()
                .find(|l| l.text.to_lowercase().contains(&cap_probe.to_lowercase()))
            {
                return Some(found);
            }
        }
        None
    }

    fn surrounding_excerpt(page_text: &str, needle: &str) -> Option<String> {
        let pos = page_text.find(needle)?;
        let start = page_text[..pos]
            .char_indices()
            .rev()
            .nth(180)
            .map(|(idx, _)| idx)
            .unwrap_or(0);
        let end = page_text[pos..]
            .char_indices()
            .nth(needle.chars().count() + 220)
            .map(|(idx, _)| pos + idx)
            .unwrap_or(page_text.len());
        Some(
            page_text[start..end]
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" "),
        )
    }

    fn encode_verified_asset_image(root_dir: &Path, image_path: &Path) -> Result<String, AppError> {
        let canon_root = root_dir
            .canonicalize()
            .map_err(|e| AppError::Storage(format!("Asset directory unavailable: {}", e)))?;
        let canon_img = image_path
            .canonicalize()
            .map_err(|e| AppError::Storage(format!("Extracted image missing: {}", e)))?;
        if !canon_img.starts_with(&canon_root) {
            return Err(AppError::Validation(
                "Access denied: asset image path is outside managed literature assets directory."
                    .into(),
            ));
        }
        let bytes = fs::read(&canon_img)
            .map_err(|e| AppError::Storage(format!("Failed reading asset image: {}", e)))?;
        let mime = match canon_img
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref()
        {
            Some("jpg") | Some("jpeg") => "image/jpeg",
            _ => "image/png",
        };
        Ok(format!("data:{};base64,{}", mime, BASE64.encode(bytes)))
    }

    fn replace_paper_assets_in_db(
        conn: &mut Connection,
        paper_id: &str,
        assets: &[LiteratureExtractedAsset],
    ) -> Result<(), AppError> {
        let tx = conn
            .transaction()
            .map_err(|e| AppError::Database(e.to_string()))?;
        tx.execute(
            "DELETE FROM literature_extracted_assets WHERE paper_id = ?1",
            params![paper_id],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        for a in assets {
            let table_json = a
                .table_data
                .as_ref()
                .and_then(|t| serde_json::to_string(t).ok());
            let takeaways_json =
                serde_json::to_string(&a.ai_takeaways).unwrap_or_else(|_| "[]".to_string());
            tx.execute(
                "INSERT INTO literature_extracted_assets (
                    id, paper_id, asset_type, label, title, caption, page_number,
                    image_path, table_json, snippet_text, surrounding_context,
                    ai_explanation, ai_takeaways_json, ai_model, extraction_method,
                    created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
                params![
                    a.id,
                    a.paper_id,
                    a.asset_type,
                    a.label,
                    a.title,
                    a.caption,
                    a.page_number,
                    a.image_path,
                    table_json,
                    a.snippet_text,
                    a.surrounding_context,
                    a.ai_explanation,
                    takeaways_json,
                    a.ai_model,
                    a.extraction_method,
                    a.created_at,
                    a.updated_at,
                ],
            )
            .map_err(|e| AppError::Database(e.to_string()))?;
        }

        tx.commit().map_err(|e| AppError::Database(e.to_string()))
    }

    fn upsert_paper_explanation(
        conn: &Connection,
        exp: &LiteraturePaperExplanation,
    ) -> Result<(), AppError> {
        let matrix_json = exp
            .matrix_row
            .as_ref()
            .and_then(|m| serde_json::to_string(m).ok());
        let notes_json = serde_json::to_string(&exp.notes).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "INSERT OR REPLACE INTO literature_paper_explanations (
                paper_id, audience_level, simple_summary, problem_statement,
                methodology_explained, findings_explained, limitations_explained,
                real_world_takeaway, matrix_row_json, notes_json, model_id, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                exp.paper_id,
                exp.audience_level,
                exp.simple_summary,
                exp.problem_statement,
                exp.methodology_explained,
                exp.findings_explained,
                exp.limitations_explained,
                exp.real_world_takeaway,
                matrix_json,
                notes_json,
                exp.model_id,
                exp.updated_at,
            ],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        Ok(())
    }

    fn row_to_asset(row: &rusqlite::Row<'_>) -> rusqlite::Result<LiteratureExtractedAsset> {
        let table_json: Option<String> = row.get(8)?;
        let takeaways_json: Option<String> = row.get(12)?;
        Ok(LiteratureExtractedAsset {
            id: row.get(0)?,
            paper_id: row.get(1)?,
            asset_type: row.get(2)?,
            label: row.get(3)?,
            title: row.get(4)?,
            caption: row.get(5)?,
            page_number: row.get(6)?,
            image_path: row.get(7)?,
            table_data: table_json
                .as_deref()
                .and_then(|s| serde_json::from_str::<Vec<Vec<String>>>(s).ok()),
            snippet_text: row.get(9)?,
            surrounding_context: row.get(10)?,
            ai_explanation: row.get(11)?,
            ai_takeaways: takeaways_json
                .as_deref()
                .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
                .unwrap_or_default(),
            ai_model: row.get(13)?,
            extraction_method: row.get(14)?,
            created_at: row.get(15)?,
            updated_at: row.get(16)?,
        })
    }

    fn build_report(
        paper_id: &str,
        page_count: i32,
        is_encrypted: bool,
        ocr_required: bool,
        method: &str,
        indexed_chunks: usize,
        assets: Vec<LiteratureExtractedAsset>,
        warnings: Vec<String>,
    ) -> LiteratureAssetExtractionReport {
        let figure_count = assets.iter().filter(|a| a.asset_type == "figure").count();
        let table_count = assets.iter().filter(|a| a.asset_type == "table").count();
        let equation_count = assets.iter().filter(|a| a.asset_type == "equation").count();
        LiteratureAssetExtractionReport {
            paper_id: paper_id.to_string(),
            page_count,
            is_encrypted,
            ocr_required,
            extraction_method: method.to_string(),
            indexed_chunks,
            figure_count,
            table_count,
            equation_count,
            assets,
            warnings,
        }
    }

    pub(crate) fn hydrate_missing_paper_chunks(db: &Database, paper_ids: &[String]) {
        let paths: Vec<(String, String)> = {
            let Ok(conn) = db.lock() else {
                return;
            };
            paper_ids
                .iter()
                .take(6)
                .filter_map(|pid| {
                    PaperRepository::get_by_id(&conn, pid)
                        .ok()
                        .flatten()
                        .and_then(|p| {
                            p.local_pdf_path
                                .filter(|s| !s.trim().is_empty())
                                .map(|path| (p.id, path))
                        })
                })
                .collect()
        };
        for (pid, path_str) in paths {
            let p = PathBuf::from(&path_str);
            if p.is_file() {
                let _ = AiRagService::index_paper_pdf(db, &pid, &p);
            }
        }
    }

    pub(crate) fn collect_papers_passages(
        conn: &Connection,
        paper_ids: &[String],
        chunks_per_paper: usize,
        snippet_chars: usize,
    ) -> Result<(Vec<String>, Vec<String>, Vec<AiChunkCitation>), AppError> {
        const MAX_TOTAL_PASSAGE_CHARS: usize = 5600;
        let mut passages = Vec::new();
        let mut cited_paper_ids = Vec::new();
        let mut titles = Vec::new();
        let mut total_chars = 0usize;

        for pid in paper_ids.iter().take(10) {
            if let Some(paper) = PaperRepository::get_by_id(conn, pid)
                .map_err(|e| AppError::Database(e.to_string()))?
            {
                cited_paper_ids.push(paper.id.clone());
                let year = paper
                    .publication_year
                    .map(|y| y.to_string())
                    .unwrap_or_else(|| "n.d.".to_string());
                titles.push(format!("- [{} ({})] {}", paper.title, year, paper.id));
                let mut added_for_paper = 0usize;

                if let Some(abs) = paper
                    .abstract_text
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    if total_chars < MAX_TOTAL_PASSAGE_CHARS {
                        let snippet: String = abs.chars().take(700).collect();
                        total_chars += snippet.len();
                        added_for_paper += 1;
                        passages.push(AiChunkCitation {
                            chunk_id: format!("abs_{}", paper.id),
                            paper_id: paper.id.clone(),
                            paper_title: paper.title.clone(),
                            page_number: 1,
                            section_heading: Some("Abstract".to_string()),
                            snippet,
                            score: 0.9,
                        });
                    }
                }

                let chunks =
                    AiRepository::get_chunks_for_paper(conn, &paper.id).unwrap_or_default();
                for chunk in chunks.into_iter().take(chunks_per_paper) {
                    if total_chars >= MAX_TOTAL_PASSAGE_CHARS {
                        break;
                    }
                    let snippet: String = chunk.content_text.chars().take(snippet_chars).collect();
                    total_chars += snippet.len();
                    added_for_paper += 1;
                    passages.push(AiChunkCitation {
                        chunk_id: chunk.id,
                        paper_id: paper.id.clone(),
                        paper_title: paper.title.clone(),
                        page_number: chunk.page_number,
                        section_heading: chunk.section_heading,
                        snippet,
                        score: 0.85,
                    });
                }

                // Fallback 1: hydrate from cached OCR pages (`pdf_ocr_pages`) if RAG chunks were empty
                if added_for_paper == 0 {
                    if let Ok(ocr_pages) =
                        crate::repositories::OcrRepository::get_cached_pages_by_paper(
                            conn, &paper.id,
                        )
                    {
                        for page in ocr_pages.into_iter().take(chunks_per_paper.max(2)) {
                            let trimmed = page.text.trim();
                            if trimmed.is_empty() || total_chars >= MAX_TOTAL_PASSAGE_CHARS {
                                continue;
                            }
                            let snippet: String = trimmed.chars().take(snippet_chars).collect();
                            total_chars += snippet.len();
                            added_for_paper += 1;
                            passages.push(AiChunkCitation {
                                chunk_id: format!("ocr_{}_{}", paper.id, page.page_number),
                                paper_id: paper.id.clone(),
                                paper_title: paper.title.clone(),
                                page_number: page.page_number,
                                section_heading: Some(format!("OCR Page {}", page.page_number)),
                                snippet,
                                score: 0.8,
                            });
                        }
                    }
                }

                // Fallback 2: hydrate from persisted asset captions / surrounding context
                if added_for_paper == 0 {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT title, page_number, caption, surrounding_context
                         FROM literature_extracted_assets
                         WHERE paper_id = ?1
                         ORDER BY page_number ASC
                         LIMIT 3",
                    ) {
                        if let Ok(rows) = stmt.query_map([&paper.id], |r| {
                            Ok((
                                r.get::<_, String>(0)?,
                                r.get::<_, i64>(1)?,
                                r.get::<_, String>(2)?,
                                r.get::<_, Option<String>>(3)?,
                            ))
                        }) {
                            for (idx, row) in rows.flatten().enumerate() {
                                if total_chars >= MAX_TOTAL_PASSAGE_CHARS {
                                    break;
                                }
                                let body = row
                                    .3
                                    .filter(|s| !s.trim().is_empty())
                                    .unwrap_or_else(|| row.2.clone());
                                let snippet: String = body.chars().take(snippet_chars).collect();
                                if snippet.trim().is_empty() {
                                    continue;
                                }
                                total_chars += snippet.len();
                                passages.push(AiChunkCitation {
                                    chunk_id: format!("asset_ctx_{}_{}", paper.id, idx),
                                    paper_id: paper.id.clone(),
                                    paper_title: paper.title.clone(),
                                    page_number: row.1,
                                    section_heading: Some(row.0),
                                    snippet,
                                    score: 0.72,
                                });
                            }
                        }
                    }
                }
            }
        }
        Ok((cited_paper_ids, titles, passages))
    }

    fn build_grounding_citations(
        paper: &Paper,
        chunks: &[crate::domain::ai::AiPaperChunk],
        assets: &[LiteratureExtractedAsset],
    ) -> Vec<AiChunkCitation> {
        let mut out = Vec::new();
        if let Some(abs) = paper
            .abstract_text
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            out.push(AiChunkCitation {
                chunk_id: format!("abstract_{}", paper.id),
                paper_id: paper.id.clone(),
                paper_title: paper.title.clone(),
                page_number: 1,
                section_heading: Some("Abstract".to_string()),
                snippet: abs.chars().take(1200).collect(),
                score: 1.0,
            });
        }
        for chunk in chunks.iter().take(12) {
            out.push(AiChunkCitation {
                chunk_id: chunk.id.clone(),
                paper_id: paper.id.clone(),
                paper_title: paper.title.clone(),
                page_number: chunk.page_number,
                section_heading: chunk.section_heading.clone(),
                snippet: chunk.content_text.chars().take(900).collect(),
                score: 0.9,
            });
        }
        for asset in assets.iter().take(6) {
            if !asset.caption.trim().is_empty() {
                out.push(AiChunkCitation {
                    chunk_id: format!("asset_cap_{}", asset.id),
                    paper_id: paper.id.clone(),
                    paper_title: paper.title.clone(),
                    page_number: asset.page_number as i64,
                    section_heading: Some(asset.title.clone()),
                    snippet: asset.caption.clone(),
                    score: 0.85,
                });
            }
        }
        out
    }

    fn normalize_audience_level(level: &str) -> String {
        match level.trim().to_ascii_lowercase().as_str() {
            "beginner" | "simple" => "beginner".to_string(),
            "expert" | "technical" => "expert".to_string(),
            _ => "researcher".to_string(),
        }
    }

    pub(crate) fn extract_json_object(raw: &str) -> Option<Value> {
        let cleaned = raw
            .trim()
            .trim_start_matches("```json")
            .trim_start_matches("```")
            .trim_end_matches("```")
            .trim();
        if let Ok(v) = serde_json::from_str::<Value>(cleaned) {
            return Some(v);
        }
        if let (Some(start), Some(end)) = (cleaned.find('{'), cleaned.rfind('}')) {
            if end > start {
                if let Ok(v) = serde_json::from_str::<Value>(&cleaned[start..=end]) {
                    return Some(v);
                }
            }
        }
        // Recover JSON objects missing a single trailing closing brace after an array/string
        if let Some(start) = cleaned.find('{') {
            let candidate = cleaned[start..].trim().trim_end_matches(',').trim();
            if !candidate.ends_with('}') {
                if let Ok(v) = serde_json::from_str::<Value>(&format!("{}}}", candidate)) {
                    return Some(v);
                }
            }
        }
        None
    }

    pub(crate) fn str_field(val: &Value, key: &str, fallback: &str) -> String {
        val.get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback)
            .to_string()
    }

    fn parse_paper_explanation_json(
        raw: &str,
        paper_id: &str,
        level: &str,
        model_id: &str,
    ) -> LiteraturePaperExplanation {
        let now = Utc::now().to_rfc3339();
        if let Some(v) = Self::extract_json_object(raw) {
            let matrix_row = v.get("matrix_row").map(|m| LiteratureMatrixRow {
                objective: Self::str_field(m, "objective", "Not reported in extracted excerpts"),
                objective_page: m
                    .get("objective_page")
                    .and_then(|p| p.as_i64())
                    .map(|p| p as i32),
                methodology: Self::str_field(
                    m,
                    "methodology",
                    "Not reported in extracted excerpts",
                ),
                methodology_page: m
                    .get("methodology_page")
                    .and_then(|p| p.as_i64())
                    .map(|p| p as i32),
                dataset_or_scope: Self::str_field(
                    m,
                    "dataset_or_scope",
                    "Not reported in extracted excerpts",
                ),
                dataset_page: m
                    .get("dataset_page")
                    .and_then(|p| p.as_i64())
                    .map(|p| p as i32),
                metrics: Self::str_field(m, "metrics", "Not reported in extracted excerpts"),
                metrics_page: m
                    .get("metrics_page")
                    .and_then(|p| p.as_i64())
                    .map(|p| p as i32),
                limitations: Self::str_field(
                    m,
                    "limitations",
                    "Not reported in extracted excerpts",
                ),
                limitations_page: m
                    .get("limitations_page")
                    .and_then(|p| p.as_i64())
                    .map(|p| p as i32),
                verbatim_evidence: Self::str_field(
                    m,
                    "verbatim_evidence",
                    "No verbatim quote extracted",
                ),
                evidence_page: m
                    .get("evidence_page")
                    .and_then(|p| p.as_i64())
                    .map(|p| p as i32),
            });

            let notes: Vec<LiteratureExtractedNote> = v
                .get("notes")
                .and_then(|arr| arr.as_array())
                .map(|arr| {
                    arr.iter()
                        .enumerate()
                        .filter_map(|(idx, item)| {
                            let quote = Self::str_field(item, "quote", "");
                            let explanation = Self::str_field(item, "explanation", "");
                            if quote.is_empty() && explanation.is_empty() {
                                return None;
                            }
                            Some(LiteratureExtractedNote {
                                id: format!("note_{}_{}", paper_id, idx + 1),
                                paper_id: paper_id.to_string(),
                                quote: if quote.is_empty() {
                                    explanation.clone()
                                } else {
                                    quote
                                },
                                note_type: Self::str_field(item, "note_type", "Methodology"),
                                explanation: if explanation.is_empty() {
                                    "Extracted from paper text.".to_string()
                                } else {
                                    explanation
                                },
                                page_number: item
                                    .get("page_number")
                                    .and_then(|p| p.as_i64())
                                    .unwrap_or(1)
                                    .max(1) as i32,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();

            LiteraturePaperExplanation {
                paper_id: paper_id.to_string(),
                audience_level: level.to_string(),
                simple_summary: Self::str_field(&v, "simple_summary", raw.trim()),
                problem_statement: Self::str_field(
                    &v,
                    "problem_statement",
                    "Not explicitly detailed in extracted passages.",
                ),
                methodology_explained: Self::str_field(
                    &v,
                    "methodology_explained",
                    "Not explicitly detailed in extracted passages.",
                ),
                findings_explained: Self::str_field(
                    &v,
                    "findings_explained",
                    "Not explicitly detailed in extracted passages.",
                ),
                limitations_explained: Self::str_field(
                    &v,
                    "limitations_explained",
                    "Not explicitly reported in extracted passages.",
                ),
                real_world_takeaway: Self::str_field(
                    &v,
                    "real_world_takeaway",
                    "See methodology and findings above.",
                ),
                matrix_row,
                notes,
                model_id: Some(model_id.to_string()),
                updated_at: now,
                warning: None,
            }
        } else {
            LiteraturePaperExplanation {
                paper_id: paper_id.to_string(),
                audience_level: level.to_string(),
                simple_summary: raw.trim().to_string(),
                problem_statement: "See AI explanation summary above.".to_string(),
                methodology_explained: "See AI explanation summary above.".to_string(),
                findings_explained: "See AI explanation summary above.".to_string(),
                limitations_explained: "Not separately structured by the model.".to_string(),
                real_world_takeaway: "Review the paper summary and extracted figures/tables.".to_string(),
                matrix_row: None,
                notes: Vec::new(),
                model_id: Some(model_id.to_string()),
                updated_at: now,
                warning: Some("AI model returned plain prose rather than structured JSON; displayed full explanation directly.".into()),
            }
        }
    }

    fn parse_asset_explanation_json(raw: &str) -> (String, Vec<String>) {
        if let Some(v) = Self::extract_json_object(raw) {
            let exp = Self::str_field(&v, "explanation", raw.trim());
            let takeaways = v
                .get("takeaways")
                .and_then(|arr| arr.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| item.as_str().map(str::trim).filter(|s| !s.is_empty()))
                        .map(str::to_string)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            return (exp, takeaways);
        }
        (raw.trim().to_string(), Vec::new())
    }

    fn parse_research_gaps_json(raw: &str) -> Vec<LiteratureResearchGap> {
        if let Some(v) = Self::extract_json_object(raw) {
            if let Some(arr) = v.get("gaps").and_then(|g| g.as_array()) {
                let gaps: Vec<LiteratureResearchGap> = arr
                    .iter()
                    .enumerate()
                    .filter_map(|(idx, item)| {
                        let title = Self::str_field(item, "gap_title", "");
                        if title.is_empty() {
                            return None;
                        }
                        let papers = item
                            .get("supporting_papers")
                            .and_then(|a| a.as_array())
                            .map(|a| {
                                a.iter()
                                    .filter_map(|s| s.as_str().map(str::to_string))
                                    .collect()
                            })
                            .unwrap_or_default();
                        let citations = item
                            .get("page_citations")
                            .and_then(|a| a.as_array())
                            .map(|a| {
                                a.iter()
                                    .filter_map(|s| s.as_str().map(str::to_string))
                                    .collect()
                            })
                            .unwrap_or_default();
                        Some(LiteratureResearchGap {
                            id: format!("gap_{}", idx + 1),
                            gap_title: title,
                            rationale: Self::str_field(
                                item,
                                "rationale",
                                "Identified from analyzed paper limitations.",
                            ),
                            frequency_label: Self::str_field(
                                item,
                                "frequency_label",
                                "Cross-paper observation",
                            ),
                            supporting_papers: papers,
                            page_citations: citations,
                        })
                    })
                    .collect();
                if !gaps.is_empty() {
                    return gaps;
                }
            }
        }

        vec![LiteratureResearchGap {
            id: "gap_1".to_string(),
            gap_title: "AI Gap Synthesis Summary".to_string(),
            rationale: raw.trim().to_string(),
            frequency_label: "Synthesized from active collection".to_string(),
            supporting_papers: Vec::new(),
            page_citations: Vec::new(),
        }]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::content::{Content, Operation};
    use lopdf::{dictionary, Object, Stream};
    use tempfile::tempdir;

    fn build_sample_pdf(path: &Path) {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica",
        });
        let resources_id = doc.add_object(dictionary! {
            "Font" => dictionary! { "F1" => font_id },
        });
        let content = Content {
            operations: vec![
                Operation::new("BT", vec![]),
                Operation::new("Tf", vec!["F1".into(), 12.into()]),
                Operation::new("Td", vec![50.into(), 740.into()]),
                Operation::new(
                    "Tj",
                    vec![Object::string_literal(
                        "Figure 1: Neural Architecture Diagram",
                    )],
                ),
                Operation::new("ET", vec![]),
                Operation::new("BT", vec![]),
                Operation::new("Tf", vec!["F1".into(), 12.into()]),
                Operation::new("Td", vec![50.into(), 660.into()]),
                Operation::new(
                    "Tj",
                    vec![Object::string_literal(
                        "Table 1: Benchmark Accuracy Across Splits",
                    )],
                ),
                Operation::new("ET", vec![]),
                Operation::new("BT", vec![]),
                Operation::new("Tf", vec!["F1".into(), 12.into()]),
                Operation::new("Td", vec![50.into(), 580.into()]),
                Operation::new(
                    "Tj",
                    vec![Object::string_literal("L = alpha * x + beta (1)")],
                ),
                Operation::new("ET", vec![]),
            ],
        };
        let content_id = doc.add_object(Stream::new(dictionary! {}, content.encode().unwrap()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
            "Contents" => content_id,
            "Resources" => resources_id,
        });
        let pages = dictionary! {
            "Type" => "Pages",
            "Kids" => vec![page_id.into()],
            "Count" => 1,
        };
        doc.objects.insert(pages_id, Object::Dictionary(pages));
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);
        doc.save(path).unwrap();
    }

    #[test]
    fn test_rust_pdf_asset_fallback_extracts_figures_tables_and_equations() {
        let dir = tempdir().unwrap();
        let pdf_path = dir.path().join("sample.pdf");
        build_sample_pdf(&pdf_path);

        let report = LiteratureAssetService::extract_assets_rust_fallback(&pdf_path).unwrap();
        assert_eq!(report.page_count, 1);
        assert!(!report.is_encrypted);
        assert!(!report.is_scanned);
        assert!(report
            .assets
            .iter()
            .any(|a| a.asset_type == "figure" && a.title == "Figure 1"));
        assert!(report
            .assets
            .iter()
            .any(|a| a.asset_type == "table" && a.title == "Table 1"));
        assert!(report
            .assets
            .iter()
            .any(|a| a.asset_type == "equation" && a.label.as_deref() == Some("Eq. (1)")));
    }

    #[test]
    fn test_encode_verified_asset_image_blocks_path_traversal() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("assets");
        let inside = root.join("paper1").join("fig1.png");
        let outside = dir.path().join("secret.png");
        fs::create_dir_all(inside.parent().unwrap()).unwrap();
        fs::write(&inside, b"\x89PNG\r\n\x1a\n").unwrap();
        fs::write(&outside, b"top-secret").unwrap();

        let ok = LiteratureAssetService::encode_verified_asset_image(&root, &inside).unwrap();
        assert!(ok.starts_with("data:image/png;base64,"));

        let err = LiteratureAssetService::encode_verified_asset_image(&root, &outside).unwrap_err();
        assert!(err
            .to_string()
            .contains("outside managed literature assets directory"));
    }

    #[test]
    fn test_parse_paper_explanation_json_handles_fences() {
        let raw = "```json\n{\"simple_summary\":\"Clear overview\",\"problem_statement\":\"Gap A\",\"methodology_explained\":\"Method B\",\"findings_explained\":\"95% F1\",\"limitations_explained\":\"Small sample\",\"real_world_takeaway\":\"Deployable\",\"matrix_row\":{\"objective\":\"Obj\",\"objective_page\":1,\"methodology\":\"CNN\",\"methodology_page\":2,\"dataset_or_scope\":\"CIFAR\",\"dataset_page\":3,\"metrics\":\"95%\",\"metrics_page\":4,\"limitations\":\"Latency\",\"limitations_page\":6,\"verbatim_evidence\":\"We achieve 95%\",\"evidence_page\":4},\"notes\":[{\"quote\":\"We achieve 95%\",\"note_type\":\"Result\",\"explanation\":\"Strong accuracy\",\"page_number\":4}]}\n```";
        let parsed =
            LiteratureAssetService::parse_paper_explanation_json(raw, "p1", "beginner", "gpt-test");
        assert_eq!(parsed.simple_summary, "Clear overview");
        assert_eq!(parsed.audience_level, "beginner");
        assert!(parsed.matrix_row.is_some());
        assert_eq!(parsed.notes.len(), 1);
        assert_eq!(parsed.notes[0].page_number, 4);
    }

    #[test]
    fn test_sqlite_asset_and_explanation_persistence() {
        let db = Database::open_in_memory().unwrap();
        let now = Utc::now().to_rfc3339();
        {
            let conn = db.lock().unwrap();
            conn.execute(
                "INSERT INTO papers (id, title, clean_title_key, language, citation_count, reference_count, is_open_access, has_file, metadata_confidence, is_saved, created_at, updated_at)
                 VALUES ('p1', 'Test Paper', 'test_paper', 'en', 0, 0, 1, 1, 'pdf_extracted', 1, ?1, ?1)",
                params![now],
            ).unwrap();
        }

        let asset = LiteratureExtractedAsset {
            id: "a1".into(),
            paper_id: "p1".into(),
            asset_type: "figure".into(),
            label: Some("Figure 1".into()),
            title: "Figure 1".into(),
            caption: "Figure 1: Pipeline overview".into(),
            page_number: 2,
            image_path: None,
            table_data: None,
            snippet_text: None,
            surrounding_context: Some("See Figure 1 on page 2.".into()),
            ai_explanation: Some("Shows the 3-stage pipeline.".into()),
            ai_takeaways: vec!["Stage 1 extracts PDF text".into()],
            ai_model: Some("local-qwen".into()),
            extraction_method: "python_pymupdf".into(),
            created_at: now.clone(),
            updated_at: now.clone(),
        };

        {
            let mut conn = db.lock().unwrap();
            LiteratureAssetService::replace_paper_assets_in_db(&mut conn, "p1", &[asset]).unwrap();
        }

        let loaded = LiteratureAssetService::list_paper_assets(&db, "p1").unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].caption, "Figure 1: Pipeline overview");

        let exp = LiteraturePaperExplanation {
            paper_id: "p1".into(),
            audience_level: "beginner".into(),
            simple_summary: "Plain summary".into(),
            problem_statement: "Problem".into(),
            methodology_explained: "Method".into(),
            findings_explained: "Findings".into(),
            limitations_explained: "Limits".into(),
            real_world_takeaway: "Takeaway".into(),
            matrix_row: None,
            notes: Vec::new(),
            model_id: Some("local-qwen".into()),
            updated_at: now,
            warning: None,
        };
        {
            let conn = db.lock().unwrap();
            LiteratureAssetService::upsert_paper_explanation(&conn, &exp).unwrap();
        }
        let fetched = LiteratureAssetService::get_paper_explanation(&db, "p1", "beginner")
            .unwrap()
            .unwrap();
        assert_eq!(fetched.simple_summary, "Plain summary");
    }

    #[test]
    fn test_clean_pdf_caption_trims_glued_body_paragraphs() {
        let noisy = "Fig. 1 . The motivation and the core idea of this paper. We apply contrastive learning or consistency constraint between features auto- matically across views. A classical method for involving in unlabeled images is the self-labeling algorithm which keeps repeating multiple paragraphs of body text well past the caption boundary.";
        let cleaned = LiteratureAssetService::clean_pdf_caption(noisy);
        assert!(cleaned.starts_with("Fig. 1."));
        assert!(cleaned.contains("automatically"));
        assert!(cleaned.len() <= 325);
        assert!(!cleaned.contains("repeating multiple paragraphs"));
    }

    #[test]
    fn test_collect_papers_passages_hydrates_from_ocr_pages_and_captions() {
        let db = Database::open_in_memory().unwrap();
        let now = Utc::now().to_rfc3339();
        {
            let conn = db.lock().unwrap();
            conn.execute(
                "INSERT INTO papers (id, title, clean_title_key, language, citation_count, reference_count, is_open_access, has_file, metadata_confidence, is_saved, created_at, updated_at)
                 VALUES ('p_ocr', 'Scanned Neural Study', 'scanned_neural_study', 'en', 0, 0, 1, 1, 'pdf_extracted', 1, ?1, ?1)",
                params![now],
            ).unwrap();
            let ocr_page = crate::domain::ocr::OcrPageResult {
                page_number: 1,
                text: "Section 1 Introduction: Contrastive consistency improves boundary recall by 4.2%."
                    .to_string(),
                word_count: 10,
                char_count: 81,
                confidence: Some(0.95),
                ocr_engine: "winrt_ocr".to_string(),
                language_tag: "en-US".to_string(),
                lines: Vec::new(),
                image_width: None,
                image_height: None,
                from_cache: false,
            };
            crate::repositories::OcrRepository::upsert_page(
                &conn,
                "hash_ocr_p",
                Some("p_ocr"),
                &ocr_page,
            )
            .unwrap();

            let conn_ref = &*conn;
            let (cited, _, passages) = LiteratureAssetService::collect_papers_passages(
                conn_ref,
                &["p_ocr".to_string()],
                2,
                650,
            )
            .unwrap();
            assert_eq!(cited, vec!["p_ocr"]);
            assert_eq!(passages.len(), 1);
            assert!(passages[0].snippet.contains("Contrastive consistency"));
        }
    }

    #[tokio::test]
    async fn test_explain_asset_with_provider_forwards_override_and_enforces_privacy() {
        use wiremock::matchers::{method, path};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let db = Database::open_in_memory().unwrap();
        let service = AiProviderService::new();
        let now = Utc::now().to_rfc3339();

        let cloud_server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/v1/chat/completions"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "choices": [{
                    "message": {
                        "content": "{\"explanation\":\"Figure 5 compares boundary recall across epochs.\",\"takeaways\":[\"Recall reaches 91.2%\",\"Margin converges fast\"]}"
                    }
                }]
            })))
            .mount(&cloud_server)
            .await;

        {
            let conn = db.lock().unwrap();
            conn.execute(
                "INSERT INTO papers (id, title, clean_title_key, language, citation_count, reference_count, is_open_access, has_file, metadata_confidence, is_saved, created_at, updated_at)
                 VALUES ('p_fig5', 'Boundary Recall Paper', 'boundary_recall_paper', 'en', 0, 0, 1, 1, 'pdf_extracted', 1, ?1, ?1)",
                params![now],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO literature_extracted_assets (id, paper_id, asset_type, label, title, caption, page_number, ai_takeaways_json, extraction_method, created_at, updated_at)
                 VALUES ('asset_fig5', 'p_fig5', 'figure', 'Figure 5', 'Figure 5', 'Fig. 5. Boundary recall curve.', 4, '[]', 'ocr_caption', ?1, ?1)",
                params![now],
            )
            .unwrap();
            conn.execute(
                "UPDATE ai_providers SET endpoint_url = ?1, is_enabled = 1 WHERE id = 'nvidia_nim'",
                rusqlite::params![format!("{}/v1", cloud_server.uri())],
            )
            .unwrap();
        }

        // Default cloud_paper_sharing_enabled = false rejects explicit nvidia_nim override
        let blocked = LiteratureAssetService::explain_asset_with_provider(
            &db,
            &service,
            "asset_fig5",
            "beginner",
            Some("nvidia_nim"),
            None,
        )
        .await
        .unwrap_err()
        .to_string();
        assert!(
            blocked.contains("Cloud paper context sharing is disabled"),
            "Unexpected error: {}",
            blocked
        );
        assert_eq!(cloud_server.received_requests().await.unwrap().len(), 0);

        // Once consented, explain_asset_with_provider honors explicit nvidia_nim override and persists
        {
            let conn = db.lock().unwrap();
            let mut settings = AiRepository::get_ai_settings(&conn).unwrap();
            settings.cloud_paper_sharing_enabled = true;
            AiRepository::update_ai_settings(&conn, &settings).unwrap();
        }

        let updated = LiteratureAssetService::explain_asset_with_provider(
            &db,
            &service,
            "asset_fig5",
            "beginner",
            Some("nvidia_nim"),
            None,
        )
        .await
        .expect("Permitted nvidia_nim override should explain Figure 5");
        assert_eq!(
            updated.ai_explanation.as_deref(),
            Some("Figure 5 compares boundary recall across epochs.")
        );
        assert_eq!(updated.ai_takeaways.len(), 2);
        assert_eq!(cloud_server.received_requests().await.unwrap().len(), 1);
    }
}
