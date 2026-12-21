# Animation Improvement Plans

Generated from the read-only codebase motion audit at commit `98f3251`.

## Active Plans

| # | Plan | Severity | Category | Status |
| --- | --- | --- | --- | --- |
| 001 | [Unify easing tokens and replace `ease-in` exit curve](./001-unify-easing-tokens-and-fix-ease-in-exits.md) | HIGH | Easing & duration / Cohesion & tokens | DONE |
| 002 | [Replace dead `animate-in` classes with real compositor-only CSS transitions](./002-replace-dead-animate-in-classes.md) | HIGH | Physicality & origin / Purpose & frequency | DONE |
| 003 | [Fix `PageTransition` route stacking](./003-fix-page-transition-stacking.md) | HIGH | Performance / Interruptibility | DONE (entrance-only; immediate unmount) |
| 004 | [Convert dashboard chart bars and progress bars to GPU-composited transforms under 300ms](./004-gpu-composited-dashboard-charts-and-progress.md) | HIGH | Performance / Easing & duration | DONE |
| 005 | [Make `ToastContainer` interruptible with symmetric enter/exit transitions](./005-interruptible-toast-transitions.md) | HIGH | Interruptibility / Easing & duration | DONE |
| 006 | [Replace reduced-motion global nuke with gentler policy and wire `data-motion="reduced"`](./006-reduced-motion-gentler-policy-and-data-motion.md) | MEDIUM | Accessibility | DONE |

## Recommended Execution Order & Dependencies

1. **001** first — establishes canonical `--ease-out` / `--ease-in-out` / `--ease-drawer` CSS variables and `motionEase.out` / `motionEase.inOut` / `motionEase.drawer` TS tokens consumed by plans `002`–`006`.
2. **006** second — fixes reduced-motion plumbing (`data-motion="reduced"` + gentler opacity-preserving CSS) before adding new CSS/Motion transitions in `002`, `004`, and `005`.
3. **003**, **004**, **005** in parallel (disjoint files; each depends only on `001`, and `004`/`005` benefit from `006`).
4. **002** last — touches `src/styles/motion.css` (shared with `001` and `006`) plus 20 component/view files, including `DashboardAnalyticsCharts.tsx:222` (separate line from `004`).

## Deferred Audit Backlog (Not Yet Planned)

These vetted findings and missed opportunities can be turned into follow-up plans (`007+`) when desired:

- **#7 (MEDIUM)** — Trigger-matched `transform-origin` on `DropdownMenuContent` / `Tooltip` + instant-swap warmup for adjacent toolbar tooltips (`DropdownMenu.tsx:125-145`, `Tooltip.tsx:22-30`).
- **#8 (MEDIUM)** — Remove static `animate-pulse` dots/SVG in `AuthView.tsx:150,248` and `AuthIcons.tsx:62`; simplify stacked pulses in `DiscoverPaperAssistant.tsx:1478-1499`.
- **#10 (MEDIUM)** — Subtle `:active` press scale on `Button`/`IconButton`, tone `AnimatedIcon` hover/tap scales, gate hover motion with `@media (hover: hover) and (pointer: fine)` (`PdfRightPanel.tsx:573`, `AnimatedIcon.tsx:88-102`).
- **#11 (MEDIUM)** — Migrate demo-only `product-tour.tsx` from `framer-motion` → `motion/react` and transform-based positioning (plus consider removing redundant `framer-motion` and unused `gsap` from `package.json`).
- **#12 (MEDIUM)** — Tone down `components-primitives-avatar.tsx:205,230-235` (`800ms` bouncy tap squash + reduced-motion blink guard).
- **#13 (LOW)** — Gate `ParticleField.tsx:362-375` rAF loop when hidden/inactive/disabled; review `layout` prop on `DashboardTasksModule.tsx:443`.
- **#14 (LOW)** — Remove dead `transition-opacity` from `GlobalAiChatDrawer.tsx:252` (keeping Ctrl+J instant); respect reduced motion in `GlobalLoadingOverlay.tsx:76-92`; simplify `PageLoadingView.tsx:48-90` particle dots.
- **Missed opportunities**: wire enter/exit transitions on shared `Modal.tsx` & `Drawer.tsx`, `Sidebar.tsx` profile popover & sliding active rail indicator, `@starting-style` panel reveal on `TabsContent` (`Tabs.tsx:101-120`), and compositor sweep on indeterminate `Progress.tsx:29-31`.
