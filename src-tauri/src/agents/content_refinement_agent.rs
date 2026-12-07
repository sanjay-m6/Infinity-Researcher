//! Step 4: `ContentRefinementAgent` — dual-loop closed-loop AgentReview content refinement
//! (`V0..Vn`) and visual 2×2 grid formatting refinement.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use tokio_util::sync::CancellationToken;

use crate::agents::literature_agent::sanitize_cleveref_typo;
use crate::agents::{emit_log, AgentError, EventTx};
use crate::autoraters::agent_review::AgentReviewer;
use crate::domain::paper_orchestra::{
    AgentPlan, AgentReviewResult, CitationMapEntry, ContentWorklogEntry, FormatOutcome,
    FormatWorklogEntry, FormattingReview, OrchestratorSettings, PipelineEvent, RefinementOutcome,
    ReviewScores, RunConfig,
};
use crate::prompts::content_refinement::build_content_refinement_prompts;
use crate::prompts::format_review::{build_format_fixer_prompts, build_format_reviewer_prompt};
use crate::services::latex::compile_latex;
use crate::services::llm::{ImageInput, LlmClient};
use crate::services::parsers::{parse_json_latex_response, parse_json_typed, parse_latex_results};
use crate::services::pdf_render::{pdf_to_grid_images, PdfRenderError};

/// Pure state transition outcome evaluating `(old_review, new_review)` across Overall + 7 sub-axes.
#[derive(Debug, Clone)]
pub struct RefinementTransition {
    pub deltas: BTreeMap<String, i32>,
    pub total_gain: i32,
    pub total_drop: i32,
    pub outcome: RefinementOutcome,
    pub accepted: bool,
    pub should_break: bool,
}

/// Evaluates whether a candidate content refinement draft is accepted, rejected, or terminates early.
#[must_use]
pub fn evaluate_refinement_transition(
    old_review: &AgentReviewResult,
    new_review: &AgentReviewResult,
) -> RefinementTransition {
    let mut deltas = BTreeMap::new();
    let mut total_gain = 0i32;
    let mut total_drop = 0i32;

    let old_axes = old_review.sub_axes();
    let new_axes = new_review.sub_axes();
    for ((axis, old_v), (_, new_v)) in old_axes.iter().zip(new_axes.iter()) {
        let diff = *new_v - *old_v;
        deltas.insert((*axis).to_string(), diff);
        if diff > 0 {
            total_gain += diff;
        } else if diff < 0 {
            total_drop += -diff;
        }
    }
    deltas.insert(
        "Overall".to_string(),
        new_review.overall - old_review.overall,
    );

    let (outcome, accepted, should_break) = if new_review.overall > old_review.overall {
        (RefinementOutcome::AcceptedScoreIncrease, true, false)
    } else if new_review.overall < old_review.overall {
        (RefinementOutcome::RejectedScoreDecrease, false, true)
    } else if total_drop > total_gain {
        (RefinementOutcome::RejectedDegradation, false, true)
    } else {
        (RefinementOutcome::AcceptedNeutralImprovement, true, false)
    };

    RefinementTransition {
        deltas,
        total_gain,
        total_drop,
        outcome,
        accepted,
        should_break,
    }
}

/// Final artifacts returned by `ContentRefinementAgent`.
#[derive(Debug, Clone)]
pub struct RefinementOutputs {
    pub final_tex_path: PathBuf,
    pub final_pdf_path: PathBuf,
    pub review_v0: AgentReviewResult,
    pub v0_grid_images: Vec<PathBuf>,
    pub content_worklog: Vec<ContentWorklogEntry>,
    pub format_worklog: Vec<FormatWorklogEntry>,
}

/// Executes Step 4 dual-loop refinement: V0 baseline -> content loop -> formatting loop -> final artifacts.
#[allow(clippy::too_many_arguments)]
pub async fn run_content_refinement_agent(
    llm: &dyn LlmClient,
    config: &RunConfig,
    settings: &OrchestratorSettings,
    raw_draft_tex: &str,
    experimental_log_md: &str,
    citation_map: &[CitationMapEntry],
    guidelines_md: &str,
    events: &EventTx,
    cancel: &CancellationToken,
) -> Result<RefinementOutputs, AgentError> {
    if cancel.is_cancelled() {
        return Err(AgentError::Cancelled);
    }

    let out_dir = Path::new(&config.output_dir);
    let latex_dir = out_dir.join("latex_writeup");
    let peer_reviews_dir = out_dir.join("peer_reviews");
    let snapshots_dir = out_dir.join("snapshots");
    tokio::fs::create_dir_all(&latex_dir).await?;
    tokio::fs::create_dir_all(&peer_reviews_dir).await?;
    tokio::fs::create_dir_all(&snapshots_dir).await?;

    let reviewer = AgentReviewer::new(&config.reflection_model_name);
    let compile_timeout = Duration::from_secs(30);

    // 1. Baseline V0
    emit_log(
        events,
        &config.run_id,
        "content_refinement",
        "info",
        "Compiling baseline draft V0 (`initial_draft.tex` -> `initial_draft.pdf`) and running AgentReview",
    );

    let initial_tex_path = out_dir.join("initial_draft.tex");
    tokio::fs::write(&initial_tex_path, raw_draft_tex.as_bytes()).await?;
    tokio::fs::write(latex_dir.join("paper_work.tex"), raw_draft_tex.as_bytes()).await?;

    let initial_pdf_path = out_dir.join("initial_draft.pdf");
    let compile_v0 = compile_latex(
        &latex_dir,
        &initial_pdf_path,
        "paper_work",
        settings.pdflatex_executable.as_deref(),
        settings.bibtex_executable.as_deref(),
        compile_timeout,
        cancel,
    )
    .await?;

    if !compile_v0.success {
        emit_log(
            events,
            &config.run_id,
            "content_refinement",
            "error",
            format!(
                "Baseline V0 LaTeX compilation failed:\n{}",
                compile_v0.error_summary.unwrap_or(compile_v0.logs)
            ),
        );
        return Err(AgentError::InvalidState(
            "Initial draft failed to compile with pdflatex.".to_string(),
        ));
    }

    let v0_grid_dir = snapshots_dir.join("v0");
    let v0_grids = render_grids_gracefully(
        &initial_pdf_path,
        &v0_grid_dir,
        settings.pdftoppm_executable.as_deref(),
        events,
        &config.run_id,
        cancel,
    )
    .await?;

    let review_v0 = reviewer
        .perform_review_agentreview(llm, &initial_pdf_path, Some(guidelines_md), cancel)
        .await?;
    tokio::fs::write(
        peer_reviews_dir.join("review_v0.json"),
        serde_json::to_string_pretty(&review_v0)?.as_bytes(),
    )
    .await?;

    if let Some(sender) = events {
        let _ = sender.send(PipelineEvent::Review {
            run_id: config.run_id.clone(),
            version: 0,
            review: review_v0.clone(),
            entry: None,
        });
    }

    let mut current_best_tex = raw_draft_tex.to_string();
    let mut current_best_pdf = initial_pdf_path.clone();
    let mut current_best_review = review_v0.clone();
    let mut current_best_grids = v0_grids.clone();
    let mut content_worklog: Vec<ContentWorklogEntry> = Vec::new();
    let cmap_json = serde_json::to_string_pretty(citation_map)?;

    // 2. Closed-Loop Content Refinement (1..=max_reflections)
    for round in 1..=config.max_reflections {
        if cancel.is_cancelled() {
            return Err(AgentError::Cancelled);
        }

        emit_log(
            events,
            &config.run_id,
            "content_refinement",
            "info",
            format!(
                "Content Refinement Round {round}/{} (current Overall={})",
                config.max_reflections, current_best_review.overall
            ),
        );

        let prev_log_json = serde_json::to_string_pretty(&content_worklog)?;
        let cur_review_json = serde_json::to_string_pretty(&current_best_review)?;
        let (sys, user) = build_content_refinement_prompts(
            &prev_log_json,
            &cur_review_json,
            guidelines_md,
            experimental_log_md,
            &cmap_json,
            &current_best_tex,
        );

        let raw_resp = llm
            .generate_with_pdf(
                &config.reflection_model_name,
                Some(&sys),
                &user,
                &current_best_pdf,
                0.4,
                true,
                cancel,
            )
            .await?;

        let pair = match parse_json_latex_response(&raw_resp) {
            Ok(p) => p,
            Err(e) => {
                emit_log(
                    events,
                    &config.run_id,
                    "content_refinement",
                    "warn",
                    format!("Round {round} output parse failed ({e}); skipping to next round."),
                );
                continue;
            }
        };

        let agent_plan: AgentPlan = serde_json::from_value(pair.json).unwrap_or_default();
        let candidate_tex = sanitize_cleveref_typo(&pair.latex);
        let tex_path = out_dir.join(format!("refined_paper_v{round}.tex"));
        let pdf_path = out_dir.join(format!("refined_paper_v{round}.pdf"));
        tokio::fs::write(&tex_path, candidate_tex.as_bytes()).await?;
        tokio::fs::write(latex_dir.join("paper_work.tex"), candidate_tex.as_bytes()).await?;

        let compile_res = compile_latex(
            &latex_dir,
            &pdf_path,
            "paper_work",
            settings.pdflatex_executable.as_deref(),
            settings.bibtex_executable.as_deref(),
            compile_timeout,
            cancel,
        )
        .await?;

        if !compile_res.success {
            emit_log(
                events,
                &config.run_id,
                "content_refinement",
                "warn",
                format!(
                    "Round {round} LaTeX compile failed (keeping previous best): {}",
                    compile_res.error_summary.unwrap_or_default()
                ),
            );
            continue;
        }

        let grids = render_grids_gracefully(
            &pdf_path,
            &snapshots_dir.join(format!("v{round}")),
            settings.pdftoppm_executable.as_deref(),
            events,
            &config.run_id,
            cancel,
        )
        .await?;

        let new_review = reviewer
            .perform_review_agentreview(llm, &pdf_path, Some(guidelines_md), cancel)
            .await?;
        tokio::fs::write(
            peer_reviews_dir.join(format!("review_v{round}.json")),
            serde_json::to_string_pretty(&new_review)?.as_bytes(),
        )
        .await?;

        let transition = evaluate_refinement_transition(&current_best_review, &new_review);
        let entry = ContentWorklogEntry {
            round,
            agent_plan,
            scores_before: ReviewScores::from(&current_best_review),
            scores_after: ReviewScores::from(&new_review),
            deltas: transition.deltas,
            total_gain: transition.total_gain,
            total_drop: transition.total_drop,
            outcome: transition.outcome,
            pdf_path: Some(pdf_path.to_string_lossy().to_string()),
            tex_path: Some(tex_path.to_string_lossy().to_string()),
            grid_images: grids
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect(),
        };
        content_worklog.push(entry.clone());

        tokio::fs::write(
            out_dir.join("content_refinement_worklog.json"),
            serde_json::to_string_pretty(&content_worklog)?.as_bytes(),
        )
        .await?;

        if let Some(sender) = events {
            let _ = sender.send(PipelineEvent::Review {
                run_id: config.run_id.clone(),
                version: round,
                review: new_review.clone(),
                entry: Some(entry),
            });
        }

        if transition.accepted {
            current_best_tex = candidate_tex;
            current_best_pdf = pdf_path;
            current_best_review = new_review;
            if !grids.is_empty() {
                current_best_grids = grids;
            }
        }

        if transition.should_break {
            emit_log(
                events,
                &config.run_id,
                "content_refinement",
                "info",
                format!(
                    "Stopping content refinement early after round {round} ({:?})",
                    transition.outcome
                ),
            );
            break;
        }
    }

    // Ensure content worklog exists even if max_reflections == 0 or all rounds errored
    if !out_dir.join("content_refinement_worklog.json").is_file() {
        tokio::fs::write(
            out_dir.join("content_refinement_worklog.json"),
            serde_json::to_string_pretty(&content_worklog)?.as_bytes(),
        )
        .await?;
    }

    // 3. Visual Formatting Refinement Loop (1..=max_formatting_loops)
    let fmt_v0_tex_path = out_dir.join("format_candidate_v0.tex");
    tokio::fs::write(&fmt_v0_tex_path, current_best_tex.as_bytes()).await?;
    let mut format_worklog: Vec<FormatWorklogEntry> = Vec::new();

    if current_best_grids.is_empty() && config.max_formatting_loops > 0 {
        emit_log(
            events,
            &config.run_id,
            "format_refinement",
            "warn",
            "Skipping visual 2x2 grid format loop because neither Pdfium nor pdftoppm is installed.",
        );
    } else {
        for fmt_i in 1..=config.max_formatting_loops {
            if cancel.is_cancelled() {
                return Err(AgentError::Cancelled);
            }

            let mut grid_inputs = Vec::new();
            for gp in &current_best_grids {
                if let Ok(img) = ImageInput::from_path(gp).await {
                    grid_inputs.push(img);
                }
            }
            if grid_inputs.is_empty() {
                break;
            }

            let (fmt_rev_sys, fmt_rev_user) = build_format_reviewer_prompt(guidelines_md);
            let raw_fmt_review = llm
                .generate_with_images(
                    &config.reflection_model_name,
                    Some(&fmt_rev_sys),
                    &fmt_rev_user,
                    &grid_inputs,
                    0.1,
                    cancel,
                )
                .await?;
            let fmt_review: FormattingReview =
                parse_json_typed(&raw_fmt_review).unwrap_or_default();

            if !fmt_review.has_actionable_issues() {
                emit_log(
                    events,
                    &config.run_id,
                    "format_refinement",
                    "info",
                    format!("Format round {fmt_i}: VLM reported clean layout; stopping."),
                );
                break;
            }

            let fmt_json = serde_json::to_string_pretty(&fmt_review)?;
            let (fix_sys, fix_user) =
                build_format_fixer_prompts(&fmt_json, guidelines_md, &current_best_tex);
            let raw_fixed = llm
                .generate_text(
                    &config.reflection_model_name,
                    Some(&fix_sys),
                    &fix_user,
                    0.2,
                    cancel,
                )
                .await?;
            let fixed_tex = sanitize_cleveref_typo(&parse_latex_results(&raw_fixed));

            let cand_tex_path = out_dir.join(format!("formatted_candidate_v{fmt_i}.tex"));
            let cand_pdf_path = out_dir.join(format!("formatted_candidate_v{fmt_i}.pdf"));
            tokio::fs::write(&cand_tex_path, fixed_tex.as_bytes()).await?;
            tokio::fs::write(latex_dir.join("paper_work.tex"), fixed_tex.as_bytes()).await?;

            let compile_fmt = compile_latex(
                &latex_dir,
                &cand_pdf_path,
                "paper_work",
                settings.pdflatex_executable.as_deref(),
                settings.bibtex_executable.as_deref(),
                compile_timeout,
                cancel,
            )
            .await?;

            if compile_fmt.success {
                let grids = render_grids_gracefully(
                    &cand_pdf_path,
                    &snapshots_dir.join(format!("format_v{fmt_i}")),
                    settings.pdftoppm_executable.as_deref(),
                    events,
                    &config.run_id,
                    cancel,
                )
                .await?;

                format_worklog.push(FormatWorklogEntry {
                    round: fmt_i,
                    review: fmt_review,
                    latex_candidate_path: cand_tex_path.to_string_lossy().to_string(),
                    pdf_candidate_path: Some(cand_pdf_path.to_string_lossy().to_string()),
                    grid_images: grids
                        .iter()
                        .map(|p| p.to_string_lossy().to_string())
                        .collect(),
                    outcome: FormatOutcome::AcceptedCompileSuccess,
                    compile_error: None,
                });

                current_best_tex = fixed_tex;
                current_best_pdf = cand_pdf_path;
                if !grids.is_empty() {
                    current_best_grids = grids;
                }
            } else {
                format_worklog.push(FormatWorklogEntry {
                    round: fmt_i,
                    review: fmt_review,
                    latex_candidate_path: cand_tex_path.to_string_lossy().to_string(),
                    pdf_candidate_path: None,
                    grid_images: Vec::new(),
                    outcome: FormatOutcome::RejectedCompileFailure,
                    compile_error: compile_fmt.error_summary,
                });
            }
        }
    }

    tokio::fs::write(
        out_dir.join("format_refinement_worklog.json"),
        serde_json::to_string_pretty(&format_worklog)?.as_bytes(),
    )
    .await?;

    // 4. Persist final paper artifacts
    let final_refined_tex = out_dir.join("final_refined_paper.tex");
    let final_refined_pdf = out_dir.join("final_refined_paper.pdf");
    let final_pdf_path = out_dir.join("final_paper.pdf");

    tokio::fs::write(&final_refined_tex, current_best_tex.as_bytes()).await?;
    tokio::fs::write(latex_dir.join("main.tex"), current_best_tex.as_bytes()).await?;
    tokio::fs::copy(&current_best_pdf, &final_refined_pdf).await?;
    tokio::fs::copy(&current_best_pdf, &final_pdf_path).await?;

    Ok(RefinementOutputs {
        final_tex_path: final_refined_tex,
        final_pdf_path,
        review_v0,
        v0_grid_images: v0_grids,
        content_worklog,
        format_worklog,
    })
}

async fn render_grids_gracefully(
    pdf_path: &Path,
    grid_dir: &Path,
    pdftoppm_override: Option<&str>,
    events: &EventTx,
    run_id: &str,
    cancel: &CancellationToken,
) -> Result<Vec<PathBuf>, AgentError> {
    match pdf_to_grid_images(pdf_path, grid_dir, 2.0, pdftoppm_override, cancel).await {
        Ok(paths) => Ok(paths),
        Err(PdfRenderError::Cancelled) => Err(AgentError::Cancelled),
        Err(PdfRenderError::NoRendererAvailable) => {
            emit_log(
                events,
                run_id,
                "content_refinement",
                "warn",
                "Neither Pdfium nor pdftoppm found; 2x2 visual snapshots skipped.",
            );
            Ok(Vec::new())
        }
        Err(e) => {
            emit_log(
                events,
                run_id,
                "content_refinement",
                "warn",
                format!("2x2 grid image generation skipped: {e}"),
            );
            Ok(Vec::new())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_review(overall: i32, sub_val: i32) -> AgentReviewResult {
        AgentReviewResult {
            summary: "s".to_string(),
            strengths: vec![],
            weaknesses: vec![],
            originality: sub_val,
            quality: sub_val,
            clarity: sub_val,
            significance: sub_val,
            questions: vec![],
            limitations: vec![],
            ethical_concerns: false,
            soundness: sub_val,
            presentation: sub_val,
            contribution: sub_val,
            overall,
            confidence: 4,
            decision: if overall >= 6 { "Accept" } else { "Reject" }.to_string(),
        }
    }

    #[test]
    fn covers_all_four_refinement_outcomes() {
        // 1. Score increase -> accepted, continue
        let old = mk_review(5, 2);
        let inc = mk_review(7, 3);
        let t1 = evaluate_refinement_transition(&old, &inc);
        assert_eq!(t1.outcome, RefinementOutcome::AcceptedScoreIncrease);
        assert!(t1.accepted);
        assert!(!t1.should_break);
        assert_eq!(t1.total_gain, 7);
        assert_eq!(t1.total_drop, 0);

        // 2. Score decrease -> rejected, break
        let dec = mk_review(4, 2);
        let t2 = evaluate_refinement_transition(&old, &dec);
        assert_eq!(t2.outcome, RefinementOutcome::RejectedScoreDecrease);
        assert!(!t2.accepted);
        assert!(t2.should_break);

        // 3. Same Overall, total_drop > total_gain -> rejected degradation, break
        let mut degraded = mk_review(5, 2);
        degraded.clarity = 1; // -1
        degraded.soundness = 1; // -1
        degraded.presentation = 3; // +1
        let t3 = evaluate_refinement_transition(&old, &degraded);
        assert_eq!(t3.outcome, RefinementOutcome::RejectedDegradation);
        assert_eq!(t3.total_gain, 1);
        assert_eq!(t3.total_drop, 2);
        assert!(!t3.accepted);
        assert!(t3.should_break);

        // 4. Same Overall, total_gain >= total_drop -> accepted neutral improvement, continue
        let mut neutral_gain = mk_review(5, 2);
        neutral_gain.clarity = 3; // +1
        neutral_gain.presentation = 3; // +1
        neutral_gain.quality = 1; // -1
        let t4 = evaluate_refinement_transition(&old, &neutral_gain);
        assert_eq!(t4.outcome, RefinementOutcome::AcceptedNeutralImprovement);
        assert_eq!(t4.total_gain, 2);
        assert_eq!(t4.total_drop, 1);
        assert!(t4.accepted);
        assert!(!t4.should_break);
    }
}
