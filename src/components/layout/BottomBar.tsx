import React from "react";
import { useApp } from "../../context/AppContext";
import {
  Database,
  BookOpen,
  RefreshCw,
  CheckCircle2,
  Lock,
  Sun,
  Moon,
  Laptop,
  Bug,
  Heart,
} from "lucide-react";
import { GithubIcon } from "../ui/GithubIcon";
import { LiveOrb } from "../ui/live-orb";
import { openExternalUrl } from "../../lib/desktop-api";

export const BottomBar: React.FC = () => {
  const {
    papers,
    jobs,
    activeOcrJobs,
    cancelGlobalOcrJob,
    backendHealth,
    readingPaper,
    theme,
    setTheme,
    setActiveSection,
    setIsAboutModalOpen,
    setIsDonationModalOpen,
    openFeedbackCenter,
  } = useApp();

  const savedPapersCount = papers.filter((p) => p.isSaved).length;
  const activeJobs = jobs.filter((j) => j.status === "running" || j.status === "queued");
  const activeOcrList = Object.values(activeOcrJobs || {});

  const toggleTheme = (e?: React.MouseEvent) => {
    if (theme === "dark") setTheme("light", e);
    else if (theme === "light") setTheme("system", e);
    else setTheme("dark", e);
  };

  return (
    <footer className="h-7 w-full min-w-0 bg-surface-muted border-t border-border text-[11px] text-muted-foreground flex items-center justify-between gap-2 select-none z-30 shrink-0 px-3 font-sans transition-colors duration-150">
      {/* Left Group: Core Engine & Workload Status */}
      <div className="flex items-center gap-3 min-w-0 truncate">
        {/* SQLite Status */}
        <div
          className="flex items-center gap-1.5 cursor-pointer text-foreground/90 hover:text-foreground transition-colors"
          onClick={() => setActiveSection("settings")}
          title="Local SQLite Database Engine Active"
        >
          <span
            aria-hidden="true"
            className={`inline-flex rounded-full h-1.5 w-1.5 ${
              backendHealth?.status === "healthy" ? "bg-success" : "bg-muted-foreground"
            }`}
          />
          <Database className="w-3 h-3 text-muted-foreground" strokeWidth={1.5} />
          <span className="font-mono text-[11px] font-medium">
            {backendHealth?.status === "healthy" ? "SQLite Ready" : "Ready"}
          </span>
        </div>

        <span className="text-border">|</span>

        {/* Papers Count */}
        <div
          className="flex items-center gap-1.5 cursor-pointer hover:text-foreground transition-colors tabular-nums"
          onClick={() => setActiveSection("library")}
          title="View Saved Library"
        >
          <BookOpen className="w-3 h-3 text-muted-foreground" strokeWidth={1.5} />
          <span>{savedPapersCount} papers</span>
        </div>

        <span className="text-border hidden sm:inline">|</span>

        {/* Background Crawl Engine Status */}
        <div
          className="hidden sm:flex items-center gap-1.5 cursor-pointer hover:text-foreground transition-colors"
          onClick={() => setActiveSection("downloads")}
          title="Crawl Engine Status"
        >
          {activeJobs.length > 0 ? (
            <>
              <RefreshCw
                className="w-3 h-3 text-warning animate-spin"
                strokeWidth={1.5}
              />
              <span className="text-warning font-medium tabular-nums">
                {activeJobs.length} active {activeJobs.length === 1 ? "job" : "jobs"}
              </span>
            </>
          ) : (
            <>
              <CheckCircle2
                className="w-3 h-3 text-muted-foreground"
                strokeWidth={1.5}
              />
              <span>Crawler idle</span>
            </>
          )}
        </div>

        {activeOcrList.length > 0 && (
          <>
            <span className="text-border hidden sm:inline">|</span>
            <div
              className="hidden sm:flex items-center gap-1.5 text-primary font-medium tabular-nums"
              title={`OCR running: ${activeOcrList[0].file_name}`}
            >
              <RefreshCw className="w-3 h-3 animate-spin" strokeWidth={1.5} />
              <span className="truncate max-w-[160px]">
                OCR {activeOcrList[0].completed_pages}/{Math.max(1, activeOcrList[0].total_pages)} p.
              </span>
              <button
                type="button"
                onClick={() => void cancelGlobalOcrJob(activeOcrList[0].job_id)}
                className="text-[11px] underline hover:text-destructive cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </div>

      {/* Center: Reading Indicator or Hotkey Hint */}
      <div className="hidden lg:flex items-center gap-2 text-muted-foreground max-w-sm truncate">
        {readingPaper ? (
          <span className="truncate text-primary font-medium flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
            Reading: {readingPaper.title}
          </span>
        ) : (
          <span className="text-[11px]">
            Press{" "}
            <kbd className="px-1 py-0.5 rounded bg-card border border-border text-foreground font-mono text-[10px]">
              Ctrl+K
            </kbd>{" "}
            to open Command Palette
          </span>
        )}
      </div>

      {/* Right Group: Privacy, Theme, Links, Version */}
      <div className="flex items-center gap-3 shrink-0">
        <div
          className="hidden sm:flex items-center gap-1 text-muted-foreground cursor-help"
          title="Local-first application: data remains on this device"
        >
          <Lock className="w-3 h-3" strokeWidth={1.5} />
          <span className="text-[11px]">Local-first</span>
        </div>

        <span className="text-border hidden sm:inline">|</span>

        {/* Theme quick switcher */}
        <button
          type="button"
          onClick={toggleTheme}
          title={`Current theme: ${theme}. Click to switch`}
          aria-label="Toggle theme"
          className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors cursor-pointer px-1 py-0.5 rounded hover:bg-muted"
        >
          {theme === "dark" ? (
            <Moon className="w-3 h-3" strokeWidth={1.5} />
          ) : theme === "light" ? (
            <Sun className="w-3 h-3" strokeWidth={1.5} />
          ) : (
            <Laptop className="w-3 h-3" strokeWidth={1.5} />
          )}
          <span className="capitalize text-[11px] hidden sm:inline">{theme}</span>
        </button>

        <span className="text-border">|</span>

        {/* Bug Report */}
        <button
          type="button"
          onClick={() => openFeedbackCenter("bug")}
          className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors cursor-pointer px-1 py-0.5 rounded hover:bg-muted"
          title="Open bug reporting center"
        >
          <Bug className="w-3 h-3 shrink-0" strokeWidth={1.5} />
          <span className="text-[11px] hidden sm:inline">Report issue</span>
        </button>

        <span className="text-border hidden md:inline">|</span>

        {/* GitHub Repository Link */}
        <button
          type="button"
          onClick={() =>
            void openExternalUrl("https://github.com/sanjay-m6/Infinity-Researcher")
          }
          className="hidden md:flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors cursor-pointer px-1 py-0.5 rounded hover:bg-muted"
          title="View GitHub repository (sanjay-m6/Infinity-Researcher)"
        >
          <GithubIcon className="w-3 h-3 shrink-0" />
          <span className="text-[11px]">GitHub</span>
        </button>

        <span className="text-border hidden sm:inline">|</span>

        {/* Support */}
        <button
          type="button"
          onClick={() => setIsDonationModalOpen(true)}
          className="hidden sm:flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors cursor-pointer px-1 py-0.5 rounded hover:bg-muted"
          title="Support Infinity Researcher"
        >
          <Heart className="w-3 h-3 shrink-0" strokeWidth={1.5} />
          <span className="text-[11px]">Support</span>
        </button>

        <span className="text-border">|</span>

        {/* Docked Global AI Assistant trigger (keeps workspace cards unobstructed) */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("global-ai-chat:toggle"))}
          aria-label="Toggle Global AI Assistant"
          title="Ask AI Assistant (Ctrl+J)"
          className="flex items-center gap-1.5 text-foreground/90 hover:text-foreground transition-colors cursor-pointer px-1.5 py-0.5 rounded hover:bg-muted"
        >
          <span className="relative inline-flex items-center justify-center w-4 h-4 rounded-full overflow-hidden shrink-0">
            <LiveOrb
              size={16}
              variant="webgl"
              colors={["#6366f1", "#8b5cf6", "#ec4899"]}
              interactive={false}
              blink={false}
            />
          </span>
          <span className="text-[11px] font-medium hidden sm:inline">AI Assistant</span>
        </button>

        <span className="text-border">|</span>

        {/* Version */}
        <span
          className="font-mono tabular-nums text-[11px] text-muted-foreground cursor-pointer hover:text-foreground transition-colors"
          onClick={() => setIsAboutModalOpen(true)}
          title={`Infinity Researcher v${backendHealth?.app_version || "0.2.3"} — Created by Sanjay`}
        >
          v{backendHealth?.app_version || "0.2.3"}
        </span>
      </div>
    </footer>
  );
};
