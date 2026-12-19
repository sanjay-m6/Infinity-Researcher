import React, { useEffect, useState } from "react";
import { Archive, Download, Plus, Trash2 } from "lucide-react";
import {
  compareScheduleBaseline,
  deleteScheduleBaseline,
  listScheduleBaselines,
  saveScheduleBaseline,
  type BaselineComparisonResult,
  type CPMProjectResult,
  type ScheduleBaseline,
} from "../../../lib/desktop-api/cpm";
import { getErrorMessage } from "../../../lib/tauri-bridge";
import { formatDuration, formatShortDate } from "./utils/durationFormat";

interface CPMBaselineComparisonProps {
  schedule: CPMProjectResult;
  onExportBaselineReport: (baselineId: string) => void;
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void;
}

export const CPMBaselineComparison: React.FC<CPMBaselineComparisonProps> = ({
  schedule,
  onExportBaselineReport,
  onToast,
}) => {
  const [baselines, setBaselines] = useState<ScheduleBaseline[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [comparison, setComparison] = useState<BaselineComparisonResult | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const dayMins = schedule.settings.working_minutes_per_day;

  const loadList = async (preferId?: string) => {
    try {
      const list = await listScheduleBaselines(schedule.project_id);
      setBaselines(list);
      const target = preferId ?? selectedId ?? list[0]?.id ?? "";
      if (target && list.some((b) => b.id === target)) {
        setSelectedId(target);
      } else if (list[0]) {
        setSelectedId(list[0].id);
      } else {
        setSelectedId("");
        setComparison(null);
      }
    } catch {
      setBaselines([]);
    }
  };

  useEffect(() => {
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule.project_id, schedule.schedule_version]);

  useEffect(() => {
    if (!selectedId) {
      setComparison(null);
      return;
    }
    void compareScheduleBaseline(schedule.project_id, selectedId)
      .then(setComparison)
      .catch(() => setComparison(null));
  }, [schedule.project_id, selectedId, schedule.schedule_version]);

  const handleSaveBaseline = async () => {
    const clean = name.trim() || `Baseline ${baselines.length + 1}`;
    setSaving(true);
    try {
      const saved = await saveScheduleBaseline({
        project_id: schedule.project_id,
        name: clean,
        description: description.trim() || null,
      });
      setName("");
      setDescription("");
      onToast?.(`Saved immutable baseline "${saved.name}".`, "success");
      await loadList(saved.id);
    } catch (err) {
      onToast?.(getErrorMessage(err, "Failed creating baseline."), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteScheduleBaseline(id);
      onToast?.("Baseline deleted.", "info");
      await loadList();
    } catch (err) {
      onToast?.(getErrorMessage(err, "Failed deleting baseline."), "error");
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="font-semibold text-foreground flex items-center gap-1.5">
          <Archive className="h-4 w-4 text-primary" />
          Capture Historical Schedule Baseline
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={`Baseline ${baselines.length + 1} (e.g., Proposal Approved)`}
            className="flex-1 min-w-[200px] rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
          />
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Notes (optional)"
            className="flex-1 min-w-[200px] rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
          />
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveBaseline()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Save Baseline
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Saved Baselines List */}
        <div className="rounded-xl border border-border bg-card p-3 space-y-2">
          <div className="font-semibold text-foreground px-1">
            Saved Baselines ({baselines.length})
          </div>
          {baselines.length === 0 ? (
            <p className="px-1 text-muted-foreground">
              No baselines captured yet. Save one before editing durations or scope.
            </p>
          ) : (
            baselines.map((b) => (
              <div
                key={b.id}
                className={`flex items-center justify-between rounded-lg border p-2.5 ${
                  b.id === selectedId
                    ? "border-primary bg-primary/10"
                    : "border-border bg-background hover:bg-muted/40"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(b.id)}
                  className="text-left flex-1 min-w-0"
                >
                  <div className="font-semibold text-foreground truncate">{b.name}</div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    {formatDuration(b.project_duration_minutes, "days", dayMins)} •{" "}
                    {b.task_count} tasks • {formatShortDate(b.created_at)}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(b.id)}
                  aria-label="Delete baseline"
                  className="p-1 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Comparison Details */}
        <div className="lg:col-span-2 space-y-3">
          {comparison ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 tabular-nums flex-1">
                  <div>
                    <div className="text-[10px] text-muted-foreground">Baseline Finish</div>
                    <div className="font-semibold">{formatShortDate(comparison.baseline_finish)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground">Current Forecast</div>
                    <div className="font-semibold">{formatShortDate(comparison.current_finish)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground">Schedule Variance</div>
                    <div
                      className={`font-bold ${
                        comparison.schedule_variance_minutes > 0
                          ? "text-destructive"
                          : "text-success"
                      }`}
                    >
                      {comparison.schedule_variance_minutes >= 0 ? "+" : ""}
                      {formatDuration(comparison.schedule_variance_minutes, "days", dayMins)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground">Scope Delta</div>
                    <div className="font-semibold">
                      +{comparison.added_task_count} / -{comparison.removed_task_count} tasks
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onExportBaselineReport(comparison.baseline_id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 hover:bg-accent"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export Diff
                </button>
              </div>

              <div className="max-h-96 overflow-auto rounded-xl border border-border bg-card">
                <table className="w-full text-left border-collapse tabular-nums">
                  <thead className="sticky top-0 bg-muted text-[11px] font-semibold text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Code</th>
                      <th className="px-3 py-2">Activity</th>
                      <th className="px-3 py-2">Change</th>
                      <th className="px-3 py-2 text-right">Baseline Dur</th>
                      <th className="px-3 py-2 text-right">Current Dur</th>
                      <th className="px-3 py-2 text-right">Finish Variance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {comparison.task_diffs.map((td) => (
                      <tr key={td.task_id}>
                        <td className="px-3 py-1.5 font-mono font-semibold text-primary">
                          {td.activity_code}
                        </td>
                        <td className="px-3 py-1.5 font-medium text-foreground">{td.title}</td>
                        <td className="px-3 py-1.5">
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] capitalize">
                            {td.change_kind}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          {td.baseline_duration_minutes !== null
                            ? formatDuration(td.baseline_duration_minutes, "days", dayMins)
                            : "—"}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          {td.current_duration_minutes !== null
                            ? formatDuration(td.current_duration_minutes, "days", dayMins)
                            : "—"}
                        </td>
                        <td
                          className={`px-3 py-1.5 text-right font-semibold ${
                            (td.finish_variance_minutes ?? 0) > 0
                              ? "text-destructive"
                              : (td.finish_variance_minutes ?? 0) < 0
                                ? "text-success"
                                : "text-muted-foreground"
                          }`}
                        >
                          {td.finish_variance_minutes !== null
                            ? `${td.finish_variance_minutes >= 0 ? "+" : ""}${formatDuration(
                                td.finish_variance_minutes,
                                "days",
                                dayMins
                              )}`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-border bg-card/60 p-8 text-center text-muted-foreground">
              Select a historical baseline on the left to inspect added, removed, or delayed activities.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
