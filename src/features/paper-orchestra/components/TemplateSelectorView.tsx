import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Columns2,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Layers,
  Ruler,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { Badge } from "../../../components/ui/Badge";
import type { EnvironmentHealth, TemplateDescriptor } from "../../../types/pipeline";

export interface TemplateSelectorViewProps {
  templates: TemplateDescriptor[];
  activeTemplateId: string;
  health: EnvironmentHealth | null;
  isInstallingTex?: boolean;
  onApplyTemplate: (templateIdOrPath: string) => void;
  onBrowseCustomFolder?: () => Promise<void> | void;
  onInstallBuiltinTex?: () => Promise<void> | void;
  onBackToStudio: () => void;
}

type CategoryFilterKey = "all" | "cv" | "ml" | "nlp" | "journal";
type SheetViewTab = "page1" | "endmatter" | "source";

interface TemplateBuiltInSpec {
  id: string;
  label: string;
  shortLabel: string;
  category: string;
  column_layout: string;
  page_limit: string;
  page_size: string;
  margins_summary: string;
  column_width: string;
  citation_style: string;
  font_spec: string;
  review_mode: string;
  venue_explanation: string;
  end_matter_rules: string[];
  guidelines_preview: string;
  tex_preview: string;
  bibStyleHint: string;
  mandatorySections: Array<{
    title: string;
    badge: string;
    detail: string;
    latexCmd: string;
    tone: "required" | "recommended" | "optional";
  }>;
  refsIncludedInLimit: boolean;
}

interface EnrichedTemplate extends TemplateDescriptor {
  shortLabel: string;
  page_size: string;
  margins_summary: string;
  column_width: string;
  citation_style: string;
  font_spec: string;
  review_mode: string;
  venue_explanation: string;
  end_matter_rules: string[];
  tex_preview: string;
  bibStyleHint: string;
  mandatorySections: TemplateBuiltInSpec["mandatorySections"];
  refsIncludedInLimit: boolean;
}

interface EndMatterBlock {
  id: string;
  title: string;
  badge: string;
  detail: string;
  latexHint: string;
  tone: "body" | "required" | "recommended" | "optional" | "refs" | "appendix";
}

const BUILT_IN_SPECS: Record<string, TemplateBuiltInSpec> = {
  cvpr2025: {
    id: "cvpr2025",
    label: "CVPR 2025 (IEEE/CVF)",
    shortLabel: "CVPR 2025",
    category: "Computer Vision",
    column_layout: "Two-Column",
    page_limit: "8 pages + Refs",
    page_size: "US Letter (8.5 × 11 in)",
    margins_summary: "Top 1.0in · Bottom 1.0in · Side 0.8in · Gutter 0.31in",
    column_width: "3.29 in / col",
    citation_style: "Numeric [1] (ieeenat_fullname)",
    font_spec: "10pt Times",
    review_mode: "Double-Blind (Line #s · Paper ID ****)",
    venue_explanation:
      "IEEE/CVF CVPR uses a dense 10pt two-column layout capped at 8 main body pages. Keep \\usepackage[review]{cvpr} enabled with anonymous Paper ID ****, place figures as single-column [t] floats where readable, and put References before Appendix.",
    end_matter_rules: [
      "Main Body: Max 8 pages (excl. References & Appendices)",
      "References: Unlimited (ieeenat_fullname, strictly before Appendix)",
      "Appendix: Allowed strictly after References",
    ],
    guidelines_preview: [
      "- **Page Limit**: Maximum 8 pages for the main manuscript body (excluding References and Appendices).",
      "- **Double-Blind Anonymity**: Keep \\usepackage[review]{cvpr} active with line numbers and anonymous Paper ID ****.",
      "- **Columns & Layout**: Standard two-column format (10pt, letterpaper). Prefer single-column figures (width=1.0\\linewidth); reserve figure* solely for panoramic overviews.",
      "- **References & Appendix Order**: \\bibliographystyle{ieeenat_fullname} + \\bibliography{references} MUST precede \\appendix.",
    ].join("\n"),
    tex_preview: `\\documentclass[10pt,twocolumn,letterpaper]{article}

\\usepackage[review]{cvpr}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb,booktabs,microtype}
\\usepackage[pagebackref,breaklinks,colorlinks]{hyperref}
\\usepackage[capitalize]{cleveref}
\\input{preamble}

\\def\\cvprPaperID{****}
\\def\\confName{CVPR}
\\def\\confYear{2025}

\\title{Untitled Double-Blind CVPR 2025 Submission}
\\author{Anonymous CVPR 2025 Submission\\\\Paper ID \\cvprPaperID}

\\begin{document}
\\maketitle

\\begin{abstract}
% ABSTRACT_PLACEHOLDER
\\end{abstract}

\\section{Introduction}
\\label{sec:intro}
% INTRODUCTION_PLACEHOLDER

\\section{Method}
\\label{sec:method}
% METHOD_PLACEHOLDER

{\\small
\\bibliographystyle{ieeenat_fullname}
\\bibliography{references}
}

\\appendix
\\section{Additional Experimental Details}
\\end{document}`,
    bibStyleHint: "\\bibliographystyle{ieeenat_fullname}",
    mandatorySections: [],
    refsIncludedInLimit: false,
  },
  iclr2025: {
    id: "iclr2025",
    label: "ICLR 2025 (Conference)",
    shortLabel: "ICLR 2025",
    category: "Machine Learning",
    column_layout: "Single-Column",
    page_limit: "9-10 pages + Refs",
    page_size: "US Letter (8.5 × 11 in)",
    margins_summary: "Textwidth 5.5in · Textheight 9.0in · Side ~1.5in",
    column_width: "5.5 in body",
    citation_style: "Author-Year (iclr2025_conference / natbib)",
    font_spec: "10pt Times",
    review_mode: "Double-Blind (\\iclrfinalcopy commented)",
    venue_explanation:
      "ICLR 2025 uses a spacious 5.5-inch single-column layout allowing 9–10 pages of main technical content. Ethics and Reproducibility statements, unlimited References, and Appendices sit outside the main page cap.",
    end_matter_rules: [
      "Main Body: Up to 9–10 pages (hard cap 10 pages)",
      "Ethics & Reproducibility Statements: Recommended (excluded from cap)",
      "References: Unlimited (iclr2025_conference.bst, before Appendix)",
      "Appendix: Allowed strictly after References",
    ],
    guidelines_preview: [
      "- **Page Limit**: Up to 9–10 pages for the main text body (excluding References, Ethics Statement, Reproducibility Statement, and Appendix).",
      "- **Double-Blind Anonymity**: Keep \\iclrfinalcopy commented out and omit identifying repository URLs or grant IDs.",
      "- **Single-Column Width**: iclr2025_conference.sty uses a 5.5in single-column textwidth; scale large figures to 0.85\\linewidth–1.0\\linewidth.",
      "- **Bibliography Order**: \\bibliography{references} + \\bibliographystyle{iclr2025_conference} must appear strictly before \\appendix.",
    ].join("\n"),
    tex_preview: `\\documentclass{article}

\\usepackage{iclr2025_conference,times}
\\usepackage{graphicx,booktabs,amsmath,amssymb,microtype}
\\usepackage{hyperref,url}
\\usepackage[capitalize]{cleveref}
\\input{math_commands.tex}

\\title{Untitled Double-Blind ICLR 2025 Submission}
\\author{Anonymous Author(s)\\\\Affiliation withheld for double-blind review}
% \\iclrfinalcopy

\\begin{document}
\\maketitle

\\begin{abstract}
% ABSTRACT_PLACEHOLDER
\\end{abstract}

\\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\\section{Method}
% METHOD_PLACEHOLDER

\\bibliography{references}
\\bibliographystyle{iclr2025_conference}

\\appendix
\\section{Additional Material}
\\end{document}`,
    bibStyleHint: "\\bibliographystyle{iclr2025_conference}",
    mandatorySections: [
      {
        title: "Ethics & Reproducibility Statements",
        badge: "Recommended · Excluded",
        detail: "Optional standalone sections placed after Conclusion without counting toward the 10-page cap.",
        latexCmd: "\\section*{Ethics Statement} ... \\section*{Reproducibility Statement}",
        tone: "recommended",
      },
    ],
    refsIncludedInLimit: false,
  },
  neurips2025: {
    id: "neurips2025",
    label: "NeurIPS 2025 (Conference)",
    shortLabel: "NeurIPS 2025",
    category: "Machine Learning",
    column_layout: "Single-Column",
    page_limit: "9 pages + Refs",
    page_size: "US Letter (8.5 × 11 in)",
    margins_summary: "Textwidth 5.5in · Textheight 9.0in · Side ~1.5in",
    column_width: "5.5 in body",
    citation_style: "Numeric / natbib (plainnat)",
    font_spec: "10pt Times",
    review_mode: "Double-Blind (+ Paper Checklist)",
    venue_explanation:
      "NeurIPS 2025 enforces a 5.5-inch single-column format strictly capped at 9 pages of main technical content. Limitations and broader impact sit prior to References, followed by the mandatory NeurIPS Paper Checklist and Appendices.",
    end_matter_rules: [
      "Main Body: Max 9 pages (incl. Limitations & Broader Impact)",
      "References: Unlimited (plainnat, after main body)",
      "Paper Checklist: Mandatory (excluded from 9-page cap)",
      "Appendix: Allowed strictly after References & Checklist",
    ],
    guidelines_preview: [
      "- **Page Limit**: Maximum 9 pages for main content (excluding References, Paper Checklist, and Appendices).",
      "- **Double-Blind Anonymity**: Keep author info anonymous during review; never leak lab names, emails, or grant IDs.",
      "- **Layout**: Single-column (5.5in textwidth). Wrap wide tables in \\resizebox{\\linewidth}{!} using booktabs.",
      "- **Mandatory Sections**: Include limitations and broader impact discussions prior to References/Checklist, and place Appendix strictly after \\bibliography{references}.",
    ].join("\n"),
    tex_preview: `\\documentclass{article}

\\usepackage[preprint]{neurips_2025}
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage{hyperref,url,booktabs,amsfonts,nicefrac,microtype,xcolor,graphicx,amsmath}
\\usepackage[capitalize]{cleveref}

\\title{Untitled Double-Blind NeurIPS 2025 Submission}
\\author{Anonymous Author(s)\\\\Affiliation withheld for double-blind review}

\\begin{document}
\\maketitle

\\begin{abstract}
% ABSTRACT_PLACEHOLDER
\\end{abstract}

\\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\\section{Method}
% METHOD_PLACEHOLDER

{\\small
\\bibliographystyle{plainnat}
\\bibliography{references}
}

\\appendix
\\section{Additional Material}
\\end{document}`,
    bibStyleHint: "\\bibliographystyle{plainnat}",
    mandatorySections: [
      {
        title: "NeurIPS Paper Checklist",
        badge: "Mandatory · Excluded",
        detail: "Required reproducibility and ethics checklist positioned after References without consuming main-body pages.",
        latexCmd: "\\section*{NeurIPS Paper Checklist}",
        tone: "required",
      },
    ],
    refsIncludedInLimit: false,
  },
  icml2025: {
    id: "icml2025",
    label: "ICML 2025 (Conference)",
    shortLabel: "ICML 2025",
    category: "Machine Learning",
    column_layout: "Two-Column",
    page_limit: "8 pages + Refs",
    page_size: "US Letter (8.5 × 11 in)",
    margins_summary: "Top 1.0in · Bottom 1.0in · Side 0.75in",
    column_width: "3.25 in / col",
    citation_style: "Author-Year (icml2025 / natbib)",
    font_spec: "10pt Times",
    review_mode: "Double-Blind (Anonymous Author List)",
    venue_explanation:
      "ICML 2025 uses a compact two-column layout with a full-width \\twocolumn[...] title block and an 8-page limit for main content. Impact Statement, References, and Appendices are excluded from the 8-page limit.",
    end_matter_rules: [
      "Main Body: Max 8 pages",
      "Impact Statement: Expected after Conclusion (excluded from cap)",
      "References: Unlimited (icml2025.bst)",
      "Appendix: Allowed after References",
    ],
    guidelines_preview: [
      "- **Page Limit**: Up to 8 pages of main content, excluding References, Impact Statement, and Appendices.",
      "- **Columns**: Two-column layout (\\twocolumn[...]). Scale single-column plots cleanly to 1.0\\linewidth; reserve figure* only for wide multi-panel tables/figures.",
      "- **Double-Blind Anonymity**: Keep author block anonymous and keep \\usepackage[capitalize]{cleveref} valid.",
    ].join("\n"),
    tex_preview: `\\documentclass{article}

\\usepackage{icml2025}
\\usepackage{microtype,graphicx,booktabs,amsmath,amssymb,hyperref}
\\usepackage[capitalize]{cleveref}

\\begin{document}

\\twocolumn[
\\icmltitle{Untitled Double-Blind ICML 2025 Submission}
\\begin{icmlauthorlist}
\\icmlauthor{Anonymous Author}{anon}
\\end{icmlauthorlist}
\\icmlaffiliation{anon}{Anonymous Institution}
\\vskip 0.3in
]
\\printAffiliationsAndNotice{}

\\begin{abstract}
% ABSTRACT_PLACEHOLDER
\\end{abstract}

\\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\\bibliography{references}
\\bibliographystyle{icml2025}

\\appendix
\\section{Additional Results}
\\end{document}`,
    bibStyleHint: "\\bibliographystyle{icml2025}",
    mandatorySections: [
      {
        title: "Impact Statement",
        badge: "Expected · Excluded",
        detail: "Societal and broader-impact statement placed cleanly between Conclusion and References.",
        latexCmd: "\\section*{Impact Statement}",
        tone: "recommended",
      },
    ],
    refsIncludedInLimit: false,
  },
  acl2025: {
    id: "acl2025",
    label: "ACL / EMNLP 2025 (ARR)",
    shortLabel: "ACL 2025",
    category: "NLP / Computational Linguistics",
    column_layout: "Two-Column",
    page_limit: "8 pages + Limitations",
    page_size: "A4 (210 × 297 mm)",
    margins_summary: "All Margins 2.5cm (A4)",
    column_width: "7.7 cm / col",
    citation_style: "Author-Year (acl_natbib)",
    font_spec: "11pt Times",
    review_mode: "Double-Blind (\\usepackage[review]{acl})",
    venue_explanation:
      "ACL Rolling Review (ACL/EMNLP) targets A4 paper in 11pt Times two-column geometry with 2.5cm margins. Long papers allow 8 main pages plus a mandatory unnumbered Limitations section, optional Ethics Statement, References, and Appendices.",
    end_matter_rules: [
      "Main Body: Max 8 pages (long) / 4 pages (short)",
      "Limitations: Mandatory (\\section*{Limitations}, excluded from cap)",
      "Ethics Statement: Optional (excluded from cap)",
      "References: Unlimited (acl_natbib, before Appendix)",
      "Appendix: Allowed strictly after References",
    ],
    guidelines_preview: [
      "- **Page Limit**: Maximum 8 pages for long papers (4 pages for short papers) excluding mandatory Limitations, optional Ethics Statement, References, and Appendices.",
      "- **Double-Blind Anonymity**: Keep \\usepackage[review]{acl} active and remove identifying handles or institutional dataset URLs.",
      "- **Required Section**: Always include \\section*{Limitations} before \\bibliography{references}.",
      "- **Two-Column Layout**: Fit single-column figures at 1.0\\linewidth; reserve figure* only for wide tables/diagrams.",
    ].join("\n"),
    tex_preview: `\\documentclass[11pt]{article}

\\usepackage[review]{acl}
\\usepackage{times,latexsym,microtype,graphicx,booktabs,amsmath,amssymb}
\\usepackage[T1]{fontenc}
\\usepackage[utf8]{inputenc}
\\usepackage[capitalize]{cleveref}

\\title{Untitled Double-Blind ACL 2025 Submission}
\\author{Anonymous ACL Submission}

\\begin{document}
\\maketitle

\\begin{abstract}
% ABSTRACT_PLACEHOLDER
\\end{abstract}

\\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\\section{Methodology}
% METHOD_PLACEHOLDER

\\section*{Limitations}
% LIMITATIONS_PLACEHOLDER

\\bibliography{references}
\\bibliographystyle{acl_natbib}

\\appendix
\\section{Additional Material}
\\end{document}`,
    bibStyleHint: "\\bibliographystyle{acl_natbib}",
    mandatorySections: [
      {
        title: "Limitations",
        badge: "Mandatory · Excluded",
        detail: "Required unnumbered section placed right after Conclusion and strictly before References.",
        latexCmd: "\\section*{Limitations}",
        tone: "required",
      },
      {
        title: "Ethics Statement",
        badge: "Optional · Excluded",
        detail: "Optional discussion of ethical considerations placed after Limitations and before References.",
        latexCmd: "\\section*{Ethics Statement}",
        tone: "optional",
      },
    ],
    refsIncludedInLimit: false,
  },
  ieee_trans: {
    id: "ieee_trans",
    label: "IEEE Transactions (Journal)",
    shortLabel: "IEEE Trans.",
    category: "Engineering / IEEE",
    column_layout: "Two-Column",
    page_limit: "8-12 pages",
    page_size: "US Letter (8.5 × 11 in)",
    margins_summary: "IEEEtran Standard (Top 0.75in · Side 0.625in)",
    column_width: "3.5 in / col",
    citation_style: "Numeric [1] (IEEEtran / cite)",
    font_spec: "10pt Times (IEEEtran)",
    review_mode: "Single/Double-Blind Journal",
    venue_explanation:
      "IEEE Transactions uses the standard IEEEtran two-column journal class with an Abstract followed immediately by IEEEkeywords. Typical articles span 8–12 pages inclusive of references, figures, and supplementary appendices.",
    end_matter_rules: [
      "Main Body + References: Typically 8–12 pages (IEEEtran journal)",
      "IEEEkeywords: Mandatory immediately after Abstract",
      "References: Included in total length (IEEEtran.bst)",
      "Appendix: Optional supplementary sections after References",
    ],
    guidelines_preview: [
      "- **Columns & Style**: Standard IEEE two-column (IEEEtran) article layout with \\begin{IEEEkeywords}...\\end{IEEEkeywords} right after Abstract.",
      "- **Page Limit**: Up to 8–12 pages depending on target Transactions/Letters venue.",
      "- **Tables & Graphics**: Use booktabs formatted cleanly with 1.0\\linewidth column fitting; reserve figure* only when wide multi-column spans are required.",
    ].join("\n"),
    tex_preview: `\\documentclass[journal]{IEEEtran}

\\usepackage{cite,amsmath,amssymb,amsfonts,graphicx,booktabs,textcomp,xcolor,hyperref}
\\usepackage[capitalize]{cleveref}

\\title{Untitled IEEE Transactions Research Manuscript}
\\author{Anonymous Author(s)\\thanks{Manuscript submitted for review.}}

\\begin{document}
\\maketitle

\\begin{abstract}
% ABSTRACT_PLACEHOLDER
\\end{abstract}

\\begin{IEEEkeywords}
Research Synthesis, Representation Learning, Empirical Evaluation
\\end{IEEEkeywords}

\\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\\section{Methodology}
% METHOD_PLACEHOLDER

\\bibliographystyle{IEEEtran}
\\bibliography{references}

\\appendix
\\section{Supplementary Details}
\\end{document}`,
    bibStyleHint: "\\bibliographystyle{IEEEtran}",
    mandatorySections: [
      {
        title: "IEEEkeywords Block",
        badge: "Mandatory · Page 1",
        detail: "Required index-terms block placed immediately after Abstract inside the left column.",
        latexCmd: "\\begin{IEEEkeywords} ... \\end{IEEEkeywords}",
        tone: "required",
      },
    ],
    refsIncludedInLimit: true,
  },
  arxiv_preprint: {
    id: "arxiv_preprint",
    label: "arXiv Preprint (Clean Article)",
    shortLabel: "arXiv Preprint",
    category: "General Research",
    column_layout: "Single-Column",
    page_limit: "Flexible",
    page_size: "US Letter (8.5 × 11 in)",
    margins_summary: "Uniform 1.0in Margins (geometry)",
    column_width: "6.5 in body",
    citation_style: "Author-Year / Numeric (plainnat)",
    font_spec: "11pt Computer Modern",
    review_mode: "Open Preprint (Public)",
    venue_explanation:
      "Clean single-column 11pt LaTeX article with uniform 1-inch margins and no rigid page limit. Designed for clear mathematical derivations, wide ablation tables, and self-contained technical reports.",
    end_matter_rules: [
      "Main Body: Flexible (no strict page cap)",
      "References: Unlimited (plainnat, before Appendix)",
      "Appendix: Allowed after References",
    ],
    guidelines_preview: [
      "- **Layout**: Clean single-column 11pt article layout (1in margins) without strict page caps.",
      "- **Clarity**: Emphasize clear equation derivations, self-contained background tables, and high-DPI visualizations scaled to 0.85\\linewidth–1.0\\linewidth.",
      "- **References & Appendix**: Keep \\bibliographystyle{plainnat} + \\bibliography{references} immediately before \\appendix.",
    ].join("\n"),
    tex_preview: `\\documentclass[11pt]{article}

\\usepackage[margin=1in]{geometry}
\\usepackage{microtype,graphicx,booktabs,amsmath,amssymb,natbib}
\\usepackage[colorlinks,linkcolor=blue,citecolor=blue,urlcolor=blue]{hyperref}
\\usepackage[capitalize]{cleveref}

\\title{Untitled Preprint Research Manuscript}
\\author{Anonymous Author(s)\\\\\\texttt{research@example.org}}
\\date{}

\\begin{document}
\\maketitle

\\begin{abstract}
% ABSTRACT_PLACEHOLDER
\\end{abstract}

\\section{Introduction}
% INTRODUCTION_PLACEHOLDER

\\section{Method}
% METHOD_PLACEHOLDER

\\bibliographystyle{plainnat}
\\bibliography{references}

\\appendix
\\section{Extended Results}
\\end{document}`,
    bibStyleHint: "\\bibliographystyle{plainnat}",
    mandatorySections: [],
    refsIncludedInLimit: false,
  },
};

const ORDERED_FALLBACK_TEMPLATES: TemplateDescriptor[] = Object.values(BUILT_IN_SPECS).map(
  (spec) => ({
    id: spec.id,
    label: spec.label,
    category: spec.category,
    column_layout: spec.column_layout,
    page_limit: spec.page_limit,
    path: spec.id,
    guidelines_preview: spec.guidelines_preview,
    page_size: spec.page_size,
    margins_summary: spec.margins_summary,
    column_width: spec.column_width,
    citation_style: spec.citation_style,
    font_spec: spec.font_spec,
    review_mode: spec.review_mode,
    venue_explanation: spec.venue_explanation,
    end_matter_rules: spec.end_matter_rules,
    tex_preview: spec.tex_preview,
  })
);

function pickNonEmpty(value: string | undefined | null, fallback: string): string {
  return value && value.trim().length > 0 ? value.trim() : fallback;
}

function pickNonEmptyArray(value: string[] | undefined | null, fallback: string[]): string[] {
  return Array.isArray(value) && value.length > 0 ? value : fallback;
}

function deriveShortLabel(tpl: TemplateDescriptor, spec?: TemplateBuiltInSpec): string {
  if (spec) return spec.shortLabel;
  const stripped = tpl.label.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
  return stripped || tpl.id;
}

function enrichTemplate(tpl: TemplateDescriptor): EnrichedTemplate {
  const spec = BUILT_IN_SPECS[tpl.id];
  const isTwoCol = tpl.column_layout.toLowerCase().includes("two");

  const defaultTex = `% Custom template: ${tpl.label}\n% Path: ${tpl.path}\n\\documentclass[10pt${isTwoCol ? ",twocolumn" : ""}]{article}\n\\usepackage{graphicx,booktabs,amsmath}\n\\begin{document}\n\\title{${tpl.label} Manuscript}\n\\maketitle\n\\section{Introduction}\n\\bibliographystyle{plainnat}\n\\bibliography{references}\n\\end{document}`;

  return {
    ...tpl,
    shortLabel: deriveShortLabel(tpl, spec),
    guidelines_preview: pickNonEmpty(
      tpl.guidelines_preview,
      spec?.guidelines_preview ?? `Target layout: ${tpl.column_layout} (${tpl.page_limit}).`
    ),
    page_size: pickNonEmpty(tpl.page_size, spec?.page_size ?? "US Letter (8.5 × 11 in)"),
    margins_summary: pickNonEmpty(
      tpl.margins_summary,
      spec?.margins_summary ?? (isTwoCol ? "Top 1.0in · Side 0.75in" : "Uniform 1.0in Margins")
    ),
    column_width: pickNonEmpty(
      tpl.column_width,
      spec?.column_width ?? (isTwoCol ? "3.25 in / col" : "6.0 in body")
    ),
    citation_style: pickNonEmpty(
      tpl.citation_style,
      spec?.citation_style ?? "Standard BibTeX (natbib)"
    ),
    font_spec: pickNonEmpty(tpl.font_spec, spec?.font_spec ?? "10pt Times / Computer Modern"),
    review_mode: pickNonEmpty(tpl.review_mode, spec?.review_mode ?? "Standard Peer Review"),
    venue_explanation: pickNonEmpty(
      tpl.venue_explanation,
      spec?.venue_explanation ??
        `${tpl.label} uses a ${tpl.column_layout.toLowerCase()} layout (${tpl.page_limit}) for ${tpl.category}.`
    ),
    end_matter_rules: pickNonEmptyArray(
      tpl.end_matter_rules,
      spec?.end_matter_rules ?? [
        `Main Body: ${tpl.page_limit}`,
        "References: Standard bibliography before Appendix",
        "Appendix: Supplementary material after References",
      ]
    ),
    tex_preview: pickNonEmpty(tpl.tex_preview, spec?.tex_preview ?? defaultTex),
    bibStyleHint: spec?.bibStyleHint ?? "\\bibliographystyle{plainnat}",
    mandatorySections: spec?.mandatorySections ?? [],
    refsIncludedInLimit: spec?.refsIncludedInLimit ?? false,
  };
}

function getCategoryBucket(category: string): Exclude<CategoryFilterKey, "all"> | "other" {
  const norm = category.toLowerCase();
  if (norm.includes("vision")) return "cv";
  if (norm.includes("machine learning") || norm === "ml") return "ml";
  if (norm.includes("nlp") || norm.includes("computational linguistics")) return "nlp";
  if (
    norm.includes("ieee") ||
    norm.includes("engineering") ||
    norm.includes("general") ||
    norm.includes("journal") ||
    norm.includes("preprint")
  ) {
    return "journal";
  }
  return "other";
}

function parseGuidelineBullets(markdown: string): Array<{ title: string | null; body: string }> {
  const lines = markdown
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  return lines.map((line) => {
    const clean = line.replace(/^[-*]\s+/, "");
    const boldMatch = clean.match(/^\*\*(.+?)\*\*:\s*(.+)$/);
    if (boldMatch) {
      return {
        title: boldMatch[1].trim(),
        body: boldMatch[2].replace(/\*\*/g, "").trim(),
      };
    }
    return {
      title: null,
      body: clean.replace(/\*\*/g, "").trim(),
    };
  });
}

function getEndMatterBlocks(tpl: EnrichedTemplate): EndMatterBlock[] {
  const blocks: EndMatterBlock[] = [
    {
      id: "main-body",
      title: "Main Manuscript Body",
      badge: tpl.page_limit,
      detail: `Covers Title, Abstract, Introduction, Related Work, Method, Experiments, and Conclusion (${tpl.column_layout}, ${tpl.column_width}).`,
      latexHint: "\\section{Introduction} ... \\section{Conclusion}",
      tone: "body",
    },
  ];

  tpl.mandatorySections.forEach((sec, idx) => {
    blocks.push({
      id: `mandatory-${idx}`,
      title: sec.title,
      badge: sec.badge,
      detail: sec.detail,
      latexHint: sec.latexCmd,
      tone: sec.tone,
    });
  });

  blocks.push({
    id: "references",
    title: tpl.refsIncludedInLimit ? "References (Included)" : "References (Excluded)",
    badge: tpl.refsIncludedInLimit ? "Counted in Length" : "Excluded from Page Cap",
    detail: tpl.refsIncludedInLimit
      ? "Bibliography counts toward total IEEE journal length and sits directly before supplementary appendices."
      : "References do not count toward the main-body page limit and must appear strictly before \\appendix.",
    latexHint: `${tpl.bibStyleHint} \\bibliography{references}`,
    tone: "refs",
  });

  blocks.push({
    id: "appendix",
    title: "Appendix & Supplementary",
    badge: "Strictly After References",
    detail: "Extended proofs, extra ablations, and qualitative visualizations placed after the bibliography.",
    latexHint: "\\appendix \\section{Additional Details}",
    tone: "appendix",
  });

  return blocks;
}

const END_MATTER_TONE_STYLES: Record<EndMatterBlock["tone"], string> = {
  body: "border-indigo-500/40 bg-indigo-500/5",
  required: "border-amber-500/50 bg-amber-500/10",
  recommended: "border-sky-500/40 bg-sky-500/5",
  optional: "border-border bg-muted/40",
  refs: "border-emerald-500/40 bg-emerald-500/5",
  appendix: "border-border bg-background/80 border-dashed",
};

const END_MATTER_BADGE_VARIANTS: Record<
  EndMatterBlock["tone"],
  "primary" | "warning" | "info" | "default" | "success" | "outline"
> = {
  body: "primary",
  required: "warning",
  recommended: "info",
  optional: "default",
  refs: "success",
  appendix: "outline",
};

export const TemplateSelectorView: React.FC<TemplateSelectorViewProps> = ({
  templates,
  activeTemplateId,
  health,
  isInstallingTex = false,
  onApplyTemplate,
  onBrowseCustomFolder,
  onInstallBuiltinTex,
  onBackToStudio,
}) => {
  const enrichedTemplates = useMemo(() => {
    const source = templates.length > 0 ? templates : ORDERED_FALLBACK_TEMPLATES;
    return source.map(enrichTemplate);
  }, [templates]);

  const initialMatchedId = useMemo(() => {
    const match = enrichedTemplates.find(
      (t) => t.id === activeTemplateId || t.path === activeTemplateId
    );
    return match?.id ?? enrichedTemplates[0]?.id ?? "cvpr2025";
  }, [enrichedTemplates, activeTemplateId]);

  const [selectedId, setSelectedId] = useState<string>(initialMatchedId);
  const [previewId, setPreviewId] = useState<string>(initialMatchedId);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilterKey>("all");
  const [activeTab, setActiveTab] = useState<SheetViewTab>("page1");
  const [marginRulers, setMarginRulers] = useState(true);
  const [figHighlighted, setFigHighlighted] = useState(false);
  const [selectedEndMatterId, setSelectedEndMatterId] = useState<string>("main-body");
  const [copiedTex, setCopiedTex] = useState(false);

  useEffect(() => {
    setSelectedId(initialMatchedId);
    setPreviewId(initialMatchedId);
  }, [initialMatchedId]);

  useEffect(() => {
    setSelectedEndMatterId("main-body");
    setFigHighlighted(false);
  }, [previewId]);

  const activeTemplate = useMemo(
    () =>
      enrichedTemplates.find(
        (t) => t.id === activeTemplateId || t.path === activeTemplateId
      ) ?? null,
    [enrichedTemplates, activeTemplateId]
  );

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedTemplates.filter((tpl) => {
      if (categoryFilter !== "all" && getCategoryBucket(tpl.category) !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        tpl.label.toLowerCase().includes(q) ||
        tpl.category.toLowerCase().includes(q) ||
        tpl.column_layout.toLowerCase().includes(q) ||
        tpl.id.toLowerCase().includes(q)
      );
    });
  }, [enrichedTemplates, categoryFilter, searchQuery]);

  const previewTemplate = useMemo(
    () =>
      enrichedTemplates.find((t) => t.id === previewId) ??
      filteredTemplates[0] ??
      enrichedTemplates[0],
    [enrichedTemplates, filteredTemplates, previewId]
  );

  const isTwoColumn = previewTemplate.column_layout.toLowerCase().includes("two");
  const sourcePathDisplay =
    previewTemplate.path.includes("/") || previewTemplate.path.includes("\\")
      ? previewTemplate.path
      : `templates/${previewTemplate.id}/template.tex`;

  const parsedBullets = useMemo(
    () => parseGuidelineBullets(previewTemplate.guidelines_preview),
    [previewTemplate.guidelines_preview]
  );

  const endMatterBlocks = useMemo(
    () => getEndMatterBlocks(previewTemplate),
    [previewTemplate]
  );

  const activeEndMatterBlock =
    endMatterBlocks.find((b) => b.id === selectedEndMatterId) ?? endMatterBlocks[0];

  const targetPillLabel = activeTemplate
    ? `Target: ${activeTemplate.label} (${activeTemplate.column_layout})`
    : activeTemplateId
      ? `Target: Custom (${activeTemplateId.split(/[\\/]/).pop() || activeTemplateId})`
      : `Target: ${previewTemplate.label} (${previewTemplate.column_layout})`;

  const categoryPills: Array<{ key: CategoryFilterKey; label: string }> = [
    { key: "all", label: `All (${enrichedTemplates.length})` },
    { key: "cv", label: "Computer Vision" },
    { key: "ml", label: "Machine Learning" },
    { key: "nlp", label: "NLP" },
    { key: "journal", label: "Journal / Preprint" },
  ];

  const handleCopyTex = async () => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(previewTemplate.tex_preview);
        setCopiedTex(true);
        setTimeout(() => setCopiedTex(false), 1800);
      } catch {
        // Clipboard permission unavailable in non-interactive environments
      }
    }
  };

  const citationExampleToken = previewTemplate.citation_style
    .toLowerCase()
    .includes("numeric")
    ? "[1, 4]"
    : "(Vaswani et al., 2017)";

  return (
    <div className="flex flex-col gap-5 p-6 max-w-7xl mx-auto w-full">
      {/* Header Bar */}
      <header className="flex flex-col gap-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-foreground">
                LaTeX Template Selector
              </h1>
              <Badge variant="primary" size="sm">
                {targetPillLabel}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Live inspection of column geometry, margin rules, end-matter ordering, and page-limit constraints.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={onBackToStudio}>
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Input Studio
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!onBrowseCustomFolder}
              onClick={() => onBrowseCustomFolder?.()}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Custom Folder
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => onApplyTemplate(previewTemplate.id || previewTemplate.path)}
            >
              <Check className="w-3.5 h-3.5" />
              Apply {previewTemplate.shortLabel} Template
            </Button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search templates by venue, column, or ID..."
            aria-label="Search templates by venue, column, or ID..."
            className="w-full pl-9 pr-8 py-2 rounded-lg border border-border bg-card text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear template search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Main Split Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Panel: Bundled Templates List & Category Pills */}
        <section
          aria-label="Bundled LaTeX templates"
          className="lg:col-span-5 xl:col-span-4 rounded-xl border border-border bg-card p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                BUNDLED TEMPLATES
              </span>
              <Badge variant="outline" size="sm" data-testid="template-count-badge">
                {filteredTemplates.length}
              </Badge>
            </div>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-muted/60 text-muted-foreground">
              paper_orchestra.rs
            </span>
          </div>

          <div
            role="group"
            aria-label="Template categories"
            className="flex flex-wrap gap-1.5"
          >
            {categoryPills.map((pill) => {
              const active = categoryFilter === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategoryFilter(pill.key)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                    active
                      ? "bg-primary text-primary-foreground border-primary shadow-xs"
                      : "bg-background text-muted-foreground border-border hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-2" data-testid="template-list">
            {filteredTemplates.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-background/50 p-5 text-center flex flex-col items-center gap-2">
                <p className="text-xs text-muted-foreground">
                  No templates match &ldquo;{searchQuery || categoryFilter}&rdquo;.
                </p>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setSearchQuery("");
                    setCategoryFilter("all");
                  }}
                >
                  Reset Filters
                </Button>
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const isSelected = tpl.id === selectedId;
                const isActive =
                  tpl.id === activeTemplateId || tpl.path === activeTemplateId;
                const isPreviewing = tpl.id === previewTemplate.id;
                const showGreenDot = isSelected || isActive;

                return (
                  <button
                    key={tpl.id}
                    type="button"
                    data-template-id={tpl.id}
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedId(tpl.id);
                      setPreviewId(tpl.id);
                    }}
                    onMouseEnter={() => setPreviewId(tpl.id)}
                    onFocus={() => setPreviewId(tpl.id)}
                    className={`w-full text-left rounded-lg border p-3 flex flex-col gap-1.5 transition-colors cursor-pointer ${
                      isPreviewing
                        ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                        : showGreenDot
                          ? "border-emerald-500/50 bg-emerald-500/5"
                          : "border-border bg-background/60 hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            showGreenDot ? "bg-emerald-500" : "bg-border"
                          }`}
                          aria-label={showGreenDot ? "Selected template" : undefined}
                          aria-hidden={!showGreenDot}
                        />
                        <span className="text-xs font-semibold text-foreground truncate">
                          {tpl.label}
                        </span>
                      </div>
                      <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border shrink-0">
                        {tpl.id}
                      </code>
                    </div>

                    <div className="flex items-center justify-between gap-2 pl-4 text-[11px] text-muted-foreground">
                      <span className="truncate">
                        {tpl.category} · {tpl.column_layout}
                      </span>
                      <span className="font-medium text-foreground/85 shrink-0">
                        {tpl.page_limit}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right Panel: Live Schematic Paper Preview & Real-Time Venue Explanation */}
        <section
          aria-label="Live template preview and venue explanation"
          className="lg:col-span-7 xl:col-span-8 flex flex-col gap-4"
        >
          {/* Live Schematic Paper Preview Card */}
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            {/* Top Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border bg-background/50">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h2 className="text-sm font-semibold text-foreground">
                  {previewTemplate.label}
                </h2>
                <Badge variant="secondary" size="sm" className="font-mono">
                  {previewTemplate.id}
                </Badge>
                <span className="text-[11px] font-mono text-muted-foreground truncate">
                  {sourcePathDisplay}
                </span>
              </div>

              <div className="shrink-0">
                {health?.tectonic.available ? (
                  <Badge variant="success" size="sm">
                    <CheckCircle2 className="w-3 h-3" />
                    Built-in TeX Ready
                  </Badge>
                ) : health?.pdflatex.available ? (
                  <Badge variant="success" size="sm">
                    <CheckCircle2 className="w-3 h-3" />
                    System pdflatex Ready
                  </Badge>
                ) : onInstallBuiltinTex ? (
                  <Button
                    variant="outline"
                    size="xs"
                    isLoading={isInstallingTex}
                    onClick={() => onInstallBuiltinTex()}
                  >
                    <Download className="w-3 h-3" />
                    {isInstallingTex ? "Installing TeX..." : "Install TeX Engine"}
                  </Button>
                ) : (
                  <Badge variant="warning" size="sm">
                    TeX Engine Not Detected
                  </Badge>
                )}
              </div>
            </div>

            {/* View Tabs & Margin Rulers Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-card">
              <div
                role="tablist"
                aria-label="Paper preview modes"
                className="flex flex-wrap items-center gap-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "page1"}
                  onClick={() => setActiveTab("page1")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    activeTab === "page1"
                      ? "bg-primary/10 text-primary border border-primary/30"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted border border-transparent"
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  Page 1: Title &amp; Body
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "endmatter"}
                  onClick={() => setActiveTab("endmatter")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    activeTab === "endmatter"
                      ? "bg-primary/10 text-primary border border-primary/30"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted border border-transparent"
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  End-Matter &amp; Limits
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "source"}
                  onClick={() => setActiveTab("source")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    activeTab === "source"
                      ? "bg-primary/10 text-primary border border-primary/30"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted border border-transparent"
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  LaTeX Source
                </button>
              </div>

              <button
                type="button"
                aria-pressed={marginRulers}
                onClick={() => setMarginRulers((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                  marginRulers
                    ? "bg-muted text-foreground border-border"
                    : "bg-background text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                <Ruler className="w-3.5 h-3.5" />
                {marginRulers ? "Margin Rulers: On" : "Margin Rulers: Off"}
              </button>
            </div>

            {/* Interactive Paper Sheet Area */}
            <div className="p-4 sm:p-5 bg-muted/30">
              {activeTab === "page1" && (
                <div
                  data-testid="paper-sheet"
                  className="rounded-lg border border-border bg-card shadow-sm overflow-hidden max-w-2xl mx-auto"
                >
                  {marginRulers && (
                    <div
                      data-testid="margin-ruler-bar"
                      className="px-3.5 py-1.5 border-b border-border bg-muted/70 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-muted-foreground"
                    >
                      <span>
                        {previewTemplate.page_size} · Margins: {previewTemplate.margins_summary}
                      </span>
                      <span className="text-primary font-semibold">
                        {previewTemplate.column_width}
                      </span>
                    </div>
                  )}

                  <div className="p-4 sm:p-6">
                    <div
                      data-testid={marginRulers ? "margin-guides" : undefined}
                      className={
                        marginRulers
                          ? "border border-dashed border-primary/40 rounded-sm p-3 sm:p-4 bg-background/30"
                          : "p-1"
                      }
                    >
                      {/* Submission Header Strip */}
                      <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-border/70 text-[10px]">
                        <span className="font-mono text-muted-foreground uppercase tracking-wide truncate">
                          {previewTemplate.review_mode}
                        </span>
                        <Badge
                          variant={isTwoColumn ? "info" : "primary"}
                          size="sm"
                          data-testid="sheet-column-badge"
                        >
                          {isTwoColumn ? "2-COL" : "1-COL"}
                        </Badge>
                      </div>

                      {/* Title & Author Bars */}
                      <div className="text-center mb-3.5 px-2">
                        <div className="text-xs sm:text-sm font-semibold text-foreground tracking-tight">
                          Unified Empirical Synthesis for {previewTemplate.shortLabel}
                        </div>
                        <div className="mt-1.5 inline-flex items-center gap-2 px-2.5 py-0.5 rounded bg-muted/70 border border-border/60 text-[10px] font-mono text-muted-foreground">
                          {previewTemplate.id === "cvpr2025"
                            ? "Anonymous CVPR 2025 Submission · Paper ID ****"
                            : previewTemplate.id === "arxiv_preprint"
                              ? "Author(s) · Open Preprint"
                              : "Anonymous Author(s) · Double-Blind Review"}
                        </div>
                      </div>

                      {/* Schematic Page 1 Columns */}
                      {isTwoColumn ? (
                        <div
                          data-testid="two-column-body"
                          className="grid grid-cols-2 gap-3 text-[10px]"
                        >
                          {/* Left Column */}
                          <div className="flex flex-col gap-2.5 min-w-0">
                            <div className="rounded border border-border bg-muted/40 p-2">
                              <div className="font-semibold text-foreground text-[10px] mb-1">
                                Abstract
                              </div>
                              <div className="space-y-1">
                                <div className="h-1.5 rounded bg-muted-foreground/25 w-full" />
                                <div className="h-1.5 rounded bg-muted-foreground/20 w-11/12" />
                                <div className="h-1.5 rounded bg-muted-foreground/20 w-4/5" />
                              </div>
                              {previewTemplate.id === "ieee_trans" && (
                                <div className="mt-1.5 pt-1 border-t border-border/60 text-[9px] font-mono text-primary">
                                  Index Terms—IEEEkeywords
                                </div>
                              )}
                            </div>

                            <div className="flex flex-col gap-1">
                              <div className="font-semibold text-foreground">
                                1. Introduction
                              </div>
                              <div className="space-y-1">
                                <div className="h-1.5 rounded bg-muted-foreground/25 w-full" />
                                <div className="h-1.5 rounded bg-muted-foreground/20 w-full" />
                                <div className="h-1.5 rounded bg-muted-foreground/20 w-5/6" />
                                <div className="flex items-center gap-1">
                                  <div className="h-1.5 rounded bg-muted-foreground/20 flex-1" />
                                  <span className="text-[9px] font-mono text-primary">
                                    {citationExampleToken}
                                  </span>
                                </div>
                                <div className="h-1.5 rounded bg-muted-foreground/20 w-11/12" />
                              </div>
                            </div>
                          </div>

                          {/* Right Column */}
                          <div className="flex flex-col gap-2.5 min-w-0">
                            <button
                              type="button"
                              onClick={() => setFigHighlighted((v) => !v)}
                              className={`text-left rounded border p-2 transition-colors cursor-pointer ${
                                figHighlighted
                                  ? "border-primary bg-primary/10"
                                  : "border-border bg-background/80 hover:border-primary/50"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 mb-1.5">
                                <span className="font-semibold text-foreground">
                                  Fig. 1 (Column-width)
                                </span>
                                <span className="text-[9px] font-mono text-muted-foreground">
                                  1.0\linewidth
                                </span>
                              </div>
                              <div className="h-11 rounded bg-muted/60 border border-border/60 flex items-end justify-around px-2 pb-1.5 gap-1">
                                <div className="w-3 h-4 rounded-t bg-indigo-500/40" />
                                <div className="w-3 h-7 rounded-t bg-indigo-500/60" />
                                <div className="w-3 h-5 rounded-t bg-emerald-500/50" />
                                <div className="w-3 h-8 rounded-t bg-primary/80" />
                              </div>
                              <div className="mt-1 text-[9px] text-muted-foreground">
                                {figHighlighted
                                  ? `Placed as [t] float at ${previewTemplate.column_width}`
                                  : "Click to inspect float geometry"}
                              </div>
                            </button>

                            <div className="flex flex-col gap-1">
                              <div className="font-semibold text-foreground">
                                {previewTemplate.id === "acl2025" ||
                                previewTemplate.id === "ieee_trans"
                                  ? "2. Methodology"
                                  : "2. Method"}
                              </div>
                              <div className="space-y-1">
                                <div className="h-1.5 rounded bg-muted-foreground/25 w-full" />
                                <div className="h-1.5 rounded bg-muted-foreground/20 w-10/12" />
                                <div className="my-1 px-2 py-1 rounded bg-muted/50 border border-border/60 text-center font-mono text-[9px] text-foreground/80">
                                  L(θ) = E[||f_θ(x) - y||²]
                                </div>
                                <div className="h-1.5 rounded bg-muted-foreground/20 w-11/12" />
                              </div>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div
                          data-testid="single-column-body"
                          className="max-w-[86%] mx-auto flex flex-col gap-2.5 text-[10px]"
                        >
                          <div className="rounded border border-border bg-muted/40 p-2.5">
                            <div className="font-semibold text-foreground mb-1">
                              Abstract
                            </div>
                            <div className="space-y-1">
                              <div className="h-1.5 rounded bg-muted-foreground/25 w-full" />
                              <div className="h-1.5 rounded bg-muted-foreground/20 w-11/12" />
                              <div className="h-1.5 rounded bg-muted-foreground/20 w-5/6" />
                            </div>
                          </div>

                          <div className="flex flex-col gap-1">
                            <div className="font-semibold text-foreground">
                              1. Introduction
                            </div>
                            <div className="space-y-1">
                              <div className="h-1.5 rounded bg-muted-foreground/25 w-full" />
                              <div className="flex items-center gap-1.5">
                                <div className="h-1.5 rounded bg-muted-foreground/20 flex-1" />
                                <span className="text-[9px] font-mono text-primary">
                                  {citationExampleToken}
                                </span>
                              </div>
                              <div className="h-1.5 rounded bg-muted-foreground/20 w-10/12" />
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setFigHighlighted((v) => !v)}
                            className={`text-left rounded border p-2.5 transition-colors cursor-pointer ${
                              figHighlighted
                                ? "border-primary bg-primary/10"
                                : "border-border bg-background/80 hover:border-primary/50"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <span className="font-semibold text-foreground">
                                Fig. 1 (Full-width / 0.85\linewidth)
                              </span>
                              <span className="text-[9px] font-mono text-muted-foreground">
                                {previewTemplate.column_width}
                              </span>
                            </div>
                            <div className="h-12 rounded bg-muted/60 border border-border/60 flex items-end justify-around px-6 pb-1.5 gap-2">
                              <div className="w-5 h-5 rounded-t bg-indigo-500/40" />
                              <div className="w-5 h-7 rounded-t bg-indigo-500/60" />
                              <div className="w-5 h-6 rounded-t bg-emerald-500/50" />
                              <div className="w-5 h-9 rounded-t bg-primary/80" />
                              <div className="w-5 h-8 rounded-t bg-sky-500/60" />
                            </div>
                            {figHighlighted && (
                              <div className="mt-1.5 text-[9px] text-primary font-mono">
                                Centered full-width figure scaled cleanly within {previewTemplate.column_width}
                              </div>
                            )}
                          </button>

                          <div className="flex flex-col gap-1">
                            <div className="font-semibold text-foreground">2. Method</div>
                            <div className="space-y-1">
                              <div className="h-1.5 rounded bg-muted-foreground/25 w-full" />
                              <div className="h-1.5 rounded bg-muted-foreground/20 w-11/12" />
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Sheet Footer */}
                      <div className="flex items-center justify-between pt-2.5 mt-3.5 border-t border-border/70 text-[10px] font-mono text-muted-foreground">
                        <span>Limit: {previewTemplate.page_limit}</span>
                        <span>Page 1</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "endmatter" && (
                <div
                  data-testid="endmatter-sheet"
                  className="rounded-lg border border-border bg-card shadow-sm overflow-hidden max-w-2xl mx-auto"
                >
                  {marginRulers && (
                    <div
                      data-testid="margin-ruler-bar"
                      className="px-3.5 py-1.5 border-b border-border bg-muted/70 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-muted-foreground"
                    >
                      <span>
                        {previewTemplate.page_size} · Margins: {previewTemplate.margins_summary}
                      </span>
                      <span className="text-primary font-semibold">
                        {previewTemplate.page_limit}
                      </span>
                    </div>
                  )}

                  <div className="p-4 sm:p-5 flex flex-col gap-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                        <ShieldAlert className="w-4 h-4 text-primary" />
                        <span>End-Matter Ordering &amp; Page Cap Boundaries</span>
                      </div>
                      <Badge variant="outline" size="sm">
                        {previewTemplate.page_limit}
                      </Badge>
                    </div>

                    <div
                      data-testid="endmatter-sequence"
                      className="flex flex-col gap-2"
                    >
                      {endMatterBlocks.map((block, index) => {
                        const focused = activeEndMatterBlock.id === block.id;
                        return (
                          <button
                            key={block.id}
                            type="button"
                            onClick={() => setSelectedEndMatterId(block.id)}
                            className={`w-full text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                              END_MATTER_TONE_STYLES[block.tone]
                            } ${focused ? "ring-1 ring-primary" : "hover:border-primary/50"}`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="w-5 h-5 rounded-full bg-background border border-border text-[10px] font-mono font-semibold flex items-center justify-center text-foreground">
                                  {index + 1}
                                </span>
                                <span className="text-xs font-semibold text-foreground">
                                  {block.title}
                                </span>
                              </div>
                              <Badge variant={END_MATTER_BADGE_VARIANTS[block.tone]} size="sm">
                                {block.badge}
                              </Badge>
                            </div>
                            <p className="text-[11px] text-muted-foreground mt-1.5 pl-7">
                              {block.detail}
                            </p>
                            {focused && (
                              <div className="mt-2 ml-7 px-2.5 py-1 rounded bg-background/80 border border-border text-[10px] font-mono text-primary">
                                {block.latexHint}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="rounded-lg border border-border bg-muted/30 p-3">
                      <div className="text-[11px] font-semibold text-foreground mb-1.5">
                        Venue Rule Sequence
                      </div>
                      <ul className="space-y-1 text-[11px] text-muted-foreground">
                        {previewTemplate.end_matter_rules.map((rule, idx) => (
                          <li key={`${rule}-${idx}`} className="flex items-start gap-2">
                            <span className="text-primary font-mono">{idx + 1}.</span>
                            <span>{rule}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "source" && (
                <div
                  data-testid="latex-source-sheet"
                  className="rounded-lg border border-border bg-card shadow-sm overflow-hidden max-w-2xl mx-auto"
                >
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-border bg-muted/50 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span className="font-mono text-[11px] text-muted-foreground truncate">
                        {sourcePathDisplay}
                      </span>
                    </div>
                    <Button variant="ghost" size="xs" onClick={handleCopyTex}>
                      <Copy className="w-3 h-3" />
                      {copiedTex ? "Copied" : "Copy LaTeX"}
                    </Button>
                  </div>
                  <pre className="p-4 text-[11px] font-mono leading-relaxed text-foreground overflow-x-auto max-h-96 overflow-y-auto bg-background/60">
                    <code>{previewTemplate.tex_preview}</code>
                  </pre>
                </div>
              )}
            </div>
          </div>

          {/* Real-Time Venue Explanation Card */}
          <div
            data-testid="venue-explanation-card"
            className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary" />
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Real-Time Venue Explanation
                </span>
                <Badge variant="info" size="sm">
                  {previewTemplate.category}
                </Badge>
              </div>
              <Badge variant="outline" size="sm">
                {previewTemplate.review_mode}
              </Badge>
            </div>

            <p className="text-xs text-foreground/90 leading-relaxed">
              {previewTemplate.venue_explanation}
            </p>

            <div className="rounded-lg border border-border bg-background/60 p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground mb-2">
                <BookOpen className="w-3.5 h-3.5 text-primary" />
                <span>Formatting &amp; Author Guidelines</span>
              </div>
              <ul className="space-y-1.5 text-xs text-muted-foreground">
                {parsedBullets.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2 leading-relaxed">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-primary/70 shrink-0" />
                    <span>
                      {item.title && (
                        <strong className="font-semibold text-foreground">
                          {item.title}:{" "}
                        </strong>
                      )}
                      {item.body}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* 3 Summary Metric Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div
                data-testid="metric-column-layout"
                className="rounded-lg border border-border bg-background/70 p-3"
              >
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Column Layout
                </div>
                <div className="text-xs font-semibold text-foreground mt-1">
                  {previewTemplate.column_layout}
                </div>
                <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                  {previewTemplate.column_width}
                </div>
              </div>

              <div
                data-testid="metric-page-limit"
                className="rounded-lg border border-border bg-background/70 p-3"
              >
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Page Limit
                </div>
                <div className="text-xs font-semibold text-foreground mt-1">
                  {previewTemplate.page_limit}
                </div>
                <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                  {previewTemplate.page_size}
                </div>
              </div>

              <div
                data-testid="metric-citation-font"
                className="rounded-lg border border-border bg-background/70 p-3"
              >
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Citation &amp; Font
                </div>
                <div className="text-xs font-semibold text-foreground mt-1">
                  {previewTemplate.citation_style}
                </div>
                <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                  {previewTemplate.font_spec}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

export default TemplateSelectorView;
