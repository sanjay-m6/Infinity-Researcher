//! Prompt builder for Step 1 (`OutlineAgent`).

use crate::prompts::universal::UNIVERSAL_NO_LEAKAGE_PROMPT;

/// Builds the full system and user prompts for `OutlineAgent`.
#[must_use]
pub fn build_outline_prompts(
    idea_md: &str,
    experimental_log_md: &str,
    template_tex: &str,
    guidelines_md: &str,
    cutoff_date: &str,
) -> (String, String) {
    let system = format!(
        "You are a Principal ML Research Architect preparing an executable blueprint for an automated top-tier conference paper submission.\n\n{UNIVERSAL_NO_LEAKAGE_PROMPT}"
    );

    let user = format!(
        r#"Design a comprehensive structured research outline JSON (`outline.json`) from the session materials below.

=== RESEARCH CUTOFF DATE ===
{cutoff_date} (YYYY-MM). Do NOT target or plan comparisons against competitors published on or after this cutoff date unless explicitly evaluated inside `experimental_log.md`.

=== AUTHOR GUIDELINES ===
{guidelines_md}

=== LATEX TEMPLATE SKELETON ===
{template_tex}

=== RESEARCH IDEA (`idea.md`) ===
{idea_md}

=== EXPERIMENTAL LOG (`experimental_log.md`) ===
{experimental_log_md}

=== MANDATORY ARCHITECTURAL RULES ===
1. `plotting_plan` (Plotting & Visualization Plan):
   - Identify essential quantitative plots and technical diagrams strictly justified by the session files.
   - `figure_id`: semantic snake_case identifier (e.g., `architecture_overview`, `ablation_accuracy`). MUST NOT contain the word "figure" (case-insensitive).
   - `plot_type`: strictly `"plot"` or `"diagram"`.
   - `data_source`: strictly `"idea.md"`, `"experimental_log.md"`, or `"both"`.
   - `aspect_ratio`: strictly one of `"1:1"`, `"1:4"`, `"2:3"`, `"3:2"`, `"3:4"`, `"4:1"`, `"4:3"`, `"4:5"`, `"5:4"`, `"9:16"`, `"16:9"`, `"21:9"`.

2. `intro_related_work_plan` (Strict Separation of Introduction vs. Related Work):
   - `introduction_strategy`: macro research framing targeting 10–20 foundational papers, classic surveys, and high-level impact context. `problem_gap_hypothesis` MUST stay strictly scoped to the datasets and evaluation regime present in `experimental_log.md`. Provide `search_directions` (3–6 focused queries).
   - `related_work_strategy`: micro technical baseline investigation targeting 30–50 relevant works partitioned into 2–4 distinct `methodology_cluster` subsections. Each subsection needs `subsection_title`, `methodology_cluster`, `sota_investigation_mission`, `limitation_hypothesis`, `limitation_search_queries` (pre-cutoff queries only, zero fabricated competitors), and `bridge_to_our_method`.

3. `section_plan` (Abstract, Methodology, Experiments, Conclusion, Appendix):
   - NEVER create orphaned subsections: if subsection `X.1` exists inside a section, `X.2` MUST also exist (or keep the section as 1 self-contained subsection list only if >=2 subsections or single cohesive plan item—specifically enforce paired subsections whenever splitting).
   - Every proposed equation, loss term, or architectural component inside `content_bullets` MUST explicitly trace back to `idea.md` or `experimental_log.md`.
   - Generate EXHAUSTIVE `citation_hints` for EVERY baseline, dataset, evaluation metric, optimizer, backbone architecture, or classical technique mentioned in `idea.md` / `experimental_log.md`. Format each hint strictly as `"Author (Exact Title)"` or `"research paper or technical report introducing '[Exact Name]'"`.

=== REQUIRED JSON OUTPUT SCHEMA ===
Respond with ONLY a valid JSON object matching this exact schema (wrapped in ```json ... ```):
```json
{{
  "plotting_plan": [
    {{
      "figure_id": "method_architecture",
      "title": "Overview of ...",
      "plot_type": "diagram",
      "data_source": "idea.md",
      "objective": "Illustrate ...",
      "aspect_ratio": "16:9"
    }}
  ],
  "intro_related_work_plan": {{
    "introduction_strategy": {{
      "hook_hypothesis": "...",
      "problem_gap_hypothesis": "...",
      "search_directions": ["query 1", "query 2"]
    }},
    "related_work_strategy": {{
      "overview": "...",
      "subsections": [
        {{
          "subsection_title": "...",
          "methodology_cluster": "...",
          "sota_investigation_mission": "...",
          "limitation_hypothesis": "...",
          "limitation_search_queries": ["query 1"],
          "bridge_to_our_method": "..."
        }}
      ]
    }}
  }},
  "section_plan": [
    {{
      "section_title": "Methodology",
      "subsections": [
        {{
          "subsection_title": "Problem Formulation",
          "content_bullets": ["..."],
          "citation_hints": ["research paper or technical report introducing 'AdamW'"]
        }},
        {{
          "subsection_title": "Proposed Architecture",
          "content_bullets": ["..."],
          "citation_hints": []
        }}
      ]
    }}
  ]
}}
```"#
    );

    (system, user)
}
