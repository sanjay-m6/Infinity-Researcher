//! `LitReviewQualityEvaluator`: evaluates Introduction & Related Work across 6 weighted axes
//! (`20% Coverage`, `15% Relevance`, `25% Critical Analysis`, `25% Positioning`, `10% Organization`,
//! `5% Citation Rigor`) against venue `avg_citation_count` (default `58`) at `temperature = 0.0`.

use std::path::Path;

use serde::Deserialize;
use tokio_util::sync::CancellationToken;

use crate::autoraters::AutoraterError;
use crate::domain::paper_orchestra::LitReviewQualityResult;
use crate::prompts::autoraters::build_lit_review_quality_prompt;
use crate::services::llm::LlmClient;
use crate::services::parsers::parse_json_typed;
use crate::services::pdf_render;

#[derive(Debug, Deserialize)]
struct RawLitReviewEval {
    coverage: f64,
    relevance: f64,
    critical_analysis: f64,
    positioning: f64,
    organization: f64,
    citation_rigor: f64,
    #[serde(default)]
    cited_count: usize,
    #[serde(default)]
    rationale: serde_json::Value,
}

/// Evaluates literature synthesis quality in a compiled PDF.
#[derive(Debug, Clone)]
pub struct LitReviewQualityEvaluator {
    pub model_name: String,
    pub avg_citation_count: usize,
}

impl LitReviewQualityEvaluator {
    /// Creates an evaluator using PaperOrchestra's default `avg_citation_count = 58`.
    #[must_use]
    pub fn new(model_name: impl Into<String>, avg_citation_count: Option<usize>) -> Self {
        Self {
            model_name: model_name.into(),
            avg_citation_count: avg_citation_count.unwrap_or(58),
        }
    }

    /// Evaluates the Introduction & Related Work extracted from `pdf_path`.
    pub async fn evaluate(
        &self,
        llm: &dyn LlmClient,
        pdf_path: &Path,
        cancel: &CancellationToken,
    ) -> Result<LitReviewQualityResult, AutoraterError> {
        if !pdf_path.is_file() {
            return Err(AutoraterError::MissingFile(
                pdf_path.to_string_lossy().to_string(),
            ));
        }

        let full_text = pdf_render::load_paper(pdf_path)?;
        let lit_review_text = extract_intro_and_related_work(&full_text);
        let (sys, user) =
            build_lit_review_quality_prompt(&lit_review_text, self.avg_citation_count);

        let raw = llm
            .generate_text(&self.model_name, Some(&sys), &user, 0.0, cancel)
            .await?;
        let parsed: RawLitReviewEval = parse_json_typed(&raw)?;

        let weighted_overall = compute_weighted_overall(&parsed);
        Ok(LitReviewQualityResult {
            coverage: parsed.coverage,
            relevance: parsed.relevance,
            critical_analysis: parsed.critical_analysis,
            positioning: parsed.positioning,
            organization: parsed.organization,
            citation_rigor: parsed.citation_rigor,
            weighted_overall,
            cited_count: parsed.cited_count,
            avg_citation_count: self.avg_citation_count,
            rationale: parsed.rationale,
        })
    }
}

fn compute_weighted_overall(eval: &RawLitReviewEval) -> f64 {
    eval.coverage * 0.20
        + eval.relevance * 0.15
        + eval.critical_analysis * 0.25
        + eval.positioning * 0.25
        + eval.organization * 0.10
        + eval.citation_rigor * 0.05
}

/// Extracts Introduction & Related Work text slice from extracted paper text.
#[must_use]
pub fn extract_intro_and_related_work(full_text: &str) -> String {
    let lower = full_text.to_lowercase();
    let start = lower
        .find("1 introduction")
        .or_else(|| lower.find("1. introduction"))
        .or_else(|| lower.find("introduction"))
        .unwrap_or(0);

    let rest_lower = &lower[start..];
    let end_rel = [
        "3 method",
        "3. method",
        "3 methodology",
        "3. methodology",
        "3 approach",
        "3. approach",
        "3 preliminaries",
        "3. preliminaries",
    ]
    .iter()
    .filter_map(|marker| rest_lower.find(marker))
    .filter(|pos| *pos > 400)
    .min();

    let slice = match end_rel {
        Some(len) => &full_text[start..start + len],
        None => &full_text[start..],
    };

    slice.chars().take(28000).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_exact_weighted_overall_score() {
        let eval = RawLitReviewEval {
            coverage: 80.0,
            relevance: 100.0,
            critical_analysis: 60.0,
            positioning: 60.0,
            organization: 90.0,
            citation_rigor: 80.0,
            cited_count: 58,
            rationale: serde_json::json!({}),
        };
        // 16 + 15 + 15 + 15 + 9 + 4 = 74.0
        let weighted = compute_weighted_overall(&eval);
        assert!((weighted - 74.0).abs() < 1e-6);
    }
}
