import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriEnvironment, normalizeCommandError } from "../tauri-bridge";

// ============================================================================
// Domain Enums (aligned 1:1 with src-tauri/src/domain/publish_guide.rs)
// ============================================================================

export type VenueType =
  | "journal"
  | "conference"
  | "workshop"
  | "preprint"
  | "book_series"
  | "unknown";

export type PublicationRoute =
  | "diamond_oa"
  | "gold_oa"
  | "hybrid"
  | "subscription"
  | "green_oa"
  | "unknown";

export type VerificationStatus =
  | "verified"
  | "caution"
  | "predatory_risk"
  | "unverified";

export type MonitorStatus = "active" | "paused" | "error";

export type CircuitState = "closed" | "open" | "half_open";

export type NotificationSeverity = "info" | "warning" | "critical";

export type ChangeSeverity = "none" | "minor" | "moderate" | "major" | "breaking";

export type ComplianceOverallStatus =
  | "pass"
  | "needs_revision"
  | "fail"
  | "incomplete";

export type ComplianceCheckStatus =
  | "pass"
  | "warn"
  | "fail"
  | "not_applicable"
  | "unverified";

export type GuidanceRole = "user" | "assistant" | "system";

// ============================================================================
// Domain Structs & DTOs (verbatim snake_case JSON contracts)
// ============================================================================

export interface FeeBreakdown {
  label: string | null;
  amount: number | null;
  currency: string | null;
  amount_usd_approx: number | null;
  is_free: boolean | null;
  billing_unit: string | null;
  notes: string | null;
  source_url: string | null;
  source_name: string | null;
  last_verified_at: string | null;
}

export interface VerificationSignal {
  signal_key: string;
  source_name: string;
  status: string;
  weight: number;
  summary: string;
  evidence_url: string | null;
  checked_at: string;
}

export interface VenueProvenanceEntry {
  source_name: string;
  source_record_id: string | null;
  source_url: string | null;
  fetched_at: string;
}

export interface VenueTopic {
  id: string | null;
  name: string;
  score: number | null;
}

export interface VenueMetrics {
  works_count: number | null;
  cited_by_count: number | null;
  h_index: number | null;
  i10_index: number | null;
  two_yr_mean_citedness: number | null;
  current_dois_count: number | null;
  backfile_dois_count: number | null;
  review_turnaround_days: number | null;
  acceptance_rate_pct: number | null;
  metrics_source: string | null;
}

export interface VenueRecord {
  id: string;
  name: string;
  normalized_name: string;
  venue_type: VenueType;
  issn: string | null;
  eissn: string | null;
  issn_l: string | null;
  openalex_source_id: string | null;
  crossref_issn: string | null;
  doaj_id: string | null;
  publisher: string | null;
  country_code: string | null;
  homepage_url: string | null;
  guidelines_url: string | null;
  submission_url: string | null;
  apc_policy_url: string | null;
  ethics_policy_url: string | null;
  rss_feed_url: string | null;
  bundled_template_id: string | null;
  publication_route: PublicationRoute;
  is_open_access: boolean | null;
  is_free_to_read: boolean | null;
  is_free_to_publish: boolean | null;
  submission_fee: FeeBreakdown | null;
  apc_fee: FeeBreakdown | null;
  oa_fee: FeeBreakdown | null;
  conference_fee: FeeBreakdown | null;
  extra_charges: FeeBreakdown[];
  waiver_policy: string | null;
  fee_source_url: string | null;
  fee_last_verified_at: string | null;
  verification_status: VerificationStatus;
  scopus_status: string | null;
  wos_status: string | null;
  doaj_status: string | null;
  peer_review_policy: string | null;
  editorial_board_url: string | null;
  retraction_policy_url: string | null;
  verification_signals: VerificationSignal[];
  last_verified_at: string | null;
  sources_provenance: VenueProvenanceEntry[];
  topics: VenueTopic[];
  metrics: VenueMetrics | null;
  is_followed: boolean;
  created_at: string;
  updated_at: string;
}

export interface ManuscriptSection {
  heading: string;
  level: number | null;
  word_count: number;
  page_start: number | null;
  summary: string | null;
}

export interface ManuscriptReference {
  index: number | null;
  raw_text: string;
  doi: string | null;
  year: number | null;
}

export interface ManuscriptMetrics {
  word_count: number;
  char_count: number | null;
  abstract_word_count: number | null;
  section_count: number | null;
  page_count: number | null;
  figure_count: number | null;
  table_count: number | null;
  reference_count: number | null;
  file_size_bytes: number | null;
  detected_citation_style: string | null;
  page_width_in: number | null;
  page_height_in: number | null;
  margin_top_in: number | null;
  margin_bottom_in: number | null;
  margin_left_in: number | null;
  margin_right_in: number | null;
  primary_font: string | null;
  font_size_pt: number | null;
}

export interface DeclarationMatch {
  detected: boolean;
  snippet: string | null;
}

export interface ManuscriptDeclarations {
  ethics: DeclarationMatch;
  funding: DeclarationMatch;
  conflict_of_interest: DeclarationMatch;
  ai_disclosure: DeclarationMatch;
  data_availability: DeclarationMatch | null;
}

export interface ManuscriptAnalysis {
  id: string;
  paper_id: string | null;
  project_id: string | null;
  file_path: string | null;
  file_name: string;
  file_type: string;
  file_hash: string;
  extraction_method: string;
  requires_ocr: boolean;
  title: string | null;
  abstract_text: string | null;
  keywords: string[];
  research_domain: string | null;
  subdomains: string[];
  objectives: string[];
  methodology_summary: string | null;
  contributions: string[];
  findings_summary: string | null;
  sections: ManuscriptSection[];
  references: ManuscriptReference[];
  metrics: ManuscriptMetrics | null;
  declarations_detected: ManuscriptDeclarations | null;
  ai_provider_used: string | null;
  warnings: string[];
  created_at: string;
  updated_at: string;
}

export interface GuidelineRules {
  page_limit: number | null;
  word_limit: number | null;
  abstract_word_limit: number | null;
  reference_limit: number | null;
  required_sections: string[];
  required_declarations: string[];
  citation_style: string | null;
  formatting_notes: string[];
  column_layout: string | null;
  font_spec: string | null;
  margin_spec: string | null;
  page_size: string | null;
  review_mode: string | null;
  submission_formats: string[];
  ai_policy_summary: string | null;
  ethics_requirements: string[];
  deadlines: string[];
}

export interface GuidelineFieldChange {
  field: string;
  previous_value: string | null;
  new_value: string | null;
  severity: ChangeSeverity;
}

export interface GuidelineDiff {
  previous_version_id: string | null;
  previous_version_number: number | null;
  changed_fields: GuidelineFieldChange[];
  added_sections: string[];
  removed_sections: string[];
  text_lines_added: number;
  text_lines_removed: number;
}

export interface GuidelineVersion {
  id: string;
  venue_id: string;
  version_number: number;
  source_url: string;
  retrieval_method: string;
  content_hash: string;
  etag: string | null;
  last_modified: string | null;
  effective_date: string | null;
  retrieved_at: string;
  verification_status: VerificationStatus;
  raw_text: string;
  parsed_rules: GuidelineRules;
  diff_from_prev: GuidelineDiff | null;
  change_summary: string | null;
  ai_explanation: string | null;
  change_severity: ChangeSeverity | null;
  is_current: boolean;
}

export interface GuidelineChunk {
  id: string;
  version_id: string;
  venue_id: string;
  chunk_index: number;
  rule_category: string;
  section_title: string | null;
  content_text: string;
  token_count: number;
  source_url: string;
  retrieved_at: string;
  embedding_json: string | null;
  created_at: string;
}

export interface GuidelineChunkSearchHit {
  chunk: GuidelineChunk;
  venue_name: string | null;
  version_number: number | null;
  score: number;
}

export interface VenueMonitor {
  id: string;
  venue_id: string;
  poll_interval_hours: number;
  last_checked_at: string | null;
  next_check_at: string | null;
  status: MonitorStatus;
  consecutive_errors: number;
  circuit_state: CircuitState;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublishNotification {
  id: string;
  venue_id: string | null;
  monitor_id: string | null;
  guideline_version_id: string | null;
  notification_type: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  diff: GuidelineDiff | null;
  official_source_url: string | null;
  is_read: boolean;
  email_sent_at: string | null;
  created_at: string;
}

export interface ComplianceCheckItem {
  check_key: string;
  category: string;
  label: string;
  status: ComplianceCheckStatus;
  expected: string | null;
  actual: string | null;
  detail: string;
  source_url: string | null;
  guideline_chunk_id: string | null;
  actionable_fix: string | null;
}

export interface ComplianceReport {
  id: string;
  analysis_id: string;
  venue_id: string;
  guideline_version_id: string | null;
  overall_status: ComplianceOverallStatus;
  score: number;
  checks: ComplianceCheckItem[];
  ai_summary: string | null;
  created_at: string;
}

export interface GuidanceCitation {
  chunk_id: string;
  version_id: string;
  venue_id: string;
  section_title: string | null;
  snippet: string;
  source_url: string;
  retrieved_at: string;
  is_verified: boolean;
}

export interface GuidanceSession {
  id: string;
  title: string;
  analysis_id: string | null;
  venue_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface GuidanceMessage {
  id: string;
  session_id: string;
  role: GuidanceRole;
  content: string;
  citations: GuidanceCitation[];
  guideline_version_ids: string[];
  provider_id: string | null;
  model_name: string | null;
  is_verified: boolean;
  created_at: string;
}

export interface VenueRecommendation {
  venue: VenueRecord;
  match_score: number;
  topic_score: number;
  scope_score: number;
  cost_fit_score: number;
  verification_bonus: number;
  match_reasons: string[];
  cautions: string[];
  estimated_cost_label: string;
  recommended_route: PublicationRoute;
}

export interface PublicationSearchFilters {
  query?: string | null;
  venue_type?: VenueType | null;
  publication_route?: PublicationRoute | null;
  free_to_publish_only?: boolean | null;
  free_to_read_only?: boolean | null;
  open_access_only?: boolean | null;
  verified_only?: boolean | null;
  scopus_verified_only?: boolean | null;
  followed_only?: boolean | null;
  has_bundled_template?: boolean | null;
  max_apc_usd?: number | null;
  country_code?: string | null;
  limit?: number | null;
  offset?: number | null;
}

export interface CreateFollowMonitorInput {
  venue_id: string;
  poll_interval_hours?: number | null;
  guidelines_url_override?: string | null;
  rss_feed_url_override?: string | null;
}

export interface VenueDetails {
  venue: VenueRecord;
  current_guideline: GuidelineVersion | null;
  monitor: VenueMonitor | null;
}

export interface PublishGuidePreferences {
  has_sherpa_api_key: boolean;
  has_scopus_api_key: boolean;
  default_poll_hours: number;
  email_alerts_enabled: boolean;
}

export interface BatchLookupEntryInput {
  query: string;
  issn?: string | null;
  eissn?: string | null;
  title?: string | null;
  subject_area?: string | null;
  publisher?: string | null;
}

export interface BatchLookupFailedEntry {
  input: string;
  reason: string;
}

export interface BatchLookupResult {
  total_submitted: number;
  imported_count: number;
  enriched_count: number;
  scopus_matched_count: number;
  doaj_matched_count: number;
  skipped_count: number;
  venues: VenueRecord[];
  errors: BatchLookupFailedEntry[];
  source_label: string;
}

export interface ScopusTitleListImportSummary {
  file_name: string;
  total_rows: number;
  imported_count: number;
  matched_active_count: number;
  discontinued_count: number;
  enriched_via_registries: number;
  subject_areas: string[];
  warnings: string[];
  imported_venues: VenueRecord[];
}

export interface PublishGuideBatchProgressPayload {
  processed?: number;
  total?: number;
  imported_count?: number;
  errors_count?: number;
  current_input?: string | null;
  current_item?: string | null;
  current_query?: string | null;
  status?: string | null;
  [key: string]: unknown;
}

export interface AnnualPublicationStat {
  year: number;
  published_articles: number | null;
  cited_by_count: number | null;
  partial_year: boolean;
  source: string;
  status: string;
  error: string | null;
}

export interface VenueAnnualStatsResponse {
  venue_id: string;
  venue_name: string;
  issn: string | null;
  openalex_source_id: string | null;
  publication_frequency: string | null;
  retrieved_at: string;
  stats: AnnualPublicationStat[];
  warnings: string[];
}

// ============================================================================
// IPC Helpers & Offline Preview Notice (Zero-Fabrication Rule)
// ============================================================================

export const PUBLISH_GUIDE_OFFLINE_MESSAGE =
  "Offline preview mode: Desktop Tauri runtime is unavailable. No fabricated journals, fees, or indexing data are shown.";

export const PUBLISH_GUIDE_UNREAD_EVENT = "infinity:publish-guide-unread-changed";

function offlineUnavailableError(cmd: string) {
  return {
    code: "ERR_RUNTIME_UNAVAILABLE",
    message: `${PUBLISH_GUIDE_OFFLINE_MESSAGE} (Command: ${cmd})`,
    retryable: false,
  };
}

async function invokePublishGuideCommand<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (!isTauriEnvironment()) {
    throw offlineUnavailableError(cmd);
  }
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw normalizeCommandError(err);
  }
}

export function notifyPublishGuideUnreadUpdated(unreadCount?: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(PUBLISH_GUIDE_UNREAD_EVENT, {
      detail: { unreadCount },
    })
  );
}

export function subscribePublishGuideUnreadUpdated(
  handler: (unreadCount?: number) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const customEvent = event as CustomEvent<{ unreadCount?: number }>;
    handler(customEvent.detail?.unreadCount);
  };
  window.addEventListener(PUBLISH_GUIDE_UNREAD_EVENT, listener);
  return () => window.removeEventListener(PUBLISH_GUIDE_UNREAD_EVENT, listener);
}

// ============================================================================
// Safe External URL Opener
// ============================================================================

/**
 * Validates that a URL strictly uses an http: or https: scheme.
 */
export function isSafeExternalUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Safely opens an external HTTP/HTTPS URL via Tauri opener or browser window.open.
 * Rejects javascript:, file:, data:, and any non-http/https schemes.
 */
export async function openExternalSafeUrl(rawUrl: string): Promise<void> {
  if (!rawUrl || typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error("Blocked empty external URL.");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid external URL: "${rawUrl}"`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Blocked unsafe external URL scheme "${parsed.protocol}". Only http: and https: URLs are permitted.`
    );
  }

  const normalizedUrl = parsed.toString();

  if (isTauriEnvironment()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(normalizedUrl);
    return;
  }

  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(normalizedUrl, "_blank", "noopener,noreferrer");
  }
}

// ============================================================================
// Tauri Event Subscription
// ============================================================================

export interface PublishGuideEventHandlers {
  onNotification?: (notification: PublishNotification) => void;
  onGuidelineChanged?: (payload: unknown) => void;
  onBatchProgress?: (payload: PublishGuideBatchProgressPayload) => void;
}

export async function subscribePublishGuideEvents(
  handlers: PublishGuideEventHandlers
): Promise<() => void> {
  if (!isTauriEnvironment()) {
    return () => {};
  }

  const unlisteners: UnlistenFn[] = [];
  let active = true;

  try {
    const uNotif = await listen<PublishNotification>(
      "publish_guide:notification",
      (event) => {
        if (active) {
          handlers.onNotification?.(event.payload);
        }
      }
    );
    const uChanged = await listen<unknown>(
      "publish_guide:guideline_changed",
      (event) => {
        if (active) {
          handlers.onGuidelineChanged?.(event.payload);
        }
      }
    );
    const uBatchProgress = await listen<PublishGuideBatchProgressPayload>(
      "publish_guide:batch_progress",
      (event) => {
        if (active) {
          handlers.onBatchProgress?.(event.payload);
        }
      }
    );

    if (active) {
      unlisteners.push(uNotif, uChanged, uBatchProgress);
    } else {
      uNotif();
      uChanged();
      uBatchProgress();
    }
  } catch {
    // Gracefully ignore when event listener API is unavailable
  }

  return () => {
    active = false;
    unlisteners.forEach((unlisten) => unlisten());
  };
}

// ============================================================================
// Tauri Command Wrappers (All 28 Publish Guide Commands)
// ============================================================================

export async function publishGuideSeedBundledVenues(): Promise<VenueRecord[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<VenueRecord[]>("publish_guide_seed_bundled_venues");
}

export async function publishGuideSeedDirectoryVenues(): Promise<VenueRecord[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<VenueRecord[]>("publish_guide_seed_directory_venues");
}

export interface GetVenueAnnualStatsParams {
  venueId: string;
  startYear?: number | null;
}

export async function publishGuideGetVenueAnnualStats(
  params: GetVenueAnnualStatsParams
): Promise<VenueAnnualStatsResponse> {
  if (!isTauriEnvironment()) {
    return {
      venue_id: params.venueId,
      venue_name: "",
      issn: null,
      openalex_source_id: null,
      publication_frequency: null,
      retrieved_at: new Date().toISOString(),
      stats: [],
      warnings: [PUBLISH_GUIDE_OFFLINE_MESSAGE],
    };
  }
  return invokePublishGuideCommand<VenueAnnualStatsResponse>(
    "publish_guide_get_venue_annual_stats",
    {
      venueId: params.venueId,
      startYear: params.startYear ?? null,
    }
  );
}

export interface AnalyzeManuscriptInput {
  file_path?: string | null;
  paper_id?: string | null;
  project_id?: string | null;
  use_ai_enrichment?: boolean;
  force_ocr?: boolean;
}

export async function publishGuideAnalyzeManuscript(
  input: AnalyzeManuscriptInput
): Promise<ManuscriptAnalysis> {
  return invokePublishGuideCommand<ManuscriptAnalysis>(
    "publish_guide_analyze_manuscript",
    {
      filePath: input.file_path ?? null,
      paperId: input.paper_id ?? null,
      projectId: input.project_id ?? null,
      useAiEnrichment: input.use_ai_enrichment ?? true,
      forceOcr: input.force_ocr ?? false,
    }
  );
}

export async function publishGuideListAnalyses(
  limit?: number
): Promise<ManuscriptAnalysis[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<ManuscriptAnalysis[]>("publish_guide_list_analyses", {
    limit: limit ?? null,
  });
}

export async function publishGuideGetAnalysis(
  id: string
): Promise<ManuscriptAnalysis | null> {
  if (!isTauriEnvironment()) return null;
  return invokePublishGuideCommand<ManuscriptAnalysis | null>(
    "publish_guide_get_analysis",
    { id }
  );
}

export async function publishGuideDeleteAnalysis(id: string): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  return invokePublishGuideCommand<boolean>("publish_guide_delete_analysis", { id });
}

export async function publishGuideDiscoverVenues(
  query?: string | null,
  filters?: PublicationSearchFilters | null,
  liveSync = false
): Promise<VenueRecord[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<VenueRecord[]>("publish_guide_discover_venues", {
    query: query ?? null,
    filters: filters ?? null,
    liveSync,
  });
}

export async function publishGuideSearchVenues(
  filters: PublicationSearchFilters
): Promise<VenueRecord[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<VenueRecord[]>("publish_guide_search_venues", {
    filters,
  });
}

export async function publishGuideGetVenueDetails(
  venueId: string
): Promise<VenueDetails | null> {
  if (!isTauriEnvironment()) return null;
  return invokePublishGuideCommand<VenueDetails | null>(
    "publish_guide_get_venue_details",
    { venueId }
  );
}

export async function publishGuideVerifyVenue(venueId: string): Promise<VenueRecord> {
  return invokePublishGuideCommand<VenueRecord>("publish_guide_verify_venue", {
    venueId,
  });
}

export async function publishGuideRecommendVenues(
  analysisId: string,
  filters?: PublicationSearchFilters | null,
  liveDiscovery = false
): Promise<VenueRecommendation[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<VenueRecommendation[]>(
    "publish_guide_recommend_venues",
    {
      analysisId,
      filters: filters ?? null,
      liveDiscovery,
    }
  );
}

export async function publishGuideFollowVenue(
  input: CreateFollowMonitorInput
): Promise<VenueMonitor> {
  return invokePublishGuideCommand<VenueMonitor>("publish_guide_follow_venue", {
    input,
  });
}

export async function publishGuideUnfollowVenue(venueId: string): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  return invokePublishGuideCommand<boolean>("publish_guide_unfollow_venue", {
    venueId,
  });
}

export async function publishGuideListMonitors(): Promise<VenueMonitor[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<VenueMonitor[]>("publish_guide_list_monitors");
}

export async function publishGuidePollVenueGuidelines(
  venueId: string,
  forceFetch = false
): Promise<GuidelineVersion> {
  return invokePublishGuideCommand<GuidelineVersion>(
    "publish_guide_poll_venue_guidelines",
    {
      venueId,
      forceFetch,
    }
  );
}

export async function publishGuideListGuidelineVersions(
  venueId: string
): Promise<GuidelineVersion[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<GuidelineVersion[]>(
    "publish_guide_list_guideline_versions",
    { venueId }
  );
}

export async function publishGuideSearchGuidelines(
  query: string,
  venueId?: string | null,
  limit?: number
): Promise<GuidelineChunkSearchHit[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<GuidelineChunkSearchHit[]>(
    "publish_guide_search_guidelines",
    {
      query,
      venueId: venueId ?? null,
      limit: limit ?? null,
    }
  );
}

export async function publishGuideCheckReadiness(
  analysisId: string,
  venueId: string,
  includeAiSummary = true
): Promise<ComplianceReport> {
  return invokePublishGuideCommand<ComplianceReport>("publish_guide_check_readiness", {
    analysisId,
    venueId,
    includeAiSummary,
  });
}

export async function publishGuideListComplianceReports(
  analysisId?: string | null,
  venueId?: string | null,
  limit?: number
): Promise<ComplianceReport[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<ComplianceReport[]>(
    "publish_guide_list_compliance_reports",
    {
      analysisId: analysisId ?? null,
      venueId: venueId ?? null,
      limit: limit ?? null,
    }
  );
}

export interface AskGuidanceInput {
  session_id?: string | null;
  prompt: string;
  analysis_id?: string | null;
  venue_id?: string | null;
}

export async function publishGuideAskGuidance(
  input: AskGuidanceInput
): Promise<GuidanceMessage> {
  return invokePublishGuideCommand<GuidanceMessage>("publish_guide_ask_guidance", {
    sessionId: input.session_id ?? null,
    prompt: input.prompt,
    analysisId: input.analysis_id ?? null,
    venueId: input.venue_id ?? null,
  });
}

export async function publishGuideListGuidanceSessions(
  venueId?: string | null,
  analysisId?: string | null,
  limit?: number
): Promise<GuidanceSession[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<GuidanceSession[]>(
    "publish_guide_list_guidance_sessions",
    {
      venueId: venueId ?? null,
      analysisId: analysisId ?? null,
      limit: limit ?? null,
    }
  );
}

export async function publishGuideListGuidanceMessages(
  sessionId: string
): Promise<GuidanceMessage[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<GuidanceMessage[]>(
    "publish_guide_list_guidance_messages",
    { sessionId }
  );
}

export async function publishGuideDeleteGuidanceSession(
  sessionId: string
): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  return invokePublishGuideCommand<boolean>("publish_guide_delete_guidance_session", {
    sessionId,
  });
}

export async function publishGuideListNotifications(
  unreadOnly = false,
  limit?: number
): Promise<PublishNotification[]> {
  if (!isTauriEnvironment()) return [];
  return invokePublishGuideCommand<PublishNotification[]>(
    "publish_guide_list_notifications",
    {
      unreadOnly,
      limit: limit ?? null,
    }
  );
}

export async function publishGuideUnreadCount(): Promise<number> {
  if (!isTauriEnvironment()) return 0;
  return invokePublishGuideCommand<number>("publish_guide_unread_count");
}

export async function publishGuideMarkNotificationRead(
  id: string,
  isRead = true
): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  return invokePublishGuideCommand<boolean>("publish_guide_mark_notification_read", {
    id,
    isRead,
  });
}

export async function publishGuideMarkAllNotificationsRead(): Promise<number> {
  if (!isTauriEnvironment()) return 0;
  return invokePublishGuideCommand<number>(
    "publish_guide_mark_all_notifications_read"
  );
}

export async function publishGuideGetPreferences(): Promise<PublishGuidePreferences> {
  if (!isTauriEnvironment()) {
    return {
      has_sherpa_api_key: false,
      has_scopus_api_key: false,
      default_poll_hours: 24,
      email_alerts_enabled: false,
    };
  }
  return invokePublishGuideCommand<PublishGuidePreferences>(
    "publish_guide_get_preferences"
  );
}

export interface SavePublishGuidePreferencesInput {
  sherpaApiKey?: string | null;
  scopusApiKey?: string | null;
  defaultPollHours?: number | null;
  emailAlertsEnabled?: boolean | null;
  sherpa_api_key?: string | null;
  scopus_api_key?: string | null;
  default_poll_hours?: number | null;
  email_alerts_enabled?: boolean | null;
}

export async function publishGuideSavePreferences(
  params: SavePublishGuidePreferencesInput
): Promise<PublishGuidePreferences> {
  return invokePublishGuideCommand<PublishGuidePreferences>(
    "publish_guide_save_preferences",
    {
      sherpaApiKey: params.sherpaApiKey ?? params.sherpa_api_key ?? null,
      scopusApiKey: params.scopusApiKey ?? params.scopus_api_key ?? null,
      defaultPollHours: params.defaultPollHours ?? params.default_poll_hours ?? null,
      emailAlertsEnabled:
        params.emailAlertsEnabled ?? params.email_alerts_enabled ?? null,
    }
  );
}

export interface BatchLookupVenuesParams {
  rawText?: string | null;
  entries?: BatchLookupEntryInput[] | null;
  subjectArea?: string | null;
  liveSync?: boolean;
}

/**
 * Runs batch ISSN/title lookup and optionally enriches matched venues across
 * OpenAlex, Crossref, DOAJ, and Elsevier Scopus Serial Title APIs.
 */
export async function publishGuideBatchLookupVenues(
  params: BatchLookupVenuesParams
): Promise<BatchLookupResult> {
  return invokePublishGuideCommand<BatchLookupResult>(
    "publish_guide_batch_lookup_venues",
    {
      rawText: params.rawText ?? null,
      entries: params.entries ?? null,
      subjectArea: params.subjectArea ?? null,
      liveSync: params.liveSync ?? true,
    }
  );
}

export interface ImportScopusListParams {
  filePath: string;
  subjectAreaFilter?: string | null;
  enrichOnline?: boolean;
}

/**
 * Imports an official Elsevier Scopus Source Title List (.xlsx, .csv, or .tsv)
 * from local disk into the SQLite venue catalog.
 */
export async function publishGuideImportScopusList(
  params: ImportScopusListParams
): Promise<ScopusTitleListImportSummary> {
  return invokePublishGuideCommand<ScopusTitleListImportSummary>(
    "publish_guide_import_scopus_list",
    {
      filePath: params.filePath,
      subjectAreaFilter: params.subjectAreaFilter ?? null,
      enrichOnline: params.enrichOnline ?? false,
    }
  );
}
