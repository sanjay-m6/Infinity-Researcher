//! Desktop window controls, close confirmation lifecycle, tray hiding & auto-start settings.

use std::sync::atomic::Ordering;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, Window};
use tracing::info;

use crate::ai_engine::LocalAiState;
use crate::errors::CommandError;
use crate::services::{AutoStartService, SettingsService};
use crate::state::AppState;
use crate::tray::{hide_main_window_to_tray, show_and_focus_main_window, TrayState, TRAY_ID};

pub const SETTING_CLOSE_BEHAVIOR: &str = "system.close_behavior";
pub const SETTING_AUTOSTART_ENABLED: &str = "system.autostart_enabled";
pub const SETTING_START_MINIMIZED: &str = "system.start_minimized_to_tray";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ActiveBackgroundTasksSummary {
    pub total_active: usize,
    pub active_downloads: usize,
    pub active_pipelines: usize,
    pub active_crawls: usize,
    pub local_ai_running: bool,
    pub descriptions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloseRequestedPayload {
    pub preferred_behavior: String,
    pub active_tasks: ActiveBackgroundTasksSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SystemBehaviorSettings {
    pub close_behavior: String,
    pub autostart_enabled: bool,
    pub autostart_supported: bool,
    pub start_minimized_to_tray: bool,
    pub tray_available: bool,
}

pub fn normalize_close_behavior(raw: Option<&str>) -> String {
    match raw.map(|s| s.trim()).unwrap_or("ask") {
        "minimize_to_tray" => "minimize_to_tray".to_string(),
        "exit" => "exit".to_string(),
        _ => "ask".to_string(),
    }
}

/// Inspects live background engines so the close confirmation alert can warn before interrupting work.
pub async fn collect_active_background_tasks(app: &AppHandle) -> ActiveBackgroundTasksSummary {
    let mut active_downloads = 0usize;
    let mut active_pipelines = 0usize;
    let mut active_crawls = 0usize;
    let mut active_ocr = 0usize;

    if let Some(state) = app.try_state::<AppState>() {
        active_downloads = state.download_manager.active_download_count().await;
        active_pipelines = state.paper_orchestra.active_runs.read().await.len();
        active_crawls = state.crawl_engine.active_crawl_count().await;
        active_ocr = state.ocr_service.active_job_count().await;
    }

    let local_ai_running = if let Some(ai_state) = app.try_state::<LocalAiState>() {
        let mut guard = ai_state
            .server_process
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(child) = guard.as_mut() {
            matches!(child.try_wait(), Ok(None))
        } else {
            false
        }
    } else {
        false
    };

    let mut descriptions = Vec::new();
    if active_pipelines > 0 {
        descriptions.push(format!(
            "{} active PaperOrchestra synthesis pipeline{}",
            active_pipelines,
            if active_pipelines == 1 { "" } else { "s" }
        ));
    }
    if active_downloads > 0 {
        descriptions.push(format!(
            "{} PDF download{} in progress",
            active_downloads,
            if active_downloads == 1 { "" } else { "s" }
        ));
    }
    if active_crawls > 0 {
        descriptions.push(format!(
            "{} active web crawl{}",
            active_crawls,
            if active_crawls == 1 { "" } else { "s" }
        ));
    }
    if active_ocr > 0 {
        descriptions.push(format!(
            "{} active PDF OCR job{}",
            active_ocr,
            if active_ocr == 1 { "" } else { "s" }
        ));
    }
    active_pipelines += active_ocr;
    if local_ai_running {
        descriptions.push("Local AI inference engine running in background".to_string());
    }

    let total_active =
        active_downloads + active_pipelines + active_crawls + usize::from(local_ai_running);

    ActiveBackgroundTasksSummary {
        total_active,
        active_downloads,
        active_pipelines,
        active_crawls,
        local_ai_running,
        descriptions,
    }
}

/// Cleanly cancels background pollers/downloads/crawls, stops any local AI sidecar, removes tray icon, and exits.
pub async fn perform_graceful_shutdown(app: &AppHandle) {
    info!("Performing graceful desktop shutdown");

    if let Some(state) = app.try_state::<AppState>() {
        if state.is_quitting.swap(true, Ordering::SeqCst) {
            // Shutdown already initiated
            return;
        }
        state.publish_guide_poller_cancel.cancel();
        state.download_manager.cancel_all().await;
        state.crawl_engine.cancel_all_jobs().await;

        let active_tokens: Vec<_> = {
            let guard = state.paper_orchestra.active_runs.read().await;
            guard.values().cloned().collect()
        };
        for token in active_tokens {
            token.cancel();
        }
    }

    if let Some(ai_state) = app.try_state::<LocalAiState>() {
        let mut guard = ai_state
            .server_process
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
        }
        *ai_state
            .active_model
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = None;
    }

    let _ = app.remove_tray_by_id(TRAY_ID);
    app.exit(0);
}

/// Handles a close attempt according to user preference & active background tasks.
pub async fn handle_window_close_intent(app: &AppHandle) {
    let preferred_behavior = if let Some(state) = app.try_state::<AppState>() {
        state
            .db()
            .ok()
            .and_then(|db| {
                SettingsService::get_setting(db, SETTING_CLOSE_BEHAVIOR)
                    .ok()
                    .flatten()
            })
            .as_deref()
            .map(|s| normalize_close_behavior(Some(s)))
            .unwrap_or_else(|| "ask".to_string())
    } else {
        "ask".to_string()
    };

    let active_tasks = collect_active_background_tasks(app).await;

    if preferred_behavior == "minimize_to_tray" {
        hide_main_window_to_tray(app);
        return;
    }

    if preferred_behavior == "exit" && active_tasks.total_active == 0 {
        perform_graceful_shutdown(app).await;
        return;
    }

    // Either "ask" mode or active background jobs need confirmation before exit
    show_and_focus_main_window(app);
    let _ = app.emit(
        "app:close-requested",
        CloseRequestedPayload {
            preferred_behavior,
            active_tasks,
        },
    );
}

#[tauri::command]
pub fn window_minimize(window: Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn window_toggle_maximize(window: Window) -> Result<bool, String> {
    let is_max = window.is_maximized().map_err(|e| e.to_string())?;
    if is_max {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
pub fn window_close(window: Window) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn window_is_maximized(window: Window) -> Result<bool, String> {
    window.is_maximized().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn window_start_dragging(window: Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn window_hide_to_tray(app: AppHandle) -> Result<(), String> {
    hide_main_window_to_tray(&app);
    Ok(())
}

#[tauri::command]
pub fn window_show_from_tray(app: AppHandle) -> Result<(), String> {
    show_and_focus_main_window(&app);
    Ok(())
}

/// Reveals the main window once startup HTML/React is ready unless launched minimized in tray.
pub fn reveal_main_window_once(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        if state.launched_minimized.load(Ordering::SeqCst) {
            return;
        }
        if state.window_revealed.swap(true, Ordering::SeqCst) {
            return;
        }
    }
    show_and_focus_main_window(app);
}

#[tauri::command]
pub fn app_frontend_ready(app: AppHandle) -> Result<(), String> {
    crate::startup::mark_frontend_ready(&app);
    Ok(())
}

#[tauri::command]
pub async fn app_quit(app: AppHandle) -> Result<(), String> {
    perform_graceful_shutdown(&app).await;
    Ok(())
}

#[tauri::command]
pub async fn get_active_background_tasks(
    app: AppHandle,
) -> Result<ActiveBackgroundTasksSummary, String> {
    Ok(collect_active_background_tasks(&app).await)
}

#[tauri::command]
pub fn get_system_behavior_settings(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<SystemBehaviorSettings, CommandError> {
    let db = state.db()?;
    let close_behavior = normalize_close_behavior(
        SettingsService::get_setting(db, SETTING_CLOSE_BEHAVIOR)?.as_deref(),
    );
    let start_minimized_to_tray = SettingsService::get_setting(db, SETTING_START_MINIMIZED)?
        .map(|v| v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    let autostart_enabled = AutoStartService::is_enabled().unwrap_or_else(|_| {
        SettingsService::get_setting(db, SETTING_AUTOSTART_ENABLED)
            .ok()
            .flatten()
            .map(|v| v.eq_ignore_ascii_case("true"))
            .unwrap_or(false)
    });
    let tray_available = app.tray_by_id(TRAY_ID).is_some();

    Ok(SystemBehaviorSettings {
        close_behavior,
        autostart_enabled,
        autostart_supported: AutoStartService::is_supported(),
        start_minimized_to_tray,
        tray_available,
    })
}

#[tauri::command]
pub fn set_close_behavior(
    state: State<'_, AppState>,
    behavior: String,
) -> Result<String, CommandError> {
    let normalized = normalize_close_behavior(Some(&behavior));
    let db = state.db()?;
    SettingsService::set_setting(db, SETTING_CLOSE_BEHAVIOR, &normalized)?;
    Ok(normalized)
}

#[tauri::command]
pub fn set_autostart_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, CommandError> {
    let actual = AutoStartService::set_enabled(enabled)?;
    let db = state.db()?;
    SettingsService::set_setting(
        db,
        SETTING_AUTOSTART_ENABLED,
        if actual { "true" } else { "false" },
    )?;
    if let Some(tray_state) = app.try_state::<TrayState>() {
        tray_state.sync_autostart_checked(actual);
    }
    let _ = app.emit("app:system-settings-changed", ());
    Ok(actual)
}

#[tauri::command]
pub fn set_start_minimized_to_tray(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, CommandError> {
    let db = state.db()?;
    SettingsService::set_setting(
        db,
        SETTING_START_MINIMIZED,
        if enabled { "true" } else { "false" },
    )?;
    Ok(enabled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_close_behavior_variants_safely() {
        assert_eq!(normalize_close_behavior(None), "ask");
        assert_eq!(normalize_close_behavior(Some("unknown")), "ask");
        assert_eq!(
            normalize_close_behavior(Some(" minimize_to_tray ")),
            "minimize_to_tray"
        );
        assert_eq!(normalize_close_behavior(Some("exit")), "exit");
    }
}
