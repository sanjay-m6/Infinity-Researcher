import React, { useState } from "react";
import { AlertCircle, AlertTriangle, ChevronDown, ChevronRight, Info, Sparkles, Wrench } from "lucide-react";
import type { CPMProjectResult } from "../../../../lib/desktop-api/cpm";

interface CPMWarningsProps {
  schedule: CPMProjectResult;
  onOpenDurationConverter: () => void;
  onEditTask: (taskId: string) => void;
  onOpenSettings: () => void;
}

export const CPMWarnings: React.FC<CPMWarningsProps> = ({
  schedule,
  onOpenDurationConverter,
  onEditTask,
  onOpenSettings,
}) => {
  const [expanded, setExpanded] = useState(true);

  if (schedule.warnings.length === 0 && schedule.legacy_tasks_needing_review.length === 0) {
    return null;
  }

  return (
    <div className="rounded-xl border border-border bg-card p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-2 text-xs font-semibold text-foreground hover:text-primary"
        >
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          <span>
            Schedule Diagnostics ({schedule.warnings.length} notices
            {schedule.legacy_tasks_needing_review.length > 0
              ? ` • ${schedule.legacy_tasks_needing_review.length} legacy durations needing review`
              : ""}
            )
          </span>
        </button>

        {schedule.legacy_tasks_needing_review.length > 0 && (
          <button
            type="button"
            onClick={onOpenDurationConverter}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 border border-amber-500/35 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 transition-colors"
          >
            <Wrench className="h-3.5 w-3.5" />
            Review & Convert Estimated Hours ({schedule.legacy_tasks_needing_review.length})
          </button>
        )}
      </div>

      {expanded && (
        <div className="space-y-2 pt-1">
          {schedule.warnings.map((w, idx) => {
            const isCrit = w.severity === "critical";
            const isWarn = w.severity === "warning";
            return (
              <div
                key={`${w.code}_${idx}`}
                className={`flex flex-wrap items-start justify-between gap-3 rounded-lg border px-3 py-2 text-xs ${
                  isCrit
                    ? "border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300"
                    : isWarn
                      ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-blue-500/25 bg-blue-500/8 text-blue-700 dark:text-blue-300"
                }`}
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  {isCrit ? (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : isWarn ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold">{w.title}</div>
                    <p className="mt-0.5 opacity-90">{w.message}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {w.code === "MISSING_DURATION" && (
                    <button
                      type="button"
                      onClick={onOpenDurationConverter}
                      className="rounded-md bg-background/80 px-2 py-1 font-medium hover:bg-background border border-current/20"
                    >
                      Fix Durations
                    </button>
                  )}
                  {w.task_ids.length === 1 && (
                    <button
                      type="button"
                      onClick={() => onEditTask(w.task_ids[0])}
                      className="rounded-md bg-background/80 px-2 py-1 font-medium hover:bg-background border border-current/20"
                    >
                      Edit Task
                    </button>
                  )}
                  {(w.code === "DEADLINE_EXCEEDED" || w.code === "INVALID_CALENDAR") && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1 rounded-md bg-background/80 px-2 py-1 font-medium hover:bg-background border border-current/20"
                    >
                      <Sparkles className="h-3 w-3" />
                      Calendar / Target
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
