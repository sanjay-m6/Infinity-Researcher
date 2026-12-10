use crate::domain::paper::Paper;
use serde::{Deserialize, Serialize};

/// Generic input payload for manual local PDF import with Open Access confirmation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalOaPdfImportInput {
    pub file_path: String,
    pub title: String,
    pub authors: Vec<String>,
    pub publication_year: Option<i32>,
    pub venue: Option<String>,
    pub canonical_doi: Option<String>,
    pub source_name: Option<String>,
    pub source_page_url: Option<String>,
    pub license_name: Option<String>,
    pub license_url: Option<String>,
    pub user_confirmed_oa: bool,
    pub user_notes: Option<String>,
    pub target_collection_id: Option<String>,
    pub copy_to_library: Option<bool>,
    pub abstract_text: Option<String>,
}

/// Result returned following a successful or duplicate PDF import.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportPdfResult {
    pub paper: Paper,
    pub is_duplicate: bool,
    pub duplicate_paper_id: Option<String>,
    pub file_size_bytes: u64,
    pub content_hash: String,
    pub storage_path: String,
}
