import type {
  CPMTaskResult,
  DependencyType,
  ScheduleHealthStatus,
} from "../../../../lib/desktop-api/cpm";
import { formatDuration } from "./durationFormat";

export const SEMANTIC_COLORS = {
  critical: "#EF4444",
  nearCritical: "#F59E0B",
  normal: "#3B82F6",
  completed: "#22C55E",
  milestone: "#8B5CF6",
  blocked: "#F97316",
  inactive: "#64748B",
} as const;

export const PHASE_LABELS: Record<string, string> = {
  planning: "Planning",
  literature_review: "Literature Review",
  methodology: "Methodology",
  experimentation: "Experimentation",
  writing: "Writing",
  review: "Review & Submission",
};

export function formatPhaseLabel(phase: string): string {
  return (
    PHASE_LABELS[phase] ??
    phase
      .split("_")
      .map((s) => (s ? s[0].toUpperCase() + s.slice(1) : ""))
      .join(" ")
  );
}

export function formatDepShort(depType: DependencyType): string {
  switch (depType) {
    case "finish_to_start":
      return "FS";
    case "start_to_start":
      return "SS";
    case "finish_to_finish":
      return "FF";
    case "start_to_finish":
      return "SF";
  }
}

export function formatEdgeLabel(
  depType: DependencyType,
  lagMinutes: number,
  workingMinutesPerDay = 480
): string {
  const code = formatDepShort(depType);
  if (lagMinutes === 0) return code;
  const sign = lagMinutes > 0 ? "+" : "-";
  const abs = Math.abs(lagMinutes);
  const unit = abs % workingMinutesPerDay === 0 ? "days" : "hours";
  return `${code} ${sign} ${formatDuration(abs, unit, workingMinutesPerDay, false)}`;
}

export function getHealthBadgeMeta(health: ScheduleHealthStatus): {
  label: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
} {
  switch (health) {
    case "on_track":
      return {
        label: "On Track",
        bgClass: "bg-emerald-500/12",
        textClass: "text-emerald-600 dark:text-emerald-400",
        borderClass: "border-emerald-500/30",
      };
    case "at_risk":
      return {
        label: "At Risk",
        bgClass: "bg-amber-500/12",
        textClass: "text-amber-600 dark:text-amber-400",
        borderClass: "border-amber-500/30",
      };
    case "delayed":
      return {
        label: "Delayed",
        bgClass: "bg-red-500/12",
        textClass: "text-red-600 dark:text-red-400",
        borderClass: "border-red-500/30",
      };
    case "incomplete_data":
      return {
        label: "Incomplete Data",
        bgClass: "bg-orange-500/12",
        textClass: "text-orange-600 dark:text-orange-400",
        borderClass: "border-orange-500/30",
      };
    case "invalid_schedule":
      return {
        label: "Invalid Schedule",
        bgClass: "bg-red-500/15",
        textClass: "text-red-600 dark:text-red-400",
        borderClass: "border-red-500/40",
      };
  }
}

export type TaskVisualCategory =
  | "completed"
  | "milestone"
  | "critical"
  | "near_critical"
  | "blocked"
  | "normal"
  | "inactive";

export function classifyTaskVisual(task: CPMTaskResult): TaskVisualCategory {
  if (!task.include_in_cpm || task.is_cancelled) return "inactive";
  if (task.is_completed) return "completed";
  if (task.is_milestone) return "milestone";
  if (task.is_critical) return "critical";
  if (task.is_blocked) return "blocked";
  if (task.is_near_critical) return "near_critical";
  return "normal";
}

export function getTaskCategoryColor(cat: TaskVisualCategory): string {
  switch (cat) {
    case "completed":
      return SEMANTIC_COLORS.completed;
    case "milestone":
      return SEMANTIC_COLORS.milestone;
    case "critical":
      return SEMANTIC_COLORS.critical;
    case "near_critical":
      return SEMANTIC_COLORS.nearCritical;
    case "blocked":
      return SEMANTIC_COLORS.blocked;
    case "inactive":
      return SEMANTIC_COLORS.inactive;
    default:
      return SEMANTIC_COLORS.normal;
  }
}
