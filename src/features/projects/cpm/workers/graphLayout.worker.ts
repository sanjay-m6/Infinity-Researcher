import type { Edge, Node } from "@xyflow/react";

export interface LayoutNodeInput {
  id: string;
  width: number;
  height: number;
}

export interface LayoutEdgeInput {
  id: string;
  source: string;
  target: string;
}

export interface LayoutWorkerRequest {
  requestId: number;
  direction: "RIGHT" | "DOWN";
  nodes: LayoutNodeInput[];
  edges: LayoutEdgeInput[];
}

export interface LayoutWorkerResponse {
  requestId: number;
  positions: Record<string, { x: number; y: number }>;
  error?: string;
}

import type { ELK } from "elkjs";

let elkInstance: ELK | null = null;

async function getElk(): Promise<ELK> {
  if (!elkInstance) {
    const mod = await import("elkjs/lib/elk.bundled.js");
    const maybeWrapped = mod as unknown as { default?: new () => ELK };
    const ElkCtor = maybeWrapped.default ?? (mod as unknown as new () => ELK);
    elkInstance = new ElkCtor();
  }
  return elkInstance;
}

self.onmessage = async (event: MessageEvent<LayoutWorkerRequest>) => {
  const { requestId, direction, nodes, edges } = event.data;
  try {
    const elk = await getElk();
    const layouted = await elk.layout({
      id: "cpm_root",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": direction,
        "elk.aspectRatio": "1.85",
        "elk.spacing.nodeNode": direction === "RIGHT" ? "36" : "44",
        "elk.layered.spacing.nodeNodeBetweenLayers": direction === "RIGHT" ? "58" : "56",
        "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      },
      children: nodes.map((n) => ({
        id: n.id,
        width: n.width,
        height: n.height,
      })),
      edges: edges.map((e) => ({
        id: e.id,
        sources: [e.source],
        targets: [e.target],
      })),
    });

    const positions: Record<string, { x: number; y: number }> = {};
    for (const child of layouted.children ?? []) {
      positions[child.id] = {
        x: Math.round(child.x ?? 0),
        y: Math.round(child.y ?? 0),
      };
    }

    const msg: LayoutWorkerResponse = { requestId, positions };
    self.postMessage(msg);
  } catch (err) {
    const msg: LayoutWorkerResponse = {
      requestId,
      positions: computeDeterministicFallbackLayout(direction, nodes, edges),
      error: err instanceof Error ? err.message : "ELK layout failed",
    };
    self.postMessage(msg);
  }
};

export function computeDeterministicFallbackLayout(
  direction: "RIGHT" | "DOWN",
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[]
): Record<string, { x: number; y: number }> {
  const preds = new Map<string, string[]>();
  for (const e of edges) {
    const list = preds.get(e.target) ?? [];
    list.push(e.source);
    preds.set(e.target, list);
  }

  const level = new Map<string, number>();
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let changed = false;
    for (const n of nodes) {
      let maxPred = -1;
      for (const p of preds.get(n.id) ?? []) {
        maxPred = Math.max(maxPred, level.get(p) ?? 0);
      }
      const next = maxPred + 1;
      if ((level.get(n.id) ?? 0) !== next) {
        level.set(n.id, next);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const layers = new Map<number, LayoutNodeInput[]>();
  for (const n of nodes) {
    const l = level.get(n.id) ?? 0;
    const arr = layers.get(l) ?? [];
    arr.push(n);
    layers.set(l, arr);
  }

  const positions: Record<string, { x: number; y: number }> = {};
  for (const [layerIdx, layerNodes] of layers.entries()) {
    layerNodes.forEach((n, rowIdx) => {
      if (direction === "RIGHT") {
        positions[n.id] = { x: layerIdx * 280, y: rowIdx * 136 };
      } else {
        positions[n.id] = { x: rowIdx * 260, y: layerIdx * 150 };
      }
    });
  }
  return positions;
}

// Re-export type hint cleanly for consumers
export type { Node, Edge };
