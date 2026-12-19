import React from "react";
import { cn } from "../../lib/utils";

export type StatusTone = "neutral" | "primary" | "success" | "warning" | "destructive" | "info";

export interface StatusIndicatorProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: StatusTone;
  label: string;
  meta?: string | number;
  active?: boolean;
}

const DOT_TONES: Record<StatusTone, string> = {
  neutral: "bg-muted-foreground",
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
  info: "bg-info",
};

/**
 * Signature calm status readout: 6px semantic dot + plain text label + optional tabular readout.
 * Never relies on color alone and avoids static decorative pulsing.
 */
export const StatusIndicator: React.FC<StatusIndicatorProps> = ({
  tone = "neutral",
  label,
  meta,
  active = false,
  className = "",
  ...props
}) => {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap",
        className
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "w-1.5 h-1.5 rounded-full shrink-0",
          DOT_TONES[tone],
          active && "animate-pulse"
        )}
      />
      <span className="text-foreground/90 font-medium">{label}</span>
      {meta !== undefined && (
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
          {meta}
        </span>
      )}
    </span>
  );
};

export default StatusIndicator;
