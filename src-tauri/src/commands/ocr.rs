use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, State};

use crate::domain::ocr::{
    BatchOcrSummary, OcrCapabilities, OcrDocumentResult, OcrJobSummary, OcrPageResult,
    OcrRenderedPageInput, OcrSettings, PaperOcrCandidate,
};
use crate::errors::CommandError;
use crate::repositories::{OcrRepository, PaperRepository};
use crate::services::OcrRunOptions;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize)]
pub struct OcrCacheMetrics {
    pub cached_pages: i64,
    pub cached_files: i64,
}

#[tauri::command]
pub async fn ocr_get_settings(state: State<'_, AppState>) -> Result<OcrSettings, CommandError> {
    let db = state.db()?;
    let conn = db.lock().map_err(CommandError::from)?;
    OcrRepository::load_settings(&conn)
        .map_err(|e| CommandError::new("OCR_SETTINGS", e.to_string(), false))
}

#[tauri::command]
pub async fn ocr_save_settings(
    state: State<'_, AppState>,
    settings: OcrSettings,
) -> Result<OcrSettings, CommandError> {
    let db = state.db()?;
    let conn = db.lock().map_err(CommandError::from)?;
    OcrRepository::save_settings(&conn, &settings)
        .map_err(|e| CommandError::new("OCR_SETTINGS", e.to_string(), false))
}

#[tauri::command]
pub async fn ocr_get_capabilities(
    state: State<'_, AppState>,
) -> Result<OcrCapabilities, CommandError> {
    let db_opt = state.database.as_deref();
    Ok(state.ocr_service.get_capabilities(db_opt, true).await)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn ocr_run_paper(
    app: AppHandle,
    state: State<'_, AppState>,
    paper_id: String,
    page_numbers: Option<Vec<i64>>,
    engine_mode: Option<String>,
    language: Option<String>,
    force_refresh: Option<bool>,
    index_rag: Option<bool>,
) -> Result<OcrDocumentResult, CommandError> {
    let db = state.db()?;
    let local_pdf_path = {
        let conn = db.lock().map_err(CommandError::from)?;
        let paper = PaperRepository::get_by_id(&conn, paper_id.trim())
            .map_err(CommandError::from)?
            .ok_or_else(|| {
                CommandError::new(
                    "ERR_NOT_FOUND",
                    format!("Paper '{}' not found", paper_id),
                    false,
                )
            })?;
        paper.local_pdf_path.filter(|p| !p.trim().is_empty()).ok_or_else(|| {
            CommandError::new(
                "NO_LOCAL_PDF",
                "This paper does not have a local PDF downloaded yet. Download or attach its PDF before running OCR.",
                false,
            )
        })?
    };

    let result = state
        .ocr_service
        .run_ocr_on_file(
            db,
            &state.ai_provider_service,
            Some(&app),
            &PathBuf::from(&local_pdf_path),
            OcrRunOptions {
                paper_id: Some(paper_id.trim().to_string()),
                page_numbers,
                engine_mode_override: engine_mode,
                language_override: language,
                force_refresh: force_refresh.unwrap_or(false),
                index_rag: index_rag.unwrap_or(true),
                pre_rendered_pages: Vec::new(),
            },
        )
        .await
        .map_err(CommandError::from)?;

    // Enrich missing library paper metadata + paper_files verification state from recovered text
    if !result.full_text.trim().is_empty() {
        let mut enriched_meta = crate::services::pdf_processor::ExtractedPdfMetadata::default();
        crate::services::PdfProcessor::enrich_metadata_from_text(
            &result.full_text,
            &mut enriched_meta,
        );
        if let Ok(conn) = db.lock() {
            let _ = conn.execute(
                "UPDATE papers
                 SET abstract = COALESCE(NULLIF(TRIM(abstract), ''), ?1),
                     canonical_doi = COALESCE(NULLIF(TRIM(canonical_doi), ''), ?2),
                     publication_year = COALESCE(publication_year, ?3),
                     venue = COALESCE(NULLIF(TRIM(venue), ''), ?4),
                     has_file = 1,
                     updated_at = datetime('now')
                 WHERE id = ?5",
                rusqlite::params![
                    enriched_meta.abstract_text,
                    enriched_meta.doi,
                    enriched_meta.publication_year,
                    enriched_meta.venue,
                    paper_id.trim(),
                ],
            );
            let _ = conn.execute(
                "UPDATE paper_files
                 SET verification_status = 'verified',
                     extracted_text_preview = COALESCE(?1, extracted_text_preview),
                     extracted_text = COALESCE(?2, extracted_text),
                     updated_at = datetime('now')
                 WHERE paper_id = ?3",
                rusqlite::params![
                    result.full_text.chars().take(2000).collect::<String>(),
                    result.full_text.chars().take(50000).collect::<String>(),
                    paper_id.trim(),
                ],
            );
        }
    }

    Ok(result)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn ocr_run_file(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    paper_id: Option<String>,
    page_numbers: Option<Vec<i64>>,
    engine_mode: Option<String>,
    language: Option<String>,
    force_refresh: Option<bool>,
    index_rag: Option<bool>,
) -> Result<OcrDocumentResult, CommandError> {
    let db = state.db()?;
    state
        .ocr_service
        .run_ocr_on_file(
            db,
            &state.ai_provider_service,
            Some(&app),
            &PathBuf::from(file_path.trim()),
            OcrRunOptions {
                paper_id,
                page_numbers,
                engine_mode_override: engine_mode,
                language_override: language,
                force_refresh: force_refresh.unwrap_or(false),
                index_rag: index_rag.unwrap_or(true),
                pre_rendered_pages: Vec::new(),
            },
        )
        .await
        .map_err(CommandError::from)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn ocr_run_page_images(
    app: AppHandle,
    state: State<'_, AppState>,
    paper_id: Option<String>,
    file_hash: String,
    pages: Vec<OcrRenderedPageInput>,
    engine_mode: Option<String>,
    language: Option<String>,
    index_rag: Option<bool>,
) -> Result<OcrDocumentResult, CommandError> {
    let db = state.db()?;
    state
        .ocr_service
        .run_ocr_on_rendered_pages(
            db,
            &state.ai_provider_service,
            Some(&app),
            paper_id.as_deref(),
            &file_hash,
            pages,
            engine_mode.as_deref(),
            language.as_deref(),
            index_rag.unwrap_or(true),
        )
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn ocr_submit_rendered_pages(
    state: State<'_, AppState>,
    request_id: String,
    pages: Vec<OcrRenderedPageInput>,
    error: Option<String>,
) -> Result<(), CommandError> {
    state
        .ocr_service
        .submit_rendered_pages(&request_id, pages, error)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn ocr_read_render_source_bytes(
    state: State<'_, AppState>,
    request_id: String,
) -> Result<tauri::ipc::Response, CommandError> {
    let bytes = state
        .ocr_service
        .read_render_source_bytes(&request_id)
        .await
        .map_err(CommandError::from)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn ocr_get_paper_pages(
    state: State<'_, AppState>,
    paper_id: Option<String>,
    file_hash: Option<String>,
) -> Result<Vec<OcrPageResult>, CommandError> {
    let db = state.db()?;
    let conn = db.lock().map_err(CommandError::from)?;
    if let Some(hash) = file_hash
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let by_hash = OcrRepository::get_cached_pages_by_hash(&conn, hash)
            .map_err(|e| CommandError::new("OCR_CACHE", e.to_string(), false))?;
        if !by_hash.is_empty() {
            return Ok(by_hash);
        }
    }
    if let Some(pid) = paper_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        return OcrRepository::get_cached_pages_by_paper(&conn, pid)
            .map_err(|e| CommandError::new("OCR_CACHE", e.to_string(), false));
    }
    Ok(Vec::new())
}

#[tauri::command]
pub async fn ocr_run_library_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    paper_ids: Option<Vec<String>>,
    engine_mode: Option<String>,
) -> Result<BatchOcrSummary, CommandError> {
    let db = state.db()?;
    state
        .ocr_service
        .run_batch_library_ocr(
            db,
            &state.ai_provider_service,
            Some(&app),
            paper_ids,
            engine_mode,
        )
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn ocr_list_candidates(
    state: State<'_, AppState>,
    limit: Option<u32>,
) -> Result<Vec<PaperOcrCandidate>, CommandError> {
    let db = state.db()?;
    let conn = db.lock().map_err(CommandError::from)?;
    OcrRepository::list_papers_needing_ocr(&conn, limit.unwrap_or(100))
        .map_err(|e| CommandError::new("OCR_DB", e.to_string(), false))
}

#[tauri::command]
pub async fn ocr_cancel_job(
    state: State<'_, AppState>,
    job_id: String,
) -> Result<bool, CommandError> {
    Ok(state.ocr_service.cancel_job(job_id.trim()).await)
}

#[tauri::command]
pub async fn ocr_list_jobs(
    state: State<'_, AppState>,
    limit: Option<u32>,
) -> Result<Vec<OcrJobSummary>, CommandError> {
    let db = state.db()?;
    let conn = db.lock().map_err(CommandError::from)?;
    OcrRepository::list_jobs(&conn, limit.unwrap_or(30))
        .map_err(|e| CommandError::new("OCR_DB", e.to_string(), false))
}

#[tauri::command]
pub async fn ocr_clear_cache(
    state: State<'_, AppState>,
    paper_id: Option<String>,
) -> Result<usize, CommandError> {
    let db = state.db()?;
    let conn = db.lock().map_err(CommandError::from)?;
    OcrRepository::clear_cache(&conn, paper_id.as_deref())
        .map_err(|e| CommandError::new("OCR_CACHE", e.to_string(), false))
}

#[tauri::command]
pub async fn ocr_cache_metrics(
    state: State<'_, AppState>,
) -> Result<OcrCacheMetrics, CommandError> {
    let db = state.db()?;
    let conn = db.lock().map_err(CommandError::from)?;
    let (cached_pages, cached_files) = OcrRepository::cache_metrics(&conn)
        .map_err(|e| CommandError::new("OCR_CACHE", e.to_string(), false))?;
    Ok(OcrCacheMetrics {
        cached_pages,
        cached_files,
    })
}
