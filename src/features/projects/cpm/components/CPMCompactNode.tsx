import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { CPMTaskResult } from "../../../../lib/desktop-api/cpm";
import { formatDuration } from "../utils/durationFormat";
import { classifyTaskVisual } from "../utils/scheduleFormat";

interface CompactData {
  task: CPMTaskResult;
  workingMinutesPerDay: number;
  dimmed?: boolean;
  impacted?: boolean;
  playbackActive?: boolean;
  direction: "RIGHT" | "DOWN";
}

export const CPMCompactNode: React.FC<NodeProps> = React.memo(({ data, selected }) => {
  const { task, workingMinutesPerDay, dimmed, impacted, playbackActive, direction } =
    data as unknown as CompactData;
  const cat = classifyTaskVisual(task);
  const targetPos = direction === "DOWN" ? Position.Top : Position.Left;
  const sourcePos = direction === "DOWN" ? Position.Bottom : Position.Right;
  const border =
    cat === "critical"
      ? "border-destructive/40 border-2"
      : cat === "near_critical"
        ? "border-warning/40 border-2"
        : cat === "completed"
          ? "border-success/40"
          : "border-info/60 border-2";

  return (
    <div
      className={`w-[180px] rounded-xl border bg-card px-2.5 py-2 text-xs shadow-xs select-none transition-colors duration-150 ${border} ${
        selected || playbackActive
          ? "ring-4 ring-primary/25 shadow-md"
          : impacted
            ? "ring-2 ring-info/30"
            : ""
      } ${dimmed ? "opacity-25" : ""}`}
    >
      <Handle type="target" position={targetPos} className="!h-2 !w-2 !bg-primary" />
      <div className="flex items-center justify-between gap-1.5">
        <span className="font-mono font-bold text-primary text-[11px]">
          {task.activity_code}
        </span>
        <span className="text-[10px] font-semibold tabular-nums text-muted-foreground">
          {formatDuration(task.effective_duration_minutes, task.duration_unit, workingMinutesPerDay)}{" "}
          • TF {formatDuration(task.total_float, task.duration_unit, workingMinutesPerDay)}
        </span>
      </div>
      <div className="mt-1 truncate font-semibold text-foreground">{task.title}</div>
      <Handle type="source" position={sourcePos} className="!h-2 !w-2 !bg-primary" />
    </div>
  );
});

CPMCompactNode.displayName = "CPMCompactNode";
