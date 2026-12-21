# 002 — Replace dead `animate-in` classes with real compositor-only CSS transitions

- **Status**: TODO
- **Commit**: `98f3251`
- **Severity**: HIGH
- **Category**: Physicality & origin / Purpose & frequency
- **Estimated scope**: 21 files (`src/styles/motion.css` + 20 components/views, 29 class sites)

## Problem

Twenty files use `tailwindcss-animate` / `tw-animate-css` utility classes (`animate-in`, `fade-in`, `fade-in-0`, `zoom-in-95`, `slide-in-from-top-1`), totaling **29 occurrences**. Neither `tailwindcss-animate` nor `tw-animate-css` is installed in `package.json`, and no matching rules exist in `src/styles/`. Every class is **dead CSS** that renders zero animation.

Because of frequency gating, not every site should gain an animation:
- **Remove dead classes outright (no extra animation)** on the 10 full-view roots (already wrapped in `PageTransition` or tab switches) and 1 loading skeleton root.
- **Replace with real, compositor-only `@starting-style` transitions** (using `transform` + `opacity` and `var(--ease-out)`) on tooltips, popovers, inline alerts, onboarding step panels, drawers, and overlays.

Verbatim occurrences across all 20 files:

**Group A — Define real CSS utilities in `src/styles/motion.css` and replace on UI feedback / overlays / popovers (16 sites):**

```tsx
/* src/components/ui/Tooltip.tsx:58-61 — current */
          className={cn(
            "absolute z-50 overflow-hidden rounded-md bg-foreground px-2.5 py-1 text-[11px] font-medium text-background shadow-md animate-in fade-in-0 zoom-in-95 pointer-events-none whitespace-nowrap",
            sideStyles,
            className
```

```tsx
/* src/components/pdf-viewer/TextSelectionMenu.tsx:53 — current */
      className="z-50 flex items-center bg-popover text-popover-foreground rounded-xl shadow-lg dark:shadow-none p-1 gap-1 border border-border animate-in fade-in zoom-in-95 duration-150 select-none"
```

```tsx
/* src/features/dashboard/components/DashboardAnalyticsCharts.tsx:222 — current */
            <div className="absolute left-0 bottom-full mb-2 z-20 w-72 p-3 rounded-lg bg-popover text-popover-foreground text-xs shadow-md border border-border pointer-events-auto animate-in fade-in duration-100">
```

```tsx
/* src/components/feedback/SuccessMessage.tsx:22 — current */
        "flex items-start gap-3 rounded-xl border border-success/30 bg-success/10 p-4 text-foreground transition-colors animate-in fade-in duration-200",
```

```tsx
/* src/components/forms/ValidationMessage.tsx:26 — current */
        "flex items-center gap-1.5 text-xs text-destructive font-medium mt-1 animate-in fade-in duration-150",
```

```tsx
/* src/features/feedback/FeedbackCenterModal.tsx:859 — current */
            <div className="p-3 rounded-lg bg-destructive-muted border border-destructive/25 text-destructive text-xs flex items-center justify-between gap-2 animate-in fade-in slide-in-from-top-1 duration-150">
```

```tsx
/* src/features/settings/components/AppearanceSettingsView.tsx:215 — current */
        <div className="p-3.5 rounded-xl border border-primary/40 bg-primary/10 flex flex-col sm:flex-row items-center justify-between gap-3 animate-in fade-in duration-200">
```

```tsx
/* src/features/discover/DiscoverPaperAssistant.tsx:1472 — current */
              <div className="flex flex-col items-start space-y-1 w-full animate-in fade-in duration-200">
```

```tsx
/* src/features/citation-checker/components/ReferenceInspectorDrawer.tsx:37-38 — current */
    <div className="fixed inset-0 z-50 overflow-hidden bg-background/40 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
      <div className="w-full max-w-lg bg-card border-l border-border h-full flex flex-col shadow-2xl">
```

```tsx
/* src/features/writing-workspace/components/RevisionHistoryDrawer.tsx:24-25 — current */
    <div className="fixed inset-0 z-50 overflow-hidden bg-background/40 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
      <div className="w-full max-w-md bg-card border-l border-border h-full flex flex-col shadow-2xl">
```

```tsx
/* src/features/discover/DiscoverView.tsx:4572-4576 — current */
            className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6 bg-background/75 backdrop-blur-md animate-in fade-in select-none"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-card border border-border rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl my-auto select-text"
```

```tsx
/* src/features/discover/DiscoverView.tsx:4652-4656 — current */
            className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6 bg-background/75 backdrop-blur-md animate-in fade-in select-none"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-card rounded-2xl border border-border shadow-2xl max-w-2xl w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto my-auto select-text"
```

```tsx
/* src/features/onboarding/OnboardingWizard.tsx:175-177 — current */
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/55 animate-in fade-in duration-200 select-none"
    >
      <div className="w-full max-w-2xl bg-card border border-border rounded-xl shadow-lg dark:shadow-none overflow-hidden flex flex-col max-h-[92vh]">
```

Plus the 6 step panels inside `src/features/onboarding/OnboardingWizard.tsx`:
- Line 303: `<div className="space-y-6 animate-in fade-in duration-150">`
- Line 370: `<div className="space-y-4 animate-in fade-in duration-150">`
- Line 472: `<div className="space-y-4 animate-in fade-in duration-150">`
- Line 551: `<div className="space-y-4 animate-in fade-in duration-150">`
- Line 638: `<div className="space-y-4 animate-in fade-in duration-150">`
- Line 762: `<div className="space-y-5 animate-in fade-in duration-150 text-center py-2">`

**Group B — Remove dead classes (no redundant double-entrance on views wrapped by `PageTransition` — 10 sites):**
- `src/features/activity/ActivityView.tsx:70`: `className="space-y-6 animate-in fade-in duration-200"`
- `src/features/collections/CollectionsView.tsx:105`: `className="space-y-6 animate-in fade-in duration-200"`
- `src/features/collections/CollectionsView.tsx:225`: `className="space-y-6 animate-in fade-in duration-200"`
- `src/features/dashboard/DashboardView.tsx:179`: `className="space-y-8 animate-in fade-in duration-150"`
- `src/features/dashboard/DashboardView.tsx:226`: `className="space-y-6 animate-in fade-in duration-200"`
- `src/features/downloads/DownloadsView.tsx:534`: `className="space-y-6 animate-in fade-in duration-200"`
- `src/features/library/LibraryView.tsx:499`: `className="space-y-6 animate-in fade-in duration-200"`
- `src/features/projects/cpm/CPMDashboard.tsx:109`: `className="space-y-4 animate-in fade-in duration-200"`
- `src/features/settings/SettingsView.tsx:492`: `className="space-y-6 w-full max-w-7xl mx-auto animate-in fade-in duration-200"`
- `src/features/sources/SourcesView.tsx:340`: `className="space-y-6 animate-in fade-in duration-200"`

*(Check count: 13 in Group A above + 6 OnboardingWizard step panels = 19; + 10 in Group B = **29 occurrences** across 20 files.)*

## Target

Add compositor-only, reduced-motion-safe `@starting-style` transition classes in `src/styles/motion.css` (requires `--ease-out` and `--ease-drawer` from plan `001` — if plan `001` is not applied yet, declare `--ease-out: cubic-bezier(0.23, 1, 0.32, 1);` and `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);`):

```css
/* Mount entrance utilities — @starting-style transitions (interruptible, compositor-only) */
.motion-enter-popover {
  opacity: 1;
  transform: scale(1);
  transition:
    opacity 150ms var(--ease-out),
    transform 150ms var(--ease-out);
  @starting-style {
    opacity: 0;
    transform: scale(0.95);
  }
}

.motion-enter-fade {
  opacity: 1;
  transform: translateY(0);
  transition:
    opacity 180ms var(--ease-out),
    transform 180ms var(--ease-out);
  @starting-style {
    opacity: 0;
    transform: translateY(4px);
  }
}

.motion-enter-backdrop {
  opacity: 1;
  transition: opacity 200ms var(--ease-out);
  @starting-style {
    opacity: 0;
  }
}

.motion-enter-modal {
  opacity: 1;
  transform: scale(1) translateY(0);
  transition:
    opacity 220ms var(--ease-out),
    transform 220ms var(--ease-out);
  @starting-style {
    opacity: 0;
    transform: scale(0.96) translateY(8px);
  }
}

.motion-enter-drawer-right {
  opacity: 1;
  transform: translateX(0);
  transition:
    opacity 260ms var(--ease-drawer),
    transform 260ms var(--ease-drawer);
  @starting-style {
    opacity: 0;
    transform: translateX(100%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .motion-enter-popover,
  .motion-enter-fade,
  .motion-enter-modal,
  .motion-enter-drawer-right {
    transform: none;
    transition: opacity 150ms var(--ease-out);
    @starting-style {
      opacity: 0;
      transform: none;
    }
  }
}
```

## Repo conventions to follow

- Central CSS animation utilities live in `src/styles/motion.css` (imported by `src/styles/index.css:3`).
- `src/styles/index.css:187-205` already uses modern Chromium/WebView2 CSS features (`interpolate-size`, `::details-content`) inside `@media (prefers-reduced-motion: no-preference)`.
- Keep existing `cn(...)` / Tailwind spacing/color tokens intact.
- For `TextSelectionMenu.tsx`, note line 51 already applies an inline `transform: "translate(-50%, -100%) translateY(-10px)"` — wrap or use `translate` / `scale` independent properties (DO NOT overwrite its inline `transform`!).

## Steps

1. Add the utilities above (plus the `[data-motion="reduced"]` mirror matching the `@media (prefers-reduced-motion: reduce)` block) to the end of `src/styles/motion.css`.
2. **Preserve `TextSelectionMenu` positioning**: in `src/components/pdf-viewer/TextSelectionMenu.tsx:53`, replace `animate-in fade-in zoom-in-95 duration-150` with a separate inner wrapper or CSS rule using the independent `scale` property (`scale: 1` → `@starting-style { scale: 0.95; opacity: 0; }`, `origin-bottom`) so the inline `transform: translate(-50%, -100%) translateY(-10px)` is never clobbered.
3. Replace dead classes with `motion-enter-popover` on:
   - `src/components/ui/Tooltip.tsx:59` (also remove `duration-*` if any; leave `origin-*` alignment to finding #7 or set `origin-bottom`/`top`/`left`/`right` only if doing #7 too).
   - `src/features/dashboard/components/DashboardAnalyticsCharts.tsx:222` (replace `animate-in fade-in duration-100`).
4. Replace dead classes with `motion-enter-fade` on:
   - `src/components/feedback/SuccessMessage.tsx:22` (replace `animate-in fade-in duration-200`).
   - `src/components/forms/ValidationMessage.tsx:26` (replace `animate-in fade-in duration-150`).
   - `src/features/feedback/FeedbackCenterModal.tsx:859` (replace `animate-in fade-in slide-in-from-top-1 duration-150`).
   - `src/features/settings/components/AppearanceSettingsView.tsx:215` (replace `animate-in fade-in duration-200`).
   - `src/features/discover/DiscoverPaperAssistant.tsx:1472` (replace `animate-in fade-in duration-200`).
   - `src/features/onboarding/OnboardingWizard.tsx:303,370,472,551,638,762` (replace `animate-in fade-in duration-150` — also add `key={currentStep}` on the active step wrapper only if needed, though each step is already a separate conditional branch).
5. Replace dead backdrop/panel classes on drawers & modals:
   - `src/features/citation-checker/components/ReferenceInspectorDrawer.tsx:37-38`: replace `animate-in fade-in duration-200` on line 37 with `motion-enter-backdrop`, and add `motion-enter-drawer-right` to line 38's panel `<div>`.
   - `src/features/writing-workspace/components/RevisionHistoryDrawer.tsx:24-25`: replace `animate-in fade-in duration-200` on line 24 with `motion-enter-backdrop`, and add `motion-enter-drawer-right` to line 25's panel `<div>`.
   - `src/features/discover/DiscoverView.tsx:4572-4576`: replace `animate-in fade-in` on line 4572 with `motion-enter-backdrop`, and add `motion-enter-modal` to line 4576's inner card `<div>`.
   - `src/features/discover/DiscoverView.tsx:4652-4656`: replace `animate-in fade-in` on line 4652 with `motion-enter-backdrop`, and add `motion-enter-modal` to line 4656's inner card `<div>`.
   - `src/features/onboarding/OnboardingWizard.tsx:175-177`: replace `animate-in fade-in duration-200` on line 175 with `motion-enter-backdrop`, and add `motion-enter-modal` to line 177's inner card `<div>`.
6. Remove `animate-in fade-in duration-200` / `duration-150` (Group B, leaving all other classes untouched) from all 10 sites:
   - `src/features/activity/ActivityView.tsx:70`
   - `src/features/collections/CollectionsView.tsx:105` and `:225`
   - `src/features/dashboard/DashboardView.tsx:179` and `:226`
   - `src/features/downloads/DownloadsView.tsx:534`
   - `src/features/library/LibraryView.tsx:499`
   - `src/features/projects/cpm/CPMDashboard.tsx:109`
   - `src/features/settings/SettingsView.tsx:492`
   - `src/features/sources/SourcesView.tsx:340`

## Boundaries

- Do NOT install `tailwindcss-animate` or `tw-animate-css`.
- Do NOT convert these components to `motion/react` (cheapest tool that works: CSS `@starting-style` transitions).
- Do NOT add exit animations to components that currently unmount immediately via `if (!isOpen) return null` — keep scope strictly to replacing dead entrance classes.
- Do NOT alter `TextSelectionMenu.tsx` positioning coordinates or inline `transform`.
- If any line has drifted since `98f3251`, STOP and report instead of improvising.

## Verification

- **Mechanical**:
  - Grep `src/` for `animate-in|animate-out|fade-in-|zoom-in-|slide-in-` — expect **0 matches**.
  - Run `npm run typecheck && npm run lint && npm run test && npm run build` — expect 0 errors.
- **Feel check**:
  - Hover a sidebar `Tooltip`, select text in the PDF viewer (`TextSelectionMenu`), open `ReferenceInspectorDrawer` / `RevisionHistoryDrawer`, open `OnboardingWizard` and step 1 → 2 → 3, trigger a validation error in `FeedbackCenterModal`.
  - Confirm `TextSelectionMenu` stays centered directly above the selected text (not shifted by the scale animation).
  - In DevTools Animations panel at **10% playback**, confirm tooltips/popovers scale from `0.95 → 1` with opacity fade (never `scale(0)`), and right drawers slide cleanly from `translateX(100%) → 0`.
  - Toggle `prefers-reduced-motion: reduce` and confirm transforms are dropped while the 150ms opacity fade remains.
- **Done when**: zero dead `animate-in`/`fade-in`/`zoom-in`/`slide-in` classes remain in `src/`, build passes, and all feel checks pass in Tauri/Chromium WebView2.
