use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::State;
use tracing::info;

use crate::academic_sources::{
    AcademicSearchQuery, ImportSummary, NormalizedWork, ProviderCapabilities, ProviderHealthCheck,
    ProviderId, UnifiedSearchResponse,
};
use crate::errors::CommandError;
use crate::repositories::SettingsRepository;
use crate::scrapers::url_guard::UrlGuard;
use crate::services::SettingsService;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderConfigStatus {
    pub provider_id: String,
    pub is_configured: bool,
    pub requires_api_key: bool,
}

/// Lists all supported academic sources, their descriptions, and supported filters.
#[tauri::command]
pub async fn list_academic_providers(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderCapabilities>, CommandError> {
    info!("Handling list_academic_providers command invocation");
    Ok(state.search_service.registry().list_capabilities())
}

/// Executes unified academic discovery across selected providers with isolated error handling.
#[tauri::command]
pub async fn search_academic_sources(
    state: State<'_, AppState>,
    query: AcademicSearchQuery,
) -> Result<UnifiedSearchResponse, CommandError> {
    info!(query = %query.query, "Handling search_academic_sources command invocation");

    let mut api_keys: HashMap<String, String> = HashMap::new();
    if let Ok(db) = state.db() {
        if let Ok(conn) = db.lock() {
            if let Ok(Some(s2_key)) = SettingsRepository::get(&conn, "semantic_scholar_api_key") {
                api_keys.insert("semantic_scholar".to_string(), s2_key);
            }
            if let Ok(Some(oa_key)) = SettingsRepository::get(&conn, "openalex_api_key") {
                api_keys.insert("openalex".to_string(), oa_key);
            }
        }
    }

    state
        .search_service
        .search(query, api_keys)
        .await
        .map_err(Into::into)
}

/// Imports selected search result works into the SQLite research library.
#[tauri::command]
pub async fn import_search_results(
    state: State<'_, AppState>,
    works: Vec<NormalizedWork>,
    target_collection_id: Option<String>,
) -> Result<ImportSummary, CommandError> {
    info!(count = works.len(), target_collection = ?target_collection_id, "Handling import_search_results command invocation");
    let db = state.db()?;
    crate::academic_sources::AcademicSearchService::import_works(db, works, target_collection_id)
        .map_err(Into::into)
}

/// Retrieves configuration status for API keys without returning secret values.
#[tauri::command]
pub async fn get_provider_config_status(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderConfigStatus>, CommandError> {
    let db = state.db()?;
    let conn = db.lock().map_err(CommandError::from)?;

    let is_set = |key: &str| {
        SettingsRepository::get(&conn, key)
            .ok()
            .flatten()
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false)
    };

    let s2_configured = is_set("semantic_scholar_api_key");
    let oa_configured = is_set("openalex_api_key");
    let core_configured = is_set("core_api_key");
    let unpaywall_configured = is_set("unpaywall_email");
    let institutional_proxy_configured = is_set("institutional_proxy_url");

    Ok(vec![
        ProviderConfigStatus {
            provider_id: "openalex".to_string(),
            is_configured: oa_configured,
            requires_api_key: false,
        },
        ProviderConfigStatus {
            provider_id: "crossref".to_string(),
            is_configured: true,
            requires_api_key: false,
        },
        ProviderConfigStatus {
            provider_id: "semantic_scholar".to_string(),
            is_configured: s2_configured,
            requires_api_key: false,
        },
        ProviderConfigStatus {
            provider_id: "arxiv".to_string(),
            is_configured: true,
            requires_api_key: false,
        },
        ProviderConfigStatus {
            provider_id: "europe_pmc".to_string(),
            is_configured: true,
            requires_api_key: false,
        },
        ProviderConfigStatus {
            provider_id: "core".to_string(),
            is_configured: core_configured,
            requires_api_key: false,
        },
        ProviderConfigStatus {
            provider_id: "unpaywall".to_string(),
            is_configured: unpaywall_configured,
            requires_api_key: false,
        },
        ProviderConfigStatus {
            provider_id: "institutional_proxy".to_string(),
            is_configured: institutional_proxy_configured,
            requires_api_key: false,
        },
    ])
}

/// Sets an optional provider API key, contact email, or HTTPS institutional proxy prefix in settings.
#[tauri::command]
pub async fn set_provider_api_key(
    state: State<'_, AppState>,
    provider_id: String,
    api_key: String,
) -> Result<(), CommandError> {
    info!(provider = %provider_id, "Saving provider configuration setting");
    let db = state.db()?;
    let pid = provider_id.to_lowercase();
    let pid = pid.trim();
    let clean_val = api_key.trim();

    let setting_key = match pid {
        "institutional_proxy" => {
            if !clean_val.is_empty() {
                let parsed = UrlGuard::validate_url(clean_val).map_err(|e| {
                    CommandError::new(
                        "INVALID_PROXY_URL",
                        format!("Institutional proxy URL rejected by security guard: {}", e),
                        false,
                    )
                })?;
                if parsed.scheme() != "https" {
                    return Err(CommandError::new(
                        "INVALID_PROXY_URL",
                        "Institutional proxy URL must use secure https:// protocol.",
                        false,
                    ));
                }
            }
            "institutional_proxy_url".to_string()
        }
        "unpaywall" => {
            if !clean_val.is_empty() && !clean_val.contains('@') {
                return Err(CommandError::new(
                    "INVALID_EMAIL",
                    "Please enter a valid contact email for Unpaywall API polite pool access.",
                    false,
                ));
            }
            "unpaywall_email".to_string()
        }
        other => format!("{}_api_key", other),
    };

    SettingsService::set_setting(db, &setting_key, clean_val).map_err(Into::into)
}

/// Runs diagnostic health checks against specified or all academic providers.
#[tauri::command]
pub async fn check_academic_provider_health(
    state: State<'_, AppState>,
    provider_id: Option<String>,
) -> Result<Vec<ProviderHealthCheck>, CommandError> {
    info!(?provider_id, "Checking academic provider health");
    let pid_opt = provider_id.and_then(|s| ProviderId::parse(&s));
    Ok(state.search_service.check_provider_health(pid_opt).await)
}

/// Retrieves the complete capabilities declaration matrix for all registered academic providers.
#[tauri::command]
pub async fn get_provider_capabilities(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderCapabilities>, CommandError> {
    info!("Handling get_provider_capabilities command invocation");
    Ok(state.search_service.registry().list_capabilities())
}

/// Enriches an existing paper with external metadata from scholarly index providers.
#[tauri::command]
pub async fn enrich_paper_metadata(
    state: State<'_, AppState>,
    paper_id: String,
) -> Result<crate::domain::paper::Paper, CommandError> {
    info!(paper_id = %paper_id, "Handling enrich_paper_metadata command invocation");
    let db = state.db()?;
    state
        .search_service
        .enrich_paper_by_id(db, &paper_id)
        .await
        .map_err(Into::into)
}
