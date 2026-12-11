use tauri::State;

use crate::domain::export::DocumentInspectionStatus;
use crate::domain::pdf_workspace::{
    BulkDownloadRequest, BulkDownloadSummary, CleanOrphanedResult, DownloadJob,
    DownloadStorageMetrics, EnqueueDownloadInput, PaperPdfInfo, PdfResolutionResult, ReaderState,
};
use crate::errors::CommandError;
use crate::repositories::pdf_workspace_repo::PdfWorkspaceRepository;
use crate::repositories::SettingsRepository;
use crate::services::pdf_resolver::{ResolutionOptions, ResolverApiKeys};
use crate::services::{DocumentService, PdfResolverService};
use crate::state::AppState;

/// Inspects basic document status (legacy Phase 8 inspection)
#[tauri::command]
pub async fn get_paper_document_status(
    state: State<'_, AppState>,
    paper_id: String,
) -> Result<DocumentInspectionStatus, CommandError> {
    let db = state.db()?;
    let conn = db
        .lock()
        .map_err(|e| CommandError::new("ERR_LOCK", e.to_string(), true))?;
    DocumentService::get_document_status(&conn, &paper_id).map_err(Into::into)
}

/// Secondary action: Launches system default application (Explorer/default PDF viewer)
#[tauri::command]
pub async fn open_paper_document(
    state: State<'_, AppState>,
    paper_id: String,
) -> Result<String, CommandError> {
    let db = state.db()?;
    let conn = db
        .lock()
        .map_err(|e| CommandError::new("ERR_LOCK", e.to_string(), true))?;
    DocumentService::open_local_document(&conn, &paper_id).map_err(Into::into)
}

/// Primary embedded action: Securely reads local PDF bytes for embedded reader via binary IPC
#[tauri::command]
pub async fn read_paper_pdf(
    state: State<'_, AppState>,
    paper_id: String,
) -> Result<tauri::ipc::Response, CommandError> {
    let direct_candidate = std::path::PathBuf::from(paper_id.trim());
    let resolved_path = if direct_candidate.exists() && direct_candidate.is_file() {
        direct_candidate
    } else {
        let db = state.db()?;
        let conn = db
            .lock()
            .map_err(|e| CommandError::new("ERR_LOCK", e.to_string(), true))?;

        let file_path_str: String = conn
            .query_row(
                "SELECT file_path FROM paper_files WHERE paper_id = ?1
                 UNION ALL
                 SELECT local_pdf_path FROM papers WHERE id = ?1 AND local_pdf_path IS NOT NULL
                 LIMIT 1",
                [&paper_id],
                |r| r.get(0),
            )
            .map_err(|_| {
                CommandError::new(
                    "FILE_MISSING",
                    format!("No document attached to paper {}", paper_id),
                    false,
                )
            })?;

        let candidate_path = std::path::PathBuf::from(&file_path_str);
        if candidate_path.is_absolute() {
            candidate_path
        } else {
            std::env::current_dir()
                .unwrap_or_else(|_| std::path::PathBuf::from("."))
                .join(&candidate_path)
        }
    };

    if !resolved_path.exists() {
        return Err(CommandError::new(
            "FILE_MISSING",
            format!(
                "PDF file does not exist on disk: {}",
                resolved_path.display()
            ),
            false,
        ));
    }

    let canonical = resolved_path.canonicalize().map_err(|e| {
        CommandError::new(
            "SECURITY_ERROR",
            format!("Cannot resolve canonical document path: {}", e),
            false,
        )
    })?;

    // Verify %PDF- signature
    use std::io::Read;
    let mut f = std::fs::File::open(&canonical).map_err(|e| {
        CommandError::new(
            "IO_ERROR",
            format!("Cannot open file for reading: {}", e),
            false,
        )
    })?;
    let mut header = [0u8; 1024];
    let n = f.read(&mut header).map_err(|e| {
        CommandError::new("IO_ERROR", format!("Cannot read file header: {}", e), false)
    })?;
    let header_str = String::from_utf8_lossy(&header[..n]);
    if !header_str.contains("%PDF-") {
        return Err(CommandError::new(
            "INVALID_PDF_SIGNATURE",
            "The selected file does not contain a valid %PDF- header signature.",
            false,
        ));
    }

    let bytes = std::fs::read(&canonical).map_err(|e| {
        CommandError::new(
            "STORAGE_ERROR",
            format!("Failed to read PDF file bytes: {}", e),
            true,
        )
    })?;

    Ok(tauri::ipc::Response::new(bytes))
}

/// Extracts rich metadata and structural text from a local PDF without mutating library state
#[tauri::command]
pub async fn extract_pdf_metadata(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    run_ocr: Option<bool>,
) -> Result<crate::services::pdf_processor::ExtractedPdfMetadata, CommandError> {
    let clean_path = std::path::PathBuf::from(file_path.trim());
    if !clean_path.exists() || !clean_path.is_file() {
        return Err(CommandError::new(
            "FILE_NOT_FOUND",
            format!(
                "Specified PDF file does not exist: {}",
                clean_path.display()
            ),
            false,
        ));
    }

    // Verify %PDF- signature
    use std::io::Read;
    let mut f = std::fs::File::open(&clean_path).map_err(|e| {
        CommandError::new(
            "IO_ERROR",
            format!("Cannot open file for reading: {}", e),
            false,
        )
    })?;
    let mut header = [0u8; 1024];
    let n = f.read(&mut header).map_err(|e| {
        CommandError::new("IO_ERROR", format!("Cannot read file header: {}", e), false)
    })?;
    let header_str = String::from_utf8_lossy(&header[..n]);
    if !header_str.contains("%PDF-") {
        return Err(CommandError::new(
            "INVALID_PDF_SIGNATURE",
            "The selected file is not a valid PDF (%PDF- header missing).",
            false,
        ));
    }

    let db_opt = state.database.as_deref();
    let meta = crate::services::pdf_processor::PdfProcessor::process_pdf_file_with_ocr(
        db_opt,
        Some(&state.ocr_service),
        Some(&state.ai_provider_service),
        Some(&app),
        &clean_path,
        None,
        run_ocr.unwrap_or(false),
    )
    .await;
    Ok(meta)
}

/// Retrieves consolidated PDF information (file details, verification status, reader state)
#[tauri::command]
pub async fn get_paper_pdf_info(
    state: State<'_, AppState>,
    paper_id: String,
) -> Result<PaperPdfInfo, CommandError> {
    let db = state.db()?;
    let conn = db
        .lock()
        .map_err(|e| CommandError::new("ERR_LOCK", e.to_string(), true))?;
    PdfWorkspaceRepository::get_paper_pdf_info(&conn, &paper_id).map_err(Into::into)
}

fn resolver_options(
    db: &crate::database::Database,
    force_refresh: bool,
) -> Result<ResolutionOptions, CommandError> {
    let conn = db
        .lock()
        .map_err(|e| CommandError::new("ERR_LOCK", e.to_string(), true))?;
    let get_non_empty = |k: &str| {
        SettingsRepository::get(&conn, k)
            .ok()
            .flatten()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    Ok(ResolutionOptions {
        force_refresh,
        public_only: false,
        excluded_urls: Default::default(),
        api_keys: ResolverApiKeys {
            openalex_api_key: get_non_empty("openalex_api_key"),
            semantic_scholar_api_key: get_non_empty("semantic_scholar_api_key"),
            core_api_key: get_non_empty("core_api_key"),
            unpaywall_email: get_non_empty("unpaywall_email"),
        },
        institutional_proxy_url: get_non_empty("institutional_proxy_url"),
    })
}

#[tauri::command]
pub async fn verify_discovered_pdf(
    state: State<'_, AppState>,
    paper: crate::scrapers::query_search::DiscoveredSearchResult,
) -> Result<PdfResolutionResult, CommandError> {
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let _slot = SLOTS
        .acquire()
        .await
        .map_err(|e| CommandError::new("PDF_VERIFY", e.to_string(), true))?;
    let mut options = resolver_options(state.db()?, true)?;
    options.public_only = true;
    options.institutional_proxy_url = None;
    let context = crate::repositories::pdf_workspace_repo::PaperResolutionContext {
        paper_id: paper.id,
        title: paper.title,
        authors: paper.authors,
        publication_year: paper.publication_year,
        canonical_doi: paper.canonical_doi,
        primary_landing_url: Some(paper.landing_url),
        pdf_url: paper.pdf_url.filter(|_| paper.is_open_access),
        is_open_access: paper.is_open_access,
        local_pdf_path: None,
    };
    tokio::time::timeout(
        std::time::Duration::from_secs(45),
        PdfResolverService::resolve_with_context(None, &state.http_client, context, options),
    )
    .await
    .map_err(|_| CommandError::new("PDF_TIMEOUT", "Public PDF verification timed out", true))?
    .map_err(Into::into)
}

/// Runs lawful 5-phase PDF resolution sequence across open-access providers and preprint repositories
#[tauri::command]
pub async fn resolve_paper_pdf(
    state: State<'_, AppState>,
    paper_id: String,
    force_refresh: Option<bool>,
) -> Result<PdfResolutionResult, CommandError> {
    let db = state.db()?;
    let options = resolver_options(db, force_refresh.unwrap_or(false))?;
    PdfResolverService::resolve_for_paper_with_options(db, &state.http_client, &paper_id, options)
        .await
        .map_err(Into::into)
}

/// Enqueues a single PDF download into the background queue
#[tauri::command]
pub async fn enqueue_pdf_download(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    input: EnqueueDownloadInput,
) -> Result<DownloadJob, CommandError> {
    state.download_manager.set_app_handle(app).await;
    state
        .download_manager
        .enqueue(input)
        .await
        .map_err(Into::into)
}

/// Enqueues multiple selected papers for batch PDF download
#[tauri::command]
pub async fn enqueue_bulk_pdf_downloads(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    request: BulkDownloadRequest,
) -> Result<BulkDownloadSummary, CommandError> {
    state.download_manager.set_app_handle(app).await;
    state
        .download_manager
        .enqueue_bulk(request.paper_ids)
        .await
        .map_err(Into::into)
}

/// Cancels an active or queued download job
#[tauri::command]
pub async fn cancel_pdf_download(
    state: State<'_, AppState>,
    job_id: String,
) -> Result<(), CommandError> {
    state
        .download_manager
        .cancel(&job_id)
        .await
        .map_err(Into::into)
}

/// Retries a failed or cancelled download job
#[tauri::command]
pub async fn retry_pdf_download(
    state: State<'_, AppState>,
    job_id: String,
) -> Result<DownloadJob, CommandError> {
    state
        .download_manager
        .retry(&job_id)
        .await
        .map_err(Into::into)
}

/// Lists all download jobs with their progress and status
#[tauri::command]
pub async fn list_pdf_download_jobs(
    state: State<'_, AppState>,
    limit: Option<u32>,
) -> Result<Vec<DownloadJob>, CommandError> {
    state
        .download_manager
        .list_jobs(limit.unwrap_or(50))
        .map_err(Into::into)
}

/// Clears completed and cancelled jobs from the download history
#[tauri::command]
pub async fn clear_completed_pdf_downloads(
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    state.download_manager.clear_completed().map_err(Into::into)
}

/// Deletes a single download job record from history
#[tauri::command]
pub async fn delete_pdf_download_job(
    state: State<'_, AppState>,
    job_id: String,
) -> Result<usize, CommandError> {
    state
        .download_manager
        .delete_job(&job_id)
        .map_err(Into::into)
}

/// Retrieves disk storage metrics for downloaded PDFs and temporary parts
#[tauri::command]
pub async fn get_download_storage_metrics(
    state: State<'_, AppState>,
) -> Result<DownloadStorageMetrics, CommandError> {
    state
        .download_manager
        .get_storage_metrics()
        .map_err(Into::into)
}

/// Safely purges orphaned `.part` and temporary files not tied to active downloads
#[tauri::command]
pub async fn clean_orphaned_downloads(
    state: State<'_, AppState>,
) -> Result<CleanOrphanedResult, CommandError> {
    state
        .download_manager
        .clean_orphaned_downloads()
        .await
        .map_err(Into::into)
}

/// Persists reading progress, page position, zoom, and rotation
#[tauri::command]
pub async fn save_reader_state(
    state: State<'_, AppState>,
    input: ReaderState,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db
        .lock()
        .map_err(|e| CommandError::new("ERR_LOCK", e.to_string(), true))?;
    PdfWorkspaceRepository::save_reader_state(&conn, &input).map_err(Into::into)
}

/// Retrieves saved reading progress for a paper
#[tauri::command]
pub async fn get_reader_state(
    state: State<'_, AppState>,
    paper_id: String,
) -> Result<Option<ReaderState>, CommandError> {
    let db = state.db()?;
    let conn = db
        .lock()
        .map_err(|e| CommandError::new("ERR_LOCK", e.to_string(), true))?;
    PdfWorkspaceRepository::get_reader_state(&conn, &paper_id).map_err(Into::into)
}
