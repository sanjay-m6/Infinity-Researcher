//! Integration tests for PaperOrchestra: full wiremock end-to-end pipeline, concurrent
//! isolated Python plot sandbox, upstream research + OpenAI/Gemini routing + HTTP 400 abort,
//! and template validation / real pdflatex smoke test.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use image::Rgb;
use lopdf::{dictionary, Document, Object, Stream};
use serde_json::{json, Value};
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;
use wiremock::matchers::{header_exists, method, path, path_regex};
use wiremock::{Mock, MockServer, Request, Respond, ResponseTemplate};

use research_paper_scraper_lib::agents::upstream_research::{
    DefaultUpstreamResearcher, UpstreamResearcher,
};
use research_paper_scraper_lib::domain::paper_orchestra::{
    CitationMapEntry, ContentWorklogEntry, FigureInfo, OrchestratorSettings, Outline,
    PlottingResult, RefinementOutcome, RunConfig, TimeBreakdown, UploadedFigureInput,
    UpstreamResearchRequest,
};
use research_paper_scraper_lib::pipeline::orchestrator::{
    run_single_paper_pipeline, PipelineExecutionOptions,
};
use research_paper_scraper_lib::services::latex::compile_latex;
use research_paper_scraper_lib::services::llm::{DefaultLlmClient, LlmClient, LlmError};
use research_paper_scraper_lib::services::plot_sandbox;
use research_paper_scraper_lib::services::scholar::ScholarClient;

fn create_valid_minimal_pdf_bytes(text: &str) -> Vec<u8> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });
    let resources_id = doc.add_object(dictionary! {
        "Font" => dictionary! { "F1" => font_id },
    });
    let safe_text: String = text
        .chars()
        .filter(|c| c.is_ascii() && *c != '(' && *c != ')')
        .collect();
    let stream_data = format!("BT /F1 12 Tf 72 720 Td ({safe_text}) Tj ET");
    let content_id = doc.add_object(Stream::new(dictionary! {}, stream_data.into_bytes()));
    let page_id = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => pages_id,
        "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
        "Contents" => content_id,
        "Resources" => resources_id,
    });
    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => vec![page_id.into()],
            "Count" => 1,
        }),
    );
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);
    let mut buf = Vec::new();
    doc.save_to(&mut buf).expect("save minimal pdf");
    buf
}

/// Creates a tiny local fake `pdflatex` + `bibtex` tool pair inside `bin_dir` that outputs a
/// valid minimal PDF (`paper_work.pdf`) so the full refinement + packaging flow runs cleanly even
/// on hosts without TeX Live / MiKTeX installed.
fn create_mock_tex_tools(bin_dir: &Path) -> (PathBuf, PathBuf) {
    let sample_pdf = bin_dir.join("seed_valid.pdf");
    std::fs::write(
        &sample_pdf,
        create_valid_minimal_pdf_bytes("1 Introduction Review Draft References"),
    )
    .expect("write seed pdf");

    #[cfg(target_os = "windows")]
    {
        let pdflatex_cmd = bin_dir.join("fake_pdflatex.cmd");
        let bibtex_cmd = bin_dir.join("fake_bibtex.cmd");
        let script_pdf = format!(
            "@echo off\r\ncopy /Y \"{}\" \"paper_work.pdf\" >nul\r\nexit /b 0\r\n",
            sample_pdf.display()
        );
        std::fs::write(&pdflatex_cmd, script_pdf).expect("write fake_pdflatex.cmd");
        std::fs::write(&bibtex_cmd, "@echo off\r\nexit /b 0\r\n").expect("write fake_bibtex.cmd");
        (pdflatex_cmd, bibtex_cmd)
    }

    #[cfg(not(target_os = "windows"))]
    {
        use std::os::unix::fs::PermissionsExt;
        let pdflatex_sh = bin_dir.join("fake_pdflatex.sh");
        let bibtex_sh = bin_dir.join("fake_bibtex.sh");
        let script_pdf = format!(
            "#!/bin/sh\ncp \"{}\" \"paper_work.pdf\"\nexit 0\n",
            sample_pdf.display()
        );
        std::fs::write(&pdflatex_sh, script_pdf).expect("write fake_pdflatex.sh");
        std::fs::write(&bibtex_sh, "#!/bin/sh\nexit 0\n").expect("write fake_bibtex.sh");
        for p in [&pdflatex_sh, &bibtex_sh] {
            let mut perms = std::fs::metadata(p).expect("meta").permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(p, perms).expect("chmod");
        }
        (pdflatex_sh, bibtex_sh)
    }
}

struct PipelineMockResponder;

impl Respond for PipelineMockResponder {
    fn respond(&self, request: &Request) -> ResponseTemplate {
        let body_str = String::from_utf8_lossy(&request.body);
        let gemini_wrap = |text: String| -> ResponseTemplate {
            ResponseTemplate::new(200).set_body_json(json!({
                "candidates": [{
                    "content": {
                        "parts": [{ "text": text }]
                    }
                }]
            }))
        };

        if body_str.contains("research outline JSON") {
            let outline = json!({
                "plotting_plan": [{
                    "figure_id": "ablation_curve",
                    "title": "Top-1 Accuracy vs Token Keep Ratio",
                    "plot_type": "plot",
                    "data_source": "experimental_log.md",
                    "objective": "Show Pareto curve across keep ratios.",
                    "aspect_ratio": "16:9"
                }],
                "intro_related_work_plan": {
                    "introduction_strategy": {
                        "hook_hypothesis": "Video transformers incur high quadratic cost.",
                        "problem_gap_hypothesis": "Uniform pruning drops motion boundaries.",
                        "search_directions": ["video vision transformer efficient token pruning"]
                    },
                    "related_work_strategy": {
                        "overview": "Categorized into spatial pruning and temporal merging.",
                        "subsections": [{
                            "subsection_title": "Token Pruning in Video Transformers",
                            "methodology_cluster": "Sparse Token Selection",
                            "sota_investigation_mission": "Compare STTS and ToMe.",
                            "limitation_hypothesis": "Fixed ratios ignore motion bursts.",
                            "limitation_search_queries": ["ToMe token merging VideoMAE"],
                            "bridge_to_our_method": "TSAM dynamically adapts frame budgets."
                        }]
                    }
                },
                "section_plan": [{
                    "section_title": "Methodology",
                    "subsections": [
                        {
                            "subsection_title": "Motion Gate",
                            "content_bullets": ["Cosine delta frame scoring."],
                            "citation_hints": ["research paper or technical report introducing 'VideoMAE'"]
                        },
                        {
                            "subsection_title": "Gumbel Top-K Selector",
                            "content_bullets": ["Straight-through budget loss."],
                            "citation_hints": []
                        }
                    ]
                }]
            });
            return gemini_wrap(format!("```json\n{}\n```", outline));
        }

        if body_str.contains("Research Cutoff (YYYY-MM)") {
            let disc = json!({
                "section_name": "Discovery",
                "candidates": [{
                    "title": "VideoMAE: Masked Autoencoders are Data-Efficient Learners for Self-Supervised Video Pre-Training",
                    "year": 2022,
                    "reason": "Core backbone baseline used in experiments"
                }]
            });
            return gemini_wrap(format!("```json\n{}\n```", disc));
        }

        if body_str.contains("Modify the provided LaTeX template to write ONLY") {
            return gemini_wrap(
                "```latex\n\\documentclass{article}\n\\usepackage[capitalize]{cleveref}\n\\begin{document}\n\\section{Introduction}\nDense transformers are costly \\cite{Tong2022VideoMAEMasked}.\n\\section{Related Work}\nBuilds on \\cite{Tong2022VideoMAEMasked}.\n\\end{document}\n```"
                    .to_string(),
            );
        }

        if body_str.contains("complete visual specification") {
            return gemini_wrap(
                "Line curve with x=[0.25, 0.50, 0.75], y=[78.4, 81.6, 81.7], navy #0072B2, gridlines.".to_string(),
            );
        }

        if body_str.contains("Academic Design Director") {
            return gemini_wrap(
                "Styled publication plot: Okabe-Ito navy #0072B2, clean Helvetica 11pt labels, top/right spines hidden.".to_string(),
            );
        }

        if body_str.contains("Python script using `matplotlib`") {
            let py = "```python\nimport matplotlib.pyplot as plt\nfig, ax = plt.subplots(figsize=(6, 3.5))\nax.plot([0.25, 0.50, 0.75], [78.4, 81.6, 81.7], marker='o', color='#0072B2')\nax.set_xlabel('Keep Ratio')\nax.set_ylabel('Top-1 Acc (%)')\nplt.savefig('output.jpg', dpi=150, bbox_inches='tight')\n```";
            return gemini_wrap(py.to_string());
        }

        if body_str.contains("Figure Critic") {
            return gemini_wrap(
                "```json\n{\"critic_suggestions\": \"No changes needed.\", \"revised_description\": \"Finalized clean curve\"}\n```".to_string(),
            );
        }

        if body_str.contains("Write a publication-ready caption") {
            return gemini_wrap("Kinetics-400 accuracy curve across retention ratios.".to_string());
        }

        if body_str.contains("Complete the ENTIRE LaTeX manuscript") {
            return gemini_wrap(
                "```latex\n\\documentclass{article}\n\\usepackage{booktabs}\n\\usepackage{graphicx}\n\\usepackage[capitalize]{cleveref}\n\\begin{document}\n\\title{TSAM}\n\\begin{abstract}Adaptive masking.\\end{abstract}\n\\section{Introduction}See \\cite{Tong2022VideoMAEMasked}.\\section{Method}Eq 1.\\section{Experiments}\\includegraphics[width=0.9\\linewidth]{figures/ablation_curve.jpg}\\includegraphics[width=0.9\\linewidth]{figures/user_overview.png}\\bibliography{references}\\appendix\\section{Extra}Details.\n\\end{document}\n```"
                    .to_string(),
            );
        }

        if body_str.contains("Evaluate the attached research paper PDF") {
            // Return score 6 on initial draft (or refined v1 -> check body text vs iteration!)
            // Since PDF is mock bytes containing "Review Draft", return Overall=6 or 8 depending on header hint or ensemble call:
            let review = json!({
                "Summary": "Solid contribution.",
                "Strengths": ["Clear formulation"],
                "Weaknesses": ["Needs clearer ablation table"],
                "Originality": 3,
                "Quality": 3,
                "Clarity": 3,
                "Significance": 3,
                "Questions": ["What is the memory overhead?"],
                "Limitations": ["Evaluated on 2 benchmarks."],
                "Ethical Concerns": false,
                "Soundness": 3,
                "Presentation": 3,
                "Contribution": 3,
                "Overall": 6,
                "Confidence": 4,
                "Decision": "Accept"
            });
            return gemini_wrap(format!("```json\n{}\n```", review));
        }

        if body_str.contains("Senior Area Chair synthesizing multiple independent") {
            let meta = json!({
                "Summary": "Synthesized solid review.",
                "Strengths": ["Clear formulation"],
                "Weaknesses": ["Minor table formatting"],
                "Originality": 3,
                "Quality": 3,
                "Clarity": 3,
                "Significance": 3,
                "Questions": [],
                "Limitations": [],
                "Ethical Concerns": false,
                "Soundness": 3,
                "Presentation": 3,
                "Contribution": 3,
                "Overall": 6,
                "Confidence": 4,
                "Decision": "Accept"
            });
            return gemini_wrap(format!("```json\n{}\n```", meta));
        }

        if body_str.contains("Revise the current LaTeX paper") {
            return gemini_wrap(
                r#"```json
{
  "addressed_weaknesses": ["Clarified ablation table and memory discussion"],
  "integrated_answers": ["Added overhead note in Section 4"],
  "actions_taken": ["Updated Table 1 booktabs caption"]
}
```

```latex
\documentclass{article}
\usepackage[capitalize]{cleveref}
\begin{document}
\section{Introduction}
Refined V1 paper with \cite{Tong2022VideoMAEMasked}.
\end{document}
```"#
                    .to_string(),
            );
        }

        gemini_wrap("{}".to_string())
    }
}

#[tokio::test]
async fn end_to_end_pipeline_with_wiremock_servers() {
    let llm_server = MockServer::start().await;
    let s2_server = MockServer::start().await;

    Mock::given(method("POST"))
        .and(path_regex(r"/models/.*:generateContent"))
        .respond_with(PipelineMockResponder)
        .mount(&llm_server)
        .await;

    Mock::given(method("GET"))
        .and(path("/graph/v1/paper/search"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "data": [{
                "paperId": "s2_videomae_2022",
                "title": "VideoMAE: Masked Autoencoders are Data-Efficient Learners for Self-Supervised Video Pre-Training",
                "authors": [{"name": "Zhan Tong"}, {"name": "Yibing Song"}],
                "venue": "NeurIPS",
                "year": 2022,
                "abstract": "We show that video masked autoencoders are data-efficient learners for self-supervised video pre-training.",
                "citationCount": 1420,
                "journal": null,
                "publicationDate": "2022-03-23"
            }]
        })))
        .mount(&s2_server)
        .await;

    let tmp = tempfile::tempdir().expect("tempdir");
    let raw_dir = tmp.path().join("raw_materials");
    let out_dir = tmp.path().join("output");
    let tpl_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("templates")
        .join("cvpr2025");
    let mock_bin_dir = tmp.path().join("mock_tex_bin");
    std::fs::create_dir_all(raw_dir.join("figures")).expect("mkdir raw figs");
    std::fs::create_dir_all(&mock_bin_dir).expect("mkdir tex bin");

    std::fs::write(
        raw_dir.join("idea_sparse.md"),
        "# TSAM\nAdaptive spatio-temporal masking.",
    )
    .expect("write idea");
    std::fs::write(
        raw_dir.join("experimental_log.md"),
        "# Log\nTSAM rho=0.50 -> 81.6% Top-1 @ 86.6 GFLOPs.",
    )
    .expect("write log");

    let user_fig_path = raw_dir.join("figures").join("user_overview.png");
    std::fs::write(&user_fig_path, b"PNG_FAKE_BYTES").expect("write user fig");
    let uploaded_figures = vec![UploadedFigureInput {
        filename: "user_overview.png".to_string(),
        caption: "User uploaded system diagram".to_string(),
        source_path: Some(user_fig_path),
        base64_data: None,
    }];

    let (fake_pdflatex, fake_bibtex) = create_mock_tex_tools(&mock_bin_dir);
    let settings = OrchestratorSettings {
        gemini_api_key: Some("mock-gemini-key".to_string()),
        pdflatex_executable: Some(fake_pdflatex.to_string_lossy().to_string()),
        bibtex_executable: Some(fake_bibtex.to_string_lossy().to_string()),
        ..Default::default()
    };

    let llm = Arc::new(
        DefaultLlmClient::from_settings(&settings).with_test_overrides(
            Some(llm_server.uri()),
            None,
            Duration::from_millis(5),
            None,
        ),
    );
    let scholar = Arc::new(ScholarClient::with_base_url(
        format!("{}/graph/v1", s2_server.uri()),
        None,
    ));

    let config = RunConfig {
        run_id: "test_e2e_wiremock".to_string(),
        raw_materials_dir: raw_dir,
        output_dir: out_dir.clone(),
        latex_template_dir: tpl_dir,
        idea_filename: "idea_sparse.md".to_string(),
        experimental_log_filename: "experimental_log.md".to_string(),
        writer_model_name: "gemini-3.1-pro-preview".to_string(),
        reflection_model_name: "gemini-3.1-pro-preview".to_string(),
        plotting_model_name: "gemini-3.1-pro-preview".to_string(),
        image_model_name: "gemini-3-pro-image-preview".to_string(),
        research_cutoff: "2025-03".to_string(),
        use_plotting: true,
        plotting_max_critic_rounds: 2,
        max_reflections: 1,
        max_formatting_loops: 1,
        recipient_email: None,
        max_n_tries: Some(1),
        conference_name: Some("CVPR".to_string()),
    };

    let cancel = CancellationToken::new();
    let snapshot = run_single_paper_pipeline(
        llm,
        scholar,
        &config,
        &settings,
        &uploaded_figures,
        &PipelineExecutionOptions {
            resources_dir: Some(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("..")
                    .join("resources"),
            ),
            s2_delay: Duration::from_millis(1),
        },
        &None,
        &cancel,
    )
    .await
    .expect("full wiremock pipeline succeeds");

    // Verify every required pipeline artifact on disk & in snapshot
    assert!(out_dir.join("outline.json").is_file());
    assert!(out_dir.join("outline_v1.json").is_file());
    assert!(out_dir.join("references.bib").is_file());
    assert!(out_dir.join("citation_map.json").is_file());
    assert!(out_dir.join("plotting_results.json").is_file());
    assert!(out_dir
        .join("latex_writeup")
        .join("figures")
        .join("info.json")
        .is_file());
    assert!(out_dir.join("raw_draft_paper.tex").is_file());
    assert!(out_dir.join("content_refinement_worklog.json").is_file());
    assert!(out_dir.join("format_refinement_worklog.json").is_file());
    assert!(out_dir.join("final_refined_paper.tex").is_file());
    assert!(out_dir.join("final_paper.pdf").is_file());
    assert!(out_dir.join("latex_source.zip").is_file());
    assert!(out_dir.join("time_breakdown.json").is_file());

    let _: Outline = serde_json::from_str(
        &std::fs::read_to_string(out_dir.join("outline.json")).expect("read outline"),
    )
    .expect("valid outline.json");
    let v1: Outline = serde_json::from_str(
        &std::fs::read_to_string(out_dir.join("outline_v1.json")).expect("read v1"),
    )
    .expect("valid outline_v1.json");
    assert!(v1.section_plan[0].subsections[0].citation_hints.is_none());

    let cmap: Vec<CitationMapEntry> = serde_json::from_str(
        &std::fs::read_to_string(out_dir.join("citation_map.json")).expect("read cmap"),
    )
    .expect("valid citation_map.json");
    assert_eq!(cmap.len(), 1);
    assert_eq!(cmap[0].citation_key, "Tong2022VideoMAEMasked");

    let plot_res: Vec<PlottingResult> = serde_json::from_str(
        &std::fs::read_to_string(out_dir.join("plotting_results.json")).expect("read plot_res"),
    )
    .expect("valid plotting_results.json");
    assert_eq!(plot_res.len(), 1);

    let fig_info: Vec<FigureInfo> = serde_json::from_str(
        &std::fs::read_to_string(
            out_dir
                .join("latex_writeup")
                .join("figures")
                .join("info.json"),
        )
        .expect("read info.json"),
    )
    .expect("valid figures/info.json");
    let names: HashSet<&str> = fig_info.iter().map(|f| f.name.as_str()).collect();
    assert!(names.contains("user_overview.png"));
    assert!(names.contains("ablation_curve.jpg"));

    let worklog: Vec<ContentWorklogEntry> = serde_json::from_str(
        &std::fs::read_to_string(out_dir.join("content_refinement_worklog.json"))
            .expect("read worklog"),
    )
    .expect("valid content worklog");
    assert_eq!(worklog.len(), 1);
    assert_eq!(
        worklog[0].outcome,
        RefinementOutcome::AcceptedNeutralImprovement
    );
    assert!(snapshot.time_breakdown.is_some());
    let _: TimeBreakdown = serde_json::from_str(
        &std::fs::read_to_string(out_dir.join("time_breakdown.json")).expect("read time breakdown"),
    )
    .expect("valid time_breakdown.json");
}

#[tokio::test]
async fn concurrent_plot_sandbox_five_parallel_tasks_zero_bleed() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let cases = [
        ("r", "#FF0000", Rgb([255u8, 0, 0])),
        ("g", "#00FF00", Rgb([0u8, 255, 0])),
        ("b", "#0000FF", Rgb([0u8, 0, 255])),
        ("y", "#FFFF00", Rgb([255u8, 255, 0])),
        ("m", "#FF00FF", Rgb([255u8, 0, 255])),
    ];

    let mut set = JoinSet::new();
    for (idx, (tag, hex, expected_rgb)) in cases.into_iter().enumerate() {
        let dest = tmp.path().join(format!("parallel_plot_{idx}_{tag}.jpg"));
        set.spawn(async move {
            let script = format!(
                "import matplotlib.pyplot as plt\nfig = plt.figure(figsize=(3, 3), facecolor='{hex}')\nax = fig.add_axes([0, 0, 1, 1])\nax.set_facecolor('{hex}')\nax.set_xticks([])\nax.set_yticks([])\nplt.savefig('output.jpg', dpi=100, facecolor='{hex}')\n"
            );
            let cancel = CancellationToken::new();
            let res = plot_sandbox::run_plot_script(
                &script,
                Some(&dest),
                None,
                Duration::from_secs(30),
                &cancel,
            )
            .await
            .expect("plot sandbox task succeeds");
            (dest, expected_rgb, res.jpeg_bytes.len())
        });
    }

    while let Some(joined) = set.join_next().await {
        let (dest, expected, byte_len) = joined.expect("task join ok");
        assert!(byte_len > 500);
        let img = image::open(&dest).expect("open generated jpg").into_rgb8();
        let center = *img.get_pixel(img.width() / 2, img.height() / 2);
        // JPEG quantization tolerance within +/- 20 per channel
        let dr = center[0].abs_diff(expected[0]);
        let dg = center[1].abs_diff(expected[1]);
        let db = center[2].abs_diff(expected[2]);
        assert!(
            dr < 20 && dg < 20 && db < 20,
            "Cross-plot bleed detected for {dest:?}: got {center:?}, expected ~{expected:?}"
        );
    }
}

#[tokio::test]
async fn upstream_research_and_llm_retry_and_http_400_abort() {
    let mock_server = MockServer::start().await;

    // 1. HTTP 400 INVALID_ARGUMENT must abort immediately on attempt 1 (expects = 1)
    Mock::given(method("POST"))
        .and(path("/models/gemini-abort-test:generateContent"))
        .respond_with(
            ResponseTemplate::new(400).set_body_json(json!({
                "error": { "status": "INVALID_ARGUMENT", "message": "maximum number of tokens allowed exceeded" }
            })),
        )
        .expect(1)
        .mount(&mock_server)
        .await;

    // 2. OpenAI o3 reasoning route must use "developer" role and omit temperature
    Mock::given(method("POST"))
        .and(path("/chat/completions"))
        .and(header_exists("authorization"))
        .respond_with(|req: &Request| {
            let v: Value = serde_json::from_slice(&req.body).expect("json body");
            assert_eq!(v["messages"][0]["role"], "developer");
            assert!(v.get("temperature").is_none());
            ResponseTemplate::new(200).set_body_json(json!({
                "choices": [{ "message": { "content": "{\"status\":\"ok\"}" } }]
            }))
        })
        .mount(&mock_server)
        .await;

    // 3. Upstream research mocks for Gemini hypothesis & synthesis
    Mock::given(method("POST"))
        .and(path("/models/gemini-upstream-test:generateContent"))
        .respond_with(|req: &Request| {
            let body = String::from_utf8_lossy(&req.body);
            let txt = if body.contains("Distill") || body.contains("Synthesize") {
                r##"```json
{
  "idea_markdown": "# Synthetic Idea\\nValidated upstream hypothesis.",
  "experimental_log_markdown": "# Experimental Log\\nMean value measured: 42.5."
}
```"##.to_string()
            } else {
                r#"```json
{
  "hypothesis": "Vector mean converges to 42.5",
  "python_code": "import numpy as np\nvals = np.array([42.0, 43.0])\nprint('MEAN:', float(vals.mean()))\n"
}
```"#.to_string()
            };
            ResponseTemplate::new(200).set_body_json(json!({
                "candidates": [{ "content": { "parts": [{ "text": txt }] } }]
            }))
        })
        .mount(&mock_server)
        .await;

    let settings = OrchestratorSettings {
        gemini_api_key: Some("k-gem".to_string()),
        openai_api_key: Some("k-oai".to_string()),
        ..Default::default()
    };
    let llm = Arc::new(
        DefaultLlmClient::from_settings(&settings).with_test_overrides(
            Some(mock_server.uri()),
            Some(mock_server.uri()),
            Duration::from_millis(5),
            None,
        ),
    );
    let cancel = CancellationToken::new();

    // Assert immediate HTTP 400 abort (wiremock `.expect(1)` enforces single call)
    let err = llm
        .generate_text("gemini-abort-test", None, "hello", 0.2, &cancel)
        .await
        .expect_err("HTTP 400 must fail immediately");
    assert!(matches!(
        err,
        LlmError::NonRetryableClientError { status: 400, .. }
    ));

    // Assert o3 reasoning model maps system -> developer and omits temperature
    let o3_out = llm
        .generate_text(
            "o3-mini",
            Some("System instruction"),
            "User task",
            0.7,
            &cancel,
        )
        .await
        .expect("o3 call succeeds");
    assert!(o3_out.contains("ok"));

    // Assert UpstreamResearcher executes python script and outputs idea.md + experimental_log.md
    let tmp = tempfile::tempdir().expect("tempdir");
    let raw_out = tmp.path().join("upstream_out");
    let researcher = DefaultUpstreamResearcher::new(llm, None, None);
    let res = researcher
        .run_research(
            &UpstreamResearchRequest {
                topic: "Mean estimation".to_string(),
                seed_context: "Synthetic benchmark".to_string(),
                model_name: "gemini-upstream-test".to_string(),
                max_iterations: 1,
                run_experiments: true,
                output_dir: Some(raw_out.clone()),
            },
            &cancel,
        )
        .await
        .expect("upstream researcher succeeds");

    assert_eq!(res.scripts.len(), 1);
    assert!(res.scripts[0].success);
    assert!(res.scripts[0].stdout.contains("42.5"));
    assert!(raw_out.join("idea_sparse.md").is_file());
    assert!(raw_out.join("experimental_log.md").is_file());
}

#[tokio::test]
async fn real_tex_templates_smoke_test() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    let cvpr_dir = root.join("templates").join("cvpr2025");
    let iclr_dir = root.join("templates").join("iclr2025");

    for file in [
        "template.tex",
        "guidelines.md",
        "preamble.tex",
        "cvpr.sty",
        "ieeenat_fullname.bst",
        "references.bib",
    ] {
        assert!(cvpr_dir.join(file).is_file(), "Missing cvpr2025/{file}");
    }

    for file in [
        "template.tex",
        "guidelines.md",
        "iclr2025_conference.sty",
        "iclr2025_conference.bst",
        "math_commands.tex",
        "natbib.sty",
        "fancyhdr.sty",
    ] {
        assert!(iclr_dir.join(file).is_file(), "Missing iclr2025/{file}");
    }

    for extra in [
        "neurips2025",
        "icml2025",
        "acl2025",
        "ieee_trans",
        "arxiv_preprint",
    ] {
        let dir = root.join("templates").join(extra);
        assert!(
            dir.join("template.tex").is_file(),
            "Missing {extra}/template.tex"
        );
        assert!(
            dir.join("guidelines.md").is_file(),
            "Missing {extra}/guidelines.md"
        );
        assert!(
            dir.join("references.bib").is_file(),
            "Missing {extra}/references.bib"
        );
    }

    for example in [
        "cvpr_example.json",
        "neurips_example.json",
        "acl_example.json",
    ] {
        assert!(
            root.join("resources")
                .join("examples")
                .join(example)
                .is_file(),
            "Missing resources/examples/{example}"
        );
    }

    let has_pdflatex =
        research_paper_scraper_lib::platform::find_in_system_path("pdflatex").is_some();
    let has_bibtex = research_paper_scraper_lib::platform::find_in_system_path("bibtex").is_some();

    if !has_pdflatex || !has_bibtex {
        eprintln!(
            "Skipping real pdflatex/bibtex compilation check (pdflatex={has_pdflatex}, bibtex={has_bibtex})."
        );
        return;
    }

    let tmp = tempfile::tempdir().expect("tempdir");
    for (name, src_dir) in [("cvpr2025", &cvpr_dir), ("iclr2025", &iclr_dir)] {
        let work = tmp.path().join(name);
        std::fs::create_dir_all(&work).expect("mkdir");
        for entry in std::fs::read_dir(src_dir).expect("read tpl dir") {
            let p = entry.expect("entry").path();
            if p.is_file() {
                std::fs::copy(&p, work.join(p.file_name().expect("fname"))).expect("copy");
            }
        }
        let pdf_out = work.join("compiled_template.pdf");
        let cancel = CancellationToken::new();
        let rep = compile_latex(
            &work,
            &pdf_out,
            "template",
            None,
            None,
            Duration::from_secs(30),
            &cancel,
        )
        .await
        .expect("compile_latex invoke");
        assert!(
            rep.success,
            "Template {name} failed real pdflatex compile:\n{}",
            rep.logs
        );
    }
}
