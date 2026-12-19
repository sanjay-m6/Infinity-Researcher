import React, { useState } from "react";
import {
  Layers,
  Wand2,
  AlertCircle,
  FileText,
  RefreshCw,
  AlertTriangle,
  Compass,
  BookOpen,
} from "lucide-react";
import type { Paper } from "../../types/domain";
import type {
  MultiPaperComparison,
  ResearchGapAnalysis,
  ResearchGap,
  VerifiedEvidence,
} from "../../lib/ai/types";
import {
  compareMultiplePapers,
  analyzeResearchGaps,
  NOVELTY_DISCLAIMER,
} from "../../lib/ai/paperUnderstandingEngine";
import type { CandidateChunk } from "../../lib/ai/evidenceValidator";
import { getPaperRagChunks, getErrorMessage } from "../../lib/desktop-api";
import { useApp } from "../../context/AppContext";
import { AITypingIndicator } from "../../components/loading";

interface MultiPaperComparisonPanelProps {
  papers: Paper[];
  onOpenPdfReader?: (pageNumber?: number) => void;
}

export const MultiPaperComparisonPanel: React.FC<MultiPaperComparisonPanelProps> = ({
  papers,
  onOpenPdfReader,
}) => {
  const { setReadingPaper, showToast } = useApp();
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    papers.slice(0, 2).map((p) => p.id)
  );
  const [activeMode, setActiveMode] = useState<"matrix" | "gaps">("matrix");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [comparisonData, setComparisonData] = useState<MultiPaperComparison | null>(null);
  const [gapData, setGapData] = useState<ResearchGapAnalysis | null>(null);

  const toggleSelectPaper = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((pId) => pId !== id) : [...prev, id]
    );
  };

  const selectAll = () => setSelectedIds(papers.map((p) => p.id));
  const clearSelection = () => setSelectedIds([]);

  const handleJumpToPage = (paperId: string, pageNumber: number, _snippet?: string) => {
    const target = papers.find((p) => p.id === paperId);
    if (target) {
      setReadingPaper(target);
      if (onOpenPdfReader) onOpenPdfReader(pageNumber);
      showToast(
        `Navigating to Page ${pageNumber} of "${target.title.slice(0, 30)}..."`,
        "info"
      );
    }
  };

  // Helper to load chunks for selected papers
  const loadSelectedPapersWithChunks = async () => {
    const targetPapers = papers.filter((p) => selectedIds.includes(p.id));
    const papersWithChunks: { id: string; title: string; chunks: CandidateChunk[] }[] =
      [];

    for (const p of targetPapers) {
      let chunks: CandidateChunk[];
      try {
        const rawChunks = await getPaperRagChunks(p.id);
        chunks = rawChunks.map((c) => ({
          id: c.id,
          paper_id: c.paper_id,
          content_text: c.content_text,
          page_number: c.page_number,
          section_heading: c.section_heading,
        }));
      } catch {
        // Fallback simulated chunk if unindexed
        chunks = [
          {
            id: `${p.id}_abstract`,
            paper_id: p.id,
            content_text: p.abstract || p.title,
            page_number: 1,
            section_heading: "Abstract",
          },
        ];
      }
      papersWithChunks.push({
        id: p.id,
        title: p.title,
        chunks,
      });
    }

    return papersWithChunks;
  };

  const runComparison = async () => {
    if (selectedIds.length < 2) {
      showToast(
        "Please select at least 2 papers to perform comparative synthesis.",
        "warning"
      );
      return;
    }
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const papersWithChunks = await loadSelectedPapersWithChunks();
      const res = await compareMultiplePapers(papersWithChunks);
      setComparisonData(res);
      showToast("Multi-paper comparison synthesis complete.", "success");
    } catch (e: unknown) {
      setErrorMessage(getErrorMessage(e, "Failed to compare papers."));
    } finally {
      setIsLoading(false);
    }
  };

  const runGapAnalysis = async () => {
    if (selectedIds.length === 0) {
      showToast("Please select at least 1 paper to inspect research gaps.", "warning");
      return;
    }
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const papersWithChunks = await loadSelectedPapersWithChunks();
      const res = await analyzeResearchGaps(papersWithChunks);
      setGapData(res);
      showToast("Research gap analysis complete.", "success");
    } catch (e: unknown) {
      setErrorMessage(
        getErrorMessage(e, "Failed to analyze research gaps.")
      );
    } finally {
      setIsLoading(false);
    }
  };

  const renderEvidenceBadges = (paperId: string, evidenceList?: VerifiedEvidence[]) => {
    if (!evidenceList || evidenceList.length === 0) return null;
    return (
      <div className="mt-3 pt-2 border-t border-border">
        <div className="flex flex-wrap gap-1.5">
          {evidenceList.map((ev, i) => (
            <button
              key={`${ev.chunk_id}_${i}`}
              onClick={() => handleJumpToPage(paperId, ev.page_number, ev.snippet)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono tabular-nums bg-surface-muted text-foreground border border-border hover:border-border shadow-2xs"
              title={ev.snippet}
            >
              <FileText className="w-3 h-3 text-muted-foreground" />
              p. {ev.page_number}
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Top Paper Multi-Selector Card */}
      <div className="bg-card border border-border rounded-xl p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Layers className="w-4 h-4 text-muted-foreground" />
              Select papers to compare ({selectedIds.length} selected)
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Select 2 or more papers to generate an evidence-isolated comparative matrix
              or gap analysis.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={selectAll}
              className="px-2.5 py-1 text-xs font-medium text-foreground hover:text-foreground"
            >
              Select All
            </button>
            <span className="text-muted-foreground">|</span>
            <button
              onClick={clearSelection}
              className="px-2.5 py-1 text-xs font-medium text-foreground hover:text-foreground"
            >
              Clear
            </button>
          </div>
        </div>

        {/* Paper Chips */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto p-1 scrollbar-thin">
          {papers.map((p) => {
            const isSelected = selectedIds.includes(p.id);
            return (
              <label
                key={p.id}
                className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                  isSelected
                    ? "bg-surface-muted/90 border-border text-foreground font-medium"
                    : "bg-background border-border text-foreground hover:bg-surface-muted/60"
                }`}
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => toggleSelectPaper(p.id)}
                  className="mt-0.5 rounded border-border text-foreground focus:ring-ring cursor-pointer"
                />
                <div className="truncate flex-1">
                  <div className="font-semibold truncate">{p.title}</div>
                  <div className="text-[10px] text-muted-foreground font-mono tabular-nums">
                    {p.year || "Year unknown"} ·{" "}
                    {Array.isArray(p.authors)
                      ? p.authors.join(", ")
                      : p.authors || "Unknown authors"}
                  </div>
                </div>
              </label>
            );
          })}
        </div>

        {/* Action Buttons */}
        <div className="mt-4 pt-3 border-t border-border-subtle flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveMode("matrix")}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                activeMode === "matrix"
                  ? "bg-foreground text-background shadow-xs"
                  : "bg-surface-muted text-foreground"
              }`}
            >
              Comparison Matrix
            </button>
            <button
              onClick={() => setActiveMode("gaps")}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                activeMode === "gaps"
                  ? "bg-foreground text-background shadow-xs"
                  : "bg-surface-muted text-foreground"
              }`}
            >
              Research Gap Analysis
            </button>
          </div>

          <button
            onClick={() => (activeMode === "matrix" ? runComparison() : runGapAnalysis())}
            disabled={isLoading || (activeMode === "matrix" && selectedIds.length < 2)}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-foreground text-background hover:bg-muted disabled:opacity-50 shadow-xs transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            {activeMode === "matrix" ? "Synthesize Comparison" : "Identify Research Gaps"}
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {errorMessage && (
        <div className="p-4 rounded-xl bg-destructive-muted border border-destructive/25 text-destructive text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Loading state with structured skeleton comparison matrix */}
      {isLoading && (
        <div className="space-y-4">
          <div className="p-6 text-center bg-card rounded-2xl border border-border shadow-2xs">
            <AITypingIndicator
              visible={isLoading}
              activityState="analyzing"
              context="comparison"
              statusMessage={`Synthesizing Evidence Across ${selectedIds.length} Papers (isolating citations & benchmarking claims)...`}
              variant="workspace"
            />
          </div>

          {/* Skeleton Dimensions & Evidence Matrix */}
          <div className="space-y-4">
            <div className="p-5 rounded-2xl border border-primary/25 bg-primary/10 space-y-2">
              <div className="h-3 w-44 bg-primary/15 rounded animate-pulse" />
              <div className="h-4 w-full bg-muted rounded animate-pulse" />
              <div className="h-4 w-3/4 bg-muted rounded animate-pulse" />
            </div>

            {[1, 2].map((dimIdx) => (
              <div
                key={dimIdx}
                className="bg-card border border-border rounded-2xl p-5 shadow-2xs space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="h-4 w-48 bg-muted rounded animate-pulse" />
                  <div className="h-3 w-20 bg-surface-muted rounded animate-pulse" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {selectedIds.slice(0, 3).map((pId) => (
                    <div
                      key={pId}
                      className="bg-background border border-border rounded-xl p-3.5 space-y-2"
                    >
                      <div className="h-3 w-32 bg-muted rounded animate-pulse" />
                      <div className="h-3 w-full bg-muted/70 rounded animate-pulse" />
                      <div className="h-3 w-5/6 bg-muted/70 rounded animate-pulse" />
                      <div className="pt-2 flex gap-1.5">
                        <div className="h-4 w-16 bg-muted rounded-full animate-pulse" />
                        <div className="h-4 w-12 bg-muted rounded-full animate-pulse" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MODE 1: COMPARISON MATRIX */}
      {!isLoading && activeMode === "matrix" && (
        <div className="space-y-4">
          {!comparisonData ? (
            <div className="p-8 text-center bg-card rounded-2xl border border-border">
              <BookOpen className="w-10 h-10 text-muted-foreground mx-auto mb-2" />
              <p className="text-xs font-semibold text-foreground">
                Ready to Compare {selectedIds.length} Papers
              </p>
              <p className="text-[11px] text-muted-foreground mt-1 max-w-md mx-auto">
                Click &quot;Synthesize Comparison&quot; to build a dimension-by-dimension
                matrix with isolated citations.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* High-level Synthesized Takeaway Card */}
              <section className="bg-card border border-border border-l-[3px] border-l-primary rounded-xl p-5 shadow-2xs space-y-2">
                <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
                  <Wand2 className="w-3.5 h-3.5 text-primary" />
                  <span>High-Level Comparative Takeaway</span>
                </h3>
                <p className="text-[13px] leading-relaxed text-foreground">
                  {comparisonData.synthesized_takeaway}
                </p>
              </section>

              {/* Dimensions Accordion / Cards */}
              <div className="space-y-4">
                {comparisonData.dimensions.map((dim, idx) => (
                  <div
                    key={idx}
                    className="bg-card border border-border rounded-2xl p-5 shadow-xs"
                  >
                    <h3 className="text-sm font-bold text-foreground mb-3 flex items-center justify-between">
                      <span>{dim.dimension}</span>
                    </h3>

                    {/* Per-Paper Cards Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {Object.entries(dim.paper_values).map(([pId, cell]) => {
                        const title = comparisonData.paper_titles[pId] || pId;
                        const evidence = comparisonData.isolated_evidence[pId];
                        return (
                          <div
                            key={pId}
                            className="bg-background border border-border rounded-xl p-3 flex flex-col justify-between"
                          >
                            <div>
                              <div className="text-[11px] font-bold text-primary truncate mb-1">
                                {title}
                              </div>
                              <p className="text-xs text-foreground leading-relaxed">
                                {cell.summary}
                              </p>
                            </div>
                            {renderEvidenceBadges(pId, evidence)}
                          </div>
                        );
                      })}
                    </div>

                    {/* Consensus or Divergence callout */}
                    {dim.consensus_or_divergence && (
                      <div className="mt-3 pt-3 border-t border-border-subtle text-xs text-foreground flex items-start gap-1.5">
                        <span className="font-bold text-foreground shrink-0">
                          Synthesis:
                        </span>
                        <span>{dim.consensus_or_divergence}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODE 2: RESEARCH GAP ANALYSIS */}
      {!isLoading && activeMode === "gaps" && (
        <div className="space-y-4">
          {/* Prominent Novelty Disclaimer */}
          <div className="bg-warning-muted border border-warning/25 rounded-2xl p-4 flex items-start gap-3 shadow-xs">
            <AlertTriangle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
            <div className="text-xs">
              <span className="font-bold text-warning block mb-0.5">
                Collection Scope & Absolute Novelty Notice
              </span>
              <p className="text-warning leading-relaxed">
                {NOVELTY_DISCLAIMER}
              </p>
            </div>
          </div>

          {!gapData ? (
            <div className="p-8 text-center bg-card rounded-2xl border border-border">
              <Compass className="w-10 h-10 text-muted-foreground mx-auto mb-2" />
              <p className="text-xs font-semibold text-foreground">
                Identify Research Gaps Across Selected Papers
              </p>
              <p className="text-[11px] text-muted-foreground mt-1 max-w-md mx-auto">
                Examines unaddressed methodologies, dataset constraints, and conflicting
                findings grounded in paper text.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {gapData.identified_gaps.map((gap: ResearchGap, idx: number) => (
                  <div
                    key={idx}
                    className="bg-card border border-border rounded-2xl p-5 shadow-xs flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-primary/10 text-primary capitalize">
                          {gap.gap_type.replace(/_/g, " ")}
                        </span>
                      </div>

                      <h4 className="text-sm font-bold text-foreground mb-1.5">
                        {gap.title}
                      </h4>

                      <p className="text-xs text-foreground leading-relaxed mb-3">
                        {gap.description}
                      </p>

                      <div className="p-2.5 rounded-xl bg-background border border-border mb-3 text-xs">
                        <span className="font-semibold text-foreground block mb-0.5">
                          Scope Boundary:
                        </span>
                        <span className="text-foreground">
                          {gap.scope_caveat}
                        </span>
                      </div>

                      <div className="p-2.5 rounded-xl bg-primary/10 border border-primary/25 text-xs">
                        <span className="font-semibold text-primary block mb-0.5">
                          Potential Investigation Protocol:
                        </span>
                        <span className="text-primary">
                          {gap.potential_investigation}
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-border-subtle text-[11px] text-muted-foreground">
                      Grounded in: {gap.grounded_papers.join(", ")}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
