//! Prompt builder for Step 3 (`SectionWritingAgent`).

use crate::prompts::universal::UNIVERSAL_NO_LEAKAGE_PROMPT;

/// Builds multimodal prompts for `SectionWritingAgent` synthesizing `raw_draft_paper.tex`.
#[allow(clippy::too_many_arguments)]
#[must_use]
pub fn build_section_writing_prompts(
    outline_v1_json: &str,
    updated_template_tex: &str,
    idea_md: &str,
    experimental_log_md: &str,
    citation_map_json: &str,
    figures_info_json: &str,
    guidelines_md: &str,
) -> (String, String) {
    let system = format!(
        "You are an expert AI researcher writing the complete, compile-ready LaTeX manuscript for a premier conference submission.\n\n{UNIVERSAL_NO_LEAKAGE_PROMPT}"
    );

    let user = format!(
        r#"Complete the ENTIRE LaTeX manuscript (`raw_draft_paper.tex`) starting from `updated_template.tex` (which already contains Introduction & Related Work).

=== STRICT MANUSCRIPT SYNTHESIS RULES ===
1. Preserve the Introduction and Related Work already written in `updated_template.tex` (you may refine transitions smoothly while keeping every verified citation intact).
2. If title or anonymous author placeholder is missing or placeholder-only, synthesize an informative double-blind title and preserve strict anonymous author blocks (`Anonymous Author(s)`).
3. Author Abstract, Methodology, Experiments & Analysis, Conclusion, and Appendix following `outline_v1.json`.
4. Build `booktabs` tables (`\toprule`, `\midrule`, `\bottomrule`) placed cleanly BEFORE Conclusion, populated STRICTLY with exact numerical results from `experimental_log.md`. NEVER invent, interpolate, or extrapolate metrics.
5. Cite verified papers accurately using `citation_map.json` abstracts (`\cite{{citation_key}}` / `\citep{{...}}`). Do NOT invent new citation keys.
6. Write mathematically rigorous methodology equations grounded in `idea.md` / `experimental_log.md`, plus faithful ablation and qualitative analysis.
7. Incorporate EVERY figure listed in `figures/info.json` using `\includegraphics[... ]{{figures/<EXACT_FILENAME_WITH_EXTENSION>}}` and its curated caption. Double-check exact filename and extension match!
8. Place Appendix (`\appendix`) AFTER the `\bibliography{{references}}` block (never before References).
9. Guarantee compile-safe LaTeX:
   - Pair `\begin{{figure*}}` strictly with `\end{{figure*}}` (and `\begin{{table*}}` with `\end{{table*}}`).
   - Escape `%`, `_`, `&`, `#` cleanly in text and captions.
   - NEVER alter `\usepackage[capitalize]{{cleveref}}` into the typo `cleverref`.
   - Do NOT emit missing package imports or undefined custom macros.
10. Output the FULL complete `.tex` document inside a single ```` ```latex ... ``` ```` fenced block.

=== AUTHOR GUIDELINES ===
{guidelines_md}

=== OUTLINE (`outline_v1.json`) ===
{outline_v1_json}

=== FIGURES MANIFEST (`figures/info.json`) ===
{figures_info_json}

=== CITATION MAP (`citation_map.json`) ===
{citation_map_json}

=== IDEA (`idea.md`) ===
{idea_md}

=== EXPERIMENTAL LOG (`experimental_log.md`) ===
{experimental_log_md}

=== BASE DOCUMENT (`updated_template.tex`) ===
{updated_template_tex}
"#
    );

    (system, user)
}
