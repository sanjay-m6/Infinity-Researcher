import React from "react";
import {
  Search,
  Table,
  Layers,
  CheckCircle2,
  FileText,
  ArrowRight,
} from "lucide-react";
import { AppIcon } from "../../../components/icons/AppIcon";
import { useApp } from "../../../context/AppContext";
import { NavSection } from "../../../types/domain";
import { cn } from "../../../lib/utils";

interface WorkflowStage {
  id: string;
  step: string;
  title: string;
  description: string;
  actionLabel: string;
  section: NavSection;
  icon: React.ComponentType<{ className?: string }>;
  featured?: boolean;
}

const WORKFLOW_STAGES: WorkflowStage[] = [
  {
    id: "discover",
    step: "01",
    title: "Discover",
    description: "Query arXiv, OpenAlex, PubMed, Crossref, and IEEE in one search",
    actionLabel: "Open Discover",
    section: "discover",
    icon: Search,
    featured: true,
  },
  {
    id: "review",
    step: "02",
    title: "Review",
    description: "Extract structured columns across papers in the review matrix",
    actionLabel: "Open matrix",
    section: "review_matrix",
    icon: Table,
  },
  {
    id: "synthesize",
    step: "03",
    title: "Synthesize",
    description: "Read full-text PDFs, take notes, and query grounded evidence",
    actionLabel: "Open workspace",
    section: "literature_workspace",
    icon: Layers,
  },
  {
    id: "verify",
    step: "04",
    title: "Verify",
    description: "Audit reference formatting, canonical DOIs, and cited claims",
    actionLabel: "Check citations",
    section: "citation_checker",
    icon: CheckCircle2,
  },
  {
    id: "publish",
    step: "05",
    title: "Publish",
    description: "Prepare manuscripts, compare venues, and export BibTeX or LaTeX",
    actionLabel: "Open guide",
    section: "publish_guide",
    icon: FileText,
  },
];

export const ResearchEcosystemOrbit: React.FC = () => {
  const { setActiveSection } = useApp();

  return (
    <section
      aria-label="Research workflow stages"
      className="p-5 rounded-xl border border-border bg-card space-y-4"
      data-testid="research-ecosystem-orbit"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Research workflow
          </h2>
          <p className="text-xs text-muted-foreground">
            Move papers from discovery and screening through verification and publication
          </p>
        </div>
        <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
          5 stages
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {WORKFLOW_STAGES.map((stage) => {
          const StageIcon = stage.icon;
          return (
            <button
              key={stage.id}
              type="button"
              onClick={() => setActiveSection(stage.section)}
              className={cn(
                "group text-left p-4 rounded-xl border flex flex-col justify-between gap-3 transition-colors cursor-pointer",
                stage.featured
                  ? "bg-primary/5 border-primary/30 hover:border-primary/60"
                  : "bg-card border-border hover:border-primary/40 hover:bg-surface-muted"
              )}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className={cn(
                      "text-[11px] font-mono tabular-nums",
                      stage.featured ? "text-primary font-medium" : "text-muted-foreground"
                    )}
                  >
                    {stage.step}
                  </span>
                  <AppIcon
                    icon={StageIcon}
                    size="sm"
                    className={stage.featured ? "text-primary" : "text-muted-foreground"}
                  />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xs font-semibold text-foreground">{stage.title}</h3>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {stage.description}
                  </p>
                </div>
              </div>

              <span
                className={cn(
                  "inline-flex items-center gap-1 text-[11px] font-medium transition-colors",
                  stage.featured
                    ? "text-primary"
                    : "text-muted-foreground group-hover:text-foreground"
                )}
              >
                <span>{stage.actionLabel}</span>
                <AppIcon icon={ArrowRight} size="xs" />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
};

export default ResearchEcosystemOrbit;
