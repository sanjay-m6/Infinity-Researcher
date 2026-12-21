# 001 — Unify easing tokens and replace `ease-in` exit curve

- **Status**: TODO
- **Commit**: `98f3251`
- **Severity**: HIGH
- **Category**: Easing & duration / Cohesion & tokens
- **Estimated scope**: 9 files (CSS tokens, TS tokens, 5 callers, `UI_CONVENTIONS.md`)

## Problem

1. **Pure `ease-in` on UI exits.** Both `src/styles/motion.css:24` and `src/lib/animations/tokens.ts:31` define the exit curve as `cubic-bezier(0.4, 0, 1, 1)` (Material `ease-in`). `ease-in` starts slowly, delaying visual feedback right when the user clicks Close or navigates away. It is used on exits across `fadeVariants`, `subtleEntranceVariants`, `horizontalEntranceVariants`, `dropdownVariants`, `modalContentVariants`, `expandCollapseVariants`, `staggerItemVariants`, and `pageTransitionVariants` in `src/lib/animations/variants.ts`.
2. **Weak built-in curves and four conflicting curve families.**
   - `cubic-bezier(0.2, 0, 0, 1)` in `src/styles/motion.css:22,25`, `src/lib/animations/tokens.ts:29,34`, and `src/lib/theme-transition.ts:152,191`
   - `cubic-bezier(0, 0, 0.2, 1)` / `cubic-bezier(0.4, 0, 1, 1)` in `src/styles/motion.css:23-24` and `src/lib/animations/tokens.ts:31,33`
   - `cubic-bezier(0.22, 1, 0.36, 1)` in `src/styles/index.css:180,198-199`, `src/components/ui/SupportDonationModal.tsx:167`, `src/features/auth/AuthView.tsx:215`, and documented in `src/components/ui/UI_CONVENTIONS.md:23`
   - Built-in `"easeOut"` / `"easeInOut"` / `ease-out` in `src/components/icons/iconConfig.ts:66,75,79`, `src/components/icons/AnimatedIcon.tsx:118`, `src/lib/theme-transition.ts:191`, and `src/components/theme/ThemeSelector.tsx:127`

Verbatim excerpts:

```css
/* src/styles/motion.css:22-25 — current */
  --motion-ease-standard: cubic-bezier(0.2, 0, 0, 1);
  --motion-ease-enter: cubic-bezier(0, 0, 0.2, 1);
  --motion-ease-exit: cubic-bezier(0.4, 0, 1, 1);
  --motion-ease-emphasized: cubic-bezier(0.2, 0, 0, 1);
```

```ts
/* src/lib/animations/tokens.ts:27-36 — current */
export const motionEase = {
  /** Natural deceleration for elements appearing or settling into view */
  standard: [0.2, 0, 0, 1] as const,
  /** Fast entrance deceleration */
  enter: [0, 0, 0.2, 1] as const,
  /** Swift exit acceleration */
  exit: [0.4, 0, 1, 1] as const,
  /** Emphasized interaction curve */
  emphasized: [0.2, 0, 0, 1] as const,
} as const;
```

```css
/* src/styles/index.css:179-181 & 196-200 — current */
details.editorial-disclosure > summary .disclosure-chevron {
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
/* ... */
    transition:
      content-visibility 200ms allow-discrete,
      opacity 200ms cubic-bezier(0.22, 1, 0.36, 1),
      block-size 220ms cubic-bezier(0.22, 1, 0.36, 1);
```

```ts
/* src/components/icons/iconConfig.ts:63-81 — current */
  pulse: {
    repeat: Infinity,
    duration: 1.6,
    ease: "easeInOut",
  },
  spring: {
    type: "spring",
    stiffness: 400,
    damping: 25,
  },
  snappy: {
    duration: 0.18,
    ease: "easeOut",
  },
  expand: {
    duration: 0.22,
    ease: "easeInOut",
  },
} as const;
```

```tsx
/* src/components/icons/AnimatedIcon.tsx:115-120 — current */
        case "error-shake":
          animateProps = {
            animate: isAnimating ? { x: [-2, 2, -2, 2, 0] } : { x: 0 },
            transition: { duration: 0.35, ease: "easeInOut" },
          };
          break;
```

```tsx
/* src/components/ui/SupportDonationModal.tsx:167 — current */
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
```

```tsx
/* src/features/auth/AuthView.tsx:215 — current */
              transition={{ duration: reducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
```

```ts
/* src/lib/theme-transition.ts:152 & 190-191 — current */
        easing: "cubic-bezier(0.2, 0, 0, 1)",
/* ... */
    ripple.style.transition =
      "transform 400ms cubic-bezier(0.2, 0, 0, 1), opacity 400ms ease-out";
```

```tsx
/* src/components/theme/ThemeSelector.tsx:126-128 — current */
                className={cn(
                  "w-3.5 h-3.5 shrink-0 transition-transform duration-300 ease-out",
                  opt.value === "light" &&
```

## Target

Introduce the canonical curves in `src/styles/motion.css` and `src/lib/animations/tokens.ts` and alias all existing `--motion-ease-*` / `motionEase.*` keys so no caller breaks and **no exit uses `ease-in`**:

```css
/* canonical curves */
--ease-out: cubic-bezier(0.23, 1, 0.32, 1);        /* strong ease-out for UI enter/exit */
--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);    /* strong ease-in-out for on-screen movement */
--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);     /* iOS-like drawer curve */

/* backward-compatible aliases */
--motion-ease-standard: var(--ease-out);
--motion-ease-enter: var(--ease-out);
--motion-ease-exit: var(--ease-out);
--motion-ease-emphasized: var(--ease-out);
```

```ts
/* src/lib/animations/tokens.ts — target */
export const motionEase = {
  /** Strong ease-out for UI entrances, exits, and state transitions */
  out: [0.23, 1, 0.32, 1] as const,
  /** Strong ease-in-out for elements moving or morphing on screen */
  inOut: [0.77, 0, 0.175, 1] as const,
  /** Drawer slide curve */
  drawer: [0.32, 0.72, 0, 1] as const,
  /** Aliases mapped to the canonical curves so existing variants stay fast and consistent */
  standard: [0.23, 1, 0.32, 1] as const,
  enter: [0.23, 1, 0.32, 1] as const,
  exit: [0.23, 1, 0.32, 1] as const,
  emphasized: [0.23, 1, 0.32, 1] as const,
} as const;
```

*(Note: If the repository owner explicitly prefers keeping `UI_CONVENTIONS.md`'s `cubic-bezier(0.22, 1, 0.36, 1)`, swap every occurrence of `0.23, 1, 0.32, 1` below to `0.22, 1, 0.36, 1` before executing — do not mix both.)*

## Repo conventions to follow

- CSS motion custom properties live in `src/styles/motion.css`.
- JS/Motion tokens live in `src/lib/animations/tokens.ts` and are re-exported/consumed by `src/lib/animations/transitions.ts` and `src/lib/animations/variants.ts`.
- Exemplar: `src/lib/animations/transitions.ts:7-35` already composes presets solely from `motionDuration` and `motionEase` instead of inline arrays.
- Tailwind v4 arbitrary easing syntax works with CSS variables: `ease-[var(--ease-out)]`.

## Steps

1. Edit `src/styles/motion.css:22-25` to define `--ease-out: cubic-bezier(0.23, 1, 0.32, 1);`, `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);`, and `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);`, and alias `--motion-ease-standard`, `--motion-ease-enter`, `--motion-ease-exit`, and `--motion-ease-emphasized` to `var(--ease-out)`.
2. Edit `src/lib/animations/tokens.ts:27-36` to match the target `motionEase` object above (all UI enter/exit aliases set to `[0.23, 1, 0.32, 1]`, plus `out`, `inOut`, `drawer`).
3. Edit `src/styles/index.css:180,198-199` to replace `cubic-bezier(0.22, 1, 0.36, 1)` with `var(--ease-out)`.
4. Edit `src/components/icons/iconConfig.ts`: import `motionEase` from `../../lib/animations/tokens`; update `pulse.ease` and `expand.ease` to `motionEase.inOut`, and `snappy.ease` to `motionEase.out` (keep `spin.ease` as `"linear"` and `spring` untouched).
5. Edit `src/components/icons/AnimatedIcon.tsx`: import `motionEase` from `../../lib/animations/tokens`; change `error-shake` transition at line 118 from `{ duration: 0.35, ease: "easeInOut" }` to `{ duration: 0.28, ease: motionEase.inOut }` (stays under 300ms UI budget).
6. Edit `src/components/ui/SupportDonationModal.tsx`: import `motionEase` from `../../lib/animations/tokens`; change line 167 to `transition={{ duration: 0.2, ease: motionEase.out }}`.
7. Edit `src/features/auth/AuthView.tsx`: import `motionEase` from `../../lib/animations/tokens`; change line 215 to `transition={{ duration: reducedMotion ? 0 : 0.18, ease: motionEase.out }}`.
8. Edit `src/lib/theme-transition.ts:152` to use `"cubic-bezier(0.23, 1, 0.32, 1)"`, and line 191 to `"transform 400ms cubic-bezier(0.23, 1, 0.32, 1), opacity 400ms cubic-bezier(0.23, 1, 0.32, 1)"`.
9. Edit `src/components/theme/ThemeSelector.tsx:127` to replace `duration-300 ease-out` with `duration-200 ease-[var(--ease-out)]`.
10. Edit `src/components/ui/UI_CONVENTIONS.md:23` to update `cubic-bezier(0.22, 1, 0.36, 1)` to `cubic-bezier(0.23, 1, 0.32, 1)` and note `--ease-in-out` / `--ease-drawer` tokens in `src/styles/motion.css`.

## Boundaries

- Do NOT modify `src/lib/animations/variants.ts` exit durations or reduced-motion rules here (handled in plans `003` and `006`).
- Do NOT modify `index.html` boot splash CSS (out of scope; optional follow-up if aligning boot splash curve).
- Do NOT modify `DashboardAnalyticsCharts.tsx` or `DashboardTasksModule.tsx` here (handled in plan `004`).
- Do NOT modify `src/components/ui/components-primitives-avatar.tsx` (separate finding #12).
- Do NOT add new dependencies.
- If any line has drifted from the excerpt above since `98f3251`, STOP and report instead of improvising.

## Verification

- **Mechanical**:
  - Run `npm run typecheck && npm run lint && npm run test` — expect 0 errors and all tests passing.
  - Grep `src/` for `cubic-bezier(0.4, 0, 1, 1)` and `cubic-bezier(0.22, 1, 0.36, 1)` — expect 0 matches.
- **Feel check**:
  - Open and close `Dialog`, `DropdownMenu`, `SupportDonationModal`, and toggle login/signup in `AuthView`.
  - In DevTools Animations panel at **10% playback speed**, confirm exits begin moving **immediately** on the first frame (fast start, gentle settle) rather than easing in slowly before accelerating.
  - Confirm `ThemeSelector` icon rotation finishes crisply in 200ms with no trailing drift.
  - Toggle `prefers-reduced-motion` and confirm no unexpected regressions.
- **Done when**: all mechanical checks pass, zero `cubic-bezier(0.4, 0, 1, 1)` references remain in `src/`, and all listed callers use `--ease-out` / `--ease-in-out` / `motionEase`.
