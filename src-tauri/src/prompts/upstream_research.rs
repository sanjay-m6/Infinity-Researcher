//! Prompt builders for the pluggable Upstream "Infinity Research" autonomous hypothesis
//! and experiment generation loop.

/// Builds prompt proposing the next structured scientific hypothesis + self-contained Python
/// simulation/benchmark experiment producing empirical logs and figures.
#[must_use]
pub fn build_upstream_hypothesis_prompt(
    topic: &str,
    seed_context: &str,
    iteration: usize,
    previous_findings: &str,
) -> (String, String) {
    let system = "You are an Autonomous AI Principal Investigator designing rigorous, falsifiable hypotheses and self-contained reproducible Python experiments (using `numpy` and `matplotlib`). Output valid JSON only.".to_string();

    let user = format!(
        r#"Research Topic: {topic}
Iteration: {iteration}
Seed Context / Constraints:
{seed_context}

Prior Iteration Results:
{previous_findings}

Design Iteration {iteration}:
1. Propose a focused mechanistic hypothesis (or refinement over prior iterations).
2. Write a clean, self-contained Python 3 script using standard libraries, `numpy`, and `matplotlib` (with `Agg` backend, no network calls, finishing within 15s) that executes real numerical simulations/benchmarks, prints structured quantitative metrics (means, stds, baseline comparisons, ablations) to STDOUT, and optionally saves a PNG plot to the current working directory.

Return ONLY valid JSON:
```json
{{
  "hypothesis": "...",
  "python_code": "import numpy as np\n..."
}}
```"#
    );

    (system, user)
}

/// Builds prompt synthesizing all upstream experiment runs cleanly into `idea.md` and
/// `experimental_log.md` ready for PaperOrchestra.
#[must_use]
pub fn build_upstream_synthesis_prompt(
    topic: &str,
    seed_context: &str,
    executed_logs_json: &str,
) -> (String, String) {
    let system = "You are a Principal Research Scientist distilling autonomous experiment transcripts into publication-grade `idea.md` and `experimental_log.md` Markdown specifications. Record ONLY exact observed numbers from execution logs—never invent results. Output valid JSON only.".to_string();

    let user = format!(
        r##"Synthesize the upstream research sessions below into two clean Markdown documents:
1. `idea_markdown` (`idea.md`): Problem motivation, core hypothesis, mathematical formulation, architecture/algorithm steps, and claimed contributions.
2. `experimental_log_markdown` (`experimental_log.md`): Datasets/benchmarks tested, baseline configurations, EXACT numerical metrics observed in STDOUT (tables & bullet lists), ablation studies, runtime/efficiency notes, and limitations.

Topic: {topic}
Seed Context: {seed_context}

Executed Experiment Logs:
{executed_logs_json}

Return ONLY valid JSON:
```json
{{
  "idea_markdown": "# Title Idea\\n...",
  "experimental_log_markdown": "# Experimental Log\\n..."
}}
```"##
    );

    (system, user)
}
