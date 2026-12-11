use std::path::PathBuf;
use tauri::State;

use crate::domain::literature::{
    LiteratureAssetExtractionReport, LiteratureDraftSectionResult, LiteratureExtractedAsset,
    LiteratureGapSynthesisResult, LiteratureIngestPdfResult, LiteraturePaperExplanation,
};
use crate::errors::CommandError;
use crate::services::literature_asset_service::LiteratureAssetService;
use crate::state::AppState;

/// Ingests a local PDF into the library, indexes full page text for RAG, and extracts
/// figures, tables, and equations directly from the PDF.
#[tauri::command]
pub async fn literature_ingest_pdf_file(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    target_collection_id: Option<String>,
) -> Result<LiteratureIngestPdfResult, CommandError> {
    let db = state.db()?;
    let library_dir = {
        let cfg = state.config.read().await;
        cfg.default_library_dir.clone()
    };
    LiteratureAssetService::ingest_local_pdf_with_ocr(
        &db,
        Some(&state.ocr_service),
        Some(&state.ai_provider_service),
        Some(&app),
        &library_dir,
        &PathBuf::from(file_path.trim()),
        target_collection_id.as_deref(),
    )
    .await
    .map_err(Into::into)
}

/// Extracts (or refreshes) real figures, tables, equations, and page text from a paper's PDF.
#[tauri::command]
pub async fn literature_extract_paper_assets(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    paper_id: String,
    force_reextract: Option<bool>,
    force_ocr: Option<bool>,
) -> Result<LiteratureAssetExtractionReport, CommandError> {
    let db = state.db()?;
    LiteratureAssetService::extract_and_persist_assets_with_ocr(
        &db,
        Some(&state.ocr_service),
        Some(&state.ai_provider_service),
        Some(&app),
        &paper_id,
        force_reextract.unwrap_or(false),
        force_ocr.unwrap_or(false),
    )
    .await
    .map_err(Into::into)
}

/// Lists persisted figures, tables, and equations extracted from a paper's PDF.
#[tauri::command]
pub async fn literature_list_paper_assets(
    state: State<'_, AppState>,
    paper_id: String,
) -> Result<Vec<LiteratureExtractedAsset>, CommandError> {
    let db = state.db()?;
    LiteratureAssetService::list_paper_assets(&db, &paper_id).map_err(Into::into)
}

/// Reads a cropped figure image from app storage as a base64 data URI (with path traversal checks).
#[tauri::command]
pub async fn literature_read_asset_image(
    state: State<'_, AppState>,
    asset_id: String,
) -> Result<String, CommandError> {
    let db = state.db()?;
    LiteratureAssetService::read_asset_image_data_url(&db, &asset_id).map_err(Into::into)
}

/// Returns any cached comprehensive explanation stored in SQLite for a paper and audience level.
#[tauri::command]
pub async fn literature_get_paper_explanation(
    state: State<'_, AppState>,
    paper_id: String,
    audience_level: Option<String>,
) -> Result<Option<LiteraturePaperExplanation>, CommandError> {
    let db = state.db()?;
    let level = audience_level.as_deref().unwrap_or("beginner");
    LiteratureAssetService::get_paper_explanation(&db, &paper_id, level).map_err(Into::into)
}

/// Uses the configured AI provider with grounded PDF page text to explain the entire paper in
/// simple/researcher/technical terms and extract structured Survey Matrix + Key Notes.
#[tauri::command]
pub async fn literature_explain_paper_comprehensive(
    state: State<'_, AppState>,
    paper_id: String,
    audience_level: Option<String>,
    force_regenerate: Option<bool>,
    provider_override: Option<String>,
    model_override: Option<String>,
) -> Result<LiteraturePaperExplanation, CommandError> {
    let db = state.db()?;
    let level = audience_level.as_deref().unwrap_or("beginner");
    LiteratureAssetService::explain_paper_comprehensive_with_provider(
        &db,
        &state.ai_provider_service,
        &paper_id,
        level,
        force_regenerate.unwrap_or(false),
        provider_override.as_deref(),
        model_override.as_deref(),
    )
    .await
    .map_err(Into::into)
}

/// Explains an individual extracted Figure, Table, or Equation using multimodal vision (when a cropped
/// PNG exists) plus grounded caption and surrounding page context.
#[tauri::command]
pub async fn literature_explain_asset(
    state: State<'_, AppState>,
    asset_id: String,
    audience_level: Option<String>,
    provider_override: Option<String>,
    model_override: Option<String>,
) -> Result<LiteratureExtractedAsset, CommandError> {
    let db = state.db()?;
    let level = audience_level.as_deref().unwrap_or("beginner");
    LiteratureAssetService::explain_asset_with_provider(
        &db,
        &state.ai_provider_service,
        &asset_id,
        level,
        provider_override.as_deref(),
        model_override.as_deref(),
    )
    .await
    .map_err(Into::into)
}

/// Synthesizes cross-paper research gaps directly from analyzed collection papers.
#[tauri::command]
pub async fn literature_synthesize_cross_paper_gaps(
    state: State<'_, AppState>,
    topic: String,
    paper_ids: Vec<String>,
    provider_override: Option<String>,
    model_override: Option<String>,
) -> Result<LiteratureGapSynthesisResult, CommandError> {
    let db = state.db()?;
    LiteratureAssetService::synthesize_cross_paper_gaps_with_provider(
        &db,
        &state.ai_provider_service,
        &topic,
        &paper_ids,
        provider_override.as_deref(),
        model_override.as_deref(),
    )
    .await
    .map_err(Into::into)
}

/// Drafts an evidence-grounded Literature Review / Gap Synthesis section using analyzed papers.
#[tauri::command]
pub async fn literature_draft_section_with_ai(
    state: State<'_, AppState>,
    topic: String,
    section_name: String,
    paper_ids: Vec<String>,
    existing_notes: Option<String>,
    provider_override: Option<String>,
    model_override: Option<String>,
) -> Result<LiteratureDraftSectionResult, CommandError> {
    let db = state.db()?;
    LiteratureAssetService::draft_section_with_ai_with_provider(
        &db,
        &state.ai_provider_service,
        &topic,
        &section_name,
        &paper_ids,
        existing_notes.as_deref(),
        provider_override.as_deref(),
        model_override.as_deref(),
    )
    .await
    .map_err(Into::into)
}
