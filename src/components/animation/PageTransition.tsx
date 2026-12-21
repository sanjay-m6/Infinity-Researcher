import React, { ReactNode } from "react";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";

export type PageTransitionDirection =
  | "forward"
  | "back"
  | "rail-forward"
  | "rail-back";

export interface PageTransitionProps {
  children: ReactNode;
  routeKey: string;
  className?: string;
  optOut?: boolean;
  direction?: PageTransitionDirection;
}

const DIRECTION_CLASS: Record<PageTransitionDirection, string> = {
  forward: "motion-page-enter-forward",
  back: "motion-page-enter-back",
  "rail-forward": "motion-page-enter-rail-forward",
  "rail-back": "motion-page-enter-rail-back",
};

/**
 * Reusable directional page transition wrapper.
 * Plays a crisp compositor-friendly 240–260ms entrance (translate3d + subtle scale
 * + 2px blur mask) with immediate unmount of the outgoing view so navigation
 * never stacks or lags. Degrades to a 140ms opacity fade under reduced motion.
 */
export const PageTransition: React.FC<PageTransitionProps> = ({
  children,
  routeKey,
  className = "",
  optOut = false,
  direction = "forward",
}) => {
  const prefersReducedMotion = useReducedMotionPreference();

  if (optOut) {
    return (
      <div key={routeKey} className={className} data-slot="page-transition-opt-out">
        {children}
      </div>
    );
  }

  return (
    <div
      key={routeKey}
      data-slot="page-transition"
      data-route={routeKey}
      data-direction={direction}
      data-reduced-motion={prefersReducedMotion ? "true" : "false"}
      className={`${DIRECTION_CLASS[direction]} ${className}`.trim()}
    >
      {children}
    </div>
  );
};

export default PageTransition;
