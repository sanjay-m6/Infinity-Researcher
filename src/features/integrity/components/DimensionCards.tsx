import React from "react";
import {
  FileSearch,
  Cpu,
  BookmarkCheck,
  ExternalLink,
  BookOpen,
  LayoutTemplate,
  FileCode,
  CheckCircle2,
  AlertTriangle,
  AlertOctagon,
  Wrench,
} from "lucide-react";
import { IntegrityDimension, DimensionSummary, DimensionStatus } from "../types";

interface DimensionCardsProps {
  dimensions: Record<IntegrityDimension, DimensionSummary>;
  selectedDimension: IntegrityDimension | "all";
  onSelectDimension: (dim: IntegrityDimension | "all") => void;
}

const DIMENSION_ICONS: Record<IntegrityDimension, React.ReactNode> = {
  similarity: <FileSearch className="w-5 h-5 text-primary" />,
  ai_signals: <Cpu className="w-5 h-5 text-primary" />,
  citations: <BookmarkCheck className="w-5 h-5 text-info" />,
  references: <ExternalLink className="w-5 h-5 text-info" />,
  readability: <BookOpen className="w-5 h-5 text-success" />,
  structure: <LayoutTemplate className="w-5 h-5 text-warning" />,
  extraction: <FileCode className="w-5 h-5 text-destructive" />,
};

export const DimensionCards: React.FC<DimensionCardsProps> = ({
  dimensions,
  selectedDimension,
  onSelectDimension,
}) => {
  const getStatusBadge = (status: DimensionStatus, label: string) => {
    switch (status) {
      case "pass":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-success-muted text-success">
            <CheckCircle2 className="w-3 h-3 text-success" />
            {label}
          </span>
        );
      case "attention_needed":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-warning-muted text-warning">
            <AlertTriangle className="w-3 h-3 text-warning" />
            {label}
          </span>
        );
      case "concerns_found":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-destructive-muted text-destructive">
            <AlertOctagon className="w-3 h-3 text-destructive" />
            {label}
          </span>
        );
      case "technical_issue":
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-info-muted text-info">
            <Wrench className="w-3 h-3 text-info" />
            {label}
          </span>
        );
    }
  };

  const dimensionKeys: IntegrityDimension[] = [
    "similarity",
    "ai_signals",
    "citations",
    "references",
    "readability",
    "structure",
    "extraction",
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
      {dimensionKeys.map((dimKey) => {
        const dim = dimensions[dimKey];
        if (!dim) return null;
        const isSelected = selectedDimension === dimKey;

        return (
          <button
            key={dimKey}
            type="button"
            onClick={() => onSelectDimension(isSelected ? "all" : dimKey)}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between ${
              isSelected
                ? "bg-primary/10 border-primary/40 ring-2 ring-primary/30 shadow-sm"
                : "bg-card border-border hover:border-border shadow-xs"
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="p-1.5 rounded-lg bg-surface-muted">
                  {DIMENSION_ICONS[dimKey]}
                </div>
                {getStatusBadge(dim.status, dim.statusLabel)}
              </div>

              <h4 className="text-xs font-bold text-foreground line-clamp-1">
                {dim.label}
              </h4>
              <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2 leading-relaxed">
                {dim.summaryText}
              </p>
            </div>

            <div className="mt-3 pt-2.5 border-t border-border-subtle flex items-center justify-between text-[11px]">
              <span className="font-semibold text-foreground">
                {dim.findingsCount} findings
              </span>
              {dim.unreviewedCount > 0 ? (
                <span className="text-warning font-bold">
                  {dim.unreviewedCount} unreviewed
                </span>
              ) : (
                <span className="text-success font-medium">
                  All reviewed
                </span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
};
