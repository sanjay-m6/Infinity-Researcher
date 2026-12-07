//! Single-paper and bounded-concurrency batch PaperOrchestra pipeline orchestrator
//! featuring automatic retries, `CancellationToken` shutdown, `tokio::join!` parallel
//! Literature + Plotting execution, timing breakdown metrics, and live event streaming.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::{Mutex, Semaphore};
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

use crate::agents::content_refinement_agent::run_content_refinement_agent;
use crate::agents::literature_agent::run_literature_agent;
use crate::agents::outline_agent::run_outline_agent;
use crate::agents::plotting_agent::run_plotting_agent;
use crate::agents::section_writing_agent::run_section_writing_agent;
use crate::agents::{emit_log, emit_step, AgentError, EventTx};
use crate::domain::paper_orchestra::{
    BatchManifestEntry, BatchRunItemResult, BatchRunSummary, OrchestratorSettings, PipelineEvent,
    PipelineStageStatus, RunArtifactsSnapshot, RunConfig, TimeBreakdown, UploadedFigureInput,
};
use crate::services::llm::LlmClient;
use crate::services::notifier::{archive_latex_source, send_completion_notification};
use crate::services::scholar::ScholarClient;

/// Options overriding default delays/resources when executing a pipeline run cleanly in tests or app.
#[derive(Debug, Clone)]
pub struct PipelineExecutionOptions {
    pub resources_dir: Option<PathBuf>,
    pub s2_delay: Duration,
}

impl Default for PipelineExecutionOptions {
    fn default() -> Self {
        Self {
            resources_dir: None,
            s2_delay: Duration::from_secs(1),
        }
    }
}

/// Executes the full PaperOrchestra pipeline with retry attempts (up to `config.max_n_tries`
/// defaulting to `3`), aborting immediately when `cancel` is triggered.
#[allow(clippy::too_many_arguments)]
pub async fn run_single_paper_pipeline(
    llm: Arc<dyn LlmClient>,
    scholar: Arc<ScholarClient>,
    config: &RunConfig,
    settings: &OrchestratorSettings,
    uploaded_figures: &[UploadedFigureInput],
    options: &PipelineExecutionOptions,
    events: &EventTx,
    cancel: &CancellationToken,
) -> Result<RunArtifactsSnapshot, AgentError> {
    let max_tries = config.max_n_tries.unwrap_or(3).max(1);
    let mut last_err = None;

    for attempt in 1..=max_tries {
        if cancel.is_cancelled() {
            return Err(AgentError::Cancelled);
        }
        emit_log(
            events,
            &config.run_id,
            "orchestrator",
            "info",
            format!(
                "Starting PaperOrchestra run `{}` (attempt {attempt}/{max_tries})",
                config.run_id
            ),
        );

        match execute_single_attempt(
            llm.as_ref(),
            scholar.as_ref(),
            config,
            settings,
            uploaded_figures,
            options,
            attempt - 1,
            events,
            cancel,
        )
        .await
        {
            Ok(snapshot) => return Ok(snapshot),
            Err(AgentError::Cancelled) => {
                emit_error_event(
                    events,
                    &config.run_id,
                    "orchestrator",
                    "Run cancelled by user",
                    true,
                );
                return Err(AgentError::Cancelled);
            }
            Err(e) => {
                emit_log(
                    events,
                    &config.run_id,
                    "orchestrator",
                    "warn",
                    format!("Attempt {attempt}/{max_tries} failed: {e}"),
                );
                last_err = Some(e);
            }
        }
    }

    let final_err =
        last_err.unwrap_or_else(|| AgentError::InvalidState("Unknown pipeline failure".into()));
    emit_error_event(
        events,
        &config.run_id,
        "orchestrator",
        &final_err.to_string(),
        false,
    );
    Err(final_err)
}

#[allow(clippy::too_many_arguments)]
async fn execute_single_attempt(
    llm: &dyn LlmClient,
    scholar: &ScholarClient,
    config: &RunConfig,
    settings: &OrchestratorSettings,
    uploaded_figures: &[UploadedFigureInput],
    options: &PipelineExecutionOptions,
    retry_attempts: usize,
    events: &EventTx,
    cancel: &CancellationToken,
) -> Result<RunArtifactsSnapshot, AgentError> {
    let run_start = Instant::now();
    tokio::fs::create_dir_all(&config.output_dir).await?;
    let latex_dir = config.output_dir.join("latex_writeup");
    tokio::fs::create_dir_all(&latex_dir).await?;

    // Copy template bundle into latex_writeup/
    copy_template_directory(&config.latex_template_dir, &latex_dir).await?;

    // Load idea.md, experimental_log.md, template.tex, guidelines.md
    let idea_path = resolve_input_file(
        &config.raw_materials_dir,
        &config.idea_filename,
        &["idea_sparse.md", "idea.md"],
    )
    .ok_or_else(|| {
        AgentError::MissingInput(format!(
            "Missing `{}` in {:?}",
            config.idea_filename, config.raw_materials_dir
        ))
    })?;
    let log_path = resolve_input_file(
        &config.raw_materials_dir,
        &config.experimental_log_filename,
        &["experimental_log.md"],
    )
    .ok_or_else(|| {
        AgentError::MissingInput(format!(
            "Missing `{}` in {:?}",
            config.experimental_log_filename, config.raw_materials_dir
        ))
    })?;

    let idea_md = tokio::fs::read_to_string(&idea_path).await?;
    let experimental_log_md = tokio::fs::read_to_string(&log_path).await?;
    let template_tex_path = config.latex_template_dir.join("template.tex");
    if !template_tex_path.is_file() {
        return Err(AgentError::MissingInput(format!(
            "Missing template.tex in {:?}",
            config.latex_template_dir
        )));
    }
    let template_tex = tokio::fs::read_to_string(&template_tex_path).await?;
    let guidelines_path = config.latex_template_dir.join("guidelines.md");
    let guidelines_md = if guidelines_path.is_file() {
        tokio::fs::read_to_string(&guidelines_path).await?
    } else {
        "Follow standard double-blind machine learning conference formatting and 8–9 page body limits."
            .to_string()
    };

    // Persist clean copies of inputs in output_dir for InputsTab inspection
    tokio::fs::write(config.output_dir.join("idea.md"), idea_md.as_bytes()).await?;
    tokio::fs::write(
        config.output_dir.join("experimental_log.md"),
        experimental_log_md.as_bytes(),
    )
    .await?;

    // STEP 1: OutlineAgent
    emit_step(
        events,
        &config.run_id,
        "outline",
        PipelineStageStatus::Running,
        None,
    );
    let t_outline = Instant::now();
    let outline = match run_outline_agent(
        llm,
        config,
        &idea_md,
        &experimental_log_md,
        &template_tex,
        &guidelines_md,
        events,
        cancel,
    )
    .await
    {
        Ok(o) => {
            emit_step(
                events,
                &config.run_id,
                "outline",
                PipelineStageStatus::Completed,
                None,
            );
            o
        }
        Err(e) => {
            emit_step(
                events,
                &config.run_id,
                "outline",
                PipelineStageStatus::Failed,
                Some(e.to_string()),
            );
            return Err(e);
        }
    };
    let outline_secs = t_outline.elapsed().as_secs_f64();

    // STEP 2: Parallel Literature Review & PaperBanana Plotting
    emit_step(
        events,
        &config.run_id,
        "literature",
        PipelineStageStatus::Running,
        None,
    );
    let plotting_status = if config.use_plotting {
        PipelineStageStatus::Running
    } else {
        PipelineStageStatus::Skipped
    };
    emit_step(events, &config.run_id, "plotting", plotting_status, None);

    let (lit_res, plot_res) = tokio::join!(
        async {
            let t = Instant::now();
            let res = run_literature_agent(
                llm,
                scholar,
                config,
                &outline,
                &template_tex,
                &idea_md,
                &experimental_log_md,
                &guidelines_md,
                options.s2_delay,
                events,
                cancel,
            )
            .await;
            (res, t.elapsed().as_secs_f64())
        },
        async {
            let t = Instant::now();
            let res = run_plotting_agent(
                llm,
                config,
                &outline,
                &idea_md,
                &experimental_log_md,
                uploaded_figures,
                options.resources_dir.as_deref(),
                settings.python_executable.as_deref(),
                events,
                cancel,
            )
            .await;
            (res, t.elapsed().as_secs_f64())
        }
    );

    let (lit_out_res, literature_secs) = lit_res;
    let lit_outputs = match lit_out_res {
        Ok(out) => {
            emit_step(
                events,
                &config.run_id,
                "literature",
                PipelineStageStatus::Completed,
                None,
            );
            out
        }
        Err(e) => {
            emit_step(
                events,
                &config.run_id,
                "literature",
                PipelineStageStatus::Failed,
                Some(e.to_string()),
            );
            return Err(e);
        }
    };

    let (plot_out_res, plotting_secs) = plot_res;
    let (plotting_results, figures_info) = match plot_out_res {
        Ok(pair) => {
            emit_step(
                events,
                &config.run_id,
                "plotting",
                if config.use_plotting {
                    PipelineStageStatus::Completed
                } else {
                    PipelineStageStatus::Skipped
                },
                None,
            );
            pair
        }
        Err(e) => {
            emit_step(
                events,
                &config.run_id,
                "plotting",
                PipelineStageStatus::Failed,
                Some(e.to_string()),
            );
            return Err(e);
        }
    };

    // STEP 3: SectionWritingAgent
    emit_step(
        events,
        &config.run_id,
        "section_writing",
        PipelineStageStatus::Running,
        None,
    );
    let t_sec = Instant::now();
    let raw_draft_tex = match run_section_writing_agent(
        llm,
        config,
        &lit_outputs.outline_v1,
        &lit_outputs.updated_template_tex,
        &idea_md,
        &experimental_log_md,
        &lit_outputs.citation_map,
        &figures_info,
        &guidelines_md,
        events,
        cancel,
    )
    .await
    {
        Ok(tex) => {
            emit_step(
                events,
                &config.run_id,
                "section_writing",
                PipelineStageStatus::Completed,
                None,
            );
            tex
        }
        Err(e) => {
            emit_step(
                events,
                &config.run_id,
                "section_writing",
                PipelineStageStatus::Failed,
                Some(e.to_string()),
            );
            return Err(e);
        }
    };
    let section_writing_secs = t_sec.elapsed().as_secs_f64();

    // STEP 4: Closed-Loop Content Refinement + Format Refinement
    emit_step(
        events,
        &config.run_id,
        "content_refinement",
        PipelineStageStatus::Running,
        None,
    );
    let t_ref = Instant::now();
    let refinement = match run_content_refinement_agent(
        llm,
        config,
        settings,
        &raw_draft_tex,
        &experimental_log_md,
        &lit_outputs.citation_map,
        &guidelines_md,
        events,
        cancel,
    )
    .await
    {
        Ok(r) => {
            emit_step(
                events,
                &config.run_id,
                "content_refinement",
                PipelineStageStatus::Completed,
                None,
            );
            r
        }
        Err(e) => {
            emit_step(
                events,
                &config.run_id,
                "content_refinement",
                PipelineStageStatus::Failed,
                Some(e.to_string()),
            );
            return Err(e);
        }
    };
    let content_and_format_secs = t_ref.elapsed().as_secs_f64();

    // Package latex_source.zip and persist time_breakdown.json
    let zip_path = config.output_dir.join("latex_source.zip");
    let latex_zip_path = match archive_latex_source(&latex_dir, &zip_path) {
        Ok(p) => Some(p),
        Err(e) => {
            emit_log(
                events,
                &config.run_id,
                "orchestrator",
                "warn",
                format!("Failed creating latex_source.zip: {e}"),
            );
            None
        }
    };

    let format_approx = if refinement.format_worklog.is_empty() {
        0.0
    } else {
        content_and_format_secs * 0.25
    };
    let time_breakdown = TimeBreakdown {
        outline_secs,
        literature_secs,
        plotting_secs,
        section_writing_secs,
        content_refinement_secs: (content_and_format_secs - format_approx).max(0.0),
        format_refinement_secs: format_approx,
        total_secs: run_start.elapsed().as_secs_f64(),
        retry_attempts,
    };
    tokio::fs::write(
        config.output_dir.join("time_breakdown.json"),
        serde_json::to_string_pretty(&time_breakdown)?.as_bytes(),
    )
    .await?;

    // Optional SMTP notification email
    if let (Some(recipient), Some(smtp)) = (
        config
            .recipient_email
            .as_deref()
            .filter(|e| !e.trim().is_empty()),
        settings.smtp.as_ref(),
    ) {
        let mut attachments = vec![refinement.final_pdf_path.clone()];
        if let Some(zp) = &latex_zip_path {
            attachments.push(zp.clone());
        }
        let subject = format!(
            "[Infinity Research] Paper Run `{}` Completed",
            config.run_id
        );
        let body = format!(
            "PaperOrchestra finished run `{}` in {:.1}s.\nBaseline V0 Overall Score: {}/10\n",
            config.run_id, time_breakdown.total_secs, refinement.review_v0.overall
        );
        if let Err(e) =
            send_completion_notification(smtp, recipient, &subject, &body, &attachments).await
        {
            emit_log(
                events,
                &config.run_id,
                "orchestrator",
                "warn",
                format!("Email notification failed (paper artifacts saved safely): {e}"),
            );
        }
    }

    let final_tex = tokio::fs::read_to_string(&refinement.final_tex_path)
        .await
        .ok();

    if let Some(sender) = events {
        let _ = sender.send(PipelineEvent::Complete {
            run_id: config.run_id.clone(),
            final_pdf_path: refinement.final_pdf_path.clone(),
            latex_zip_path: latex_zip_path.clone(),
            time_breakdown: time_breakdown.clone(),
        });
    }

    Ok(RunArtifactsSnapshot {
        run_id: config.run_id.clone(),
        output_dir: config.output_dir.clone(),
        idea_markdown: idea_md,
        experimental_log_markdown: experimental_log_md,
        outline: Some(outline),
        outline_v1: Some(lit_outputs.outline_v1),
        citation_map: lit_outputs.citation_map,
        references_bib: lit_outputs.references_bib,
        plotting_results,
        figures_info,
        raw_draft_tex: Some(raw_draft_tex),
        final_tex,
        final_pdf_path: Some(refinement.final_pdf_path),
        latex_zip_path,
        review_v0: Some(refinement.review_v0),
        v0_grid_images: refinement.v0_grid_images,
        content_worklog: refinement.content_worklog,
        format_worklog: refinement.format_worklog,
        time_breakdown: Some(time_breakdown),
    })
}

/// Executes multiple PaperOrchestra jobs concurrently bounded by `max_workers` using
/// `tokio::task::JoinSet` and checkpoints incremental results to `paper_writing_log.json`.
#[allow(clippy::too_many_arguments)]
pub async fn run_batch_pipeline(
    llm: Arc<dyn LlmClient>,
    scholar: Arc<ScholarClient>,
    base_template_config: RunConfig,
    settings: OrchestratorSettings,
    entries: Vec<BatchManifestEntry>,
    max_workers: usize,
    batch_log_path: &Path,
    options: PipelineExecutionOptions,
    events: EventTx,
    cancel: CancellationToken,
) -> Result<BatchRunSummary, AgentError> {
    let total = entries.len();
    let sem = Arc::new(Semaphore::new(max_workers.max(1)));
    let results_acc = Arc::new(Mutex::new(Vec::<BatchRunItemResult>::with_capacity(total)));
    let mut set = JoinSet::new();

    if let Some(parent) = batch_log_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    for entry in entries {
        let sem_c = sem.clone();
        let llm_c = llm.clone();
        let scholar_c = scholar.clone();
        let settings_c = settings.clone();
        let options_c = options.clone();
        let events_c = events.clone();
        let cancel_c = cancel.child_token();
        let results_c = results_acc.clone();
        let log_path_c = batch_log_path.to_path_buf();

        let mut cfg = base_template_config.clone();
        cfg.run_id = entry.run_id.clone();
        cfg.raw_materials_dir = entry.raw_materials_dir;
        cfg.output_dir = entry.output_dir;
        cfg.latex_template_dir = entry.latex_template_dir;
        cfg.idea_filename = entry.idea_filename;
        cfg.experimental_log_filename = entry.experimental_log_filename;

        set.spawn(async move {
            let Ok(_permit) = sem_c.acquire().await else {
                return;
            };
            let t0 = Instant::now();
            let item = match run_single_paper_pipeline(
                llm_c,
                scholar_c,
                &cfg,
                &settings_c,
                &[],
                &options_c,
                &events_c,
                &cancel_c,
            )
            .await
            {
                Ok(snap) => BatchRunItemResult {
                    run_id: cfg.run_id.clone(),
                    status: "completed".to_string(),
                    final_pdf_path: snap.final_pdf_path,
                    latex_zip_path: snap.latex_zip_path,
                    error: None,
                    duration_secs: t0.elapsed().as_secs_f64(),
                },
                Err(AgentError::Cancelled) => BatchRunItemResult {
                    run_id: cfg.run_id.clone(),
                    status: "cancelled".to_string(),
                    final_pdf_path: None,
                    latex_zip_path: None,
                    error: Some("Cancelled".to_string()),
                    duration_secs: t0.elapsed().as_secs_f64(),
                },
                Err(e) => BatchRunItemResult {
                    run_id: cfg.run_id.clone(),
                    status: "failed".to_string(),
                    final_pdf_path: None,
                    latex_zip_path: None,
                    error: Some(e.to_string()),
                    duration_secs: t0.elapsed().as_secs_f64(),
                },
            };

            let mut guard = results_c.lock().await;
            guard.push(item);
            if let Ok(json_str) = serde_json::to_string_pretty(&*guard) {
                let _ = tokio::fs::write(&log_path_c, json_str.as_bytes()).await;
            }
        });
    }

    while set.join_next().await.is_some() {}

    let items = results_acc.lock().await.clone();
    let succeeded = items.iter().filter(|i| i.status == "completed").count();
    let cancelled = items.iter().filter(|i| i.status == "cancelled").count();
    let failed = items.iter().filter(|i| i.status == "failed").count();

    Ok(BatchRunSummary {
        batch_id: base_template_config.run_id,
        total,
        succeeded,
        failed,
        cancelled,
        items,
    })
}

fn emit_error_event(events: &EventTx, run_id: &str, stage: &str, error: &str, cancelled: bool) {
    if let Some(sender) = events {
        let _ = sender.send(PipelineEvent::Error {
            run_id: run_id.to_string(),
            stage: stage.to_string(),
            error: error.to_string(),
            cancelled,
        });
    }
}

fn resolve_input_file(dir: &Path, preferred: &str, fallbacks: &[&str]) -> Option<PathBuf> {
    let p = dir.join(preferred);
    if p.is_file() {
        return Some(p);
    }
    for fb in fallbacks {
        let cand = dir.join(fb);
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

async fn copy_template_directory(src_dir: &Path, dst_dir: &Path) -> Result<(), AgentError> {
    if !src_dir.is_dir() {
        return Err(AgentError::MissingInput(format!(
            "LaTeX template directory not found: {src_dir:?}"
        )));
    }
    tokio::fs::create_dir_all(dst_dir).await?;
    let mut rd = tokio::fs::read_dir(src_dir).await?;
    while let Some(entry) = rd.next_entry().await? {
        let p = entry.path();
        if p.is_file() {
            if let Some(name) = p.file_name() {
                tokio::fs::copy(&p, dst_dir.join(name)).await?;
            }
        }
    }
    Ok(())
}
