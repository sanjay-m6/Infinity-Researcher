use tauri::State;
use uuid::Uuid;

use crate::domain::review_matrix::*;
use crate::errors::{AppError, CommandError};
use crate::repositories::MatrixRepository;
use crate::services::MatrixService;
use crate::state::AppState;

#[tauri::command]
pub async fn list_matrix_workspaces(
    state: State<'_, AppState>,
) -> Result<Vec<MatrixWorkspace>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    MatrixRepository::list_workspaces(&conn).map_err(Into::into)
}

#[tauri::command]
pub async fn get_matrix_workspace_detail(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<MatrixWorkspaceDetail, CommandError> {
    let db = state.db()?;
    MatrixService::get_workspace_detail(db, &workspace_id).map_err(Into::into)
}

#[tauri::command]
pub async fn create_matrix_workspace(
    state: State<'_, AppState>,
    title: String,
    description: Option<String>,
    columns_json: Option<String>,
) -> Result<MatrixWorkspace, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    let now = chrono::Utc::now().to_rfc3339();
    let cols = columns_json.unwrap_or_else(|| {
        serde_json::to_string(&MatrixService::default_columns())
            .unwrap_or_else(|_| "[]".to_string())
    });

    let ws = MatrixWorkspace {
        id: Uuid::new_v4().to_string(),
        title,
        description,
        columns_json: cols,
        created_at: now.clone(),
        updated_at: now,
    };

    MatrixRepository::save_workspace(&conn, &ws)?;
    Ok(ws)
}

#[tauri::command]
pub async fn update_matrix_columns(
    state: State<'_, AppState>,
    workspace_id: String,
    columns_json: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    let mut ws = MatrixRepository::get_workspace(&conn, &workspace_id)?
        .ok_or_else(|| AppError::Validation(format!("Workspace '{}' not found", workspace_id)))?;
    ws.columns_json = columns_json;
    ws.updated_at = chrono::Utc::now().to_rfc3339();
    MatrixRepository::save_workspace(&conn, &ws)?;
    Ok(())
}

#[tauri::command]
pub async fn delete_matrix_workspace(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    MatrixRepository::delete_workspace(&conn, &workspace_id).map_err(Into::into)
}

#[tauri::command]
pub async fn add_paper_to_matrix(
    state: State<'_, AppState>,
    workspace_id: String,
    paper_id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    MatrixService::add_paper_and_extract(db, &workspace_id, &paper_id).map_err(Into::into)
}

#[tauri::command]
pub async fn remove_paper_from_matrix(
    state: State<'_, AppState>,
    workspace_id: String,
    paper_id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    MatrixService::remove_paper_from_workspace(db, &workspace_id, &paper_id).map_err(Into::into)
}

#[tauri::command]
pub async fn upsert_matrix_extraction(
    state: State<'_, AppState>,
    extraction: MatrixExtraction,
) -> Result<MatrixExtraction, CommandError> {
    let db = state.db()?;
    MatrixService::upsert_extraction(db, extraction).map_err(Into::into)
}

#[tauri::command]
pub async fn delete_matrix_extraction(
    state: State<'_, AppState>,
    extraction_id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    MatrixService::delete_extraction(db, &extraction_id).map_err(Into::into)
}

#[tauri::command]
pub async fn extract_matrix_fields(
    state: State<'_, AppState>,
    workspace_id: String,
    paper_id: String,
) -> Result<Vec<MatrixExtraction>, CommandError> {
    let db = state.db()?;
    MatrixService::extract_fields_for_paper(db, &workspace_id, &paper_id).map_err(Into::into)
}

#[tauri::command]
pub async fn export_matrix_csv(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<String, CommandError> {
    let db = state.db()?;
    MatrixService::export_csv(db, &workspace_id).map_err(Into::into)
}

#[tauri::command]
pub async fn create_evidence_copilot_session(
    state: State<'_, AppState>,
    title: String,
    target_scope: String,
    target_paper_id: Option<String>,
    workspace_id: Option<String>,
) -> Result<EvidenceCopilotSession, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    let now = chrono::Utc::now().to_rfc3339();
    let session = EvidenceCopilotSession {
        id: Uuid::new_v4().to_string(),
        title,
        target_scope,
        target_paper_id,
        workspace_id,
        created_at: now.clone(),
        updated_at: now,
    };
    MatrixRepository::create_copilot_session(&conn, &session)?;
    Ok(session)
}

#[tauri::command]
pub async fn list_evidence_copilot_sessions(
    state: State<'_, AppState>,
    workspace_id: Option<String>,
    target_paper_id: Option<String>,
) -> Result<Vec<EvidenceCopilotSession>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    MatrixRepository::list_copilot_sessions(
        &conn,
        workspace_id.as_deref(),
        target_paper_id.as_deref(),
    )
    .map_err(Into::into)
}

#[tauri::command]
pub async fn get_evidence_copilot_messages(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<Vec<EvidenceCopilotMessage>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    MatrixRepository::get_copilot_messages(&conn, &session_id).map_err(Into::into)
}

#[tauri::command]
pub async fn clear_evidence_copilot_messages(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    MatrixRepository::clear_copilot_messages(&conn, &session_id).map_err(Into::into)
}

#[tauri::command]
pub async fn ask_evidence_copilot(
    state: State<'_, AppState>,
    session_id: String,
    question: String,
    workspace_id: Option<String>,
    target_paper_id: Option<String>,
    scope: Option<String>,
    selected_paper_ids: Option<Vec<String>>,
    selected_cell_json: Option<String>,
    provider_override: Option<String>,
    model_override: Option<String>,
) -> Result<EvidenceCopilotMessage, CommandError> {
    let db = state.db()?;
    let (msg, _evidence) = MatrixService::ask_copilot_with_ai(
        db,
        &session_id,
        &question,
        workspace_id.as_deref(),
        target_paper_id.as_deref(),
        scope.as_deref(),
        selected_paper_ids.as_deref(),
        selected_cell_json.as_deref(),
        provider_override,
        model_override,
    )
    .await?;
    Ok(msg)
}

#[tauri::command]
pub async fn rename_matrix_workspace(
    state: State<'_, AppState>,
    workspace_id: String,
    title: String,
    description: Option<String>,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    MatrixRepository::rename_workspace(&conn, &workspace_id, &title, description.as_deref())
        .map_err(Into::into)
}

#[tauri::command]
pub async fn ai_extract_matrix_fields(
    state: State<'_, AppState>,
    workspace_id: String,
    paper_id: String,
    overwrite_verified: Option<bool>,
    provider_override: Option<String>,
    model_override: Option<String>,
) -> Result<AiMatrixExtractionReport, CommandError> {
    let db = state.db()?;
    MatrixService::ai_extract_fields_for_paper(
        db,
        &workspace_id,
        &paper_id,
        overwrite_verified.unwrap_or(false),
        provider_override,
        model_override,
    )
    .await
    .map_err(Into::into)
}

#[tauri::command]
pub async fn generate_technical_comparison(
    state: State<'_, AppState>,
    workspace_id: String,
    paper_ids: Vec<String>,
    focus_topic: Option<String>,
    provider_override: Option<String>,
    model_override: Option<String>,
) -> Result<MatrixTechnicalSynthesis, CommandError> {
    let db = state.db()?;
    MatrixService::generate_technical_comparison(
        db,
        &workspace_id,
        paper_ids,
        focus_topic,
        provider_override,
        model_override,
    )
    .await
    .map_err(Into::into)
}

#[tauri::command]
pub async fn get_latest_technical_comparison(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<Option<MatrixTechnicalSynthesis>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    MatrixRepository::get_latest_technical_report(&conn, &workspace_id).map_err(Into::into)
}

#[tauri::command]
pub async fn list_matrix_proposals(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<Vec<MatrixResearchProposal>, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    MatrixRepository::list_proposals(&conn, &workspace_id).map_err(Into::into)
}

#[tauri::command]
pub async fn generate_matrix_proposal(
    state: State<'_, AppState>,
    workspace_id: String,
    paper_ids: Vec<String>,
    focus_angle: Option<String>,
    target_venue: Option<String>,
    provider_override: Option<String>,
    model_override: Option<String>,
) -> Result<MatrixResearchProposal, CommandError> {
    let db = state.db()?;
    MatrixService::generate_proposal_from_matrix(
        db,
        &workspace_id,
        paper_ids,
        focus_angle,
        target_venue,
        provider_override,
        model_override,
    )
    .await
    .map_err(Into::into)
}

#[tauri::command]
pub async fn refine_matrix_proposal(
    state: State<'_, AppState>,
    proposal_id: String,
    instruction: String,
    provider_override: Option<String>,
    model_override: Option<String>,
) -> Result<MatrixResearchProposal, CommandError> {
    let db = state.db()?;
    MatrixService::refine_proposal_with_ai(
        db,
        &proposal_id,
        &instruction,
        provider_override,
        model_override,
    )
    .await
    .map_err(Into::into)
}

#[tauri::command]
pub async fn upsert_matrix_proposal(
    state: State<'_, AppState>,
    mut proposal: MatrixResearchProposal,
) -> Result<MatrixResearchProposal, CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    if proposal.id.is_empty() {
        proposal.id = Uuid::new_v4().to_string();
    }
    let now = chrono::Utc::now().to_rfc3339();
    if proposal.created_at.is_empty() {
        proposal.created_at = now.clone();
    }
    proposal.updated_at = now;
    MatrixRepository::save_proposal(&conn, &proposal)?;
    Ok(proposal)
}

#[tauri::command]
pub async fn delete_matrix_proposal(
    state: State<'_, AppState>,
    proposal_id: String,
) -> Result<(), CommandError> {
    let db = state.db()?;
    let conn = db.lock()?;
    MatrixRepository::delete_proposal(&conn, &proposal_id).map_err(Into::into)
}
