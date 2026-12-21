import React, { useEffect, useRef, useState } from "react";

export interface TopBarLoaderProps {
  /** True while background downloads, OCR, or async work are active. */
  active: boolean;
  /** Route key whose changes trigger a brief visual navigation pulse. */
  routeKey: string;
  /** Minimum visible duration (ms) for the route-change pulse. */
  routePulseMs?: number;
}

const FADE_OUT_MS = 200;

/**
 * Dual-segment Material 3 indeterminate loading rail anchored to the bottom
 * edge of the top toolbar. Uses compositor-only transform/opacity animations
 * and unmounts segments after fading out so idle cost is zero.
 */
export const TopBarLoader: React.FC<TopBarLoaderProps> = ({
  active,
  routeKey,
  routePulseMs = 700,
}) => {
  const prevRouteRef = useRef<string>(routeKey);
  const [routePulsing, setRoutePulsing] = useState(false);

  // Pulse briefly when switching routes (never on initial mount).
  useEffect(() => {
    if (prevRouteRef.current === routeKey) return;
    prevRouteRef.current = routeKey;
    setRoutePulsing(true);
    const timer = window.setTimeout(() => {
      setRoutePulsing(false);
    }, routePulseMs);
    return () => window.clearTimeout(timer);
  }, [routeKey, routePulseMs]);

  const isLoading = active || routePulsing;
  const [shouldRender, setShouldRender] = useState(isLoading);

  useEffect(() => {
    if (isLoading) {
      setShouldRender(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setShouldRender(false);
    }, FADE_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);

  if (!shouldRender) return null;

  return (
    <div
      aria-hidden="true"
      data-slot="top-bar-loader"
      data-active={isLoading ? "true" : "false"}
      className="top-bar-loader"
    >
      <div className="top-bar-loader-seg-1" />
      <div className="top-bar-loader-seg-2" />
    </div>
  );
};

export default TopBarLoader;
