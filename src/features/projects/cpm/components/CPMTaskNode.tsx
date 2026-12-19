import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Diamond,
  Flame,
  Lock,
  MinusCircle,
} from "lucide-react";
import type { CPMTaskResult } from "../../../../lib/desktop-api/cpm";
import { formatDuration } from "../utils/durationFormat";
import { classifyTaskVisual, formatPhaseLabel } from "../utils/scheduleFormat";

interface CpmTaskNodeData {
  task: CPMTaskResult;
  workingMinutesPerDay: number;
  dimmed?: boolean;
  impacted?: boolean;
  playbackActive?: boolean;
  zoomDetail?: boolean;
  direction: "RIGHT" | "DOWN";
}

const BORDER_MAP = {
  completed: "border-success/80 border-2",
  milestone: "border-primary/85 border-2",
  critical: "border-destructive/90 border-2",
  near_critical: "border-warning/90 border-2",
  blocked: "border-warning/90 border-2",
  normal: "border-info/75 border-2",
  inactive: "border-border border-dashed border opacity-70",
} as const;

const FOOTER_TONE = {
  completed: "bg-success/10 text-success border-success/20",
  milestone: "bg-primary/10 text-primary border-primary/20",
  critical: "bg-destructive/10 text-destructive border-destructive/20",
  near_critical: "bg-warning/10 text-warning border-warning/20",
  blocked: "bg-warning/10 text-warning border-warning/20",
  normal: "bg-info/10 text-info border-info/20",
  inactive: "bg-muted text-muted-foreground border-border",
} as const;

const CODE_TONE = {
  completed: "text-success",
  milestone: "text-primary",
  critical: "text-destructive",
  near_critical: "text-warning",
  blocked: "text-warning",
  normal: "text-info",
  inactive: "text-muted-foreground",
} as const;

export const CPMTaskNode: React.FC<NodeProps> = React.memo(({ data, selected }) => {
  const {
    task,
    workingMinutesPerDay,
    dimmed,
    impacted,
    playbackActive,
    zoomDetail,
    direction,
  } = data as unknown as CpmTaskNodeData;
  const cat = classifyTaskVisual(task);
  const targetPos = direction === "DOWN" ? Position.Top : Position.Left;
  const sourcePos = direction === "DOWN" ? Position.Bottom : Position.Right;
  const u = task.duration_unit;

  const es = formatDuration(task.earliest_start, u, workingMinutesPerDay, true);
  const dur = formatDuration(task.effective_duration_minutes, u, workingMinutesPerDay, true);
  const ef = formatDuration(task.earliest_finish, u, workingMinutesPerDay, true);
  const ls = formatDuration(task.latest_start, u, workingMinutesPerDay, true);
  const tf = formatDuration(task.total_float, u, workingMinutesPerDay, true);
  const lf = formatDuration(task.latest_finish, u, workingMinutesPerDay, true);

  return (
    <div
      title={`${task.activity_code}: ${task.title} | ES=${es}, EF=${ef}, LS=${ls}, LF=${lf}, TF=${tf}, FF=${formatDuration(task.free_float, u, workingMinutesPerDay, true)}`}
      className={`w-[228px] rounded-2xl bg-card text-foreground shadow-sm transition-colors duration-150 select-none overflow-hidden ${
        BORDER_MAP[cat]
      } ${
        selected || playbackActive
          ? "ring-4 ring-primary/25 shadow-lg scale-[1.02]"
          : impacted
            ? "ring-4 ring-info/20 shadow-md"
            : "hover:shadow-md"
      } ${dimmed ? "opacity-25" : ""}`}
    >
      <Handle
        type="target"
        position={targetPos}
        className="!h-2.5 !w-2.5 !bg-primary !border-2 !border-background"
      />

      {/* Top Metadata Header: Code | Phase | Duration + Status Icon */}
      <div className="px-3 pt-2.5 pb-1 flex items-center justify-between gap-1.5 text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`font-mono font-bold shrink-0 ${CODE_TONE[cat]}`}>
            {task.activity_code}
          </span>
          <span className="text-border">|</span>
          <span className="text-muted-foreground truncate">
            {formatPhaseLabel(task.phase)}
          </span>
          <span className="text-border">|</span>
          <span className="font-semibold text-foreground shrink-0 tabular-nums">
            {task.has_missing_duration ? "?d" : dur}
          </span>
        </div>

        <span className="inline-flex items-center gap-1 shrink-0">
          {task.is_completed && (
            <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-label="Completed" />
          )}
          {task.is_critical && !task.is_completed && (
            <Flame className="h-3.5 w-3.5 text-destructive" aria-label="Critical path activity" />
          )}
          {task.is_near_critical && !task.is_completed && (
            <AlertTriangle className="h-3.5 w-3.5 text-warning" aria-label="Near critical" />
          )}
          {task.is_blocked && (
            <Lock className="h-3.5 w-3.5 text-warning" aria-label="Blocked" />
          )}
          {task.is_milestone && (
            <Diamond className="h-3.5 w-3.5 text-primary" aria-label="Milestone" />
          )}
          {(!task.include_in_cpm || task.is_cancelled) && (
            <MinusCircle className="h-3.5 w-3.5 text-muted-foreground" aria-label="Excluded" />
          )}
          {task.has_missing_duration && (
            <AlertTriangle
              className="h-3.5 w-3.5 text-warning"
              aria-label="Missing duration"
            />
          )}
        </span>
      </div>

      {/* Middle: Spacious Activity Title */}
      <div className="px-3 py-1.5 min-h-[42px] flex flex-col justify-center">
        <div className="text-[13px] font-bold leading-snug text-foreground line-clamp-2">
          {task.title}
        </div>
        {(zoomDetail || selected) && (
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-muted-foreground tabular-nums">
            <span>
              ES {es} • EF {ef}
            </span>
            <span>
              LS {ls} • LF {lf}
            </span>
          </div>
        )}
      </div>

      {/* Bottom Float / Status Banner */}
      <div
        className={`flex items-center justify-between px-3 py-1.5 border-t text-[11px] font-semibold tabular-nums ${FOOTER_TONE[cat]}`}
      >
        <span className="mx-auto">
          {task.is_completed ? "Completed" : `Float: ${tf}`}
        </span>
        {task.linked_papers_count > 0 && (
          <span className="inline-flex items-center gap-0.5 text-[10px] opacity-85">
            <BookOpen className="h-3 w-3" />
            {task.reviewed_papers_count}/{task.linked_papers_count}
          </span>
        )}
      </div>

      <Handle
        type="source"
        position={sourcePos}
        className="!h-2.5 !w-2.5 !bg-primary !border-2 !border-background"
      />
    </div>
  );
});

CPMTaskNode.displayName = "CPMTaskNode";
