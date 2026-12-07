//! Multi-agent implementations for Upstream Research, Outline Planning,
//! Hybrid Literature Discovery & Verification, PaperBanana Plotting,
//! Section Writing, and Closed-Loop Content/Format Refinement.

pub mod content_refinement_agent;
pub mod literature_agent;
pub mod outline_agent;
pub mod plotting_agent;
pub mod section_writing_agent;
pub mod upstream_research;

use chrono::Utc;
use thiserror::Error;
use tokio::sync::mpsc::UnboundedSender;

use crate::autoraters::AutoraterError;
use crate::domain::paper_orchestra::{PipelineEvent, PipelineStageStatus};
use crate::services::{
    latex::LatexError, llm::LlmError, parsers::ParserError, pdf_render::PdfRenderError,
    plot_sandbox::PlotSandboxError, scholar::ScholarError,
};

/// Shared event emitter handle passed down to every PaperOrchestra agent.
pub type EventTx = Option<UnboundedSender<PipelineEvent>>;

/// Emits a structured live log message if an event listener is attached.
pub fn emit_log(tx: &EventTx, run_id: &str, stage: &str, level: &str, message: impl Into<String>) {
    if let Some(sender) = tx {
        let _ = sender.send(PipelineEvent::Log {
            run_id: run_id.to_string(),
            stage: stage.to_string(),
            level: level.to_string(),
            message: message.into(),
            timestamp: Utc::now().to_rfc3339(),
        });
    }
}

/// Emits a structured pipeline stage status update.
pub fn emit_step(
    tx: &EventTx,
    run_id: &str,
    stage: &str,
    status: PipelineStageStatus,
    detail: Option<String>,
) {
    if let Some(sender) = tx {
        let _ = sender.send(PipelineEvent::Step {
            run_id: run_id.to_string(),
            stage: stage.to_string(),
            status,
            detail,
            timestamp: Utc::now().to_rfc3339(),
        });
    }
}

/// Errors propagated from PaperOrchestra agents to the pipeline orchestrator.
#[derive(Debug, Error)]
pub enum AgentError {
    #[error("Agent execution cancelled by user")]
    Cancelled,
    #[error("Missing required input file: {0}")]
    MissingInput(String),
    #[error("Invalid agent state or configuration: {0}")]
    InvalidState(String),
    #[error("LLM invocation failed: {0}")]
    Llm(#[from] LlmError),
    #[error("Response parser failed: {0}")]
    Parser(#[from] ParserError),
    #[error("Semantic Scholar verification failed: {0}")]
    Scholar(#[from] ScholarError),
    #[error("LaTeX compilation error: {0}")]
    Latex(#[from] LatexError),
    #[error("PDF processing error: {0}")]
    Pdf(#[from] PdfRenderError),
    #[error("Python plotting sandbox error: {0}")]
    PlotSandbox(#[from] PlotSandboxError),
    #[error("Autorater evaluation error: {0}")]
    Autorater(#[from] AutoraterError),
    #[error("JSON serialization error: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("Filesystem I/O error: {0}")]
    Io(#[from] std::io::Error),
}
