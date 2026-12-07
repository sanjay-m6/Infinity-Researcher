//! Prompt builders for Step 2A (`HybridLiteratureAgent`: Discovery + Intro/Related Work synthesis).

use crate::prompts::universal::UNIVERSAL_NO_LEAKAGE_PROMPT;

/// Discovery prompt mode: `Targeted` (1 canonical reference) or `Exploration` (10–15 references).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiscoveryMode {
    Targeted,
    Exploration,
}

/// Builds a literature search discovery prompt returning JSON `DiscoveryResult`.
#[must_use]
pub fn build_discovery_prompt(
    section_name: &str,
    query: &str,
    mode: DiscoveryMode,
    cutoff_date: &str,
) -> (String, String) {
    let system = "You are a scientific literature verifier with web/scholarly search access. Only output verifiable peer-reviewed or arXiv papers with exact canonical titles published strictly before the research cutoff date. Output valid JSON only.".to_string();

    let count_instruction = match mode {
        DiscoveryMode::Targeted => {
            "Identify the single canonical seminal paper or technical report matching this citation hint (`1` candidate)."
        }
        DiscoveryMode::Exploration => {
            "Discover 10 to 15 high-impact, strictly relevant scholarly papers addressing this search direction."
        }
    };

    let user = format!(
        r#"Section / Task: {section_name}
Query / Hint: {query}
Research Cutoff (YYYY-MM): {cutoff_date}

Instructions:
- {count_instruction}
- Every returned paper MUST be published strictly BEFORE `{cutoff_date}` (do not return newer papers).
- Return exact paper titles as indexed in Semantic Scholar / Google Scholar.
- Return ONLY JSON in the following format:
```json
{{
  "section_name": "{section_name}",
  "candidates": [
    {{
      "title": "Exact Full Paper Title",
      "year": 2023,
      "reason": "Brief justification connecting this paper to the query"
    }}
  ]
}}
```"#
    );

    (system, user)
}

/// Builds the prompt to populate ONLY the Introduction and Related Work sections inside `template_tex`.
#[allow(clippy::too_many_arguments)]
#[must_use]
pub fn build_intro_related_work_writer_prompt(
    template_tex: &str,
    idea_md: &str,
    experimental_log_md: &str,
    outline_v1_json: &str,
    collected_papers_json: &str,
    min_citations: usize,
    cutoff_date: &str,
    guidelines_md: &str,
) -> (String, String) {
    let system = format!(
        "You are an expert AI research author drafting Publication-Grade Introduction and Related Work LaTeX sections.\n\n{UNIVERSAL_NO_LEAKAGE_PROMPT}"
    );

    let user = format!(
        r#"Modify the provided LaTeX template to write ONLY the **Introduction** and **Related Work** sections (leave Methodology, Experiments, Conclusion, and Appendix scaffolds intact for the downstream section writer, or keep clear placeholders).

=== STRICT RULES ===
1. Cite ONLY from the Verified Collected Papers list below (`\cite{{citation_key}}` / `\citep{{...}}` / `\citet{{...}}` compatible with the template bibliography style). NEVER invent citation keys or cite external unverified papers.
2. Cite AT LEAST `{min_citations}` unique papers from `collected_papers` across Introduction and Related Work (covering at least 90% of verified literature).
3. Research Cutoff (`{cutoff_date}`): Treat any paper dated close to or after `{cutoff_date}` solely as concurrent context if present—NEVER frame un-evaluated external papers as tested baselines unless explicitly measured in `experimental_log.md`.
4. NEVER introduce typos in packages or macros: NEVER alter `\usepackage[capitalize]{{cleveref}}` to `cleverref`. Keep all style macros and preamble packages valid.
5. Enforce strict double-blind anonymity (`Anonymous Author(s)` / no real author names, affiliations, emails, or acknowledgements).
6. Output the FULL LaTeX file enclosed inside a single ```` ```latex ... ``` ```` fenced block.

=== GUIDELINES ===
{guidelines_md}

=== IDEA (`idea.md`) ===
{idea_md}

=== EXPERIMENTAL LOG (`experimental_log.md`) ===
{experimental_log_md}

=== OUTLINE (`outline_v1.json`) ===
{outline_v1_json}

=== VERIFIED COLLECTED PAPERS ===
{collected_papers_json}

=== TEMPLATE (`template.tex`) ===
{template_tex}
"#
    );

    (system, user)
}
