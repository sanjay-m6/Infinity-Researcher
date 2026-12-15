import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../app/App";
import { AppProvider } from "../context/AppContext";
import { Sidebar } from "../components/layout/Sidebar";
import { Toolbar } from "../components/layout/Toolbar";
import {
  PublishGuideView,
  publishGuideStore,
  setPublishGuideDeepLink,
} from "../features/publish-guide";
import { ALL_DIRECTORY_SITES } from "../features/publish-guide/publishDirectoryData";
import * as desktopApi from "../lib/desktop-api";
import * as publishGuideApi from "../lib/desktop-api/publishGuide";
import * as tauriBridge from "../lib/tauri-bridge";
import type {
  BatchLookupResult,
  ComplianceReport,
  GuidanceMessage,
  GuidanceSession,
  GuidelineVersion,
  ManuscriptAnalysis,
  PublishNotification,
  ScopusTitleListImportSummary,
  VenueAnnualStatsResponse,
  VenueDetails,
  VenueMonitor,
  VenueRecommendation,
  VenueRecord,
} from "../lib/desktop-api/publishGuide";

const mockDialogOpen = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => mockDialogOpen(...args),
}));

const MOCK_ANALYSIS: ManuscriptAnalysis = {
  id: "ana_1",
  paper_id: null,
  project_id: null,
  file_path: "C:\\papers\\vision_transformer.pdf",
  file_name: "vision_transformer.pdf",
  file_type: "pdf",
  file_hash: "sha256_abc123",
  extraction_method: "pymupdf",
  requires_ocr: false,
  title: "Adaptive Sparse Attention for Efficient Visual Recognition",
  abstract_text: "We present adaptive sparse attention achieving 2.1x throughput.",
  keywords: ["Vision Transformer", "Sparse Attention", "Efficiency"],
  research_domain: "Computer Vision",
  subdomains: ["Efficient Deep Learning", "Visual Recognition"],
  objectives: ["Reduce quadratic self-attention complexity"],
  methodology_summary: "Dynamic block-sparse token routing evaluated on ImageNet-1K.",
  contributions: ["2.1x inference speedup with 0.4% accuracy gain"],
  findings_summary: "Outperforms dense ViT-Base across latency budgets.",
  sections: [
    { heading: "1. Introduction", level: 1, word_count: 850, page_start: 1, summary: null },
    { heading: "2. Method", level: 1, word_count: 1450, page_start: 3, summary: null },
  ],
  references: [
    {
      index: 1,
      raw_text: "Vaswani et al., Attention Is All You Need, NeurIPS 2017.",
      doi: "10.5555/3295222.3295349",
      year: 2017,
    },
  ],
  metrics: {
    word_count: 4200,
    char_count: 26800,
    abstract_word_count: 142,
    section_count: 6,
    page_count: 8,
    figure_count: 5,
    table_count: 3,
    reference_count: 38,
    file_size_bytes: 1850000,
    detected_citation_style: "numeric_bracket",
    page_width_in: 8.5,
    page_height_in: 11,
    margin_top_in: 1.0,
    margin_bottom_in: 1.0,
    margin_left_in: 0.75,
    margin_right_in: 0.75,
    primary_font: "Times New Roman",
    font_size_pt: 10,
  },
  declarations_detected: {
    ethics: { detected: true, snippet: "No human subjects were involved." },
    funding: { detected: true, snippet: "Supported by NSF Grant #12345." },
    conflict_of_interest: { detected: false, snippet: null },
    ai_disclosure: { detected: true, snippet: "Grammar editing assistance disclosed." },
    data_availability: { detected: true, snippet: "Code released upon acceptance." },
  },
  ai_provider_used: "in_app_local",
  warnings: [],
  created_at: "2026-12-08T10:00:00Z",
  updated_at: "2026-12-08T10:00:00Z",
};

const MOCK_OCR_ANALYSIS: ManuscriptAnalysis = {
  ...MOCK_ANALYSIS,
  id: "ana_ocr",
  file_name: "scanned_manuscript.pdf",
  title: null,
  requires_ocr: true,
  abstract_text: null,
  warnings: ["PDF contains 10 pages with only 14 extracted characters; OCR required."],
  metrics: {
    ...(MOCK_ANALYSIS.metrics as NonNullable<ManuscriptAnalysis["metrics"]>),
    word_count: 3,
    page_count: 10,
  },
};

const MOCK_DIAMOND_VENUE: VenueRecord = {
  id: "venue_jmlr",
  name: "Journal of Machine Learning Research",
  normalized_name: "journal of machine learning research",
  venue_type: "journal",
  issn: "1532-4435",
  eissn: "1533-7928",
  issn_l: "1532-4435",
  openalex_source_id: "S118988714",
  crossref_issn: "1532-4435",
  doaj_id: "jmlr-doaj-1",
  publisher: "JMLR Inc.",
  country_code: "US",
  homepage_url: "https://jmlr.org/",
  guidelines_url: "https://jmlr.org/author-info.html",
  submission_url: "https://jmlr.org/submit/",
  apc_policy_url: "https://jmlr.org/author-info.html",
  ethics_policy_url: "https://jmlr.org/ethics.html",
  rss_feed_url: "https://jmlr.org/jmlr.xml",
  bundled_template_id: null,
  publication_route: "diamond_oa",
  is_open_access: true,
  is_free_to_read: true,
  is_free_to_publish: true,
  submission_fee: {
    label: "Submission Fee",
    amount: 0,
    currency: "USD",
    amount_usd_approx: 0,
    is_free: true,
    billing_unit: "per_submission",
    notes: "No submission fee",
    source_url: "https://jmlr.org/author-info.html",
    source_name: "JMLR Official",
    last_verified_at: "2026-12-08T09:00:00Z",
  },
  apc_fee: {
    label: "Article Processing Charge",
    amount: 0,
    currency: "USD",
    amount_usd_approx: 0,
    is_free: true,
    billing_unit: "per_article",
    notes: "Diamond Open Access — $0 APC",
    source_url: "https://jmlr.org/author-info.html",
    source_name: "DOAJ",
    last_verified_at: "2026-12-08T09:00:00Z",
  },
  oa_fee: null,
  conference_fee: null,
  extra_charges: [],
  waiver_policy: "No publication fee charged to any author.",
  fee_source_url: "https://jmlr.org/author-info.html",
  fee_last_verified_at: "2026-12-08T09:00:00Z",
  verification_status: "verified",
  scopus_status: "Indexed",
  wos_status: "Indexed",
  doaj_status: "Listed in DOAJ",
  peer_review_policy: "Single-blind peer review",
  editorial_board_url: "https://jmlr.org/editorial-board.html",
  retraction_policy_url: "https://jmlr.org/ethics.html",
  verification_signals: [
    {
      signal_key: "issn_checksum",
      source_name: "ISO 3297 Check-Digit",
      status: "pass",
      weight: 0.25,
      summary: "Valid ISSN 1532-4435 and eISSN 1533-7928 check digits.",
      evidence_url: "https://portal.issn.org/resource/ISSN/1532-4435",
      checked_at: "2026-12-08T09:00:00Z",
    },
    {
      signal_key: "doaj_registry",
      source_name: "DOAJ API",
      status: "pass",
      weight: 0.4,
      summary: "Verified Diamond OA journal with $0 APC in DOAJ.",
      evidence_url: "https://doaj.org/toc/1533-7928",
      checked_at: "2026-12-08T09:00:00Z",
    },
  ],
  last_verified_at: "2026-12-08T09:00:00Z",
  sources_provenance: [
    {
      source_name: "DOAJ",
      source_record_id: "jmlr-doaj-1",
      source_url: "https://doaj.org/toc/1533-7928",
      fetched_at: "2026-12-08T09:00:00Z",
    },
  ],
  topics: [{ id: "t_ml", name: "Machine Learning", score: 0.95 }],
  metrics: {
    works_count: 3200,
    cited_by_count: 145000,
    h_index: 210,
    i10_index: 1900,
    two_yr_mean_citedness: 5.4,
    current_dois_count: 350,
    backfile_dois_count: 2850,
    review_turnaround_days: 90,
    acceptance_rate_pct: null,
    metrics_source: "OpenAlex",
  },
  is_followed: true,
  created_at: "2026-12-08T08:00:00Z",
  updated_at: "2026-12-08T09:00:00Z",
};

const MOCK_GOLD_OA_VENUE: VenueRecord = {
  ...MOCK_DIAMOND_VENUE,
  id: "venue_cvpr2025",
  name: "CVPR 2025 (IEEE/CVF)",
  normalized_name: "cvpr 2025 ieee cvf",
  venue_type: "conference",
  issn: null,
  eissn: null,
  issn_l: null,
  doaj_id: null,
  publisher: "IEEE / Computer Vision Foundation",
  homepage_url: "https://cvpr.thecvf.com/",
  guidelines_url: "https://cvpr.thecvf.com/Conferences/2025/AuthorGuidelines",
  submission_url: "https://openreview.net/",
  bundled_template_id: "cvpr2025",
  publication_route: "gold_oa",
  is_open_access: true,
  is_free_to_read: true,
  is_free_to_publish: false,
  apc_fee: {
    label: "Publication Fee / APC",
    amount: 2190,
    currency: "USD",
    amount_usd_approx: 2190,
    is_free: false,
    billing_unit: "per_paper",
    notes: "Gold OA / author registration fee applies",
    source_url: "https://cvpr.thecvf.com/",
    source_name: "Official",
    last_verified_at: "2026-12-08T09:00:00Z",
  },
  verification_status: "caution",
  doaj_status: null,
  is_followed: false,
};

const MOCK_RECOMMENDATIONS: VenueRecommendation[] = [
  {
    venue: MOCK_DIAMOND_VENUE,
    match_score: 92,
    topic_score: 94,
    scope_score: 90,
    cost_fit_score: 100,
    verification_bonus: 15,
    match_reasons: ["Strong topic overlap with sparse attention & ML", "$0 Diamond OA"],
    cautions: [],
    estimated_cost_label: "Free to publish ($0 APC)",
    recommended_route: "diamond_oa",
  },
  {
    venue: MOCK_GOLD_OA_VENUE,
    match_score: 86,
    topic_score: 95,
    scope_score: 88,
    cost_fit_score: 65,
    verification_bonus: 5,
    match_reasons: ["Computer Vision domain match", "Bundled CVPR 2025 template"],
    cautions: ["Author publication / conference fee applies ($2,190 USD)"],
    estimated_cost_label: "$2,190 USD fee applies",
    recommended_route: "gold_oa",
  },
];

const MOCK_GUIDELINE_V2: GuidelineVersion = {
  id: "gv_2",
  venue_id: "venue_jmlr",
  version_number: 2,
  source_url: "https://jmlr.org/author-info.html",
  retrieval_method: "http_conditional_get",
  content_hash: "hash_v2",
  etag: '"v2-etag"',
  last_modified: "Mon, 08 Dec 2026 09:00:00 GMT",
  effective_date: "2026-12-08",
  retrieved_at: "2026-12-08T09:30:00Z",
  verification_status: "verified",
  raw_text: "Updated page limit to 9 pages and added mandatory AI Usage Disclosure.",
  parsed_rules: {
    page_limit: 9,
    word_limit: null,
    abstract_word_limit: 250,
    reference_limit: null,
    required_sections: ["Abstract", "Introduction", "Methodology", "AI Disclosure"],
    required_declarations: ["Ethics", "Funding", "Conflict of Interest", "AI Disclosure"],
    citation_style: "author_year",
    formatting_notes: ["Submit PDF compiled with jmlr2e.sty"],
    column_layout: "Single-Column",
    font_spec: "11pt Computer Modern",
    margin_spec: "1.0 in",
    page_size: "US Letter",
    review_mode: "Single-Blind",
    submission_formats: ["PDF", "LaTeX Source"],
    ai_policy_summary: "Authors must disclose generative AI writing or coding tools.",
    ethics_requirements: ["Include conflict of interest statement"],
    deadlines: ["Rolling submissions year-round"],
  },
  diff_from_prev: {
    previous_version_id: "gv_1",
    previous_version_number: 1,
    changed_fields: [
      {
        field: "page_limit",
        previous_value: "8",
        new_value: "9",
        severity: "moderate",
      },
    ],
    added_sections: ["AI Disclosure"],
    removed_sections: ["Paper Checklist Draft"],
    text_lines_added: 6,
    text_lines_removed: 2,
  },
  change_summary: "Increased page limit from 8 to 9 and added AI Disclosure section.",
  ai_explanation:
    "The venue expanded the recommended body length by 1 page and made AI usage disclosure mandatory.",
  change_severity: "moderate",
  is_current: true,
};

const MOCK_MONITOR: VenueMonitor = {
  id: "mon_jmlr",
  venue_id: "venue_jmlr",
  poll_interval_hours: 24,
  last_checked_at: "2026-12-08T09:30:00Z",
  next_check_at: "2026-12-09T09:30:00Z",
  status: "active",
  consecutive_errors: 0,
  circuit_state: "closed",
  last_error: null,
  created_at: "2026-12-08T08:00:00Z",
  updated_at: "2026-12-08T09:30:00Z",
};

const MOCK_COMPLIANCE_REPORT: ComplianceReport = {
  id: "rep_1",
  analysis_id: "ana_1",
  venue_id: "venue_jmlr",
  guideline_version_id: "gv_2",
  overall_status: "needs_revision",
  score: 75,
  checks: [
    {
      check_key: "page_limit",
      category: "manuscript_format",
      label: "Main Body Page Limit",
      status: "pass",
      expected: "<= 9 pages",
      actual: "8 pages",
      detail: "Manuscript falls within the 9-page limit.",
      source_url: "https://jmlr.org/author-info.html",
      guideline_chunk_id: "chk_1",
      actionable_fix: null,
    },
    {
      check_key: "coi_decl",
      category: "ethics_declarations",
      label: "Conflict of Interest Statement",
      status: "fail",
      expected: "Explicit Conflict of Interest section",
      actual: "Not detected",
      detail: "No conflict of interest declaration was detected in the manuscript.",
      source_url: "https://jmlr.org/ethics.html",
      guideline_chunk_id: "chk_2",
      actionable_fix: "Add a Conflict of Interest section before References.",
    },
    {
      check_key: "citation_style",
      category: "references",
      label: "Citation Formatting Style",
      status: "warn",
      expected: "author_year (natbib)",
      actual: "numeric_bracket",
      detail: "Detected numeric brackets instead of JMLR author-year format.",
      source_url: "https://jmlr.org/author-info.html",
      guideline_chunk_id: "chk_3",
      actionable_fix: "Switch bibliographystyle to jmlr2e / natbib author-year.",
    },
  ],
  ai_summary: "Resolve the missing Conflict of Interest declaration and adjust citation style.",
  created_at: "2026-12-08T10:15:00Z",
};

const MOCK_NOTIFICATIONS: PublishNotification[] = [
  {
    id: "notif_1",
    venue_id: "venue_jmlr",
    monitor_id: "mon_jmlr",
    guideline_version_id: "gv_2",
    notification_type: "guideline_changed",
    severity: "warning",
    title: "JMLR Author Guidelines Updated (v2)",
    message: "Page limit changed from 8 to 9 and AI Disclosure added.",
    diff: MOCK_GUIDELINE_V2.diff_from_prev,
    official_source_url: "https://jmlr.org/author-info.html",
    is_read: false,
    email_sent_at: null,
    created_at: "2026-12-08T09:30:00Z",
  },
  {
    id: "notif_2",
    venue_id: "venue_jmlr",
    monitor_id: "mon_jmlr",
    guideline_version_id: "gv_2",
    notification_type: "verification_info",
    severity: "info",
    title: "DOAJ Verification Confirmed",
    message: "JMLR remains indexed in DOAJ with $0 APC.",
    diff: null,
    official_source_url: "https://doaj.org/toc/1533-7928",
    is_read: true,
    email_sent_at: null,
    created_at: "2026-12-07T09:30:00Z",
  },
];

const MOCK_SESSION: GuidanceSession = {
  id: "sess_1",
  title: "JMLR Readiness & Fee Check",
  analysis_id: "ana_1",
  venue_id: "venue_jmlr",
  created_at: "2026-12-08T10:20:00Z",
  updated_at: "2026-12-08T10:20:00Z",
};

const MOCK_GUIDANCE_REPLY: GuidanceMessage = {
  id: "msg_a_1",
  session_id: "sess_1",
  role: "assistant",
  content:
    "### Verified Facts\n- JMLR charges **$0 APC** (Diamond Open Access).\n\n### Recommendations\n- Add a Conflict of Interest section before submission.",
  citations: [
    {
      chunk_id: "chk_1",
      version_id: "gv_2",
      venue_id: "venue_jmlr",
      section_title: "Author Fees & Diamond OA",
      snippet: "JMLR has no submission fees or article processing charges.",
      source_url: "https://jmlr.org/author-info.html",
      retrieved_at: "2026-12-08T09:30:00Z",
      is_verified: true,
    },
  ],
  guideline_version_ids: ["gv_2"],
  provider_id: "in_app_local",
  model_name: "qwen2.5-7b",
  is_verified: true,
  created_at: "2026-12-08T10:21:00Z",
};

function setupDefaultPublishGuideSpies() {
  vi.spyOn(desktopApi, "getAppSetting").mockResolvedValue(null);
  vi.spyOn(desktopApi, "listWebsiteSearchSources").mockResolvedValue([]);

  vi.spyOn(publishGuideApi, "publishGuideListAnalyses").mockResolvedValue([MOCK_ANALYSIS]);
  vi.spyOn(publishGuideApi, "publishGuideSearchVenues").mockResolvedValue([
    MOCK_DIAMOND_VENUE,
    MOCK_GOLD_OA_VENUE,
  ]);
  vi.spyOn(publishGuideApi, "publishGuideDiscoverVenues").mockResolvedValue([
    MOCK_DIAMOND_VENUE,
    MOCK_GOLD_OA_VENUE,
  ]);
  vi.spyOn(publishGuideApi, "publishGuideSeedBundledVenues").mockResolvedValue([
    MOCK_DIAMOND_VENUE,
    MOCK_GOLD_OA_VENUE,
  ]);
  vi.spyOn(publishGuideApi, "publishGuideSeedDirectoryVenues").mockResolvedValue([
    MOCK_DIAMOND_VENUE,
    MOCK_GOLD_OA_VENUE,
  ]);
  vi.spyOn(publishGuideApi, "publishGuideGetVenueAnnualStats").mockResolvedValue({
    venue_id: "venue_jmlr",
    venue_name: "Journal of Machine Learning Research",
    issn: "1532-4435",
    openalex_source_id: "S118988714",
    publication_frequency: "Continuous",
    retrieved_at: "2026-12-09T10:00:00Z",
    stats: [],
    warnings: [],
  } as VenueAnnualStatsResponse);
  vi.spyOn(publishGuideApi, "publishGuideGetVenueDetails").mockResolvedValue({
    venue: MOCK_DIAMOND_VENUE,
    current_guideline: MOCK_GUIDELINE_V2,
    monitor: MOCK_MONITOR,
  } as VenueDetails);
  vi.spyOn(publishGuideApi, "publishGuideListGuidelineVersions").mockResolvedValue([
    MOCK_GUIDELINE_V2,
  ]);
  vi.spyOn(publishGuideApi, "publishGuideListMonitors").mockResolvedValue([
    MOCK_MONITOR,
  ]);
  vi.spyOn(publishGuideApi, "publishGuideListNotifications").mockResolvedValue(
    MOCK_NOTIFICATIONS
  );
  vi.spyOn(publishGuideApi, "publishGuideUnreadCount").mockResolvedValue(1);
  vi.spyOn(publishGuideApi, "publishGuideListComplianceReports").mockResolvedValue([
    MOCK_COMPLIANCE_REPORT,
  ]);
  vi.spyOn(publishGuideApi, "publishGuideListGuidanceSessions").mockResolvedValue([
    MOCK_SESSION,
  ]);
  vi.spyOn(publishGuideApi, "publishGuideListGuidanceMessages").mockResolvedValue([]);
  vi.spyOn(publishGuideApi, "publishGuideGetPreferences").mockResolvedValue({
    has_sherpa_api_key: false,
    has_scopus_api_key: false,
    default_poll_hours: 24,
    email_alerts_enabled: false,
  });
  vi.spyOn(publishGuideApi, "publishGuideRecommendVenues").mockResolvedValue(
    MOCK_RECOMMENDATIONS
  );
}

describe("Infinity Publish Guide UI & IPC Suite", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    publishGuideStore.reset();
    mockDialogOpen.mockReset();
    vi.restoreAllMocks();
    setupDefaultPublishGuideSpies();
  });

  it("wires Sidebar badge, Toolbar title, and CommandPalette navigation to Publish Guide", { timeout: 30000 }, async () => {
    const user = userEvent.setup({ delay: null });
    vi.spyOn(publishGuideApi, "publishGuideUnreadCount").mockResolvedValue(2);

    render(<App />);

    const nav = screen.getByRole("navigation", { name: "Main Navigation" });
    const publishBtn = await within(nav).findByRole("button", {
      name: /Publish Guide/i,
    });
    expect(within(publishBtn).getByText("New")).toBeInTheDocument();
    expect(
      await within(publishBtn).findByLabelText(/2 unread guideline alerts/i)
    ).toBeInTheDocument();

    // Navigate via Sidebar
    await user.click(publishBtn);
    expect(
      screen.getByRole("heading", { name: "Infinity Publish Guide", level: 1 })
    ).toBeInTheDocument();
    expect(await screen.findByTestId("publish-guide-workspace", {}, { timeout: 10000 })).toBeInTheDocument();

    // Navigate away then back via Ctrl+K CommandPalette
    await user.click(within(nav).getByRole("button", { name: /Discover Papers/i }));
    expect(
      await screen.findByRole("heading", { name: "Discover Research Papers", level: 1 }, { timeout: 10000 })
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open command palette" }));
    const searchBox = screen.getByPlaceholderText(
      "Type a screen name or search papers..."
    );
    await user.type(searchBox, "Publish Guide");
    const cmdOption = await screen.findByText(/Analyze manuscripts, verify journals/i);
    await user.click(cmdOption);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Infinity Publish Guide", level: 1 })
      ).toBeInTheDocument();
    });
  });

  it("renders Toolbar metadata cleanly for publish_guide section", () => {
    render(
      <AppProvider initialSection="publish_guide">
        <Sidebar />
        <Toolbar />
      </AppProvider>
    );

    expect(
      screen.getByRole("heading", { name: "Infinity Publish Guide", level: 1 })
    ).toBeInTheDocument();
  });

  it("uploads manuscript, surfaces OCR warning, and invokes Find Suitable Publications", async () => {
    const user = userEvent.setup();
    const analyzeSpy = vi
      .spyOn(publishGuideApi, "publishGuideAnalyzeManuscript")
      .mockResolvedValue(MOCK_OCR_ANALYSIS);

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    const loadedTitles = await screen.findAllByText(/Adaptive Sparse Attention/i);
    expect(loadedTitles.length).toBeGreaterThan(0);

    const fileInput = screen.getByTestId(
      "publish-guide-file-input"
    ) as HTMLInputElement;
    const pdfFile = new File(["%PDF-1.4"], "scanned_manuscript.pdf", {
      type: "application/pdf",
    });
    await user.upload(fileInput, pdfFile);

    await waitFor(() => {
      expect(analyzeSpy).toHaveBeenCalledWith({
        file_path: "scanned_manuscript.pdf",
        use_ai_enrichment: true,
      });
    });

    expect(
      await screen.findByText(/OCR Required — Scanned \/ Image-Only PDF Detected/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/PDF contains 10 pages with only 14 extracted characters/i)
    ).toBeInTheDocument();

    // Select full structured analysis to check layout & CTA
    const leftRail = screen.getByLabelText("Manuscripts and Venue Filters");
    await user.click(
      within(leftRail).getByRole("button", {
        name: /^Adaptive Sparse Attention for Efficient Visual Recognition/i,
      })
    );
    expect(await screen.findByText(/Times New Roman/i)).toBeInTheDocument();
    expect(screen.getByText(/numeric_bracket/i)).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /Find Suitable Publications/i })
    );
    await waitFor(() => {
      expect(publishGuideApi.publishGuideRecommendVenues).toHaveBeenCalledWith(
        "ana_1",
        expect.any(Object),
        false
      );
    });
    expect(await screen.findByText(/92% Match/i)).toBeInTheDocument();
  });

  it("distinguishes Free-to-Read vs Free-to-Publish, filters venues, and renders all 7 Publication Details tabs + Paper Synthesis link", async () => {
    const user = userEvent.setup();
    const searchSpy = vi.spyOn(publishGuideApi, "publishGuideSearchVenues");

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    // Switch to Explorer tab
    await user.click(screen.getByRole("tab", { name: /Explorer/i }));

    const jmlrCard = await screen.findByTestId("venue-card-venue_jmlr");
    expect(within(jmlrCard).getByText("Free to Read")).toBeInTheDocument();
    expect(
      within(jmlrCard).getByText("Free to Publish (No Mandatory Fee)")
    ).toBeInTheDocument();
    expect(within(jmlrCard).getByText("Verified")).toBeInTheDocument();

    const cvprCard = screen.getByTestId("venue-card-venue_cvpr2025");
    expect(within(cvprCard).getByText("Free to Read")).toBeInTheDocument();
    expect(within(cvprCard).getByText("Author Fee / APC Applies")).toBeInTheDocument();
    expect(within(cvprCard).getByText("Caution")).toBeInTheDocument();
    expect(within(cvprCard).getByText(/USD 2,190/i)).toBeInTheDocument();

    // Trigger filter in Left Rail
    await user.click(screen.getByLabelText(/Free to publish only/i));
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ free_to_publish_only: true })
      );
    });

    // Open CVPR details (which has bundled_template_id = cvpr2025)
    vi.spyOn(publishGuideApi, "publishGuideGetVenueDetails").mockResolvedValue({
      venue: MOCK_GOLD_OA_VENUE,
      current_guideline: MOCK_GUIDELINE_V2,
      monitor: null,
    });
    await user.click(within(cvprCard).getByRole("button", { name: /View Details/i }));

    expect(
      await screen.findByRole("button", { name: /Open Template in Paper Synthesis/i })
    ).toBeInTheDocument();

    const detailsTabList = screen.getByRole("tablist", {
      name: /Publication detail sections/i,
    });
    for (const tabName of [
      "Overview",
      "Scope & Topics",
      "Indexing Verification",
      "Publication Fees & Waivers",
      "Author Guidelines",
      "Submission Procedure",
      "Policy History",
    ]) {
      const tabBtn = within(detailsTabList).getByRole("tab", { name: tabName });
      await user.click(tabBtn);
      expect(tabBtn).toHaveAttribute("aria-selected", "true");
    }

    await user.click(
      screen.getByRole("button", { name: /Open Template in Paper Synthesis/i })
    );
    expect(sessionStorage.getItem("infinity_paper_orchestra_template_id")).toBe(
      "cvpr2025"
    );
  });

  it("displays structured GuidelineDiff in Live Monitor and updates on Poll Guidelines Now", async () => {
    const user = userEvent.setup();
    const pollSpy = vi
      .spyOn(publishGuideApi, "publishGuidePollVenueGuidelines")
      .mockResolvedValue(MOCK_GUIDELINE_V2);

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /Live Monitor/i }));

    expect(
      await screen.findByText(/Guideline Version Diff Viewer/i)
    ).toBeInTheDocument();
    expect(screen.getByText("page_limit")).toBeInTheDocument();
    expect(screen.getByText("AI Disclosure")).toBeInTheDocument();
    expect(screen.getByText("Paper Checklist Draft")).toBeInTheDocument();
    expect(
      screen.getByText(/expanded the recommended body length by 1 page/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Poll Guidelines Now/i }));
    await waitFor(() => {
      expect(pollSpy).toHaveBeenCalledWith("venue_jmlr", true);
    });
  });

  it("filters Publication Readiness checks by status pills cleanly", async () => {
    const user = userEvent.setup();

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /Readiness/i }));

    expect(await screen.findByText(/75% Readiness/i)).toBeInTheDocument();
    expect(screen.getByText("Main Body Page Limit")).toBeInTheDocument();
    expect(screen.getByText("Conflict of Interest Statement")).toBeInTheDocument();
    expect(screen.getByText("Citation Formatting Style")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Fail \(1\)$/i }));
    expect(screen.getByText("Conflict of Interest Statement")).toBeInTheDocument();
    expect(screen.queryByText("Main Body Page Limit")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Pass \(1\)$/i }));
    expect(screen.getByText("Main Body Page Limit")).toBeInTheDocument();
    expect(
      screen.queryByText("Conflict of Interest Statement")
    ).not.toBeInTheDocument();
  });

  it("updates persisted notification read state via Mark Read and Mark All Read", async () => {
    const user = userEvent.setup();
    const markReadSpy = vi
      .spyOn(publishGuideApi, "publishGuideMarkNotificationRead")
      .mockResolvedValue(true);
    const markAllSpy = vi
      .spyOn(publishGuideApi, "publishGuideMarkAllNotificationsRead")
      .mockResolvedValue(1);

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /Alerts/i }));

    const notifItem = await screen.findByTestId("notification-item-notif_1");
    await user.click(within(notifItem).getByRole("button", { name: /Mark Read/i }));
    expect(markReadSpy).toHaveBeenCalledWith("notif_1", true);

    // Re-open unread scenario via deep-link and test Mark All Read
    setPublishGuideDeepLink("notifications");
    const notif2 = screen.getByTestId("notification-item-notif_1");
    await user.click(within(notif2).getByRole("button", { name: /Mark Unread/i }));
    expect(markReadSpy).toHaveBeenCalledWith("notif_1", false);

    await user.click(screen.getByRole("button", { name: /Mark All Read/i }));
    await waitFor(() => {
      expect(markAllSpy).toHaveBeenCalled();
    });
  });

  it("renders Publish Guide AI context pills, suggested prompts, and clickable source citations", async () => {
    const user = userEvent.setup();
    const askSpy = vi
      .spyOn(publishGuideApi, "publishGuideAskGuidance")
      .mockResolvedValue(MOCK_GUIDANCE_REPLY);
    vi.spyOn(publishGuideApi, "publishGuideListGuidanceMessages").mockResolvedValue([
      {
        id: "msg_u_1",
        session_id: "sess_1",
        role: "user",
        content: "Is there a free publication option?",
        citations: [],
        guideline_version_ids: [],
        provider_id: null,
        model_name: null,
        is_verified: true,
        created_at: "2026-12-08T10:20:30Z",
      },
      MOCK_GUIDANCE_REPLY,
    ]);
    const windowOpenSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    const aiPanel = screen.getByLabelText("Publish Guide AI Assistant");
    expect(within(aiPanel).getByText(/Analysis:/i)).toBeInTheDocument();
    expect(within(aiPanel).getByText(/Venue:/i)).toBeInTheDocument();
    expect(within(aiPanel).getByText(/Guideline Version:/i)).toBeInTheDocument();

    const promptBtn = within(aiPanel).getByRole("button", {
      name: "Is there a free publication option?",
    });
    await user.click(promptBtn);

    await waitFor(() => {
      expect(askSpy).toHaveBeenCalledWith({
        session_id: null,
        prompt: "Is there a free publication option?",
        analysis_id: "ana_1",
        venue_id: "venue_jmlr",
      });
    });

    const citationChip = await within(aiPanel).findByRole("button", {
      name: /\[Author Fees & Diamond OA \|/i,
    });
    await user.click(citationChip);
    expect(windowOpenSpy).toHaveBeenCalledWith(
      "https://jmlr.org/author-info.html",
      "_blank",
      "noopener,noreferrer"
    );
  });

  it("rejects javascript:, file:, and data: URLs in openExternalSafeUrl while allowing https:", async () => {
    const windowOpenSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    expect(publishGuideApi.isSafeExternalUrl("javascript:alert(1)")).toBe(false);
    expect(publishGuideApi.isSafeExternalUrl("file:///C:/secret.txt")).toBe(false);
    expect(publishGuideApi.isSafeExternalUrl("data:text/html,<script>1</script>")).toBe(
      false
    );
    expect(publishGuideApi.isSafeExternalUrl("https://jmlr.org/author-info.html")).toBe(
      true
    );

    await expect(
      publishGuideApi.openExternalSafeUrl("javascript:alert(1)")
    ).rejects.toThrow(/Blocked unsafe external URL scheme/i);
    await expect(
      publishGuideApi.openExternalSafeUrl("file:///etc/passwd")
    ).rejects.toThrow(/Blocked unsafe external URL scheme/i);
    expect(windowOpenSpy).not.toHaveBeenCalled();

    await publishGuideApi.openExternalSafeUrl("https://jmlr.org/author-info.html");
    expect(windowOpenSpy).toHaveBeenCalledWith(
      "https://jmlr.org/author-info.html",
      "_blank",
      "noopener,noreferrer"
    );
  });

  it("displays explicit Scopus and DOAJ indexing status pills across verified, discontinued, and unverified venues", async () => {
    const user = userEvent.setup();
    const verifiedVenue: VenueRecord = {
      ...MOCK_DIAMOND_VENUE,
      id: "venue_scopus_verified",
      name: "Nature Machine Intelligence",
      scopus_status: "verified",
      doaj_status: "in_doaj",
    };
    const discontinuedVenue: VenueRecord = {
      ...MOCK_DIAMOND_VENUE,
      id: "venue_scopus_discontinued",
      name: "Legacy Discontinued Review",
      scopus_status: "discontinued",
      doaj_status: "not_in_doaj",
      doaj_id: null,
    };
    const unverifiedVenue: VenueRecord = {
      ...MOCK_GOLD_OA_VENUE,
      id: "venue_scopus_unverified",
      name: "Unverified Workshop Proceedings",
      scopus_status: null,
      doaj_status: null,
      doaj_id: null,
    };

    vi.spyOn(publishGuideApi, "publishGuideSearchVenues").mockResolvedValue([
      verifiedVenue,
      discontinuedVenue,
      unverifiedVenue,
    ]);

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /Explorer/i }));

    const verifiedCard = await screen.findByTestId(
      "venue-card-venue_scopus_verified"
    );
    expect(within(verifiedCard).getByText("Scopus: Verified")).toBeInTheDocument();
    expect(within(verifiedCard).getByText("DOAJ: Listed")).toBeInTheDocument();

    const discontinuedCard = screen.getByTestId(
      "venue-card-venue_scopus_discontinued"
    );
    expect(
      within(discontinuedCard).getByText("Scopus: Discontinued")
    ).toBeInTheDocument();
    expect(
      within(discontinuedCard).getByText("DOAJ: Not Listed")
    ).toBeInTheDocument();

    const unverifiedCard = screen.getByTestId("venue-card-venue_scopus_unverified");
    expect(within(unverifiedCard).getByText("Scopus: Unverified")).toBeInTheDocument();
    expect(within(unverifiedCard).getByText("DOAJ: Not Listed")).toBeInTheDocument();
  });

  it("groups Explorer venues by Subject Areas with collapsible headings and counts", async () => {
    const user = userEvent.setup();
    const medOne: VenueRecord = {
      ...MOCK_DIAMOND_VENUE,
      id: "venue_med_1",
      name: "Journal of Clinical AI",
      topics: [{ id: "subject_area", name: "Medicine, Nursing & Health", score: null }],
    };
    const medTwo: VenueRecord = {
      ...MOCK_DIAMOND_VENUE,
      id: "venue_med_2",
      name: "Lancet Digital Diagnostics",
      topics: [{ id: "subject_area", name: "Medicine, Nursing & Health", score: null }],
    };
    const csFallback: VenueRecord = {
      ...MOCK_GOLD_OA_VENUE,
      id: "venue_cs_1",
      name: "IEEE Transactions on Pattern Analysis",
      topics: [{ id: "t_cs", name: "Computer Science", score: 0.92 }],
    };
    const uncategorized: VenueRecord = {
      ...MOCK_GOLD_OA_VENUE,
      id: "venue_uncat_1",
      name: "Multidisciplinary Forum",
      topics: [],
    };

    vi.spyOn(publishGuideApi, "publishGuideSearchVenues").mockResolvedValue([
      medOne,
      medTwo,
      csFallback,
      uncategorized,
    ]);

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /Explorer/i }));
    await screen.findByTestId("venue-card-venue_med_1");

    await user.click(screen.getByRole("button", { name: "Subject Areas" }));

    expect(
      screen.getByRole("heading", { name: "Medicine, Nursing & Health (2)" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Computer Science (1)" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "General / Uncategorized (1)" })
    ).toBeInTheDocument();

    // Collapse the Medicine group and verify cards hide
    await user.click(
      screen.getByRole("button", { name: /Medicine, Nursing & Health \(2\)/i })
    );
    expect(screen.queryByTestId("venue-card-venue_med_1")).not.toBeInTheDocument();
    expect(screen.getByTestId("venue-card-venue_cs_1")).toBeInTheDocument();

    // Expand back and toggle back to Flat List
    await user.click(
      screen.getByRole("button", { name: /Medicine, Nursing & Health \(2\)/i })
    );
    expect(screen.getByTestId("venue-card-venue_med_1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Flat List" }));
    expect(
      screen.queryByRole("heading", { name: "Medicine, Nursing & Health (2)" })
    ).not.toBeInTheDocument();
  });

  it("submits pasted ISSNs in Batch Lookup modal, displays resolved venues + invalid-ISSN errors, and supports Official Scopus Title List import", async () => {
    const user = userEvent.setup();
    const resolvedBatchVenue: VenueRecord = {
      ...MOCK_DIAMOND_VENUE,
      id: "venue_batch_lancet",
      name: "The Lancet Digital Health",
      issn: "2589-7500",
      scopus_status: "verified",
      doaj_status: "in_doaj",
      topics: [{ id: "subject_area", name: "Medicine, Nursing & Health", score: null }],
    };
    const mockBatchResult: BatchLookupResult = {
      total_submitted: 2,
      imported_count: 1,
      enriched_count: 1,
      scopus_matched_count: 1,
      doaj_matched_count: 1,
      skipped_count: 1,
      venues: [resolvedBatchVenue],
      errors: [
        {
          input: "9999-9999",
          reason: "Invalid ISO 3297 ISSN check digit.",
        },
      ],
      source_label: "Batch ISSN Lookup",
    };
    const batchSpy = vi
      .spyOn(publishGuideApi, "publishGuideBatchLookupVenues")
      .mockResolvedValue(mockBatchResult);

    const scopusVenue: VenueRecord = {
      ...MOCK_DIAMOND_VENUE,
      id: "venue_scopus_csv_1",
      name: "Medical Image Analysis",
      issn: "1361-8415",
      scopus_status: "verified",
      doaj_status: "not_in_doaj",
      doaj_id: null,
      topics: [{ id: "subject_area", name: "Medicine, Nursing & Health", score: null }],
    };
    const mockScopusSummary: ScopusTitleListImportSummary = {
      file_name: "ext_list_2026.xlsx",
      total_rows: 120,
      imported_count: 1,
      matched_active_count: 1,
      discontinued_count: 0,
      enriched_via_registries: 0,
      subject_areas: ["Medicine, Nursing & Health"],
      warnings: [],
      imported_venues: [scopusVenue],
    };
    const scopusImportSpy = vi
      .spyOn(publishGuideApi, "publishGuideImportScopusList")
      .mockResolvedValue(mockScopusSummary);

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /Explorer/i }));
    await user.click(
      screen.getByRole("button", { name: /Batch ISSN \/ Scopus Import/i })
    );

    const dialog = await screen.findByRole("dialog");
    const textarea = within(dialog).getByLabelText(
      /Paste ISSNs, Journal Titles, or Multi-Line Entries/i
    );
    await user.type(textarea, "2589-7500\n9999-9999");

    const subjectInput = within(dialog).getByLabelText(
      /Subject Area Label \(Optional\)/i
    );
    await user.type(subjectInput, "Medicine, Nursing & Health");

    await user.click(within(dialog).getByRole("button", { name: /Run Batch Lookup/i }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith({
        rawText: "2589-7500\n9999-9999",
        entries: null,
        subjectArea: "Medicine, Nursing & Health",
        liveSync: true,
      });
    });

    const resultsPanel = await within(dialog).findByTestId("batch-lookup-results");
    expect(within(resultsPanel).getByText("The Lancet Digital Health")).toBeInTheDocument();
    const errorsPanel = within(dialog).getByTestId("batch-lookup-errors");
    expect(within(errorsPanel).getByText(/9999-9999/i)).toBeInTheDocument();
    expect(
      within(errorsPanel).getByText(/Invalid ISO 3297 ISSN check digit/i)
    ).toBeInTheDocument();

    // Switch to Tab B: verify desktop-required notice when not in Tauri
    await user.click(
      within(dialog).getByRole("tab", {
        name: /Official Scopus Title List/i,
      })
    );
    expect(within(dialog).getByText(/Desktop Runtime Required/i)).toBeInTheDocument();

    // Simulate Tauri desktop runtime for file browse + Scopus list import
    vi.spyOn(tauriBridge, "isTauriEnvironment").mockReturnValue(true);
    mockDialogOpen.mockResolvedValue("C:\\data\\ext_list_2026.xlsx");

    await user.click(within(dialog).getByRole("button", { name: /Browse Scopus File/i }));
    await waitFor(() => {
      expect(mockDialogOpen).toHaveBeenCalledWith({
        filters: [{ name: "Scopus Source List", extensions: ["xlsx", "csv", "tsv"] }],
      });
    });

    await user.click(within(dialog).getByRole("button", { name: /Import Scopus List/i }));
    await waitFor(() => {
      expect(scopusImportSpy).toHaveBeenCalledWith({
        filePath: "C:\\data\\ext_list_2026.xlsx",
        subjectAreaFilter: null,
        enrichOnline: false,
      });
    });

    const summaryPanel = await within(dialog).findByTestId("scopus-import-summary");
    expect(within(summaryPanel).getByText("ext_list_2026.xlsx")).toBeInTheDocument();
    expect(within(summaryPanel).getByText("Medical Image Analysis")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(
      await screen.findByTestId("venue-card-venue_batch_lancet")
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("venue-card-venue_scopus_csv_1")
    ).toBeInTheDocument();
  });

  it("saves masked Elsevier Scopus Serial Title API key in Monitor Preferences modal", async () => {
    const user = userEvent.setup();
    const savePrefsSpy = vi
      .spyOn(publishGuideApi, "publishGuideSavePreferences")
      .mockResolvedValue({
        has_sherpa_api_key: false,
        has_scopus_api_key: true,
        default_poll_hours: 12,
        email_alerts_enabled: true,
      });

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /Live Monitor/i }));
    await user.click(screen.getByRole("button", { name: /Monitor Settings/i }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("scopus-api-key-badge")).toHaveTextContent(
      "Not Set"
    );

    const scopusInput = within(dialog).getByLabelText(
      /Elsevier Scopus Serial Title API Key/i
    ) as HTMLInputElement;
    expect(scopusInput.type).toBe("password");
    await user.type(scopusInput, "els-secret-key-123");

    const pollInput = within(dialog).getByLabelText(/Default Poll Interval/i);
    await user.clear(pollInput);
    await user.type(pollInput, "12");

    await user.click(within(dialog).getByRole("switch"));
    await user.click(within(dialog).getByRole("button", { name: /Save Settings/i }));

    await waitFor(() => {
      expect(savePrefsSpy).toHaveBeenCalledWith({
        sherpaApiKey: null,
        scopusApiKey: "els-secret-key-123",
        defaultPollHours: 12,
        emailAlertsEnabled: true,
      });
    });

    // Re-open settings and verify status is Configured while raw key remains masked/empty
    await user.click(screen.getByRole("button", { name: /Monitor Settings/i }));
    const reopenedDialog = await screen.findByRole("dialog");
    expect(
      within(reopenedDialog).getByTestId("scopus-api-key-badge")
    ).toHaveTextContent("Configured");
    const reopenedInput = within(reopenedDialog).getByLabelText(
      /Elsevier Scopus Serial Title API Key/i
    ) as HTMLInputElement;
    expect(reopenedInput.value).toBe("");
  });

  it("renders Directory & Sites sections, clean official URLs, USD->INR Budget Calculator, and 12-item checklist progress", { timeout: 30000 }, async () => {
    const user = userEvent.setup({ delay: null });
    const discoverSpy = vi.spyOn(publishGuideApi, "publishGuideDiscoverVenues");

    // Guarantee zero tracking params across every official directory URL
    for (const site of ALL_DIRECTORY_SITES) {
      expect(site.url).not.toContain("utm_source");
      expect(publishGuideApi.isSafeExternalUrl(site.url)).toBe(true);
    }

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /Directory & Sites/i }));
    const directory = await screen.findByTestId("directory-guide-screen");

    // Verify all major directory sections and key entries render
    expect(
      within(directory).getByTestId("free-indian-journals-section")
    ).toBeInTheDocument();
    expect(
      within(directory).getByTestId("indian-organizations-section")
    ).toBeInTheDocument();
    expect(
      within(directory).getByTestId("international-publishers-section")
    ).toBeInTheDocument();
    expect(within(directory).getByTestId("cs-ai-journals-section")).toBeInTheDocument();
    expect(within(directory).getByTestId("conferences-section")).toBeInTheDocument();
    expect(within(directory).getByTestId("repositories-section")).toBeInTheDocument();
    expect(within(directory).getByTestId("journal-finders-section")).toBeInTheDocument();
    expect(
      within(directory).getByTestId("verification-portals-section")
    ).toBeInTheDocument();
    expect(within(directory).getByTestId("onos-funding-section")).toBeInTheDocument();
    expect(within(directory).getByTestId("ugc-care-notice")).toHaveTextContent(
      /February 11, 2025/i
    );
    expect(
      within(directory).getByTestId("directory-site-pub_acm")
    ).toHaveTextContent(/January 1, 2026/i);
    expect(within(directory).getAllByText(/2,160/).length).toBeGreaterThan(0);
    expect(within(directory).getByTestId("quartiles-metrics-section")).toBeInTheDocument();
    expect(within(directory).getByTestId("india-strategy-table")).toBeInTheDocument();
    expect(within(directory).getByTestId("predatory-red-flags-card")).toBeInTheDocument();
    expect(within(directory).getByTestId("publishing-process-steps")).toBeInTheDocument();
    expect(within(directory).getByTestId("standard-sections-card")).toBeInTheDocument();
    expect(within(directory).getByTestId("peer-review-status-table")).toBeInTheDocument();

    // USD -> INR Budget Calculator calculation: $1000 with 50% waiver * 85 INR/USD + 18% tax = ₹50,150
    const calcCard = within(directory).getByTestId("budget-calculator-card");
    const feeInput = within(calcCard).getByLabelText("Fee (USD)");
    const rateInput = within(calcCard).getByLabelText(
      /Exchange Rate \(INR\/USD, illustrative\)/i
    );
    const taxInput = within(calcCard).getByLabelText("Tax (%)");
    const waiverInput = within(calcCard).getByLabelText("Waiver / Discount (%)");

    await user.clear(feeInput);
    await user.type(feeInput, "1000");
    await user.clear(rateInput);
    await user.type(rateInput, "85");
    await user.clear(taxInput);
    await user.type(taxInput, "18");
    await user.clear(waiverInput);
    await user.type(waiverInput, "50");

    expect(
      within(calcCard).getByTestId("budget-calculator-inr-total")
    ).toHaveTextContent("₹50,150");

    // 12-item Submission Preparation Checklist progress + persistence
    const checklistCard = within(directory).getByTestId("submission-checklist-card");
    expect(
      within(checklistCard).getByTestId("submission-checklist-progress")
    ).toHaveTextContent("0/12 ready");
    await user.click(
      within(checklistCard).getByLabelText(/Confirmed Aims, Scope & Article Type Match/i)
    );
    await user.click(
      within(checklistCard).getByLabelText(
        /Verified Active Indexing \(Scopus \/ WoS \/ DOAJ \/ ISSN\)/i
      )
    );
    expect(
      within(checklistCard).getByTestId("submission-checklist-progress")
    ).toHaveTextContent("2/12 ready");
    expect(
      localStorage.getItem("infinity_publish_guide_submission_checklist_v1")
    ).toContain("chk_scope");

    // Clicking Explore Live jumps into Explorer and triggers live discovery
    const ijemsCard = within(directory).getByTestId("directory-site-free_in_ijems");
    await user.click(within(ijemsCard).getByRole("button", { name: /Explore Live/i }));
    await waitFor(() => {
      expect(discoverSpy).toHaveBeenCalledWith(
        "Indian Journal of Engineering and Materials Sciences",
        expect.any(Object),
        true
      );
    });
  });

  it("triggers Load National & CS/AI Directory and applies Explorer quick presets and LeftRail India/Scopus filters", async () => {
    const user = userEvent.setup();
    const indianVenue: VenueRecord = {
      ...MOCK_DIAMOND_VENUE,
      id: "venue_ijems",
      name: "Indian Journal of Engineering and Materials Sciences",
      country_code: "IN",
      publisher: "CSIR-NIScPR",
      scopus_status: "verified",
    };
    const seedDirSpy = vi
      .spyOn(publishGuideApi, "publishGuideSeedDirectoryVenues")
      .mockResolvedValue([indianVenue]);
    const searchSpy = vi
      .spyOn(publishGuideApi, "publishGuideSearchVenues")
      .mockResolvedValue([indianVenue]);

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /Explorer/i }));

    await user.click(
      screen.getByRole("button", { name: /Load National & CS\/AI Directory/i })
    );
    await waitFor(() => {
      expect(seedDirSpy).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByTestId("venue-card-venue_ijems")).toBeInTheDocument();

    const presetGroup = screen.getByRole("group", { name: /Explorer quick presets/i });
    await user.click(within(presetGroup).getByRole("button", { name: "India (National)" }));
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ country_code: "IN" })
      );
    });

    await user.click(within(presetGroup).getByRole("button", { name: "Scopus Verified" }));
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ scopus_verified_only: true })
      );
    });

    // Also verify LeftRail country select & Scopus verified checkbox
    const leftRail = screen.getByLabelText("Manuscripts and Venue Filters");
    await user.selectOptions(within(leftRail).getByLabelText("Country / Region"), "IN");
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ country_code: "IN" })
      );
    });
    await user.click(within(leftRail).getByLabelText(/Scopus verified only/i));
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ scopus_verified_only: true })
      );
    });
  });

  it("loads Annual Stats tab in PublicationDetailsScreen and displays source + YTD partial_year indicator", async () => {
    const user = userEvent.setup();
    const annualStatsSpy = vi
      .spyOn(publishGuideApi, "publishGuideGetVenueAnnualStats")
      .mockResolvedValue({
        venue_id: "venue_jmlr",
        venue_name: "Journal of Machine Learning Research",
        issn: "1532-4435",
        openalex_source_id: "S118988714",
        publication_frequency: "Continuous",
        retrieved_at: "2026-12-09T10:00:00Z",
        stats: [
          {
            year: 2024,
            published_articles: 412,
            cited_by_count: 5200,
            partial_year: false,
            source: "OpenAlex",
            status: "ok",
            error: null,
          },
          {
            year: 2025,
            published_articles: 438,
            cited_by_count: 3100,
            partial_year: false,
            source: "OpenAlex",
            status: "ok",
            error: null,
          },
          {
            year: 2026,
            published_articles: 195,
            cited_by_count: 420,
            partial_year: true,
            source: "OpenAlex",
            status: "ok",
            error: null,
          },
        ],
        warnings: [],
      });

    render(
      <AppProvider initialSection="publish_guide">
        <PublishGuideView />
      </AppProvider>
    );

    await user.click(screen.getByRole("tab", { name: /^Details$/i }));
    const detailsTabList = await screen.findByRole("tablist", {
      name: /Publication detail sections/i,
    });
    await user.click(within(detailsTabList).getByRole("tab", { name: "Annual Stats" }));

    await waitFor(() => {
      expect(annualStatsSpy).toHaveBeenCalledWith({
        venueId: "venue_jmlr",
        startYear: null,
      });
    });

    const statsPanel = await screen.findByTestId("annual-stats-panel");
    expect(within(statsPanel).getByText("Source: OpenAlex")).toBeInTheDocument();
    expect(within(statsPanel).getByTestId("annual-stats-chart")).toBeInTheDocument();
    const table = within(statsPanel).getByTestId("annual-stats-table");
    expect(within(table).getByText("412")).toBeInTheDocument();
    expect(within(table).getByText("438")).toBeInTheDocument();
    expect(within(table).getByText("195")).toBeInTheDocument();
    expect(within(table).getByText(/YTD \(Partial Year\)/i)).toBeInTheDocument();
  });
});
