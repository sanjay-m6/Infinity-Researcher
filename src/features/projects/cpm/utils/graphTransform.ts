import { MarkerType, type Edge, type Node } from "@xyflow/react";
import type {
  CPMEdgeResult,
  CPMProjectResult,
  CPMTaskResult,
  GraphNodePosition,
} from "../../../../lib/desktop-api/cpm";
import { formatEdgeLabel } from "./scheduleFormat";

export interface NetworkFilterOptions {
  search: string;
  phase: string;
  status: string;
  milestoneId: string;
  hideCompleted: boolean;
  onlyCritical: boolean;
  focusCriticalPathId: string | null;
  focusChainTaskId: string | null;
  compactMode: boolean;
  reducedMotion: boolean;
  direction: "RIGHT" | "DOWN";
}

export interface NetworkVisualState {
  selectedTaskId?: string | null;
  zoomDetail?: boolean;
  playbackNodeIds?: Set<string> | null;
  playbackEdgeIds?: Set<string> | null;
}

export const VIRTUAL_START_ID = "__cpm_start__";
export const VIRTUAL_FINISH_ID = "__cpm_finish__";

export function collectDependencyChain(
  tasks: CPMTaskResult[],
  rootTaskId: string
): Set<string> {
  const byId = new Map(tasks.map((t) => [t.task_id, t]));
  const result = new Set<string>([rootTaskId]);

  const stackPred = [rootTaskId];
  while (stackPred.length > 0) {
    const id = stackPred.pop()!;
    const t = byId.get(id);
    if (!t) continue;
    for (const p of t.predecessor_ids) {
      if (!result.has(p)) {
        result.add(p);
        stackPred.push(p);
      }
    }
  }

  const stackSucc = [rootTaskId];
  while (stackSucc.length > 0) {
    const id = stackSucc.pop()!;
    const t = byId.get(id);
    if (!t) continue;
    for (const s of t.successor_ids) {
      if (!result.has(s)) {
        result.add(s);
        stackSucc.push(s);
      }
    }
  }

  return result;
}

/**
 * Collects all downstream successor tasks and connecting edges starting from `rootTaskId`
 * for interactive impact visualization when selecting an activity.
 */
export function collectDownstreamImpact(
  edges: CPMEdgeResult[],
  rootTaskId: string
): { taskIds: Set<string>; edgeIds: Set<string> } {
  const outByTask = new Map<string, CPMEdgeResult[]>();
  for (const e of edges) {
    const list = outByTask.get(e.from_task_id) ?? [];
    list.push(e);
    outByTask.set(e.from_task_id, list);
  }

  const taskIds = new Set<string>();
  const edgeIds = new Set<string>();
  const stack = [rootTaskId];
  const visited = new Set<string>([rootTaskId]);

  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const edge of outByTask.get(cur) ?? []) {
      edgeIds.add(edge.id);
      if (!visited.has(edge.to_task_id)) {
        visited.add(edge.to_task_id);
        taskIds.add(edge.to_task_id);
        stack.push(edge.to_task_id);
      }
    }
  }

  return { taskIds, edgeIds };
}

export function buildReactFlowGraph(
  schedule: CPMProjectResult,
  savedPositions: GraphNodePosition[],
  filters: NetworkFilterOptions,
  visual: NetworkVisualState = {}
): {
  nodes: Node[];
  edges: Edge[];
  truncatedLargeGraph: boolean;
  visibleTaskCount: number;
} {
  const posMap = new Map(savedPositions.map((p) => [p.task_id, p]));
  const q = filters.search.trim().toLowerCase();

  let criticalPathTaskIds: Set<string> | null = null;
  let criticalPathEdgeIds: Set<string> | null = null;
  if (filters.focusCriticalPathId) {
    const found = schedule.critical_paths.find((p) => p.id === filters.focusCriticalPathId);
    if (found) {
      criticalPathTaskIds = new Set(found.task_ids);
      criticalPathEdgeIds = new Set(found.dependency_ids);
    }
  }

  const chainTaskIds = filters.focusChainTaskId
    ? collectDependencyChain(schedule.tasks, filters.focusChainTaskId)
    : null;

  const impact =
    visual.selectedTaskId && !filters.onlyCritical
      ? collectDownstreamImpact(schedule.edges, visual.selectedTaskId)
      : { taskIds: new Set<string>(), edgeIds: new Set<string>() };

  let filteredTasks = schedule.tasks.filter((t) => {
    if (filters.hideCompleted && t.is_completed) return false;
    if (filters.onlyCritical && !t.is_critical) return false;
    if (filters.phase !== "all" && t.phase !== filters.phase) return false;
    if (filters.status !== "all" && t.status !== filters.status) return false;
    if (filters.milestoneId !== "all" && t.milestone_id !== filters.milestoneId) return false;
    if (chainTaskIds && !chainTaskIds.has(t.task_id)) return false;
    if (q) {
      const hay = `${t.activity_code} ${t.title} ${t.phase}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // For massive projects (> 350 nodes), focus subgraph cleanly to keep desktop UI fluid
  let truncatedLargeGraph = false;
  if (filteredTasks.length > 350 && !filters.focusChainTaskId && !filters.onlyCritical) {
    truncatedLargeGraph = true;
    filteredTasks = filteredTasks
      .filter((t) => t.is_critical || t.is_near_critical || !t.is_completed)
      .slice(0, 350);
  }

  const visibleIds = new Set(filteredTasks.map((t) => t.task_id));
  const useCompact = filters.compactMode || filteredTasks.length > 60;
  const nodeWidth = useCompact ? 180 : 228;
  const nodeHeight = useCompact ? 76 : 98;

  const nodes: Node[] = [];
  const startPos = posMap.get(VIRTUAL_START_ID);
  const finishPos = posMap.get(VIRTUAL_FINISH_ID);

  nodes.push({
    id: VIRTUAL_START_ID,
    type: "cpmStart",
    position: startPos ? { x: startPos.position_x, y: startPos.position_y } : { x: 0, y: 0 },
    data: {
      startDate: schedule.project_start_date,
      direction: filters.direction,
      playbackActive: Boolean(visual.playbackNodeIds?.has(VIRTUAL_START_ID)),
    },
    width: 106,
    height: 54,
  });

  for (const task of filteredTasks) {
    const saved = posMap.get(task.task_id);
    const dimmedByPath =
      criticalPathTaskIds !== null && !criticalPathTaskIds.has(task.task_id);
    const dimmedByPlayback =
      Boolean(visual.playbackNodeIds) && !visual.playbackNodeIds!.has(task.task_id);
    nodes.push({
      id: task.task_id,
      type: useCompact ? "cpmCompact" : "cpmTask",
      selected: visual.selectedTaskId === task.task_id,
      position: saved ? { x: saved.position_x, y: saved.position_y } : { x: 0, y: 0 },
      data: {
        task,
        workingMinutesPerDay: schedule.settings.working_minutes_per_day,
        dimmed: dimmedByPath || dimmedByPlayback,
        impacted: impact.taskIds.has(task.task_id),
        playbackActive: Boolean(visual.playbackNodeIds?.has(task.task_id)),
        zoomDetail: Boolean(visual.zoomDetail),
        direction: filters.direction,
      },
      width: saved?.node_width ?? nodeWidth,
      height: saved?.node_height ?? nodeHeight,
    });
  }

  nodes.push({
    id: VIRTUAL_FINISH_ID,
    type: "cpmFinish",
    position: finishPos ? { x: finishPos.position_x, y: finishPos.position_y } : { x: 0, y: 0 },
    data: {
      predictedFinish: schedule.predicted_finish,
      totalMinutes: schedule.project_duration_minutes,
      workingMinutesPerDay: schedule.settings.working_minutes_per_day,
      deadlineViolated: schedule.deadline_violated,
      direction: filters.direction,
      playbackActive: Boolean(visual.playbackNodeIds?.has(VIRTUAL_FINISH_ID)),
    },
    width: 112,
    height: 54,
  });

  const edges: Edge[] = [];
  const dayMins = schedule.settings.working_minutes_per_day;
  const allowEdgeAnimation = !filters.reducedMotion && filteredTasks.length <= 180;

  // Virtual Start -> Root visible tasks & Terminal visible tasks -> Virtual Finish
  for (const task of filteredTasks) {
    const hasVisiblePred = task.predecessor_ids.some((pid) => visibleIds.has(pid));
    if (!hasVisiblePred) {
      const edgeId = `v_start_${task.task_id}`;
      const isCrit =
        task.is_critical &&
        (criticalPathTaskIds === null || criticalPathTaskIds.has(task.task_id));
      const isPlayback = Boolean(visual.playbackEdgeIds?.has(edgeId));
      const dimmed =
        (criticalPathTaskIds !== null && !isCrit) ||
        (Boolean(visual.playbackEdgeIds) && !isPlayback);

      edges.push({
        id: edgeId,
        source: VIRTUAL_START_ID,
        target: task.task_id,
        type: "cpmEdge",
        selectable: false,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: isCrit || isPlayback ? "#EF4444" : "#64748B",
        },
        data: {
          isHighlighted: isCrit,
          isPlaybackActive: isPlayback,
          animatedFlow: allowEdgeAnimation,
          dimmed,
        },
      });
    }

    const hasVisibleSucc = task.successor_ids.some((sid) => visibleIds.has(sid));
    if (!hasVisibleSucc) {
      const edgeId = `v_finish_${task.task_id}`;
      const isCrit =
        task.is_critical &&
        task.earliest_finish === schedule.project_duration_minutes &&
        (criticalPathTaskIds === null || criticalPathTaskIds.has(task.task_id));
      const isPlayback = Boolean(visual.playbackEdgeIds?.has(edgeId));
      const dimmed =
        (criticalPathTaskIds !== null && !isCrit) ||
        (Boolean(visual.playbackEdgeIds) && !isPlayback);

      edges.push({
        id: edgeId,
        source: task.task_id,
        target: VIRTUAL_FINISH_ID,
        type: "cpmEdge",
        selectable: false,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: isCrit || isPlayback ? "#EF4444" : "#64748B",
        },
        data: {
          isHighlighted: isCrit,
          isPlaybackActive: isPlayback,
          animatedFlow: allowEdgeAnimation,
          dimmed,
        },
      });
    }
  }

  for (const edge of schedule.edges) {
    if (!visibleIds.has(edge.from_task_id) || !visibleIds.has(edge.to_task_id)) continue;
    const isHighlighted =
      criticalPathEdgeIds !== null ? criticalPathEdgeIds.has(edge.id) : edge.is_critical;
    const isImpacted = impact.edgeIds.has(edge.id);
    const isPlayback = Boolean(visual.playbackEdgeIds?.has(edge.id));
    const label =
      edge.dependency_type === "finish_to_start" && edge.lag_minutes === 0
        ? ""
        : formatEdgeLabel(edge.dependency_type, edge.lag_minutes, dayMins);

    const dimmed =
      (criticalPathEdgeIds !== null && !isHighlighted) ||
      (Boolean(visual.playbackEdgeIds) && !isPlayback);

    edges.push({
      id: edge.id,
      source: edge.from_task_id,
      target: edge.to_task_id,
      type: "cpmEdge",
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color:
          isHighlighted || isPlayback
            ? "#EF4444"
            : isImpacted
              ? "#3B82F6"
              : "#64748B",
      },
      data: {
        edge: edge as CPMEdgeResult,
        label,
        isHighlighted,
        isImpacted,
        isPlaybackActive: isPlayback,
        animatedFlow: allowEdgeAnimation,
        dimmed,
      },
    });
  }

  return {
    nodes,
    edges,
    truncatedLargeGraph,
    visibleTaskCount: filteredTasks.length,
  };
}
