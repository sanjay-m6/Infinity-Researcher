import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  BellPlus,
  BellRing,
  BookOpen,
  ClipboardCheck,
  PenTool,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import type {
  GuidelineVersion,
  VenueAnnualStatsResponse,
  VenueDetails,
  VenueRecord,
} from "../../../lib/desktop-api/publishGuide";
import {
  formatFeeAmount,
  formatShortDateTime,
  formatVenueTypeLabel,
  getChangeSeverityMeta,
} from "../publishGuideFormatters";
import {
  CardPanel,
  ExternalSafeLinkButton,
  FreeReadVsPublishBadges,
  PublicationRouteBadge,
  VenueStatusBadge,
} from "../components/PublishGuideSharedUi";

type DetailsTab =
  | "overview"
  | "scope"
  | "verification"
  | "fees"
  | "guidelines"
  | "submission"
  | "history"
  | "annual_stats";

const DETAILS_TABS: Array<{ id: DetailsTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "scope", label: "Scope & Topics" },
  { id: "verification", label: "Indexing Verification" },
  { id: "fees", label: "Publication Fees & Waivers" },
  { id: "guidelines", label: "Author Guidelines" },
  { id: "submission", label: "Submission Procedure" },
  { id: "history", label: "Policy History" },
  { id: "annual_stats", label: "Annual Stats" },
];

interface PublicationDetailsScreenProps {
  venueDetails: VenueDetails | null;
  guidelineVersions: GuidelineVersion[];
  isPolling: boolean;
  isVerifying: boolean;
  annualStats?: VenueAnnualStatsResponse | null;
  isLoadingAnnualStats?: boolean;
  annualStatsError?: string | null;
  onLoadAnnualStats?: (
    venueId: string,
    startYear?: number | null
  ) => Promise<VenueAnnualStatsResponse | void> | void;
  onVerifyVenue: (venueId: string) => void;
  onToggleFollow: (venue: VenueRecord) => void;
  onPollGuidelines: (venueId: string) => void;
  onCheckReadiness: (venueId: string) => void;
  onOpenInPaperSynthesis: (templateId: string, venue: VenueRecord) => void;
  onGoToExplorer: () => void;
  onErrorToast: (msg: string) => void;
}

export const PublicationDetailsScreen: React.FC<PublicationDetailsScreenProps> = ({
  venueDetails,
  guidelineVersions,
  isPolling,
  isVerifying,
  annualStats,
  isLoadingAnnualStats,
  annualStatsError,
  onLoadAnnualStats,
  onVerifyVenue,
  onToggleFollow,
  onPollGuidelines,
  onCheckReadiness,
  onOpenInPaperSynthesis,
  onGoToExplorer,
  onErrorToast,
}) => {
  const [activeTab, setActiveTab] = useState<DetailsTab>("overview");
  const [startYear, setStartYear] = useState<number | null>(null);
  const [localStats, setLocalStats] = useState<VenueAnnualStatsResponse | null>(null);
  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const lastRequestedKeyRef = useRef<string | null>(null);

  const venueId = venueDetails?.venue.id ?? null;
  const resolvedStats = annualStats !== undefined ? annualStats : localStats;
  const resolvedLoading =
    isLoadingAnnualStats !== undefined ? isLoadingAnnualStats : localLoading;
  const resolvedError =
    annualStatsError !== undefined ? annualStatsError : localError;

  const runLoadAnnualStats = useCallback(
    async (targetVenueId: string, targetStartYear?: number | null) => {
      if (!onLoadAnnualStats) return;
      if (annualStats === undefined) {
        setLocalLoading(true);
        setLocalError(null);
      }
      try {
        const result =
          targetStartYear != null
            ? await onLoadAnnualStats(targetVenueId, targetStartYear)
            : await onLoadAnnualStats(targetVenueId);
        if (annualStats === undefined && result) {
          setLocalStats(result);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to load annual publication statistics.";
        if (annualStats === undefined) {
          setLocalError(msg);
        }
        onErrorToast(msg);
      } finally {
        if (annualStats === undefined) {
          setLocalLoading(false);
        }
      }
    },
    [annualStats, onLoadAnnualStats, onErrorToast]
  );

  useEffect(() => {
    lastRequestedKeyRef.current = null;
    if (annualStats === undefined) {
      setLocalStats(null);
      setLocalError(null);
    }
  }, [venueId, annualStats]);

  useEffect(() => {
    if (activeTab !== "annual_stats" || !venueId) return;
    const reqKey = `${venueId}:${startYear ?? "default"}`;
    if (
      lastRequestedKeyRef.current === reqKey ||
      (resolvedStats && resolvedStats.venue_id === venueId && startYear === null)
    ) {
      return;
    }
    lastRequestedKeyRef.current = reqKey;
    void runLoadAnnualStats(venueId, startYear);
  }, [activeTab, venueId, startYear, resolvedStats, runLoadAnnualStats]);

  if (!venueDetails) {
    return (
      <CardPanel className="p-8 text-center space-y-3">
        <BookOpen className="w-10 h-10 mx-auto text-slate-400" />
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          No Venue Selected
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Select a journal or conference in the Explorer or Followed list to inspect
          indexing provenance, fees, author rules, and policy history.
        </p>
        <Button type="button" size="sm" variant="primary" onClick={onGoToExplorer}>
          Browse Journal & Conference Explorer
        </Button>
      </CardPanel>
    );
  }

  const { venue, current_guideline: currentGuideline, monitor } = venueDetails;
  const rules = currentGuideline?.parsed_rules ?? null;

  return (
    <div className="space-y-4">
      {/* Venue Summary Header */}
      <CardPanel className="p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline">{formatVenueTypeLabel(venue.venue_type)}</Badge>
              <VenueStatusBadge status={venue.verification_status} />
              <PublicationRouteBadge venue={venue} />
              {venue.bundled_template_id && (
                <Badge variant="primary">
                  Bundled Template: {venue.bundled_template_id}
                </Badge>
              )}
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {venue.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {venue.publisher || "Unknown Publisher"}
              {venue.issn ? ` · ISSN: ${venue.issn}` : ""}
              {venue.eissn ? ` · eISSN: ${venue.eissn}` : ""}
              {venue.doaj_id ? ` · DOAJ ID: ${venue.doaj_id}` : ""}
            </p>
            <FreeReadVsPublishBadges venue={venue} />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              size="xs"
              variant="outline"
              isLoading={isVerifying}
              onClick={() => onVerifyVenue(venue.id)}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Re-verify</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant={venue.is_followed ? "secondary" : "outline"}
              onClick={() => onToggleFollow(venue)}
            >
              {venue.is_followed ? (
                <>
                  <BellRing className="w-3.5 h-3.5 text-cyan-500" />
                  <span>Following</span>
                </>
              ) : (
                <>
                  <BellPlus className="w-3.5 h-3.5" />
                  <span>Follow & Monitor</span>
                </>
              )}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="primary"
              onClick={() => onCheckReadiness(venue.id)}
              className="bg-[#2563EB] text-white"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Check Readiness</span>
            </Button>
            {venue.bundled_template_id && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() =>
                  onOpenInPaperSynthesis(venue.bundled_template_id!, venue)
                }
              >
                <PenTool className="w-3.5 h-3.5" />
                <span>Open Template in Paper Synthesis</span>
              </Button>
            )}
          </div>
        </div>

        {/* 8 Inner Tabs */}
        <div
          role="tablist"
          aria-label="Publication detail sections"
          className="flex flex-wrap gap-1 pt-2 border-t border-slate-100 dark:border-slate-800"
        >
          {DETAILS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-[#2563EB] text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </CardPanel>

      {/* Tab 1: Overview */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <CardPanel className="p-4 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Identifiers & Official Links
            </h3>
            <dl className="grid grid-cols-2 gap-2">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">OpenAlex Source</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-100 truncate">
                  {venue.openalex_source_id || "Not linked"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Crossref ISSN</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-100">
                  {venue.crossref_issn || "Not linked"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">ISSN-L</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-100">
                  {venue.issn_l || "Not reported"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Monitor Status</dt>
                <dd className="text-slate-900 dark:text-slate-100">
                  {monitor
                    ? `${monitor.status} (every ${monitor.poll_interval_hours}h)`
                    : "Not followed"}
                </dd>
              </div>
            </dl>
            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <ExternalSafeLinkButton
                url={venue.homepage_url}
                label="Homepage"
                onError={onErrorToast}
              />
              <ExternalSafeLinkButton
                url={venue.guidelines_url}
                label="Guidelines"
                onError={onErrorToast}
              />
              <ExternalSafeLinkButton
                url={venue.submission_url}
                label="Submission Portal"
                onError={onErrorToast}
              />
              <ExternalSafeLinkButton
                url={venue.apc_policy_url}
                label="APC Policy"
                onError={onErrorToast}
              />
            </div>
          </CardPanel>

          <CardPanel className="p-4 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Metrics & Provenance
            </h3>
            {venue.metrics ? (
              <dl className="grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Works Count</dt>
                  <dd className="font-semibold">
                    {venue.metrics.works_count?.toLocaleString() ?? "Not reported"}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">h-index</dt>
                  <dd className="font-semibold">
                    {venue.metrics.h_index ?? "Not reported"}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">
                    2-Yr Mean Citedness
                  </dt>
                  <dd className="font-semibold">
                    {venue.metrics.two_yr_mean_citedness !== null
                      ? venue.metrics.two_yr_mean_citedness.toFixed(2)
                      : "Not reported"}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Metrics Source</dt>
                  <dd className="font-semibold">
                    {venue.metrics.metrics_source || "Unverified"}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-slate-500 dark:text-slate-400">
                No external bibliometric metrics recorded yet.
              </p>
            )}
            {venue.sources_provenance.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                <p className="font-semibold text-slate-600 dark:text-slate-300">
                  Registry Provenance
                </p>
                {venue.sources_provenance.map((p, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span>
                      {p.source_name}{" "}
                      {p.source_record_id ? `(${p.source_record_id})` : ""}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {formatShortDateTime(p.fetched_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardPanel>
        </div>
      )}

      {/* Tab 2: Scope & Topics */}
      {activeTab === "scope" && (
        <CardPanel className="p-4 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Scope, Topics & Peer Review
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">
                Peer Review Policy
              </span>
              <span className="font-semibold">
                {venue.peer_review_policy || rules?.review_mode || "Not verified"}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">
                Review Turnaround
              </span>
              <span className="font-semibold">
                {venue.metrics?.review_turnaround_days
                  ? `${venue.metrics.review_turnaround_days} days`
                  : "Not reported"}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">
                Acceptance Rate
              </span>
              <span className="font-semibold">
                {venue.metrics?.acceptance_rate_pct !== null &&
                venue.metrics?.acceptance_rate_pct !== undefined
                  ? `${venue.metrics.acceptance_rate_pct}%`
                  : "Not reported"}
              </span>
            </div>
          </div>
          {venue.topics.length === 0 ? (
            <p className="text-slate-500 dark:text-slate-400">
              No topic tags indexed for this venue yet.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5 pt-2">
              {venue.topics.map((t, idx) => (
                <Badge key={`${t.name}-${idx}`} variant="secondary">
                  {t.name}
                  {typeof t.score === "number" ? ` (${Math.round(t.score * 100)}%)` : ""}
                </Badge>
              ))}
            </div>
          )}
        </CardPanel>
      )}

      {/* Tab 3: Indexing Verification */}
      {activeTab === "verification" && (
        <CardPanel className="p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Registry & Integrity Verification Signals
            </h3>
            <VenueStatusBadge status={venue.verification_status} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-100 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-900/50">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">DOAJ</span>
              <span className="font-semibold">{venue.doaj_status || "Unverified"}</span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Scopus</span>
              <span className="font-semibold">{venue.scopus_status || "Unverified"}</span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">
                Web of Science
              </span>
              <span className="font-semibold">{venue.wos_status || "Unverified"}</span>
            </div>
          </div>
          {venue.verification_signals.length === 0 ? (
            <p className="text-slate-500 dark:text-slate-400">
              No verification checks run yet. Click <strong>Re-verify</strong> to check
              ISSN check-digits, DOAJ/OpenAlex/Crossref records, and official URLs.
            </p>
          ) : (
            <div className="space-y-2">
              {venue.verification_signals.map((sig, idx) => (
                <div
                  key={`${sig.signal_key}-${idx}`}
                  className="rounded-xl border border-slate-200 dark:border-slate-700/70 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{sig.source_name}</span>
                      <Badge variant="outline">{sig.status}</Badge>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{sig.summary}</p>
                    <p className="text-[10px] text-slate-400">
                      Checked {formatShortDateTime(sig.checked_at)}
                    </p>
                  </div>
                  <ExternalSafeLinkButton
                    url={sig.evidence_url}
                    label="Evidence"
                    onError={onErrorToast}
                  />
                </div>
              ))}
            </div>
          )}
        </CardPanel>
      )}

      {/* Tab 4: Publication Fees & Waivers */}
      {activeTab === "fees" && (
        <CardPanel className="p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Transparent Fees & Waiver Policy
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Fee verified: {formatShortDateTime(venue.fee_last_verified_at)}
            </span>
          </div>
          <FreeReadVsPublishBadges venue={venue} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { title: "Article Processing Charge (APC)", fee: venue.apc_fee },
              { title: "Submission Fee", fee: venue.submission_fee },
              { title: "Optional Open Access Fee", fee: venue.oa_fee },
              { title: "Conference Registration Fee", fee: venue.conference_fee },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-xl border border-slate-200 dark:border-slate-700/70 p-3 space-y-1 bg-slate-50/60 dark:bg-slate-900/50"
              >
                <p className="text-slate-500 dark:text-slate-400">{item.title}</p>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {formatFeeAmount(item.fee)}
                </p>
                {item.fee?.notes && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {item.fee.notes}
                  </p>
                )}
              </div>
            ))}
          </div>
          {venue.extra_charges.length > 0 && (
            <div className="space-y-1">
              <p className="font-semibold">Extra Charges (Page / Color / Auxiliary)</p>
              {venue.extra_charges.map((ch, idx) => (
                <p key={idx} className="text-slate-700 dark:text-slate-300">
                  {ch.label || "Charge"}: {formatFeeAmount(ch)}
                </p>
              ))}
            </div>
          )}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700/70 p-3 space-y-1">
            <p className="font-semibold">Waiver & Discount Policy</p>
            <p className="text-slate-600 dark:text-slate-300">
              {venue.waiver_policy || "No explicit waiver statement recorded."}
            </p>
            <ExternalSafeLinkButton
              url={venue.fee_source_url || venue.apc_policy_url}
              label="Official Fee Policy"
              onError={onErrorToast}
            />
          </div>
        </CardPanel>
      )}

      {/* Tab 5: Author Guidelines */}
      {activeTab === "guidelines" && (
        <CardPanel className="p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Parsed Author Guidelines
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {currentGuideline
                  ? `Version v${currentGuideline.version_number} · Retrieved ${formatShortDateTime(currentGuideline.retrieved_at)}`
                  : "No guideline snapshot fetched yet."}
              </p>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              isLoading={isPolling}
              onClick={() => onPollGuidelines(venue.id)}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Poll Guidelines Now</span>
            </Button>
          </div>

          {rules ? (
            <div className="space-y-3">
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-slate-100 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-900/50">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Page Limit</dt>
                  <dd className="font-semibold">
                    {rules.page_limit ?? "Not specified"}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Word Limit</dt>
                  <dd className="font-semibold">
                    {rules.word_limit ?? "Not specified"}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Column Layout</dt>
                  <dd className="font-semibold">
                    {rules.column_layout || "Not specified"}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Citation Style</dt>
                  <dd className="font-semibold">
                    {rules.citation_style || "Not specified"}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Font Spec</dt>
                  <dd className="font-semibold">{rules.font_spec || "Not specified"}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Margin Spec</dt>
                  <dd className="font-semibold">
                    {rules.margin_spec || "Not specified"}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Page Size</dt>
                  <dd className="font-semibold">{rules.page_size || "Not specified"}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Review Mode</dt>
                  <dd className="font-semibold">
                    {rules.review_mode || "Not specified"}
                  </dd>
                </div>
              </dl>

              {rules.required_sections.length > 0 && (
                <div>
                  <p className="font-semibold mb-1">Required Sections</p>
                  <div className="flex flex-wrap gap-1.5">
                    {rules.required_sections.map((s) => (
                      <Badge key={s} variant="secondary">
                        {s}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {rules.ai_policy_summary && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700/70 p-3">
                  <p className="font-semibold">AI Usage Policy</p>
                  <p className="mt-1 text-slate-600 dark:text-slate-300">
                    {rules.ai_policy_summary}
                  </p>
                </div>
              )}

              {rules.formatting_notes.length > 0 && (
                <div>
                  <p className="font-semibold mb-1">Formatting Notes</p>
                  <ul className="list-disc pl-5 space-y-0.5 text-slate-700 dark:text-slate-300">
                    {rules.formatting_notes.map((n, idx) => (
                      <li key={idx}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <p className="text-slate-500 dark:text-slate-400">
              Click <strong>Poll Guidelines Now</strong> to fetch and structure official
              author rules.
            </p>
          )}
        </CardPanel>
      )}

      {/* Tab 6: Submission Procedure */}
      {activeTab === "submission" && (
        <CardPanel className="p-4 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Submission Procedure & Pre-Submit Checklist
          </h3>
          <div className="space-y-2">
            <p>
              <span className="font-semibold">Accepted Formats: </span>
              {rules?.submission_formats.length
                ? rules.submission_formats.join(", ")
                : "Verify on official submission portal"}
            </p>
            <p>
              <span className="font-semibold">Required Declarations: </span>
              {rules?.required_declarations.length
                ? rules.required_declarations.join(", ")
                : "Ethics, funding, and conflict-of-interest statements recommended"}
            </p>
            {rules?.deadlines.length ? (
              <div>
                <p className="font-semibold">Recorded Deadlines:</p>
                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                  {rules.deadlines.map((d, idx) => (
                    <li key={idx}>{d}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <ExternalSafeLinkButton
              url={venue.submission_url}
              label="Open Submission Portal"
              onError={onErrorToast}
            />
            <ExternalSafeLinkButton
              url={venue.ethics_policy_url}
              label="Ethics Policy"
              onError={onErrorToast}
            />
            <ExternalSafeLinkButton
              url={venue.retraction_policy_url}
              label="Retraction Policy"
              onError={onErrorToast}
            />
          </div>
        </CardPanel>
      )}

      {/* Tab 7: Policy History */}
      {activeTab === "history" && (
        <CardPanel className="p-4 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Guideline Version History ({guidelineVersions.length})
          </h3>
          {guidelineVersions.length === 0 ? (
            <p className="text-slate-500 dark:text-slate-400">
              No archived guideline versions for this venue yet.
            </p>
          ) : (
            <div className="space-y-2">
              {guidelineVersions.map((gv) => {
                const sev = getChangeSeverityMeta(gv.change_severity);
                return (
                  <div
                    key={gv.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-700/70 p-3 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold">v{gv.version_number}</span>
                        {gv.is_current && <Badge variant="primary">Current</Badge>}
                        <Badge variant={sev.variant}>{sev.label}</Badge>
                      </div>
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatShortDateTime(gv.retrieved_at)}
                      </span>
                    </div>
                    {gv.change_summary && (
                      <p className="text-slate-700 dark:text-slate-300">
                        {gv.change_summary}
                      </p>
                    )}
                    <ExternalSafeLinkButton
                      url={gv.source_url}
                      label="Snapshot Source"
                      onError={onErrorToast}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </CardPanel>
      )}

      {/* Tab 8: Annual Stats */}
      {activeTab === "annual_stats" && (() => {
        const statsForVenue =
          resolvedStats && resolvedStats.venue_id === venue.id
            ? resolvedStats
            : null;
        const sortedStats = statsForVenue
          ? [...statsForVenue.stats].sort((a, b) => a.year - b.year)
          : [];
        const uniqueSources = Array.from(
          new Set(
            sortedStats
              .map((s) => s.source)
              .filter((s) => s && s.trim().length > 0)
          )
        );
        const maxArticles = Math.max(
          ...sortedStats.map((s) => s.published_articles ?? 0),
          0
        );

        return (
          <CardPanel
            data-testid="annual-stats-panel"
            className="p-4 space-y-4 text-xs"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Annual Publication Volume & Citation Counts
                  </h3>
                  {uniqueSources.map((src) => (
                    <Badge key={src} variant="info">
                      Source: {src}
                    </Badge>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Live counts from OpenAlex / Crossref registries (never fabricated).
                  {statsForVenue?.publication_frequency
                    ? ` · Frequency: ${statsForVenue.publication_frequency}`
                    : ""}
                  {statsForVenue?.retrieved_at
                    ? ` · Retrieved ${formatShortDateTime(statsForVenue.retrieved_at)}`
                    : ""}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  aria-label="Annual stats start year"
                  value={startYear ?? ""}
                  onChange={(e) => {
                    const nextYear = e.target.value ? Number(e.target.value) : null;
                    setStartYear(nextYear);
                    lastRequestedKeyRef.current = `${venue.id}:${nextYear ?? "default"}`;
                    void runLoadAnnualStats(venue.id, nextYear);
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Last 10 Years (Default)</option>
                  <option value="2021">Since 2021</option>
                  <option value="2018">Since 2018</option>
                  <option value="2015">Since 2015</option>
                </select>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  isLoading={resolvedLoading}
                  onClick={() => {
                    lastRequestedKeyRef.current = `${venue.id}:${startYear ?? "default"}`;
                    void runLoadAnnualStats(venue.id, startYear);
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh Annual Stats</span>
                </Button>
              </div>
            </div>

            {resolvedError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 p-3 flex items-start gap-2 text-rose-700 dark:text-rose-300"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{resolvedError}</span>
              </div>
            )}

            {statsForVenue && statsForVenue.warnings.length > 0 && (
              <div
                role="status"
                className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 p-3 space-y-1 text-amber-800 dark:text-amber-300"
              >
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Registry Warnings</span>
                </p>
                <ul className="list-disc pl-5 space-y-0.5">
                  {statsForVenue.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {resolvedLoading && sortedStats.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700/70 p-6 text-center text-slate-500 dark:text-slate-400">
                Fetching annual publication statistics from OpenAlex / Crossref...
              </div>
            ) : sortedStats.length === 0 ? (
              <div
                data-testid="annual-stats-empty"
                className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-6 text-center space-y-2 text-slate-500 dark:text-slate-400"
              >
                <p className="font-semibold text-slate-700 dark:text-slate-200">
                  No Annual Publication Counts Available
                </p>
                <p>
                  This venue does not have recorded OpenAlex or Crossref yearly
                  statistics yet, or you are in offline preview mode.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Visual Proportional Bar Chart */}
                <div
                  data-testid="annual-stats-chart"
                  className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-[#0F172A]/70 p-3.5 space-y-2.5"
                >
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    Yearly Published Articles (Proportional Scale)
                  </p>
                  <div className="space-y-2">
                    {sortedStats.map((row) => {
                      const count = row.published_articles;
                      const pct =
                        maxArticles > 0 && count !== null && count > 0
                          ? Math.max(4, Math.round((count / maxArticles) * 100))
                          : 0;
                      return (
                        <div
                          key={row.year}
                          className="grid grid-cols-[88px_1fr_92px] items-center gap-3"
                        >
                          <div className="flex items-center gap-1.5 font-mono font-semibold text-slate-800 dark:text-slate-200">
                            <span>{row.year}</span>
                            {row.partial_year && (
                              <Badge variant="warning" size="sm">
                                YTD
                              </Badge>
                            )}
                          </div>
                          <div className="h-3 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                row.partial_year
                                  ? "bg-amber-500 dark:bg-amber-400"
                                  : "bg-[#2563EB] dark:bg-cyan-400"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="text-right font-mono font-semibold text-slate-900 dark:text-white">
                            {count !== null
                              ? count.toLocaleString()
                              : row.status === "failed"
                                ? "Failed"
                                : "—"}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Year-by-Year Breakdown Table */}
                <div className="overflow-x-auto">
                  <table
                    data-testid="annual-stats-table"
                    className="w-full text-left border-collapse"
                  >
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-semibold">Year</th>
                        <th className="py-2 pr-3 font-semibold">Published Articles</th>
                        <th className="py-2 pr-3 font-semibold">Cited By Count</th>
                        <th className="py-2 pr-3 font-semibold">Source</th>
                        <th className="py-2 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {sortedStats.map((row) => (
                        <tr key={row.year}>
                          <td className="py-2 pr-3 font-mono font-semibold text-slate-900 dark:text-white">
                            <span className="inline-flex items-center gap-1.5">
                              <span>{row.year}</span>
                              {row.partial_year && (
                                <Badge variant="warning" size="sm">
                                  YTD (Partial Year)
                                </Badge>
                              )}
                            </span>
                          </td>
                          <td className="py-2 pr-3 font-mono text-slate-800 dark:text-slate-200">
                            {row.published_articles !== null
                              ? row.published_articles.toLocaleString()
                              : "Unavailable"}
                          </td>
                          <td className="py-2 pr-3 font-mono text-slate-600 dark:text-slate-300">
                            {row.cited_by_count !== null
                              ? row.cited_by_count.toLocaleString()
                              : "—"}
                          </td>
                          <td className="py-2 pr-3">
                            <Badge variant="outline" size="sm">
                              {row.source}
                            </Badge>
                          </td>
                          <td className="py-2">
                            {row.status === "failed" ? (
                              <span className="text-rose-600 dark:text-rose-400">
                                Failed{row.error ? `: ${row.error}` : ""}
                              </span>
                            ) : row.partial_year ? (
                              <span className="text-amber-700 dark:text-amber-300 font-medium">
                                Partial YTD
                              </span>
                            ) : (
                              <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                                Complete
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </CardPanel>
        );
      })()}
    </div>
  );
};
