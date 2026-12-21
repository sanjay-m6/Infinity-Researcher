import React, { useState, useEffect, useCallback } from "react";
import { motion } from "motion/react";
import {
  Plus,
  Search,
  Calendar,
  Clock,
  BookOpen,
  GitBranch,
  AlertTriangle,
  RefreshCw,
  Compass,
  Library,
  LayoutGrid,
  List,
  MoreVertical,
  Archive,
  Trash2,
  ArrowRight,
  CheckCircle2,
  PauseCircle,
  ChevronDown,
  X,
} from "lucide-react";
import {
  ProjectWithDetails,
  listResearchProjects,
  ResearchDomain,
  listResearchDomains,
  ResearchProject,
  archiveResearchProject,
  deleteResearchProject,
  getAppSetting,
} from "../../lib/desktop-api";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Alert, AlertDescription } from "../../components/ui/Alert";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { DelayedSkeleton, ProjectsSkeleton } from "../../components/ui/Skeleton";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../components/ui/DropdownMenu";
import { useApp } from "../../context/AppContext";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";
import { motionEase } from "../../lib/animations/tokens";
import { ProjectWizardModal } from "./ProjectWizardModal";
import { ProjectDetailView } from "./ProjectDetailView";
import {
  getSavedProjectsUiState,
  updateSavedProjectsUiState,
} from "./projectWizardDraftStore";
import { consumePendingCpmIntent, type CpmNavIntent } from "./cpm/cpmNavIntent";
import type { CpmSubView } from "./cpm/CPMDashboard";
import type { NavSection } from "../../types/domain";

const WORKFLOW_QUICK_LABELS: Record<string, { label: string; section: NavSection }> = {
  discover: { label: "Explore papers", section: "discover" },
  review_matrix: { label: "Review Matrix", section: "review_matrix" },
  library: { label: "Paper Library", section: "library" },
};

function getStatusAccentVar(status: ResearchProject["status"]): string {
  switch (status) {
    case "completed":
      return "var(--success)";
    case "on_hold":
      return "var(--warning)";
    case "archived":
      return "var(--muted-foreground)";
    default:
      return "var(--info)";
  }
}

const EmptyProjectsStack: React.FC = () => {
  return (
    <div aria-hidden="true" className="relative mx-auto h-24 w-52 select-none">
      {/* Subtle tilted roadmap sheet behind */}
      <div
        style={{
          backgroundColor: "color-mix(in srgb, var(--info) 8%, var(--card))",
          borderColor: "color-mix(in srgb, var(--info) 26%, var(--border))",
        }}
        className="absolute left-4 top-3 h-[74px] w-44 -rotate-3 rounded-xl border opacity-75"
      />

      {/* Front elevated project blueprint card */}
      <div
        style={{
          backgroundColor: "var(--card)",
          borderColor: "color-mix(in srgb, var(--primary) 30%, var(--border))",
        }}
        className="absolute left-1/2 top-1 w-44 -translate-x-1/2 rounded-xl border overflow-hidden shadow-md dark:shadow-[0_14px_30px_-16px_rgba(0,0,0,0.85)]"
      >
        <div
          style={{ backgroundColor: "var(--primary)" }}
          className="h-[2px] w-full opacity-85"
        />
        <div className="p-3 space-y-2.5">
          {/* Header shimmer lines */}
          <div className="flex items-center justify-between gap-2">
            <span className="h-1.5 w-16 rounded-full bg-foreground/25" />
            <span className="h-3 w-10 rounded-full bg-info/15 border border-info/30" />
          </div>

          {/* Connected mini milestone timeline */}
          <div className="relative flex items-center justify-between px-1 py-0.5">
            <span className="absolute left-2 right-2 top-1/2 h-px -translate-y-1/2 bg-border" />
            <span className="relative h-2.5 w-2.5 rounded-full bg-success ring-2 ring-card" />
            <span className="relative h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-card" />
            <span className="relative h-2.5 w-2.5 rounded-full bg-muted-foreground/45 ring-2 ring-card" />
          </div>

          {/* Progress strip */}
          <div className="h-1.5 w-full rounded-full bg-surface-muted overflow-hidden">
            <div className="h-full w-3/5 rounded-full bg-primary/70" />
          </div>
        </div>
      </div>
    </div>
  );
};

export const ProjectsView: React.FC = () => {
  const {
    setActiveSection,
    setActiveProjectContext,
    lastActiveProject,
    pendingOpenNewProjectWizard,
    setPendingOpenNewProjectWizard,
    showToast,
  } = useApp();
  const prefersReducedMotion = useReducedMotionPreference();

  const initialUi = React.useMemo(() => getSavedProjectsUiState(), []);

  const [projects, setProjects] = useState<ProjectWithDetails[]>([]);
  const [domains, setDomains] = useState<ResearchDomain[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState(initialUi.search);
  const [debouncedSearch, setDebouncedSearch] = useState(initialUi.search);
  const [statusFilter, setStatusFilter] = useState(initialUi.statusFilter);
  const [domainFilter, setDomainFilter] = useState(initialUi.domainFilter);
  const [viewMode, setViewMode] = useState<"grid" | "list">(initialUi.viewMode);

  const [isWizardOpen, setIsWizardOpen] = useState(initialUi.isWizardOpen);

  useEffect(() => {
    updateSavedProjectsUiState({
      search,
      statusFilter,
      domainFilter,
      viewMode,
      isWizardOpen,
    });
  }, [search, statusFilter, domainFilter, viewMode, isWizardOpen]);

  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [initialTab, setInitialTab] = useState<
    | "overview"
    | "tasks"
    | "timeline"
    | "cpm"
    | "papers"
    | "milestones"
    | "notes"
    | "assistant"
    | "settings"
    | "completion"
  >("overview");
  const [initialCpmSubView, setInitialCpmSubView] = useState<CpmSubView | undefined>(
    undefined
  );
  const [postCreatePlanWarning, setPostCreatePlanWarning] = useState<string | null>(null);
  const [preferredWorkflow, setPreferredWorkflow] = useState<string | null>(null);

  const [archiveTarget, setArchiveTarget] = useState<{ id: string; title: string } | null>(
    null
  );
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(
    null
  );

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 200);
    return () => clearTimeout(timer);
  }, [search]);

  // Honor pending wizard open from P11 "Start another project"
  useEffect(() => {
    if (pendingOpenNewProjectWizard) {
      setActiveProjectId(null);
      setActiveProjectContext(null);
      setIsWizardOpen(true);
      setPendingOpenNewProjectWizard(false);
    }
  }, [pendingOpenNewProjectWizard, setPendingOpenNewProjectWizard, setActiveProjectContext]);

  // Load saved onboarding workflow hint (non-blocking)
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const wf = await getAppSetting("primary_workflow");
        if (active && wf && WORKFLOW_QUICK_LABELS[wf]) {
          setPreferredWorkflow(wf);
        }
      } catch {
        // Optional hint only
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Honor incoming CPM navigation intents (including subView!)
  useEffect(() => {
    const applyIntent = (intent: CpmNavIntent | null) => {
      if (!intent) return;
      if (intent.projectId) {
        setInitialTab(intent.tab);
        setInitialCpmSubView(intent.subView);
        setActiveProjectId(intent.projectId);
      }
    };
    applyIntent(consumePendingCpmIntent());
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<CpmNavIntent>;
      applyIntent(custom.detail ?? consumePendingCpmIntent());
    };
    window.addEventListener("ir:open-project-cpm", handler);
    return () => window.removeEventListener("ir:open-project-cpm", handler);
  }, []);

  const loadDomains = useCallback(async () => {
    try {
      const data = await listResearchDomains();
      setDomains(data);
    } catch {
      // Non-fatal for domain filter dropdown
    }
  }, []);

  const loadProjects = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const data = await listResearchProjects(
        statusFilter === "all" ? undefined : statusFilter,
        domainFilter || undefined,
        debouncedSearch || undefined
      );
      setProjects(data);
    } catch (e) {
      setLoadError(
        e instanceof Error
          ? e.message
          : "Unable to load research projects. Please retry."
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter, domainFilter, debouncedSearch]);

  useEffect(() => {
    void loadProjects();
    void loadDomains();
  }, [loadProjects, loadDomains]);

  const openProject = (
    id: string,
    tab: typeof initialTab = "overview",
    cpmSub?: CpmSubView
  ) => {
    setInitialTab(tab);
    setInitialCpmSubView(cpmSub);
    setPostCreatePlanWarning(null);
    setActiveProjectId(id);
  };

  const handleProjectCreated = (
    newProj: ResearchProject,
    opts: { planFailedMessage?: string | null }
  ) => {
    void loadProjects();
    setInitialTab("overview");
    setInitialCpmSubView(undefined);
    setPostCreatePlanWarning(opts.planFailedMessage ?? null);
    setActiveProjectId(newProj.id);
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    try {
      await archiveResearchProject(archiveTarget.id);
      showToast(`Archived "${archiveTarget.title}".`, "info");
      void loadProjects();
    } catch (e) {
      showToast(
        e instanceof Error ? e.message : "Failed to archive project.",
        "error"
      );
    } finally {
      setArchiveTarget(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteResearchProject(deleteTarget.id);
      showToast(`Deleted "${deleteTarget.title}". Shared Library papers remain intact.`, "info");
      void loadProjects();
    } catch (e) {
      showToast(
        e instanceof Error ? e.message : "Failed to delete project.",
        "error"
      );
    } finally {
      setDeleteTarget(null);
    }
  };

  const hasActiveFilters = Boolean(search.trim() || domainFilter || statusFilter !== "active");
  const workflowHint = preferredWorkflow ? WORKFLOW_QUICK_LABELS[preferredWorkflow] : null;

  const renderStatusBadge = (status: ResearchProject["status"]) => {
    if (status === "completed") {
      return (
        <Badge variant="success" size="sm" className="inline-flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3" strokeWidth={1.5} />
          <span>Completed</span>
        </Badge>
      );
    }
    if (status === "on_hold") {
      return (
        <Badge variant="warning" size="sm" className="inline-flex items-center gap-1">
          <PauseCircle className="w-3 h-3" strokeWidth={1.5} />
          <span>On Hold</span>
        </Badge>
      );
    }
    if (status === "archived") {
      return (
        <Badge variant="secondary" size="sm" className="inline-flex items-center gap-1">
          <Archive className="w-3 h-3" strokeWidth={1.5} />
          <span>Archived</span>
        </Badge>
      );
    }
    return (
      <Badge variant="info" size="sm" className="inline-flex items-center gap-1">
        <span>Active</span>
      </Badge>
    );
  };

  if (activeProjectId) {
    return (
      <div key={`project-${activeProjectId}`} className="motion-subview-enter">
        <ProjectDetailView
          projectId={activeProjectId}
          allProjects={projects}
          initialTab={initialTab}
          initialCpmSubView={initialCpmSubView}
          initialPlanWarning={postCreatePlanWarning}
          onDismissPlanWarning={() => setPostCreatePlanWarning(null)}
          onSwitchProject={(nextId) => {
            setPostCreatePlanWarning(null);
            setInitialTab("overview");
            setInitialCpmSubView(undefined);
            setActiveProjectId(nextId);
          }}
          onStartAnotherProject={() => {
            setActiveProjectId(null);
            setActiveProjectContext(null);
            setPostCreatePlanWarning(null);
            setIsWizardOpen(true);
          }}
          onBack={() => {
            setActiveProjectId(null);
            setActiveProjectContext(null);
            setPostCreatePlanWarning(null);
            setInitialTab("overview");
            setInitialCpmSubView(undefined);
            void loadProjects();
          }}
          onProjectUpdated={() => void loadProjects()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header aligned with Workspace rhythm */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-border shrink-0">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground">
              Projects
            </h1>
            <span className="inline-flex items-center rounded-full border border-border bg-surface-muted/55 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              Global workspace
            </span>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-2xl leading-relaxed">
            Start a new research project, resume active work, or explore papers independently.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setActiveSection("discover")}
            className="hidden sm:inline-flex items-center gap-1.5"
          >
            <Compass className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Explore papers</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setIsWizardOpen(true)}
            className="inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" strokeWidth={1.5} />
            <span>New project</span>
          </Button>
        </div>
      </div>

      {/* Unified Resume & Starting Preference Strip (eliminates stacked double banners) */}
      {(lastActiveProject || workflowHint) && (
        <div
          className={`grid gap-3 ${
            lastActiveProject && workflowHint ? "lg:grid-cols-[1fr_auto]" : "grid-cols-1"
          }`}
        >
          {lastActiveProject && (
            <div className="relative flex items-center justify-between gap-3 rounded-xl border border-border bg-card/70 px-4 py-2.5 overflow-hidden">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-[2px] bg-primary"
              />
              <div className="min-w-0 pl-1">
                <div className="text-[11px] font-medium text-primary">
                  Continue where you left off
                </div>
                <div
                  title={lastActiveProject.projectTitle}
                  className="text-xs font-semibold text-foreground truncate"
                >
                  {lastActiveProject.projectTitle}
                  {lastActiveProject.projectDest && (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · {lastActiveProject.projectDest}
                    </span>
                  )}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openProject(lastActiveProject.projectId, "overview")}
                className="gap-1.5 shrink-0"
              >
                <span>Resume</span>
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
              </Button>
            </div>
          )}

          {workflowHint && (
            <button
              type="button"
              onClick={() => setActiveSection(workflowHint.section)}
              className="group flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/40 px-4 py-2.5 text-left transition-colors hover:border-ring/45 hover:bg-surface-muted/70 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-[11px] text-muted-foreground">
                  Starting preference
                </div>
                <div className="text-xs font-semibold text-foreground truncate">
                  {workflowHint.label}
                </div>
              </div>
              <ArrowRight
                className="w-3.5 h-3.5 text-muted-foreground transition-[transform,color] duration-150 group-hover:text-primary group-hover:translate-x-0.5 shrink-0"
                strokeWidth={1.5}
              />
            </button>
          )}
        </div>
      )}

      {/* Lightweight Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm flex items-center">
          <Search
            className="w-3.5 h-3.5 text-muted-foreground absolute left-3 pointer-events-none"
            strokeWidth={1.5}
          />
          <input
            type="text"
            aria-label="Filter projects"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search projects, objectives, or tags"
            className="w-full rounded-lg border border-border bg-surface-muted/50 pl-9 pr-8 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear project search"
              className="absolute right-2.5 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <select
              aria-label="Filter by project status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="appearance-none pl-3 pr-7 py-1.5 rounded-lg border border-border bg-surface-muted/50 text-xs font-medium text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color] cursor-pointer"
            >
              <option value="active">Active</option>
              <option value="on_hold">On hold</option>
              <option value="completed">Completed</option>
              <option value="archived">Archived</option>
              <option value="all">All statuses</option>
            </select>
            <ChevronDown
              className="w-3.5 h-3.5 text-muted-foreground absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.5}
            />
          </div>

          <div className="relative">
            <select
              aria-label="Filter by domain"
              value={domainFilter}
              onChange={(e) => setDomainFilter(e.target.value)}
              className="appearance-none pl-3 pr-7 py-1.5 rounded-lg border border-border bg-surface-muted/50 text-xs font-medium text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color] cursor-pointer"
            >
              <option value="">All domains</option>
              {domains
                .filter((d) => !d.parent_id)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </select>
            <ChevronDown
              className="w-3.5 h-3.5 text-muted-foreground absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.5}
            />
          </div>

          {/* Quiet Recessed Grid / List Switcher */}
          <div
            role="group"
            aria-label="View layout"
            className="inline-flex rounded-lg border border-border bg-surface-muted/50 p-0.5"
          >
            <button
              type="button"
              aria-pressed={viewMode === "grid"}
              aria-label="Grid view"
              onClick={() => setViewMode("grid")}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                viewMode === "grid"
                  ? "bg-background text-foreground shadow-xs border border-border/80"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "list"}
              aria-label="List view"
              onClick={() => setViewMode("list")}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                viewMode === "list"
                  ? "bg-background text-foreground shadow-xs border border-border/80"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              }`}
            >
              <List className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>

          <span className="pl-1 text-[11px] font-mono text-muted-foreground tabular-nums">
            {projects.length} {projects.length === 1 ? "project" : "projects"}
          </span>
        </div>
      </div>

      {/* Error State (never shown as empty account) */}
      {loadError && (
        <Alert variant="destructive" className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <AlertDescription>{loadError}</AlertDescription>
          </div>
          <Button type="button" variant="outline" size="xs" onClick={() => void loadProjects()}>
            <RefreshCw className="w-3 h-3 mr-1" />
            Retry
          </Button>
        </Alert>
      )}

      {/* Loading Skeleton */}
      {loading && !loadError && (
        <DelayedSkeleton delayMs={150}>
          <ProjectsSkeleton mode={viewMode} />
        </DelayedSkeleton>
      )}

      {/* Empty States */}
      {!loading && !loadError && projects.length === 0 && (
        <div className="flex flex-col items-center justify-center text-center py-16 px-6 rounded-2xl border border-border/60 bg-card/25 space-y-5">
          <EmptyProjectsStack />
          {hasActiveFilters ? (
            <>
              <div className="max-w-md space-y-1.5">
                <h3 className="text-base font-semibold text-foreground tracking-tight">
                  No projects match these filters
                </h3>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                  Try adjusting your search query, status, or domain filter.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("active");
                  setDomainFilter("");
                }}
              >
                Clear filters
              </Button>
            </>
          ) : (
            <>
              <div className="max-w-md space-y-1.5">
                <h3 className="text-base font-semibold text-foreground tracking-tight">
                  {lastActiveProject
                    ? "No active projects in this view"
                    : "Start your first research project"}
                </h3>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                  {lastActiveProject
                    ? "Your recent project may be completed, on hold, or archived. Switch to all statuses or launch a new project."
                    : "You don't need a title or an AI key to start. Explore papers first, open your Library, or launch the guided 7-step project wizard."}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {lastActiveProject && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setStatusFilter("all")}
                  >
                    Show all statuses
                  </Button>
                )}
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => setIsWizardOpen(true)}
                  className="gap-1.5"
                >
                  <Plus className="w-4 h-4" strokeWidth={1.5} />
                  <span>New project</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setActiveSection("discover")}
                  className="gap-1.5"
                >
                  <Compass className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>Explore papers</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setActiveSection("library")}
                  className="gap-1.5"
                >
                  <Library className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>Open Library</span>
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Grid / List View */}
      {!loading && !loadError && projects.length > 0 && (
        <div
          className={
            viewMode === "grid"
              ? "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch"
              : "space-y-3"
          }
        >
          {projects.map((item, idx) => {
            const p = item.project;
            const accentVar = getStatusAccentVar(p.status);
            const isOverdue =
              p.target_deadline &&
              new Date(p.target_deadline) < new Date() &&
              p.status !== "completed" &&
              p.status !== "archived";
            const progressRatio =
              item.total_tasks === 0 ? 0 : Math.min(Math.max(p.progress_percent, 0), 100) / 100;

            return (
              <motion.div
                key={p.id}
                initial={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: 6, scale: 0.99 }
                }
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{
                  duration: prefersReducedMotion ? 0.14 : 0.2,
                  delay: prefersReducedMotion ? 0 : Math.min(idx * 0.03, 0.15),
                  ease: motionEase.out,
                }}
                onClick={() => openProject(p.id, "overview")}
                className={`group relative rounded-xl border border-border bg-card overflow-visible shadow-sm dark:shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset,0_10px_24px_-18px_rgba(0,0,0,0.8)] hover:border-ring/45 transition-[border-color,background-color] duration-150 cursor-pointer ${
                  viewMode === "grid"
                    ? "p-5 flex flex-col justify-between gap-4"
                    : "p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                }`}
              >
                {/* Clipped Top Status Hairline (never clips dropdown menu) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-[11px] overflow-hidden"
                >
                  <span
                    style={{ backgroundColor: accentVar }}
                    className="block h-[2px] w-full opacity-80"
                  />
                </div>

                <div className="relative min-w-0 flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-primary truncate">
                      {item.primary_domain_name || p.custom_domain_text || "No domain"}
                    </span>
                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {renderStatusBadge(p.status)}
                      {item.has_published_submission && (
                        <Badge
                          variant="success"
                          size="sm"
                          className="inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3 h-3" strokeWidth={1.5} />
                          <span>Published</span>
                        </Badge>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          aria-label={`Project actions for ${p.title}`}
                          className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                        >
                          <MoreVertical className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="right">
                          <DropdownMenuItem onClick={() => openProject(p.id, "overview")}>
                            Open Overview
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openProject(p.id, "settings")}>
                            Edit Details
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openProject(p.id, "cpm")}>
                            Open CPM Schedule
                          </DropdownMenuItem>
                          {p.status !== "archived" && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => setArchiveTarget({ id: p.id, title: p.title })}
                              >
                                <Archive className="w-3.5 h-3.5 mr-2" />
                                Archive project
                              </DropdownMenuItem>
                            </>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => setDeleteTarget({ id: p.id, title: p.title })}
                          >
                            <Trash2 className="w-3.5 h-3.5 mr-2" />
                            Delete project
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>

                  <h3
                    title={p.title}
                    className="text-[15px] font-semibold tracking-tight text-foreground group-hover:text-primary transition-colors line-clamp-2"
                  >
                    {p.title}
                  </h3>
                  {p.objective && viewMode === "grid" && (
                    <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                      {p.objective}
                    </p>
                  )}
                </div>

                <div
                  className={
                    viewMode === "grid"
                      ? "relative space-y-3"
                      : "relative flex flex-wrap items-center gap-4 shrink-0"
                  }
                >
                  {/* GPU-Composited Progress Bar */}
                  <div className={viewMode === "grid" ? "space-y-1.5" : "w-36 space-y-1"}>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-muted-foreground">
                        {item.total_tasks === 0 ? "No tasks yet" : "Progress"}
                      </span>
                      {item.total_tasks > 0 && (
                        <span className="font-semibold text-foreground font-mono tabular-nums">
                          {p.progress_percent}%
                        </span>
                      )}
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-surface-muted overflow-hidden">
                      <div
                        className="h-full w-full bg-primary rounded-full origin-left transition-transform duration-300 ease-[var(--ease-out)]"
                        style={{ transform: `scaleX(${progressRatio})` }}
                      />
                    </div>
                  </div>

                  {/* Metadata */}
                  <div className="flex items-center justify-between gap-3 text-[11px] text-muted-foreground pt-2.5 border-t border-border/50">
                    <div className="flex items-center gap-3 min-w-0 tabular-nums">
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                        {item.total_tasks === 0
                          ? "0 tasks"
                          : `${item.completed_tasks}/${item.total_tasks}`}
                      </span>
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <BookOpen className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                        {item.linked_papers_count}{" "}
                        {item.linked_papers_count === 1 ? "paper" : "papers"}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 whitespace-nowrap ${
                          isOverdue ? "text-destructive font-medium" : ""
                        }`}
                      >
                        <Calendar className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                        {p.target_deadline
                          ? new Date(p.target_deadline).toLocaleDateString([], {
                              month: "short",
                              day: "numeric",
                            })
                          : "No deadline"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openProject(p.id, "cpm");
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-muted/45 px-2.5 py-1.5 text-[11px] font-medium text-foreground hover:border-primary/40 hover:text-primary hover:bg-primary/5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <GitBranch className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                      CPM
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openProject(p.id, "overview");
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-[11px] font-medium text-primary-foreground hover:bg-primary-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Resume</span>
                      <ArrowRight
                        className="w-3 h-3 transition-transform duration-150 group-hover:translate-x-0.5"
                        strokeWidth={1.5}
                      />
                    </button>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* 7-Step Repeatable New Project Wizard */}
      <ProjectWizardModal
        isOpen={isWizardOpen}
        onClose={() => setIsWizardOpen(false)}
        onProjectCreated={handleProjectCreated}
      />

      <ConfirmDialog
        isOpen={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={() => void handleConfirmArchive()}
        title="Archive project?"
        message={`Archive "${archiveTarget?.title ?? ""}"? It will be hidden from the Active filter and remain viewable under Archived.`}
        confirmLabel="Archive project"
        isDestructive={false}
      />

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title="Delete project permanently?"
        message={`Delete "${deleteTarget?.title ?? ""}" and its tasks/milestones? Shared papers in your global Library will remain intact.`}
        confirmLabel="Delete project"
        isDestructive={true}
      />
    </div>
  );
};
