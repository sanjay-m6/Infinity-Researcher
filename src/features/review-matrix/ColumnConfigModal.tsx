import React, { useState, useEffect, useRef } from "react";
import { X, Plus, Trash2, Columns3, Check, RotateCcw } from "lucide-react";
import { MatrixColumnConfig } from "../../lib/desktop-api/types";
import { Button } from "../../components/ui/Button";

interface ColumnConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  columns: MatrixColumnConfig[];
  onSaveColumns: (updated: MatrixColumnConfig[]) => Promise<void>;
}

const COLUMN_PRESETS: Record<string, { label: string; cols: MatrixColumnConfig[] }> = {
  prisma: {
    label: "Standard PRISMA",
    cols: [
      { key: "research_question", label: "Research Question", col_type: "text", required: true, width: 230 },
      { key: "methodology", label: "Methodology", col_type: "text", required: true, width: 220 },
      { key: "dataset", label: "Dataset / Benchmark", col_type: "text", required: false, width: 185 },
      { key: "sample_size", label: "Sample Size", col_type: "text", required: false, width: 150 },
      { key: "model_architecture", label: "Model / Architecture", col_type: "text", required: false, width: 195 },
      { key: "eval_metrics", label: "Key Metrics", col_type: "text", required: false, width: 175 },
      { key: "main_findings", label: "Main Findings", col_type: "text", required: true, width: 240 },
      { key: "limitations", label: "Limitations", col_type: "text", required: false, width: 200 },
      { key: "future_work", label: "Future Work", col_type: "text", required: false, width: 185 },
    ],
  },
  ml_benchmark: {
    label: "ML & Systems",
    cols: [
      { key: "research_question", label: "Problem & Thesis", col_type: "text", required: true, width: 225 },
      { key: "model_architecture", label: "Model / Architecture", col_type: "text", required: true, width: 200 },
      { key: "loss_objective", label: "Loss & Training Objective", col_type: "text", required: false, width: 195 },
      { key: "dataset", label: "Dataset / Benchmark", col_type: "text", required: false, width: 185 },
      { key: "eval_metrics", label: "Reported Scores", col_type: "text", required: false, width: 180 },
      { key: "compute_budget", label: "Compute / Hardware", col_type: "text", required: false, width: 180 },
      { key: "main_findings", label: "Main Findings", col_type: "text", required: true, width: 235 },
      { key: "limitations", label: "Failure Modes", col_type: "text", required: false, width: 200 },
    ],
  },
};

export const ColumnConfigModal: React.FC<ColumnConfigModalProps> = ({
  isOpen,
  onClose,
  columns,
  onSaveColumns,
}) => {
  const [cols, setCols] = useState<MatrixColumnConfig[]>(columns);
  const [newKey, setNewKey] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDeleteCol, setPendingDeleteCol] =
    useState<MatrixColumnConfig | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    setCols(columns);
  }, [columns]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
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
  }, [isOpen]);

  if (!isOpen) return null;

  const handleAddColumn = () => {
    if (!newLabel.trim()) return;
    const key = newKey.trim() || newLabel.trim().toLowerCase().replace(/\s+/g, "_");
    if (cols.some((c) => c.key === key)) return;

    setCols((prev) => [
      ...prev,
      {
        key,
        label: newLabel.trim(),
        col_type: "text",
        required: false,
        width: 200,
      },
    ]);
    setNewKey("");
    setNewLabel("");
  };

  const handleConfirmRemoveColumn = () => {
    if (!pendingDeleteCol) return;
    setCols((prev) => prev.filter((c) => c.key !== pendingDeleteCol.key));
    setPendingDeleteCol(null);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSaveColumns(cols);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="column-config-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="w-[calc(100vw-2rem)] max-w-xl rounded-xl shadow-lg dark:shadow-none overflow-hidden"
    >
      <div className="bg-card rounded-xl border border-border flex flex-col overflow-hidden select-text">
        {/* Header */}
        <div className="px-6 py-4 border-b border-border bg-surface-muted flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Columns3 className="w-5 h-5 text-primary" strokeWidth={1.5} />
            <h1
              id="column-config-title"
              className="font-semibold text-foreground text-base"
            >
              Customize Matrix Columns
            </h1>
          </div>
          <button
            type="button"
            autoFocus
            aria-label="Close column customization"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Schema Presets */}
        <div className="px-6 pt-3 pb-1 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground font-medium">
            Schema Preset:
          </span>
          {Object.entries(COLUMN_PRESETS).map(([presetId, preset]) => (
            <button
              key={presetId}
              type="button"
              onClick={() => setCols(preset.cols)}
              className="px-2.5 py-1 rounded-md border border-border text-foreground hover:bg-muted cursor-pointer transition-colors"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Column List */}
        <div className="p-6 overflow-y-auto max-h-[48vh] space-y-2">
          {pendingDeleteCol && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-destructive-muted border border-destructive/25 flex flex-wrap items-center justify-between gap-2 text-xs text-destructive"
            >
              <span>
                Remove column <strong>{pendingDeleteCol.label}</strong> from this
                matrix schema?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPendingDeleteCol(null)}
                  className="px-2.5 py-1 rounded text-foreground hover:bg-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmRemoveColumn}
                  className="px-2.5 py-1 rounded bg-destructive text-destructive-foreground font-medium hover:bg-destructive/90 cursor-pointer"
                >
                  Remove Column
                </button>
              </div>
            </div>
          )}

          {cols.map((col) => (
            <div
              key={col.key}
              className="flex items-center justify-between p-3 rounded-lg border border-border bg-surface-muted text-xs"
            >
              <div>
                <span className="font-medium text-foreground text-sm">
                  {col.label}
                </span>
                <span className="text-xs text-muted-foreground ml-2 font-mono">({col.key})</span>
              </div>
              <div className="flex items-center gap-2">
                {col.required && (
                  <span className="text-xs font-medium px-2 py-0.5 rounded bg-warning-muted text-warning border border-warning/25">
                    Core
                  </span>
                )}
                {!col.required && (
                  <button
                    type="button"
                    aria-label={`Remove ${col.label} column`}
                    onClick={() => setPendingDeleteCol(col)}
                    className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive-muted transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Add Custom Column Section */}
        <div className="p-6 border-t border-border bg-surface-muted/60 space-y-3">
          <label
            htmlFor="add-custom-col-input"
            className="text-xs font-semibold text-foreground block"
          >
            Add Custom Dimension
          </label>
          <div className="flex gap-2">
            <input
              id="add-custom-col-input"
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="e.g. Hardware Used, Loss Function, Compute Budget..."
              className="flex-1 p-2.5 rounded-lg border border-input bg-card text-xs text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-ring focus:outline-none"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleAddColumn}
              disabled={!newLabel.trim()}
              className="flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </Button>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-border bg-surface-muted flex items-center justify-between">
          <button
            type="button"
            onClick={() => setCols(COLUMN_PRESETS.prisma.cols)}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground font-medium cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset to Standard PRISMA Columns</span>
          </button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleSave}
              disabled={isSaving}
              className="flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>{isSaving ? "Saving..." : "Apply Columns"}</span>
            </Button>
          </div>
        </div>
      </div>
    </dialog>
  );
};
