import React, { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronDown,
  FolderOpen,
  GitBranch,
  Kanban,
  LayoutList,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  ProjectWithDetails,
  TaskWithDetails,
  createProjectTask,
  deleteProjectTask,
  listProjectTasks,
  listResearchProjects,
  updateProjectTaskStatus,
} from "../../lib/desktop-api";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { Modal } from "../../components/ui/Modal";
import { Skeleton } from "../../components/ui/Skeleton";
import { IconButton } from "../../components/icons/IconButton";
import { Tooltip } from "../../components/ui/Tooltip";
import { useApp } from "../../context/AppContext";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";
import { motionEase } from "../../lib/animations/tokens";
import { setPendingCpmIntent } from "../projects/cpm/cpmNavIntent";

type ViewMode = "list" | "kanban";
type TaskPriority = "low" | "medium" | "high" | "critical";

const STATUS_COLUMNS = [
  { id: "backlog", label: "Backlog", dotVar: "var(--muted-foreground)" },
  { id: "todo", label: "To do", dotVar: "var(--info)" },
  { id: "in_progress", label: "In progress", dotVar: "var(--warning)" },
  { id: "blocked", label: "Blocked", dotVar: "var(--destructive)" },
  { id: "completed", label: "Completed", dotVar: "var(--success)" },
  { id: "cancelled", label: "Cancelled", dotVar: "var(--muted-foreground)" },
] as const;

interface TaskTemplate {
  id: string;
  label: string;
  title: string;
  phase: string;
  priority: TaskPriority;
  dotVar: string;
}

const TASK_TEMPLATES: TaskTemplate[] = [
  {
    id: "lit-screen",
    label: "Literature screen",
    title: "Screen abstracts and shortlist key papers",
    phase: "literature_review",
    priority: "medium",
    dotVar: "var(--info)",
  },
  {
    id: "draft-methods",
    label: "Draft methods",
    title: "Draft methodology and evaluation protocol",
    phase: "methodology",
    priority: "high",
    dotVar: "var(--warning)",
  },
  {
    id: "run-baseline",
    label: "Run baseline",
    title: "Implement and log baseline experiment",
    phase: "experimentation",
    priority: "high",
    dotVar: "var(--destructive)",
  },
  {
    id: "advisor-sync",
    label: "Advisor check-in",
    title: "Prepare milestone summary for advisor review",
    phase: "planning",
    priority: "low",
    dotVar: "var(--success)",
  },
];

function getPriorityStyles(priority: string): {
  bg: string;
  text: string;
  dot: string;
} {
  switch (priority) {
    case "critical":
      return {
        bg: "bg-destructive-muted",
        text: "text-destructive",
        dot: "var(--destructive)",
      };
    case "high":
      return {
        bg: "bg-warning-muted",
        text: "text-warning",
        dot: "var(--warning)",
      };
    case "low":
      return {
        bg: "bg-muted",
        text: "text-muted-foreground",
        dot: "var(--muted-foreground)",
      };
    default:
      return {
        bg: "bg-info-muted",
        text: "text-info",
        dot: "var(--info)",
      };
  }
}

function formatShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  return new Date(ts).toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
}

const EmptyTasksStack: React.FC = () => {
  return (
    <div aria-hidden="true" className="relative mx-auto h-24 w-48 select-none">
      {/* Subtle tilted background sheet */}
      <div
        style={{
          backgroundColor: "color-mix(in srgb, var(--info) 8%, var(--card))",
          borderColor: "color-mix(in srgb, var(--info) 26%, var(--border))",
        }}
        className="absolute left-3 top-3 h-[74px] w-40 -rotate-3 rounded-xl border opacity-75"
      />

      {/* Elevated checklist card */}
      <div
        style={{
          backgroundColor: "var(--card)",
          borderColor: "color-mix(in srgb, var(--primary) 30%, var(--border))",
        }}
        className="absolute left-1/2 top-1 w-40 -translate-x-1/2 rounded-xl border overflow-hidden shadow-md dark:shadow-[0_14px_30px_-16px_rgba(0,0,0,0.85)]"
      >
        <div
          style={{ backgroundColor: "var(--primary)" }}
          className="h-[2px] w-full opacity-85"
        />
        <div className="p-3 space-y-2.5">
          {/* Checked row */}
          <div className="flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded border border-success/60 bg-success/15 flex items-center justify-center shrink-0">
              <Check className="h-2.5 w-2.5 text-success" strokeWidth={2.5} />
            </span>
            <span className="h-1.5 flex-1 rounded-full bg-foreground/15" />
            <span className="h-1.5 w-1.5 rounded-full bg-success/75 shrink-0" />
          </div>

          {/* Active row */}
          <div className="flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded border border-primary/50 shrink-0" />
            <span className="h-1.5 w-20 rounded-full bg-foreground/25" />
            <span className="h-1.5 w-1.5 rounded-full bg-warning shrink-0 ml-auto" />
          </div>

          {/* Queued row */}
          <div className="flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded border border-border shrink-0" />
            <span className="h-1.5 w-16 rounded-full bg-foreground/15" />
            <span className="h-1.5 w-1.5 rounded-full bg-info/75 shrink-0 ml-auto" />
          </div>
        </div>
      </div>
    </div>
  );
};

const TasksListSkeleton: React.FC = () => (
  <div className="rounded-xl border border-border bg-card divide-y divide-border-subtle overflow-hidden">
    {[0, 1, 2, 3].map((i) => (
      <div key={i} className="flex items-center justify-between gap-4 p-4">
        <div className="flex items-start gap-3 flex-1 min-w-0">
          <Skeleton className="w-5 h-5 rounded-md shrink-0 mt-0.5" />
          <div className="space-y-2 flex-1 max-w-md">
            <Skeleton className="h-4 w-3/4" />
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-20 rounded-full" />
              <Skeleton className="h-4 w-14 rounded-full" />
              <Skeleton className="h-4 w-24 rounded-full" />
            </div>
          </div>
        </div>
        <Skeleton className="h-8 w-28 rounded-lg shrink-0" />
      </div>
    ))}
  </div>
);

const TasksBoardSkeleton: React.FC = () => (
  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
    {[0, 1, 2, 3].map((col) => (
      <div key={col} className="rounded-xl border border-border bg-card p-3 space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-border/60">
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="h-4 w-6 rounded-full" />
        </div>
        <Skeleton className="h-20 w-full rounded-lg" />
        <Skeleton className="h-16 w-full rounded-lg" />
      </div>
    ))}
  </div>
);

export const TasksWorkspaceView: React.FC = () => {
  const { showToast, setActiveSection } = useApp();
  const prefersReducedMotion = useReducedMotionPreference();

  const [tasks, setTasks] = useState<TaskWithDetails[]>([]);
  const [projects, setProjects] = useState<ProjectWithDetails[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState<string>("");
  const [priorityFilter, setPriorityFilter] = useState<string>("");
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const [taskToDelete, setTaskToDelete] = useState<{ id: string; title: string } | null>(
    null
  );

  // New task form state
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskProjectId, setNewTaskProjectId] = useState("");
  const [newTaskPhase, setNewTaskPhase] = useState("literature_review");
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>("medium");
  const [newTaskDueDate, setNewTaskDueDate] = useState("");

  const loadAllData = useCallback(async () => {
    try {
      setLoading(true);
      const [allTasks, allProjects] = await Promise.all([
        listProjectTasks(
          projectFilter || undefined,
          undefined,
          priorityFilter || undefined,
          search || undefined
        ),
        listResearchProjects(),
      ]);

      setTasks(allTasks);
      setProjects(allProjects);
    } catch (e) {
      console.error("Failed to load tasks:", e);
      showToast("Failed to load tasks.", "error");
    } finally {
      setLoading(false);
    }
  }, [projectFilter, priorityFilter, search, showToast]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  const openNewTaskModal = (preset?: Partial<TaskTemplate>) => {
    setNewTaskProjectId(projectFilter || "");
    setNewTaskTitle(preset?.title ?? "");
    setNewTaskPhase(preset?.phase ?? "literature_review");
    setNewTaskPriority(preset?.priority ?? "medium");
    setNewTaskDueDate("");
    setIsNewTaskOpen(true);
  };

  const handleStatusChange = async (taskId: string, newStatus: string) => {
    try {
      await updateProjectTaskStatus(taskId, newStatus);
      await loadAllData();
    } catch (e) {
      console.error("Failed to change task status:", e);
      showToast("Failed to update task status.", "error");
    }
  };

  const handleConfirmDelete = async () => {
    if (!taskToDelete) return;
    try {
      await deleteProjectTask(taskToDelete.id);
      showToast(`Task "${taskToDelete.title}" deleted.`, "info");
      await loadAllData();
    } catch (e) {
      console.error("Failed to delete task:", e);
      showToast("Failed to delete task.", "error");
    } finally {
      setTaskToDelete(null);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;

    try {
      await createProjectTask({
        project_id: newTaskProjectId || undefined,
        title: newTaskTitle.trim(),
        phase: newTaskPhase,
        priority: newTaskPriority,
        due_date: newTaskDueDate ? new Date(newTaskDueDate).toISOString() : undefined,
        status: "todo",
      });
      setNewTaskTitle("");
      setNewTaskDueDate("");
      setIsNewTaskOpen(false);
      showToast("Task created.", "success");
      await loadAllData();
    } catch (e) {
      console.error("Failed to create task:", e);
      showToast("Failed to create task.", "error");
    }
  };

  const hasFilters = Boolean(search.trim() || projectFilter || priorityFilter);

  const summary = useMemo(() => {
    const completed = tasks.filter((t) => t.task.status === "completed").length;
    const blocked = tasks.filter((t) => t.is_blocked || t.task.status === "blocked").length;
    const total = tasks.length;
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, blocked, pct };
  }, [tasks]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Research tasks"
        description="Manage granular research tasks, track prerequisites, and link to academic papers."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Quiet Recessed View Switcher */}
            <div
              role="group"
              aria-label="Task view mode"
              className="inline-flex items-center rounded-lg border border-border bg-surface-muted/50 p-0.5"
            >
              <button
                type="button"
                aria-pressed={viewMode === "list"}
                onClick={() => setViewMode("list")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  viewMode === "list"
                    ? "bg-background text-foreground shadow-xs border border-border/80"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>List</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "kanban"}
                onClick={() => setViewMode("kanban")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  viewMode === "kanban"
                    ? "bg-background text-foreground shadow-xs border border-border/80"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                <Kanban className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Board</span>
              </button>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const targetProj = projectFilter || projects[0]?.project.id;
                if (targetProj) {
                  setPendingCpmIntent({ projectId: targetProj, tab: "cpm" });
                }
                setActiveSection("projects");
              }}
              className="gap-1.5"
            >
              <GitBranch className="w-3.5 h-3.5 text-primary" strokeWidth={1.5} />
              <span>CPM planner</span>
            </Button>

            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => openNewTaskModal()}
              className="gap-1.5"
            >
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              <span>New task</span>
            </Button>
          </div>
        }
      />

      {/* Lightweight Filter & Search Utility Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm flex items-center">
          <Search
            className="w-3.5 h-3.5 text-muted-foreground absolute left-3 pointer-events-none"
            strokeWidth={1.5}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks or descriptions"
            aria-label="Search tasks"
            className="w-full rounded-lg border border-border bg-surface-muted/50 pl-9 pr-8 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear task search"
              className="absolute right-2.5 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Project Filter */}
          <div className="relative">
            <select
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="appearance-none pl-3 pr-7 py-1.5 rounded-lg border border-border bg-surface-muted/50 text-xs font-medium text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color] cursor-pointer"
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.project.id} value={p.project.id}>
                  {p.project.title}
                </option>
              ))}
            </select>
            <ChevronDown
              className="w-3.5 h-3.5 text-muted-foreground absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.5}
            />
          </div>

          {/* Priority Filter */}
          <div className="relative">
            <select
              aria-label="Filter by priority"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="appearance-none pl-3 pr-7 py-1.5 rounded-lg border border-border bg-surface-muted/50 text-xs font-medium text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color] cursor-pointer"
            >
              <option value="">All priorities</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
            <ChevronDown
              className="w-3.5 h-3.5 text-muted-foreground absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.5}
            />
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setProjectFilter("");
                setPriorityFilter("");
              }}
              className="px-2 py-1 rounded-md text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-surface-muted transition-colors cursor-pointer"
            >
              Reset
            </button>
          )}

          <span className="pl-1 text-[11px] font-mono text-muted-foreground tabular-nums">
            {summary.total} {summary.total === 1 ? "task" : "tasks"}
            {summary.total > 0 ? ` · ${summary.completed} done` : ""}
            {summary.blocked > 0 ? ` · ${summary.blocked} blocked` : ""}
          </span>
        </div>
      </div>

      {/* Subtle Progress Hairline (when tasks exist) */}
      {!loading && summary.total > 0 && (
        <div className="flex items-center gap-3">
          <div className="flex-1 h-1.5 rounded-full bg-surface-muted overflow-hidden">
            <div
              className="h-full rounded-full bg-primary origin-left transition-transform duration-300 ease-[var(--ease-out)]"
              style={{ transform: `scaleX(${summary.pct / 100})` }}
            />
          </div>
          <span className="text-[11px] font-mono text-muted-foreground tabular-nums shrink-0">
            {summary.pct}% complete
          </span>
        </div>
      )}

      {/* Content */}
      {loading ? (
        viewMode === "list" ? (
          <TasksListSkeleton />
        ) : (
          <TasksBoardSkeleton />
        )
      ) : tasks.length === 0 ? (
        hasFilters ? (
          <div className="flex flex-col items-center justify-center text-center py-14 px-6 rounded-2xl border border-border/60 bg-card/25 space-y-3">
            <div className="w-10 h-10 rounded-full bg-muted text-muted-foreground flex items-center justify-center">
              <Search className="w-4 h-4" strokeWidth={1.5} />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-foreground tracking-tight">
                No matching tasks
              </h3>
              <p className="text-xs text-muted-foreground max-w-sm leading-relaxed">
                Adjust your search term, project, or priority filter to view more tasks.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch("");
                setProjectFilter("");
                setPriorityFilter("");
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-center py-16 px-6 rounded-2xl border border-border/60 bg-card/25 space-y-5">
            <EmptyTasksStack />
            <div className="space-y-1.5">
              <h3 className="text-base font-semibold text-foreground tracking-tight">
                No tasks yet
              </h3>
              <p className="text-xs sm:text-sm text-muted-foreground max-w-md leading-relaxed">
                Create actionable tasks with prerequisites, link them to research projects, or plan dependencies inside CPM.
              </p>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => openNewTaskModal()}
              className="gap-1.5"
            >
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              <span>Add first task</span>
            </Button>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {TASK_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => openNewTaskModal(tpl)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-surface-muted/45 px-3 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:border-border hover:bg-surface-muted transition-colors cursor-pointer"
                >
                  <span
                    aria-hidden="true"
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: tpl.dotVar }}
                  />
                  <span>{tpl.label}</span>
                </button>
              ))}
            </div>
          </div>
        )
      ) : viewMode === "list" ? (
        /* LIST VIEW */
        <div className="rounded-xl border border-border bg-card divide-y divide-border-subtle overflow-hidden">
          {tasks.map((item, idx) => {
            const t = item.task;
            const isCompleted = t.status === "completed";
            const pri = getPriorityStyles(t.priority);
            return (
              <motion.div
                key={t.id}
                initial={
                  prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }
                }
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: prefersReducedMotion ? 0.12 : 0.18,
                  delay: prefersReducedMotion ? 0 : Math.min(idx * 0.02, 0.12),
                  ease: motionEase.out,
                }}
                className="group flex items-start sm:items-center justify-between gap-4 p-4 hover:bg-surface-muted/55 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    aria-label={isCompleted ? `Reopen ${t.title}` : `Complete ${t.title}`}
                    onClick={() =>
                      void handleStatusChange(t.id, isCompleted ? "todo" : "completed")
                    }
                    className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center transition-[background-color,border-color,transform] duration-150 active:scale-[0.92] cursor-pointer shrink-0 ${
                      isCompleted
                        ? "bg-primary border-primary text-primary-foreground"
                        : "border-border hover:border-primary/60"
                    }`}
                  >
                    {isCompleted && <Check className="w-3.5 h-3.5" strokeWidth={2} />}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-semibold tracking-tight ${
                          isCompleted
                            ? "line-through text-muted-foreground"
                            : "text-foreground"
                        }`}
                      >
                        {t.title}
                      </span>
                    </div>

                    {t.description && (
                      <p className="text-xs text-muted-foreground line-clamp-1">
                        {t.description}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium capitalize px-2 py-0.5 rounded-full bg-surface-muted text-muted-foreground border border-border/60">
                        {t.phase.replace(/_/g, " ")}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-medium capitalize px-2 py-0.5 rounded-full ${pri.bg} ${pri.text}`}
                      >
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: pri.dot }}
                        />
                        {t.priority}
                      </span>

                      {item.project_title ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (t.project_id) {
                              setPendingCpmIntent({ projectId: t.project_id, tab: "tasks" });
                              setActiveSection("projects");
                            }
                          }}
                          className="text-[11px] text-primary hover:underline inline-flex items-center gap-1 font-medium cursor-pointer"
                        >
                          <FolderOpen className="w-3 h-3" strokeWidth={1.5} />
                          {item.project_title}
                        </button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">
                          Global task
                        </span>
                      )}

                      {t.due_date && (
                        <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1 font-mono tabular-nums">
                          <Calendar className="w-3 h-3" strokeWidth={1.5} />
                          {formatShortDate(t.due_date)}
                        </span>
                      )}

                      {item.is_blocked && (
                        <span
                          title={
                            item.unmet_dependency_titles?.length
                              ? `Waiting on: ${item.unmet_dependency_titles.join(", ")}`
                              : undefined
                          }
                          className="text-[11px] px-2 py-0.5 rounded-full bg-warning-muted text-warning font-medium inline-flex items-center gap-1 tabular-nums"
                        >
                          <AlertCircle className="w-3 h-3" strokeWidth={1.5} />
                          {item.unmet_dependency_titles && item.unmet_dependency_titles.length > 0
                            ? `Waiting on ${item.unmet_dependency_titles.length}: ${item.unmet_dependency_titles.slice(0, 2).join(", ")}`
                            : `Blocked by ${item.dependencies.length} prereqs`}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="relative">
                    <select
                      aria-label={`Status for ${t.title}`}
                      value={t.status}
                      onChange={(e) => void handleStatusChange(t.id, e.target.value)}
                      className="appearance-none text-xs pl-2.5 pr-7 py-1.5 rounded-lg border border-border bg-surface-muted/45 text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 cursor-pointer"
                    >
                      <option value="backlog">Backlog</option>
                      <option value="todo">To do</option>
                      <option value="in_progress">In progress</option>
                      <option value="blocked">Blocked</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                    <ChevronDown
                      className="w-3.5 h-3.5 text-muted-foreground absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={1.5}
                    />
                  </div>

                  <IconButton
                    icon={Trash2}
                    size="xs"
                    variant="ghost"
                    tooltip="Delete"
                    aria-label={`Delete task ${t.title}`}
                    onClick={() => setTaskToDelete({ id: t.id, title: t.title })}
                    className="w-7 h-7 text-muted-foreground opacity-70 group-hover:opacity-100 group-focus-within:opacity-100 hover:text-destructive hover:bg-destructive-muted"
                  />
                </div>
              </motion.div>
            );
          })}
        </div>
      ) : (
        /* KANBAN BOARD VIEW */
        <div className="flex gap-4 overflow-x-auto pb-2 min-h-[460px]">
          {STATUS_COLUMNS.map((col) => {
            const columnTasks = tasks.filter((t) => t.task.status === col.id);
            return (
              <div
                key={col.id}
                className="min-w-[240px] flex-1 bg-surface-muted/35 border border-border rounded-xl p-3 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between pb-2 border-b border-border/60">
                  <div className="inline-flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: col.dotVar }}
                    />
                    <span className="text-xs font-semibold text-foreground">
                      {col.label}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-full bg-background/70 border border-border/60 text-muted-foreground tabular-nums">
                    {columnTasks.length}
                  </span>
                </div>

                <div className="space-y-2 flex-1 overflow-y-auto">
                  {columnTasks.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-border/50 px-3 py-6 text-center text-[11px] text-muted-foreground/70">
                      No tasks
                    </div>
                  ) : (
                    columnTasks.map((item) => {
                      const t = item.task;
                      const pri = getPriorityStyles(t.priority);
                      return (
                        <div
                          key={t.id}
                          className="group p-3 rounded-lg border border-border bg-card hover:border-ring/45 transition-colors space-y-2"
                        >
                          <div className="text-xs font-semibold text-foreground line-clamp-2 leading-snug">
                            {t.title}
                          </div>

                          {item.project_title && (
                            <div className="text-[11px] text-muted-foreground truncate flex items-center gap-1">
                              <FolderOpen className="w-3 h-3 shrink-0" strokeWidth={1.5} />
                              <span className="truncate">{item.project_title}</span>
                            </div>
                          )}

                          <div className="flex items-center justify-between pt-2 border-t border-border-subtle text-[11px]">
                            <span
                              className={`inline-flex items-center gap-1 font-medium capitalize ${pri.text}`}
                            >
                              <span
                                aria-hidden="true"
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: pri.dot }}
                              />
                              {t.priority}
                            </span>

                            <div className="flex items-center gap-1 opacity-75 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                              {col.id !== "completed" && (
                                <Tooltip content="Mark completed" side="top">
                                  <button
                                    type="button"
                                    onClick={() => void handleStatusChange(t.id, "completed")}
                                    className="text-muted-foreground hover:text-success p-0.5 rounded cursor-pointer transition-colors"
                                    aria-label={`Mark ${t.title} completed`}
                                  >
                                    <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  </button>
                                </Tooltip>
                              )}
                              <Tooltip content="Delete" side="top">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTaskToDelete({ id: t.id, title: t.title })
                                  }
                                  className="text-muted-foreground hover:text-destructive p-0.5 rounded cursor-pointer transition-colors"
                                  aria-label={`Delete ${t.title}`}
                                >
                                  <Trash2 className="w-3 h-3" strokeWidth={1.5} />
                                </button>
                              </Tooltip>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Task Modal */}
      <Modal
        isOpen={isNewTaskOpen}
        onClose={() => setIsNewTaskOpen(false)}
        title="Create task"
        description="Add a research action item, phase, priority, and optional due date."
        maxWidth="md"
      >
        <form onSubmit={(e) => void handleCreateTask(e)} className="space-y-4">
          <div>
            <label
              htmlFor="task-project"
              className="text-xs font-medium text-foreground block mb-1.5"
            >
              Project
            </label>
            <div className="relative">
              <select
                id="task-project"
                value={newTaskProjectId}
                onChange={(e) => setNewTaskProjectId(e.target.value)}
                className="appearance-none w-full pl-3 pr-8 py-2 rounded-lg border border-border bg-surface-muted/40 text-xs text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25"
              >
                <option value="">Independent (no project)</option>
                {projects.map((p) => (
                  <option key={p.project.id} value={p.project.id}>
                    {p.project.title}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.5}
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="task-title"
              className="text-xs font-medium text-foreground block mb-1.5"
            >
              Title
            </label>
            <input
              id="task-title"
              type="text"
              required
              autoFocus
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="e.g. Synthesize benchmark results"
              className="w-full px-3 py-2 rounded-lg border border-border bg-surface-muted/40 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="task-phase"
                className="text-xs font-medium text-foreground block mb-1.5"
              >
                Phase
              </label>
              <div className="relative">
                <select
                  id="task-phase"
                  value={newTaskPhase}
                  onChange={(e) => setNewTaskPhase(e.target.value)}
                  className="appearance-none w-full pl-3 pr-8 py-2 rounded-lg border border-border bg-surface-muted/40 text-xs text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25"
                >
                  <option value="planning">Planning</option>
                  <option value="literature_review">Literature review</option>
                  <option value="methodology">Methodology</option>
                  <option value="experimentation">Experimentation</option>
                  <option value="writing">Writing and synthesis</option>
                </select>
                <ChevronDown
                  className="w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.5}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="task-priority"
                className="text-xs font-medium text-foreground block mb-1.5"
              >
                Priority
              </label>
              <div className="relative">
                <select
                  id="task-priority"
                  value={newTaskPriority}
                  onChange={(e) => setNewTaskPriority(e.target.value as TaskPriority)}
                  className="appearance-none w-full pl-3 pr-8 py-2 rounded-lg border border-border bg-surface-muted/40 text-xs text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
                <ChevronDown
                  className="w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.5}
                />
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="task-due-date"
              className="text-xs font-medium text-foreground block mb-1.5"
            >
              Due date
            </label>
            <input
              id="task-due-date"
              type="date"
              value={newTaskDueDate}
              onChange={(e) => setNewTaskDueDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-surface-muted/40 text-xs text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border/50">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsNewTaskOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Create task
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(taskToDelete)}
        onClose={() => setTaskToDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
        title="Delete Task"
        message={`Are you sure you want to delete "${taskToDelete?.title || "this task"}"? This action cannot be undone.`}
        confirmLabel="Delete Task"
        cancelLabel="Cancel"
        isDestructive={true}
      />
    </div>
  );
};
