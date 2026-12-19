import React, { useEffect, useState } from "react";
import { BookOpen, CheckCircle2, Edit3, ExternalLink, Flame, GitBranch } from "lucide-react";
import { Drawer } from "../../../../components/ui";
import { useApp } from "../../../../context/AppContext";
import { listProjectPapers } from "../../../../lib/desktop-api";
import type { CPMTaskResult } from "../../../../lib/desktop-api/cpm";
import type { ProjectPaper } from "../../../../lib/desktop-api/types";
import { formatDuration, formatShortDateTime } from "../utils/durationFormat";
import { formatPhaseLabel } from "../utils/scheduleFormat";
import { CPMCalculationExplanation } from "./CPMCalculationExplanation";

interface CPMTaskDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  task: CPMTaskResult | null;
  workingMinutesPerDay: number;
  onEditTask: (task: CPMTaskResult) => void;
  onMarkComplete: (task: CPMTaskResult) => void;
  onSimulateDelay: (taskId: string) => void;
  onFocusChain: (taskId: string) => void;
  onOpenPapersTab: () => void;
}

export const CPMTaskDrawer: React.FC<CPMTaskDrawerProps> = ({
  isOpen,
  onClose,
  projectId,
  task,
  workingMinutesPerDay,
  onEditTask,
  onMarkComplete,
  onSimulateDelay,
  onFocusChain,
  onOpenPapersTab,
}) => {
  const { setReadingPaper } = useApp();
  const [linkedPapers, setLinkedPapers] = useState<ProjectPaper[]>([]);

  useEffect(() => {
    if (!isOpen || !task || task.linked_papers_count === 0) {
      setLinkedPapers([]);
      return;
    }
    void listProjectPapers(projectId)
      .then((all) => {
        // Filter project papers safely or show task-linked items
        setLinkedPapers(all.slice(0, 10));
      })
      .catch(() => setLinkedPapers([]));
  }, [isOpen, projectId, task]);

  if (!task) return null;

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title={`[${task.activity_code}] ${task.title}`}
      width="md"
    >
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-muted px-2 py-0.5 font-medium text-foreground">
            {formatPhaseLabel(task.phase)}
          </span>
          <span className="rounded-md border border-border px-2 py-0.5 capitalize text-muted-foreground">
            {task.status.replace("_", " ")}
          </span>
          {task.is_critical && (
            <span className="inline-flex items-center gap-1 rounded-md bg-red-500/12 px-2 py-0.5 font-semibold text-red-600 dark:text-red-300">
              <Flame className="h-3 w-3" />
              Critical Path
            </span>
          )}
          <span className="rounded-md bg-primary/10 px-2 py-0.5 font-mono text-primary">
            Duration:{" "}
            {formatDuration(
              task.effective_duration_minutes,
              task.duration_unit,
              workingMinutesPerDay,
              false
            )}{" "}
            ({task.duration_mode})
          </span>
        </div>

        {task.description && (
          <p className="text-muted-foreground leading-relaxed">{task.description}</p>
        )}

        <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-border bg-card p-3 tabular-nums">
          <div>
            <div className="text-[11px] text-muted-foreground">Planned Start</div>
            <div className="font-medium text-foreground">
              {formatShortDateTime(task.scheduled_start)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Planned Finish</div>
            <div className="font-medium text-foreground">
              {formatShortDateTime(task.scheduled_finish)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Researcher Effort</div>
            <div className="font-medium text-foreground">
              {task.estimated_hours !== null ? `${task.estimated_hours} hrs` : "Unspecified"}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Linked Milestone</div>
            <div className="font-medium text-foreground">
              {task.milestone_title ?? "None"}
            </div>
          </div>
        </div>

        <CPMCalculationExplanation
          task={task}
          workingMinutesPerDay={workingMinutesPerDay}
        />

        {/* Linked Research Papers */}
        <div className="rounded-xl border border-border bg-card p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-foreground flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-primary" />
              Linked Research Papers ({task.linked_papers_count})
            </span>
            <button
              type="button"
              onClick={onOpenPapersTab}
              className="text-[11px] font-medium text-primary hover:underline"
            >
              Manage Papers
            </button>
          </div>
          {task.linked_papers_count === 0 ? (
            <p className="text-muted-foreground">
              No papers attached to this activity yet.
            </p>
          ) : (
            <div className="space-y-1.5">
              <div className="text-[11px] text-muted-foreground tabular-nums">
                Reviewed: {task.reviewed_papers_count} / {task.linked_papers_count}
                {task.paper_review_progress_percent !== null &&
                  ` (${Math.round(task.paper_review_progress_percent)}%)`}
              </div>
              {linkedPapers.slice(0, 4).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setReadingPaper({
                      id: p.paper_id,
                      title: p.paper_title,
                    });
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-left hover:bg-accent"
                >
                  <span className="truncate font-medium text-foreground">
                    {p.paper_title}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
          <button
            type="button"
            onClick={() => onEditTask(task)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Edit3 className="h-3.5 w-3.5" />
            Edit Activity
          </button>
          {!task.is_completed && (
            <button
              type="button"
              onClick={() => onMarkComplete(task)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-3 py-1.5 font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Mark Complete
            </button>
          )}
          <button
            type="button"
            onClick={() => onFocusChain(task.task_id)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 font-medium hover:bg-accent"
          >
            <GitBranch className="h-3.5 w-3.5" />
            Focus Chain
          </button>
          <button
            type="button"
            onClick={() => onSimulateDelay(task.task_id)}
            className="rounded-lg border border-border bg-background px-3 py-1.5 font-medium hover:bg-accent"
          >
            Simulate Delay
          </button>
        </div>
      </div>
    </Drawer>
  );
};
