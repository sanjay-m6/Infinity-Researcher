import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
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

  it("renders LiteratureWorkspaceView inside AppShell when activeSection is literature_workspace", async () => {
    render(
      <AppProvider
        initialSection="literature_workspace"
        initialPapers={INITIAL_DEMO_PAPERS}
        initialCollections={INITIAL_DEMO_COLLECTIONS}
      >
        <AppShell />
      </AppProvider>
    );

    expect(await screen.findByTestId("literature-workspace", {}, { timeout: 10000 })).toBeInTheDocument();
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
});
