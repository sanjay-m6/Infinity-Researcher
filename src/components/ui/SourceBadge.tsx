import React from "react";

export interface SourceBadgeProps {
  sourceName?: string | null;
  size?: "sm" | "md";
  className?: string;
  showDot?: boolean;
}

interface SourceTheme {
  label: string;
  dotColor: string;
  containerClass: string;
}

const NEUTRAL_CONTAINER = "bg-surface-muted text-foreground border-border";

export function getSourceTheme(sourceName?: string | null): SourceTheme {
  const norm = (sourceName || "").trim().toLowerCase();

  if (norm.includes("plos")) {
    return {
      label: sourceName?.replace(/open access journals/i, "OA").trim() || "PLOS",
      dotColor: "bg-info",
      containerClass: NEUTRAL_CONTAINER,
    };
  }

  if (norm.includes("arxiv")) {
    return {
      label: "arXiv",
      dotColor: "bg-success",
      containerClass: NEUTRAL_CONTAINER,
    };
  }

  if (
    norm.includes("pubmed") ||
    norm.includes("pmc") ||
    norm.includes("europe pmc") ||
    norm.includes("europepmc")
  ) {
    return {
      label: norm.includes("europe") ? "Europe PMC" : "PubMed",
      dotColor: "bg-info",
      containerClass: NEUTRAL_CONTAINER,
    };
  }

  if (norm.includes("biorxiv") || norm.includes("medrxiv") || norm.includes("chemrxiv")) {
    const name = norm.includes("biorxiv")
      ? "bioRxiv"
      : norm.includes("medrxiv")
        ? "medRxiv"
        : "ChemRxiv";
    return {
      label: name,
      dotColor: "bg-destructive",
      containerClass: NEUTRAL_CONTAINER,
    };
  }

  if (norm.includes("nature") || norm.includes("springer")) {
    return {
      label: norm.includes("srep") ? "Scientific Reports" : "Nature",
      dotColor: "bg-warning",
      containerClass: NEUTRAL_CONTAINER,
    };
  }

  if (norm.includes("ieee")) {
    return {
      label: "IEEE Xplore",
      dotColor: "bg-info",
      containerClass: NEUTRAL_CONTAINER,
    };
  }

  if (
    norm.includes("semantic") ||
    norm.includes("crossref") ||
    norm.includes("openalex")
  ) {
    return {
      label: norm.includes("crossref")
        ? "Crossref"
        : norm.includes("openalex")
          ? "OpenAlex"
          : "Semantic Scholar",
      dotColor: "bg-primary",
      containerClass: NEUTRAL_CONTAINER,
    };
  }

  return {
    label: sourceName || "Academic Article",
    dotColor: "bg-muted-foreground",
    containerClass: NEUTRAL_CONTAINER,
  };
}

export const SourceBadge: React.FC<SourceBadgeProps> = ({
  sourceName,
  size = "sm",
  className = "",
  showDot = true,
}) => {
  const theme = getSourceTheme(sourceName);

  const sizeClasses =
    size === "sm"
      ? "text-[11px] px-2 py-0.5 font-medium"
      : "text-xs px-2.5 py-0.5 font-medium";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border select-none ${theme.containerClass} ${sizeClasses} ${className}`}
      title={`Academic provider: ${sourceName || theme.label}`}
    >
      {showDot && (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${theme.dotColor}`}
          aria-hidden="true"
        />
      )}
      <span className="truncate">{theme.label}</span>
    </span>
  );
};
