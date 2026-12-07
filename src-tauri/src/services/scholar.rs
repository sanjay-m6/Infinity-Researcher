//! Semantic Scholar Graph API verification client with cutoff-date validation,
//! fuzzy title matching, and cancellable rate-limit retries.

use std::time::Duration;

use chrono::NaiveDate;
use reqwest::Client;
use serde::Deserialize;
use strsim::normalized_levenshtein;
use thiserror::Error;
use tokio_util::sync::CancellationToken;

const DEFAULT_S2_BASE_URL: &str = "https://api.semanticscholar.org/graph/v1";

/// Errors returned by Semantic Scholar lookups.
#[derive(Debug, Error)]
pub enum ScholarError {
    #[error("Semantic Scholar request cancelled")]
    Cancelled,
    #[error("HTTP error calling Semantic Scholar: {0}")]
    Http(#[from] reqwest::Error),
    #[error("Semantic Scholar returned HTTP {status}: {body}")]
    ApiStatus { status: u16, body: String },
    #[error("Invalid cutoff date '{0}', expected YYYY-MM")]
    InvalidCutoffDate(String),
}

/// Author entry returned by Semantic Scholar Graph API.
#[derive(Debug, Clone, Deserialize)]
pub struct S2Author {
    pub name: Option<String>,
}

/// Journal entry returned by Semantic Scholar Graph API.
#[derive(Debug, Clone, Deserialize)]
pub struct S2Journal {
    pub name: Option<String>,
    pub volume: Option<String>,
    pub pages: Option<String>,
}

/// Single paper search result from Semantic Scholar Graph API.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S2Paper {
    pub paper_id: Option<String>,
    pub title: Option<String>,
    #[serde(default)]
    pub authors: Vec<S2Author>,
    pub venue: Option<String>,
    pub year: Option<i32>,
    #[serde(rename = "abstract")]
    pub abstract_text: Option<String>,
    pub citation_count: Option<i64>,
    pub journal: Option<S2Journal>,
    pub publication_date: Option<String>,
}

#[derive(Debug, Deserialize)]
struct S2SearchResponse {
    #[serde(default)]
    data: Vec<S2Paper>,
}

/// Semantic Scholar Graph API client.
#[derive(Debug, Clone)]
pub struct ScholarClient {
    http: Client,
    base_url: String,
    api_key: Option<String>,
    rate_limit_sleep: Duration,
}

impl ScholarClient {
    /// Creates a new client targeting the public Semantic Scholar Graph API.
    #[must_use]
    pub fn new(api_key: Option<String>) -> Self {
        Self::with_base_url(DEFAULT_S2_BASE_URL.to_string(), api_key)
    }

    /// Creates a client with a custom base URL (e.g., for `wiremock` integration testing).
    #[must_use]
    pub fn with_base_url(base_url: String, api_key: Option<String>) -> Self {
        Self {
            http: Client::new(),
            base_url: base_url.trim_end_matches('/').to_string(),
            api_key: api_key.filter(|k| !k.trim().is_empty()),
            rate_limit_sleep: Duration::from_secs(2),
        }
    }

    /// Overrides the HTTP 429 retry delay (primarily for fast unit tests).
    #[must_use]
    pub fn with_rate_limit_sleep(mut self, sleep: Duration) -> Self {
        self.rate_limit_sleep = sleep;
        self
    }

    /// Searches Semantic Scholar for `title`, applies fuzzy similarity (`ratio > 70` with `+10`
    /// bonus on `year_hint == candidate.year`), and returns the highest-scoring paper match.
    pub async fn s2_title_search(
        &self,
        title: &str,
        year_hint: Option<i32>,
        timeout: Duration,
        cancel: &CancellationToken,
    ) -> Result<Option<S2Paper>, ScholarError> {
        let trimmed = title.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }

        let endpoint = format!("{}/paper/search", self.base_url);
        let mut attempt = 0u8;

        loop {
            if cancel.is_cancelled() {
                return Err(ScholarError::Cancelled);
            }

            let mut req = self
                .http
                .get(&endpoint)
                .query(&[
                    ("query", trimmed),
                    ("limit", "3"),
                    (
                        "fields",
                        "title,authors,venue,year,abstract,citationCount,journal,publicationDate",
                    ),
                ])
                .timeout(timeout);

            if let Some(key) = &self.api_key {
                req = req.header("X-API-KEY", key);
            }

            let response = tokio::select! {
                _ = cancel.cancelled() => return Err(ScholarError::Cancelled),
                res = req.send() => res?,
            };

            let status = response.status().as_u16();
            if status == 429 && attempt < 2 {
                attempt += 1;
                tokio::select! {
                    _ = cancel.cancelled() => return Err(ScholarError::Cancelled),
                    _ = tokio::time::sleep(self.rate_limit_sleep) => {}
                }
                continue;
            }

            if !response.status().is_success() {
                let body = response.text().await.unwrap_or_default();
                return Err(ScholarError::ApiStatus { status, body });
            }

            let payload: S2SearchResponse = response.json().await?;
            return Ok(select_best_fuzzy_match(trimmed, year_hint, payload.data));
        }
    }

    /// Resolves a canonical Semantic Scholar `paperId` with a 20s default timeout for `CitationF1`.
    pub async fn resolve_paper_id(
        &self,
        title: &str,
        cancel: &CancellationToken,
    ) -> Result<Option<(String, Option<String>)>, ScholarError> {
        let hit = self
            .s2_title_search(title, None, Duration::from_secs(20), cancel)
            .await?;
        Ok(hit.and_then(|p| p.paper_id.map(|id| (id, p.title))))
    }
}

/// Computes fuzzy similarity ratio `0.0..=100.0` (case-insensitive) plus `+10.0` bonus if `year_hint` matches.
#[must_use]
pub fn compute_fuzzy_title_score(
    query_title: &str,
    candidate_title: &str,
    year_hint: Option<i32>,
    candidate_year: Option<i32>,
) -> f64 {
    let q = query_title.trim().to_lowercase();
    let c = candidate_title.trim().to_lowercase();
    if q.is_empty() || c.is_empty() {
        return 0.0;
    }
    let ratio = normalized_levenshtein(&q, &c) * 100.0;
    let bonus = match (year_hint, candidate_year) {
        (Some(qh), Some(cy)) if qh > 0 && qh == cy => 10.0,
        _ => 0.0,
    };
    ratio + bonus
}

/// Selects the highest-scoring candidate from Semantic Scholar results iff score > 70.0.
#[must_use]
pub fn select_best_fuzzy_match(
    query_title: &str,
    year_hint: Option<i32>,
    candidates: Vec<S2Paper>,
) -> Option<S2Paper> {
    let mut best: Option<(f64, S2Paper)> = None;

    for cand in candidates {
        let Some(cand_title) = cand.title.as_deref() else {
            continue;
        };
        let score = compute_fuzzy_title_score(query_title, cand_title, year_hint, cand.year);
        if score > 70.0 {
            let replace = match &best {
                None => true,
                Some((best_score, _)) => score > *best_score,
            };
            if replace {
                best = Some((score, cand));
            }
        }
    }

    best.map(|(_, paper)| paper)
}

/// Validates whether a paper was published strictly before the `YYYY-MM` research cutoff boundary.
///
/// Rules:
/// - If `publicationDate` parses as `YYYY-MM-DD`, accept iff `pub_dt < cutoff_first_of_month`.
/// - Otherwise fall back to `pub_year`: accept iff `year < c_year` or (`year == c_year && c_month > 1`).
#[must_use]
pub fn is_date_valid(pub_date: Option<&str>, pub_year: Option<i32>, cutoff_date: &str) -> bool {
    let Some((c_year, c_month)) = parse_cutoff_ym(cutoff_date) else {
        return false;
    };
    let Some(cutoff_dt) = NaiveDate::from_ymd_opt(c_year, c_month, 1) else {
        return false;
    };

    if let Some(raw_dt) = pub_date.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(parsed_dt) = NaiveDate::parse_from_str(raw_dt, "%Y-%m-%d") {
            return parsed_dt < cutoff_dt;
        }
        // Handle partial "YYYY-MM" publicationDate if ever emitted
        if let Some((p_year, p_month)) = parse_cutoff_ym(raw_dt) {
            if let Some(partial_dt) = NaiveDate::from_ymd_opt(p_year, p_month, 1) {
                return partial_dt < cutoff_dt;
            }
        }
    }

    match pub_year {
        Some(year) if year > 0 => year < c_year || (year == c_year && c_month > 1),
        _ => false,
    }
}

fn parse_cutoff_ym(raw: &str) -> Option<(i32, u32)> {
    let trimmed = raw.trim();
    let mut parts = trimmed.split('-');
    let year: i32 = parts.next()?.parse().ok()?;
    let month: u32 = parts.next()?.parse().ok()?;
    if !(1..=12).contains(&month) {
        return None;
    }
    Some((year, month))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cutoff_date_handles_full_dates_and_year_only_edge_cases() {
        // Exact boundary 2025-01: year-only 2025 is rejected because c_month == 1
        assert!(is_date_valid(Some("2024-12-31"), Some(2024), "2025-01"));
        assert!(!is_date_valid(Some("2025-01-01"), Some(2025), "2025-01"));
        assert!(!is_date_valid(None, Some(2025), "2025-01"));
        assert!(is_date_valid(None, Some(2024), "2025-01"));

        // Cutoff 2025-03: year-only 2025 is allowed because c_month > 1, but >= 2025-03-01 rejected
        assert!(is_date_valid(Some("2025-02-28"), Some(2025), "2025-03"));
        assert!(!is_date_valid(Some("2025-03-01"), Some(2025), "2025-03"));
        assert!(is_date_valid(None, Some(2025), "2025-03"));
        assert!(!is_date_valid(None, Some(2026), "2025-03"));
        assert!(!is_date_valid(None, None, "2025-03"));
    }

    #[test]
    fn fuzzy_title_matching_applies_threshold_and_year_bonus() {
        let base_score = compute_fuzzy_title_score(
            "Attention Is All You Need",
            "attention is all you need",
            None,
            Some(2017),
        );
        assert!((base_score - 100.0).abs() < 1e-6);

        let with_bonus = compute_fuzzy_title_score(
            "Attention Is All You Need",
            "attention is all you need",
            Some(2017),
            Some(2017),
        );
        assert!((with_bonus - 110.0).abs() < 1e-6);

        let unrelated = S2Paper {
            paper_id: Some("1".to_string()),
            title: Some("Quantum Chromodynamics on Lattice Grids".to_string()),
            authors: vec![],
            venue: None,
            year: Some(2023),
            abstract_text: None,
            citation_count: None,
            journal: None,
            publication_date: None,
        };
        assert!(select_best_fuzzy_match(
            "Deep Residual Learning for Image Recognition",
            Some(2016),
            vec![unrelated],
        )
        .is_none());

        // Candidate near 68% similarity boosted above 70 by matching year_hint
        let near_title = "Spectral Attention Network Models";
        let cand_title = "Spectral Attentive Networks Model";
        let raw_sim = compute_fuzzy_title_score(near_title, cand_title, None, Some(2024));
        let boosted = compute_fuzzy_title_score(near_title, cand_title, Some(2024), Some(2024));
        assert!(boosted - raw_sim >= 9.9);
    }
}
