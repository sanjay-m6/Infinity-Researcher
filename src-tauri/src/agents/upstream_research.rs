//! Pluggable Upstream "Infinity Research" agent generating hypotheses, executing Python
//! simulations in an isolated sandbox, and emitting `idea.md` + `experimental_log.md`.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Deserialize;
use tokio_util::sync::CancellationToken;

use crate::agents::{emit_log, AgentError, EventTx};
use crate::domain::paper_orchestra::{
    UploadedFigureInput, UpstreamExperimentScript, UpstreamResearchRequest, UpstreamResearchResult,
};
use crate::prompts::upstream_research::{
    build_upstream_hypothesis_prompt, build_upstream_synthesis_prompt,
};
use crate::services::llm::LlmClient;
use crate::services::parsers::parse_json_typed;
use crate::services::plot_sandbox;

#[derive(Debug, Deserialize)]
struct HypothesisStepOutput {
    hypothesis: String,
    #[serde(default)]
    python_code: String,
}

#[derive(Debug, Deserialize)]
struct SynthesizedDocuments {
    idea_markdown: String,
    experimental_log_markdown: String,
}

/// Extension point allowing callers to plug in custom autonomous scientific discovery backends
/// feeding PaperOrchestra (`idea.md`, `experimental_log.md`, and raw figures).
#[async_trait]
pub trait UpstreamResearcher: Send + Sync {
    async fn run_research(
        &self,
        req: &UpstreamResearchRequest,
        cancel: &CancellationToken,
    ) -> Result<UpstreamResearchResult, AgentError>;
}

/// Built-in iterative LLM + Python sandbox researcher producing empirical experiment logs.
pub struct DefaultUpstreamResearcher {
    llm: Arc<dyn LlmClient>,
    python_executable: Option<String>,
    events: EventTx,
}

impl DefaultUpstreamResearcher {
    /// Creates a researcher backed by `llm` and an optional host Python binary override.
    #[must_use]
    pub fn new(
        llm: Arc<dyn LlmClient>,
        python_executable: Option<String>,
        events: EventTx,
    ) -> Self {
        Self {
            llm,
            python_executable,
            events,
        }
    }
}

#[async_trait]
impl UpstreamResearcher for DefaultUpstreamResearcher {
    async fn run_research(
        &self,
        req: &UpstreamResearchRequest,
        cancel: &CancellationToken,
    ) -> Result<UpstreamResearchResult, AgentError> {
        let iterations = req.max_iterations.clamp(1, 5);
        let mut scripts = Vec::with_capacity(iterations);
        let mut collected_figures = Vec::new();
        let mut history_summary = String::from("No previous iterations run yet.");

        for iter in 1..=iterations {
            if cancel.is_cancelled() {
                return Err(AgentError::Cancelled);
            }
            emit_log(
                &self.events,
                "upstream",
                "upstream_research",
                "info",
                format!(
                    "Generating hypothesis & experiment script (iteration {iter}/{iterations})"
                ),
            );

            let (sys, user) = build_upstream_hypothesis_prompt(
                &req.topic,
                &req.seed_context,
                iter,
                &history_summary,
            );
            let raw = self
                .llm
                .generate_text(&req.model_name, Some(&sys), &user, 0.4, cancel)
                .await?;
            let step: HypothesisStepOutput = parse_json_typed(&raw)?;

            let mut stdout = String::new();
            let mut stderr = String::new();
            let mut success = false;

            if req.run_experiments && !step.python_code.trim().is_empty() {
                emit_log(
                    &self.events,
                    "upstream",
                    "upstream_research",
                    "info",
                    format!("Executing iteration {iter} Python experiment in isolated sandbox"),
                );
                match plot_sandbox::run_experiment_script(
                    &step.python_code,
                    self.python_executable.as_deref(),
                    Duration::from_secs(30),
                    cancel,
                )
                .await
                {
                    Ok(exec) => {
                        success = exec.success;
                        stdout = exec.stdout;
                        stderr = exec.stderr;
                        for (fname, bytes) in exec.generated_images {
                            collected_figures.push(UploadedFigureInput {
                                filename: format!("upstream_iter{iter}_{fname}"),
                                caption: format!(
                                    "Generated during upstream iteration {iter}: {}",
                                    step.hypothesis
                                ),
                                source_path: None,
                                base64_data: Some(STANDARD.encode(bytes)),
                            });
                        }
                    }
                    Err(e) => {
                        stderr = e.to_string();
                    }
                }
            }

            history_summary = format!(
                "{history_summary}\n\n--- Iteration {iter} ---\nHypothesis: {}\nSuccess: {success}\nSTDOUT:\n{}\nSTDERR:\n{}",
                step.hypothesis, stdout, stderr
            );

            scripts.push(UpstreamExperimentScript {
                iteration: iter,
                hypothesis: step.hypothesis,
                python_code: step.python_code,
                stdout,
                stderr,
                success,
            });
        }

        let logs_json = serde_json::to_string_pretty(&scripts)?;
        let (syn_sys, syn_user) =
            build_upstream_synthesis_prompt(&req.topic, &req.seed_context, &logs_json);
        let raw_syn = self
            .llm
            .generate_text(&req.model_name, Some(&syn_sys), &syn_user, 0.2, cancel)
            .await?;
        let docs: SynthesizedDocuments = parse_json_typed(&raw_syn)?;

        if let Some(dir) = &req.output_dir {
            tokio::fs::create_dir_all(dir).await?;
            tokio::fs::write(dir.join("idea_sparse.md"), docs.idea_markdown.as_bytes()).await?;
            tokio::fs::write(dir.join("idea.md"), docs.idea_markdown.as_bytes()).await?;
            tokio::fs::write(
                dir.join("experimental_log.md"),
                docs.experimental_log_markdown.as_bytes(),
            )
            .await?;
            let figs_dir = dir.join("figures");
            tokio::fs::create_dir_all(&figs_dir).await?;
            for fig in &mut collected_figures {
                if let Some(b64) = &fig.base64_data {
                    if let Ok(bytes) = STANDARD.decode(b64) {
                        let out_path = figs_dir.join(&fig.filename);
                        tokio::fs::write(&out_path, bytes).await?;
                        fig.source_path = Some(out_path);
                    }
                }
            }
        }

        Ok(UpstreamResearchResult {
            idea_markdown: docs.idea_markdown,
            experimental_log_markdown: docs.experimental_log_markdown,
            scripts,
            generated_figures: collected_figures,
            raw_materials_dir: req.output_dir.clone(),
        })
    }
}
