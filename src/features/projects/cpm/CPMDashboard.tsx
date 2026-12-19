import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Flame,
  GitBranch,
  History,
  Lock,
  Milestone as MilestoneIcon,
  Network,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  compareScheduleBaseline,
  listScheduleBaselines,
  listScheduleSnapshots,
  type BaselineComparisonResult,
  type CPMProjectResult,
  type CpmAiInsightsResult,
  type ScheduleSnapshotRecord,
} from "../../../lib/desktop-api/cpm";
import type { CpmTableFilter } from "./hooks/useCPMCalculation";
import { useCPMCalculation } from "./hooks/useCPMCalculation";
import { formatDuration, formatShortDate, formatSignedBuffer } from "./utils/durationFormat";
import { formatPhaseLabel, getHealthBadgeMeta } from "./utils/scheduleFormat";
import { CPMMetricCard } from "./components/CPMMetricCard";
import { CPMWarnings } from "./components/CPMWarnings";

export type CpmSubView =
  | "overview"
  | "network"
  | "gantt"
  | "table"
  | "paths"
  | "simulator"
  | "pert"
  | "baselines"
  | "assistant"
  | "settings";

interface CPMDashboardProps {
  schedule: CPMProjectResult;
  insights: CpmAiInsightsResult | null;
  onNavigateView: (view: CpmSubView, tableFilter?: CpmTableFilter) => void;
  onSelectTask: (taskId: string) => void;
  onEditTask: (taskId: string) => void;
  onOpenDurationConverter: () => void;
}

export const CPMDashboard: React.FC<CPMDashboardProps> = ({
  schedule,
  insights,
  onNavigateView,
  onSelectTask,
  onEditTask,
  onOpenDurationConverter,
}) => {
  const [showMoreMetrics, setShowMoreMetrics] = useState(false);
  const [snapshots, setSnapshots] = useState<ScheduleSnapshotRecord[]>([]);
  const [baselineCmp, setBaselineCmp] = useState<BaselineComparisonResult | null>(null);

  const dayMins = schedule.settings.working_minutes_per_day;
  const calc = useCPMCalculation(schedule);

  useEffect(() => {
    let active = true;
    void listScheduleSnapshots(schedule.project_id, 6)
      .then((list) => {
        if (active) setSnapshots(list);
      })
      .catch(() => {});

    void listScheduleBaselines(schedule.project_id)
      .then(async (list) => {
        if (!active || list.length === 0) {
          if (active) setBaselineCmp(null);
          return;
        }
        const cmp = await compareScheduleBaseline(schedule.project_id, list[0].id);
        if (active) setBaselineCmp(cmp);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [schedule.project_id, schedule.schedule_version]);

  const healthMeta = getHealthBadgeMeta(schedule.schedule_health);

  const daysRemainingUntilFinish = (() => {
    if (!schedule.predicted_finish) return null;
    const referenceMs = new Date(schedule.calculated_at).getTime();
    const ms = new Date(schedule.predicted_finish).getTime() - referenceMs;
    if (Number.isNaN(ms)) return null;
    return Math.ceil(ms / (1000 * 60 * 60 * 24));
  })();

  const taskMap = new Map(schedule.tasks.map((t) => [t.task_id, t]));

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      <CPMWarnings
        schedule={schedule}
        onOpenDurationConverter={onOpenDurationConverter}
        onEditTask={onEditTask}
        onOpenSettings={() => onNavigateView("settings")}
      />

      {/* Primary 6 KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <CPMMetricCard
          title="Project Duration"
          value={`${formatDuration(schedule.project_duration_minutes, "days", dayMins)}`}
          subtitle={`${schedule.calendar_duration_days} calendar days${
            baselineCmp
              ? ` • ${baselineCmp.schedule_variance_minutes >= 0 ? "+" : ""}${formatDuration(
                  baselineCmp.schedule_variance_minutes,
                  "days",
                  dayMins
                )} vs ${baselineCmp.baseline_name}`
              : ""
          }`}
          icon={<Clock className="h-4 w-4" />}
          accentColor="blue"
          onClick={() => onNavigateView("gantt")}
        />

        <CPMMetricCard
          title="Predicted Completion"
          value={formatShortDate(schedule.predicted_finish)}
          subtitle={
            daysRemainingUntilFinish !== null
              ? `${daysRemainingUntilFinish >= 0 ? `${daysRemainingUntilFinish} days remaining` : `${Math.abs(daysRemainingUntilFinish)} days past`}`
              : "Set start date for exact date"
          }
          icon={<Calendar className="h-4 w-4" />}
          accentColor="default"
          onClick={() => onNavigateView("gantt")}
        />

        <CPMMetricCard
          title="Critical Tasks"
          value={`${schedule.critical_task_count} / ${schedule.total_scheduled_tasks}`}
          subtitle={`${calc.criticalPercent}% of scheduled activities`}
          icon={<Flame className="h-4 w-4" />}
          accentColor="red"
          onClick={() => onNavigateView("table", "critical")}
        />

        <CPMMetricCard
          title="Critical Paths"
          value={`${schedule.total_critical_path_count}`}
          subtitle={
            schedule.paths_truncated
              ? `Showing first ${schedule.critical_paths.length} (truncated)`
              : schedule.critical_paths[0]
                ? schedule.critical_paths[0].activity_codes.join(" -> ")
                : "No critical path"
          }
          icon={<GitBranch className="h-4 w-4" />}
          accentColor="red"
          onClick={() => onNavigateView("paths")}
        />

        <CPMMetricCard
          title="Deadline Buffer"
          value={
            schedule.deadline_buffer_minutes === null
              ? "No target"
              : `${schedule.deadline_buffer_minutes >= 0 ? "+" : "-"}${formatDuration(
                  Math.abs(schedule.deadline_buffer_minutes),
                  "days",
                  dayMins
                )}`
          }
          subtitle={formatSignedBuffer(schedule.deadline_buffer_minutes, dayMins)}
          icon={<AlertTriangle className="h-4 w-4" />}
          accentColor={
            schedule.deadline_violated
              ? "red"
              : schedule.deadline_buffer_minutes !== null &&
                  schedule.deadline_buffer_minutes <= schedule.settings.near_critical_threshold_minutes * 2
                ? "amber"
                : "green"
          }
          onClick={() => onNavigateView("simulator")}
        />

        <CPMMetricCard
          title="Schedule Health"
          value={healthMeta.label}
          subtitle={
            schedule.missing_duration_count > 0
              ? `${schedule.missing_duration_count} missing duration(s)`
              : `${calc.blockedTasks.length} blocked • ${schedule.near_critical_task_count} near-critical`
          }
          icon={<Activity className="h-4 w-4" />}
          accentColor={
            schedule.schedule_health === "on_track"
              ? "green"
              : schedule.schedule_health === "at_risk" ||
                  schedule.schedule_health === "incomplete_data"
                ? "amber"
                : "red"
          }
          onClick={() =>
            onNavigateView(
              "table",
              schedule.missing_duration_count > 0 ? "missing_duration" : "all"
            )
          }
        />
      </div>

      {/* Expandable Additional 4 Metrics (Cards 7-10) */}
      <div>
        <button
          type="button"
          onClick={() => setShowMoreMetrics((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          {showMoreMetrics ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
          <span>
            {showMoreMetrics
              ? "Hide secondary KPI metrics"
              : "Show secondary metrics (Near-Critical, Completed, Blocked, Variance)"}
          </span>
        </button>

        {showMoreMetrics && (
          <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <CPMMetricCard
              title="Near-Critical Tasks"
              value={`${schedule.near_critical_task_count}`}
              subtitle={`Float <= ${formatDuration(
                schedule.settings.near_critical_threshold_minutes,
                "days",
                dayMins
              )}`}
              icon={<AlertTriangle className="h-4 w-4" />}
              accentColor="amber"
              onClick={() => onNavigateView("table", "near_critical")}
            />
            <CPMMetricCard
              title="Completed Activities"
              value={`${schedule.completed_task_count} / ${schedule.total_scheduled_tasks}`}
              subtitle={`${calc.completionPercent}% progress`}
              icon={<CheckCircle2 className="h-4 w-4" />}
              accentColor="green"
              onClick={() => onNavigateView("table", "completed")}
            />
            <CPMMetricCard
              title="Blocked Activities"
              value={`${schedule.blocked_task_count}`}
              subtitle="Waiting on incomplete prerequisites or status"
              icon={<Lock className="h-4 w-4" />}
              accentColor="orange"
              onClick={() => onNavigateView("table", "blocked")}
            />
            <CPMMetricCard
              title="Baseline Variance"
              value={
                baselineCmp
                  ? `${baselineCmp.schedule_variance_minutes >= 0 ? "+" : ""}${formatDuration(
                      baselineCmp.schedule_variance_minutes,
                      "days",
                      dayMins
                    )}`
                  : "No baseline"
              }
              subtitle={
                baselineCmp
                  ? `Compared against "${baselineCmp.baseline_name}"`
                  : "Save a baseline to track drift"
              }
              icon={<TrendingUp className="h-4 w-4" />}
              accentColor={
                baselineCmp && baselineCmp.schedule_variance_minutes > 0 ? "red" : "blue"
              }
              onClick={() => onNavigateView("baselines")}
            />
          </div>
        )}
      </div>

      {/* Dashboard Panels Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Critical Path Summary + Mini Network Preview */}
        <div className="lg:col-span-2 rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Network className="h-4 w-4 text-primary" />
              Critical Path & Mini Network Preview
            </h3>
            <button
              type="button"
              onClick={() => onNavigateView("network")}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Open Full Network Diagram
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {schedule.critical_paths.length > 0 ? (
            <div className="space-y-2">
              {schedule.critical_paths.slice(0, 3).map((path) => (
                <div
                  key={path.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/25 bg-red-500/6 px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5 font-mono">
                    <span className="font-semibold text-red-600 dark:text-red-400">
                      {path.name}:
                    </span>
                    {path.activity_codes.map((code, i) => (
                      <React.Fragment key={`${path.id}_${code}_${i}`}>
                        {i > 0 && <span className="text-muted-foreground">-&gt;</span>}
                        <span className="rounded bg-card px-1.5 py-0.5 font-semibold text-foreground border border-border">
                          {code}
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                  <span className="font-semibold text-red-600 dark:text-red-300 tabular-nums">
                    {formatDuration(path.duration_minutes, "days", dayMins)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Add duration values to compute critical paths.
            </p>
          )}

          {/* Lightweight SVG Preview Canvas */}
          {schedule.tasks.length > 0 && (
            <div
              onClick={() => onNavigateView("network")}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") onNavigateView("network");
              }}
              className="rounded-lg border border-border bg-muted/25 p-3 cursor-pointer hover:border-primary/40 transition-colors"
              aria-label="Open interactive network diagram"
            >
              <svg
                viewBox="0 0 640 140"
                className="w-full h-32"
                role="img"
                aria-label="Schedule preview graph"
              >
                {schedule.tasks.slice(0, 12).map((t, idx) => {
                  const maxEf = Math.max(1, schedule.project_duration_minutes);
                  const x = 18 + (t.earliest_start / maxEf) * 520;
                  const y = 18 + (idx % 4) * 28;
                  const fill = t.is_completed
                    ? "#22C55E"
                    : t.is_critical
                      ? "#EF4444"
                      : t.is_near_critical
                        ? "#F59E0B"
                        : "#3B82F6";
                  return (
                    <g key={t.task_id}>
                      <rect
                        x={x}
                        y={y}
                        width={62}
                        height={20}
                        rx={4}
                        fill="var(--card)"
                        stroke={fill}
                        strokeWidth={t.is_critical ? 2 : 1.2}
                      />
                      <text
                        x={x + 6}
                        y={y + 13}
                        fontSize="9"
                        fontWeight="600"
                        fill="currentColor"
                      >
                        {t.activity_code.slice(0, 8)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </div>

        {/* Phase Distribution */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Research Phase Distribution</h3>
          {calc.phaseDistribution.length === 0 ? (
            <p className="text-xs text-muted-foreground">No tasks scheduled yet.</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {calc.phaseDistribution.map((p) => {
                const maxDur = Math.max(
                  1,
                  ...calc.phaseDistribution.map((x) => x.durationMinutes)
                );
                const pct = Math.max(6, Math.round((p.durationMinutes / maxDur) * 100));
                return (
                  <div key={p.phase} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-foreground">
                        {formatPhaseLabel(p.phase)}
                      </span>
                      <span className="text-muted-foreground tabular-nums">
                        {p.count} acts • {formatDuration(p.durationMinutes, "days", dayMins)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          p.criticalCount > 0 ? "bg-red-500/80" : "bg-blue-500/80"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Attention, Upcoming, Bottlenecks, Milestones, History, AI */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {/* Tasks Requiring Attention + Delayed + Blocked */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">Tasks Requiring Attention</h3>
            <button
              type="button"
              onClick={() => onNavigateView("table", "critical")}
              className="text-xs text-primary hover:underline"
            >
              View All
            </button>
          </div>
          {calc.attentionTasks.length === 0 ? (
            <p className="text-xs text-muted-foreground">No urgent blockers or overruns.</p>
          ) : (
            <div className="space-y-1.5 text-xs">
              {calc.attentionTasks.slice(0, 5).map((t) => (
                <button
                  key={t.task_id}
                  type="button"
                  onClick={() => onSelectTask(t.task_id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5 text-left hover:bg-muted/60"
                >
                  <span className="truncate font-medium text-foreground">
                    <span className="font-mono text-primary mr-1.5">{t.activity_code}</span>
                    {t.title}
                  </span>
                  <span className="shrink-0 text-[11px] font-medium text-red-600 dark:text-red-400">
                    {t.is_blocked
                      ? "Blocked"
                      : t.has_missing_duration
                        ? "Missing Dur"
                        : t.is_overdue
                          ? "Overdue"
                          : "Critical"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Upcoming Research Activities & Milestones */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <MilestoneIcon className="h-4 w-4 text-violet-500" />
            Upcoming Activities & Milestones
          </h3>
          {calc.upcomingTasks.length === 0 && schedule.milestones.length === 0 ? (
            <p className="text-xs text-muted-foreground">No upcoming work remaining.</p>
          ) : (
            <div className="space-y-1.5 text-xs">
              {calc.upcomingTasks.slice(0, 3).map((t) => (
                <button
                  key={t.task_id}
                  type="button"
                  onClick={() => onSelectTask(t.task_id)}
                  className="flex w-full items-center justify-between rounded-lg bg-muted/40 px-2.5 py-1.5 text-left hover:bg-muted"
                >
                  <span className="truncate font-medium text-foreground">
                    [{t.activity_code}] {t.title}
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                    {formatShortDate(t.scheduled_start)}
                  </span>
                </button>
              ))}
              {schedule.milestones.slice(0, 3).map((ms) => (
                <div
                  key={ms.milestone.id}
                  className="flex items-center justify-between rounded-lg border border-violet-500/25 bg-violet-500/8 px-2.5 py-1.5"
                >
                  <span className="truncate font-medium text-foreground">
                    Milestone: {ms.milestone.title}
                  </span>
                  <span
                    className={`shrink-0 text-[11px] font-medium tabular-nums ${
                      ms.is_delayed ? "text-red-600 dark:text-red-400" : "text-violet-600 dark:text-violet-300"
                    }`}
                  >
                    {ms.is_delayed ? "Delayed" : formatShortDate(ms.predicted_date)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bottlenecks, Recent Schedule Changes & AI Recommendations */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-primary" />
              Bottlenecks & Recommendations
            </h3>
            <button
              type="button"
              onClick={() => onNavigateView("assistant")}
              className="text-xs text-primary hover:underline"
            >
              AI Insights
            </button>
          </div>

          <div className="space-y-1.5 text-xs">
            {schedule.bottleneck_task_ids.slice(0, 2).map((bid) => {
              const bt = taskMap.get(bid);
              if (!bt) return null;
              return (
                <div
                  key={bid}
                  className="rounded-lg border border-border bg-muted/35 px-2.5 py-1.5"
                >
                  <span className="font-semibold text-foreground">
                    Bottleneck [{bt.activity_code}] {bt.title}
                  </span>
                  <div className="text-[11px] text-muted-foreground">
                    {bt.successor_ids.length} downstream task(s) • TF{" "}
                    {formatDuration(bt.total_float, bt.duration_unit, dayMins)}
                  </div>
                </div>
              );
            })}

            {insights?.verified_optimizations.slice(0, 2).map((opt, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-800 dark:text-emerald-200"
              >
                <div className="font-semibold">{opt.title}</div>
                <div className="text-[11px] opacity-90">{opt.explanation}</div>
              </div>
            ))}

            {snapshots.slice(0, 2).map((snap) => (
              <div
                key={snap.id}
                className="flex items-center justify-between text-[11px] text-muted-foreground pt-1"
              >
                <span className="inline-flex items-center gap-1 truncate">
                  <History className="h-3 w-3 shrink-0" />
                  {snap.change_reason.replace(/_/g, " ")} ({snap.version})
                </span>
                <span className="shrink-0">{formatShortDate(snap.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
