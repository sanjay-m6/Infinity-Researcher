pub mod ai_guidance_service;
pub mod compliance_engine_service;
pub mod guideline_extractor;
pub mod guideline_monitor_service;
pub mod journal_matcher_service;
pub mod journal_verification_service;
pub mod paper_analyzer_service;
pub mod publication_discovery_service;
pub mod scopus_service;

pub use ai_guidance_service::AiGuidanceService;
pub use compliance_engine_service::ComplianceEngineService;
pub use guideline_extractor::{FetchGuidelineOutcome, GuidelineExtractor};
pub use guideline_monitor_service::{GuidelineMonitorService, PublishGuidePreferences};
pub use journal_matcher_service::JournalMatcherService;
pub use journal_verification_service::JournalVerificationService;
pub use paper_analyzer_service::PaperAnalyzerService;
pub use publication_discovery_service::{PublicationDiscoveryService, RegistryEndpoints};
pub use scopus_service::{check_scopus_serial_title, ScopusSerialTitleOutcome, ScopusService};
