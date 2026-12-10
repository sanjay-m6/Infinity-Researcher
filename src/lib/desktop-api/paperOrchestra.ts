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

const BROWSER_TEX_PREVIEWS: Record<string, string> = {
  cvpr2025: String.raw`\documentclass[10pt,twocolumn,letterpaper]{article}

\usepackage[review]{cvpr}
\usepackage{graphicx}
\usepackage{amsmath}
\usepackage{amssymb}
\usepackage{booktabs}
\usepackage{microtype}
\usepackage[pagebackref,breaklinks,colorlinks]{hyperref}
\usepackage[capitalize]{cleveref}

\input{preamble}

\def\cvprPaperID{****}
\def\confName{CVPR}
\def\confYear{2025}

\title{Untitled Double-Blind CVPR 2025 Submission}

\author{
Anonymous CVPR 2025 Submission\\
Paper ID \cvprPaperID
}

\begin{document}
\maketitle

\begin{abstract}
% ABSTRACT_PLACEHOLDER
\end{abstract}

\section{Introduction}
\label{sec:intro}
% INTRODUCTION_PLACEHOLDER

\section{Related Work}
\label{sec:related_work}
% RELATED_WORK_PLACEHOLDER

\section{Method}
\label{sec:method}
% METHOD_PLACEHOLDER

\section{Experiments}
\label{sec:experiments}
% EXPERIMENTS_PLACEHOLDER

\section{Conclusion}
\label{sec:conclusion}
% CONCLUSION_PLACEHOLDER

{\small
\bibliographystyle{ieeenat_fullname}
\bibliography{references}
}

\appendix
\section{Additional Experimental Details}
\label{sec:appendix}
% APPENDIX_PLACEHOLDER

\end{document}`,

  iclr2025: String.raw`\documentclass{article}

\usepackage{iclr2025_conference,times}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{amsmath,amssymb}
\usepackage{microtype}
\usepackage{hyperref}
\usepackage{url}
\usepackage[capitalize]{cleveref}

\input{math_commands.tex}

\title{Untitled Double-Blind ICLR 2025 Submission}

\author{
Anonymous Author(s)\\
Affiliation withheld for double-blind review\\
\texttt{anonymous@example.com}
}

% Uncomment for camera-ready final version:
% \iclrfinalcopy

\begin{document}
\maketitle

\begin{abstract}
% ABSTRACT_PLACEHOLDER
\end{abstract}

\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\section{Related Work}
% RELATED_WORK_PLACEHOLDER

\section{Method}
% METHOD_PLACEHOLDER

\section{Experiments}
% EXPERIMENTS_PLACEHOLDER

\section{Conclusion}
% CONCLUSION_PLACEHOLDER

\bibliography{references}
\bibliographystyle{iclr2025_conference}

\appendix
\section{Additional Material}
% APPENDIX_PLACEHOLDER

\end{document}`,

  neurips2025: String.raw`\documentclass{article}

\usepackage[preprint]{neurips_2025}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{hyperref}
\usepackage{url}
\usepackage{booktabs}
\usepackage{amsfonts}
\usepackage{nicefrac}
\usepackage{microtype}
\usepackage{xcolor}
\usepackage{graphicx}
\usepackage{amsmath}
\usepackage[capitalize]{cleveref}

\title{Untitled Double-Blind NeurIPS 2025 Submission}

\author{
  Anonymous Author(s)\\
  Affiliation withheld for double-blind review\\
  \texttt{anonymous@example.com}
}

\begin{document}
\maketitle

\begin{abstract}
% ABSTRACT_PLACEHOLDER
\end{abstract}

\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\section{Related Work}
% RELATED_WORK_PLACEHOLDER

\section{Method}
% METHOD_PLACEHOLDER

\section{Experiments}
% EXPERIMENTS_PLACEHOLDER

\section{Conclusion}
% CONCLUSION_PLACEHOLDER

{\small
\bibliographystyle{plainnat}
\bibliography{references}
}

\appendix
\section{Additional Material}
% APPENDIX_PLACEHOLDER

\end{document}`,

  icml2025: String.raw`\documentclass{article}

\usepackage{icml2025}
\usepackage{microtype}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{amsmath,amssymb}
\usepackage{hyperref}
\usepackage[capitalize]{cleveref}

\begin{document}

\twocolumn[
\icmltitle{Untitled Double-Blind ICML 2025 Submission}

\begin{icmlauthorlist}
\icmlauthor{Anonymous Author}{anon}
\end{icmlauthorlist}

\icmlaffiliation{anon}{Anonymous Institution}
\icmlcorrespondingauthor{Anonymous Author}{anonymous@example.com}

\vskip 0.3in
]

\printAffiliationsAndNotice{}

\begin{abstract}
% ABSTRACT_PLACEHOLDER
\end{abstract}

\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\section{Related Work}
% RELATED_WORK_PLACEHOLDER

\section{Method}
% METHOD_PLACEHOLDER

\section{Experiments}
% EXPERIMENTS_PLACEHOLDER

\section{Conclusion}
% CONCLUSION_PLACEHOLDER

\bibliography{references}
\bibliographystyle{icml2025}

\appendix
\section{Additional Results}
% APPENDIX_PLACEHOLDER

\end{document}`,

  acl2025: String.raw`\documentclass[11pt]{article}

\usepackage[review]{acl}
\usepackage{times}
\usepackage{latexsym}
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage{microtype}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{amsmath,amssymb}
\usepackage[capitalize]{cleveref}

\title{Untitled Double-Blind ACL 2025 Submission}

\author{
  Anonymous ACL Submission
}

\begin{document}
\maketitle

\begin{abstract}
% ABSTRACT_PLACEHOLDER
\end{abstract}

\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\section{Related Work}
% RELATED_WORK_PLACEHOLDER

\section{Methodology}
% METHOD_PLACEHOLDER

\section{Experiments}
% EXPERIMENTS_PLACEHOLDER

\section{Conclusion}
% CONCLUSION_PLACEHOLDER

\section*{Limitations}
% LIMITATIONS_PLACEHOLDER

\bibliography{references}
\bibliographystyle{acl_natbib}

\appendix
\section{Additional Material}
% APPENDIX_PLACEHOLDER

\end{document}`,

  ieee_trans: String.raw`\documentclass[journal]{IEEEtran}

\usepackage{cite}
\usepackage{amsmath,amssymb,amsfonts}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{textcomp}
\usepackage{xcolor}
\usepackage{hyperref}
\usepackage[capitalize]{cleveref}

\title{Untitled IEEE Transactions Research Manuscript}

\author{
Anonymous Author(s)
\thanks{Manuscript submitted for review.}
}

\begin{document}
\maketitle

\begin{abstract}
% ABSTRACT_PLACEHOLDER
\end{abstract}

\begin{IEEEkeywords}
Research Synthesis, Representation Learning, Empirical Evaluation
\end{IEEEkeywords}

\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\section{Related Work}
% RELATED_WORK_PLACEHOLDER

\section{Methodology}
% METHOD_PLACEHOLDER

\section{Experiments}
% EXPERIMENTS_PLACEHOLDER

\section{Conclusion}
% CONCLUSION_PLACEHOLDER

\bibliographystyle{IEEEtran}
\bibliography{references}

\appendix
\section{Supplementary Details}
% APPENDIX_PLACEHOLDER

\end{document}`,

  arxiv_preprint: String.raw`\documentclass[11pt]{article}

\usepackage[margin=1in]{geometry}
\usepackage{microtype}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{amsmath,amssymb}
\usepackage{natbib}
\usepackage[colorlinks,linkcolor=blue,citecolor=blue,urlcolor=blue]{hyperref}
\usepackage[capitalize]{cleveref}

\title{Untitled Preprint Research Manuscript}

\author{
  Anonymous Author(s)\\
  \texttt{research@example.org}
}

\date{}

\begin{document}
\maketitle

\begin{abstract}
% ABSTRACT_PLACEHOLDER
\end{abstract}

\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\section{Related Work}
% RELATED_WORK_PLACEHOLDER

\section{Method}
% METHOD_PLACEHOLDER

\section{Experiments}
% EXPERIMENTS_PLACEHOLDER

\section{Conclusion}
% CONCLUSION_PLACEHOLDER

\bibliographystyle{plainnat}
\bibliography{references}

\appendix
\section{Extended Results}
% APPENDIX_PLACEHOLDER

\end{document}`,
};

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
        page_size: "US Letter (8.5 × 11 in)",
        margins_summary: "Top 1.0in · Bot 1.0in · Side 0.8in · Gutter 0.3125in",
        column_width: "3.29 in / col",
        citation_style: "Numeric [1] (ieeenat_fullname)",
        font_spec: "10pt Times",
        review_mode: "Double-Blind (Line #s)",
        venue_explanation:
          "Standard CVPR 2025 IEEE/CVF two-column double-blind layout (10pt Times, US Letter) with review line numbers and anonymous Paper ID. Caps the main body at 8 pages excluding References and Appendices, and requires cleveref plus bibliography placement strictly before \\appendix.",
        end_matter_rules: [
          "Main Body: Max 8 pages",
          "References: Unlimited (ieeenat_fullname, before Appendix)",
          "Appendix: Allowed strictly after References",
        ],
        guidelines_preview: [
          "# CVPR 2025 Author & Formatting Guidelines",
          "",
          "- **Page Limit**: Maximum **8 pages** for the main manuscript body (excluding References and Appendices).",
          "- **Double-Blind Anonymity**: Keep `\\usepackage[review]{cvpr}` active with line numbers and anonymous `Paper ID ****`. Never leak author names, emails, affiliations, lab URLs, or funding grants.",
          "- **Columns & Layout**: Standard two-column format (`10pt`, `letterpaper`). Prefer single-column figures (`\\begin{figure}[t]`, `width=1.0\\linewidth`) whenever details remain crisp; reserve `figure*` solely for panoramic overviews/tables spanning both columns, and always pair `\\begin{figure*}` with `\\end{figure*}`.",
          "- **Tables**: Use `booktabs` (`\\toprule`, `\\midrule`, `\\bottomrule`) placed cleanly before Conclusion, formatted to fit strictly within column or `\\textwidth` bounds.",
          "- **Cross-References & Packages**: Preserve `\\usepackage[capitalize]{cleveref}` (never misspell `cleverref`) and keep all figures under `figures/`.",
          "- **References & Appendix Order**: `\\bibliographystyle{ieeenat_fullname}` + `\\bibliography{references}` MUST precede `\\appendix`.",
        ].join("\n"),
        tex_preview: BROWSER_TEX_PREVIEWS.cvpr2025,
      },
      {
        id: "iclr2025",
        label: "ICLR 2025 (Conference)",
        category: "Machine Learning",
        column_layout: "Single-Column",
        page_limit: "9-10 pages + Refs",
        path: "iclr2025",
        page_size: "US Letter (8.5 × 11 in)",
        margins_summary: "L/R 1.5in · Text 5.5 × 9.0in",
        column_width: "5.5 in body",
        citation_style: "Author-Year (natbib / iclr2025_conference)",
        font_spec: "10pt Times",
        review_mode: "Double-Blind (Review Banner)",
        venue_explanation:
          "ICLR 2025 single-column format (5.5in textwidth, Times) with an active review header banner while \\iclrfinalcopy remains commented out. Allows 9–10 pages for the main body (hard cap 10 pages) excluding References, Ethics Statement, Reproducibility Statement, and Appendix.",
        end_matter_rules: [
          "Main Body: 9–10 pages (hard limit 10 pages)",
          "Ethics & Reproducibility Statements: Excluded from page limit",
          "References: Unlimited (iclr2025_conference, before Appendix)",
          "Appendix: Allowed strictly after References",
        ],
        guidelines_preview: [
          "# ICLR 2025 Author & Formatting Guidelines",
          "",
          "- **Page Limit**: Up to **9–10 pages** for the main text body (exact limit of 10 pages excluding References, Ethics Statement, Reproducibility Statement, and Appendix).",
          "- **Double-Blind Anonymity**: Keep `\\iclrfinalcopy` commented out. Never leak author identities, laboratory names, code repository URLs containing usernames, or grant numbers.",
          "- **Single-Column Width**: `iclr2025_conference.sty` uses a single-column (`5.5in` textwidth) format. Scale large figures cleanly to `0.85\\linewidth`–`1.0\\linewidth` and wrap wide tables with `\\resizebox{\\linewidth}{!}` or `tabularx` using `booktabs`.",
          "- **Cross-References & Citations**: Use `\\citep{...}` / `\\citet{...}` cleanly with `iclr2025_conference.bst` and keep `\\usepackage[capitalize]{cleveref}` valid.",
          "- **Bibliography Order**: `\\bibliography{references}` + `\\bibliographystyle{iclr2025_conference}` must appear strictly before `\\appendix`.",
        ].join("\n"),
        tex_preview: BROWSER_TEX_PREVIEWS.iclr2025,
      },
      {
        id: "neurips2025",
        label: "NeurIPS 2025 (Conference)",
        category: "Machine Learning",
        column_layout: "Single-Column",
        page_limit: "9 pages + Refs",
        path: "neurips2025",
        page_size: "US Letter (8.5 × 11 in)",
        margins_summary: "L/R 1.5in · Top 0.65in · Text 5.5 × 9.0in",
        column_width: "5.5 in body",
        citation_style: "Author-Year (natbib / plainnat)",
        font_spec: "10pt Computer Modern",
        review_mode: "Double-Blind (Anonymous)",
        venue_explanation:
          "NeurIPS 2025 single-column format (5.5in textwidth) capped at 9 pages of main content excluding References, the mandatory Paper Checklist, and Appendices. Requires Limitations and Broader Impact discussions prior to References/Checklist.",
        end_matter_rules: [
          "Main Body: Max 9 pages (incl. Limitations & Broader Impact)",
          "References: Unlimited (plainnat, before Checklist/Appendix)",
          "Paper Checklist: Mandatory (excluded from 9-page limit)",
          "Appendix: Allowed strictly after References",
        ],
        guidelines_preview: [
          "# NeurIPS 2025 Author & Formatting Guidelines",
          "",
          "- **Page Limit**: Maximum **9 pages** for main content (excluding References, Paper Checklist, and Appendices).",
          "- **Double-Blind Anonymity**: Keep author info anonymous during review; never leak lab names, emails, or grant IDs.",
          "- **Layout**: Single-column (`5.5in` textwidth). Keep wide tables wrapped in `\\resizebox{\\linewidth}{!}` using `booktabs`.",
          "- **Mandatory Sections**: Include limitations and broader impact discussions cleanly prior to References/Checklist, and place Appendix strictly after `\\bibliography{references}`.",
        ].join("\n"),
        tex_preview: BROWSER_TEX_PREVIEWS.neurips2025,
      },
      {
        id: "icml2025",
        label: "ICML 2025 (Conference)",
        category: "Machine Learning",
        column_layout: "Two-Column",
        page_limit: "8 pages + Refs",
        path: "icml2025",
        page_size: "US Letter (8.5 × 11 in)",
        margins_summary: "Top 1.0in · Bot 1.0in · Side 0.75in",
        column_width: "3.25 in / col",
        citation_style: "Author-Year (natbib / icml2025)",
        font_spec: "10pt Computer Modern",
        review_mode: "Double-Blind (Anonymous)",
        venue_explanation:
          "ICML 2025 two-column conference layout (\\twocolumn[...] title banner, 0.75in side margins) with an 8-page main content cap excluding References, Impact Statement, and Appendices. Single-column plots should scale cleanly to 1.0\\linewidth.",
        end_matter_rules: [
          "Main Body: Max 8 pages",
          "Impact Statement: Required section (excluded from limit)",
          "References: Unlimited (icml2025, before Appendix)",
          "Appendix: Allowed after References",
        ],
        guidelines_preview: [
          "# ICML 2025 Author & Formatting Guidelines",
          "",
          "- **Page Limit**: Up to **8 pages** of main content, excluding References, Impact Statement, and Appendices.",
          "- **Columns**: Two-column layout (`\\twocolumn[...]`). Scale single-column plots cleanly to `1.0\\linewidth`; reserve `figure*` only for wide multi-panel tables/figures.",
          "- **Double-Blind Anonymity**: Keep author block anonymous and keep `\\usepackage[capitalize]{cleveref}` valid.",
        ].join("\n"),
        tex_preview: BROWSER_TEX_PREVIEWS.icml2025,
      },
      {
        id: "acl2025",
        label: "ACL / EMNLP 2025 (ARR)",
        category: "NLP / Computational Linguistics",
        column_layout: "Two-Column",
        page_limit: "8 pages + Limitations",
        path: "acl2025",
        page_size: "A4 (210 × 297 mm)",
        margins_summary: "All Margins 2.5cm (A4)",
        column_width: "7.7 cm / col (3.03 in)",
        citation_style: "Author-Year (acl_natbib)",
        font_spec: "11pt Times",
        review_mode: "Double-Blind (ARR Review)",
        venue_explanation:
          "ACL / EMNLP 2025 (ARR) A4 two-column format (11pt Times, 2.5cm margins) capping long papers at 8 pages (4 pages short) excluding the mandatory \\section*{Limitations}, optional Ethics Statement, References, and Appendices.",
        end_matter_rules: [
          "Main Body: Max 8 pages long (4 pages short)",
          "Limitations: Mandatory \\section*{Limitations} before References (excluded)",
          "Ethics Statement: Optional (excluded from page cap)",
          "References & Appendix: acl_natbib, Appendix after References",
        ],
        guidelines_preview: [
          "# ACL / EMNLP 2025 Author & Formatting Guidelines",
          "",
          "- **Page Limit**: Maximum **8 pages** for long papers (**4 pages** for short papers) excluding mandatory **Limitations**, optional **Ethics Statement**, References, and Appendices.",
          "- **Double-Blind Anonymity**: Keep `\\usepackage[review]{acl}` active. Remove author names, GitHub handles, or dataset URLs containing institutional domains.",
          "- **Required Section**: Always include `\\section*{Limitations}` before `\\bibliography{references}`.",
          "- **Two-Column Layout**: Fit single-column figures at `1.0\\linewidth`; reserve `figure*` only for wide tables/diagrams.",
        ].join("\n"),
        tex_preview: BROWSER_TEX_PREVIEWS.acl2025,
      },
      {
        id: "ieee_trans",
        label: "IEEE Transactions (Journal)",
        category: "Engineering / IEEE",
        column_layout: "Two-Column",
        page_limit: "8-12 pages",
        path: "ieee_trans",
        page_size: "US Letter (8.5 × 11 in)",
        margins_summary: "Top 0.75in · Bot 1.0in · Side 0.625in",
        column_width: "3.5 in / col",
        citation_style: "Numeric [1] (IEEEtran)",
        font_spec: "10pt Times (IEEEtran)",
        review_mode: "Journal Peer Review",
        venue_explanation:
          "Standard IEEE Transactions two-column journal layout (\\documentclass[journal]{IEEEtran}, 10pt) requiring an \\begin{IEEEkeywords} block immediately after the Abstract, supporting 8–12 pages depending on target venue.",
        end_matter_rules: [
          "Total Manuscript: Typically 8–12 pages (venue-dependent)",
          "IEEEkeywords: Required immediately after Abstract",
          "References: Numeric [1] (IEEEtran style) before Appendix",
          "Appendix: Supplementary Details after References",
        ],
        guidelines_preview: [
          "# IEEE Transactions / Conference Guidelines",
          "",
          "- **Columns & Style**: Standard IEEE two-column (`IEEEtran`) article layout with `\\begin{IEEEkeywords}...\\end{IEEEkeywords}` right after Abstract.",
          "- **Page Limit**: Up to **8–12 pages** depending on target Transactions/Letters venue.",
          "- **Tables & Graphics**: Use `booktabs` formatted cleanly with `1.0\\linewidth` column fitting; reserve `figure*` only when wide multi-column spans are required.",
        ].join("\n"),
        tex_preview: BROWSER_TEX_PREVIEWS.ieee_trans,
      },
      {
        id: "arxiv_preprint",
        label: "arXiv Preprint (Clean Article)",
        category: "General Research",
        column_layout: "Single-Column",
        page_limit: "Flexible",
        path: "arxiv_preprint",
        page_size: "US Letter (8.5 × 11 in)",
        margins_summary: "All Margins 1.0in (geometry)",
        column_width: "6.5 in body",
        citation_style: "Author-Year (natbib / plainnat)",
        font_spec: "11pt Computer Modern",
        review_mode: "Open Preprint",
        venue_explanation:
          "Clean single-column 11pt article preprint with 1in margins and no strict page caps, ideal for detailed equation derivations, self-contained background tables, and high-DPI plots scaled to 0.85–1.0\\linewidth.",
        end_matter_rules: [
          "Main Body: Flexible (no strict page limit)",
          "References: plainnat immediately before Appendix",
          "Appendix: Extended Results after References",
        ],
        guidelines_preview: [
          "# arXiv Preprint Formatting Guidelines",
          "",
          "- **Layout**: Clean single-column `11pt` article layout (`1in` margins) without strict page caps.",
          "- **Clarity**: Emphasize clear equation derivations, self-contained background tables, and clean high-DPI visualizations scaled to `0.85\\linewidth`–`1.0\\linewidth`.",
          "- **References & Appendix**: Keep `\\bibliographystyle{plainnat}` + `\\bibliography{references}` immediately before `\\appendix`.",
        ].join("\n"),
        tex_preview: BROWSER_TEX_PREVIEWS.arxiv_preprint,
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
