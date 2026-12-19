import React from "react";
import {
  ArrowLeft,
  Compass,
  FolderOpen,
  FileSearch,
  PenTool,
  ShieldCheck,
  Send,
  AlertTriangle,
  LayoutDashboard,
  GitBranch,
  X,
} from "lucide-react";
import { useApp, type ProjectContextDestination } from "../../context/AppContext";
import { Badge } from "../../components/ui/Badge";
import type { NavSection } from "../../types/domain";

interface ProjectContextBarProps {
  /** Whether the currently rendered screen operates on global/non-project-isolated storage. */
  isGlobalWorkspaceWarning?: boolean;
  /** Whether this screen persists/filters records strictly to the active project. */
  isProjectScoped?: boolean;
  /** Optional explanation of what is global or scoped. */
  warningText?: string;
}

const DEST_ITEMS: Array<{
  id: ProjectContextDestination;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  targetSection?: NavSection;
}> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "plan", label: "Plan", icon: GitBranch },
  { id: "explore", label: "Explore", icon: Compass },
  { id: "research", label: "Research", icon: FileSearch },
  { id: "write", label: "Write", icon: PenTool },
  { id: "review", label: "Review", icon: ShieldCheck },
  { id: "publish", label: "Publish", icon: Send },
];

export const ProjectContextBar: React.FC<ProjectContextBarProps> = ({
  isGlobalWorkspaceWarning = false,
  isProjectScoped = false,
  warningText,
}) => {
  const { activeProjectContext, setActiveProjectContext, setActiveSection } = useApp();

  if (!activeProjectContext) return null;

  const returnToProjectDest = (dest: ProjectContextDestination) => {
    setActiveProjectContext({
      ...activeProjectContext,
      projectDest: dest,
    });
    if (dest === "overview" || dest === "plan" || dest === "explore") {
      setActiveSection("projects");
      return;
    }
    if (dest === "research") {
      setActiveSection("literature_workspace");
      return;
    }
    if (dest === "write") {
      setActiveSection("academic_writing_assistant");
      return;
    }
    if (dest === "review") {
      setActiveSection("citation_checker");
      return;
    }
    if (dest === "publish") {
      setActiveSection("publish_guide");
    }
  };

  return (
    <div
      role="region"
      aria-label={`Active project context: ${activeProjectContext.projectTitle}`}
      className="shrink-0 border-b border-border bg-card px-3 py-2 flex flex-col gap-1.5 z-20"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              setActiveProjectContext(null);
              setActiveSection("projects");
            }}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3 h-3" strokeWidth={1.5} />
            <span>Projects</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveProjectContext({
                ...activeProjectContext,
                projectDest: "overview",
              });
              setActiveSection("projects");
            }}
            title={activeProjectContext.projectTitle}
            aria-label={`Active project: ${activeProjectContext.projectTitle}`}
            className="inline-flex items-center gap-1.5 min-w-0 text-xs font-semibold text-foreground hover:text-primary transition-colors cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-primary shrink-0" />
            <span className="truncate max-w-[200px] sm:max-w-[280px]">
              {activeProjectContext.projectTitle}
            </span>
          </button>

          {activeProjectContext.domainLabel && (
            <Badge variant="outline" size="sm" className="hidden md:inline-flex shrink-0">
              {activeProjectContext.domainLabel}
            </Badge>
          )}
        </div>

        <nav
          aria-label="Project destinations"
          className="flex items-center gap-0.5 overflow-x-auto no-scrollbar max-w-full"
        >
          {DEST_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeProjectContext.projectDest === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => returnToProjectDest(item.id)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition-colors shrink-0 cursor-pointer ${
                  active
                    ? "bg-primary/10 text-primary font-medium border border-primary/20"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted border border-transparent"
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setActiveProjectContext(null)}
            aria-label="Exit project context bar"
            title="Exit project context bar (keeps current tool open)"
            className="ml-1 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </nav>
      </div>

      {isProjectScoped && !isGlobalWorkspaceWarning && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-primary/20 bg-primary/5 px-2.5 py-1 text-[11px] text-foreground"
        >
          <FolderOpen className="w-3.5 h-3.5 shrink-0 text-primary" strokeWidth={1.5} />
          <span>
            <strong className="font-semibold">Scoped to {activeProjectContext.projectTitle}.</strong>{" "}
            {warningText ||
              "New records created here are linked strictly to this project in SQLite."}
          </span>
        </div>
      )}

      {isGlobalWorkspaceWarning && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-warning/25 bg-warning-muted px-2.5 py-1 text-[11px] text-warning"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
          <span>
            <strong className="font-semibold">Global workspace — not isolated per project yet.</strong>{" "}
            {warningText ||
              "Work opened here is shared across projects until per-project storage scoping is added."}
          </span>
        </div>
      )}
    </div>
  );
};
