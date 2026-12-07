//! `SideBySideEvaluator`: position-debiased pairwise comparison evaluator (`sxs_lit_review` and
//! `sxs_paper_quality`), aggregating `(Paper1, Paper2)` and `(Paper2, Paper1)` evaluations into
//! `total_score` in `[-2, +2]`, `category_5pt`, and `category_3pt`.

use std::path::Path;

use serde::Deserialize;
use tokio_util::sync::CancellationToken;

use crate::autoraters::lit_review_quality::extract_intro_and_related_work;
use crate::autoraters::AutoraterError;
use crate::domain::paper_orchestra::{
    Sxs3PtCategory, Sxs5PtCategory, SxsComparisonResult, SxsSingleEval,
};
use crate::prompts::autoraters::build_sxs_prompt;
use crate::services::llm::LlmClient;
use crate::services::parsers::parse_json_typed;
use crate::services::pdf_render;

#[derive(Debug, Deserialize)]
struct RawSxsVerdict {
    winner: String,
    #[serde(default)]
    reasoning: String,
}

/// Blind position-debiased Side-by-Side paper evaluator.
#[derive(Debug, Clone)]
pub struct SideBySideEvaluator {
    pub model_name: String,
}

impl SideBySideEvaluator {
    #[must_use]
    pub fn new(model_name: impl Into<String>) -> Self {
        Self {
            model_name: model_name.into(),
        }
    }

    /// Compares two PDFs on Literature Review quality (`"sxs_lit_review"`) or Holistic Paper Quality
    /// (`"sxs_paper_quality"`).
    pub async fn evaluate(
        &self,
        llm: &dyn LlmClient,
        paper1_pdf: &Path,
        paper2_pdf: &Path,
        mode: &str,
        cancel: &CancellationToken,
    ) -> Result<SxsComparisonResult, AutoraterError> {
        if !paper1_pdf.is_file() {
            return Err(AutoraterError::MissingFile(
                paper1_pdf.to_string_lossy().to_string(),
            ));
        }
        if !paper2_pdf.is_file() {
            return Err(AutoraterError::MissingFile(
                paper2_pdf.to_string_lossy().to_string(),
            ));
        }

        let normalized_mode = if mode == "sxs_lit_review" {
            "sxs_lit_review"
        } else {
            "sxs_paper_quality"
        };

        let (raw1, raw2) = if normalized_mode == "sxs_lit_review" {
            let txt1 = extract_intro_and_related_work(&pdf_render::load_paper(paper1_pdf)?);
            let txt2 = extract_intro_and_related_work(&pdf_render::load_paper(paper2_pdf)?);

            let (sys1, u1) = build_sxs_prompt(normalized_mode, &txt1, &txt2);
            let (sys2, u2) = build_sxs_prompt(normalized_mode, &txt2, &txt1);

            let (res1, res2) = tokio::join!(
                llm.generate_text(&self.model_name, Some(&sys1), &u1, 0.0, cancel),
                llm.generate_text(&self.model_name, Some(&sys2), &u2, 0.0, cancel),
            );
            (res1?, res2?)
        } else {
            let (sys1, u1) = build_sxs_prompt(
                normalized_mode,
                "[Attached PDF Document 1]",
                "[Attached PDF Document 2]",
            );
            let (sys2, u2) = build_sxs_prompt(
                normalized_mode,
                "[Attached PDF Document 1]",
                "[Attached PDF Document 2]",
            );

            let (res1, res2) = tokio::join!(
                llm.generate_with_two_pdfs(
                    &self.model_name,
                    Some(&sys1),
                    &u1,
                    paper1_pdf,
                    paper2_pdf,
                    0.0,
                    cancel,
                ),
                llm.generate_with_two_pdfs(
                    &self.model_name,
                    Some(&sys2),
                    &u2,
                    paper2_pdf,
                    paper1_pdf,
                    0.0,
                    cancel,
                ),
            );
            (res1?, res2?)
        };

        let parsed1: RawSxsVerdict = parse_json_typed(&raw1)?;
        let parsed2: RawSxsVerdict = parse_json_typed(&raw2)?;

        let s1 = winner_to_score_for_slot1(&parsed1.winner);
        // In run2, Paper1 is original paper2 and Paper2 is original paper1 -> invert sign
        let s2 = -winner_to_score_for_slot1(&parsed2.winner);

        let run1 = SxsSingleEval {
            order: "P1_vs_P2".to_string(),
            winner: parsed1.winner.clone(),
            score_for_p1: s1,
            reasoning: parsed1.reasoning.clone(),
            raw_json: serde_json::json!({ "winner": parsed1.winner, "reasoning": parsed1.reasoning }),
        };
        let run2 = SxsSingleEval {
            order: "P2_vs_P1".to_string(),
            winner: parsed2.winner.clone(),
            score_for_p1: s2,
            reasoning: parsed2.reasoning.clone(),
            raw_json: serde_json::json!({ "winner": parsed2.winner, "reasoning": parsed2.reasoning }),
        };

        Ok(aggregate_sxs_scores(normalized_mode, run1, run2))
    }
}

/// Converts winner label in `(Paper1, Paper2)` prompt order into `{+1, 0, -1}` relative to slot 1.
#[must_use]
pub fn winner_to_score_for_slot1(winner: &str) -> i8 {
    let lower = winner.trim().to_ascii_lowercase();
    if lower.contains("paper1") || lower == "1" || lower == "a" || lower == "paper 1" {
        1
    } else if lower.contains("paper2") || lower == "2" || lower == "b" || lower == "paper 2" {
        -1
    } else {
        0
    }
}

/// Aggregates positional scores `(s1, s2)` into `total_score` in `[-2, +2]`,
/// 5-point category (`win`..`loss`), and 3-point category (`win`/`tie`/`loss`).
#[must_use]
pub fn aggregate_sxs_scores(
    mode: &str,
    run1: SxsSingleEval,
    run2: SxsSingleEval,
) -> SxsComparisonResult {
    let total_score = run1.score_for_p1 + run2.score_for_p1;
    let category_5pt = match total_score {
        2 => Sxs5PtCategory::Win,
        1 => Sxs5PtCategory::LeaningWin,
        0 => Sxs5PtCategory::Tie,
        -1 => Sxs5PtCategory::LeaningLoss,
        _ => Sxs5PtCategory::Loss,
    };
    let category_3pt = if total_score > 0 {
        Sxs3PtCategory::Win
    } else if total_score < 0 {
        Sxs3PtCategory::Loss
    } else {
        Sxs3PtCategory::Tie
    };

    SxsComparisonResult {
        mode: mode.to_string(),
        total_score,
        category_5pt,
        category_3pt,
        run1,
        run2,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_eval(score_for_p1: i8) -> SxsSingleEval {
        SxsSingleEval {
            order: "test".to_string(),
            winner: "test".to_string(),
            score_for_p1,
            reasoning: String::new(),
            raw_json: serde_json::json!({}),
        }
    }

    #[test]
    fn aggregates_all_swapped_score_combinations() {
        let cases = [
            (1, 1, 2, Sxs5PtCategory::Win, Sxs3PtCategory::Win),
            (1, 0, 1, Sxs5PtCategory::LeaningWin, Sxs3PtCategory::Win),
            (0, 1, 1, Sxs5PtCategory::LeaningWin, Sxs3PtCategory::Win),
            (1, -1, 0, Sxs5PtCategory::Tie, Sxs3PtCategory::Tie),
            (0, 0, 0, Sxs5PtCategory::Tie, Sxs3PtCategory::Tie),
            (-1, 1, 0, Sxs5PtCategory::Tie, Sxs3PtCategory::Tie),
            (-1, 0, -1, Sxs5PtCategory::LeaningLoss, Sxs3PtCategory::Loss),
            (0, -1, -1, Sxs5PtCategory::LeaningLoss, Sxs3PtCategory::Loss),
            (-1, -1, -2, Sxs5PtCategory::Loss, Sxs3PtCategory::Loss),
        ];

        for (s1, s2, expected_total, expected_5pt, expected_3pt) in cases {
            let agg = aggregate_sxs_scores("sxs_lit_review", mk_eval(s1), mk_eval(s2));
            assert_eq!(agg.total_score, expected_total);
            assert_eq!(agg.category_5pt, expected_5pt);
            assert_eq!(agg.category_3pt, expected_3pt);
        }
    }
}
