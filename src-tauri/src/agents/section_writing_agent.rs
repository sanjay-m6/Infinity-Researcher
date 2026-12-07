//! Step 3: `SectionWritingAgent` — multimodal synthesis of Abstract, Methodology, Experiments,
//! Conclusion, and Appendix into `raw_draft_paper.tex`.

use std::path::Path;

use tokio_util::sync::CancellationToken;

use crate::agents::literature_agent::sanitize_cleveref_typo;
use crate::agents::{emit_log, AgentError, EventTx};
use crate::domain::paper_orchestra::{CitationMapEntry, FigureInfo, Outline, RunConfig};
use crate::prompts::section_writing::build_section_writing_prompts;
use crate::services::llm::{ImageInput, LlmClient};
use crate::services::parsers::parse_latex_results;

/// Runs `SectionWritingAgent` producing `raw_draft_paper.tex`.
#[allow(clippy::too_many_arguments)]
pub async fn run_section_writing_agent(
    llm: &dyn LlmClient,
    config: &RunConfig,
    outline_v1: &Outline,
    updated_template_tex: &str,
    idea_md: &str,
    experimental_log_md: &str,
    citation_map: &[CitationMapEntry],
    figures_info: &[FigureInfo],
    guidelines_md: &str,
    events: &EventTx,
    cancel: &CancellationToken,
) -> Result<String, AgentError> {
    if cancel.is_cancelled() {
        return Err(AgentError::Cancelled);
    }

    let out_dir = Path::new(&config.output_dir);
    let latex_dir = out_dir.join("latex_writeup");
    let figures_dir = latex_dir.join("figures");
    tokio::fs::create_dir_all(&figures_dir).await?;

    let mut figure_images = Vec::new();
    for fig in figures_info {
        let p = figures_dir.join(&fig.name);
        let is_raster = p.extension().and_then(|e| e.to_str()).is_some_and(|e| {
            matches!(
                e.to_ascii_lowercase().as_str(),
                "png" | "jpg" | "jpeg" | "webp"
            )
        });
        if p.is_file() && is_raster {
            if let Ok(img) = ImageInput::from_path(&p).await {
                figure_images.push(img);
            }
        }
    }

    emit_log(
        events,
        &config.run_id,
        "section_writing",
        "info",
        format!(
            "Synthesizing complete draft with `{}` ({} attached raster figures, {} verified citations)",
            config.writer_model_name,
            figure_images.len(),
            citation_map.len()
        ),
    );

    let outline_json = serde_json::to_string_pretty(outline_v1)?;
    let cmap_json = serde_json::to_string_pretty(citation_map)?;
    let figs_json = serde_json::to_string_pretty(figures_info)?;

    let (sys, user) = build_section_writing_prompts(
        &outline_json,
        updated_template_tex,
        idea_md,
        experimental_log_md,
        &cmap_json,
        &figs_json,
        guidelines_md,
    );

    let raw_response = if figure_images.is_empty() {
        llm.generate_text(&config.writer_model_name, Some(&sys), &user, 0.7, cancel)
            .await?
    } else {
        llm.generate_with_images(
            &config.writer_model_name,
            Some(&sys),
            &user,
            &figure_images,
            0.7,
            cancel,
        )
        .await?
    };

    let raw_draft_tex = sanitize_cleveref_typo(&parse_latex_results(&raw_response));
    tokio::fs::write(
        out_dir.join("raw_draft_paper.tex"),
        raw_draft_tex.as_bytes(),
    )
    .await?;
    tokio::fs::write(
        latex_dir.join("raw_draft_paper.tex"),
        raw_draft_tex.as_bytes(),
    )
    .await?;

    emit_log(
        events,
        &config.run_id,
        "section_writing",
        "info",
        format!("Wrote raw_draft_paper.tex ({} bytes)", raw_draft_tex.len()),
    );

    Ok(raw_draft_tex)
}
