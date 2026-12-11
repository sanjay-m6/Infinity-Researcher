import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppProvider } from "../context/AppContext";
import { PdfToolbar } from "../components/pdf-viewer/PdfToolbar";
import { EmbeddedPdfViewer } from "../components/pdf-viewer/EmbeddedPdfViewer";
import { SettingsView } from "../features/settings/SettingsView";
import { PaperAnalysisScreen } from "../features/publish-guide/screens/PaperAnalysisScreen";
import { ManuscriptUploadExtractPanel } from "../features/ai-tools/components/ManuscriptUploadExtractPanel";
import { GlobalOcrHost } from "../components/ocr/GlobalOcrHost";
import * as desktopApi from "../lib/desktop-api";
import type { ExtractedManuscriptPackage } from "../lib/desktop-api";
import type { ManuscriptAnalysis } from "../lib/desktop-api/publishGuide";

let mockIsTauri = true;
const eventHandlers: Record<string, Array<(evt: { payload: unknown }) => void>> = {};

vi.mock("../lib/tauri-bridge", () => ({
  isTauriEnvironment: () => mockIsTauri,
  invokeCommand: vi.fn(),
  normalizeCommandError: (err: unknown) => err,
  getErrorMessage: (err: unknown) => String(err),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation(async (eventName: string, cb: (evt: { payload: unknown }) => void) => {
    eventHandlers[eventName] = eventHandlers[eventName] || [];
    eventHandlers[eventName].push(cb);
    return () => {
      eventHandlers[eventName] = (eventHandlers[eventName] || []).filter((fn) => fn !== cb);
    };
  }),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
  default: "mock-worker-url",
}));

let mockPdfNativeItems: Array<{
  str: string;
  transform?: number[];
  width?: number;
  height?: number;
}> = [];

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  Util: {
    transform: vi.fn().mockReturnValue([1, 0, 0, 1, 10, 20]),
  },
  getDocument: vi.fn().mockImplementation(() => ({
    promise: Promise.resolve({
      numPages: 2,
      cleanup: vi.fn(),
      getOutline: vi.fn().mockResolvedValue([]),
      getPage: vi.fn().mockImplementation(() =>
        Promise.resolve({
          getViewport: vi.fn().mockReturnValue({
            width: 600,
            height: 800,
            transform: [1, 0, 0, 1, 0, 0],
          }),
          render: vi.fn().mockReturnValue({
            promise: Promise.resolve(),
            cancel: vi.fn(),
          }),
          getTextContent: vi.fn().mockImplementation(async () => ({
            items: mockPdfNativeItems,
          })),
        })
      ),
    }),
    destroy: vi.fn().mockResolvedValue(undefined),
  })),
}));

beforeAll(() => {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillStyle: "#ffffff",
  });
  HTMLCanvasElement.prototype.toDataURL = vi
    .fn()
    .mockReturnValue("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ");
});

beforeEach(() => {
  vi.restoreAllMocks();
  mockIsTauri = true;
  mockPdfNativeItems = [];
  for (const key of Object.keys(eventHandlers)) {
    delete eventHandlers[key];
  }
});

describe("Global PDF OCR Integration Suite", () => {
  it("renders interactive OCR status controls in PdfToolbar", () => {
    const onRunOcr = vi.fn();
    const onRunVisionOcr = vi.fn();

    const { rerender } = render(
      <PdfToolbar
        paperTitle="Scanned Sample Paper"
        isScanned={true}
        onRunOcr={onRunOcr}
        currentPage={1}
        numPages={3}
        pageInput="1"
        setPageInput={vi.fn()}
        onPageInputSubmit={vi.fn()}
        goToPage={vi.fn()}
        zoom={1}
        setZoom={vi.fn()}
        fitMode="width"
        setFitMode={vi.fn()}
        setRotation={vi.fn()}
        isSidebarOpen={false}
        setIsSidebarOpen={vi.fn()}
        isRightPanelOpen={false}
        setIsRightPanelOpen={vi.fn()}
        showSearch={false}
        setShowSearch={vi.fn()}
        isFullscreen={false}
        setIsFullscreen={vi.fn()}
      />
    );

    expect(screen.getByText(/Scanned \(No OCR\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Run OCR/i }));
    expect(onRunOcr).toHaveBeenCalledTimes(1);

    rerender(
      <PdfToolbar
        paperTitle="Scanned Sample Paper"
        isScanned={false}
        ocrApplied={true}
        ocrEngineUsed="winrt_ocr"
        ocrPageCount={2}
        onRunVisionOcr={onRunVisionOcr}
        currentPage={1}
        numPages={3}
        pageInput="1"
        setPageInput={vi.fn()}
        onPageInputSubmit={vi.fn()}
        goToPage={vi.fn()}
        zoom={1}
        setZoom={vi.fn()}
        fitMode="width"
        setFitMode={vi.fn()}
        setRotation={vi.fn()}
        isSidebarOpen={false}
        setIsSidebarOpen={vi.fn()}
        isRightPanelOpen={false}
        setIsRightPanelOpen={vi.fn()}
        showSearch={false}
        setShowSearch={vi.fn()}
        isFullscreen={false}
        setIsFullscreen={vi.fn()}
      />
    );

    expect(screen.getByText(/OCR Ready · winrt_ocr/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /AI Vision OCR/i }));
    expect(onRunVisionOcr).toHaveBeenCalledTimes(1);
  });

  it("hydrates cached OCR text overlay on scanned pages in EmbeddedPdfViewer", async () => {
    const validPdfBytes = new TextEncoder().encode("%PDF-1.4\n%%EOF").buffer;
    vi.spyOn(desktopApi, "readPaperPdf").mockResolvedValue(validPdfBytes);
    vi.spyOn(desktopApi, "getReaderState").mockResolvedValue(null);
    vi.spyOn(desktopApi, "saveReaderState").mockResolvedValue(undefined as never);
    vi.spyOn(desktopApi, "indexPaperPageTexts").mockResolvedValue(1);
    vi.spyOn(desktopApi, "ocrGetPaperPages").mockResolvedValue([
      {
        page_number: 1,
        text: "Theorem 1.1 Scanned OCR Recovered Text",
        word_count: 6,
        char_count: 39,
        confidence: 0.94,
        ocr_engine: "winrt_ocr",
        language_tag: "en-US",
        image_width: 600,
        image_height: 800,
        from_cache: true,
        lines: [
          {
            text: "Theorem 1.1 Scanned OCR Recovered Text",
            bbox: { left: 40, top: 80, width: 320, height: 18 },
            confidence: 0.94,
          },
        ],
      },
    ]);

    const { container } = render(
      <EmbeddedPdfViewer
        paperId="paper_ocr_1"
        paperTitle="Theorem Scanned Paper"
        localFilePath="C:\\docs\\scanned.pdf"
        isDownloaded={true}
      />
    );

    await waitFor(() => {
      const span = container.querySelector(".ocr-text-span");
      expect(span).not.toBeNull();
      expect(span?.textContent).toContain("Theorem 1.1 Scanned OCR Recovered Text");
    });

    expect(screen.getByText(/OCR Ready · winrt_ocr/i)).toBeInTheDocument();
  });

  it("scales normalized [0..1] OCR bounding boxes onto the viewer viewport", async () => {
    const validPdfBytes = new TextEncoder().encode("%PDF-1.4\n%%EOF").buffer;
    vi.spyOn(desktopApi, "readPaperPdf").mockResolvedValue(validPdfBytes);
    vi.spyOn(desktopApi, "getReaderState").mockResolvedValue(null);
    vi.spyOn(desktopApi, "saveReaderState").mockResolvedValue(undefined as never);
    vi.spyOn(desktopApi, "indexPaperPageTexts").mockResolvedValue(1);
    vi.spyOn(desktopApi, "ocrGetSettings").mockResolvedValue(desktopApi.DEFAULT_OCR_SETTINGS);
    vi.spyOn(desktopApi, "ocrGetPaperPages").mockResolvedValue([
      {
        page_number: 1,
        text: "Fig. 1 Visual normalized box",
        word_count: 5,
        char_count: 28,
        confidence: 0.96,
        ocr_engine: "winrt_ocr",
        language_tag: "en-US",
        image_width: 1200,
        image_height: 1600,
        from_cache: true,
        lines: [
          {
            text: "Fig. 1 Visual normalized box",
            bbox: { left: 0.25, top: 0.5, width: 0.4, height: 0.025 },
            confidence: 0.96,
          },
        ],
      },
    ]);

    const { container } = render(
      <EmbeddedPdfViewer
        paperId="paper_norm_1"
        paperTitle="Normalized BBox Paper"
        localFilePath="C:\\docs\\norm.pdf"
        isDownloaded={true}
      />
    );

    await waitFor(() => {
      const span = container.querySelector(".ocr-text-span") as HTMLElement | null;
      expect(span).not.toBeNull();
      // 0.25 * viewport.width(600) = 150px, 0.5 * viewport.height(800) = 400px
      expect(span?.style.left).toBe("150px");
      expect(span?.style.top).toBe("400px");
      expect(span?.style.fontSize).toBe("20px");
    });
  });

  it("auto-runs OCR on scanned page and also supports manual Run OCR when auto-OCR is disabled", async () => {
    const validPdfBytes = new TextEncoder().encode("%PDF-1.4\n%%EOF").buffer;
    vi.spyOn(desktopApi, "readPaperPdf").mockResolvedValue(validPdfBytes);
    vi.spyOn(desktopApi, "getReaderState").mockResolvedValue(null);
    vi.spyOn(desktopApi, "saveReaderState").mockResolvedValue(undefined as never);
    vi.spyOn(desktopApi, "indexPaperPageTexts").mockResolvedValue(1);
    vi.spyOn(desktopApi, "ocrGetPaperPages").mockResolvedValue([]);
    vi.spyOn(desktopApi, "ocrGetSettings").mockResolvedValue({
      ...desktopApi.DEFAULT_OCR_SETTINGS,
      auto_on_scanned: false,
    });
    vi.spyOn(desktopApi, "ocrGetCapabilities").mockResolvedValue({
      os: "windows",
      winrt_ocr_available: true,
      winrt_languages: ["en-US"],
      macos_vision_available: false,
      tesseract_available: false,
      tesseract_path: null,
      tesseract_languages: [],
      pdfium_available: true,
      pdftoppm_available: false,
      pymupdf_available: false,
      webview_canvas_bridge_ready: true,
      vision_ai_ready: false,
      vision_ai_provider: null,
    });
    const runPageImagesSpy = vi.spyOn(desktopApi, "ocrRunPageImages").mockResolvedValue({
      job_id: "job_manual_1",
      paper_id: "paper_scan_manual",
      file_hash: "h1",
      file_path: "viewer",
      total_pages: 1,
      native_pages_count: 0,
      ocr_pages_count: 1,
      cached_pages_count: 0,
      failed_pages_count: 0,
      engine_used: "winrt_ocr",
      avg_confidence: 0.91,
      full_text: "Manual OCR Recovered Heading",
      rag_chunks_indexed: 1,
      warnings: [],
      cancelled: false,
      pages: [
        {
          page_number: 1,
          text: "Manual OCR Recovered Heading",
          word_count: 4,
          char_count: 28,
          confidence: 0.91,
          ocr_engine: "winrt_ocr",
          language_tag: "en-US",
          image_width: 600,
          image_height: 800,
          from_cache: false,
          lines: [
            {
              text: "Manual OCR Recovered Heading",
              bbox: { left: 20, top: 40, width: 220, height: 18 },
              confidence: 0.91,
            },
          ],
        },
      ],
    });

    const { container } = render(
      <AppProvider>
        <EmbeddedPdfViewer
          paperId="paper_scan_manual"
          paperTitle="Unindexed Scanned Paper"
          localFilePath="C:\\docs\\unindexed.pdf"
          isDownloaded={true}
        />
      </AppProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Scanned \(No OCR\)/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Run OCR/i }));

    await waitFor(() => {
      expect(runPageImagesSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          paperId: "paper_scan_manual",
          indexRag: true,
          pages: expect.arrayContaining([
            expect.objectContaining({
              page_number: 1,
            }),
          ]),
        })
      );
      expect(container.querySelector(".ocr-text-span")?.textContent).toContain(
        "Manual OCR Recovered Heading"
      );
    });
  });

  it("submits rendered page PNGs and normalized layout lines from GlobalOcrHost on ocr:render-pages-request", async () => {
    const validPdfBytes = new TextEncoder().encode("%PDF-1.4\n%%EOF").buffer;
    mockPdfNativeItems = [
      { str: "Fig. 1 Architecture", transform: [12, 0, 0, 12, 60, 600], width: 120, height: 14 },
    ];
    vi.spyOn(desktopApi, "getProviderConfigStatus").mockResolvedValue([]);
    vi.spyOn(desktopApi, "getSystemBehaviorSettings").mockResolvedValue({
      close_behavior: "ask",
      autostart_enabled: false,
      autostart_supported: true,
      start_minimized_to_tray: false,
      tray_available: true,
    });
    vi.spyOn(desktopApi, "ocrGetSettings").mockResolvedValue(desktopApi.DEFAULT_OCR_SETTINGS);
    vi.spyOn(desktopApi, "ocrGetCapabilities").mockResolvedValue({
      os: "windows",
      winrt_ocr_available: true,
      winrt_languages: ["en-US"],
      macos_vision_available: false,
      tesseract_available: false,
      tesseract_path: null,
      tesseract_languages: [],
      pdfium_available: true,
      pdftoppm_available: false,
      pymupdf_available: false,
      webview_canvas_bridge_ready: true,
      vision_ai_ready: false,
      vision_ai_provider: null,
    });
    const readSpy = vi
      .spyOn(desktopApi, "ocrReadRenderSourceBytes")
      .mockResolvedValue(validPdfBytes);
    const submitSpy = vi
      .spyOn(desktopApi, "ocrSubmitRenderedPages")
      .mockResolvedValue(undefined);

    render(
      <AppProvider>
        <GlobalOcrHost />
      </AppProvider>
    );

    await waitFor(() => {
      expect(eventHandlers["ocr:render-pages-request"]?.length).toBeGreaterThan(0);
    });

    await act(async () => {
      for (const cb of eventHandlers["ocr:render-pages-request"] || []) {
        cb({
          payload: {
            request_id: "req_123",
            job_id: "job_123",
            file_path: "C:\\scans\\test.pdf",
            page_numbers: [1],
            dpi: 200,
          },
        });
      }
    });

    await waitFor(() => {
      expect(readSpy).toHaveBeenCalledWith("req_123");
      expect(submitSpy).toHaveBeenCalledWith(
        "req_123",
        expect.arrayContaining([
          expect.objectContaining({
            page_number: 1,
            image_base64: expect.stringContaining("data:image/png;base64,"),
            width: 600,
            height: 800,
            lines: expect.arrayContaining([
              expect.objectContaining({
                text: expect.stringContaining("Fig. 1 Architecture"),
              }),
            ]),
          }),
        ]),
        null
      );
    });
  });

  it("wires PaperAnalysisScreen and SettingsView OCR actions", async () => {
    const onRunOcr = vi.fn();
    const scannedAnalysis: ManuscriptAnalysis = {
      id: "ana_scanned",
      paper_id: null,
      project_id: null,
      file_path: "C:\\scans\\manuscript.pdf",
      file_name: "manuscript.pdf",
      file_type: "pdf",
      file_hash: "hash_1",
      extraction_method: "pdf_lopdf",
      requires_ocr: true,
      title: null,
      abstract_text: null,
      keywords: [],
      research_domain: null,
      subdomains: [],
      objectives: [],
      methodology_summary: null,
      contributions: [],
      findings_summary: null,
      sections: [],
      references: [],
      metrics: null,
      declarations_detected: null,
      ai_provider_used: null,
      warnings: ["Scanned PDF"],
      created_at: "2026-12-11T00:00:00Z",
      updated_at: "2026-12-11T00:00:00Z",
    };

    render(
      <PaperAnalysisScreen
        analysis={scannedAnalysis}
        isRecommending={false}
        hasSelectedVenue={false}
        onFindSuitablePublications={vi.fn()}
        onCheckReadiness={vi.fn()}
        onTriggerUpload={vi.fn()}
        onRunOcr={onRunOcr}
      />
    );

    const reanalyzeBtn = screen.getByRole("button", {
      name: /Run Hybrid OCR & Re-Analyze/i,
    });
    fireEvent.click(reanalyzeBtn);
    expect(onRunOcr).toHaveBeenCalledWith("ana_scanned");

    vi.spyOn(desktopApi, "getProviderConfigStatus").mockResolvedValue([]);
    vi.spyOn(desktopApi, "getSystemBehaviorSettings").mockResolvedValue({
      close_behavior: "ask",
      autostart_enabled: false,
      autostart_supported: true,
      start_minimized_to_tray: false,
      tray_available: true,
    });
    vi.spyOn(desktopApi, "ocrGetSettings").mockResolvedValue(desktopApi.DEFAULT_OCR_SETTINGS);
    vi.spyOn(desktopApi, "ocrGetCapabilities").mockResolvedValue({
      os: "windows",
      winrt_ocr_available: true,
      winrt_languages: ["en-US", "en-GB"],
      macos_vision_available: false,
      tesseract_available: false,
      tesseract_path: null,
      tesseract_languages: [],
      pdfium_available: true,
      pdftoppm_available: false,
      pymupdf_available: false,
      webview_canvas_bridge_ready: true,
      vision_ai_ready: true,
      vision_ai_provider: "gemini",
    });
    vi.spyOn(desktopApi, "ocrCacheMetrics").mockResolvedValue({
      cached_pages: 12,
      cached_files: 3,
    });
    vi.spyOn(desktopApi, "ocrListJobs").mockResolvedValue([]);
    vi.spyOn(desktopApi, "getAiSettings").mockResolvedValue({
      local_only_mode: false,
      never_use_paid_apis: true,
      cloud_paper_sharing_enabled: false,
      active_rag_scope: "paper",
      default_audience_level: "researcher",
      recommendations_diversity_weight: 0.35,
    });
    const aiPrivacyUpdateSpy = vi
      .spyOn(desktopApi, "updateAiSettings")
      .mockResolvedValue(undefined);
    const saveSpy = vi
      .spyOn(desktopApi, "ocrSaveSettings")
      .mockImplementation(async (s) => s);
    const batchSpy = vi.spyOn(desktopApi, "ocrRunLibraryBatch").mockResolvedValue({
      total_targeted: 2,
      succeeded: 2,
      skipped_already_indexed: 0,
      failed: 0,
      total_pages_ocrd: 10,
      results: [],
      warnings: [],
    });

    render(
      <AppProvider initialSection="settings">
        <SettingsView />
      </AppProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Global PDF OCR & Extraction/i)).toBeInTheDocument();
      expect(screen.getByText(/AI Privacy & Context Sharing Guards/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Windows WinRT: Ready/i)).toBeInTheDocument();
    expect(screen.getByText(/Vision AI: gemini/i)).toBeInTheDocument();

    const cloudShareToggle = screen.getByLabelText(/Settings Cloud Paper Context Sharing/i);
    fireEvent.click(cloudShareToggle);
    await waitFor(() => {
      expect(aiPrivacyUpdateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ cloud_paper_sharing_enabled: true })
      );
    });

    const autoToggle = screen.getByLabelText(/Auto-OCR Scanned PDFs/i);
    fireEvent.click(autoToggle);
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({ auto_on_scanned: false })
      );
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Scan Library Scanned PDFs/i })
    );
    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalled();
    });
  });

  it("triggers forceOcr on ManuscriptUploadExtractPanel when scanned package is uploaded", async () => {
    const scannedPkg: ExtractedManuscriptPackage = {
      file_name: "scanned_drop.pdf",
      file_type: "pdf",
      file_hash: "scanhash",
      file_size_bytes: 12000,
      extraction_method: "pdf_lopdf",
      requires_ocr: true,
      warnings: [],
      title: "",
      abstract_text: null,
      keywords: [],
      doi: null,
      full_text: "",
      body_without_references_text: "",
      references_text: "",
      sections: [],
      references: [],
      detected_citation_style: "unknown",
      declarations_detected: {
        ethics: { detected: false, snippet: null },
        funding: { detected: false, snippet: null },
        conflict_of_interest: { detected: false, snippet: null },
        ai_disclosure: { detected: false, snippet: null },
        data_availability: null,
      },
      metrics: {
        word_count: 0,
        char_count: 0,
        abstract_word_count: null,
        section_count: 0,
        page_count: 2,
        figure_count: 0,
        table_count: 0,
        reference_count: 0,
        file_size_bytes: 12000,
        detected_citation_style: null,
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

    const recoveredPkg: ExtractedManuscriptPackage = {
      ...scannedPkg,
      requires_ocr: false,
      extraction_method: "ocr_winrt_ocr",
      title: "Recovered Scanned Title",
      full_text: "Recovered text from OCR",
      metrics: { ...scannedPkg.metrics, word_count: 4 },
    };

    const extractBytesSpy = vi
      .spyOn(desktopApi, "extractManuscriptPackageFromBytes")
      .mockResolvedValueOnce(scannedPkg)
      .mockResolvedValueOnce(recoveredPkg);

    render(
      <AppProvider>
        <ManuscriptUploadExtractPanel variant="hub" />
      </AppProvider>
    );

    const fileInput = screen.getByLabelText(/Upload manuscript file/i);
    const pdfFile = new File(["%PDF-1.4"], "scanned_drop.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Run Hybrid OCR Now/i })
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Run Hybrid OCR Now/i }));

    await waitFor(() => {
      expect(extractBytesSpy).toHaveBeenLastCalledWith(
        "scanned_drop.pdf",
        expect.any(String),
        false,
        null,
        null,
        true
      );
      expect(screen.getByText(/Recovered Scanned Title/i)).toBeInTheDocument();
    });
  });
});
