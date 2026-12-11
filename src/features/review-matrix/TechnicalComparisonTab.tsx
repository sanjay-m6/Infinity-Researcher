import React, { useEffect, useState, useMemo } from "react";
import {
  Cpu,
  BarChart3,
  Scale,
  AlertCircle,
  RefreshCw,
  ArrowRight,
  Copy,
  Check,
  CheckCircle2,
  GitCompare,
  FileText,
} from "lucide-react";
import {
  MatrixRow,
  MatrixColumnConfig,
  MatrixTechnicalSynthesis,
} from "../../lib/desktop-api/types";
import * as desktopApi from "../../lib/desktop-api";
import { Button } from "../../components/ui/Button";

interface TechnicalComparisonTabProps {
  workspaceId: string;
  rows: MatrixRow[];
  columns: MatrixColumnConfig[];
  selectedPaperIds: string[];
  providerOverride: string | null;
  onOpenProposalForGap: (focusAngle: string) => void;
  onNavigateToPdf?: (paperId: string, pageNumber: number) => void;
  onAiExtractMissing?: (paperIds: string[]) => Promise<void>;
}

export const TechnicalComparisonTab: React.FC<TechnicalComparisonTabProps> = ({
  workspaceId,
  rows,
  columns,
  selectedPaperIds,
  providerOverride,
  onOpenProposalForGap,
  onNavigateToPdf,
  onAiExtractMissing,
}) => {
  const [report, setReport] = useState<MatrixTechnicalSynthesis | null>(null);
  const [focusTopic, setFocusTopic] = useState("");
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [isExtractingMissing, setIsExtractingMissing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const activeRows = useMemo(() => {
    if (selectedPaperIds.length === 0) return rows;
    const filtered = rows.filter((r) => selectedPaperIds.includes(r.paper_id));
    return filtered.length > 0 ? filtered : rows;
  }, [rows, selectedPaperIds]);

  useEffect(() => {
    let active = true;
    async function loadLatest() {
      if (!workspaceId) return;
      try {
        const latest = await desktopApi.getLatestTechnicalComparison(workspaceId);
        if (active) {
          setReport(latest);
        }
      } catch {
        // Non-fatal in preview/empty states
      }
    }
    void loadLatest();
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const handleSynthesize = async () => {
    if (!workspaceId || activeRows.length === 0) return;
    setIsSynthesizing(true);
    setErrorMessage(null);
    try {
      const targetIds = activeRows.map((r) => r.paper_id);
      const res = await desktopApi.generateTechnicalComparison(
        workspaceId,
        targetIds,
        focusTopic.trim() || null,
        providerOverride,
        null
      );
      setReport(res);
    } catch (err: unknown) {
      setErrorMessage(
        desktopApi.getErrorMessage(err, "Failed to generate technical comparison.")
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleFillMissingWithAi = async () => {
    if (!onAiExtractMissing || activeRows.length === 0) return;
    setIsExtractingMissing(true);
    setErrorMessage(null);
    try {
      await onAiExtractMissing(activeRows.map((r) => r.paper_id));
    } catch (err: unknown) {
      setErrorMessage(
        desktopApi.getErrorMessage(err, "Failed to run AI extraction on missing fields.")
      );
    } finally {
      setIsExtractingMissing(false);
    }
  };

  const missingCellCount = useMemo(() => {
    const colCount = Math.max(columns.length, 1);
    let missing = 0;
    for (const row of activeRows) {
      missing += Math.max(0, colCount - Object.keys(row.extractions).length);
    }
    return missing;
  }, [activeRows, columns.length]);

  const handleCopySummary = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.executive_summary);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      role="tabpanel"
      id="matrix-panel-technical"
      aria-labelledby="matrix-tab-technical"
      className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5"
    >
      {/* Top Synthesizer Control Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-primary shrink-0" />
              <span>Technical Benchmark &amp; Architecture Comparison</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Comparing{" "}
              <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                {activeRows.length}
              </span>{" "}
              {activeRows.length === 1 ? "paper" : "papers"} across architectures, loss functions,
              datasets, metrics, and methodological trade-offs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onAiExtractMissing && missingCellCount > 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleFillMissingWithAi}
                disabled={isExtractingMissing || isSynthesizing}
                className="text-xs"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 mr-1.5 ${isExtractingMissing ? "animate-spin" : ""}`}
                />
                <span>
                  {isExtractingMissing
                    ? "Extracting..."
                    : `AI Fill ${missingCellCount} Empty Cells`}
                </span>
              </Button>
            )}

            <Button
              variant="primary"
              size="sm"
              onClick={handleSynthesize}
              disabled={isSynthesizing || activeRows.length === 0}
              className="text-xs"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 mr-1.5 ${isSynthesizing ? "animate-spin" : ""}`}
              />
              <span>
                {isSynthesizing ? "Synthesizing..." : "Synthesize Technical Comparison"}
              </span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="tech-focus-input" className="sr-only">
            Technical comparison focus topic
          </label>
          <input
            id="tech-focus-input"
            type="text"
            value={focusTopic}
            onChange={(e) => setFocusTopic(e.target.value)}
            placeholder="Optional comparison focus (e.g. boundary segmentation accuracy vs FLOPs budget, clinical dataset transfer)..."
            className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary"
          />
          {report && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                onOpenProposalForGap(
                  report.divergence_points[0] || report.executive_summary.slice(0, 180)
                )
              }
              className="text-xs shrink-0"
            >
              <span>Draft Idea from Findings</span>
              <ArrowRight className="w-3.5 h-3.5 ml-1" />
            </Button>
          )}
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-red-50/80 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-300 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent("ai-hub:select-tab", { detail: "privacy" })
                )
              }
              className="text-xs font-medium underline hover:no-underline cursor-pointer"
            >
              Check AI Privacy &amp; Providers
            </button>
          </div>
        )}
      </section>

      {/* Live Local Matrix Telemetry Table (Always Available) */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-slate-500" />
            <span>Extracted Technical Telemetry by Paper</span>
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {activeRows.length} papers · {columns.length} dimensions
          </span>
        </div>

        {activeRows.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Add papers in the Comparison Matrix tab to inspect cross-paper technical telemetry.
          </div>
        ) : (
          <div
            role="region"
            aria-labelledby="tech-telemetry-caption"
            tabIndex={0}
            className="overflow-x-auto"
          >
            <table className="w-full text-left text-xs border-collapse">
              <caption id="tech-telemetry-caption" className="sr-only">
                Live extracted architectures, datasets, metrics, and coverage across selected papers
              </caption>
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                <tr>
                  <th scope="col" className="py-2.5 px-3.5 min-w-[210px]">
                    Paper
                  </th>
                  <th scope="col" className="py-2.5 px-3.5 min-w-[180px]">
                    Model / Architecture
                  </th>
                  <th scope="col" className="py-2.5 px-3.5 min-w-[170px]">
                    Dataset &amp; Sample
                  </th>
                  <th scope="col" className="py-2.5 px-3.5 min-w-[160px]">
                    Key Metrics
                  </th>
                  <th scope="col" className="py-2.5 px-3.5 min-w-[130px]">
                    Matrix Coverage
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeRows.map((row) => {
                  const extCount = Object.keys(row.extractions).length;
                  const totalCols = Math.max(columns.length, 1);
                  const pct = Math.min(100, Math.round((extCount / totalCols) * 100));
                  const arch =
                    row.extractions.model_architecture?.extracted_value ||
                    row.extractions.methodology?.extracted_value ||
                    "—";
                  const ds = row.extractions.dataset?.extracted_value || "—";
                  const sample = row.extractions.sample_size?.extracted_value;
                  const metrics =
                    row.extractions.eval_metrics?.extracted_value ||
                    row.extractions.main_findings?.extracted_value ||
                    "—";

                  return (
                    <tr
                      key={row.paper_id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top"
                    >
                      <th
                        scope="row"
                        className="py-3 px-3.5 font-medium text-slate-900 dark:text-slate-100"
                      >
                        <div className="line-clamp-2 leading-snug">{row.paper_title}</div>
                        <div className="text-xs font-normal text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {row.year || "n.d."}
                          {row.venue ? ` · ${row.venue}` : ""}
                        </div>
                      </th>
                      <td className="py-3 px-3.5 text-slate-700 dark:text-slate-300 leading-relaxed">
                        <p className="line-clamp-3">{arch}</p>
                      </td>
                      <td className="py-3 px-3.5 text-slate-700 dark:text-slate-300 leading-relaxed">
                        <p className="line-clamp-2">{ds}</p>
                        {sample && (
                          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                            {sample}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-3.5 text-slate-700 dark:text-slate-300 font-mono tabular-nums leading-relaxed">
                        <p className="line-clamp-3">{metrics}</p>
                      </td>
                      <td className="py-3 px-3.5">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs tabular-nums">
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {extCount}/{totalCols}
                            </span>
                            <span className="text-slate-500">{pct}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-primary rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* AI Synthesized Technical Report */}
      {report && (
        <div className="space-y-5">
          {/* Executive Lead */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 border-l-[3px] border-l-primary bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-primary" />
                <span>Executive Technical Synthesis</span>
              </h3>
              <div className="flex items-center gap-2">
                {report.model_id && (
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {report.model_id}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {copiedSummary ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedSummary ? "Copied" : "Copy"}</span>
                </button>
              </div>
            </div>
            <p className="text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">
              {report.executive_summary}
            </p>
          </section>

          {/* AI Architecture Breakdown Table */}
          {report.architecture_matrix.length > 0 && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                  Architecture, Objective &amp; Compute Profile
                </h3>
              </div>
              <div
                role="region"
                aria-labelledby="ai-arch-caption"
                tabIndex={0}
                className="overflow-x-auto"
              >
                <table className="w-full text-left text-xs border-collapse">
                  <caption id="ai-arch-caption" className="sr-only">
                    AI technical architecture comparison across papers
                  </caption>
                  <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                    <tr>
                      <th scope="col" className="py-2.5 px-3.5 min-w-[180px]">
                        Paper
                      </th>
                      <th scope="col" className="py-2.5 px-3.5 min-w-[190px]">
                        Core Architecture
                      </th>
                      <th scope="col" className="py-2.5 px-3.5 min-w-[180px]">
                        Objective / Loss
                      </th>
                      <th scope="col" className="py-2.5 px-3.5 min-w-[160px]">
                        Compute / Complexity
                      </th>
                      <th scope="col" className="py-2.5 px-3.5 min-w-[180px]">
                        Key Limitation
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.architecture_matrix.map((entry) => (
                      <tr
                        key={entry.paper_id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top"
                      >
                        <th
                          scope="row"
                          className="py-3 px-3.5 font-medium text-slate-900 dark:text-slate-100 space-y-1"
                        >
                          <div>{entry.paper_title}</div>
                          {entry.page_refs && entry.page_refs.length > 0 && onNavigateToPdf && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {entry.page_refs.slice(0, 3).map((pg) => (
                                <button
                                  key={pg}
                                  type="button"
                                  onClick={() => onNavigateToPdf(entry.paper_id, pg)}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-xs font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-primary cursor-pointer tabular-nums"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>p. {pg}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </th>
                        <td className="py-3 px-3.5 text-slate-700 dark:text-slate-300 leading-relaxed">
                          {entry.core_architecture}
                        </td>
                        <td className="py-3 px-3.5 text-slate-700 dark:text-slate-300 leading-relaxed">
                          {entry.objective_or_loss}
                        </td>
                        <td className="py-3 px-3.5 font-mono text-slate-700 dark:text-slate-300 tabular-nums leading-relaxed">
                          {entry.compute_or_complexity}
                        </td>
                        <td className="py-3 px-3.5 text-slate-600 dark:text-slate-400 leading-relaxed">
                          {entry.key_limitation}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Quantitative Benchmark Matrix */}
          {report.benchmark_rows.length > 0 && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                  Quantitative Benchmarks &amp; Baselines
                </h3>
              </div>
              <div
                role="region"
                aria-labelledby="ai-bench-caption"
                tabIndex={0}
                className="overflow-x-auto"
              >
                <table className="w-full text-left text-xs border-collapse tabular-nums">
                  <caption id="ai-bench-caption" className="sr-only">
                    Reported benchmark metrics across papers
                  </caption>
                  <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                    <tr>
                      <th scope="col" className="py-2.5 px-3.5">
                        Paper
                      </th>
                      <th scope="col" className="py-2.5 px-3.5">
                        Metric
                      </th>
                      <th scope="col" className="py-2.5 px-3.5">
                        Reported Value
                      </th>
                      <th scope="col" className="py-2.5 px-3.5">
                        Dataset
                      </th>
                      <th scope="col" className="py-2.5 px-3.5">
                        Baseline Comparison
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.benchmark_rows.map((bm, i) => (
                      <tr
                        key={`${bm.paper_id}_${bm.metric_name}_${i}`}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-2.5 px-3.5 font-medium text-slate-900 dark:text-slate-100">
                          {bm.paper_title}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-700 dark:text-slate-300">
                          {bm.metric_name}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono font-semibold text-primary">
                          {bm.metric_value}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600 dark:text-slate-400">
                          {bm.dataset}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600 dark:text-slate-400">
                          {bm.baseline_comparison}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Trade-offs & Consensus vs Divergence */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 shadow-2xs">
              <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Scale className="w-4 h-4 text-primary" />
                <span>Methodological Trade-Offs</span>
              </h3>
              <div className="space-y-3 divide-y divide-slate-100 dark:divide-slate-800">
                {report.tradeoffs.map((tr, idx) => (
                  <div key={idx} className="pt-3 first:pt-0 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {tr.aspect}
                      </h4>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenProposalForGap(`${tr.aspect}: ${tr.comparison_summary}`)
                        }
                        className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <span>Build Idea</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {tr.comparison_summary}
                    </p>
                    {tr.winning_approach && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Leading regime:
                        </span>{" "}
                        {tr.winning_approach}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 shadow-2xs">
              <div className="p-4 space-y-2">
                <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Consensus Points</span>
                </h3>
                <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {report.consensus_points.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              </div>
              <div className="p-4 space-y-2">
                <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-amber-600" />
                  <span>Divergent Assumptions &amp; Gaps</span>
                </h3>
                <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {report.divergence_points.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
