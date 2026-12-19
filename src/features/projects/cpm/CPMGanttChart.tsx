import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Download,
  Flame,
  Maximize2,
  Minus,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  compareScheduleBaseline,
  listScheduleBaselines,
  simulateScheduleChanges,
  type BaselineComparisonResult,
  type CPMProjectResult,
  type CPMTaskResult,
  type SimulationChange,
  type SimulationDiffResult,
  type UpdateTaskScheduleInput,
} from "../../../lib/desktop-api/cpm";
import { getErrorMessage } from "../../../lib/tauri-bridge";
import { formatDuration, formatShortDate } from "./utils/durationFormat";
import {
  classifyTaskVisual,
  formatPhaseLabel,
  getTaskCategoryColor,
} from "./utils/scheduleFormat";
import { CPMLegend } from "./components/CPMLegend";

type GanttScale = "hours" | "days" | "weeks" | "months" | "quarters";

interface CPMGanttChartProps {
  schedule: CPMProjectResult;
  onSelectTask: (taskId: string) => void;
  onApplyBarEdit: (input: UpdateTaskScheduleInput) => Promise<boolean>;
  onExportGanttPdf: () => void;
}

export const CPMGanttChart: React.FC<CPMGanttChartProps> = ({
  schedule,
  onSelectTask,
  onApplyBarEdit,
  onExportGanttPdf,
}) => {
  const [scale, setScale] = useState<GanttScale>("days");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [highlightCritical, setHighlightCritical] = useState(true);
  const [collapsedPhases, setCollapsedPhases] = useState<Set<string>>(new Set());
  const [baselineCmp, setBaselineCmp] = useState<BaselineComparisonResult | null>(null);
  const [leftWidth, setLeftWidth] = useState(390);
  const [zoomFactor, setZoomFactor] = useState(1);

  // Explicit confirmation preview before committing drag/resize bar changes
  const [proposedChange, setProposedChange] = useState<{
    task: CPMTaskResult;
    newDurationMinutes?: number;
    constraintDate?: string;
    diff: SimulationDiffResult | null;
    error: string | null;
    busy: boolean;
  } | null>(null);

  const [dragState, setDragState] = useState<{
    task: CPMTaskResult;
    mode: "resize";
    startX: number;
    currentDeltaPx: number;
  } | null>(null);

  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const dayMins = schedule.settings.working_minutes_per_day;

  useEffect(() => {
    void listScheduleBaselines(schedule.project_id)
      .then(async (list) => {
        if (list.length === 0) {
          setBaselineCmp(null);
          return;
        }
        const cmp = await compareScheduleBaseline(schedule.project_id, list[0].id);
        setBaselineCmp(cmp);
      })
      .catch(() => {});
  }, [schedule.project_id, schedule.schedule_version]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return schedule.tasks.filter((t) => {
      if (statusFilter !== "all" && t.status !== statusFilter) return false;
      if (q) {
        const hay = `${t.activity_code} ${t.title} ${t.phase}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [schedule.tasks, search, statusFilter]);

  const phaseCount = useMemo(
    () => new Set(filteredTasks.map((t) => t.phase)).size,
    [filteredTasks]
  );

  const groupedRows = useMemo(() => {
    const phases = Array.from(new Set(filteredTasks.map((t) => t.phase)));
    const rows: Array<
      | { kind: "phase"; phase: string; count: number }
      | { kind: "task"; task: CPMTaskResult }
    > = [];
    for (const ph of phases) {
      const children = filteredTasks.filter((t) => t.phase === ph);
      rows.push({ kind: "phase", phase: ph, count: children.length });
      if (!collapsedPhases.has(ph)) {
        for (const t of children) {
          rows.push({ kind: "task", task: t });
        }
      }
    }
    return rows;
  }, [filteredTasks, collapsedPhases]);

  const pxPerMinute = useMemo(() => {
    const base = (() => {
      switch (scale) {
        case "hours":
          return 0.65 * zoomFactor;
        case "days":
          return (40 / Math.max(1, dayMins)) * zoomFactor;
        case "weeks":
          return (14 / Math.max(1, dayMins)) * zoomFactor;
        case "months":
          return (5 / Math.max(1, dayMins)) * zoomFactor;
        case "quarters":
          return (2.2 / Math.max(1, dayMins)) * zoomFactor;
      }
    })();
    return Math.max(0.015, base);
  }, [scale, zoomFactor, dayMins]);

  const horizonMinutes = Math.max(
    schedule.project_duration_minutes,
    schedule.deadline_working_minutes ?? 0,
    dayMins * 10
  );
  const timelineWidth = Math.max(720, Math.round(horizonMinutes * pxPerMinute) + 120);

  const ticks = useMemo(() => {
    const stepMinutes =
      scale === "hours"
        ? 60
        : scale === "days"
          ? dayMins
          : scale === "weeks"
            ? dayMins * 5
            : scale === "months"
              ? dayMins * 20
              : dayMins * 60;
    const stepPx = stepMinutes * pxPerMinute;
    const arr: Array<{ minute: number; label: string; x: number; stepPx: number }> = [];
    for (let m = 0; m <= horizonMinutes; m += stepMinutes) {
      const unitVal = Math.round(m / stepMinutes);
      const prefix =
        scale === "hours"
          ? "H"
          : scale === "days"
            ? "D"
            : scale === "weeks"
              ? "W"
              : scale === "months"
                ? "M"
                : "Q";
      arr.push({
        minute: m,
        label: `${prefix}${unitVal}`,
        x: Math.round(m * pxPerMinute),
        stepPx,
      });
    }
    return arr;
  }, [scale, dayMins, horizonMinutes, pxPerMinute]);

  // Synchronize vertical scroll between frozen table & SVG timeline
  const handleSyncScroll = (source: "table" | "timeline") => {
    const t = tableScrollRef.current;
    const g = timelineScrollRef.current;
    if (!t || !g) return;
    if (source === "table") {
      g.scrollTop = t.scrollTop;
    } else {
      t.scrollTop = g.scrollTop;
    }
  };

  // Drag-resize mouse handlers on window while resizing a bar
  useEffect(() => {
    if (!dragState) return;
    const onMove = (e: MouseEvent) => {
      setDragState((prev) =>
        prev ? { ...prev, currentDeltaPx: e.clientX - prev.startX } : null
      );
    };
    const onUp = () => {
      const current = dragState;
      setDragState(null);
      if (!current || Math.abs(current.currentDeltaPx) < 4) return;
      const rawDeltaMinutes = Math.round(current.currentDeltaPx / pxPerMinute);
      const snappedDelta = Math.round(rawDeltaMinutes / 60) * 60;
      const nextDur = Math.max(0, current.task.effective_duration_minutes + snappedDelta);
      if (nextDur === current.task.effective_duration_minutes) return;

      const change: SimulationChange = {
        kind: "set_task_duration",
        task_id: current.task.task_id,
        duration_minutes: nextDur,
        duration_unit: current.task.duration_unit,
      };
      setProposedChange({
        task: current.task,
        newDurationMinutes: nextDur,
        diff: null,
        error: null,
        busy: true,
      });
      void simulateScheduleChanges({
        project_id: schedule.project_id,
        base_schedule_version: schedule.schedule_version,
        changes: [change],
      })
        .then((diff) => {
          setProposedChange((prev) => (prev ? { ...prev, diff, busy: false } : null));
        })
        .catch((err) => {
          setProposedChange((prev) =>
            prev
              ? {
                  ...prev,
                  error: getErrorMessage(err, "Validation failed for proposed duration change."),
                  busy: false,
                }
              : null
          );
        });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [dragState, pxPerMinute, schedule.project_id, schedule.schedule_version]);

  const baselineMap = useMemo(
    () => new Map((baselineCmp?.task_diffs ?? []).map((d) => [d.task_id, d])),
    [baselineCmp]
  );

  const rowHeight = 38;
  const totalCanvasHeight = Math.max(220, groupedRows.length * rowHeight);
  const taskRowY = useMemo(() => {
    const map = new Map<string, number>();
    groupedRows.forEach((row, idx) => {
      if (row.kind === "task") {
        map.set(row.task.task_id, idx * rowHeight + rowHeight / 2);
      }
    });
    return map;
  }, [groupedRows]);

  const taskLookup = useMemo(
    () => new Map(schedule.tasks.map((t) => [t.task_id, t])),
    [schedule.tasks]
  );

  const scrollToMinute = (m: number) => {
    if (!timelineScrollRef.current) return;
    timelineScrollRef.current.scrollTo({
      left: Math.max(0, m * pxPerMinute - 120),
      behavior: "smooth",
    });
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search activity..."
              className="w-48 rounded-lg border border-border bg-background pl-8 pr-2.5 py-1.5 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter Gantt activities by status"
            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
          >
            <option value="all">All statuses</option>
            <option value="todo">To Do</option>
            <option value="in_progress">In Progress</option>
            <option value="blocked">Blocked</option>
            <option value="completed">Completed</option>
          </select>

          <button
            type="button"
            onClick={() => setHighlightCritical((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
              highlightCritical
                ? "border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-300"
                : "border-border bg-background text-muted-foreground hover:text-foreground"
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            Critical Path
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-0.5">
            {(["hours", "days", "weeks", "months", "quarters"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScale(s)}
                className={`rounded-md px-2.5 py-1 capitalize text-[11px] transition-colors ${
                  scale === s
                    ? "bg-card text-primary font-semibold shadow-xs"
                    : "text-muted-foreground font-medium hover:text-foreground"
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <div className="h-5 w-px bg-border hidden sm:block" />

          <button
            type="button"
            onClick={() => scrollToMinute(0)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium text-foreground hover:bg-accent transition-colors"
          >
            <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
            Start
          </button>

          {schedule.deadline_working_minutes !== null && (
            <button
              type="button"
              onClick={() => scrollToMinute(schedule.deadline_working_minutes ?? 0)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium text-foreground hover:bg-accent transition-colors"
            >
              <Crosshair className="h-3.5 w-3.5 text-red-500" />
              Deadline
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              setZoomFactor((z) => (Math.abs(z - 1) > 0.05 ? 1 : 1.25))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium text-foreground hover:bg-accent transition-colors"
          >
            <Maximize2 className="h-3.5 w-3.5 text-muted-foreground" />
            Fit
          </button>

          <button
            type="button"
            onClick={onExportGanttPdf}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium text-foreground hover:bg-accent transition-colors"
          >
            <Download className="h-3.5 w-3.5 text-muted-foreground" />
            Gantt PDF
          </button>
        </div>
      </div>

      {/* Explicit Schedule Impact Confirmation Panel for Drag/Resize Bar Edits */}
      {proposedChange && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="font-semibold text-foreground">
              Preview Bar Change — [{proposedChange.task.activity_code}] {proposedChange.task.title}
            </div>
            {proposedChange.busy ? (
              <p className="text-muted-foreground">
                Simulating dependency ripple and deadline impact...
              </p>
            ) : proposedChange.error ? (
              <p className="text-red-600 dark:text-red-300 font-medium">{proposedChange.error}</p>
            ) : (
              proposedChange.diff && (
                <p className="text-muted-foreground tabular-nums">
                  Original:{" "}
                  {formatDuration(proposedChange.diff.original_duration_minutes, "days", dayMins)} (
                  {formatShortDate(proposedChange.diff.original_finish)}) -&gt; Proposed:{" "}
                  <strong className="text-foreground">
                    {formatDuration(
                      proposedChange.diff.simulated_duration_minutes,
                      "days",
                      dayMins
                    )}{" "}
                    ({formatShortDate(proposedChange.diff.simulated_finish)})
                  </strong>{" "}
                  • Delta:{" "}
                  <strong
                    className={
                      proposedChange.diff.duration_delta_minutes > 0
                        ? "text-red-600"
                        : "text-emerald-600"
                    }
                  >
                    {proposedChange.diff.duration_delta_minutes >= 0 ? "+" : ""}
                    {formatDuration(proposedChange.diff.duration_delta_minutes, "days", dayMins)}
                  </strong>
                </p>
              )
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setProposedChange(null)}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 font-medium hover:bg-accent"
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </button>
            <button
              type="button"
              disabled={proposedChange.busy || Boolean(proposedChange.error)}
              onClick={async () => {
                if (proposedChange.newDurationMinutes !== undefined) {
                  await onApplyBarEdit({
                    task_id: proposedChange.task.task_id,
                    planned_duration_minutes: proposedChange.newDurationMinutes,
                  });
                }
                setProposedChange(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              Apply Change
            </button>
          </div>
        </div>
      )}

      {/* Synchronized Split Gantt Workspace */}
      <div className="flex h-[510px] overflow-hidden rounded-xl border border-border bg-card shadow-xs">
        {/* Left Frozen Activity Columns */}
        <div
          style={{ width: leftWidth }}
          className="shrink-0 flex flex-col border-r border-border bg-card"
        >
          <div className="h-10 shrink-0 grid grid-cols-[54px_1fr_54px_54px] items-center bg-muted/40 px-3 text-[11px] font-semibold text-muted-foreground border-b border-border">
            <span>Code</span>
            <span>Activity</span>
            <span className="text-right">Dur</span>
            <span className="text-right">Float</span>
          </div>
          <div
            ref={tableScrollRef}
            onScroll={() => handleSyncScroll("table")}
            className="flex-1 overflow-y-auto overflow-x-hidden"
          >
            {groupedRows.map((row) =>
              row.kind === "phase" ? (
                <button
                  key={`ph_${row.phase}`}
                  type="button"
                  onClick={() =>
                    setCollapsedPhases((prev) => {
                      const next = new Set(prev);
                      if (next.has(row.phase)) next.delete(row.phase);
                      else next.add(row.phase);
                      return next;
                    })
                  }
                  style={{ height: rowHeight }}
                  className="flex w-full items-center gap-1.5 bg-muted/25 px-3 text-left font-semibold text-foreground border-b border-border/60 hover:bg-muted/45 transition-colors"
                >
                  {collapsedPhases.has(row.phase) ? (
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  )}
                  <span className="truncate">{formatPhaseLabel(row.phase)}</span>
                  <span className="ml-auto text-[11px] font-medium text-muted-foreground tabular-nums">
                    {row.count}
                  </span>
                </button>
              ) : (
                <div
                  key={row.task.task_id}
                  onClick={() => onSelectTask(row.task.task_id)}
                  style={{ height: rowHeight }}
                  className="grid grid-cols-[54px_1fr_54px_54px] items-center px-3 border-b border-border/50 hover:bg-muted/30 cursor-pointer tabular-nums transition-colors"
                >
                  <span className="font-mono text-[11px] font-bold text-primary truncate">
                    {row.task.activity_code}
                  </span>
                  <span className="truncate pr-2 font-medium text-foreground">
                    {row.task.title}
                  </span>
                  <span className="text-right text-muted-foreground">
                    {formatDuration(
                      row.task.effective_duration_minutes,
                      row.task.duration_unit,
                      dayMins
                    )}
                  </span>
                  <span
                    className={`text-right font-semibold ${
                      row.task.is_critical ? "text-red-500" : "text-muted-foreground"
                    }`}
                  >
                    {formatDuration(row.task.total_float, row.task.duration_unit, dayMins)}
                  </span>
                </div>
              )
            )}
          </div>
        </div>

        {/* Resizer Grip */}
        <div
          role="separator"
          aria-orientation="vertical"
          onMouseDown={(e) => {
            const startX = e.clientX;
            const startW = leftWidth;
            const move = (ev: MouseEvent) => {
              setLeftWidth(Math.max(250, Math.min(560, startW + (ev.clientX - startX))));
            };
            const up = () => {
              window.removeEventListener("mousemove", move);
              window.removeEventListener("mouseup", up);
            };
            window.addEventListener("mousemove", move);
            window.addEventListener("mouseup", up);
          }}
          className="w-1 cursor-col-resize bg-border/40 hover:bg-primary/60 transition-colors"
        />

        {/* Right Timeline Area */}
        <div
          ref={timelineScrollRef}
          onScroll={() => handleSyncScroll("timeline")}
          className="flex-1 overflow-auto relative bg-background"
        >
          {/* Sticky Timeline Header */}
          <div
            style={{ width: timelineWidth }}
            className="sticky top-0 z-20 h-10 bg-muted/40 border-b border-border relative tabular-nums backdrop-blur-xs"
          >
            {ticks.map((tk) => (
              <div
                key={tk.minute}
                style={{ left: tk.x, width: Math.max(24, tk.stepPx) }}
                className="absolute top-0 bottom-0 border-l border-border/50 px-1.5 flex items-center justify-center text-[11px] font-medium text-muted-foreground"
              >
                {tk.label}
              </div>
            ))}
          </div>

          {/* SVG Timeline Bars & Dependency Arrows */}
          <svg
            width={timelineWidth}
            height={totalCanvasHeight}
            className="block"
            role="img"
            aria-label="Interactive research Gantt timeline"
          >
            <defs>
              <marker
                id="gantt-arrow-default"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748B" />
              </marker>
              <marker
                id="gantt-arrow-critical"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#EF4444" />
              </marker>
            </defs>

            {/* Vertical grid lines */}
            {ticks.map((tk) => (
              <line
                key={`g_${tk.minute}`}
                x1={tk.x}
                y1={0}
                x2={tk.x}
                y2={totalCanvasHeight}
                stroke="var(--border)"
                strokeOpacity={0.45}
              />
            ))}

            {/* Target Deadline Line */}
            {schedule.deadline_working_minutes !== null &&
              schedule.deadline_working_minutes >= 0 && (
                <g>
                  <line
                    x1={schedule.deadline_working_minutes * pxPerMinute}
                    y1={0}
                    x2={schedule.deadline_working_minutes * pxPerMinute}
                    y2={totalCanvasHeight}
                    stroke="#EF4444"
                    strokeWidth={1.6}
                    strokeDasharray="5 4"
                  />
                </g>
              )}

            {/* Row Bands & Task Bars */}
            {groupedRows.map((row, idx) => {
              const y = idx * rowHeight;
              if (row.kind === "phase") {
                return (
                  <rect
                    key={`gb_ph_${row.phase}`}
                    x={0}
                    y={y}
                    width={timelineWidth}
                    height={rowHeight}
                    fill="var(--muted)"
                    fillOpacity={0.22}
                  />
                );
              }
              const t = row.task;
              const x = t.earliest_start * pxPerMinute;
              const baseW = t.effective_duration_minutes * pxPerMinute;
              const dragAdj =
                dragState !== null && dragState.task.task_id === t.task_id
                  ? dragState.currentDeltaPx
                  : 0;
              const w = t.is_milestone ? 0 : Math.max(10, baseW + dragAdj);
              const color = getTaskCategoryColor(classifyTaskVisual(t));
              const bDiff = baselineMap.get(t.task_id);
              const barY = y + 8;
              const barH = 22;

              return (
                <g key={`gb_${t.task_id}`}>
                  <line
                    x1={0}
                    y1={y + rowHeight}
                    x2={timelineWidth}
                    y2={y + rowHeight}
                    stroke="var(--border)"
                    strokeOpacity={0.35}
                  />

                  {/* Subtle Total Float extension whisker */}
                  {!t.is_critical && t.total_float > 0 && !t.is_milestone && (
                    <line
                      x1={x + w}
                      y1={y + rowHeight / 2}
                      x2={x + w + t.total_float * pxPerMinute}
                      y2={y + rowHeight / 2}
                      stroke="#94A3B8"
                      strokeWidth={1.35}
                      strokeDasharray="3 3"
                    />
                  )}

                  {/* Baseline Bar Comparison (anchored to baseline ES via finish_variance_minutes) */}
                  {bDiff?.baseline_duration_minutes !== null &&
                    bDiff?.baseline_duration_minutes !== undefined &&
                    (() => {
                      const baselineEf =
                        bDiff.finish_variance_minutes !== null &&
                        bDiff.finish_variance_minutes !== undefined
                          ? t.earliest_finish - bDiff.finish_variance_minutes
                          : t.earliest_finish;
                      const baselineEs = Math.max(
                        0,
                        baselineEf - bDiff.baseline_duration_minutes
                      );
                      return (
                        <rect
                          x={baselineEs * pxPerMinute}
                          y={y + rowHeight - 6}
                          width={Math.max(4, bDiff.baseline_duration_minutes * pxPerMinute)}
                          height={3}
                          rx={1.5}
                          fill="#64748B"
                          fillOpacity={0.45}
                        />
                      );
                    })()}

                  {t.is_milestone ? (
                    <>
                      <polygon
                        points={`${x},${y + 8} ${x + 9},${y + 19} ${x},${y + 30} ${x - 9},${
                          y + 19
                        }`}
                        fill={color}
                        className="cursor-pointer"
                        onClick={() => onSelectTask(t.task_id)}
                      />
                      <text
                        x={x + 13}
                        y={y + 23}
                        fontSize="10"
                        fontWeight={600}
                        fill="currentColor"
                        opacity={0.75}
                        pointerEvents="none"
                      >
                        {t.activity_code}
                      </text>
                    </>
                  ) : (
                    <>
                      <rect
                        x={x}
                        y={barY}
                        width={w}
                        height={barH}
                        rx={6}
                        fill={color}
                        fillOpacity={highlightCritical && !t.is_critical ? 0.82 : 0.96}
                        className="cursor-pointer transition-opacity duration-150"
                        onClick={() => onSelectTask(t.task_id)}
                      />
                      {/* Progress Fill Overlay */}
                      {t.progress_percent > 0 && (
                        <rect
                          x={x}
                          y={barY}
                          width={(w * Math.min(100, t.progress_percent)) / 100}
                          height={barH}
                          rx={6}
                          fill="#ffffff"
                          fillOpacity={0.22}
                          pointerEvents="none"
                        />
                      )}
                      {/* Right-Edge Resize Handle */}
                      <rect
                        x={x + w - 6}
                        y={barY + 3}
                        width={5}
                        height={barH - 6}
                        rx={2}
                        fill="#ffffff"
                        fillOpacity={0.4}
                        className="cursor-ew-resize"
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          setDragState({
                            task: t,
                            mode: "resize",
                            startX: e.clientX,
                            currentDeltaPx: 0,
                          });
                        }}
                      />
                      {/* Activity Code pill directly inside left end of bar */}
                      <text
                        x={w >= 26 ? x + 8 : x + w + 6}
                        y={barY + 14.5}
                        fontSize="11"
                        fontWeight={700}
                        fill={w >= 26 ? "#FFFFFF" : "currentColor"}
                        opacity={w >= 26 ? 0.98 : 0.8}
                        pointerEvents="none"
                      >
                        {t.activity_code}
                      </text>
                    </>
                  )}
                </g>
              );
            })}

            {/* Dependency Connector Waterfall Arrows (drawn cleanly above grid & bars) */}
            {schedule.edges.map((edge) => {
              const sy = taskRowY.get(edge.from_task_id);
              const ty = taskRowY.get(edge.to_task_id);
              const fromT = taskLookup.get(edge.from_task_id);
              const toT = taskLookup.get(edge.to_task_id);
              if (sy === undefined || ty === undefined || !fromT || !toT) return null;

              const x1 = fromT.earliest_finish * pxPerMinute;
              const x2 = toT.earliest_start * pxPerMinute;
              const toWidth = Math.max(10, toT.effective_duration_minutes * pxPerMinute);
              const crit = highlightCritical && edge.is_critical;
              const barHalf = 11;

              // Prefer crisp top/bottom drop into target bar when horizontal anchor falls above/below target bar,
              // matching clean waterfall routing (horizontal exit -> vertical drop -> target top/left).
              const targetTop = ty > sy ? ty - barHalf - 2 : ty + barHalf + 2;
              const dropX = x1 + 6;
              let d: string;
              if (dropX >= x2 + 2 && dropX <= x2 + Math.max(14, toWidth - 6)) {
                d = `M ${x1} ${sy} L ${dropX} ${sy} L ${dropX} ${targetTop}`;
              } else {
                const elbowX = x1 + 8;
                d = `M ${x1} ${sy} L ${elbowX} ${sy} L ${elbowX} ${ty} L ${Math.max(
                  elbowX,
                  x2 - 2
                )} ${ty}`;
              }

              return (
                <path
                  key={`ge_${edge.id}`}
                  d={d}
                  fill="none"
                  stroke={crit ? "#EF4444" : "#64748B"}
                  strokeWidth={crit ? 1.6 : 1.15}
                  strokeOpacity={crit ? 0.9 : 0.65}
                  markerEnd={crit ? "url(#gantt-arrow-critical)" : "url(#gantt-arrow-default)"}
                />
              );
            })}
          </svg>
        </div>
      </div>

      {/* Bottom Legend + Summary Metrics + Zoom Strip */}
      <CPMLegend
        compact
        rightSlot={
          <div className="flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums">
            <span>
              {filteredTasks.length} {filteredTasks.length === 1 ? "activity" : "activities"} •{" "}
              {phaseCount} {phaseCount === 1 ? "phase" : "phases"}
            </span>
            <div className="inline-flex items-center rounded-lg border border-border bg-background overflow-hidden">
              <button
                type="button"
                aria-label="Zoom out Gantt timeline"
                onClick={() => setZoomFactor((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                className="px-2 py-1 hover:bg-accent text-foreground"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setZoomFactor(1)}
                className="px-2 py-1 font-medium text-foreground border-x border-border hover:bg-accent"
              >
                {Math.round(zoomFactor * 100)}%
              </button>
              <button
                type="button"
                aria-label="Zoom in Gantt timeline"
                onClick={() => setZoomFactor((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                className="px-2 py-1 hover:bg-accent text-foreground"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>
        }
      />
    </div>
  );
};
