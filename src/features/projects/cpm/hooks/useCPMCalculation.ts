import { useMemo } from "react";
import type { CPMProjectResult, CPMTaskResult } from "../../../../lib/desktop-api/cpm";

export type CpmTableFilter = "all" | "critical" | "near_critical" | "delayed" | "blocked" | "missing_duration" | "completed";

export function useCPMCalculation(schedule: CPMProjectResult | null, filter: CpmTableFilter = "all", query = "") {
  return useMemo(() => {
    if (!schedule) {
      return {
        tasks: [] as CPMTaskResult[],
        phaseDistribution: [] as Array<{ phase: string; count: number; durationMinutes: number; criticalCount: number }>,
        upcomingTasks: [] as CPMTaskResult[],
        attentionTasks: [] as CPMTaskResult[],
        blockedTasks: [] as CPMTaskResult[],
        delayedTasks: [] as CPMTaskResult[],
        completionPercent: 0,
        criticalPercent: 0,
      };
    }

    const q = query.trim().toLowerCase();
    const tasks = schedule.tasks.filter((t) => {
      if (filter === "critical" && !t.is_critical) return false;
      if (filter === "near_critical" && !t.is_near_critical) return false;
      if (filter === "delayed" && !t.is_overdue && (t.deadline_constrained_float ?? 0) >= 0) return false;
      if (filter === "blocked" && !t.is_blocked) return false;
      if (filter === "missing_duration" && !t.has_missing_duration) return false;
      if (filter === "completed" && !t.is_completed) return false;
      if (q) {
        const hay = `${t.activity_code} ${t.title} ${t.phase}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const phaseMap = new Map<string, { count: number; durationMinutes: number; criticalCount: number }>();
    for (const t of schedule.tasks) {
      const entry = phaseMap.get(t.phase) ?? { count: 0, durationMinutes: 0, criticalCount: 0 };
      entry.count += 1;
      entry.durationMinutes += t.effective_duration_minutes;
      if (t.is_critical) entry.criticalCount += 1;
      phaseMap.set(t.phase, entry);
    }

    const phaseDistribution = Array.from(phaseMap.entries()).map(([phase, stats]) => ({
      phase,
      ...stats,
    }));

    const upcomingTasks = schedule.tasks
      .filter((t) => !t.is_completed && !t.is_cancelled)
      .sort((a, b) => a.earliest_start - b.earliest_start)
      .slice(0, 6);

    const blockedTasks = schedule.tasks.filter((t) => t.is_blocked);
    const delayedTasks = schedule.tasks.filter(
      (t) => t.is_overdue || (t.deadline_constrained_float !== null && t.deadline_constrained_float < 0)
    );

    const attentionTasks = schedule.tasks
      .filter((t) => !t.is_completed && (t.is_critical || t.is_blocked || t.is_overdue || t.has_missing_duration))
      .slice(0, 8);

    const total = schedule.total_scheduled_tasks;
    const completionPercent = total > 0 ? Math.round((schedule.completed_task_count / total) * 100) : 0;
    const criticalPercent = total > 0 ? Math.round((schedule.critical_task_count / total) * 100) : 0;

    return {
      tasks,
      phaseDistribution,
      upcomingTasks,
      attentionTasks,
      blockedTasks,
      delayedTasks,
      completionPercent,
      criticalPercent,
    };
  }, [schedule, filter, query]);
}
