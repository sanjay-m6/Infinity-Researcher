import React, { useMemo, useState } from "react";
import {
  ClipboardCheck,
  MessageSquare,
  Play,
  Sparkles,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Select } from "../../../components/ui/Select";
import { Switch } from "../../../components/ui/Switch";
import type {
  ComplianceCheckItem,
  ComplianceCheckStatus,
  ComplianceReport,
  ManuscriptAnalysis,
  VenueRecord,
} from "../../../lib/desktop-api/publishGuide";
import {
  formatComplianceCategoryLabel,
  formatShortDateTime,
  getComplianceOverallMeta,
  getComplianceStatusMeta,
} from "../publishGuideFormatters";
import {
  CardPanel,
  ExternalSafeLinkButton,
} from "../components/PublishGuideSharedUi";

type StatusFilter = "all" | ComplianceCheckStatus;

const CATEGORY_ORDER = [
  "manuscript_format",
  "content",
  "references",
  "figures_tables",
  "ethics_declarations",
  "submission_docs",
];

interface ReadinessCheckerScreenProps {
  analyses: ManuscriptAnalysis[];
  venues: VenueRecord[];
  selectedAnalysisId: string | null;
  selectedVenueId: string | null;
  reports: ComplianceReport[];
  isChecking: boolean;
  onSelectAnalysis: (id: string) => void;
  onSelectVenue: (id: string) => void;
  onRunCheck: (
    analysisId: string,
    venueId: string,
    includeAiSummary: boolean
  ) => void;
  onAskAiToFix: (check: ComplianceCheckItem) => void;
  onErrorToast: (msg: string) => void;
}

export const ReadinessCheckerScreen: React.FC<ReadinessCheckerScreenProps> = ({
  analyses,
  venues,
  selectedAnalysisId,
  selectedVenueId,
  reports,
  isChecking,
  onSelectAnalysis,
  onSelectVenue,
  onRunCheck,
  onAskAiToFix,
  onErrorToast,
}) => {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [includeAiSummary, setIncludeAiSummary] = useState(true);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

  const activeReport = useMemo(() => {
    if (selectedReportId) {
      const explicit = reports.find((r) => r.id === selectedReportId);
      if (explicit) return explicit;
    }
    if (selectedAnalysisId && selectedVenueId) {
      const exact = reports.find(
        (r) =>
          r.analysis_id === selectedAnalysisId && r.venue_id === selectedVenueId
      );
      if (exact) return exact;
    }
    return reports[0] ?? null;
  }, [reports, selectedReportId, selectedAnalysisId, selectedVenueId]);

  const counts = useMemo(() => {
    const map: Record<ComplianceCheckStatus, number> = {
      pass: 0,
      warn: 0,
      fail: 0,
      unverified: 0,
      not_applicable: 0,
    };
    if (!activeReport) return map;
    for (const c of activeReport.checks) {
      map[c.status] = (map[c.status] ?? 0) + 1;
    }
    return map;
  }, [activeReport]);

  const filteredChecks = useMemo(() => {
    if (!activeReport) return [];
    if (statusFilter === "all") return activeReport.checks;
    return activeReport.checks.filter((c) => c.status === statusFilter);
  }, [activeReport, statusFilter]);

  const groupedChecks = useMemo(() => {
    const groups = new Map<string, ComplianceCheckItem[]>();
    for (const check of filteredChecks) {
      const list = groups.get(check.category) ?? [];
      list.push(check);
      groups.set(check.category, list);
    }
    const orderedKeys = [
      ...CATEGORY_ORDER.filter((k) => groups.has(k)),
      ...Array.from(groups.keys()).filter((k) => !CATEGORY_ORDER.includes(k)),
    ];
    return orderedKeys.map((key) => ({
      category: key,
      label: formatComplianceCategoryLabel(key),
      items: groups.get(key) ?? [],
    }));
  }, [filteredChecks]);

  const effectiveAnalysisId = selectedAnalysisId || analyses[0]?.id || "";
  const effectiveVenueId = selectedVenueId || venues[0]?.id || "";

  return (
    <div className="space-y-4">
      {/* Configuration & Run Audit Bar */}
      <CardPanel className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
              <span>Publication Readiness Checker</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Audits manuscript metrics, layout, references, figures, declarations, and
              submission items against official venue rules.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Select
            label="Target Manuscript"
            value={effectiveAnalysisId}
            onChange={(e) => onSelectAnalysis(e.target.value)}
            className="text-xs py-1.5"
          >
            {analyses.length === 0 ? (
              <option value="">No analyzed manuscripts available</option>
            ) : (
              analyses.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title || a.file_name}
                </option>
              ))
            )}
          </Select>

          <Select
            label="Target Journal / Conference"
            value={effectiveVenueId}
            onChange={(e) => onSelectVenue(e.target.value)}
            className="text-xs py-1.5"
          >
            {venues.length === 0 ? (
              <option value="">No venues available</option>
            ) : (
              venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))
            )}
          </Select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Switch
            checked={includeAiSummary}
            onCheckedChange={setIncludeAiSummary}
            label="Include AI Remediation Summary"
          />

          <Button
            type="button"
            size="sm"
            variant="primary"
            isLoading={isChecking}
            disabled={!effectiveAnalysisId || !effectiveVenueId}
            onClick={() =>
              onRunCheck(effectiveAnalysisId, effectiveVenueId, includeAiSummary)
            }
            className="bg-[#2563EB] hover:bg-blue-700 text-white"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run Readiness Check</span>
          </Button>
        </div>
      </CardPanel>

      {/* Active Compliance Report */}
      {!activeReport ? (
        <CardPanel className="p-8 text-center space-y-2">
          <ClipboardCheck className="w-10 h-10 mx-auto text-slate-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            No Compliance Audit Generated Yet
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Choose an analyzed manuscript and target publication above, then run a
            readiness check.
          </p>
        </CardPanel>
      ) : (
        <>
          <CardPanel className="p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-xl font-bold text-slate-900 dark:text-white">
                    {Math.round(activeReport.score)}% Readiness
                  </span>
                  <Badge
                    variant={
                      getComplianceOverallMeta(activeReport.overall_status).variant
                    }
                  >
                    {getComplianceOverallMeta(activeReport.overall_status).label}
                  </Badge>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Evaluated {formatShortDateTime(activeReport.created_at)} ·{" "}
                  {activeReport.checks.length} rules checked
                </p>
              </div>

              {reports.length > 1 && (
                <div className="w-full sm:w-64">
                  <Select
                    aria-label="Audit Report History"
                    value={activeReport.id}
                    onChange={(e) => setSelectedReportId(e.target.value)}
                    className="text-xs py-1"
                  >
                    {reports.map((r) => (
                      <option key={r.id} value={r.id}>
                        {Math.round(r.score)}% · {formatShortDateTime(r.created_at)}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>

            {activeReport.ai_summary && (
              <div className="rounded-xl border border-blue-200 dark:border-cyan-800/60 bg-blue-50/70 dark:bg-cyan-950/30 p-3 text-xs space-y-1">
                <p className="font-semibold text-blue-800 dark:text-cyan-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI Remediation Summary</span>
                </p>
                <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                  {activeReport.ai_summary}
                </p>
              </div>
            )}

            {/* Status Filter Pills */}
            <div
              role="group"
              aria-label="Compliance check status filters"
              className="flex flex-wrap gap-1.5 pt-1"
            >
              {(
                [
                  { id: "all", label: `All (${activeReport.checks.length})` },
                  { id: "pass", label: `Pass (${counts.pass})` },
                  { id: "warn", label: `Warn (${counts.warn})` },
                  { id: "fail", label: `Fail (${counts.fail})` },
                  { id: "unverified", label: `Unverified (${counts.unverified})` },
                  { id: "not_applicable", label: `N/A (${counts.not_applicable})` },
                ] as Array<{ id: StatusFilter; label: string }>
              ).map((pill) => {
                const active = statusFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(pill.id)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                      active
                        ? "bg-[#2563EB] text-white border-[#2563EB]"
                        : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400"
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          </CardPanel>

          {/* Categorized Checks */}
          {groupedChecks.length === 0 ? (
            <CardPanel className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No compliance items match the selected filter.
            </CardPanel>
          ) : (
            <div className="space-y-4">
              {groupedChecks.map((group) => (
                <CardPanel key={group.category} className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {group.label}
                    </h3>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {group.items.length} check{group.items.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {group.items.map((item) => {
                      const statusMeta = getComplianceStatusMeta(item.status);
                      return (
                        <div
                          key={item.check_key}
                          className="rounded-xl border border-slate-200 dark:border-slate-700/80 p-3 space-y-2 bg-slate-50/70 dark:bg-slate-900/50 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {item.label}
                            </span>
                            <Badge variant={statusMeta.variant}>
                              {statusMeta.label}
                            </Badge>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                            <div className="rounded-lg bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-slate-700/60 px-2.5 py-1.5">
                              <span className="text-slate-500 dark:text-slate-400 block">
                                Expected Rule
                              </span>
                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                {item.expected || "See venue guidelines"}
                              </span>
                            </div>
                            <div className="rounded-lg bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-slate-700/60 px-2.5 py-1.5">
                              <span className="text-slate-500 dark:text-slate-400 block">
                                Manuscript Actual
                              </span>
                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                {item.actual || "Not detected"}
                              </span>
                            </div>
                          </div>

                          <p className="text-slate-700 dark:text-slate-300">
                            {item.detail}
                          </p>

                          {item.actionable_fix && (
                            <div className="rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 px-2.5 py-1.5 text-amber-900 dark:text-amber-200">
                              <span className="font-semibold">Actionable fix: </span>
                              {item.actionable_fix}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <ExternalSafeLinkButton
                              url={item.source_url}
                              label="Guideline Rule"
                              onError={onErrorToast}
                            />
                            {(item.status === "fail" ||
                              item.status === "warn" ||
                              item.status === "unverified") && (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => onAskAiToFix(item)}
                              >
                                <MessageSquare className="w-3 h-3" />
                                <span>Ask AI How to Fix</span>
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardPanel>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
