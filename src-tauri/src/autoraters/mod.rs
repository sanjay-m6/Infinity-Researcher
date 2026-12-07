//! Automated evaluation suite (`AgentReview`, `CitationF1`, `LitReviewQuality`, `SideBySide`).

pub mod agent_review;
pub mod citation_f1;
pub mod lit_review_quality;
pub mod sxs_evaluator;

use thiserror::Error;

use crate::services::{
    llm::LlmError, parsers::ParserError, pdf_render::PdfRenderError, scholar::ScholarError,
};

/// Unified error type across automated paper evaluators.
#[derive(Debug, Error)]
pub enum AutoraterError {
    #[error("Autorater operation cancelled")]
    Cancelled,
    #[error("Missing file: {0}")]
    MissingFile(String),
    #[error("LLM error during evaluation: {0}")]
    Llm(#[from] LlmError),
    #[error("Parser error during evaluation: {0}")]
    Parser(#[from] ParserError),
    #[error("PDF processing error during evaluation: {0}")]
    Pdf(#[from] PdfRenderError),
    #[error("Semantic Scholar error during evaluation: {0}")]
    Scholar(#[from] ScholarError),
    #[error("I/O error during evaluation: {0}")]
    Io(#[from] std::io::Error),
    #[error("Evaluation failed: {0}")]
    EvaluationFailed(String),
}
