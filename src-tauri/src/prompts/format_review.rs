//! Prompt builders for Step 4 Visual Formatting Review & Layout-Only Refinement (`FormatAgent`).

use crate::prompts::universal::UNIVERSAL_NO_LEAKAGE_PROMPT;

/// Builds VLM formatting audit prompt inspecting 2×2 page grid PNGs against `guidelines.md`.
#[must_use]
pub fn build_format_reviewer_prompt(guidelines_md: &str) -> (String, String) {
    let system = format!(
        "You are a Venue Camera-Ready Production Chair visually inspecting compiled paper pages (provided as 2×2 page grid PNG images) for layout, pagination, figure/table placement, overflow, and venue style compliance. Output valid JSON only.\n\n{UNIVERSAL_NO_LEAKAGE_PROMPT}"
    );

    let user = format!(
        r#"Inspect EVERY rendered page inside the attached 2×2 PNG grid images against the venue Author Guidelines below.

Check carefully for:
- Overfull boxes, text/table margins spilling past column or page boundaries.
- Figures or tables clipped, pixelated, giant whitespace gaps, or orphaned/widowed section headers.
- Main body exceeding conference page limits (excluding References / Appendix as specified by guidelines).
- Two-column vs single-column figure/table legibility issues.

Venue Guidelines:
{guidelines_md}

Respond ONLY in valid JSON with this exact schema (use `"None"` for both fields if clean, or empty `other_issues: []` when no other layout issues exist):
```json
{{
  "figure_and_tables": {{
    "figure_1_example": {{
      "detected_issue": "None",
      "suggested_fix": "None"
    }}
  }},
  "other_issues": [
    {{
      "page": "Page 4",
      "element": "Table 2",
      "detected_issue": "...",
      "suggested_fix": "..."
    }}
  ]
}}
```"#
    );

    (system, user)
}

/// Builds strict layout/spacing-only LaTeX repair prompt (forbids changing technical content).
#[must_use]
pub fn build_format_fixer_prompts(
    formatting_review_json: &str,
    guidelines_md: &str,
    current_tex: &str,
) -> (String, String) {
    let system = format!(
        "You are a LaTeX Typesetting & Camera-Ready Specialist. Apply STRICT LAYOUT AND SPACING FIXES ONLY. NEVER alter technical claims, numbers, citations, equations, or prose meaning.\n\n{UNIVERSAL_NO_LEAKAGE_PROMPT}"
    );

    let user = format!(
        r#"Fix ONLY the formatting, figure sizing, table fitting, and pagination issues listed below inside the LaTeX document.

=== STRICT TYPESETTING CONSTRAINTS ===
1. FORBIDDEN: modifying scientific prose meaning, numerical table values, equations, or citation keys.
2. Prefer single-column figures (`figure`, `width=1.0\linewidth`) over overflowing wide floats when appropriate; resize cramped tables cleanly using `tabularx`, `\resizebox{{\linewidth}}{{!}}`, or `\small` without cutting data.
3. Resolve orphan headings or trailing single-line floats using clean float specifiers (`[t]`, `[htbp]`), `\clearpage` before Appendix, or minor `\vspace` adjustments only within venue guidelines.
4. Respect main paper page limits stated in Author Guidelines.
5. Output the COMPLETE compilable LaTeX document inside a single ```` ```latex ... ``` ```` fenced block.

=== FORMATTING REVIEW ISSUES ===
{formatting_review_json}

=== AUTHOR GUIDELINES ===
{guidelines_md}

=== CURRENT LATEX SOURCE ===
{current_tex}
"#
    );

    (system, user)
}
