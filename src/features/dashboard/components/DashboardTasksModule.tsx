import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { motionEase } from "../../../lib/animations/tokens";
import { useReducedMotionPreference } from "../../../hooks/use-reduced-motion-preference";
import {
  CheckSquare,
  Square,
  Plus,
  Trash2,
  CheckCircle2,
  Tag,
} from "lucide-react";
import { AppIcon } from "../../../components/icons/AppIcon";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { isTauriEnvironment } from "../../../lib/tauri-bridge";
import {
  listProjectTasks,
  createProjectTask,
  updateProjectTaskStatus,
  deleteProjectTask,
  type TaskWithDetails,
} from "../../../lib/desktop-api";

export type TaskPriority = "high" | "medium" | "low";

export interface DashboardTaskItem {
  id: string;
  title: string;
  completed: boolean;
  priority: TaskPriority;
  phase: string;
  dueDate?: string;
  createdAt: string;
  isDbTask?: boolean;
}

const STORAGE_KEY = "infinity_researcher_dashboard_tasks_v1";

function mapDbTaskToDashboardItem(t: TaskWithDetails): DashboardTaskItem {
  const pt = t.task;
  const priority: TaskPriority =
    pt.priority === "high" || pt.priority === "critical"
      ? "high"
      : pt.priority === "low"
        ? "low"
        : "medium";
  return {
    id: pt.id,
    title: pt.title,
    completed: pt.status === "completed",
    priority,
    phase: pt.phase ? pt.phase.replace(/_/g, " ") : "General",
    dueDate: pt.due_date || undefined,
    createdAt: pt.created_at,
    isDbTask: true,
  };
}

interface DashboardTasksModuleProps {
  onFocusInputRef?: (focusFn: () => void) => void;
}

export const DashboardTasksModule: React.FC<DashboardTasksModuleProps> = ({
  onFocusInputRef,
}) => {
  const inTauri = isTauriEnvironment();
  const [tasks, setTasks] = useState<DashboardTaskItem[]>(() => {
    if (inTauri) return [];
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (t: DashboardTaskItem) => !String(t?.id || "").startsWith("task_init_")
          );
        }
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  const [filter, setFilter] = useState<"all" | "active" | "done">("all");
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState<TaskPriority>("medium");
  const [newPhase, setNewPhase] = useState("Literature Review");
  const [isAdding, setIsAdding] = useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const prefersReducedMotion = useReducedMotionPreference();

  useEffect(() => {
    if (!inTauri) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
      } catch {
        // ignore
      }
    }
  }, [tasks, inTauri]);

  useEffect(() => {
    if (!inTauri) return;
    let active = true;
    listProjectTasks()
      .then((dbTasks) => {
        if (active && Array.isArray(dbTasks)) {
          setTasks(dbTasks.map(mapDbTaskToDashboardItem));
        }
      })
      .catch(() => {
        // Leave empty if DB tasks cannot be loaded
      });
    return () => {
      active = false;
    };
  }, [inTauri]);

  useEffect(() => {
    if (onFocusInputRef) {
      onFocusInputRef(() => {
        setIsAdding(true);
        setTimeout(() => inputRef.current?.focus(), 50);
      });
    }
  }, [onFocusInputRef]);

  const toggleTask = async (id: string) => {
    const target = tasks.find((t) => t.id === id);
    if (!target) return;
    const nextCompleted = !target.completed;
    setTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, completed: nextCompleted } : t))
    );
    if (inTauri && target.isDbTask) {
      try {
        await updateProjectTaskStatus(id, nextCompleted ? "completed" : "todo");
      } catch {
        setTasks((prev) =>
          prev.map((t) => (t.id === id ? { ...t, completed: target.completed } : t))
        );
      }
    }
  };

  const deleteTask = async (id: string) => {
    const target = tasks.find((t) => t.id === id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
    if (inTauri && target?.isDbTask) {
      try {
        await deleteProjectTask(id);
      } catch {
        if (target) setTasks((prev) => [target, ...prev]);
      }
    }
  };

  const clearCompleted = async () => {
    const completed = tasks.filter((t) => t.completed);
    setTasks((prev) => prev.filter((t) => !t.completed));
    if (inTauri) {
      for (const task of completed) {
        if (task.isDbTask) {
          await deleteProjectTask(task.id).catch(() => { });
        }
      }
    }
  };

  const handleAddTask = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;

    setNewTitle("");
    setIsAdding(false);

    if (inTauri) {
      try {
        const created = await createProjectTask({
          title: trimmed,
          phase: newPhase.toLowerCase().replace(/\s+/g, "_"),
          priority: newPriority,
          status: "todo",
        });
        setTasks((prev) => [
          {
            id: created.id,
            title: created.title,
            completed: created.status === "completed",
            priority: newPriority,
            phase: newPhase,
            dueDate: created.due_date || undefined,
            createdAt: created.created_at,
            isDbTask: true,
          },
          ...prev,
        ]);
        return;
      } catch {
        // Fall through to local task state if DB insert fails
      }
    }

    const newTask: DashboardTaskItem = {
      id: `task_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      title: trimmed,
      completed: false,
      priority: newPriority,
      phase: newPhase,
      createdAt: new Date().toISOString(),
    };

    setTasks((prev) => [newTask, ...prev]);
  };

  const completedCount = tasks.filter((t) => t.completed).length;
  const progressPercent =
    tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;

  const filteredTasks = tasks.filter((t) => {
    if (filter === "active") return !t.completed;
    if (filter === "done") return t.completed;
    return true;
  });

  return (
    <section
      aria-label="Research Milestones & To-Do Tasks"
      className="rounded-xl border border-border bg-card p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <AppIcon icon={CheckSquare} size="xs" className="text-muted-foreground" />
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              Research to-do & milestones
            </h2>
            <Badge
              variant="secondary"
              size="sm"
              className="font-mono tabular-nums text-[11px]"
            >
              {completedCount}/{tasks.length}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Actionable research targets, literature review tasks, and paper annotations
          </p>
        </div>

        {/* Action Controls & Filter Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Filter Pills */}
          <div className="flex items-center rounded-lg bg-muted p-0.5 border border-border text-[11px]">
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${filter === "all"
                  ? "bg-card text-foreground border border-border"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilter("active")}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer tabular-nums ${filter === "active"
                  ? "bg-card text-foreground border border-border"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
            >
              Active ({tasks.length - completedCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter("done")}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer tabular-nums ${filter === "done"
                  ? "bg-card text-foreground border border-border"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
            >
              Done ({completedCount})
            </button>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setIsAdding((prev) => !prev);
              if (!isAdding) setTimeout(() => inputRef.current?.focus(), 50);
            }}
            className="h-7 text-xs px-2.5 gap-1.5"
          >
            <AppIcon icon={Plus} size="xs" />
            <span>Add Task</span>
          </Button>

          {completedCount > 0 && (
            <button
              type="button"
              onClick={clearCompleted}
              className="text-[11px] text-muted-foreground hover:text-destructive transition-colors cursor-pointer px-1.5"
              title="Clear all completed tasks"
            >
              Clear done
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="space-y-1.5 bg-surface-muted p-3 rounded-lg border border-border-subtle">
        <div className="flex items-center justify-between text-xs font-medium">
          <span className="text-muted-foreground">Milestone progress</span>
          <span className="font-mono tabular-nums text-foreground font-medium">
            {progressPercent}%
          </span>
        </div>
        <div className="w-full h-2 rounded-full bg-muted overflow-hidden">
          <motion.div
            className="h-full w-full origin-left bg-primary"
            initial={prefersReducedMotion ? false : { scaleX: 0 }}
            animate={{ scaleX: progressPercent / 100 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { duration: 0.26, ease: motionEase.out }
            }
          />
        </div>
      </div>

      {/* Add Task Input Form */}
      <AnimatePresence>
        {isAdding && (
          <motion.form
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{
              duration: prefersReducedMotion ? 0.12 : 0.2,
              ease: motionEase.out,
            }}
            onSubmit={handleAddTask}
            className="overflow-hidden p-3 rounded-lg border border-border bg-surface-muted space-y-3"
          >
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="What research task needs to be completed next?"
                className="flex-1 bg-background border border-input rounded-lg px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                className="h-8 text-xs px-3"
              >
                Save
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setIsAdding(false)}
                className="h-8 text-xs px-2 text-muted-foreground"
              >
                Cancel
              </Button>
            </div>

            {/* Quick selectors for Priority and Phase */}
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <span className="text-[11px] font-medium">Priority</span>
                {(["high", "medium", "low"] as TaskPriority[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setNewPriority(p)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium capitalize cursor-pointer border transition-colors ${newPriority === p
                        ? p === "high"
                          ? "bg-destructive-muted text-destructive border-destructive/25"
                          : p === "medium"
                            ? "bg-warning-muted text-warning border-warning/25"
                            : "bg-secondary text-secondary-foreground border-border"
                        : "text-muted-foreground border-transparent hover:border-border"
                      }`}
                  >
                    {p}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 text-muted-foreground">
                <span className="text-[11px] font-medium">Phase</span>
                {["Literature Review", "Methodology", "Synthesis", "Drafting"].map(
                  (ph) => (
                    <button
                      key={ph}
                      type="button"
                      onClick={() => setNewPhase(ph)}
                      className={`px-2 py-0.5 rounded-md text-[11px] cursor-pointer border transition-colors ${newPhase === ph
                          ? "bg-primary text-primary-foreground border-primary font-medium"
                          : "text-muted-foreground border-transparent hover:border-border"
                        }`}
                    >
                      {ph}
                    </button>
                  )
                )}
              </div>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Task Item List */}
      <div className="space-y-1.5 max-h-[320px] overflow-y-auto pr-1">
        <AnimatePresence initial={false}>
          {filteredTasks.length === 0 ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="py-8 text-center text-xs text-muted-foreground space-y-1.5"
            >
              <CheckCircle2 className="w-6 h-6 mx-auto text-muted-foreground/50" />
              <p>No {filter !== "all" ? filter : ""} tasks found</p>
              <button
                type="button"
                onClick={() => {
                  setIsAdding(true);
                  setTimeout(() => inputRef.current?.focus(), 50);
                }}
                className="text-primary hover:underline cursor-pointer font-medium"
              >
                + Add a research task
              </button>
            </motion.div>
          ) : (
            filteredTasks.map((task) => (
              <motion.div
                key={task.id}
                initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, scale: 0.97 }
                }
                transition={{ duration: 0.15, ease: motionEase.out }}
                className={`group flex items-center justify-between p-3 rounded-lg border transition-colors ${task.completed
                    ? "bg-surface-muted border-border-subtle text-muted-foreground"
                    : "bg-card border-border hover:border-primary/40 text-foreground"
                  }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => toggleTask(task.id)}
                    className="shrink-0 text-muted-foreground hover:text-primary transition-colors cursor-pointer"
                    aria-label={`Toggle task: ${task.title}`}
                  >
                    {task.completed ? (
                      <CheckCircle2 className="w-4 h-4 text-success" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p
                      className={`text-xs font-medium truncate ${task.completed ? "line-through opacity-70" : ""
                        }`}
                    >
                      {task.title}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground font-normal">
                      <span className="flex items-center gap-1">
                        <Tag className="w-3 h-3 text-muted-foreground" />
                        <span>{task.phase}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-medium capitalize text-[11px] ${task.priority === "high"
                            ? "text-destructive"
                            : task.priority === "medium"
                              ? "text-warning"
                              : "text-muted-foreground"
                          }`}
                      >
                        {task.priority}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => deleteTask(task.id)}
                  aria-label={`Delete task ${task.title}`}
                  className="opacity-0 group-hover:opacity-100 p-1 text-muted-foreground hover:text-destructive transition-opacity cursor-pointer rounded-md shrink-0 ml-2"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            ))
          )}
        </AnimatePresence>
      </div>
    </section>
  );
};

export default DashboardTasksModule;
