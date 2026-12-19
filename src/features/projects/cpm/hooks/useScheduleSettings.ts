import { useCallback, useEffect, useState } from "react";
import {
  addProjectHoliday,
  deleteProjectHoliday,
  getScheduleSettings,
  listProjectHolidays,
  updateScheduleSettings,
  type CreateHolidayInput,
  type HolidayEntry,
  type ProjectScheduleSettings,
  type UpdateScheduleSettingsInput,
} from "../../../../lib/desktop-api/cpm";
import { getErrorMessage } from "../../../../lib/tauri-bridge";

export function useScheduleSettings(projectId: string) {
  const [settings, setSettings] = useState<ProjectScheduleSettings | null>(null);
  const [holidays, setHolidays] = useState<HolidayEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, h] = await Promise.all([
        getScheduleSettings(projectId),
        listProjectHolidays(projectId),
      ]);
      setSettings(s);
      setHolidays(h);
      setError(null);
    } catch (err) {
      setError(getErrorMessage(err, "Failed to load schedule calendar settings."));
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const update = useCallback(async (input: UpdateScheduleSettingsInput) => {
    setSaving(true);
    setError(null);
    try {
      const next = await updateScheduleSettings(input);
      setSettings(next);
      return next;
    } catch (err) {
      setError(getErrorMessage(err, "Failed updating schedule settings."));
      return null;
    } finally {
      setSaving(false);
    }
  }, []);

  const addHoliday = useCallback(async (input: CreateHolidayInput) => {
    setError(null);
    try {
      const entry = await addProjectHoliday(input);
      setHolidays((prev) => [...prev, entry].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date)));
      return entry;
    } catch (err) {
      setError(getErrorMessage(err, "Failed adding holiday."));
      return null;
    }
  }, []);

  const removeHoliday = useCallback(
    async (holidayId: string) => {
      await deleteProjectHoliday(projectId, holidayId);
      setHolidays((prev) => prev.filter((h) => h.id !== holidayId));
    },
    [projectId]
  );

  return {
    settings,
    holidays,
    saving,
    error,
    reload: load,
    update,
    addHoliday,
    removeHoliday,
  };
}
