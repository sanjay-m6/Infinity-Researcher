# Infinity Researcher — UI & UX Conventions

Every UI change in `src/` preserves all 12 theme presets ([theme-presets.ts](../../lib/theme-presets.ts)), semantic tokens ([tokens.css](../../styles/tokens.css)), Light/Dark modes, Tauri drag regions, and `prefers-reduced-motion`.

## 9-Pass Review Checklist (Apply in Order)

1. **Spacing** — Use the 4px grid (`p-1..p-8`, `gap-1..gap-6`, `space-y-1..space-y-6`). No fractional nudges (`py-0.2`, `p-4.5`, `space-y-3.5`). Sidebar rows: `32–36px` tall, `2–4px` gap. Cards: `20–24px` padding. Panels: `16px`. Pages: `24–32px`.
2. **Color** — Use semantic utilities mapped in [index.css](../../styles/index.css): `bg-background`, `bg-card`, `bg-popover`, `bg-surface-muted`, `border-border`, `text-foreground`, `text-muted-foreground`, `bg-primary`/`text-primary`, `bg-success-muted`/`text-success`, `bg-warning-muted`/`text-warning`, `bg-destructive-muted`/`text-destructive`, `bg-info-muted`/`text-info`, and `--paper-*`. Never hardcode `slate/indigo/emerald/amber/rose/sky/cyan` or raw hex outside `tokens.css`, `theme-presets.ts`, PDF highlights, CPM critical path, or purposeful chart series.
3. **Icons** — Lucide icons only (`16px` / `w-4 h-4`, `strokeWidth={1.5}`), inheriting text color. Zero Unicode emojis or decorative `Sparkles`.
4. **Copy** — Sentence case everywhere. No exclamation marks (`!`) in UI labels/toasts. No trailing periods on headers/buttons/captions. Zero unverified hype (`SOTA`, `world-class`, `unmatched`, `near-zero hallucination`, `state-of-the-art`).
5. **Type** — Weights `400` (`font-normal`), `500` (`font-medium`), and rare `600` (`font-semibold`). Never `font-black` or `font-extrabold`. Use `tabular-nums` on every KPI, byte count, duration, citation count, score, and date. Sentence case instead of `uppercase tracking-*` (except `<kbd>` and strict acronyms like `DOI`, `PDF`, `CPM`).
6. **Layout** — One primary scroll region per pane. Progressive-disclosure popovers over crowded multi-row toolbars. One upload/library panel per tool workspace (`ManuscriptUploadExtractPanel`).
7. **Details** — Nested radii (`rounded-md`/`lg` controls, `rounded-xl` cards/dialogs). Shared primitives only:
   - Overlays: `<Modal>`, `<Drawer>`, `<ConfirmDialog>`, `<Dialog>` (no hand-rolled `fixed inset-0` portals).
   - Feedback: `<EmptyState>`, `<ErrorState>`, `<ToastContainer>`.
   - Data display: `<Badge>`, `<StatusBadge>`, `<StatusIndicator>`, `<KpiStat>`, `<SectionHeader>`, `<SourceBadge>`.
8. **Visuals** — No decorative blobs, glowing orbs, spinning rings, or multi-hue gradients in app chrome. Reserve color for real content (PDF highlights, CPM critical path, charts with one leading accent + neutral ramp).
9. **Motion** — No `transition-all`, no `hover:scale-*`, no `animate-pulse/ping/bounce` on static elements. Use `transition-colors`, `transition-opacity`, or `transition-[transform,opacity]`, canonical tokens from [motion.css](../../styles/motion.css) (`--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`, `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`), respecting `prefers-reduced-motion` and `[data-motion="reduced"]`.

## Verification Command

```sh
node scripts/ui-audit.mjs
```
