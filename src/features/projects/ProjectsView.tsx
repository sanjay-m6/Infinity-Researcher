import React, { useState, useEffect, useCallback } from "react";
import {
  FolderOpen,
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
import { CardSkeleton } from "../../components/ui/Skeleton";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../components/ui/DropdownMenu";
import { useApp } from "../../context/AppContext";
import { ProjectWizardModal } from "./ProjectWizardModal";
import { ProjectDetailView } from "./ProjectDetailView";
import { consumePendingCpmIntent, type CpmNavIntent } from "./cpm/cpmNavIntent";
import type { CpmSubView } from "./cpm/CPMDashboard";
import type { NavSection } from "../../types/domain";

const WORKFLOW_QUICK_LABELS: Record<string, { label: string; section: NavSection }> = {
  discover: { label: "Explore papers in Discover", section: "discover" },
  review_matrix: { label: "Open Literature Review Matrix", section: "review_matrix" },
  library: { label: "Open Paper Library", section: "library" },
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

  const [projects, setProjects] = useState<ProjectWithDetails[]>([]);
  const [domains, setDomains] = useState<ResearchDomain[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");
  const [domainFilter, setDomainFilter] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [initialTab, setInitialTab] = useState<
    "overview" | "tasks" | "timeline" | "cpm" | "papers" | "milestones" | "notes" | "assistant" | "settings" | "completion"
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

  const renderStatusBadge = (status: ResearchProject["status"]) => {
    if (status === "completed") {
      return (
        <Badge variant="success" size="sm" className="inline-flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3" />
          <span>Completed</span>
        </Badge>
      );
    }
    if (status === "on_hold") {
      return (
        <Badge variant="warning" size="sm" className="inline-flex items-center gap-1">
          <PauseCircle className="w-3 h-3" />
          <span>On Hold</span>
        </Badge>
      );
    }
    if (status === "archived") {
      return (
        <Badge variant="secondary" size="sm" className="inline-flex items-center gap-1">
          <Archive className="w-3 h-3" />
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
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-border">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-semibold text-foreground flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-primary" strokeWidth={1.5} />
              Projects
            </h1>
            <Badge variant="outline" size="sm">
              Global workspace
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Start a new research project, resume active work, or explore papers independently.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setActiveSection("discover")}
            className="hidden sm:inline-flex items-center gap-1.5 text-xs"
          >
            <Compass className="w-3.5 h-3.5" />
            Explore papers
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setIsWizardOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs"
          >
            <Plus className="w-4 h-4" />
            New project
          </Button>
        </div>
      </div>

      {/* Continue Where You Left Off (ONLY when valid session project exists) */}
      {lastActiveProject && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-primary">
              Continue where you left off
            </div>
            <div
              title={lastActiveProject.projectTitle}
              className="text-xs font-semibold text-foreground truncate max-w-md"
            >
              {lastActiveProject.projectTitle}
              <span className="font-normal text-muted-foreground">
                {" "}
                · {lastActiveProject.projectDest}
              </span>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => openProject(lastActiveProject.projectId, "overview")}
            className="text-xs gap-1"
          >
            <span>Resume</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      )}

      {/* Optional quick-action matching Onboarding primaryWorkflow */}
      {preferredWorkflow && WORKFLOW_QUICK_LABELS[preferredWorkflow] && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs">
          <span className="text-muted-foreground">
            Saved starting preference:{" "}
            <strong className="text-foreground">
              {WORKFLOW_QUICK_LABELS[preferredWorkflow].label}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => setActiveSection(WORKFLOW_QUICK_LABELS[preferredWorkflow].section)}
            className="text-xs font-semibold text-primary hover:underline cursor-pointer"
          >
            Open now →
          </button>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Filter projects"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search projects by title, objective, or tags..."
            className="w-full pl-9 pr-4 py-2 rounded-lg border border-border bg-card text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            aria-label="Filter by project status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-border bg-card text-xs text-foreground focus:outline-none"
          >
            <option value="active">Active</option>
            <option value="on_hold">On hold</option>
            <option value="completed">Completed</option>
            <option value="archived">Archived</option>
            <option value="all">All statuses</option>
          </select>

          <select
            aria-label="Filter by domain"
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-border bg-card text-xs text-foreground focus:outline-none"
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

          <div
            role="group"
            aria-label="View layout"
            className="inline-flex rounded-lg border border-border bg-card p-0.5"
          >
            <button
              type="button"
              aria-pressed={viewMode === "grid"}
              aria-label="Grid view"
              onClick={() => setViewMode("grid")}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                viewMode === "grid"
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground"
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
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <List className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>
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
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 3 }).map((_, idx) => (
            <CardSkeleton key={idx} />
          ))}
        </div>
      )}

      {/* Empty States */}
      {!loading && !loadError && projects.length === 0 && (
        <div className="text-center py-16 border border-dashed border-border rounded-xl p-8 space-y-4">
          <div className="w-12 h-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
            <FolderOpen className="w-6 h-6" strokeWidth={1.5} />
          </div>
          {hasActiveFilters ? (
            <>
              <div className="max-w-md mx-auto">
                <h3 className="text-base font-semibold text-foreground">
                  No projects match these filters
                </h3>
                <p className="text-xs text-muted-foreground mt-1.5">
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
              <div className="max-w-md mx-auto">
                <h3 className="text-base font-semibold text-foreground">
                  Start your first research project
                </h3>
                <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
                  You don&apos;t need a title or an AI key to start. Explore papers first,
                  open your Library, or launch the guided 7-step project wizard.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => setIsWizardOpen(true)}
                  className="gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  New project
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setActiveSection("discover")}
                  className="gap-1.5"
                >
                  <Compass className="w-3.5 h-3.5" />
                  Explore papers
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setActiveSection("library")}
                  className="gap-1.5"
                >
                  <Library className="w-3.5 h-3.5" />
                  Open Library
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
              ? "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5"
              : "space-y-3"
          }
        >
          {projects.map((item) => {
            const p = item.project;
            const isOverdue =
              p.target_deadline &&
              new Date(p.target_deadline) < new Date() &&
              p.status !== "completed" &&
              p.status !== "archived";

            return (
              <div
                key={p.id}
                onClick={() => openProject(p.id, "overview")}
                className={`group rounded-xl border border-border bg-card hover:border-primary/40 transition-colors cursor-pointer ${
                  viewMode === "grid"
                    ? "p-5 flex flex-col justify-between space-y-4"
                    : "p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                }`}
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-primary truncate">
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
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Published</span>
                        </Badge>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          aria-label={`Project actions for ${p.title}`}
                          className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                        >
                          <MoreVertical className="w-3.5 h-3.5" />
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
                    className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors line-clamp-2"
                  >
                    {p.title}
                  </h3>
                  {p.objective && viewMode === "grid" && (
                    <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                      {p.objective}
                    </p>
                  )}
                </div>

                <div className={viewMode === "grid" ? "space-y-3" : "flex flex-wrap items-center gap-4 shrink-0"}>
                  {/* Progress */}
                  <div className={viewMode === "grid" ? "space-y-1.5" : "w-36 space-y-1"}>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-muted-foreground">
                        {item.total_tasks === 0 ? "No tasks yet" : "Progress"}
                      </span>
                      {item.total_tasks > 0 && (
                        <span className="font-semibold text-foreground tabular-nums">
                          {p.progress_percent}%
                        </span>
                      )}
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full transition-[width]"
                        style={{ width: `${item.total_tasks === 0 ? 0 : p.progress_percent}%` }}
                      />
                    </div>
                  </div>

                  {/* Metadata & Actions */}
                  <div className="flex items-center justify-between gap-3 text-[11px] text-muted-foreground pt-2 border-t border-border-subtle">
                    <div className="flex items-center gap-3 min-w-0 tabular-nums">
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                        {item.total_tasks === 0 ? "0 tasks" : `${item.completed_tasks}/${item.total_tasks}`}
                      </span>
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <BookOpen className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                        {item.linked_papers_count}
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
                      className="inline-flex items-center gap-1.5 rounded-md border border-primary/20 bg-primary/5 px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-primary/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
                      className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground hover:bg-primary-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Resume</span>
                      <ArrowRight className="w-3 h-3" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              </div>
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
