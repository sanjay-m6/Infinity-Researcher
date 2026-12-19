import React, { useState, useEffect } from "react";
import {
  CheckSquare,
  Plus,
  Search,
  Calendar,
  AlertCircle,
  Trash2,
  Check,
  FolderOpen,
  LayoutList,
  Kanban,
  GitBranch,
  Loader2,
} from "lucide-react";
import {
  TaskWithDetails,
  listProjectTasks,
  updateProjectTaskStatus,
  createProjectTask,
  deleteProjectTask,
  ProjectWithDetails,
  listResearchProjects,
} from "../../lib/desktop-api";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { Modal } from "../../components/ui/Modal";
import { useApp } from "../../context/AppContext";
import { setPendingCpmIntent } from "../projects/cpm/cpmNavIntent";

type ViewMode = "list" | "kanban";

const STATUS_COLUMNS = [
  { id: "backlog", label: "Backlog", color: "border-border text-muted-foreground" },
  { id: "todo", label: "To do", color: "border-info/40 text-info" },
  { id: "in_progress", label: "In progress", color: "border-warning/40 text-warning" },
  { id: "blocked", label: "Blocked", color: "border-destructive/40 text-destructive" },
  { id: "completed", label: "Completed", color: "border-success/40 text-success" },
  { id: "cancelled", label: "Cancelled", color: "border-border text-muted-foreground" },
];

export const TasksWorkspaceView: React.FC = () => {
  const { showToast, setActiveSection } = useApp();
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
  const [newTaskPriority, setNewTaskPriority] = useState<
    "low" | "medium" | "high" | "critical"
  >("medium");
  const [newTaskDueDate, setNewTaskDueDate] = useState("");

  useEffect(() => {
    loadAllData();
  }, [projectFilter, priorityFilter, search]);

  const loadAllData = async () => {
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
    } finally {
      setLoading(false);
    }
  };

  const handleStatusChange = async (taskId: string, newStatus: string) => {
    try {
      await updateProjectTaskStatus(taskId, newStatus);
      await loadAllData();
    } catch (e) {
      console.error("Failed to change task status:", e);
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
      await loadAllData();
    } catch (e) {
      console.error("Failed to create task:", e);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-border">
        <div>
          <h1 className="text-xl font-semibold text-foreground flex items-center gap-2">
            <CheckSquare className="w-5 h-5 text-primary" strokeWidth={1.5} />
            Research tasks
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Manage granular research tasks, track prerequisites, and link to academic
            papers
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* View mode switcher */}
          <div className="flex items-center rounded-lg border border-border bg-card p-1">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                viewMode === "list"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="List view"
            >
              <LayoutList className="w-3.5 h-3.5" strokeWidth={1.5} />
              List
            </button>
            <button
              type="button"
              onClick={() => setViewMode("kanban")}
              className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                viewMode === "kanban"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="Kanban board"
            >
              <Kanban className="w-3.5 h-3.5" strokeWidth={1.5} />
              Board
            </button>
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const targetProj = projectFilter || projects[0]?.project.id;
              if (targetProj) {
                setPendingCpmIntent({ projectId: targetProj, tab: "cpm" });
              }
              setActiveSection("projects");
            }}
            className="flex items-center gap-1 text-xs"
          >
            <GitBranch className="w-3.5 h-3.5 text-primary" strokeWidth={1.5} />
            CPM planner
          </Button>
          <Button
            type="button"
            onClick={() => setIsNewTaskOpen(true)}
            className="flex items-center gap-1 text-xs"
          >
            <Plus className="w-4 h-4" strokeWidth={1.5} />
            New task
          </Button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center gap-3">
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks by title or description..."
            className="w-full pl-9 pr-4 py-2 rounded-lg border border-input bg-card text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {/* Project Filter */}
          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-input bg-card text-xs text-foreground focus:outline-none"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.project.id} value={p.project.id}>
                {p.project.title}
              </option>
            ))}
          </select>

          {/* Priority Filter */}
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-input bg-card text-xs text-foreground focus:outline-none"
          >
            <option value="">All priorities</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </select>
        </div>
      </div>

      {/* Views */}
      {loading ? (
        <div className="py-20 text-center space-y-3">
          <Loader2 className="animate-spin w-6 h-6 text-primary mx-auto" strokeWidth={1.5} />
          <p className="text-xs text-muted-foreground">Loading tasks...</p>
        </div>
      ) : tasks.length === 0 ? (
        <div className="text-center py-20 border border-dashed border-border rounded-xl p-8 space-y-4">
          <div className="w-12 h-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
            <CheckSquare className="w-6 h-6" strokeWidth={1.5} />
          </div>
          <div className="max-w-md mx-auto">
            <h3 className="text-base font-semibold text-foreground">No tasks found</h3>
            <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
              Create actionable tasks with dependencies or generate a roadmap
              from any project.
            </p>
          </div>
          <div>
            <Button
              type="button"
              onClick={() => setIsNewTaskOpen(true)}
              className="inline-flex items-center gap-2 text-xs"
            >
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              Add first task
            </Button>
          </div>
        </div>
      ) : viewMode === "list" ? (
        /* LIST VIEW */
        <div className="divide-y divide-border border border-border rounded-xl bg-card overflow-hidden">
          {tasks.map((item) => {
            const t = item.task;
            const isCompleted = t.status === "completed";
            return (
              <div
                key={t.id}
                className="flex items-center justify-between p-4 hover:bg-surface-muted transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <button
                    type="button"
                    aria-label={isCompleted ? `Reopen ${t.title}` : `Complete ${t.title}`}
                    onClick={() =>
                      handleStatusChange(t.id, isCompleted ? "todo" : "completed")
                    }
                    className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                      isCompleted
                        ? "bg-primary border-primary text-primary-foreground"
                        : "border-border hover:border-primary/60"
                    }`}
                  >
                    {isCompleted && <Check className="w-3.5 h-3.5" strokeWidth={1.5} />}
                  </button>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-semibold ${
                          isCompleted
                            ? "line-through text-muted-foreground"
                            : "text-foreground"
                        }`}
                      >
                        {t.title}
                      </span>
                    </div>

                    {t.description && (
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-1">
                        {t.description}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <span className="text-[11px] font-medium capitalize px-2 py-0.5 rounded-md bg-muted text-muted-foreground">
                        {t.phase.replace(/_/g, " ")}
                      </span>
                      <span
                        className={`text-[11px] font-medium capitalize px-2 py-0.5 rounded-md ${
                          t.priority === "critical"
                            ? "bg-destructive-muted text-destructive"
                            : t.priority === "high"
                              ? "bg-warning-muted text-warning"
                              : "bg-info-muted text-info"
                        }`}
                      >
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
                          className="text-[11px] text-primary hover:underline flex items-center gap-1 font-medium cursor-pointer"
                        >
                          <FolderOpen className="w-3 h-3" strokeWidth={1.5} />
                          {item.project_title}
                        </button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">
                          Unassigned (global)
                        </span>
                      )}

                      {t.due_date && (
                        <span className="text-[11px] text-muted-foreground flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3 h-3" strokeWidth={1.5} />
                          {new Date(t.due_date).toLocaleDateString()}
                        </span>
                      )}

                      {item.is_blocked && (
                        <span
                          title={
                            item.unmet_dependency_titles?.length
                              ? `Waiting on: ${item.unmet_dependency_titles.join(", ")}`
                              : undefined
                          }
                          className="text-[11px] px-2 py-0.5 rounded-md bg-warning-muted text-warning font-medium flex items-center gap-1 tabular-nums"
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

                <div className="flex items-center gap-3 shrink-0">
                  <select
                    value={t.status}
                    onChange={(e) => handleStatusChange(t.id, e.target.value)}
                    className="text-xs px-2.5 py-1 rounded-lg border border-input bg-background text-foreground"
                  >
                    <option value="backlog">Backlog</option>
                    <option value="todo">To do</option>
                    <option value="in_progress">In progress</option>
                    <option value="blocked">Blocked</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>

                  <button
                    type="button"
                    aria-label={`Delete task ${t.title}`}
                    onClick={() => setTaskToDelete({ id: t.id, title: t.title })}
                    className="p-1.5 text-muted-foreground hover:text-destructive rounded-lg hover:bg-muted transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* KANBAN BOARD VIEW */
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-4 overflow-x-auto min-h-[500px]">
          {STATUS_COLUMNS.map((col) => {
            const columnTasks = tasks.filter((t) => t.task.status === col.id);
            return (
              <div
                key={col.id}
                className="bg-card border border-border rounded-xl p-3 flex flex-col space-y-3"
              >
                <div className="flex items-center justify-between pb-2 border-b border-border">
                  <span
                    className={`text-xs font-semibold ${col.color}`}
                  >
                    {col.label}
                  </span>
                  <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-muted text-muted-foreground tabular-nums">
                    {columnTasks.length}
                  </span>
                </div>

                <div className="space-y-2 flex-1 overflow-y-auto">
                  {columnTasks.map((item) => {
                    const t = item.task;
                    return (
                      <div
                        key={t.id}
                        className="p-3 rounded-lg border border-border bg-background hover:border-primary/40 transition-colors space-y-2"
                      >
                        <div className="text-xs font-semibold text-foreground line-clamp-2">
                          {t.title}
                        </div>

                        {item.project_title && (
                          <div className="text-[11px] text-muted-foreground truncate">
                            {item.project_title}
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-1 border-t border-border-subtle text-[11px]">
                          <span
                            className={`font-medium capitalize ${
                              t.priority === "critical"
                                ? "text-destructive"
                                : t.priority === "high"
                                  ? "text-warning"
                                  : "text-info"
                            }`}
                          >
                            {t.priority}
                          </span>

                          <div className="flex items-center gap-1">
                            {col.id !== "completed" && (
                              <button
                                type="button"
                                onClick={() => handleStatusChange(t.id, "completed")}
                                className="text-muted-foreground hover:text-success p-0.5 cursor-pointer transition-colors"
                                aria-label={`Mark ${t.title} completed`}
                                title="Mark completed"
                              >
                                <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setTaskToDelete({ id: t.id, title: t.title })
                              }
                              className="text-muted-foreground hover:text-destructive p-0.5 cursor-pointer transition-colors"
                              aria-label={`Delete ${t.title}`}
                              title="Delete"
                            >
                              <Trash2 className="w-3 h-3" strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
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
        maxWidth="md"
      >
        <form onSubmit={handleCreateTask} className="space-y-4">
          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">
              Project
            </label>
            <select
              value={newTaskProjectId}
              onChange={(e) => setNewTaskProjectId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
            >
              <option value="">Independent (no project)</option>
              {projects.map((p) => (
                <option key={p.project.id} value={p.project.id}>
                  {p.project.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">
              Title
            </label>
            <input
              type="text"
              required
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="Task title..."
              className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">
                Phase
              </label>
              <select
                value={newTaskPhase}
                onChange={(e) => setNewTaskPhase(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
              >
                <option value="planning">Planning</option>
                <option value="literature_review">Literature review</option>
                <option value="methodology">Methodology</option>
                <option value="experimentation">Experimentation</option>
                <option value="writing">Writing and synthesis</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">
                Priority
              </label>
              <select
                value={newTaskPriority}
                onChange={(e) => setNewTaskPriority(e.target.value as any)}
                className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">
              Due date
            </label>
            <input
              type="date"
              value={newTaskDueDate}
              onChange={(e) => setNewTaskDueDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setIsNewTaskOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" className="text-xs">
              Create task
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modern Confirm Dialog for Deleting Task */}
      <ConfirmDialog
        isOpen={!!taskToDelete}
        onClose={() => setTaskToDelete(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Task"
        message={`Are you sure you want to delete "${taskToDelete?.title || "this task"}"? This action cannot be undone.`}
        confirmLabel="Delete Task"
        cancelLabel="Cancel"
        isDestructive={true}
      />
    </div>
  );
};
