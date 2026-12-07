//! Tauri command handlers & state manager for PaperOrchestra + Upstream Research + Autoraters.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::process::Command;
use tokio::sync::{mpsc, RwLock};
use tokio_util::sync::CancellationToken;

use crate::agents::upstream_research::{DefaultUpstreamResearcher, UpstreamResearcher};
use crate::autoraters::agent_review::AgentReviewer;
use crate::autoraters::citation_f1::CitationF1Evaluator;
use crate::autoraters::lit_review_quality::LitReviewQualityEvaluator;
use crate::autoraters::sxs_evaluator::SideBySideEvaluator;
use crate::domain::paper_orchestra::{
    default_writer_model, AgentReviewResult, BatchManifestEntry, BatchRunSummary, CitationF1Result,
    CitationMapEntry, ContentWorklogEntry, EnvironmentHealth, ExamplePayload, ExternalToolStatus,
    FigureInfo, FormatWorklogEntry, LitReviewQualityResult, MaskedOrchestratorSettings,
    OrchestratorSettings, Outline, PipelineEvent, PlottingResult, RunArtifactsSnapshot, RunConfig,
    SaveOrchestratorSettingsRequest, StartPaperRunRequest, StartPaperRunResponse,
    SxsComparisonResult, TimeBreakdown, UpstreamResearchRequest, UpstreamResearchResult,
};
use crate::pipeline::orchestrator::{
    run_batch_pipeline, run_single_paper_pipeline, PipelineExecutionOptions,
};
use crate::services::llm::DefaultLlmClient;
use crate::services::notifier::archive_latex_source;
use crate::services::pdf_render::is_pdfium_available;
use crate::services::plot_sandbox::resolve_python;
use crate::services::process_util::run_cancellable_command;
use crate::services::scholar::ScholarClient;
use crate::state::AppState;

/// Thread-safe backend manager holding PaperOrchestra config and active cancellation tokens.
pub struct PaperOrchestraManager {
    pub settings: RwLock<OrchestratorSettings>,
    pub config_path: PathBuf,
    pub runs_base_dir: PathBuf,
    pub active_runs: Arc<RwLock<HashMap<String, CancellationToken>>>,
    pub snapshots: Arc<RwLock<HashMap<String, RunArtifactsSnapshot>>>,
}

impl PaperOrchestraManager {
    /// Initializes config storage (loading optional `.env` and `<app_data_dir>/paper_orchestra_config.json`).
    #[must_use]
    pub fn new(runs_base_dir: PathBuf) -> Self {
        let _ = dotenvy::dotenv();
        let config_path =
            crate::platform::default_app_data_dir().join("paper_orchestra_config.json");
        let settings = load_settings_from_disk(&config_path);
        let _ = std::fs::create_dir_all(&runs_base_dir);

        Self {
            settings: RwLock::new(settings),
            config_path,
            runs_base_dir,
            active_runs: Arc::new(RwLock::new(HashMap::new())),
            snapshots: Arc::new(RwLock::new(HashMap::new())),
        }
    }
}

/// Template metadata item returned by `list_available_templates`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TemplateDescriptor {
    pub id: String,
    pub label: String,
    pub category: String,
    pub column_layout: String,
    pub page_limit: String,
    pub path: PathBuf,
    pub guidelines_preview: String,
}

/// Built-in domain example metadata item returned by `list_available_examples`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExampleDescriptor {
    pub id: String,
    pub name: String,
    pub description: String,
    pub template_id: String,
}

/// Request payload for `start_batch_paper_pipeline`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartBatchRequest {
    pub batch_id: Option<String>,
    pub entries: Vec<BatchManifestEntry>,
    pub max_workers: Option<usize>,
    pub base_config: RunConfig,
}

#[tauri::command]
pub async fn check_paper_orchestra_health(
    state: State<'_, AppState>,
) -> Result<EnvironmentHealth, String> {
    let settings = state.paper_orchestra.settings.read().await.clone();

    let (pdflatex, bibtex, tectonic, python, pdftoppm) = tokio::join!(
        probe_cli_tool(
            settings.pdflatex_executable.as_deref(),
            "pdflatex",
            &["--version"]
        ),
        probe_cli_tool(
            settings.bibtex_executable.as_deref(),
            "bibtex",
            &["--version"]
        ),
        probe_tectonic_tool(),
        probe_python_binary(settings.python_executable.as_deref()),
        probe_cli_tool(settings.pdftoppm_executable.as_deref(), "pdftoppm", &["-v"]),
    );

    let py_exe = resolve_python(settings.python_executable.as_deref());
    let (matplotlib, numpy) = if let Some(ref py) = py_exe {
        tokio::join!(
            probe_python_package(py, "matplotlib"),
            probe_python_package(py, "numpy")
        )
    } else {
        (
            unavailable_status("Python executable not found"),
            unavailable_status("Python executable not found"),
        )
    };

    let pdfium_ok = is_pdfium_available();
    let pdfium = ExternalToolStatus {
        available: pdfium_ok,
        executable: pdfium_ok.then(|| "pdfium dynamic library".to_string()),
        version: None,
        details: if pdfium_ok {
            "Pdfium runtime library loaded".to_string()
        } else {
            "Pdfium dynamic library absent; will use pdftoppm CLI if installed".to_string()
        },
    };

    let has = |opt: &Option<String>, env_var: &str| {
        opt.as_deref().is_some_and(|s| !s.trim().is_empty())
            || std::env::var(env_var).is_ok_and(|s| !s.trim().is_empty())
    };

    let vertex_configured = has(&settings.vertex_ai_project, "VERTEX_AI_PROJECT")
        && has(&settings.vertex_ai_location, "VERTEX_AI_LOCATION");
    let ready_for_full_compile = (pdflatex.available && bibtex.available) || tectonic.available;

    Ok(EnvironmentHealth {
        pdflatex,
        bibtex,
        tectonic,
        python,
        matplotlib,
        numpy,
        pdfium,
        pdftoppm,
        gemini_configured: has(&settings.gemini_api_key, "GEMINI_API_KEY"),
        vertex_configured,
        openai_configured: has(&settings.openai_api_key, "OPENAI_API_KEY"),
        semantic_scholar_configured: has(
            &settings.semantic_scholar_api_key,
            "SEMANTIC_SCHOLAR_API_KEY",
        ),
        tavily_configured: has(&settings.tavily_api_key, "TAVILY_API_KEY"),
        serper_configured: has(&settings.serper_api_key, "SERPER_API_KEY"),
        smtp_configured: settings
            .smtp
            .as_ref()
            .is_some_and(|s| !s.host.is_empty() && !s.password.is_empty()),
        ready_for_full_compile,
    })
}

#[tauri::command]
pub async fn install_builtin_tex_engine(app: AppHandle) -> Result<ExternalToolStatus, String> {
    let target_dir = crate::services::tex_engine::managed_tex_dir();
    let bin_path =
        crate::services::tex_engine::install_builtin_tectonic(&target_dir, None, |prog| {
            let _ = app.emit("tex:install-progress", &prog);
        })
        .await
        .map_err(|e| e.to_string())?;

    let ver = crate::services::tex_engine::probe_tectonic_version(&bin_path).await;
    Ok(ExternalToolStatus {
        available: true,
        executable: Some(bin_path.to_string_lossy().to_string()),
        version: ver.clone(),
        details: ver.unwrap_or_else(|| format!("Installed at {}", bin_path.display())),
    })
}

async fn probe_tectonic_tool() -> ExternalToolStatus {
    let Some(exe) = crate::services::tex_engine::resolve_tectonic_binary() else {
        return unavailable_status(
            "Built-in Tectonic TeX compiler not installed yet (one-click install available)",
        );
    };
    let ver = crate::services::tex_engine::probe_tectonic_version(&exe).await;
    ExternalToolStatus {
        available: ver.is_some(),
        executable: Some(exe.to_string_lossy().to_string()),
        version: ver.clone(),
        details: ver.unwrap_or_else(|| format!("Found tectonic at {}", exe.display())),
    }
}

#[tauri::command]
pub async fn get_paper_orchestra_settings(
    state: State<'_, AppState>,
) -> Result<MaskedOrchestratorSettings, String> {
    let settings = state.paper_orchestra.settings.read().await;
    Ok(mask_settings(&settings))
}

#[tauri::command]
pub async fn save_paper_orchestra_settings(
    state: State<'_, AppState>,
    req: SaveOrchestratorSettingsRequest,
) -> Result<MaskedOrchestratorSettings, String> {
    let mut settings = state.paper_orchestra.settings.write().await;

    let apply_secret = |slot: &mut Option<String>, incoming: Option<String>| {
        if let Some(val) = incoming {
            let trimmed = val.trim();
            if trimmed.is_empty() {
                *slot = None;
            } else {
                *slot = Some(trimmed.to_string());
            }
        }
    };

    apply_secret(&mut settings.gemini_api_key, req.gemini_api_key);
    apply_secret(&mut settings.vertex_ai_project, req.vertex_ai_project);
    apply_secret(&mut settings.vertex_ai_location, req.vertex_ai_location);
    apply_secret(
        &mut settings.vertex_ai_access_token,
        req.vertex_ai_access_token,
    );
    apply_secret(&mut settings.openai_api_key, req.openai_api_key);
    apply_secret(&mut settings.openai_base_url, req.openai_base_url);
    apply_secret(
        &mut settings.semantic_scholar_api_key,
        req.semantic_scholar_api_key,
    );
    apply_secret(&mut settings.tavily_api_key, req.tavily_api_key);
    apply_secret(&mut settings.serper_api_key, req.serper_api_key);
    if let Some(p) = req.web_search_provider {
        settings.web_search_provider = p;
    }
    apply_secret(&mut settings.python_executable, req.python_executable);
    apply_secret(&mut settings.pdflatex_executable, req.pdflatex_executable);
    apply_secret(&mut settings.bibtex_executable, req.bibtex_executable);
    apply_secret(&mut settings.pdftoppm_executable, req.pdftoppm_executable);

    if req.smtp_host.is_some()
        || req.smtp_port.is_some()
        || req.smtp_username.is_some()
        || req.smtp_password.is_some()
        || req.smtp_from_email.is_some()
    {
        let mut cur =
            settings
                .smtp
                .clone()
                .unwrap_or_else(|| crate::domain::paper_orchestra::SmtpConfig {
                    host: String::new(),
                    port: 465,
                    username: String::new(),
                    password: String::new(),
                    from_email: String::new(),
                });
        if let Some(h) = req.smtp_host {
            cur.host = h.trim().to_string();
        }
        if let Some(port) = req.smtp_port {
            cur.port = port;
        }
        if let Some(u) = req.smtp_username {
            cur.username = u.trim().to_string();
        }
        if let Some(pw) = req.smtp_password {
            if !pw.is_empty() {
                cur.password = pw;
            }
        }
        if let Some(from) = req.smtp_from_email {
            cur.from_email = from.trim().to_string();
        }
        settings.smtp = if cur.host.is_empty() { None } else { Some(cur) };
    }

    persist_settings_to_disk(&state.paper_orchestra.config_path, &settings)
        .map_err(|e| format!("Failed saving PaperOrchestra config: {e}"))?;

    Ok(mask_settings(&settings))
}

#[tauri::command]
pub async fn load_cvpr_example(app: AppHandle) -> Result<ExamplePayload, String> {
    load_example_by_id(app, "cvpr_example".to_string()).await
}

#[tauri::command]
pub async fn list_available_examples(app: AppHandle) -> Result<Vec<ExampleDescriptor>, String> {
    let mut out = Vec::new();
    for id in ["cvpr_example", "neurips_example", "acl_example"] {
        if let Some(p) = resolve_resource_path(&app, &format!("resources/examples/{id}.json")) {
            if let Ok(raw) = tokio::fs::read_to_string(&p).await {
                if let Ok(payload) = serde_json::from_str::<ExamplePayload>(&raw) {
                    out.push(ExampleDescriptor {
                        id: id.to_string(),
                        name: payload.name,
                        description: payload.description,
                        template_id: payload.template_id,
                    });
                }
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn load_example_by_id(
    app: AppHandle,
    example_id: String,
) -> Result<ExamplePayload, String> {
    let sanitized: String = example_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    let example_path = resolve_resource_path(&app, &format!("resources/examples/{sanitized}.json"))
        .ok_or_else(|| {
            format!("Bundled example JSON (`resources/examples/{sanitized}.json`) not found.")
        })?;
    let raw = tokio::fs::read_to_string(&example_path)
        .await
        .map_err(|e| format!("Failed reading example file: {e}"))?;
    let mut payload: ExamplePayload =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid example JSON: {e}"))?;

    // Hydrate base64 payloads for local example figures referenced without inline base64
    let parent_dir = example_path.parent().unwrap_or_else(|| Path::new("."));
    for fig in &mut payload.figures {
        if fig.base64_data.is_none() {
            let candidate = parent_dir.join(&fig.filename);
            if candidate.is_file() {
                if let Ok(bytes) = tokio::fs::read(&candidate).await {
                    fig.base64_data = Some(STANDARD.encode(bytes));
                    fig.source_path = Some(candidate);
                }
            }
        }
    }

    Ok(payload)
}

#[tauri::command]
pub async fn list_available_templates(app: AppHandle) -> Result<Vec<TemplateDescriptor>, String> {
    let catalog = [
        (
            "cvpr2025",
            "CVPR 2025 (IEEE/CVF)",
            "Computer Vision",
            "Two-Column",
            "8 pages + Refs",
        ),
        (
            "iclr2025",
            "ICLR 2025 (Conference)",
            "Machine Learning",
            "Single-Column",
            "9-10 pages + Refs",
        ),
        (
            "neurips2025",
            "NeurIPS 2025 (Conference)",
            "Machine Learning",
            "Single-Column",
            "9 pages + Refs",
        ),
        (
            "icml2025",
            "ICML 2025 (Conference)",
            "Machine Learning",
            "Two-Column",
            "8 pages + Refs",
        ),
        (
            "acl2025",
            "ACL / EMNLP 2025 (ARR)",
            "NLP / Computational Linguistics",
            "Two-Column",
            "8 pages + Limitations",
        ),
        (
            "ieee_trans",
            "IEEE Transactions (Journal)",
            "Engineering / IEEE",
            "Two-Column",
            "8-12 pages",
        ),
        (
            "arxiv_preprint",
            "arXiv Preprint (Clean Article)",
            "General Research",
            "Single-Column",
            "Flexible",
        ),
    ];
    let mut out = Vec::new();
    for (id, label, category, column_layout, page_limit) in catalog {
        if let Some(dir) = resolve_resource_path(&app, &format!("templates/{id}")) {
            if dir.is_dir() {
                let guidelines_preview = tokio::fs::read_to_string(dir.join("guidelines.md"))
                    .await
                    .unwrap_or_default();
                out.push(TemplateDescriptor {
                    id: id.to_string(),
                    label: label.to_string(),
                    category: category.to_string(),
                    column_layout: column_layout.to_string(),
                    page_limit: page_limit.to_string(),
                    path: dir,
                    guidelines_preview,
                });
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn run_upstream_research(
    state: State<'_, AppState>,
    app: AppHandle,
    mut req: UpstreamResearchRequest,
) -> Result<UpstreamResearchResult, String> {
    let settings = state.paper_orchestra.settings.read().await.clone();
    let llm = Arc::new(DefaultLlmClient::from_settings(&settings));

    if req.output_dir.is_none() {
        let id = format!("upstream_{}", chrono::Utc::now().format("%Y%m%d_%H%M%S"));
        req.output_dir = Some(
            state
                .paper_orchestra
                .runs_base_dir
                .join(id)
                .join("raw_materials"),
        );
    }

    let (tx, mut rx) = mpsc::unbounded_channel();
    let app_clone = app.clone();
    let fwd = tokio::spawn(async move {
        while let Some(ev) = rx.recv().await {
            emit_pipeline_event(&app_clone, &ev);
        }
    });

    let cancel = CancellationToken::new();
    let researcher =
        DefaultUpstreamResearcher::new(llm, settings.python_executable.clone(), Some(tx));
    let res = researcher
        .run_research(&req, &cancel)
        .await
        .map_err(|e| e.to_string());
    let _ = fwd.await;
    res
}

#[tauri::command]
pub async fn start_paper_pipeline(
    state: State<'_, AppState>,
    app: AppHandle,
    req: StartPaperRunRequest,
) -> Result<StartPaperRunResponse, String> {
    let run_id = req
        .run_id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("run_{}", chrono::Utc::now().format("%Y%m%d_%H%M%S")));

    let run_root = state.paper_orchestra.runs_base_dir.join(&run_id);
    let raw_materials_dir = run_root.join("raw_materials");
    let output_dir = req
        .output_dir
        .clone()
        .unwrap_or_else(|| run_root.join("output"));

    tokio::fs::create_dir_all(raw_materials_dir.join("figures"))
        .await
        .map_err(|e| format!("Failed creating raw materials workspace: {e}"))?;
    tokio::fs::create_dir_all(&output_dir)
        .await
        .map_err(|e| format!("Failed creating output workspace: {e}"))?;

    tokio::fs::write(
        raw_materials_dir.join("idea_sparse.md"),
        req.idea_markdown.as_bytes(),
    )
    .await
    .map_err(|e| format!("Failed saving idea_sparse.md: {e}"))?;
    tokio::fs::write(
        raw_materials_dir.join("experimental_log.md"),
        req.experimental_log_markdown.as_bytes(),
    )
    .await
    .map_err(|e| format!("Failed saving experimental_log.md: {e}"))?;

    // Persist uploaded user figures into raw_materials/figures + info.json
    let mut user_fig_infos = Vec::new();
    let raw_figs_dir = raw_materials_dir.join("figures");
    for fig in &req.uploaded_figures {
        let clean_name = Path::new(&fig.filename)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("figure.png")
            .to_string();
        let target = raw_figs_dir.join(&clean_name);
        if let Some(b64) = &fig.base64_data {
            if let Ok(bytes) = STANDARD.decode(b64) {
                let _ = tokio::fs::write(&target, bytes).await;
            }
        } else if let Some(src) = &fig.source_path {
            if src.is_file() {
                let _ = tokio::fs::copy(src, &target).await;
            }
        }
        if target.is_file() {
            user_fig_infos.push(FigureInfo {
                name: clean_name,
                caption: fig.caption.clone(),
            });
        }
    }
    let _ = tokio::fs::write(
        raw_figs_dir.join("info.json"),
        serde_json::to_string_pretty(&user_fig_infos).unwrap_or_else(|_| "[]".to_string()),
    )
    .await;

    // Resolve template path (built-in id like "cvpr2025" or explicit host folder path)
    let explicit_tpl = PathBuf::from(&req.template_dir_or_id);
    let latex_template_dir = if explicit_tpl.is_dir() {
        explicit_tpl
    } else {
        resolve_resource_path(&app, &format!("templates/{}", req.template_dir_or_id))
            .ok_or_else(|| format!("LaTeX template `{}` not found.", req.template_dir_or_id))?
    };

    let resources_dir = resolve_resource_path(&app, "resources");
    let settings = state.paper_orchestra.settings.read().await.clone();

    let run_config = RunConfig {
        run_id: run_id.clone(),
        raw_materials_dir: raw_materials_dir.clone(),
        output_dir: output_dir.clone(),
        latex_template_dir,
        idea_filename: "idea_sparse.md".to_string(),
        experimental_log_filename: "experimental_log.md".to_string(),
        writer_model_name: req.writer_model_name,
        reflection_model_name: req.reflection_model_name,
        plotting_model_name: req.plotting_model_name,
        image_model_name: req.image_model_name,
        research_cutoff: req.research_cutoff,
        use_plotting: req.use_plotting,
        plotting_max_critic_rounds: req.plotting_max_critic_rounds,
        max_reflections: req.max_reflections,
        max_formatting_loops: req.max_formatting_loops,
        recipient_email: req.recipient_email,
        max_n_tries: Some(3),
        conference_name: None,
    };

    let cancel = CancellationToken::new();
    {
        let mut active = state.paper_orchestra.active_runs.write().await;
        active.insert(run_id.clone(), cancel.clone());
    }

    let active_runs_ref = state.paper_orchestra.active_runs.clone();
    let snapshots_ref = state.paper_orchestra.snapshots.clone();
    let uploaded_clone = req.uploaded_figures.clone();
    let llm = Arc::new(DefaultLlmClient::from_settings(&settings));
    let s2_key = settings
        .semantic_scholar_api_key
        .clone()
        .or_else(|| std::env::var("SEMANTIC_SCHOLAR_API_KEY").ok());
    let scholar = Arc::new(ScholarClient::new(s2_key));
    let options = PipelineExecutionOptions {
        resources_dir,
        s2_delay: Duration::from_secs(1),
    };

    let (tx, mut rx) = mpsc::unbounded_channel();
    let app_events = app.clone();
    tokio::spawn(async move {
        while let Some(ev) = rx.recv().await {
            emit_pipeline_event(&app_events, &ev);
        }
    });

    let run_id_task = run_id.clone();
    tokio::spawn(async move {
        let res = run_single_paper_pipeline(
            llm,
            scholar,
            &run_config,
            &settings,
            &uploaded_clone,
            &options,
            &Some(tx),
            &cancel,
        )
        .await;

        if let Ok(snap) = res {
            let mut snaps = snapshots_ref.write().await;
            snaps.insert(run_id_task.clone(), snap);
        }

        let mut active = active_runs_ref.write().await;
        active.remove(&run_id_task);
    });

    Ok(StartPaperRunResponse {
        run_id,
        raw_materials_dir,
        output_dir,
    })
}

#[tauri::command]
pub async fn cancel_paper_pipeline(
    state: State<'_, AppState>,
    run_id: String,
) -> Result<bool, String> {
    let active = state.paper_orchestra.active_runs.read().await;
    if let Some(tok) = active.get(&run_id) {
        tok.cancel();
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub async fn start_batch_paper_pipeline(
    state: State<'_, AppState>,
    app: AppHandle,
    req: StartBatchRequest,
) -> Result<BatchRunSummary, String> {
    let batch_id = req
        .batch_id
        .unwrap_or_else(|| format!("batch_{}", chrono::Utc::now().format("%Y%m%d_%H%M%S")));
    let settings = state.paper_orchestra.settings.read().await.clone();
    let llm = Arc::new(DefaultLlmClient::from_settings(&settings));
    let s2_key = settings
        .semantic_scholar_api_key
        .clone()
        .or_else(|| std::env::var("SEMANTIC_SCHOLAR_API_KEY").ok());
    let scholar = Arc::new(ScholarClient::new(s2_key));
    let resources_dir = resolve_resource_path(&app, "resources");

    let cancel = CancellationToken::new();
    {
        let mut active = state.paper_orchestra.active_runs.write().await;
        active.insert(batch_id.clone(), cancel.clone());
    }

    let (tx, mut rx) = mpsc::unbounded_channel();
    let app_clone = app.clone();
    let fwd = tokio::spawn(async move {
        while let Some(ev) = rx.recv().await {
            emit_pipeline_event(&app_clone, &ev);
        }
    });

    let batch_log = state
        .paper_orchestra
        .runs_base_dir
        .join(&batch_id)
        .join("paper_writing_log.json");

    let mut cfg = req.base_config;
    cfg.run_id = batch_id.clone();
    let res = run_batch_pipeline(
        llm,
        scholar,
        cfg,
        settings,
        req.entries,
        req.max_workers.unwrap_or(2),
        &batch_log,
        PipelineExecutionOptions {
            resources_dir,
            s2_delay: Duration::from_secs(1),
        },
        Some(tx),
        cancel,
    )
    .await
    .map_err(|e| e.to_string());

    {
        let mut active = state.paper_orchestra.active_runs.write().await;
        active.remove(&batch_id);
    }
    let _ = fwd.await;
    res
}

#[tauri::command]
pub async fn get_pipeline_run_artifacts(
    output_dir: PathBuf,
) -> Result<RunArtifactsSnapshot, String> {
    let run_id = output_dir
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("run")
        .to_string();

    let read_opt_text = |p: PathBuf| std::fs::read_to_string(p).unwrap_or_default();
    let read_opt_json = |p: PathBuf| -> Option<serde_json::Value> {
        let txt = std::fs::read_to_string(p).ok()?;
        serde_json::from_str(&txt).ok()
    };

    let outline: Option<Outline> =
        read_opt_json(output_dir.join("outline.json")).and_then(|v| serde_json::from_value(v).ok());
    let outline_v1: Option<Outline> = read_opt_json(output_dir.join("outline_v1.json"))
        .and_then(|v| serde_json::from_value(v).ok());
    let citation_map: Vec<CitationMapEntry> = read_opt_json(output_dir.join("citation_map.json"))
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    let plotting_results: Vec<PlottingResult> =
        read_opt_json(output_dir.join("plotting_results.json"))
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
    let figures_info: Vec<FigureInfo> = read_opt_json(
        output_dir
            .join("latex_writeup")
            .join("figures")
            .join("info.json"),
    )
    .and_then(|v| serde_json::from_value(v).ok())
    .unwrap_or_default();
    let review_v0: Option<AgentReviewResult> =
        read_opt_json(output_dir.join("peer_reviews").join("review_v0.json"))
            .and_then(|v| serde_json::from_value(v).ok());
    let content_worklog: Vec<ContentWorklogEntry> =
        read_opt_json(output_dir.join("content_refinement_worklog.json"))
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
    let format_worklog: Vec<FormatWorklogEntry> =
        read_opt_json(output_dir.join("format_refinement_worklog.json"))
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
    let time_breakdown: Option<TimeBreakdown> =
        read_opt_json(output_dir.join("time_breakdown.json"))
            .and_then(|v| serde_json::from_value(v).ok());

    let mut v0_grid_images = Vec::new();
    let v0_dir = output_dir.join("snapshots").join("v0");
    if v0_dir.is_dir() {
        if let Ok(entries) = std::fs::read_dir(&v0_dir) {
            for e in entries.flatten() {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) == Some("png") {
                    v0_grid_images.push(p);
                }
            }
        }
        v0_grid_images.sort();
    }

    let final_pdf = output_dir.join("final_paper.pdf");
    let latex_zip = output_dir.join("latex_source.zip");

    Ok(RunArtifactsSnapshot {
        run_id,
        output_dir: output_dir.clone(),
        idea_markdown: read_opt_text(output_dir.join("idea.md")),
        experimental_log_markdown: read_opt_text(output_dir.join("experimental_log.md")),
        outline,
        outline_v1,
        citation_map,
        references_bib: read_opt_text(output_dir.join("references.bib")),
        plotting_results,
        figures_info,
        raw_draft_tex: std::fs::read_to_string(output_dir.join("raw_draft_paper.tex")).ok(),
        final_tex: std::fs::read_to_string(output_dir.join("final_refined_paper.tex")).ok(),
        final_pdf_path: final_pdf.is_file().then_some(final_pdf),
        latex_zip_path: latex_zip.is_file().then_some(latex_zip),
        review_v0,
        v0_grid_images,
        content_worklog,
        format_worklog,
        time_breakdown,
    })
}

#[tauri::command]
pub async fn read_pipeline_binary_file(
    output_dir: PathBuf,
    file_path: PathBuf,
) -> Result<String, String> {
    let canon_dir = tokio::fs::canonicalize(&output_dir)
        .await
        .map_err(|e| format!("Invalid output directory: {e}"))?;
    let canon_file = tokio::fs::canonicalize(&file_path)
        .await
        .map_err(|e| format!("Artifact file not found: {e}"))?;

    if !canon_file.starts_with(&canon_dir) {
        return Err("Access denied: requested file lies outside run output directory.".to_string());
    }
    let bytes = tokio::fs::read(&canon_file)
        .await
        .map_err(|e| format!("Failed reading artifact: {e}"))?;
    Ok(STANDARD.encode(bytes))
}

#[tauri::command]
pub async fn export_latex_zip(output_dir: PathBuf, dest_zip: PathBuf) -> Result<PathBuf, String> {
    let latex_dir = output_dir.join("latex_writeup");
    archive_latex_source(&latex_dir, &dest_zip).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_pipeline_pdf_to_path(
    output_dir: PathBuf,
    source_pdf_name: Option<String>,
    dest_pdf: PathBuf,
) -> Result<PathBuf, String> {
    let name = source_pdf_name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| "final_paper.pdf".to_string());
    let src = output_dir.join(&name);
    let canon_dir = tokio::fs::canonicalize(&output_dir)
        .await
        .map_err(|e| format!("Invalid output directory: {e}"))?;
    let canon_src = tokio::fs::canonicalize(&src)
        .await
        .map_err(|e| format!("Source PDF `{name}` not found: {e}"))?;
    if !canon_src.starts_with(&canon_dir) {
        return Err("Invalid source PDF filename".to_string());
    }
    if let Some(parent) = dest_pdf.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("Failed creating parent folder: {e}"))?;
    }
    tokio::fs::copy(&canon_src, &dest_pdf)
        .await
        .map_err(|e| format!("Failed copying PDF: {e}"))?;
    Ok(dest_pdf)
}

#[tauri::command]
pub async fn run_autorater_agent_review(
    state: State<'_, AppState>,
    pdf_path: PathBuf,
    model_name: Option<String>,
    num_ensemble: Option<usize>,
) -> Result<AgentReviewResult, String> {
    let settings = state.paper_orchestra.settings.read().await.clone();
    let llm = DefaultLlmClient::from_settings(&settings);
    let mut reviewer = AgentReviewer::new(model_name.unwrap_or_else(default_writer_model));
    if let Some(n) = num_ensemble {
        reviewer.num_review_ensemble = n.clamp(1, 5);
    }
    let cancel = CancellationToken::new();
    reviewer
        .perform_review_agentreview(&llm, &pdf_path, None, &cancel)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn run_autorater_citation_f1(
    state: State<'_, AppState>,
    pred_pdf: PathBuf,
    gt_pdf: PathBuf,
    model_name: Option<String>,
) -> Result<CitationF1Result, String> {
    let settings = state.paper_orchestra.settings.read().await.clone();
    let llm = DefaultLlmClient::from_settings(&settings);
    let s2_key = settings
        .semantic_scholar_api_key
        .clone()
        .or_else(|| std::env::var("SEMANTIC_SCHOLAR_API_KEY").ok());
    let eval = CitationF1Evaluator::new(
        model_name.unwrap_or_else(default_writer_model),
        ScholarClient::new(s2_key),
    );
    let cancel = CancellationToken::new();
    eval.evaluate(&llm, &pred_pdf, &gt_pdf, &cancel)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn run_autorater_lit_review(
    state: State<'_, AppState>,
    pdf_path: PathBuf,
    model_name: Option<String>,
    avg_citation_count: Option<usize>,
) -> Result<LitReviewQualityResult, String> {
    let settings = state.paper_orchestra.settings.read().await.clone();
    let llm = DefaultLlmClient::from_settings(&settings);
    let eval = LitReviewQualityEvaluator::new(
        model_name.unwrap_or_else(default_writer_model),
        avg_citation_count,
    );
    let cancel = CancellationToken::new();
    eval.evaluate(&llm, &pdf_path, &cancel)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn run_autorater_sxs(
    state: State<'_, AppState>,
    paper1_pdf: PathBuf,
    paper2_pdf: PathBuf,
    mode: String,
    model_name: Option<String>,
) -> Result<SxsComparisonResult, String> {
    let settings = state.paper_orchestra.settings.read().await.clone();
    let llm = DefaultLlmClient::from_settings(&settings);
    let eval = SideBySideEvaluator::new(model_name.unwrap_or_else(default_writer_model));
    let cancel = CancellationToken::new();
    eval.evaluate(&llm, &paper1_pdf, &paper2_pdf, &mode, &cancel)
        .await
        .map_err(|e| e.to_string())
}

fn emit_pipeline_event(app: &AppHandle, event: &PipelineEvent) {
    let channel = match event {
        PipelineEvent::Log { .. } => "pipeline:log",
        PipelineEvent::Step { .. } => "pipeline:step",
        PipelineEvent::Figure { .. } => "pipeline:figure",
        PipelineEvent::Review { .. } => "pipeline:review",
        PipelineEvent::Complete { .. } => "pipeline:complete",
        PipelineEvent::Error { .. } => "pipeline:error",
    };
    let _ = app.emit(channel, event);
}

fn load_settings_from_disk(path: &Path) -> OrchestratorSettings {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<OrchestratorSettings>(&raw).ok())
        .unwrap_or_default()
}

fn persist_settings_to_disk(path: &Path, settings: &OrchestratorSettings) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(settings)?;
    std::fs::write(path, json.as_bytes())
}

fn mask_settings(s: &OrchestratorSettings) -> MaskedOrchestratorSettings {
    let has = |opt: &Option<String>, env_var: &str| {
        opt.as_deref().is_some_and(|v| !v.trim().is_empty())
            || std::env::var(env_var).is_ok_and(|v| !v.trim().is_empty())
    };
    MaskedOrchestratorSettings {
        has_gemini_api_key: has(&s.gemini_api_key, "GEMINI_API_KEY"),
        has_vertex_ai_config: has(&s.vertex_ai_project, "VERTEX_AI_PROJECT")
            && has(&s.vertex_ai_location, "VERTEX_AI_LOCATION"),
        has_openai_api_key: has(&s.openai_api_key, "OPENAI_API_KEY"),
        has_semantic_scholar_api_key: has(&s.semantic_scholar_api_key, "SEMANTIC_SCHOLAR_API_KEY"),
        has_tavily_api_key: has(&s.tavily_api_key, "TAVILY_API_KEY"),
        has_serper_api_key: has(&s.serper_api_key, "SERPER_API_KEY"),
        has_smtp_password: s.smtp.as_ref().is_some_and(|m| !m.password.is_empty()),
        vertex_ai_project: s.vertex_ai_project.clone(),
        vertex_ai_location: s.vertex_ai_location.clone(),
        openai_base_url: s.openai_base_url.clone(),
        web_search_provider: s.web_search_provider,
        smtp_host: s.smtp.as_ref().map(|m| m.host.clone()),
        smtp_port: s.smtp.as_ref().map_or(465, |m| m.port),
        smtp_username: s.smtp.as_ref().map(|m| m.username.clone()),
        smtp_from_email: s.smtp.as_ref().map(|m| m.from_email.clone()),
        python_executable: s.python_executable.clone(),
        pdflatex_executable: s.pdflatex_executable.clone(),
        bibtex_executable: s.bibtex_executable.clone(),
        pdftoppm_executable: s.pdftoppm_executable.clone(),
    }
}

fn resolve_resource_path(app: &AppHandle, relative: &str) -> Option<PathBuf> {
    if let Ok(res_dir) = app.path().resource_dir() {
        let p = res_dir.join(relative);
        if p.exists() {
            return Some(p);
        }
        // Tauri flattens `../` up-level resources into `_up_` inside bundles
        let up_p = res_dir.join("_up_").join(relative);
        if up_p.exists() {
            return Some(up_p);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for cand in [cwd.join(relative), cwd.join("..").join(relative)] {
            if cand.exists() {
                return Some(cand);
            }
        }
    }
    let manifest_rel = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(relative);
    manifest_rel.exists().then_some(manifest_rel)
}

async fn probe_cli_tool(
    override_path: Option<&str>,
    binary: &str,
    version_args: &[&str],
) -> ExternalToolStatus {
    let exe_opt = override_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .or_else(|| crate::platform::find_in_system_path(binary));

    let Some(exe) = exe_opt else {
        return unavailable_status(&format!("{binary} not found on PATH"));
    };

    let mut cmd = Command::new(&exe);
    cmd.args(version_args);
    let cancel = CancellationToken::new();
    match run_cancellable_command(cmd, Duration::from_secs(5), &cancel).await {
        Ok(out) => {
            let line = out
                .stdout
                .lines()
                .chain(out.stderr.lines())
                .find(|l| !l.trim().is_empty())
                .unwrap_or("Available")
                .trim()
                .to_string();
            ExternalToolStatus {
                available: out.success || !line.is_empty(),
                executable: Some(exe.to_string_lossy().to_string()),
                version: Some(line.clone()),
                details: line,
            }
        }
        Err(e) => unavailable_status(&format!("Probe failed: {e}")),
    }
}

async fn probe_python_binary(override_path: Option<&str>) -> ExternalToolStatus {
    let Some(py) = resolve_python(override_path) else {
        return unavailable_status("python executable not found on PATH");
    };
    let mut cmd = Command::new(&py);
    cmd.arg("--version");
    let cancel = CancellationToken::new();
    match run_cancellable_command(cmd, Duration::from_secs(5), &cancel).await {
        Ok(out) if out.success => {
            let ver = out
                .stdout
                .lines()
                .chain(out.stderr.lines())
                .find(|l| !l.trim().is_empty())
                .unwrap_or("Python")
                .trim()
                .to_string();
            ExternalToolStatus {
                available: true,
                executable: Some(py.to_string_lossy().to_string()),
                version: Some(ver.clone()),
                details: ver,
            }
        }
        _ => unavailable_status("Failed running python --version"),
    }
}

async fn probe_python_package(python: &Path, pkg: &str) -> ExternalToolStatus {
    let mut cmd = Command::new(python);
    cmd.args([
        "-c",
        &format!("import {pkg}; print(getattr({pkg}, '__version__', 'installed'))"),
    ]);
    let cancel = CancellationToken::new();
    match run_cancellable_command(cmd, Duration::from_secs(5), &cancel).await {
        Ok(out) if out.success => {
            let ver = out.stdout.trim().to_string();
            ExternalToolStatus {
                available: true,
                executable: Some(python.to_string_lossy().to_string()),
                version: Some(ver.clone()),
                details: format!("{pkg} {ver}"),
            }
        }
        _ => unavailable_status(&format!("Python package `{pkg}` not installed")),
    }
}

fn unavailable_status(details: &str) -> ExternalToolStatus {
    ExternalToolStatus {
        available: false,
        executable: None,
        version: None,
        details: details.to_string(),
    }
}
