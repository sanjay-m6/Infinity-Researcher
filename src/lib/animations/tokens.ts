/**
 * Infinity Researcher — Centralized Motion Tokens
 * Phase 4 Motion Infrastructure
 *
 * All motion values are defined in seconds (for Motion for React)
 * and pixels (for transform offsets).
 */

/**
 * Standard duration tokens in seconds.
 * Fast, conservative timings ensure research workflows remain snappy.
 */
export const motionDuration = {
  instant: 0,
  fast: 0.12,
  normal: 0.18,
  moderate: 0.24,
  slow: 0.3,
} as const;

export type MotionDurationKey = keyof typeof motionDuration;

/**
 * Cubic bezier easing curves optimized for desktop workstations.
 * Formatted as number tuples [x1, y1, x2, y2] for Motion transitions.
 */
export const motionEase = {
  /** Strong ease-out for UI entrances, exits, and state transitions */
  out: [0.23, 1, 0.32, 1] as const,
  /** Strong ease-in-out for elements moving or morphing on screen */
  inOut: [0.77, 0, 0.175, 1] as const,
  /** iOS-like drawer slide curve */
  drawer: [0.32, 0.72, 0, 1] as const,
  /** Backward-compatible aliases (no ease-in on UI exits) */
  standard: [0.23, 1, 0.32, 1] as const,
  enter: [0.23, 1, 0.32, 1] as const,
  exit: [0.23, 1, 0.32, 1] as const,
  emphasized: [0.23, 1, 0.32, 1] as const,
} as const;

export type MotionEaseKey = keyof typeof motionEase;

/**
 * Spatial distance tokens in pixels.
 * Kept intentionally small (<= 8px for standard UI) to prevent visual disorientation.
 */
export const motionDistance = {
  xs: 2,
  sm: 4,
  md: 6,
  lg: 12,
  xl: 20,
} as const;

export type MotionDistanceKey = keyof typeof motionDistance;

/**
 * Subtle spring configurations for micro-interactions (e.g. toggles, subtle scale).
 */
export const motionSpring = {
  snappy: {
    type: "spring" as const,
    stiffness: 400,
    damping: 30,
  },
  gentle: {
    type: "spring" as const,
    stiffness: 260,
    damping: 24,
  },
} as const;
