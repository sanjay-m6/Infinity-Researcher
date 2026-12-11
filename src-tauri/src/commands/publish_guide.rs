use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::database::Database;
use crate::domain::publish_guide::*;
use crate::errors::{AppError, CommandError};
use crate::repositories::PublishGuideRepository;
use crate::services::publish_guide::{
    AiGuidanceService, ComplianceEngineService, GuidelineExtractor, GuidelineMonitorService,
    JournalMatcherService, JournalVerificationService, PaperAnalyzerService,
    PublicationDiscoveryService, PublishGuidePreferences, ScopusService,
};
use crate::state::AppState;

fn require_db<'a>(state: &'a State<'_, AppState>) -> Result<&'a Arc<Database>, CommandError> {
    state.database.as_ref().ok_or_else(|| {
        CommandError::new(
            "DATABASE_UNAVAILABLE",
            "Database is not initialized.".to_string(),
            false,
        )
    })
}

fn map_publish_err(err: AppError) -> CommandError {
    if let AppError::Validation(ref msg) = err {
        if msg.starts_with("IEEE_POLICY_RESTRICTION") {
            return CommandError::new("IEEE_POLICY_RESTRICTION", msg.clone(), false);
        }
    }
    CommandError::from(err)
}

#[tauri::command]
pub async fn publish_guide_seed_bundled_venues(
    state: State<'_, AppState>,
) -> Result<Vec<VenueRecord>, CommandError> {
    let db = require_db(&state)?;
    PublicationDiscoveryService::seed_bundled_venues(db).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_seed_directory_venues(
    state: State<'_, AppState>,
) -> Result<Vec<VenueRecord>, CommandError> {
    let db = require_db(&state)?;
    PublicationDiscoveryService::seed_directory_venues(db).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_analyze_manuscript(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    file_path: Option<String>,
    paper_id: Option<String>,
    project_id: Option<String>,
    use_ai_enrichment: bool,
    force_ocr: Option<bool>,
) -> Result<ManuscriptAnalysis, CommandError> {
    let db = require_db(&state)?;
    PaperAnalyzerService::analyze_manuscript_with_ocr(
        db,
        &state.ai_provider_service,
        Some(&state.ocr_service),
        Some(&app),
        file_path,
        paper_id,
        project_id,
        use_ai_enrichment,
        force_ocr.unwrap_or(false),
    )
    .await
    .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_list_analyses(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<ManuscriptAnalysis>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    let eff_limit = limit.unwrap_or(50).clamp(1, 200);
    PublishGuideRepository::list_manuscript_analyses(&conn, eff_limit).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_get_analysis(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<ManuscriptAnalysis>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::get_manuscript_analysis(&conn, id.trim()).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_delete_analysis(
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::delete_manuscript_analysis(&conn, id.trim()).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_discover_venues(
    state: State<'_, AppState>,
    query: Option<String>,
    filters: Option<PublicationSearchFilters>,
    live_sync: bool,
) -> Result<Vec<VenueRecord>, CommandError> {
    let db = require_db(&state)?;
    let discovery = PublicationDiscoveryService::new(state.publish_guide_rate_limiter.clone());
    discovery
        .discover_venues(db, query, filters, live_sync)
        .await
        .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_search_venues(
    state: State<'_, AppState>,
    filters: PublicationSearchFilters,
) -> Result<Vec<VenueRecord>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::search_venues(&conn, &filters).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_get_venue_details(
    state: State<'_, AppState>,
    venue_id: String,
) -> Result<Option<VenueDetails>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    let clean_id = venue_id.trim();
    let Some(venue) =
        PublishGuideRepository::get_venue_by_id(&conn, clean_id).map_err(map_publish_err)?
    else {
        return Ok(None);
    };
    let current_guideline = PublishGuideRepository::get_current_guideline_version(&conn, &venue.id)
        .map_err(map_publish_err)?;
    let monitor =
        PublishGuideRepository::get_monitor_by_venue(&conn, &venue.id).map_err(map_publish_err)?;
    Ok(Some(VenueDetails {
        venue,
        current_guideline,
        monitor,
    }))
}

#[tauri::command]
pub async fn publish_guide_get_venue_annual_stats(
    state: State<'_, AppState>,
    venue_id: String,
    start_year: Option<i32>,
) -> Result<VenueAnnualStatsResponse, CommandError> {
    let db = require_db(&state)?;
    let discovery = PublicationDiscoveryService::new(state.publish_guide_rate_limiter.clone());
    discovery
        .get_venue_annual_stats(db, venue_id.trim(), start_year)
        .await
        .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_verify_venue(
    state: State<'_, AppState>,
    venue_id: String,
) -> Result<VenueRecord, CommandError> {
    let db = require_db(&state)?;
    let discovery = PublicationDiscoveryService::new(state.publish_guide_rate_limiter.clone());
    let verifier = JournalVerificationService::new(discovery);
    verifier
        .verify_venue(db, venue_id.trim())
        .await
        .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_recommend_venues(
    state: State<'_, AppState>,
    analysis_id: String,
    filters: Option<PublicationSearchFilters>,
    live_discovery: bool,
) -> Result<Vec<VenueRecommendation>, CommandError> {
    let db = require_db(&state)?;
    let discovery = PublicationDiscoveryService::new(state.publish_guide_rate_limiter.clone());
    JournalMatcherService::recommend_venues(
        db,
        &discovery,
        analysis_id.trim(),
        filters,
        live_discovery,
    )
    .await
    .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_follow_venue(
    state: State<'_, AppState>,
    input: CreateFollowMonitorInput,
) -> Result<VenueMonitor, CommandError> {
    let db = require_db(&state)?;
    GuidelineMonitorService::follow_venue(db, input).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_unfollow_venue(
    state: State<'_, AppState>,
    venue_id: String,
) -> Result<bool, CommandError> {
    let db = require_db(&state)?;
    GuidelineMonitorService::unfollow_venue(db, venue_id.trim()).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_list_monitors(
    state: State<'_, AppState>,
) -> Result<Vec<VenueMonitor>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::list_monitors(&conn).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_poll_venue_guidelines(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    venue_id: String,
    force_fetch: bool,
) -> Result<GuidelineVersion, CommandError> {
    let db = require_db(&state)?;
    let extractor = GuidelineExtractor::new(state.publish_guide_robots_cache.clone());
    let smtp = {
        let guard = state.paper_orchestra.settings.read().await;
        guard.smtp.clone()
    };
    GuidelineMonitorService::poll_venue_guidelines(
        db,
        &state.ai_provider_service,
        &extractor,
        venue_id.trim(),
        force_fetch,
        Some(&app_handle),
        smtp.as_ref(),
    )
    .await
    .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_list_guideline_versions(
    state: State<'_, AppState>,
    venue_id: String,
) -> Result<Vec<GuidelineVersion>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::list_guideline_versions(&conn, venue_id.trim()).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_search_guidelines(
    state: State<'_, AppState>,
    query: String,
    venue_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<GuidelineChunkSearchHit>, CommandError> {
    let clean_query = query.trim();
    if clean_query.is_empty() {
        return Ok(Vec::new());
    }
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    let clean_vid = venue_id.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let eff_limit = limit.unwrap_or(20).clamp(1, 100);
    PublishGuideRepository::search_guideline_chunks(
        &conn,
        clean_query,
        clean_vid,
        None,
        true,
        eff_limit,
    )
    .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_check_readiness(
    state: State<'_, AppState>,
    analysis_id: String,
    venue_id: String,
    include_ai_summary: bool,
) -> Result<ComplianceReport, CommandError> {
    let db = require_db(&state)?;
    ComplianceEngineService::check_readiness(
        db,
        &state.ai_provider_service,
        analysis_id.trim(),
        venue_id.trim(),
        include_ai_summary,
    )
    .await
    .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_list_compliance_reports(
    state: State<'_, AppState>,
    analysis_id: Option<String>,
    venue_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<ComplianceReport>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    let clean_aid = analysis_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let clean_vid = venue_id.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let eff_limit = limit.unwrap_or(30).clamp(1, 200);
    PublishGuideRepository::list_compliance_reports(&conn, clean_aid, clean_vid, eff_limit)
        .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_ask_guidance(
    state: State<'_, AppState>,
    session_id: Option<String>,
    prompt: String,
    analysis_id: Option<String>,
    venue_id: Option<String>,
) -> Result<GuidanceMessage, CommandError> {
    let db = require_db(&state)?;
    AiGuidanceService::ask_guidance(
        db,
        &state.ai_provider_service,
        session_id,
        prompt,
        analysis_id,
        venue_id,
    )
    .await
    .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_list_guidance_sessions(
    state: State<'_, AppState>,
    venue_id: Option<String>,
    analysis_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<GuidanceSession>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    let clean_vid = venue_id.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let clean_aid = analysis_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let eff_limit = limit.unwrap_or(50).clamp(1, 200);
    PublishGuideRepository::list_guidance_sessions(&conn, clean_vid, clean_aid, eff_limit)
        .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_list_guidance_messages(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<Vec<GuidanceMessage>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::list_guidance_messages(&conn, session_id.trim())
        .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_delete_guidance_session(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<bool, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::delete_guidance_session(&conn, session_id.trim())
        .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_list_notifications(
    state: State<'_, AppState>,
    unread_only: bool,
    limit: Option<usize>,
) -> Result<Vec<PublishNotification>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    let eff_limit = limit.unwrap_or(50).clamp(1, 200);
    PublishGuideRepository::list_notifications(&conn, unread_only, eff_limit)
        .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_unread_count(state: State<'_, AppState>) -> Result<i64, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::count_unread_notifications(&conn).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_mark_notification_read(
    state: State<'_, AppState>,
    id: String,
    is_read: bool,
) -> Result<bool, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::mark_notification_read(&conn, id.trim(), is_read)
        .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_mark_all_notifications_read(
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    PublishGuideRepository::mark_all_notifications_read(&conn).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_get_preferences(
    state: State<'_, AppState>,
) -> Result<PublishGuidePreferences, CommandError> {
    let db = require_db(&state)?;
    GuidelineMonitorService::get_preferences(db).map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_save_preferences(
    state: State<'_, AppState>,
    sherpa_api_key: Option<String>,
    scopus_api_key: Option<String>,
    default_poll_hours: Option<i64>,
    email_alerts_enabled: Option<bool>,
) -> Result<PublishGuidePreferences, CommandError> {
    let db = require_db(&state)?;
    GuidelineMonitorService::save_preferences(
        db,
        sherpa_api_key,
        scopus_api_key,
        default_poll_hours,
        email_alerts_enabled,
    )
    .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_batch_lookup_venues(
    app: AppHandle,
    state: State<'_, AppState>,
    raw_text: Option<String>,
    entries: Option<Vec<BatchLookupEntryInput>>,
    subject_area: Option<String>,
    live_sync: bool,
) -> Result<BatchLookupResult, CommandError> {
    let db = require_db(&state)?;
    let discovery = PublicationDiscoveryService::new(state.publish_guide_rate_limiter.clone());
    ScopusService::batch_lookup_venues(
        db,
        &discovery,
        raw_text,
        entries,
        subject_area,
        live_sync,
        Some(&app),
    )
    .await
    .map_err(map_publish_err)
}

#[tauri::command]
pub async fn publish_guide_import_scopus_list(
    state: State<'_, AppState>,
    file_path: String,
    subject_area_filter: Option<String>,
    enrich_online: bool,
) -> Result<ScopusTitleListImportSummary, CommandError> {
    let db = require_db(&state)?;
    let discovery = PublicationDiscoveryService::new(state.publish_guide_rate_limiter.clone());
    ScopusService::import_scopus_title_list(
        db,
        &discovery,
        &file_path,
        subject_area_filter,
        enrich_online,
    )
    .await
    .map_err(map_publish_err)
}
