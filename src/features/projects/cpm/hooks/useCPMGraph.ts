import { useCallback, useEffect, useState } from "react";
import type { Edge, Node } from "@xyflow/react";
import {
  getGraphLayout,
  resetGraphLayout,
  saveGraphLayout,
  type CPMProjectResult,
  type GraphNodePosition,
  type GraphNodePositionInput,
} from "../../../../lib/desktop-api/cpm";
import { layoutGraphWithWorker, releaseGraphLayoutWorker } from "../utils/graphLayout";
import {
  buildReactFlowGraph,
  type NetworkFilterOptions,
  type NetworkVisualState,
} from "../utils/graphTransform";

export type GraphUndoAction =
  | {
      kind: "positions";
      before: GraphNodePositionInput[];
      after: GraphNodePositionInput[];
    }
  | {
      kind: "dependency_added";
      dependencyId: string;
    };

export function useCPMGraph(
  projectId: string,
  schedule: CPMProjectResult | null,
  filters: NetworkFilterOptions,
  visual: NetworkVisualState
) {
  const [savedPositions, setSavedPositions] = useState<GraphNodePosition[]>([]);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [layouting, setLayouting] = useState(false);
  const [layoutTick, setLayoutTick] = useState(0);
  const [truncatedLargeGraph, setTruncatedLargeGraph] = useState(false);
  const [visibleTaskCount, setVisibleTaskCount] = useState(0);
  const [undoStack, setUndoStack] = useState<GraphUndoAction[]>([]);
  const [redoStack, setRedoStack] = useState<GraphUndoAction[]>([]);

  const loadPositions = useCallback(async () => {
    try {
      const list = await getGraphLayout(projectId);
      setSavedPositions(list);
    } catch {
      setSavedPositions([]);
    }
  }, [projectId]);

  useEffect(() => {
    void loadPositions();
    return () => {
      releaseGraphLayoutWorker();
    };
  }, [loadPositions]);

  // Structural & layout pass: only invoke ELK when positions are missing or direction/filter changes
  useEffect(() => {
    if (!schedule) {
      setNodes([]);
      setEdges([]);
      return;
    }

    let cancelled = false;
    const built = buildReactFlowGraph(schedule, savedPositions, filters, visual);
    setTruncatedLargeGraph(built.truncatedLargeGraph);
    setVisibleTaskCount(built.visibleTaskCount);

    const savedSet = new Set(savedPositions.map((p) => p.task_id));
    const missingSaved = built.nodes.some((n) => !savedSet.has(n.id));

    if (!missingSaved) {
      setNodes(built.nodes);
      setEdges(built.edges);
      return;
    }

    setLayouting(true);
    void layoutGraphWithWorker(built.nodes, built.edges, filters.direction).then((coords) => {
      if (cancelled) return;
      const merged = built.nodes.map((n) => {
        if (savedSet.has(n.id)) return n;
        const c = coords[n.id];
        return c ? { ...n, position: c } : n;
      });
      setNodes(merged);
      setEdges(built.edges);
      setLayouting(false);
      setLayoutTick((t) => t + 1);
    });

    return () => {
      cancelled = true;
    };
    // Intentionally keep layout computation independent of transient click/playback visual highlights below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule, savedPositions, filters]);

  // Lightweight visual styling refresh on click / playback / zoom threshold without touching coordinates
  useEffect(() => {
    if (!schedule) return;
    const styled = buildReactFlowGraph(schedule, savedPositions, filters, visual);
    const dataById = new Map(styled.nodes.map((n) => [n.id, n]));
    setNodes((prev) =>
      prev.map((n) => {
        const next = dataById.get(n.id);
        return next
          ? {
              ...n,
              selected: next.selected,
              data: next.data,
            }
          : n;
      })
    );
    setEdges(styled.edges);
  }, [schedule, savedPositions, filters, visual]);

  const runAutoLayout = useCallback(
    async (persist = true) => {
      if (!schedule) return;
      setLayouting(true);
      const built = buildReactFlowGraph(schedule, [], filters, visual);
      const coords = await layoutGraphWithWorker(built.nodes, built.edges, filters.direction);
      const nextNodes = built.nodes.map((n) => ({
        ...n,
        position: coords[n.id] ?? n.position,
      }));
      setNodes(nextNodes);
      setEdges(built.edges);
      setLayouting(false);
      setLayoutTick((t) => t + 1);

      if (persist) {
        const inputs: GraphNodePositionInput[] = nextNodes.map((n) => ({
          task_id: n.id,
          position_x: n.position.x,
          position_y: n.position.y,
          node_width: typeof n.width === "number" ? n.width : null,
          node_height: typeof n.height === "number" ? n.height : null,
        }));
        await saveGraphLayout({ project_id: projectId, nodes: inputs }).catch(() => {});
        await loadPositions();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [schedule, filters, projectId, loadPositions]
  );

  const persistMovedNode = useCallback(
    async (taskId: string, prevPos: { x: number; y: number }, nextPos: { x: number; y: number }) => {
      const beforeItem: GraphNodePositionInput = {
        task_id: taskId,
        position_x: prevPos.x,
        position_y: prevPos.y,
      };
      const afterItem: GraphNodePositionInput = {
        task_id: taskId,
        position_x: nextPos.x,
        position_y: nextPos.y,
      };
      setUndoStack((prev) => [
        ...prev.slice(-29),
        { kind: "positions", before: [beforeItem], after: [afterItem] },
      ]);
      setRedoStack([]);
      await saveGraphLayout({ project_id: projectId, nodes: [afterItem] }).catch(() => {});
      await loadPositions();
    },
    [projectId, loadPositions]
  );

  const resetLayout = useCallback(async () => {
    await resetGraphLayout(projectId).catch(() => {});
    setSavedPositions([]);
    await runAutoLayout(false);
  }, [projectId, runAutoLayout]);

  const undo = useCallback(async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last || last.kind !== "positions") return;
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, last]);
    await saveGraphLayout({ project_id: projectId, nodes: last.before }).catch(() => {});
    await loadPositions();
  }, [undoStack, projectId, loadPositions]);

  const redo = useCallback(async () => {
    const last = redoStack[redoStack.length - 1];
    if (!last || last.kind !== "positions") return;
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev, last]);
    await saveGraphLayout({ project_id: projectId, nodes: last.after }).catch(() => {});
    await loadPositions();
  }, [redoStack, projectId, loadPositions]);

  return {
    nodes,
    setNodes,
    edges,
    layouting,
    layoutTick,
    truncatedLargeGraph,
    visibleTaskCount,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    runAutoLayout,
    persistMovedNode,
    resetLayout,
    undo,
    redo,
  };
}
