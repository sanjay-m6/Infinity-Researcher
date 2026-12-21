import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  ArrowLeft,
  Wand2,
  Plus,
  Trash2,
  BookOpen,
  Target,
  HelpCircle,
  Lightbulb,
  AlertCircle,
  Archive,
  Check,
  GitBranch,
  ChevronDown,
  LayoutDashboard,
  Compass,
  FileSearch,
  PenTool,
  ShieldCheck,
  Send,
  FileText,
  Bot,
  Settings,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  RotateCcw,
  RefreshCw,
  Download,
  Loader2,
} from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ProjectWithDetails,
  getResearchProject,
  ProjectMilestone,
  listProjectMilestones,
  createProjectMilestone,
  updateProjectMilestone,
  deleteProjectMilestone,
  TaskWithDetails,
  listProjectTasks,
  createProjectTask,
  updateProjectTaskStatus,
  deleteProjectTask,
  ProjectPaper,
  listProjectPapers,
  unlinkPaperFromProject,
  linkPaperToProject,
  updateProjectPaperScreening,
  listProjectSubmissions,
  exportProjectBundle,
  isTauriEnvironment,
  archiveResearchProject,
  deleteResearchProject,
  updateResearchProject,
  listPapers,
  listProjectActivity,
  type ProjectActivityEvent,
  type ScreeningStatus,
  type ProjectSubmission,
  DbPaper,
} from "../../lib/desktop-api";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Alert, AlertDescription } from "../../components/ui/Alert";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { Drawer } from "../../components/ui/Drawer";
import { Modal } from "../../components/ui/Modal";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "../../components/ui/DropdownMenu";
import { useApp, type ProjectContextDestination } from "../../context/AppContext";
import { AiProjectPlannerModal } from "./components/AiProjectPlannerModal";
import { ProjectAiAssistant } from "./components/ProjectAiAssistant";
import { ProjectEvidencePanel } from "./components/ProjectEvidencePanel";
import { ProjectExperimentsPanel } from "./components/ProjectExperimentsPanel";
import { ProjectSubmissionsPanel } from "./components/ProjectSubmissionsPanel";
import { buildFullUpdateProjectInput, parseProjectTags } from "./projectPayload";
import type { CpmSubView } from "./cpm/CPMDashboard";
import type { NavSection } from "../../types/domain";

const LazyCPMWorkspace = React.lazy(() => import("./cpm/CPMWorkspace"));

export type TabType =
  | "overview"
  | "tasks"
  | "timeline"
  | "cpm"
  | "papers"
  | "evidence"
  | "experiments"
  | "submissions"
  | "milestones"
  | "notes"
  | "assistant"
  | "settings"
  | "completion";

type InspectorPane = "notes" | "assistant" | "settings" | null;

interface ProjectDetailViewProps {
  projectId: string;
  allProjects?: ProjectWithDetails[];
  onBack: () => void;
  onProjectUpdated?: () => void;
  onSwitchProject?: (nextProjectId: string) => void;
  onStartAnotherProject?: () => void;
  initialTab?: TabType;
  initialCpmSubView?: CpmSubView;
  initialPlanWarning?: string | null;
  onDismissPlanWarning?: () => void;
}

const DEST_MAP: Record<TabType, ProjectContextDestination> = {
  overview: "overview",
  tasks: "plan",
  milestones: "plan",
  timeline: "plan",
  cpm: "plan",
  papers: "explore",
  evidence: "research",
  experiments: "research",
  submissions: "publish",
  notes: "overview",
  assistant: "overview",
  settings: "overview",
  completion: "publish",
};

export const ProjectDetailView: React.FC<ProjectDetailViewProps> = ({
  projectId,
  allProjects = [],
  onBack,
  onProjectUpdated,
  onSwitchProject,
  onStartAnotherProject,
  initialTab,
  initialCpmSubView,
  initialPlanWarning,
  onDismissPlanWarning,
}) => {
  const {
    showToast,
    setActiveSection,
    setActiveProjectContext,
    setReadingPaper,
    guidedMode,
    setGuidedMode,
  } = useApp();

  const [project, setProject] = useState<ProjectWithDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabType>(initialTab ?? "overview");
  const [cpmSubViewHint, setCpmSubViewHint] = useState<CpmSubView | undefined>(
    initialCpmSubView
  );
  const [inspector, setInspector] = useState<InspectorPane>(null);
  const [nextActionDismissed, setNextActionDismissed] = useState(false);

  const [tasks, setTasks] = useState<TaskWithDetails[]>([]);
  const [milestones, setMilestones] = useState<ProjectMilestone[]>([]);
  const [papers, setLinkedPapers] = useState<ProjectPaper[]>([]);
  const [libraryPapers, setLibraryPapers] = useState<DbPaper[]>([]);
  const [activityEvents, setActivityEvents] = useState<ProjectActivityEvent[]>([]);
  const [submissions, setSubmissions] = useState<ProjectSubmission[]>([]);
  const [isExportPreviewOpen, setIsExportPreviewOpen] = useState(false);
  const [isExportingBundle, setIsExportingBundle] = useState(false);

  const [isAiPlannerOpen, setIsAiPlannerOpen] = useState(false);
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPhase, setNewTaskPhase] = useState("literature_review");
  const [newTaskPriority, setNewTaskPriority] = useState<
    "low" | "medium" | "high" | "critical"
  >("medium");
  const [isNewMilestoneOpen, setIsNewMilestoneOpen] = useState(false);
  const [newMilestoneTitle, setNewMilestoneTitle] = useState("");
  const [newMilestoneDate, setNewMilestoneDate] = useState("");
  const [isLinkPaperOpen, setIsLinkPaperOpen] = useState(false);
  const [linkPaperSearch, setLinkPaperSearch] = useState("");
  const [selectedPaperToLink, setSelectedPaperToLink] = useState("");

  // Confirmation dialogs
  const [taskToDelete, setTaskToDelete] = useState<{ id: string; title: string } | null>(
    null
  );
  const [milestoneToDelete, setMilestoneToDelete] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [paperToUnlink, setPaperToUnlink] = useState<ProjectPaper | null>(null);
  const [isArchiveConfirmOpen, setIsArchiveConfirmOpen] = useState(false);
  const [isDeleteProjectConfirmOpen, setIsDeleteProjectConfirmOpen] = useState(false);
  const [unsavedAction, setUnsavedAction] = useState<(() => void) | null>(null);

  // Full editable Brief/Settings & Notes state
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editObjective, setEditObjective] = useState("");
  const [editQuestions, setEditQuestions] = useState("");
  const [editHypotheses, setEditHypotheses] = useState("");
  const [editOutcomes, setEditOutcomes] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  const loadAllData = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const proj = await getResearchProject(projectId);
      setProject(proj);
      if (proj) {
        setEditTitle(proj.project.title);
        setEditDescription(proj.project.description || "");
        setEditObjective(proj.project.objective || "");
        setEditQuestions(proj.project.research_questions || "");
        setEditHypotheses(proj.project.hypotheses || "");
        setEditOutcomes(proj.project.expected_outcomes || "");
        setEditNotes(proj.project.notes || "");
      }

      const [loadedTasks, loadedMilestones, loadedPapers, papersPaged, activityRows, subRows] =
        await Promise.all([
          listProjectTasks(projectId),
          listProjectMilestones(projectId),
          listProjectPapers(projectId),
          listPapers({ page_size: 200 }).catch(() => ({ items: [] as DbPaper[] })),
          listProjectActivity(projectId, 12).catch(() => [] as ProjectActivityEvent[]),
          listProjectSubmissions(projectId).catch(() => [] as ProjectSubmission[]),
        ]);

      setTasks(loadedTasks);
      setMilestones(loadedMilestones);
      setLinkedPapers(loadedPapers);
      setLibraryPapers(papersPaged.items || []);
      setActivityEvents(activityRows || []);
      setSubmissions(subRows || []);
    } catch (e) {
      setLoadError(
        e instanceof Error ? e.message : "Failed to load project details."
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setActiveTab(initialTab ?? "overview");
    setCpmSubViewHint(initialCpmSubView);
    setNextActionDismissed(false);
    setInspector(null);
    void loadAllData();
  }, [projectId, initialTab, initialCpmSubView, loadAllData]);

  // Sync Frame 3 context into AppContext for cross-view ProjectContextBar
  useEffect(() => {
    if (!project) return;
    setActiveProjectContext({
      projectId: project.project.id,
      projectTitle: project.project.title,
      domainLabel: project.primary_domain_name || project.project.custom_domain_text || null,
      projectDest: DEST_MAP[activeTab],
      subView: activeTab === "cpm" ? cpmSubViewHint ?? null : null,
    });
  }, [project, activeTab, cpmSubViewHint, setActiveProjectContext]);

  const isDirtyNotesOrSettings = useMemo(() => {
    if (!project) return false;
    const pr = project.project;
    return (
      editTitle !== pr.title ||
      editDescription !== (pr.description || "") ||
      editObjective !== (pr.objective || "") ||
      editQuestions !== (pr.research_questions || "") ||
      editHypotheses !== (pr.hypotheses || "") ||
      editOutcomes !== (pr.expected_outcomes || "") ||
      editNotes !== (pr.notes || "")
    );
  }, [
    project,
    editTitle,
    editDescription,
    editObjective,
    editQuestions,
    editHypotheses,
    editOutcomes,
    editNotes,
  ]);

  const guardUnsaved = (action: () => void) => {
    if (isDirtyNotesOrSettings) {
      setUnsavedAction(() => action);
      return;
    }
    action();
  };

  // Duplicate-title disambiguation helper for the Project Switcher
  const titleCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of allProjects) {
      map.set(item.project.title, (map.get(item.project.title) || 0) + 1);
    }
    return map;
  }, [allProjects]);

  const openExternalDest = (dest: ProjectContextDestination, section: NavSection) => {
    if (!project) return;
    guardUnsaved(() => {
      setActiveProjectContext({
        projectId: project.project.id,
        projectTitle: project.project.title,
        domainLabel: project.primary_domain_name || project.project.custom_domain_text || null,
        projectDest: dest,
      });
      setActiveSection(section);
    });
  };

  const handleTaskStatusToggle = async (task: TaskWithDetails) => {
    const nextStatus = task.task.status === "completed" ? "todo" : "completed";
    try {
      await updateProjectTaskStatus(task.task.id, nextStatus);
      await loadAllData();
      onProjectUpdated?.();
      if (nextStatus === "todo") {
        showToast(
          `Reopened "${task.task.title}". Downstream task statuses are unchanged.`,
          "info"
        );
      }
    } catch (e) {
      showToast(
        e instanceof Error ? e.message : "Failed to update task status.",
        "error"
      );
    }
  };

  const handleTaskStatusChange = async (taskId: string, nextStatus: string) => {
    try {
      await updateProjectTaskStatus(taskId, nextStatus);
      await loadAllData();
      onProjectUpdated?.();
    } catch (e) {
      showToast(
        e instanceof Error ? e.message : "Failed to change task status.",
        "error"
      );
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    try {
      await createProjectTask({
        project_id: projectId,
        title: newTaskTitle.trim(),
        phase: newTaskPhase,
        priority: newTaskPriority,
        status: "todo",
      });
      setNewTaskTitle("");
      setIsNewTaskOpen(false);
      await loadAllData();
      onProjectUpdated?.();
      showToast("Task added.", "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to create task.", "error");
    }
  };

  const handleConfirmDeleteTask = async () => {
    if (!taskToDelete) return;
    try {
      await deleteProjectTask(taskToDelete.id);
      showToast(`Task "${taskToDelete.title}" deleted.`, "info");
      await loadAllData();
      onProjectUpdated?.();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to delete task.", "error");
    } finally {
      setTaskToDelete(null);
    }
  };

  const handleCreateMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMilestoneTitle.trim()) return;
    try {
      await createProjectMilestone({
        project_id: projectId,
        title: newMilestoneTitle.trim(),
        due_date: newMilestoneDate ? new Date(newMilestoneDate).toISOString() : undefined,
      });
      setNewMilestoneTitle("");
      setNewMilestoneDate("");
      setIsNewMilestoneOpen(false);
      await loadAllData();
      onProjectUpdated?.();
      showToast("Milestone added.", "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to create milestone.", "error");
    }
  };

  const handleToggleMilestone = async (m: ProjectMilestone) => {
    try {
      await updateProjectMilestone({
        id: m.id,
        title: m.title,
        description: m.description || undefined,
        due_date: m.due_date || undefined,
        is_completed: !m.is_completed,
      });
      await loadAllData();
      onProjectUpdated?.();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to update milestone.", "error");
    }
  };

  const handleConfirmDeleteMilestone = async () => {
    if (!milestoneToDelete) return;
    try {
      await deleteProjectMilestone(milestoneToDelete.id);
      showToast(`Milestone "${milestoneToDelete.title}" deleted.`, "info");
      await loadAllData();
      onProjectUpdated?.();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to delete milestone.", "error");
    } finally {
      setMilestoneToDelete(null);
    }
  };

  const handleLinkPaper = async () => {
    if (!selectedPaperToLink) return;
    try {
      await linkPaperToProject(projectId, selectedPaperToLink, "reference");
      setSelectedPaperToLink("");
      setLinkPaperSearch("");
      setIsLinkPaperOpen(false);
      await loadAllData();
      onProjectUpdated?.();
      showToast("Paper linked to project.", "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to link paper.", "error");
    }
  };

  const handleScreeningChange = async (paperId: string, nextStatus: ScreeningStatus) => {
    try {
      await updateProjectPaperScreening(projectId, paperId, nextStatus);
      setLinkedPapers((prev) =>
        prev.map((pp) =>
          pp.paper_id === paperId ? { ...pp, screening_status: nextStatus } : pp
        )
      );
      showToast(`Screening decision updated to "${nextStatus}".`, "info");
    } catch (e) {
      showToast(
        e instanceof Error ? e.message : "Failed to update screening status.",
        "error"
      );
    }
  };

  const handleExportProjectZip = async () => {
    if (!project || isExportingBundle) return;
    if (!isTauriEnvironment()) {
      showToast("ZIP bundle export requires the desktop Tauri runtime.", "warning");
      return;
    }
    const safeSlug =
      project.project.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "")
        .slice(0, 40) || "research_project";
    setIsExportingBundle(true);
    try {
      const targetPath = await save({
        defaultPath: `${safeSlug}_bundle.zip`,
        filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
      });
      if (!targetPath) return;
      const result = await exportProjectBundle(projectId, targetPath);
      setIsExportPreviewOpen(false);
      showToast(
        `Exported ${result.manifest.files.length} files (${Math.round(result.bytes_written / 1024)} KB) to ${result.output_path}.`,
        "success"
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Failed to export project ZIP bundle.",
        "error"
      );
    } finally {
      setIsExportingBundle(false);
    }
  };

  const handleConfirmUnlinkPaper = async () => {
    if (!paperToUnlink) return;
    try {
      await unlinkPaperFromProject(projectId, paperToUnlink.paper_id);
      showToast(
        `Unlinked "${paperToUnlink.paper_title}". Shared Library record remains intact.`,
        "info"
      );
      await loadAllData();
      onProjectUpdated?.();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to unlink paper.", "error");
    } finally {
      setPaperToUnlink(null);
    }
  };

  // Full-payload safe save (prevents wiping omitted columns to NULL / "[]")
  const handleSaveSettings = async (overrides?: {
    notes?: string;
    status?: ProjectWithDetails["project"]["status"];
  }) => {
    if (!project || savingSettings) return;
    const cleanTitle = editTitle.trim();
    if (!cleanTitle) {
      showToast("Project title cannot be empty.", "error");
      return;
    }
    setSavingSettings(true);
    try {
      const payload = buildFullUpdateProjectInput(project.project, {
        title: cleanTitle,
        description: editDescription.trim() || null,
        objective: editObjective.trim() || null,
        research_questions: editQuestions.trim() || null,
        hypotheses: editHypotheses.trim() || null,
        expected_outcomes: editOutcomes.trim() || null,
        notes: overrides?.notes !== undefined ? overrides.notes : editNotes,
        status: overrides?.status !== undefined ? overrides.status : project.project.status,
      });
      await updateResearchProject(payload);
      await loadAllData();
      onProjectUpdated?.();
      showToast(
        overrides?.status === "completed"
          ? "Project marked complete."
          : overrides?.status === "active" && project.project.status === "completed"
            ? "Project reopened."
            : "Project saved.",
        "success"
      );
    } catch (e) {
      showToast(
        e instanceof Error ? e.message : "Failed to save project changes.",
        "error"
      );
      throw e;
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAppendCopilotNote = async (content: string) => {
    if (!project) return;
    const existing = editNotes || project.project.notes || "";
    const nextNotes = existing.trim() ? `${existing.trim()}\n\n${content}` : content;
    await handleSaveSettings({ notes: nextNotes });
    setEditNotes(nextNotes);
  };

  const handleConfirmArchive = async () => {
    try {
      await archiveResearchProject(projectId);
      showToast("Project archived.", "info");
      onProjectUpdated?.();
      onBack();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to archive project.", "error");
    } finally {
      setIsArchiveConfirmOpen(false);
    }
  };

  const handleConfirmDeleteProject = async () => {
    try {
      await deleteResearchProject(projectId);
      showToast(
        "Project deleted. Shared papers in your global Library remain intact.",
        "info"
      );
      onProjectUpdated?.();
      onBack();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to delete project.", "error");
    } finally {
      setIsDeleteProjectConfirmOpen(false);
    }
  };

  // Compute progress excluding cancelled tasks (matches updated Rust repo!)
  const activeTasks = useMemo(
    () => tasks.filter((t) => t.task.status !== "cancelled"),
    [tasks]
  );
  const completedTasks = activeTasks.filter((t) => t.task.status === "completed").length;
  const progressPercent =
    activeTasks.length > 0
      ? Math.round((completedTasks / activeTasks.length) * 100)
      : 0;
  const blockedTasks = activeTasks.filter(
    (t) => t.is_blocked || t.task.status === "blocked"
  );
  const openReadyTask = activeTasks.find(
    (t) => t.task.status !== "completed" && !t.is_blocked && t.task.status !== "blocked"
  );
  const nextMilestone = milestones.find((m) => !m.is_completed) ?? null;

  const filteredLibraryToLink = useMemo(() => {
    const linkedIds = new Set(papers.map((pp) => pp.paper_id));
    const q = linkPaperSearch.trim().toLowerCase();
    return libraryPapers.filter(
      (lp) => !linkedIds.has(lp.id) && (!q || lp.title.toLowerCase().includes(q))
    );
  }, [libraryPapers, papers, linkPaperSearch]);

  if (loading && !project) {
    return (
      <div className="py-24 text-center space-y-3">
        <Loader2 className="animate-spin w-6 h-6 text-primary mx-auto" strokeWidth={1.5} />
        <p className="text-sm text-muted-foreground">Loading project workspace…</p>
      </div>
    );
  }

  if (loadError || !project) {
    return (
      <Alert variant="destructive" className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <AlertDescription>{loadError || "Project not found."}</AlertDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="xs" onClick={onBack}>
            Back to Projects
          </Button>
          <Button type="button" variant="outline" size="xs" onClick={() => void loadAllData()}>
            <RefreshCw className="w-3 h-3 mr-1" />
            Retry
          </Button>
        </div>
      </Alert>
    );
  }

  const p = project.project;
  const tagsList = parseProjectTags(p.tags_json);
  const currentDest = DEST_MAP[activeTab];

  // Truthful next useful action (never invents deadlines or counts!)
  const suggestedAction = (() => {
    if (blockedTasks.length > 0) {
      const first = blockedTasks[0];
      const unmet = first.unmet_dependency_titles?.[0];
      return {
        title: `Resolve blocker on "${first.task.title}"`,
        reason: unmet
          ? `Waiting on prerequisite "${unmet}" (Tasks DB)`
          : `Marked blocked in your project tasks (Tasks DB)`,
        cta: "Open Tasks",
        onClick: () => setActiveTab("tasks"),
      };
    }
    if (openReadyTask) {
      return {
        title: `Continue "${openReadyTask.task.title}"`,
        reason: `Next open unblocked task (${openReadyTask.task.phase.replace(/_/g, " ")})`,
        cta: "Open Tasks",
        onClick: () => setActiveTab("tasks"),
      };
    }
    if (activeTasks.length === 0) {
      return {
        title: "Build your research plan",
        reason: "No tasks yet — add manually, pick a CPM template, or run AI Planner.",
        cta: "Open Plan",
        onClick: () => setActiveTab("tasks"),
      };
    }
    if (papers.length === 0) {
      return {
        title: "Find and link supporting literature",
        reason: "0 papers linked to this project yet.",
        cta: "Explore papers",
        onClick: () => openExternalDest("explore", "discover"),
      };
    }
    if (nextMilestone) {
      return {
        title: `Review milestone "${nextMilestone.title}"`,
        reason: nextMilestone.due_date
          ? `Target date: ${new Date(nextMilestone.due_date).toLocaleDateString()}`
          : "No target date set",
        cta: "View Milestones",
        onClick: () => setActiveTab("milestones"),
      };
    }
    return {
      title: "Review completion checklist",
      reason: `${completedTasks} of ${activeTasks.length} active tasks completed.`,
      cta: "Open Completion",
      onClick: () => setActiveTab("completion"),
    };
  })();

  const navDestinations: Array<{
    id: ProjectContextDestination;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    onClick: () => void;
  }> = [
      { id: "overview", label: "Overview", icon: LayoutDashboard, onClick: () => setActiveTab("overview") },
      { id: "plan", label: "Plan", icon: GitBranch, onClick: () => setActiveTab("tasks") },
      { id: "explore", label: "Explore", icon: Compass, onClick: () => setActiveTab("papers") },
      {
        id: "research",
        label: "Research",
        icon: FileSearch,
        onClick: () => setActiveTab("evidence"),
      },
      {
        id: "write",
        label: "Write",
        icon: PenTool,
        onClick: () => openExternalDest("write", "academic_writing_assistant"),
      },
      {
        id: "review",
        label: "Review",
        icon: ShieldCheck,
        onClick: () => openExternalDest("review", "citation_checker"),
      },
      {
        id: "publish",
        label: "Publish",
        icon: Send,
        onClick: () => setActiveTab("completion"),
      },
    ];

  return (
    <div className="space-y-6">
      {/* Frame 3 Project Header Bar */}
      <div className="space-y-3 pb-4 border-b border-border">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => guardUnsaved(onBack)}
              aria-label="Back to Projects"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground rounded-lg border border-border hover:bg-muted transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span className="hidden sm:inline">Projects</span>
            </button>

            {/* Project Switcher (full title tooltip + duplicate disambiguation) */}
            {allProjects.length > 1 && onSwitchProject ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  title={p.title}
                  aria-label={`Switch project. Active: ${p.title}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-muted transition-colors max-w-[300px] sm:max-w-[420px] cursor-pointer"
                >
                  <span className="truncate">{p.title}</span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="left" className="w-72 max-h-72 overflow-y-auto">
                  <DropdownMenuLabel>Switch project</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {allProjects.map((item) => {
                    const dup = (titleCounts.get(item.project.title) || 0) > 1;
                    const createdLabel = new Date(item.project.created_at).toLocaleDateString([], {
                      month: "short",
                      year: "numeric",
                    });
                    const isCurr = item.project.id === p.id;
                    return (
                      <DropdownMenuItem
                        key={item.project.id}
                        onClick={() => {
                          if (!isCurr) guardUnsaved(() => onSwitchProject(item.project.id));
                        }}
                        className="flex flex-col items-start gap-0.5"
                      >
                        <span className="text-xs font-medium text-foreground flex items-center gap-1.5 w-full min-w-0">
                          {isCurr && (
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-primary shrink-0"
                            />
                          )}
                          <span className="truncate">{item.project.title}</span>
                        </span>
                        {(dup || item.primary_domain_name) && (
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {item.primary_domain_name || "No domain"} · {createdLabel}
                          </span>
                        )}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <h1
                title={p.title}
                className="text-lg font-semibold text-foreground truncate max-w-[420px]"
              >
                {p.title}
              </h1>
            )}

            <Badge
              variant={
                p.status === "completed"
                  ? "success"
                  : p.status === "on_hold"
                    ? "warning"
                    : p.status === "archived"
                      ? "secondary"
                      : "info"
              }
              size="sm"
            >
              {p.status.replace("_", " ")}
            </Badge>
          </div>

          {/* Right Quick Controls: Mode + Inspector Toggles */}
          <div className="flex items-center gap-2 flex-wrap">
            <div
              role="group"
              aria-label="Guidance mode"
              className="inline-flex rounded-lg border border-border bg-card p-0.5 text-[11px]"
            >
              <button
                type="button"
                aria-pressed={guidedMode}
                onClick={() => setGuidedMode(true)}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${guidedMode
                    ? "bg-primary/10 text-primary font-medium"
                    : "text-muted-foreground hover:text-foreground"
                  }`}
              >
                Guided
              </button>
              <button
                type="button"
                aria-pressed={!guidedMode}
                onClick={() => setGuidedMode(false)}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${!guidedMode
                    ? "bg-primary/10 text-primary font-medium"
                    : "text-muted-foreground hover:text-foreground"
                  }`}
              >
                Expert
              </button>
            </div>

            <Button
              type="button"
              variant={inspector === "notes" ? "secondary" : "outline"}
              size="xs"
              onClick={() => setInspector((curr) => (curr === "notes" ? null : "notes"))}
              className="gap-1"
            >
              <FileText className="w-3 h-3" strokeWidth={1.5} />
              Notes
            </Button>
            <Button
              type="button"
              variant={inspector === "assistant" ? "secondary" : "outline"}
              size="xs"
              onClick={() => setInspector((curr) => (curr === "assistant" ? null : "assistant"))}
              className="gap-1"
            >
              <Bot className="w-3 h-3" strokeWidth={1.5} />
              Assistant
            </Button>
            <Button
              type="button"
              variant={inspector === "settings" ? "secondary" : "outline"}
              size="xs"
              onClick={() => setInspector((curr) => (curr === "settings" ? null : "settings"))}
              className="gap-1"
            >
              <Settings className="w-3 h-3" strokeWidth={1.5} />
              Settings
            </Button>
          </div>
        </div>

        {/* 7 Project Destinations */}
        <nav
          aria-label="Project destinations"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar"
        >
          {navDestinations.map((dest) => {
            const Icon = dest.icon;
            const active = currentDest === dest.id;
            return (
              <button
                key={dest.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={dest.onClick}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors shrink-0 cursor-pointer ${active
                    ? "bg-primary text-primary-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{dest.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Secondary Navigation Strip for Plan / Explore / Publish */}
        {currentDest === "plan" && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1 flex-wrap tabular-nums">
              {[
                { id: "tasks" as TabType, label: `Tasks (${tasks.length})` },
                { id: "milestones" as TabType, label: `Milestones (${milestones.length})` },
                { id: "timeline" as TabType, label: "Timeline" },
                { id: "cpm" as TabType, label: "Critical Path (CPM)" },
              ].map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setActiveTab(sub.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer border transition-colors ${activeTab === sub.id
                      ? "bg-primary/10 text-primary border-primary/25"
                      : "bg-card text-muted-foreground border-border hover:text-foreground"
                    }`}
                >
                  {sub.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => setIsAiPlannerOpen(true)}
                className="gap-1 text-primary border-primary/25"
              >
                <Wand2 className="w-3 h-3" strokeWidth={1.5} />
                AI planner
              </Button>
              <Button
                type="button"
                size="xs"
                onClick={() => setIsNewTaskOpen(true)}
                className="gap-1"
              >
                <Plus className="w-3 h-3" strokeWidth={1.5} />
                Add task
              </Button>
            </div>
          </div>
        )}

        {currentDest === "explore" && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActiveTab("papers")}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-primary/10 text-primary border border-primary/30 cursor-pointer"
            >
              Linked Papers ({papers.length})
            </button>
            <button
              type="button"
              onClick={() => openExternalDest("explore", "discover")}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-card text-muted-foreground border border-border hover:text-foreground cursor-pointer"
            >
              <Compass className="w-3 h-3" />
              Search Discover (global session)
            </button>
            <button
              type="button"
              onClick={() => openExternalDest("explore", "collections")}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-card text-muted-foreground border border-border hover:text-foreground cursor-pointer"
            >
              Collections (global)
            </button>
          </div>
        )}

        {currentDest === "research" && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActiveTab("evidence")}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer border ${
                activeTab === "evidence"
                  ? "bg-primary/10 text-primary border-primary/30"
                  : "bg-card text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              Evidence Records
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("experiments")}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer border ${
                activeTab === "experiments"
                  ? "bg-primary/10 text-primary border-primary/30"
                  : "bg-card text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              Experiment Log
            </button>
            <button
              type="button"
              onClick={() => openExternalDest("research", "literature_workspace")}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-card text-muted-foreground border border-border hover:text-foreground cursor-pointer"
            >
              Literature Workspace (scoped)
            </button>
            <button
              type="button"
              onClick={() => openExternalDest("research", "review_matrix")}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-card text-muted-foreground border border-border hover:text-foreground cursor-pointer"
            >
              Review Matrix (scoped)
            </button>
          </div>
        )}

        {currentDest === "publish" && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActiveTab("completion")}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer border ${
                activeTab === "completion"
                  ? "bg-primary/10 text-primary border-primary/30"
                  : "bg-card text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              Completion Checklist
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("submissions")}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer border ${
                activeTab === "submissions"
                  ? "bg-primary/10 text-primary border-primary/30"
                  : "bg-card text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              Submission Tracker ({submissions.length})
            </button>
            <button
              type="button"
              onClick={() => openExternalDest("publish", "publish_guide")}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-card text-muted-foreground border border-border hover:text-foreground cursor-pointer"
            >
              <Send className="w-3 h-3" />
              Open Publish Guide (all 8 tabs)
            </button>
          </div>
        )}
      </div>

      {/* Post-Create AI Plan Failure Banner (Never re-creates project on retry!) */}
      {initialPlanWarning && (
        <Alert variant="warning" className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <AlertDescription className="text-xs">
              Project was created safely, but plan generation failed: {initialPlanWarning}
            </AlertDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setIsAiPlannerOpen(true)}
            >
              Retry plan
            </Button>
            {onDismissPlanWarning && (
              <Button type="button" variant="ghost" size="xs" onClick={onDismissPlanWarning}>
                Dismiss
              </Button>
            )}
          </div>
        </Alert>
      )}

      {/* 1. OVERVIEW (P01) */}
      {activeTab === "overview" && (
        <div className="space-y-6">
          {guidedMode && !nextActionDismissed && (
            <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="text-[11px] font-medium text-primary">
                  Suggested next step (guided mode)
                </div>
                <div className="text-sm font-semibold text-foreground">{suggestedAction.title}</div>
                <div className="text-xs text-muted-foreground">{suggestedAction.reason}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button type="button" variant="ghost" size="xs" onClick={() => setNextActionDismissed(true)}>
                  Dismiss
                </Button>
                <Button type="button" variant="primary" size="sm" onClick={suggestedAction.onClick}>
                  {suggestedAction.cta}
                </Button>
              </div>
            </div>
          )}

          {/* 4 Separated KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl border border-border bg-card space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Task progress</span>
                <span className="font-semibold text-foreground tabular-nums">
                  {activeTasks.length === 0 ? "—" : `${progressPercent}%`}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-primary transition-[width]"
                  style={{ width: `${activeTasks.length === 0 ? 0 : progressPercent}%` }}
                />
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {activeTasks.length === 0
                  ? "No tasks yet"
                  : `${completedTasks} / ${activeTasks.length} completed (excludes cancelled)`}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-border bg-card space-y-1">
              <div className="text-xs text-muted-foreground">Schedule forecast</div>
              <div className="text-sm font-semibold text-foreground flex items-center gap-2 pt-1">
                <GitBranch className="w-4 h-4 text-primary" strokeWidth={1.5} />
                <span>{activeTasks.length === 0 ? "Not scheduled" : "View CPM"}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCpmSubViewHint("overview");
                  setActiveTab("cpm");
                }}
                className="text-[11px] text-primary hover:underline font-medium cursor-pointer"
              >
                Open CPM overview →
              </button>
            </div>

            <div className="p-4 rounded-xl border border-border bg-card space-y-1">
              <div className="text-xs text-muted-foreground">Next milestone</div>
              <div className="text-sm font-semibold text-foreground truncate">
                {nextMilestone ? nextMilestone.title : "None open"}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {nextMilestone?.due_date
                  ? `Target ${new Date(nextMilestone.due_date).toLocaleDateString()}`
                  : p.target_deadline
                    ? `Project deadline ${new Date(p.target_deadline).toLocaleDateString()}`
                    : "No deadline"}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-border bg-card space-y-1">
              <div className="text-xs text-muted-foreground">Publication status</div>
              <div className="text-sm font-semibold text-foreground tabular-nums">
                {submissions.some(
                  (s) => s.status === "published" && s.decision_evidence?.trim()
                )
                  ? "Published (verified)"
                  : submissions.some((s) => s.status === "accepted")
                    ? "Accepted"
                    : submissions.length > 0
                      ? `${submissions.length} submission(s) tracked`
                      : "Optional / not recorded"}
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("submissions")}
                className="text-[11px] text-primary hover:underline font-medium cursor-pointer"
              >
                Open submission tracker →
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 space-y-4">
              {/* Research Brief */}
              <div className="p-5 rounded-xl border border-border bg-card space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                    <Target className="w-4 h-4 text-primary" strokeWidth={1.5} />
                    Research brief
                  </h3>
                  <button
                    type="button"
                    onClick={() => setInspector("settings")}
                    className="text-xs text-primary hover:underline cursor-pointer"
                  >
                    Edit brief
                  </button>
                </div>
                <p className="text-xs text-foreground leading-relaxed whitespace-pre-wrap">
                  {p.objective || "No primary objective recorded yet."}
                </p>
                {p.description && (
                  <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">
                    {p.description}
                  </p>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-border-subtle">
                  <div>
                    <div className="text-[11px] font-medium text-foreground flex items-center gap-1 mb-1">
                      <HelpCircle className="w-3 h-3 text-warning" strokeWidth={1.5} />
                      Research questions
                    </div>
                    <div className="text-xs text-muted-foreground whitespace-pre-wrap font-mono">
                      {p.research_questions || "None specified."}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-foreground flex items-center gap-1 mb-1">
                      <Lightbulb className="w-3 h-3 text-primary" strokeWidth={1.5} />
                      Hypotheses and expected outputs
                    </div>
                    <div className="text-xs text-muted-foreground whitespace-pre-wrap">
                      {p.hypotheses || "No hypotheses."}
                      {p.expected_outcomes ? `\nOutputs: ${p.expected_outcomes}` : ""}
                    </div>
                  </div>
                </div>
                {tagsList.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {tagsList.map((tag) => (
                      <Badge key={tag} variant="outline" size="sm">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              {/* Active Blockers */}
              {blockedTasks.length > 0 && (
                <div className="p-4 rounded-xl border border-warning/25 bg-warning-muted space-y-2">
                  <h3 className="text-xs font-semibold text-warning flex items-center gap-2 tabular-nums">
                    <AlertCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Active blockers ({blockedTasks.length})
                  </h3>
                  <ul className="space-y-1 text-xs">
                    {blockedTasks.slice(0, 5).map((bt) => (
                      <li key={bt.task.id} className="text-foreground">
                        <strong className="font-semibold">{bt.task.title}</strong>
                        {bt.unmet_dependency_titles && bt.unmet_dependency_titles.length > 0 ? (
                          <span className="text-muted-foreground">
                            {" "}
                            — waiting on {bt.unmet_dependency_titles.join(", ")}
                          </span>
                        ) : (
                          <span className="text-muted-foreground"> — marked blocked</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Right Column: Recent Activity (wired to listProjectActivity!) */}
            <div className="p-5 rounded-xl border border-border bg-card space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Recent activity</h3>
              {activityEvents.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No recorded activity events yet.
                </p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {activityEvents.map((ev) => (
                    <li
                      key={ev.id}
                      className="pb-2 border-b border-border-subtle last:border-b-0 last:pb-0"
                    >
                      <div className="font-medium text-foreground">{ev.title}</div>
                      <div className="text-[11px] text-muted-foreground mt-1 tabular-nums">
                        {new Date(ev.created_at).toLocaleString()}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. TASKS (P02) */}
      {activeTab === "tasks" && (
        <div className="space-y-3">
          {tasks.length === 0 ? (
            <div className="text-center py-12 border border-dashed border-border rounded-xl p-6 space-y-3">
              <div className="text-sm font-semibold text-foreground">No tasks yet</div>
              <p className="text-xs text-muted-foreground">
                Add a task manually, open a CPM schedule template, or run AI Project Planner.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => setIsNewTaskOpen(true)}>
                  Add Task
                </Button>
                <Button variant="outline" size="sm" onClick={() => setActiveTab("cpm")}>
                  Use CPM Templates
                </Button>
                <Button variant="outline" size="sm" onClick={() => setIsAiPlannerOpen(true)}>
                  Generate AI Plan
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {tasks.map((item) => {
                const t = item.task;
                const done = t.status === "completed";
                return (
                  <div
                    key={t.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-border bg-card"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`}
                        onClick={() => void handleTaskStatusToggle(item)}
                        className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 cursor-pointer ${done
                            ? "bg-primary border-primary text-primary-foreground"
                            : "border-border hover:border-primary"
                          }`}
                      >
                        {done && <Check className="w-3 h-3" />}
                      </button>
                      <div className="min-w-0">
                        <div
                          className={`text-xs font-semibold ${done || t.status === "cancelled"
                              ? "line-through text-muted-foreground"
                              : "text-foreground"
                            }`}
                        >
                          {t.title}
                        </div>
                        {t.description && (
                          <div className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">
                            {t.description}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2 mt-2">
                          <Badge variant="outline" size="sm">
                            {t.phase.replace(/_/g, " ")}
                          </Badge>
                          <Badge
                            variant={
                              t.priority === "critical"
                                ? "destructive"
                                : t.priority === "high"
                                  ? "warning"
                                  : "secondary"
                            }
                            size="sm"
                          >
                            {t.priority}
                          </Badge>
                          {item.milestone_title && (
                            <span className="text-[11px] text-muted-foreground">
                              Milestone: {item.milestone_title}
                            </span>
                          )}
                          {t.status === "blocked" && (
                            <Badge variant="destructive" size="sm">
                              Marked blocked
                            </Badge>
                          )}
                          {item.is_blocked && (
                            <span className="text-[11px] px-2 py-0.5 rounded-md bg-warning-muted text-warning font-medium inline-flex items-center gap-1 tabular-nums">
                              <AlertCircle className="w-3 h-3" strokeWidth={1.5} />
                              {item.unmet_dependency_titles &&
                                item.unmet_dependency_titles.length > 0
                                ? `Waiting on: ${item.unmet_dependency_titles.join(", ")}`
                                : `Waiting on ${item.dependencies.length} prereq(s)`}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        aria-label={`Status for ${t.title}`}
                        value={t.status}
                        onChange={(e) => void handleTaskStatusChange(t.id, e.target.value)}
                        className="text-xs px-2 py-1 rounded-lg border border-border bg-background text-foreground"
                      >
                        <option value="backlog">Backlog</option>
                        <option value="todo">To Do</option>
                        <option value="in_progress">In Progress</option>
                        <option value="blocked">Blocked</option>
                        <option value="completed">Completed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => setTaskToDelete({ id: t.id, title: t.title })}
                        className="p-1.5 text-muted-foreground hover:text-destructive rounded-lg hover:bg-muted transition-colors cursor-pointer"
                        aria-label={`Delete task ${t.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 3. TIMELINE */}
      {activeTab === "timeline" && (
        <div className="p-5 rounded-xl border border-border bg-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">Chronological roadmap</h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setCpmSubViewHint("gantt");
                setActiveTab("cpm");
              }}
              className="gap-1.5 text-xs"
            >
              <GitBranch className="w-3.5 h-3.5 text-primary" />
              Open Critical Path &amp; Gantt
            </Button>
          </div>
          {milestones.length === 0 ? (
            <p className="text-xs text-muted-foreground">No milestones added yet.</p>
          ) : (
            <div className="relative border-l-2 border-primary/30 pl-6 ml-3 space-y-6">
              {milestones.map((m) => (
                <div key={m.id} className="relative">
                  <div
                    className={`absolute -left-[31px] top-0 w-4 h-4 rounded-full border-2 ${m.is_completed
                        ? "bg-primary border-primary"
                        : "bg-background border-primary"
                      }`}
                  />
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-foreground">{m.title}</span>
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {m.due_date
                          ? `Due ${new Date(m.due_date).toLocaleDateString()}`
                          : "No deadline"}
                      </span>
                    </div>
                    {m.description && (
                      <p className="text-xs text-muted-foreground">{m.description}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. LINKED PAPERS (P04) */}
      {activeTab === "papers" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              {papers.length} linked paper(s) · Unlinking leaves shared Library records intact.
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openExternalDest("explore", "discover")}
                className="text-xs gap-1"
              >
                <Compass className="w-3.5 h-3.5" />
                Find Papers
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setIsLinkPaperOpen(true)}
                className="text-xs gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Link from Library
              </Button>
            </div>
          </div>

          {papers.length === 0 ? (
            <div className="text-center py-12 border border-dashed border-border rounded-xl p-6 space-y-2">
              <BookOpen className="w-7 h-7 text-muted-foreground mx-auto opacity-60" strokeWidth={1.5} />
              <div className="text-sm font-semibold text-foreground">
                No papers linked to this project
              </div>
              <p className="text-xs text-muted-foreground">
                Your global Library may still contain papers. Link existing ones or search Discover.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {papers.map((item) => (
                <div
                  key={item.id}
                  className="p-4 rounded-xl border border-border bg-card flex flex-col justify-between space-y-3"
                >
                  <div>
                    <h4 className="text-xs font-semibold text-foreground line-clamp-2">
                      {item.paper_title}
                    </h4>
                    {item.paper_authors && item.paper_authors.length > 0 && (
                      <div className="text-[11px] text-muted-foreground mt-1">
                        {item.paper_authors.join(", ")}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      <Badge variant="outline" size="sm">
                        {item.relationship_type || "Reference"}
                      </Badge>
                      <Badge variant="secondary" size="sm">
                        Global Library Record
                      </Badge>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                      <label
                        htmlFor={`screen-${item.paper_id}`}
                        className="text-muted-foreground shrink-0"
                      >
                        Project screening:
                      </label>
                      <select
                        id={`screen-${item.paper_id}`}
                        aria-label={`Project screening status for ${item.paper_title}`}
                        value={item.screening_status || "undecided"}
                        onChange={(e) =>
                          void handleScreeningChange(
                            item.paper_id,
                            e.target.value as ScreeningStatus
                          )
                        }
                        className="px-2 py-0.5 rounded border border-border bg-background text-foreground text-[11px]"
                      >
                        <option value="undecided">Undecided</option>
                        <option value="include">Include</option>
                        <option value="maybe">Maybe</option>
                        <option value="exclude">Exclude</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-border-subtle text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setReadingPaper({ id: item.paper_id, title: item.paper_title })
                      }
                      className="inline-flex items-center gap-1 text-primary hover:underline font-medium cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Open Reader
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaperToUnlink(item)}
                      className="text-xs text-destructive hover:underline cursor-pointer"
                    >
                      Unlink from project
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4B. PROJECT EVIDENCE RECORDS & EXPERIMENT LOG */}
      {activeTab === "evidence" && (
        <ProjectEvidencePanel
          projectId={projectId}
          linkedPapers={papers}
          onOpenReader={(paperId, paperTitle, targetPage) =>
            setReadingPaper({ id: paperId, title: paperTitle, targetPage })
          }
          onNotify={showToast}
        />
      )}

      {activeTab === "experiments" && (
        <ProjectExperimentsPanel
          projectId={projectId}
          tasks={tasks}
          onNotify={showToast}
        />
      )}

      {activeTab === "submissions" && (
        <ProjectSubmissionsPanel
          projectId={projectId}
          onSubmissionsChanged={setSubmissions}
          onTaskCreated={() => {
            void loadAllData();
            onProjectUpdated?.();
          }}
          onNotify={showToast}
        />
      )}

      {/* 5. MILESTONES */}
      {activeTab === "milestones" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-xs text-muted-foreground">
              {milestones.length} project milestones
            </div>
            <Button size="sm" onClick={() => setIsNewMilestoneOpen(true)} className="text-xs gap-1">
              <Plus className="w-3.5 h-3.5" />
              Add Milestone
            </Button>
          </div>
          <div className="space-y-3">
            {milestones.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between p-4 rounded-xl border border-border bg-card"
              >
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={m.is_completed}
                    onChange={() => void handleToggleMilestone(m)}
                    className="rounded text-primary focus:ring-primary w-4 h-4"
                  />
                  <div>
                    <div
                      className={`text-sm font-semibold ${m.is_completed
                          ? "line-through text-muted-foreground"
                          : "text-foreground"
                        }`}
                    >
                      {m.title}
                    </div>
                    {m.description && (
                      <div className="text-xs text-muted-foreground mt-0.5">{m.description}</div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span className="text-muted-foreground">
                    {m.due_date
                      ? `Target: ${new Date(m.due_date).toLocaleDateString()}`
                      : "No deadline"}
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete milestone ${m.title}`}
                    onClick={() => setMilestoneToDelete({ id: m.id, title: m.title })}
                    className="text-muted-foreground hover:text-destructive p-1 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. CPM INTELLIGENCE (P03) */}
      {activeTab === "cpm" && (
        <React.Suspense
          fallback={
            <div className="p-8 rounded-xl border border-border bg-card text-center text-xs text-muted-foreground">
              Loading CPM workspace…
            </div>
          }
        >
          <LazyCPMWorkspace
            project={p}
            milestones={milestones}
            initialSubView={cpmSubViewHint}
            onOpenPapersTab={() => setActiveTab("papers")}
            onProjectDatesUpdated={async (startDate, targetDeadline) => {
              const payload = buildFullUpdateProjectInput(p, {
                start_date: startDate ?? null,
                target_deadline: targetDeadline ?? null,
              });
              await updateResearchProject(payload);
              await loadAllData();
              onProjectUpdated?.();
            }}
            onTasksMutated={() => {
              void loadAllData();
              onProjectUpdated?.();
            }}
          />
        </React.Suspense>
      )}

      {/* 7. DIRECT FALLBACK TABS (Notes / Assistant / Settings) */}
      {activeTab === "notes" && (
        <div className="p-5 rounded-xl border border-border bg-card space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Project notes</h3>
          <textarea
            rows={10}
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
            placeholder="Record preliminary findings, meeting logs, or methodology notes…"
            className="w-full p-3 rounded-lg border border-input bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">
              {editNotes !== (p.notes || "") ? "Unsaved changes" : "Saved"}
            </span>
            <Button
              size="sm"
              isLoading={savingSettings}
              onClick={() => void handleSaveSettings()}
            >
              Save Notes
            </Button>
          </div>
        </div>
      )}

      {activeTab === "assistant" && (
        <ProjectAiAssistant
          projectId={projectId}
          projectTitle={p.title}
          onAppendToProjectNotes={handleAppendCopilotNote}
        />
      )}

      {activeTab === "settings" && (
        <div className="space-y-6 max-w-2xl">
          <div className="p-5 rounded-xl border border-border bg-card space-y-3">
            <h3 className="text-sm font-semibold text-foreground">Edit project brief and details</h3>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground block">Project Title</label>
              <input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground block">Objective</label>
              <textarea
                rows={2}
                value={editObjective}
                onChange={(e) => setEditObjective(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground block">Background</label>
              <textarea
                rows={2}
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-foreground block">Research Questions</label>
                <textarea
                  rows={2}
                  value={editQuestions}
                  onChange={(e) => setEditQuestions(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-foreground block">Hypotheses</label>
                <textarea
                  rows={2}
                  value={editHypotheses}
                  onChange={(e) => setEditHypotheses(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground block">Expected Outputs</label>
              <textarea
                rows={2}
                value={editOutcomes}
                onChange={(e) => setEditOutcomes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
              />
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-muted-foreground">
                {isDirtyNotesOrSettings ? "Unsaved changes" : "All changes saved"}
              </span>
              <Button
                size="sm"
                isLoading={savingSettings}
                onClick={() => void handleSaveSettings()}
              >
                Save Changes
              </Button>
            </div>
          </div>

          <div className="p-5 rounded-xl border border-destructive/25 bg-destructive-muted space-y-3">
            <h3 className="text-sm font-semibold text-destructive">Lifecycle actions</h3>
            <p className="text-xs text-muted-foreground">
              Archive hides this project from active lists. Deleting removes tasks and milestones;
              shared papers in your global Library remain intact.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setIsArchiveConfirmOpen(true)}>
                <Archive className="w-3.5 h-3.5 mr-1" />
                Archive project
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setIsDeleteProjectConfirmOpen(true)}
              >
                <Trash2 className="w-3.5 h-3.5 mr-1" />
                Delete project
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 8. COMPLETION (P11) */}
      {activeTab === "completion" && (
        <div className="space-y-6 max-w-3xl">
          <div className="p-6 rounded-xl border border-border bg-card space-y-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">
                Finish project: {p.title}
              </h2>
              <p className="text-xs text-muted-foreground">
                Publication is optional. Internal reports, coursework, literature reviews, and
                theses can complete cleanly without selecting a venue.
              </p>
            </div>

            <div className="divide-y divide-border rounded-xl border border-border bg-background text-xs">
              <div className="flex items-center justify-between px-4 py-3">
                <span className="flex items-center gap-2">
                  <CheckCircle2
                    className={`w-4 h-4 ${activeTasks.length > 0 && completedTasks === activeTasks.length
                        ? "text-success"
                        : "text-muted-foreground"
                      }`}
                    strokeWidth={1.5}
                  />
                  <span>Active tasks completed</span>
                </span>
                <span className="font-semibold tabular-nums">
                  {activeTasks.length === 0
                    ? "No tasks yet"
                    : `${completedTasks} / ${activeTasks.length}`}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span className="flex items-center gap-2">
                  <CheckCircle2
                    className={`w-4 h-4 ${milestones.length > 0 && milestones.every((m) => m.is_completed)
                        ? "text-success"
                        : "text-muted-foreground"
                      }`}
                    strokeWidth={1.5}
                  />
                  <span>Milestones reached</span>
                </span>
                <span className="font-semibold tabular-nums">
                  {milestones.filter((m) => m.is_completed).length} / {milestones.length}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span>Linked Library papers</span>
                <span className="font-semibold tabular-nums">{papers.length}</span>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span>Publication record (manual)</span>
                <Badge
                  variant={
                    submissions.some(
                      (s) => s.status === "published" && s.decision_evidence?.trim()
                    )
                      ? "success"
                      : "outline"
                  }
                  size="sm"
                >
                  {submissions.some(
                    (s) => s.status === "published" && s.decision_evidence?.trim()
                  )
                    ? "Published (evidence recorded)"
                    : submissions.length > 0
                      ? `${submissions.length} tracked (optional)`
                      : "Optional · Not recorded"}
                </Badge>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              {p.status !== "completed" ? (
                <Button
                  variant="primary"
                  size="sm"
                  isLoading={savingSettings}
                  onClick={() => void handleSaveSettings({ status: "completed" })}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                  Mark complete
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  isLoading={savingSettings}
                  onClick={() => void handleSaveSettings({ status: "active" })}
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1" />
                  Reopen project
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setIsArchiveConfirmOpen(true)}>
                <Archive className="w-3.5 h-3.5 mr-1" />
                Archive project
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setIsDeleteProjectConfirmOpen(true)}
              >
                <Trash2 className="w-3.5 h-3.5 mr-1" />
                Delete project
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-4 border-t border-border">
              <Button variant="outline" size="sm" onClick={() => setActiveTab("overview")}>
                View work
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsExportPreviewOpen(true)}
                className="gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                Export complete project (.zip)
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openExternalDest("publish", "publish_guide")}
              >
                Open Publish Guide
              </Button>
              <Button variant="ghost" size="sm" onClick={() => guardUnsaved(onBack)}>
                Return to Projects
              </Button>
              {onStartAnotherProject && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => guardUnsaved(onStartAnotherProject)}
                  className="ml-auto gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Start another project
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Single Contextual Right Inspector Drawer */}
      <Drawer
        isOpen={Boolean(inspector)}
        onClose={() => guardUnsaved(() => setInspector(null))}
        title={
          inspector === "notes"
            ? `Notes — ${p.title}`
            : inspector === "assistant"
              ? `Assistant — ${p.title}`
              : `Settings — ${p.title}`
        }
        width="lg"
      >
        {inspector === "notes" && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Project-owned scratchpad saved with full payload (preserves brief, dates, domains, and tags).
            </p>
            <textarea
              rows={14}
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              placeholder="Write notes for this project…"
              className="w-full p-3 rounded-xl border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">
                {editNotes !== (p.notes || "") ? "Unsaved changes" : "Saved"}
              </span>
              <Button
                size="sm"
                isLoading={savingSettings}
                onClick={() => void handleSaveSettings()}
              >
                Save Notes
              </Button>
            </div>
          </div>
        )}

        {inspector === "assistant" && (
          <ProjectAiAssistant
            projectId={projectId}
            projectTitle={p.title}
            onAppendToProjectNotes={handleAppendCopilotNote}
            className="h-full"
          />
        )}

        {inspector === "settings" && (
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Title</label>
              <input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Objective</label>
              <textarea
                rows={3}
                value={editObjective}
                onChange={(e) => setEditObjective(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Research Questions</label>
              <textarea
                rows={3}
                value={editQuestions}
                onChange={(e) => setEditQuestions(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Hypotheses</label>
              <textarea
                rows={2}
                value={editHypotheses}
                onChange={(e) => setEditHypotheses(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Expected Outputs</label>
              <textarea
                rows={2}
                value={editOutcomes}
                onChange={(e) => setEditOutcomes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              />
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-muted-foreground">
                {isDirtyNotesOrSettings ? "Unsaved changes" : "Saved"}
              </span>
              <Button
                size="sm"
                isLoading={savingSettings}
                onClick={() => void handleSaveSettings()}
              >
                Save Brief
              </Button>
            </div>
          </div>
        )}
      </Drawer>

      {/* AI Project Planner Modal */}
      <AiProjectPlannerModal
        projectId={projectId}
        projectTitle={p.title}
        isOpen={isAiPlannerOpen}
        onClose={() => setIsAiPlannerOpen(false)}
        onPlanApplied={() => {
          onDismissPlanWarning?.();
          void loadAllData();
          onProjectUpdated?.();
        }}
      />

      {/* Create Task Modal */}
      <Modal
        isOpen={isNewTaskOpen}
        onClose={() => setIsNewTaskOpen(false)}
        title="Add task"
        maxWidth="md"
      >
        <form onSubmit={handleCreateTask} className="space-y-4">
          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">
              Task title
            </label>
            <input
              type="text"
              required
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="e.g., Extract metrics from included paper"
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
                onChange={(e) =>
                  setNewTaskPriority(e.target.value as "low" | "medium" | "high" | "critical")
                }
                className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" type="button" onClick={() => setIsNewTaskOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm">
              Create task
            </Button>
          </div>
        </form>
      </Modal>

      {/* Create Milestone Modal */}
      <Modal
        isOpen={isNewMilestoneOpen}
        onClose={() => setIsNewMilestoneOpen(false)}
        title="Add milestone"
        maxWidth="md"
      >
        <form onSubmit={handleCreateMilestone} className="space-y-4">
          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">
              Milestone title
            </label>
            <input
              type="text"
              required
              value={newMilestoneTitle}
              onChange={(e) => setNewMilestoneTitle(e.target.value)}
              placeholder="e.g., Complete literature matrix"
              className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">
              Target due date
            </label>
            <input
              type="date"
              value={newMilestoneDate}
              onChange={(e) => setNewMilestoneDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setIsNewMilestoneOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm">
              Create milestone
            </Button>
          </div>
        </form>
      </Modal>

      {/* Link Paper Modal (searchable, up to 200 papers) */}
      <Modal
        isOpen={isLinkPaperOpen}
        onClose={() => setIsLinkPaperOpen(false)}
        title="Link paper from Library"
        maxWidth="md"
        footer={
          <>
            <Button variant="ghost" size="sm" type="button" onClick={() => setIsLinkPaperOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void handleLinkPaper()} disabled={!selectedPaperToLink}>
              Link paper
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <input
            type="text"
            value={linkPaperSearch}
            onChange={(e) => setLinkPaperSearch(e.target.value)}
            placeholder="Filter Library papers by title…"
            className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
          />
          <select
            value={selectedPaperToLink}
            onChange={(e) => setSelectedPaperToLink(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground tabular-nums"
          >
            <option value="">Select paper ({filteredLibraryToLink.length} available)…</option>
            {filteredLibraryToLink.map((lp) => (
              <option key={lp.id} value={lp.id}>
                {lp.title} {lp.publication_date ? `(${lp.publication_date.slice(0, 4)})` : ""}
              </option>
            ))}
          </select>
        </div>
      </Modal>

      {/* Export Complete Project (.zip) Preview Dialog */}
      <Modal
        isOpen={isExportPreviewOpen}
        onClose={() => {
          if (!isExportingBundle) setIsExportPreviewOpen(false);
        }}
        title="Export complete project (.zip)"
        maxWidth="md"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={isExportingBundle}
              onClick={() => setIsExportPreviewOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              isLoading={isExportingBundle}
              onClick={() => void handleExportProjectZip()}
            >
              Choose destination and export
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          <p className="text-muted-foreground leading-relaxed">
            Creates a portable local archive containing only data scoped to{" "}
            <strong className="font-semibold text-foreground">{p.title}</strong>:
          </p>
          <ul className="space-y-1 rounded-lg border border-border bg-surface-muted p-3 font-mono text-[11px] text-foreground tabular-nums">
            <li>manifest.json &amp; README.txt</li>
            <li>project_brief.json / project_brief.md &amp; research_profile.json</li>
            <li>tasks_and_milestones.json ({tasks.length} tasks, {milestones.length} milestones)</li>
            <li>linked_papers.json / linked_papers.bib ({papers.length} linked)</li>
            <li>evidence_records.json, experiments.json &amp; submissions.json</li>
            <li>notes.md, activity_log.json &amp; optional cpm_schedule_settings.json</li>
          </ul>
          <p className="text-[11px] text-muted-foreground">
            Shared PDFs stay in your global Library and are referenced by metadata/DOI only.
          </p>
        </div>
      </Modal>

      {/* Unsaved-Work Guard */}
      <ConfirmDialog
        isOpen={Boolean(unsavedAction)}
        onClose={() => setUnsavedAction(null)}
        onConfirm={() => {
          const fn = unsavedAction;
          setUnsavedAction(null);
          if (project) {
            setEditTitle(project.project.title);
            setEditDescription(project.project.description || "");
            setEditObjective(project.project.objective || "");
            setEditQuestions(project.project.research_questions || "");
            setEditHypotheses(project.project.hypotheses || "");
            setEditOutcomes(project.project.expected_outcomes || "");
            setEditNotes(project.project.notes || "");
          }
          fn?.();
        }}
        title="Discard unsaved project changes?"
        message="You have unsaved edits to this project's notes or brief. Stay to save them, or discard to leave."
        confirmLabel="Discard changes"
        cancelLabel="Stay"
        isDestructive={true}
      />

      <ConfirmDialog
        isOpen={Boolean(taskToDelete)}
        onClose={() => setTaskToDelete(null)}
        onConfirm={() => void handleConfirmDeleteTask()}
        title="Delete Task"
        message={`Delete "${taskToDelete?.title || "this task"}"? This cannot be undone.`}
        confirmLabel="Delete Task"
        isDestructive={true}
      />

      <ConfirmDialog
        isOpen={Boolean(milestoneToDelete)}
        onClose={() => setMilestoneToDelete(null)}
        onConfirm={() => void handleConfirmDeleteMilestone()}
        title="Delete Milestone"
        message={`Delete "${milestoneToDelete?.title || "this milestone"}"? Associated tasks remain in the project.`}
        confirmLabel="Delete Milestone"
        isDestructive={true}
      />

      <ConfirmDialog
        isOpen={Boolean(paperToUnlink)}
        onClose={() => setPaperToUnlink(null)}
        onConfirm={() => void handleConfirmUnlinkPaper()}
        title="Unlink paper from project?"
        message={`Unlink "${paperToUnlink?.paper_title || ""}" from "${p.title}"? The paper remains intact in your global Library and any other projects.`}
        confirmLabel="Unlink paper"
        cancelLabel="Cancel"
        isDestructive={false}
      />

      <ConfirmDialog
        isOpen={isArchiveConfirmOpen}
        onClose={() => setIsArchiveConfirmOpen(false)}
        onConfirm={() => void handleConfirmArchive()}
        title="Archive Research Project"
        message={`Archive "${p.title}"? It will be hidden from the Active list and stay viewable under Archived.`}
        confirmLabel="Archive project"
        isDestructive={false}
      />

      <ConfirmDialog
        isOpen={isDeleteProjectConfirmOpen}
        onClose={() => setIsDeleteProjectConfirmOpen(false)}
        onConfirm={() => void handleConfirmDeleteProject()}
        title="Delete Project Permanently"
        message={`Permanently delete "${p.title}" and its tasks and milestones? Shared papers in your global Library will remain intact.`}
        confirmLabel="Delete project"
        isDestructive={true}
      />
    </div>
  );
};
