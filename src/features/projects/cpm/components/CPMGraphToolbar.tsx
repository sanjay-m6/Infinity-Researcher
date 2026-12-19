import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDownUp,
  ArrowLeftRight,
  ChevronDown,
  Download,
  Expand,
  Flame,
  Lock,
  Maximize,
  Minimize,
  Minimize2,
  Play,
  Redo2,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Undo2,
  Unlock,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ProjectMilestone } from "../../../../lib/desktop-api/types";
import type { NetworkFilterOptions } from "../utils/graphTransform";

interface CPMGraphToolbarProps {
  filters: NetworkFilterOptions;
  onChangeFilters: (next: Partial<NetworkFilterOptions>) => void;
  milestones: ProjectMilestone[];
  zoomPercent: number;
  locked: boolean;
  snapToGrid: boolean;
  focusMode: boolean;
  isPlayingPath: boolean;
  canUndo: boolean;
  canRedo: boolean;
  layouting: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  onToggleLock: () => void;
  onToggleSnap: () => void;
  onToggleFocusMode: () => void;
  onTogglePlayback: () => void;
  onAutoLayout: () => void;
  onResetLayout: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
}

export const CPMGraphToolbar: React.FC<CPMGraphToolbarProps> = ({
  filters,
  onChangeFilters,
  milestones,
  zoomPercent,
  locked,
  snapToGrid,
  focusMode,
  isPlayingPath,
  canUndo,
  canRedo,
  layouting,
  onZoomIn,
  onZoomOut,
  onFitView,
  onToggleLock,
  onToggleSnap,
  onToggleFocusMode,
  onTogglePlayback,
  onAutoLayout,
  onResetLayout,
  onUndo,
  onRedo,
  onExportSvg,
  onExportPng,
}) => {
  const [exportOpen, setExportOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(ev.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [exportOpen]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs shadow-xs">
      {/* Left Filter Controls */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            value={filters.search}
            onChange={(e) => onChangeFilters({ search: e.target.value })}
            placeholder="Locate activity (Ctrl+F)"
            className="w-44 rounded-lg border border-border bg-background pl-8 pr-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>

        <button
          type="button"
          onClick={() => onChangeFilters({ onlyCritical: !filters.onlyCritical })}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
            filters.onlyCritical
              ? "border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300"
              : "border-border bg-background text-foreground hover:bg-accent"
          }`}
        >
          <Flame className="h-3.5 w-3.5 text-red-500" />
          Critical only
        </button>

        <button
          type="button"
          onClick={() => onChangeFilters({ hideCompleted: !filters.hideCompleted })}
          className={`rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
            filters.hideCompleted
              ? "border-primary/40 bg-primary/12 text-primary"
              : "border-border bg-background text-foreground hover:bg-accent"
          }`}
        >
          Hide done
        </button>

        <select
          aria-label="Filter graph by phase"
          value={filters.phase}
          onChange={(e) => onChangeFilters({ phase: e.target.value })}
          className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
        >
          <option value="all">All phases</option>
          <option value="planning">Planning</option>
          <option value="literature_review">Literature Review</option>
          <option value="methodology">Methodology</option>
          <option value="experimentation">Experimentation</option>
          <option value="writing">Writing</option>
          <option value="review">Review & Submission</option>
        </select>

        {milestones.length > 0 && (
          <select
            aria-label="Filter graph by milestone"
            value={filters.milestoneId}
            onChange={(e) => onChangeFilters({ milestoneId: e.target.value })}
            className="rounded-lg border border-border bg-background px-2 py-1.5 text-foreground max-w-[140px]"
          >
            <option value="all">All milestones</option>
            {milestones.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
        )}

        {filters.focusChainTaskId && (
          <button
            type="button"
            onClick={() => onChangeFilters({ focusChainTaskId: null })}
            className="rounded-lg bg-primary/15 border border-primary/35 px-2.5 py-1.5 text-primary font-medium"
          >
            Clear Chain
          </button>
        )}
      </div>

      {/* Right Layout, Playback, Zoom & Export Controls */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() =>
            onChangeFilters({
              direction: filters.direction === "RIGHT" ? "DOWN" : "RIGHT",
            })
          }
          title="Toggle horizontal / vertical layout"
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium hover:bg-accent"
        >
          {filters.direction === "RIGHT" ? (
            <ArrowLeftRight className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <ArrowDownUp className="h-3.5 w-3.5 text-muted-foreground" />
          )}
          <span>{filters.direction === "RIGHT" ? "Horizontal" : "Vertical"}</span>
        </button>

        <button
          type="button"
          onClick={onAutoLayout}
          disabled={layouting}
          title="Smart ELK auto-layout"
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium hover:bg-accent disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          <span>{layouting ? "Layout..." : "Auto"}</span>
        </button>

        <button
          type="button"
          onClick={onTogglePlayback}
          title="Animate critical path sequence from Start to Finish"
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
            isPlayingPath
              ? "border-red-500/40 bg-red-500/12 text-red-600 dark:text-red-300"
              : "border-border bg-background hover:bg-accent text-foreground"
          }`}
        >
          {isPlayingPath ? (
            <Square className="h-3 w-3 fill-current" />
          ) : (
            <Play className="h-3 w-3 fill-current text-primary" />
          )}
          <span>{isPlayingPath ? "Stop" : "Play CP"}</span>
        </button>

        <button
          type="button"
          onClick={onResetLayout}
          title="Reset manual positions"
          className="inline-flex items-center justify-center rounded-lg border border-border bg-background p-1.5 hover:bg-accent"
          aria-label="Reset layout"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          title="Undo layout move (Ctrl+Z)"
          aria-label="Undo"
          className="inline-flex items-center justify-center rounded-lg border border-border bg-background p-1.5 hover:bg-accent disabled:opacity-40"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          title="Redo layout move (Ctrl+Shift+Z)"
          aria-label="Redo"
          className="inline-flex items-center justify-center rounded-lg border border-border bg-background p-1.5 hover:bg-accent disabled:opacity-40"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>

        <span className="mx-0.5 h-4 w-px bg-border" />

        <div className="inline-flex items-center rounded-lg border border-border bg-background overflow-hidden">
          <button
            type="button"
            onClick={onZoomOut}
            aria-label="Zoom out"
            className="px-2 py-1.5 hover:bg-accent"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="px-2 py-1.5 font-mono text-[11px] font-medium tabular-nums border-x border-border">
            {Math.round(zoomPercent)}%
          </span>
          <button
            type="button"
            onClick={onZoomIn}
            aria-label="Zoom in"
            className="px-2 py-1.5 hover:bg-accent"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={onFitView}
          title="Fit graph to view (F)"
          aria-label="Fit view"
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium hover:bg-accent"
        >
          <Maximize className="h-3.5 w-3.5 text-muted-foreground" />
          <span>Fit</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeFilters({ compactMode: !filters.compactMode })}
          title="Toggle compact nodes"
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-medium ${
            filters.compactMode
              ? "border-primary/40 bg-primary/12 text-primary"
              : "border-border bg-background hover:bg-accent"
          }`}
        >
          <Minimize2 className="h-3.5 w-3.5" />
          Compact
        </button>

        <button
          type="button"
          onClick={onToggleSnap}
          className={`rounded-lg border px-2.5 py-1.5 font-medium ${
            snapToGrid
              ? "border-primary/40 bg-primary/12 text-primary"
              : "border-border bg-background hover:bg-accent"
          }`}
        >
          Snap
        </button>

        <button
          type="button"
          onClick={onToggleLock}
          aria-label={locked ? "Unlock graph drag" : "Lock graph drag"}
          className={`inline-flex items-center justify-center rounded-lg border p-1.5 ${
            locked
              ? "border-amber-500/40 bg-amber-500/12 text-amber-600"
              : "border-border bg-background hover:bg-accent"
          }`}
        >
          {locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={onToggleFocusMode}
          title={focusMode ? "Exit canvas focus mode" : "Expand diagram to full window"}
          aria-label={focusMode ? "Exit canvas focus mode" : "Expand diagram"}
          className={`inline-flex items-center justify-center rounded-lg border p-1.5 ${
            focusMode
              ? "border-primary/40 bg-primary/12 text-primary"
              : "border-border bg-background hover:bg-accent"
          }`}
        >
          {focusMode ? <Minimize className="h-3.5 w-3.5" /> : <Expand className="h-3.5 w-3.5" />}
        </button>

        <div ref={exportRef} className="relative">
          <button
            type="button"
            onClick={() => setExportOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium hover:bg-accent"
          >
            <Download className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Export</span>
            <ChevronDown className="h-3 w-3 text-muted-foreground" />
          </button>
          {exportOpen && (
            <div className="absolute right-0 z-30 mt-1 w-36 rounded-lg border border-border bg-card p-1 shadow-lg text-xs">
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExportSvg();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground hover:bg-accent"
              >
                Export SVG
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExportPng();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground hover:bg-accent"
              >
                Export PNG
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
