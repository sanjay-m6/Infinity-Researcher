import React from "react";
import { AlertOctagon, CalendarPlus, LayoutTemplate, RefreshCw, Sparkles } from "lucide-react";

interface CPMEmptyStateProps {
  variant: "no_tasks" | "cycle_error" | "calculation_error";
  errorMessage?: string | null;
  cycleLabels?: string[] | null;
  onCreateActivity?: () => void;
  onOpenTemplates?: () => void;
  onOpenAiPlanner?: () => void;
  onRetry?: () => void;
}

export const CPMEmptyState: React.FC<CPMEmptyStateProps> = ({
  variant,
  errorMessage,
  cycleLabels,
  onCreateActivity,
  onOpenTemplates,
  onOpenAiPlanner,
  onRetry,
}) => {
  if (variant === "cycle_error" || variant === "calculation_error") {
    return (
      <div className="rounded-xl border border-red-500/35 bg-red-500/8 p-6 text-center space-y-3">
        <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-red-500/15 text-red-600 dark:text-red-400">
          <AlertOctagon className="h-6 w-6" />
        </div>
        <h3 className="text-base font-semibold text-foreground">
          {variant === "cycle_error"
            ? "Circular Dependency Detected in Project Graph"
            : "Schedule Calculation Failed"}
        </h3>
        <p className="mx-auto max-w-xl text-sm text-muted-foreground">
          {errorMessage ??
            "Resolve dependency cycles or invalid calendar constraints before computing critical paths."}
        </p>
        {cycleLabels && cycleLabels.length > 1 && (
          <div className="mx-auto inline-block rounded-lg border border-red-500/30 bg-card px-4 py-2 text-xs font-medium text-red-600 dark:text-red-300">
            {cycleLabels.join(" -> ")}
          </div>
        )}
        {onRetry && (
          <div className="pt-2">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Schedule Calculation
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-dashed border-border bg-card/60 p-8 text-center space-y-4">
      <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <CalendarPlus className="h-6 w-6" />
      </div>
      <div className="space-y-1">
        <h3 className="text-base font-semibold text-foreground">
          Start planning your research project.
        </h3>
        <p className="mx-auto max-w-lg text-sm text-muted-foreground">
          Add structured research activities, apply an academic scheduling blueprint, or
          generate an offline-verified schedule plan with AI.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
        {onCreateActivity && (
          <button
            type="button"
            onClick={onCreateActivity}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            Create First Activity
          </button>
        )}
        {onOpenTemplates && (
          <button
            type="button"
            onClick={onOpenTemplates}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-accent"
          >
            <LayoutTemplate className="h-3.5 w-3.5" />
            Use Research Template
          </button>
        )}
        {onOpenAiPlanner && (
          <button
            type="button"
            onClick={onOpenAiPlanner}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-accent"
          >
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Generate Plan with AI
          </button>
        )}
      </div>
    </div>
  );
};
