# NeurIPS / Top-Tier ML Conference Statistical Plot Style Guide (PaperBanana)

1. **Colorblind-Safe Palettes**: Prefer Okabe-Ito or Tol muted palettes (`#0072B2`, `#D55E00`, `#009E73`, `#CC79A7`, `#E69F00`, `#56B4E9`) over saturated RGB primaries or rainbow colormaps. Reserve muted grays (`#7F8C8D`, `#B0BEC5`) for secondary baselines and emphasize the proposed method with rich navy/orange contrast and thicker stroke weight (`linewidth >= 2.0`).
2. **Typography & Scale**: Set figure fonts legible at single-column width (`10pt–12pt` base ticks, `11pt–13pt` bold/semibold axis labels, sans-serif DejaVu Sans / Arial). Avoid overlapping tick labels; rotate long categorical labels gracefully (`ha='right'`).
3. **Axes, Grids & Spines**: Remove top and right spines (`ax.spines['top'].set_visible(False)`), apply light dashed background gridlines (`alpha=0.25`, `linestyle='--'`), explicitly include measurement units in axis labels (`%`, `ms`, `GFLOPs`, `M Params`), and preserve crisp `#FFFFFF` canvas background.
4. **Annotations & Legends**: Place legends in uncluttered corners or cleanly above axes (`ncol=...`, `frameon=True`, subtle light frame) without covering curves or bars.
5. **Strict Grounding**: Plot ONLY verbatim numbers observed in `experimental_log.md`; include mean/std shaded bands or error bars whenever variance is recorded.
