import React from "react";
import { ArrowUpRight } from "lucide-react";

interface CPMMetricCardProps {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
  accentColor?: "default" | "red" | "amber" | "blue" | "green" | "orange";
  onClick?: () => void;
  ariaLabel?: string;
}

const ACCENT_BORDER: Record<NonNullable<CPMMetricCardProps["accentColor"]>, string> = {
  default: "border-border hover:border-primary/40",
  red: "border-destructive/30 hover:border-destructive/60",
  amber: "border-warning/30 hover:border-warning/60",
  blue: "border-info/30 hover:border-info/60",
  green: "border-success/30 hover:border-success/60",
  orange: "border-warning/30 hover:border-warning/60",
};

const ICON_BG: Record<NonNullable<CPMMetricCardProps["accentColor"]>, string> = {
  default: "bg-muted text-foreground",
  red: "bg-destructive/12 text-destructive",
  amber: "bg-warning/12 text-warning",
  blue: "bg-info/12 text-info",
  green: "bg-success/12 text-success",
  orange: "bg-warning/12 text-warning",
};

export const CPMMetricCard: React.FC<CPMMetricCardProps> = ({
  title,
  value,
  subtitle,
  icon,
  accentColor = "default",
  onClick,
  ariaLabel,
}) => {
  const Component = onClick ? "button" : "div";
  return (
    <Component
      type={onClick ? "button" : undefined}
      onClick={onClick}
      aria-label={ariaLabel ?? title}
      className={`group relative flex flex-col justify-between rounded-xl border bg-card p-4 text-left transition-colors duration-150 ${ACCENT_BORDER[accentColor]} ${
        onClick ? "cursor-pointer hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{title}</span>
        <span
          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${ICON_BG[accentColor]}`}
        >
          {icon}
        </span>
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className="text-xl font-semibold tracking-tight text-foreground tabular-nums">
          {value}
        </span>
        {onClick && (
          <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground truncate tabular-nums">{subtitle}</p>
    </Component>
  );
};
