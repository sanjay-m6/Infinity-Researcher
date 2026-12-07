//! Step 2B: `PlottingAgent` — concurrent PaperBanana 5-stage pipeline (Retriever -> Planner
//! -> Stylist -> Visualizer via Python Matplotlib sandbox or Gemini/OpenAI image generation -> Critic)
//! plus guaranteed unified `latex_writeup/figures/info.json` merging user uploads and generated visuals.

use std::collections::HashSet;
use std::io::Cursor;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use futures_util::stream::{FuturesUnordered, StreamExt};
use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
use serde::Deserialize;
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

use crate::agents::{emit_log, AgentError, EventTx};
use crate::domain::paper_orchestra::{
    CriticHistoryEntry, DataSource, FigureInfo, Outline, PipelineEvent, PlotPlanItem, PlotType,
    PlottingResult, RunConfig, UploadedFigureInput,
};
use crate::prompts::paper_banana::{
    build_caption_prompt, build_critic_prompt, build_diagram_image_prompt, build_planner_prompt,
    build_plot_code_prompt, build_retriever_prompt, build_stylist_prompt,
};
use crate::services::llm::{ImageInput, LlmClient};
use crate::services::parsers::parse_json_typed;
use crate::services::plot_sandbox;

#[derive(Debug, Deserialize)]
struct RefCatalogItem {
    id: String,
    #[serde(default)]
    category: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    image_rel_path: String,
}

#[derive(Debug, Deserialize)]
struct RetrieverSelection {
    #[serde(default)]
    selected_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct CriticFeedback {
    #[serde(default)]
    critic_suggestions: String,
    #[serde(default)]
    revised_description: String,
}

/// Runs PaperBanana figure generation (when enabled) and builds unified `figures/info.json`.
#[allow(clippy::too_many_arguments)]
pub async fn run_plotting_agent(
    llm: &dyn LlmClient,
    config: &RunConfig,
    outline: &Outline,
    idea_md: &str,
    experimental_log_md: &str,
    uploaded_figures: &[UploadedFigureInput],
    resources_dir: Option<&Path>,
    python_override: Option<&str>,
    events: &EventTx,
    cancel: &CancellationToken,
) -> Result<(Vec<PlottingResult>, Vec<FigureInfo>), AgentError> {
    if cancel.is_cancelled() {
        return Err(AgentError::Cancelled);
    }

    let out_dir = Path::new(&config.output_dir);
    let figures_dir = out_dir.join("latex_writeup").join("figures");
    tokio::fs::create_dir_all(&figures_dir).await?;

    let mut plotting_results = Vec::new();
    if config.use_plotting && !outline.plotting_plan.is_empty() {
        emit_log(
            events,
            &config.run_id,
            "plotting",
            "info",
            format!(
                "Launching PaperBanana 5-stage pipeline for {} visuals (concurrency=5, max critic rounds={})",
                outline.plotting_plan.len(),
                config.plotting_max_critic_rounds
            ),
        );

        plotting_results = run_all_planned_figures(
            llm,
            config,
            &outline.plotting_plan,
            idea_md,
            experimental_log_md,
            &figures_dir,
            resources_dir,
            python_override,
            events,
            cancel,
        )
        .await?;

        tokio::fs::write(
            out_dir.join("plotting_results.json"),
            serde_json::to_string_pretty(&plotting_results)?.as_bytes(),
        )
        .await?;
    } else {
        emit_log(
            events,
            &config.run_id,
            "plotting",
            "info",
            "Automated PaperBanana plotting disabled or plan empty; unifying user figures only.",
        );
    }

    let manifest = unify_figures_manifest(
        &config.raw_materials_dir,
        &figures_dir,
        uploaded_figures,
        &plotting_results,
    )
    .await?;

    emit_log(
        events,
        &config.run_id,
        "plotting",
        "info",
        format!(
            "Unified latex_writeup/figures/info.json with {} total figures",
            manifest.len()
        ),
    );

    Ok((plotting_results, manifest))
}

#[allow(clippy::too_many_arguments)]
async fn run_all_planned_figures(
    llm: &dyn LlmClient,
    config: &RunConfig,
    plans: &[PlotPlanItem],
    idea_md: &str,
    experimental_log_md: &str,
    figures_dir: &Path,
    resources_dir: Option<&Path>,
    python_override: Option<&str>,
    events: &EventTx,
    cancel: &CancellationToken,
) -> Result<Vec<PlottingResult>, AgentError> {
    let sem = Arc::new(Semaphore::new(5));
    let mut futs = FuturesUnordered::new();

    for (idx, plan) in plans.iter().enumerate() {
        let sem_ref = &sem;
        let mut p = plan.clone();
        p.sanitize_figure_id();
        futs.push(async move {
            let Ok(_permit) = sem_ref.acquire().await else {
                return Err(AgentError::Cancelled);
            };
            let res = run_single_figure_pipeline(
                llm,
                config,
                &p,
                idea_md,
                experimental_log_md,
                figures_dir,
                resources_dir,
                python_override,
                events,
                cancel,
            )
            .await?;
            Ok((idx, res))
        });
    }

    let mut ordered: Vec<(usize, PlottingResult)> = Vec::new();
    while let Some(res) = futs.next().await {
        if cancel.is_cancelled() {
            return Err(AgentError::Cancelled);
        }
        match res {
            Ok((idx, item)) => {
                if let Some(sender) = events {
                    let _ = sender.send(PipelineEvent::Figure {
                        run_id: config.run_id.clone(),
                        result: item.clone(),
                    });
                }
                ordered.push((idx, item));
            }
            Err(AgentError::Cancelled) => return Err(AgentError::Cancelled),
            Err(e) => {
                emit_log(
                    events,
                    &config.run_id,
                    "plotting",
                    "warn",
                    format!("One PaperBanana figure pipeline failed (continuing run): {e}"),
                );
            }
        }
    }

    ordered.sort_by_key(|(idx, _)| *idx);
    Ok(ordered.into_iter().map(|(_, item)| item).collect())
}

#[allow(clippy::too_many_arguments)]
async fn run_single_figure_pipeline(
    llm: &dyn LlmClient,
    config: &RunConfig,
    plan: &PlotPlanItem,
    idea_md: &str,
    experimental_log_md: &str,
    figures_dir: &Path,
    resources_dir: Option<&Path>,
    python_override: Option<&str>,
    events: &EventTx,
    cancel: &CancellationToken,
) -> Result<PlottingResult, AgentError> {
    let raw_content = match plan.data_source {
        DataSource::IdeaMd => idea_md.to_string(),
        DataSource::ExperimentalLogMd => experimental_log_md.to_string(),
        DataSource::Both => format!("{idea_md}\n\n{experimental_log_md}"),
    };

    // 1. Retrieve few-shot references (gracefully empty if assets/ref.json are absent)
    let (ref_notes, ref_images) = load_few_shot_references(
        llm,
        &config.plotting_model_name,
        plan,
        &raw_content,
        resources_dir,
        cancel,
    )
    .await;

    // 2. Plan
    let (plan_sys, plan_user) = build_planner_prompt(plan, &raw_content, &ref_notes);
    let planned_desc = if ref_images.is_empty() {
        llm.generate_text(
            &config.plotting_model_name,
            Some(&plan_sys),
            &plan_user,
            0.3,
            cancel,
        )
        .await?
    } else {
        llm.generate_with_images(
            &config.plotting_model_name,
            Some(&plan_sys),
            &plan_user,
            &ref_images,
            0.3,
            cancel,
        )
        .await?
    };

    // 3. Style
    let style_guide = load_style_guide(resources_dir, plan.plot_type);
    let (style_sys, style_user) = build_stylist_prompt(plan, &planned_desc, style_guide.as_deref());
    let mut current_description = llm
        .generate_text(
            &config.plotting_model_name,
            Some(&style_sys),
            &style_user,
            0.25,
            cancel,
        )
        .await?;

    let fig_filename = format!("{}.jpg", sanitize_filename(&plan.figure_id));
    let dest_path = figures_dir.join(&fig_filename);
    let max_rounds = config.plotting_max_critic_rounds.max(1);
    let mut critic_history = Vec::new();
    let mut last_image: Option<ImageInput> = None;

    // 4 & 5. Visualize + Critic Loop
    for round in 1..=max_rounds {
        if cancel.is_cancelled() {
            return Err(AgentError::Cancelled);
        }

        let (rendered_opt, exec_err_opt) = match plan.plot_type {
            PlotType::Plot => {
                let (code_sys, code_user) =
                    build_plot_code_prompt(plan, &current_description, &raw_content);
                let code = llm
                    .generate_text(
                        &config.plotting_model_name,
                        Some(&code_sys),
                        &code_user,
                        0.2,
                        cancel,
                    )
                    .await?;
                match plot_sandbox::run_plot_script(
                    &code,
                    Some(&dest_path),
                    python_override,
                    Duration::from_secs(30),
                    cancel,
                )
                .await
                {
                    Ok(exec) => (
                        Some(ImageInput {
                            mime_type: "image/jpeg".to_string(),
                            base64_data: exec.jpeg_base64,
                        }),
                        None,
                    ),
                    Err(e) => {
                        emit_log(
                            events,
                            &config.run_id,
                            "plotting",
                            "warn",
                            format!(
                                "[{} critic round {round}] Plot sandbox failed: {e}",
                                plan.figure_id
                            ),
                        );
                        (None, Some(e.to_string()))
                    }
                }
            }
            PlotType::Diagram => {
                let prompt = build_diagram_image_prompt(plan, &current_description);
                match llm
                    .generate_image(&config.image_model_name, &prompt, plan.aspect_ratio, cancel)
                    .await
                {
                    Ok(gen) => {
                        let jpeg_bytes = encode_bytes_as_jpeg(&gen.bytes)?;
                        let b64 = STANDARD.encode(&jpeg_bytes);
                        tokio::fs::write(&dest_path, &jpeg_bytes).await?;
                        (
                            Some(ImageInput {
                                mime_type: "image/jpeg".to_string(),
                                base64_data: b64,
                            }),
                            None,
                        )
                    }
                    Err(e) => {
                        emit_log(
                            events,
                            &config.run_id,
                            "plotting",
                            "warn",
                            format!(
                                "[{} critic round {round}] Image model failed: {e}",
                                plan.figure_id
                            ),
                        );
                        (None, Some(e.to_string()))
                    }
                }
            }
        };

        if let Some(img) = rendered_opt.clone() {
            last_image = Some(img);
        }

        let (crit_sys, crit_user) = build_critic_prompt(
            plan,
            &current_description,
            &raw_content,
            exec_err_opt.as_deref(),
        );
        let crit_raw = match &rendered_opt {
            Some(img) => {
                llm.generate_with_images(
                    &config.plotting_model_name,
                    Some(&crit_sys),
                    &crit_user,
                    std::slice::from_ref(img),
                    0.2,
                    cancel,
                )
                .await?
            }
            None => {
                llm.generate_text(
                    &config.plotting_model_name,
                    Some(&crit_sys),
                    &crit_user,
                    0.2,
                    cancel,
                )
                .await?
            }
        };

        let critic = parse_json_typed::<CriticFeedback>(&crit_raw).unwrap_or(CriticFeedback {
            critic_suggestions: "No changes needed.".to_string(),
            revised_description: current_description.clone(),
        });

        let stop = critic
            .critic_suggestions
            .trim()
            .eq_ignore_ascii_case("no changes needed.");

        if !critic.revised_description.trim().is_empty() {
            current_description = critic.revised_description.clone();
        }

        critic_history.push(CriticHistoryEntry {
            round,
            suggestions: critic.critic_suggestions,
            revised_description: current_description.clone(),
        });

        if stop && rendered_opt.is_some() {
            break;
        }
    }

    // 6. Caption
    let (cap_sys, cap_user) = build_caption_prompt(plan, &current_description);
    let raw_caption = match &last_image {
        Some(img) => {
            llm.generate_with_images(
                &config.plotting_model_name,
                Some(&cap_sys),
                &cap_user,
                std::slice::from_ref(img),
                0.2,
                cancel,
            )
            .await?
        }
        None => {
            llm.generate_text(
                &config.plotting_model_name,
                Some(&cap_sys),
                &cap_user,
                0.2,
                cancel,
            )
            .await?
        }
    };
    let caption = clean_caption(&raw_caption);

    let saved_path = dest_path
        .is_file()
        .then(|| dest_path.to_string_lossy().to_string());

    Ok(PlottingResult {
        figure_id: plan.figure_id.clone(),
        title: plan.title.clone(),
        task_name: plan.plot_type.as_str().to_string(),
        description: current_description,
        caption,
        aspect_ratio: plan.aspect_ratio,
        critic_history,
        image_path: saved_path,
    })
}

/// Copies all user-uploaded figures into `latex_writeup/figures/` alongside generated
/// PaperBanana visuals and writes unified `latex_writeup/figures/info.json`.
pub async fn unify_figures_manifest(
    raw_materials_dir: &Path,
    dest_figures_dir: &Path,
    uploaded_figures: &[UploadedFigureInput],
    plotting_results: &[PlottingResult],
) -> Result<Vec<FigureInfo>, AgentError> {
    tokio::fs::create_dir_all(dest_figures_dir).await?;
    let mut manifest: Vec<FigureInfo> = Vec::new();
    let mut seen_names: HashSet<String> = HashSet::new();

    // 1. Copy user figures explicitly passed in request
    for fig in uploaded_figures {
        let name = Path::new(&fig.filename)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&fig.filename)
            .to_string();
        if name.trim().is_empty() {
            continue;
        }
        let target = dest_figures_dir.join(&name);

        if let Some(b64) = &fig.base64_data {
            if let Ok(bytes) = STANDARD.decode(b64) {
                tokio::fs::write(&target, bytes).await?;
            }
        } else if let Some(src) = &fig.source_path {
            if src.is_file() && src != &target {
                tokio::fs::copy(src, &target).await?;
            }
        } else {
            let raw_candidate = raw_materials_dir.join("figures").join(&name);
            if raw_candidate.is_file() && raw_candidate != target {
                tokio::fs::copy(&raw_candidate, &target).await?;
            }
        }

        if target.is_file() && seen_names.insert(name.clone()) {
            manifest.push(FigureInfo {
                name,
                caption: fig.caption.clone(),
            });
        }
    }

    // 2. Also inspect raw_materials_dir/figures/info.json (in case directory-based runs exist)
    let raw_figs_dir = raw_materials_dir.join("figures");
    let raw_info_path = raw_figs_dir.join("info.json");
    if raw_info_path.is_file() {
        if let Ok(raw_json) = tokio::fs::read_to_string(&raw_info_path).await {
            if let Ok(items) = serde_json::from_str::<Vec<FigureInfo>>(&raw_json) {
                for item in items {
                    let src = raw_figs_dir.join(&item.name);
                    let dst = dest_figures_dir.join(&item.name);
                    if src.is_file() && !dst.is_file() {
                        tokio::fs::copy(&src, &dst).await?;
                    }
                    if dst.is_file() && seen_names.insert(item.name.clone()) {
                        manifest.push(item);
                    }
                }
            }
        }
    }

    // 3. Merge PaperBanana generated figures
    for gen in plotting_results {
        if let Some(img_path) = &gen.image_path {
            let p = Path::new(img_path);
            if p.is_file() {
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    let dst = dest_figures_dir.join(name);
                    if p != dst && !dst.is_file() {
                        tokio::fs::copy(p, &dst).await?;
                    }
                    if seen_names.insert(name.to_string()) {
                        manifest.push(FigureInfo {
                            name: name.to_string(),
                            caption: gen.caption.clone(),
                        });
                    }
                }
            }
        }
    }

    tokio::fs::write(
        dest_figures_dir.join("info.json"),
        serde_json::to_string_pretty(&manifest)?.as_bytes(),
    )
    .await?;

    Ok(manifest)
}

async fn load_few_shot_references(
    llm: &dyn LlmClient,
    model_name: &str,
    plan: &PlotPlanItem,
    raw_content: &str,
    resources_dir: Option<&Path>,
    cancel: &CancellationToken,
) -> (String, Vec<ImageInput>) {
    let Some(res_root) = resources_dir else {
        return (
            "No external reference catalog provided; use zero-shot planning.".to_string(),
            vec![],
        );
    };
    let sub = plan.plot_type.as_str();
    let ref_path = res_root.join("paper_banana").join(sub).join("ref.json");
    if !ref_path.is_file() {
        return (
            "Reference catalog absent; use zero-shot planning.".to_string(),
            vec![],
        );
    }

    let Ok(raw_ref) = tokio::fs::read_to_string(&ref_path).await else {
        return (
            "Failed to read reference catalog; use zero-shot planning.".to_string(),
            vec![],
        );
    };
    let Ok(mut items) = serde_json::from_str::<Vec<RefCatalogItem>>(&raw_ref) else {
        return (
            "Invalid reference catalog; use zero-shot planning.".to_string(),
            vec![],
        );
    };
    if items.is_empty() {
        return (
            "Reference catalog is empty; use zero-shot planning.".to_string(),
            vec![],
        );
    }

    if plan.plot_type == PlotType::Diagram && items.len() > 200 {
        items.truncate(200);
    }

    let summary_json = serde_json::to_string(
        &items
            .iter()
            .map(|i| {
                serde_json::json!({
                    "id": i.id,
                    "category": i.category,
                    "description": i.description
                })
            })
            .collect::<Vec<_>>(),
    )
    .unwrap_or_else(|_| "[]".to_string());

    let (sys, user) = build_retriever_prompt(plan, raw_content, &summary_json);
    let selected_ids = match llm
        .generate_text(model_name, Some(&sys), &user, 0.1, cancel)
        .await
    {
        Ok(raw) => parse_json_typed::<RetrieverSelection>(&raw)
            .map(|s| s.selected_ids)
            .unwrap_or_default(),
        Err(_) => Vec::new(),
    };

    let selected: Vec<&RefCatalogItem> = items
        .iter()
        .filter(|i| selected_ids.contains(&i.id))
        .take(10)
        .collect();

    if selected.is_empty() {
        return (
            "Zero-shot planning (no matching reference images).".to_string(),
            vec![],
        );
    }

    let mut notes = vec!["Retrieved Reference Examples:".to_string()];
    let mut imgs = Vec::new();
    let sub_dir = res_root.join("paper_banana").join(sub);
    for item in selected {
        notes.push(format!("- [{}] {}", item.id, item.description));
        if !item.image_rel_path.trim().is_empty() {
            let p = sub_dir.join(&item.image_rel_path);
            if p.is_file() {
                if let Ok(img) = ImageInput::from_path(&p).await {
                    imgs.push(img);
                }
            }
        }
    }

    (notes.join("\n"), imgs)
}

fn load_style_guide(resources_dir: Option<&Path>, plot_type: PlotType) -> Option<String> {
    let res_root = resources_dir?;
    let filename = match plot_type {
        PlotType::Plot => "neurips2025_plot_style_guide.md",
        PlotType::Diagram => "neurips2025_diagram_style_guide.md",
    };
    let path = res_root.join("paper_banana").join(filename);
    std::fs::read_to_string(path).ok()
}

fn encode_bytes_as_jpeg(bytes: &[u8]) -> Result<Vec<u8>, AgentError> {
    let img = image::load_from_memory(bytes)
        .map_err(|e| AgentError::InvalidState(format!("Failed decoding generated image: {e}")))?;
    let rgb = match img {
        DynamicImage::ImageRgb8(rgb) => rgb,
        other => {
            let rgba = other.to_rgba8();
            let (w, h) = rgba.dimensions();
            let mut out = RgbImage::from_pixel(w, h, Rgb([255, 255, 255]));
            for (x, y, px) in rgba.enumerate_pixels() {
                let a = f32::from(px[3]) / 255.0;
                let inv = 1.0 - a;
                let r = (f32::from(px[0]) * a + 255.0 * inv).round() as u8;
                let g = (f32::from(px[1]) * a + 255.0 * inv).round() as u8;
                let b = (f32::from(px[2]) * a + 255.0 * inv).round() as u8;
                out.put_pixel(x, y, Rgb([r, g, b]));
            }
            out
        }
    };
    let mut cursor = Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(rgb)
        .write_to(&mut cursor, ImageFormat::Jpeg)
        .map_err(|e| AgentError::InvalidState(format!("Failed encoding JPEG: {e}")))?;
    Ok(cursor.into_inner())
}

fn sanitize_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "generated_figure".to_string()
    } else {
        cleaned
    }
}

fn clean_caption(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"').trim();
    if let Some(rest) = trimmed.strip_prefix("Figure ") {
        if let Some((_, tail)) = rest.split_once(':') {
            return tail.trim().to_string();
        }
    }
    trimmed.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::paper_orchestra::AspectRatio;

    #[tokio::test]
    async fn unifies_user_and_generated_figures_with_plotting_on_and_off() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let raw_dir = tmp.path().join("raw");
        let figs_dir = tmp.path().join("latex_writeup").join("figures");
        std::fs::create_dir_all(raw_dir.join("figures")).expect("mkdir");
        std::fs::create_dir_all(&figs_dir).expect("mkdir figs");

        // User figure stored in raw_materials/figures
        let user_src = raw_dir.join("figures").join("user_arch.png");
        std::fs::write(&user_src, b"PNG_BYTES").expect("write user fig");
        let user_input = UploadedFigureInput {
            filename: "user_arch.png".to_string(),
            caption: "User uploaded system diagram".to_string(),
            source_path: Some(user_src),
            base64_data: None,
        };

        // Case 1: use_plotting = false -> user figure preserved in info.json
        let manifest_off =
            unify_figures_manifest(&raw_dir, &figs_dir, std::slice::from_ref(&user_input), &[])
                .await
                .expect("unify off");
        assert_eq!(manifest_off.len(), 1);
        assert_eq!(manifest_off[0].name, "user_arch.png");
        assert!(figs_dir.join("user_arch.png").is_file());
        assert!(figs_dir.join("info.json").is_file());

        // Case 2: use_plotting = true -> user + generated figure unified cleanly
        let gen_path = figs_dir.join("ablation_plot.jpg");
        std::fs::write(&gen_path, b"JPG_BYTES").expect("write gen fig");
        let gen_res = PlottingResult {
            figure_id: "ablation_plot".to_string(),
            title: "Ablation".to_string(),
            task_name: "plot".to_string(),
            description: "desc".to_string(),
            caption: "Generated ablation plot".to_string(),
            aspect_ratio: AspectRatio::Ratio4x3,
            critic_history: vec![],
            image_path: Some(gen_path.to_string_lossy().to_string()),
        };

        let manifest_on = unify_figures_manifest(
            &raw_dir,
            &figs_dir,
            std::slice::from_ref(&user_input),
            &[gen_res],
        )
        .await
        .expect("unify on");
        assert_eq!(manifest_on.len(), 2);
        assert_eq!(manifest_on[0].name, "user_arch.png");
        assert_eq!(manifest_on[1].name, "ablation_plot.jpg");
    }
}
