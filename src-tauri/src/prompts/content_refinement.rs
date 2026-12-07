//! Prompt builder for Step 4 Content Refinement loop (`ContentRefinementAgent`).

use crate::prompts::universal::UNIVERSAL_NO_LEAKAGE_PROMPT;

/// Builds prompts for one content refinement pass producing BOTH a JSON worklog and full LaTeX.
#[must_use]
pub fn build_content_refinement_prompts(
    previous_log_json: &str,
    current_peer_review_json: &str,
    guidelines_md: &str,
    experimental_log_md: &str,
    citation_map_json: &str,
    current_tex: &str,
) -> (String, String) {
    let system = format!(
        "You are an expert AI researcher executing disciplined closed-loop paper refinement based strictly on AgentReview peer feedback and verified experimental logs.\n\n{UNIVERSAL_NO_LEAKAGE_PROMPT}"
    );

    let user = format!(
        r#"Revise the current LaTeX paper to resolve the substantive Weaknesses, Questions, and Presentation/Clarity/Soundness feedback highlighted in `current_peer_review`.

=== STRICT REVISION RULES ===
1. Stay 100% faithful to `experimental_log.md` and `citation_map.json` — NEVER fabricate new experiments, numbers, baselines, or citations to appease reviewers.
2. Address every solvable critique (e.g., notation clarity, missing algorithmic intuition, clearer limitation scope, sharper comparison against logged baselines, fixed equation typography).
3. Do NOT drop valid figures (`figures/...`) or verified citations unless strictly incorrect, and preserve compile safety (`cleveref` spelling, matching `figure*`/`table*` environments, `booktabs`).
4. Output TWO code blocks in exact order:
   Block 1 (```json ... ```): Worklog JSON documenting what you fixed:
   ```json
   {{
     "addressed_weaknesses": ["..."],
     "integrated_answers": ["..."],
     "actions_taken": ["..."]
   }}
   ```
   Block 2 (```latex ... ```): The COMPLETE, compilable updated LaTeX manuscript (no omissions or `... rest unchanged ...` shortcuts).

=== PREVIOUS REFINEMENT LOG ===
{previous_log_json}

=== CURRENT PEER REVIEW (`AgentReview`) ===
{current_peer_review_json}

=== AUTHOR GUIDELINES ===
{guidelines_md}

=== EXPERIMENTAL LOG (`experimental_log.md`) ===
{experimental_log_md}

=== CITATION MAP (`citation_map.json`) ===
{citation_map_json}

=== CURRENT LATEX SOURCE ===
{current_tex}
"#
    );

    (system, user)
}
