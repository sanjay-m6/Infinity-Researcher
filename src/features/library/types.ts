export type LibraryViewMode = "table" | "grid" | "compact";

export type ReadingStatus = "unread" | "in_progress" | "read" | "archived";

export interface SemanticColorToken {
  name: string;
  badgeClass: string;
  dotClass: string;
  hex: string;
}

export const SEMANTIC_TAG_COLORS: Record<string, SemanticColorToken> = {
  indigo: {
    name: "Primary",
    badgeClass: "bg-primary/10 text-primary border-primary/20",
    dotClass: "bg-primary",
    hex: "var(--primary)",
  },
  emerald: {
    name: "Success",
    badgeClass: "bg-success-muted text-success border-success/25",
    dotClass: "bg-success",
    hex: "var(--success)",
  },
  amber: {
    name: "Warning",
    badgeClass: "bg-warning-muted text-warning border-warning/25",
    dotClass: "bg-warning",
    hex: "var(--warning)",
  },
  rose: {
    name: "Alert",
    badgeClass: "bg-destructive-muted text-destructive border-destructive/25",
    dotClass: "bg-destructive",
    hex: "var(--destructive)",
  },
  cyan: {
    name: "Info",
    badgeClass: "bg-info-muted text-info border-info/25",
    dotClass: "bg-info",
    hex: "var(--info)",
  },
  violet: {
    name: "Secondary",
    badgeClass: "bg-secondary text-secondary-foreground border-border",
    dotClass: "bg-secondary-foreground/70",
    hex: "var(--secondary-foreground)",
  },
  slate: {
    name: "Neutral",
    badgeClass: "bg-muted text-muted-foreground border-border",
    dotClass: "bg-muted-foreground",
    hex: "var(--muted-foreground)",
  },
};

/** Deterministically assigns a semantic color token based on tag string hash */
export function getSemanticTagColor(tagName: string): SemanticColorToken {
  const keys = Object.keys(SEMANTIC_TAG_COLORS);
  let hash = 0;
  for (let i = 0; i < tagName.length; i++) {
    hash = (hash << 5) - hash + tagName.charCodeAt(i);
    hash |= 0;
  }
  const key = keys[Math.abs(hash) % keys.length];
  return SEMANTIC_TAG_COLORS[key];
}

export const READING_STATUS_CONFIG: Record<
  ReadingStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  unread: {
    label: "Unread",
    badgeClass: "bg-muted text-muted-foreground border-border",
    dotClass: "bg-muted-foreground",
  },
  in_progress: {
    label: "In Progress",
    badgeClass: "bg-info-muted text-info border-info/25",
    dotClass: "bg-info",
  },
  read: {
    label: "Read",
    badgeClass: "bg-success-muted text-success border-success/25",
    dotClass: "bg-success",
  },
  archived: {
    label: "Archived",
    badgeClass: "bg-warning-muted text-warning border-warning/25",
    dotClass: "bg-warning",
  },
};
