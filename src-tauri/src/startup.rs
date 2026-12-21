//! Native startup splash screen coordinator and phased backend initialization pipeline.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewWindow, WebviewWindowBuilder,
};
use tokio::sync::oneshot;
use tracing::{error, info, warn};

use crate::commands::window::SETTING_START_MINIMIZED;
use crate::config::AppConfig;
use crate::database::Database;
use crate::services::SettingsService;
use crate::state::AppState;
use crate::tray::{self, show_and_focus_main_window};

pub const SPLASH_WINDOW_LABEL: &str = "splash";
pub const MAIN_WINDOW_LABEL: &str = "main";
pub const STARTUP_PROGRESS_EVENT: &str = "startup://progress";

const SPLASH_WIDTH_LOGICAL: f64 = 480.0;
const SPLASH_HEIGHT_LOGICAL: f64 = 280.0;
#[cfg(debug_assertions)]
const FRONTEND_READY_TIMEOUT_SECS: u64 = 90;
#[cfg(not(debug_assertions))]
const FRONTEND_READY_TIMEOUT_SECS: u64 = 30;
const FRONTEND_SLOW_HINT_SECS: u64 = 5;
const HANDOFF_CLOSE_FALLBACK_MS: u64 = 350;
const MAX_ERROR_MESSAGE_LEN: usize = 220;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StartupPhase {
    Starting,
    ResolvingPaths,
    OpeningDatabase,
    BuildingServices,
    RecoveringDownloads,
    StartingBackground,
    CreatingMainWindow,
    RestoringSession,
    Ready,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupSnapshot {
    pub phase: StartupPhase,
    pub progress: u8,
    pub status: String,
    pub error: Option<String>,
    pub can_retry: bool,
    pub ready: bool,
    pub app_version: String,
    pub attempt: u64,
}

impl StartupSnapshot {
    pub fn initial() -> Self {
        Self {
            phase: StartupPhase::Starting,
            progress: 4,
            status: "Starting Infinity Researcher...".to_string(),
            error: None,
            can_retry: false,
            ready: false,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            attempt: 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub struct StartupCoordinator {
    snapshot: Mutex<StartupSnapshot>,
    is_initializing: AtomicBool,
    backend_ready: AtomicBool,
    frontend_ready: AtomicBool,
    splash_shown: AtomicBool,
    splash_closed: AtomicBool,
    handoff_started: AtomicBool,
    should_show_splash: AtomicBool,
    launched_minimized: AtomicBool,
    launched_via_autostart: AtomicBool,
    poller_started: AtomicBool,
    attempt: AtomicU64,
    active_monitor_rect: Mutex<Option<MonitorGeometry>>,
    prepared_database: Mutex<Option<Arc<Database>>>,
}

impl Default for StartupCoordinator {
    fn default() -> Self {
        Self {
            snapshot: Mutex::new(StartupSnapshot::initial()),
            is_initializing: AtomicBool::new(false),
            backend_ready: AtomicBool::new(false),
            frontend_ready: AtomicBool::new(false),
            splash_shown: AtomicBool::new(false),
            splash_closed: AtomicBool::new(false),
            handoff_started: AtomicBool::new(false),
            should_show_splash: AtomicBool::new(false),
            launched_minimized: AtomicBool::new(false),
            launched_via_autostart: AtomicBool::new(false),
            poller_started: AtomicBool::new(false),
            attempt: AtomicU64::new(0),
            active_monitor_rect: Mutex::new(None),
            prepared_database: Mutex::new(None),
        }
    }
}

struct InitGuard<'a>(&'a AtomicBool);

impl Drop for InitGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl StartupCoordinator {
    pub fn snapshot(&self) -> StartupSnapshot {
        self.snapshot
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn set_stage(
        &self,
        app: &AppHandle,
        phase: StartupPhase,
        progress: u8,
        status: impl Into<String>,
    ) {
        let payload = {
            let mut guard = self.snapshot.lock().unwrap_or_else(|e| e.into_inner());
            guard.phase = phase;
            guard.progress = progress.min(100);
            guard.status = status.into();
            guard.error = None;
            guard.can_retry = false;
            guard.ready = phase == StartupPhase::Ready;
            guard.attempt = self.attempt.load(Ordering::SeqCst);
            guard.clone()
        };
        let _ = app.emit_to(SPLASH_WINDOW_LABEL, STARTUP_PROGRESS_EVENT, &payload);
    }

    fn set_error(&self, app: &AppHandle, message: impl Into<String>) {
        let sanitized = sanitize_error_message(&message.into());
        let payload = {
            let mut guard = self.snapshot.lock().unwrap_or_else(|e| e.into_inner());
            guard.phase = StartupPhase::Error;
            guard.status = "Initialization failed".to_string();
            guard.error = Some(sanitized);
            guard.can_retry = true;
            guard.ready = false;
            guard.attempt = self.attempt.load(Ordering::SeqCst);
            guard.clone()
        };
        let _ = app.emit_to(SPLASH_WINDOW_LABEL, STARTUP_PROGRESS_EVENT, &payload);
    }
}

fn sanitize_error_message(raw: &str) -> String {
    let compact = raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let normalized = if compact.is_empty() {
        "Unable to finish starting Infinity Researcher.".to_string()
    } else {
        compact
    };
    if normalized.chars().count() <= MAX_ERROR_MESSAGE_LEN {
        normalized
    } else {
        let mut truncated: String = normalized.chars().take(MAX_ERROR_MESSAGE_LEN - 1).collect();
        truncated.push('…');
        truncated
    }
}

/// Checks whether a physical point falls inside a monitor rectangle.
pub fn rect_contains_point(rect: MonitorGeometry, px: f64, py: f64) -> bool {
    let x0 = rect.x as f64;
    let y0 = rect.y as f64;
    let x1 = x0 + rect.width as f64;
    let y1 = y0 + rect.height as f64;
    px >= x0 && px < x1 && py >= y0 && py < y1
}

/// Computes the top-left physical coordinate to center a window inside a monitor work area.
/// Uses `i64` arithmetic so negative coordinates on secondary monitors never overflow.
pub fn compute_centered_position(
    rect: MonitorGeometry,
    win_width: u32,
    win_height: u32,
) -> (i32, i32) {
    let dx = ((rect.width as i64) - (win_width as i64)) / 2;
    let dy = ((rect.height as i64) - (win_height as i64)) / 2;
    let x = (rect.x as i64 + dx).clamp(i32::MIN as i64, i32::MAX as i64) as i32;
    let y = (rect.y as i64 + dy).clamp(i32::MIN as i64, i32::MAX as i64) as i32;
    (x, y)
}

fn resolve_active_monitor_rect(app: &AppHandle) -> Option<MonitorGeometry> {
    if let Ok(cursor) = app.cursor_position() {
        if let Ok(monitors) = app.available_monitors() {
            for monitor in monitors {
                let pos = monitor.position();
                let size = monitor.size();
                let full_rect = MonitorGeometry {
                    x: pos.x,
                    y: pos.y,
                    width: size.width,
                    height: size.height,
                };
                if rect_contains_point(full_rect, cursor.x, cursor.y) {
                    let work = monitor.work_area();
                    return Some(MonitorGeometry {
                        x: work.position.x,
                        y: work.position.y,
                        width: work.size.width,
                        height: work.size.height,
                    });
                }
            }
        }
    }

    let fallback_monitor = app
        .get_webview_window(SPLASH_WINDOW_LABEL)
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| {
            app.get_webview_window(MAIN_WINDOW_LABEL)
                .and_then(|w| w.current_monitor().ok().flatten())
        })
        .or_else(|| app.primary_monitor().ok().flatten());

    fallback_monitor.map(|monitor| {
        let work = monitor.work_area();
        MonitorGeometry {
            x: work.position.x,
            y: work.position.y,
            width: work.size.width,
            height: work.size.height,
        }
    })
}

fn get_or_resolve_target_rect(app: &AppHandle) -> Option<MonitorGeometry> {
    if let Some(coord) = app.try_state::<StartupCoordinator>() {
        if let Some(cached) = *coord
            .active_monitor_rect
            .lock()
            .unwrap_or_else(|e| e.into_inner())
        {
            return Some(cached);
        }
        let resolved = resolve_active_monitor_rect(app);
        if let Some(rect) = resolved {
            *coord
                .active_monitor_rect
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(rect);
        }
        return resolved;
    }
    resolve_active_monitor_rect(app)
}

fn center_window_on_rect(
    window: &WebviewWindow,
    rect: MonitorGeometry,
    fallback_logical_size: (f64, f64),
) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let size = window.outer_size().unwrap_or_else(|_| tauri::PhysicalSize {
        width: (fallback_logical_size.0 * scale).round() as u32,
        height: (fallback_logical_size.1 * scale).round() as u32,
    });
    let (x, y) = compute_centered_position(rect, size.width, size.height);
    let _ = window.set_position(PhysicalPosition::new(x, y));

    // Re-center once if moving to a monitor with a different DPI changed the outer size.
    if let Ok(after) = window.outer_size() {
        if after.width != size.width || after.height != size.height {
            let (nx, ny) = compute_centered_position(rect, after.width, after.height);
            let _ = window.set_position(PhysicalPosition::new(nx, ny));
        }
    }
}

/// Initializes startup coordination in Tauri's `setup` hook and starts background initialization
/// immediately without blocking the main UI thread.
pub fn init_and_spawn(app: &AppHandle, launched_via_autostart: bool) {
    if app.try_state::<StartupCoordinator>().is_none() {
        app.manage(StartupCoordinator::default());
    }

    if let Some(coord) = app.try_state::<StartupCoordinator>() {
        coord
            .launched_via_autostart
            .store(launched_via_autostart, Ordering::SeqCst);

        if !launched_via_autostart {
            coord.should_show_splash.store(true, Ordering::SeqCst);
            if let Some(rect) = get_or_resolve_target_rect(app) {
                if let Some(splash) = app.get_webview_window(SPLASH_WINDOW_LABEL) {
                    center_window_on_rect(
                        &splash,
                        rect,
                        (SPLASH_WIDTH_LOGICAL, SPLASH_HEIGHT_LOGICAL),
                    );
                }
            }
        }
    }

    spawn_initialization(app.clone());
}

fn show_splash_if_allowed(app: &AppHandle) {
    let Some(coord) = app.try_state::<StartupCoordinator>() else {
        return;
    };

    if !coord.should_show_splash.load(Ordering::SeqCst)
        || coord.launched_minimized.load(Ordering::SeqCst)
        || coord.handoff_started.load(Ordering::SeqCst)
        || coord.splash_closed.load(Ordering::SeqCst)
    {
        return;
    }

    if coord.splash_shown.swap(true, Ordering::SeqCst) {
        return;
    }

    let app_for_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(splash) = app_for_main.get_webview_window(SPLASH_WINDOW_LABEL) {
            if let Some(rect) = get_or_resolve_target_rect(&app_for_main) {
                center_window_on_rect(&splash, rect, (SPLASH_WIDTH_LOGICAL, SPLASH_HEIGHT_LOGICAL));
            }
            let _ = splash.show();
            let _ = splash.set_focus();
        }
    });
}

async fn run_on_main_thread_result<T, F>(app: &AppHandle, task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(AppHandle) -> Result<T, String> + Send + 'static,
{
    let (tx, rx) = oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(task(handle));
    })
    .map_err(|e| format!("Failed to schedule main-thread task: {}", e))?;

    rx.await
        .map_err(|_| "Main-thread startup task was cancelled".to_string())?
}

fn ensure_main_window(app: &AppHandle, reload_if_exists: bool) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if reload_if_exists {
            existing
                .eval("window.location.reload()")
                .map_err(|e| format!("Failed to reload main window: {}", e))?;
        }
        return Ok(());
    }

    let main_config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW_LABEL)
        .cloned()
        .ok_or_else(|| "Main window configuration missing from tauri.conf.json".to_string())?;

    let fallback_size = (main_config.width, main_config.height);
    let window = WebviewWindowBuilder::from_config(app, &main_config)
        .map_err(|e| format!("Failed to prepare main window: {}", e))?
        .visible(false)
        .build()
        .map_err(|e| format!("Failed to create main window: {}", e))?;

    if let Some(rect) = get_or_resolve_target_rect(app) {
        center_window_on_rect(&window, rect, fallback_size);
    }

    Ok(())
}

fn close_splash_window(app: &AppHandle) {
    let app_for_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(splash) = app_for_main.get_webview_window(SPLASH_WINDOW_LABEL) {
            let _ = splash.destroy();
        }
    });
}

fn reveal_main_behind_splash(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        if state.launched_minimized.load(Ordering::SeqCst) {
            return;
        }
        state.window_revealed.store(true, Ordering::SeqCst);
    }

    let app_for_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(main) = app_for_main.get_webview_window(MAIN_WINDOW_LABEL) {
            let _ = main.unminimize();
            let _ = main.show();
        }
    });
}

/// Closes the splash window exactly once and brings keyboard focus to the main window.
pub fn finish_handoff(app: &AppHandle) {
    let Some(coord) = app.try_state::<StartupCoordinator>() else {
        show_and_focus_main_window(app);
        return;
    };

    if coord.launched_minimized.load(Ordering::SeqCst) {
        if !coord.splash_closed.swap(true, Ordering::SeqCst) {
            close_splash_window(app);
        }
        return;
    }

    if coord.splash_closed.swap(true, Ordering::SeqCst) {
        return;
    }

    let app_for_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(splash) = app_for_main.get_webview_window(SPLASH_WINDOW_LABEL) {
            let _ = splash.destroy();
        }
        show_and_focus_main_window(&app_for_main);
    });
}

fn begin_handoff(app: &AppHandle) {
    let Some(coord) = app.try_state::<StartupCoordinator>() else {
        show_and_focus_main_window(app);
        return;
    };

    if coord.launched_minimized.load(Ordering::SeqCst) {
        finish_handoff(app);
        return;
    }

    if coord.handoff_started.swap(true, Ordering::SeqCst) {
        return;
    }

    if let Some(state) = app.try_state::<AppState>() {
        state.window_revealed.store(true, Ordering::SeqCst);
    }

    coord.set_stage(app, StartupPhase::Ready, 100, "Ready");

    let splash_visible = coord.splash_shown.load(Ordering::SeqCst)
        && !coord.splash_closed.load(Ordering::SeqCst)
        && app.get_webview_window(SPLASH_WINDOW_LABEL).is_some();

    if !splash_visible {
        finish_handoff(app);
        return;
    }

    // Show the ready main window directly beneath the always-on-top splash window so there is
    // never an exposed desktop gap or black frame as the splash fades out.
    reveal_main_behind_splash(app);

    let fallback_app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(HANDOFF_CLOSE_FALLBACK_MS)).await;
        if let Some(c) = fallback_app.try_state::<StartupCoordinator>() {
            if !c.splash_closed.load(Ordering::SeqCst) {
                finish_handoff(&fallback_app);
            }
        }
    });
}

/// Spawns the real phased backend initialization pipeline.
/// Safe to invoke again for retries; concurrent calls are ignored.
pub fn spawn_initialization(app: AppHandle) {
    let Some(coord) = app.try_state::<StartupCoordinator>() else {
        return;
    };

    if coord.handoff_started.load(Ordering::SeqCst) {
        return;
    }

    if coord.is_initializing.swap(true, Ordering::SeqCst) {
        return;
    }

    let attempt = coord.attempt.fetch_add(1, Ordering::SeqCst) + 1;
    coord.frontend_ready.store(false, Ordering::SeqCst);

    tauri::async_runtime::spawn(async move {
        let result = run_initialization_pipeline(&app, attempt).await;

        if let Some(coord) = app.try_state::<StartupCoordinator>() {
            coord.is_initializing.store(false, Ordering::SeqCst);

            match result {
                Ok(should_wait_for_frontend) => {
                    if should_wait_for_frontend {
                        if coord.frontend_ready.load(Ordering::SeqCst) {
                            begin_handoff(&app);
                        } else {
                            let hint_app = app.clone();
                            tauri::async_runtime::spawn(async move {
                                tokio::time::sleep(Duration::from_secs(FRONTEND_SLOW_HINT_SECS))
                                    .await;
                                if let Some(c) = hint_app.try_state::<StartupCoordinator>() {
                                    if c.attempt.load(Ordering::SeqCst) == attempt
                                        && !c.frontend_ready.load(Ordering::SeqCst)
                                        && !c.handoff_started.load(Ordering::SeqCst)
                                        && !c.launched_minimized.load(Ordering::SeqCst)
                                        && c.snapshot().phase != StartupPhase::Error
                                    {
                                        let msg = if cfg!(debug_assertions) {
                                            "Bundling & loading workspace interface..."
                                        } else {
                                            "Preparing workspace interface..."
                                        };
                                        c.set_stage(
                                            &hint_app,
                                            StartupPhase::RestoringSession,
                                            96,
                                            msg,
                                        );
                                    }
                                }
                            });

                            let timeout_app = app.clone();
                            tauri::async_runtime::spawn(async move {
                                tokio::time::sleep(Duration::from_secs(
                                    FRONTEND_READY_TIMEOUT_SECS,
                                ))
                                .await;
                                if let Some(c) = timeout_app.try_state::<StartupCoordinator>() {
                                    if c.attempt.load(Ordering::SeqCst) == attempt
                                        && !c.frontend_ready.load(Ordering::SeqCst)
                                        && !c.handoff_started.load(Ordering::SeqCst)
                                        && !c.launched_minimized.load(Ordering::SeqCst)
                                        && c.snapshot().phase != StartupPhase::Error
                                    {
                                        error!("Main frontend did not report ready within timeout");
                                        c.set_error(
                                            &timeout_app,
                                            "Workspace interface did not finish loading in time. Please retry.",
                                        );
                                    }
                                }
                            });
                        }
                    }
                }
                Err(err) => {
                    error!(attempt, error = %err, "Startup initialization failed");
                    // Make sure the splash window is visible if a failure occurs during autostart
                    // before we knew whether to start minimized.
                    if !coord.launched_minimized.load(Ordering::SeqCst) {
                        coord.should_show_splash.store(true, Ordering::SeqCst);
                        show_splash_if_allowed(&app);
                    }
                    coord.set_error(&app, err);
                }
            }
        }
    });
}

async fn run_initialization_pipeline(app: &AppHandle, attempt: u64) -> Result<bool, String> {
    let coord = app
        .try_state::<StartupCoordinator>()
        .ok_or_else(|| "Startup coordinator is unavailable".to_string())?;
    let _guard = InitGuard(&coord.is_initializing);

    // Stage 1: Resolve application directories
    coord.set_stage(
        app,
        StartupPhase::ResolvingPaths,
        12,
        "Resolving application directories...",
    );

    let db_path = if app.try_state::<AppState>().is_some() {
        None
    } else {
        let app_data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to resolve application data directory: {}", e))?;
        let legacy_db_path = app_data_dir.join("research-paper-scraper.sqlite3");
        let resolved = if legacy_db_path.exists() {
            legacy_db_path
        } else {
            app_data_dir.join("infinity-researcher.sqlite3")
        };
        Some(resolved)
    };

    // Stage 2: Open SQLite database & run migrations
    let database = if app.try_state::<AppState>().is_some() {
        app.try_state::<AppState>().and_then(|s| s.database.clone())
    } else {
        let cached = coord
            .prepared_database
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        if let Some(db) = cached {
            Some(db)
        } else {
            coord.set_stage(
                app,
                StartupPhase::OpeningDatabase,
                28,
                "Opening local SQLite database...",
            );
            let target_path =
                db_path.ok_or_else(|| "Database path could not be resolved".to_string())?;
            info!(path = %target_path.display(), "Initializing SQLite database");

            let db = tokio::task::spawn_blocking(move || -> Result<Arc<Database>, String> {
                let opened = Database::open_file(&target_path)
                    .map_err(|e| format!("Database initialization failed: {}", e))?;
                let info = opened
                    .get_info()
                    .map_err(|e| format!("Database health verification failed: {}", e))?;
                info!(
                    schema_version = info.schema_version,
                    journal_mode = %info.journal_mode,
                    "SQLite database ready"
                );
                Ok(Arc::new(opened))
            })
            .await
            .map_err(|e| format!("Database initialization worker panicked: {}", e))??;

            *coord
                .prepared_database
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(db.clone());
            Some(db)
        }
    };

    // Stage 3: Build configuration and core services (only once)
    if app.try_state::<AppState>().is_none() {
        coord.set_stage(
            app,
            StartupPhase::BuildingServices,
            52,
            "Initializing core research services...",
        );

        let db_for_state = database.clone();
        let state = tokio::task::spawn_blocking(move || -> Result<AppState, String> {
            let config = AppConfig::default();
            config
                .validate()
                .map_err(|e| format!("Configuration validation failed: {}", e))?;
            Ok(AppState::new_without_recovery(config, db_for_state))
        })
        .await
        .map_err(|e| format!("Service initialization worker panicked: {}", e))??;

        // Stage 4: Recover interrupted download jobs
        coord.set_stage(
            app,
            StartupPhase::RecoveringDownloads,
            68,
            "Recovering download workspace...",
        );
        let dm_recover = state.download_manager.clone();
        let recovered = tokio::task::spawn_blocking(move || dm_recover.recover_interrupted_jobs())
            .await
            .map_err(|e| format!("Download recovery worker panicked: {}", e))?;
        match recovered {
            Ok(count) if count > 0 => {
                info!(count, "Recovered interrupted PDF download jobs");
            }
            Ok(_) => {}
            Err(err) => {
                warn!(error = %err, "Download job recovery completed with warning");
            }
        }

        // Stage 5: Wire handles, background monitors & system tray
        coord.set_stage(
            app,
            StartupPhase::StartingBackground,
            80,
            "Configuring monitors & system tray...",
        );

        let dm = state.download_manager.clone();
        let ocr_svc = state.ocr_service.clone();
        let ai_svc = state.ai_provider_service.clone();
        dm.set_app_handle(app.clone()).await;
        dm.set_ocr_context(ocr_svc, ai_svc).await;

        let poller_ai = state.ai_provider_service.clone();
        let poller_robots = state.publish_guide_robots_cache.clone();
        let poller_orchestra = state.paper_orchestra.clone();
        let poller_cancel = state.publish_guide_poller_cancel.clone();

        if app.try_state::<AppState>().is_none() {
            app.manage(state);
        }

        if let Some(db) = database.clone() {
            if !coord.poller_started.swap(true, Ordering::SeqCst) {
                crate::services::publish_guide::GuidelineMonitorService::start_background_poller(
                    db,
                    poller_ai,
                    poller_robots,
                    poller_orchestra,
                    app.clone(),
                    poller_cancel,
                );
            }
        }
    } else {
        coord.set_stage(
            app,
            StartupPhase::StartingBackground,
            80,
            "Configuring monitors & system tray...",
        );
    }

    let tray_result =
        run_on_main_thread_result(app, |handle| tray::setup_system_tray(&handle)).await;
    if let Err(err) = tray_result {
        warn!(error = %err, "System tray initialization skipped");
    }

    // Check autostart preference before creating/showing the splash or main window
    let launched_via_autostart = coord.launched_via_autostart.load(Ordering::SeqCst);
    let mut should_start_minimized = false;
    if launched_via_autostart {
        if let Some(app_state) = app.try_state::<AppState>() {
            if let Ok(db) = app_state.db() {
                if let Ok(Some(val)) = SettingsService::get_setting(db, SETTING_START_MINIMIZED) {
                    should_start_minimized = val.eq_ignore_ascii_case("true");
                }
            }
            if should_start_minimized {
                app_state.launched_minimized.store(true, Ordering::SeqCst);
                coord.launched_minimized.store(true, Ordering::SeqCst);
            }
        }
    }

    if should_start_minimized {
        // Keep hidden main window available so the system tray can open it on demand.
        let _ = run_on_main_thread_result(app, |handle| ensure_main_window(&handle, false)).await;
        coord.backend_ready.store(true, Ordering::SeqCst);
        finish_handoff(app);
        return Ok(false);
    }

    if launched_via_autostart {
        coord.should_show_splash.store(true, Ordering::SeqCst);
        show_splash_if_allowed(app);
    }

    // Stage 6: Create (or reload on retry) the hidden main window
    coord.set_stage(
        app,
        StartupPhase::CreatingMainWindow,
        90,
        "Loading workspace interface...",
    );
    let reload_existing = attempt > 1;
    run_on_main_thread_result(app, move |handle| {
        ensure_main_window(&handle, reload_existing)
    })
    .await?;

    // Stage 7: Wait for main window session restore & initial render paint.
    // Set stage before flipping backend_ready so a concurrent app_frontend_ready cannot be overwritten.
    coord.set_stage(
        app,
        StartupPhase::RestoringSession,
        96,
        "Restoring session...",
    );

    coord.backend_ready.store(true, Ordering::SeqCst);

    Ok(true)
}

/// Called by the main frontend once session restoration and first paint have completed.
pub fn mark_frontend_ready(app: &AppHandle) {
    let Some(coord) = app.try_state::<StartupCoordinator>() else {
        crate::commands::window::reveal_main_window_once(app);
        return;
    };

    coord.frontend_ready.store(true, Ordering::SeqCst);

    if coord.launched_minimized.load(Ordering::SeqCst) {
        return;
    }

    if coord.backend_ready.load(Ordering::SeqCst) {
        begin_handoff(app);
    }
}

/// Called if the main frontend encounters a fatal error before completing startup.
pub fn mark_frontend_failed(app: &AppHandle, message: String) {
    let Some(coord) = app.try_state::<StartupCoordinator>() else {
        crate::commands::window::reveal_main_window_once(app);
        return;
    };

    if coord.handoff_started.load(Ordering::SeqCst)
        || coord.splash_closed.load(Ordering::SeqCst)
        || coord.launched_minimized.load(Ordering::SeqCst)
    {
        crate::commands::window::reveal_main_window_once(app);
        return;
    }

    error!(error = %message, "Main frontend reported startup failure");
    coord.set_error(app, message);
}

/// Exits cleanly if the user closes the splash window before handoff begins.
pub fn handle_splash_close_requested(app: &AppHandle) {
    let handoff_started = app
        .try_state::<StartupCoordinator>()
        .map(|c| c.handoff_started.load(Ordering::SeqCst))
        .unwrap_or(true);

    if !handoff_started {
        if let Some(state) = app.try_state::<AppState>() {
            state.publish_guide_poller_cancel.cancel();
            state.ocr_service.cancel_all_sync();
        }
        app.exit(0);
    }
}

#[tauri::command]
pub fn startup_get_state(coordinator: State<'_, StartupCoordinator>) -> StartupSnapshot {
    coordinator.snapshot()
}

#[tauri::command]
pub fn startup_splash_ready(app: AppHandle) -> Result<(), String> {
    show_splash_if_allowed(&app);
    Ok(())
}

#[tauri::command]
pub fn startup_retry(app: AppHandle) -> Result<(), String> {
    spawn_initialization(app);
    Ok(())
}

#[tauri::command]
pub fn startup_finish_handoff(app: AppHandle) -> Result<(), String> {
    finish_handoff(&app);
    Ok(())
}

#[tauri::command]
pub fn startup_quit(app: AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        state.publish_guide_poller_cancel.cancel();
        state.ocr_service.cancel_all_sync();
    }
    app.exit(0);
}

#[tauri::command]
pub fn app_frontend_failed(app: AppHandle, message: String) -> Result<(), String> {
    mark_frontend_failed(&app, message);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn centers_on_primary_and_negative_secondary_monitor() {
        let primary = MonitorGeometry {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        };
        assert_eq!(compute_centered_position(primary, 480, 280), (720, 400));

        let left_secondary = MonitorGeometry {
            x: -1920,
            y: -120,
            width: 1920,
            height: 1080,
        };
        assert_eq!(
            compute_centered_position(left_secondary, 480, 280),
            (-1200, 280)
        );
    }

    #[test]
    fn rect_contains_point_handles_boundaries_and_negative_coords() {
        let rect = MonitorGeometry {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
        };
        assert!(rect_contains_point(rect, -1920.0, 0.0));
        assert!(rect_contains_point(rect, -1.0, 1079.9));
        assert!(!rect_contains_point(rect, 0.0, 500.0));
        assert!(!rect_contains_point(rect, -100.0, 1080.0));
    }

    #[test]
    fn initial_snapshot_uses_cargo_package_version() {
        let snap = StartupSnapshot::initial();
        assert_eq!(snap.app_version, env!("CARGO_PKG_VERSION"));
        assert_eq!(snap.phase, StartupPhase::Starting);
        assert!(!snap.ready);
        assert!(!snap.can_retry);
    }

    #[test]
    fn sanitizes_multiline_and_long_error_messages() {
        assert_eq!(
            sanitize_error_message("Line one\n\n  Line two  "),
            "Line one Line two"
        );
        let long = "x".repeat(MAX_ERROR_MESSAGE_LEN + 50);
        let sanitized = sanitize_error_message(&long);
        assert_eq!(sanitized.chars().count(), MAX_ERROR_MESSAGE_LEN);
        assert!(sanitized.ends_with('…'));
    }
}
