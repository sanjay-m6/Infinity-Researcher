//! `CitationF1Evaluator`: extracts Bibliography references from Candidate & Ground-Truth PDFs,
//! cleans titles concurrently, resolves canonical Semantic Scholar IDs, classifies GT citations
//! into P0 (Must-Have) vs P1 (Good-To-Have), and computes Precision, Recall, F1, P0/P1 Recall.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use futures_util::stream::{FuturesUnordered, StreamExt};
use serde::Deserialize;
use tokio::sync::{Mutex, Semaphore};
use tokio_util::sync::CancellationToken;

use crate::autoraters::AutoraterError;
use crate::domain::paper_orchestra::{CitationF1Result, CitationItemMatch, CitationPriority};
use crate::prompts::autoraters::{
    build_citation_priority_prompt, build_clean_title_prompt, build_extract_references_prompt,
};
use crate::services::llm::LlmClient;
use crate::services::parsers::parse_json_typed;
use crate::services::pdf_render;
use crate::services::scholar::ScholarClient;

#[derive(Debug, Deserialize)]
struct ExtractedReferences {
    #[serde(default)]
    references: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct CleanedTitle {
    #[serde(default)]
    clean_title: String,
}

#[derive(Debug, Deserialize)]
struct PriorityClassificationItem {
    clean_title: String,
    priority: CitationPriority,
}

#[derive(Debug, Deserialize)]
struct PriorityClassificationList {
    #[serde(default)]
    classifications: Vec<PriorityClassificationItem>,
}

/// Evaluates predicted reference coverage against a ground-truth reference PDF.
#[derive(Debug)]
pub struct CitationF1Evaluator {
    pub model_name: String,
    pub scholar: ScholarClient,
    gt_priority_cache: Mutex<HashMap<PathBuf, Vec<(String, CitationPriority)>>>,
    s2_delay: Duration,
}

impl CitationF1Evaluator {
    /// Creates a new evaluator with standard `0.5s` S2 rate-limit spacing.
    #[must_use]
    pub fn new(model_name: impl Into<String>, scholar: ScholarClient) -> Self {
        Self {
            model_name: model_name.into(),
            scholar,
            gt_priority_cache: Mutex::new(HashMap::new()),
            s2_delay: Duration::from_millis(500),
        }
    }

    /// Overrides inter-request Semantic Scholar delay (for deterministic tests).
    #[must_use]
    pub fn with_s2_delay(mut self, delay: Duration) -> Self {
        self.s2_delay = delay;
        self
    }

    /// Evaluates `pred_pdf` citations against `gt_pdf`.
    pub async fn evaluate(
        &self,
        llm: &dyn LlmClient,
        pred_pdf: &Path,
        gt_pdf: &Path,
        cancel: &CancellationToken,
    ) -> Result<CitationF1Result, AutoraterError> {
        if !pred_pdf.is_file() {
            return Err(AutoraterError::MissingFile(
                pred_pdf.to_string_lossy().to_string(),
            ));
        }
        if !gt_pdf.is_file() {
            return Err(AutoraterError::MissingFile(
                gt_pdf.to_string_lossy().to_string(),
            ));
        }

        let pred_refs = self
            .extract_and_resolve_items(llm, pred_pdf, cancel)
            .await?;
        let mut gt_refs = self.extract_and_resolve_items(llm, gt_pdf, cancel).await?;

        let gt_priorities = self
            .classify_gt_priorities(llm, gt_pdf, &gt_refs, cancel)
            .await?;

        for item in &mut gt_refs {
            let norm = normalize_alnum(&item.clean_title);
            let matched_prio = gt_priorities
                .iter()
                .find(|(t, _)| normalize_alnum(t) == norm)
                .map(|(_, p)| *p)
                .unwrap_or(CitationPriority::P1);
            item.priority = Some(matched_prio);
        }

        Ok(compute_citation_metrics(gt_refs, pred_refs))
    }

    async fn extract_and_resolve_items(
        &self,
        llm: &dyn LlmClient,
        pdf_path: &Path,
        cancel: &CancellationToken,
    ) -> Result<Vec<CitationItemMatch>, AutoraterError> {
        let text = pdf_render::load_paper(pdf_path)?;
        let excerpt = slice_references_tail(&text);
        let (sys, user) = build_extract_references_prompt(&format!(
            "=== EXTRACTED TEXT NEAR REFERENCES ===\n{excerpt}"
        ));
        let raw_refs = llm
            .generate_with_pdf(
                &self.model_name,
                Some(&sys),
                &user,
                pdf_path,
                0.0,
                false,
                cancel,
            )
            .await?;
        let extracted: ExtractedReferences = parse_json_typed(&raw_refs)?;

        let clean_pairs = self
            .clean_titles_parallel(llm, &extracted.references, cancel)
            .await?;

        let mut resolved = Vec::with_capacity(clean_pairs.len());
        for (idx, (raw_reference, clean_title)) in clean_pairs.into_iter().enumerate() {
            if cancel.is_cancelled() {
                return Err(AutoraterError::Cancelled);
            }
            if idx > 0 && !self.s2_delay.is_zero() {
                tokio::select! {
                    _ = cancel.cancelled() => return Err(AutoraterError::Cancelled),
                    _ = tokio::time::sleep(self.s2_delay) => {}
                }
            }
            let paper_id = match self.scholar.resolve_paper_id(&clean_title, cancel).await {
                Ok(Some((pid, _))) => Some(pid),
                Ok(None) => None,
                Err(_) if cancel.is_cancelled() => return Err(AutoraterError::Cancelled),
                Err(_) => None,
            };
            resolved.push(CitationItemMatch {
                raw_reference,
                clean_title,
                paper_id,
                priority: None,
                matched: false,
            });
        }

        Ok(resolved)
    }

    async fn clean_titles_parallel(
        &self,
        llm: &dyn LlmClient,
        raw_refs: &[String],
        cancel: &CancellationToken,
    ) -> Result<Vec<(String, String)>, AutoraterError> {
        let sem = Arc::new(Semaphore::new(10));
        let mut results: Vec<Option<(String, String)>> = vec![None; raw_refs.len()];

        let mut futs = FuturesUnordered::new();
        for (idx, raw_ref) in raw_refs.iter().enumerate() {
            let sem_ref = &sem;
            let raw_owned = raw_ref.clone();
            let model = &self.model_name;
            futs.push(async move {
                let Ok(_permit) = sem_ref.acquire().await else {
                    return (idx, raw_owned.clone(), raw_owned);
                };
                let (sys, user) = build_clean_title_prompt(&raw_owned);
                let title = match llm
                    .generate_text(model, Some(&sys), &user, 0.0, cancel)
                    .await
                {
                    Ok(resp) => parse_json_typed::<CleanedTitle>(&resp)
                        .map(|c| c.clean_title)
                        .unwrap_or_else(|_| raw_owned.clone()),
                    Err(_) => raw_owned.clone(),
                };
                let trimmed = title.trim();
                let final_title = if trimmed.is_empty() {
                    raw_owned.clone()
                } else {
                    trimmed.to_string()
                };
                (idx, raw_owned, final_title)
            });
        }

        while let Some((idx, raw_owned, clean)) = futs.next().await {
            if cancel.is_cancelled() {
                return Err(AutoraterError::Cancelled);
            }
            if let Some(slot) = results.get_mut(idx) {
                *slot = Some((raw_owned, clean));
            }
        }

        Ok(results.into_iter().flatten().collect())
    }

    async fn classify_gt_priorities(
        &self,
        llm: &dyn LlmClient,
        gt_pdf: &Path,
        gt_items: &[CitationItemMatch],
        cancel: &CancellationToken,
    ) -> Result<Vec<(String, CitationPriority)>, AutoraterError> {
        {
            let guard = self.gt_priority_cache.lock().await;
            if let Some(cached) = guard.get(gt_pdf) {
                return Ok(cached.clone());
            }
        }

        let gt_text = pdf_render::load_paper(gt_pdf)?;
        let excerpt: String = gt_text.chars().take(10000).collect();
        let ref_titles: Vec<&str> = gt_items.iter().map(|i| i.clean_title.as_str()).collect();
        let refs_json = serde_json::to_string_pretty(&ref_titles).unwrap_or_else(|_| "[]".into());
        let (sys, user) = build_citation_priority_prompt(&excerpt, &refs_json);

        let raw = llm
            .generate_text(&self.model_name, Some(&sys), &user, 0.0, cancel)
            .await?;
        let parsed: PriorityClassificationList = parse_json_typed(&raw)?;
        let classified: Vec<(String, CitationPriority)> = parsed
            .classifications
            .into_iter()
            .map(|c| (c.clean_title, c.priority))
            .collect();

        let mut guard = self.gt_priority_cache.lock().await;
        guard.insert(gt_pdf.to_path_buf(), classified.clone());
        Ok(classified)
    }
}

/// Computes `overall_precision`, `overall_recall`, `overall_f1`, `p0_recall`, and `p1_recall`.
#[must_use]
pub fn compute_citation_metrics(
    mut gt_citations: Vec<CitationItemMatch>,
    mut pred_citations: Vec<CitationItemMatch>,
) -> CitationF1Result {
    let pred_ids: HashSet<String> = pred_citations
        .iter()
        .filter_map(|p| canonical_match_key(p))
        .collect();
    let gt_ids: HashSet<String> = gt_citations
        .iter()
        .filter_map(|g| canonical_match_key(g))
        .collect();

    let mut matched_count = 0usize;
    let mut p0_total = 0usize;
    let mut p0_matched = 0usize;
    let mut p1_total = 0usize;
    let mut p1_matched = 0usize;

    for g in &mut gt_citations {
        let is_matched = canonical_match_key(g).is_some_and(|k| pred_ids.contains(&k));
        g.matched = is_matched;
        if is_matched {
            matched_count += 1;
        }
        match g.priority.unwrap_or(CitationPriority::P1) {
            CitationPriority::P0 => {
                p0_total += 1;
                if is_matched {
                    p0_matched += 1;
                }
            }
            CitationPriority::P1 => {
                p1_total += 1;
                if is_matched {
                    p1_matched += 1;
                }
            }
        }
    }

    for p in &mut pred_citations {
        p.matched = canonical_match_key(p).is_some_and(|k| gt_ids.contains(&k));
    }

    let gt_total = gt_citations.len();
    let pred_total = pred_citations.len();
    let pred_matched = pred_citations.iter().filter(|p| p.matched).count();

    let overall_precision = if pred_total == 0 {
        0.0
    } else {
        pred_matched as f64 / pred_total as f64
    };
    let overall_recall = if gt_total == 0 {
        0.0
    } else {
        matched_count as f64 / gt_total as f64
    };
    let overall_f1 = if overall_precision + overall_recall > 0.0 {
        2.0 * overall_precision * overall_recall / (overall_precision + overall_recall)
    } else {
        0.0
    };
    let p0_recall = if p0_total == 0 {
        0.0
    } else {
        p0_matched as f64 / p0_total as f64
    };
    let p1_recall = if p1_total == 0 {
        0.0
    } else {
        p1_matched as f64 / p1_total as f64
    };

    CitationF1Result {
        overall_precision,
        overall_recall,
        overall_f1,
        p0_recall,
        p1_recall,
        gt_total,
        pred_total,
        matched_count,
        p0_total,
        p0_matched,
        p1_total,
        p1_matched,
        gt_citations,
        pred_citations,
    }
}

fn canonical_match_key(item: &CitationItemMatch) -> Option<String> {
    if let Some(pid) = item
        .paper_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(format!("s2:{pid}"));
    }
    let norm = normalize_alnum(&item.clean_title);
    if norm.is_empty() {
        None
    } else {
        Some(format!("title:{norm}"))
    }
}

fn normalize_alnum(raw: &str) -> String {
    raw.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn slice_references_tail(full_text: &str) -> String {
    if let Some(idx) = full_text.rfind("References") {
        return full_text[idx..].chars().take(24000).collect();
    }
    full_text
        .chars()
        .rev()
        .take(24000)
        .collect::<String>()
        .chars()
        .rev()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_precision_recall_f1_and_priority_recalls() {
        let gt = vec![
            CitationItemMatch {
                raw_reference: "r1".into(),
                clean_title: "Paper A".into(),
                paper_id: Some("id_a".into()),
                priority: Some(CitationPriority::P0),
                matched: false,
            },
            CitationItemMatch {
                raw_reference: "r2".into(),
                clean_title: "Paper B".into(),
                paper_id: Some("id_b".into()),
                priority: Some(CitationPriority::P0),
                matched: false,
            },
            CitationItemMatch {
                raw_reference: "r3".into(),
                clean_title: "Paper C".into(),
                paper_id: Some("id_c".into()),
                priority: Some(CitationPriority::P1),
                matched: false,
            },
        ];
        let pred = vec![
            CitationItemMatch {
                raw_reference: "p1".into(),
                clean_title: "Paper A".into(),
                paper_id: Some("id_a".into()),
                priority: None,
                matched: false,
            },
            CitationItemMatch {
                raw_reference: "p2".into(),
                clean_title: "Paper D".into(),
                paper_id: Some("id_d".into()),
                priority: None,
                matched: false,
            },
        ];

        let res = compute_citation_metrics(gt, pred);
        assert!((res.overall_precision - 0.5).abs() < 1e-6);
        assert!((res.overall_recall - (1.0 / 3.0)).abs() < 1e-6);
        assert!((res.overall_f1 - 0.4).abs() < 1e-6);
        assert!((res.p0_recall - 0.5).abs() < 1e-6);
        assert!((res.p1_recall - 0.0).abs() < 1e-6);
    }
}
