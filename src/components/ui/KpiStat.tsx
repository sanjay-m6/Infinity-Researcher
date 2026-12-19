import React from "react";
import { cn } from "../../lib/utils";

export interface KpiStatProps extends React.HTMLAttributes<HTMLDivElement> {
  label: string;
  value: string | number;
  comparison?: string;
  tone?: "default" | "primary" | "success" | "warning" | "destructive";
}

const VALUE_TONES: Record<NonNullable<KpiStatProps["tone"]>, string> = {
  default: "text-foreground",
  primary: "text-primary",
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive",
};

/**
 * Quiet archival stat readout: label, tabular numeral, and optional factual comparison.
 * Intentionally omits icon tiles, gradients, mini bars, and sparklines.
 */
export const KpiStat: React.FC<KpiStatProps> = ({
  label,
  value,
  comparison,
  tone = "default",
  className = "",
  ...props
}) => {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-card p-5 flex flex-col gap-1 min-w-0",
        className
      )}
      {...props}
    >
      <span className="text-xs text-muted-foreground truncate">{label}</span>
      <span
        className={cn(
          "text-2xl font-medium tracking-tight tabular-nums",
          VALUE_TONES[tone]
        )}
      >
        {value}
      </span>
      {comparison && (
        <span className="text-[11px] text-muted-foreground tabular-nums truncate">
          {comparison}
        </span>
      )}
    </div>
  );
};

export default KpiStat;
