import type { Edge, Node } from "@xyflow/react";
import type {
  LayoutEdgeInput,
  LayoutNodeInput,
  LayoutWorkerRequest,
  LayoutWorkerResponse,
} from "../workers/graphLayout.worker";

let sharedWorker: Worker | null = null;
let seqId = 0;

function fallbackLayeredLayout(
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
      let maxP = -1;
      for (const p of preds.get(n.id) ?? []) {
        maxP = Math.max(maxP, level.get(p) ?? 0);
      }
      const nxt = maxP + 1;
      if ((level.get(n.id) ?? 0) !== nxt) {
        level.set(n.id, nxt);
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
      positions[n.id] =
        direction === "RIGHT"
          ? { x: layerIdx * 340, y: rowIdx * 165 }
          : { x: rowIdx * 300, y: layerIdx * 185 };
    });
  }
  return positions;
}

export async function layoutGraphWithWorker(
  nodes: Node[],
  edges: Edge[],
  direction: "RIGHT" | "DOWN"
): Promise<Record<string, { x: number; y: number }>> {
  const nodeInputs: LayoutNodeInput[] = nodes.map((n) => ({
    id: n.id,
    width: typeof n.width === "number" ? n.width : 228,
    height: typeof n.height === "number" ? n.height : 98,
  }));
  const edgeInputs: LayoutEdgeInput[] = edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
  }));

  if (typeof Worker === "undefined") {
    return fallbackLayeredLayout(direction, nodeInputs, edgeInputs);
  }

  return new Promise((resolve) => {
    try {
      if (!sharedWorker) {
        sharedWorker = new Worker(
          new URL("../workers/graphLayout.worker.ts", import.meta.url),
          { type: "module" }
        );
      }
      const reqId = ++seqId;
      const timer = window.setTimeout(() => {
        resolve(fallbackLayeredLayout(direction, nodeInputs, edgeInputs));
      }, 6000);

      const handleMsg = (ev: MessageEvent<LayoutWorkerResponse>) => {
        if (ev.data.requestId !== reqId) return;
        window.clearTimeout(timer);
        sharedWorker?.removeEventListener("message", handleMsg);
        sharedWorker?.removeEventListener("error", handleErr);
        resolve(ev.data.positions);
      };

      const handleErr = () => {
        window.clearTimeout(timer);
        sharedWorker?.removeEventListener("message", handleMsg);
        sharedWorker?.removeEventListener("error", handleErr);
        sharedWorker?.terminate();
        sharedWorker = null;
        resolve(fallbackLayeredLayout(direction, nodeInputs, edgeInputs));
      };

      sharedWorker.addEventListener("message", handleMsg);
      sharedWorker.addEventListener("error", handleErr);
      const payload: LayoutWorkerRequest = {
        requestId: reqId,
        direction,
        nodes: nodeInputs,
        edges: edgeInputs,
      };
      sharedWorker.postMessage(payload);
    } catch {
      resolve(fallbackLayeredLayout(direction, nodeInputs, edgeInputs));
    }
  });
}

export function releaseGraphLayoutWorker(): void {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
}
