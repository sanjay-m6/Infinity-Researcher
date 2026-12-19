import React, { useEffect, useState } from "react";
import {
  Wand2,
  X,
  CheckCircle2,
  Clock,
  Calendar,
  AlertTriangle,
  Trash2,
  Loader2,
  ListChecks,
} from "lucide-react";
import {
  AiProjectPlanProposal,
  generateAiProjectPlan,
  applyAiProjectPlan,
  ApplyPlanInput,
  ProposedMilestone,
} from "../../../lib/desktop-api";
import { Button } from "../../../components/ui/Button";
import { Modal } from "../../../components/ui/Modal";

interface AiProjectPlannerModalProps {
  projectId: string;
  projectTitle: string;
  isOpen: boolean;
  onClose: () => void;
  onPlanApplied: () => void;
}

export const AiProjectPlannerModal: React.FC<AiProjectPlannerModalProps> = ({
  projectId,
  projectTitle,
  isOpen,
  onClose,
  onPlanApplied,
}) => {
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [proposal, setProposal] = useState<AiProjectPlanProposal | null>(null);
  const [selectedMilestones, setSelectedMilestones] = useState<ProposedMilestone[]>([]);
  const [planToken, setPlanToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setProposal(null);
      setSelectedMilestones([]);
      setPlanToken(null);
      setError(null);
      setLoading(false);
      setApplying(false);
    }
  }, [isOpen, projectId]);

  if (!isOpen) return null;

  const handleGenerate = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await generateAiProjectPlan(projectId);
      setProposal(res);
      setSelectedMilestones(
        res.milestones.map((m) => ({
          ...m,
          tasks: m.tasks.map((t) => ({
            ...t,
            prerequisite_indexes: [...(t.prerequisite_indexes || [])],
          })),
        }))
      );
      setPlanToken(`aiplan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    } catch (err: any) {
      console.error("Failed to generate AI plan:", err);
      setError(
        err?.message ||
          "Failed to generate research plan. Please ensure AI providers are configured."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleApplyPlan = async () => {
    if (!proposal || selectedMilestones.length === 0 || applying) return;

    try {
      setApplying(true);
      setError(null);

      const input: ApplyPlanInput = {
        project_id: projectId,
        milestones: selectedMilestones,
        idempotency_token: planToken || undefined,
      };

      await applyAiProjectPlan(input);
      onPlanApplied();
      onClose();
    } catch (err: any) {
      console.error("Failed to apply plan:", err);
      setError(err?.message || "Failed to apply plan to project.");
    } finally {
      setApplying(false);
    }
  };

  const handleToggleTask = (mIndex: number, tIndex: number) => {
    setSelectedMilestones((prev) =>
      prev.map((milestone, idx) => {
        if (idx !== mIndex) return milestone;
        const nextTasks = milestone.tasks
          .filter((_, ti) => ti !== tIndex)
          .map((task) => ({
            ...task,
            prerequisite_indexes: (task.prerequisite_indexes || [])
              .filter((pIdx) => pIdx !== tIndex)
              .map((pIdx) => (pIdx > tIndex ? pIdx - 1 : pIdx)),
          }));
        return { ...milestone, tasks: nextTasks };
      })
    );
  };

  const handleRemoveMilestone = (mIndex: number) => {
    setSelectedMilestones((prev) => prev.filter((_, idx) => idx !== mIndex));
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="4xl"
      title="AI project planner"
      description={`Project: ${projectTitle}`}
      bodyClassName="flex-1 min-h-0 overflow-y-auto p-6 space-y-6"
      footer={
        <div className="flex items-center justify-between w-full gap-3">
          <div>
            {proposal && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleGenerate}
                disabled={loading || applying}
                className="text-xs"
              >
                Regenerate proposal
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={applying}
            >
              Cancel
            </Button>
            {proposal && (
              <Button
                type="button"
                size="sm"
                onClick={handleApplyPlan}
                disabled={applying || selectedMilestones.length === 0}
              >
                {applying ? "Applying..." : "Approve and apply plan"}
              </Button>
            )}
          </div>
        </div>
      }
    >
      {error && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-destructive-muted border border-destructive/25 text-destructive text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span>{error}</span>
        </div>
      )}

      {!proposal && !loading && (
        <div className="text-center py-12 px-4 space-y-4">
          <div className="w-12 h-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
            <ListChecks className="w-6 h-6" strokeWidth={1.5} />
          </div>
          <div className="max-w-md mx-auto">
            <h3 className="text-base font-semibold text-foreground">
              Generate structured research roadmap
            </h3>
            <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
              The planner analyzes your project objective, hypotheses, domain, and
              literature to propose chronological milestones, tasks, and estimated effort.
            </p>
          </div>
          <div>
            <Button
              type="button"
              onClick={handleGenerate}
              className="inline-flex items-center gap-2"
            >
              <Wand2 className="w-4 h-4" strokeWidth={1.5} />
              Generate plan
            </Button>
          </div>
        </div>
      )}

      {loading && (
        <div className="py-16 text-center space-y-3">
          <Loader2 className="animate-spin w-6 h-6 text-primary mx-auto" strokeWidth={1.5} />
          <p className="text-sm font-medium text-foreground">
            Synthesizing research questions into milestones and tasks...
          </p>
          <p className="text-xs text-muted-foreground">
            Grounding with domain structure and research workflows
          </p>
        </div>
      )}

      {proposal && !loading && (
        <div className="space-y-6">
          {/* Proposal Overview Banner */}
          <div className="p-4 rounded-xl bg-primary/5 border border-primary/20 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-foreground">
                Proposed research strategy
              </h4>
              {proposal.estimated_total_weeks && (
                <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-primary/10 text-primary tabular-nums">
                  Est. {proposal.estimated_total_weeks} weeks
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {proposal.methodology_strategy}
            </p>
            {proposal.recommended_paper_search_queries &&
              proposal.recommended_paper_search_queries.length > 0 && (
                <div className="pt-2 border-t border-border-subtle flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Recommended queries:
                  </span>
                  {proposal.recommended_paper_search_queries.map((q, idx) => (
                    <span
                      key={idx}
                      className="text-[11px] px-2 py-0.5 rounded-md bg-background border border-border text-foreground font-mono"
                    >
                      {q}
                    </span>
                  ))}
                </div>
              )}
          </div>

          {/* Milestones and Tasks Review */}
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-muted-foreground tabular-nums">
                Proposed milestones and tasks ({selectedMilestones.length} milestones,{" "}
                {selectedMilestones.reduce((acc, m) => acc + m.tasks.length, 0)} tasks)
              </h4>
              <span className="text-xs text-muted-foreground">
                Review and adjust tasks before approving
              </span>
            </div>

            <div className="space-y-4">
              {selectedMilestones.map((milestone, mIdx) => (
                <div
                  key={mIdx}
                  className="border border-border rounded-xl bg-card overflow-hidden"
                >
                  {/* Milestone Header */}
                  <div className="flex items-center justify-between px-4 py-3 bg-surface-muted border-b border-border">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-semibold w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center tabular-nums">
                        {mIdx + 1}
                      </span>
                      <div>
                        <div className="text-sm font-semibold text-foreground">
                          {milestone.title}
                        </div>
                        {milestone.description && (
                          <div className="text-xs text-muted-foreground">
                            {milestone.description}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {milestone.suggested_days_from_start !== undefined && (
                        <span className="text-[11px] text-muted-foreground flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3.5 h-3.5" strokeWidth={1.5} />
                          Day {milestone.suggested_days_from_start}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveMilestone(mIdx)}
                        className="p-1 text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                        aria-label={`Remove milestone ${milestone.title}`}
                        title="Remove milestone"
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>

                  {/* Milestone Tasks */}
                  <div className="divide-y divide-border-subtle p-2">
                    {milestone.tasks.map((task, tIdx) => (
                      <div
                        key={tIdx}
                        className="flex items-center justify-between p-2 rounded-lg hover:bg-muted transition-colors"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <CheckCircle2 className="w-4 h-4 text-primary shrink-0 mt-0.5" strokeWidth={1.5} />
                          <div>
                            <div className="text-xs font-medium text-foreground">
                              {task.title}
                            </div>
                            {task.description && (
                              <div className="text-[11px] text-muted-foreground line-clamp-1 mt-1">
                                {task.description}
                              </div>
                            )}
                            <div className="flex items-center gap-2 mt-1 flex-wrap">
                              <span className="text-[11px] px-2 py-0.5 rounded-md bg-muted text-muted-foreground font-medium capitalize">
                                {task.phase.replace(/_/g, " ")}
                              </span>
                              <span
                                className={`text-[11px] px-2 py-0.5 rounded-md font-medium capitalize ${
                                  task.priority === "critical"
                                    ? "bg-destructive-muted text-destructive"
                                    : task.priority === "high"
                                      ? "bg-warning-muted text-warning"
                                      : "bg-info-muted text-info"
                                }`}
                              >
                                {task.priority}
                              </span>
                              {task.estimated_hours && (
                                <span className="text-[11px] text-muted-foreground flex items-center gap-1 tabular-nums">
                                  <Clock className="w-3 h-3" strokeWidth={1.5} />
                                  {task.estimated_hours}h
                                </span>
                              )}
                              {task.prerequisite_indexes &&
                                task.prerequisite_indexes.length > 0 && (
                                  <span className="text-[11px] text-muted-foreground tabular-nums">
                                    Depends on #
                                    {task.prerequisite_indexes
                                      .map((i) => i + 1)
                                      .join(", #")}
                                  </span>
                                )}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleTask(mIdx, tIdx)}
                          className="p-1 text-muted-foreground hover:text-destructive transition-colors shrink-0 cursor-pointer"
                          aria-label={`Remove task ${task.title}`}
                          title="Remove task"
                        >
                          <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
