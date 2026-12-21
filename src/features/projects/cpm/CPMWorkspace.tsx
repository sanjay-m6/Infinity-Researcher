import React, { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Archive,
  BarChart2,
  Dice5,
  GitBranch,
  LayoutDashboard,
  Network,
  Settings,
  Sliders,
  Wand2,
  Table2,
} from "lucide-react";
import { Modal } from "../../../components/ui";
import { useApp } from "../../../context/AppContext";
import { deleteProjectTask } from "../../../lib/desktop-api";
import {
  aiExplainCpmInsights,
  updateScheduleSettings,
  validateProjectSchedule,
  type CPMTaskResult,
  type CpmAiInsightsResult,
} from "../../../lib/desktop-api/cpm";
import type { ProjectMilestone, ResearchProject } from "../../../lib/desktop-api/types";
import type { CpmTableFilter } from "./hooks/useCPMCalculation";
import { useCPMExport } from "./hooks/useCPMExport";
import { useProjectSchedule } from "./hooks/useProjectSchedule";
import { CPMBaselineComparison } from "./CPMBaselineComparison";
import { CPMCalculationTable } from "./CPMCalculationTable";
import { CPMCriticalPaths } from "./CPMCriticalPaths";
import { CPMDashboard, type CpmSubView } from "./CPMDashboard";
import { CPMGanttChart } from "./CPMGanttChart";
import { CPMPertAnalysis } from "./CPMPertAnalysis";
import { CPMSettings } from "./CPMSettings";
import { CPMSimulator } from "./CPMSimulator";
import { CPMAssistant } from "./CPMAssistant";
import { CPMDurationConversionModal } from "./components/CPMDurationConversionModal";
import { CPMEmptyState } from "./components/CPMEmptyState";
import { CPMExportDialog } from "./components/CPMExportDialog";
import { CPMHeader } from "./components/CPMHeader";
import { CPMTaskDrawer } from "./components/CPMTaskDrawer";
import { CPMTaskEditor } from "./components/CPMTaskEditor";
import { CPMTemplatePickerModal } from "./components/CPMTemplatePickerModal";

const LazyCPMNetwork = lazy(() =>
  import("./CPMNetwork").then((m) => ({ default: m.CPMNetwork }))
);

interface CPMWorkspaceProps {
  project: ResearchProject;
  milestones: ProjectMilestone[];
  initialSubView?: CpmSubView;
  onOpenPapersTab: () => void;
  onProjectDatesUpdated: (
    startDate: string | null,
    targetDeadline: string | null
  ) => Promise<void>;
  onTasksMutated: () => void;
}

const SUB_VIEWS: Array<{ id: CpmSubView; label: string; icon: React.ReactNode }> = [
  { id: "overview", label: "Overview", icon: <LayoutDashboard className="h-3.5 w-3.5" /> },
  { id: "network", label: "Network Diagram", icon: <Network className="h-3.5 w-3.5" /> },
  { id: "gantt", label: "Gantt Chart", icon: <BarChart2 className="h-3.5 w-3.5" /> },
  { id: "table", label: "Calculation Table", icon: <Table2 className="h-3.5 w-3.5" /> },
  { id: "paths", label: "Critical Paths", icon: <GitBranch className="h-3.5 w-3.5" /> },
  { id: "simulator", label: "What-If Simulator", icon: <Sliders className="h-3.5 w-3.5" /> },
  { id: "pert", label: "PERT & Monte Carlo", icon: <Dice5 className="h-3.5 w-3.5" /> },
  { id: "baselines", label: "Baselines", icon: <Archive className="h-3.5 w-3.5" /> },
  { id: "assistant", label: "AI Insights", icon: <Wand2 className="h-3.5 w-3.5" /> },
  { id: "settings", label: "Schedule Settings", icon: <Settings className="h-3.5 w-3.5" /> },
];

export const CPMWorkspace: React.FC<CPMWorkspaceProps> = ({
  project,
  milestones,
  initialSubView,
  onOpenPapersTab,
  onProjectDatesUpdated,
  onTasksMutated,
}) => {
  const { showToast } = useApp();
  const [subView, setSubView] = useState<CpmSubView>(initialSubView ?? "overview");
  const [restoredViewForProject, setRestoredViewForProject] = useState<string | null>(null);
  const [tableFilter, setTableFilter] = useState<CpmTableFilter>("all");
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskEditorOpen, setTaskEditorOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<CPMTaskResult | null>(null);
  const [defaultPredIds, setDefaultPredIds] = useState<string[]>([]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [converterOpen, setConverterOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [simPreselectTaskId, setSimPreselectTaskId] = useState<string | null>(null);
  const [deleteTargetTask, setDeleteTargetTask] = useState<CPMTaskResult | null>(null);
  const [insights, setInsights] = useState<CpmAiInsightsResult | null>(null);
  const [insightsKey, setInsightsKey] = useState<string>("");
  const [reducedMotion, setReducedMotion] = useState(false);

  const sched = useProjectSchedule(project.id, showToast);
  const exp = useCPMExport(project.id, project.title, showToast);

  useEffect(() => {
    const mq =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const sync = () => {
      const domReduced = document.documentElement.getAttribute("data-motion") === "reduced";
      setReducedMotion(Boolean(mq?.matches || domReduced));
    };
    sync();
    mq?.addEventListener?.("change", sync);
    return () => mq?.removeEventListener?.("change", sync);
  }, []);

  // Restore last active CPM sub-view per project once loaded
  useEffect(() => {
    if (!sched.schedule) return;
    if (restoredViewForProject === project.id) return;
    setRestoredViewForProject(project.id);
    if (!initialSubView) {
      const remembered = sched.schedule.settings.last_active_view as CpmSubView;
      if (SUB_VIEWS.some((v) => v.id === remembered)) {
        setSubView(remembered);
      }
    }
  }, [sched.schedule, project.id, restoredViewForProject, initialSubView]);

  const navigateView = useCallback(
    (nextView: CpmSubView, nextFilter?: CpmTableFilter) => {
      setSubView(nextView);
      if (nextFilter) setTableFilter(nextFilter);
      void updateScheduleSettings({
        project_id: project.id,
        last_active_view: nextView,
      }).catch(() => {});
    },
    [project.id]
  );

  // Load summary AI insights once per schedule version (prevents duplicate calls with CPMAssistant)
  useEffect(() => {
    if (!sched.schedule || !sched.schedule.is_valid || sched.schedule.tasks.length === 0) {
      setInsights(null);
      setInsightsKey("");
      return;
    }
    const nextKey = `${project.id}:${sched.schedule.schedule_version}`;
    if (nextKey === insightsKey) return;
    setInsightsKey(nextKey);
    void aiExplainCpmInsights(project.id)
      .then(setInsights)
      .catch(() => {});
  }, [project.id, sched.schedule, insightsKey]);

  // Global keyboard shortcuts (Ctrl+Enter recalc, Escape closes drawers/fullscreen)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void sched.reload(true);
      } else if (e.key === "Escape") {
        if (selectedTaskId) {
          setSelectedTaskId(null);
        } else if (isFullscreen) {
          setIsFullscreen(false);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sched, selectedTaskId, isFullscreen]);

  const selectedTask =
    sched.schedule?.tasks.find((t) => t.task_id === selectedTaskId) ?? null;

  const handleMarkComplete = async (task: CPMTaskResult) => {
    const nextStatus = task.is_completed ? "todo" : "completed";
    const ok = await sched.updateActivity({
      task_id: task.task_id,
      status: nextStatus,
      remaining_duration_minutes: nextStatus === "completed" ? 0 : undefined,
    });
    if (ok) {
      showToast(
        nextStatus === "completed"
          ? `Marked [${task.activity_code}] completed.`
          : `Reopened [${task.activity_code}].`,
        "success"
      );
      void sched.reload(true);
      onTasksMutated();
    }
  };

  const handleDuplicateTask = async (task: CPMTaskResult) => {
    if (!sched.schedule) return;
    const existingCodes = new Set(sched.schedule.tasks.map((t) => t.activity_code));
    let suffix = 2;
    let baseCode = `${task.activity_code}${suffix}`.slice(0, 12);
    while (existingCodes.has(baseCode) && suffix < 100) {
      suffix += 1;
      const tail = String(suffix);
      baseCode = `${task.activity_code.slice(0, Math.max(1, 12 - tail.length))}${tail}`;
    }
    const ok = await sched.createActivity({
      task: {
        project_id: project.id,
        milestone_id: task.milestone_id,
        title: `${task.title} (Copy)`,
        description: task.description,
        phase: task.phase,
        status: "todo",
        priority: task.priority,
        estimated_hours: task.estimated_hours,
        dependency_task_ids: task.predecessor_ids,
      },
      schedule: {
        task_id: "",
        activity_code: baseCode,
        planned_duration_minutes: task.planned_duration_minutes ?? undefined,
        duration_unit: task.duration_unit,
        duration_mode: task.duration_mode,
        include_in_cpm: task.include_in_cpm,
        is_milestone: task.is_milestone,
      },
    });
    if (ok) onTasksMutated();
  };

  const handleValidateClick = async () => {
    try {
      const report = await validateProjectSchedule(project.id);
      if (report.is_valid) {
        showToast(
          `Schedule DAG valid (${report.warnings.length} diagnostic warnings).`,
          "success"
        );
      } else {
        showToast(
          report.errors[0]?.message ?? "Schedule contains validation errors.",
          "error"
        );
      }
    } catch {
      showToast("Validation check failed.", "error");
    }
  };

  if (sched.loading && !sched.schedule) {
    return (
      <div className="space-y-4 animate-pulse" aria-label="Loading schedule workspace">
        <div className="h-24 rounded-xl bg-muted/60" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-muted/60" />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-muted/60" />
      </div>
    );
  }

  if (!sched.schedule) {
    return (
      <CPMEmptyState
        variant="calculation_error"
        errorMessage={sched.error}
        onRetry={() => void sched.reload(true)}
      />
    );
  }

  const s = sched.schedule;
  const impactedSuccessors = deleteTargetTask
    ? deleteTargetTask.successor_ids
        .map((sid) => s.tasks.find((t) => t.task_id === sid))
        .filter((x): x is CPMTaskResult => Boolean(x))
    : [];

  const workspaceContent = (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-40 bg-background p-5 sm:p-6 overflow-y-auto space-y-4"
          : "space-y-4"
      }
    >
      <CPMHeader
        schedule={s}
        recalculating={sched.recalculating}
        isStale={sched.isStale}
        isFullscreen={isFullscreen}
        onRecalculate={() => void sched.reload(true)}
        onCreateActivity={() => {
          setEditingTask(null);
          setDefaultPredIds([]);
          setTaskEditorOpen(true);
        }}
        onOpenExport={() => setExportOpen(true)}
        onOpenSettings={() => navigateView("settings")}
        onToggleFullscreen={() => setIsFullscreen((v) => !v)}
        onValidateSchedule={() => void handleValidateClick()}
        onImportJson={() =>
          void exp.importFromJsonFile(() => {
            void sched.reload(true);
            onTasksMutated();
          })
        }
        onOpenTemplates={() => setTemplatesOpen(true)}
      />

      {/* Responsive Segmented Pill Navigation */}
      <nav
        aria-label="CPM Intelligence sections"
        className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-xl border border-border bg-card p-1.5 shadow-xs"
      >
        {SUB_VIEWS.map((v) => {
          const active = subView === v.id;
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => navigateView(v.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${
                active
                  ? "bg-primary text-primary-foreground font-semibold shadow-xs"
                  : "text-muted-foreground font-medium hover:bg-muted/70 hover:text-foreground"
              }`}
            >
              {v.icon}
              <span>{v.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Main Content Area */}
      {!s.is_valid ? (
        <CPMEmptyState
          variant={s.validation_cycle_path ? "cycle_error" : "calculation_error"}
          errorMessage={s.validation_error}
          cycleLabels={s.validation_cycle_path}
          onRetry={() => void sched.reload(true)}
        />
      ) : s.tasks.length === 0 ? (
        <CPMEmptyState
          variant="no_tasks"
          onCreateActivity={() => {
            setEditingTask(null);
            setDefaultPredIds([]);
            setTaskEditorOpen(true);
          }}
          onOpenTemplates={() => setTemplatesOpen(true)}
          onOpenAiPlanner={() => navigateView("assistant")}
        />
      ) : (
        <>
          {subView === "overview" && (
            <CPMDashboard
              schedule={s}
              insights={insights}
              onNavigateView={navigateView}
              onSelectTask={(tid) => setSelectedTaskId(tid)}
              onEditTask={(tid) => {
                const found = s.tasks.find((t) => t.task_id === tid) ?? null;
                setEditingTask(found);
                setTaskEditorOpen(true);
              }}
              onOpenDurationConverter={() => setConverterOpen(true)}
            />
          )}

          {subView === "network" && (
            <Suspense
              fallback={
                <div className="h-[540px] rounded-xl border border-border bg-card flex items-center justify-center text-xs text-muted-foreground">
                  <Activity className="h-4 w-4 animate-pulse mr-2 text-primary" />
                  Loading interactive CPM network canvas & layout worker...
                </div>
              }
            >
              <LazyCPMNetwork
                schedule={s}
                milestones={milestones}
                reducedMotion={reducedMotion}
                onSelectTask={(tid) => setSelectedTaskId(tid)}
                onEditTask={(t) => {
                  setEditingTask(t);
                  setTaskEditorOpen(true);
                }}
                onCreateWithPredecessor={(predId) => {
                  setEditingTask(null);
                  setDefaultPredIds([predId]);
                  setTaskEditorOpen(true);
                }}
                onCreateParallelTask={(t) => {
                  setEditingTask(null);
                  setDefaultPredIds(t.predecessor_ids);
                  setTaskEditorOpen(true);
                }}
                onDuplicateTask={(t) => void handleDuplicateTask(t)}
                onMarkComplete={(t) => void handleMarkComplete(t)}
                onSimulateDelay={(tid) => {
                  setSimPreselectTaskId(tid);
                  navigateView("simulator");
                }}
                onDeleteTask={(tid) => {
                  const found = s.tasks.find((x) => x.task_id === tid) ?? null;
                  setDeleteTargetTask(found);
                }}
                onAddDependency={sched.addDependency}
                onUpdateDependency={sched.updateDependency}
                onRemoveDependency={sched.removeDependency}
                onUpdateTask={sched.updateActivity}
                onOpenPapersTab={onOpenPapersTab}
                onToast={showToast}
              />
            </Suspense>
          )}

          {subView === "gantt" && (
            <CPMGanttChart
              schedule={s}
              onSelectTask={(tid) => setSelectedTaskId(tid)}
              onApplyBarEdit={async (patch) => {
                const ok = await sched.updateActivity(patch);
                if (ok) {
                  await sched.reload(true);
                  onTasksMutated();
                }
                return ok;
              }}
              onExportGanttPdf={() => void exp.runExport("gantt_pdf")}
            />
          )}

          {subView === "table" && (
            <CPMCalculationTable
              schedule={s}
              activeFilter={tableFilter}
              onChangeFilter={setTableFilter}
              onInlineUpdateTask={async (patch) => {
                const ok = await sched.updateActivity(patch);
                if (ok) onTasksMutated();
                return ok;
              }}
              onSelectTask={(tid) => setSelectedTaskId(tid)}
              onExportCsv={() => void exp.runExport("csv")}
              onExportXlsx={() => void exp.runExport("xlsx")}
            />
          )}

          {subView === "paths" && (
            <CPMCriticalPaths
              schedule={s}
              onNavigateToNetworkPath={() => navigateView("network")}
              onNavigateToGantt={() => navigateView("gantt")}
              onSelectTask={(tid) => setSelectedTaskId(tid)}
              onToast={showToast}
            />
          )}

          {subView === "simulator" && (
            <CPMSimulator
              schedule={s}
              preselectedTaskId={simPreselectTaskId}
              onApplied={() => {
                void sched.reload(true);
                onTasksMutated();
              }}
              onToast={showToast}
            />
          )}

          {subView === "pert" && (
            <CPMPertAnalysis
              schedule={s}
              onUpdateTask={async (patch) => {
                const ok = await sched.updateActivity(patch);
                if (ok) await sched.reload(true);
                return ok;
              }}
              onToast={showToast}
            />
          )}

          {subView === "baselines" && (
            <CPMBaselineComparison
              schedule={s}
              onExportBaselineReport={(bid) =>
                void exp.runExport("baseline_report", { baselineId: bid })
              }
              onToast={showToast}
            />
          )}

          {subView === "assistant" && (
            <CPMAssistant
              schedule={s}
              initialInsights={insights}
              onInsightsUpdated={setInsights}
              onImported={() => {
                void sched.reload(true);
                onTasksMutated();
              }}
              onSimulateSuggestion={(tid) => {
                setSimPreselectTaskId(tid);
                navigateView("simulator");
              }}
              onToast={showToast}
            />
          )}

          {subView === "settings" && (
            <CPMSettings
              schedule={s}
              onUpdateProjectDates={onProjectDatesUpdated}
              onSettingsSaved={() => {
                void sched.reload(true);
                onTasksMutated();
              }}
              onToast={showToast}
            />
          )}
        </>
      )}

      {/* Modals & Drawers */}
      <CPMTaskDrawer
        isOpen={Boolean(selectedTask)}
        onClose={() => setSelectedTaskId(null)}
        projectId={project.id}
        task={selectedTask}
        workingMinutesPerDay={s.settings.working_minutes_per_day}
        onEditTask={(t) => {
          setSelectedTaskId(null);
          setEditingTask(t);
          setTaskEditorOpen(true);
        }}
        onMarkComplete={(t) => void handleMarkComplete(t)}
        onSimulateDelay={(tid) => {
          setSelectedTaskId(null);
          setSimPreselectTaskId(tid);
          navigateView("simulator");
        }}
        onFocusChain={() => {
          setSelectedTaskId(null);
          navigateView("network");
        }}
        onOpenPapersTab={() => {
          setSelectedTaskId(null);
          onOpenPapersTab();
        }}
      />

      <CPMTaskEditor
        isOpen={taskEditorOpen}
        onClose={() => {
          setTaskEditorOpen(false);
          setEditingTask(null);
        }}
        projectId={project.id}
        schedule={s}
        milestones={milestones}
        editingTask={editingTask}
        defaultPredecessorIds={defaultPredIds}
        onCreateTask={async (input) => {
          const ok = await sched.createActivity(input);
          if (ok) onTasksMutated();
          return ok;
        }}
        onUpdateTask={async (input) => {
          const ok = await sched.updateActivity(input);
          if (ok) {
            await sched.reload(true);
            onTasksMutated();
          }
          return ok;
        }}
        onAddDependency={async (taskId, predId) =>
          sched.addDependency({
            task_id: taskId,
            depends_on_task_id: predId,
            dependency_type: "finish_to_start",
            lag_minutes: 0,
          })
        }
        onRemoveDependency={async (taskId, predId) => {
          const edge = s.edges.find(
            (d) => d.to_task_id === taskId && d.from_task_id === predId
          );
          if (!edge) return true;
          return sched.removeDependency(edge.id);
        }}
      />

      <CPMTemplatePickerModal
        isOpen={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        projectId={project.id}
        workingMinutesPerDay={s.settings.working_minutes_per_day}
        onApplied={() => {
          void sched.reload(true);
          onTasksMutated();
        }}
        onToast={showToast}
      />

      <CPMDurationConversionModal
        isOpen={converterOpen}
        onClose={() => setConverterOpen(false)}
        projectId={project.id}
        items={s.legacy_tasks_needing_review}
        workingMinutesPerDay={s.settings.working_minutes_per_day}
        onConverted={() => {
          void sched.reload(true);
          onTasksMutated();
        }}
        onToast={showToast}
      />

      <CPMExportDialog
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        projectId={project.id}
        exporting={exp.exporting}
        onExport={async (fmt, opts) => {
          await exp.runExport(fmt, opts);
        }}
      />

      {/* Safe Deletion Impact Confirmation */}
      <Modal
        isOpen={Boolean(deleteTargetTask)}
        onClose={() => setDeleteTargetTask(null)}
        title={`Delete Activity [${deleteTargetTask?.activity_code}]?`}
        maxWidth="md"
        footer={
          deleteTargetTask ? (
            <>
              <button
                type="button"
                onClick={() => setDeleteTargetTask(null)}
                className="rounded-lg border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = deleteTargetTask.task_id;
                  setDeleteTargetTask(null);
                  try {
                    await deleteProjectTask(id);
                    await sched.reload(true);
                    onTasksMutated();
                    showToast("Activity deleted and schedule updated.", "info");
                  } catch {
                    showToast("Failed to delete activity. Please retry.", "error");
                  }
                }}
                className="rounded-lg bg-destructive px-4 py-1.5 text-xs font-medium text-white hover:bg-destructive"
              >
                Confirm Delete
              </button>
            </>
          ) : undefined
        }
      >
        {deleteTargetTask && (
          <div className="space-y-3 text-xs">
            <p className="text-foreground">
              Are you sure you want to delete <strong>{deleteTargetTask.title}</strong>?
            </p>
            {impactedSuccessors.length > 0 && (
              <div className="rounded-lg border border-warning/35 bg-warning/10 p-2.5 text-warning">
                <div className="font-semibold mb-1">
                  Impacted downstream activities ({impactedSuccessors.length}):
                </div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {impactedSuccessors.map((succ) => (
                    <li key={succ.task_id}>
                      [{succ.activity_code}] {succ.title}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );

  if (isFullscreen && typeof document !== "undefined") {
    return createPortal(workspaceContent, document.body);
  }

  return workspaceContent;
};
export default CPMWorkspace;
