import React from "react";
import { CitationAuditSummary } from "../types";

interface CitationSummaryCardsProps {
  summary: CitationAuditSummary;
}

export const CitationSummaryCards: React.FC<CitationSummaryCardsProps> = ({
  summary,
}) => {
  const matchRate =
    summary.totalInTextCitations > 0
      ? Math.round((summary.matchedCitationsCount / summary.totalInTextCitations) * 100)
      : 100;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      {/* 1. Health Score */}
      <div className="bg-card rounded-2xl border border-border p-4 shadow-xs space-y-1">
        <span className="text-[10px] font-bold text-muted-foreground block">
          Health Score
        </span>
        <div className="flex items-baseline gap-1">
          <span
            className={`text-2xl font-semibold ${
              summary.overallHealthScore >= 80
                ? "text-success"
                : summary.overallHealthScore >= 50
                  ? "text-warning"
                  : "text-destructive"
            }`}
          >
            {summary.overallHealthScore}
          </span>
          <span className="text-xs text-muted-foreground font-semibold">/100</span>
        </div>
        <span className="text-[10px] text-muted-foreground block truncate">
          {summary.overallHealthScore >= 80
            ? "High Compliance"
            : summary.overallHealthScore >= 50
              ? "Issues Require Review"
              : "Critical Fixes Needed"}
        </span>
      </div>

      {/* 2. In-Text Citations */}
      <div className="bg-card rounded-2xl border border-border p-4 shadow-xs space-y-1">
        <span className="text-[10px] font-bold text-muted-foreground block">
          In-Text Citations
        </span>
        <div className="text-2xl font-semibold text-foreground">
          {summary.totalInTextCitations}
        </div>
        <span className="text-[10px] text-muted-foreground block truncate">
          Match Rate: {matchRate}%
        </span>
      </div>

      {/* 3. References in Bib */}
      <div className="bg-card rounded-2xl border border-border p-4 shadow-xs space-y-1">
        <span className="text-[10px] font-bold text-muted-foreground block">
          Bibliography
        </span>
        <div className="text-2xl font-semibold text-foreground">
          {summary.totalUniqueReferences}
        </div>
        <span className="text-[10px] text-muted-foreground block truncate">
          Style: {summary.dominantStyle.toUpperCase()}
        </span>
      </div>

      {/* 4. Missing References (Orphans) */}
      <div
        className={`rounded-2xl border p-4 shadow-xs space-y-1 ${
          summary.orphanCitationsCount > 0
            ? "bg-destructive-muted border-destructive/25"
            : "bg-card border-border"
        }`}
      >
        <span className="text-[10px] font-bold text-muted-foreground block">
          Missing References
        </span>
        <div
          className={`text-2xl font-semibold ${
            summary.orphanCitationsCount > 0
              ? "text-destructive"
              : "text-foreground"
          }`}
        >
          {summary.orphanCitationsCount}
        </div>
        <span className="text-[10px] text-muted-foreground block truncate">
          {summary.orphanCitationsCount === 0 ? "Zero Missing" : "Orphan Citations"}
        </span>
      </div>

      {/* 5. Uncited References */}
      <div
        className={`rounded-2xl border p-4 shadow-xs space-y-1 ${
          summary.uncitedReferencesCount > 0
            ? "bg-warning-muted border-warning/25"
            : "bg-card border-border"
        }`}
      >
        <span className="text-[10px] font-bold text-muted-foreground block">
          Uncited Entries
        </span>
        <div
          className={`text-2xl font-semibold ${
            summary.uncitedReferencesCount > 0
              ? "text-warning"
              : "text-foreground"
          }`}
        >
          {summary.uncitedReferencesCount}
        </div>
        <span className="text-[10px] text-muted-foreground block truncate">
          {summary.uncitedReferencesCount === 0 ? "All Cited" : "Never Cited in Body"}
        </span>
      </div>

      {/* 6. DOI Health */}
      <div
        className={`rounded-2xl border p-4 shadow-xs space-y-1 ${
          summary.malformedDoiCount > 0
            ? "bg-destructive-muted border-destructive/25"
            : "bg-card border-border"
        }`}
      >
        <span className="text-[10px] font-bold text-muted-foreground block">
          DOI Syntax & Verified
        </span>
        <div className="flex items-baseline gap-1.5">
          <span className="text-2xl font-semibold text-primary">
            {summary.verifiedDoiCount}
          </span>
          {summary.malformedDoiCount > 0 && (
            <span className="text-xs font-bold text-destructive">
              ({summary.malformedDoiCount} bad)
            </span>
          )}
        </div>
        <span className="text-[10px] text-muted-foreground block truncate">
          {summary.malformedDoiCount > 0 ? "Malformed Syntax" : "Syntactically Sound"}
        </span>
      </div>
    </div>
  );
};
