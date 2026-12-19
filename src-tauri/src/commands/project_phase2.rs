use tauri::State;

use crate::domain::project_phase2::*;
use crate::errors::CommandError;
use crate::repositories::ProjectPhase2Repository;
use crate::services::project_bundle::ProjectBundleService;
use crate::services::topic_recommender::TopicRecommenderService;
use crate::state::AppState;

// -----------------------------------------------------------------------------
// Research Profile (Step 3 Constraints)
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn get_project_research_profile(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Option<ProjectResearchProfile>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::get_research_profile(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn upsert_project_research_profile(
    state: State<'_, AppState>,
    input: UpsertResearchProfileInput,
) -> Result<ProjectResearchProfile, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::upsert_research_profile(&conn, &input).map_err(CommandError::from)
}

// -----------------------------------------------------------------------------
// Project-Local Paper Screening
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn update_project_paper_screening(
    state: State<'_, AppState>,
    project_id: String,
    paper_id: String,
    screening_status: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::update_paper_screening(
        &conn,
        &project_id,
        &paper_id,
        &screening_status,
    )
    .map_err(CommandError::from)
}

// -----------------------------------------------------------------------------
// Local-only recommendations. No provider, key, or database required.
#[tauri::command]
pub fn recommend_research_titles(input: RecommendTopicsInput) -> RecommendTopicsResponse {
    TopicRecommenderService::recommend_titles(&input)
}

#[tauri::command]
pub async fn list_topic_candidates(
    state: State<'_, AppState>,
    project_id: Option<String>,
    session_key: Option<String>,
) -> Result<Vec<TopicCandidate>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::list_topic_candidates(
        &conn,
        project_id.as_deref(),
        session_key.as_deref(),
    )
    .map_err(CommandError::from)
}

#[tauri::command]
pub async fn save_topic_candidate(
    state: State<'_, AppState>,
    input: SaveTopicCandidateInput,
) -> Result<TopicCandidate, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::save_topic_candidate(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_topic_candidate(
    state: State<'_, AppState>,
    id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::delete_topic_candidate(&conn, &id).map_err(CommandError::from)
}

// -----------------------------------------------------------------------------
// Structured Per-Project Evidence Records
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn list_project_evidence(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ProjectEvidenceRecord>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::list_evidence(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn create_project_evidence(
    state: State<'_, AppState>,
    input: CreateEvidenceInput,
) -> Result<ProjectEvidenceRecord, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::create_evidence(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn update_project_evidence(
    state: State<'_, AppState>,
    input: UpdateEvidenceInput,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::update_evidence(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_project_evidence(
    state: State<'_, AppState>,
    id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::delete_evidence(&conn, &id).map_err(CommandError::from)
}

// -----------------------------------------------------------------------------
// Study & Experiment Log
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn list_project_experiments(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ProjectExperimentRecord>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::list_experiments(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn upsert_project_experiment(
    state: State<'_, AppState>,
    input: UpsertExperimentInput,
) -> Result<ProjectExperimentRecord, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::upsert_experiment(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_project_experiment(
    state: State<'_, AppState>,
    id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::delete_experiment(&conn, &id).map_err(CommandError::from)
}

// -----------------------------------------------------------------------------
// Manual Editorial Submission Tracker
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn list_project_submissions(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ProjectSubmission>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::list_submissions(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn create_project_submission(
    state: State<'_, AppState>,
    input: CreateSubmissionInput,
) -> Result<ProjectSubmission, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::create_submission(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn update_project_submission(
    state: State<'_, AppState>,
    input: UpdateSubmissionInput,
) -> Result<ProjectSubmission, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::update_submission(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_project_submission(
    state: State<'_, AppState>,
    id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::delete_submission(&conn, &id).map_err(CommandError::from)
}

// -----------------------------------------------------------------------------
// Cross-Workflow Project Scoping Helpers
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn bind_record_to_project(
    state: State<'_, AppState>,
    table_kind: String,
    record_id: String,
    project_id: Option<String>,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::bind_record_to_project(
        &conn,
        &table_kind,
        &record_id,
        project_id.as_deref(),
    )
    .map_err(CommandError::from)
}

#[tauri::command]
pub async fn list_scoped_record_ids(
    state: State<'_, AppState>,
    table_kind: String,
    project_id: Option<String>,
) -> Result<Vec<String>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectPhase2Repository::list_scoped_record_ids(&conn, &table_kind, project_id.as_deref())
        .map_err(CommandError::from)
}

// -----------------------------------------------------------------------------
// Complete Project Export Bundle (.zip)
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn export_project_bundle(
    state: State<'_, AppState>,
    project_id: String,
    output_path: String,
) -> Result<ProjectBundleExportResult, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    ProjectBundleService::export_project_bundle(&conn, &project_id, &output_path)
        .map_err(CommandError::from)
}
