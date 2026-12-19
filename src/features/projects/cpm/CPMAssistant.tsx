import React, { useEffect, useState } from "react";
import { Check, RefreshCw, ShieldCheck, Trash2, Wand2 } from "lucide-react";
import {
  aiExplainCpmInsights,
  aiGenerateCpmSchedule,
  applyCpmResearchTemplate,
  type CPMProjectResult,
  type CpmAiInsightsResult,
  type CpmAiProposedActivity,
  type CpmAiScheduleProposal,
  type TemplateActivitySpec,
} from "../../../lib/desktop-api/cpm";
import { getErrorMessage } from "../../../lib/tauri-bridge";
import { formatDuration, parseDurationToMinutes } from "./utils/durationFormat";
import { formatPhaseLabel } from "./utils/scheduleFormat";

interface CPMAssistantProps {
  schedule: CPMProjectResult;
  initialInsights?: CpmAiInsightsResult | null;
  onInsightsUpdated?: (next: CpmAiInsightsResult) => void;
  onImported: () => void;
  onSimulateSuggestion?: (taskId: string) => void;
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void;
}

export const CPMAssistant: React.FC<CPMAssistantProps> = ({
  schedule,
  initialInsights,
  onInsightsUpdated,
  onImported,
  onSimulateSuggestion,
  onToast,
}) => {
  const [prompt, setPrompt] = useState(
    "Build a structured research schedule from literature review through manuscript submission, identifying parallel activities."
  );
  const [targetDays, setTargetDays] = useState("45");
  const [includePaperTitles, setIncludePaperTitles] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [proposal, setProposal] = useState<CpmAiScheduleProposal | null>(null);
  const [editableActivities, setEditableActivities] = useState<CpmAiProposedActivity[]>([]);
  const [importing, setImporting] = useState(false);

  const [insights, setInsights] = useState<CpmAiInsightsResult | null>(initialInsights ?? null);
  const [loadingInsights, setLoadingInsights] = useState(false);

  const dayMins = schedule.settings.working_minutes_per_day;

  const refreshInsights = async () => {
    setLoadingInsights(true);
    try {
      const res = await aiExplainCpmInsights(schedule.project_id);
      setInsights(res);
      onInsightsUpdated?.(res);
    } catch {
      // ignore cleanly
    } finally {
      setLoadingInsights(false);
    }
  };

  useEffect(() => {
    if (initialInsights) {
      setInsights(initialInsights);
      return;
    }
    void refreshInsights();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule.project_id, schedule.schedule_version, initialInsights]);

  const handleGenerateProposal = async () => {
    if (!prompt.trim()) return;
    setGenerating(true);
    try {
      const res = await aiGenerateCpmSchedule({
        project_id: schedule.project_id,
        user_prompt: prompt.trim(),
        target_days: targetDays.trim() ? Number(targetDays) : null,
        include_linked_paper_titles: includePaperTitles,
      });
      setProposal(res);
      setEditableActivities(res.activities);
    } catch (err) {
      onToast?.(getErrorMessage(err, "Schedule generation failed."), "error");
    } finally {
      setGenerating(false);
    }
  };

  const handleAcceptImport = async () => {
    if (!proposal || editableActivities.length === 0) return;
    setImporting(true);
    try {
      const specs: TemplateActivitySpec[] = editableActivities.map((a) => ({
        code: a.code,
        title: a.title,
        description: a.description,
        phase: a.phase,
        priority: a.priority,
        estimated_duration_minutes: a.is_milestone
          ? 0
          : parseDurationToMinutes(a.duration_value, a.duration_unit, dayMins),
        duration_unit: a.duration_unit,
        predecessors: a.predecessors.filter((p) =>
          editableActivities.some((x) => x.code === p)
        ),
        dependency_type: a.dependency_type,
        lag_minutes: a.lag_minutes,
        is_milestone: a.is_milestone,
      }));
      await applyCpmResearchTemplate({
        project_id: schedule.project_id,
        template_id: "ai_schedule_proposal",
        idempotency_token: `ai_${Date.now()}`,
        activities: specs,
      });
      setProposal(null);
      setEditableActivities([]);
      onToast?.(`Imported ${specs.length} validated activities into project schedule.`, "success");
      onImported();
    } catch (err) {
      onToast?.(getErrorMessage(err, "Failed importing validated proposal."), "error");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* AI Schedule Generator + Schema Preview */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Wand2 className="h-4 w-4 text-primary" />
              Generate Research Schedule Proposal
            </h3>
            <span className="inline-flex items-center gap-1 text-[10px] text-success">
              <ShieldCheck className="h-3.5 w-3.5" />
              Privacy & DAG Guarded
            </span>
          </div>

          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe your research timeline, completed steps (e.g. 'dataset collected'), and horizon..."
            className="w-full rounded-lg border border-border bg-background p-2.5 text-foreground"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5">
                <span className="text-muted-foreground">Target Days</span>
                <input
                  type="number"
                  min={1}
                  value={targetDays}
                  onChange={(e) => setTargetDays(e.target.value)}
                  className="w-16 rounded-lg border border-border bg-background px-2 py-1 tabular-nums"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includePaperTitles}
                  onChange={(e) => setIncludePaperTitles(e.target.checked)}
                />
                <span className="text-muted-foreground">Include linked paper titles (privacy-checked)</span>
              </label>
            </div>

            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerateProposal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              <Wand2 className="h-3.5 w-3.5" />
              {generating ? "Generating..." : "Generate Plan"}
            </button>
          </div>

          {proposal && (
            <div className="space-y-3 border-t border-border pt-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">
                  Proposal Preview ({proposal.provider_label})
                </span>
                {proposal.preview_schedule && (
                  <span className="rounded bg-primary/10 px-2 py-0.5 font-mono text-primary">
                    Rust CPM Preview:{" "}
                    {formatDuration(
                      proposal.preview_schedule.project_duration_minutes,
                      "days",
                      dayMins
                    )}
                  </span>
                )}
              </div>

              <div className="max-h-60 overflow-auto rounded-lg border border-border">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-muted text-[10px] text-muted-foreground sticky top-0">
                    <tr>
                      <th className="px-2 py-1.5">Code</th>
                      <th className="px-2 py-1.5">Activity</th>
                      <th className="px-2 py-1.5">Phase</th>
                      <th className="px-2 py-1.5">Preds</th>
                      <th className="px-2 py-1.5 w-16">Days</th>
                      <th className="px-2 py-1.5 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {editableActivities.map((act, idx) => (
                      <tr key={act.code}>
                        <td className="px-2 py-1 font-mono font-semibold text-primary">
                          {act.code}
                        </td>
                        <td className="px-2 py-1 font-medium">{act.title}</td>
                        <td className="px-2 py-1 text-muted-foreground">
                          {formatPhaseLabel(act.phase)}
                        </td>
                        <td className="px-2 py-1 font-mono text-muted-foreground">
                          {act.predecessors.join(", ") || "—"}
                        </td>
                        <td className="px-2 py-1">
                          <input
                            type="number"
                            min={0}
                            value={act.duration_value}
                            onChange={(e) => {
                              const v = Math.max(0, Number(e.target.value || "0"));
                              setEditableActivities((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, duration_value: v } : x
                                )
                              );
                            }}
                            className="w-12 rounded border border-border bg-background px-1 py-0.5 tabular-nums"
                          />
                        </td>
                        <td className="px-2 py-1">
                          <button
                            type="button"
                            onClick={() =>
                              setEditableActivities((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setProposal(null);
                    setEditableActivities([]);
                  }}
                  className="rounded-lg border border-border px-3 py-1.5 hover:bg-accent"
                >
                  Reject
                </button>
                <button
                  type="button"
                  disabled={importing || editableActivities.length === 0}
                  onClick={() => void handleAcceptImport()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-success px-3.5 py-1.5 font-medium text-white hover:bg-success disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  {importing ? "Importing..." : "Approve & Import Schedule"}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Simulator-Verified AI / Deterministic Insights */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Wand2 className="h-4 w-4 text-primary" />
              Schedule Intelligence & Bottleneck Recovery
            </h3>
            <button
              type="button"
              onClick={() => void refreshInsights()}
              disabled={loadingInsights}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 hover:bg-accent"
            >
              <RefreshCw className={`h-3 w-3 ${loadingInsights ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          {insights && (
            <div className="space-y-3">
              <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-1">
                <div className="text-[10px] font-mono text-muted-foreground">
                  Source: {insights.provider_label}
                </div>
                <p className="text-foreground leading-relaxed">{insights.summary}</p>
                {insights.deterministic_fallback_note && (
                  <p className="text-[11px] text-muted-foreground">
                    {insights.deterministic_fallback_note}
                  </p>
                )}
              </div>

              {insights.verified_optimizations.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-foreground">
                    Simulator-Verified Compression Options
                  </div>
                  {insights.verified_optimizations.map((opt, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-success/35 bg-success/10 p-2.5 flex items-start justify-between gap-2"
                    >
                      <div className="space-y-0.5">
                        <div className="font-semibold text-success">
                          {opt.title}
                        </div>
                        <p className="text-[11px] text-success/90">
                          {opt.explanation}
                        </p>
                      </div>
                      {opt.target_task_id && onSimulateSuggestion && (
                        <button
                          type="button"
                          onClick={() => onSimulateSuggestion(opt.target_task_id!)}
                          className="shrink-0 rounded border border-success/30 bg-background px-2 py-1 font-medium text-success hover:bg-success/20"
                        >
                          Simulate
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {insights.bottleneck_analysis.length > 0 && (
                <div className="space-y-1">
                  <div className="font-semibold text-foreground">Bottleneck Analysis</div>
                  <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                    {insights.bottleneck_analysis.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                </div>
              )}

              {insights.weekly_plan.length > 0 && (
                <div className="space-y-1">
                  <div className="font-semibold text-foreground">Weekly Research Execution Plan</div>
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {insights.weekly_plan.map((w, i) => (
                      <div key={i} className="rounded bg-muted/40 px-2.5 py-1.5 text-[11px]">
                        {w}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
