import React, { useEffect, useState } from "react";
import { BookOpen, Plus, Save } from "lucide-react";
import { Modal } from "../../../../components/ui";
import type {
  CPMProjectResult,
  CPMTaskResult,
  CreateScheduledTaskInput,
  DurationMode,
  DurationUnit,
  TaskConstraintType,
  UpdateTaskScheduleInput,
} from "../../../../lib/desktop-api/cpm";
import type { ProjectMilestone } from "../../../../lib/desktop-api/types";
import { convertMinutesToUnit, parseDurationToMinutes } from "../utils/durationFormat";
import { detectProposedCycle, validatePertTriple } from "../utils/scheduleValidation";

interface CPMTaskEditorProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  schedule: CPMProjectResult;
  milestones: ProjectMilestone[];
  editingTask: CPMTaskResult | null;
  defaultPredecessorIds?: string[];
  onCreateTask: (input: CreateScheduledTaskInput) => Promise<boolean>;
  onUpdateTask: (input: UpdateTaskScheduleInput) => Promise<boolean>;
  onAddDependency: (
    taskId: string,
    dependsOnTaskId: string
  ) => Promise<boolean>;
  onRemoveDependency?: (
    taskId: string,
    dependsOnTaskId: string
  ) => Promise<boolean>;
}

const PHASES = [
  { id: "planning", label: "Planning" },
  { id: "literature_review", label: "Literature Review" },
  { id: "methodology", label: "Methodology" },
  { id: "experimentation", label: "Experimentation" },
  { id: "writing", label: "Writing" },
  { id: "review", label: "Review & Submission" },
];

export const CPMTaskEditor: React.FC<CPMTaskEditorProps> = ({
  isOpen,
  onClose,
  projectId,
  schedule,
  milestones,
  editingTask,
  defaultPredecessorIds = [],
  onCreateTask,
  onUpdateTask,
  onAddDependency,
  onRemoveDependency,
}) => {
  const dayMins = schedule.settings.working_minutes_per_day;
  const isEdit = Boolean(editingTask);

  const [title, setTitle] = useState("");
  const [activityCode, setActivityCode] = useState("");
  const [description, setDescription] = useState("");
  const [phase, setPhase] = useState("experimentation");
  const [priority, setPriority] = useState("medium");
  const [status, setStatus] = useState("todo");
  const [durationUnit, setDurationUnit] = useState<DurationUnit>("days");
  const [durationValue, setDurationValue] = useState("1");
  const [remainingValue, setRemainingValue] = useState("");
  const [durationMode, setDurationMode] = useState<DurationMode>("working");
  const [estimatedHours, setEstimatedHours] = useState("");
  const [milestoneId, setMilestoneId] = useState("");
  const [isMilestone, setIsMilestone] = useState(false);
  const [includeInCpm, setIncludeInCpm] = useState(true);
  const [constraintType, setConstraintType] = useState<TaskConstraintType>("asap");
  const [constraintDate, setConstraintDate] = useState("");
  const [pertO, setPertO] = useState("");
  const [pertM, setPertM] = useState("");
  const [pertP, setPertP] = useState("");
  const [scheduleNotes, setScheduleNotes] = useState("");
  const [selectedPreds, setSelectedPreds] = useState<string[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const suggestNextCode = () => {
    const used = new Set(schedule.tasks.map((t) => t.activity_code.toUpperCase()));
    for (let c = 65; c <= 90; c++) {
      const cand = String.fromCharCode(c);
      if (!used.has(cand)) return cand;
    }
    return `ACT-${schedule.tasks.length + 1}`;
  };

  useEffect(() => {
    if (!isOpen) return;
    setValidationError(null);
    if (editingTask) {
      const u = editingTask.duration_unit;
      setTitle(editingTask.title);
      setActivityCode(editingTask.activity_code);
      setDescription(editingTask.description ?? "");
      setPhase(editingTask.phase);
      setPriority(editingTask.priority);
      setStatus(editingTask.status);
      setDurationUnit(u);
      setDurationValue(
        editingTask.planned_duration_minutes !== null
          ? String(convertMinutesToUnit(editingTask.planned_duration_minutes, u, dayMins))
          : ""
      );
      setRemainingValue(
        editingTask.remaining_duration_minutes !== null
          ? String(convertMinutesToUnit(editingTask.remaining_duration_minutes, u, dayMins))
          : ""
      );
      setDurationMode(editingTask.duration_mode);
      setEstimatedHours(
        editingTask.estimated_hours !== null ? String(editingTask.estimated_hours) : ""
      );
      setMilestoneId(editingTask.milestone_id ?? "");
      setIsMilestone(editingTask.is_milestone);
      setIncludeInCpm(editingTask.include_in_cpm);
      setConstraintType(editingTask.constraint_type);
      setConstraintDate(editingTask.constraint_date ?? "");
      setPertO(
        editingTask.optimistic_duration_minutes !== null
          ? String(convertMinutesToUnit(editingTask.optimistic_duration_minutes, u, dayMins))
          : ""
      );
      setPertM(
        editingTask.most_likely_duration_minutes !== null
          ? String(convertMinutesToUnit(editingTask.most_likely_duration_minutes, u, dayMins))
          : ""
      );
      setPertP(
        editingTask.pessimistic_duration_minutes !== null
          ? String(convertMinutesToUnit(editingTask.pessimistic_duration_minutes, u, dayMins))
          : ""
      );
      setScheduleNotes(editingTask.schedule_notes ?? "");
      setSelectedPreds(editingTask.predecessor_ids);
    } else {
      setTitle("");
      setActivityCode(suggestNextCode());
      setDescription("");
      setPhase("experimentation");
      setPriority("medium");
      setStatus("todo");
      setDurationUnit("days");
      setDurationValue("2");
      setRemainingValue("");
      setDurationMode("working");
      setEstimatedHours("");
      setMilestoneId("");
      setIsMilestone(false);
      setIncludeInCpm(true);
      setConstraintType("asap");
      setConstraintDate("");
      setPertO("");
      setPertM("");
      setPertP("");
      setScheduleNotes("");
      setSelectedPreds(defaultPredecessorIds);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editingTask]);

  const handleTogglePred = (predId: string) => {
    setValidationError(null);
    if (selectedPreds.includes(predId)) {
      setSelectedPreds((prev) => prev.filter((id) => id !== predId));
      return;
    }
    if (editingTask) {
      const cyc = detectProposedCycle(schedule.tasks, editingTask.task_id, predId);
      if (cyc.hasCycle) {
        setValidationError(
          `Cannot add predecessor: ${cyc.cycleLabels.join(" -> ")} creates a circular dependency.`
        );
        return;
      }
    }
    setSelectedPreds((prev) => [...prev, predId]);
  };

  const handleSubmit = async (createAnother: boolean) => {
    const cleanTitle = title.trim();
    const cleanCode = activityCode.trim();
    if (!cleanTitle) {
      setValidationError("Activity title is required.");
      return;
    }
    if (!cleanCode) {
      setValidationError("Activity code is required and must be unique in the project.");
      return;
    }

    const dupCode = schedule.tasks.some(
      (t) =>
        t.activity_code.toUpperCase() === cleanCode.toUpperCase() &&
        t.task_id !== editingTask?.task_id
    );
    if (dupCode) {
      setValidationError(`Activity code "${cleanCode}" is already used in this project.`);
      return;
    }

    const durNum = durationValue.trim() === "" ? null : Number(durationValue);
    if (durNum !== null && (Number.isNaN(durNum) || durNum < 0)) {
      setValidationError("Planned duration cannot be negative.");
      return;
    }
    const plannedMinutes =
      isMilestone
        ? 0
        : durNum !== null
          ? parseDurationToMinutes(durNum, durationUnit, dayMins)
          : undefined;

    const remNum = remainingValue.trim() === "" ? null : Number(remainingValue);
    if (remNum !== null && (Number.isNaN(remNum) || remNum < 0)) {
      setValidationError("Remaining duration cannot be negative.");
      return;
    }
    const remainingMinutes =
      remNum !== null ? parseDurationToMinutes(remNum, durationUnit, dayMins) : undefined;

    const oMin =
      pertO.trim() === "" ? null : parseDurationToMinutes(Number(pertO), durationUnit, dayMins);
    const mMin =
      pertM.trim() === "" ? null : parseDurationToMinutes(Number(pertM), durationUnit, dayMins);
    const pMin =
      pertP.trim() === "" ? null : parseDurationToMinutes(Number(pertP), durationUnit, dayMins);
    const pertErr = validatePertTriple(oMin, mMin, pMin);
    if (pertErr) {
      setValidationError(pertErr);
      return;
    }

    setSubmitting(true);
    try {
      if (editingTask) {
        const ok = await onUpdateTask({
          task_id: editingTask.task_id,
          activity_code: cleanCode,
          title: cleanTitle,
          description: description || undefined,
          phase,
          priority,
          status,
          milestone_id: milestoneId || undefined,
          clear_milestone_id: !milestoneId,
          planned_duration_minutes: plannedMinutes,
          clear_planned_duration: plannedMinutes === undefined,
          duration_unit: durationUnit,
          remaining_duration_minutes: remainingMinutes,
          clear_remaining_duration: remainingValue.trim() === "",
          duration_mode: durationMode,
          estimated_hours:
            estimatedHours.trim() === "" ? undefined : Number(estimatedHours),
          include_in_cpm: includeInCpm,
          is_milestone: isMilestone,
          constraint_type: constraintType,
          constraint_date: constraintDate.trim() || undefined,
          clear_constraint_date: constraintDate.trim() === "",
          optimistic_duration_minutes: oMin ?? undefined,
          most_likely_duration_minutes: mMin ?? undefined,
          pessimistic_duration_minutes: pMin ?? undefined,
          clear_pert_estimates: oMin === null && mMin === null && pMin === null,
          schedule_notes: scheduleNotes || undefined,
        });
        if (ok) {
          for (const p of selectedPreds) {
            if (!editingTask.predecessor_ids.includes(p)) {
              await onAddDependency(editingTask.task_id, p);
            }
          }
          if (onRemoveDependency) {
            for (const existingPred of editingTask.predecessor_ids) {
              if (!selectedPreds.includes(existingPred)) {
                await onRemoveDependency(editingTask.task_id, existingPred);
              }
            }
          }
          onClose();
        }
      } else {
        const ok = await onCreateTask({
          task: {
            project_id: projectId,
            milestone_id: milestoneId || null,
            title: cleanTitle,
            description: description || null,
            phase,
            status,
            priority,
            estimated_hours:
              estimatedHours.trim() === "" ? null : Number(estimatedHours),
            dependency_task_ids: selectedPreds,
          },
          schedule: {
            task_id: "",
            activity_code: cleanCode,
            planned_duration_minutes: plannedMinutes,
            duration_unit: durationUnit,
            remaining_duration_minutes: remainingMinutes,
            duration_mode: durationMode,
            include_in_cpm: includeInCpm,
            is_milestone: isMilestone,
            constraint_type: constraintType,
            constraint_date: constraintDate.trim() || undefined,
            optimistic_duration_minutes: oMin ?? undefined,
            most_likely_duration_minutes: mMin ?? undefined,
            pessimistic_duration_minutes: pMin ?? undefined,
            schedule_notes: scheduleNotes || undefined,
          },
        });
        if (ok) {
          if (createAnother) {
            setTitle("");
            setDescription("");
            setActivityCode(suggestNextCode());
            setSelectedPreds([]);
            setValidationError(null);
          } else {
            onClose();
          }
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? `Edit Activity [${editingTask?.activity_code}]` : "New Research Activity"}
      maxWidth="3xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            Cancel
          </button>
          {!isEdit && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSubmit(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Save & Create Another
            </button>
          )}
          <button
            type="button"
            disabled={submitting}
            onClick={() => handleSubmit(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {isEdit ? "Save Changes" : "Create Activity"}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {validationError && (
          <div className="rounded-lg border border-destructive/35 bg-destructive/10 p-3 text-destructive font-medium">
            {validationError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div className="sm:col-span-1">
            <label className="block font-medium text-foreground mb-1">Activity Code</label>
            <input
              value={activityCode}
              onChange={(e) => setActivityCode(e.target.value)}
              placeholder="A, DATA-001"
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-foreground"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block font-medium text-foreground mb-1">Activity Name</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Model Training & Ablation Study"
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            />
          </div>
        </div>

        <div>
          <label className="block font-medium text-foreground mb-1">Description</label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
          />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label className="block font-medium text-foreground mb-1">Research Phase</label>
            <select
              value={phase}
              onChange={(e) => setPhase(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            >
              {PHASES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            >
              <option value="backlog">Backlog</option>
              <option value="todo">To Do</option>
              <option value="in_progress">In Progress</option>
              <option value="blocked">Blocked</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">Priority</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical Priority</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">Milestone Link</label>
            <select
              value={milestoneId}
              onChange={(e) => setMilestoneId(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            >
              <option value="">None</option>
              {milestones.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              Scheduling Duration vs Effort
            </span>
            <div className="flex items-center gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isMilestone}
                  onChange={(e) => setIsMilestone(e.target.checked)}
                />
                <span>Zero-duration milestone</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInCpm}
                  onChange={(e) => setIncludeInCpm(e.target.checked)}
                />
                <span>Include in CPM</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div>
              <label className="block text-muted-foreground mb-1">Planned Duration</label>
              <input
                type="number"
                min={0}
                step="0.5"
                disabled={isMilestone}
                value={isMilestone ? "0" : durationValue}
                onChange={(e) => setDurationValue(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 tabular-nums text-foreground"
              />
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">Unit</label>
              <select
                value={durationUnit}
                onChange={(e) => setDurationUnit(e.target.value as DurationUnit)}
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-foreground"
              >
                <option value="minutes">Minutes</option>
                <option value="hours">Hours</option>
                <option value="days">Working Days</option>
                <option value="weeks">Working Weeks</option>
              </select>
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">Remaining</label>
              <input
                type="number"
                min={0}
                step="0.5"
                value={remainingValue}
                onChange={(e) => setRemainingValue(e.target.value)}
                placeholder="Auto"
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 tabular-nums text-foreground"
              />
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">Calendar Mode</label>
              <select
                value={durationMode}
                onChange={(e) => setDurationMode(e.target.value as DurationMode)}
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-foreground"
              >
                <option value="working">Working Hours</option>
                <option value="elapsed">Continuous Elapsed</option>
              </select>
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">Researcher Effort (hrs)</label>
              <input
                type="number"
                min={0}
                step="0.5"
                value={estimatedHours}
                onChange={(e) => setEstimatedHours(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 tabular-nums text-foreground"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-5 border-t border-border/70 pt-2.5">
            <div>
              <label className="block text-muted-foreground mb-1">PERT Optimistic (O)</label>
              <input
                type="number"
                min={0}
                step="0.5"
                value={pertO}
                onChange={(e) => setPertO(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 tabular-nums text-foreground"
              />
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">Most Likely (M)</label>
              <input
                type="number"
                min={0}
                step="0.5"
                value={pertM}
                onChange={(e) => setPertM(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 tabular-nums text-foreground"
              />
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">Pessimistic (P)</label>
              <input
                type="number"
                min={0}
                step="0.5"
                value={pertP}
                onChange={(e) => setPertP(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 tabular-nums text-foreground"
              />
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">Constraint</label>
              <select
                value={constraintType}
                onChange={(e) => setConstraintType(e.target.value as TaskConstraintType)}
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-foreground"
              >
                <option value="asap">ASAP (Default)</option>
                <option value="snet">Start No Earlier Than</option>
                <option value="snlt">Start No Later Than</option>
                <option value="fnet">Finish No Earlier Than</option>
                <option value="fnlt">Finish No Later Than</option>
                <option value="mso">Must Start On</option>
                <option value="mfo">Must Finish On</option>
              </select>
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">Constraint Date</label>
              <input
                type="date"
                disabled={constraintType === "asap"}
                value={constraintDate.slice(0, 10)}
                onChange={(e) => setConstraintDate(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-foreground disabled:opacity-50"
              />
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block font-medium text-foreground">
            Predecessors (Finish-to-Start defaults; edit relationship type & lag on edges)
          </label>
          <div className="max-h-36 overflow-y-auto rounded-lg border border-border bg-background p-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {schedule.tasks
              .filter((t) => t.task_id !== editingTask?.task_id)
              .map((t) => (
                <label
                  key={t.task_id}
                  className="inline-flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted cursor-pointer truncate"
                >
                  <input
                    type="checkbox"
                    checked={selectedPreds.includes(t.task_id)}
                    onChange={() => handleTogglePred(t.task_id)}
                  />
                  <span className="font-mono text-[11px] font-semibold text-primary">
                    {t.activity_code}
                  </span>
                  <span className="truncate text-foreground">{t.title}</span>
                </label>
              ))}
          </div>
        </div>

        <div>
          <label className="block font-medium text-foreground mb-1">Scheduling Notes</label>
          <input
            value={scheduleNotes}
            onChange={(e) => setScheduleNotes(e.target.value)}
            placeholder="Notes about lab availability, GPU compute window, review buffer..."
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
          />
        </div>

        {editingTask && editingTask.linked_papers_count > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-muted-foreground">
            <BookOpen className="h-3.5 w-3.5 text-primary" />
            <span>
              Linked Papers: <strong className="text-foreground">{editingTask.linked_papers_count}</strong>{" "}
              (Reviewed: {editingTask.reviewed_papers_count}
              {editingTask.paper_review_progress_percent !== null
                ? ` • ${Math.round(editingTask.paper_review_progress_percent)}%`
                : ""}
              )
            </span>
          </div>
        )}

      </div>
    </Modal>
  );
};
