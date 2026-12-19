import React from "react";
import { Plus, BookOpen, Bot, Table, GitCompare, UploadCloud } from "lucide-react";
import { AppIcon } from "../../../components/icons/AppIcon";
import { Button } from "../../../components/ui/Button";
import { useApp } from "../../../context/AppContext";

interface DashboardQuickActionsProps {
  onNewTaskClick?: () => void;
  onQuickIngestClick?: () => void;
}

export const DashboardQuickActions: React.FC<DashboardQuickActionsProps> = ({
  onNewTaskClick,
  onQuickIngestClick,
}) => {
  const { setActiveSection } = useApp();

  return (
    <div
      className="p-4 rounded-xl border border-border bg-card"
      data-testid="dashboard-quick-actions"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            Quick actions
          </span>
          <span
            aria-hidden="true"
            className="hidden sm:inline-block w-1 h-1 rounded-full bg-border"
          />
          <span className="text-xs text-muted-foreground hidden sm:inline-block">
            Common research workflows
          </span>
        </div>

        {/* Action Button Row */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 1. Add Task Button */}
          <Button
            variant="outline"
            size="sm"
            onClick={onNewTaskClick}
            aria-label="Add new research task"
            className="h-8 text-xs font-medium gap-1.5"
          >
            <AppIcon icon={Plus} size="xs" className="text-muted-foreground" />
            <span>New task</span>
          </Button>

          {/* 2. Ingest / Discover Paper */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (onQuickIngestClick) onQuickIngestClick();
              else setActiveSection("discover");
            }}
            aria-label="Search or ingest research paper"
            className="h-8 text-xs font-medium gap-1.5"
          >
            <AppIcon icon={UploadCloud} size="xs" className="text-muted-foreground" />
            <span>Ingest paper</span>
          </Button>

          {/* 3. Literature Workspace */}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setActiveSection("literature_workspace")}
            aria-label="Launch Workspace"
            className="h-8 text-xs font-medium gap-1.5 text-foreground hover:text-primary"
          >
            <AppIcon icon={BookOpen} size="xs" className="text-muted-foreground" />
            <span>Literature workspace</span>
          </Button>

          {/* 4. AI Copilot */}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setActiveSection("research_assistant")}
            aria-label="Quick launch AI assistant"
            className="h-8 text-xs font-medium gap-1.5 text-foreground hover:text-primary"
          >
            <AppIcon icon={Bot} size="xs" className="text-muted-foreground" />
            <span>AI copilot</span>
          </Button>

          {/* 5. Review Matrix */}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setActiveSection("review_matrix")}
            aria-label="Quick open review matrix"
            className="h-8 text-xs font-medium gap-1.5 text-foreground hover:text-primary hidden md:inline-flex"
          >
            <AppIcon icon={Table} size="xs" className="text-muted-foreground" />
            <span>Review matrix</span>
          </Button>

          {/* 6. Compare Papers */}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setActiveSection("paper_comparison")}
            aria-label="Quick compare papers"
            className="h-8 text-xs font-medium gap-1.5 text-foreground hover:text-primary hidden lg:inline-flex"
          >
            <AppIcon icon={GitCompare} size="xs" className="text-muted-foreground" />
            <span>Compare papers</span>
          </Button>
        </div>
      </div>
    </div>
  );
};
