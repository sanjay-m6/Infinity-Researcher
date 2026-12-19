import React, { useEffect, useState } from "react";
import { BarChart3, Dice5, Info, Play, Square } from "lucide-react";
import {
  calculateProjectPert,
  cancelMonteCarloSimulation,
  runMonteCarloSimulation,
  type CPMProjectResult,
  type MonteCarloDistribution,
  type MonteCarloProgress,
  type MonteCarloResult,
  type PertProjectResult,
  type UpdateTaskScheduleInput,
} from "../../../lib/desktop-api/cpm";
import { getErrorMessage, isTauriEnvironment } from "../../../lib/tauri-bridge";
import { formatDuration, formatShortDate, parseDurationToMinutes } from "./utils/durationFormat";

interface CPMPertAnalysisProps {
  schedule: CPMProjectResult;
  onUpdateTask: (input: UpdateTaskScheduleInput) => Promise<boolean>;
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void;
}

export const CPMPertAnalysis: React.FC<CPMPertAnalysisProps> = ({
  schedule,
  onUpdateTask,
  onToast,
}) => {
  const [pert, setPert] = useState<PertProjectResult | null>(null);
  const [loadingPert, setLoadingPert] = useState(false);
  const [iterations, setIterations] = useState(2000);
  const [seed, setSeed] = useState(42);
  const [dist, setDist] = useState<MonteCarloDistribution>("beta_pert");
  const [mcRunId, setMcRunId] = useState<string | null>(null);
  const [mcProgress, setMcProgress] = useState<MonteCarloProgress | null>(null);
  const [mcResult, setMcResult] = useState<MonteCarloResult | null>(null);
  const [mcError, setMcError] = useState<string | null>(null);

  const dayMins = schedule.settings.working_minutes_per_day;

  const loadPert = async () => {
    setLoadingPert(true);
    try {
      const res = await calculateProjectPert(schedule.project_id);
      setPert(res);
    } catch (err) {
      onToast?.(getErrorMessage(err, "PERT calculation error."), "error");
    } finally {
      setLoadingPert(false);
    }
  };

  useEffect(() => {
    void loadPert();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule.project_id, schedule.schedule_version]);

  useEffect(() => {
    if (!isTauriEnvironment()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<MonteCarloProgress>("cpm:monte_carlo_progress", (ev) => {
          if (ev.payload.project_id === schedule.project_id) {
            setMcProgress(ev.payload);
          }
        })
      )
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [schedule.project_id]);

  const handleStartMonteCarlo = async () => {
    const id = `mc_${Date.now()}`;
    setMcRunId(id);
    setMcError(null);
    setMcProgress({
      run_id: id,
      project_id: schedule.project_id,
      completed_iterations: 0,
      total_iterations: iterations,
      percentage: 0,
      status: "running",
    });
    try {
      const res = await runMonteCarloSimulation({
        project_id: schedule.project_id,
        run_id: id,
        iterations,
        seed,
        distribution: dist,
        target_duration_minutes: schedule.deadline_working_minutes,
      });
      setMcResult(res);
    } catch (err) {
      setMcError(getErrorMessage(err, "Monte Carlo simulation cancelled or failed."));
    } finally {
      setMcRunId(null);
    }
  };

  const handleCancelMonteCarlo = async () => {
    if (mcRunId) {
      await cancelMonteCarloSimulation(mcRunId).catch(() => {});
    }
  };

  const maxHistCount = mcResult
    ? Math.max(1, ...mcResult.histogram.map((b) => b.count))
    : 1;

  return (
    <div className="space-y-4 text-xs">
      {/* Classical Three-Point PERT Header KPIs */}
      {pert && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-border bg-card p-3.5 tabular-nums">
            <div className="text-[11px] text-muted-foreground">PERT Expected Duration (TE)</div>
            <div className="mt-1 text-lg font-bold text-foreground">
              {formatDuration(Math.round(pert.expected_duration_minutes), "days", dayMins)}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Path variance: {(pert.critical_path_variance_minutes_sq / (dayMins * dayMins)).toFixed(2)} d²
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-3.5 tabular-nums">
            <div className="text-[11px] text-muted-foreground">Critical Path Std Dev</div>
            <div className="mt-1 text-lg font-bold text-foreground">
              {(pert.critical_path_std_dev_minutes / dayMins).toFixed(2)} working days
            </div>
            <div className="text-[11px] text-muted-foreground">
              {pert.high_uncertainty_task_ids.length} high-uncertainty activity(ies)
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-3.5 tabular-nums">
            <div className="text-[11px] text-muted-foreground">Deadline Probability (Normal CDF)</div>
            <div className="mt-1 text-lg font-bold text-primary">
              {pert.deadline_probability !== null
                ? `${(pert.deadline_probability * 100).toFixed(1)}%`
                : "Set Target Deadline"}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {pert.z_score !== null ? `Z = ${pert.z_score.toFixed(2)}` : "No target window"}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-3.5 tabular-nums">
            <div className="text-[11px] text-muted-foreground">Model Active</div>
            <div className="mt-1 text-sm font-semibold text-foreground">
              {loadingPert ? "Updating..." : "PERT TE = (O + 4M + P) / 6"}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Edit O / M / P below cleanly
            </div>
          </div>
        </div>
      )}

      {/* Statistical Assumptions Notice */}
      {pert && (
        <div className="rounded-xl border border-info/30 bg-info/8 p-3 flex items-start gap-2 text-info">
          <Info className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold">Classical PERT Assumptions</div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px] opacity-90">
              {pert.assumptions.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Three-Point Activity Table */}
      {pert && (
        <div className="max-h-64 overflow-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left border-collapse tabular-nums">
            <thead className="sticky top-0 bg-muted text-[11px] font-semibold text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Code</th>
                <th className="px-3 py-2">Activity</th>
                <th className="px-3 py-2 w-24">Optimistic (d)</th>
                <th className="px-3 py-2 w-24">Most Likely (d)</th>
                <th className="px-3 py-2 w-24">Pessimistic (d)</th>
                <th className="px-3 py-2 text-right">Expected TE</th>
                <th className="px-3 py-2 text-right">Std Dev</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pert.tasks.map((pt) => (
                <tr key={pt.task_id} className={pt.is_on_selected_critical_path ? "bg-destructive/5" : ""}>
                  <td className="px-3 py-1.5 font-mono font-bold text-primary">
                    {pt.activity_code}
                  </td>
                  <td className="px-3 py-1.5 font-medium text-foreground">{pt.title}</td>
                  {(
                    [
                      ["optimistic_duration_minutes", pt.optimistic_minutes],
                      ["most_likely_duration_minutes", pt.most_likely_minutes],
                      ["pessimistic_duration_minutes", pt.pessimistic_minutes],
                    ] as const
                  ).map(([field, mins]) => (
                    <td key={field} className="px-3 py-1">
                      <input
                        key={`${field}_${mins}`}
                        type="number"
                        min={0}
                        step="0.5"
                        defaultValue={(mins / dayMins).toFixed(1)}
                        onBlur={(e) => {
                          const v = Math.max(0, Number(e.target.value || "0"));
                          const nextMins = parseDurationToMinutes(v, "days", dayMins);
                          if (nextMins === mins) return;
                          const o = field === "optimistic_duration_minutes" ? nextMins : pt.optimistic_minutes;
                          const m = field === "most_likely_duration_minutes" ? nextMins : pt.most_likely_minutes;
                          const p = field === "pessimistic_duration_minutes" ? nextMins : pt.pessimistic_minutes;
                          if (o <= m && m <= p) {
                            void onUpdateTask({
                              task_id: pt.task_id,
                              optimistic_duration_minutes: o,
                              most_likely_duration_minutes: m,
                              pessimistic_duration_minutes: p,
                            }).then(() => loadPert());
                          } else {
                            onToast?.("Must satisfy 0 <= Optimistic <= Most Likely <= Pessimistic.", "error");
                          }
                        }}
                        className="w-16 rounded border border-border bg-background px-1.5 py-0.5 text-right"
                      />
                    </td>
                  ))}
                  <td className="px-3 py-1.5 text-right font-semibold">
                    {(pt.expected_minutes / dayMins).toFixed(2)}d
                  </td>
                  <td className="px-3 py-1.5 text-right text-muted-foreground">
                    {(pt.std_dev_minutes / dayMins).toFixed(2)}d
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Monte Carlo Simulation Runner & Histogram */}
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Dice5 className="h-4 w-4 text-primary" />
              Monte Carlo Multi-Path Risk Simulation
            </h3>
            <p className="text-muted-foreground">
              Full DAG recalculation across every sample to capture shifting parallel critical paths.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              <span className="text-muted-foreground">Runs</span>
              <input
                type="number"
                min={100}
                max={25000}
                step={500}
                value={iterations}
                onChange={(e) => {
                  const n = Number(e.target.value || 1000);
                  setIterations(Math.min(50000, Math.max(100, Number.isFinite(n) ? n : 1000)));
                }}
                className="w-20 rounded-lg border border-border bg-background px-2 py-1 tabular-nums"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-muted-foreground">Seed</span>
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value || 42))}
                className="w-16 rounded-lg border border-border bg-background px-2 py-1 tabular-nums"
              />
            </label>
            <select
              value={dist}
              onChange={(e) => setDist(e.target.value as MonteCarloDistribution)}
              className="rounded-lg border border-border bg-background px-2 py-1"
            >
              <option value="beta_pert">Beta-PERT Distribution</option>
              <option value="triangular">Triangular Distribution</option>
            </select>

            {mcRunId ? (
              <button
                type="button"
                onClick={() => void handleCancelMonteCarlo()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-destructive px-3 py-1.5 font-medium text-white hover:bg-destructive"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartMonteCarlo()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary/90"
              >
                <Play className="h-3.5 w-3.5" />
                Run Simulation
              </button>
            )}
          </div>
        </div>

        {mcRunId && mcProgress && (
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
              <span>Sampling schedules ({mcProgress.completed_iterations}/{mcProgress.total_iterations})</span>
              <span>{Math.round(mcProgress.percentage)}%</span>
            </div>
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full bg-primary transition-colors duration-150"
                style={{ width: `${mcProgress.percentage}%` }}
              />
            </div>
          </div>
        )}

        {mcError && (
          <div className="rounded-lg border border-destructive/35 bg-destructive/10 p-2.5 text-destructive">
            {mcError}
          </div>
        )}

        {mcResult && (
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 tabular-nums">
              {(
                [
                  ["P50 Completion", mcResult.p50_minutes, mcResult.p50_date],
                  ["P80 Confidence", mcResult.p80_minutes, mcResult.p80_date],
                  ["P90 Confidence", mcResult.p90_minutes, mcResult.p90_date],
                  ["P95 Conservative", mcResult.p95_minutes, mcResult.p95_date],
                ] as const
              ).map(([lbl, mins, dt]) => (
                <div key={lbl} className="rounded-lg border border-border bg-background p-2.5">
                  <div className="text-[10px] text-muted-foreground">{lbl}</div>
                  <div className="text-sm font-bold text-foreground">
                    {formatDuration(mins, "days", dayMins)}
                  </div>
                  <div className="text-[10px] text-muted-foreground">{formatShortDate(dt)}</div>
                </div>
              ))}
              <div className="rounded-lg border border-border bg-background p-2.5">
                <div className="text-[10px] text-muted-foreground">Deadline Meet Rate</div>
                <div className="text-sm font-bold text-primary">
                  {mcResult.probability_meeting_target !== null
                    ? `${(mcResult.probability_meeting_target * 100).toFixed(1)}%`
                    : "No Target"}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {mcResult.iterations} runs in {mcResult.duration_ms}ms
                </div>
              </div>
            </div>

            {/* Histogram + Activity Criticality Index */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-lg border border-border bg-background p-3 space-y-2">
                <div className="font-semibold text-foreground flex items-center gap-1.5">
                  <BarChart3 className="h-3.5 w-3.5 text-primary" />
                  Simulated Project Duration Distribution
                </div>
                <div className="flex items-end gap-1.5 h-32 pt-2">
                  {mcResult.histogram.map((bin, i) => {
                    const pct = Math.max(4, Math.round((bin.count / maxHistCount) * 100));
                    return (
                      <div
                        key={i}
                        className="flex-1 flex flex-col items-center justify-end h-full"
                        title={`${(bin.range_start_minutes / dayMins).toFixed(1)}-${(
                          bin.range_end_minutes / dayMins
                        ).toFixed(1)}d: ${bin.count} runs (${(bin.frequency * 100).toFixed(1)}%)`}
                      >
                        <div
                          className="w-full rounded-t bg-primary/75 hover:bg-primary transition-colors"
                          style={{ height: `${pct}%` }}
                        />
                        <span className="mt-1 text-[9px] text-muted-foreground tabular-nums">
                          {Math.round(bin.range_start_minutes / dayMins)}d
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-lg border border-border bg-background p-3 space-y-2 max-h-48 overflow-y-auto">
                <div className="font-semibold text-foreground">
                  Activity Criticality Index (% runs critical)
                </div>
                <div className="space-y-1.5 tabular-nums">
                  {mcResult.task_criticality.slice(0, 8).map((tc) => (
                    <div key={tc.task_id} className="space-y-0.5">
                      <div className="flex justify-between text-[11px]">
                        <span className="truncate font-medium">
                          [{tc.activity_code}] {tc.title}
                        </span>
                        <span className="font-semibold text-foreground">
                          {(tc.criticality_index * 100).toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full bg-destructive/80"
                          style={{ width: `${Math.round(tc.criticality_index * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
