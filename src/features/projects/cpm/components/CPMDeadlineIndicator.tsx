import React from "react";
import { AlertTriangle, CalendarClock, CheckCircle2 } from "lucide-react";
import type { CPMProjectResult } from "../../../../lib/desktop-api/cpm";
import { formatShortDate, formatSignedBuffer } from "../utils/durationFormat";
import { getHealthBadgeMeta } from "../utils/scheduleFormat";

interface CPMDeadlineIndicatorProps {
  schedule: CPMProjectResult;
  compact?: boolean;
}

export const CPMDeadlineIndicator: React.FC<CPMDeadlineIndicatorProps> = ({
  schedule,
  compact = false,
}) => {
  const dayMins = schedule.settings.working_minutes_per_day;
  const badge = getHealthBadgeMeta(schedule.schedule_health);

  if (!schedule.target_deadline) {
    return (
      <div
        className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs ${badge.bgClass} ${badge.borderClass} ${badge.textClass}`}
      >
        <CalendarClock className="h-3.5 w-3.5 shrink-0" />
        <span className="font-medium">{badge.label}</span>
        {!compact && <span className="opacity-80">• No target deadline</span>}
      </div>
    );
  }

  const violated = schedule.deadline_violated;
  const bufText = formatSignedBuffer(schedule.deadline_buffer_minutes, dayMins);

  return (
    <div
      className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs tabular-nums ${
        violated
          ? "border-red-500/35 bg-red-500/12 text-red-700 dark:text-red-300"
          : `${badge.bgClass} ${badge.borderClass} ${badge.textClass}`
      }`}
    >
      {violated ? (
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
      )}
      <span className="font-medium">
        Due {formatShortDate(schedule.target_deadline)}
      </span>
      {!compact && <span className="opacity-90">• {bufText}</span>}
    </div>
  );
};
