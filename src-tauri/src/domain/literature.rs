use serde::{Deserialize, Serialize};

use crate::domain::Paper;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiteratureExtractedAsset {
    pub id: String,
    pub paper_id: String,
    pub asset_type: String, // "figure" | "table" | "equation"
    pub label: Option<String>,
    pub title: String,
    pub caption: String,
    pub page_number: i32,
    pub image_path: Option<String>,
    pub table_data: Option<Vec<Vec<String>>>,
    pub snippet_text: Option<String>,
    pub surrounding_context: Option<String>,
    pub ai_explanation: Option<String>,
    #[serde(default)]
    pub ai_takeaways: Vec<String>,
    pub ai_model: Option<String>,
    pub extraction_method: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiteratureMatrixRow {
    pub objective: String,
    pub objective_page: Option<i32>,
    pub methodology: String,
    pub methodology_page: Option<i32>,
    pub dataset_or_scope: String,
    pub dataset_page: Option<i32>,
    pub metrics: String,
    pub metrics_page: Option<i32>,
    pub limitations: String,
    pub limitations_page: Option<i32>,
    pub verbatim_evidence: String,
    pub evidence_page: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiteratureExtractedNote {
    pub id: String,
    pub paper_id: String,
    pub quote: String,
    pub note_type: String, // "Methodology" | "Result" | "Assumption" | "Contribution" | "Limitation"
    pub explanation: String,
    pub page_number: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiteraturePaperExplanation {
    pub paper_id: String,
    pub audience_level: String, // "beginner" | "researcher" | "expert"
    pub simple_summary: String,
    pub problem_statement: String,
    pub methodology_explained: String,
    pub findings_explained: String,
    pub limitations_explained: String,
    pub real_world_takeaway: String,
    pub matrix_row: Option<LiteratureMatrixRow>,
    #[serde(default)]
    pub notes: Vec<LiteratureExtractedNote>,
    pub model_id: Option<String>,
    pub updated_at: String,
    #[serde(default)]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiteratureAssetExtractionReport {
    pub paper_id: String,
    pub page_count: i32,
    pub is_encrypted: bool,
    pub ocr_required: bool,
    pub extraction_method: String,
    pub indexed_chunks: usize,
    pub figure_count: usize,
    pub table_count: usize,
    pub equation_count: usize,
    #[serde(default)]
    pub assets: Vec<LiteratureExtractedAsset>,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiteratureIngestPdfResult {
    pub paper: Paper,
    pub extraction: LiteratureAssetExtractionReport,
    pub already_existed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiteratureResearchGap {
    pub id: String,
    pub gap_title: String,
    pub rationale: String,
    pub frequency_label: String,
    #[serde(default)]
    pub supporting_papers: Vec<String>,
    #[serde(default)]
    pub page_citations: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiteratureGapSynthesisResult {
    pub topic: String,
    #[serde(default)]
    pub gaps: Vec<LiteratureResearchGap>,
    pub model_id: String,
    pub is_grounded: bool,
    #[serde(default)]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiteratureDraftSectionResult {
    pub section_name: String,
    pub draft_markdown: String,
    #[serde(default)]
    pub cited_paper_ids: Vec<String>,
    pub model_id: String,
    pub is_grounded: bool,
    #[serde(default)]
    pub warning: Option<String>,
}
