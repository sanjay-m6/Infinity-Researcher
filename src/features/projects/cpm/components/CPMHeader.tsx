import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Calendar,
  CheckSquare,
  Download,
  Flame,
  Layers,
  Maximize2,
  Minimize2,
  MoreVertical,
  Plus,
  RefreshCw,
  Settings,
  Upload,
} from "lucide-react";
import type { CPMProjectResult } from "../../../../lib/desktop-api/cpm";
import {
  convertMinutesToUnit,
  formatShortDate,
  formatShortDateTime,
} from "../utils/durationFormat";
import { CPMDeadlineIndicator } from "./CPMDeadlineIndicator";

interface CPMHeaderProps {
  schedule: CPMProjectResult;
  recalculating: boolean;
  isStale: boolean;
  isFullscreen: boolean;
  onRecalculate: () => void;
  onCreateActivity: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
  onToggleFullscreen: () => void;
  onValidateSchedule: () => void;
  onImportJson: () => void;
  onOpenTemplates: () => void;
}

export const CPMHeader: React.FC<CPMHeaderProps> = ({
  schedule,
  recalculating,
  isStale,
  isFullscreen,
  onRecalculate,
  onCreateActivity,
  onOpenExport,
  onOpenSettings,
  onToggleFullscreen,
  onValidateSchedule,
  onImportJson,
  onOpenTemplates,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutsideClick = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [menuOpen]);

  const dayMins = schedule.settings.working_minutes_per_day;
  const formatDaysLabel = (mins: number, showPlus = false): string => {
    const val = convertMinutesToUnit(mins, "days", dayMins);
    const numStr = Number.isInteger(val) ? String(val) : val.toFixed(1).replace(/\.0$/, "");
    const prefix = showPlus && val > 0 ? "+" : "";
    return `${prefix}${numStr} ${Math.abs(val) === 1 ? "day" : "days"}`;
  };
  const minTotalFloatMinutes =
    schedule.tasks.length > 0
      ? Math.min(...schedule.tasks.map((t) => t.total_float))
      : 0;
  const fourthMetricValue =
    schedule.deadline_buffer_minutes !== null
      ? formatDaysLabel(schedule.deadline_buffer_minutes, true)
      : formatDaysLabel(minTotalFloatMinutes, false);

  return (
    <div className="space-y-3">
      {/* Top Breadcrumb + Title + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>Projects</span>
            <span className="opacity-50">/</span>
            <span className="truncate max-w-[260px] font-medium text-foreground/80">
              {schedule.project_title}
            </span>
            <span className="opacity-50">/</span>
            <span className="font-medium text-foreground">Critical Path Intelligence</span>
            {schedule.domain_name && (
              <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                {schedule.domain_name}
              </span>
            )}
            <span className="rounded-md border border-border bg-card px-2 py-0.5 text-[11px] font-mono text-muted-foreground">
              {schedule.scheduling_mode === "forecast" ? "Forecast" : "Planned"} •{" "}
              {schedule.schedule_version}
            </span>
            {isStale && (
              <span className="rounded-md bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">
                Outdated — Recalculate
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-baseline gap-3">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              Critical Path Intelligence
            </h2>
            <p className="text-xs text-muted-foreground">
              Understand your research timeline, identify bottlenecks and predict project completion.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRecalculate}
            disabled={recalculating}
            title="Recalculate schedule (Ctrl+Enter)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-xs hover:bg-accent disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${recalculating ? "animate-spin" : ""}`} />
            Recalculate
          </button>

          <button
            type="button"
            onClick={onCreateActivity}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary/90 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Activity
          </button>

          <div className="h-5 w-px bg-border mx-0.5 hidden sm:block" />

          <button
            type="button"
            onClick={onOpenExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Schedule settings"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent transition-colors"
          >
            <Settings className="h-3.5 w-3.5" />
            Settings
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="inline-flex items-center justify-center rounded-lg border border-border bg-card p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>

          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              aria-label="More schedule actions"
              className="inline-flex items-center justify-center rounded-lg border border-border bg-card p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <MoreVertical className="h-4 w-4" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 z-30 mt-1 w-52 rounded-lg border border-border bg-card p-1 shadow-lg text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenTemplates();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-foreground hover:bg-accent"
                >
                  Apply Research Template
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onValidateSchedule();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-foreground hover:bg-accent"
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  Validate Schedule Graph
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onImportJson();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-foreground hover:bg-accent"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Schedule JSON
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unified 4-Cell Summary KPI Strip */}
      <div className="rounded-xl border border-border bg-card shadow-xs overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-border">
          <div className="flex items-center gap-3 px-4 py-3 border-r lg:border-r-0 border-border">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-muted/40 text-muted-foreground">
              <Calendar className="h-4 w-4" strokeWidth={1.5} />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-muted-foreground">Duration</div>
              <div className="text-base font-bold tracking-tight text-foreground tabular-nums">
                {formatDaysLabel(schedule.project_duration_minutes)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 px-4 py-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-muted/40 text-muted-foreground">
              <Layers className="h-4 w-4" strokeWidth={1.5} />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-muted-foreground">Activities</div>
              <div className="text-base font-bold tracking-tight text-foreground tabular-nums">
                {schedule.total_scheduled_tasks}
                {schedule.completed_task_count > 0 && (
                  <span className="ml-1.5 text-xs font-medium text-success">
                    ({schedule.completed_task_count} done)
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 px-4 py-3 border-r lg:border-r-0 border-border">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-destructive/20 bg-destructive/10 text-destructive">
              <Flame className="h-4 w-4" strokeWidth={1.5} />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-muted-foreground">
                Critical activities
              </div>
              <div className="text-base font-bold tracking-tight text-foreground tabular-nums">
                {schedule.critical_task_count}
                {schedule.total_critical_path_count > 0 && (
                  <span className="ml-1.5 text-xs font-medium text-muted-foreground">
                    • {schedule.total_critical_path_count}{" "}
                    {schedule.total_critical_path_count === 1 ? "path" : "paths"}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 px-4 py-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-muted/40 text-muted-foreground">
              <ArrowLeftRight className="h-4 w-4" strokeWidth={1.5} />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-muted-foreground">
                {schedule.deadline_buffer_minutes !== null ? "Deadline buffer" : "Total float"}
              </div>
              <div className="text-base font-bold tracking-tight text-foreground tabular-nums truncate">
                {fourthMetricValue}
              </div>
            </div>
          </div>
        </div>

        {/* Clean Status & Timestamp Metadata Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t border-border-subtle bg-surface-muted/50 text-[11px] text-muted-foreground tabular-nums">
          <CPMDeadlineIndicator schedule={schedule} compact />
          <span>
            Start {formatShortDate(schedule.project_start_date)} • Updated{" "}
            {formatShortDateTime(schedule.calculated_at)}
          </span>
        </div>
      </div>
    </div>
  );
};
