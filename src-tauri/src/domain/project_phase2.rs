use serde::{Deserialize, Serialize};

// -----------------------------------------------------------------------------
// Research Profile (Step 3 Wizard Constraints)
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectResearchProfile {
    pub project_id: String,
    pub academic_level: Option<String>,
    pub experience_level: Option<String>,
    pub programming_language: Option<String>,
    pub available_duration_days: Option<i64>,
    pub available_hardware: Option<String>,
    pub dataset_availability: Option<String>,
    pub publication_goal: Option<String>,
    pub budget_tier: Option<String>,
    pub intended_output: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpsertResearchProfileInput {
    pub project_id: String,
    pub academic_level: Option<String>,
    pub experience_level: Option<String>,
    pub programming_language: Option<String>,
    pub available_duration_days: Option<i64>,
    pub available_hardware: Option<String>,
    pub dataset_availability: Option<String>,
    pub publication_goal: Option<String>,
    pub budget_tier: Option<String>,
    pub intended_output: Option<String>,
}

// -----------------------------------------------------------------------------
// Grounded Topic Recommendation Engine
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopicSupportingSource {
    pub title: String,
    pub doi: Option<String>,
    pub year: Option<i32>,
    pub venue: Option<String>,
    pub url: Option<String>,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopicCandidate {
    pub id: String,
    pub project_id: Option<String>,
    pub session_key: String,
    pub title: String,
    pub research_question: String,
    pub problem_statement: String,
    pub proposed_solution: String,
    pub gap_note: String,
    pub difficulty: String,
    pub estimated_days: Option<i64>,
    pub required_data: String,
    pub hardware_needs: String,
    pub limitations: String,
    pub supporting_sources: Vec<TopicSupportingSource>,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecommendTopicsInput {
    pub session_key: Option<String>,
    pub project_id: Option<String>,
    pub domain: Option<String>,
    pub keywords: String,
    pub purpose: Option<String>,
    pub experience_level: Option<String>,
    pub available_data: Option<String>,
    pub available_hardware: Option<String>,
    pub duration_days: Option<i64>,
    pub intended_output: Option<String>,
    /// Optional real papers fetched by the frontend / Discover session to ground suggestions.
    #[serde(default)]
    pub fetched_sources: Vec<TopicSupportingSource>,
    #[serde(default)]
    pub result_count: Option<usize>,
    #[serde(default)]
    pub interests: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecommendTopicsResponse {
    /// Native proposal metadata.
    pub mode: String,
    pub message: String,
    pub suggested_keywords: Vec<String>,
    pub verified_source_count: usize,
    pub candidates: Vec<TopicCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveTopicCandidateInput {
    pub id: Option<String>,
    pub project_id: Option<String>,
    pub session_key: Option<String>,
    pub title: String,
    pub research_question: Option<String>,
    pub problem_statement: Option<String>,
    pub proposed_solution: Option<String>,
    pub gap_note: Option<String>,
    pub difficulty: Option<String>,
    pub estimated_days: Option<i64>,
    pub required_data: Option<String>,
    pub hardware_needs: Option<String>,
    pub limitations: Option<String>,
    #[serde(default)]
    pub supporting_sources: Vec<TopicSupportingSource>,
    pub status: Option<String>,
}

// -----------------------------------------------------------------------------
// Structured Per-Project Evidence Records
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectEvidenceRecord {
    pub id: String,
    pub project_id: String,
    pub paper_id: String,
    pub paper_title: Option<String>,
    pub evidence_type: String,
    pub page_number: Option<i32>,
    pub section_label: Option<String>,
    pub quoted_text: String,
    pub interpretation: Option<String>,
    pub tags: Vec<String>,
    pub source_version: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateEvidenceInput {
    pub project_id: String,
    pub paper_id: String,
    pub evidence_type: Option<String>,
    pub page_number: Option<i32>,
    pub section_label: Option<String>,
    pub quoted_text: String,
    pub interpretation: Option<String>,
    pub tags: Option<Vec<String>>,
    pub source_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateEvidenceInput {
    pub id: String,
    pub evidence_type: Option<String>,
    pub page_number: Option<i32>,
    pub section_label: Option<String>,
    pub quoted_text: String,
    pub interpretation: Option<String>,
    pub tags: Option<Vec<String>>,
    pub source_version: Option<String>,
}

// -----------------------------------------------------------------------------
// Study & Experiment Log
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectExperimentRecord {
    pub id: String,
    pub project_id: String,
    pub task_id: Option<String>,
    pub title: String,
    pub protocol_summary: String,
    pub dataset_name: Option<String>,
    pub parameters_json: String,
    pub metrics_json: String,
    pub notes: Option<String>,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpsertExperimentInput {
    pub id: Option<String>,
    pub project_id: String,
    pub task_id: Option<String>,
    pub title: String,
    pub protocol_summary: Option<String>,
    pub dataset_name: Option<String>,
    pub parameters_json: Option<String>,
    pub metrics_json: Option<String>,
    pub notes: Option<String>,
    pub status: Option<String>,
}

// -----------------------------------------------------------------------------
// Manual Editorial Submission Tracker
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectSubmission {
    pub id: String,
    pub project_id: String,
    pub venue_id: Option<String>,
    pub venue_name: String,
    pub reference_code: Option<String>,
    pub submitted_at: Option<String>,
    pub status: String,
    pub decision_evidence: Option<String>,
    pub manuscript_version: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateSubmissionInput {
    pub project_id: String,
    pub venue_id: Option<String>,
    pub venue_name: String,
    pub reference_code: Option<String>,
    pub submitted_at: Option<String>,
    pub status: Option<String>,
    pub decision_evidence: Option<String>,
    pub manuscript_version: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateSubmissionInput {
    pub id: String,
    pub venue_id: Option<String>,
    pub venue_name: String,
    pub reference_code: Option<String>,
    pub submitted_at: Option<String>,
    pub status: String,
    pub decision_evidence: Option<String>,
    pub manuscript_version: Option<String>,
    pub notes: Option<String>,
}

// -----------------------------------------------------------------------------
// Complete Project Export Bundle
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectBundleManifest {
    pub bundle_version: String,
    pub exported_at: String,
    pub project_id: String,
    pub project_title: String,
    pub files: Vec<String>,
    pub counts: ProjectBundleCounts,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectBundleCounts {
    pub tasks: usize,
    pub milestones: usize,
    pub linked_papers: usize,
    pub evidence_records: usize,
    pub experiments: usize,
    pub submissions: usize,
    pub activity_events: usize,
    pub has_cpm_schedule: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectBundleExportResult {
    pub output_path: String,
    pub bytes_written: u64,
    pub manifest: ProjectBundleManifest,
}
