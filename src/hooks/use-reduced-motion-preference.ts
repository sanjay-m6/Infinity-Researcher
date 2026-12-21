import { useState, useEffect } from "react";
import { useReducedMotion } from "motion/react";
import { isReducedMotionPreferred } from "../lib/animations/animation-utils";

/**
 * Hook providing reactive reduced-motion preference detection.
 * Respects OS settings and provides real-time event updates.
 */
export function useReducedMotionPreference(): boolean {
  // Motion for React built-in hook
  const motionReduced = useReducedMotion();

  // Local state for dynamic OS MediaQueryList change events
  const [osReduced, setOsReduced] = useState<boolean>(() => {
    return isReducedMotionPreferred();
  });

  // Local state for in-app [data-motion="reduced"] setting on <html>
  const [domReduced, setDomReduced] = useState<boolean>(() => {
    if (typeof document === "undefined") return false;
    try {
      return document.documentElement.getAttribute("data-motion") === "reduced";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const cleanups: Array<() => void> = [];

    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      try {
        const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
        setOsReduced(mediaQuery.matches);

        const handleChange = (e: MediaQueryListEvent) => {
          setOsReduced(e.matches);
        };

        mediaQuery.addEventListener("change", handleChange);
        cleanups.push(() => mediaQuery.removeEventListener("change", handleChange));
      } catch {
        // Graceful fallback for non-standard environments
      }
    }

    if (typeof document !== "undefined" && typeof MutationObserver === "function") {
      try {
        const syncDomMotion = () => {
          setDomReduced(document.documentElement.getAttribute("data-motion") === "reduced");
        };
        syncDomMotion();
        const observer = new MutationObserver(syncDomMotion);
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["data-motion"],
        });
        cleanups.push(() => observer.disconnect());
      } catch {
        // Graceful fallback for non-standard environments
      }
    }

    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, []);

  return Boolean(motionReduced || osReduced || domReduced);
}

export default useReducedMotionPreference;
