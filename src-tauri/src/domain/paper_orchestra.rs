//! Domain models and serialized artifact schemas for the PaperOrchestra
//! multi-agent paper-writing pipeline, autoraters, and upstream research loop.

use std::collections::BTreeMap;
use std::path::PathBuf;

use chrono::Utc;
use serde::{Deserialize, Deserializer, Serialize};

/// Supported figure aspect ratios matching Gemini image generation and matplotlib layouts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum AspectRatio {
    #[serde(rename = "1:1")]
    #[default]
    Ratio1x1,
    #[serde(rename = "1:4")]
    Ratio1x4,
    #[serde(rename = "2:3")]
    Ratio2x3,
    #[serde(rename = "3:2")]
    Ratio3x2,
    #[serde(rename = "3:4")]
    Ratio3x4,
    #[serde(rename = "4:1")]
    Ratio4x1,
    #[serde(rename = "4:3")]
    Ratio4x3,
    #[serde(rename = "4:5")]
    Ratio4x5,
    #[serde(rename = "5:4")]
    Ratio5x4,
    #[serde(rename = "9:16")]
    Ratio9x16,
    #[serde(rename = "16:9")]
    Ratio16x9,
    #[serde(rename = "21:9")]
    Ratio21x9,
}

impl AspectRatio {
    /// Returns the canonical colon-separated ratio string.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Ratio1x1 => "1:1",
            Self::Ratio1x4 => "1:4",
            Self::Ratio2x3 => "2:3",
            Self::Ratio3x2 => "3:2",
            Self::Ratio3x4 => "3:4",
            Self::Ratio4x1 => "4:1",
            Self::Ratio4x3 => "4:3",
            Self::Ratio4x5 => "4:5",
            Self::Ratio5x4 => "5:4",
            Self::Ratio9x16 => "9:16",
            Self::Ratio16x9 => "16:9",
            Self::Ratio21x9 => "21:9",
        }
    }

    /// Returns `(width_inches, height_inches)` scaled reasonably for Matplotlib figures.
    #[must_use]
    pub const fn matplotlib_figsize(self) -> (f64, f64) {
        match self {
            Self::Ratio1x1 => (7.0, 7.0),
            Self::Ratio1x4 => (4.0, 16.0),
            Self::Ratio2x3 => (6.0, 9.0),
            Self::Ratio3x2 => (9.0, 6.0),
            Self::Ratio3x4 => (6.0, 8.0),
            Self::Ratio4x1 => (12.0, 3.0),
            Self::Ratio4x3 => (8.0, 6.0),
            Self::Ratio4x5 => (6.4, 8.0),
            Self::Ratio5x4 => (8.0, 6.4),
            Self::Ratio9x16 => (5.4, 9.6),
            Self::Ratio16x9 => (10.4, 5.85),
            Self::Ratio21x9 => (12.6, 5.4),
        }
    }
}

/// Visual artifact kind requested in an outline plotting plan.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PlotType {
    #[default]
    Plot,
    Diagram,
}

impl PlotType {
    /// Returns `"plot"` or `"diagram"`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Plot => "plot",
            Self::Diagram => "diagram",
        }
    }
}

/// Grounding source file(s) feeding a figure plan item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum DataSource {
    #[serde(rename = "idea.md", alias = "idea_sparse.md")]
    IdeaMd,
    #[serde(rename = "experimental_log.md")]
    ExperimentalLogMd,
    #[serde(rename = "both")]
    #[default]
    Both,
}

/// Provider preference for fallback web search when running non-Gemini models.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum WebSearchProvider {
    #[default]
    Auto,
    Tavily,
    Serper,
    DuckDuckGo,
}

/// Default writer/reflection/plotting LLM identifier.
pub fn default_writer_model() -> String {
    "gemini-3.1-pro-preview".to_string()
}

/// Default image-generation model identifier.
pub fn default_image_model() -> String {
    "gemini-3-pro-image-preview".to_string()
}

/// Default `idea_sparse.md` input filename.
pub fn default_idea_filename() -> String {
    "idea_sparse.md".to_string()
}

/// Default `experimental_log.md` input filename.
pub fn default_experimental_log_filename() -> String {
    "experimental_log.md".to_string()
}

/// Current UTC year-month cutoff (`YYYY-MM`).
pub fn current_cutoff_month() -> String {
    Utc::now().format("%Y-%m").to_string()
}

const fn default_true() -> bool {
    true
}

const fn default_three() -> usize {
    3
}

const fn default_one() -> usize {
    1
}

const fn default_smtp_port() -> u16 {
    465
}

/// Full configuration for a single PaperOrchestra paper generation run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunConfig {
    pub run_id: String,
    pub raw_materials_dir: PathBuf,
    pub output_dir: PathBuf,
    pub latex_template_dir: PathBuf,
    #[serde(default = "default_idea_filename")]
    pub idea_filename: String,
    #[serde(default = "default_experimental_log_filename")]
    pub experimental_log_filename: String,
    #[serde(default = "default_writer_model")]
    pub writer_model_name: String,
    #[serde(default = "default_writer_model")]
    pub reflection_model_name: String,
    #[serde(default = "default_writer_model")]
    pub plotting_model_name: String,
    #[serde(default = "default_image_model")]
    pub image_model_name: String,
    #[serde(default = "current_cutoff_month")]
    pub research_cutoff: String,
    #[serde(default = "default_true")]
    pub use_plotting: bool,
    #[serde(default = "default_three")]
    pub plotting_max_critic_rounds: usize,
    #[serde(default = "default_three")]
    pub max_reflections: usize,
    #[serde(default = "default_one")]
    pub max_formatting_loops: usize,
    #[serde(default)]
    pub recipient_email: Option<String>,
    #[serde(default)]
    pub max_n_tries: Option<usize>,
    #[serde(default)]
    pub conference_name: Option<String>,
}

/// SMTP over TLS/SSL (port 465) configuration for optional run notifications.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SmtpConfig {
    pub host: String,
    #[serde(default = "default_smtp_port")]
    pub port: u16,
    pub username: String,
    pub password: String,
    pub from_email: String,
}

/// Persisted secret & tool settings stored in `<app_data_dir>/paper_orchestra_config.json`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct OrchestratorSettings {
    #[serde(default)]
    pub gemini_api_key: Option<String>,
    #[serde(default)]
    pub vertex_ai_project: Option<String>,
    #[serde(default)]
    pub vertex_ai_location: Option<String>,
    #[serde(default)]
    pub vertex_ai_access_token: Option<String>,
    #[serde(default)]
    pub openai_api_key: Option<String>,
    #[serde(default)]
    pub openai_base_url: Option<String>,
    #[serde(default)]
    pub semantic_scholar_api_key: Option<String>,
    #[serde(default)]
    pub tavily_api_key: Option<String>,
    #[serde(default)]
    pub serper_api_key: Option<String>,
    #[serde(default)]
    pub web_search_provider: WebSearchProvider,
    #[serde(default)]
    pub smtp: Option<SmtpConfig>,
    #[serde(default)]
    pub python_executable: Option<String>,
    #[serde(default)]
    pub pdflatex_executable: Option<String>,
    #[serde(default)]
    pub bibtex_executable: Option<String>,
    #[serde(default)]
    pub pdftoppm_executable: Option<String>,
}

/// Redacted view of settings returned safely to the frontend UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MaskedOrchestratorSettings {
    pub has_gemini_api_key: bool,
    pub has_vertex_ai_config: bool,
    pub has_openai_api_key: bool,
    pub has_semantic_scholar_api_key: bool,
    pub has_tavily_api_key: bool,
    pub has_serper_api_key: bool,
    pub has_smtp_password: bool,
    pub vertex_ai_project: Option<String>,
    pub vertex_ai_location: Option<String>,
    pub openai_base_url: Option<String>,
    pub web_search_provider: WebSearchProvider,
    pub smtp_host: Option<String>,
    pub smtp_port: u16,
    pub smtp_username: Option<String>,
    pub smtp_from_email: Option<String>,
    pub python_executable: Option<String>,
    pub pdflatex_executable: Option<String>,
    pub bibtex_executable: Option<String>,
    pub pdftoppm_executable: Option<String>,
}

/// Incoming settings update payload where `None` preserves existing secret values.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SaveOrchestratorSettingsRequest {
    pub gemini_api_key: Option<String>,
    pub vertex_ai_project: Option<String>,
    pub vertex_ai_location: Option<String>,
    pub vertex_ai_access_token: Option<String>,
    pub openai_api_key: Option<String>,
    pub openai_base_url: Option<String>,
    pub semantic_scholar_api_key: Option<String>,
    pub tavily_api_key: Option<String>,
    pub serper_api_key: Option<String>,
    pub web_search_provider: Option<WebSearchProvider>,
    pub smtp_host: Option<String>,
    pub smtp_port: Option<u16>,
    pub smtp_username: Option<String>,
    pub smtp_password: Option<String>,
    pub smtp_from_email: Option<String>,
    pub python_executable: Option<String>,
    pub pdflatex_executable: Option<String>,
    pub bibtex_executable: Option<String>,
    pub pdftoppm_executable: Option<String>,
}

/// Status of an external binary or Python library on the host machine.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExternalToolStatus {
    pub available: bool,
    pub executable: Option<String>,
    pub version: Option<String>,
    pub details: String,
}

/// Startup environment health check snapshot for the UI Sidebar.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvironmentHealth {
    pub pdflatex: ExternalToolStatus,
    pub bibtex: ExternalToolStatus,
    pub tectonic: ExternalToolStatus,
    pub python: ExternalToolStatus,
    pub matplotlib: ExternalToolStatus,
    pub numpy: ExternalToolStatus,
    pub pdfium: ExternalToolStatus,
    pub pdftoppm: ExternalToolStatus,
    pub gemini_configured: bool,
    pub vertex_configured: bool,
    pub openai_configured: bool,
    pub semantic_scholar_configured: bool,
    pub tavily_configured: bool,
    pub serper_configured: bool,
    pub smtp_configured: bool,
    pub ready_for_full_compile: bool,
}

/// Planned figure/diagram specification emitted in `outline.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlotPlanItem {
    pub figure_id: String,
    pub title: String,
    pub plot_type: PlotType,
    pub data_source: DataSource,
    pub objective: String,
    pub aspect_ratio: AspectRatio,
}

impl PlotPlanItem {
    /// Normalizes invalid `figure_id` strings that contain the word `"figure"`.
    pub fn sanitize_figure_id(&mut self) {
        let lower = self.figure_id.to_lowercase();
        if lower.contains("figure") {
            let cleaned = lower
                .replace("figure_", "")
                .replace("figure-", "")
                .replace("figure", "")
                .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .to_string();
            self.figure_id = if cleaned.is_empty() {
                "method_visual".to_string()
            } else {
                cleaned
            };
        }
    }
}

/// Macro framing strategy for the Introduction section.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntroductionStrategy {
    pub hook_hypothesis: String,
    pub problem_gap_hypothesis: String,
    #[serde(default)]
    pub search_directions: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub citation_candidates: Option<Vec<String>>,
}

/// Cluster investigation plan for one Related Work subsection.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelatedWorkSubsection {
    pub subsection_title: String,
    pub methodology_cluster: String,
    pub sota_investigation_mission: String,
    pub limitation_hypothesis: String,
    #[serde(default)]
    pub limitation_search_queries: Vec<String>,
    pub bridge_to_our_method: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub citation_candidates: Option<Vec<String>>,
}

/// Micro comparative positioning strategy for Related Work.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelatedWorkStrategy {
    pub overview: String,
    #[serde(default)]
    pub subsections: Vec<RelatedWorkSubsection>,
}

/// Combined Introduction & Related Work investigation strategy.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntroRelatedWorkPlan {
    pub introduction_strategy: IntroductionStrategy,
    pub related_work_strategy: RelatedWorkStrategy,
}

/// Subsection writing plan with technical content bullets and grounded citation hints/candidates.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubsectionPlan {
    pub subsection_title: String,
    #[serde(default)]
    pub content_bullets: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub citation_hints: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub citation_candidates: Option<Vec<String>>,
}

/// Top-level paper section plan (Abstract, Methodology, Experiments, Conclusion, Appendix).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SectionPlanItem {
    pub section_title: String,
    #[serde(default)]
    pub subsections: Vec<SubsectionPlan>,
}

/// Complete `outline.json` / `outline_v1.json` structure produced by `OutlineAgent`
/// and updated with citation keys by `HybridLiteratureAgent`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Outline {
    #[serde(default)]
    pub plotting_plan: Vec<PlotPlanItem>,
    pub intro_related_work_plan: IntroRelatedWorkPlan,
    #[serde(default)]
    pub section_plan: Vec<SectionPlanItem>,
}

impl Outline {
    /// Returns a cloned outline with all `figure_id` values normalized and `citation_hints` removed
    /// (creating the canonical `outline_v1.json` format consumed by `SectionWritingAgent`).
    #[must_use]
    pub fn without_citation_hints(&self) -> Self {
        let mut cloned = self.clone();
        for section in &mut cloned.section_plan {
            for sub in &mut section.subsections {
                sub.citation_hints = None;
            }
        }
        cloned
    }
}

fn deserialize_lenient_year<'de, D>(deserializer: D) -> Result<i32, D::Error>
where
    D: Deserializer<'de>,
{
    let val = Option::<serde_json::Value>::deserialize(deserializer)?;
    match val {
        None | Some(serde_json::Value::Null) => Ok(0),
        Some(serde_json::Value::Number(num)) => Ok(num.as_i64().unwrap_or(0) as i32),
        Some(serde_json::Value::String(s)) => Ok(s.trim().parse::<i32>().unwrap_or(0)),
        _ => Ok(0),
    }
}

/// Candidate paper discovered during Google Search / WebSearchAdapter discovery.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CandidatePaper {
    pub title: String,
    #[serde(default, deserialize_with = "deserialize_lenient_year")]
    pub year: i32,
    #[serde(default)]
    pub reason: String,
}

/// Discovery task result grouping candidate papers by outline section/task.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveryResult {
    pub section_name: String,
    #[serde(default)]
    pub candidates: Vec<CandidatePaper>,
}

/// Verified Semantic Scholar paper metadata stored for BibTeX generation and citation mapping.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaperData {
    pub citation_key: String,
    pub title: String,
    #[serde(default)]
    pub authors: Vec<String>,
    #[serde(default)]
    pub venue: String,
    #[serde(default)]
    pub year: i32,
    #[serde(default, alias = "abstract")]
    pub abstract_text: String,
    #[serde(default)]
    pub citation_count: i64,
    #[serde(default)]
    pub found_in_section: String,
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub journal: Option<String>,
    #[serde(default)]
    pub volume: Option<String>,
    #[serde(default)]
    pub pages: Option<String>,
    #[serde(default)]
    pub publication_date: Option<String>,
}

/// Entry persisted in `citation_map.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CitationMapEntry {
    pub citation_key: String,
    pub title: String,
    #[serde(default)]
    pub authors: Vec<String>,
    #[serde(default)]
    pub venue: String,
    #[serde(default)]
    pub year: i32,
    #[serde(default, alias = "abstract")]
    pub abstract_text: String,
    #[serde(default)]
    pub citation_count: i64,
    #[serde(default)]
    pub found_in_section: String,
}

impl From<&PaperData> for CitationMapEntry {
    fn from(p: &PaperData) -> Self {
        Self {
            citation_key: p.citation_key.clone(),
            title: p.title.clone(),
            authors: p.authors.clone(),
            venue: p.venue.clone(),
            year: p.year,
            abstract_text: p.abstract_text.clone(),
            citation_count: p.citation_count,
            found_in_section: p.found_in_section.clone(),
        }
    }
}

/// Output from one VLM Critic iteration inside `PlottingAgent`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CriticHistoryEntry {
    pub round: usize,
    pub suggestions: String,
    pub revised_description: String,
}

/// Complete record for a generated PaperBanana plot or diagram (`plotting_results.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlottingResult {
    pub figure_id: String,
    pub title: String,
    pub task_name: String,
    pub description: String,
    pub caption: String,
    pub aspect_ratio: AspectRatio,
    #[serde(default)]
    pub critic_history: Vec<CriticHistoryEntry>,
    #[serde(default)]
    pub image_path: Option<String>,
}

/// Unified entry in `latex_writeup/figures/info.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FigureInfo {
    pub name: String,
    pub caption: String,
}

/// User-uploaded figure input supplied from the Input Studio or example loader.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UploadedFigureInput {
    pub filename: String,
    pub caption: String,
    #[serde(default)]
    pub source_path: Option<PathBuf>,
    #[serde(default)]
    pub base64_data: Option<String>,
}

/// Structured AgentReview output matching the exact rubric schema.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentReviewResult {
    #[serde(rename = "Summary", alias = "summary")]
    pub summary: String,
    #[serde(rename = "Strengths", alias = "strengths", default)]
    pub strengths: Vec<String>,
    #[serde(rename = "Weaknesses", alias = "weaknesses", default)]
    pub weaknesses: Vec<String>,
    #[serde(rename = "Originality", alias = "originality")]
    pub originality: i32,
    #[serde(rename = "Quality", alias = "quality")]
    pub quality: i32,
    #[serde(rename = "Clarity", alias = "clarity")]
    pub clarity: i32,
    #[serde(rename = "Significance", alias = "significance")]
    pub significance: i32,
    #[serde(rename = "Questions", alias = "questions", default)]
    pub questions: Vec<String>,
    #[serde(rename = "Limitations", alias = "limitations", default)]
    pub limitations: Vec<String>,
    #[serde(rename = "Ethical Concerns", alias = "ethical_concerns", default)]
    pub ethical_concerns: bool,
    #[serde(rename = "Soundness", alias = "soundness")]
    pub soundness: i32,
    #[serde(rename = "Presentation", alias = "presentation")]
    pub presentation: i32,
    #[serde(rename = "Contribution", alias = "contribution")]
    pub contribution: i32,
    #[serde(rename = "Overall", alias = "overall")]
    pub overall: i32,
    #[serde(rename = "Confidence", alias = "confidence")]
    pub confidence: i32,
    #[serde(rename = "Decision", alias = "decision")]
    pub decision: String,
}

impl AgentReviewResult {
    /// Extracts the 7 sub-axis scores paired with canonical axis names.
    #[must_use]
    pub fn sub_axes(&self) -> [(&'static str, i32); 7] {
        [
            ("Originality", self.originality),
            ("Quality", self.quality),
            ("Clarity", self.clarity),
            ("Significance", self.significance),
            ("Soundness", self.soundness),
            ("Presentation", self.presentation),
            ("Contribution", self.contribution),
        ]
    }
}

/// Numeric score snapshot recorded before and after a refinement iteration.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ReviewScores {
    #[serde(rename = "Originality")]
    pub originality: i32,
    #[serde(rename = "Quality")]
    pub quality: i32,
    #[serde(rename = "Clarity")]
    pub clarity: i32,
    #[serde(rename = "Significance")]
    pub significance: i32,
    #[serde(rename = "Soundness")]
    pub soundness: i32,
    #[serde(rename = "Presentation")]
    pub presentation: i32,
    #[serde(rename = "Contribution")]
    pub contribution: i32,
    #[serde(rename = "Overall")]
    pub overall: i32,
    #[serde(rename = "Confidence")]
    pub confidence: i32,
}

impl From<&AgentReviewResult> for ReviewScores {
    fn from(r: &AgentReviewResult) -> Self {
        Self {
            originality: r.originality,
            quality: r.quality,
            clarity: r.clarity,
            significance: r.significance,
            soundness: r.soundness,
            presentation: r.presentation,
            contribution: r.contribution,
            overall: r.overall,
            confidence: r.confidence,
        }
    }
}

/// Decision state transition after evaluating a candidate content refinement draft.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RefinementOutcome {
    AcceptedScoreIncrease,
    RejectedScoreDecrease,
    RejectedDegradation,
    AcceptedNeutralImprovement,
}

/// Agent plan worklog generated during content refinement.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AgentPlan {
    #[serde(default)]
    pub addressed_weaknesses: Vec<String>,
    #[serde(default)]
    pub integrated_answers: Vec<String>,
    #[serde(default)]
    pub actions_taken: Vec<String>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

/// One entry in `content_refinement_worklog.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContentWorklogEntry {
    pub round: usize,
    pub agent_plan: AgentPlan,
    pub scores_before: ReviewScores,
    pub scores_after: ReviewScores,
    pub deltas: BTreeMap<String, i32>,
    pub total_gain: i32,
    pub total_drop: i32,
    pub outcome: RefinementOutcome,
    #[serde(default)]
    pub pdf_path: Option<String>,
    #[serde(default)]
    pub tex_path: Option<String>,
    #[serde(default)]
    pub grid_images: Vec<String>,
}

/// Figure or table formatting anomaly detected by visual inspection.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormattingIssue {
    pub detected_issue: String,
    pub suggested_fix: String,
}

fn deserialize_lenient_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let val = Option::<serde_json::Value>::deserialize(deserializer)?;
    match val {
        None | Some(serde_json::Value::Null) => Ok(String::new()),
        Some(serde_json::Value::String(s)) => Ok(s),
        Some(serde_json::Value::Number(n)) => Ok(n.to_string()),
        Some(other) => Ok(other.to_string()),
    }
}

/// Page/layout anomaly outside individual figures/tables.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormattingOtherIssue {
    #[serde(default, deserialize_with = "deserialize_lenient_string")]
    pub page: String,
    #[serde(default, deserialize_with = "deserialize_lenient_string")]
    pub element: String,
    pub detected_issue: String,
    pub suggested_fix: String,
}

/// Structured visual audit returned by the formatting reviewer VLM.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FormattingReview {
    #[serde(default)]
    pub figure_and_tables: BTreeMap<String, FormattingIssue>,
    #[serde(default)]
    pub other_issues: Vec<FormattingOtherIssue>,
}

impl FormattingReview {
    /// Returns `true` when at least one non-`"None"` issue requires layout edits.
    #[must_use]
    pub fn has_actionable_issues(&self) -> bool {
        let fig_has = self.figure_and_tables.values().any(|item| {
            let trimmed = item.detected_issue.trim();
            !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("none")
        });
        let other_has = self.other_issues.iter().any(|item| {
            let trimmed = item.detected_issue.trim();
            !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("none")
        });
        fig_has || other_has
    }
}

/// Outcome of a formatting refinement candidate compilation attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum FormatOutcome {
    AcceptedCompileSuccess,
    RejectedCompileFailure,
}

/// Entry persisted in `format_refinement_worklog.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormatWorklogEntry {
    pub round: usize,
    pub review: FormattingReview,
    pub latex_candidate_path: String,
    #[serde(default)]
    pub pdf_candidate_path: Option<String>,
    #[serde(default)]
    pub grid_images: Vec<String>,
    pub outcome: FormatOutcome,
    #[serde(default)]
    pub compile_error: Option<String>,
}

/// Priority classification for Ground-Truth citations in `CitationF1Evaluator`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CitationPriority {
    P0,
    P1,
}

/// Individual resolved reference in `CitationF1Result`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CitationItemMatch {
    pub raw_reference: String,
    pub clean_title: String,
    pub paper_id: Option<String>,
    pub priority: Option<CitationPriority>,
    pub matched: bool,
}

/// Output from `CitationF1Evaluator`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CitationF1Result {
    pub overall_precision: f64,
    pub overall_recall: f64,
    pub overall_f1: f64,
    pub p0_recall: f64,
    pub p1_recall: f64,
    pub gt_total: usize,
    pub pred_total: usize,
    pub matched_count: usize,
    pub p0_total: usize,
    pub p0_matched: usize,
    pub p1_total: usize,
    pub p1_matched: usize,
    #[serde(default)]
    pub gt_citations: Vec<CitationItemMatch>,
    #[serde(default)]
    pub pred_citations: Vec<CitationItemMatch>,
}

/// Output from `LitReviewQualityEvaluator`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LitReviewQualityResult {
    pub coverage: f64,
    pub relevance: f64,
    pub critical_analysis: f64,
    pub positioning: f64,
    pub organization: f64,
    pub citation_rigor: f64,
    pub weighted_overall: f64,
    pub cited_count: usize,
    pub avg_citation_count: usize,
    #[serde(default)]
    pub rationale: serde_json::Value,
}

/// 5-point Side-by-Side verdict category (`Paper1` vs `Paper2`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Sxs5PtCategory {
    Win,
    LeaningWin,
    Tie,
    LeaningLoss,
    Loss,
}

/// 3-point Side-by-Side verdict category (`Paper1` vs `Paper2`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Sxs3PtCategory {
    Win,
    Tie,
    Loss,
}

/// Single positional evaluation result inside `SideBySideEvaluator`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SxsSingleEval {
    pub order: String,
    pub winner: String,
    pub score_for_p1: i8,
    pub reasoning: String,
    #[serde(default)]
    pub raw_json: serde_json::Value,
}

/// Position-debiased result returned by `SideBySideEvaluator`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SxsComparisonResult {
    pub mode: String,
    pub total_score: i8,
    pub category_5pt: Sxs5PtCategory,
    pub category_3pt: Sxs3PtCategory,
    pub run1: SxsSingleEval,
    pub run2: SxsSingleEval,
}

/// Timing breakdown across pipeline stages stored in `time_breakdown.json`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TimeBreakdown {
    pub outline_secs: f64,
    pub literature_secs: f64,
    pub plotting_secs: f64,
    pub section_writing_secs: f64,
    pub content_refinement_secs: f64,
    pub format_refinement_secs: f64,
    pub total_secs: f64,
    pub retry_attempts: usize,
}

/// Item in a batch execution manifest (`paper_writing_log.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchManifestEntry {
    pub run_id: String,
    pub raw_materials_dir: PathBuf,
    pub output_dir: PathBuf,
    pub latex_template_dir: PathBuf,
    #[serde(default = "default_idea_filename")]
    pub idea_filename: String,
    #[serde(default = "default_experimental_log_filename")]
    pub experimental_log_filename: String,
}

/// Per-paper status record checkpointed to `paper_writing_log.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchRunItemResult {
    pub run_id: String,
    pub status: String,
    pub final_pdf_path: Option<PathBuf>,
    pub latex_zip_path: Option<PathBuf>,
    pub error: Option<String>,
    pub duration_secs: f64,
}

/// Summary of a batch PaperOrchestra run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchRunSummary {
    pub batch_id: String,
    pub total: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub cancelled: usize,
    pub items: Vec<BatchRunItemResult>,
}

/// Execution lifecycle state for pipeline stages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PipelineStageStatus {
    Pending,
    Running,
    Completed,
    Skipped,
    Failed,
    Cancelled,
}

/// Real-time event stream payload emitted over Tauri IPC.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PipelineEvent {
    Log {
        run_id: String,
        stage: String,
        level: String,
        message: String,
        timestamp: String,
    },
    Step {
        run_id: String,
        stage: String,
        status: PipelineStageStatus,
        detail: Option<String>,
        timestamp: String,
    },
    Figure {
        run_id: String,
        result: PlottingResult,
    },
    Review {
        run_id: String,
        version: usize,
        review: AgentReviewResult,
        entry: Option<ContentWorklogEntry>,
    },
    Complete {
        run_id: String,
        final_pdf_path: PathBuf,
        latex_zip_path: Option<PathBuf>,
        time_breakdown: TimeBreakdown,
    },
    Error {
        run_id: String,
        stage: String,
        error: String,
        cancelled: bool,
    },
}

/// Request payload for `UpstreamResearcher`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpstreamResearchRequest {
    pub topic: String,
    #[serde(default)]
    pub seed_context: String,
    #[serde(default = "default_writer_model")]
    pub model_name: String,
    #[serde(default = "default_three")]
    pub max_iterations: usize,
    #[serde(default = "default_true")]
    pub run_experiments: bool,
    #[serde(default)]
    pub output_dir: Option<PathBuf>,
}

/// Generated script summary emitted by `UpstreamResearcher`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpstreamExperimentScript {
    pub iteration: usize,
    pub hypothesis: String,
    pub python_code: String,
    pub stdout: String,
    pub stderr: String,
    pub success: bool,
}

/// Output from `UpstreamResearcher` feeding directly into Input Studio & PaperOrchestra.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpstreamResearchResult {
    pub idea_markdown: String,
    pub experimental_log_markdown: String,
    #[serde(default)]
    pub scripts: Vec<UpstreamExperimentScript>,
    #[serde(default)]
    pub generated_figures: Vec<UploadedFigureInput>,
    pub raw_materials_dir: Option<PathBuf>,
}

/// Loaded CVPR example payload bundled inside `resources/examples/cvpr_example.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamplePayload {
    pub name: String,
    pub description: String,
    pub template_id: String,
    pub research_cutoff: String,
    pub idea_markdown: String,
    pub experimental_log_markdown: String,
    #[serde(default)]
    pub figures: Vec<UploadedFigureInput>,
}

/// Request to launch a single PaperOrchestra run from the frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartPaperRunRequest {
    pub run_id: Option<String>,
    pub idea_markdown: String,
    pub experimental_log_markdown: String,
    #[serde(default)]
    pub uploaded_figures: Vec<UploadedFigureInput>,
    pub template_dir_or_id: String,
    pub output_dir: Option<PathBuf>,
    #[serde(default = "default_writer_model")]
    pub writer_model_name: String,
    #[serde(default = "default_writer_model")]
    pub reflection_model_name: String,
    #[serde(default = "default_writer_model")]
    pub plotting_model_name: String,
    #[serde(default = "default_image_model")]
    pub image_model_name: String,
    #[serde(default)]
    pub writer_provider_id: Option<String>,
    #[serde(default)]
    pub reflection_provider_id: Option<String>,
    #[serde(default)]
    pub plotting_provider_id: Option<String>,
    #[serde(default)]
    pub image_provider_id: Option<String>,
    #[serde(default = "current_cutoff_month")]
    pub research_cutoff: String,
    #[serde(default = "default_true")]
    pub use_plotting: bool,
    #[serde(default = "default_three")]
    pub plotting_max_critic_rounds: usize,
    #[serde(default = "default_three")]
    pub max_reflections: usize,
    #[serde(default = "default_one")]
    pub max_formatting_loops: usize,
    #[serde(default)]
    pub recipient_email: Option<String>,
}

/// Initial response returned immediately when launching an asynchronous pipeline run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartPaperRunResponse {
    pub run_id: String,
    pub raw_materials_dir: PathBuf,
    pub output_dir: PathBuf,
}

/// Consolidated run artifacts snapshot loaded by the UI DashboardTabs.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunArtifactsSnapshot {
    pub run_id: String,
    pub output_dir: PathBuf,
    pub idea_markdown: String,
    pub experimental_log_markdown: String,
    pub outline: Option<Outline>,
    pub outline_v1: Option<Outline>,
    pub citation_map: Vec<CitationMapEntry>,
    pub references_bib: String,
    pub plotting_results: Vec<PlottingResult>,
    pub figures_info: Vec<FigureInfo>,
    pub raw_draft_tex: Option<String>,
    pub final_tex: Option<String>,
    pub final_pdf_path: Option<PathBuf>,
    pub latex_zip_path: Option<PathBuf>,
    pub review_v0: Option<AgentReviewResult>,
    pub v0_grid_images: Vec<PathBuf>,
    pub content_worklog: Vec<ContentWorklogEntry>,
    pub format_worklog: Vec<FormatWorklogEntry>,
    pub time_breakdown: Option<TimeBreakdown>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_figure_id_removes_forbidden_figure_word() {
        let mut item = PlotPlanItem {
            figure_id: "Figure_1_architecture_overview".to_string(),
            title: "Architecture".to_string(),
            plot_type: PlotType::Diagram,
            data_source: DataSource::IdeaMd,
            objective: "Show architecture".to_string(),
            aspect_ratio: AspectRatio::Ratio16x9,
        };
        item.sanitize_figure_id();
        assert!(!item.figure_id.to_lowercase().contains("figure"));
        assert!(!item.figure_id.is_empty());
    }

    #[test]
    fn outline_without_citation_hints_strips_hints_only() {
        let outline = Outline {
            plotting_plan: vec![],
            intro_related_work_plan: IntroRelatedWorkPlan {
                introduction_strategy: IntroductionStrategy {
                    hook_hypothesis: "hook".to_string(),
                    problem_gap_hypothesis: "gap".to_string(),
                    search_directions: vec!["q1".to_string()],
                    citation_candidates: Some(vec!["Doe2024Test".to_string()]),
                },
                related_work_strategy: RelatedWorkStrategy {
                    overview: "overview".to_string(),
                    subsections: vec![],
                },
            },
            section_plan: vec![SectionPlanItem {
                section_title: "Methodology".to_string(),
                subsections: vec![SubsectionPlan {
                    subsection_title: "Setup".to_string(),
                    content_bullets: vec!["bullet".to_string()],
                    citation_hints: Some(vec!["Vaswani (Attention Is All You Need)".to_string()]),
                    citation_candidates: Some(vec!["Vaswani2017AttentionAll".to_string()]),
                }],
            }],
        };
        let v1 = outline.without_citation_hints();
        assert!(v1.section_plan[0].subsections[0].citation_hints.is_none());
        assert_eq!(
            v1.section_plan[0].subsections[0]
                .citation_candidates
                .as_deref(),
            Some(&["Vaswani2017AttentionAll".to_string()][..])
        );
    }

    #[test]
    fn formatting_review_detects_actionable_issues() {
        let mut figs = BTreeMap::new();
        figs.insert(
            "fig1".to_string(),
            FormattingIssue {
                detected_issue: "None".to_string(),
                suggested_fix: "None".to_string(),
            },
        );
        let clean = FormattingReview {
            figure_and_tables: figs.clone(),
            other_issues: vec![],
        };
        assert!(!clean.has_actionable_issues());

        figs.insert(
            "fig2".to_string(),
            FormattingIssue {
                detected_issue: "Caption overlaps border".to_string(),
                suggested_fix: "Reduce image width to 0.9\\linewidth".to_string(),
            },
        );
        let dirty = FormattingReview {
            figure_and_tables: figs,
            other_issues: vec![],
        };
        assert!(dirty.has_actionable_issues());
    }
}
