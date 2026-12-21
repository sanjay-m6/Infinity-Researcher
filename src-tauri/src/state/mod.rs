use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::RwLock;

use crate::academic_sources::AcademicSearchService;
use crate::commands::PaperOrchestraManager;
use crate::config::AppConfig;
use crate::database::Database;
use crate::errors::AppError;
use crate::scrapers::CrawlEngine;
use crate::services::{DownloadManager, OcrService};

/// Shared application state managed by the Tauri runtime.
pub struct AppState {
    pub config: Arc<RwLock<AppConfig>>,
    pub start_time: Instant,
    pub http_client: reqwest::Client,
    pub is_quitting: Arc<AtomicBool>,
    pub window_revealed: Arc<AtomicBool>,
    pub launched_minimized: Arc<AtomicBool>,
    pub database: Option<Arc<Database>>,
    pub search_service: Arc<AcademicSearchService>,
    pub crawl_engine: Arc<CrawlEngine>,
    pub download_manager: Arc<DownloadManager>,
    pub ocr_service: Arc<OcrService>,
    pub ai_provider_service: Arc<crate::services::AiProviderService>,
    pub auth_service: Option<Arc<crate::services::AuthService>>,
    pub paper_orchestra: Arc<PaperOrchestraManager>,
    pub publish_guide_rate_limiter: crate::academic_sources::rate_limit::RateLimiter,
    pub publish_guide_robots_cache: crate::scrapers::robots::RobotsCache,
    pub publish_guide_poller_cancel: tokio_util::sync::CancellationToken,
    pub monte_carlo_cancels: Arc<
        std::sync::Mutex<std::collections::HashMap<String, tokio_util::sync::CancellationToken>>,
    >,
}

fn build_shared_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(25))
        .connect_timeout(std::time::Duration::from_secs(10))
        .pool_max_idle_per_host(8)
        .user_agent(concat!(
            "Infinity-Researcher/",
            env!("CARGO_PKG_VERSION"),
            " (https://github.com/sanjay-m6/Infinity-Researcher)"
        ))
        .build()
        .unwrap_or_default()
}

impl Default for AppState {
    fn default() -> Self {
        let config = AppConfig::default();
        let storage_dir = config.default_library_dir.clone();
        let runs_dir = crate::platform::default_app_data_dir().join("paper_orchestra_runs");
        let download_manager = Arc::new(DownloadManager::new(None, storage_dir));

        Self {
            config: Arc::new(RwLock::new(config)),
            start_time: Instant::now(),
            http_client: build_shared_http_client(),
            is_quitting: Arc::new(AtomicBool::new(false)),
            window_revealed: Arc::new(AtomicBool::new(false)),
            launched_minimized: Arc::new(AtomicBool::new(false)),
            database: None,
            search_service: Arc::new(AcademicSearchService::new()),
            crawl_engine: Arc::new(CrawlEngine::new()),
            download_manager,
            ocr_service: Arc::new(OcrService::new()),
            ai_provider_service: Arc::new(crate::services::AiProviderService::new()),
            auth_service: None,
            paper_orchestra: Arc::new(PaperOrchestraManager::new(runs_dir)),
            publish_guide_rate_limiter: crate::academic_sources::rate_limit::RateLimiter::new(),
            publish_guide_robots_cache: crate::scrapers::robots::RobotsCache::new(),
            publish_guide_poller_cancel: tokio_util::sync::CancellationToken::new(),
            monte_carlo_cancels: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
        }
    }
}

impl AppState {
    pub fn new(config: AppConfig, database: Option<Arc<Database>>) -> Self {
        let state = Self::new_without_recovery(config, database);
        if state.database.is_some() {
            let _ = state.download_manager.recover_interrupted_jobs();
        }
        state
    }

    /// Constructs application state without running interrupted-download recovery,
    /// allowing startup orchestration to report recovery as a distinct initialization stage.
    pub fn new_without_recovery(config: AppConfig, database: Option<Arc<Database>>) -> Self {
        let storage_dir = config.default_library_dir.clone();
        let runs_dir = crate::platform::default_app_data_dir().join("paper_orchestra_runs");
        let download_manager = Arc::new(DownloadManager::new(database.clone(), storage_dir));
        let auth_service = database
            .as_ref()
            .map(|db| Arc::new(crate::services::AuthService::new(db.clone())));

        Self {
            config: Arc::new(RwLock::new(config)),
            start_time: Instant::now(),
            http_client: build_shared_http_client(),
            is_quitting: Arc::new(AtomicBool::new(false)),
            window_revealed: Arc::new(AtomicBool::new(false)),
            launched_minimized: Arc::new(AtomicBool::new(false)),
            database,
            search_service: Arc::new(AcademicSearchService::new()),
            crawl_engine: Arc::new(CrawlEngine::new()),
            download_manager,
            ocr_service: Arc::new(OcrService::new()),
            ai_provider_service: Arc::new(crate::services::AiProviderService::new()),
            auth_service,
            paper_orchestra: Arc::new(PaperOrchestraManager::new(runs_dir)),
            publish_guide_rate_limiter: crate::academic_sources::rate_limit::RateLimiter::new(),
            publish_guide_robots_cache: crate::scrapers::robots::RobotsCache::new(),
            publish_guide_poller_cancel: tokio_util::sync::CancellationToken::new(),
            monte_carlo_cancels: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
        }
    }

    /// Returns elapsed uptime in seconds.
    pub fn uptime_secs(&self) -> u64 {
        self.start_time.elapsed().as_secs()
    }

    /// Returns a reference to the active Database or errors if not initialized.
    pub fn db(&self) -> Result<&Arc<Database>, AppError> {
        self.database
            .as_ref()
            .ok_or_else(|| AppError::Internal("Database is not initialized".to_string()))
    }

    /// Returns a reference to the active AuthService or errors if not initialized.
    pub fn auth(&self) -> Result<&Arc<crate::services::AuthService>, AppError> {
        self.auth_service
            .as_ref()
            .ok_or_else(|| AppError::Internal("AuthService is not initialized".to_string()))
    }
}
