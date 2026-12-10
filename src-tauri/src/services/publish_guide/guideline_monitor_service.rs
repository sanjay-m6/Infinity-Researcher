use std::sync::Arc;
use std::time::Duration;

use chrono::{Duration as ChronoDuration, Utc};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

use crate::commands::paper_orchestra::PaperOrchestraManager;
use crate::database::Database;
use crate::domain::paper_orchestra::SmtpConfig;
use crate::domain::publish_guide::*;
use crate::errors::AppError;
use crate::repositories::{PublishGuideRepository, SettingsRepository};
use crate::scrapers::robots::RobotsCache;
use crate::services::notifier;
use crate::services::publish_guide::guideline_extractor::{
    FetchGuidelineOutcome, GuidelineExtractor,
};
use crate::services::publish_guide::journal_verification_service::validate_url_with_test_origin;
use crate::services::AiProviderService;

const SETTINGS_SHERPA_API_KEY: &str = "sherpa_api_key";
const SETTINGS_SCOPUS_API_KEY: &str = "scopus_api_key";
const SETTINGS_DEFAULT_POLL_HOURS: &str = "publish_guide_default_poll_hours";
const SETTINGS_EMAIL_ALERTS_ENABLED: &str = "publish_guide_email_alerts_enabled";
const SETTINGS_ALERT_EMAIL: &str = "publish_guide_alert_email";

const CIRCUIT_BREAKER_THRESHOLD: i64 = 3;
const BACKGROUND_POLL_TICK_SECS: u64 = 300;
const INITIAL_POLLER_DELAY_SECS: u64 = 15;

/// Masked Publish Guide monitoring and verification preferences safe for IPC.
/// Never exposes the raw `sherpa_api_key` or `scopus_api_key`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct PublishGuidePreferences {
    pub has_sherpa_api_key: bool,
    pub has_scopus_api_key: bool,
    pub default_poll_hours: i64,
    pub email_alerts_enabled: bool,
}

impl Default for PublishGuidePreferences {
    fn default() -> Self {
        Self {
            has_sherpa_api_key: false,
            has_scopus_api_key: false,
            default_poll_hours: 24,
            email_alerts_enabled: false,
        }
    }
}

pub struct GuidelineMonitorService;

impl GuidelineMonitorService {
    /// Reads masked Publish Guide preferences from `app_settings`.
    pub fn get_preferences(db: &Database) -> Result<PublishGuidePreferences, AppError> {
        let conn = db.lock()?;
        Self::get_preferences_with_conn(&conn)
    }

    pub fn get_preferences_with_conn(
        conn: &rusqlite::Connection,
    ) -> Result<PublishGuidePreferences, AppError> {
        let has_sherpa_api_key = SettingsRepository::get(conn, SETTINGS_SHERPA_API_KEY)?
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
        let has_scopus_api_key = SettingsRepository::get(conn, SETTINGS_SCOPUS_API_KEY)?
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
        let default_poll_hours = SettingsRepository::get(conn, SETTINGS_DEFAULT_POLL_HOURS)?
            .and_then(|v| v.trim().parse::<i64>().ok())
            .map(|h| h.clamp(1, 720))
            .unwrap_or(24);
        let email_alerts_enabled = SettingsRepository::get(conn, SETTINGS_EMAIL_ALERTS_ENABLED)?
            .map(|v| {
                let low = v.trim().to_ascii_lowercase();
                low == "true" || low == "1"
            })
            .unwrap_or(false);

        Ok(PublishGuidePreferences {
            has_sherpa_api_key,
            has_scopus_api_key,
            default_poll_hours,
            email_alerts_enabled,
        })
    }

    /// Saves Publish Guide preferences cleanly without ever returning the raw API keys.
    pub fn save_preferences(
        db: &Database,
        sherpa_api_key: Option<String>,
        scopus_api_key: Option<String>,
        default_poll_hours: Option<i64>,
        email_alerts_enabled: Option<bool>,
    ) -> Result<PublishGuidePreferences, AppError> {
        let conn = db.lock()?;
        if let Some(key) = sherpa_api_key {
            let trimmed = key.trim();
            if trimmed.is_empty() {
                conn.execute(
                    "DELETE FROM app_settings WHERE key = ?1",
                    rusqlite::params![SETTINGS_SHERPA_API_KEY],
                )?;
            } else {
                SettingsRepository::set(&conn, SETTINGS_SHERPA_API_KEY, trimmed)?;
            }
        }
        if let Some(key) = scopus_api_key {
            let trimmed = key.trim();
            if trimmed.is_empty() {
                conn.execute(
                    "DELETE FROM app_settings WHERE key = ?1",
                    rusqlite::params![SETTINGS_SCOPUS_API_KEY],
                )?;
            } else {
                SettingsRepository::set(&conn, SETTINGS_SCOPUS_API_KEY, trimmed)?;
            }
        }
        if let Some(hours) = default_poll_hours {
            let clamped = hours.clamp(1, 720);
            SettingsRepository::set(&conn, SETTINGS_DEFAULT_POLL_HOURS, &clamped.to_string())?;
        }
        if let Some(enabled) = email_alerts_enabled {
            SettingsRepository::set(
                &conn,
                SETTINGS_EMAIL_ALERTS_ENABLED,
                if enabled { "true" } else { "false" },
            )?;
        }
        Self::get_preferences_with_conn(&conn)
    }

    /// Follows a venue, validates optional URL overrides with `UrlGuard`, and creates/updates
    /// its background guideline monitor.
    pub fn follow_venue(
        db: &Database,
        input: CreateFollowMonitorInput,
    ) -> Result<VenueMonitor, AppError> {
        Self::follow_venue_with_test_origin(db, input, None)
    }

    pub fn follow_venue_with_test_origin(
        db: &Database,
        input: CreateFollowMonitorInput,
        allowed_test_origin: Option<&str>,
    ) -> Result<VenueMonitor, AppError> {
        let conn = db.lock()?;
        let mut venue = PublishGuideRepository::get_venue_by_id(&conn, &input.venue_id)?
            .ok_or_else(|| {
                AppError::Validation(format!("Venue '{}' not found.", input.venue_id))
            })?;

        let mut venue_updated = false;
        if let Some(ref g_url) = input.guidelines_url_override {
            let trimmed = g_url.trim();
            if !trimmed.is_empty() {
                validate_url_with_test_origin(trimmed, allowed_test_origin).map_err(|e| {
                    AppError::Validation(format!("Invalid guidelines_url_override: {}", e))
                })?;
                venue.guidelines_url = Some(trimmed.to_string());
                venue_updated = true;
            }
        }
        if let Some(ref r_url) = input.rss_feed_url_override {
            let trimmed = r_url.trim();
            if !trimmed.is_empty() {
                validate_url_with_test_origin(trimmed, allowed_test_origin).map_err(|e| {
                    AppError::Validation(format!("Invalid rss_feed_url_override: {}", e))
                })?;
                venue.rss_feed_url = Some(trimmed.to_string());
                venue_updated = true;
            }
        }
        if venue_updated {
            venue.is_followed = true;
            PublishGuideRepository::upsert_venue(&conn, &venue)?;
        } else {
            PublishGuideRepository::set_venue_followed(&conn, &venue.id, true)?;
        }

        let prefs = Self::get_preferences_with_conn(&conn)?;
        let interval = input
            .poll_interval_hours
            .unwrap_or(prefs.default_poll_hours)
            .clamp(1, 720);
        let now = Utc::now().to_rfc3339();

        let monitor = VenueMonitor {
            venue_id: venue.id,
            poll_interval_hours: interval,
            next_check_at: Some(now),
            status: MonitorStatus::Active,
            consecutive_errors: 0,
            circuit_state: CircuitState::Closed,
            last_error: None,
            ..Default::default()
        };

        PublishGuideRepository::upsert_monitor(&conn, &monitor)
    }

    /// Unfollows a venue and removes its background monitor.
    pub fn unfollow_venue(db: &Database, venue_id: &str) -> Result<bool, AppError> {
        let conn = db.lock()?;
        let unfollowed = PublishGuideRepository::set_venue_followed(&conn, venue_id, false)?;
        let deleted = PublishGuideRepository::delete_monitor_by_venue(&conn, venue_id)?;
        Ok(unfollowed || deleted)
    }

    /// Polls a venue's `guidelines_url` or `rss_feed_url`, handles 304/SHA-256 deduplication,
    /// saves new versions & FTS5 chunks, records circuit breaker health, creates notifications,
    /// emits Tauri events, and optionally sends SMTP alert emails.
    #[allow(clippy::too_many_arguments)]
    pub async fn poll_venue_guidelines(
        db: &Database,
        ai_service: &AiProviderService,
        extractor: &GuidelineExtractor,
        venue_id: &str,
        force_fetch: bool,
        app_handle: Option<&AppHandle>,
        smtp_config: Option<&SmtpConfig>,
    ) -> Result<GuidelineVersion, AppError> {
        let (venue, monitor_opt, current_gv, email_enabled, recipient_email) = {
            let conn = db.lock()?;
            let venue = PublishGuideRepository::get_venue_by_id(&conn, venue_id)?
                .ok_or_else(|| AppError::Validation(format!("Venue '{}' not found.", venue_id)))?;
            let mon = PublishGuideRepository::get_monitor_by_venue(&conn, venue_id)?;
            let gv = PublishGuideRepository::get_current_guideline_version(&conn, venue_id)?;
            let prefs = Self::get_preferences_with_conn(&conn)?;
            let recip = Self::resolve_recipient_email(&conn, smtp_config);
            (venue, mon, gv, prefs.email_alerts_enabled, recip)
        };

        let outcome = extractor
            .fetch_and_extract(db, ai_service, &venue, current_gv.as_ref(), force_fetch)
            .await;

        let now_dt = Utc::now();
        let now = now_dt.to_rfc3339();

        match outcome {
            Ok(FetchGuidelineOutcome::NotModified(existing))
            | Ok(FetchGuidelineOutcome::Unchanged(existing)) => {
                if let Some(ref mon) = monitor_opt {
                    let next = (now_dt + ChronoDuration::hours(mon.poll_interval_hours.max(1)))
                        .to_rfc3339();
                    let conn = db.lock()?;
                    PublishGuideRepository::record_monitor_check_result(
                        &conn,
                        &mon.id,
                        &now,
                        &next,
                        MonitorStatus::Active,
                        0,
                        CircuitState::Closed,
                        None,
                    )?;
                }
                Ok(existing)
            }
            Ok(FetchGuidelineOutcome::Updated {
                version,
                chunks,
                had_previous_version,
            }) => {
                let (saved_version, saved_notif_opt) = {
                    let mut conn = db.lock()?;
                    let saved_gv = PublishGuideRepository::save_guideline_version_and_chunks(
                        &mut conn, &version, &chunks,
                    )?;

                    if let Some(ref mon) = monitor_opt {
                        let next = (now_dt + ChronoDuration::hours(mon.poll_interval_hours.max(1)))
                            .to_rfc3339();
                        PublishGuideRepository::record_monitor_check_result(
                            &conn,
                            &mon.id,
                            &now,
                            &next,
                            MonitorStatus::Active,
                            0,
                            CircuitState::Closed,
                            None,
                        )?;
                    }

                    let notif_opt = if had_previous_version {
                        let severity = map_change_to_notification_severity(
                            saved_gv.change_severity.unwrap_or(ChangeSeverity::Minor),
                        );
                        let summary_msg = saved_gv.change_summary.clone().unwrap_or_else(|| {
                            "Author submission guidelines were updated.".to_string()
                        });
                        let notif = PublishNotification {
                            venue_id: Some(venue.id.clone()),
                            monitor_id: monitor_opt.as_ref().map(|m| m.id.clone()),
                            guideline_version_id: Some(saved_gv.id.clone()),
                            notification_type: "guideline_changed".to_string(),
                            severity,
                            title: format!("Guidelines updated for {}", venue.name),
                            message: summary_msg,
                            diff: saved_gv.diff_from_prev.clone(),
                            official_source_url: Some(saved_gv.source_url.clone()),
                            is_read: false,
                            ..Default::default()
                        };
                        Some(PublishGuideRepository::create_notification(&conn, &notif)?)
                    } else {
                        None
                    };

                    (saved_gv, notif_opt)
                };

                if let Some(ref notif) = saved_notif_opt {
                    if let Some(app) = app_handle {
                        let _ = app.emit("publish_guide:notification", notif);
                        let _ = app.emit("publish_guide:guideline_changed", &saved_version);
                    }

                    if email_enabled {
                        if let (Some(smtp), Some(recip)) = (smtp_config, recipient_email.as_deref())
                        {
                            let subject = format!("[Infinity Publish Guide] {}", notif.title);
                            let body = format!(
                                "{}\n\nSummary: {}\nOfficial Source: {}\nVersion: v{}\nRetrieved: {}\n",
                                notif.title,
                                notif.message,
                                saved_version.source_url,
                                saved_version.version_number,
                                saved_version.retrieved_at
                            );
                            match notifier::send_completion_notification(
                                smtp,
                                recip,
                                &subject,
                                &body,
                                &[],
                            )
                            .await
                            {
                                Ok(()) => {
                                    if let Ok(conn) = db.lock() {
                                        let _ =
                                            PublishGuideRepository::mark_notification_email_sent(
                                                &conn,
                                                &notif.id,
                                                &Utc::now().to_rfc3339(),
                                            );
                                    }
                                }
                                Err(e) => {
                                    warn!(error = %e, "Failed sending Publish Guide alert email");
                                }
                            }
                        }
                    }
                }

                Ok(saved_version)
            }
            Err(err) => {
                if let Some(ref mon) = monitor_opt {
                    let next_err_count = mon.consecutive_errors + 1;
                    let circuit_open = next_err_count >= CIRCUIT_BREAKER_THRESHOLD;
                    let backoff_hours = (1i64 << (next_err_count.min(4) as u32)).min(24);
                    let next = (now_dt + ChronoDuration::hours(backoff_hours)).to_rfc3339();
                    let new_status = if circuit_open {
                        MonitorStatus::Error
                    } else {
                        MonitorStatus::Active
                    };
                    let new_circuit = if circuit_open {
                        CircuitState::Open
                    } else {
                        CircuitState::Closed
                    };

                    let err_text = err.to_string();
                    let notif_opt = {
                        let conn = db.lock()?;
                        PublishGuideRepository::record_monitor_check_result(
                            &conn,
                            &mon.id,
                            &now,
                            &next,
                            new_status,
                            next_err_count,
                            new_circuit,
                            Some(&err_text),
                        )?;

                        if circuit_open {
                            let notif = PublishNotification {
                                venue_id: Some(venue.id.clone()),
                                monitor_id: Some(mon.id.clone()),
                                notification_type: "monitor_circuit_open".to_string(),
                                severity: NotificationSeverity::Warning,
                                title: format!("Guideline monitor paused for {}", venue.name),
                                message: format!(
                                    "Monitor opened circuit breaker after {} consecutive errors: {}",
                                    next_err_count, err_text
                                ),
                                official_source_url: venue.guidelines_url.clone(),
                                is_read: false,
                                ..Default::default()
                            };
                            Some(PublishGuideRepository::create_notification(&conn, &notif)?)
                        } else {
                            None
                        }
                    };

                    if let (Some(app), Some(notif)) = (app_handle, notif_opt) {
                        let _ = app.emit("publish_guide:notification", &notif);
                    }
                }
                Err(err)
            }
        }
    }

    fn resolve_recipient_email(
        conn: &rusqlite::Connection,
        smtp_config: Option<&SmtpConfig>,
    ) -> Option<String> {
        if let Ok(Some(explicit)) = SettingsRepository::get(conn, SETTINGS_ALERT_EMAIL) {
            let trimmed = explicit.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
        if let Ok(email) = conn.query_row(
            "SELECT email FROM users ORDER BY last_login_at DESC LIMIT 1",
            [],
            |r| r.get::<_, String>(0),
        ) {
            let trimmed = email.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
        smtp_config
            .map(|s| s.from_email.trim().to_string())
            .filter(|s| !s.is_empty())
    }

    /// Polls all currently due active monitors using a bounded `Semaphore(2)`.
    pub async fn poll_due_monitors(
        db: Arc<Database>,
        ai_service: Arc<AiProviderService>,
        extractor: Arc<GuidelineExtractor>,
        semaphore: Arc<Semaphore>,
        app_handle: Option<AppHandle>,
        smtp_config: Option<SmtpConfig>,
    ) -> usize {
        let now = Utc::now().to_rfc3339();
        let due_monitors = {
            let Ok(conn) = db.lock() else {
                return 0;
            };
            PublishGuideRepository::list_due_monitors(&conn, &now).unwrap_or_default()
        };

        if due_monitors.is_empty() {
            return 0;
        }

        let mut handles = Vec::with_capacity(due_monitors.len());
        for mon in due_monitors {
            let sem = semaphore.clone();
            let db_c = db.clone();
            let ai_c = ai_service.clone();
            let ext_c = extractor.clone();
            let app_c = app_handle.clone();
            let smtp_c = smtp_config.clone();

            handles.push(tokio::spawn(async move {
                let Ok(_permit) = sem.acquire().await else {
                    return false;
                };
                match Self::poll_venue_guidelines(
                    &db_c,
                    &ai_c,
                    &ext_c,
                    &mon.venue_id,
                    false,
                    app_c.as_ref(),
                    smtp_c.as_ref(),
                )
                .await
                {
                    Ok(_) => true,
                    Err(e) => {
                        warn!(venue_id = %mon.venue_id, error = %e, "Due monitor poll failed");
                        false
                    }
                }
            }));
        }

        let mut succeeded = 0usize;
        for h in handles {
            if let Ok(true) = h.await {
                succeeded += 1;
            }
        }
        succeeded
    }

    /// Spawns the cancellable background guideline monitor loop (`Semaphore(2)` bounded).
    pub fn start_background_poller(
        db: Arc<Database>,
        ai_service: Arc<AiProviderService>,
        robots_cache: RobotsCache,
        paper_orchestra: Arc<PaperOrchestraManager>,
        app_handle: AppHandle,
        cancel_token: CancellationToken,
    ) {
        let semaphore = Arc::new(Semaphore::new(2));
        let extractor = Arc::new(GuidelineExtractor::new(robots_cache));

        tauri::async_runtime::spawn(async move {
            info!("Started Publish Guide background guideline monitor poller");
            tokio::select! {
                _ = cancel_token.cancelled() => {
                    info!("Publish Guide background poller cancelled before initial tick");
                    return;
                }
                _ = tokio::time::sleep(Duration::from_secs(INITIAL_POLLER_DELAY_SECS)) => {}
            }

            let mut ticker = tokio::time::interval(Duration::from_secs(BACKGROUND_POLL_TICK_SECS));
            loop {
                tokio::select! {
                    _ = cancel_token.cancelled() => {
                        info!("Stopping Publish Guide background guideline monitor poller");
                        break;
                    }
                    _ = ticker.tick() => {
                        let smtp = {
                            let guard = paper_orchestra.settings.read().await;
                            guard.smtp.clone()
                        };
                        let _ = Self::poll_due_monitors(
                            db.clone(),
                            ai_service.clone(),
                            extractor.clone(),
                            semaphore.clone(),
                            Some(app_handle.clone()),
                            smtp,
                        )
                        .await;
                    }
                }
            }
        });
    }
}

fn map_change_to_notification_severity(sev: ChangeSeverity) -> NotificationSeverity {
    match sev {
        ChangeSeverity::Breaking => NotificationSeverity::Critical,
        ChangeSeverity::Major | ChangeSeverity::Moderate => NotificationSeverity::Warning,
        ChangeSeverity::Minor | ChangeSeverity::None => NotificationSeverity::Info,
    }
}
