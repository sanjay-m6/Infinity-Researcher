import React, { useEffect, useState } from "react";
import { CheckCircle2, Info } from "lucide-react";
import { Modal } from "../../../../components/ui";
import {
  batchConvertEstimatedHours,
  type BatchDurationConversionItem,
  type DurationMode,
  type DurationUnit,
  type LegacyTaskReviewItem,
} from "../../../../lib/desktop-api/cpm";
import { parseDurationToMinutes } from "../utils/durationFormat";

interface CPMDurationConversionModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  items: LegacyTaskReviewItem[];
  workingMinutesPerDay: number;
  onConverted: () => void;
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void;
}

export const CPMDurationConversionModal: React.FC<CPMDurationConversionModalProps> = ({
  isOpen,
  onClose,
  projectId,
  items,
  workingMinutesPerDay,
  onConverted,
  onToast,
}) => {
  const [rows, setRows] = useState<
    Array<{
      task_id: string;
      activity_code: string;
      title: string;
      estimated_hours: number | null;
      value: string;
      unit: DurationUnit;
      mode: DurationMode;
      selected: boolean;
    }>
  >([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setRows(
      items.map((item) => {
        const hrs = item.estimated_hours ?? 0;
        const unit: DurationUnit = hrs >= workingMinutesPerDay / 60 ? "days" : "hours";
        const val =
          hrs > 0
            ? unit === "days"
              ? (hrs / (workingMinutesPerDay / 60)).toFixed(1)
              : String(hrs)
            : "1";
        return {
          task_id: item.task_id,
          activity_code: item.activity_code,
          title: item.title,
          estimated_hours: item.estimated_hours,
          value: val,
          unit,
          mode: "working",
          selected: true,
        };
      })
    );
  }, [isOpen, items, workingMinutesPerDay]);

  const handleConfirm = async () => {
    const payload: BatchDurationConversionItem[] = rows
      .filter((r) => r.selected)
      .map((r) => ({
        task_id: r.task_id,
        planned_duration_minutes: parseDurationToMinutes(
          Math.max(0, Number(r.value || "0")),
          r.unit,
          workingMinutesPerDay
        ),
        duration_unit: r.unit,
        duration_mode: r.mode,
      }));
    if (payload.length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      const count = await batchConvertEstimatedHours(projectId, payload);
      onToast?.(`Confirmed scheduling durations for ${count} activities.`, "success");
      onConverted();
      onClose();
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : "Failed converting durations.",
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  const allSelected = rows.length > 0 && rows.every((r) => r.selected);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Review & Confirm Scheduling Durations"
      description="Confirm calendar durations separately from estimated effort hours before running critical path calculations."
      maxWidth="4xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            Later
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Confirm Selected Durations"}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        <div className="flex items-start gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-blue-700 dark:text-blue-300">
          <Info className="h-4 w-4 shrink-0 mt-0.5" />
          <p>
            Existing tasks have no explicit CPM scheduling duration yet. Because researcher
            effort hours (e.g. 30 min script setup) often differ from calendar elapsed duration
            (e.g. 12h training run), confirm each scheduling duration before finalizing critical paths.
          </p>
        </div>

        <div className="max-h-80 overflow-y-auto overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[640px] text-left border-collapse">
            <thead className="bg-muted/70 text-[11px] font-semibold text-muted-foreground sticky top-0 border-b border-border">
              <tr>
                <th className="px-3 py-2 w-12 text-center">
                  <input
                    type="checkbox"
                    aria-label="Select all activities"
                    checked={allSelected}
                    onChange={(e) =>
                      setRows((prev) => prev.map((x) => ({ ...x, selected: e.target.checked })))
                    }
                  />
                </th>
                <th className="px-3 py-2">Activity</th>
                <th className="px-3 py-2 w-24">Effort</th>
                <th className="px-3 py-2 w-28">Duration</th>
                <th className="px-3 py-2 w-36">Unit</th>
                <th className="px-3 py-2 w-32">Mode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r, idx) => (
                <tr key={r.task_id}>
                  <td className="px-2.5 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={r.selected}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, selected: e.target.checked } : x
                          )
                        )
                      }
                    />
                  </td>
                  <td className="px-2.5 py-2 font-medium text-foreground">
                    <span className="font-mono text-primary mr-1.5">{r.activity_code}</span>
                    {r.title}
                  </td>
                  <td className="px-2.5 py-2 tabular-nums text-muted-foreground">
                    {r.estimated_hours !== null ? `${r.estimated_hours}h` : "None"}
                  </td>
                  <td className="px-2.5 py-2">
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={r.value}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x))
                        )
                      }
                      className="w-16 rounded border border-border bg-background px-2 py-1 tabular-nums text-foreground"
                    />
                  </td>
                  <td className="px-2.5 py-2">
                    <select
                      value={r.unit}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, unit: e.target.value as DurationUnit } : x
                          )
                        )
                      }
                      className="rounded border border-border bg-background px-2 py-1 text-foreground"
                    >
                      <option value="hours">Hours</option>
                      <option value="days">Working Days</option>
                      <option value="weeks">Weeks</option>
                    </select>
                  </td>
                  <td className="px-2.5 py-2">
                    <select
                      value={r.mode}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, mode: e.target.value as DurationMode } : x
                          )
                        )
                      }
                      className="rounded border border-border bg-background px-2 py-1 text-foreground"
                    >
                      <option value="working">Working</option>
                      <option value="elapsed">Elapsed</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
};
