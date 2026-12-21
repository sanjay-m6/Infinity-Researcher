import React, { useEffect, useState } from "react";

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
}

/**
 * Shadcn-compatible Skeleton component with a GPU-composited shimmer wave.
 * Reserves layout space to prevent layout shifts; falls back to a calm static
 * muted fill under prefers-reduced-motion and [data-motion="reduced"].
 */
export const Skeleton: React.FC<SkeletonProps> = ({ className = "", ...props }) => {
  return (
    <div
      data-slot="skeleton"
      className={`skeleton-shimmer rounded-md ${className}`}
      {...props}
    />
  );
};

export interface DelayedSkeletonProps {
  /** Wait before revealing the skeleton so fast loads never flash. Defaults to 150ms. */
  delayMs?: number;
  children: React.ReactNode;
  className?: string;
}

/**
 * Defers skeleton display briefly so cached or sub-150ms SQLite loads never
 * flash placeholder boxes before real content renders.
 */
export const DelayedSkeleton: React.FC<DelayedSkeletonProps> = ({
  delayMs = 150,
  children,
  className = "",
}) => {
  const [visible, setVisible] = useState(delayMs <= 0);

  useEffect(() => {
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setVisible(true);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);

  if (!visible) return null;

  return <div className={`motion-enter-fade ${className}`.trim()}>{children}</div>;
};

export default Skeleton;

/**
 * Pre-composed Skeleton for paper cards (Discover search results, library list items).
 */
export const PaperCardSkeleton: React.FC<{ count?: number; className?: string }> = ({
  count = 1,
  className = "",
}) => {
  return (
    <div className={`space-y-2.5 ${className}`}>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          data-slot="skeleton-paper-card"
          className="p-3 rounded-xl border border-border bg-card space-y-2.5"
        >
          {/* Title (2 lines ragged) */}
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-4/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>

          {/* Authors & Year */}
          <div className="flex items-center gap-2">
            <Skeleton className="h-2.5 w-28" />
            <Skeleton className="h-2.5 w-12" />
          </div>

          {/* Badges / metadata pills */}
          <div className="flex items-center gap-1.5 pt-0.5">
            <Skeleton className="h-4 w-16 rounded-full" />
            <Skeleton className="h-4 w-20 rounded-full" />
            <Skeleton className="h-4 w-14 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
};

/**
 * Pre-composed multi-line ragged paragraph text skeleton.
 */
export const TextSkeleton: React.FC<{
  lines?: number;
  lastLineWidth?: string;
  className?: string;
}> = ({ lines = 3, lastLineWidth = "60%", className = "" }) => {
  return (
    <div className={`space-y-2 ${className}`}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className="h-3.5"
          style={{
            width: i === lines - 1 ? lastLineWidth : "100%",
          }}
        />
      ))}
    </div>
  );
};

/**
 * Pre-composed Avatar + text row skeleton.
 */
export const AvatarSkeleton: React.FC<{ className?: string }> = ({ className = "" }) => {
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <Skeleton className="h-10 w-10 rounded-full shrink-0" />
      <div className="space-y-1.5 flex-1">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-2.5 w-20" />
      </div>
    </div>
  );
};

/**
 * Pre-composed Card skeleton with optional media banner, header, body lines, and footer.
 */
export const CardSkeleton: React.FC<{
  hasMedia?: boolean;
  lines?: number;
  className?: string;
}> = ({ hasMedia = false, lines = 2, className = "" }) => {
  return (
    <div
      data-slot="skeleton-card"
      className={`p-4 rounded-xl border border-border bg-card space-y-3 ${className}`}
    >
      {hasMedia && <Skeleton className="h-28 w-full rounded-lg" />}
      <div className="space-y-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
      <TextSkeleton lines={lines} lastLineWidth="70%" />
      <div className="flex items-center gap-2 pt-2 border-t border-border-subtle">
        <Skeleton className="h-6 w-16 rounded-md" />
        <Skeleton className="h-6 w-20 rounded-md" />
      </div>
    </div>
  );
};

/**
 * Pre-composed Table skeleton showing placeholder rows and columns.
 */
export const TableSkeleton: React.FC<{
  rows?: number;
  cols?: number;
  className?: string;
}> = ({ rows = 4, cols = 4, className = "" }) => {
  return (
    <div
      data-slot="skeleton-table"
      className={`w-full divide-y divide-border-subtle rounded-lg border border-border overflow-hidden ${className}`}
    >
      {/* Header */}
      <div className="flex items-center gap-4 bg-surface-muted p-3">
        {Array.from({ length: cols }).map((_, c) => (
          <Skeleton key={c} className="h-3 flex-1" />
        ))}
      </div>
      {/* Rows */}
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className="flex items-center gap-4 p-3 bg-card"
        >
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton
              key={c}
              className="h-3 flex-1"
              style={{ opacity: Math.max(0.4, 0.9 - c * 0.15) }}
            />
          ))}
        </div>
      ))}
    </div>
  );
};

/**
 * Pre-composed Academic PDF Document Page Skeleton.
 * Emulates a real scientific paper layout (standard A4 ratio, title, authors, abstract, 2-column layout, figure/equation boxes).
 */
export const PdfDocumentSkeleton: React.FC<{
  className?: string;
  showOverlay?: boolean;
  overlayContent?: React.ReactNode;
}> = ({ className = "", showOverlay = false, overlayContent }) => {
  return (
    <div
      data-slot="skeleton-pdf-document"
      className={`relative w-full h-full flex flex-col items-center p-4 md:p-6 overflow-y-auto bg-background ${className}`}
    >
      {/* Simulated A4/Letter Paper Sheet Canvas */}
      <div className="relative w-full max-w-[720px] min-h-[960px] bg-card rounded-lg shadow-sm dark:shadow-none border border-border p-8 md:p-12 space-y-6 select-none shrink-0 overflow-hidden">
        {/* Subtle progress accent line at very top of paper sheet */}
        <div className="absolute top-0 left-0 right-0 h-0.5 bg-primary/20 overflow-hidden">
          <div className="h-full bg-primary motion-progress-indeterminate" />
        </div>

        {/* Top Journal / Conference Header Meta */}
        <div className="flex items-center justify-between border-b border-border-subtle pb-4">
          <div className="flex items-center gap-2">
            <Skeleton className="h-3 w-28 rounded-full" />
            <span className="text-muted-foreground/40">•</span>
            <Skeleton className="h-3 w-20 rounded-full" />
          </div>
          <Skeleton className="h-3 w-32 rounded-full" />
        </div>

        {/* Paper Title (Ragged multi-line) */}
        <div className="space-y-2.5 pt-2">
          <Skeleton className="h-6 w-11/12 rounded" />
          <Skeleton className="h-6 w-3/4 rounded" />
        </div>

        {/* Authors, Affiliations & Corresponding Email */}
        <div className="space-y-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-3.5 w-32 rounded" />
            <Skeleton className="h-3.5 w-28 rounded" />
            <Skeleton className="h-3.5 w-36 rounded" />
            <Skeleton className="h-3.5 w-24 rounded" />
          </div>
          <Skeleton className="h-2.5 w-3/5 rounded" />
        </div>

        {/* Abstract Container */}
        <div className="p-4 rounded-lg bg-surface-muted border border-border-subtle space-y-2.5">
          <div className="flex items-center gap-2">
            <Skeleton className="h-3.5 w-16 font-bold rounded" />
            <Skeleton className="h-3 w-40 rounded" />
          </div>
          <Skeleton className="h-2.5 w-full rounded" />
          <Skeleton className="h-2.5 w-full rounded" />
          <Skeleton className="h-2.5 w-11/12 rounded" />
          <Skeleton className="h-2.5 w-4/5 rounded" />
        </div>

        {/* 2-Column Academic Article Layout */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
          {/* Column 1 */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5">
              <Skeleton className="h-3.5 w-6 rounded" />
              <Skeleton className="h-3.5 w-36 rounded" />
            </div>
            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-11/12 rounded" />
            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-4/5 rounded" />

            {/* Embedded Figure / Diagram Placeholder */}
            <div className="p-3 rounded-md border border-dashed border-border bg-surface-muted space-y-2 my-3">
              <Skeleton className="h-28 w-full rounded" />
              <div className="flex justify-center">
                <Skeleton className="h-2 w-48 rounded" />
              </div>
            </div>

            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-11/12 rounded" />
            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-3/4 rounded" />
          </div>

          {/* Column 2 */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5">
              <Skeleton className="h-3.5 w-6 rounded" />
              <Skeleton className="h-3.5 w-40 rounded" />
            </div>
            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-5/6 rounded" />

            {/* Mathematical Equation Placeholder */}
            <div className="p-2.5 rounded bg-surface-muted border border-border-subtle flex items-center justify-between my-2">
              <Skeleton className="h-3 w-3/4 rounded" />
              <Skeleton className="h-2.5 w-6 rounded" />
            </div>

            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-4/5 rounded" />
            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-11/12 rounded" />
            <Skeleton className="h-2.5 w-full rounded" />
            <Skeleton className="h-2.5 w-2/3 rounded" />
          </div>
        </div>
      </div>

      {/* Floating Status & Action Overlay */}
      {showOverlay && overlayContent && (
        <div className="absolute inset-0 flex items-center justify-center p-4 bg-background/70 z-20 pointer-events-auto">
          {overlayContent}
        </div>
      )}
    </div>
  );
};

/**
 * Layout-matched skeleton for DashboardView during initial SQLite sync.
 */
export const DashboardSkeleton: React.FC<{ className?: string }> = ({
  className = "",
}) => (
  <div data-slot="skeleton-dashboard" className={`space-y-6 ${className}`}>
    {/* 4-up KPI row */}
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, idx) => (
        <div
          key={idx}
          className="p-5 rounded-xl border border-border bg-card space-y-3"
        >
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-24" />
        </div>
      ))}
    </div>

    {/* Quick workflow banner */}
    <div className="p-6 rounded-xl border border-border bg-card space-y-3">
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-3 w-full max-w-md" />
      <div className="flex flex-wrap gap-2 pt-2">
        <Skeleton className="h-8 w-36 rounded-md" />
        <Skeleton className="h-8 w-36 rounded-md" />
      </div>
    </div>

    {/* Recent papers + right task/activity rail */}
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-4">
        <Skeleton className="h-4 w-40" />
        <PaperCardSkeleton count={3} />
      </div>
      <div className="space-y-4">
        <Skeleton className="h-4 w-32" />
        <div className="p-4 rounded-xl border border-border bg-card space-y-3">
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      </div>
    </div>
  </div>
);

/**
 * Layout-matched skeleton for LibraryView respecting table, grid, and compact modes.
 */
export const LibrarySkeleton: React.FC<{
  mode?: "table" | "grid" | "compact";
  className?: string;
}> = ({ mode = "table", className = "" }) => {
  if (mode === "grid") {
    return (
      <div
        data-slot="skeleton-library"
        data-mode="grid"
        className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 ${className}`}
      >
        {Array.from({ length: 6 }).map((_, idx) => (
          <CardSkeleton key={idx} lines={2} />
        ))}
      </div>
    );
  }

  if (mode === "compact") {
    return (
      <div
        data-slot="skeleton-library"
        data-mode="compact"
        className={`space-y-2 ${className}`}
      >
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="flex items-center justify-between gap-4 px-4 py-2.5 rounded-lg border border-border bg-card"
          >
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-1/5" />
            <Skeleton className="h-4 w-16 rounded-full" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div data-slot="skeleton-library" data-mode="table" className={className}>
      <TableSkeleton rows={6} cols={5} />
    </div>
  );
};

/**
 * Layout-matched skeleton for ProjectsView respecting grid and list modes.
 */
export const ProjectsSkeleton: React.FC<{
  mode?: "grid" | "list";
  className?: string;
}> = ({ mode = "grid", className = "" }) => {
  if (mode === "list") {
    return (
      <div
        data-slot="skeleton-projects"
        data-mode="list"
        className={`space-y-2.5 ${className}`}
      >
        {Array.from({ length: 5 }).map((_, idx) => (
          <div
            key={idx}
            className="flex items-center justify-between gap-4 p-4 rounded-xl border border-border bg-card"
          >
            <div className="space-y-2 flex-1 min-w-0">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Skeleton className="h-5 w-16 rounded-full" />
              <Skeleton className="h-7 w-20 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      data-slot="skeleton-projects"
      data-mode="grid"
      className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 ${className}`}
    >
      {Array.from({ length: 6 }).map((_, idx) => (
        <CardSkeleton key={idx} lines={2} />
      ))}
    </div>
  );
};
