import React, { useEffect, useState } from "react";
import {
  Check,
  GitBranch,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
import type {
  CPMProjectResult,
  DurationUnit,
  SimulationChange,
} from "../../../lib/desktop-api/cpm";
import { useCPMSimulation } from "./hooks/useCPMSimulation";
import {
  convertMinutesToUnit,
  formatDuration,
  formatShortDate,
  parseDurationToMinutes,
} from "./utils/durationFormat";

interface CPMSimulatorProps {
  schedule: CPMProjectResult;
  preselectedTaskId?: string | null;
  onApplied: (nextSchedule: CPMProjectResult) => void;
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void;
}

export const CPMSimulator: React.FC<CPMSimulatorProps> = ({
  schedule,
  preselectedTaskId,
  onApplied,
  onToast,
}) => {
  const sim = useCPMSimulation(schedule.project_id, schedule, onApplied, onToast);
  const dayMins = schedule.settings.working_minutes_per_day;

  const [selectedTaskId, setSelectedTaskId] = useState<string>(
    preselectedTaskId ?? schedule.tasks[0]?.task_id ?? ""
  );
  const [unit, setUnit] = useState<DurationUnit>("days");
  const activeTask = schedule.tasks.find((t) => t.task_id === selectedTaskId);
  const currentDays = activeTask
    ? convertMinutesToUnit(activeTask.effective_duration_minutes, unit, dayMins)
    : 1;
  const [durationInput, setDurationInput] = useState<string>(String(currentDays));
  const [holidayDate, setHolidayDate] = useState("");
  const [holidayTitle, setHolidayTitle] = useState("Research Break");
  const [scenarioName, setScenarioName] = useState("");
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);

  useEffect(() => {
    if (preselectedTaskId && schedule.tasks.some((t) => t.task_id === preselectedTaskId)) {
      setSelectedTaskId(preselectedTaskId);
      const found = schedule.tasks.find((t) => t.task_id === preselectedTaskId);
      if (found) {
        setDurationInput(
          String(convertMinutesToUnit(found.effective_duration_minutes, unit, dayMins))
        );
      }
    }
  }, [preselectedTaskId, schedule.tasks, unit, dayMins]);

  const addDurationOverride = () => {
    if (!activeTask) return;
    const val = Number(durationInput || "0");
    if (Number.isNaN(val) || val < 0) return;
    const mins = parseDurationToMinutes(val, unit, dayMins);
    const filtered = sim.changes.filter(
      (c) => !(c.kind === "set_task_duration" && c.task_id === activeTask.task_id)
    );
    const next: SimulationChange[] = [
      ...filtered,
      {
        kind: "set_task_duration",
        task_id: activeTask.task_id,
        duration_minutes: mins,
        duration_unit: unit,
      },
    ];
    sim.setChanges(next);
    void sim.runSimulation(next);
  };

  const addDelayHoliday = () => {
    if (!holidayDate) return;
    const next: SimulationChange[] = [
      ...sim.changes,
      { kind: "add_holiday", holiday_date: holidayDate, title: holidayTitle || "Simulated Holiday" },
    ];
    sim.setChanges(next);
    void sim.runSimulation(next);
  };

  const diff = sim.diffResult;

  return (
    <div className="space-y-4 text-xs">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Controls Column */}
        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">What-If Controls</h3>
            <span className="rounded bg-info/12 px-2 py-0.5 text-[10px] font-medium text-info">
              Isolated Sandbox
            </span>
          </div>
          <p className="text-muted-foreground">
            Experiment safely without modifying the live project until you explicitly click Apply.
          </p>

          <div className="space-y-2 border-t border-border pt-3">
            <label className="block font-medium text-foreground">Activity to Simulate</label>
            <select
              value={selectedTaskId}
              onChange={(e) => {
                const tid = e.target.value;
                setSelectedTaskId(tid);
                const found = schedule.tasks.find((t) => t.task_id === tid);
                if (found) {
                  setDurationInput(
                    String(convertMinutesToUnit(found.effective_duration_minutes, unit, dayMins))
                  );
                }
              }}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            >
              {schedule.tasks.map((t) => (
                <option key={t.task_id} value={t.task_id}>
                  [{t.activity_code}] {t.title} ({formatDuration(t.effective_duration_minutes, "days", dayMins)})
                </option>
              ))}
            </select>

            {activeTask && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Simulated Duration</span>
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as DurationUnit)}
                    className="rounded border border-border bg-background px-1.5 py-0.5"
                  >
                    <option value="hours">Hours</option>
                    <option value="days">Days</option>
                    <option value="weeks">Weeks</option>
                  </select>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(30, Number(durationInput || 10) * 2)}
                  step={0.5}
                  value={Number(durationInput || 0)}
                  onChange={(e) => setDurationInput(e.target.value)}
                  className="w-full accent-primary"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={durationInput}
                    onChange={(e) => setDurationInput(e.target.value)}
                    className="w-24 rounded-lg border border-border bg-background px-2 py-1 tabular-nums text-foreground"
                  />
                  <button
                    type="button"
                    onClick={addDurationOverride}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Simulate Duration
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <label className="block font-medium text-foreground">Simulate Additional Holiday</label>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={holidayDate}
                onChange={(e) => setHolidayDate(e.target.value)}
                className="flex-1 rounded-lg border border-border bg-background px-2 py-1 text-foreground"
              />
              <button
                type="button"
                disabled={!holidayDate}
                onClick={addDelayHoliday}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 hover:bg-accent disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
            <input
              value={holidayTitle}
              onChange={(e) => setHolidayTitle(e.target.value)}
              placeholder="Holiday title"
              className="w-full rounded-lg border border-border bg-background px-2 py-1 text-foreground"
            />
          </div>

          {/* Pending Modifications List */}
          {sim.changes.length > 0 && (
            <div className="space-y-2 border-t border-border pt-3">
              <div className="flex items-center justify-between font-semibold text-foreground">
                <span>Queued Changes ({sim.changes.length})</span>
                <button
                  type="button"
                  onClick={sim.resetSimulation}
                  className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {sim.changes.map((c, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between rounded bg-muted/50 px-2 py-1 text-[11px]"
                  >
                    <span className="truncate font-mono">{c.kind.replace(/_/g, " ")}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = sim.changes.filter((_, i) => i !== idx);
                        sim.setChanges(next);
                        void sim.runSimulation(next);
                      }}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <input
                  value={scenarioName}
                  onChange={(e) => setScenarioName(e.target.value)}
                  placeholder="Scenario name..."
                  className="flex-1 rounded-lg border border-border bg-background px-2 py-1"
                />
                <button
                  type="button"
                  disabled={!scenarioName.trim()}
                  onClick={() => {
                    void sim.saveNamedScenario(scenarioName.trim());
                    setScenarioName("");
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 hover:bg-accent disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save
                </button>
              </div>

              <button
                type="button"
                disabled={sim.applying || Boolean(sim.simError)}
                onClick={() => setConfirmApplyOpen(true)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-success px-3 py-2 font-medium text-white hover:bg-success disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                {sim.applying ? "Applying Transaction..." : "Apply Scenario to Live Schedule"}
              </button>
            </div>
          )}

          {/* Saved Scenarios */}
          {sim.scenarios.length > 0 && (
            <div className="space-y-1.5 border-t border-border pt-3">
              <div className="font-semibold text-foreground">Saved Scenarios</div>
              {sim.scenarios.map((sc) => (
                <div
                  key={sc.id}
                  className="flex items-center justify-between rounded-lg border border-border bg-background px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => sim.loadScenario(sc)}
                    className="text-left min-w-0 flex-1"
                  >
                    <div className="font-medium text-foreground truncate">{sc.name}</div>
                    <div className="text-[10px] text-muted-foreground tabular-nums">
                      Delta: {sc.duration_delta_minutes >= 0 ? "+" : ""}
                      {formatDuration(sc.duration_delta_minutes, "days", dayMins)}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void sim.removeScenario(sc.id)}
                    className="text-muted-foreground hover:text-destructive p-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Comparison Output Column */}
        <div className="lg:col-span-2 space-y-3">
          {sim.simError && (
            <div className="rounded-xl border border-destructive/40 bg-destructive/12 p-3 text-destructive font-medium">
              {sim.simError}
            </div>
          )}

          {!diff ? (
            <div className="rounded-xl border border-dashed border-border bg-card/60 p-8 text-center text-muted-foreground">
              Select a task duration override, holiday, or saved scenario on the left to inspect
              critical path shifts and deadline impact.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-border bg-card p-3 tabular-nums">
                  <div className="text-[11px] text-muted-foreground">Original Duration</div>
                  <div className="mt-1 text-base font-semibold text-foreground">
                    {formatDuration(diff.original_duration_minutes, "days", dayMins)}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {formatShortDate(diff.original_finish)}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-card p-3 tabular-nums">
                  <div className="text-[11px] text-muted-foreground">Simulated Duration</div>
                  <div className="mt-1 text-base font-semibold text-foreground">
                    {formatDuration(diff.simulated_duration_minutes, "days", dayMins)}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {formatShortDate(diff.simulated_finish)}
                  </div>
                </div>
                <div
                  className={`rounded-xl border p-3 tabular-nums ${
                    diff.duration_delta_minutes > 0
                      ? "border-destructive/35 bg-destructive/10 text-destructive"
                      : diff.duration_delta_minutes < 0
                        ? "border-success/35 bg-success/10 text-success"
                        : "border-info/30 bg-info/10 text-info"
                  }`}
                >
                  <div className="text-[11px] opacity-85">Net Impact</div>
                  <div className="mt-1 text-base font-bold">
                    {diff.duration_delta_minutes > 0
                      ? `+${formatDuration(diff.duration_delta_minutes, "days", dayMins)} Delay`
                      : diff.duration_delta_minutes < 0
                        ? `-${formatDuration(Math.abs(diff.duration_delta_minutes), "days", dayMins)} Saved`
                        : "Unchanged"}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-card p-3 tabular-nums">
                  <div className="text-[11px] text-muted-foreground">Newly Critical</div>
                  <div className="mt-1 text-base font-semibold text-foreground">
                    {diff.newly_critical_task_ids.length}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Left CP: {diff.no_longer_critical_task_ids.length}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <GitBranch className="h-4 w-4 text-primary" />
                  Critical Path Comparison
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 font-mono text-[11px]">
                  <div className="rounded-lg bg-muted/40 p-2">
                    <span className="text-muted-foreground">Before:</span>{" "}
                    {diff.original_critical_path_codes.join(" -> ") || "None"}
                  </div>
                  <div className="rounded-lg bg-muted/40 p-2">
                    <span className="text-muted-foreground">Simulated:</span>{" "}
                    {diff.simulated_critical_path_codes.join(" -> ") || "None"}
                  </div>
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto rounded-xl border border-border bg-card">
                <table className="w-full text-left border-collapse tabular-nums">
                  <thead className="sticky top-0 bg-muted text-[11px] font-semibold text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Code</th>
                      <th className="px-3 py-2">Activity</th>
                      <th className="px-3 py-2 text-right">Orig EF</th>
                      <th className="px-3 py-2 text-right">Sim EF</th>
                      <th className="px-3 py-2 text-right">Float Delta</th>
                      <th className="px-3 py-2">Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {diff.task_diffs.map((td) => {
                      const cls =
                        td.status_tag === "delayed"
                          ? "bg-destructive/12 text-destructive"
                          : td.status_tag === "saved"
                            ? "bg-success/12 text-success"
                            : td.status_tag === "reduced_float"
                              ? "bg-warning/12 text-warning"
                              : "bg-info/10 text-info";
                      const floatDelta = td.simulated_total_float - td.original_total_float;
                      return (
                        <tr key={td.task_id}>
                          <td className="px-3 py-1.5 font-mono font-semibold text-primary">
                            {td.activity_code}
                          </td>
                          <td className="px-3 py-1.5 font-medium text-foreground">{td.title}</td>
                          <td className="px-3 py-1.5 text-right">
                            {formatDuration(td.original_ef, "days", dayMins)}
                          </td>
                          <td className="px-3 py-1.5 text-right font-semibold">
                            {formatDuration(td.simulated_ef, "days", dayMins)}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            {floatDelta >= 0 ? "+" : ""}
                            {formatDuration(floatDelta, "days", dayMins)}
                          </td>
                          <td className="px-3 py-1.5">
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${cls}`}>
                              {td.status_tag.replace("_", " ")}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        isOpen={confirmApplyOpen}
        onClose={() => setConfirmApplyOpen(false)}
        onConfirm={() => void sim.applyToProject()}
        title="Apply simulated scenario to live schedule?"
        message={`This transactionally writes ${sim.changes.length} simulated change(s) to the project's live CPM schedule. You can still capture a baseline first or revert manually later.`}
        confirmLabel="Apply to Live Schedule"
        isDestructive={false}
      />
    </div>
  );
};
