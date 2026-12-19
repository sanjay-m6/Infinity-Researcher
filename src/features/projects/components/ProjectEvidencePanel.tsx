import React, { useState, useEffect, useCallback } from "react";
import { Plus, Trash2, BookOpen, Quote, ExternalLink, Edit2, Check, X } from "lucide-react";
import {
  listProjectEvidence,
  createProjectEvidence,
  updateProjectEvidence,
  deleteProjectEvidence,
  type ProjectEvidenceRecord,
  type EvidenceType,
  type ProjectPaper,
} from "../../../lib/desktop-api";
import { Button } from "../../../components/ui/Button";
import { Badge } from "../../../components/ui/Badge";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";

interface ProjectEvidencePanelProps {
  projectId: string;
  linkedPapers: ProjectPaper[];
  onOpenReader: (paperId: string, paperTitle: string, targetPage?: number) => void;
  onNotify: (msg: string, type?: "success" | "info" | "warning" | "error") => void;
}

const EVIDENCE_TYPE_LABELS: Record<EvidenceType, string> = {
  exact_quote: "Exact Quote",
  paraphrase: "Paraphrase",
  ai_interpretation: "AI Interpretation",
};

const EVIDENCE_BADGE_VARIANT: Record<EvidenceType, "info" | "secondary" | "warning"> = {
  exact_quote: "info",
  paraphrase: "secondary",
  ai_interpretation: "warning",
};

export const ProjectEvidencePanel: React.FC<ProjectEvidencePanelProps> = ({
  projectId,
  linkedPapers,
  onOpenReader,
  onNotify,
}) => {
  const [records, setRecords] = useState<ProjectEvidenceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<EvidenceType | "all">("all");
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectEvidenceRecord | null>(null);

  const [paperId, setPaperId] = useState("");
  const [evidenceType, setEvidenceType] = useState<EvidenceType>("exact_quote");
  const [pageNumber, setPageNumber] = useState("");
  const [sectionLabel, setSectionLabel] = useState("");
  const [quotedText, setQuotedText] = useState("");
  const [interpretation, setInterpretation] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [saving, setSaving] = useState(false);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listProjectEvidence(projectId);
      setRecords(data || []);
    } catch (e) {
      onNotify(
        e instanceof Error ? e.message : "Failed to load project evidence.",
        "error"
      );
    } finally {
      setLoading(false);
    }
  }, [projectId, onNotify]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const resetForm = () => {
    setEditingId(null);
    setPaperId(linkedPapers[0]?.paper_id || "");
    setEvidenceType("exact_quote");
    setPageNumber("");
    setSectionLabel("");
    setQuotedText("");
    setInterpretation("");
    setTagsInput("");
    setIsFormOpen(false);
  };

  const handleEdit = (rec: ProjectEvidenceRecord) => {
    setEditingId(rec.id);
    setPaperId(rec.paper_id);
    setEvidenceType(rec.evidence_type);
    setPageNumber(rec.page_number !== null ? String(rec.page_number) : "");
    setSectionLabel(rec.section_label || "");
    setQuotedText(rec.quoted_text);
    setInterpretation(rec.interpretation || "");
    setTagsInput((rec.tags || []).join(", "));
    setIsFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quotedText.trim() || (!editingId && !paperId)) return;
    setSaving(true);
    try {
      const parsedPage = pageNumber.trim() ? parseInt(pageNumber.trim(), 10) : null;
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      if (editingId) {
        await updateProjectEvidence({
          id: editingId,
          evidence_type: evidenceType,
          page_number: parsedPage && !Number.isNaN(parsedPage) ? parsedPage : null,
          section_label: sectionLabel.trim() || null,
          quoted_text: quotedText.trim(),
          interpretation: interpretation.trim() || null,
          tags,
        });
        onNotify("Evidence record updated.", "success");
      } else {
        await createProjectEvidence({
          project_id: projectId,
          paper_id: paperId,
          evidence_type: evidenceType,
          page_number: parsedPage && !Number.isNaN(parsedPage) ? parsedPage : null,
          section_label: sectionLabel.trim() || null,
          quoted_text: quotedText.trim(),
          interpretation: interpretation.trim() || null,
          tags,
        });
        onNotify("Evidence record saved to this project.", "success");
      }
      resetForm();
      await loadRecords();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save evidence record.",
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteProjectEvidence(deleteTarget.id);
      onNotify("Evidence record deleted.", "info");
      await loadRecords();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to delete evidence record.",
        "error"
      );
    } finally {
      setDeleteTarget(null);
    }
  };

  const filtered =
    filterType === "all"
      ? records
      : records.filter((r) => r.evidence_type === filterType);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2 tabular-nums">
            <Quote className="w-4 h-4 text-primary" strokeWidth={1.5} />
            Project evidence records ({records.length})
          </h3>
          <p className="text-xs text-muted-foreground">
            Scoped strictly to this project. Exact quotes are stored separately from your interpretation and AI interpretations.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            aria-label="Filter evidence by type"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as EvidenceType | "all")}
            className="px-2.5 py-1.5 rounded-lg border border-border bg-card text-xs text-foreground"
          >
            <option value="all">All types</option>
            <option value="exact_quote">Exact Quote</option>
            <option value="paraphrase">Paraphrase</option>
            <option value="ai_interpretation">AI Interpretation</option>
          </select>
          <Button
            type="button"
            size="sm"
            disabled={linkedPapers.length === 0 && !editingId}
            onClick={() => {
              if (!isFormOpen) {
                setPaperId(linkedPapers[0]?.paper_id || "");
              }
              setIsFormOpen((v) => !v);
            }}
            className="gap-1 text-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Evidence
          </Button>
        </div>
      </div>

      {linkedPapers.length === 0 && (
        <div className="p-4 rounded-xl border border-dashed border-border bg-surface-muted text-xs text-muted-foreground">
          Link at least one paper under <strong className="font-semibold text-foreground">Explore → Linked Papers</strong> before adding project evidence records (or capture passages straight from the PDF Reader).
        </div>
      )}

      {isFormOpen && (
        <form
          onSubmit={handleSubmit}
          className="p-4 rounded-xl border border-primary/30 bg-card space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-foreground">
              {editingId ? "Edit evidence record" : "New evidence record"}
            </span>
            <button
              type="button"
              onClick={resetForm}
              className="p-1 rounded text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
              aria-label="Cancel evidence form"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <label className="font-semibold text-foreground block">Source Paper</label>
              <select
                value={paperId}
                disabled={Boolean(editingId)}
                required
                onChange={(e) => setPaperId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              >
                <option value="">Select linked paper…</option>
                {linkedPapers.map((lp) => (
                  <option key={lp.paper_id} value={lp.paper_id}>
                    {lp.paper_title}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Record Type</label>
              <select
                value={evidenceType}
                onChange={(e) => setEvidenceType(e.target.value as EvidenceType)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              >
                <option value="exact_quote">Exact Quote</option>
                <option value="paraphrase">Paraphrase</option>
                <option value="ai_interpretation">AI Interpretation</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Page # (optional)</label>
              <input
                type="number"
                min={1}
                value={pageNumber}
                onChange={(e) => setPageNumber(e.target.value)}
                placeholder="e.g., 4"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Section Label (optional)</label>
              <input
                type="text"
                value={sectionLabel}
                onChange={(e) => setSectionLabel(e.target.value)}
                placeholder="e.g., Section 3.2 Results"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Tags (comma-separated)</label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="e.g., baseline, dataset, limitation"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-foreground block">
              Passage / Quote <span className="text-destructive">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={quotedText}
              onChange={(e) => setQuotedText(e.target.value)}
              placeholder="Paste exact text or write the cited paraphrase…"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
            />
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-foreground block">
              Your Interpretation (kept distinct from source text)
            </label>
            <textarea
              rows={2}
              value={interpretation}
              onChange={(e) => setInterpretation(e.target.value)}
              placeholder="Why this passage matters for your research question or gap…"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={saving} disabled={!quotedText.trim()}>
              <Check className="w-3.5 h-3.5 mr-1" />
              {editingId ? "Update Evidence" : "Save Evidence"}
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="p-6 text-center text-xs text-muted-foreground">
          Loading project evidence records…
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-10 border border-dashed border-border rounded-xl p-6 space-y-2">
          <BookOpen className="w-6 h-6 text-muted-foreground mx-auto opacity-60" strokeWidth={1.5} />
          <div className="text-sm font-semibold text-foreground">No evidence records yet</div>
          <p className="text-xs text-muted-foreground">
            Capture exact passages, paraphrases, and interpretations directly from linked papers or the PDF Reader.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((rec) => (
            <div
              key={rec.id}
              className="p-4 rounded-xl border border-border bg-card space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <Badge variant={EVIDENCE_BADGE_VARIANT[rec.evidence_type]} size="sm">
                    {EVIDENCE_TYPE_LABELS[rec.evidence_type]}
                  </Badge>
                  {rec.page_number !== null && (
                    <Badge variant="outline" size="sm" className="tabular-nums">
                      p. {rec.page_number}
                    </Badge>
                  )}
                  {rec.section_label && (
                    <Badge variant="outline" size="sm">
                      {rec.section_label}
                    </Badge>
                  )}
                  <span className="font-semibold text-foreground truncate max-w-sm">
                    {rec.paper_title || rec.paper_id}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenReader(
                        rec.paper_id,
                        rec.paper_title || "Paper",
                        rec.page_number ?? undefined
                      )
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-primary hover:bg-primary/10 cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Open source
                  </button>
                  <button
                    type="button"
                    aria-label={`Edit evidence ${rec.id}`}
                    onClick={() => handleEdit(rec)}
                    className="p-1 text-muted-foreground hover:text-foreground rounded cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete evidence ${rec.id}`}
                    onClick={() => setDeleteTarget(rec)}
                    className="p-1 text-muted-foreground hover:text-destructive rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <blockquote className="pl-3 border-l-2 border-primary/40 text-foreground whitespace-pre-wrap leading-relaxed">
                {rec.quoted_text}
              </blockquote>

              {rec.interpretation && (
                <div className="p-3 rounded-lg bg-surface-muted text-muted-foreground leading-relaxed">
                  <strong className="font-semibold text-foreground">Interpretation:</strong>{" "}
                  {rec.interpretation}
                </div>
              )}

              {rec.tags && rec.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {rec.tags.map((tag) => (
                    <Badge key={tag} variant="outline" size="sm">
                      {tag}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title="Delete evidence record?"
        message="Remove this evidence record from this project? The linked Library paper remains intact."
        confirmLabel="Delete evidence"
        isDestructive={true}
      />
    </div>
  );
};
