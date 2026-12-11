use serde::{Deserialize, Serialize};

/// Engine routing mode for PDF OCR processing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OcrEngineMode {
    /// Prefer zero-setup offline OS / Tesseract OCR, upgrading sparse/math pages via privacy-guarded AI Vision.
    #[default]
    HybridAuto,
    /// Strictly offline OS / local CLI OCR only; never sends page images to external APIs.
    OfflineOnly,
    /// Route scanned pages directly through configured multimodal Vision AI provider.
    VisionAi,
}

impl OcrEngineMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            OcrEngineMode::HybridAuto => "hybrid_auto",
            OcrEngineMode::OfflineOnly => "offline_only",
            OcrEngineMode::VisionAi => "vision_ai",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "offline_only" | "offline" => OcrEngineMode::OfflineOnly,
            "vision_ai" | "vision" | "ai_vision" => OcrEngineMode::VisionAi,
            _ => OcrEngineMode::HybridAuto,
        }
    }
}

/// Global user configuration for PDF OCR persisted in `app_settings`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct OcrSettings {
    pub enabled: bool,
    pub auto_on_scanned: bool,
    pub engine_mode: String,
    pub language: String,
    pub max_pages: u32,
    pub render_dpi: u32,
    pub tesseract_path: Option<String>,
}

impl Default for OcrSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            auto_on_scanned: true,
            engine_mode: "hybrid_auto".to_string(),
            language: "en-US".to_string(),
            max_pages: 30,
            render_dpi: 200,
            tesseract_path: None,
        }
    }
}

/// Normalized [0..1] bounding box relative to rendered page dimensions.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OcrBoundingBox {
    pub left: f32,
    pub top: f32,
    pub width: f32,
    pub height: f32,
}

/// Recognized text line with normalized page coordinates for selectable viewer overlays.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OcrTextLine {
    pub text: String,
    pub bbox: OcrBoundingBox,
    pub confidence: Option<f32>,
}

/// Per-page OCR extraction output persisted into SQLite and streamed to callers.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct OcrPageResult {
    pub page_number: i64,
    pub text: String,
    pub word_count: i64,
    pub char_count: i64,
    pub confidence: Option<f64>,
    pub ocr_engine: String,
    pub language_tag: String,
    pub lines: Vec<OcrTextLine>,
    pub image_width: Option<i32>,
    pub image_height: Option<i32>,
    pub from_cache: bool,
}

/// Runtime OCR & PDF rasterization capability diagnostics for the current host.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct OcrCapabilities {
    pub os: String,
    pub winrt_ocr_available: bool,
    pub winrt_languages: Vec<String>,
    pub macos_vision_available: bool,
    pub tesseract_available: bool,
    pub tesseract_path: Option<String>,
    pub tesseract_languages: Vec<String>,
    pub pdfium_available: bool,
    pub pdftoppm_available: bool,
    pub pymupdf_available: bool,
    pub webview_canvas_bridge_ready: bool,
    pub vision_ai_ready: bool,
    pub vision_ai_provider: Option<String>,
}

/// Tracked status of an OCR job across the application.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct OcrJobSummary {
    pub id: String,
    pub paper_id: Option<String>,
    pub file_hash: Option<String>,
    pub file_path: String,
    pub file_name: String,
    pub status: String,
    pub engine_mode: String,
    pub engine_used: Option<String>,
    pub language_tag: String,
    pub total_pages: i64,
    pub completed_pages: i64,
    pub failed_pages: i64,
    pub avg_confidence: Option<f64>,
    pub error_message: Option<String>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Consolidated document-level OCR response combining native digital pages and OCR-recovered pages.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct OcrDocumentResult {
    pub job_id: String,
    pub paper_id: Option<String>,
    pub file_hash: String,
    pub file_path: String,
    pub total_pages: i64,
    pub native_pages_count: i64,
    pub ocr_pages_count: i64,
    pub cached_pages_count: i64,
    pub failed_pages_count: i64,
    pub engine_used: String,
    pub avg_confidence: Option<f64>,
    pub full_text: String,
    pub pages: Vec<OcrPageResult>,
    pub rag_chunks_indexed: usize,
    pub warnings: Vec<String>,
    pub cancelled: bool,
}

/// Rasterized page payload submitted by the frontend `pdfjs-dist` canvas bridge or EmbeddedPdfViewer.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OcrRenderedPageInput {
    pub page_number: i64,
    pub image_base64: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
    #[serde(default)]
    pub lines: Vec<OcrTextLine>,
}

/// Event payload emitted when the Rust backend asks the WebView `GlobalOcrHost` to rasterize PDF pages.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OcrRenderRequestEvent {
    pub request_id: String,
    pub job_id: String,
    pub file_path: String,
    pub page_numbers: Vec<i64>,
    pub dpi: u32,
}

/// Real-time progress event emitted on `ocr:job_started`, `ocr:job_progress`, etc.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OcrProgressEvent {
    pub job_id: String,
    pub paper_id: Option<String>,
    pub file_name: String,
    pub status: String,
    pub current_page: i64,
    pub total_pages: i64,
    pub completed_pages: i64,
    pub engine_used: Option<String>,
    pub confidence: Option<f64>,
    pub message: Option<String>,
}

/// Candidate library paper needing OCR processing.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaperOcrCandidate {
    pub paper_id: String,
    pub title: String,
    pub local_pdf_path: String,
    pub content_hash: Option<String>,
    pub page_count: i64,
    pub rag_chunks_count: i64,
    pub cached_ocr_pages: i64,
}

/// Summary returned after a batch Library OCR scan.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct BatchOcrSummary {
    pub total_targeted: usize,
    pub succeeded: usize,
    pub skipped_already_indexed: usize,
    pub failed: usize,
    pub total_pages_ocrd: i64,
    pub results: Vec<OcrDocumentResult>,
    pub warnings: Vec<String>,
}
