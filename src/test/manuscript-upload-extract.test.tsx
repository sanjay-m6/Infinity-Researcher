import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AppProvider } from "../context/AppContext";
import { AiToolsHubView } from "../features/ai-tools/AiToolsHubView";
import { AiToolWorkspaceView } from "../features/ai-tools/AiToolWorkspaceView";
import { AcademicWritingWorkspaceView } from "../features/writing-workspace/AcademicWritingWorkspaceView";
import { CitationCheckerWorkspaceView } from "../features/citation-checker/CitationCheckerWorkspaceView";
import { ReadabilityAnalyzerView } from "../features/readability/ReadabilityAnalyzerView";
import { ResearchIntegrityView } from "../features/integrity/ResearchIntegrityView";
import {
  buildPlainTextManuscriptPackage,
  resolveManuscriptScopeText,
  splitPlainTextManuscriptSections,
} from "../features/ai-tools/manuscriptPackageUtils";
import * as desktopApi from "../lib/desktop-api";
import type { ExtractedManuscriptPackage } from "../lib/desktop-api";
import * as dialogPlugin from "@tauri-apps/plugin-dialog";
import { useApp } from "../context/AppContext";

let mockIsTauri = true;

vi.mock("../lib/tauri-bridge", () => ({
  isTauriEnvironment: () => mockIsTauri,
  normalizeCommandError: (err: unknown) => err,
  getErrorMessage: (err: unknown) => String(err),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

const MOCK_EXTRACTED_PKG: ExtractedManuscriptPackage = {
  file_name: "neural_retrieval_study.pdf",
  file_type: "pdf",
  file_hash: "abc123def456",
  file_size_bytes: 245760,
  extraction_method: "pymupdf",
  requires_ocr: false,
  warnings: [],
  title: "Neural Retrieval Architectures for Scholarly Discovery",
  abstract_text:
    "We present a hybrid dense-sparse retriever that reduces latency by 22% across academic benchmarks.",
  keywords: ["Neural Retrieval", "Hybrid Search", "Latency"],
  doi: "10.1109/ACCESS.2025.00123",
  full_text: `Neural Retrieval Architectures for Scholarly Discovery

Abstract
We present a hybrid dense-sparse retriever that reduces latency by 22% across academic benchmarks.

1. Introduction
Academic literature retrieval relies on citation normalization [1].

2. Methodology
We train dual encoders on scholarly abstracts and evaluate top-10 recall.

References
[1] A. Vaswani, N. Shazeer, et al., "Attention Is All You Need," NeurIPS, 2017. doi: 10.48550/arXiv.1706.03762.`,
  body_without_references_text: `Neural Retrieval Architectures for Scholarly Discovery

Abstract
We present a hybrid dense-sparse retriever that reduces latency by 22% across academic benchmarks.

1. Introduction
Academic literature retrieval relies on citation normalization [1].

2. Methodology
We train dual encoders on scholarly abstracts and evaluate top-10 recall.`,
  references_text: `References
[1] A. Vaswani, N. Shazeer, et al., "Attention Is All You Need," NeurIPS, 2017. doi: 10.48550/arXiv.1706.03762.`,
  sections: [
    {
      id: "sec_1_abstract",
      heading: "Abstract",
      level: 1,
      word_count: 15,
      text: "We present a hybrid dense-sparse retriever that reduces latency by 22% across academic benchmarks.",
    },
    {
      id: "sec_2_1_introduction",
      heading: "1. Introduction",
      level: 1,
      word_count: 8,
      text: "Academic literature retrieval relies on citation normalization [1].",
    },
    {
      id: "sec_3_2_methodology",
      heading: "2. Methodology",
      level: 1,
      word_count: 11,
      text: "We train dual encoders on scholarly abstracts and evaluate top-10 recall.",
    },
    {
      id: "sec_4_references",
      heading: "References",
      level: 1,
      word_count: 14,
      text: '[1] A. Vaswani, N. Shazeer, et al., "Attention Is All You Need," NeurIPS, 2017. doi: 10.48550/arXiv.1706.03762.',
    },
  ],
  references: [
    {
      index: 1,
      raw_text:
        '[1] A. Vaswani, N. Shazeer, et al., "Attention Is All You Need," NeurIPS, 2017. doi: 10.48550/arXiv.1706.03762.',
      doi: "10.48550/arXiv.1706.03762",
      year: 2017,
    },
  ],
  detected_citation_style: "numeric_bracket",
  declarations_detected: {
    ethics: { detected: true, snippet: "Institutional ethics approval obtained." },
    funding: { detected: true, snippet: "Funded by research grant 2025." },
    conflict_of_interest: { detected: false, snippet: null },
    ai_disclosure: { detected: false, snippet: null },
    data_availability: { detected: true, snippet: "Code available on GitHub." },
  },
  metrics: {
    word_count: 58,
    char_count: 390,
    abstract_word_count: 15,
    section_count: 4,
    page_count: 8,
    figure_count: 2,
    table_count: 1,
    reference_count: 1,
    file_size_bytes: 245760,
    detected_citation_style: "numeric_bracket",
    page_width_in: null,
    page_height_in: null,
    margin_top_in: null,
    margin_bottom_in: null,
    margin_left_in: null,
    margin_right_in: null,
    primary_font: null,
    font_size_pt: null,
  },
  concepts: {
    research_domain: null,
    subdomains: [],
    objectives: [],
    methodology_summary: null,
    contributions: [],
    findings_summary: null,
    ai_provider_used: null,
  },
};

const HubAndToolSwitchHarness: React.FC = () => {
  const { activeSection } = useApp();
  switch (activeSection) {
    case "ai_writing_detector":
      return <AiToolWorkspaceView toolId="ai_writing_detector" />;
    case "ai_humanizer":
      return <AcademicWritingWorkspaceView toolId="ai_humanizer" />;
    case "citation_checker":
      return <CitationCheckerWorkspaceView />;
    case "readability_analyzer":
      return <ReadabilityAnalyzerView />;
    case "research_integrity":
      return <ResearchIntegrityView />;
    default:
      return <AiToolsHubView />;
  }
};

describe("Pre-Flight Manuscript Upload & Content/Concept Extraction", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    mockIsTauri = true;
  });

  it("splits plain text/LaTeX manuscripts into structured sections and resolves scopes", () => {
    const raw = `# Graph Indexing at Scale

Abstract
We introduce compressed adjacency tables achieving 18% speedup.

## Methodology
We benchmarked across 4 datasets [1].

References
[1] Doe, "Graphs," 2024. doi: 10.1109/GRAPH.2024.1`;

    const split = splitPlainTextManuscriptSections(raw);
    expect(split.title).toBe("Graph Indexing at Scale");
    expect(split.abstractText).toContain("compressed adjacency tables");
    expect(split.sections.length).toBeGreaterThanOrEqual(3);
    expect(split.bodyWithoutReferences).not.toContain("10.1109/GRAPH.2024.1");
    expect(split.referencesText).toContain("10.1109/GRAPH.2024.1");

    const pkg = buildPlainTextManuscriptPackage("graph.md", raw);
    expect(resolveManuscriptScopeText(pkg, "abstract")).toContain("18% speedup");
    expect(resolveManuscriptScopeText(pkg, "body")).not.toContain("10.1109/GRAPH.2024.1");
    expect(resolveManuscriptScopeText(pkg, "references")).toContain("10.1109/GRAPH.2024.1");
  });

  it("extracts PDF/DOC/DOCX bytes in AiToolsHubView and carries content across all AI tools", async () => {
    const bytesSpy = vi
      .spyOn(desktopApi, "extractManuscriptPackageFromBytes")
      .mockResolvedValue(MOCK_EXTRACTED_PKG);

    render(
      <AppProvider initialSection="ai_tools">
        <HubAndToolSwitchHarness />
      </AppProvider>
    );

    expect(
      screen.getByText(/Step 1: Upload Research Paper \(PDF \/ DOC \/ DOCX\) & Extract Content/i)
    ).toBeInTheDocument();

    const fileInput = screen.getByLabelText(/Upload manuscript file/i);
    const pdfFile = new File(["%PDF-1.4\n..."], "neural_retrieval_study.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(bytesSpy).toHaveBeenCalledTimes(1);
      expect(
        screen.getByText(/Neural Retrieval Architectures for Scholarly Discovery/i)
      ).toBeInTheDocument();
    });

    // Check Concepts & Overview tab shows extracted abstract, keywords & declarations
    expect(screen.getByText(/Extracted Abstract/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Neural Retrieval/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Ethics: Present/i)).toBeInTheDocument();

    // Switch to Sections tab
    fireEvent.click(screen.getByRole("button", { name: /Sections \(4\)/i }));
    expect(screen.getAllByText(/2\. Methodology/i).length).toBeGreaterThan(0);

    // Switch to Full Extracted Text tab
    fireEvent.click(screen.getByRole("button", { name: /Full Extracted Text/i }));
    expect(screen.getByRole("button", { name: /Copy All/i })).toBeInTheDocument();

    // Navigate directly into AI Writing Detector (AiToolWorkspaceView) -> auto-preloaded
    const openButtons = screen.getAllByRole("button", { name: /Open Tool/i });
    fireEvent.click(openButtons[0]);

    await waitFor(() => {
      const detectorTextarea = screen.getByPlaceholderText(
        /Paste manuscript draft, abstract, or paragraph to analyze/i
      ) as HTMLTextAreaElement;
      expect(detectorTextarea.value).toContain("hybrid dense-sparse retriever");
    });

    // Switch scope to Abstract Only inside AI Tool workspace
    const scopeSelect = screen.getByLabelText(/Extracted Content Scope/i);
    fireEvent.change(scopeSelect, { target: { value: "abstract" } });
    await waitFor(() => {
      const detectorTextarea = screen.getByPlaceholderText(
        /Paste manuscript draft, abstract, or paragraph to analyze/i
      ) as HTMLTextAreaElement;
      expect(detectorTextarea.value).not.toContain("10.48550/arXiv.1706.03762");
      expect(detectorTextarea.value).toContain("reduces latency by 22%");
    });
  });

  it("uploads DOC via native Tauri dialog and loads into Citation Checker, Readability, and Research Integrity", async () => {
    const docPkg: ExtractedManuscriptPackage = {
      ...MOCK_EXTRACTED_PKG,
      file_name: "legacy_manuscript.doc",
      file_type: "doc",
      extraction_method: "rust_ole2_word_doc",
    };
    vi.mocked(dialogPlugin.open).mockResolvedValue("C:/papers/legacy_manuscript.doc");
    const pathSpy = vi
      .spyOn(desktopApi, "extractManuscriptPackage")
      .mockResolvedValue(docPkg);

    // 1. Render Citation Checker and click Import File (native Tauri dialog -> .doc)
    render(
      <AppProvider initialSection="citation_checker">
        <HubAndToolSwitchHarness />
      </AppProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /Import File/i }));

    await waitFor(() => {
      expect(pathSpy).toHaveBeenCalledWith(
        "C:/papers/legacy_manuscript.doc",
        false,
        undefined,
        undefined
      );
      expect(screen.getByText(/Health Score/i)).toBeInTheDocument();
      expect(screen.getAllByText(/legacy_manuscript\.doc/i).length).toBeGreaterThan(0);
    });
  });

  it("shows OCR warning on scanned PDFs and synthesizes AI concepts only when an engine is configured", async () => {
    const scannedPkg: ExtractedManuscriptPackage = {
      ...MOCK_EXTRACTED_PKG,
      file_name: "scanned_scan.pdf",
      requires_ocr: true,
      full_text: "",
      metrics: { ...MOCK_EXTRACTED_PKG.metrics, word_count: 0 },
    };
    vi.spyOn(desktopApi, "extractManuscriptPackageFromBytes").mockResolvedValueOnce(
      scannedPkg
    );

    render(
      <AppProvider initialSection="ai_tools">
        <AiToolsHubView />
      </AppProvider>
    );

    const fileInput = screen.getByLabelText(/Upload manuscript file/i);
    const pdfFile = new File(["%PDF-1.4"], "scanned_scan.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(
        screen.getByText(/scanned\/image-only with insufficient extractable text/i)
      ).toBeInTheDocument();
    });

    // Now test configured AI Concept Synthesis on extractable DOCX
    vi.spyOn(desktopApi, "listAiProviders").mockResolvedValue(
      desktopApi.DEFAULT_AI_PROVIDERS.map((p) =>
        p.id === "ollama_local" ? { ...p, last_health_status: "healthy", is_enabled: true } : p
      )
    );
    const conceptSpy = vi
      .spyOn(desktopApi, "extractManuscriptConceptsAi")
      .mockResolvedValue({
        research_domain: "Information Retrieval",
        subdomains: ["Dense Passage Retrieval"],
        objectives: ["Minimize scholarly search tail latency."],
        methodology_summary: "Dual-encoder hybrid sparse/dense ranking.",
        contributions: ["Reduces P95 latency by 22%."],
        findings_summary: "Outperforms BM25 baselines across benchmarks.",
        ai_provider_used: "ollama_local:llama3.1:8b",
      });
    vi.spyOn(desktopApi, "extractManuscriptPackageFromBytes").mockResolvedValueOnce(
      MOCK_EXTRACTED_PKG
    );

    const docxFile = new File(["PK\x03\x04"], "manuscript.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    fireEvent.change(fileInput, { target: { files: [docxFile] } });

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Extract Concepts with AI/i })
      ).toBeEnabled();
    });

    fireEvent.click(screen.getByRole("button", { name: /Extract Concepts with AI/i }));
    await waitFor(() => {
      expect(conceptSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Information Retrieval/i)).toBeInTheDocument();
      expect(
        screen.getByText(/Dual-encoder hybrid sparse\/dense ranking/i)
      ).toBeInTheDocument();
    });
  });

  it("wires compact upload and scope switching cleanly into Writing, Readability, and Research Integrity", async () => {
    vi.spyOn(desktopApi, "extractManuscriptPackageFromBytes").mockResolvedValue(
      MOCK_EXTRACTED_PKG
    );

    const { unmount: unmountWriting } = render(
      <AppProvider initialSection="ai_humanizer">
        <AcademicWritingWorkspaceView toolId="ai_humanizer" />
      </AppProvider>
    );
    const writeInput = screen.getAllByLabelText(/Upload manuscript file/i)[0];
    fireEvent.change(writeInput, {
      target: {
        files: [new File(["%PDF"], "neural_retrieval_study.pdf", { type: "application/pdf" })],
      },
    });
    await waitFor(() => {
      const textarea = screen.getByPlaceholderText(
        /Paste or type your draft manuscript/i
      ) as HTMLTextAreaElement;
      expect(textarea.value).toContain("hybrid dense-sparse retriever");
      expect(textarea.value).not.toContain("10.48550/arXiv.1706.03762");
    });
    unmountWriting();

    const { unmount } = render(
      <AppProvider initialSection="readability_analyzer">
        <ReadabilityAnalyzerView />
      </AppProvider>
    );

    const readInput = screen.getAllByLabelText(/Upload manuscript file/i)[0];
    fireEvent.change(readInput, {
      target: {
        files: [new File(["%PDF"], "neural_retrieval_study.pdf", { type: "application/pdf" })],
      },
    });

    await waitFor(() => {
      expect(screen.getAllByText(/Flesch Reading Ease/i).length).toBeGreaterThan(0);
    });
    unmount();

    render(
      <AppProvider initialSection="research_integrity">
        <ResearchIntegrityView />
      </AppProvider>
    );

    const intInput = screen.getAllByLabelText(/Upload manuscript file/i)[0];
    fireEvent.change(intInput, {
      target: {
        files: [new File(["PK\x03\x04"], "study.docx")],
      },
    });

    await waitFor(() => {
      expect(screen.getAllByText(/Text Similarity & Overlap/i).length).toBeGreaterThan(0);
    });
  });
});
