import { useCallback, useEffect, useRef, useState } from "react";
import {
  addProjectHoliday,
  addTaskDependencyDetailed,
  calculateProjectCpm,
  createScheduledTask,
  deleteProjectHoliday,
  getProjectSchedule,
  listScheduleNotifications,
  markScheduleNotificationRead,
  removeDependencyById,
  updateDependencyRelationship,
  updateScheduleSettings,
  updateTaskSchedule,
  type AddDependencyInput,
  type CPMProjectResult,
  type CreateHolidayInput,
  type CreateScheduledTaskInput,
  type ScheduleNotificationItem,
  type UpdateDependencyInput,
  type UpdateScheduleSettingsInput,
  type UpdateTaskScheduleInput,
} from "../../../../lib/desktop-api/cpm";
import { getErrorMessage } from "../../../../lib/tauri-bridge";

export interface UseProjectScheduleState {
  schedule: CPMProjectResult | null;
  notifications: ScheduleNotificationItem[];
  loading: boolean;
  recalculating: boolean;
  error: string | null;
  isStale: boolean;
  reload: (forceRecalculate?: boolean) => Promise<CPMProjectResult | null>;
  scheduleDebouncedRecalc: () => void;
  createActivity: (input: CreateScheduledTaskInput) => Promise<boolean>;
  updateActivity: (input: UpdateTaskScheduleInput) => Promise<boolean>;
  addDependency: (input: AddDependencyInput) => Promise<boolean>;
  updateDependency: (input: UpdateDependencyInput) => Promise<boolean>;
  removeDependency: (dependencyId: string) => Promise<boolean>;
  saveSettings: (input: UpdateScheduleSettingsInput) => Promise<boolean>;
  createHoliday: (input: CreateHolidayInput) => Promise<boolean>;
  removeHoliday: (holidayId: string) => Promise<boolean>;
  dismissNotification: (notificationId: string) => Promise<void>;
}

export function useProjectSchedule(
  projectId: string,
  onToast?: (message: string, type: "success" | "error" | "info" | "warning") => void
): UseProjectScheduleState {
  const [schedule, setSchedule] = useState<CPMProjectResult | null>(null);
  const [notifications, setNotifications] = useState<ScheduleNotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [recalculating, setRecalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isStale, setIsStale] = useState(false);

  const reqSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);
  const toastedVersionsRef = useRef<Set<string>>(new Set());

  const reload = useCallback(
    async (forceRecalculate = false): Promise<CPMProjectResult | null> => {
      const reqId = ++reqSeqRef.current;
      if (!schedule) {
        setLoading(true);
      } else {
        setRecalculating(true);
      }

      try {
        const result = forceRecalculate
          ? await calculateProjectCpm(projectId, true)
          : await getProjectSchedule(projectId);

        if (reqId !== reqSeqRef.current) {
          return null;
        }

        setSchedule(result);
        setError(result.is_valid ? null : result.validation_error);
        setIsStale(false);

        try {
          const notifs = await listScheduleNotifications(projectId);
          if (reqId === reqSeqRef.current) {
            setNotifications(notifs);
            const verKey = `${projectId}:${result.schedule_version}`;
            if (!toastedVersionsRef.current.has(verKey) && result.tasks.length > 0) {
              toastedVersionsRef.current.add(verKey);
              if (result.deadline_violated && result.deadline_buffer_minutes !== null) {
                const daysLate = Math.abs(
                  result.deadline_buffer_minutes /
                    Math.max(1, result.settings.working_minutes_per_day)
                ).toFixed(1);
                onToast?.(
                  `Project forecast finishes ${daysLate} working days past submission deadline.`,
                  "warning"
                );
              }
            }
          }
        } catch {
          // Non-fatal if notifications query fails
        }

        return result;
      } catch (err) {
        if (reqId !== reqSeqRef.current) return null;
        const msg = getErrorMessage(err, "Failed to compute project schedule.");
        setError(msg);
        if (schedule) {
          setIsStale(true);
        }
        return null;
      } finally {
        if (reqId === reqSeqRef.current) {
          setLoading(false);
          setRecalculating(false);
        }
      }
    },
    [projectId, schedule, onToast]
  );

  const scheduleDebouncedRecalc = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      void reload(true);
    }, 280);
  }, [reload]);

  useEffect(() => {
    setSchedule(null);
    setError(null);
    setIsStale(false);
    void reload(false);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      reqSeqRef.current += 1;
    };
    // Intentionally keyed only to projectId on mount/switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const createActivity = useCallback(
    async (input: CreateScheduledTaskInput): Promise<boolean> => {
      try {
        await createScheduledTask(input);
        await reload(true);
        onToast?.("Activity added to schedule.", "success");
        return true;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Could not create scheduled activity."), "error");
        return false;
      }
    },
    [reload, onToast]
  );

  const updateActivity = useCallback(
    async (input: UpdateTaskScheduleInput): Promise<boolean> => {
      try {
        await updateTaskSchedule(input);
        scheduleDebouncedRecalc();
        return true;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Failed updating task schedule."), "error");
        return false;
      }
    },
    [scheduleDebouncedRecalc, onToast]
  );

  const addDependency = useCallback(
    async (input: AddDependencyInput): Promise<boolean> => {
      try {
        await addTaskDependencyDetailed(input);
        await reload(true);
        onToast?.("Dependency link added.", "success");
        return true;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Could not create dependency link."), "error");
        return false;
      }
    },
    [reload, onToast]
  );

  const updateDependency = useCallback(
    async (input: UpdateDependencyInput): Promise<boolean> => {
      try {
        await updateDependencyRelationship(input);
        await reload(true);
        onToast?.("Dependency relationship updated.", "success");
        return true;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Could not update dependency."), "error");
        return false;
      }
    },
    [reload, onToast]
  );

  const removeDependency = useCallback(
    async (dependencyId: string): Promise<boolean> => {
      try {
        await removeDependencyById(dependencyId);
        await reload(true);
        onToast?.("Dependency removed.", "info");
        return true;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Could not remove dependency."), "error");
        return false;
      }
    },
    [reload, onToast]
  );

  const saveSettings = useCallback(
    async (input: UpdateScheduleSettingsInput): Promise<boolean> => {
      try {
        await updateScheduleSettings(input);
        await reload(true);
        onToast?.("Working calendar settings saved.", "success");
        return true;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Invalid calendar settings."), "error");
        return false;
      }
    },
    [reload, onToast]
  );

  const createHoliday = useCallback(
    async (input: CreateHolidayInput): Promise<boolean> => {
      try {
        await addProjectHoliday(input);
        await reload(true);
        onToast?.("Holiday added to project calendar.", "success");
        return true;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Could not add holiday."), "error");
        return false;
      }
    },
    [reload, onToast]
  );

  const removeHoliday = useCallback(
    async (holidayId: string): Promise<boolean> => {
      try {
        await deleteProjectHoliday(projectId, holidayId);
        await reload(true);
        onToast?.("Holiday removed.", "info");
        return true;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Could not remove holiday."), "error");
        return false;
      }
    },
    [projectId, reload, onToast]
  );

  const dismissNotification = useCallback(async (notificationId: string) => {
    try {
      await markScheduleNotificationRead(notificationId);
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n))
      );
    } catch {
      // ignore
    }
  }, []);

  return {
    schedule,
    notifications,
    loading,
    recalculating,
    error,
    isStale,
    reload,
    scheduleDebouncedRecalc,
    createActivity,
    updateActivity,
    addDependency,
    updateDependency,
    removeDependency,
    saveSettings,
    createHoliday,
    removeHoliday,
    dismissNotification,
  };
}
