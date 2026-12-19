import React, { useState, useEffect, useCallback } from "react";
import { Plus, Trash2, Send, Edit2, Check, X, AlertTriangle, CheckCircle2, FileEdit } from "lucide-react";
import {
  listProjectSubmissions,
  createProjectSubmission,
  updateProjectSubmission,
  deleteProjectSubmission,
  createProjectTask,
  type ProjectSubmission,
  type SubmissionStatus,
} from "../../../lib/desktop-api";
import { Button } from "../../../components/ui/Button";
import { Badge } from "../../../components/ui/Badge";
import { Alert, AlertDescription } from "../../../components/ui/Alert";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";

interface ProjectSubmissionsPanelProps {
  projectId: string;
  onSubmissionsChanged: (subs: ProjectSubmission[]) => void;
  onTaskCreated: () => void;
  onNotify: (msg: string, type?: "success" | "info" | "warning" | "error") => void;
}

const STATUS_LABELS: Record<SubmissionStatus, string> = {
  drafting: "Drafting",
  submitted: "Submitted",
  under_review: "Under Review",
  revision_requested: "Revision Requested",
  accepted: "Accepted",
  rejected: "Rejected",
  published: "Published (evidence recorded)",
};

const STATUS_BADGE: Record<
  SubmissionStatus,
  "outline" | "info" | "warning" | "success" | "destructive"
> = {
  drafting: "outline",
  submitted: "info",
  under_review: "info",
  revision_requested: "warning",
  accepted: "success",
  rejected: "destructive",
  published: "success",
};

export const ProjectSubmissionsPanel: React.FC<ProjectSubmissionsPanelProps> = ({
  projectId,
  onSubmissionsChanged,
  onTaskCreated,
  onNotify,
}) => {
  const [records, setRecords] = useState<ProjectSubmission[]>([]);
  const [loading, setLoading] = useState(true);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectSubmission | null>(null);

  const [venueName, setVenueName] = useState("");
  const [referenceCode, setReferenceCode] = useState("");
  const [submittedAt, setSubmittedAt] = useState("");
  const [status, setStatus] = useState<SubmissionStatus>("drafting");
  const [decisionEvidence, setDecisionEvidence] = useState("");
  const [manuscriptVersion, setManuscriptVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listProjectSubmissions(projectId);
      setRecords(data || []);
      onSubmissionsChanged(data || []);
    } catch (e) {
      onNotify(
        e instanceof Error ? e.message : "Failed to load submission records.",
        "error"
      );
    } finally {
      setLoading(false);
    }
  }, [projectId, onNotify, onSubmissionsChanged]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const resetForm = () => {
    setEditingId(null);
    setVenueName("");
    setReferenceCode("");
    setSubmittedAt("");
    setStatus("drafting");
    setDecisionEvidence("");
    setManuscriptVersion("");
    setNotes("");
    setValidationError(null);
    setIsFormOpen(false);
  };

  const handleEdit = (rec: ProjectSubmission) => {
    setEditingId(rec.id);
    setVenueName(rec.venue_name);
    setReferenceCode(rec.reference_code || "");
    setSubmittedAt(rec.submitted_at ? rec.submitted_at.slice(0, 10) : "");
    setStatus(rec.status);
    setDecisionEvidence(rec.decision_evidence || "");
    setManuscriptVersion(rec.manuscript_version || "");
    setNotes(rec.notes || "");
    setValidationError(null);
    setIsFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!venueName.trim()) {
      setValidationError("Venue name is required.");
      return;
    }
    if (status === "published" && !decisionEvidence.trim()) {
      setValidationError(
        "Recording status 'Published' requires explicit decision evidence (e.g., DOI, publisher URL, or acceptance letter reference)."
      );
      return;
    }

    setValidationError(null);
    setSaving(true);
    try {
      if (editingId) {
        await updateProjectSubmission({
          id: editingId,
          venue_name: venueName.trim(),
          reference_code: referenceCode.trim() || null,
          submitted_at: submittedAt ? new Date(submittedAt).toISOString() : null,
          status,
          decision_evidence: decisionEvidence.trim() || null,
          manuscript_version: manuscriptVersion.trim() || null,
          notes: notes.trim() || null,
        });
        onNotify("Submission record updated.", "success");
      } else {
        await createProjectSubmission({
          project_id: projectId,
          venue_name: venueName.trim(),
          reference_code: referenceCode.trim() || null,
          submitted_at: submittedAt ? new Date(submittedAt).toISOString() : null,
          status,
          decision_evidence: decisionEvidence.trim() || null,
          manuscript_version: manuscriptVersion.trim() || null,
          notes: notes.trim() || null,
        });
        onNotify("Submission record saved.", "success");
      }
      resetForm();
      await loadRecords();
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : "Failed to save submission record."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCreateRevisionTask = async (sub: ProjectSubmission) => {
    try {
      await createProjectTask({
        project_id: projectId,
        title: `Address reviewer revisions for ${sub.venue_name}`,
        phase: "writing",
        priority: "high",
        status: "todo",
        description: sub.reference_code
          ? `Submission ref: ${sub.reference_code}`
          : undefined,
      });
      onTaskCreated();
      onNotify(
        `Created revision task under Plan for "${sub.venue_name}".`,
        "success"
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to create revision task.",
        "error"
      );
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteProjectSubmission(deleteTarget.id);
      onNotify("Submission record deleted.", "info");
      await loadRecords();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to delete submission record.",
        "error"
      );
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2 tabular-nums">
            <Send className="w-4 h-4 text-primary" strokeWidth={1.5} />
            Editorial submission tracker ({records.length})
          </h3>
          <p className="text-xs text-muted-foreground">
            Infinity Researcher never submits automatically to any journal. Track editorial outcomes here with explicit evidence.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => setIsFormOpen((v) => !v)}
          className="gap-1 text-xs"
        >
          <Plus className="w-3.5 h-3.5" />
          Record Submission
        </Button>
      </div>

      {isFormOpen && (
        <form
          onSubmit={handleSubmit}
          className="p-4 rounded-xl border border-primary/30 bg-card space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-foreground">
              {editingId ? "Update submission record" : "New submission record"}
            </span>
            <button
              type="button"
              onClick={resetForm}
              className="p-1 rounded text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
              aria-label="Cancel submission form"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          {validationError && (
            <Alert variant="destructive">
              <AlertTriangle className="w-4 h-4" />
              <AlertDescription className="text-[11px]">{validationError}</AlertDescription>
            </Alert>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">
                Venue / Journal / Conference <span className="text-destructive">*</span>
              </label>
              <input
                type="text"
                required
                value={venueName}
                onChange={(e) => setVenueName(e.target.value)}
                placeholder="e.g., ACL Anthology / IEEE Access / Internal"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as SubmissionStatus)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              >
                <option value="drafting">Drafting</option>
                <option value="submitted">Submitted</option>
                <option value="under_review">Under Review</option>
                <option value="revision_requested">Revision Requested</option>
                <option value="accepted">Accepted (distinct from Published)</option>
                <option value="rejected">Rejected</option>
                <option value="published">Published (requires evidence)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Reference Code</label>
              <input
                type="text"
                value={referenceCode}
                onChange={(e) => setReferenceCode(e.target.value)}
                placeholder="e.g., MS-2026-0412"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Submitted Date</label>
              <input
                type="date"
                value={submittedAt}
                onChange={(e) => setSubmittedAt(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Manuscript Version</label>
              <input
                type="text"
                value={manuscriptVersion}
                onChange={(e) => setManuscriptVersion(e.target.value)}
                placeholder="e.g., v1.2-camera-ready"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-foreground block">
              Decision Evidence{" "}
              {status === "published" && <span className="text-destructive">* (required)</span>}
            </label>
            <input
              type="text"
              value={decisionEvidence}
              onChange={(e) => setDecisionEvidence(e.target.value)}
              placeholder="e.g., DOI 10.xxxx/..., publisher URL, or decision email reference"
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-foreground block">Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Reviewer feedback summary or resubmission notes…"
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={saving}>
              <Check className="w-3.5 h-3.5 mr-1" />
              {editingId ? "Update Record" : "Save Record"}
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="p-6 text-center text-xs text-muted-foreground">
          Loading submission tracker…
        </div>
      ) : records.length === 0 ? (
        <div className="text-center py-10 border border-dashed border-border rounded-xl p-6 space-y-2">
          <Send className="w-6 h-6 text-muted-foreground mx-auto opacity-60" strokeWidth={1.5} />
          <div className="text-sm font-semibold text-foreground">No submissions recorded</div>
          <p className="text-xs text-muted-foreground">
            Publication is optional. You can complete this project without submitting to a journal.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {records.map((sub) => (
            <div
              key={sub.id}
              className="p-4 rounded-xl border border-border bg-card space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">{sub.venue_name}</span>
                    <Badge variant={STATUS_BADGE[sub.status]} size="sm">
                      {sub.status === "published" && <CheckCircle2 className="w-3 h-3 mr-1" strokeWidth={1.5} />}
                      {STATUS_LABELS[sub.status]}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground tabular-nums">
                    {sub.reference_code && <span>Ref: {sub.reference_code}</span>}
                    {sub.submitted_at && (
                      <span>Submitted: {new Date(sub.submitted_at).toLocaleDateString()}</span>
                    )}
                    {sub.manuscript_version && <span>Version: {sub.manuscript_version}</span>}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {sub.status === "revision_requested" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void handleCreateRevisionTask(sub)}
                      className="gap-1"
                    >
                      <FileEdit className="w-3 h-3" />
                      Create revision task
                    </Button>
                  )}
                  <button
                    type="button"
                    aria-label={`Edit submission ${sub.venue_name}`}
                    onClick={() => handleEdit(sub)}
                    className="p-1 text-muted-foreground hover:text-foreground rounded cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete submission ${sub.venue_name}`}
                    onClick={() => setDeleteTarget(sub)}
                    className="p-1 text-muted-foreground hover:text-destructive rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {sub.decision_evidence && (
                <div className="text-[11px] text-foreground bg-surface-muted rounded-md px-3 py-2">
                  <strong className="font-semibold">Evidence:</strong> {sub.decision_evidence}
                </div>
              )}
              {sub.notes && (
                <p className="text-[11px] text-muted-foreground whitespace-pre-wrap">{sub.notes}</p>
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title="Delete submission record?"
        message={`Remove the submission record for "${deleteTarget?.venue_name ?? ""}"?`}
        confirmLabel="Delete record"
        isDestructive={true}
      />
    </div>
  );
};
