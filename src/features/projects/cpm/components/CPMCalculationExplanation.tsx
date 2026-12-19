import React from "react";
import { Calculator } from "lucide-react";
import type { CPMTaskResult } from "../../../../lib/desktop-api/cpm";
import { formatDuration } from "../utils/durationFormat";

interface CPMCalculationExplanationProps {
  task: CPMTaskResult;
  workingMinutesPerDay: number;
}

export const CPMCalculationExplanation: React.FC<CPMCalculationExplanationProps> = ({
  task,
  workingMinutesPerDay,
}) => {
  const unit = task.duration_unit;
  return (
    <div className="rounded-xl border border-border bg-muted/40 p-4 space-y-3 text-xs">
      <div className="flex items-center gap-2 font-semibold text-foreground">
        <Calculator className="h-4 w-4 text-primary" />
        <span>
          Calculation Walkthrough — [{task.activity_code}] {task.title}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 tabular-nums">
        <div className="rounded-lg border border-border bg-card p-2.5 space-y-1">
          <div className="font-semibold text-foreground">
            Earliest Start (ES) = {formatDuration(task.earliest_start, unit, workingMinutesPerDay)}
          </div>
          <p className="text-muted-foreground leading-relaxed">{task.explanation_es}</p>
        </div>
        <div className="rounded-lg border border-border bg-card p-2.5 space-y-1">
          <div className="font-semibold text-foreground">
            Earliest Finish (EF) = {formatDuration(task.earliest_finish, unit, workingMinutesPerDay)}
          </div>
          <p className="text-muted-foreground leading-relaxed">{task.explanation_ef}</p>
        </div>
        <div className="rounded-lg border border-border bg-card p-2.5 space-y-1">
          <div className="font-semibold text-foreground">
            Latest Start (LS) = {formatDuration(task.latest_start, unit, workingMinutesPerDay)}
          </div>
          <p className="text-muted-foreground leading-relaxed">{task.explanation_ls}</p>
        </div>
        <div className="rounded-lg border border-border bg-card p-2.5 space-y-1">
          <div className="font-semibold text-foreground">
            Latest Finish (LF) = {formatDuration(task.latest_finish, unit, workingMinutesPerDay)}
          </div>
          <p className="text-muted-foreground leading-relaxed">{task.explanation_lf}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 border-t border-border pt-2.5 text-[11px] tabular-nums">
        <span>
          <strong className="text-foreground">Total Float:</strong> TF = LS - ES ={" "}
          {formatDuration(task.total_float, unit, workingMinutesPerDay)}
        </span>
        <span>
          <strong className="text-foreground">Free Float:</strong> FF ={" "}
          {formatDuration(task.free_float, unit, workingMinutesPerDay)}
        </span>
        {task.deadline_constrained_float !== null && (
          <span>
            <strong className="text-foreground">Deadline Float:</strong>{" "}
            {formatDuration(task.deadline_constrained_float, unit, workingMinutesPerDay)}
          </span>
        )}
      </div>
    </div>
  );
};
