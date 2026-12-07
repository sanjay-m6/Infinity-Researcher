//! Step 1: `OutlineAgent` — produces `outline.json` enforcing plotting constraints,
//! Intro vs. Related Work separation, paired subsections, and exhaustive citation hints.

use std::path::Path;

use tokio_util::sync::CancellationToken;

use crate::agents::{emit_log, AgentError, EventTx};
use crate::domain::paper_orchestra::{Outline, RunConfig};
use crate::prompts::outline::build_outline_prompts;
use crate::services::llm::LlmClient;
use crate::services::parsers::parse_json_typed;

/// Runs `OutlineAgent` to produce and persist `outline.json`.
pub async fn run_outline_agent(
    llm: &dyn LlmClient,
    config: &RunConfig,
    idea_md: &str,
    experimental_log_md: &str,
    template_tex: &str,
    guidelines_md: &str,
    events: &EventTx,
    cancel: &CancellationToken,
) -> Result<Outline, AgentError> {
    if cancel.is_cancelled() {
        return Err(AgentError::Cancelled);
    }

    emit_log(
        events,
        &config.run_id,
        "outline",
        "info",
        format!(
            "Planning paper architecture, visualization plan & search strategy with `{}`",
            config.writer_model_name
        ),
    );

    let (sys, user) = build_outline_prompts(
        idea_md,
        experimental_log_md,
        template_tex,
        guidelines_md,
        &config.research_cutoff,
    );

    let raw = llm
        .generate_text(&config.writer_model_name, Some(&sys), &user, 0.3, cancel)
        .await?;

    let mut outline: Outline = parse_json_typed(&raw)?;
    for item in &mut outline.plotting_plan {
        item.sanitize_figure_id();
    }

    // Warn cleanly if any section contains an orphaned single subsection
    for sec in &outline.section_plan {
        if sec.subsections.len() == 1
            && !sec.section_title.eq_ignore_ascii_case("abstract")
            && !sec.section_title.eq_ignore_ascii_case("conclusion")
        {
            emit_log(
                events,
                &config.run_id,
                "outline",
                "warn",
                format!(
                    "Section `{}` contains a single subsection (`{}`); writer will normalize section structure.",
                    sec.section_title, sec.subsections[0].subsection_title
                ),
            );
        }
    }

    let out_path = Path::new(&config.output_dir).join("outline.json");
    let json_pretty = serde_json::to_string_pretty(&outline)?;
    tokio::fs::write(&out_path, json_pretty.as_bytes()).await?;

    emit_log(
        events,
        &config.run_id,
        "outline",
        "info",
        format!(
            "Generated outline.json ({} planned visuals, {} Related Work clusters, {} main sections)",
            outline.plotting_plan.len(),
            outline.intro_related_work_plan.related_work_strategy.subsections.len(),
            outline.section_plan.len()
        ),
    );

    Ok(outline)
}
