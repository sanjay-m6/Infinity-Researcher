# 006 — Replace reduced-motion global nuke with gentler policy and wire `data-motion="reduced"`

- **Status**: TODO
- **Commit**: `98f3251`
- **Severity**: MEDIUM
- **Category**: Accessibility
- **Estimated scope**: 7 files (`index.css`, `motion.css`, `tokens.css`, `use-reduced-motion-preference.ts`, `live-orb.tsx`, `transitions.ts`, `variants.ts`)

## Problem

1. **Over-aggressive global nuke (duplicated twice).** Both `src/styles/index.css:111-119` and `src/styles/motion.css:57-79`, plus `src/styles/tokens.css:240-246`, force `animation-duration: 0.01ms !important; transition-duration: 0.01ms !important;` on `*`, erasing **all** gentle opacity and color feedback (hover cues, focus transitions, fade confirmations). Reduced motion should mean **fewer and gentler** animations (drop movement/position changes), not zero. Similarly, `src/lib/animations/transitions.ts:47-51` and `src/lib/animations/variants.ts:249-294` use `duration: 0` instead of a short opacity fade.
2. **In-app `data-motion="reduced"` toggle is disconnected from JS/Motion.** `src/lib/theme-persistence.ts:217` writes `root.setAttribute("data-motion", settings.motion)` onto `<html>`, but `src/hooks/use-reduced-motion-preference.ts:9-42` only checks OS `(prefers-reduced-motion: reduce)`. Likewise, `src/components/ui/live-orb.tsx:433-436,480` only checks `mqReduce.matches`. Only `CPMWorkspace.tsx:111` checks `data-motion="reduced"`. Turning on Reduced Motion in app Settings therefore fails to disable Motion transforms, `AuthKineticBackground`, `InfinityRibbonScene`, or `LiveOrb` movement.

Verbatim current code:

```css
/* src/styles/index.css:111-119 — current (duplicate of motion.css) */
@media (prefers-reduced-motion: reduce) {
  *,
  ::before,
  ::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

```css
/* src/styles/motion.css:57-79 — current */
@media (prefers-reduced-motion: reduce) {
  :root {
    --motion-duration-fast: 0ms;
    --motion-duration-normal: 0ms;
    --motion-duration-moderate: 0ms;
    --motion-duration-slow: 0ms;
  }

  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }

  ::view-transition-group(*),
  ::view-transition-old(*),
  ::view-transition-new(*) {
    animation: none !important;
  }
}
```

```css
/* src/styles/tokens.css:240-246 — current */
[data-motion="reduced"] *,
[data-motion="reduced"] *::before,
[data-motion="reduced"] *::after {
  animation-duration: 0.01ms !important;
  animation-iteration-count: 1 !important;
  transition-duration: 0.01ms !important;
  scroll-behavior: auto !important;
}
```

```ts
/* src/hooks/use-reduced-motion-preference.ts:9-42 — current */
export function useReducedMotionPreference(): boolean {
  // Motion for React built-in hook
  const motionReduced = useReducedMotion();

  // Local state for dynamic MediaQueryList change events
  const [osReduced, setOsReduced] = useState<boolean>(() => {
    return isReducedMotionPreferred();
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    try {
      const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      setOsReduced(mediaQuery.matches);

      const handleChange = (e: MediaQueryListEvent) => {
        setOsReduced(e.matches);
      };

      mediaQuery.addEventListener("change", handleChange);
      return () => {
        mediaQuery.removeEventListener("change", handleChange);
      };
    } catch {
      // Graceful fallback for non-standard environments
    }
  }, []);

  // Return true if either Motion's internal hook or the window media query signals reduced motion
  return Boolean(motionReduced || osReduced);
}
```

```ts
/* src/components/ui/live-orb.tsx:433-436 & 480 — current */
  const mqReduce = window.matchMedia("(prefers-reduced-motion: reduce)");

  const moving = () =>
    onScreen && !mqReduce.matches && document.visibilityState !== "hidden";
/* ... */
    const reduce = mqReduce.matches;
```

```ts
/* src/lib/animations/variants.ts:249-294 — current */
export const pageTransitionReducedMotionVariants: Variants = {
  initial: { opacity: 0, y: 0 },
  animate: { opacity: 1, y: 0, transition: { duration: 0 } },
  exit: { opacity: 0, y: 0, transition: { duration: 0 } },
};

export const reducedMotionVariants: Variants = {
  hidden: { opacity: 0, x: 0, y: 0, scale: 1, transition: { duration: 0 } },
  visible: { opacity: 1, x: 0, y: 0, scale: 1, transition: { duration: 0 } },
  exit: { opacity: 0, x: 0, y: 0, scale: 1, transition: { duration: 0 } },
};
```

## Target

1. **Single reduced-motion CSS source in `src/styles/motion.css`** covering both `@media (prefers-reduced-motion: reduce)` and `[data-motion="reduced"]`:
   - Remove the duplicate rule from `src/styles/index.css:111-119` and move `[data-motion="reduced"]` out of `src/styles/tokens.css:240-246`.
   - Keep short `opacity` / `color` / `background-color` / `border-color` transitions (`120–160ms`), while halting decorative/looping animations and neutralizing scroll smoothness (`scroll-behavior: auto !important`) and View Transition animations:
     ```css
     @keyframes reduced-fade-in {
       from { opacity: 0; }
       to { opacity: 1; }
     }
     ```
   - Specifically, avoid `transition-duration: 0.01ms !important` globally; instead drop `transform`-based transitions (`transition-property: opacity, color, background-color, border-color, box-shadow !important; transition-duration: 150ms !important;` — wait: keep care not to break Tailwind's `transition-none` or `cpm-edge-animated`! Better: scope animation pause/override cleanly to `scroll-behavior: auto !important`, `::view-transition-* { animation: none !important; }`, `.cpm-edge-animated, .cpm-edge-impact { animation: none !important; }`, and `.motion-enter-* { transform: none; transition: opacity 150ms var(--ease-out); }` while removing `transition-duration: 0.01ms !important` on color/opacity!).
   - Also keep `transition-duration: 0ms` only on `transform` so CSS transform slides/rotations stay instant, while opacity/color stay smooth!
2. **Observe `data-motion` reactively** in `src/hooks/use-reduced-motion-preference.ts` via `MutationObserver` on `document.documentElement` (`attributes: true, attributeFilter: ["data-motion"]`).
3. **Check `data-motion="reduced"` in `src/components/ui/live-orb.tsx`** using a small `isReduced()` helper + `MutationObserver`, disconnected in `destroy()`.
4. **Gentler JS reduced-motion fallbacks**: update `pageTransitionReducedMotionVariants` and `reducedMotionVariants` in `src/lib/animations/variants.ts` to use `duration: 0.14` opacity fades with zero `x`/`y`/`scale` displacement (leave `reducedMotionTransition` in `transitions.ts` as `{ duration: 0.12, ease: "linear" }` for opacity-only callers, or keep a docstring clarifying it is instantaneous for transforms only).

## Repo conventions to follow

- `src/features/projects/cpm/CPMWorkspace.tsx:111` establishes the canonical attribute check:
  `document.documentElement.getAttribute("data-motion") === "reduced"`.
- `src/components/ui/live-orb.tsx:566` already uses a `watchTheme(syncTheme)` observer pattern with teardown in `destroy()` at line 607.
- Keep `src/styles/index.css` import order unchanged (`@import "./tokens.css"; @import "./motion.css";`).

## Steps

1. Delete the duplicate `@media (prefers-reduced-motion: reduce)` block in `src/styles/index.css:111-119`.
2. Delete the `[data-motion="reduced"]` nuke block in `src/styles/tokens.css:240-246`.
3. Update `src/styles/motion.css:57-79` to:
   - Keep `--motion-duration-fast: 120ms; --motion-duration-normal: 150ms; --motion-duration-moderate: 150ms; --motion-duration-slow: 150ms;` under reduced motion (never `0ms` for opacity/color).
   - Drop `transform` movement and looping decorative animations (`.cpm-edge-animated, .cpm-edge-impact`, `orbit-spin`, View Transitions, `scroll-behavior: auto !important`) under **both** `@media (prefers-reduced-motion: reduce)` and `:root[data-motion="reduced"]`, while keeping gentle opacity/color transitions (`120–150ms`).
   - Add a `@keyframes motion-reduced-fade { from { opacity: 0; } to { opacity: 1; } }` helper if needed by CSS animations.
   - Note: preserve `transition-property` safety for `animate-spin` loading icons (keep `LoadingState` / `Loader2` spinners or slow/pause only decorative loops like `orbit-spin` and `cpm-edge-animated`).
4. Update `src/hooks/use-reduced-motion-preference.ts`:
   - Add `domReduced` state initialized from `typeof document !== "undefined" && document.documentElement.getAttribute("data-motion") === "reduced"`.
   - Inside `useEffect`, attach a `MutationObserver` on `document.documentElement` with `{ attributes: true, attributeFilter: ["data-motion"] }` updating `domReduced`, and disconnect it in cleanup.
   - Return `Boolean(motionReduced || osReduced || domReduced)`.
   - Also check `src/lib/animations/animation-utils.ts:9-19`: update `isReducedMotionPreferred()` to return `true` when `document.documentElement.getAttribute("data-motion") === "reduced"` so non-hook callers agree.
5. Update `src/components/ui/live-orb.tsx`:
   - Replace `mqReduce.matches` checks at lines 436 and 480 with a helper `const isReduced = () => mqReduce.matches || document.documentElement.getAttribute("data-motion") === "reduced";`.
   - Add a `MutationObserver` watching `document.documentElement` for `data-motion` that calls `wake()`, and disconnect it in `destroy()` alongside `unwatchTheme()`.
6. Update `src/lib/animations/variants.ts:249-294` so `pageTransitionReducedMotionVariants` and `reducedMotionVariants` fade `opacity` over `0.14s` with `x: 0, y: 0, scale: 1`.
7. Check `src/lib/animations/transitions.ts:47-51`: keep `reducedMotionTransition` at `duration: 0` ONLY if any existing unit test explicitly asserts `reducedMotionTransition.duration === 0` — check `src/**/*.test.*` first!

## Boundaries

- Do NOT modify `ReducedMotionProvider.tsx` (`MotionConfig reducedMotion={isReduced ? "always" : "user"}` automatically picks up the updated `useReducedMotionPreference()` hook).
- Do NOT remove the user-facing Motion setting in `AppearanceSettingsView.tsx` or `theme-persistence.ts`.
- Do NOT break loading spinners (`Loader2 animate-spin`) needed to indicate active background work.
- If `live-orb.tsx` or `use-reduced-motion-preference.ts` has drifted since `98f3251`, STOP and report instead of improvising.

## Verification

- **Mechanical**:
  - Run `npm run typecheck && npm run lint && npm run test` — expect 0 errors and all tests passing.
  - Grep `src/styles/` for `0.01ms` — expect **0 matches**.
- **Feel check**:
  - Toggle **Reduced Motion** inside app Settings (without changing OS setting). Confirm `document.documentElement.dataset.motion === "reduced"`.
  - Confirm `LiveOrb` holds a still, centered gaze immediately after toggling; confirm `AuthKineticBackground` / `InfinityRibbonScene` stop moving; confirm `PageTransition` and `Dialog` drop all `x`/`y`/`scale` movement while still showing a calm `140ms` opacity fade and color hover feedback.
  - Toggle OS `prefers-reduced-motion: reduce` in DevTools Rendering panel and confirm identical gentle behavior.
  - Confirm `CPM` edge dash flow (`cpm-edge-animated`) stops under both toggles.
- **Done when**: no `0.01ms !important` global nuke remains, `data-motion="reduced"` drives both CSS and JS/WebGL reduced motion identically to OS preference, and gentle opacity/color feedback remains intact.
