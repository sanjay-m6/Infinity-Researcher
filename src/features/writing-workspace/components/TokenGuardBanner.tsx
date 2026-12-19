import React, { useState } from "react";
import {
  ShieldCheck,
  AlertTriangle,
  AlertOctagon,
  Info,
  ChevronDown,
  ChevronUp,
  Wrench,
} from "lucide-react";
import { SemanticValidationResult, ValidationIssue } from "../types";
import { Badge } from "../../../components/ui/Badge";

interface TokenGuardBannerProps {
  validation: SemanticValidationResult | null;
  onApplyFix?: (issue: ValidationIssue) => void;
}

export const TokenGuardBanner: React.FC<TokenGuardBannerProps> = ({
  validation,
  onApplyFix,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);

  if (!validation) return null;

  const {
    score,
    issues,
    criticalIssuesCount,
    warningIssuesCount,
    preservedTokensCount,
    disclaimer,
  } = validation;

  return (
    <div
      className={`rounded-2xl border transition-colors ${
        criticalIssuesCount > 0
          ? "bg-destructive-muted border-destructive/25"
          : warningIssuesCount > 0
            ? "bg-warning-muted border-warning/25"
            : "bg-success-muted border-success/25"
      } p-4 sm:p-5 space-y-3 shadow-xs`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {/* Left: Status Icon & Title */}
        <div className="flex items-start gap-3">
          <div
            className={`p-2 rounded-xl shrink-0 mt-0.5 ${
              criticalIssuesCount > 0
                ? "bg-destructive-muted text-destructive"
                : warningIssuesCount > 0
                  ? "bg-warning-muted text-warning"
                  : "bg-success-muted text-success"
            }`}
          >
            {criticalIssuesCount > 0 ? (
              <AlertOctagon className="w-5 h-5" />
            ) : warningIssuesCount > 0 ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <ShieldCheck className="w-5 h-5" />
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-foreground">
                {criticalIssuesCount > 0
                  ? "Critical Semantic Drift or Missing Invariants Detected"
                  : warningIssuesCount > 0
                    ? "Semantic Warnings: Hedges or Metrics Require Inspection"
                    : "Token Preservation & Semantic Fidelity Verified"}
              </h3>
              <Badge
                variant={
                  criticalIssuesCount > 0
                    ? "destructive"
                    : warningIssuesCount > 0
                      ? "warning"
                      : "success"
                }
              >
                {criticalIssuesCount > 0
                  ? "Requires Author Confirmation"
                  : warningIssuesCount > 0
                    ? "Inspect Warnings"
                    : "High Fidelity"}
              </Badge>
            </div>

            <p className="text-xs text-foreground mt-1 leading-relaxed">
              {criticalIssuesCount > 0
                ? "Scientific certainty, statistical findings, or essential citations were altered. Inspect the items below before applying."
                : warningIssuesCount > 0
                  ? `${warningIssuesCount} cautionary note(s) regarding altered quantities, hedging language, or technical descriptors.`
                  : `All ${preservedTokensCount} invariant tokens (citations, DOIs, equations, numbers, units) verified across original and revised text.`}
            </p>
          </div>
        </div>

        {/* Right: Fidelity Index & Action */}
        <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
          <div className="text-right">
            <span className="text-[10px] font-bold text-muted-foreground block">
              Fidelity Index
            </span>
            <span
              className={`text-lg font-semibold ${
                score >= 85
                  ? "text-success"
                  : score >= 60
                    ? "text-warning"
                    : "text-destructive"
              }`}
            >
              {score}/100
            </span>
          </div>

          {issues.length > 0 && (
            <button
              type="button"
              onClick={() => setIsExpanded(!isExpanded)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface-muted border border-border hover:bg-background text-foreground transition-colors shadow-2xs cursor-pointer"
            >
              <span>
                {isExpanded ? "Hide Details" : `Inspect Issues (${issues.length})`}
              </span>
              {isExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Expandable Issue Inspector */}
      {isExpanded && issues.length > 0 && (
        <div className="mt-4 pt-3 border-t border-border space-y-2.5">
          <h4 className="text-xs font-bold text-foreground">
            Detected Invariance & Semantic Findings
          </h4>

          <div className="space-y-2">
            {issues.map((issue) => (
              <div
                key={issue.id}
                className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                  issue.severity === "critical"
                    ? "bg-destructive-muted border-destructive/25 text-destructive"
                    : issue.severity === "warning"
                      ? "bg-warning-muted border-warning/25 text-warning"
                      : "bg-surface-muted border-border text-foreground"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-block w-2 h-2 rounded-full ${
                        issue.severity === "critical"
                          ? "bg-destructive"
                          : issue.severity === "warning"
                            ? "bg-warning"
                            : "bg-info"
                      }`}
                    />
                    <strong className="font-bold">{issue.title}</strong>
                  </div>

                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-md bg-card">
                    {issue.category.replace("_", " ")}
                  </span>
                </div>

                <p className="leading-relaxed opacity-90">{issue.description}</p>

                {issue.originalSnippet && (
                  <div className="text-[11px] font-mono bg-card p-2 rounded-lg border border-border">
                    <span className="text-muted-foreground mr-2">Original:</span>
                    <span>{issue.originalSnippet}</span>
                  </div>
                )}

                {issue.suggestedFix && (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div className="text-[11px] italic text-foreground flex items-center gap-1.5">
                      <Wrench className="w-3 h-3 shrink-0" />
                      <span>{issue.suggestedFix}</span>
                    </div>

                    {onApplyFix && (
                      <button
                        type="button"
                        onClick={() => onApplyFix(issue)}
                        className="px-2 py-1 rounded text-[11px] font-semibold bg-surface-muted border border-border hover:bg-background cursor-pointer shrink-0"
                      >
                        Apply Fix
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Ethical Disclaimer */}
      <div className="pt-2 border-t border-border flex items-start gap-2 text-[11px] text-muted-foreground">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <p className="leading-tight">{disclaimer}</p>
      </div>
    </div>
  );
};
