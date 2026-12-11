use serde::{Deserialize, Serialize};
use std::collections::HashMap;

fn default_col_type() -> String {
    "text".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatrixColumnConfig {
    pub key: String,
    pub label: String,
    #[serde(alias = "type", default = "default_col_type")]
    pub col_type: String,
    #[serde(default)]
    pub required: bool,
    pub width: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatrixWorkspace {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub columns_json: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatrixExtraction {
    pub id: String,
    pub workspace_id: String,
    pub paper_id: String,
    pub field_key: String,
    pub extracted_value: String,
    pub confidence: f64,
    pub page_number: Option<i64>,
    pub char_offset_start: Option<i64>,
    pub char_offset_end: Option<i64>,
    pub source_passage: Option<String>,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvidenceSource {
    pub paper_id: String,
    pub paper_title: String,
    pub page_number: Option<i64>,
    pub passage: String,
    pub confidence: f64,
    pub char_offset_start: Option<i64>,
    pub char_offset_end: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvidenceCopilotSession {
    pub id: String,
    pub title: String,
    pub target_scope: String,
    pub target_paper_id: Option<String>,
    pub workspace_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvidenceCopilotMessage {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub evidence_sources_json: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatrixRow {
    pub paper_id: String,
    pub paper_title: String,
    pub authors: Vec<String>,
    pub year: Option<i64>,
    pub venue: Option<String>,
    pub doi: Option<String>,
    pub pdf_path: Option<String>,
    pub added_at: String,
    pub extractions: HashMap<String, MatrixExtraction>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatrixWorkspaceDetail {
    pub workspace: MatrixWorkspace,
    pub columns: Vec<MatrixColumnConfig>,
    pub rows: Vec<MatrixRow>,
    pub total_papers: i64,
    pub total_extractions: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiMatrixExtractionReport {
    pub workspace_id: String,
    pub paper_id: String,
    pub extractions: Vec<MatrixExtraction>,
    pub model_id: Option<String>,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatrixTechnicalEntry {
    pub paper_id: String,
    pub paper_title: String,
    pub core_architecture: String,
    pub objective_or_loss: String,
    pub datasets_and_scale: String,
    pub primary_metrics: String,
    pub compute_or_complexity: String,
    pub key_limitation: String,
    pub page_refs: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TechnicalBenchmarkRow {
    pub paper_id: String,
    pub paper_title: String,
    pub metric_name: String,
    pub metric_value: String,
    pub dataset: String,
    pub baseline_comparison: String,
    pub page_number: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TechnicalTradeoffItem {
    pub aspect: String,
    pub comparison_summary: String,
    pub winning_approach: String,
    pub cited_paper_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatrixTechnicalSynthesis {
    pub id: String,
    pub workspace_id: String,
    pub paper_ids: Vec<String>,
    pub focus_topic: Option<String>,
    pub executive_summary: String,
    pub architecture_matrix: Vec<MatrixTechnicalEntry>,
    pub benchmark_rows: Vec<TechnicalBenchmarkRow>,
    pub tradeoffs: Vec<TechnicalTradeoffItem>,
    pub consensus_points: Vec<String>,
    pub divergence_points: Vec<String>,
    pub model_id: Option<String>,
    pub is_ai_generated: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatrixResearchProposal {
    pub id: String,
    pub workspace_id: String,
    pub title: String,
    pub focus_angle: Option<String>,
    pub target_venue: Option<String>,
    pub problem_statement: String,
    pub hypothesis: String,
    pub proposed_methodology: String,
    pub baseline_plan: Vec<String>,
    pub evaluation_metrics: Vec<String>,
    pub expected_outcomes: String,
    pub risks_and_novelty_caveats: String,
    pub source_gap_summary: String,
    pub cited_paper_ids: Vec<String>,
    pub proposal_markdown: String,
    pub status: String,
    pub model_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}
