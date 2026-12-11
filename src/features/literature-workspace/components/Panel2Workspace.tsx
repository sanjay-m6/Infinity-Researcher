import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  TableProperties,
  GitCompare,
  Lightbulb,
  PenTool,
  FileText,
  Image as ImageIcon,
  Sparkles,
  Download,
  ChevronRight,
  RefreshCw,
  Maximize2,
  X,
  ScanText,
  BookOpen,
} from "lucide-react";
import { useProjectWorkspace } from "../ProjectWorkspaceContext";
import { Button } from "../../../components/ui/Button";
import { Badge } from "../../../components/ui/Badge";
import { WorkspaceAiNoticeAlert } from "./WorkspaceAiNoticeAlert";

export const Panel2Workspace: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    surveyRows,
    selectedMatrixCell,
    selectMatrixCell,
    comparedPaperIds,
    toggleComparedPaper,
    papers,
    selectedPaper,
    researchGaps,
    selectedGapId,
    selectGap,
    isSynthesizingGaps,
    synthesizeGapsWithAi,
    sections,
    activeSectionId,
    setActiveSectionId,
    selectedClaim,
    selectClaim,
    updateSectionContent,
    isDraftingSection,
    draftSectionWithAi,
    notes,
    extractKeyNotesForPaper,
    isExplainingPaper,
    assets,
    selectedAssetId,
    selectAsset,
    assetImageUrls,
    isExtractingAssets,
    explainingAssetId,
    isExplainingAllAssets,
    extractAssetsForPaper,
    explainAssetWithAi,
    explainAllAssetsForPaper,
    reviewAllPapersWithAi,
    isAiReviewingAll,
    workspaceNotice,
    selectedAiProviderId,
    setSelectedAiProviderId,
    aiProviders,
  } = useProjectWorkspace();

  const [assetTypeFilter, setAssetTypeFilter] = useState<"all" | "figure" | "table" | "equation">("all");
  const [assetScope, setAssetScope] = useState<"selected" | "all">("selected");
  const [draftSectionTitle, setDraftSectionTitle] = useState<string>("Related Work & Critical Synthesis");
  const [zoomedAssetId, setZoomedAssetId] = useState<string | null>(null);
  const lightboxDialogRef = useRef<HTMLDialogElement | null>(null);

  const visibleAssets = useMemo(() => {
    return assets.filter((a) => {
      if (assetScope === "selected" && selectedPaper && a.paperId !== selectedPaper.id) {
        return false;
      }
      if (assetTypeFilter !== "all" && a.assetType !== assetTypeFilter) {
        return false;
      }
      return true;
    });
  }, [assets, assetScope, assetTypeFilter, selectedPaper]);

  const zoomedAsset = useMemo(
    () => assets.find((a) => a.id === zoomedAssetId) || null,
    [assets, zoomedAssetId]
  );

  const zoomedImgSrc = zoomedAsset
    ? zoomedAsset.imageDataUrl || assetImageUrls[zoomedAsset.id]
    : undefined;

  useEffect(() => {
    const dialog = lightboxDialogRef.current;
    if (!dialog) return;
    if (zoomedAsset && zoomedImgSrc) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [zoomedAsset, zoomedImgSrc]);

  const activeSection = sections.find((s) => s.id === activeSectionId) || sections[0];

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 overflow-hidden select-none">
      {/* 1. Panel 2 Top Tab Switcher */}
      <div className="px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("survey")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === "survey"
                ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 shadow-xs"
                : "text-slate-500 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
            }`}
          >
            <TableProperties className="w-3.5 h-3.5" />
            <span>Survey Matrix</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("compare")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === "compare"
                ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 shadow-xs"
                : "text-slate-500 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            <span>Comparison ({comparedPaperIds.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("gaps")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === "gaps"
                ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 shadow-xs"
                : "text-slate-500 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
            }`}
          >
            <Lightbulb className="w-3.5 h-3.5 text-slate-500" />
            <span>Research Gaps ({researchGaps.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("writer")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === "writer"
                ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 shadow-xs"
                : "text-slate-500 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>Paper Writer</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("notes")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === "notes"
                ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 shadow-xs"
                : "text-slate-500 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Notes ({notes.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("figures")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === "figures"
                ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 shadow-xs"
                : "text-slate-500 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Figures & Tables</span>
          </button>
        </div>

        {/* Global Export Trigger */}
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs px-2 shrink-0"
          onClick={() => {
            const jsonStr = JSON.stringify(surveyRows, null, 2);
            const blob = new Blob([jsonStr], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `literature_matrix_${Date.now()}.json`;
            a.click();
            URL.revokeObjectURL(url);
          }}
          title="Export Literature Matrix"
        >
          <Download className="w-3 h-3 mr-1 text-slate-500" />
          Export
        </Button>
      </div>

      {/* 2. Main Tab Body Area */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {/* TAB 1: LITERATURE SURVEY MATRIX */}
        {activeTab === "survey" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <span>Literature Survey Matrix</span>
                  <span className="text-xs px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-mono font-normal tabular-nums">
                    {surveyRows.length} papers indexed
                  </span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every cell is grounded in verbatim source evidence. Click any entry to
                  inspect its originating passage and page in Panel 3.
                </p>
              </div>

              {papers.length > 0 && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={isAiReviewingAll || papers.length === 0}
                    onClick={() => reviewAllPapersWithAi()}
                    className="h-7 text-xs px-2.5 bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-slate-200 dark:text-slate-900 font-medium shadow-xs"
                    title="Automatically analyze all papers in your collection and populate the survey matrix"
                  >
                    {isAiReviewingAll ? (
                      <Sparkles className="w-3 h-3 mr-1.5 animate-spin" />
                    ) : (
                      <FileText className="w-3 h-3 mr-1.5" />
                    )}
                    {isAiReviewingAll ? "Synthesizing all papers..." : "AI Review All"}
                  </Button>
                </div>
              )}
            </div>

            {/* Matrix Table or Empty State */}
            {surveyRows.length === 0 ? (
              <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
                <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 flex items-center justify-center mx-auto">
                  <TableProperties className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Literature Survey Matrix is empty
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                    {papers.length > 0
                      ? `${papers.length} papers in your collection are ready for synthesis. Run AI Review to extract research objectives, methodology, datasets, results, and grounded verbatim evidence.`
                      : "No papers in this collection yet. Import papers from your Library or Discover tab to begin literature synthesis."}
                  </p>
                </div>
                {papers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => reviewAllPapersWithAi()}
                    disabled={isAiReviewingAll}
                    className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 transition-colors shadow-xs"
                  >
                    {isAiReviewingAll ? (
                      <Sparkles className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    {isAiReviewingAll
                      ? "Synthesizing papers with AI..."
                      : `AI Review All (${papers.length} papers)`}
                  </button>
                )}
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="p-3 w-64">Paper</th>
                      <th className="p-3 w-64">Research objective</th>
                      <th className="p-3 w-64">Methodology</th>
                      <th className="p-3 w-60">Dataset</th>
                      <th className="p-3 w-60">Reported results</th>
                      <th className="p-3 w-64">Limitations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                    {surveyRows.map((row) => (
                      <tr
                        key={row.paperId}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        {/* Paper Title Column */}
                        <td className="p-3 align-top font-medium text-slate-900 dark:text-slate-100">
                          <div className="space-y-1">
                            <p className="line-clamp-2 leading-snug">{row.paperTitle}</p>
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-normal">
                              <span>{row.authors}</span>
                              <span>•</span>
                              <span className="font-mono tabular-nums">{row.year}</span>
                            </div>
                          </div>
                        </td>

                        {/* Objective Column */}
                        <td
                          onClick={() => selectMatrixCell(row.paperId, "objective")}
                          className={`p-3 align-top cursor-pointer transition-colors ${
                            selectedMatrixCell?.paperId === row.paperId &&
                            selectedMatrixCell?.columnKey === "objective"
                              ? "bg-slate-100 dark:bg-slate-800 ring-1 ring-slate-400 dark:ring-slate-600 rounded-md"
                              : "hover:bg-slate-100/50"
                          }`}
                        >
                          <p className="line-clamp-3 leading-relaxed">{row.objective}</p>
                        </td>

                        {/* Methodology Column */}
                        <td
                          onClick={() => selectMatrixCell(row.paperId, "methodology")}
                          className={`p-3 align-top cursor-pointer transition-colors ${
                            selectedMatrixCell?.paperId === row.paperId &&
                            selectedMatrixCell?.columnKey === "methodology"
                              ? "bg-slate-100 dark:bg-slate-800 ring-1 ring-slate-400 dark:ring-slate-600 rounded-md"
                              : "hover:bg-slate-100/50"
                          }`}
                        >
                          <p className="line-clamp-3 leading-relaxed">
                            {row.methodology}
                          </p>
                        </td>

                        {/* Dataset Column */}
                        <td
                          onClick={() => selectMatrixCell(row.paperId, "dataset")}
                          className={`p-3 align-top cursor-pointer transition-colors ${
                            selectedMatrixCell?.paperId === row.paperId &&
                            selectedMatrixCell?.columnKey === "dataset"
                              ? "bg-slate-100 dark:bg-slate-800 ring-1 ring-slate-400 dark:ring-slate-600 rounded-md"
                              : "hover:bg-slate-100/50"
                          }`}
                        >
                          <p className="line-clamp-3 leading-relaxed">{row.dataset}</p>
                        </td>

                        {/* Results Column */}
                        <td
                          onClick={() => selectMatrixCell(row.paperId, "results")}
                          className={`p-3 align-top cursor-pointer transition-colors ${
                            selectedMatrixCell?.paperId === row.paperId &&
                            selectedMatrixCell?.columnKey === "results"
                              ? "bg-slate-100 dark:bg-slate-800 ring-1 ring-slate-400 dark:ring-slate-600 rounded-md"
                              : "hover:bg-slate-100/50"
                          }`}
                        >
                          <p className="line-clamp-3 leading-relaxed font-medium text-slate-800 dark:text-slate-200">
                            {row.results}
                          </p>
                        </td>

                        {/* Limitations Column */}
                        <td
                          onClick={() => selectMatrixCell(row.paperId, "limitations")}
                          className={`p-3 align-top cursor-pointer transition-colors ${
                            selectedMatrixCell?.paperId === row.paperId &&
                            selectedMatrixCell?.columnKey === "limitations"
                              ? "bg-slate-100 dark:bg-slate-800 ring-1 ring-slate-400 dark:ring-slate-600 rounded-md"
                              : "hover:bg-slate-100/50"
                          }`}
                        >
                          <p className="line-clamp-3 leading-relaxed text-slate-600 dark:text-slate-400">
                            {row.limitations}
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: LITERATURE COMPARISON */}
        {activeTab === "compare" && (
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Multi-Paper Dimensional Comparison
              </h2>
              <p className="text-xs text-slate-500">
                Compare selected papers side by side across methodologies, sample sizes,
                and experimental divergence.
              </p>
            </div>

            {/* Paper Selection Pills */}
            <div className="flex flex-wrap items-center gap-1.5 p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
              <span className="text-xs font-medium text-slate-500 mr-2">
                Compare papers:
              </span>
              {papers.map((p) => {
                const isSelected = comparedPaperIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleComparedPaper(p.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    {p.title.slice(0, 30)}...
                  </button>
                );
              })}
            </div>

            {/* Comparison Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {comparedPaperIds.map((pid) => {
                const row = surveyRows.find((r) => r.paperId === pid);
                if (!row) return null;
                return (
                  <div
                    key={pid}
                    className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs"
                  >
                    <div className="border-b border-slate-100 dark:border-slate-800 pb-2">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                        {row.paperTitle}
                      </h3>
                      <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                        {row.authors}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Objective
                      </span>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        {row.objective}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Methodology
                      </span>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-mono text-[11px]">
                        {row.methodology}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Dataset & evaluation
                      </span>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        {row.dataset}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Reported results
                      </span>
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        {row.results}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Reported limitations
                      </span>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {row.limitations}
                      </p>
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => selectMatrixCell(row.paperId, "objective")}
                      className="w-full text-xs h-7"
                    >
                      Inspect source evidence
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: RESEARCH GAPS */}
        {activeTab === "gaps" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Synthesized Potential Research Gaps
                </h2>
                <p className="text-xs text-slate-500">
                  Candidate gaps synthesized from explicit limitations and conflicting
                  findings across project literature.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isSynthesizingGaps || papers.length === 0}
                  onClick={() => synthesizeGapsWithAi()}
                  className="h-7 text-xs px-2.5"
                >
                  {isSynthesizingGaps ? (
                    <RefreshCw className="w-3 h-3 mr-1.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3 mr-1.5" />
                  )}
                  {isSynthesizingGaps ? "Analyzing Gaps..." : "Analyze Gaps with AI"}
                </Button>
              </div>
            </div>

            {researchGaps.length === 0 && (
              <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/50 space-y-2 text-xs text-slate-500">
                <Lightbulb className="w-6 h-6 mx-auto opacity-40" />
                <p>
                  {papers.length > 0
                    ? 'Click "Analyze Gaps with AI" to compare all papers in your collection and surface grounded open problems.'
                    : "Upload or import papers to synthesize cross-paper research gaps."}
                </p>
              </div>
            )}

            <div className="space-y-3">
              {researchGaps.map((gap) => (
                <div
                  key={gap.id}
                  onClick={() => selectGap(gap.id)}
                  className={`p-4 rounded-xl border transition-colors cursor-pointer bg-white dark:bg-slate-900 space-y-3 shadow-xs ${
                    selectedGapId === gap.id
                      ? "border-slate-400 dark:border-slate-600 ring-1 ring-slate-400"
                      : "border-slate-200 dark:border-slate-800 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Lightbulb className="w-4 h-4 text-slate-500 shrink-0" />
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {gap.title}
                      </h3>
                    </div>
                    <Badge variant="outline" size="sm" className="font-mono text-[10px]">
                      {gap.potentialConfidence.replace(/_/g, " ")}
                    </Badge>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {gap.description}
                  </p>

                  {/* Supporting Evidence Passages */}
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 space-y-2">
                    <span className="text-[11px] font-medium text-slate-400 block">
                      Grounded literature excerpts:
                    </span>
                    {gap.evidencePassages.map((ev, i) => (
                      <div
                        key={i}
                        className="text-xs border-l-2 border-slate-300 dark:border-slate-600 pl-2.5 py-0.5 space-y-0.5"
                      >
                        <p className="italic text-slate-700 dark:text-slate-300">
                          "{ev.passage}"
                        </p>
                        <span className="text-[10px] text-slate-400 font-mono tabular-nums">
                          — {ev.paperTitle}, p. {ev.page}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Suggested Research Question */}
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 flex items-start gap-2">
                    <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-medium text-slate-600 dark:text-slate-400">
                        Research question:
                      </span>{" "}
                      {gap.suggestedResearchQuestion}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: RESEARCH PAPER WRITER */}
        {activeTab === "writer" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Evidence-Linked Academic Manuscript Editor
                </h2>
                <p className="text-xs text-slate-500">
                  Click any sentence to inspect supporting literature citations and
                  empirical claims in Panel 3.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <select
                  aria-label="Draft section type"
                  value={draftSectionTitle}
                  onChange={(e) => setDraftSectionTitle(e.target.value)}
                  className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200"
                >
                  <option value="Related Work & Critical Synthesis">Related Work</option>
                  <option value="Methodology Comparison">Methodology Comparison</option>
                  <option value="Identified Research Gaps">Identified Research Gaps</option>
                  <option value="Introduction & Motivation">Introduction</option>
                </select>
                {aiProviders.length > 0 && (
                  <select
                    aria-label="Paper Writer AI Engine"
                    value={selectedAiProviderId}
                    onChange={(e) => setSelectedAiProviderId(e.target.value)}
                    className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 max-w-[175px]"
                    title="Select AI engine for drafting"
                  >
                    <option value="auto">AI Engine: Auto</option>
                    {aiProviders
                      .filter((p) => p.is_enabled)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.display_name} ({p.default_model})
                        </option>
                      ))}
                  </select>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isDraftingSection || papers.length === 0}
                  onClick={() =>
                    void draftSectionWithAi(
                      draftSectionTitle,
                      selectedAiProviderId === "auto" ? null : selectedAiProviderId
                    )
                  }
                  className="h-7 text-xs px-2.5"
                >
                  {isDraftingSection ? (
                    <RefreshCw className="w-3 h-3 mr-1.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3 mr-1.5" />
                  )}
                  {isDraftingSection ? "Drafting..." : "Draft Section with AI"}
                </Button>
                {sections.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setActiveSectionId(s.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      activeSectionId === s.id
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                        : "bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    {s.title}
                  </button>
                ))}
              </div>
            </div>

            {workspaceNotice && workspaceNotice.type === "error" && (
              <WorkspaceAiNoticeAlert />
            )}

            {/* Manuscript Editor Card */}
            {activeSection ? (
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {activeSection.title}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    {activeSection.content.split(/\s+/).filter(Boolean).length} words
                  </span>
                </div>

                <textarea
                  value={activeSection.content}
                  onChange={(e) => updateSectionContent(activeSection.id, e.target.value)}
                  rows={12}
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 text-xs sm:text-sm leading-relaxed font-sans resize-y focus:outline-hidden focus:border-slate-400"
                  placeholder="Draft academic prose here..."
                />

                {/* Embedded Claims List */}
                {activeSection.claims.length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    <span className="text-[11px] font-medium text-slate-400">
                      Evidence-linked statements in section:
                    </span>
                    {activeSection.claims.map((claim) => (
                      <div
                        key={claim.id}
                        onClick={() => selectClaim(claim)}
                        className={`p-2.5 rounded-lg border text-xs cursor-pointer transition-colors flex items-start justify-between gap-3 ${
                          selectedClaim?.id === claim.id
                            ? "bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700"
                            : "bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-800 hover:bg-slate-100/50"
                        }`}
                      >
                        <p className="flex-1 text-slate-800 dark:text-slate-200">
                          "{claim.text}"
                        </p>
                        <div className="flex items-center gap-1 text-[10px] text-slate-500 font-medium shrink-0">
                          <span>Inspect source</span>
                          <ChevronRight className="w-3 h-3" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 text-xs text-slate-500 dark:text-slate-400">
                No manuscript sections created yet. Import papers from your library to begin drafting evidence-linked sections.
              </div>
            )}
          </div>
        )}

        {/* TAB 5: RESEARCH NOTES */}
        {activeTab === "notes" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Project Research Notes & Excerpt Quotations
                </h2>
                <p className="text-xs text-slate-500">
                  Persistent notes, architectural decisions, and verbatim excerpts linked
                  to source publications.
                </p>
              </div>
              {selectedPaper && (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isExplainingPaper}
                  onClick={() => extractKeyNotesForPaper(selectedPaper.id)}
                  className="h-7 text-xs px-2.5"
                >
                  {isExplainingPaper ? (
                    <RefreshCw className="w-3 h-3 mr-1.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3 mr-1.5" />
                  )}
                  Extract Key Notes with AI
                </Button>
              )}
            </div>

            {notes.length === 0 && (
              <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/50 text-xs text-slate-500">
                No extracted notes yet. Select a paper and click &quot;Extract Key Notes with AI&quot; or &quot;AI Explain&quot;.
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {notes.map((note) => (
                <div
                  key={note.id}
                  className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <Badge
                      variant="outline"
                      size="sm"
                      className="text-slate-500 text-[10px]"
                    >
                      {note.category}
                    </Badge>
                    <span className="text-[10px] font-mono tabular-nums text-slate-400">
                      {new Date(note.createdAt).toLocaleDateString()}
                    </span>
                  </div>

                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {note.title}
                  </h3>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {note.content}
                  </p>

                  {note.paperTitle && (
                    <div className="pt-1 text-[10px] text-slate-400 font-mono tabular-nums">
                      Source: {note.paperTitle}{" "}
                      {note.pageNumber ? `(p. ${note.pageNumber})` : ""}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 6: FIGURES & TABLES */}
        {activeTab === "figures" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Extracted Figures & Structured Tables Gallery
                </h2>
                <p className="text-xs text-slate-500">
                  Real figures cropped from PDF pages, tables, equations, and AI plain-language explanations.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {selectedPaper && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isExtractingAssets}
                      onClick={() => extractAssetsForPaper(selectedPaper.id, true)}
                      className="h-7 text-xs px-2.5"
                      title="Extract figures, tables, and equations from this PDF"
                    >
                      {isExtractingAssets ? (
                        <RefreshCw className="w-3 h-3 mr-1.5 animate-spin" />
                      ) : (
                        <ImageIcon className="w-3 h-3 mr-1.5" />
                      )}
                      {isExtractingAssets ? "Extracting PDF..." : "Extract from PDF"}
                    </Button>
                    {visibleAssets.some((a) => !a.imagePath) && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isExtractingAssets}
                        onClick={() => extractAssetsForPaper(selectedPaper.id, true)}
                        className="h-7 text-xs px-2.5 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 bg-amber-50/70 dark:bg-amber-950/30"
                        title="Render PDF pages and crop visual images for Figures, Tables, and Equations"
                      >
                        <ImageIcon className="w-3 h-3 mr-1.5" />
                        {isExtractingAssets ? "Cropping..." : "Re-Crop PDF Visuals"}
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isExtractingAssets}
                      onClick={() => extractAssetsForPaper(selectedPaper.id, true, true)}
                      className="h-7 text-xs px-2.5"
                      title="Run Hybrid PDF OCR and extract figures, tables & equations"
                    >
                      <ScanText className="w-3 h-3 mr-1.5 text-cyan-600" />
                      {isExtractingAssets ? "Running OCR..." : "Run OCR & Extract"}
                    </Button>
                    {aiProviders.length > 0 && (
                      <select
                        aria-label="Figures & Tables AI Engine"
                        value={selectedAiProviderId}
                        onChange={(e) => setSelectedAiProviderId(e.target.value)}
                        className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 max-w-[175px]"
                        title="Select AI engine for explaining figures, tables, and equations"
                      >
                        <option value="auto">AI Engine: Auto</option>
                        {aiProviders
                          .filter((p) => p.is_enabled)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.display_name} ({p.default_model})
                            </option>
                          ))}
                      </select>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isExplainingAllAssets || visibleAssets.length === 0}
                      onClick={() => explainAllAssetsForPaper(selectedPaper.id)}
                      className="h-7 text-xs px-2.5"
                    >
                      {isExplainingAllAssets ? (
                        <RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" strokeWidth={1.75} />
                      ) : (
                        <BookOpen className="w-3.5 h-3.5 mr-1.5" strokeWidth={1.75} />
                      )}
                      {isExplainingAllAssets ? "Explaining..." : "Explain All with AI"}
                    </Button>
                  </>
                )}
              </div>
            </div>

            {workspaceNotice && workspaceNotice.type === "error" && (
              <WorkspaceAiNoticeAlert />
            )}

            {/* Filter & Scope Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
              <div className="flex items-center gap-1" role="group" aria-label="Filter visual asset type">
                {(["all", "figure", "table", "equation"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={assetTypeFilter === t}
                    onClick={() => setAssetTypeFilter(t)}
                    className={`px-2.5 py-1 rounded-md capitalize font-medium transition-colors cursor-pointer ${
                      assetTypeFilter === t
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                        : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    {t === "all" ? `All (${assets.length})` : `${t}s`}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1" role="group" aria-label="Asset paper scope">
                <button
                  type="button"
                  aria-pressed={assetScope === "selected"}
                  onClick={() => setAssetScope("selected")}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    assetScope === "selected"
                      ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  Selected Paper
                </button>
                <button
                  type="button"
                  aria-pressed={assetScope === "all"}
                  onClick={() => setAssetScope("all")}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    assetScope === "all"
                      ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  All Papers
                </button>
              </div>
            </div>

            {visibleAssets.length === 0 ? (
              <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/50 space-y-2 text-xs text-slate-500">
                <ImageIcon className="w-7 h-7 mx-auto opacity-35" />
                <p>
                  {selectedPaper
                    ? 'No figures, tables, or equations extracted yet for this paper. Click "Extract from PDF" above or upload a PDF in Panel 1.'
                    : "Upload or select a paper with a PDF to extract figures, tables, and equations."}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {visibleAssets.map((asset) => {
                  const imgSrc = asset.imageDataUrl || assetImageUrls[asset.id];
                  const isExplainingThis = explainingAssetId === asset.id;
                  const typeLabel =
                    asset.assetType.charAt(0).toUpperCase() + asset.assetType.slice(1);
                  return (
                    <article
                      key={asset.id}
                      onClick={() => selectAsset(asset.id)}
                      className={`bg-white dark:bg-slate-900 rounded-xl border p-4 space-y-3 shadow-xs transition-colors flex flex-col justify-between ${
                        selectedAssetId === asset.id
                          ? "border-primary ring-1 ring-primary/35"
                          : "border-slate-200 dark:border-slate-800"
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Badge
                              variant="outline"
                              size="sm"
                              className="text-xs font-medium shrink-0"
                            >
                              {typeLabel}
                            </Badge>
                            <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {asset.title}
                            </h3>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Badge
                              variant="outline"
                              size="sm"
                              className="font-mono tabular-nums text-xs"
                            >
                              p. {asset.pageNumber}
                            </Badge>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void explainAssetWithAi(asset.id);
                              }}
                              disabled={isExplainingThis}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {isExplainingThis ? (
                                <RefreshCw className="w-3 h-3 animate-spin" strokeWidth={1.75} />
                              ) : (
                                <BookOpen className="w-3 h-3" strokeWidth={1.75} />
                              )}
                              <span>
                                {isExplainingThis
                                  ? "Explaining..."
                                  : asset.aiExplanation
                                    ? "Re-Explain"
                                    : "Explain with AI"}
                              </span>
                            </button>
                          </div>
                        </div>

                        {imgSrc && (
                          <div className="relative group rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-white p-2 shadow-2xs">
                            <img
                              src={imgSrc}
                              alt={asset.caption || asset.title}
                              className="w-full max-h-72 object-contain mx-auto"
                            />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setZoomedAssetId(asset.id);
                              }}
                              aria-label={`Zoom ${asset.title}`}
                              title="Zoom extracted visual"
                              className="absolute top-2 right-2 p-1.5 rounded-md bg-slate-900/80 text-white opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                            >
                              <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                            </button>
                          </div>
                        )}

                        {asset.tableData && asset.tableData.length > 0 ? (
                          <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800 text-xs">
                            <table className="w-full text-left font-mono tabular-nums">
                              <thead>
                                <tr className="bg-slate-100 dark:bg-slate-800 font-semibold text-slate-900 dark:text-slate-100">
                                  {asset.tableData[0].map((cell, cIdx) => (
                                    <th
                                      key={cIdx}
                                      scope="col"
                                      className="p-2 border border-slate-200 dark:border-slate-700"
                                    >
                                      {cell}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {asset.tableData.slice(1, 12).map((row, rIdx) => (
                                  <tr
                                    key={rIdx}
                                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                  >
                                    {row.map((cell, cIdx) => (
                                      <td
                                        key={cIdx}
                                        className="p-2 border border-slate-200 dark:border-slate-700"
                                      >
                                        {cell}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          !imgSrc &&
                          asset.contentSnippet && (
                            <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800/60 font-mono text-xs text-slate-700 dark:text-slate-300 overflow-x-auto">
                              {asset.contentSnippet}
                            </div>
                          )
                        )}

                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed select-text">
                          {asset.caption}
                        </p>

                        {asset.aiExplanation && (
                          <div className="p-3.5 rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 border-l-[3px] border-l-primary space-y-2 select-text">
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                                <BookOpen className="w-3.5 h-3.5 text-primary shrink-0" strokeWidth={1.75} />
                                <span>AI Plain-Language Explanation</span>
                              </h4>
                              {asset.aiModel && (
                                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                                  {asset.aiModel}
                                </span>
                              )}
                            </div>
                            <p className="text-[13px] text-slate-800 dark:text-slate-200 leading-relaxed">
                              {asset.aiExplanation}
                            </p>
                            {asset.aiTakeaways && asset.aiTakeaways.length > 0 && (
                              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                {asset.aiTakeaways.map((tk, i) => (
                                  <li key={i}>{tk}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="pt-2 text-xs text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800">
                        {asset.attributionNotice}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Full-size Native Top-Layer Lightbox Dialog */}
            <dialog
              ref={lightboxDialogRef}
              aria-labelledby="lightbox-asset-title"
              onClose={() => setZoomedAssetId(null)}
              onClick={(e) => {
                if (e.target === lightboxDialogRef.current) {
                  setZoomedAssetId(null);
                }
              }}
              className="max-w-4xl w-[calc(100vw-2rem)] max-h-[90vh] rounded-xl shadow-2xl overflow-hidden"
            >
              {zoomedAsset && zoomedImgSrc && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-h-[90vh] overflow-y-auto p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                    <div>
                      <h2
                        id="lightbox-asset-title"
                        className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                      >
                        {zoomedAsset.title} (Page{" "}
                        <span className="tabular-nums">{zoomedAsset.pageNumber}</span>)
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                        Extracted {zoomedAsset.assetType} inspection
                      </p>
                    </div>
                    <button
                      type="button"
                      autoFocus
                      aria-label="Close zoomed visual"
                      onClick={() => setZoomedAssetId(null)}
                      className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-3">
                    <img
                      src={zoomedImgSrc}
                      alt={zoomedAsset.caption || zoomedAsset.title}
                      className="w-full max-h-[60vh] object-contain mx-auto rounded"
                    />
                  </div>

                  <p className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed select-text">
                    {zoomedAsset.caption}
                  </p>

                  {zoomedAsset.aiExplanation && (
                    <section className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 border-l-[3px] border-l-primary space-y-2 select-text">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-primary" strokeWidth={1.75} />
                          <span>AI Plain-Language Explanation</span>
                        </h3>
                        {zoomedAsset.aiModel && (
                          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {zoomedAsset.aiModel}
                          </span>
                        )}
                      </div>
                      <p className="text-[13px] text-slate-800 dark:text-slate-200 leading-relaxed">
                        {zoomedAsset.aiExplanation}
                      </p>
                      {zoomedAsset.aiTakeaways && zoomedAsset.aiTakeaways.length > 0 && (
                        <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {zoomedAsset.aiTakeaways.map((tk, i) => (
                            <li key={i}>{tk}</li>
                          ))}
                        </ul>
                      )}
                    </section>
                  )}
                </div>
              )}
            </dialog>
          </div>
        )}
      </div>
    </div>
  );
};
