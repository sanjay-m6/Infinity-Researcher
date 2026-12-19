import type { DurationUnit } from "../../../../lib/desktop-api/cpm";

export function parseDurationToMinutes(
  value: number,
  unit: DurationUnit,
  workingMinutesPerDay = 480
): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  const day = Math.max(1, workingMinutesPerDay);
  switch (unit) {
    case "minutes":
      return Math.round(value);
    case "hours":
      return Math.round(value * 60);
    case "days":
      return Math.round(value * day);
    case "weeks":
      return Math.round(value * day * 5);
  }
}

export function convertMinutesToUnit(
  minutes: number,
  unit: DurationUnit,
  workingMinutesPerDay = 480
): number {
  const day = Math.max(1, workingMinutesPerDay);
  switch (unit) {
    case "minutes":
      return minutes;
    case "hours":
      return Number((minutes / 60).toFixed(2));
    case "days":
      return Number((minutes / day).toFixed(2));
    case "weeks":
      return Number((minutes / (day * 5)).toFixed(2));
  }
}

export function formatDuration(
  minutes: number,
  unit: DurationUnit = "days",
  workingMinutesPerDay = 480,
  short = true
): string {
  const val = convertMinutesToUnit(minutes, unit, workingMinutesPerDay);
  const numStr = Number.isInteger(val) ? String(val) : val.toFixed(1).replace(/\.0$/, "");
  switch (unit) {
    case "minutes":
      return short ? `${numStr}m` : `${numStr} min`;
    case "hours":
      return short ? `${numStr}h` : `${numStr} hr`;
    case "days":
      return short ? `${numStr}d` : `${numStr} d`;
    case "weeks":
      return short ? `${numStr}w` : `${numStr} wk`;
  }
}

export type CpmDisplayScale = "minutes" | "hours" | "days" | "weeks" | "dates";

export function formatAxisOffset(
  minutes: number,
  mode: CpmDisplayScale,
  workingMinutesPerDay = 480,
  isoDate?: string | null
): string {
  if (mode === "dates") {
    return isoDate ? formatShortDate(isoDate) : "TBD";
  }
  if (mode === "minutes") {
    return `${minutes}`;
  }
  if (mode === "hours") {
    const h = minutes / 60;
    return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
  }
  if (mode === "weeks") {
    const w = minutes / (Math.max(1, workingMinutesPerDay) * 5);
    return Number.isInteger(w) ? `${w}w` : `${w.toFixed(1)}w`;
  }
  const d = minutes / Math.max(1, workingMinutesPerDay);
  return Number.isInteger(d) ? `${d}d` : `${d.toFixed(1)}d`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso.slice(0, 10);
  }
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatShortDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatSignedBuffer(
  minutes: number | null | undefined,
  workingMinutesPerDay = 480
): string {
  if (minutes === null || minutes === undefined) return "No deadline";
  const day = Math.max(1, workingMinutesPerDay);
  const days = minutes / day;
  const absDays = Math.abs(days);
  const formatted = Number.isInteger(absDays) ? `${absDays}` : absDays.toFixed(1);
  if (minutes < 0) return `-${formatted} working days delayed`;
  if (minutes === 0) return "0 days buffer (tight)";
  return `+${formatted} working days buffer`;
}
