use serde::{Deserialize, Serialize};
use std::fmt;

/// Macro to generate consistent snake_case DB string conversion and Display for domain enums.
macro_rules! impl_snake_enum {
    ($name:ident, $fallback:ident, { $($variant:ident => $str:literal),+ $(,)? }) => {
        impl $name {
            /// Returns the canonical snake_case string persisted in SQLite and IPC JSON.
            #[must_use]
            pub const fn as_str(&self) -> &'static str {
                match self {
                    $(Self::$variant => $str,)+
                }
            }

            /// Parses a database or external string into the enum, falling back cleanly on unknown values.
            #[must_use]
            pub fn from_db_str(raw: &str) -> Self {
                match raw.trim().to_ascii_lowercase().as_str() {
                    $($str => Self::$variant,)+
                    _ => Self::$fallback,
                }
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}

/// Classification of an academic publishing venue.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum VenueType {
    Journal,
    Conference,
    Workshop,
    Preprint,
    BookSeries,
    #[default]
    #[serde(other)]
    Unknown,
}

impl_snake_enum!(VenueType, Unknown, {
    Journal => "journal",
    Conference => "conference",
    Workshop => "workshop",
    Preprint => "preprint",
    BookSeries => "book_series",
    Unknown => "unknown",
});

/// Publication access and business model route.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PublicationRoute {
    DiamondOa,
    GoldOa,
    Hybrid,
    Subscription,
    GreenOa,
    #[default]
    #[serde(other)]
    Unknown,
}

impl_snake_enum!(PublicationRoute, Unknown, {
    DiamondOa => "diamond_oa",
    GoldOa => "gold_oa",
    Hybrid => "hybrid",
    Subscription => "subscription",
    GreenOa => "green_oa",
    Unknown => "unknown",
});

/// Evidence-backed trustworthiness status of a venue or guideline snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum VerificationStatus {
    Verified,
    Caution,
    PredatoryRisk,
    #[default]
    #[serde(other)]
    Unverified,
}

impl_snake_enum!(VerificationStatus, Unverified, {
    Verified => "verified",
    Caution => "caution",
    Unverified => "unverified",
    PredatoryRisk => "predatory_risk",
});

/// Operational state of a followed venue guideline monitor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum MonitorStatus {
    #[default]
    Active,
    Paused,
    #[serde(other)]
    Error,
}

impl_snake_enum!(MonitorStatus, Error, {
    Active => "active",
    Paused => "paused",
    Error => "error",
});

/// Circuit breaker state for remote guideline polling.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CircuitState {
    Open,
    HalfOpen,
    #[default]
    #[serde(other)]
    Closed,
}

impl_snake_enum!(CircuitState, Closed, {
    Closed => "closed",
    Open => "open",
    HalfOpen => "half_open",
});

/// Severity level for Publish Guide alerts and notifications.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum NotificationSeverity {
    Warning,
    Critical,
    #[default]
    #[serde(other)]
    Info,
}

impl_snake_enum!(NotificationSeverity, Info, {
    Info => "info",
    Warning => "warning",
    Critical => "critical",
});

/// Severity classification for detected guideline changes between versions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ChangeSeverity {
    Minor,
    Moderate,
    Major,
    Breaking,
    #[default]
    #[serde(other)]
    None,
}

impl_snake_enum!(ChangeSeverity, None, {
    None => "none",
    Minor => "minor",
    Moderate => "moderate",
    Major => "major",
    Breaking => "breaking",
});

/// Aggregate manuscript-vs-venue compliance assessment status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ComplianceOverallStatus {
    Pass,
    NeedsRevision,
    Fail,
    #[default]
    #[serde(other)]
    Incomplete,
}

impl_snake_enum!(ComplianceOverallStatus, Incomplete, {
    Pass => "pass",
    NeedsRevision => "needs_revision",
    Fail => "fail",
    Incomplete => "incomplete",
});

/// Individual compliance rule check outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ComplianceCheckStatus {
    Pass,
    Warn,
    Fail,
    NotApplicable,
    #[default]
    #[serde(other)]
    Unverified,
}

impl_snake_enum!(ComplianceCheckStatus, Unverified, {
    Pass => "pass",
    Warn => "warn",
    Fail => "fail",
    NotApplicable => "not_applicable",
    Unverified => "unverified",
});

/// Chat message role within a Publish Guidance session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum GuidanceRole {
    #[default]
    User,
    Assistant,
    #[serde(other)]
    System,
}

impl_snake_enum!(GuidanceRole, System, {
    User => "user",
    Assistant => "assistant",
    System => "system",
});

/// Normalizes a venue name for deterministic deduplication and matching.
#[must_use]
pub fn normalize_venue_name(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Transparent fee item for submission, APC, OA, conference, or auxiliary charges.
/// Unknown monetary fields remain `None` rather than being estimated or fabricated.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct FeeBreakdown {
    pub label: Option<String>,
    pub amount: Option<f64>,
    pub currency: Option<String>,
    pub amount_usd_approx: Option<f64>,
    pub is_free: Option<bool>,
    pub billing_unit: Option<String>,
    pub notes: Option<String>,
    pub source_url: Option<String>,
    pub source_name: Option<String>,
    pub last_verified_at: Option<String>,
}

/// Explainable verification signal collected from official registries and HTTP checks.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct VerificationSignal {
    pub signal_key: String,
    pub source_name: String,
    pub status: String,
    pub weight: f64,
    pub summary: String,
    pub evidence_url: Option<String>,
    pub checked_at: String,
}

/// Source provenance tracking where venue metadata was retrieved from.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct VenueProvenanceEntry {
    pub source_name: String,
    pub source_record_id: Option<String>,
    pub source_url: Option<String>,
    pub fetched_at: String,
}

/// Subject/topic tag associated with a venue.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct VenueTopic {
    pub id: Option<String>,
    pub name: String,
    pub score: Option<f64>,
}

/// Objective venue metrics from OpenAlex, Crossref, or verified publisher metadata.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct VenueMetrics {
    pub works_count: Option<i64>,
    pub cited_by_count: Option<i64>,
    pub h_index: Option<i64>,
    pub i10_index: Option<i64>,
    pub two_yr_mean_citedness: Option<f64>,
    pub current_dois_count: Option<i64>,
    pub backfile_dois_count: Option<i64>,
    pub review_turnaround_days: Option<i64>,
    pub acceptance_rate_pct: Option<f64>,
    pub metrics_source: Option<String>,
}

/// Canonical academic journal or conference record persisted in `publish_venues`.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct VenueRecord {
    pub id: String,
    pub name: String,
    pub normalized_name: String,
    pub venue_type: VenueType,
    pub issn: Option<String>,
    pub eissn: Option<String>,
    pub issn_l: Option<String>,
    pub openalex_source_id: Option<String>,
    pub crossref_issn: Option<String>,
    pub doaj_id: Option<String>,
    pub publisher: Option<String>,
    pub country_code: Option<String>,
    pub homepage_url: Option<String>,
    pub guidelines_url: Option<String>,
    pub submission_url: Option<String>,
    pub apc_policy_url: Option<String>,
    pub ethics_policy_url: Option<String>,
    pub rss_feed_url: Option<String>,
    pub bundled_template_id: Option<String>,
    pub publication_route: PublicationRoute,
    pub is_open_access: Option<bool>,
    pub is_free_to_read: Option<bool>,
    pub is_free_to_publish: Option<bool>,
    pub submission_fee: Option<FeeBreakdown>,
    pub apc_fee: Option<FeeBreakdown>,
    pub oa_fee: Option<FeeBreakdown>,
    pub conference_fee: Option<FeeBreakdown>,
    pub extra_charges: Vec<FeeBreakdown>,
    pub waiver_policy: Option<String>,
    pub fee_source_url: Option<String>,
    pub fee_last_verified_at: Option<String>,
    pub verification_status: VerificationStatus,
    pub scopus_status: Option<String>,
    pub wos_status: Option<String>,
    pub doaj_status: Option<String>,
    pub peer_review_policy: Option<String>,
    pub editorial_board_url: Option<String>,
    pub retraction_policy_url: Option<String>,
    pub verification_signals: Vec<VerificationSignal>,
    pub last_verified_at: Option<String>,
    pub sources_provenance: Vec<VenueProvenanceEntry>,
    pub topics: Vec<VenueTopic>,
    pub metrics: Option<VenueMetrics>,
    pub is_followed: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// Extracted section metadata for a manuscript.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct ManuscriptSection {
    pub heading: String,
    pub level: Option<i32>,
    pub word_count: i64,
    pub page_start: Option<i32>,
    pub summary: Option<String>,
}

/// Extracted bibliographic reference entry from a manuscript.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct ManuscriptReference {
    pub index: Option<i64>,
    pub raw_text: String,
    pub doi: Option<String>,
    pub year: Option<i32>,
}

/// Quantitative layout and structural measurements extracted from a manuscript file.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct ManuscriptMetrics {
    pub word_count: i64,
    pub char_count: Option<i64>,
    pub abstract_word_count: Option<i64>,
    pub section_count: Option<i64>,
    pub page_count: Option<i64>,
    pub figure_count: Option<i64>,
    pub table_count: Option<i64>,
    pub reference_count: Option<i64>,
    pub file_size_bytes: Option<i64>,
    pub detected_citation_style: Option<String>,
    pub page_width_in: Option<f64>,
    pub page_height_in: Option<f64>,
    pub margin_top_in: Option<f64>,
    pub margin_bottom_in: Option<f64>,
    pub margin_left_in: Option<f64>,
    pub margin_right_in: Option<f64>,
    pub primary_font: Option<String>,
    pub font_size_pt: Option<f64>,
}

/// Detection status and matched evidence snippet for a policy declaration.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct DeclarationMatch {
    pub detected: bool,
    pub snippet: Option<String>,
}

/// Policy and ethics declarations detected inside a manuscript.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct ManuscriptDeclarations {
    pub ethics: DeclarationMatch,
    pub funding: DeclarationMatch,
    pub conflict_of_interest: DeclarationMatch,
    pub ai_disclosure: DeclarationMatch,
    pub data_availability: Option<DeclarationMatch>,
}

/// Structured analysis record for an uploaded or library-linked manuscript.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct ManuscriptAnalysis {
    pub id: String,
    pub paper_id: Option<String>,
    pub project_id: Option<String>,
    pub file_path: Option<String>,
    pub file_name: String,
    pub file_type: String,
    pub file_hash: String,
    pub extraction_method: String,
    pub requires_ocr: bool,
    pub title: Option<String>,
    pub abstract_text: Option<String>,
    pub keywords: Vec<String>,
    pub research_domain: Option<String>,
    pub subdomains: Vec<String>,
    pub objectives: Vec<String>,
    pub methodology_summary: Option<String>,
    pub contributions: Vec<String>,
    pub findings_summary: Option<String>,
    pub sections: Vec<ManuscriptSection>,
    pub references: Vec<ManuscriptReference>,
    pub metrics: Option<ManuscriptMetrics>,
    pub declarations_detected: Option<ManuscriptDeclarations>,
    pub ai_provider_used: Option<String>,
    pub warnings: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Structured author guideline constraints parsed from official venue documentation.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct GuidelineRules {
    pub page_limit: Option<i32>,
    pub word_limit: Option<i64>,
    pub abstract_word_limit: Option<i64>,
    pub reference_limit: Option<i64>,
    pub required_sections: Vec<String>,
    pub required_declarations: Vec<String>,
    pub citation_style: Option<String>,
    pub formatting_notes: Vec<String>,
    pub column_layout: Option<String>,
    pub font_spec: Option<String>,
    pub margin_spec: Option<String>,
    pub page_size: Option<String>,
    pub review_mode: Option<String>,
    pub submission_formats: Vec<String>,
    pub ai_policy_summary: Option<String>,
    pub ethics_requirements: Vec<String>,
    pub deadlines: Vec<String>,
}

/// Individual field-level change detected between two guideline versions.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct GuidelineFieldChange {
    pub field: String,
    pub previous_value: Option<String>,
    pub new_value: Option<String>,
    pub severity: ChangeSeverity,
}

/// Structured diff comparing a guideline snapshot against its predecessor.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct GuidelineDiff {
    pub previous_version_id: Option<String>,
    pub previous_version_number: Option<i64>,
    pub changed_fields: Vec<GuidelineFieldChange>,
    pub added_sections: Vec<String>,
    pub removed_sections: Vec<String>,
    pub text_lines_added: i64,
    pub text_lines_removed: i64,
}

/// Versioned snapshot of official venue submission guidelines.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct GuidelineVersion {
    pub id: String,
    pub venue_id: String,
    pub version_number: i64,
    pub source_url: String,
    pub retrieval_method: String,
    pub content_hash: String,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub effective_date: Option<String>,
    pub retrieved_at: String,
    pub verification_status: VerificationStatus,
    pub raw_text: String,
    pub parsed_rules: GuidelineRules,
    pub diff_from_prev: Option<GuidelineDiff>,
    pub change_summary: Option<String>,
    pub ai_explanation: Option<String>,
    pub change_severity: Option<ChangeSeverity>,
    pub is_current: bool,
}

/// Searchable passage chunk extracted from a specific guideline version.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct GuidelineChunk {
    pub id: String,
    pub version_id: String,
    pub venue_id: String,
    pub chunk_index: i64,
    pub rule_category: String,
    pub section_title: Option<String>,
    pub content_text: String,
    pub token_count: i64,
    pub source_url: String,
    pub retrieved_at: String,
    pub embedding_json: Option<String>,
    pub created_at: String,
}

/// FTS5 search hit joining `publish_guideline_chunks` with venue and version context.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct GuidelineChunkSearchHit {
    pub chunk: GuidelineChunk,
    pub venue_name: Option<String>,
    pub version_number: Option<i64>,
    pub score: f64,
}

/// Background monitoring configuration and health state for a followed venue.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct VenueMonitor {
    pub id: String,
    pub venue_id: String,
    pub poll_interval_hours: i64,
    pub last_checked_at: Option<String>,
    pub next_check_at: Option<String>,
    pub status: MonitorStatus,
    pub consecutive_errors: i64,
    pub circuit_state: CircuitState,
    pub last_error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Persisted notification emitted by guideline monitors or compliance workflows.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct PublishNotification {
    pub id: String,
    pub venue_id: Option<String>,
    pub monitor_id: Option<String>,
    pub guideline_version_id: Option<String>,
    pub notification_type: String,
    pub severity: NotificationSeverity,
    pub title: String,
    pub message: String,
    pub diff: Option<GuidelineDiff>,
    pub official_source_url: Option<String>,
    pub is_read: bool,
    pub email_sent_at: Option<String>,
    pub created_at: String,
}

/// Single rule check entry inside a manuscript compliance report.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct ComplianceCheckItem {
    pub check_key: String,
    pub category: String,
    pub label: String,
    pub status: ComplianceCheckStatus,
    pub expected: Option<String>,
    pub actual: Option<String>,
    pub detail: String,
    pub source_url: Option<String>,
    pub guideline_chunk_id: Option<String>,
    pub actionable_fix: Option<String>,
}

/// Complete compliance evaluation report for a manuscript against a venue.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct ComplianceReport {
    pub id: String,
    pub analysis_id: String,
    pub venue_id: String,
    pub guideline_version_id: Option<String>,
    pub overall_status: ComplianceOverallStatus,
    pub score: f64,
    pub checks: Vec<ComplianceCheckItem>,
    pub ai_summary: Option<String>,
    pub created_at: String,
}

/// Grounded citation pointing to a verified guideline chunk inside a guidance reply.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct GuidanceCitation {
    pub chunk_id: String,
    pub version_id: String,
    pub venue_id: String,
    pub section_title: Option<String>,
    pub snippet: String,
    pub source_url: String,
    pub retrieved_at: String,
    pub is_verified: bool,
}

/// Persistent Q&A conversation session scoped to Publish Guide context.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct GuidanceSession {
    pub id: String,
    pub title: String,
    pub analysis_id: Option<String>,
    pub venue_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Individual message inside a Publish Guidance session.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct GuidanceMessage {
    pub id: String,
    pub session_id: String,
    pub role: GuidanceRole,
    pub content: String,
    pub citations: Vec<GuidanceCitation>,
    pub guideline_version_ids: Vec<String>,
    pub provider_id: Option<String>,
    pub model_name: Option<String>,
    pub is_verified: bool,
    pub created_at: String,
}

/// Ranked venue fit recommendation for an analyzed manuscript.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct VenueRecommendation {
    pub venue: VenueRecord,
    pub match_score: f64,
    pub topic_score: f64,
    pub scope_score: f64,
    pub cost_fit_score: f64,
    pub verification_bonus: f64,
    pub match_reasons: Vec<String>,
    pub cautions: Vec<String>,
    pub estimated_cost_label: String,
    pub recommended_route: PublicationRoute,
}

/// Filter criteria for searching and listing saved/discovered venues.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct PublicationSearchFilters {
    pub query: Option<String>,
    pub venue_type: Option<VenueType>,
    pub publication_route: Option<PublicationRoute>,
    pub free_to_publish_only: Option<bool>,
    pub free_to_read_only: Option<bool>,
    pub open_access_only: Option<bool>,
    pub verified_only: Option<bool>,
    #[serde(default)]
    pub scopus_verified_only: Option<bool>,
    pub followed_only: Option<bool>,
    pub has_bundled_template: Option<bool>,
    pub max_apc_usd: Option<f64>,
    pub country_code: Option<String>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

/// Input payload for following a venue and creating/updating its background monitor.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct CreateFollowMonitorInput {
    pub venue_id: String,
    pub poll_interval_hours: Option<i64>,
    pub guidelines_url_override: Option<String>,
    pub rss_feed_url_override: Option<String>,
}

/// Convenience aggregate combining a venue with its active guideline snapshot and monitor.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct VenueDetails {
    pub venue: VenueRecord,
    pub current_guideline: Option<GuidelineVersion>,
    pub monitor: Option<VenueMonitor>,
}

/// Structured input item for batch ISSN or journal title lookup/import.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "snake_case", default)]
pub struct BatchLookupEntryInput {
    pub query: String,
    pub issn: Option<String>,
    pub eissn: Option<String>,
    pub title: Option<String>,
    pub subject_area: Option<String>,
    pub publisher: Option<String>,
}

/// Transparent error record for a batch lookup entry that failed validation or resolution.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "snake_case", default)]
pub struct BatchLookupFailedEntry {
    pub input: String,
    pub reason: String,
}

/// Result summary returned after executing a batch ISSN/title lookup and optional registry sync.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "snake_case", default)]
pub struct BatchLookupResult {
    pub total_submitted: usize,
    pub imported_count: usize,
    pub enriched_count: usize,
    pub scopus_matched_count: usize,
    pub doaj_matched_count: usize,
    pub skipped_count: usize,
    pub venues: Vec<VenueRecord>,
    pub errors: Vec<BatchLookupFailedEntry>,
    pub source_label: String,
}

/// Summary returned after importing an official Elsevier Scopus Source Title List (.xlsx/.csv/.tsv).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "snake_case", default)]
pub struct ScopusTitleListImportSummary {
    pub file_name: String,
    pub total_rows: usize,
    pub imported_count: usize,
    pub matched_active_count: usize,
    pub discontinued_count: usize,
    pub enriched_via_registries: usize,
    pub subject_areas: Vec<String>,
    pub warnings: Vec<String>,
    pub imported_venues: Vec<VenueRecord>,
}

/// Single-year publication count and citation metric retrieved from OpenAlex or Crossref.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct AnnualPublicationStat {
    pub year: i32,
    pub published_articles: Option<i64>,
    pub cited_by_count: Option<i64>,
    pub partial_year: bool,
    pub source: String,
    pub status: String,
    pub error: Option<String>,
}

/// Year-by-year publication volume analytics for a venue from OpenAlex or Crossref.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct VenueAnnualStatsResponse {
    pub venue_id: String,
    pub venue_name: String,
    pub issn: Option<String>,
    pub openalex_source_id: Option<String>,
    pub publication_frequency: Option<String>,
    pub retrieved_at: String,
    pub stats: Vec<AnnualPublicationStat>,
    pub warnings: Vec<String>,
}
