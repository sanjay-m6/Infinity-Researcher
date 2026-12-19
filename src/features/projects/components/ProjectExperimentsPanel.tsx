import React, { useState, useEffect, useCallback } from "react";
import { Plus, Trash2, FlaskConical, Edit2, Check, X, Info } from "lucide-react";
import {
  listProjectExperiments,
  upsertProjectExperiment,
  deleteProjectExperiment,
  type ProjectExperimentRecord,
  type ExperimentStatus,
  type TaskWithDetails,
} from "../../../lib/desktop-api";
import { Button } from "../../../components/ui/Button";
import { Badge } from "../../../components/ui/Badge";
import { Alert, AlertDescription } from "../../../components/ui/Alert";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";

interface ProjectExperimentsPanelProps {
  projectId: string;
  tasks: TaskWithDetails[];
  onNotify: (msg: string, type?: "success" | "info" | "warning" | "error") => void;
}

const EXP_STATUS_BADGE: Record<ExperimentStatus, "outline" | "info" | "success" | "secondary"> = {
  planned: "outline",
  running: "info",
  completed: "success",
  discarded: "secondary",
};

export const ProjectExperimentsPanel: React.FC<ProjectExperimentsPanelProps> = ({
  projectId,
  tasks,
  onNotify,
}) => {
  const [records, setRecords] = useState<ProjectExperimentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectExperimentRecord | null>(null);

  const [title, setTitle] = useState("");
  const [taskId, setTaskId] = useState("");
  const [datasetName, setDatasetName] = useState("");
  const [protocolSummary, setProtocolSummary] = useState("");
  const [parametersJson, setParametersJson] = useState("{}");
  const [metricsJson, setMetricsJson] = useState("{}");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<ExperimentStatus>("planned");
  const [saving, setSaving] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listProjectExperiments(projectId);
      setRecords(data || []);
    } catch (e) {
      onNotify(
        e instanceof Error ? e.message : "Failed to load experiment log.",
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
    setTitle("");
    setTaskId("");
    setDatasetName("");
    setProtocolSummary("");
    setParametersJson("{}");
    setMetricsJson("{}");
    setNotes("");
    setStatus("planned");
    setJsonError(null);
    setIsFormOpen(false);
  };

  const handleEdit = (rec: ProjectExperimentRecord) => {
    setEditingId(rec.id);
    setTitle(rec.title);
    setTaskId(rec.task_id || "");
    setDatasetName(rec.dataset_name || "");
    setProtocolSummary(rec.protocol_summary || "");
    setParametersJson(rec.parameters_json || "{}");
    setMetricsJson(rec.metrics_json || "{}");
    setNotes(rec.notes || "");
    setStatus(rec.status);
    setJsonError(null);
    setIsFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setJsonError(null);
    try {
      JSON.parse(parametersJson || "{}");
      JSON.parse(metricsJson || "{}");
    } catch {
      setJsonError("Parameters and Metrics must be valid JSON objects (or leave {}).");
      return;
    }

    setSaving(true);
    try {
      await upsertProjectExperiment({
        id: editingId ?? undefined,
        project_id: projectId,
        task_id: taskId || null,
        title: title.trim(),
        dataset_name: datasetName.trim() || null,
        protocol_summary: protocolSummary.trim(),
        parameters_json: parametersJson.trim() || "{}",
        metrics_json: metricsJson.trim() || "{}",
        notes: notes.trim() || null,
        status,
      });
      onNotify(editingId ? "Experiment entry updated." : "Experiment entry logged.", "success");
      resetForm();
      await loadRecords();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save experiment record.",
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteProjectExperiment(deleteTarget.id);
      onNotify("Experiment record deleted.", "info");
      await loadRecords();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to delete experiment record.",
        "error"
      );
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2 tabular-nums">
            <FlaskConical className="w-4 h-4 text-primary" strokeWidth={1.5} />
            Study and experiment log ({records.length})
          </h3>
          <p className="text-xs text-muted-foreground">
            Optional structured metadata log scoped to this project. Skip cleanly for literature reviews.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => setIsFormOpen((v) => !v)}
          className="gap-1 text-xs"
        >
          <Plus className="w-3.5 h-3.5" />
          Log Study / Run
        </Button>
      </div>

      <Alert variant="info">
        <Info className="w-4 h-4" />
        <AlertDescription className="text-[11px]">
          This log records study protocols, datasets, hyperparameters, and reported metrics locally in SQLite. It is a research notebook — not a code/training execution engine.
        </AlertDescription>
      </Alert>

      {isFormOpen && (
        <form
          onSubmit={handleSubmit}
          className="p-4 rounded-xl border border-primary/30 bg-card space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-foreground">
              {editingId ? "Edit experiment entry" : "New experiment entry"}
            </span>
            <button
              type="button"
              onClick={resetForm}
              className="p-1 rounded text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
              aria-label="Cancel experiment form"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          {jsonError && (
            <Alert variant="destructive">
              <AlertDescription className="text-[11px]">{jsonError}</AlertDescription>
            </Alert>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <label className="font-semibold text-foreground block">
                Title <span className="text-destructive">*</span>
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Baseline XLM-R fine-tuning run"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as ExperimentStatus)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              >
                <option value="planned">Planned</option>
                <option value="running">Running (external)</option>
                <option value="completed">Completed</option>
                <option value="discarded">Discarded</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Dataset (optional)</label>
              <input
                type="text"
                value={datasetName}
                onChange={(e) => setDatasetName(e.target.value)}
                placeholder="e.g., TamilMixSent (train/val/test)"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Linked Task (optional)</label>
              <select
                value={taskId}
                onChange={(e) => setTaskId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              >
                <option value="">No linked task</option>
                {tasks.map((t) => (
                  <option key={t.task.id} value={t.task.id}>
                    {t.task.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-foreground block">Protocol Summary</label>
            <textarea
              rows={2}
              value={protocolSummary}
              onChange={(e) => setProtocolSummary(e.target.value)}
              placeholder="Data splits, seeds, evaluation criteria, and limitations…"
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Parameters (JSON)</label>
              <textarea
                rows={2}
                value={parametersJson}
                onChange={(e) => setParametersJson(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono text-[11px] text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Metrics (JSON)</label>
              <textarea
                rows={2}
                value={metricsJson}
                onChange={(e) => setMetricsJson(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono text-[11px] text-foreground"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-foreground block">Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={saving}>
              <Check className="w-3.5 h-3.5 mr-1" />
              {editingId ? "Update Entry" : "Save Entry"}
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="p-6 text-center text-xs text-muted-foreground">
          Loading experiment log…
        </div>
      ) : records.length === 0 ? (
        <div className="text-center py-10 border border-dashed border-border rounded-xl p-6 space-y-2">
          <FlaskConical className="w-6 h-6 text-muted-foreground mx-auto opacity-60" strokeWidth={1.5} />
          <div className="text-sm font-semibold text-foreground">No experiments logged</div>
          <p className="text-xs text-muted-foreground">
            Optional for non-experimental projects such as literature reviews.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {records.map((rec) => {
            const linkedTask = tasks.find((t) => t.task.id === rec.task_id);
            return (
              <div
                key={rec.id}
                className="p-4 rounded-xl border border-border bg-card space-y-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">{rec.title}</span>
                      <Badge variant={EXP_STATUS_BADGE[rec.status]} size="sm">
                        {rec.status}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                      {rec.dataset_name && <span>Dataset: {rec.dataset_name}</span>}
                      {linkedTask && <span>Task: {linkedTask.task.title}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit experiment ${rec.title}`}
                      onClick={() => handleEdit(rec)}
                      className="p-1 text-muted-foreground hover:text-foreground rounded cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete experiment ${rec.title}`}
                      onClick={() => setDeleteTarget(rec)}
                      className="p-1 text-muted-foreground hover:text-destructive rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {rec.protocol_summary && (
                  <p className="text-muted-foreground whitespace-pre-wrap">{rec.protocol_summary}</p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
                  <div className="p-2 rounded-md bg-surface-muted border border-border-subtle overflow-x-auto">
                    <span className="font-sans font-medium text-muted-foreground block mb-1">
                      Parameters
                    </span>
                    {rec.parameters_json || "{}"}
                  </div>
                  <div className="p-2 rounded-md bg-surface-muted border border-border-subtle overflow-x-auto">
                    <span className="font-sans font-medium text-muted-foreground block mb-1">
                      Metrics
                    </span>
                    {rec.metrics_json || "{}"}
                  </div>
                </div>
                {rec.notes && <p className="text-[11px] text-muted-foreground">{rec.notes}</p>}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title="Delete experiment record?"
        message={`Delete "${deleteTarget?.title ?? ""}" from this project's log?`}
        confirmLabel="Delete entry"
        isDestructive={true}
      />
    </div>
  );
};
