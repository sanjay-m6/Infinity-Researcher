# 005 — Make `ToastContainer` interruptible with symmetric enter/exit transitions

- **Status**: TODO
- **Commit**: `98f3251`
- **Severity**: HIGH
- **Category**: Interruptibility / Easing & duration
- **Estimated scope**: 1 file (`src/components/ui/ToastContainer.tsx`)

## Problem

`src/components/ui/ToastContainer.tsx:8` returns `null` immediately when `!toast`, so the `transition-[transform,opacity] duration-200` class on line 31 **never executes**. Toasts snap in and disappear instantaneously, and when a second toast replaces the first mid-display, the content pops without transition.

```tsx
/* src/components/ui/ToastContainer.tsx:1-40 — current */
import React from "react";
import { useApp } from "../../context/AppContext";
import { CheckCircle2, AlertCircle, Info, AlertTriangle } from "lucide-react";

export const ToastContainer: React.FC = () => {
  const { toast } = useApp();

  if (!toast) return null;

  const iconMap = {
    success: <CheckCircle2 className="w-4 h-4 text-success shrink-0" strokeWidth={1.5} />,
    warning: <AlertTriangle className="w-4 h-4 text-warning shrink-0" strokeWidth={1.5} />,
    error: <AlertCircle className="w-4 h-4 text-destructive shrink-0" strokeWidth={1.5} />,
    info: <Info className="w-4 h-4 text-info shrink-0" strokeWidth={1.5} />,
  };

  const borderStyles = {
    success: "border-success/30",
    warning: "border-warning/30",
    error: "border-destructive/30",
    info: "border-info/30",
  }[toast.type];

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-8 right-5 z-[60] pointer-events-none flex flex-col gap-2 max-w-sm"
    >
      <div
        className={`pointer-events-auto flex items-center gap-3 px-4 py-3 bg-card border ${borderStyles} rounded-xl shadow-md dark:shadow-none text-sm text-foreground transition-[transform,opacity] duration-200`}
      >
        {iconMap[toast.type]}
        <span className="font-medium text-xs sm:text-sm leading-snug">
          {toast.message}
        </span>
      </div>
    </div>
  );
};
```

(`ToastNotification` in `src/context/AppContext.tsx:95-99` provides `{ id: string; message: string; type: "success" | "info" | "warning" | "error" }`.)

## Target

Keep the outer live-region container mounted at all times (better for screen readers and exit animation), and wrap the toast card in `<AnimatePresence mode="popLayout">` + `<motion.div key={toast.id}>`:
- **Enter**: from `transform: "translateY(100%)"`, `opacity: 0` → `transform: "translateY(0%)"`, `opacity: 1` (relative percentage — works for any toast height).
- **Exit**: symmetrically out through the bottom (`transform: "translateY(100%)"`, `opacity: 0`).
- **Curve & duration**: `duration: 0.28`, `ease: motionEase.out` (`[0.23, 1, 0.32, 1]`; toasts are in the 400ms exception tier, so `280ms` stays crisp and desktop-native).
- **Reduced motion**: drop `transform`, animate `opacity` only (`0.16s`).
- **Transitions, not keyframes**: Motion animates via retargetable transitions so rapid replacement never jumps back to zero.

```tsx
/* src/components/ui/ToastContainer.tsx — target */
import React from "react";
import { AnimatePresence, motion } from "motion/react";
import { useApp } from "../../context/AppContext";
import { CheckCircle2, AlertCircle, Info, AlertTriangle } from "lucide-react";
import { motionEase } from "../../lib/animations/tokens";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";

export const ToastContainer: React.FC = () => {
  const { toast } = useApp();
  const prefersReducedMotion = useReducedMotionPreference();

  const iconMap = {
    success: <CheckCircle2 className="w-4 h-4 text-success shrink-0" strokeWidth={1.5} />,
    warning: <AlertTriangle className="w-4 h-4 text-warning shrink-0" strokeWidth={1.5} />,
    error: <AlertCircle className="w-4 h-4 text-destructive shrink-0" strokeWidth={1.5} />,
    info: <Info className="w-4 h-4 text-info shrink-0" strokeWidth={1.5} />,
  };

  const borderStylesMap = {
    success: "border-success/30",
    warning: "border-warning/30",
    error: "border-destructive/30",
    info: "border-info/30",
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-8 right-5 z-[60] pointer-events-none flex flex-col gap-2 max-w-sm"
    >
      <AnimatePresence mode="wait">
        {toast && (
          <motion.div
            key={toast.id}
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: "translateY(100%)" }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, transform: "translateY(0%)" }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: "translateY(100%)" }
            }
            transition={{
              duration: prefersReducedMotion ? 0.16 : 0.28,
              ease: motionEase.out,
            }}
            className={`pointer-events-auto flex items-center gap-3 px-4 py-3 bg-card border ${borderStylesMap[toast.type]} rounded-xl shadow-md dark:shadow-none text-sm text-foreground`}
          >
            {iconMap[toast.type]}
            <span className="font-medium text-xs sm:text-sm leading-snug">
              {toast.message}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
```

*(Note: using `mode="wait"` with a short `0.18s` exit or overriding `exit` transition to `duration: 0.16` prevents vertical stacking of two single-slot toasts during rapid triggers. Prefer `exit={{ ..., transition: { duration: 0.16, ease: motionEase.out } }}` inside `mode="wait"` so consecutive toasts feel snappy.)*

## Repo conventions to follow

- Import from `"motion/react"` (never `"framer-motion"`).
- Use `motionEase.out` from `src/lib/animations/tokens.ts` and `useReducedMotionPreference` from `src/hooks/use-reduced-motion-preference.ts`.
- Match `SupportDonationModal.tsx` and `Dialog.tsx` portal/AnimatePresence style.

## Steps

1. Edit `src/components/ui/ToastContainer.tsx` to match the target implementation above (including the faster `0.16s` `exit` transition override inside `<AnimatePresence mode="wait">`).
2. If plan `001` has not yet been applied, replace `motionEase.out` with `[0.23, 1, 0.32, 1]` directly (do not reference an undefined property).

## Boundaries

- Do NOT modify `src/context/AppContext.tsx` (note: `showToast` uses `String(Date.now())` as `id`, so two toasts fired in the exact same millisecond share a key — report separately if observed, do not expand scope here).
- Do NOT convert `ToastContainer` to a multi-toast stack or add swipe-to-dismiss gestures.
- Do NOT add new dependencies (e.g. Sonner).
- If `ToastContainer.tsx` has drifted since `98f3251`, STOP and report instead of improvising.

## Verification

- **Mechanical**:
  - Run `npm run typecheck && npm run lint && npm run test` — expect 0 errors and all tests passing (check any test asserting `ToastContainer` returns `null`/empty when idle; update only if it queries the container itself rather than `role="status"` content).
- **Feel check**:
  - Trigger a toast (e.g. copy a DOI or clear chat history) and trigger a second toast within 1 second.
  - At **10% playback** in DevTools Animations panel, confirm the toast slides up by its own height (`translateY(100%) → 0%`) and exits symmetrically downward (`0% → 100%`).
  - Confirm rapid back-to-back toasts swap cleanly without jumping vertically or stacking awkwardly.
  - Toggle `prefers-reduced-motion: reduce` and confirm the slide is dropped while the `160ms` opacity fade remains.
- **Done when**: toast enter/exit transitions run smoothly, consecutive toasts interrupt cleanly, reduced motion keeps opacity feedback without movement, and checks pass.
