//! Prompt builders for all 4 Automated Evaluators (`AgentReview`, `CitationF1`,
//! `LitReviewQuality`, and `SideBySide`).

/// Builds persona system instruction matching `AgentReview` (`is_knowledgeable`,
/// `is_responsible`, `is_benign`).
#[must_use]
pub fn build_reviewer_persona_prompt(
    is_knowledgeable: bool,
    is_responsible: bool,
    is_benign: bool,
) -> String {
    let knowledge_desc = if is_knowledgeable {
        "You are deeply knowledgeable in modern machine learning, computer vision, NLP, theory, and experimental methodology."
    } else {
        "You only possess basic surface-level familiarity with this subfield."
    };
    let resp_desc = if is_responsible {
        "You are conscientious and thorough: you verify every claim against the experiments, check math assumptions, and substantiate every score with concrete page/section evidence."
    } else {
        "You skim manuscripts rapidly without deep verification."
    };
    let benign_desc = if is_benign {
        "You are fair, constructive, and impartial, judging work on scientific merit and evidence rather than harsh cynicism or arbitrary nitpicking."
    } else {
        "You hold an adversarial, hyper-critical bar and penalize minor flaws heavily."
    };

    format!(
        "You are an independent peer reviewer serving on a premier ML conference program committee (ICLR / CVPR / NeurIPS).\n{knowledge_desc}\n{resp_desc}\n{benign_desc}"
    )
}

/// Builds individual reviewer evaluation prompt with exact PaperOrchestra rubrics (`1/3/5/6/8/10`).
#[must_use]
pub fn build_agent_review_prompt(guidelines_context: Option<&str>) -> String {
    let extra = guidelines_context
        .filter(|s| !s.trim().is_empty())
        .map(|g| format!("\nVenue Context / Guidelines:\n{g}\n"))
        .unwrap_or_default();

    format!(
        r#"Evaluate the attached research paper PDF thoroughly and produce a structured official peer review.{extra}

=== EXACT OVERALL SCORING RUBRIC ===
- `10`: Award quality (top 2% of accepted papers) — breakthrough formulation, air-tight proofs/experiments, benchmark-defining clarity.
- `8`: Strong accept (top 10% of accepted papers) — clear novel insight, solid thorough empirical validation, well-written.
- `6`: Weak accept / Solid moderate paper — competent contribution and experiments with minor fixable gaps.
- `5`: Borderline / Leaning reject — major methodological, clarity, or empirical validation issues outweigh current strengths.
- `3`: Reject (marginal) — thin technical contribution, unconvincing experiments, or serious flaws.
- `1`: Strong reject — fundamentally flawed, incomplete, or not publishable.

=== SUB-AXES ===
- `Originality` (1–4), `Quality` (1–4), `Clarity` (1–4), `Significance` (1–4)
- `Soundness` (1–4), `Presentation` (1–4), `Contribution` (1–4)
- `Overall` (integer 1–10)
- `Confidence` (integer 1–5)
- `Ethical Concerns` (boolean `true` or `false`)
- `Decision`: strictly `"Accept"` or `"Reject"`

Respond ONLY with valid JSON inside ```json ... ``` matching ALL 16 keys exactly:
```json
{{
  "Summary": "...",
  "Strengths": ["..."],
  "Weaknesses": ["..."],
  "Originality": 3,
  "Quality": 3,
  "Clarity": 3,
  "Significance": 3,
  "Questions": ["..."],
  "Limitations": ["..."],
  "Ethical Concerns": false,
  "Soundness": 3,
  "Presentation": 3,
  "Contribution": 3,
  "Overall": 6,
  "Confidence": 4,
  "Decision": "Accept"
}}
```"#
    )
}

/// Builds Area Chair meta-review synthesis prompt over N ensemble reviews.
#[must_use]
pub fn build_meta_review_prompt(ensemble_reviews_json: &str) -> (String, String) {
    let system = "You are a Senior Area Chair synthesizing multiple independent program-committee peer reviews into one authoritative meta-review JSON.".to_string();
    let user = format!(
        r#"Synthesize the following independent peer reviews into a single unified meta-review JSON using the exact same 16-key schema (`Summary`, `Strengths`, `Weaknesses`, `Originality`, `Quality`, `Clarity`, `Significance`, `Questions`, `Limitations`, `Ethical Concerns`, `Soundness`, `Presentation`, `Contribution`, `Overall`, `Confidence`, `Decision`).

Note: Conserve and deduplicate key Strengths, Weaknesses, Questions, and Limitations faithfully.

=== ENSEMBLE REVIEWS ===
{ensemble_reviews_json}
"#
    );
    (system, user)
}

/// Extracts verbatim Bibliography / References items (`[1] ... [2] ...`) from extracted PDF text or PDF.
#[must_use]
pub fn build_extract_references_prompt(paper_text_tail_or_hint: &str) -> (String, String) {
    let system =
        "You extract bibliography entries verbatim from academic papers. Output valid JSON only."
            .to_string();
    let user = format!(
        r#"Extract EVERY reference entry from the Bibliography / References section of the provided paper in order (`[1] ...`, `[2] ...`).
Do NOT omit entries, and do NOT invent references.

{paper_text_tail_or_hint}

Respond ONLY in JSON:
```json
{{
  "references": [
    "[1] Author A, Author B. Paper Title. In CVPR, 2023.",
    "[2] ..."
  ]
}}
```"#
    );
    (system, user)
}

/// Cleans an individual raw reference string into the exact canonical paper title for Semantic Scholar lookup.
#[must_use]
pub fn build_clean_title_prompt(raw_reference: &str) -> (String, String) {
    let system = "You extract the exact paper title string from a formatted bibliographic reference. Return valid JSON only.".to_string();
    let user = format!(
        "Extract ONLY the clean publication title from this citation entry (strip author names, conference/venue names, years, page numbers, arXiv IDs, and punctuation quotes):\n\n{}\n\nRespond ONLY in JSON:\n```json\n{{\"clean_title\": \"...\"}}\n```",
        raw_reference
    );
    (system, user)
}

/// Classifies ground-truth citations into `P0` (Must-Have) vs `P1` (Good-To-Have).
#[must_use]
pub fn build_citation_priority_prompt(
    gt_paper_intro_and_body_excerpt: &str,
    gt_references_json: &str,
) -> (String, String) {
    let system = "You are a Senior Domain Area Chair classifying ground-truth paper citations by criticality. Return valid JSON only.".to_string();
    let user = format!(
        r#"Classify EACH Ground-Truth reference entry below as either:
- `"P0"` (Must-Have): direct baselines compared against, datasets used, core evaluation metrics, or foundational methods directly built upon.
- `"P1"` (Good-To-Have): general background framing, passing tool mentions, or broader adjacent surveys.

=== PAPER CONTEXT EXCERPT ===
{gt_paper_intro_and_body_excerpt}

=== GROUND-TRUTH REFERENCES ===
{gt_references_json}

Return ONLY JSON mapping each `clean_title` (or index) cleanly:
```json
{{
  "classifications": [
    {{
      "clean_title": "...",
      "priority": "P0",
      "reason": "..."
    }}
  ]
}}
```"#
    );
    (system, user)
}

/// Builds prompt for `LitReviewQualityEvaluator` scoring Introduction & Related Work across 6 weighted axes.
#[must_use]
pub fn build_lit_review_quality_prompt(
    extracted_lit_review_text: &str,
    avg_citation_count: usize,
) -> (String, String) {
    let system = "You are a strict Senior Area Chair evaluating the Literature Review (Introduction + Related Work) of an AI research paper. Avoid score inflation. Output valid JSON only.".to_string();
    let user = format!(
        r#"Evaluate the Literature Review sections (Introduction and Related Work) below across 6 axes (0–100 integer/float scores):

Axes & Weights:
1. `coverage` (20%): Breadth & depth relative to venue norm (`avg_citation_count = {avg_citation_count}`). Also report exact `cited_count` observed in text.
2. `relevance` (15%): Alignment of cited work with the paper's problem setting and claims.
3. `critical_analysis` (25%): Deep comparative synthesis highlighting method limitations (ANTI-INFLATION CAP: `<= 60` if mostly descriptive listing `"Author A did X, Author B did Y"` without concrete mechanistic critique).
4. `positioning` (25%): Crisp differentiation & bridge from literature gaps to the proposed method (ANTI-INFLATION CAP: `<= 60` if novelty claims are unsupported by the cited comparisons).
5. `organization` (10%): Coherent taxonomy, thematic grouping, and narrative flow.
6. `citation_rigor` (5%): Precision of attribution, absence of misattributed claims or vague sweeping statements.

Apply strict penalties (-5 to -15 pts) for factual misattributions or severe under-citation vs `{avg_citation_count}`, and reserve +3..+7 adjustments strictly for genuinely exemplary synthesis.

=== LITERATURE REVIEW TEXT ===
{extracted_lit_review_text}

Return ONLY valid JSON:
```json
{{
  "coverage": 78,
  "relevance": 82,
  "critical_analysis": 60,
  "positioning": 72,
  "organization": 80,
  "citation_rigor": 85,
  "cited_count": 48,
  "rationale": {{
    "summary": "...",
    "caps_applied": ["..."],
    "penalties_or_bonuses": "..."
  }}
}}
```"#
    );
    (system, user)
}

/// Builds Side-by-Side (SxS) comparison prompt for either Literature Review text or Holistic PDF comparison.
#[must_use]
pub fn build_sxs_prompt(
    mode: &str,
    paper_a_label_content: &str,
    paper_b_label_content: &str,
) -> (String, String) {
    let system = "You are an impartial Senior Program Chair performing a rigorous blind pairwise comparison between Paper1 and Paper2. Do NOT favor order position. Return valid JSON only.".to_string();

    let criteria = if mode == "sxs_lit_review" {
        "Compare Literature Review quality across Coverage, Critical Synthesis, Positioning/Gap Clarity, Taxonomy Organization, and Citation Rigor."
    } else {
        "Compare Holistic Scientific Quality across Originality, Technical Soundness, Experimental Rigor & Ablations, Clarity, Visual Presentation, and Overall Conference Readiness."
    };

    let user = format!(
        r#"Perform a pairwise comparison (`{mode}`) between **Paper1** and **Paper2**.
{criteria}

=== Paper1 ===
{paper_a_label_content}

=== Paper2 ===
{paper_b_label_content}

Decide STRICTLY one of `"Paper1"`, `"Paper2"`, or `"Tie"` and explain clearly:
```json
{{
  "winner": "Paper1",
  "reasoning": "..."
}}
```"#
    );

    (system, user)
}
