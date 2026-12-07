# CVPR 2025 Author & Formatting Guidelines

- **Page Limit**: Maximum **8 pages** for the main manuscript body (excluding References and Appendices).
- **Double-Blind Anonymity**: Keep `\usepackage[review]{cvpr}` active with line numbers and anonymous `Paper ID ****`. Never leak author names, emails, affiliations, lab URLs, or funding grants.
- **Columns & Layout**: Standard two-column format (`10pt`, `letterpaper`). Prefer single-column figures (`\begin{figure}[t]`, `width=1.0\linewidth`) whenever details remain crisp; reserve `figure*` solely for panoramic overviews/tables spanning both columns, and always pair `\begin{figure*}` with `\end{figure*}`.
- **Tables**: Use `booktabs` (`\toprule`, `\midrule`, `\bottomrule`) placed cleanly before Conclusion, formatted to fit strictly within column or `\textwidth` bounds.
- **Cross-References & Packages**: Preserve `\usepackage[capitalize]{cleveref}` (never misspell `cleverref`) and keep all figures under `figures/`.
- **References & Appendix Order**: `\bibliographystyle{ieeenat_fullname}` + `\bibliography{references}` MUST precede `\appendix`.
