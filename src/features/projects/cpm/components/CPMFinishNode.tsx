import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Flag } from "lucide-react";
import { formatDuration } from "../utils/durationFormat";

interface FinishNodeData {
  predictedFinish: string | null;
  totalMinutes: number;
  workingMinutesPerDay: number;
  deadlineViolated: boolean;
  direction: "RIGHT" | "DOWN";
  playbackActive?: boolean;
}

export const CPMFinishNode: React.FC<NodeProps> = React.memo(({ data }) => {
  const d = data as unknown as FinishNodeData;
  const targetPos = d.direction === "DOWN" ? Position.Top : Position.Left;

  return (
    <div
      className={`flex flex-col items-center justify-center rounded-full border-2 px-4 py-2 text-center shadow-xs select-none transition-all duration-150 ${
        d.deadlineViolated
          ? "border-red-500 bg-red-500/12 text-red-700 dark:text-red-300"
          : "border-primary/70 bg-primary/10 text-foreground"
      } ${d.playbackActive ? "ring-4 ring-primary/30 shadow-md scale-[1.03]" : ""}`}
      aria-label="Project Finish virtual node"
    >
      <Handle
        type="target"
        position={targetPos}
        className="!h-2.5 !w-2.5 !bg-primary !border-2 !border-background"
      />
      <div className="flex items-center gap-1.5 text-xs font-bold">
        <Flag className="h-3 w-3" />
        <span>Finish</span>
      </div>
      <div className="text-[11px] font-semibold opacity-85 tabular-nums">
        {formatDuration(d.totalMinutes, "days", d.workingMinutesPerDay, true)}
      </div>
    </div>
  );
});

CPMFinishNode.displayName = "CPMFinishNode";
