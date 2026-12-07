//! Global double-blind and strict non-leakage prompt constraint appended to writing,
//! planning, refinement, and formatting agents.

/// Exact global prompt constraint forbidding prior-knowledge leakage, hallucinated citations,
/// and double-blind anonymity violations across all pipeline generation stages.
pub const UNIVERSAL_NO_LEAKAGE_PROMPT: &str = r#"
=== STRICT NON-LEAKAGE & DOUBLE-BLIND ANONYMITY CONSTRAINTS ===
1. Write as if you have NO prior knowledge of this topic, proposed method, experiments, or quantitative results outside the files provided in this session.
2. Construct ALL algorithmic claims, dataset names, experimental metrics, ablation numbers, and citations EXCLUSIVELY from the provided session files (`idea.md`, `experimental_log.md`, `citation_map.json`, `figures/info.json`, and provided figures).
3. STRICTLY FORBIDDEN:
   - Recalling or injecting unpublished or unprovided papers, author names, URLs, or numbers from your parametric training weights.
   - Hallucinating or revealing author names, emails, institutions/affiliations, acknowledgement sections, funding/grant IDs, or writing "corresponding author".
   - Fabricating baselines, datasets, or experimental results not explicitly recorded in `experimental_log.md`.
4. Enforce strict double-blind anonymity across every LaTeX header, title block, footnote, hyperlink, and appendix.
"#;
