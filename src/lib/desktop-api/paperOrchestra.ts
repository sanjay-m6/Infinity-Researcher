import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriEnvironment, normalizeCommandError } from "../tauri-bridge";
import type {
  AgentReviewResult,
  CitationF1Result,
  EnvironmentHealth,
  ExampleDescriptor,
  ExamplePayload,
  ExternalToolStatus,
  LitReviewQualityResult,
  MaskedOrchestratorSettings,
  PipelineEvent,
  RunArtifactsSnapshot,
  SaveOrchestratorSettingsRequest,
  StartPaperRunRequest,
  StartPaperRunResponse,
  SxsComparisonResult,
  TemplateDescriptor,
  TexInstallProgress,
  UpstreamResearchRequest,
  UpstreamResearchResult,
} from "../../types/pipeline";

async function callCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    const parsed = normalizeCommandError(err);
    throw new Error(parsed.message || `Command ${cmd} failed`, { cause: err });
  }
}

export async function checkPaperOrchestraHealth(): Promise<EnvironmentHealth> {
  if (!isTauriEnvironment()) {
    const unavailable = {
      available: false,
      executable: null,
      version: null,
      details: "Browser preview mode — host binaries unavailable",
    };
    return {
      pdflatex: unavailable,
      bibtex: unavailable,
      tectonic: unavailable,
      python: unavailable,
      matplotlib: unavailable,
      numpy: unavailable,
      pdfium: unavailable,
      pdftoppm: unavailable,
      gemini_configured: false,
      vertex_configured: false,
      openai_configured: false,
      semantic_scholar_configured: false,
      tavily_configured: false,
      serper_configured: false,
      smtp_configured: false,
      ready_for_full_compile: false,
    };
  }
  return callCmd<EnvironmentHealth>("check_paper_orchestra_health");
}

export async function installBuiltinTexEngine(): Promise<ExternalToolStatus> {
  if (!isTauriEnvironment()) {
    throw new Error("Installing the built-in TeX compiler requires the desktop Tauri backend.");
  }
  return callCmd<ExternalToolStatus>("install_builtin_tex_engine");
}

export async function subscribeTexInstallProgress(
  handler: (progress: TexInstallProgress) => void
): Promise<() => void> {
  if (!isTauriEnvironment()) {
    return () => {};
  }
  return listen<TexInstallProgress>("tex:install-progress", (ev) => {
    handler(ev.payload);
  });
}

export async function getPaperOrchestraSettings(): Promise<MaskedOrchestratorSettings> {
  if (!isTauriEnvironment()) {
    return {
      has_gemini_api_key: false,
      has_vertex_ai_config: false,
      has_openai_api_key: false,
      has_semantic_scholar_api_key: false,
      has_tavily_api_key: false,
      has_serper_api_key: false,
      has_smtp_password: false,
      vertex_ai_project: null,
      vertex_ai_location: null,
      openai_base_url: null,
      web_search_provider: "auto",
      smtp_host: null,
      smtp_port: 465,
      smtp_username: null,
      smtp_from_email: null,
      python_executable: null,
      pdflatex_executable: null,
      bibtex_executable: null,
      pdftoppm_executable: null,
    };
  }
  return callCmd<MaskedOrchestratorSettings>("get_paper_orchestra_settings");
}

export async function savePaperOrchestraSettings(
  req: SaveOrchestratorSettingsRequest
): Promise<MaskedOrchestratorSettings> {
  if (!isTauriEnvironment()) {
    return getPaperOrchestraSettings();
  }
  return callCmd<MaskedOrchestratorSettings>("save_paper_orchestra_settings", { req });
}

export async function loadCvprExample(): Promise<ExamplePayload> {
  if (!isTauriEnvironment()) {
    throw new Error("Loading bundled examples requires the desktop Tauri backend.");
  }
  return callCmd<ExamplePayload>("load_cvpr_example");
}

export async function listAvailableExamples(): Promise<ExampleDescriptor[]> {
  if (!isTauriEnvironment()) {
    return [
      {
        id: "cvpr_example",
        name: "TSAM — Video ViT Token Masking",
        description: "CVPR 2025 empirical vision benchmark",
        template_id: "cvpr2025",
      },
      {
        id: "neurips_example",
        name: "SpecTree — Speculative Decoding",
        description: "NeurIPS 2025 LLM inference benchmark",
        template_id: "neurips2025",
      },
      {
        id: "acl_example",
        name: "ClaimGround — RAG Hallucination Audit",
        description: "ACL 2025 NLP attribution benchmark",
        template_id: "acl2025",
      },
    ];
  }
  return callCmd<ExampleDescriptor[]>("list_available_examples");
}

export async function loadExampleById(exampleId: string): Promise<ExamplePayload> {
  if (!isTauriEnvironment()) {
    throw new Error("Loading bundled examples requires the desktop Tauri backend.");
  }
  return callCmd<ExamplePayload>("load_example_by_id", { exampleId });
}

export async function listAvailableTemplates(): Promise<TemplateDescriptor[]> {
  if (!isTauriEnvironment()) {
    return [
      {
        id: "cvpr2025",
        label: "CVPR 2025 (IEEE/CVF)",
        category: "Computer Vision",
        column_layout: "Two-Column",
        page_limit: "8 pages + Refs",
        path: "cvpr2025",
        guidelines_preview: "Max 8 pages main body.",
      },
      {
        id: "iclr2025",
        label: "ICLR 2025 (Conference)",
        category: "Machine Learning",
        column_layout: "Single-Column",
        page_limit: "9-10 pages + Refs",
        path: "iclr2025",
        guidelines_preview: "Max 9-10 pages main body.",
      },
      {
        id: "neurips2025",
        label: "NeurIPS 2025 (Conference)",
        category: "Machine Learning",
        column_layout: "Single-Column",
        page_limit: "9 pages + Refs",
        path: "neurips2025",
        guidelines_preview: "Max 9 pages main body.",
      },
      {
        id: "icml2025",
        label: "ICML 2025 (Conference)",
        category: "Machine Learning",
        column_layout: "Two-Column",
        page_limit: "8 pages + Refs",
        path: "icml2025",
        guidelines_preview: "Max 8 pages main body.",
      },
      {
        id: "acl2025",
        label: "ACL / EMNLP 2025 (ARR)",
        category: "NLP / Computational Linguistics",
        column_layout: "Two-Column",
        page_limit: "8 pages + Limitations",
        path: "acl2025",
        guidelines_preview: "Max 8 pages + mandatory Limitations.",
      },
      {
        id: "ieee_trans",
        label: "IEEE Transactions (Journal)",
        category: "Engineering / IEEE",
        column_layout: "Two-Column",
        page_limit: "8-12 pages",
        path: "ieee_trans",
        guidelines_preview: "IEEEtran two-column journal layout.",
      },
      {
        id: "arxiv_preprint",
        label: "arXiv Preprint (Clean Article)",
        category: "General Research",
        column_layout: "Single-Column",
        page_limit: "Flexible",
        path: "arxiv_preprint",
        guidelines_preview: "Single-column preprint.",
      },
    ];
  }
  return callCmd<TemplateDescriptor[]>("list_available_templates");
}

export async function runUpstreamResearch(
  req: UpstreamResearchRequest
): Promise<UpstreamResearchResult> {
  if (!isTauriEnvironment()) {
    throw new Error("Upstream research execution requires the desktop Tauri backend.");
  }
  return callCmd<UpstreamResearchResult>("run_upstream_research", { req });
}

export async function startPaperPipeline(
  req: StartPaperRunRequest
): Promise<StartPaperRunResponse> {
  if (!isTauriEnvironment()) {
    throw new Error("Running PaperOrchestra requires the desktop Tauri backend.");
  }
  return callCmd<StartPaperRunResponse>("start_paper_pipeline", { req });
}

export async function cancelPaperPipeline(runId: string): Promise<boolean> {
  if (!isTauriEnvironment()) {
    return false;
  }
  return callCmd<boolean>("cancel_paper_pipeline", { runId });
}

export async function getPipelineRunArtifacts(
  outputDir: string
): Promise<RunArtifactsSnapshot> {
  return callCmd<RunArtifactsSnapshot>("get_pipeline_run_artifacts", { outputDir });
}

export async function readPipelineBinaryFile(
  outputDir: string,
  filePath: string
): Promise<string> {
  return callCmd<string>("read_pipeline_binary_file", { outputDir, filePath });
}

export async function exportLatexZip(outputDir: string, destZip: string): Promise<string> {
  return callCmd<string>("export_latex_zip", { outputDir, destZip });
}

export async function savePipelinePdfToPath(
  outputDir: string,
  destPdf: string,
  sourcePdfName?: string
): Promise<string> {
  return callCmd<string>("save_pipeline_pdf_to_path", {
    outputDir,
    sourcePdfName,
    destPdf,
  });
}

export async function runAutoraterAgentReview(
  pdfPath: string,
  modelName?: string,
  numEnsemble?: number
): Promise<AgentReviewResult> {
  return callCmd<AgentReviewResult>("run_autorater_agent_review", {
    pdfPath,
    modelName,
    numEnsemble,
  });
}

export async function runAutoraterCitationF1(
  predPdf: string,
  gtPdf: string,
  modelName?: string
): Promise<CitationF1Result> {
  return callCmd<CitationF1Result>("run_autorater_citation_f1", {
    predPdf,
    gtPdf,
    modelName,
  });
}

export async function runAutoraterLitReview(
  pdfPath: string,
  modelName?: string,
  avgCitationCount?: number
): Promise<LitReviewQualityResult> {
  return callCmd<LitReviewQualityResult>("run_autorater_lit_review", {
    pdfPath,
    modelName,
    avgCitationCount,
  });
}

export async function runAutoraterSxs(
  paper1Pdf: string,
  paper2Pdf: string,
  mode: "sxs_lit_review" | "sxs_paper_quality",
  modelName?: string
): Promise<SxsComparisonResult> {
  return callCmd<SxsComparisonResult>("run_autorater_sxs", {
    paper1Pdf,
    paper2Pdf,
    mode,
    modelName,
  });
}

export async function subscribePipelineEvents(
  handler: (event: PipelineEvent) => void
): Promise<() => void> {
  if (!isTauriEnvironment()) {
    return () => {};
  }
  const channels = [
    "pipeline:log",
    "pipeline:step",
    "pipeline:figure",
    "pipeline:review",
    "pipeline:complete",
    "pipeline:error",
  ];
  const unlisteners: UnlistenFn[] = await Promise.all(
    channels.map((ch) =>
      listen<PipelineEvent>(ch, (ev) => {
        handler(ev.payload);
      })
    )
  );
  return () => {
    for (const unlisten of unlisteners) {
      unlisten();
    }
  };
}
