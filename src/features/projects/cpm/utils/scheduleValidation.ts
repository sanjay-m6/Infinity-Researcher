import type { CPMTaskResult } from "../../../../lib/desktop-api/cpm";

/**
 * Client-side immediate cycle pre-check for interactive dependency UX.
 * Backend SQLite + Rust DAG validation remains the authoritative enforcement layer.
 */
export function detectProposedCycle(
  tasks: CPMTaskResult[],
  successorId: string,
  predecessorId: string
): { hasCycle: boolean; cycleLabels: string[]; cycleIds: string[] } {
  if (successorId === predecessorId) {
    const t = tasks.find((x) => x.task_id === successorId);
    const lbl = t ? `${t.activity_code}: ${t.title}` : successorId;
    return { hasCycle: true, cycleLabels: [lbl, lbl], cycleIds: [successorId, successorId] };
  }

  // Adjacency: pred -> succ
  const adj = new Map<string, string[]>();
  for (const t of tasks) {
    for (const succ of t.successor_ids) {
      const list = adj.get(t.task_id) ?? [];
      list.push(succ);
      adj.set(t.task_id, list);
    }
  }

  // Check reachability from successorId -> predecessorId via BFS to extract shortest loop
  const visited = new Set<string>([successorId]);
  const parent = new Map<string, string>();
  const queue: string[] = [successorId];

  let found = false;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === predecessorId) {
      found = true;
      break;
    }
    for (const nxt of adj.get(cur) ?? []) {
      if (!visited.has(nxt)) {
        visited.add(nxt);
        parent.set(nxt, cur);
        queue.push(nxt);
      }
    }
  }

  if (!found) {
    return { hasCycle: false, cycleLabels: [], cycleIds: [] };
  }

  const chain: string[] = [predecessorId];
  let cursor = predecessorId;
  while (cursor !== successorId) {
    const p = parent.get(cursor);
    if (!p) break;
    chain.push(p);
    cursor = p;
  }
  chain.reverse();
  chain.push(successorId);

  const labelMap = new Map(tasks.map((t) => [t.task_id, `${t.title}`]));
  return {
    hasCycle: true,
    cycleIds: chain,
    cycleLabels: chain.map((id) => labelMap.get(id) ?? id),
  };
}

export function validatePertTriple(
  o: number | null,
  m: number | null,
  p: number | null
): string | null {
  if (o === null && m === null && p === null) return null;
  if (o === null || m === null || p === null) {
    return "Provide all three PERT estimates (Optimistic, Most Likely, Pessimistic).";
  }
  if (o < 0 || m < 0 || p < 0) {
    return "PERT durations cannot be negative.";
  }
  if (o > m || m > p) {
    return "PERT estimates must satisfy 0 <= Optimistic <= Most Likely <= Pessimistic.";
  }
  return null;
}
