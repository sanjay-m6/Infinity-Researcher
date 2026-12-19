import React, { useEffect, useState } from "react";
import { Calendar, Clock, Plus, Save, Trash2 } from "lucide-react";
import type {
  CPMProjectResult,
  SchedulingMode,
} from "../../../lib/desktop-api/cpm";
import { useScheduleSettings } from "./hooks/useScheduleSettings";

interface CPMSettingsProps {
  schedule: CPMProjectResult;
  onUpdateProjectDates: (startDate: string | null, targetDeadline: string | null) => Promise<void>;
  onSettingsSaved: () => void;
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void;
}

const WEEKDAYS = [
  { num: 1, short: "Mon" },
  { num: 2, short: "Tue" },
  { num: 3, short: "Wed" },
  { num: 4, short: "Thu" },
  { num: 5, short: "Fri" },
  { num: 6, short: "Sat" },
  { num: 7, short: "Sun" },
];

export const CPMSettings: React.FC<CPMSettingsProps> = ({
  schedule,
  onUpdateProjectDates,
  onSettingsSaved,
  onToast,
}) => {
  const { settings, holidays, saving, error, update, addHoliday, removeHoliday } =
    useScheduleSettings(schedule.project_id);

  const [timezone, setTimezone] = useState(schedule.settings.timezone);
  const [workdayStart, setWorkdayStart] = useState(schedule.settings.workday_start);
  const [workdayEnd, setWorkdayEnd] = useState(schedule.settings.workday_end);
  const [workingDays, setWorkingDays] = useState<number[]>(schedule.settings.working_days);
  const [schedulingMode, setSchedulingMode] = useState<SchedulingMode>(
    schedule.settings.scheduling_mode
  );
  const [nearCriticalHours, setNearCriticalHours] = useState(
    String(Math.round(schedule.settings.near_critical_threshold_minutes / 60))
  );
  const [scheduleStartDate, setScheduleStartDate] = useState(
    schedule.settings.schedule_start_date ?? schedule.project_start_date ?? ""
  );
  const [targetDeadline, setTargetDeadline] = useState(schedule.target_deadline ?? "");
  const [newHolidayDate, setNewHolidayDate] = useState("");
  const [newHolidayTitle, setNewHolidayTitle] = useState("");
  const [newHolidayCategory, setNewHolidayCategory] = useState("holiday");

  useEffect(() => {
    if (!settings) return;
    setTimezone(settings.timezone);
    setWorkdayStart(settings.workday_start);
    setWorkdayEnd(settings.workday_end);
    setWorkingDays(settings.working_days);
    setSchedulingMode(settings.scheduling_mode);
    setNearCriticalHours(String(Math.round(settings.near_critical_threshold_minutes / 60)));
    setScheduleStartDate(settings.schedule_start_date ?? schedule.project_start_date ?? "");
  }, [settings, schedule.project_start_date]);

  const toggleDay = (d: number) => {
    setWorkingDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()
    );
  };

  const handleSave = async () => {
    const startVal = scheduleStartDate.trim() || null;
    const dlVal = targetDeadline.trim() || null;
    await onUpdateProjectDates(startVal, dlVal);
    const saved = await update({
      project_id: schedule.project_id,
      timezone,
      workday_start: workdayStart,
      workday_end: workdayEnd,
      working_days: workingDays,
      scheduling_mode: schedulingMode,
      near_critical_threshold_minutes: Math.max(0, Number(nearCriticalHours || "0") * 60),
      schedule_start_date: startVal,
      clear_schedule_start_date: !startVal,
    });
    if (saved) {
      onToast?.("Schedule calendar settings saved.", "success");
      onSettingsSaved();
    }
  };

  const handleAddHoliday = async () => {
    if (!newHolidayDate || !newHolidayTitle.trim()) return;
    const entry = await addHoliday({
      project_id: schedule.project_id,
      holiday_date: newHolidayDate,
      title: newHolidayTitle.trim(),
      category: newHolidayCategory,
    });
    if (entry) {
      setNewHolidayDate("");
      setNewHolidayTitle("");
      onToast?.(`Added holiday "${entry.title}".`, "success");
      onSettingsSaved();
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 text-xs">
      {/* Working Calendar & Boundaries */}
      <div className="rounded-xl border border-border bg-card p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <Clock className="h-4 w-4 text-primary" />
            Working Calendar & Scheduling Rules
          </h3>
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/35 bg-red-500/10 p-2.5 text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="block font-medium text-foreground mb-1">Project Start Date</label>
            <input
              type="date"
              value={scheduleStartDate.slice(0, 10)}
              onChange={(e) => setScheduleStartDate(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            />
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">
              Target Submission Deadline
            </label>
            <input
              type="date"
              value={targetDeadline.slice(0, 10)}
              onChange={(e) => setTargetDeadline(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="block font-medium text-foreground mb-1">Project Timezone (IANA)</label>
            <div className="flex gap-1.5">
              <input
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                placeholder="UTC or America/New_York"
                className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-foreground"
              />
              <button
                type="button"
                onClick={() =>
                  setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC")
                }
                className="rounded-lg border border-border bg-background px-2 py-1 hover:bg-accent"
              >
                Local
              </button>
            </div>
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">Scheduling Mode</label>
            <select
              value={schedulingMode}
              onChange={(e) => setSchedulingMode(e.target.value as SchedulingMode)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            >
              <option value="forecast">Forecast (uses actuals & remaining duration)</option>
              <option value="planned">Planned (original baseline plan)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block font-medium text-foreground mb-1">Workday Start</label>
            <input
              type="time"
              value={workdayStart}
              onChange={(e) => setWorkdayStart(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            />
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">Workday End</label>
            <input
              type="time"
              value={workdayEnd}
              onChange={(e) => setWorkdayEnd(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            />
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">Near-Crit Threshold (hrs)</label>
            <input
              type="number"
              min={0}
              value={nearCriticalHours}
              onChange={(e) => setNearCriticalHours(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 tabular-nums text-foreground"
            />
          </div>
        </div>

        <div>
          <label className="block font-medium text-foreground mb-1.5">Working Days per Week</label>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((wd) => {
              const active = workingDays.includes(wd.num);
              return (
                <button
                  key={wd.num}
                  type="button"
                  onClick={() => toggleDay(wd.num)}
                  className={`rounded-lg border px-3 py-1 font-medium transition-colors ${
                    active
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-background text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {wd.short}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end pt-2 border-t border-border">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save Calendar & Recalculate"}
          </button>
        </div>
      </div>

      {/* Holidays & Academic Leave */}
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
          <Calendar className="h-4 w-4 text-primary" />
          Holidays, Research Leave & Academic Breaks
        </h3>
        <div className="flex flex-wrap gap-2">
          <input
            type="date"
            value={newHolidayDate}
            onChange={(e) => setNewHolidayDate(e.target.value)}
            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
          />
          <input
            value={newHolidayTitle}
            onChange={(e) => setNewHolidayTitle(e.target.value)}
            placeholder="Conference travel, public holiday..."
            className="flex-1 min-w-[160px] rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
          />
          <select
            value={newHolidayCategory}
            onChange={(e) => setNewHolidayCategory(e.target.value)}
            className="rounded-lg border border-border bg-background px-2 py-1.5 text-foreground"
          >
            <option value="holiday">Holiday</option>
            <option value="research_leave">Research Leave</option>
            <option value="academic_break">Academic Break</option>
          </select>
          <button
            type="button"
            disabled={!newHolidayDate || !newHolidayTitle.trim()}
            onClick={() => void handleAddHoliday()}
            className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </div>

        <div className="max-h-64 overflow-y-auto divide-y divide-border rounded-lg border border-border">
          {holidays.length === 0 ? (
            <div className="p-4 text-center text-muted-foreground">
              No custom holidays configured for this research project.
            </div>
          ) : (
            holidays.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between px-3 py-2"
              >
                <div>
                  <span className="font-mono font-semibold text-foreground mr-2">
                    {h.holiday_date}
                  </span>
                  <span className="font-medium text-foreground">{h.title}</span>
                  <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {h.category.replace("_", " ")}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void removeHoliday(h.id).then(() => {
                      onSettingsSaved();
                    })
                  }
                  aria-label="Remove holiday"
                  className="p-1 text-muted-foreground hover:text-red-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
