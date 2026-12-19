import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeTypes,
  type Node,
  type NodeTypes,
  type OnNodeDrag,
  type OnNodesChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Edit3, Sliders } from "lucide-react";
import type {
  AddDependencyInput,
  CPMEdgeResult,
  CPMProjectResult,
  CPMTaskResult,
  UpdateTaskScheduleInput,
} from "../../../lib/desktop-api/cpm";
import type { ProjectMilestone } from "../../../lib/desktop-api/types";
import { useCPMGraph } from "./hooks/useCPMGraph";
import {
  collectDownstreamImpact,
  type NetworkFilterOptions,
  type NetworkVisualState,
  VIRTUAL_FINISH_ID,
  VIRTUAL_START_ID,
} from "./utils/graphTransform";
import { formatDuration } from "./utils/durationFormat";
import { classifyTaskVisual } from "./utils/scheduleFormat";
import { detectProposedCycle } from "./utils/scheduleValidation";
import { CPMCompactNode } from "./components/CPMCompactNode";
import { CPMDependencyEdge } from "./components/CPMDependencyEdge";
import { CPMDependencyEditor } from "./components/CPMDependencyEditor";
import { CPMFinishNode } from "./components/CPMFinishNode";
import { CPMGraphToolbar } from "./components/CPMGraphToolbar";
import { CPMLegend } from "./components/CPMLegend";
import { CPMStartNode } from "./components/CPMStartNode";
import { CPMTaskNode } from "./components/CPMTaskNode";

interface CPMNetworkProps {
  schedule: CPMProjectResult;
  milestones: ProjectMilestone[];
  reducedMotion: boolean;
  onSelectTask: (taskId: string) => void;
  onEditTask: (task: CPMTaskResult) => void;
  onCreateWithPredecessor: (predId: string) => void;
  onCreateParallelTask: (task: CPMTaskResult) => void;
  onDuplicateTask: (task: CPMTaskResult) => void;
  onMarkComplete: (task: CPMTaskResult) => void;
  onSimulateDelay: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onAddDependency: (input: AddDependencyInput) => Promise<boolean>;
  onUpdateDependency: (input: {
    id: string;
    dependency_type: CPMEdgeResult["dependency_type"];
    lag_minutes: number;
    description?: string | null;
  }) => Promise<boolean>;
  onRemoveDependency: (depId: string) => Promise<boolean>;
  onUpdateTask: (input: UpdateTaskScheduleInput) => Promise<boolean>;
  onOpenPapersTab: () => void;
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void;
}

const NODE_TYPES: NodeTypes = {
  cpmTask: CPMTaskNode,
  cpmCompact: CPMCompactNode,
  cpmStart: CPMStartNode,
  cpmFinish: CPMFinishNode,
};

const EDGE_TYPES: EdgeTypes = {
  cpmEdge: CPMDependencyEdge,
};

const CPMNetworkInner: React.FC<CPMNetworkProps> = ({
  schedule,
  milestones,
  reducedMotion,
  onSelectTask,
  onEditTask,
  onCreateWithPredecessor,
  onCreateParallelTask,
  onDuplicateTask,
  onMarkComplete,
  onSimulateDelay,
  onDeleteTask,
  onAddDependency,
  onUpdateDependency,
  onRemoveDependency,
  onUpdateTask,
  onOpenPapersTab,
  onToast,
}) => {
  const { fitView, zoomIn, zoomOut, getZoom, setViewport } = useReactFlow();
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const vpStorageKey = `cpm_network_prefs_${schedule.project_id}`;

  const [filters, setFilters] = useState<NetworkFilterOptions>(() => {
    try {
      const raw = localStorage.getItem(vpStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<NetworkFilterOptions>;
        return {
          search: "",
          phase: "all",
          status: "all",
          milestoneId: "all",
          hideCompleted: false,
          onlyCritical: false,
          focusCriticalPathId: null,
          focusChainTaskId: null,
          compactMode: Boolean(parsed.compactMode),
          reducedMotion,
          direction: parsed.direction === "DOWN" ? "DOWN" : "RIGHT",
        };
      }
    } catch {
      // Ignore storage error
    }
    return {
      search: "",
      phase: "all",
      status: "all",
      milestoneId: "all",
      hideCompleted: false,
      onlyCritical: false,
      focusCriticalPathId: null,
      focusChainTaskId: null,
      compactMode: false,
      reducedMotion,
      direction: "RIGHT",
    };
  });

  const [locked, setLocked] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(85);
  const [inspectedTaskId, setInspectedTaskId] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<CPMEdgeResult | null>(null);
  const [dragOrigin, setDragOrigin] = useState<Record<string, { x: number; y: number }>>({});
  const [cycleAlert, setCycleAlert] = useState<{
    message: string;
    cycleIds: string[];
  } | null>(null);
  const [playbackStep, setPlaybackStep] = useState<number | null>(null);
  const restoredViewportRef = useRef(false);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    task: CPMTaskResult;
  } | null>(null);

  useEffect(() => {
    setFilters((prev) => ({ ...prev, reducedMotion }));
  }, [reducedMotion]);

  // Persist user's direction & compact mode preferences per project
  useEffect(() => {
    try {
      const prev = JSON.parse(localStorage.getItem(vpStorageKey) ?? "{}") as Record<
        string,
        unknown
      >;
      localStorage.setItem(
        vpStorageKey,
        JSON.stringify({
          ...prev,
          compactMode: filters.compactMode,
          direction: filters.direction,
        })
      );
    } catch {
      // Ignore storage error
    }
  }, [vpStorageKey, filters.compactMode, filters.direction]);

  // Build ordered Critical Path step-by-step sequence for animated playback (Start -> A -> ... -> Finish)
  const primaryCp = schedule.critical_paths[0] ?? null;
  const playbackSequence = useMemo(() => {
    if (!primaryCp || primaryCp.task_ids.length === 0) return [];
    const steps: Array<{ nodeId: string; edgeId?: string }> = [{ nodeId: VIRTUAL_START_ID }];
    primaryCp.task_ids.forEach((tid, idx) => {
      const edgeId =
        idx === 0
          ? `v_start_${tid}`
          : schedule.edges.find(
              (e) => e.from_task_id === primaryCp.task_ids[idx - 1] && e.to_task_id === tid
            )?.id;
      steps.push({ nodeId: tid, edgeId });
    });
    const lastId = primaryCp.task_ids[primaryCp.task_ids.length - 1];
    steps.push({ nodeId: VIRTUAL_FINISH_ID, edgeId: `v_finish_${lastId}` });
    return steps;
  }, [primaryCp, schedule.edges]);

  useEffect(() => {
    if (playbackStep === null) return;
    if (playbackStep >= playbackSequence.length) {
      const endTimer = window.setTimeout(() => setPlaybackStep(null), 1100);
      return () => window.clearTimeout(endTimer);
    }
    const timer = window.setTimeout(() => {
      setPlaybackStep((s) => (s === null ? null : s + 1));
    }, 620);
    return () => window.clearTimeout(timer);
  }, [playbackStep, playbackSequence.length]);

  const playbackVisual = useMemo(() => {
    if (playbackStep === null || playbackSequence.length === 0) {
      return { nodeIds: null, edgeIds: null };
    }
    const activeSlice = playbackSequence.slice(0, playbackStep + 1);
    return {
      nodeIds: new Set(activeSlice.map((s) => s.nodeId)),
      edgeIds: new Set(activeSlice.map((s) => s.edgeId).filter((x): x is string => Boolean(x))),
    };
  }, [playbackStep, playbackSequence]);

  const activeInspectedTask = useMemo(() => {
    if (inspectedTaskId) {
      const found = schedule.tasks.find((t) => t.task_id === inspectedTaskId);
      if (found) return found;
    }
    return schedule.tasks.find((t) => t.is_critical) ?? schedule.tasks[0] ?? null;
  }, [inspectedTaskId, schedule.tasks]);

  const visualState = useMemo<NetworkVisualState>(
    () => ({
      selectedTaskId: inspectedTaskId,
      zoomDetail: zoomPercent >= 105,
      playbackNodeIds: playbackVisual.nodeIds,
      playbackEdgeIds: playbackVisual.edgeIds,
    }),
    [inspectedTaskId, zoomPercent, playbackVisual]
  );

  const {
    nodes,
    setNodes,
    edges,
    layouting,
    layoutTick,
    truncatedLargeGraph,
    visibleTaskCount,
    canUndo,
    canRedo,
    runAutoLayout,
    persistMovedNode,
    resetLayout,
    undo,
    redo,
  } = useCPMGraph(schedule.project_id, schedule, filters, visualState);

  const taskMap = useMemo(
    () => new Map(schedule.tasks.map((t) => [t.task_id, t])),
    [schedule.tasks]
  );

  // Restore saved viewport once, or adaptively fit canvas whenever ELK finishes laying out
  useEffect(() => {
    if (nodes.length === 0 || layouting) return;
    if (!restoredViewportRef.current) {
      restoredViewportRef.current = true;
      try {
        const raw = localStorage.getItem(vpStorageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as { vp?: { x: number; y: number; zoom: number } };
          if (parsed.vp && typeof parsed.vp.zoom === "number" && parsed.vp.zoom > 0.35) {
            void setViewport(parsed.vp, { duration: 0 });
            setZoomPercent(parsed.vp.zoom * 100);
            return;
          }
        }
      } catch {
        // Fallback to fitView
      }
    }
    const t = window.setTimeout(() => {
      void fitView({ padding: 0.08, maxZoom: 1.15, duration: 240 });
    }, 30);
    return () => window.clearTimeout(t);
    // Run fit after ELK completion (`layoutTick`) or Focus mode resize
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutTick, focusMode]);

  // Highlight any cycle tasks flagged by real-time failed edge connection
  const displayNodes = useMemo(() => {
    if (!cycleAlert) return nodes;
    const cycSet = new Set(cycleAlert.cycleIds);
    return nodes.map((n) =>
      cycSet.has(n.id) ? { ...n, className: "ring-4 ring-red-500 rounded-2xl" } : n
    );
  }, [nodes, cycleAlert]);

  const onNodesChange: OnNodesChange = useCallback(
    (changes) => {
      setNodes((nds) => changes.applyTo(nds));
    },
    [setNodes]
  );

  const handleNodeDragStart: OnNodeDrag = useCallback((_, node: Node) => {
    setDragOrigin((prev) => ({
      ...prev,
      [node.id]: { x: node.position.x, y: node.position.y },
    }));
  }, []);

  const handleNodeDragStop: OnNodeDrag = useCallback(
    (_, node: Node) => {
      const origin = dragOrigin[node.id] ?? node.position;
      if (origin.x !== node.position.x || origin.y !== node.position.y) {
        void persistMovedNode(node.id, origin, node.position);
      }
    },
    [dragOrigin, persistMovedNode]
  );

  const handleConnect = useCallback(
    async (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      if (
        conn.source === VIRTUAL_START_ID ||
        conn.source === VIRTUAL_FINISH_ID ||
        conn.target === VIRTUAL_START_ID ||
        conn.target === VIRTUAL_FINISH_ID
      ) {
        return;
      }

      const pre = detectProposedCycle(schedule.tasks, conn.target, conn.source);
      if (pre.hasCycle) {
        setCycleAlert({
          message: `Cannot create dependency. ${pre.cycleLabels.join(" -> ")} creates a circular dependency.`,
          cycleIds: pre.cycleIds,
        });
        onToast?.("Rejected circular dependency.", "error");
        return;
      }
      setCycleAlert(null);

      await onAddDependency({
        task_id: conn.target,
        depends_on_task_id: conn.source,
        dependency_type: "finish_to_start",
        lag_minutes: 0,
      });
    },
    [schedule.tasks, onAddDependency, onToast]
  );

  // Keyboard shortcuts scoped while Network tab is mounted
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !inInput) {
        e.preventDefault();
        if (e.shiftKey) void redo();
        else void undo();
      } else if (e.key.toLowerCase() === "f" && !inInput && !e.ctrlKey) {
        void fitView({ duration: 220, maxZoom: 1.15, padding: 0.08 });
      } else if (e.key === "Escape") {
        setContextMenu(null);
        setCycleAlert(null);
        setPlaybackStep(null);
        if (focusMode) setFocusMode(false);
      } else if (e.key === "Delete" && selectedEdge && !inInput) {
        void onRemoveDependency(selectedEdge.id).then((ok) => {
          if (ok) setSelectedEdge(null);
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, fitView, selectedEdge, onRemoveDependency, focusMode]);

  const buildStandaloneDiagramSvg = useCallback((): string => {
    const boxW = 228;
    const boxH = 98;
    const realNodes = displayNodes.filter(
      (n) => n.id !== VIRTUAL_START_ID && n.id !== VIRTUAL_FINISH_ID
    );
    const minX = Math.min(0, ...displayNodes.map((n) => n.position.x)) - 40;
    const minY = Math.min(0, ...displayNodes.map((n) => n.position.y)) - 40;
    const maxX = Math.max(800, ...displayNodes.map((n) => n.position.x + boxW)) + 60;
    const maxY = Math.max(480, ...displayNodes.map((n) => n.position.y + boxH)) + 60;

    const escape = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const posById = new Map(displayNodes.map((n) => [n.id, n.position]));

    const edgesSvg = schedule.edges
      .map((e) => {
        const sp = posById.get(e.from_task_id);
        const tp = posById.get(e.to_task_id);
        if (!sp || !tp) return "";
        const x1 = sp.x + boxW;
        const y1 = sp.y + boxH / 2;
        const x2 = tp.x;
        const y2 = tp.y + boxH / 2;
        return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${
          e.is_critical ? "#EF4444" : "#64748B"
        }" stroke-width="${e.is_critical ? 2.2 : 1.4}" />`;
      })
      .join("");

    const nodesSvg = realNodes
      .map((n) => {
        const t = taskMap.get(n.id);
        if (!t) return "";
        const stroke = t.is_completed
          ? "#22C55E"
          : t.is_critical
            ? "#EF4444"
            : t.is_near_critical
              ? "#F59E0B"
              : "#3B82F6";
        return `<g transform="translate(${n.position.x},${n.position.y})">
          <rect width="${boxW}" height="${boxH}" rx="12" fill="#ffffff" stroke="${stroke}" stroke-width="${
            t.is_critical ? 2 : 1.5
          }" />
          <text x="12" y="22" font-family="sans-serif" font-size="11" fill="#475569">${escape(
            `${t.activity_code} • ${Math.round(t.effective_duration_minutes / 60)}h`
          )}</text>
          <text x="12" y="52" font-family="sans-serif" font-size="13" font-weight="bold" fill="#0f172a">${escape(
            t.title.slice(0, 26)
          )}</text>
          <text x="12" y="82" font-family="sans-serif" font-size="11" fill="${stroke}">Float: ${Math.round(
            t.total_float / 60
          )}h • ES ${Math.round(t.earliest_start / 60)}h</text>
        </g>`;
      })
      .join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${
      maxX - minX
    } ${maxY - minY}" width="${maxX - minX}" height="${
      maxY - minY
    }"><rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${
      maxY - minY
    }" fill="#f8fafc"/>${edgesSvg}${nodesSvg}</svg>`;
  }, [displayNodes, schedule.edges, taskMap]);

  const handleExportSvg = () => {
    const svg = buildStandaloneDiagramSvg();
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${schedule.project_title.replace(/[^a-z0-9]+/gi, "-")}-cpm-network.svg`;
    a.click();
    URL.revokeObjectURL(url);
    onToast?.("Network diagram exported as SVG.", "success");
  };

  const handleExportPng = () => {
    const svg = buildStandaloneDiagramSvg();
    const img = new Image();
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.min(4096, img.width * 2);
      canvas.height = Math.min(4096, img.height * 2);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(canvas.width / img.width, canvas.height / img.height);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = pngUrl;
        a.download = `${schedule.project_title.replace(/[^a-z0-9]+/gi, "-")}-cpm-network.png`;
        a.click();
        onToast?.("Network diagram exported as PNG.", "success");
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const dayMins = schedule.settings.working_minutes_per_day;
  const downstreamCount = activeInspectedTask
    ? collectDownstreamImpact(schedule.edges, activeInspectedTask.task_id).taskIds.size
    : 0;
  const inspectorTone = activeInspectedTask ? classifyTaskVisual(activeInspectedTask) : "normal";

  return (
    <div
      className={`space-y-2.5 ${
        focusMode ? "fixed inset-0 z-50 bg-background p-4 flex flex-col overflow-hidden" : ""
      }`}
      ref={canvasWrapRef}
    >
      <CPMGraphToolbar
        filters={filters}
        onChangeFilters={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
        milestones={milestones}
        zoomPercent={zoomPercent}
        locked={locked}
        snapToGrid={snapToGrid}
        focusMode={focusMode}
        isPlayingPath={playbackStep !== null}
        canUndo={canUndo}
        canRedo={canRedo}
        layouting={layouting}
        onZoomIn={() => {
          void zoomIn({ duration: 150 });
          setZoomPercent(getZoom() * 100);
        }}
        onZoomOut={() => {
          void zoomOut({ duration: 150 });
          setZoomPercent(getZoom() * 100);
        }}
        onFitView={() => void fitView({ duration: 220, maxZoom: 1.15, padding: 0.08 })}
        onToggleLock={() => setLocked((v) => !v)}
        onToggleSnap={() => setSnapToGrid((v) => !v)}
        onToggleFocusMode={() => setFocusMode((v) => !v)}
        onTogglePlayback={() =>
          setPlaybackStep((prev) => (prev === null ? 0 : null))
        }
        onAutoLayout={() => void runAutoLayout(true)}
        onResetLayout={() => void resetLayout()}
        onUndo={() => void undo()}
        onRedo={() => void redo()}
        onExportSvg={handleExportSvg}
        onExportPng={handleExportPng}
      />

      {cycleAlert && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-red-500/40 bg-red-500/12 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          <span className="font-medium">{cycleAlert.message}</span>
          <button
            type="button"
            onClick={() => setCycleAlert(null)}
            className="rounded px-2 py-0.5 border border-current/25 hover:bg-background/50"
          >
            Dismiss
          </button>
        </div>
      )}

      {truncatedLargeGraph && (
        <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs text-blue-700 dark:text-blue-300">
          Showing focused subgraph ({visibleTaskCount} of {schedule.tasks.length} activities). Use
          phase/milestone filters or chain focus for full clarity.
        </div>
      )}

      {/* Adaptive Canvas Container */}
      <div
        className={`relative w-full overflow-hidden rounded-xl border border-border bg-card/70 shadow-xs ${
          focusMode
            ? "flex-1 min-h-0"
            : "h-[calc(100vh-390px)] min-h-[430px] max-h-[680px]"
        }`}
      >
        <ReactFlow
          nodes={displayNodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          onNodeDragStart={handleNodeDragStart}
          onNodeDragStop={handleNodeDragStop}
          onNodeClick={(_, node) => {
            setContextMenu(null);
            if (node.id !== VIRTUAL_START_ID && node.id !== VIRTUAL_FINISH_ID) {
              setInspectedTaskId(node.id);
            }
          }}
          onNodeDoubleClick={(_, node) => {
            const t = taskMap.get(node.id);
            if (t) onEditTask(t);
          }}
          onNodeContextMenu={(e, node) => {
            e.preventDefault();
            const t = taskMap.get(node.id);
            if (t) {
              setContextMenu({ x: e.clientX, y: e.clientY, task: t });
            }
          }}
          onEdgeClick={(_, edge: Edge) => {
            const raw = (edge.data as { edge?: CPMEdgeResult } | undefined)?.edge;
            if (raw) setSelectedEdge(raw);
          }}
          onPaneClick={() => {
            setContextMenu(null);
            setInspectedTaskId(null);
          }}
          onConnect={handleConnect}
          onMoveEnd={(_, vp) => {
            setZoomPercent(vp.zoom * 100);
            try {
              const prev = JSON.parse(localStorage.getItem(vpStorageKey) ?? "{}") as Record<
                string,
                unknown
              >;
              localStorage.setItem(vpStorageKey, JSON.stringify({ ...prev, vp }));
            } catch {
              // Ignore storage error
            }
          }}
          nodesDraggable={!locked}
          nodesConnectable={!locked}
          snapToGrid={snapToGrid}
          snapGrid={[16, 16]}
          minZoom={0.25}
          maxZoom={2.2}
          fitView
          fitViewOptions={{ padding: 0.08, maxZoom: 1.15 }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
          <MiniMap
            pannable
            zoomable
            style={{ width: 136, height: 84 }}
            className="!rounded-xl !border !border-border !bg-card/90 !shadow-sm"
            nodeColor={(n) => {
              const t = taskMap.get(n.id);
              if (!t) return "#94A3B8";
              if (t.is_completed) return "#22C55E";
              if (t.is_critical) return "#EF4444";
              if (t.is_near_critical) return "#F59E0B";
              return "#3B82F6";
            }}
          />
        </ReactFlow>

        {contextMenu && (
          <div
            style={{
              position: "fixed",
              left: Math.min(contextMenu.x, window.innerWidth - 220),
              top: Math.min(contextMenu.y, window.innerHeight - 360),
            }}
            className="z-50 w-52 rounded-xl border border-border bg-card p-1 shadow-xl text-xs"
          >
            <div className="px-2.5 py-1 text-[10px] font-semibold text-muted-foreground border-b border-border mb-1 truncate">
              [{contextMenu.task.activity_code}] {contextMenu.task.title}
            </div>
            {(
              [
                ["Edit Activity", () => onEditTask(contextMenu.task)],
                ["Add Successor", () => onCreateWithPredecessor(contextMenu.task.task_id)],
                ["Add Parallel Activity", () => onCreateParallelTask(contextMenu.task)],
                ["Duplicate Activity", () => onDuplicateTask(contextMenu.task)],
                [
                  contextMenu.task.is_completed ? "Reopen Activity" : "Mark Complete",
                  () => onMarkComplete(contextMenu.task),
                ],
                ["View Linked Papers", () => onOpenPapersTab()],
                ["Open Full Drawer", () => onSelectTask(contextMenu.task.task_id)],
                ["Simulate Delay", () => onSimulateDelay(contextMenu.task.task_id)],
                [
                  "Focus Dependency Chain",
                  () =>
                    setFilters((prev) => ({
                      ...prev,
                      focusChainTaskId: contextMenu.task.task_id,
                    })),
                ],
                [
                  contextMenu.task.include_in_cpm ? "Exclude from CPM" : "Include in CPM",
                  () =>
                    void onUpdateTask({
                      task_id: contextMenu.task.task_id,
                      include_in_cpm: !contextMenu.task.include_in_cpm,
                    }),
                ],
              ] as const
            ).map(([lbl, fn]) => (
              <button
                key={lbl}
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  fn();
                }}
                className="flex w-full rounded-md px-2.5 py-1.5 text-left text-foreground hover:bg-accent"
              >
                {lbl}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                const id = contextMenu.task.task_id;
                setContextMenu(null);
                onDeleteTask(id);
              }}
              className="mt-1 flex w-full rounded-md border-t border-border px-2.5 py-1.5 text-left text-red-600 hover:bg-red-500/10"
            >
              Delete Activity
            </button>
          </div>
        )}
      </div>

      {/* Dedicated Bottom Selected-Activity Inspector Strip */}
      {activeInspectedTask && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-xs shadow-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <span
              className={`inline-flex h-6 min-w-[26px] items-center justify-center rounded-md px-1.5 font-mono text-[11px] font-bold ${
                inspectorTone === "critical"
                  ? "bg-red-500/12 text-red-600 dark:text-red-300"
                  : inspectorTone === "near_critical"
                    ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                    : "bg-primary/12 text-primary"
              }`}
            >
              {activeInspectedTask.activity_code}
            </span>
            <button
              type="button"
              onClick={() => onSelectTask(activeInspectedTask.task_id)}
              className="font-semibold text-foreground hover:text-primary hover:underline truncate max-w-[240px]"
              title="Open detailed activity drawer"
            >
              {activeInspectedTask.title}
            </button>

            <span className="h-4 w-px bg-border hidden sm:inline-block" />

            <span className="text-muted-foreground">
              ES:{" "}
              <strong className="text-foreground">
                {formatDuration(
                  activeInspectedTask.earliest_start,
                  activeInspectedTask.duration_unit,
                  dayMins
                )}
              </strong>
            </span>
            <span className="text-muted-foreground">
              EF:{" "}
              <strong className="text-foreground">
                {formatDuration(
                  activeInspectedTask.earliest_finish,
                  activeInspectedTask.duration_unit,
                  dayMins
                )}
              </strong>
            </span>
            <span className="text-muted-foreground">
              LS:{" "}
              <strong className="text-foreground">
                {formatDuration(
                  activeInspectedTask.latest_start,
                  activeInspectedTask.duration_unit,
                  dayMins
                )}
              </strong>
            </span>
            <span className="text-muted-foreground">
              LF:{" "}
              <strong className="text-foreground">
                {formatDuration(
                  activeInspectedTask.latest_finish,
                  activeInspectedTask.duration_unit,
                  dayMins
                )}
              </strong>
            </span>
            <span className="text-muted-foreground">
              Total float:{" "}
              <strong
                className={
                  activeInspectedTask.is_critical ? "text-red-500" : "text-foreground"
                }
              >
                {formatDuration(
                  activeInspectedTask.total_float,
                  activeInspectedTask.duration_unit,
                  dayMins
                )}
              </strong>
            </span>

            {inspectedTaskId === activeInspectedTask.task_id && downstreamCount > 0 && (
              <span className="rounded-md bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-300">
                Impacts {downstreamCount} downstream
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSimulateDelay(activeInspectedTask.task_id)}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium text-foreground hover:bg-accent"
            >
              <Sliders className="h-3.5 w-3.5 text-muted-foreground" />
              Simulate
            </button>
            <button
              type="button"
              onClick={() => onEditTask(activeInspectedTask)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 font-medium text-foreground hover:bg-accent"
            >
              <Edit3 className="h-3.5 w-3.5 text-muted-foreground" />
              Edit activity
            </button>
          </div>
        </div>
      )}

      {/* Bottom Legend + Primary Critical Path Trace */}
      <CPMLegend
        compact
        rightSlot={
          primaryCp ? (
            <button
              type="button"
              onClick={() => setPlaybackStep((prev) => (prev === null ? 0 : null))}
              title="Click to animate critical path sequence"
              className="text-[11px] text-muted-foreground hover:text-foreground transition-colors truncate max-w-[340px]"
            >
              Critical path:{" "}
              <span className="font-mono font-semibold text-red-600 dark:text-red-400">
                {primaryCp.activity_codes.join(" → ")}
              </span>
            </button>
          ) : undefined
        }
      />

      <CPMDependencyEditor
        isOpen={Boolean(selectedEdge)}
        onClose={() => setSelectedEdge(null)}
        edge={selectedEdge}
        workingMinutesPerDay={dayMins}
        onSave={onUpdateDependency}
        onDelete={onRemoveDependency}
      />
    </div>
  );
};

export const CPMNetwork: React.FC<CPMNetworkProps> = (props) => (
  <ReactFlowProvider>
    <CPMNetworkInner {...props} />
  </ReactFlowProvider>
);
