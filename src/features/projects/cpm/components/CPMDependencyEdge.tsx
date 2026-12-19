import React from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type EdgeProps,
} from "@xyflow/react";

interface CpmEdgeData {
  label?: string;
  isHighlighted?: boolean;
  isImpacted?: boolean;
  isPlaybackActive?: boolean;
  animatedFlow?: boolean;
  dimmed?: boolean;
}

export const CPMDependencyEdge: React.FC<EdgeProps> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  data,
  selected,
}) => {
  const d = (data ?? {}) as CpmEdgeData;
  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 12,
  });

  const stroke = selected
    ? "#2563EB"
    : d.isPlaybackActive || d.isHighlighted
      ? "#EF4444"
      : d.isImpacted
        ? "#3B82F6"
        : "#64748B";

  const showAnimatedOverlay =
    Boolean(d.animatedFlow) &&
    (Boolean(d.isHighlighted) ||
      Boolean(d.isPlaybackActive) ||
      Boolean(d.isImpacted) ||
      Boolean(selected));

  const overlayStroke = selected || d.isImpacted ? "#93C5FD" : "#FCA5A5";

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          stroke,
          strokeWidth: selected ? 2.6 : d.isPlaybackActive ? 2.8 : d.isHighlighted ? 2.2 : d.isImpacted ? 2.1 : 1.5,
          opacity: d.dimmed ? 0.22 : 0.92,
        }}
      />
      {showAnimatedOverlay && (
        <path
          d={edgePath}
          fill="none"
          stroke={overlayStroke}
          strokeWidth={d.isPlaybackActive ? 2.4 : 1.8}
          strokeLinecap="round"
          className={d.isImpacted && !d.isHighlighted ? "cpm-edge-impact" : "cpm-edge-animated"}
          style={{
            opacity: d.dimmed ? 0.2 : 0.95,
            pointerEvents: "none",
          }}
        />
      )}
      {d.label && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: "all",
            }}
            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-mono font-semibold shadow-sm nodrag nopan ${
              d.isHighlighted
                ? "border-red-500/40 bg-red-50 text-red-700 dark:bg-red-950/90 dark:text-red-300"
                : "border-border bg-card text-foreground"
            }`}
          >
            {d.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
};
