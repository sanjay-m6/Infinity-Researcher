import React, { useEffect, useState, useMemo } from "react";
import {
  Lightbulb,
  AlertTriangle,
  AlertCircle,
  RefreshCw,
  Trash2,
  Copy,
  Check,
  Download,
  Send,
  BookmarkPlus,
  ChevronRight,
  Edit3,
  Eye,
  Save,
} from "lucide-react";
import {
  MatrixRow,
  MatrixResearchProposal,
} from "../../lib/desktop-api/types";
import * as desktopApi from "../../lib/desktop-api";
import { NOVELTY_DISCLAIMER } from "../../lib/ai/paperUnderstandingEngine";
import { Button } from "../../components/ui/Button";
import { MarkdownMessage } from "../../components/ui/MarkdownMessage";
import { MatrixConfirmDialog } from "./MatrixConfirmDialog";

interface ResearchProposalTabProps {
  workspaceId: string;
  rows: MatrixRow[];
  selectedPaperIds: string[];
  initialFocusAngle?: string;
  providerOverride: string | null;
  onSendProposalToOrchestra?: (title: string, markdown: string) => void;
  onNotify?: (message: string, type?: "success" | "info" | "warning" | "error") => void;
}

const TARGET_VENUES = [
  "General Academic",
  "CVPR / ICCV",
  "ICLR / NeurIPS",
  "ICML",
  "MICCAI / Medical Imaging",
  "ACL / EMNLP",
  "IEEE Transactions",
];

function buildLatexProposalScaffold(proposal: MatrixResearchProposal): string {
  const esc = (s: string) =>
    s
      .replace(/\\/g, "\\textbackslash{}")
      .replace(/&/g, "\\&")
      .replace(/%/g, "\\%")
      .replace(/_/g, "\\_");
  return `\\documentclass[11pt]{article}
\\usepackage[margin=1in]{geometry}
\\usepackage{hyperref}

\\title{${esc(proposal.title)}}
\\date{}
\\begin{document}
\\maketitle

\\section{Problem Statement and Identified Gap}
${esc(proposal.problem_statement)}

\\section{Research Hypothesis}
${esc(proposal.hypothesis)}

\\section{Proposed Methodology}
${esc(proposal.proposed_methodology)}

\\section{Baseline Comparison Plan}
\\begin{itemize}
${proposal.baseline_plan.map((b) => `  \\item ${esc(b)}`).join("\n")}
\\end{itemize}

\\section{Evaluation Metrics and Expected Outcomes}
\\begin{itemize}
${proposal.evaluation_metrics.map((m) => `  \\item ${esc(m)}`).join("\n")}
\\end{itemize}
${esc(proposal.expected_outcomes)}

\\section{Novelty Scope and Risk Caveats}
${esc(proposal.risks_and_novelty_caveats)}

\\end{document}
`;
}

export const ResearchProposalTab: React.FC<ResearchProposalTabProps> = ({
  workspaceId,
  rows,
  selectedPaperIds,
  initialFocusAngle = "",
  providerOverride,
  onSendProposalToOrchestra,
  onNotify,
}) => {
  const [proposals, setProposals] = useState<MatrixResearchProposal[]>([]);
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null);
  const [focusAngle, setFocusAngle] = useState(initialFocusAngle);
  const [targetVenue, setTargetVenue] = useState("General Academic");
  const [criticInstruction, setCriticInstruction] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isRefining, setIsRefining] = useState(false);
  const [isEditingMarkdown, setIsEditingMarkdown] = useState(false);
  const [draftMarkdown, setDraftMarkdown] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingDeleteProposal, setPendingDeleteProposal] =
    useState<MatrixResearchProposal | null>(null);
  const [isDeletingProposal, setIsDeletingProposal] = useState(false);

  useEffect(() => {
    if (initialFocusAngle) {
      setFocusAngle(initialFocusAngle);
    }
  }, [initialFocusAngle]);

  const activeRows = useMemo(() => {
    if (selectedPaperIds.length === 0) return rows;
    const filtered = rows.filter((r) => selectedPaperIds.includes(r.paper_id));
    return filtered.length > 0 ? filtered : rows;
  }, [rows, selectedPaperIds]);

  const activeProposal = useMemo(
    () => proposals.find((p) => p.id === activeProposalId) || proposals[0] || null,
    [proposals, activeProposalId]
  );

  useEffect(() => {
    if (activeProposal) {
      setDraftMarkdown(activeProposal.proposal_markdown);
    }
  }, [activeProposal]);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!workspaceId) return;
      try {
        const list = await desktopApi.listMatrixProposals(workspaceId);
        if (active) {
          setProposals(list);
          if (list.length > 0) {
            setActiveProposalId((prev) =>
              prev && list.some((p) => p.id === prev) ? prev : list[0].id
            );
          }
        }
      } catch {
        // Non-fatal if empty
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const handleGenerateProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId || activeRows.length === 0) return;
    setIsGenerating(true);
    setErrorMessage(null);
    try {
      const created = await desktopApi.generateMatrixProposal(
        workspaceId,
        activeRows.map((r) => r.paper_id),
        focusAngle.trim() || null,
        targetVenue,
        providerOverride,
        null
      );
      setProposals((prev) => [created, ...prev]);
      setActiveProposalId(created.id);
      setIsEditingMarkdown(false);
    } catch (err: unknown) {
      setErrorMessage(
        desktopApi.getErrorMessage(err, "Failed to synthesize research proposal.")
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRefineProposal = async (instructionText?: string) => {
    const prompt = (instructionText ?? criticInstruction).trim();
    if (!activeProposal || !prompt) return;
    setIsRefining(true);
    setErrorMessage(null);
    try {
      const updated = await desktopApi.refineMatrixProposal(
        activeProposal.id,
        prompt,
        providerOverride,
        null
      );
      setProposals((prev) =>
        prev.map((p) => (p.id === updated.id ? updated : p))
      );
      setCriticInstruction("");
    } catch (err: unknown) {
      setErrorMessage(
        desktopApi.getErrorMessage(err, "Failed to refine proposal with AI critic.")
      );
    } finally {
      setIsRefining(false);
    }
  };

  const handleSaveManualEdit = async () => {
    if (!activeProposal) return;
    setIsSavingEdit(true);
    setErrorMessage(null);
    try {
      const saved = await desktopApi.upsertMatrixProposal({
        ...activeProposal,
        proposal_markdown: draftMarkdown,
      });
      setProposals((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
      setIsEditingMarkdown(false);
    } catch (err: unknown) {
      setErrorMessage(
        desktopApi.getErrorMessage(err, "Failed to save proposal edits.")
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDeleteProposal = async () => {
    if (!pendingDeleteProposal) return;
    const target = pendingDeleteProposal;
    setIsDeletingProposal(true);
    setErrorMessage(null);
    try {
      await desktopApi.deleteMatrixProposal(target.id);
      setProposals((prev) => prev.filter((p) => p.id !== target.id));
      if (activeProposalId === target.id) {
        setActiveProposalId(null);
      }
      setPendingDeleteProposal(null);
      const notice = `Deleted proposal "${target.title}".`;
      setStatusMessage(notice);
      onNotify?.(notice, "info");
    } catch (err: unknown) {
      const msg = desktopApi.getErrorMessage(err, "Failed to delete proposal.");
      setErrorMessage(msg);
      onNotify?.(msg, "error");
    } finally {
      setIsDeletingProposal(false);
    }
  };

  const triggerDownload = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSaveToNotes = async (proposal: MatrixResearchProposal) => {
    try {
      const targetPaperId =
        proposal.cited_paper_ids[0] || activeRows[0]?.paper_id || "matrix_workspace";
      await desktopApi.saveNote({
        paper_id: targetPaperId,
        title: `Research Proposal: ${proposal.title}`,
        content_markdown: proposal.proposal_markdown,
      });
      setSavedNoteId(proposal.id);
      setTimeout(() => setSavedNoteId(null), 2200);
    } catch (err: unknown) {
      setErrorMessage(desktopApi.getErrorMessage(err, "Failed to save note."));
    }
  };

  return (
    <div
      role="tabpanel"
      id="matrix-panel-proposals"
      aria-labelledby="matrix-tab-proposals"
      className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5"
    >
      {/* Novelty Scope Guardrail */}
      <div className="rounded-xl border border-warning/25 bg-warning-muted p-3.5 flex items-start gap-2.5 text-xs">
        <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <span className="font-semibold text-warning block">
            Collection Scope &amp; Novelty Boundary
          </span>
          <p className="text-warning/90 leading-relaxed">
            {NOVELTY_DISCLAIMER}
          </p>
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          className="p-3 rounded-lg bg-success-muted border border-success/25 text-xs text-success flex items-center justify-between gap-2"
        >
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-xs underline hover:no-underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-destructive-muted border border-destructive/25 text-xs text-destructive flex flex-wrap items-center justify-between gap-2"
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

      {/* Split Master-Detail Studio */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Generator Form & Saved Proposals List */}
        <aside className="lg:col-span-4 space-y-4">
          <form
            onSubmit={handleGenerateProposal}
            className="rounded-xl border border-border bg-card p-4 space-y-4 shadow-2xs"
          >
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Lightbulb className="w-4 h-4 text-primary shrink-0" />
                <span>Synthesize New Research Idea</span>
              </h2>
              <p className="text-xs text-muted-foreground">
                Grounded in{" "}
                <span className="font-medium text-foreground tabular-nums">
                  {activeRows.length}
                </span>{" "}
                selected matrix papers.
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="proposal-focus-angle"
                className="block text-xs font-medium text-foreground"
              >
                Research Angle or Objective
              </label>
              <textarea
                id="proposal-focus-angle"
                rows={3}
                value={focusAngle}
                onChange={(e) => setFocusAngle(e.target.value)}
                placeholder="e.g. Combine contrastive edge supervision from Paper A with active sample selection from Paper B to cut labeling budget by 50%..."
                className="w-full p-2.5 rounded-lg border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary resize-none leading-relaxed"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="proposal-venue-select"
                className="block text-xs font-medium text-foreground"
              >
                Target Venue Framing
              </label>
              <select
                id="proposal-venue-select"
                value={targetVenue}
                onChange={(e) => setTargetVenue(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/25"
              >
                {TARGET_VENUES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={isGenerating || activeRows.length === 0}
              className="w-full justify-center text-xs py-2"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 mr-1.5 ${isGenerating ? "animate-spin" : ""}`}
              />
              <span>
                {isGenerating ? "Synthesizing Proposal..." : "Generate Research Proposal"}
              </span>
            </Button>
          </form>

          {/* Saved Proposals Shelf */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-foreground">
                Saved Proposals ({proposals.length})
              </h3>
            </div>

            {proposals.length === 0 ? (
              <p className="text-xs text-muted-foreground leading-relaxed py-2">
                No proposals generated for this matrix yet. Define a focus angle above to
                synthesize a structured hypothesis and experimental plan.
              </p>
            ) : (
              <div className="space-y-2">
                {proposals.map((prop) => {
                  const isActive = activeProposal?.id === prop.id;
                  return (
                    <div
                      key={prop.id}
                      className={`rounded-lg border p-3 transition-colors flex items-start justify-between gap-2 ${
                        isActive
                          ? "border-primary bg-primary/10"
                          : "border-border bg-background/60 hover:bg-surface-muted/70"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveProposalId(prop.id);
                          setIsEditingMarkdown(false);
                        }}
                        className="text-left min-w-0 flex-1 space-y-1 cursor-pointer"
                      >
                        <div className="text-xs font-semibold text-foreground line-clamp-2">
                          {prop.title}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                          <span>{prop.target_venue || "General"}</span>
                          <span>·</span>
                          <span>{prop.cited_paper_ids.length} refs</span>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteProposal(prop)}
                        aria-label={`Delete proposal ${prop.title}`}
                        className="p-1 rounded text-muted-foreground hover:text-destructive transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </aside>

        {/* Right Column: Structured Proposal Canvas */}
        <section className="lg:col-span-8 space-y-4">
          {!activeProposal ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center space-y-2">
              <Lightbulb className="w-8 h-8 mx-auto text-muted-foreground" strokeWidth={1.5} />
              <h3 className="text-sm font-semibold text-foreground">
                Research Idea &amp; Proposal Workspace
              </h3>
              <p className="text-xs text-muted-foreground max-w-md mx-auto leading-relaxed">
                Transform cross-paper trade-offs and limitations into concrete research
                hypotheses, baseline comparison plans, and Paper Synthesis manuscript drafts.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-card p-5 shadow-2xs space-y-4">
              {/* Header & Action Strip */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-border">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="px-2 py-0.5 rounded bg-surface-muted font-medium text-foreground">
                      {activeProposal.target_venue || "General Academic"}
                    </span>
                    {activeProposal.model_id && (
                      <span className="font-mono">{activeProposal.model_id}</span>
                    )}
                  </div>
                  <h3 className="text-base font-semibold text-foreground leading-snug">
                    {activeProposal.title}
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsEditingMarkdown((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-border text-foreground hover:bg-surface-muted cursor-pointer"
                  >
                    {isEditingMarkdown ? (
                      <>
                        <Eye className="w-3.5 h-3.5" />
                        <span>Structured View</span>
                      </>
                    ) : (
                      <>
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit Draft</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(activeProposal.proposal_markdown);
                      setCopiedId(activeProposal.id);
                      setTimeout(() => setCopiedId(null), 2000);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-border text-foreground hover:bg-surface-muted cursor-pointer"
                  >
                    {copiedId === activeProposal.id ? (
                      <Check className="w-3.5 h-3.5 text-success" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === activeProposal.id ? "Copied" : "Copy"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSaveToNotes(activeProposal)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-border text-foreground hover:bg-surface-muted cursor-pointer"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    <span>{savedNoteId === activeProposal.id ? "Saved" : "Save Note"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        "research_proposal.md",
                        activeProposal.proposal_markdown,
                        "text/markdown;charset=utf-8;"
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-border text-foreground hover:bg-surface-muted cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>.md</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        "research_proposal.tex",
                        buildLatexProposalScaffold(activeProposal),
                        "application/x-tex;charset=utf-8;"
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-border text-foreground hover:bg-surface-muted cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>.tex</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPendingDeleteProposal(activeProposal)}
                    aria-label={`Delete active proposal ${activeProposal.title}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-destructive/25 text-destructive hover:bg-destructive-muted cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>

                  {onSendProposalToOrchestra && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() =>
                        onSendProposalToOrchestra(
                          activeProposal.title,
                          activeProposal.proposal_markdown
                        )
                      }
                      className="text-xs"
                    >
                      <Send className="w-3.5 h-3.5 mr-1.5" />
                      <span>Send to Paper Synthesis</span>
                    </Button>
                  )}
                </div>
              </div>

              {isEditingMarkdown ? (
                <div className="space-y-2.5">
                  <textarea
                    value={draftMarkdown}
                    onChange={(e) => setDraftMarkdown(e.target.value)}
                    rows={16}
                    aria-label="Edit proposal markdown"
                    className="w-full p-3 rounded-lg border border-border bg-background font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/25 leading-relaxed"
                  />
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setIsEditingMarkdown(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isSavingEdit}
                      onClick={handleSaveManualEdit}
                    >
                      <Save className="w-3.5 h-3.5 mr-1.5" />
                      <span>{isSavingEdit ? "Saving..." : "Save Changes"}</span>
                    </Button>
                  </div>
                </div>
              ) : activeProposal.problem_statement || activeProposal.hypothesis ? (
                <div className="space-y-4">
                  {/* Core Hypothesis & Problem */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <section className="p-3.5 rounded-lg border border-border border-l-[3px] border-l-primary bg-background/60 space-y-1.5">
                      <h4 className="text-xs font-semibold text-foreground">
                        Problem Statement &amp; Gap
                      </h4>
                      <p className="text-[13px] text-foreground leading-relaxed">
                        {activeProposal.problem_statement}
                      </p>
                    </section>

                    <section className="p-3.5 rounded-lg border border-border bg-background/60 space-y-1.5">
                      <h4 className="text-xs font-semibold text-foreground">
                        Core Hypothesis
                      </h4>
                      <p className="text-[13px] text-foreground leading-relaxed">
                        {activeProposal.hypothesis}
                      </p>
                    </section>
                  </div>

                  {/* Methodology */}
                  <section className="p-3.5 rounded-lg border border-border space-y-1.5">
                    <h4 className="text-xs font-semibold text-foreground">
                      Proposed Methodology &amp; Architecture
                    </h4>
                    <p className="text-[13px] text-foreground leading-relaxed whitespace-pre-wrap">
                      {activeProposal.proposed_methodology}
                    </p>
                  </section>

                  {/* Baselines & Metrics */}
                  <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border rounded-lg border border-border">
                    <section className="p-3.5 space-y-2">
                      <h4 className="text-xs font-semibold text-foreground">
                        Baseline Comparison Plan
                      </h4>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-foreground leading-relaxed">
                        {activeProposal.baseline_plan.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    </section>

                    <section className="p-3.5 space-y-2">
                      <h4 className="text-xs font-semibold text-foreground">
                        Evaluation Metrics &amp; Benchmarks
                      </h4>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-foreground leading-relaxed tabular-nums">
                        {activeProposal.evaluation_metrics.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    </section>
                  </div>

                  {/* Progressive Disclosures */}
                  <div className="rounded-lg border border-border divide-y divide-border overflow-hidden">
                    <details className="editorial-disclosure" open>
                      <summary className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-foreground hover:bg-background select-none">
                        <ChevronRight className="disclosure-chevron w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        <span>Expected Outcomes &amp; Ablation Protocol</span>
                      </summary>
                      <div className="px-3.5 pb-3 pt-0.5 text-[13px] text-foreground leading-relaxed">
                        {activeProposal.expected_outcomes || "Not specified."}
                      </div>
                    </details>

                    <details className="editorial-disclosure" open>
                      <summary className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-foreground hover:bg-background select-none">
                        <ChevronRight className="disclosure-chevron w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        <span>Novelty Boundaries &amp; Risk Caveats</span>
                      </summary>
                      <div className="px-3.5 pb-3 pt-0.5 text-[13px] text-foreground leading-relaxed">
                        {activeProposal.risks_and_novelty_caveats || "Scoped to examined matrix papers."}
                      </div>
                    </details>
                  </div>
                </div>
              ) : (
                <div className="text-[13px] text-foreground">
                  <MarkdownMessage content={activeProposal.proposal_markdown} />
                </div>
              )}

              {/* AI Critic Refinement Bar */}
              <div className="pt-3.5 border-t border-border space-y-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    Quick AI Critic:
                  </span>
                  {[
                    "Tighten baseline comparisons & statistical tests",
                    "Design an explicit ablation study matrix",
                    "Lower compute/memory requirements for edge training",
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={isRefining}
                      onClick={() => handleRefineProposal(preset)}
                      className="px-2.5 py-1 rounded-md text-xs border border-border text-foreground hover:bg-surface-muted cursor-pointer disabled:opacity-50"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <div className="flex gap-2">
                  <label htmlFor="proposal-critic-input" className="sr-only">
                    AI refinement instruction
                  </label>
                  <input
                    id="proposal-critic-input"
                    type="text"
                    value={criticInstruction}
                    onChange={(e) => setCriticInstruction(e.target.value)}
                    placeholder="Ask AI Critic to refine methodology, datasets, or experimental controls..."
                    className="flex-1 px-3 py-2 rounded-lg border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/25"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isRefining || !criticInstruction.trim()}
                    onClick={() => handleRefineProposal()}
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 mr-1.5 ${isRefining ? "animate-spin" : ""}`}
                    />
                    <span>{isRefining ? "Refining..." : "Refine Proposal"}</span>
                  </Button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      <MatrixConfirmDialog
        isOpen={pendingDeleteProposal !== null}
        title="Delete Research Proposal?"
        description={`Remove "${pendingDeleteProposal?.title || ""}" from this matrix workspace?`}
        impactDetail="This permanently deletes the saved proposal and its AI critic revision history from local SQLite storage."
        confirmLabel="Delete Proposal"
        isConfirming={isDeletingProposal}
        onCancel={() => setPendingDeleteProposal(null)}
        onConfirm={handleConfirmDeleteProposal}
      />
    </div>
  );
};
