import type { CpmSubView } from "./CPMDashboard";

export interface CpmNavIntent {
  projectId?: string;
  tab: "cpm" | "overview" | "tasks" | "timeline";
  subView?: CpmSubView;
}

let pendingIntent: CpmNavIntent | null = null;

export function setPendingCpmIntent(intent: CpmNavIntent): void {
  pendingIntent = intent;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("ir:open-project-cpm", { detail: intent }));
  }
}

export function consumePendingCpmIntent(): CpmNavIntent | null {
  const val = pendingIntent;
  pendingIntent = null;
  return val;
}
