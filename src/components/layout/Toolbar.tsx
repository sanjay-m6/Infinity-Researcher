import React, { useState, useMemo } from "react";
import { useApp } from "../../context/AppContext";
import { ThemeSelector } from "../theme/ThemeSelector";
import { TopBarLoader } from "./TopBarLoader";
import { Command, Search, DownloadCloud, ChevronRight, Wrench, X } from "lucide-react";
import { AppIcon } from "../icons/AppIcon";
import { IconButton } from "../icons/IconButton";
import { Tooltip } from "../ui/Tooltip";
import { NavSection } from "../../types/domain";

export const Toolbar: React.FC = () => {
  const {
    activeSection,
    setIsCommandPaletteOpen,
    executeGlobalSearch,
    jobs,
    activeOcrJobs,
    setActiveSection,
  } = useApp();

  const [searchInput, setSearchInput] = useState("");

  // Determine keyboard shortcut modifier (⌘ on Mac, Ctrl on Windows/Linux)
  const isMac = useMemo(() => {
    if (typeof navigator !== "undefined") {
      return /(Mac|iPhone|iPod|iPad)/i.test(
        navigator.userAgent || navigator.platform || ""
      );
    }
    return false;
  }, []);

  const sectionMetadata: Record<
    string,
    { category: string; categorySection: NavSection; title: string }
  > = {
    // Research
    discover: {
      category: "Research",
      categorySection: "discover",
      title: "Discover & Query Papers",
    },
    literature_workspace: {
      category: "Research",
      categorySection: "literature_workspace",
      title: "Literature Workspace",
    },
    library: {
      category: "Research",
      categorySection: "library",
      title: "Saved Research Library",
    },
    research_assistant: {
      category: "Research",
      categorySection: "research_assistant",
      title: "Research Assistant",
    },
    paper_comparison: {
      category: "Research",
      categorySection: "paper_comparison",
      title: "Paper Comparison Matrix",
    },
    review_matrix: {
      category: "Research",
      categorySection: "paper_comparison",
      title: "Literature Review Matrix",
    },
    paper_orchestra: {
      category: "Research",
      categorySection: "paper_orchestra",
      title: "Paper Synthesis (Infinity Research)",
    },
    publish_guide: {
      category: "Research",
      categorySection: "publish_guide",
      title: "Infinity Publish Guide",
    },

    // AI Tools
    ai_tools: {
      category: "AI Tools",
      categorySection: "ai_tools",
      title: "AI Tools Hub",
    },
    ai_writing_detector: {
      category: "AI Tools",
      categorySection: "ai_tools",
      title: "AI Writing Detector",
    },
    plagiarism_checker: {
      category: "AI Tools",
      categorySection: "ai_tools",
      title: "Plagiarism Checker",
    },
    ai_humanizer: {
      category: "AI Tools",
      categorySection: "ai_tools",
      title: "AI Humanizer",
    },
    academic_writing_assistant: {
      category: "AI Tools",
      categorySection: "ai_tools",
      title: "Academic Writing Assistant",
    },
    paraphrasing_tool: {
      category: "AI Tools",
      categorySection: "ai_tools",
      title: "Paraphrasing Tool",
    },
    citation_checker: {
      category: "AI Tools",
      categorySection: "ai_tools",
      title: "Citation Checker",
    },
    readability_analyzer: {
      category: "AI Tools",
      categorySection: "ai_tools",
      title: "Readability Analyzer",
    },
    research_integrity: {
      category: "AI Tools",
      categorySection: "ai_tools",
      title: "Research Integrity",
    },

    // Workspace
    projects: {
      category: "Workspace",
      categorySection: "projects",
      title: "Projects & Collections",
    },
    collections: {
      category: "Workspace",
      categorySection: "projects",
      title: "Research Collections",
    },
    sticky_notes: {
      category: "Workspace",
      categorySection: "sticky_notes",
      title: "Sticky Notes",
    },
    tasks: {
      category: "Workspace",
      categorySection: "tasks",
      title: "My Tasks & To-Do",
    },
    history: {
      category: "Workspace",
      categorySection: "history",
      title: "History & Activity",
    },
    downloads: {
      category: "Workspace",
      categorySection: "history",
      title: "Downloads & Retrieval Jobs",
    },
    activity: {
      category: "Workspace",
      categorySection: "history",
      title: "Activity & System Logs",
    },
    dashboard: {
      category: "Research",
      categorySection: "dashboard",
      title: "Main Dashboard",
    },

    // System
    ai_models: {
      category: "System",
      categorySection: "ai_models",
      title: "AI Models & GPU Acceleration",
    },
    ai_diagnostics: {
      category: "System",
      categorySection: "ai_diagnostics",
      title: "AI System Diagnostics",
    },
    ai_hub: { category: "System", categorySection: "ai_models", title: "AI Workspace" },
    sources: {
      category: "System",
      categorySection: "sources",
      title: "Academic Sources & Scrapers",
    },
    settings: {
      category: "System",
      categorySection: "settings",
      title: "Settings & System Diagnostics",
    },
    privacy_security: {
      category: "System",
      categorySection: "privacy_security",
      title: "Privacy & Security",
    },
  };

  const currentMeta = sectionMetadata[activeSection] || {
    category: "Workspace",
    categorySection: "dashboard" as NavSection,
    title: "Infinity Researcher",
  };

  const activeJobs = jobs.filter((j) => j.status === "running" || j.status === "queued");
  const isBackgroundActive =
    activeJobs.length > 0 || Object.keys(activeOcrJobs || {}).length > 0;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchInput.trim()) {
      executeGlobalSearch(searchInput.trim());
      setSearchInput("");
    }
  };

  return (
    <header className="relative h-12 px-4 bg-card border-b border-border flex items-center justify-between gap-4 shrink-0 select-none transition-colors duration-150">
      {/* Breadcrumbs Navigation */}
      <nav aria-label="Breadcrumbs" className="flex items-center gap-1.5 text-xs min-w-0">
        <button
          type="button"
          onClick={() => setActiveSection(currentMeta.categorySection)}
          className="text-muted-foreground hover:text-foreground transition-colors font-medium truncate cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded px-1"
        >
          {currentMeta.category}
        </button>

        <AppIcon
          icon={ChevronRight}
          size="xs"
          className="text-muted-foreground/60 shrink-0"
        />

        <h1 className="text-sm font-semibold text-foreground tracking-tight truncate">
          {currentMeta.title}
        </h1>
      </nav>

      {/* Global Search Bar (Phase 10 Integration Point) */}
      <div className="flex-1 min-w-0 max-w-md mx-2">
        <form
          onSubmit={handleSearchSubmit}
          role="search"
          className="relative flex items-center"
        >
          <AppIcon
            icon={Search}
            size="sm"
            className="text-muted-foreground absolute left-3 pointer-events-none"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search papers across all sources..."
            aria-label="Search papers across all sources"
            className="w-full pl-9 pr-20 py-1.5 text-xs sm:text-sm rounded-lg border border-input bg-surface-muted text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring focus:bg-card transition-colors"
          />

          <div className="absolute right-2 flex items-center gap-1">
            {searchInput && (
              <IconButton
                icon={X}
                size="xs"
                variant="ghost"
                aria-label="Clear search query"
                onClick={() => setSearchInput("")}
                className="w-4 h-4 text-muted-foreground hover:text-foreground"
              />
            )}
            <Tooltip content="Open Command Palette" side="bottom">
              <button
                type="button"
                onClick={() => setIsCommandPaletteOpen(true)}
                aria-label="Open command palette"
                className="px-1.5 py-0.5 rounded text-[10px] font-mono text-muted-foreground bg-muted border border-border hover:text-foreground transition-colors flex items-center gap-0.5 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {isMac ? (
                  <Command className="w-3 h-3" />
                ) : (
                  <AppIcon icon={Command} size="xs" />
                )}
                <span>K</span>
              </button>
            </Tooltip>
          </div>
        </form>
      </div>

      {/* Right Actions: AI Tools Hub Launcher, Download Indicator & Theme Switcher */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Quick Tools Button */}
        <Tooltip content="Explore Research Tools" side="bottom">
          <button
            type="button"
            onClick={() => setActiveSection("ai_tools")}
            title="Open Research Tools"
            aria-label="Open Research Tools"
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg bg-surface-muted hover:bg-muted text-foreground border border-border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <AppIcon
              icon={Wrench}
              size="sm"
              className="text-muted-foreground"
            />
            <span>Tools</span>
          </button>
        </Tooltip>

        {/* Active Jobs Pill */}
        {activeJobs.length > 0 && (
          <Tooltip
            content={`${activeJobs.length} active retrieval/crawl tasks in progress`}
            side="bottom"
          >
            <button
              type="button"
              onClick={() => setActiveSection("downloads")}
              aria-label={`${activeJobs.length} active download jobs`}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono tabular-nums rounded-lg bg-surface-muted text-foreground border border-border hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <AppIcon
                icon={DownloadCloud}
                size="sm"
                className="text-muted-foreground"
              />
              <span className="hidden sm:inline">{activeJobs.length} active jobs</span>
              <span className="sm:hidden">{activeJobs.length}</span>
            </button>
          </Tooltip>
        )}

        {/* Theme Mode Toggle */}
        <ThemeSelector variant="segmented" />
      </div>

      {/* Dual-Segment Material 3 Indeterminate Loading Rail */}
      <TopBarLoader active={isBackgroundActive} routeKey={activeSection} />
    </header>
  );
};

export default Toolbar;
