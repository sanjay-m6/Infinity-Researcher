import React from "react";
import { cn } from "../../lib/utils";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?:
    | "default"
    | "primary"
    | "secondary"
    | "success"
    | "warning"
    | "destructive"
    | "info"
    | "outline"
    | "open-access"
    | "restricted"
    | "saved"
    | "running";
  size?: "sm" | "md";
  className?: string;
  children: React.ReactNode;
}

export const Badge: React.FC<BadgeProps> = ({
  variant = "default",
  size = "sm",
  className = "",
  children,
  ...props
}) => {
  const variantStyles: Record<string, string> = {
    default: "bg-muted text-muted-foreground border-border",
    secondary: "bg-secondary text-secondary-foreground border-border",
    primary: "bg-primary/10 text-primary border-primary/20",
    success: "bg-success-muted text-success border-success/25",
    warning: "bg-warning-muted text-warning border-warning/25",
    destructive: "bg-destructive-muted text-destructive border-destructive/25",
    info: "bg-info-muted text-info border-info/25",
    outline: "bg-transparent text-foreground border-border",
    // Research-specific states
    "open-access": "bg-paper-oa-bg text-paper-oa border-paper-oa/25",
    restricted: "bg-paper-restricted-bg text-paper-restricted border-paper-restricted/25",
    saved: "bg-paper-saved text-paper-saved-fg border-transparent",
    running: "bg-info-muted text-info border-info/25",
  };

  const sizeStyles = {
    sm: "text-[11px] px-2 py-0.5",
    md: "text-xs px-2.5 py-1",
  }[size];

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 font-medium rounded-md border transition-colors",
        variantStyles[variant] || variantStyles.default,
        sizeStyles,
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
};

export default Badge;
