//! Native System Tray icon & menu integration for Infinity Researcher.

use std::sync::Mutex;

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tracing::{info, warn};

use crate::commands::window::{
    perform_graceful_shutdown, SETTING_AUTOSTART_ENABLED, SETTING_CLOSE_BEHAVIOR,
};
use crate::services::{AutoStartService, SettingsService};
use crate::state::AppState;

pub const TRAY_ID: &str = "infinity-researcher-tray";
pub const MENU_SHOW_ID: &str = "tray_show";
pub const MENU_HIDE_ID: &str = "tray_hide";
pub const MENU_AUTOSTART_ID: &str = "tray_autostart";
pub const MENU_UPDATES_ID: &str = "tray_updates";
pub const MENU_QUIT_ID: &str = "tray_quit";

/// Stores handles to mutable tray menu items so Settings UI toggles stay synchronized.
pub struct TrayState {
    pub autostart_item: Mutex<Option<CheckMenuItem<Wry>>>,
}

impl Default for TrayState {
    fn default() -> Self {
        Self {
            autostart_item: Mutex::new(None),
        }
    }
}

impl TrayState {
    /// Updates the tray menu's "Launch at Startup" checkbox state if present.
    pub fn sync_autostart_checked(&self, checked: bool) {
        let guard = self
            .autostart_item
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(ref item) = *guard {
            let _ = item.set_checked(checked);
        }
    }
}

/// Shows, unminimizes, and focuses the main application window.
pub fn show_and_focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Hides the main application window into the system tray cleanly.
pub fn hide_main_window_to_tray(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
        let _ = app.emit("app:minimized-to-tray", ());
    }
}

fn load_fallback_tray_icon() -> Option<Image<'static>> {
    let png_bytes = include_bytes!("../icons/32x32.png");
    let decoded = image::load_from_memory(png_bytes).ok()?.to_rgba8();
    let (width, height) = decoded.dimensions();
    Some(Image::new_owned(decoded.into_raw(), width, height))
}

/// Builds and registers the desktop system tray icon and menu during application startup.
/// Safe to invoke repeatedly during startup retries; skips creation if already registered.
pub fn setup_system_tray(app: &AppHandle) -> Result<(), String> {
    if app.tray_by_id(TRAY_ID).is_some() {
        return Ok(());
    }

    let handle = app.clone();

    let icon = app
        .default_window_icon()
        .map(|ic| Image::new_owned(ic.rgba().to_vec(), ic.width(), ic.height()))
        .or_else(load_fallback_tray_icon)
        .ok_or_else(|| "Failed to resolve application tray icon".to_string())?;

    let autostart_initial = AutoStartService::is_enabled().unwrap_or(false);

    let show_item = MenuItem::with_id(
        &handle,
        MENU_SHOW_ID,
        "Open Infinity Researcher",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let hide_item = MenuItem::with_id(&handle, MENU_HIDE_ID, "Hide to Tray", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let sep1 = PredefinedMenuItem::separator(&handle).map_err(|e| e.to_string())?;
    let autostart_item = CheckMenuItem::with_id(
        &handle,
        MENU_AUTOSTART_ID,
        "Launch at System Startup",
        AutoStartService::is_supported(),
        autostart_initial,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let updates_item = MenuItem::with_id(
        &handle,
        MENU_UPDATES_ID,
        "Check for Updates...",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let sep2 = PredefinedMenuItem::separator(&handle).map_err(|e| e.to_string())?;
    let quit_item = MenuItem::with_id(
        &handle,
        MENU_QUIT_ID,
        "Quit Infinity Researcher",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;

    let menu = Menu::with_items(
        &handle,
        &[
            &show_item,
            &hide_item,
            &sep1,
            &autostart_item,
            &updates_item,
            &sep2,
            &quit_item,
        ],
    )
    .map_err(|e| e.to_string())?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Infinity Researcher — Local-First Academic Workspace")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_SHOW_ID => {
                show_and_focus_main_window(app);
            }
            MENU_HIDE_ID => {
                hide_main_window_to_tray(app);
            }
            MENU_AUTOSTART_ID => {
                let current = AutoStartService::is_enabled().unwrap_or(false);
                match AutoStartService::set_enabled(!current) {
                    Ok(next) => {
                        if let Some(ts) = app.try_state::<TrayState>() {
                            ts.sync_autostart_checked(next);
                        }
                        if let Some(state) = app.try_state::<AppState>() {
                            if let Ok(db) = state.db() {
                                let _ = SettingsService::set_setting(
                                    db,
                                    SETTING_AUTOSTART_ENABLED,
                                    if next { "true" } else { "false" },
                                );
                            }
                        }
                        let _ = app.emit("app:system-settings-changed", ());
                        info!(enabled = next, "Toggled Launch at Startup from system tray");
                    }
                    Err(err) => {
                        warn!(error = %err, "Failed toggling Launch at Startup from tray");
                    }
                }
            }
            MENU_UPDATES_ID => {
                show_and_focus_main_window(app);
                let _ = app.emit("app:open-updates", ());
            }
            MENU_QUIT_ID => {
                let app_clone = app.clone();
                tauri::async_runtime::spawn(async move {
                    perform_graceful_shutdown(&app_clone).await;
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let visible = win.is_visible().unwrap_or(false);
                    let minimized = win.is_minimized().unwrap_or(false);
                    let focused = win.is_focused().unwrap_or(false);
                    if visible && !minimized && focused {
                        let hide_on_click = app
                            .try_state::<AppState>()
                            .and_then(|s| {
                                s.db().ok().and_then(|db| {
                                    SettingsService::get_setting(db, SETTING_CLOSE_BEHAVIOR)
                                        .ok()
                                        .flatten()
                                })
                            })
                            .map(|b| b == "minimize_to_tray")
                            .unwrap_or(false);
                        if hide_on_click {
                            hide_main_window_to_tray(app);
                        } else {
                            show_and_focus_main_window(app);
                        }
                    } else {
                        show_and_focus_main_window(app);
                    }
                }
            } else if let TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } = event
            {
                show_and_focus_main_window(tray.app_handle());
            }
        })
        .build(&handle)
        .map_err(|e| format!("Failed to build system tray icon: {}", e))?;

    if let Some(existing) = app.try_state::<TrayState>() {
        *existing
            .autostart_item
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(autostart_item);
    } else {
        app.manage(TrayState {
            autostart_item: Mutex::new(Some(autostart_item)),
        });
    }

    Ok(())
}
