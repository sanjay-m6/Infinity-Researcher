# 004 — Convert dashboard chart bars and progress bars to GPU-composited transforms under 300ms

- **Status**: TODO
- **Commit**: `98f3251`
- **Severity**: HIGH
- **Category**: Performance / Easing & duration
- **Estimated scope**: 2 files (`DashboardAnalyticsCharts.tsx`, `DashboardTasksModule.tsx`)

## Problem

1. **Layout-property animations (`width` / `height`).**
   - `src/features/dashboard/components/DashboardAnalyticsCharts.tsx:204-208` animates topic bar `width` from `0` to `${Math.max(topic.pct, 4)}%` over `0.4s` (triggers layout + paint + composite every frame).
   - `src/features/dashboard/components/DashboardAnalyticsCharts.tsx:292-296` animates timeline column `height` from `0` to `${heightPercent}%` over `0.4s` (triggers layout + paint + composite every frame).
   - `src/features/dashboard/components/DashboardTasksModule.tsx:324-328` animates milestone progress `width` from `0` to `${progressPercent}%` over `0.4s` with built-in `"easeOut"`.
2. **Durations over 300ms UI budget + weak built-in `"easeOut"`.**
   - `DashboardAnalyticsCharts.tsx:207` and `:295` run `0.4s` (plus `idx * 0.05` stagger up to `0.65s` total) with Motion's default curve.
   - `DashboardAnalyticsCharts.tsx:358` animates the radial reading gauge SVG `strokeDashoffset` for `0.6s` with built-in `"easeOut"`.
   - `DashboardTasksModule.tsx:327` uses `duration: 0.4, ease: "easeOut"`.
3. **No explicit reduced-motion transform guard** on the bars/ring inside these two components (only relies on CSS nuke).

Verbatim current code:

```tsx
/* src/features/dashboard/components/DashboardAnalyticsCharts.tsx:203-215 — current */
          {/* Bar Track */}
          <div className="h-2 rounded-full bg-muted overflow-hidden relative">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(topic.pct, 4)}%` }}
              transition={{ duration: 0.4, delay: idx * 0.05 }}
              className={`h-full rounded-full transition-colors ${
                idx === 0
                  ? "bg-primary"
                  : idx === 1
                    ? "bg-foreground/50"
                    : idx === 2
                      ? "bg-foreground/30"
                      : "bg-muted-foreground/35"
              }`}
            />
          </div>
```

```tsx
/* src/features/dashboard/components/DashboardAnalyticsCharts.tsx:291-300 — current */
              <div className="w-full max-w-[32px] bg-muted rounded-t-md h-full max-h-[75px] flex items-end overflow-hidden">
                <motion.div
                  initial={{ height: 0 }}
                  animate={{ height: `${heightPercent}%` }}
                  transition={{ duration: 0.4, delay: idx * 0.05 }}
                  className={`w-full rounded-t-md ${
                    item.count > 0
                      ? "bg-primary group-hover:bg-primary-hover transition-colors"
                      : "bg-transparent"
                  }`}
                />
              </div>
```

```tsx
/* src/features/dashboard/components/DashboardAnalyticsCharts.tsx:346-361 — current */
            <motion.circle
              cx="50"
              cy="50"
              r="40"
              className="stroke-primary"
              strokeWidth="8"
              strokeDasharray="251.2"
              initial={{ strokeDashoffset: 251.2 }}
              animate={{
                strokeDashoffset:
                  251.2 - (251.2 * (readingData.completionRate || 0)) / 100,
              }}
              transition={{ duration: 0.6, ease: "easeOut" }}
              strokeLinecap="round"
              fill="none"
            />
```

```tsx
/* src/features/dashboard/components/DashboardTasksModule.tsx:322-329 — current */
        <div className="w-full h-2 rounded-full bg-muted overflow-hidden">
          <motion.div
            className="h-full bg-primary rounded-full"
            initial={{ width: 0 }}
            animate={{ width: `${progressPercent}%` }}
            transition={{ duration: 0.4, ease: "easeOut" }}
          />
        </div>
```

## Target

- Bars use `scaleX` (`w-full origin-left`) and `scaleY` (`h-full origin-bottom`) — **compositor-only** on `motion` v14.8.0 (≥ 14.2 hardware-accelerates independent `scaleX`/`scaleY` on HTML elements).
- Curve: `motionEase.out` (`[0.23, 1, 0.32, 1]`, or inline `[0.23, 1, 0.32, 1]` if plan `001` is not applied yet).
- Duration: `0.26s` (`260ms`) for bars with capped stagger `Math.min(idx * 0.035, 0.14)` (`35ms` per bar); `0.3s` (`300ms`) for the radial SVG ring.
- Reduced motion: call `useReducedMotionPreference()` and render `initial={false}` with `transition={{ duration: 0 }}` (no fill sweep movement).

```tsx
/* Topic bar — target */
            <motion.div
              initial={prefersReducedMotion ? false : { scaleX: 0 }}
              animate={{ scaleX: Math.max(topic.pct, 4) / 100 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : {
                      duration: 0.26,
                      delay: Math.min(idx * 0.035, 0.14),
                      ease: motionEase.out,
                    }
              }
              className={`h-full w-full origin-left rounded-full transition-colors ${
                /* unchanged color classes */
              }`}
            />
```

```tsx
/* Timeline column — target */
                <motion.div
                  initial={prefersReducedMotion ? false : { scaleY: 0 }}
                  animate={{ scaleY: heightPercent / 100 }}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0 }
                      : {
                          duration: 0.26,
                          delay: Math.min(idx * 0.035, 0.14),
                          ease: motionEase.out,
                        }
                  }
                  className={`w-full h-full origin-bottom rounded-t-md ${
                    /* unchanged color classes */
                  }`}
                />
```

```tsx
/* Reading gauge circle — target */
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { duration: 0.3, ease: motionEase.out }
              }
```

```tsx
/* Milestone progress bar — target */
          <motion.div
            className="h-full w-full origin-left bg-primary rounded-full"
            initial={prefersReducedMotion ? false : { scaleX: 0 }}
            animate={{ scaleX: progressPercent / 100 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { duration: 0.26, ease: motionEase.out }
            }
          />
```

## Repo conventions to follow

- `src/features/updater/UpdateSettingsCard.tsx:245` already uses `bg-primary transition-transform duration-200 origin-left` for a progress fill.
- `src/components/ui/Progress.tsx:29-34` already uses transform-based fill instead of `width`.
- `src/hooks/use-reduced-motion-preference.ts` provides `useReducedMotionPreference()`.
- `src/lib/animations/tokens.ts` exports `motionEase`.

## Steps

1. In `src/features/dashboard/components/DashboardAnalyticsCharts.tsx`:
   - Import `motionEase` from `../../../lib/animations/tokens` and `useReducedMotionPreference` from `../../../hooks/use-reduced-motion-preference`.
   - Call `const prefersReducedMotion = useReducedMotionPreference();` inside `DashboardAnalyticsCharts`.
   - Update the topic bar `motion.div` (lines 205-215) to `scaleX` + `w-full origin-left` per target above.
   - Update the timeline column `motion.div` (lines 292-300) to `scaleY` + `h-full origin-bottom` per target above.
   - Update the radial gauge `motion.circle` (lines 352-360): pass `initial={prefersReducedMotion ? false : { strokeDashoffset: 251.2 }}` and `transition` per target above.
2. In `src/features/dashboard/components/DashboardTasksModule.tsx`:
   - Import `motionEase` from `../../../lib/animations/tokens` and `useReducedMotionPreference` from `../../../hooks/use-reduced-motion-preference`.
   - Call `const prefersReducedMotion = useReducedMotionPreference();` inside `DashboardTasksModule`.
   - Update the milestone progress bar `motion.div` (lines 323-328) to `scaleX` + `w-full origin-left` per target above.

## Boundaries

- Do NOT modify the `DashboardAnalyticsCharts` tab-switcher `AnimatePresence` or tooltip class (tooltip dead class is in plan `002`).
- Do NOT remove `layout` from task rows in `DashboardTasksModule.tsx:443` here (tracked separately in finding #13).
- Do NOT change SVG geometry (`cx`, `cy`, `r`, `strokeDasharray`) or data calculations.
- Note on visual border-radius: `scaleX` slightly compresses the leading `rounded-full` cap on very small bars (`4%`); if that looks pinched in the feel check, report it rather than reverting to `width` — removing `rounded-full` from the inner fill while keeping `overflow-hidden rounded-full` on the outer track keeps caps clean.
- If lines have drifted since `98f3251`, STOP and report instead of improvising.

## Verification

- **Mechanical**:
  - Run `npm run typecheck && npm run lint && npm run test` — expect 0 errors and all tests passing.
- **Feel check**:
  - Open `Dashboard`, switch between `All in one`, `Topics`, `Timeline`, and `Progress` tabs, and check off a task in `DashboardTasksModule`.
  - In DevTools **Performance** panel, record switching tabs and confirm bar fills show no Layout/Recalculate Style thrashing per frame.
  - At **10% playback** in DevTools Animations panel, confirm bars scale cleanly from left/bottom with a crisp `260ms` deceleration, and check whether small `4%` topic bars look pinched (trim inner `rounded-full` if so, relying on track `overflow-hidden rounded-full`).
  - Toggle `prefers-reduced-motion: reduce` and confirm bars and the gauge appear immediately at their target values.
- **Done when**: no `width`/`height` animations remain in `DashboardAnalyticsCharts.tsx` or `DashboardTasksModule.tsx` progress fills, all durations are `<= 300ms` using `motionEase.out`, and checks pass.
