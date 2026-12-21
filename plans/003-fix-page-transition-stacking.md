# 003 — Fix `PageTransition` route stacking with `mode="wait"`

- **Status**: TODO
- **Commit**: `98f3251`
- **Severity**: HIGH
- **Category**: Performance / Interruptibility
- **Estimated scope**: 2 files (`PageTransition.tsx`, `variants.ts`)

## Problem

In `src/components/animation/PageTransition.tsx:42-56`, `<AnimatePresence initial={false}>` wraps a single `<motion.div key={routeKey}>` with **no `mode="wait"`** and no absolute positioning on the exiting view. Whenever `activeSection` changes inside `AppShell.tsx:330-351`, the outgoing route and the incoming route are **both mounted in normal document flow simultaneously** for the duration of `exit` (`120ms`). That stacks two full pages vertically, doubles DOM/paint work during route switches, and causes a visible vertical layout jump when the exiting view unmounts.

```tsx
/* src/components/animation/PageTransition.tsx:42-56 — current */
  return (
    <AnimatePresence initial={false}>
      <motion.div
        key={routeKey}
        data-slot="page-transition"
        data-route={routeKey}
        initial="initial"
        animate="animate"
        exit="exit"
        variants={activeVariants}
        className={className}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
```

```ts
/* src/lib/animations/variants.ts:224-245 — current */
export const pageTransitionVariants: Variants = {
  initial: {
    opacity: 0,
    y: motionDistance.sm,
  },
  animate: {
    opacity: 1,
    y: 0,
    transition: {
      duration: motionDuration.normal,
      ease: motionEase.enter,
    },
  },
  exit: {
    opacity: 0,
    y: -motionDistance.xs,
    transition: {
      duration: motionDuration.fast,
      ease: motionEase.exit,
    },
  },
};
```

## Target

1. Use `<AnimatePresence mode="wait" initial={false}>` so only one route occupies normal flow at a time (matching `DashboardAnalyticsCharts.tsx:504` in this same repo).
2. Tighten the route exit duration to `0.09` (`90ms`) with `ease: motionEase.exit` (which plan `001` sets to `[0.23, 1, 0.32, 1]`) and entrance to `0.16` (`160ms`) so total route-switch latency stays brisk (`250ms` ≤ `300ms` UI budget).

```tsx
/* src/components/animation/PageTransition.tsx — target */
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={routeKey}
        data-slot="page-transition"
        data-route={routeKey}
        initial="initial"
        animate="animate"
        exit="exit"
        variants={activeVariants}
        className={className}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
```

```ts
/* src/lib/animations/variants.ts — target */
export const pageTransitionVariants: Variants = {
  initial: {
    opacity: 0,
    y: motionDistance.sm,
  },
  animate: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.16,
      ease: motionEase.enter,
    },
  },
  exit: {
    opacity: 0,
    y: -motionDistance.xs,
    transition: {
      duration: 0.09,
      ease: motionEase.exit,
    },
  },
};
```

## Repo conventions to follow

- `src/features/dashboard/components/DashboardAnalyticsCharts.tsx:504` already uses `<AnimatePresence mode="wait">` for tab swaps.
- Motion primitives in `src/components/animation/` import directly from `"motion/react"` and consume variants from `src/lib/animations/variants.ts`.
- Persistent screens in `AppShell.tsx` (`discover`, `paper_orchestra`, `publish_guide`, `ai_hub`) already bypass `PageTransition`; do not change that.

## Steps

1. Edit `src/components/animation/PageTransition.tsx:43` to add `mode="wait"` to `<AnimatePresence mode="wait" initial={false}>`.
2. Edit `src/lib/animations/variants.ts:224-245` to set `animate.transition.duration` to `0.16` and `exit.transition.duration` to `0.09`. (If plan `001` has not yet been applied, also set `ease: [0.23, 1, 0.32, 1]` on both `animate.transition` and `exit.transition` so exit does not use `ease-in`.)
3. Check whether any unit test mocks or asserts simultaneous DOM mounting during route transitions in `PageTransition`; update none unless a test explicitly verifies the buggy overlapping behavior.

## Boundaries

- Do NOT modify `src/components/layout/AppShell.tsx`.
- Do NOT modify `pageTransitionReducedMotionVariants` in this plan (handled in plan `006`).
- Do NOT wrap `discover`, `paper_orchestra`, `publish_guide`, or `ai_hub` in `PageTransition`.
- If lines have drifted since `98f3251`, STOP and report instead of improvising.

## Verification

- **Mechanical**:
  - Run `npm run typecheck && npm run lint && npm run test` — expect 0 errors and all tests passing.
- **Feel check**:
  - Click rapidly between `Dashboard` → `My Library` → `Collections` → `Settings` → `Research Projects`.
  - Confirm **only one route container** renders inside `<main>` at any frame (inspect Elements panel or record DevTools Performance trace at 10% playback in Animations panel).
  - Confirm there is zero vertical scroll jump or double-stacked content during switches.
  - **Latency check**: spam-click 4 sidebar tabs in under 1 second. If the `90ms` exit wait ever feels sluggish for 100+/day power navigation, flag it — the honest alternative is dropping `exit` entirely and animating entrance only (`opacity: 0 → 1`, `y: 4 → 0`, `140ms`).
- **Done when**: `<AnimatePresence mode="wait" initial={false}>` is in place, total transition duration is `<= 250ms`, tests pass, and no double-stacking occurs during navigation.
