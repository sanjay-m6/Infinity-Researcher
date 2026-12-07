//! `AgentReview` evaluator running a configurable ensemble of peer reviewers plus
//! an Area Chair meta-review synthesis whose 9 numeric axes reflect ensemble means.

use std::path::Path;

use futures_util::future::join_all;
use tokio_util::sync::CancellationToken;

use crate::autoraters::AutoraterError;
use crate::domain::paper_orchestra::AgentReviewResult;
use crate::prompts::autoraters::{
    build_agent_review_prompt, build_meta_review_prompt, build_reviewer_persona_prompt,
};
use crate::services::llm::LlmClient;
use crate::services::parsers::parse_json_typed;

/// Configurable AgentReview evaluator supporting persona flags and reviewer ensembles.
#[derive(Debug, Clone)]
pub struct AgentReviewer {
    pub model_name: String,
    pub is_knowledgeable: bool,
    pub is_responsible: bool,
    pub is_benign: bool,
    pub num_review_ensemble: usize,
}

impl AgentReviewer {
    /// Creates an evaluator with PaperOrchestra defaults (`knowledgeable=true`,
    /// `responsible=true`, `benign=true`, `num_review_ensemble=3`).
    #[must_use]
    pub fn new(model_name: impl Into<String>) -> Self {
        Self {
            model_name: model_name.into(),
            is_knowledgeable: true,
            is_responsible: true,
            is_benign: true,
            num_review_ensemble: 3,
        }
    }

    /// Runs `num_review_ensemble` independent reviews on `pdf_path` at `temperature = 0.75`,
    /// synthesizes via Area Chair meta-review, and overwrites all 9 integer scores with
    /// rounded ensemble means.
    pub async fn perform_review_agentreview(
        &self,
        llm: &dyn LlmClient,
        pdf_path: &Path,
        guidelines_context: Option<&str>,
        cancel: &CancellationToken,
    ) -> Result<AgentReviewResult, AutoraterError> {
        if !pdf_path.is_file() {
            return Err(AutoraterError::MissingFile(
                pdf_path.to_string_lossy().to_string(),
            ));
        }

        let persona = build_reviewer_persona_prompt(
            self.is_knowledgeable,
            self.is_responsible,
            self.is_benign,
        );
        let review_prompt = build_agent_review_prompt(guidelines_context);
        let ensemble_count = self.num_review_ensemble.max(1);

        let futures = (0..ensemble_count).map(|_| {
            let p = persona.as_str();
            let q = review_prompt.as_str();
            let model = self.model_name.as_str();
            async move {
                llm.generate_with_pdf(model, Some(p), q, pdf_path, 0.75, true, cancel)
                    .await
            }
        });

        let raw_results = join_all(futures).await;
        let mut valid_reviews = Vec::new();
        let mut last_err = None;

        for res in raw_results {
            match res {
                Ok(raw) => match parse_json_typed::<AgentReviewResult>(&raw) {
                    Ok(parsed) => valid_reviews.push(parsed),
                    Err(e) => last_err = Some(e.to_string()),
                },
                Err(e) => {
                    if cancel.is_cancelled() {
                        return Err(AutoraterError::Cancelled);
                    }
                    last_err = Some(e.to_string());
                }
            }
        }

        if valid_reviews.is_empty() {
            return Err(AutoraterError::EvaluationFailed(format!(
                "All {ensemble_count} ensemble reviews failed. Last error: {}",
                last_err.unwrap_or_else(|| "unknown error".to_string())
            )));
        }

        if valid_reviews.len() == 1 {
            return Ok(valid_reviews.remove(0));
        }

        let ensemble_json =
            serde_json::to_string_pretty(&valid_reviews).unwrap_or_else(|_| "[]".to_string());
        let (meta_sys, meta_user) = build_meta_review_prompt(&ensemble_json);

        let mut meta_review = match llm
            .generate_text(&self.model_name, Some(&meta_sys), &meta_user, 0.3, cancel)
            .await
        {
            Ok(raw_meta) => parse_json_typed::<AgentReviewResult>(&raw_meta)
                .unwrap_or_else(|_| valid_reviews[0].clone()),
            Err(_) if !cancel.is_cancelled() => valid_reviews[0].clone(),
            Err(_) => return Err(AutoraterError::Cancelled),
        };

        average_ensemble_scores(&mut meta_review, &valid_reviews);
        Ok(meta_review)
    }
}

/// Overwrites all 9 integer scoring axes in `meta` with rounded arithmetic means from `reviews`.
pub fn average_ensemble_scores(meta: &mut AgentReviewResult, reviews: &[AgentReviewResult]) {
    if reviews.is_empty() {
        return;
    }
    let count = reviews.len() as f64;
    let avg = |extract: fn(&AgentReviewResult) -> i32| -> i32 {
        let sum: i64 = reviews.iter().map(|r| i64::from(extract(r))).sum();
        (sum as f64 / count).round() as i32
    };

    meta.originality = avg(|r| r.originality);
    meta.quality = avg(|r| r.quality);
    meta.clarity = avg(|r| r.clarity);
    meta.significance = avg(|r| r.significance);
    meta.soundness = avg(|r| r.soundness);
    meta.presentation = avg(|r| r.presentation);
    meta.contribution = avg(|r| r.contribution);
    meta.overall = avg(|r| r.overall);
    meta.confidence = avg(|r| r.confidence);
    meta.decision = if meta.overall >= 6 {
        "Accept".to_string()
    } else {
        "Reject".to_string()
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stub_review(overall: i32, clarity: i32) -> AgentReviewResult {
        AgentReviewResult {
            summary: "Summary".to_string(),
            strengths: vec!["Good".to_string()],
            weaknesses: vec!["Minor".to_string()],
            originality: 3,
            quality: 3,
            clarity,
            significance: 3,
            questions: vec![],
            limitations: vec![],
            ethical_concerns: false,
            soundness: 3,
            presentation: 3,
            contribution: 3,
            overall,
            confidence: 4,
            decision: "Accept".to_string(),
        }
    }

    #[test]
    fn averages_all_nine_integer_axes_with_rounding() {
        let mut meta = stub_review(1, 1);
        let r1 = stub_review(5, 2);
        let r2 = stub_review(6, 3);
        let r3 = stub_review(6, 3);
        average_ensemble_scores(&mut meta, &[r1, r2, r3]);
        assert_eq!(meta.overall, 6);
        assert_eq!(meta.clarity, 3);
        assert_eq!(meta.decision, "Accept");
    }
}
