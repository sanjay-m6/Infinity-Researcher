import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Play } from "lucide-react";

interface StartNodeData {
  startDate: string | null;
  direction: "RIGHT" | "DOWN";
  playbackActive?: boolean;
}

export const CPMStartNode: React.FC<NodeProps> = React.memo(({ data }) => {
  const d = data as unknown as StartNodeData;
  const sourcePos = d.direction === "DOWN" ? Position.Bottom : Position.Right;

  return (
    <div
      className={`flex flex-col items-center justify-center rounded-full border-2 border-success/80 bg-success/12 px-4 py-2 text-center shadow-xs select-none transition-colors duration-150 ${
        d.playbackActive ? "ring-4 ring-success/35 shadow-md scale-[1.03]" : ""
      }`}
      aria-label="Project Start virtual node"
    >
      <div className="flex items-center gap-1.5 text-xs font-bold text-success">
        <Play className="h-3 w-3 fill-current" />
        <span>Start</span>
      </div>
      <div className="text-[10px] font-medium text-success/80 tabular-nums">
        ES 0d • 0d
      </div>
      <Handle
        type="source"
        position={sourcePos}
        className="!h-2.5 !w-2.5 !bg-success !border-2 !border-background"
      />
    </div>
  );
});

CPMStartNode.displayName = "CPMStartNode";
