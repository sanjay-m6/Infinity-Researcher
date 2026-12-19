import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Copy,
  Flame,
  GitBranch,
  Layers,
  Network,
  BarChart2,
} from "lucide-react";
import type { CPMCriticalPath, CPMProjectResult } from "../../../lib/desktop-api/cpm";
import { formatDuration } from "./utils/durationFormat";
import { formatPhaseLabel } from "./utils/scheduleFormat";

interface CPMCriticalPathsProps {
  schedule: CPMProjectResult;
  onNavigateToNetworkPath: (pathId: string) => void;
  onNavigateToGantt: () => void;
  onSelectTask: (taskId: string) => void;
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void;
}

export const CPMCriticalPaths: React.FC<CPMCriticalPathsProps> = ({
  schedule,
  onNavigateToNetworkPath,
  onNavigateToGantt,
  onSelectTask,
  onToast,
}) => {
  const [selectedPathId, setSelectedPathId] = useState<string>(
    schedule.critical_paths[0]?.id ?? ""
  );
  const [comparePathId, setComparePathId] = useState<string>("");

  const dayMins = schedule.settings.working_minutes_per_day;
  const taskMap = useMemo(
    () => new Map(schedule.tasks.map((t) => [t.task_id, t])),
    [schedule.tasks]
  );

  const selectedPath: CPMCriticalPath | null =
    schedule.critical_paths.find((p) => p.id === selectedPathId) ??
    schedule.critical_paths[0] ??
    null;
  const comparePath: CPMCriticalPath | null =
    schedule.critical_paths.find((p) => p.id === comparePathId) ?? null;

  const sharedSet = useMemo(
    () => new Set(schedule.shared_critical_task_ids),
    [schedule.shared_critical_task_ids]
  );

  const copySummary = async (path: CPMCriticalPath) => {
    const summary = `${path.name} (${formatDuration(
      path.duration_minutes,
      "days",
      dayMins
    )}): ${path.activity_codes.join(" -> ")}`;
    await navigator.clipboard.writeText(summary).catch(() => {});
    onToast?.("Copied critical path summary to clipboard.", "info");
  };

  if (schedule.critical_paths.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
        No critical paths available yet. Add activities with valid durations to compute paths.
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      {schedule.total_critical_path_count > 1 && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-1">
          <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {schedule.total_critical_path_count} Parallel Critical Paths Detected
              {schedule.paths_truncated
                ? ` (displaying bounded first ${schedule.critical_paths.length})`
                : ""}
            </span>
          </div>
          <p className="text-amber-700/90 dark:text-amber-300/90">
            Reducing a single activity that belongs to only one critical path will not shorten
            the overall project duration unless equal-length parallel critical paths are also
            compressed (or you target a shared critical activity highlighted below).
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Path List */}
        <div className="rounded-xl border border-border bg-card p-3 space-y-2 max-h-[540px] overflow-y-auto">
          <div className="font-semibold text-foreground flex items-center gap-1.5 px-1">
            <GitBranch className="h-4 w-4 text-red-500" />
            Calculated Critical Paths
          </div>
          {schedule.critical_paths.map((p) => {
            const active = selectedPath?.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPathId(p.id)}
                className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
                  active
                    ? "border-red-500/60 bg-red-500/10 text-foreground"
                    : "border-border bg-background hover:bg-muted/50"
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>{p.name}</span>
                  <span className="text-red-600 dark:text-red-400 tabular-nums">
                    {formatDuration(p.duration_minutes, "days", dayMins)}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground truncate">
                  {p.activity_codes.join(" -> ")}
                </div>
                <div className="mt-1 text-[10px] text-muted-foreground">
                  {p.task_ids.length} activities • {p.phases.map(formatPhaseLabel).join(", ")}
                </div>
              </button>
            );
          })}
        </div>

        {/* Path Detail Inspector + Side-by-Side Comparison */}
        {selectedPath && (
          <div className="lg:col-span-2 space-y-4">
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                    <Flame className="h-4 w-4 text-red-500" />
                    {selectedPath.name} —{" "}
                    {formatDuration(selectedPath.duration_minutes, "days", dayMins, false)}
                  </h3>
                  <div className="mt-0.5 text-[11px] text-muted-foreground font-mono">
                    {selectedPath.activity_codes.join(" -> ")}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onNavigateToNetworkPath(selectedPath.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    <Network className="h-3.5 w-3.5" />
                    Isolate in Network
                  </button>
                  <button
                    type="button"
                    onClick={onNavigateToGantt}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 hover:bg-accent"
                  >
                    <BarChart2 className="h-3.5 w-3.5" />
                    Gantt
                  </button>
                  <button
                    type="button"
                    onClick={() => void copySummary(selectedPath)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 hover:bg-accent"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </button>
                </div>
              </div>

              {/* Tasks on Path with Mathematical Justification */}
              <div className="space-y-2 pt-1">
                {selectedPath.task_ids.map((tid, idx) => {
                  const t = taskMap.get(tid);
                  if (!t) return null;
                  const isShared = sharedSet.has(tid);
                  return (
                    <div
                      key={tid}
                      onClick={() => onSelectTask(tid)}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 hover:border-primary/40 cursor-pointer"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono text-muted-foreground">
                            #{idx + 1}
                          </span>
                          <span className="rounded bg-red-500/12 px-1.5 py-0.5 font-mono font-bold text-red-600 dark:text-red-300">
                            {t.activity_code}
                          </span>
                          <span className="font-semibold text-foreground truncate">{t.title}</span>
                          {isShared && (
                            <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                              <Layers className="h-3 w-3" />
                              Shared Bottleneck
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {t.explanation_es} | Total Float = 0 (ES = LS ={" "}
                          {formatDuration(t.earliest_start, t.duration_unit, dayMins)})
                        </div>
                      </div>
                      <span className="font-mono font-semibold text-foreground tabular-nums">
                        {formatDuration(
                          t.effective_duration_minutes,
                          t.duration_unit,
                          dayMins
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {schedule.critical_paths.length > 1 && (
              <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground">Compare Against Another Path</span>
                  <select
                    value={comparePathId}
                    onChange={(e) => setComparePathId(e.target.value)}
                    className="rounded-lg border border-border bg-background px-2.5 py-1 text-foreground"
                  >
                    <option value="">Select comparison path...</option>
                    {schedule.critical_paths
                      .filter((p) => p.id !== selectedPath.id)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.activity_codes.join(" -> ")})
                        </option>
                      ))}
                  </select>
                </div>
                {comparePath && (
                  <div className="rounded-lg border border-border bg-muted/35 p-3 space-y-1 text-xs">
                    <div>
                      <strong className="text-foreground">Shared Tasks:</strong>{" "}
                      {selectedPath.activity_codes
                        .filter((c) => comparePath.activity_codes.includes(c))
                        .join(", ") || "None (disjoint chains)"}
                    </div>
                    <div>
                      <strong className="text-foreground">
                        Unique to {selectedPath.name}:
                      </strong>{" "}
                      {selectedPath.activity_codes
                        .filter((c) => !comparePath.activity_codes.includes(c))
                        .join(", ") || "None"}
                    </div>
                    <div>
                      <strong className="text-foreground">
                        Unique to {comparePath.name}:
                      </strong>{" "}
                      {comparePath.activity_codes
                        .filter((c) => !selectedPath.activity_codes.includes(c))
                        .join(", ") || "None"}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
