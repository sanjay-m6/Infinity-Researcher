import React, { useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  AlertCircle,
  FileText,
  RefreshCw,
  Search,
  Scale,
  Award,
  Layers,
  HelpCircle,
  Copy,
  Check,
} from "lucide-react";
import type { Paper } from "../../types/domain";
import type {
  StructuredPaperSummary,
  MethodologyAnalysis,
  ResultsAnalysis,
  LimitationsAnalysis,
  TerminologyExplanation,
  VerifiedEvidence,
} from "../../lib/ai/types";
import {
  generateStructuredSummary,
  generateMethodologyAnalysis,
  generateResultsAnalysis,
  generateLimitationsAnalysis,
  explainTerminology,
} from "../../lib/ai/paperUnderstandingEngine";
import type { CandidateChunk } from "../../lib/ai/evidenceValidator";
import { getErrorMessage } from "../../lib/desktop-api";
import { useApp } from "../../context/AppContext";
import { AITypingIndicator } from "../../components/loading";

type UnderstandingSubTab =
  "summary" | "methodology" | "results" | "limitations" | "terminology";

interface PaperUnderstandingPanelProps {
  activePaper?: Paper | null;
  paperChunks: CandidateChunk[];
  onOpenPdfReader?: (pageNumber?: number) => void;
}

export const PaperUnderstandingPanel: React.FC<PaperUnderstandingPanelProps> = ({
  activePaper,
  paperChunks,
  onOpenPdfReader,
}) => {
  const { setReadingPaper, showToast } = useApp();
  const [subTab, setSubTab] = useState<UnderstandingSubTab>("summary");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Stored analysis states
  const [summaryData, setSummaryData] = useState<StructuredPaperSummary | null>(null);
  const [methodologyData, setMethodologyData] = useState<MethodologyAnalysis | null>(
    null
  );
  const [resultsData, setResultsData] = useState<ResultsAnalysis | null>(null);
  const [limitationsData, setLimitationsData] = useState<LimitationsAnalysis | null>(
    null
  );
  const [termQuery, setTermQuery] = useState("");
  const [termData, setTermData] = useState<TerminologyExplanation | null>(null);
  const [copiedSection, setCopiedSection] = useState(false);

  const handleJumpToPage = (pageNumber: number, snippet?: string) => {
    if (activePaper) {
      setReadingPaper(activePaper);
      if (onOpenPdfReader) onOpenPdfReader(pageNumber);
      showToast(
        `Navigating to Page ${pageNumber}${snippet ? ` ("${snippet.slice(0, 40)}...")` : ""}`,
        "info"
      );
    }
  };

  const runSummary = async (bypass = false) => {
    if (!activePaper) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await generateStructuredSummary(
        activePaper.id,
        activePaper.title,
        paperChunks,
        { bypassCache: bypass }
      );
      setSummaryData(res);
    } catch (e: unknown) {
      setErrorMessage(
        getErrorMessage(e) || "Failed to generate structured summary."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const runMethodology = async () => {
    if (!activePaper) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await generateMethodologyAnalysis(
        activePaper.id,
        activePaper.title,
        paperChunks
      );
      setMethodologyData(res);
    } catch (e: unknown) {
      setErrorMessage(
        getErrorMessage(e) || "Failed to analyze methodology."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const runResults = async () => {
    if (!activePaper) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await generateResultsAnalysis(
        activePaper.id,
        activePaper.title,
        paperChunks
      );
      setResultsData(res);
    } catch (e: unknown) {
      setErrorMessage(
        getErrorMessage(e) || "Failed to extract results & metrics."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const runLimitations = async () => {
    if (!activePaper) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await generateLimitationsAnalysis(
        activePaper.id,
        activePaper.title,
        paperChunks
      );
      setLimitationsData(res);
    } catch (e: unknown) {
      setErrorMessage(
        getErrorMessage(e) || "Failed to analyze paper limitations."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const runTermExplanation = async (termToExplain?: string) => {
    const targetTerm = termToExplain || termQuery;
    if (!activePaper || !targetTerm.trim()) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await explainTerminology(
        targetTerm.trim(),
        activePaper.id,
        paperChunks
      );
      setTermData(res);
    } catch (e: unknown) {
      setErrorMessage(
        getErrorMessage(e) || "Failed to explain technical term."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const getCopyableSectionText = (): string | null => {
    if (!activePaper) return null;
    if (subTab === "summary" && summaryData) {
      return [
        `# ${activePaper.title} — Structured Summary`,
        `## Core Problem Addressed\n${summaryData.core_problem}`,
        `## Proposed Method\n${summaryData.proposed_method}`,
        `## Primary Objectives\n${summaryData.primary_objectives.map((o) => `- ${o}`).join("\n")}`,
        `## Key Scientific Contributions\n${summaryData.key_contributions.map((c) => `- ${c}`).join("\n")}`,
        `## Empirical Findings & Metrics\n${summaryData.empirical_findings.map((f) => `- ${f}`).join("\n")}`,
      ].join("\n\n");
    }
    if (subTab === "methodology" && methodologyData) {
      return [
        `# ${activePaper.title} — Methodology Deep-Dive`,
        `Design: ${methodologyData.research_design}`,
        methodologyData.theoretical_framework
          ? `Theory: ${methodologyData.theoretical_framework}`
          : "",
        `Protocol: ${methodologyData.experimental_protocol}`,
        `Baselines: ${methodologyData.baseline_comparisons.join(", ")}`,
        `Metrics: ${methodologyData.evaluation_metrics.join(", ")}`,
      ]
        .filter(Boolean)
        .join("\n\n");
    }
    if (subTab === "results" && resultsData) {
      return [
        `# ${activePaper.title} — Results & Empirical Findings`,
        `Significance: ${resultsData.statistical_significance || "Not stated"}`,
        `Ablations:\n${resultsData.ablation_insights.map((a) => `- ${a}`).join("\n")}`,
        `Unexpected Outcomes:\n${resultsData.unexpected_outcomes.map((u) => `- ${u}`).join("\n")}`,
      ].join("\n\n");
    }
    if (subTab === "limitations" && limitationsData) {
      return [
        `# ${activePaper.title} — Limitations & Validity`,
        `Author-Acknowledged:\n${limitationsData.author_acknowledged.map((a) => `- ${a}`).join("\n")}`,
        `Methodological Vulnerabilities:\n${limitationsData.inferred_methodological.map((m) => `- ${m}`).join("\n")}`,
        `Scope Boundaries:\n${limitationsData.inferred_scope_boundaries.map((s) => `- ${s}`).join("\n")}`,
        `Constraints:\n${limitationsData.computational_or_data_constraints.map((c) => `- ${c}`).join("\n")}`,
      ].join("\n\n");
    }
    if (subTab === "terminology" && termData) {
      return `# ${termData.term}\nPaper Definition: ${termData.paper_definition}\nPlain-English: ${termData.simplified_explanation}`;
    }
    return null;
  };

  const handleCopyActiveSection = () => {
    const content = getCopyableSectionText();
    if (!content) return;
    navigator.clipboard.writeText(content);
    setCopiedSection(true);
    showToast("Copied section breakdown to clipboard.", "info");
    setTimeout(() => setCopiedSection(false), 2000);
  };

  // Auto-run analysis when switching subtabs if not already fetched
  const handleTabChange = (newTab: UnderstandingSubTab) => {
    setSubTab(newTab);
    if (!activePaper) return;
    if (newTab === "summary" && !summaryData) runSummary();
    if (newTab === "methodology" && !methodologyData) runMethodology();
    if (newTab === "results" && !resultsData) runResults();
    if (newTab === "limitations" && !limitationsData) runLimitations();
  };

  const renderEvidenceBadges = (evidenceList: VerifiedEvidence[]) => {
    if (!evidenceList || evidenceList.length === 0) return null;
    return (
      <div className="mt-4 pt-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
          <Award className="w-3.5 h-3.5 text-primary" strokeWidth={1.75} />
          <span>Grounded Evidence &amp; Page Citations</span>
        </h4>
        <div className="flex flex-wrap gap-2">
          {evidenceList.map((ev, i) => (
            <button
              key={`${ev.chunk_id}_${i}`}
              type="button"
              onClick={() => handleJumpToPage(ev.page_number, ev.snippet)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                ev.is_verified
                  ? "bg-emerald-50/70 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100/80"
                  : "bg-amber-50/70 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-100/80"
              }`}
              title={ev.snippet}
            >
              {ev.is_verified ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              )}
              <span className="tabular-nums">Page {ev.page_number}</span>
              <span className="text-xs opacity-75">
                ({ev.verification_method.replace(/_/g, " ")})
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  };

  if (!activePaper) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center text-slate-400">
        <BookOpen className="w-12 h-12 mb-3 text-slate-300 dark:text-slate-600" />
        <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
          No Paper Selected
        </h3>
        <p className="text-xs max-w-sm mt-1 text-slate-500">
          Select a research paper from your library to perform grounded synthesis,
          methodology inspection, and limitations extraction.
        </p>
      </div>
    );
  }

  const copyableText = getCopyableSectionText();

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Top Paper Header Card */}
      <header className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
            <BookOpen className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            <span>Paper Understanding Engine</span>
          </div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100 leading-snug">
            {activePaper.title}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {Array.isArray(activePaper.authors)
              ? activePaper.authors.join(", ")
              : activePaper.authors || "Unknown authors"}{" "}
            · {activePaper.year || "Year unknown"} · {paperChunks.length} indexed chunks
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {copyableText && (
            <button
              type="button"
              onClick={handleCopyActiveSection}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors cursor-pointer"
            >
              {copiedSection ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>{copiedSection ? "Copied" : "Copy Breakdown"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (subTab === "summary") runSummary(true);
              else if (subTab === "methodology") runMethodology();
              else if (subTab === "results") runResults();
              else if (subTab === "limitations") runLimitations();
              else if (subTab === "terminology") runTermExplanation();
            }}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary-hover transition-colors disabled:opacity-50 shadow-2xs cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
            <span>Re-Analyze Section</span>
          </button>
        </div>
      </header>

      {/* Sub-Tabs Navigation */}
      <div
        role="tablist"
        aria-label="Paper Understanding Dimensions"
        className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto scrollbar-none"
      >
        {[
          { id: "summary", label: "Structured Summary", icon: FileText },
          { id: "methodology", label: "Methodology Deep-Dive", icon: Layers },
          { id: "results", label: "Results & Empirical Findings", icon: Award },
          { id: "limitations", label: "Limitations & Validity", icon: Scale },
          { id: "terminology", label: "Technical Terminology", icon: HelpCircle },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`understanding-tab-${tab.id}`}
              aria-selected={isActive}
              aria-controls={`understanding-panel-${tab.id}`}
              onClick={() => handleTabChange(tab.id as UnderstandingSubTab)}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                isActive
                  ? "border-primary text-slate-900 dark:text-slate-100 font-semibold"
                  : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Error state */}
      {errorMessage && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-red-50/80 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-300 text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("ai-hub:select-tab", { detail: "providers" })
              )
            }
            className="text-xs font-medium underline hover:no-underline cursor-pointer"
          >
            Check AI Providers &rarr;
          </button>
        </div>
      )}

      {/* Loading state */}
      {isLoading && (
        <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <AITypingIndicator
            visible={isLoading}
            activityState="analyzing"
            context="paper_understanding"
            statusMessage="Formulating Grounded Scientific Synthesis (matching chunks & extracting dimensions)..."
            variant="workspace"
          />
        </div>
      )}

      {/* SUBTAB 1: STRUCTURED SUMMARY */}
      {!isLoading && subTab === "summary" && (
        <div
          role="tabpanel"
          id="understanding-panel-summary"
          aria-labelledby="understanding-tab-summary"
          className="space-y-4"
        >
          {!summaryData ? (
            <div className="p-6 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Structured summary has not been generated yet.
              </p>
              <button
                type="button"
                onClick={() => runSummary()}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary-hover transition-colors cursor-pointer"
              >
                Generate Grounded Summary
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Asymmetric Executive Core */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-[3px] border-l-primary rounded-xl p-4 shadow-2xs space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Core Problem Addressed
                  </h3>
                  <p className="text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
                    {summaryData.core_problem}
                  </p>
                </section>

                <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-2xs space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Proposed Method
                  </h3>
                  <p className="text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
                    {summaryData.proposed_method}
                  </p>
                </section>
              </div>

              {/* Connected Editorial Strip */}
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs">
                <section className="p-4 space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Primary Objectives
                  </h3>
                  <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {summaryData.primary_objectives.map((obj, i) => (
                      <li key={i}>{obj}</li>
                    ))}
                  </ul>
                </section>

                <section className="p-4 space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Key Scientific Contributions
                  </h3>
                  <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {summaryData.key_contributions.map((con, i) => (
                      <li key={i}>{con}</li>
                    ))}
                  </ul>
                </section>
              </div>

              {/* Empirical Findings */}
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-2xs space-y-2">
                <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                  Empirical Findings &amp; Metrics
                </h3>
                <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed tabular-nums">
                  {summaryData.empirical_findings.map((fin, i) => (
                    <li key={i}>{fin}</li>
                  ))}
                </ul>
                {renderEvidenceBadges(summaryData.evidence)}
              </section>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: METHODOLOGY DEEP-DIVE */}
      {!isLoading && subTab === "methodology" && (
        <div
          role="tabpanel"
          id="understanding-panel-methodology"
          aria-labelledby="understanding-tab-methodology"
          className="space-y-4"
        >
          {!methodologyData ? (
            <div className="p-6 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Methodology analysis not generated yet.
              </p>
              <button
                type="button"
                onClick={() => runMethodology()}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary-hover transition-colors cursor-pointer"
              >
                Inspect Methodology
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <section className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-[3px] border-l-primary rounded-xl p-4 shadow-2xs space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Study Design &amp; Theoretical Framework
                  </h3>
                  <p className="text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Design:
                    </span>{" "}
                    {methodologyData.research_design}
                  </p>
                  {methodologyData.theoretical_framework && (
                    <p className="text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Theory:
                      </span>{" "}
                      {methodologyData.theoretical_framework}
                    </p>
                  )}
                </section>

                <section className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-2xs space-y-2 flex flex-col justify-center">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Reproducibility Assessment
                  </h3>
                  <div className="inline-flex items-start gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span className="leading-snug">
                      {methodologyData.reproducibility_assessment}
                    </span>
                  </div>
                </section>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs">
                <section className="p-4 space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Datasets &amp; Experimental Materials
                  </h3>
                  <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {methodologyData.datasets_or_materials.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                </section>

                <section className="p-4 space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Baseline Comparisons &amp; Metrics
                  </h3>
                  <dl className="text-[13px] text-slate-700 dark:text-slate-300 space-y-2 leading-relaxed">
                    <div>
                      <dt className="font-semibold text-slate-900 dark:text-slate-100 inline">
                        Baselines:{" "}
                      </dt>
                      <dd className="inline">
                        {methodologyData.baseline_comparisons.join(", ")}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-slate-900 dark:text-slate-100 inline">
                        Metrics:{" "}
                      </dt>
                      <dd className="inline tabular-nums">
                        {methodologyData.evaluation_metrics.join(", ")}
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>

              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-2xs space-y-2">
                <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                  Experimental Protocol &amp; Execution Setup
                </h3>
                <p className="text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
                  {methodologyData.experimental_protocol}
                </p>
                {renderEvidenceBadges(methodologyData.evidence)}
              </section>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: RESULTS & METRICS */}
      {!isLoading && subTab === "results" && (
        <div
          role="tabpanel"
          id="understanding-panel-results"
          aria-labelledby="understanding-tab-results"
          className="space-y-4"
        >
          {!resultsData ? (
            <div className="p-6 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Empirical results not extracted yet.
              </p>
              <button
                type="button"
                onClick={() => runResults()}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary-hover transition-colors cursor-pointer"
              >
                Extract Results &amp; Metrics
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Metrics Table */}
              {resultsData.key_metrics && resultsData.key_metrics.length > 0 && (
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-2xs overflow-x-auto space-y-3">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Extracted Performance Benchmarks
                  </h3>
                  <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                    <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 font-semibold">
                      <tr>
                        <th scope="col" className="py-2.5 px-3 rounded-tl-md">
                          Metric Name
                        </th>
                        <th scope="col" className="py-2.5 px-3">
                          Reported Value
                        </th>
                        <th scope="col" className="py-2.5 px-3">
                          Baseline Value
                        </th>
                        <th scope="col" className="py-2.5 px-3 rounded-tr-md">
                          Evaluation Context
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {resultsData.key_metrics.map((m, i) => (
                        <tr
                          key={i}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                            {m.name}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-primary font-semibold">
                            {m.value}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {m.baseline_value || "—"}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                            {m.context || "Standard test split"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs">
                <section className="p-4 space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Ablation &amp; Component Analysis
                  </h3>
                  <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed tabular-nums">
                    {resultsData.ablation_insights.map((ab, i) => (
                      <li key={i}>{ab}</li>
                    ))}
                  </ul>
                </section>

                <section className="p-4 space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Statistical Significance &amp; Unexpected Findings
                  </h3>
                  <p className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Significance:
                    </span>{" "}
                    {resultsData.statistical_significance || "Not stated"}
                  </p>
                  <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {resultsData.unexpected_outcomes.map((un, i) => (
                      <li key={i}>{un}</li>
                    ))}
                  </ul>
                </section>
              </div>

              {renderEvidenceBadges(resultsData.evidence)}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 4: LIMITATIONS ANALYSIS */}
      {!isLoading && subTab === "limitations" && (
        <div
          role="tabpanel"
          id="understanding-panel-limitations"
          aria-labelledby="understanding-tab-limitations"
          className="space-y-4"
        >
          {!limitationsData ? (
            <div className="p-6 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Limitations analysis not generated yet.
              </p>
              <button
                type="button"
                onClick={() => runLimitations()}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary-hover transition-colors cursor-pointer"
              >
                Inspect Paper Limitations
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Author-Acknowledged */}
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-[3px] border-l-emerald-500 rounded-xl p-4 shadow-2xs space-y-2">
                  <h3 className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100 font-semibold text-[13px]">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Author-Acknowledged Limitations</span>
                  </h3>
                  <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {limitationsData.author_acknowledged.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </section>

                {/* Inferred Methodological */}
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-[3px] border-l-amber-500 rounded-xl p-4 shadow-2xs space-y-2">
                  <h3 className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100 font-semibold text-[13px]">
                    <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>Inferred Methodological Vulnerabilities</span>
                  </h3>
                  <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {limitationsData.inferred_methodological.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </section>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs">
                <section className="p-4 space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Scope Boundaries &amp; Unaddressed Contexts
                  </h3>
                  <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {limitationsData.inferred_scope_boundaries.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </section>

                <section className="p-4 space-y-2">
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    Computational &amp; Data Constraints
                  </h3>
                  <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {limitationsData.computational_or_data_constraints.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </section>
              </div>

              {renderEvidenceBadges(limitationsData.evidence)}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 5: TECHNICAL TERMINOLOGY */}
      {!isLoading && subTab === "terminology" && (
        <div
          role="tabpanel"
          id="understanding-panel-terminology"
          aria-labelledby="understanding-tab-terminology"
          className="space-y-4"
        >
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-2xs space-y-2.5">
            <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
              Explain Technical Term from Paper
            </h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runTermExplanation();
              }}
              className="flex gap-2"
            >
              <label htmlFor="understanding-term-input" className="sr-only">
                Technical term to explain
              </label>
              <input
                id="understanding-term-input"
                type="text"
                placeholder="e.g. FlashAttention, LoRA, Contrastive Loss..."
                value={termQuery}
                onChange={(e) => setTermQuery(e.target.value)}
                className="flex-1 px-3.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary text-slate-800 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={!termQuery.trim() || isLoading}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary-hover transition-colors disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Explain Term</span>
              </button>
            </form>
          </section>

          {termData && (
            <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-2xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
                <h3 className="text-sm font-semibold text-primary">
                  Concept: {termData.term}
                </h3>
              </div>

              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  How This Paper Defines It
                </h4>
                <p className="text-[13px] leading-relaxed text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/50 p-3.5 rounded-lg border border-slate-200/70 dark:border-slate-700/60">
                  {termData.paper_definition}
                </p>
              </div>

              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Simplified Plain-English Explanation
                </h4>
                <p className="text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
                  {termData.simplified_explanation}
                </p>
              </div>

              {termData.related_concepts && termData.related_concepts.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Related Concepts
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {termData.related_concepts.map((rc, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          setTermQuery(rc);
                          void runTermExplanation(rc);
                        }}
                        className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                      >
                        {rc}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {renderEvidenceBadges(termData.evidence)}
            </article>
          )}
        </div>
      )}
    </div>
  );
};
