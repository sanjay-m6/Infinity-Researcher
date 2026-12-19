import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Filter,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import type {
  CPMProjectResult,
  CPMTaskResult,
  UpdateTaskScheduleInput,
} from "../../../lib/desktop-api/cpm";
import type { CpmTableFilter } from "./hooks/useCPMCalculation";
import { useCPMCalculation } from "./hooks/useCPMCalculation";
import {
  convertMinutesToUnit,
  formatAxisOffset,
  formatShortDate,
  parseDurationToMinutes,
  type CpmDisplayScale,
} from "./utils/durationFormat";
import { formatDepShort, formatPhaseLabel } from "./utils/scheduleFormat";
import { CPMCalculationExplanation } from "./components/CPMCalculationExplanation";

interface CPMCalculationTableProps {
  schedule: CPMProjectResult;
  activeFilter: CpmTableFilter;
  onChangeFilter: (f: CpmTableFilter) => void;
  onInlineUpdateTask: (input: UpdateTaskScheduleInput) => Promise<boolean>;
  onSelectTask: (taskId: string) => void;
  onExportCsv: () => void;
  onExportXlsx: () => void;
}

type SortKey =
  | "activity_code"
  | "title"
  | "effective_duration_minutes"
  | "earliest_start"
  | "earliest_finish"
  | "latest_start"
  | "latest_finish"
  | "total_float"
  | "free_float";

export const CPMCalculationTable: React.FC<CPMCalculationTableProps> = ({
  schedule,
  activeFilter,
  onChangeFilter,
  onInlineUpdateTask,
  onSelectTask,
  onExportCsv,
  onExportXlsx,
}) => {
  const [search, setSearch] = useState("");
  const [scale, setScale] = useState<CpmDisplayScale>("days");
  const [sortKey, setSortKey] = useState<SortKey>("earliest_start");
  const [sortAsc, setSortAsc] = useState(true);
  const [explainedTaskId, setExplainedTaskId] = useState<string | null>(null);
  const [focusedRowIdx, setFocusedRowIdx] = useState<number>(0);
  const [editingCellId, setEditingCellId] = useState<string | null>(null);
  const [editingVal, setEditingVal] = useState("");
  const [showDatesCols, setShowDatesCols] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);

  const dayMins = schedule.settings.working_minutes_per_day;
  const codeMap = useMemo(
    () => new Map(schedule.tasks.map((t) => [t.task_id, t.activity_code])),
    [schedule.tasks]
  );

  const calc = useCPMCalculation(schedule, activeFilter, search);

  const sortedTasks = useMemo(() => {
    const arr = [...calc.tasks];
    arr.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === "number" && typeof bv === "number") {
        return sortAsc ? av - bv : bv - av;
      }
      return sortAsc
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });
    return arr;
  }, [calc.tasks, sortKey, sortAsc]);

  // Simple row windowing for >250 rows so large schedules (1000-5000 nodes) stay crisp
  const ROW_H = 38;
  const useVirtual = sortedTasks.length > 120;
  const startIdx = useVirtual ? Math.max(0, Math.floor(scrollTop / ROW_H) - 10) : 0;
  const visibleSlice = useVirtual
    ? sortedTasks.slice(startIdx, startIdx + 45)
    : sortedTasks;
  const topPad = useVirtual ? startIdx * ROW_H : 0;
  const bottomPad = useVirtual
    ? Math.max(0, (sortedTasks.length - (startIdx + visibleSlice.length)) * ROW_H)
    : 0;

  const explainedTask = useMemo(
    () => schedule.tasks.find((t) => t.task_id === explainedTaskId) ?? null,
    [schedule.tasks, explainedTaskId]
  );

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(k);
      setSortAsc(true);
    }
  };

  const renderSortIcon = (k: SortKey) => {
    if (sortKey !== k) return null;
    return sortAsc ? (
      <ArrowUp className="inline h-3 w-3 ml-0.5" />
    ) : (
      <ArrowDown className="inline h-3 w-3 ml-0.5" />
    );
  };

  const commitInlineDuration = async (task: CPMTaskResult) => {
    setEditingCellId(null);
    const num = Number(editingVal);
    if (Number.isNaN(num) || num < 0) return;
    const mins = parseDurationToMinutes(num, task.duration_unit, dayMins);
    if (mins === task.planned_duration_minutes) return;
    await onInlineUpdateTask({
      task_id: task.task_id,
      planned_duration_minutes: mins,
    });
  };

  const copyTableTsv = async () => {
    const header = [
      "Code",
      "Activity",
      "Duration",
      "ES",
      "EF",
      "LS",
      "LF",
      "TF",
      "FF",
      "Critical",
    ].join("\t");
    const lines = sortedTasks.map((t) =>
      [
        t.activity_code,
        t.title,
        formatAxisOffset(t.effective_duration_minutes, scale === "dates" ? "days" : scale, dayMins),
        formatAxisOffset(t.earliest_start, scale, dayMins, t.scheduled_start),
        formatAxisOffset(t.earliest_finish, scale, dayMins, t.scheduled_finish),
        formatAxisOffset(t.latest_start, scale, dayMins),
        formatAxisOffset(t.latest_finish, scale, dayMins),
        formatAxisOffset(t.total_float, "days", dayMins),
        formatAxisOffset(t.free_float, "days", dayMins),
        t.is_critical ? "Yes" : "No",
      ].join("\t")
    );
    await navigator.clipboard.writeText([header, ...lines].join("\n")).catch(() => {});
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setFocusedRowIdx((i) => Math.min(sortedTasks.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setFocusedRowIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && sortedTasks[focusedRowIdx]) {
      setExplainedTaskId(sortedTasks[focusedRowIdx].task_id);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code or activity..."
              className="w-48 rounded-lg border border-border bg-background pl-8 pr-2.5 py-1 text-foreground"
            />
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
            <Filter className="h-3.5 w-3.5 text-muted-foreground ml-1.5 mr-0.5" />
            {(
              [
                ["all", "All"],
                ["critical", "Critical"],
                ["near_critical", "Near-Critical"],
                ["delayed", "Delayed"],
                ["blocked", "Blocked"],
                ["missing_duration", "Missing Dur"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => onChangeFilter(k)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  activeFilter === k
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5">
            {(
              [
                ["minutes", "Min"],
                ["hours", "Hrs"],
                ["days", "Days"],
                ["dates", "Dates"],
              ] as const
            ).map(([m, lbl]) => (
              <button
                key={m}
                type="button"
                onClick={() => setScale(m)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                  scale === m
                    ? "bg-primary/15 text-primary font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowDatesCols((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 hover:bg-accent"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            {showDatesCols ? "Hide Dates" : "Show Dates"}
          </button>

          <button
            type="button"
            onClick={copyTableTsv}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 hover:bg-accent"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy
          </button>

          <button
            type="button"
            onClick={onExportCsv}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 hover:bg-accent"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>

          <button
            type="button"
            onClick={onExportXlsx}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 hover:bg-accent"
          >
            XLSX
          </button>
        </div>
      </div>

      {/* Table with frozen Code + Activity columns and row virtualization */}
      <div
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="max-h-[540px] overflow-auto rounded-xl border border-border bg-card focus:outline-none focus:ring-2 focus:ring-primary/40"
      >
        <table className="w-full border-collapse text-left tabular-nums">
          <thead className="sticky top-0 z-20 bg-muted text-[11px] font-semibold text-muted-foreground border-b border-border">
            <tr>
              <th
                onClick={() => toggleSort("activity_code")}
                className="sticky left-0 z-30 bg-muted px-3 py-2.5 cursor-pointer select-none min-w-[70px]"
              >
                ID {renderSortIcon("activity_code")}
              </th>
              <th
                onClick={() => toggleSort("title")}
                className="sticky left-[70px] z-30 bg-muted px-3 py-2.5 cursor-pointer select-none min-w-[190px] border-r border-border"
              >
                Activity Name {renderSortIcon("title")}
              </th>
              <th className="px-3 py-2.5 min-w-[110px]">Phase</th>
              <th className="px-3 py-2.5 min-w-[115px]">Predecessors</th>
              <th className="px-3 py-2.5 min-w-[95px]">Successors</th>
              <th
                onClick={() => toggleSort("effective_duration_minutes")}
                className="px-3 py-2.5 cursor-pointer text-right min-w-[82px]"
              >
                Dur {renderSortIcon("effective_duration_minutes")}
              </th>
              <th
                onClick={() => toggleSort("earliest_start")}
                className="px-3 py-2.5 cursor-pointer text-right min-w-[78px]"
              >
                ES {renderSortIcon("earliest_start")}
              </th>
              <th
                onClick={() => toggleSort("earliest_finish")}
                className="px-3 py-2.5 cursor-pointer text-right min-w-[78px]"
              >
                EF {renderSortIcon("earliest_finish")}
              </th>
              <th
                onClick={() => toggleSort("latest_start")}
                className="px-3 py-2.5 cursor-pointer text-right min-w-[78px]"
              >
                LS {renderSortIcon("latest_start")}
              </th>
              <th
                onClick={() => toggleSort("latest_finish")}
                className="px-3 py-2.5 cursor-pointer text-right min-w-[78px]"
              >
                LF {renderSortIcon("latest_finish")}
              </th>
              <th
                onClick={() => toggleSort("total_float")}
                className="px-3 py-2.5 cursor-pointer text-right min-w-[78px]"
              >
                TF {renderSortIcon("total_float")}
              </th>
              <th
                onClick={() => toggleSort("free_float")}
                className="px-3 py-2.5 cursor-pointer text-right min-w-[78px]"
              >
                FF {renderSortIcon("free_float")}
              </th>
              {showDatesCols && (
                <>
                  <th className="px-3 py-2.5 min-w-[100px]">Planned Start</th>
                  <th className="px-3 py-2.5 min-w-[100px]">Planned Finish</th>
                </>
              )}
              <th className="px-3 py-2.5 min-w-[88px]">Criticality</th>
              <th className="px-3 py-2.5 min-w-[88px]">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border text-xs">
            {topPad > 0 && (
              <tr>
                <td colSpan={showDatesCols ? 16 : 14} style={{ height: topPad }} />
              </tr>
            )}
            {visibleSlice.map((t, idx) => {
              const absIdx = startIdx + idx;
              const predsText = t.incoming_dependencies
                .map((d) => {
                  const c = codeMap.get(d.depends_on_task_id) ?? "?";
                  const ds = formatDepShort(d.dependency_type);
                  return d.lag_minutes === 0 && ds === "FS"
                    ? c
                    : `${c}(${ds}${d.lag_minutes !== 0 ? `${d.lag_minutes > 0 ? "+" : ""}${Math.round(d.lag_minutes / 60)}h` : ""})`;
                })
                .join(", ");
              const succsText = t.successor_ids
                .map((s) => codeMap.get(s) ?? s)
                .join(", ");
              const rowBg = t.is_critical
                ? "bg-red-500/[0.06] hover:bg-red-500/[0.11]"
                : t.is_near_critical
                  ? "bg-amber-500/[0.05] hover:bg-amber-500/[0.10]"
                  : "hover:bg-muted/40";

              return (
                <tr
                  key={t.task_id}
                  onClick={() => setFocusedRowIdx(absIdx)}
                  className={`${rowBg} ${
                    absIdx === focusedRowIdx ? "ring-1 ring-inset ring-primary/50" : ""
                  }`}
                >
                  <td className="sticky left-0 z-10 bg-card px-3 py-2 font-mono font-bold text-primary">
                    {t.activity_code}
                  </td>
                  <td className="sticky left-[70px] z-10 bg-card px-3 py-2 font-medium text-foreground border-r border-border">
                    <button
                      type="button"
                      onClick={() => onSelectTask(t.task_id)}
                      className="text-left hover:text-primary hover:underline truncate max-w-[180px] block"
                    >
                      {t.title}
                    </button>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {formatPhaseLabel(t.phase)}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                    {predsText || "—"}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                    {succsText || "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {editingCellId === t.task_id ? (
                      <input
                        autoFocus
                        type="number"
                        min={0}
                        step="0.5"
                        value={editingVal}
                        onChange={(e) => setEditingVal(e.target.value)}
                        onBlur={() => commitInlineDuration(t)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void commitInlineDuration(t);
                          if (e.key === "Escape") setEditingCellId(null);
                        }}
                        className="w-16 rounded border border-primary bg-background px-1.5 py-0.5 text-right"
                      />
                    ) : (
                      <button
                        type="button"
                        title="Click to edit planned duration inline"
                        onClick={() => {
                          setEditingCellId(t.task_id);
                          setEditingVal(
                            String(
                              convertMinutesToUnit(
                                t.effective_duration_minutes,
                                t.duration_unit,
                                dayMins
                              )
                            )
                          );
                        }}
                        className="hover:text-primary underline decoration-dotted"
                      >
                        {t.has_missing_duration
                          ? "Missing"
                          : formatAxisOffset(
                              t.effective_duration_minutes,
                              scale === "dates" ? t.duration_unit : scale,
                              dayMins
                            )}
                      </button>
                    )}
                  </td>

                  {(
                    [
                      ["earliest_start", t.earliest_start, t.scheduled_start],
                      ["earliest_finish", t.earliest_finish, t.scheduled_finish],
                      ["latest_start", t.latest_start, null],
                      ["latest_finish", t.latest_finish, null],
                    ] as const
                  ).map(([fieldKey, val, dateVal]) => (
                    <td key={fieldKey} className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => setExplainedTaskId(t.task_id)}
                        title="Click to explain formula & predecessors"
                        className="hover:text-primary hover:underline"
                      >
                        {formatAxisOffset(val, scale, dayMins, dateVal)}
                      </button>
                    </td>
                  ))}

                  <td
                    className={`px-3 py-2 text-right font-semibold ${
                      t.is_critical
                        ? "text-red-600 dark:text-red-400"
                        : t.is_near_critical
                          ? "text-amber-600 dark:text-amber-400"
                          : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setExplainedTaskId(t.task_id)}
                      className="hover:underline"
                    >
                      {formatAxisOffset(
                        t.total_float,
                        scale === "dates" ? "days" : scale,
                        dayMins
                      )}
                    </button>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => setExplainedTaskId(t.task_id)}
                      className="hover:underline"
                    >
                      {formatAxisOffset(
                        t.free_float,
                        scale === "dates" ? "days" : scale,
                        dayMins
                      )}
                    </button>
                  </td>

                  {showDatesCols && (
                    <>
                      <td className="px-3 py-2 text-muted-foreground">
                        {formatShortDate(t.scheduled_start)}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {formatShortDate(t.scheduled_finish)}
                      </td>
                    </>
                  )}
                  <td className="px-3 py-2">
                    <span
                      className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        t.is_completed
                          ? "bg-emerald-500/12 text-emerald-600"
                          : t.is_critical
                            ? "bg-red-500/15 text-red-600 dark:text-red-300"
                            : t.is_near_critical
                              ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                              : "bg-blue-500/12 text-blue-600 dark:text-blue-300"
                      }`}
                    >
                      {t.is_completed
                        ? "Completed"
                        : t.is_critical
                          ? "Critical"
                          : t.is_near_critical
                            ? "Near-Crit"
                            : "Normal"}
                    </span>
                  </td>
                  <td className="px-3 py-2 capitalize text-muted-foreground">
                    {t.status.replace("_", " ")}
                  </td>
                </tr>
              );
            })}
            {bottomPad > 0 && (
              <tr>
                <td colSpan={showDatesCols ? 16 : 14} style={{ height: bottomPad }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {explainedTask && (
        <CPMCalculationExplanation
          task={explainedTask}
          workingMinutesPerDay={dayMins}
        />
      )}
    </div>
  );
};
