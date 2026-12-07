# ICLR 2025 Author & Formatting Guidelines

- **Page Limit**: Up to **9–10 pages** for the main text body (exact limit of 10 pages excluding References, Ethics Statement, Reproducibility Statement, and Appendix).
- **Double-Blind Anonymity**: Keep `\iclrfinalcopy` commented out. Never leak author identities, laboratory names, code repository URLs containing usernames, or grant numbers.
- **Single-Column Width**: `iclr2025_conference.sty` uses a single-column (`5.5in` textwidth) format. Scale large figures cleanly to `0.85\linewidth`–`1.0\linewidth` and wrap wide tables with `\resizebox{\linewidth}{!}` or `tabularx` using `booktabs`.
- **Cross-References & Citations**: Use `\citep{...}` / `\citet{...}` cleanly with `iclr2025_conference.bst` and keep `\usepackage[capitalize]{cleveref}` valid.
- **Bibliography Order**: `\bibliography{references}` + `\bibliographystyle{iclr2025_conference}` must appear strictly before `\appendix`.
