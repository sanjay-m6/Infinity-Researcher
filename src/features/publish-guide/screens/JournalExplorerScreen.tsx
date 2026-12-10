import React, { useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertCircle,
  BellPlus,
  BellRing,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Compass,
  Database,
  Eye,
  FileSpreadsheet,
  FolderOpen,
  FolderTree,
  Globe,
  List,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Modal } from "../../../components/ui/Modal";
import { isTauriEnvironment } from "../../../lib/tauri-bridge";
import type {
  BatchLookupResult,
  BatchLookupVenuesParams,
  ImportScopusListParams,
  PublicationSearchFilters,
  PublishGuideBatchProgressPayload,
  ScopusTitleListImportSummary,
  VenueRecommendation,
  VenueRecord,
} from "../../../lib/desktop-api/publishGuide";
import {
  formatFeeAmount,
  formatShortDateTime,
  formatVenueTypeLabel,
} from "../publishGuideFormatters";
import {
  CardPanel,
  DoajStatusBadge,
  ExternalSafeLinkButton,
  FreeReadVsPublishBadges,
  IndexingStatusBadges,
  PublicationRouteBadge,
  ScopusStatusBadge,
  VenueStatusBadge,
} from "../components/PublishGuideSharedUi";

const SUBJECT_AREA_PRESETS = [
  "Medicine, Nursing & Health",
  "Computer Science & AI",
  "Engineering & Materials",
  "Life & Biological Sciences",
  "Physical Sciences & Mathematics",
  "Social Sciences & Humanities",
];

const UNCATEGORIZED_SUBJECT_AREA = "General / Uncategorized";

interface ExplorerVenueItem {
  venue: VenueRecord;
  recommendation: VenueRecommendation | null;
}

interface SubjectAreaGroup {
  area: string;
  items: ExplorerVenueItem[];
}

function resolveVenueSubjectArea(venue: VenueRecord): string {
  const subjectTopic = venue.topics.find(
    (topic) => topic.id === "subject_area" && topic.name.trim().length > 0
  );
  if (subjectTopic) return subjectTopic.name.trim();
  const firstTopic = venue.topics.find((topic) => topic.name.trim().length > 0);
  if (firstTopic) return firstTopic.name.trim();
  return UNCATEGORIZED_SUBJECT_AREA;
}

function groupVenuesBySubjectArea(
  items: ExplorerVenueItem[]
): SubjectAreaGroup[] {
  const grouped = new Map<string, ExplorerVenueItem[]>();
  for (const item of items) {
    const area = resolveVenueSubjectArea(item.venue);
    const existing = grouped.get(area);
    if (existing) {
      existing.push(item);
    } else {
      grouped.set(area, [item]);
    }
  }

  return Array.from(grouped.entries())
    .sort(([a], [b]) => {
      if (a === UNCATEGORIZED_SUBJECT_AREA && b !== UNCATEGORIZED_SUBJECT_AREA) {
        return 1;
      }
      if (b === UNCATEGORIZED_SUBJECT_AREA && a !== UNCATEGORIZED_SUBJECT_AREA) {
        return -1;
      }
      return a.localeCompare(b, undefined, { sensitivity: "base" });
    })
    .map(([area, groupItems]) => ({ area, items: groupItems }));
}

interface ExplorerVenueCardProps {
  venue: VenueRecord;
  recommendation: VenueRecommendation | null;
  verifyingVenueId: string | null;
  onVerifyVenue: (venueId: string) => void;
  onToggleFollow: (venue: VenueRecord) => void;
  onViewDetails: (venueId: string) => void;
  onCheckReadiness: (venueId: string) => void;
  onErrorToast: (msg: string) => void;
}

const ExplorerVenueCard: React.FC<ExplorerVenueCardProps> = ({
  venue,
  recommendation,
  verifyingVenueId,
  onVerifyVenue,
  onToggleFollow,
  onViewDetails,
  onCheckReadiness,
  onErrorToast,
}) => (
  <CardPanel
    data-testid={`venue-card-${venue.id}`}
    className="p-4 space-y-3 hover:border-blue-300 dark:hover:border-cyan-500/50 transition-colors"
  >
    {/* Top Header */}
    <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-2">
      <div className="space-y-1 min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{formatVenueTypeLabel(venue.venue_type)}</Badge>
          <VenueStatusBadge status={venue.verification_status} />
          <PublicationRouteBadge venue={venue} />
          {venue.bundled_template_id && (
            <Badge variant="primary">Template: {venue.bundled_template_id}</Badge>
          )}
          {recommendation && (
            <Badge variant="info">
              {Math.round(recommendation.match_score)}% Match
            </Badge>
          )}
        </div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          {venue.name}
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {venue.publisher || "Publisher unverified"}
          {venue.issn ? ` · ISSN ${venue.issn}` : ""}
          {venue.eissn ? ` · eISSN ${venue.eissn}` : ""}
          {venue.country_code ? ` · ${venue.country_code}` : ""}
        </p>
      </div>

      <div className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0 md:text-right">
        <p>Last verified: {formatShortDateTime(venue.last_verified_at)}</p>
      </div>
    </div>

    {/* Explicit Access, Cost & Registry Indexing Status Badges */}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <FreeReadVsPublishBadges venue={venue} />
      <IndexingStatusBadges venue={venue} />
    </div>

    {/* Fee Breakdown Row */}
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-2.5 text-[11px]">
      <div>
        <span className="text-slate-500 dark:text-slate-400 block">
          APC / Article Fee
        </span>
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          {formatFeeAmount(venue.apc_fee)}
        </span>
      </div>
      <div>
        <span className="text-slate-500 dark:text-slate-400 block">
          Submission Fee
        </span>
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          {formatFeeAmount(venue.submission_fee)}
        </span>
      </div>
      <div>
        <span className="text-slate-500 dark:text-slate-400 block">
          OA Option Fee
        </span>
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          {formatFeeAmount(venue.oa_fee)}
        </span>
      </div>
      <div>
        <span className="text-slate-500 dark:text-slate-400 block">
          Conference / Waiver
        </span>
        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate block">
          {venue.conference_fee
            ? formatFeeAmount(venue.conference_fee)
            : venue.waiver_policy || "Check policy"}
        </span>
      </div>
    </div>

    {/* Match Reasons & Cautions */}
    {recommendation &&
      (recommendation.match_reasons.length > 0 ||
        recommendation.cautions.length > 0) && (
        <div className="rounded-xl border border-blue-100 dark:border-cyan-900/60 bg-blue-50/50 dark:bg-cyan-950/20 p-2.5 text-xs space-y-1">
          {recommendation.match_reasons.length > 0 && (
            <p className="text-slate-800 dark:text-slate-200">
              <span className="font-semibold">Fit reasons: </span>
              {recommendation.match_reasons.join(" · ")}
            </p>
          )}
          {recommendation.cautions.length > 0 && (
            <p className="text-amber-700 dark:text-amber-300">
              <span className="font-semibold">Cautions: </span>
              {recommendation.cautions.join(" · ")}
            </p>
          )}
        </div>
      )}

    {/* Actions Footer */}
    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
      <div className="flex flex-wrap items-center gap-1.5">
        <ExternalSafeLinkButton
          url={venue.homepage_url}
          label="Official Website"
          onError={onErrorToast}
        />
        <ExternalSafeLinkButton
          url={venue.guidelines_url}
          label="Author Guidelines"
          onError={onErrorToast}
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          variant="outline"
          isLoading={verifyingVenueId === venue.id}
          onClick={() => onVerifyVenue(venue.id)}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Verify</span>
        </Button>
        <Button
          type="button"
          size="xs"
          variant={venue.is_followed ? "secondary" : "outline"}
          onClick={() => onToggleFollow(venue)}
        >
          {venue.is_followed ? (
            <>
              <BellRing className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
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
          variant="outline"
          onClick={() => onViewDetails(venue.id)}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>View Details</span>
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
      </div>
    </div>
  </CardPanel>
);

interface BatchScopusImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingSubjectAreas: string[];
  isBatchLookingUp: boolean;
  isImportingScopus: boolean;
  batchProgress: PublishGuideBatchProgressPayload | null;
  onBatchLookup?: (
    params: BatchLookupVenuesParams
  ) => Promise<BatchLookupResult | null>;
  onImportScopusList?: (
    params: ImportScopusListParams
  ) => Promise<ScopusTitleListImportSummary | null>;
  onInspectVenue: (venueId: string) => void;
  onErrorToast: (msg: string) => void;
}

const BatchScopusImportModal: React.FC<BatchScopusImportModalProps> = ({
  isOpen,
  onClose,
  existingSubjectAreas,
  isBatchLookingUp,
  isImportingScopus,
  batchProgress,
  onBatchLookup,
  onImportScopusList,
  onInspectVenue,
  onErrorToast,
}) => {
  const [activeTab, setActiveTab] = useState<"batch" | "scopus_list">("batch");
  const [rawText, setRawText] = useState("");
  const [subjectArea, setSubjectArea] = useState("");
  const [liveSync, setLiveSync] = useState(true);
  const [batchResult, setBatchResult] = useState<BatchLookupResult | null>(null);

  const [scopusFilePath, setScopusFilePath] = useState("");
  const [scopusSubjectFilter, setScopusSubjectFilter] = useState("");
  const [scopusEnrichOnline, setScopusEnrichOnline] = useState(false);
  const [scopusSummary, setScopusSummary] =
    useState<ScopusTitleListImportSummary | null>(null);

  const [validationError, setValidationError] = useState<string | null>(null);
  const isDesktopRuntime = isTauriEnvironment();

  const subjectAreaSuggestions = useMemo(() => {
    const merged = new Set<string>([...SUBJECT_AREA_PRESETS, ...existingSubjectAreas]);
    return Array.from(merged).filter(
      (name) => name.trim() && name !== UNCATEGORIZED_SUBJECT_AREA
    );
  }, [existingSubjectAreas]);

  const handleTabSwitch = (tab: "batch" | "scopus_list") => {
    setValidationError(null);
    setActiveTab(tab);
  };

  const handleRunBatchLookup = async () => {
    setValidationError(null);
    if (!rawText.trim()) {
      setValidationError(
        "Paste at least one ISSN, eISSN, or journal title to look up."
      );
      return;
    }
    if (!onBatchLookup) return;
    const result = await onBatchLookup({
      rawText: rawText.trim(),
      entries: null,
      subjectArea: subjectArea.trim() || null,
      liveSync,
    });
    if (result) {
      setBatchResult(result);
    }
  };

  const handleBrowseScopusFile = async () => {
    setValidationError(null);
    if (!isTauriEnvironment()) {
      const msg =
        "Desktop Tauri runtime is required to browse and parse local Scopus Source Title List files.";
      setValidationError(msg);
      onErrorToast(msg);
      return;
    }
    try {
      const picked = await open({
        filters: [{ name: "Scopus Source List", extensions: ["xlsx", "csv", "tsv"] }],
      });
      const resolvedPath =
        typeof picked === "string"
          ? picked
          : Array.isArray(picked) && typeof picked[0] === "string"
            ? picked[0]
            : "";
      if (resolvedPath.trim()) {
        setScopusFilePath(resolvedPath);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not open Scopus file picker.";
      setValidationError(msg);
      onErrorToast(msg);
    }
  };

  const handleRunScopusImport = async () => {
    setValidationError(null);
    if (!isTauriEnvironment()) {
      setValidationError(
        "Desktop Tauri runtime is required to import local Scopus Source Title List files."
      );
      return;
    }
    if (!scopusFilePath.trim()) {
      setValidationError(
        "Select an official Elsevier Scopus Source Title List (.xlsx, .csv, or .tsv) file first."
      );
      return;
    }
    if (!onImportScopusList) return;
    const summary = await onImportScopusList({
      filePath: scopusFilePath.trim(),
      subjectAreaFilter: scopusSubjectFilter.trim() || null,
      enrichOnline: scopusEnrichOnline,
    });
    if (summary) {
      setScopusSummary(summary);
    }
  };

  const progressProcessed = batchProgress?.processed ?? 0;
  const progressTotal = batchProgress?.total ?? 0;
  const progressPct =
    progressTotal > 0
      ? Math.min(100, Math.round((progressProcessed / progressTotal) * 100))
      : null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title="Batch ISSN Lookup & Official Scopus Source List"
      description="Resolve pasted journal lists across registries or import an official Elsevier Scopus Source Title List (.xlsx / .csv)."
      footer={
        <>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            Close
          </Button>
          {activeTab === "batch" ? (
            <Button
              type="button"
              size="sm"
              variant="primary"
              isLoading={isBatchLookingUp}
              disabled={!onBatchLookup}
              onClick={() => void handleRunBatchLookup()}
              className="bg-[#2563EB] text-white"
            >
              Run Batch Lookup
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="primary"
              isLoading={isImportingScopus}
              disabled={
                !onImportScopusList || !isDesktopRuntime || !scopusFilePath.trim()
              }
              onClick={() => void handleRunScopusImport()}
              className="bg-[#2563EB] text-white"
            >
              Import Scopus List
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {/* Two-Tab Header */}
        <div
          role="tablist"
          aria-label="Batch ISSN and Scopus import tabs"
          className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "batch"}
            onClick={() => handleTabSwitch("batch")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === "batch"
                ? "bg-[#2563EB] text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            Batch ISSN & Title Lookup
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "scopus_list"}
            onClick={() => handleTabSwitch("scopus_list")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === "scopus_list"
                ? "bg-[#2563EB] text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            Official Scopus Title List (.xlsx / .csv)
          </button>
        </div>

        {validationError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{validationError}</span>
          </div>
        )}

        {activeTab === "batch" ? (
          <div className="space-y-3.5 text-xs">
            <div className="space-y-1.5">
              <label
                htmlFor="pg-batch-raw-text"
                className="font-semibold text-slate-900 dark:text-slate-100 block"
              >
                Paste ISSNs, Journal Titles, or Multi-Line Entries
              </label>
              <textarea
                id="pg-batch-raw-text"
                rows={5}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={
                  "Examples:\n1532-4435\n1. Journal of Machine Learning Research\nISSN 1532-4435 · eISSN 1533-7928\nJMLR Inc."
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pg-batch-subject-area"
                className="font-semibold text-slate-900 dark:text-slate-100 block"
              >
                Subject Area Label (Optional)
              </label>
              <input
                id="pg-batch-subject-area"
                type="text"
                list="pg-subject-area-options"
                value={subjectArea}
                onChange={(e) => setSubjectArea(e.target.value)}
                placeholder="Type or select a subject area (e.g. Medicine, Nursing & Health)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <datalist id="pg-subject-area-options">
                {subjectAreaSuggestions.map((area) => (
                  <option key={area} value={area} />
                ))}
              </datalist>
              <div className="flex flex-wrap gap-1 pt-0.5">
                {SUBJECT_AREA_PRESETS.slice(0, 4).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSubjectArea(preset)}
                    className={`px-2 py-0.5 rounded-full text-[11px] border transition-colors cursor-pointer ${
                      subjectArea === preset
                        ? "bg-blue-600/15 border-blue-400 text-blue-700 dark:text-cyan-300"
                        : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <label
              htmlFor="pg-batch-live-sync"
              className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 cursor-pointer"
            >
              <input
                id="pg-batch-live-sync"
                type="checkbox"
                checked={liveSync}
                onChange={(e) => setLiveSync(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="font-medium text-slate-800 dark:text-slate-200">
                Enrich Live (OpenAlex · Crossref · DOAJ · Scopus)
              </span>
            </label>

            {isBatchLookingUp && (
              <div className="rounded-xl border border-blue-200 dark:border-cyan-800/60 bg-blue-50/60 dark:bg-cyan-950/25 p-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-blue-800 dark:text-cyan-300">
                  <span>
                    {batchProgress?.current_input ||
                      batchProgress?.current_item ||
                      batchProgress?.current_query ||
                      "Looking up journals across registries..."}
                  </span>
                  {progressTotal > 0 && (
                    <span>
                      {progressProcessed} / {progressTotal}
                    </span>
                  )}
                </div>
                {progressPct !== null && (
                  <div className="h-1.5 w-full rounded-full bg-blue-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-[#2563EB] transition-all"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                )}
              </div>
            )}

            {batchResult && (
              <div
                data-testid="batch-lookup-results"
                className="rounded-xl border border-slate-200 dark:border-slate-700/80 p-3 space-y-3 bg-slate-50/50 dark:bg-slate-900/40"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Batch Lookup Summary
                  </span>
                  <Badge variant="info">{batchResult.source_label}</Badge>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                  {[
                    { label: "Submitted", value: batchResult.total_submitted },
                    { label: "Imported", value: batchResult.imported_count },
                    { label: "Enriched", value: batchResult.enriched_count },
                    { label: "Scopus", value: batchResult.scopus_matched_count },
                    { label: "DOAJ", value: batchResult.doaj_matched_count },
                    { label: "Skipped", value: batchResult.skipped_count },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-slate-900/80 px-2 py-1.5"
                    >
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                        {stat.label}
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {stat.value}
                      </span>
                    </div>
                  ))}
                </div>

                {batchResult.errors.length > 0 && (
                  <div
                    data-testid="batch-lookup-errors"
                    className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 space-y-1"
                  >
                    <p className="font-semibold text-amber-800 dark:text-amber-300">
                      Invalid or Unresolved Entries ({batchResult.errors.length})
                    </p>
                    <ul className="space-y-1">
                      {batchResult.errors.map((errItem, idx) => (
                        <li
                          key={`${errItem.input}-${idx}`}
                          className="text-[11px] text-amber-900 dark:text-amber-200"
                        >
                          <span className="font-mono font-semibold">
                            {errItem.input}
                          </span>
                          : {errItem.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {batchResult.venues.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                      Resolved Venues ({batchResult.venues.length})
                    </p>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {batchResult.venues.map((v) => (
                        <div
                          key={v.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-slate-900 px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">
                              {v.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {v.issn ? `ISSN ${v.issn}` : "No ISSN"}
                              {v.publisher ? ` · ${v.publisher}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <ScopusStatusBadge status={v.scopus_status} />
                            <DoajStatusBadge
                              status={v.doaj_status}
                              doajId={v.doaj_id}
                            />
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                onClose();
                                onInspectVenue(v.id);
                              }}
                            >
                              Inspect
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3.5 text-xs">
            {!isDesktopRuntime && (
              <div
                role="status"
                className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3 py-2.5 text-amber-800 dark:text-amber-300 space-y-1"
              >
                <p className="font-semibold">Desktop Runtime Required</p>
                <p className="text-[11px]">
                  Browsing and parsing local Elsevier Scopus Source Title List
                  spreadsheets (.xlsx, .csv, .tsv) requires the Infinity Researcher
                  desktop Tauri runtime.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="pg-scopus-file-path"
                className="font-semibold text-slate-900 dark:text-slate-100 block"
              >
                Official Scopus Source Title List File (.xlsx / .csv / .tsv)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="pg-scopus-file-path"
                  type="text"
                  value={scopusFilePath}
                  onChange={(e) => setScopusFilePath(e.target.value)}
                  placeholder="Select an official Elsevier Scopus Source Title List file..."
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleBrowseScopusFile()}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Browse Scopus File</span>
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pg-scopus-subject-filter"
                className="font-semibold text-slate-900 dark:text-slate-100 block"
              >
                Subject Area Filter (Optional)
              </label>
              <input
                id="pg-scopus-subject-filter"
                type="text"
                value={scopusSubjectFilter}
                onChange={(e) => setScopusSubjectFilter(e.target.value)}
                placeholder="e.g. Medicine, Computer Science, Engineering"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <label
              htmlFor="pg-scopus-enrich-online"
              className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 cursor-pointer"
            >
              <input
                id="pg-scopus-enrich-online"
                type="checkbox"
                checked={scopusEnrichOnline}
                onChange={(e) => setScopusEnrichOnline(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="font-medium text-slate-800 dark:text-slate-200">
                Enrich matched rows via live registries (OpenAlex · Crossref · DOAJ)
              </span>
            </label>

            {scopusSummary && (
              <div
                data-testid="scopus-import-summary"
                className="rounded-xl border border-slate-200 dark:border-slate-700/80 p-3 space-y-3 bg-slate-50/50 dark:bg-slate-900/40"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Scopus Source List Summary
                  </span>
                  <Badge variant="info">{scopusSummary.file_name}</Badge>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                  {[
                    { label: "Total Rows", value: scopusSummary.total_rows },
                    { label: "Imported", value: scopusSummary.imported_count },
                    { label: "Active", value: scopusSummary.matched_active_count },
                    { label: "Discontinued", value: scopusSummary.discontinued_count },
                    {
                      label: "Enriched",
                      value: scopusSummary.enriched_via_registries,
                    },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-slate-900/80 px-2 py-1.5"
                    >
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                        {stat.label}
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {stat.value}
                      </span>
                    </div>
                  ))}
                </div>

                {scopusSummary.subject_areas.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {scopusSummary.subject_areas.map((area) => (
                      <Badge key={area} variant="secondary">
                        {area}
                      </Badge>
                    ))}
                  </div>
                )}

                {scopusSummary.warnings.length > 0 && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 space-y-1">
                    <p className="font-semibold text-amber-800 dark:text-amber-300">
                      Import Warnings ({scopusSummary.warnings.length})
                    </p>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-900 dark:text-amber-200">
                      {scopusSummary.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {scopusSummary.imported_venues.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                      Imported Venues ({scopusSummary.imported_venues.length})
                    </p>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {scopusSummary.imported_venues.slice(0, 25).map((v) => (
                        <div
                          key={v.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-slate-900 px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">
                              {v.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {v.issn ? `ISSN ${v.issn}` : "No ISSN"}
                              {v.publisher ? ` · ${v.publisher}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <ScopusStatusBadge status={v.scopus_status} />
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                onClose();
                                onInspectVenue(v.id);
                              }}
                            >
                              Inspect
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};

interface JournalExplorerScreenProps {
  searchQuery: string;
  filters: PublicationSearchFilters;
  venues: VenueRecord[];
  recommendations: VenueRecommendation[];
  viewMode: "venues" | "recommendations";
  selectedAnalysisId: string | null;
  isLoading: boolean;
  verifyingVenueId: string | null;
  isBatchLookingUp?: boolean;
  isImportingScopus?: boolean;
  batchProgress?: PublishGuideBatchProgressPayload | null;
  onChangeSearchQuery: (q: string) => void;
  onSearchLocal: () => void;
  onDiscoverLive: () => void;
  onRecommendForPaper: () => void;
  onSeedBundled: () => void;
  onSeedDirectory?: () => void;
  onApplyPreset?: (
    query: string,
    filtersPatch: Partial<PublicationSearchFilters>
  ) => void;
  onSwitchViewMode: (mode: "venues" | "recommendations") => void;
  onVerifyVenue: (venueId: string) => void;
  onToggleFollow: (venue: VenueRecord) => void;
  onViewDetails: (venueId: string) => void;
  onCheckReadiness: (venueId: string) => void;
  onBatchLookup?: (
    params: BatchLookupVenuesParams
  ) => Promise<BatchLookupResult | null>;
  onImportScopusList?: (
    params: ImportScopusListParams
  ) => Promise<ScopusTitleListImportSummary | null>;
  onErrorToast: (msg: string) => void;
}

export const JournalExplorerScreen: React.FC<JournalExplorerScreenProps> = ({
  searchQuery,
  filters,
  venues,
  recommendations,
  viewMode,
  selectedAnalysisId,
  isLoading,
  verifyingVenueId,
  isBatchLookingUp = false,
  isImportingScopus = false,
  batchProgress = null,
  onChangeSearchQuery,
  onSearchLocal,
  onDiscoverLive,
  onRecommendForPaper,
  onSeedBundled,
  onSeedDirectory,
  onApplyPreset,
  onSwitchViewMode,
  onVerifyVenue,
  onToggleFollow,
  onViewDetails,
  onCheckReadiness,
  onBatchLookup,
  onImportScopusList,
  onErrorToast,
}) => {
  const [groupMode, setGroupMode] = useState<"flat" | "subject_areas">("flat");
  const [collapsedAreas, setCollapsedAreas] = useState<Record<string, boolean>>({});
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  const showRecommendations =
    viewMode === "recommendations" && recommendations.length > 0;

  const items: ExplorerVenueItem[] = useMemo(
    () =>
      showRecommendations
        ? recommendations.map((rec) => ({ venue: rec.venue, recommendation: rec }))
        : venues.map((venue) => ({ venue, recommendation: null })),
    [showRecommendations, recommendations, venues]
  );

  const subjectAreaGroups = useMemo(
    () => groupVenuesBySubjectArea(items),
    [items]
  );

  const existingSubjectAreas = useMemo(
    () => subjectAreaGroups.map((g) => g.area),
    [subjectAreaGroups]
  );

  const toggleAreaCollapse = (area: string) => {
    setCollapsedAreas((prev) => ({
      ...prev,
      [area]: !prev[area],
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchLocal();
  };

  const explorerPresets: Array<{
    id: string;
    label: string;
    query: string;
    filtersPatch: Partial<PublicationSearchFilters>;
    active: boolean;
  }> = [
    {
      id: "all",
      label: "All",
      query: "",
      filtersPatch: {},
      active:
        !searchQuery.trim() &&
        !filters.country_code &&
        !filters.free_to_publish_only &&
        !filters.publication_route &&
        !filters.venue_type &&
        !filters.scopus_verified_only &&
        !filters.verified_only,
    },
    {
      id: "india",
      label: "India (National)",
      query: "",
      filtersPatch: { country_code: "IN" },
      active: filters.country_code?.toUpperCase() === "IN",
    },
    {
      id: "free_to_publish",
      label: "Free to Publish",
      query: "",
      filtersPatch: { free_to_publish_only: true },
      active: Boolean(filters.free_to_publish_only),
    },
    {
      id: "hybrid",
      label: "Hybrid",
      query: "",
      filtersPatch: { publication_route: "hybrid" },
      active: filters.publication_route === "hybrid",
    },
    {
      id: "cs_ai",
      label: "CS & AI",
      query: "Computer Science",
      filtersPatch: {},
      active: searchQuery.trim().toLowerCase() === "computer science",
    },
    {
      id: "ieee",
      label: "IEEE",
      query: "IEEE",
      filtersPatch: {},
      active: searchQuery.trim().toLowerCase() === "ieee",
    },
    {
      id: "conferences",
      label: "Conferences",
      query: "",
      filtersPatch: { venue_type: "conference" },
      active: filters.venue_type === "conference",
    },
    {
      id: "preprints",
      label: "Preprints",
      query: "",
      filtersPatch: { venue_type: "preprint" },
      active: filters.venue_type === "preprint",
    },
    {
      id: "scopus_verified",
      label: "Scopus Verified",
      query: "",
      filtersPatch: { scopus_verified_only: true },
      active: Boolean(filters.scopus_verified_only),
    },
  ];

  return (
    <div className="space-y-4">
      {/* Search & Registry Actions */}
      <CardPanel className="p-4 space-y-3">
        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              placeholder="Search journals, conferences, ISSN, publisher, or topic..."
              aria-label="Search journals and conferences"
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" variant="outline" isLoading={isLoading}>
              <Search className="w-3.5 h-3.5" />
              <span>Filter Local</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              isLoading={isLoading}
              onClick={onDiscoverLive}
              className="bg-[#2563EB] hover:bg-blue-700 text-white"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Live Registry Search</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setIsImportModalOpen(true)}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Batch ISSN / Scopus Import</span>
            </Button>
            {onSeedDirectory && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                isLoading={isLoading}
                onClick={onSeedDirectory}
              >
                <Database className="w-3.5 h-3.5" />
                <span>Load National & CS/AI Directory</span>
              </Button>
            )}
            {selectedAnalysisId && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                isLoading={isLoading}
                onClick={onRecommendForPaper}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Match Paper</span>
              </Button>
            )}
          </div>
        </form>

        {/* 1-Click Explorer Preset Pills */}
        <div
          role="group"
          aria-label="Explorer quick presets"
          className="flex flex-wrap items-center gap-1.5"
        >
          {explorerPresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={preset.active}
              onClick={() => onApplyPreset?.(preset.query, preset.filtersPatch)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                preset.active
                  ? "bg-[#2563EB] text-white border-[#2563EB] shadow-2xs"
                  : "bg-slate-50 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-cyan-500/70"
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onSwitchViewMode("venues")}
              className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                !showRecommendations
                  ? "bg-blue-600/15 text-blue-700 dark:bg-cyan-500/20 dark:text-cyan-300"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              All Venues ({venues.length})
            </button>
            {recommendations.length > 0 && (
              <button
                type="button"
                onClick={() => onSwitchViewMode("recommendations")}
                className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                  showRecommendations
                    ? "bg-blue-600/15 text-blue-700 dark:bg-cyan-500/20 dark:text-cyan-300"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                Recommended Matches ({recommendations.length})
              </button>
            )}
            {filters.country_code && (
              <Badge variant="info">
                Country: {filters.country_code.toUpperCase()}
              </Badge>
            )}
            {filters.free_to_publish_only && (
              <Badge variant="open-access">Free-to-Publish Filter</Badge>
            )}
            {filters.verified_only && <Badge variant="success">Verified Only</Badge>}
            {filters.scopus_verified_only && (
              <Badge variant="success">Scopus Verified Only</Badge>
            )}
            {filters.venue_type && (
              <Badge variant="info">{formatVenueTypeLabel(filters.venue_type)}</Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Group by Subject Area Toggle */}
            <div
              role="group"
              aria-label="Group by Subject Area"
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-0.5"
            >
              <button
                type="button"
                aria-pressed={groupMode === "flat"}
                onClick={() => setGroupMode("flat")}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  groupMode === "flat"
                    ? "bg-white dark:bg-slate-800 text-blue-700 dark:text-cyan-300 shadow-2xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <List className="w-3 h-3" />
                <span>Flat List</span>
              </button>
              <button
                type="button"
                aria-pressed={groupMode === "subject_areas"}
                onClick={() => setGroupMode("subject_areas")}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  groupMode === "subject_areas"
                    ? "bg-white dark:bg-slate-800 text-blue-700 dark:text-cyan-300 shadow-2xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <FolderTree className="w-3 h-3" />
                <span>Subject Areas</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onSeedBundled}
              className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-cyan-300 cursor-pointer"
            >
              <Database className="w-3 h-3" />
              <span>Refresh Bundled Venues</span>
            </button>
          </div>
        </div>
      </CardPanel>

      {/* Venue Cards */}
      {items.length === 0 ? (
        <CardPanel className="p-8 text-center space-y-3">
          <Compass className="w-10 h-10 mx-auto text-slate-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            No Venues Match Current Query & Filters
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Run a live registry search against OpenAlex, Crossref, and DOAJ or seed the
            verified bundled conference/journal catalog.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {onSeedDirectory && (
              <Button type="button" size="sm" variant="outline" onClick={onSeedDirectory}>
                Load National & CS/AI Directory
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={onSeedBundled}>
              Load Bundled Venues
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={onDiscoverLive}
              className="bg-[#2563EB] text-white"
            >
              Search OpenAlex · Crossref · DOAJ
            </Button>
          </div>
        </CardPanel>
      ) : groupMode === "subject_areas" ? (
        <div className="space-y-4">
          {subjectAreaGroups.map((group) => {
            const isCollapsed = Boolean(collapsedAreas[group.area]);
            return (
              <section
                key={group.area}
                aria-label={`Subject area ${group.area}`}
                className="space-y-2.5"
              >
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleAreaCollapse(group.area)}
                  className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#1E293B] px-3.5 py-2.5 text-left hover:border-blue-300 dark:hover:border-cyan-500/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0" />
                    )}
                    <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                      {group.area} ({group.items.length})
                    </h3>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                    {isCollapsed ? "Show journals" : "Hide"}
                  </span>
                </button>

                {!isCollapsed && (
                  <div className="space-y-3 pl-2 sm:pl-3 border-l-2 border-slate-200 dark:border-slate-800">
                    {group.items.map(({ venue, recommendation }) => (
                      <ExplorerVenueCard
                        key={venue.id}
                        venue={venue}
                        recommendation={recommendation}
                        verifyingVenueId={verifyingVenueId}
                        onVerifyVenue={onVerifyVenue}
                        onToggleFollow={onToggleFollow}
                        onViewDetails={onViewDetails}
                        onCheckReadiness={onCheckReadiness}
                        onErrorToast={onErrorToast}
                      />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map(({ venue, recommendation }) => (
            <ExplorerVenueCard
              key={venue.id}
              venue={venue}
              recommendation={recommendation}
              verifyingVenueId={verifyingVenueId}
              onVerifyVenue={onVerifyVenue}
              onToggleFollow={onToggleFollow}
              onViewDetails={onViewDetails}
              onCheckReadiness={onCheckReadiness}
              onErrorToast={onErrorToast}
            />
          ))}
        </div>
      )}

      <BatchScopusImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        existingSubjectAreas={existingSubjectAreas}
        isBatchLookingUp={isBatchLookingUp}
        isImportingScopus={isImportingScopus}
        batchProgress={batchProgress}
        onBatchLookup={onBatchLookup}
        onImportScopusList={onImportScopusList}
        onInspectVenue={onViewDetails}
        onErrorToast={onErrorToast}
      />
    </div>
  );
};
