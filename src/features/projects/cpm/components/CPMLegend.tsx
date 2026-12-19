import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Diamond,
  Flame,
  Lock,
  MinusCircle,
} from "lucide-react";

interface CPMLegendProps {
  compact?: boolean;
  rightSlot?: React.ReactNode;
}

const ITEMS = [
  {
    label: "Critical (TF = 0)",
    icon: <Flame className="h-3 w-3 text-red-500" />,
    ring: "border-red-500/70 bg-red-500/10",
  },
  {
    label: "Near-Critical",
    icon: <AlertTriangle className="h-3 w-3 text-amber-500" />,
    ring: "border-amber-500/70 bg-amber-500/10",
  },
  {
    label: "Normal Float",
    icon: <Circle className="h-3 w-3 text-blue-500" />,
    ring: "border-blue-500/70 bg-blue-500/10",
  },
  {
    label: "Completed",
    icon: <CheckCircle2 className="h-3 w-3 text-emerald-500" />,
    ring: "border-emerald-500/70 bg-emerald-500/10",
  },
  {
    label: "Milestone (0d)",
    icon: <Diamond className="h-3 w-3 text-violet-500" />,
    ring: "border-violet-500/70 bg-violet-500/10",
  },
  {
    label: "Blocked",
    icon: <Lock className="h-3 w-3 text-orange-500" />,
    ring: "border-orange-500/70 bg-orange-500/10",
  },
  {
    label: "Excluded / Cancelled",
    icon: <MinusCircle className="h-3 w-3 text-slate-500" />,
    ring: "border-slate-400/70 border-dashed bg-muted/40",
  },
];

export const CPMLegend: React.FC<CPMLegendProps> = ({ compact = false, rightSlot }) => {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-muted-foreground ${
        compact ? "text-[11px]" : "text-xs"
      }`}
      aria-label="Schedule visual legend"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {ITEMS.map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              className={`inline-flex h-5 w-5 items-center justify-center rounded-full border ${item.ring}`}
              aria-hidden="true"
            >
              {item.icon}
            </span>
            <span className="font-medium text-foreground/85">{item.label}</span>
          </span>
        ))}
      </div>
      {rightSlot && <div className="flex items-center gap-3 shrink-0">{rightSlot}</div>}
    </div>
  );
};
