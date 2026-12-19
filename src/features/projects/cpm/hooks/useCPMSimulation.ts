import { useCallback, useEffect, useState } from "react";
import {
  applyScheduleSimulation,
  deleteSimulationScenario,
  listSimulationScenarios,
  saveSimulationScenario,
  simulateScheduleChanges,
  type CPMProjectResult,
  type SavedSimulationScenario,
  type SimulationChange,
  type SimulationDiffResult,
} from "../../../../lib/desktop-api/cpm";
import { getErrorMessage } from "../../../../lib/tauri-bridge";

export function useCPMSimulation(
  projectId: string,
  activeSchedule: CPMProjectResult | null,
  onApplied: (next: CPMProjectResult) => void,
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void
) {
  const [changes, setChanges] = useState<SimulationChange[]>([]);
  const [diffResult, setDiffResult] = useState<SimulationDiffResult | null>(null);
  const [scenarios, setScenarios] = useState<SavedSimulationScenario[]>([]);
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const loadScenarios = useCallback(async () => {
    try {
      const list = await listSimulationScenarios(projectId);
      setScenarios(list);
    } catch {
      setScenarios([]);
    }
  }, [projectId]);

  useEffect(() => {
    void loadScenarios();
  }, [loadScenarios]);

  const runSimulation = useCallback(
    async (nextChanges: SimulationChange[]) => {
      if (!activeSchedule || nextChanges.length === 0) {
        setDiffResult(null);
        setSimError(null);
        return;
      }
      setRunning(true);
      setSimError(null);
      try {
        const diff = await simulateScheduleChanges({
          project_id: projectId,
          base_schedule_version: activeSchedule.schedule_version,
          changes: nextChanges,
        });
        setDiffResult(diff);
      } catch (err) {
        setSimError(getErrorMessage(err, "What-If simulation failed."));
      } finally {
        setRunning(false);
      }
    },
    [projectId, activeSchedule]
  );

  const upsertChange = useCallback(
    (change: SimulationChange) => {
      const next = [...changes, change];
      setChanges(next);
      void runSimulation(next);
    },
    [changes, runSimulation]
  );

  const resetSimulation = useCallback(() => {
    setChanges([]);
    setDiffResult(null);
    setSimError(null);
  }, []);

  const saveNamedScenario = useCallback(
    async (name: string, description?: string) => {
      if (!activeSchedule || changes.length === 0) return;
      try {
        await saveSimulationScenario({
          project_id: projectId,
          name,
          description: description ?? null,
          base_schedule_version: activeSchedule.schedule_version,
          changes,
        });
        await loadScenarios();
        onToast?.(`Saved scenario "${name}".`, "success");
      } catch (err) {
        onToast?.(getErrorMessage(err, "Failed saving scenario."), "error");
      }
    },
    [projectId, activeSchedule, changes, loadScenarios, onToast]
  );

  const loadScenario = useCallback(
    (scenario: SavedSimulationScenario) => {
      setChanges(scenario.changes);
      void runSimulation(scenario.changes);
    },
    [runSimulation]
  );

  const removeScenario = useCallback(
    async (id: string) => {
      await deleteSimulationScenario(id);
      await loadScenarios();
    },
    [loadScenarios]
  );

  const applyToProject = useCallback(async () => {
    if (!activeSchedule || changes.length === 0) return false;
    setApplying(true);
    try {
      const nextSchedule = await applyScheduleSimulation({
        project_id: projectId,
        base_schedule_version: activeSchedule.schedule_version,
        changes,
      });
      setChanges([]);
      setDiffResult(null);
      onApplied(nextSchedule);
      onToast?.("What-If scenario applied transactionally.", "success");
      return true;
    } catch (err) {
      const msg = getErrorMessage(err, "Could not apply simulation scenario.");
      setSimError(msg);
      onToast?.(msg, "error");
      return false;
    } finally {
      setApplying(false);
    }
  }, [projectId, activeSchedule, changes, onApplied, onToast]);

  return {
    changes,
    diffResult,
    scenarios,
    running,
    applying,
    simError,
    upsertChange,
    setChanges,
    runSimulation,
    resetSimulation,
    saveNamedScenario,
    loadScenario,
    removeScenario,
    applyToProject,
  };
}
