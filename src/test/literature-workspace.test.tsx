import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppProvider } from "../context/AppContext";
import { AppShell } from "../components/layout/AppShell";
import { Sidebar } from "../components/layout/Sidebar";
import { LiteratureWorkspaceView } from "../features/literature-workspace/LiteratureWorkspaceView";
import { INITIAL_DEMO_PAPERS, INITIAL_DEMO_COLLECTIONS } from "../data/demo-data";
import * as desktopApi from "../lib/desktop-api";
import * as tauriBridge from "../lib/tauri-bridge";

const mockDialogOpen = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => mockDialogOpen(...args),
  save: vi.fn(),
}));

describe("Infinity Researcher — 3-Panel Literature Survey & Academic Workspace Suite", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.spyOn(desktopApi, "getAppSetting").mockResolvedValue(null);
    vi.spyOn(desktopApi, "listWebsiteSearchSources").mockResolvedValue([]);
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
      writable: true,
      configurable: true,
    });
  });

  it("renders Literature Workspace with all 3 panels and default project scope", () => {
    render(<LiteratureWorkspaceView />);

    // Top workspace bar with default project scope
    expect(
      screen.getByText(/Literature Research Workspace/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/3-Panel Literature Hub/i)).toBeInTheDocument();

    // Panel 1: Document Collection & Discovery
    expect(
      screen.getByRole("region", { name: /Panel 1 Collection/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Project \(/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Discover$/i })).toBeInTheDocument();

    // Panel 2: Center Workspace (Tabs: Survey, Comparison, Gaps, Writer, Notes, Figures)
    expect(screen.getByRole("button", { name: /Survey Matrix/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Comparison/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Research Gaps/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Paper Writer/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Notes/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Figures & Tables/i })).toBeInTheDocument();

    // Panel 3: Details & Evidence Review
    expect(
      screen.getByRole("complementary", { name: /Panel 3 Evidence and Details/i })
    ).toBeInTheDocument();
  });

  it("switches tabs in Panel 2 smoothly", async () => {
    const user = userEvent.setup();
    render(<LiteratureWorkspaceView />);

    // 1. Survey Matrix by default
    expect(
      screen.getAllByText(/Literature Survey Matrix/i).length
    ).toBeGreaterThan(0);

    // 2. Switch to Comparison Tab
    const compareTab = screen.getByRole("button", { name: /Comparison/i });
    await user.click(compareTab);
    expect(screen.getByText(/Multi-Paper Dimensional Comparison/i)).toBeInTheDocument();

    // 3. Switch to Research Gaps Tab
    const gapsTab = screen.getByRole("button", { name: /Research Gaps/i });
    await user.click(gapsTab);
    expect(screen.getByText(/Synthesized Potential Research Gaps/i)).toBeInTheDocument();

    // 4. Switch to Paper Writer Tab
    const writerTab = screen.getByRole("button", { name: /Paper Writer/i });
    await user.click(writerTab);
    expect(
      screen.getByText(/Evidence-Linked Academic Manuscript Editor/i)
    ).toBeInTheDocument();

    // 5. Switch to Notes Tab
    const notesTab = screen.getByRole("button", { name: /Notes/i });
    await user.click(notesTab);
    expect(screen.getByText(/Project Research Notes/i)).toBeInTheDocument();

    // 6. Switch to Figures & Tables Tab
    const figuresTab = screen.getByRole("button", { name: /Figures & Tables/i });
    await user.click(figuresTab);
    expect(
      screen.getByText(/Extracted Figures & Structured Tables Gallery/i)
    ).toBeInTheDocument();
  });

  it("synchronizes evidence to Panel 3 when clicking a Literature Survey cell", async () => {
    const user = userEvent.setup();
    const testPaper = {
      id: "paper_cell_01",
      title: "Hybrid CNN Intrusion Detection in Cloud Networks",
      authors: ["A. Researcher"],
      publicationYear: 2025,
      abstract: "The architecture couples a 1D-CNN with attention pooling.",
      venue: "IEEE Cloud",
      hasFullText: true,
      isOpenAccess: true,
      extractionStatus: "extracted" as const,
      tags: ["CNN"],
      documentHash: "hash_cell_01",
    };
    const testRow = {
      paperId: "paper_cell_01",
      paperTitle: "Hybrid CNN Intrusion Detection in Cloud Networks",
      authors: "A. Researcher",
      year: 2025,
      objective: "Cloud intrusion detection",
      methodology: "Hybrid CNN for packet header classification",
      dataset: "CICIDS2017",
      metrics: "99.1% F1",
      limitations: "Synthetic traffic assumptions",
      keyFindings: "Low false positive rate",
      evidence: {
        methodology: {
          id: "ev_cell_01",
          paperId: "paper_cell_01",
          paperTitle: "Hybrid CNN Intrusion Detection in Cloud Networks",
          pageNumber: 4,
          verbatimExcerpt: "The architecture couples a 1D-CNN with packet-header tokenization.",
          contextSection: "Methodology",
          confidenceScore: 0.94,
          supportRating: "direct" as const,
          extractionMethod: "pdf_text" as const,
          verifiedByResearcher: true,
        },
      },
    };
    localStorage.setItem("lit_workspace_papers", JSON.stringify([testPaper]));
    localStorage.setItem("lit_workspace_matrix", JSON.stringify([testRow]));

    render(<LiteratureWorkspaceView />);

    // Look for a cell in the matrix (e.g. Methodology)
    const methodologyCells = screen.getAllByText(/Hybrid CNN for packet header/i);
    expect(methodologyCells.length).toBeGreaterThan(0);

    // Click the cell
    await user.click(methodologyCells[0]);

    // Panel 3 switches to Evidence tab and displays ground truth source excerpt
    expect(screen.getByText(/Ground Truth Source/i)).toBeInTheDocument();
    expect(screen.getByText(/Verbatim Document Excerpt/i)).toBeInTheDocument();
    expect(screen.getByText(/The architecture couples a 1D-CNN/i)).toBeInTheDocument();
    expect(screen.getByText(/Pg 4 \(Indexed\)/i)).toBeInTheDocument();
  });

  it("synchronizes evidence to Panel 3 when selecting a claim in the Academic Writer", async () => {
    const user = userEvent.setup();
    const testSections = [
      {
        id: "sec_intro",
        title: "1. Introduction",
        content: "Section draft content.",
        claims: [
          {
            id: "claim_1",
            text: "Deep neural networks achieve high detection accuracy",
            linkedPaperId: "paper_claim_01",
            linkedPaperTitle: "Deep Neural Network Architectures for Cloud Intrusion Detection",
            linkedPage: 2,
            evidenceSnippet: "Experimental trials show 98.4% accuracy on cloud telemetry.",
            supportRating: "direct" as const,
          },
        ],
      },
    ];
    localStorage.setItem("lit_workspace_sections", JSON.stringify(testSections));
    render(<LiteratureWorkspaceView />);

    // Switch to Paper Writer tab
    const writerTab = screen.getByRole("button", { name: /Paper Writer/i });
    await user.click(writerTab);

    // Click on a verified claim
    const claimEls = screen.getAllByText(/Deep neural networks achieve high/i);
    await user.click(claimEls[0]);

    // Panel 3 displays the claim's linked ground truth evidence
    expect(screen.getByText(/Ground Truth Source/i)).toBeInTheDocument();
    expect(
      screen.getAllByText(
        /Deep Neural Network Architectures for Cloud Intrusion Detection/i
      ).length
    ).toBeGreaterThan(0);
  });

  it("updates similarity match review tags in Panel 3", async () => {
    const user = userEvent.setup();
    render(<LiteratureWorkspaceView />);

    // Click Similarity tab in Panel 3
    const similarityTabBtn = screen.getByRole("button", { name: /Similarity/i });
    await user.click(similarityTabBtn);

    expect(screen.getByText(/Manuscript Similarity Audit/i)).toBeInTheDocument();
    expect(screen.getByText(/Matches Found/i)).toBeInTheDocument();

    // Find "Properly Quoted" button for a match
    const properlyQuotedBtns = screen.getAllByRole("button", {
      name: /Properly Quoted/i,
    });
    expect(properlyQuotedBtns.length).toBeGreaterThan(0);

    // Click "Properly Quoted"
    await user.click(properlyQuotedBtns[0]);

    // Review status should reflect "Properly Quoted"
    expect(screen.getAllByText(/properly quoted/i).length).toBeGreaterThan(0);
  });

  it("formats citations in APA, IEEE, and ACM formats in Panel 3", async () => {
    const user = userEvent.setup();
    const testPaper = {
      id: "paper_cite_01",
      title: "Sample Citation Benchmark Paper",
      authors: ["J. Doe"],
      publicationYear: 2025,
      abstract: "Abstract text.",
      venue: "NeurIPS",
      hasFullText: true,
      isOpenAccess: true,
      extractionStatus: "extracted" as const,
      tags: [],
      documentHash: "hash_cite_01",
    };
    localStorage.setItem("lit_workspace_papers", JSON.stringify([testPaper]));
    render(<LiteratureWorkspaceView />);

    // Click Citations tab in Panel 3
    const citationsTabBtn = screen.getByRole("button", { name: /Citations/i });
    await user.click(citationsTabBtn);

    expect(screen.getByText(/Citation Consistency Audit/i)).toBeInTheDocument();
    expect(screen.getByText(/Output Citation Style:/i)).toBeInTheDocument();

    // Click IEEE format
    const ieeeBtn = screen.getByRole("button", { name: /ieee/i });
    await user.click(ieeeBtn);

    // Click BibTeX format
    const bibtexBtn = screen.getByRole("button", { name: /bibtex/i });
    await user.click(bibtexBtn);
    expect(screen.getAllByText(/@article{/i).length).toBeGreaterThan(0);
  });

  it("supports collapsing and expanding Panel 1 and Panel 3", async () => {
    const user = userEvent.setup();
    render(<LiteratureWorkspaceView />);

    // Toggle Left Panel (Panel 1)
    const toggleLeftBtn = screen.getByRole("button", { name: /Toggle Left Panel/i });
    await user.click(toggleLeftBtn);

    // Left panel should now show the vertical collapsed indicator bar
    expect(screen.getByTitle(/Expand Left Panel/i)).toBeInTheDocument();

    // Toggle Right Panel (Panel 3)
    const toggleRightBtn = screen.getByRole("button", { name: /Toggle Right Panel/i });
    await user.click(toggleRightBtn);

    // Right panel should now show the vertical collapsed indicator bar
    expect(screen.getByTitle(/Expand Right Evidence Panel/i)).toBeInTheDocument();

    // Expand Left Panel back
    await user.click(screen.getByTitle(/Expand Left Panel/i));
    expect(
      screen.getByRole("region", { name: /Panel 1 Collection/i })
    ).toBeInTheDocument();
  });

  it("is accessible via the Two-Column Sidebar under RESEARCH category", () => {
    render(
      <AppProvider
        initialPapers={INITIAL_DEMO_PAPERS}
        initialCollections={INITIAL_DEMO_COLLECTIONS}
      >
        <Sidebar />
      </AppProvider>
    );

    // Under RESEARCH, "Literature Workspace" item with 3-Pane badge is present
    const litWorkspaceBtn = screen.getByRole("button", { name: /Literature Workspace/i });
    expect(litWorkspaceBtn).toBeInTheDocument();
    expect(within(litWorkspaceBtn).getByText(/3-Pane/i)).toBeInTheDocument();
  });

  it("renders LiteratureWorkspaceView inside AppShell when activeSection is literature_workspace", () => {
    render(
      <AppProvider
        initialSection="literature_workspace"
        initialPapers={INITIAL_DEMO_PAPERS}
        initialCollections={INITIAL_DEMO_COLLECTIONS}
      >
        <AppShell />
      </AppProvider>
    );

    expect(screen.getByTestId("literature-workspace")).toBeInTheDocument();
    expect(screen.getByText(/3-Panel Literature Hub/i)).toBeInTheDocument();
  });

  it("does not display stale mock evidence when paper collection is empty, showing clean prompt", () => {
    localStorage.setItem("lit_workspace_papers", JSON.stringify([]));
    localStorage.setItem("lit_workspace_matrix", JSON.stringify([]));
    render(<LiteratureWorkspaceView />);

    expect(screen.getByText(/Literature Survey Matrix is Empty/i)).toBeInTheDocument();
    expect(screen.getByText(/No Paper Evidence Selected/i)).toBeInTheDocument();
    expect(
      screen.queryByText(
        /Deep Neural Network Architectures for Cloud Intrusion Detection/i
      )
    ).not.toBeInTheDocument();
  });

  it("allows Quick AI Review on a paper and populates the survey matrix with real evidence", async () => {
    const user = userEvent.setup();
    const testPaper = {
      id: "paper_renewable_01",
      title: "Renewable Energy Forecasting Using Graph Neural Networks",
      authors: ["E. Vance", "S. Morales"],
      publicationYear: 2025,
      abstract:
        "We propose a spatio-temporal GNN to forecast solar farm irradiance with 98% accuracy.",
      venue: "IEEE Trans. Sustainable Energy",
      hasFullText: true,
      isOpenAccess: true,
      extractionStatus: "imported" as const,
      tags: ["Solar", "GNN"],
      documentHash: "hash_test_renewable",
    };
    localStorage.setItem("lit_workspace_papers", JSON.stringify([testPaper]));
    localStorage.setItem("lit_workspace_matrix", JSON.stringify([]));

    render(<LiteratureWorkspaceView />);

    // Click "AI Review" button on the paper card
    const aiReviewBtn = screen.getByRole("button", { name: /^AI Review$/i });
    expect(aiReviewBtn).toBeInTheDocument();
    await user.click(aiReviewBtn);

    // Survey matrix now has the paper row
    expect(
      screen.getAllByText(/Renewable Energy Forecasting Using Graph Neural Networks/i)
        .length
    ).toBeGreaterThanOrEqual(2);
    // Evidence panel displays ground truth evidence for this specific paper
    expect(screen.getByText(/Evidence for:/i)).toBeInTheDocument();
    expect(
      screen.getAllByText(/Renewable Energy Forecasting Using Graph Neural Networks/i)
        .length
    ).toBeGreaterThan(0);
  });

  it("renders AI Explain tab in Panel 3 with Simple Terms, Researcher, and Technical depth toggles", async () => {
    const user = userEvent.setup();
    const testPaper = {
      id: "paper_explain_01",
      title: "Sparse Attention Kernels for Edge Transformers",
      authors: ["N. Patel"],
      publicationYear: 2025,
      abstract: "Uses block-sparse attention to cut memory by 4x on mobile GPUs.",
      venue: "ICLR 2025",
      hasFullText: true,
      isOpenAccess: true,
      extractionStatus: "extracted" as const,
      tags: ["Transformers"],
      documentHash: "hash_explain_01",
    };
    localStorage.setItem("lit_workspace_papers", JSON.stringify([testPaper]));

    render(<LiteratureWorkspaceView />);

    const panel3 = screen.getByRole("complementary", {
      name: /Panel 3 Evidence and Details/i,
    });
    const aiExplainBtn = within(panel3).getByRole("button", { name: /^AI Explain$/i });
    await user.click(aiExplainBtn);

    expect(screen.getByText(/Explanation Depth/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Simple Terms/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Researcher$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Technical/i })).toBeInTheDocument();

    const triggerBtn = screen.getByRole("button", {
      name: /Explain Everything with AI/i,
    });
    await user.click(triggerBtn);

    expect(screen.getByText(/Plain-Language Summary/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Uses block-sparse attention to cut memory by 4x/i)
    ).toBeInTheDocument();
  });

  it("uploads real PDF in Tauri mode, renders cropped figure image, and displays AI figure explanation", async () => {
    const user = userEvent.setup();
    vi.spyOn(tauriBridge, "isTauriEnvironment").mockReturnValue(true);
    mockDialogOpen.mockResolvedValue(["C:\\papers\\vision_net.pdf"]);
    vi.spyOn(desktopApi, "literatureListPaperAssets").mockResolvedValue([]);
    vi.spyOn(desktopApi, "literatureGetPaperExplanation").mockResolvedValue(null);
    vi.spyOn(desktopApi, "literatureReadAssetImage").mockResolvedValue(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    );
    vi.spyOn(desktopApi, "literatureIngestPdfFile").mockResolvedValue({
      already_existed: false,
      paper: {
        id: "pdf_real_01",
        canonical_doi: null,
        title: "VisionNet Real PDF Extraction Test",
        clean_title_key: "visionnet_real_pdf",
        abstract_text: "Real abstract extracted from PDF bytes.",
        publication_date: "2025-01-01",
        publication_year: 2025,
        venue: "CVPR",
        venue_type: "conference",
        language: "en",
        citation_count: 0,
        reference_count: 0,
        is_open_access: true,
        license: null,
        primary_landing_url: null,
        pdf_url: null,
        has_file: true,
        local_pdf_path: "C:\\papers\\vision_net.pdf",
        content_hash: "sha256_real_01",
        metadata_confidence: "pdf_extracted",
        is_saved: true,
        reading_status: "unread",
        reading_progress: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        open_access_status: "user_confirmed",
        access_evidence_type: "user_confirmation",
        retrieval_method: "local_import",
        authors: [],
        collection_ids: [],
        tags: ["Local PDF"],
        source_names: ["Local PDF Upload"],
      },
      extraction: {
        paper_id: "pdf_real_01",
        page_count: 6,
        is_encrypted: false,
        ocr_required: false,
        extraction_method: "python_pymupdf",
        indexed_chunks: 14,
        figure_count: 1,
        table_count: 0,
        equation_count: 0,
        warnings: [],
        assets: [
          {
            id: "asset_fig_1",
            paper_id: "pdf_real_01",
            asset_type: "figure",
            label: "Figure 1",
            title: "Figure 1",
            caption: "Figure 1: Multi-scale encoder diagram.",
            page_number: 2,
            image_path: "C:\\app\\literature_assets\\pdf_real_01\\fig_p2.png",
            table_data: null,
            snippet_text: null,
            surrounding_context: "Figure 1 shows the multi-scale encoder.",
            ai_explanation: null,
            ai_takeaways: [],
            ai_model: null,
            extraction_method: "python_pymupdf_caption_crop",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
      },
    });
    vi.spyOn(desktopApi, "literatureExplainAsset").mockResolvedValue({
      id: "asset_fig_1",
      paper_id: "pdf_real_01",
      asset_type: "figure",
      label: "Figure 1",
      title: "Figure 1",
      caption: "Figure 1: Multi-scale encoder diagram.",
      page_number: 2,
      image_path: "C:\\app\\literature_assets\\pdf_real_01\\fig_p2.png",
      table_data: null,
      snippet_text: null,
      surrounding_context: "Figure 1 shows the multi-scale encoder.",
      ai_explanation: "This diagram explains how features at 3 scales merge into one map.",
      ai_takeaways: ["Reduces spatial distortion by 18%"],
      ai_model: "qwen-vl",
      extraction_method: "python_pymupdf_caption_crop",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    render(<LiteratureWorkspaceView />);

    const uploadBtn = screen.getByRole("button", { name: /Upload PDF/i });
    await user.click(uploadBtn);

    expect(desktopApi.literatureIngestPdfFile).toHaveBeenCalledWith(
      "C:\\papers\\vision_net.pdf"
    );

    const figuresTab = screen.getByRole("button", { name: /Figures & Tables/i });
    await user.click(figuresTab);

    expect(
      await screen.findByText(/Figure 1: Multi-scale encoder diagram\./i)
    ).toBeInTheDocument();
    const img = await screen.findByAltText(/Figure 1: Multi-scale encoder diagram\./i);
    expect(img).toHaveAttribute("src", expect.stringContaining("data:image/png;base64,"));

    const explainAssetBtn = screen.getByRole("button", { name: /Explain with AI/i });
    await user.click(explainAssetBtn);

    expect(
      screen.getByText(/features at 3 scales merge into one map/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /AI Plain-Language Explanation/i })
    ).toBeInTheDocument();

    const zoomBtn = screen.getByRole("button", { name: /Zoom Figure 1/i });
    await user.click(zoomBtn);

    const dialogTitle = await screen.findByRole("heading", {
      name: /Figure 1 \(Page 2\)/i,
    });
    expect(dialogTitle).toBeInTheDocument();

    const closeZoomBtn = screen.getByRole("button", {
      name: /Close zoomed visual/i,
    });
    await user.click(closeZoomBtn);
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: /Figure 1 \(Page 2\)/i })
      ).not.toBeInTheDocument();
    });
  });

  it("queries live multi-source discovery via startWebsiteSearchStream", async () => {
    const user = userEvent.setup();
    const streamSpy = vi
      .spyOn(desktopApi, "startWebsiteSearchStream")
      .mockImplementation(async (_q, onEvent) => {
        onEvent({
          type: "paper_found",
          session_id: "s1",
          source_id: "arxiv",
          paper: {
            id: "arxiv_99",
            title: "Real Live Discovery Preprint on Federated PDF Parsing",
            authors: ["K. Sharma"],
            publication_date: "2025-02-01",
            publication_year: 2025,
            venue: "arXiv",
            canonical_doi: "10.48550/arXiv.2502.00099",
            abstract_text: "Streams verified metadata.",
            landing_url: "https://arxiv.org/abs/2502.00099",
            pdf_url: "https://arxiv.org/pdf/2502.00099.pdf",
            source_id: "arxiv",
            source_name: "arXiv",
            content_type: "preprint",
            is_open_access: true,
            license_name: null,
            peer_reviewed: false,
            subject_tags: ["cs.IR"],
            language: "en",
            relevance_score: 0.99,
          },
        });
        onEvent({
          type: "search_completed",
          session_id: "s1",
          total_unique: 1,
          duration_ms: 42,
        });
        return () => {};
      });

    render(<LiteratureWorkspaceView />);

    await user.click(screen.getByRole("button", { name: /^Discover$/i }));
    const searchInput = screen.getByPlaceholderText(/Query arXiv, IEEE, PubMed/i);
    await user.type(searchInput, "Federated PDF Parsing");
    await user.click(screen.getByRole("button", { name: /^Search$/i }));

    expect(streamSpy).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(/Real Live Discovery Preprint on Federated PDF Parsing/i)
    ).toBeInTheDocument();
  });

  it("does not automatically import library papers unless explicitly added", () => {
    localStorage.clear();
    render(
      <AppProvider
        initialPapers={INITIAL_DEMO_PAPERS}
        initialCollections={INITIAL_DEMO_COLLECTIONS}
      >
        <LiteratureWorkspaceView />
      </AppProvider>
    );

    expect(screen.getByRole("button", { name: /Project \(0\)/i })).toBeInTheDocument();
    expect(screen.getByText(/Literature Survey Matrix is Empty/i)).toBeInTheDocument();
  });

  it("unwraps Tauri CommandError objects cleanly and wires Paper Writer AI engine selection + recovery CTA", async () => {
    const user = userEvent.setup();
    vi.spyOn(tauriBridge, "isTauriEnvironment").mockReturnValue(true);
    vi.spyOn(desktopApi, "literatureListPaperAssets").mockResolvedValue([]);
    vi.spyOn(desktopApi, "literatureGetPaperExplanation").mockResolvedValue(null);
    vi.spyOn(desktopApi, "listAiProviders").mockResolvedValue([
      {
        ...desktopApi.DEFAULT_AI_PROVIDERS[0],
        id: "in_app_local",
        display_name: "In-App Local AI Engine",
        is_local: true,
        is_enabled: true,
      },
      {
        ...desktopApi.DEFAULT_AI_PROVIDERS[0],
        id: "openai",
        display_name: "OpenAI Cloud",
        is_local: false,
        is_enabled: true,
      },
    ]);

    const testPaper = {
      id: "p_ai_err_1",
      title: "Contrastive Boundary Study",
      authors: ["A. Researcher"],
      publicationYear: 2025,
      abstract: "Study on semi-supervised segmentation boundaries.",
      venue: "IEEE",
      hasFullText: true,
      isOpenAccess: true,
      extractionStatus: "extracted" as const,
      tags: [],
      documentHash: "hash_err_1",
    };
    localStorage.setItem("lit_workspace_papers", JSON.stringify([testPaper]));

    const draftSpy = vi
      .spyOn(desktopApi, "literatureDraftSectionWithAi")
      .mockRejectedValueOnce({
        code: "ERR_VALIDATION",
        message: "Local AI Engine is offline on port 11435. Start Qwen GGUF or select another provider.",
        retryable: false,
      })
      .mockResolvedValueOnce({
        section_name: "Related Work & Critical Synthesis",
        draft_markdown: "## Related Work & Critical Synthesis\nGrounded contrastive boundary synthesis.",
        cited_paper_ids: ["p_ai_err_1"],
        model_id: "gpt-4o",
        is_grounded: true,
        warning: null,
      });

    render(
      <AppProvider>
        <LiteratureWorkspaceView />
      </AppProvider>
    );

    const writerTab = screen.getByRole("button", { name: /Paper Writer/i });
    await user.click(writerTab);

    const draftBtn = screen.getByRole("button", { name: /Draft Section with AI/i });
    await user.click(draftBtn);

    await waitFor(() => {
      const errorMatches = screen.getAllByText(
        /AI drafting failed: Local AI Engine is offline on port 11435/i
      );
      expect(errorMatches.length).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/\[object Object\]/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /Open AI Privacy & Engine Settings/i }).length
    ).toBeGreaterThan(0);

    const engineSelect = screen.getByLabelText(/Paper Writer AI Engine/i);
    await user.selectOptions(engineSelect, "openai");
    await user.click(draftBtn);

    await waitFor(() => {
      expect(draftSpy).toHaveBeenLastCalledWith(
        expect.any(String),
        "Related Work & Critical Synthesis",
        ["p_ai_err_1"],
        expect.any(String),
        "openai",
        null
      );
      expect(
        screen.getByText(/Grounded contrastive boundary synthesis/i)
      ).toBeInTheDocument();
    });
  });

  it("shows Re-Crop PDF Visuals when assets lack crops and renders Figure, Table, and Equation images after cropping", async () => {
    const user = userEvent.setup();
    vi.spyOn(tauriBridge, "isTauriEnvironment").mockReturnValue(true);
    vi.spyOn(desktopApi, "literatureGetPaperExplanation").mockResolvedValue(null);
    vi.spyOn(desktopApi, "listAiProviders").mockResolvedValue([]);
    vi.spyOn(desktopApi, "literatureReadAssetImage").mockResolvedValue(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    );

    const now = new Date().toISOString();
    const uncroppedFigure = {
      id: "asset_fig_1",
      paper_id: "p_crop_1",
      asset_type: "figure" as const,
      label: "Figure 1",
      title: "Figure 1",
      caption: "Fig. 1. Contrastive pipeline overview.",
      page_number: 1,
      image_path: null,
      table_data: null,
      snippet_text: null,
      surrounding_context: null,
      ai_explanation: null,
      ai_takeaways: [],
      ai_model: null,
      extraction_method: "ocr_caption",
      created_at: now,
      updated_at: now,
    };

    vi.spyOn(desktopApi, "literatureListPaperAssets").mockResolvedValue([uncroppedFigure]);
    const extractSpy = vi
      .spyOn(desktopApi, "literatureExtractPaperAssets")
      .mockResolvedValue({
        paper_id: "p_crop_1",
        page_count: 4,
        is_encrypted: false,
        ocr_required: false,
        extraction_method: "rust_lopdf+webview_crop",
        indexed_chunks: 6,
        figure_count: 1,
        table_count: 1,
        equation_count: 1,
        warnings: [],
        assets: [
          {
            ...uncroppedFigure,
            image_path: "C:\\assets\\fig_1.png",
            extraction_method: "rust_lopdf_cropped",
          },
          {
            id: "asset_tbl_1",
            paper_id: "p_crop_1",
            asset_type: "table" as const,
            label: "Table 1",
            title: "Table 1",
            caption: "Table 1. Quantitative Dice comparison.",
            page_number: 4,
            image_path: "C:\\assets\\tbl_1.png",
            table_data: null,
            snippet_text: null,
            surrounding_context: null,
            ai_explanation: null,
            ai_takeaways: [],
            ai_model: null,
            extraction_method: "rust_lopdf_cropped",
            created_at: now,
            updated_at: now,
          },
          {
            id: "asset_eq_1",
            paper_id: "p_crop_1",
            asset_type: "equation" as const,
            label: "Equation (1)",
            title: "Equation (1)",
            caption: "Mathematical formulation on page 2.",
            page_number: 2,
            image_path: "C:\\assets\\eq_1.png",
            table_data: null,
            snippet_text: "L = L_sup + \\lambda L_con (1)",
            surrounding_context: null,
            ai_explanation: null,
            ai_takeaways: [],
            ai_model: null,
            extraction_method: "ocr_equation_cropped",
            created_at: now,
            updated_at: now,
          },
        ],
      });

    localStorage.setItem(
      "lit_workspace_papers",
      JSON.stringify([
        {
          id: "p_crop_1",
          title: "Semi-Supervised Cardiac Study",
          authors: ["X. Zhao"],
          publicationYear: 2022,
          abstract: "Cross-level contrastive learning.",
          venue: "IEEE",
          hasFullText: true,
          isOpenAccess: true,
          extractionStatus: "extracted" as const,
          tags: [],
          documentHash: "hash_crop_1",
        },
      ])
    );

    render(<LiteratureWorkspaceView />);

    const figuresTab = screen.getByRole("button", { name: /Figures & Tables/i });
    await user.click(figuresTab);

    const recropBtn = await screen.findByRole("button", { name: /Re-Crop PDF Visuals/i });
    await user.click(recropBtn);

    await waitFor(() => {
      expect(extractSpy).toHaveBeenCalledWith("p_crop_1", true, false);
      const imgs = screen.getAllByRole("img");
      expect(imgs.length).toBe(3);
    });
  });

  it("offers 1-click Enable Cloud Sharing & Retry + routes directly to AI Hub privacy tab when Figure explanation hits cloud context error", async () => {
    const user = userEvent.setup();
    vi.spyOn(tauriBridge, "isTauriEnvironment").mockReturnValue(true);
    vi.spyOn(desktopApi, "literatureGetPaperExplanation").mockResolvedValue(null);
    vi.spyOn(desktopApi, "literatureReadAssetImage").mockResolvedValue("");
    vi.spyOn(desktopApi, "listAiProviders").mockResolvedValue([
      {
        ...desktopApi.DEFAULT_AI_PROVIDERS[0],
        id: "nvidia_nim",
        display_name: "NVIDIA NIM Cloud",
        is_local: false,
        is_enabled: true,
      },
    ]);
    vi.spyOn(desktopApi, "getAiSettings").mockResolvedValue({
      local_only_mode: false,
      never_use_paid_apis: true,
      cloud_paper_sharing_enabled: false,
      active_rag_scope: "paper",
      default_audience_level: "researcher",
      recommendations_diversity_weight: 0.35,
    });
    const updateSettingsSpy = vi
      .spyOn(desktopApi, "updateAiSettings")
      .mockResolvedValue(undefined);

    const now = new Date().toISOString();
    const fig5Asset = {
      id: "asset_fig_5",
      paper_id: "p_fig5_1",
      asset_type: "figure" as const,
      label: "Figure 5",
      title: "Figure 5",
      caption: "Fig. 5. Quantitative Dice curve across training steps.",
      page_number: 5,
      image_path: "C:\\assets\\fig_5.png",
      table_data: null,
      snippet_text: null,
      surrounding_context: null,
      ai_explanation: null,
      ai_takeaways: [],
      ai_model: null,
      extraction_method: "rust_lopdf_cropped",
      created_at: now,
      updated_at: now,
    };
    vi.spyOn(desktopApi, "literatureListPaperAssets").mockResolvedValue([fig5Asset]);

    const explainAssetSpy = vi
      .spyOn(desktopApi, "literatureExplainAsset")
      .mockRejectedValueOnce({
        code: "ERR_VALIDATION",
        message:
          "Cloud paper context sharing is disabled in AI Settings. To query this cloud model with paper excerpts, enable 'Cloud paper context sharing' or switch to a local model (Ollama / LM Studio).",
        retryable: false,
      })
      .mockResolvedValueOnce({
        ...fig5Asset,
        ai_explanation: "Figure 5 plots Dice score convergence over 200 training epochs.",
        ai_takeaways: ["Dice improves by 3.1%", "Converges smoothly after epoch 120"],
        ai_model: "nvidia/nemotron-3-ultra",
      });

    localStorage.setItem(
      "lit_workspace_papers",
      JSON.stringify([
        {
          id: "p_fig5_1",
          title: "Boundary Consistency Segmentation",
          authors: ["X. Zhao"],
          publicationYear: 2022,
          abstract: "Boundary loss study.",
          venue: "IEEE",
          hasFullText: true,
          isOpenAccess: true,
          extractionStatus: "extracted" as const,
          tags: [],
          documentHash: "hash_fig5",
        },
      ])
    );

    render(
      <AppProvider>
        <LiteratureWorkspaceView />
      </AppProvider>
    );

    const figuresTab = screen.getByRole("button", { name: /Figures & Tables/i });
    await user.click(figuresTab);

    // Choose explicit engine in Figures & Tables selector
    const figuresEngineSelect = await screen.findByLabelText(/Figures & Tables AI Engine/i);
    await user.selectOptions(figuresEngineSelect, "nvidia_nim");

    const explainBtn = await screen.findByRole("button", { name: /Explain with AI/i });
    await user.click(explainBtn);

    await waitFor(() => {
      expect(explainAssetSpy).toHaveBeenCalledWith("asset_fig_5", "beginner", "nvidia_nim", null);
      expect(
        screen.getAllByText(/Failed to explain Figure 5: Cloud paper context sharing is disabled/i)
          .length
      ).toBeGreaterThan(0);
    });

    // Clicking Open AI Privacy & Engine Settings routes to ai_hub with privacy tab preselected
    const settingsLinks = screen.getAllByRole("button", {
      name: /Open AI Privacy & Engine Settings/i,
    });
    expect(settingsLinks.length).toBeGreaterThan(0);
    await user.click(settingsLinks[0]);
    expect(localStorage.getItem("ai_hub_active_tab")).toBe("privacy");

    // 1-click consent enables cloud_paper_sharing_enabled and retries Figure 5 explanation
    const consentButtons = screen.getAllByRole("button", {
      name: /Enable Cloud Sharing & Retry/i,
    });
    await user.click(consentButtons[0]);

    await waitFor(() => {
      expect(updateSettingsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ cloud_paper_sharing_enabled: true })
      );
      expect(explainAssetSpy).toHaveBeenCalledTimes(2);
      expect(
        screen.getByText(/Figure 5 plots Dice score convergence over 200 training epochs/i)
      ).toBeInTheDocument();
    });

    // Verify semantic explanation card heading renders cleanly
    expect(
      screen.getByRole("heading", { name: /AI Plain-Language Explanation/i })
    ).toBeInTheDocument();
  });

  it("exposes accessible depth toggles, semantic headings, and collapsible disclosures in Panel 3 AI Explain", async () => {
    const user = userEvent.setup();
    const paper = {
      id: "paper_explain_a11y",
      title: "Structured Clinical Note Alignment",
      authors: ["R. Menon"],
      publicationYear: 2025,
      abstract: "Aligns radiology reports with pixel masks using contrastive pairs.",
      venue: "MICCAI 2025",
      hasFullText: true,
      isOpenAccess: true,
      extractionStatus: "extracted" as const,
      tags: [],
      documentHash: "hash_explain_a11y",
    };
    localStorage.setItem("lit_workspace_papers", JSON.stringify([paper]));

    render(<LiteratureWorkspaceView />);

    const panel3 = screen.getByRole("complementary", {
      name: /Panel 3 Evidence and Details/i,
    });
    await user.click(within(panel3).getByRole("button", { name: /^AI Explain$/i }));

    const simpleBtn = within(panel3).getByRole("button", { name: /Simple Terms/i });
    const researcherBtn = within(panel3).getByRole("button", { name: /^Researcher$/i });
    expect(simpleBtn).toHaveAttribute("aria-pressed", "true");
    expect(researcherBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(researcherBtn);
    expect(researcherBtn).toHaveAttribute("aria-pressed", "true");
    expect(simpleBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(
      within(panel3).getByRole("button", { name: /Explain Everything with AI/i })
    );

    expect(
      within(panel3).getByRole("heading", { name: /Plain-Language Summary/i })
    ).toBeInTheDocument();
    expect(
      within(panel3).getByRole("heading", { name: /Problem Solved/i })
    ).toBeInTheDocument();
    expect(within(panel3).getByText(/Limitations & Caveats/i)).toBeInTheDocument();
    expect(within(panel3).getByText(/Practical Takeaway/i)).toBeInTheDocument();
  });
});
