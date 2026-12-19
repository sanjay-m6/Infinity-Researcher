import React, { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { Modal } from "../../../../components/ui";
import type {
  CPMEdgeResult,
  DependencyType,
  UpdateDependencyInput,
} from "../../../../lib/desktop-api/cpm";
import { convertMinutesToUnit, parseDurationToMinutes } from "../utils/durationFormat";

interface CPMDependencyEditorProps {
  isOpen: boolean;
  onClose: () => void;
  edge: CPMEdgeResult | null;
  workingMinutesPerDay: number;
  onSave: (input: UpdateDependencyInput) => Promise<boolean>;
  onDelete: (dependencyId: string) => Promise<boolean>;
}

export const CPMDependencyEditor: React.FC<CPMDependencyEditorProps> = ({
  isOpen,
  onClose,
  edge,
  workingMinutesPerDay,
  onSave,
  onDelete,
}) => {
  const [depType, setDepType] = useState<DependencyType>("finish_to_start");
  const [lagValue, setLagValue] = useState("0");
  const [lagUnit, setLagUnit] = useState<"minutes" | "hours" | "days">("days");
  const [description, setDescription] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!edge || !isOpen) return;
    setDepType(edge.dependency_type);
    const absLag = Math.abs(edge.lag_minutes);
    const unit =
      absLag === 0 || absLag % workingMinutesPerDay === 0
        ? "days"
        : absLag % 60 === 0
          ? "hours"
          : "minutes";
    setLagUnit(unit);
    setLagValue(String(convertMinutesToUnit(edge.lag_minutes, unit, workingMinutesPerDay)));
    setDescription(edge.description ?? "");
    setConfirmDelete(false);
  }, [edge, isOpen, workingMinutesPerDay]);

  if (!edge) return null;

  const handleSave = async () => {
    const raw = Number(lagValue || "0");
    if (Number.isNaN(raw)) return;
    const sign = raw < 0 ? -1 : 1;
    const lagMinutes =
      sign * parseDurationToMinutes(Math.abs(raw), lagUnit, workingMinutesPerDay);
    const ok = await onSave({
      id: edge.id,
      dependency_type: depType,
      lag_minutes: lagMinutes,
      description: description.trim() || null,
    });
    if (ok) onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Edit Dependency: ${edge.from_code} -> ${edge.to_code}`}
      maxWidth="md"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Link
            </button>
          ) : (
            <button
              type="button"
              onClick={async () => {
                const ok = await onDelete(edge.id);
                if (ok) onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-destructive px-3 py-1.5 text-xs font-medium text-white hover:bg-destructive"
            >
              Confirm Remove
            </button>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              Update Dependency
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        <div>
          <label className="block font-medium text-foreground mb-1">
            Relationship Type
          </label>
          <select
            value={depType}
            onChange={(e) => setDepType(e.target.value as DependencyType)}
            className="w-full rounded-lg border border-border bg-background px-2.5 py-2 text-foreground"
          >
            <option value="finish_to_start">Finish-to-Start (FS) — Default</option>
            <option value="start_to_start">Start-to-Start (SS)</option>
            <option value="finish_to_finish">Finish-to-Finish (FF)</option>
            <option value="start_to_finish">Start-to-Finish (SF)</option>
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-medium text-foreground mb-1">
              Lag (+ delay) / Lead (- advance)
            </label>
            <input
              type="number"
              step="0.5"
              value={lagValue}
              onChange={(e) => setLagValue(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 tabular-nums text-foreground"
            />
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">Unit</label>
            <select
              value={lagUnit}
              onChange={(e) => setLagUnit(e.target.value as "minutes" | "hours" | "days")}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            >
              <option value="days">Working Days</option>
              <option value="hours">Hours</option>
              <option value="minutes">Minutes</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block font-medium text-foreground mb-1">Description</label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Reason for lag or prerequisite..."
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
          />
        </div>

      </div>
    </Modal>
  );
};
