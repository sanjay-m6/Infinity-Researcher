import React, { useState, useRef, useEffect, forwardRef } from "react";
import { cn } from "../../lib/utils";

/**
 * Shared warmup timestamp so hovering across adjacent toolbar/sidebar tooltips
 * skips both the hover delay and entrance transition after the first tooltip opens.
 */
let lastTooltipClosedAt = 0;
const TOOLTIP_WARMUP_MS = 450;

export interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactElement;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
  delayDuration?: number;
}

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  side = "top",
  className = "",
  delayDuration = 200,
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const [isInstant, setIsInstant] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const show = () => {
    const warm = Date.now() - lastTooltipClosedAt < TOOLTIP_WARMUP_MS;
    if (delayDuration <= 0 || warm) {
      setIsInstant(warm);
      setIsVisible(true);
      return;
    }
    setIsInstant(false);
    timeoutRef.current = window.setTimeout(() => {
      setIsVisible(true);
      timeoutRef.current = null;
    }, delayDuration);
  };

  const hide = () => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (isVisible) {
      lastTooltipClosedAt = Date.now();
    }
    setIsVisible(false);
  };

  const sideStyles = {
    top: "bottom-full left-1/2 -translate-x-1/2 mb-1.5 origin-bottom",
    bottom: "top-full left-1/2 -translate-x-1/2 mt-1.5 origin-top",
    left: "right-full top-1/2 -translate-y-1/2 mr-1.5 origin-right",
    right: "left-full top-1/2 -translate-y-1/2 ml-1.5 origin-left",
  }[side];

  return (
    <div
      className="relative inline-flex"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      {isVisible && content && (
        <div
          role="tooltip"
          className={cn(
            "absolute z-50 overflow-hidden rounded-md bg-foreground px-2.5 py-1 text-[11px] font-medium text-background shadow-md pointer-events-none whitespace-nowrap",
            isInstant ? "motion-enter-tooltip-instant" : "motion-enter-tooltip",
            sideStyles,
            className
          )}
        >
          {content}
        </div>
      )}
    </div>
  );
};

export const TooltipTrigger = forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ children, ...props }, ref) => (
  <div ref={ref} {...props}>
    {children}
  </div>
));
TooltipTrigger.displayName = "TooltipTrigger";

export default Tooltip;
