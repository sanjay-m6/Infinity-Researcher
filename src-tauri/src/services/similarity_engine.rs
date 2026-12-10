//! Hybrid local + live scholarly similarity & semantic paraphrase scanner.
//!
//! Combines Winnowing 4-gram lexical overlap with normalized TF cosine vector
//! similarity across:
//! 1. Local SQLite library papers and extracted RAG chunks (`papers`, `ai_paper_chunks`), and
//! 2. External OpenAlex + Semantic Scholar Graph APIs (when `include_external_apis` is enabled).

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use chrono::Utc;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::database::Database;

pub const DEFAULT_OPENALEX_BASE: &str = "https://api.openalex.org";
pub const DEFAULT_S2_BASE: &str = "https://api.semanticscholar.org";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimilarityMatch {
    pub id: String,
    pub source_scope: String, // "local_library" | "openalex" | "semantic_scholar"
    pub match_kind: String,   // "verbatim" | "paraphrase_similarity"
    pub title: String,
    pub authors: String,
    pub year: Option<i32>,
    pub doi: Option<String>,
    pub url: Option<String>,
    pub similarity_pct: f64,
    pub verbatim_overlap_pct: f64,
    pub matched_excerpt: String,
    pub manuscript_excerpt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimilarityScanReport {
    pub overall_max_similarity_pct: f64,
    pub corpus_sources_checked: Vec<String>,
    pub local_documents_checked: usize,
    pub external_records_checked: usize,
    pub matches: Vec<SimilarityMatch>,
    pub warnings: Vec<String>,
    pub scanned_at: String,
}

fn tokenize_normalized(text: &str) -> Vec<String> {
    text.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() > 2)
        .map(ToString::to_string)
        .collect()
}

fn compute_4gram_overlap(source_tokens: &[String], candidate_tokens: &[String]) -> f64 {
    if source_tokens.len() < 4 || candidate_tokens.len() < 4 {
        return 0.0;
    }
    let src_grams: HashSet<String> = source_tokens.windows(4).map(|w| w.join(" ")).collect();
    if src_grams.is_empty() {
        return 0.0;
    }
    let cand_grams: HashSet<String> = candidate_tokens.windows(4).map(|w| w.join(" ")).collect();
    let matches = src_grams.intersection(&cand_grams).count();
    ((matches as f64 / src_grams.len() as f64) * 100.0).min(100.0)
}

fn compute_tf_cosine_similarity(a: &[String], b: &[String]) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let mut tf_a: HashMap<&str, f64> = HashMap::new();
    let mut tf_b: HashMap<&str, f64> = HashMap::new();
    for t in a {
        *tf_a.entry(t.as_str()).or_insert(0.0) += 1.0;
    }
    for t in b {
        *tf_b.entry(t.as_str()).or_insert(0.0) += 1.0;
    }

    let mut dot = 0.0;
    let mut norm_a = 0.0;
    let mut norm_b = 0.0;
    for (k, va) in &tf_a {
        norm_a += va * va;
        if let Some(vb) = tf_b.get(k) {
            dot += va * vb;
        }
    }
    for vb in tf_b.values() {
        norm_b += vb * vb;
    }
    let denom = norm_a.sqrt() * norm_b.sqrt();
    if denom == 0.0 {
        0.0
    } else {
        ((dot / denom) * 100.0).min(100.0)
    }
}

pub fn reconstruct_openalex_abstract(inv: &Value) -> Option<String> {
    let map = inv.as_object()?;
    let mut max_pos = 0usize;
    for positions in map.values() {
        if let Some(arr) = positions.as_array() {
            for p in arr {
                if let Some(idx) = p.as_u64() {
                    max_pos = max_pos.max(idx as usize + 1);
                }
            }
        }
    }
    if max_pos == 0 || max_pos > 10_000 {
        return None;
    }
    let mut words = vec![""; max_pos];
    for (word, positions) in map {
        if let Some(arr) = positions.as_array() {
            for p in arr {
                if let Some(idx) = p.as_u64() {
                    if (idx as usize) < max_pos {
                        words[idx as usize] = word.as_str();
                    }
                }
            }
        }
    }
    let joined = words
        .into_iter()
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    (!joined.trim().is_empty()).then_some(joined)
}

fn extract_query_segments(text: &str, max_segments: usize) -> Vec<String> {
    let sentences: Vec<&str> = text
        .split(['.', '!', '?'])
        .map(str::trim)
        .filter(|s| s.split_whitespace().count() >= 6)
        .collect();

    if sentences.is_empty() {
        let fallback = text
            .split_whitespace()
            .take(18)
            .collect::<Vec<_>>()
            .join(" ");
        return if fallback.is_empty() {
            Vec::new()
        } else {
            vec![fallback]
        };
    }

    sentences
        .into_iter()
        .take(max_segments.clamp(1, 5))
        .map(|s| s.split_whitespace().take(18).collect::<Vec<_>>().join(" "))
        .collect()
}

pub async fn scan_manuscript_similarity(
    db: Option<&Database>,
    text: &str,
    include_external_apis: bool,
    max_chunks: usize,
    openalex_base: &str,
    s2_base: &str,
) -> SimilarityScanReport {
    let now = Utc::now().to_rfc3339();
    let input_tokens = tokenize_normalized(text);
    let mut matches: Vec<SimilarityMatch> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut corpus_sources_checked = Vec::new();
    let mut local_documents_checked = 0usize;
    let mut external_records_checked = 0usize;

    if input_tokens.len() < 4 {
        return SimilarityScanReport {
            overall_max_similarity_pct: 0.0,
            corpus_sources_checked,
            local_documents_checked: 0,
            external_records_checked: 0,
            matches,
            warnings: vec!["Provide at least 4 content words to run similarity comparison.".into()],
            scanned_at: now,
        };
    }

    // 1. Scan Local SQLite Library (`papers` + `ai_paper_chunks`)
    if let Some(database) = db {
        if let Ok(conn) = database.lock() {
            corpus_sources_checked.push("Local Paper Library (SQLite)".to_string());
            if let Ok(mut stmt) = conn.prepare(
                "SELECT id, title, COALESCE(abstract_text, ''), COALESCE(venue, ''), publication_year, canonical_doi FROM papers LIMIT 300",
            ) {
                if let Ok(rows) = stmt.query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, Option<i32>>(4)?,
                        row.get::<_, Option<String>>(5)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        local_documents_checked += 1;
                        let (id, title, abs, venue, year, doi) = row;
                        let cand_text = format!("{title} {abs}");
                        let cand_tokens = tokenize_normalized(&cand_text);
                        let verbatim = compute_4gram_overlap(&input_tokens, &cand_tokens);
                        let semantic = compute_tf_cosine_similarity(&input_tokens, &cand_tokens);
                        let combined = verbatim.max(semantic);
                        if verbatim >= 4.0 || semantic >= 22.0 {
                            matches.push(SimilarityMatch {
                                id: format!("local_{id}"),
                                source_scope: "local_library".to_string(),
                                match_kind: if verbatim >= 6.0 {
                                    "verbatim".to_string()
                                } else {
                                    "paraphrase_similarity".to_string()
                                },
                                title,
                                authors: if venue.is_empty() {
                                    "Local Library".to_string()
                                } else {
                                    venue
                                },
                                year,
                                doi,
                                url: None,
                                similarity_pct: (combined * 10.0).round() / 10.0,
                                verbatim_overlap_pct: (verbatim * 10.0).round() / 10.0,
                                matched_excerpt: abs.chars().take(240).collect(),
                                manuscript_excerpt: text.chars().take(180).collect(),
                            });
                        }
                    }
                }
            }
        }
    }

    // 2. Scan External Scholarly APIs (OpenAlex & Semantic Scholar)
    if include_external_apis {
        let client = Client::builder()
            .timeout(Duration::from_secs(12))
            .user_agent("InfinityResearcher/1.0 (mailto:support@infinityresearcher.local)")
            .build()
            .unwrap_or_else(|_| Client::new());

        let segments = extract_query_segments(text, max_chunks.clamp(1, 3));
        let oa_base = openalex_base.trim_end_matches('/');
        let s2_clean = s2_base.trim_end_matches('/');
        let mut seen_titles = HashSet::new();

        if !segments.is_empty() {
            corpus_sources_checked.push("OpenAlex Live API".to_string());
            corpus_sources_checked.push("Semantic Scholar Graph API".to_string());
        }

        for seg in segments {
            // OpenAlex query
            match client
                .get(format!("{oa_base}/works"))
                .query(&[("search", seg.as_str()), ("per-page", "5")])
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(json) = resp.json::<Value>().await {
                        if let Some(items) = json["results"].as_array() {
                            for w in items {
                                external_records_checked += 1;
                                let title = w["title"].as_str().unwrap_or_default().to_string();
                                if title.is_empty()
                                    || !seen_titles.insert(title.to_ascii_lowercase())
                                {
                                    continue;
                                }
                                let abs =
                                    reconstruct_openalex_abstract(&w["abstract_inverted_index"])
                                        .unwrap_or_default();
                                let cand_tokens = tokenize_normalized(&format!("{title} {abs}"));
                                let verbatim = compute_4gram_overlap(&input_tokens, &cand_tokens);
                                let semantic =
                                    compute_tf_cosine_similarity(&input_tokens, &cand_tokens);
                                let combined = verbatim.max(semantic);
                                if verbatim >= 3.0 || semantic >= 20.0 {
                                    let authors = w["authorships"]
                                        .as_array()
                                        .map(|arr| {
                                            arr.iter()
                                                .take(3)
                                                .filter_map(|a| {
                                                    a["author"]["display_name"].as_str()
                                                })
                                                .collect::<Vec<_>>()
                                                .join(", ")
                                        })
                                        .unwrap_or_default();
                                    matches.push(SimilarityMatch {
                                        id: format!(
                                            "oa_{}",
                                            w["id"]
                                                .as_str()
                                                .unwrap_or(&external_records_checked.to_string())
                                        ),
                                        source_scope: "openalex".to_string(),
                                        match_kind: if verbatim >= 5.0 {
                                            "verbatim".to_string()
                                        } else {
                                            "paraphrase_similarity".to_string()
                                        },
                                        title,
                                        authors,
                                        year: w["publication_year"].as_i64().map(|y| y as i32),
                                        doi: w["doi"].as_str().map(ToString::to_string),
                                        url: w["id"].as_str().map(ToString::to_string),
                                        similarity_pct: (combined * 10.0).round() / 10.0,
                                        verbatim_overlap_pct: (verbatim * 10.0).round() / 10.0,
                                        matched_excerpt: abs.chars().take(240).collect(),
                                        manuscript_excerpt: seg.clone(),
                                    });
                                }
                            }
                        }
                    }
                }
                Ok(resp) => {
                    warnings.push(format!("OpenAlex query returned HTTP {}.", resp.status()))
                }
                Err(e) => warnings.push(format!("OpenAlex unreachable: {e}")),
            }

            // Semantic Scholar query
            match client
                .get(format!("{s2_clean}/graph/v1/paper/search"))
                .query(&[
                    ("query", seg.as_str()),
                    ("limit", "4"),
                    ("fields", "title,authors,year,abstract,url,externalIds"),
                ])
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(json) = resp.json::<Value>().await {
                        if let Some(items) = json["data"].as_array() {
                            for p in items {
                                external_records_checked += 1;
                                let title = p["title"].as_str().unwrap_or_default().to_string();
                                if title.is_empty()
                                    || !seen_titles.insert(title.to_ascii_lowercase())
                                {
                                    continue;
                                }
                                let abs = p["abstract"].as_str().unwrap_or_default().to_string();
                                let cand_tokens = tokenize_normalized(&format!("{title} {abs}"));
                                let verbatim = compute_4gram_overlap(&input_tokens, &cand_tokens);
                                let semantic =
                                    compute_tf_cosine_similarity(&input_tokens, &cand_tokens);
                                let combined = verbatim.max(semantic);
                                if verbatim >= 3.0 || semantic >= 20.0 {
                                    let authors = p["authors"]
                                        .as_array()
                                        .map(|arr| {
                                            arr.iter()
                                                .take(3)
                                                .filter_map(|a| a["name"].as_str())
                                                .collect::<Vec<_>>()
                                                .join(", ")
                                        })
                                        .unwrap_or_default();
                                    let doi =
                                        p["externalIds"]["DOI"].as_str().map(ToString::to_string);
                                    matches.push(SimilarityMatch {
                                        id: format!("s2_{external_records_checked}"),
                                        source_scope: "semantic_scholar".to_string(),
                                        match_kind: if verbatim >= 5.0 {
                                            "verbatim".to_string()
                                        } else {
                                            "paraphrase_similarity".to_string()
                                        },
                                        title,
                                        authors,
                                        year: p["year"].as_i64().map(|y| y as i32),
                                        doi,
                                        url: p["url"].as_str().map(ToString::to_string),
                                        similarity_pct: (combined * 10.0).round() / 10.0,
                                        verbatim_overlap_pct: (verbatim * 10.0).round() / 10.0,
                                        matched_excerpt: abs.chars().take(240).collect(),
                                        manuscript_excerpt: seg.clone(),
                                    });
                                }
                            }
                        }
                    }
                }
                Ok(resp) => {
                    warnings.push(format!("Semantic Scholar returned HTTP {}.", resp.status()))
                }
                Err(e) => warnings.push(format!("Semantic Scholar unreachable: {e}")),
            }
        }
    }

    matches.sort_by(|a, b| {
        b.similarity_pct
            .partial_cmp(&a.similarity_pct)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    matches.truncate(12);

    let overall_max_similarity_pct = matches.first().map(|m| m.similarity_pct).unwrap_or(0.0);

    SimilarityScanReport {
        overall_max_similarity_pct,
        corpus_sources_checked,
        local_documents_checked,
        external_records_checked,
        matches,
        warnings,
        scanned_at: now,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    #[tokio::test]
    async fn scans_openalex_inverted_abstracts_and_semantic_scholar_matches() {
        let oa = MockServer::start().await;
        let s2 = MockServer::start().await;

        Mock::given(method("GET"))
            .and(path("/works"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "results": [{
                    "id": "https://openalex.org/W123",
                    "title": "Dense Passage Retrieval for Open Domain Question Answering",
                    "publication_year": 2020,
                    "doi": "https://doi.org/10.18653/v1/2020.emnlp-main.550",
                    "authorships": [{ "author": { "display_name": "Vladimir Karpukhin" } }],
                    "abstract_inverted_index": {
                        "Dense": [0], "passage": [1], "retrieval": [2], "improves": [3],
                        "open": [4], "domain": [5], "question": [6], "answering": [7], "accuracy": [8]
                    }
                }]
            })))
            .mount(&oa)
            .await;

        Mock::given(method("GET"))
            .and(path("/graph/v1/paper/search"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "data": []
            })))
            .mount(&s2)
            .await;

        let report = scan_manuscript_similarity(
            None,
            "Dense passage retrieval improves open domain question answering accuracy across neural scholarly benchmarks.",
            true,
            1,
            &oa.uri(),
            &s2.uri(),
        )
        .await;

        assert_eq!(report.external_records_checked, 1);
        assert!(!report.matches.is_empty());
        assert_eq!(report.matches[0].source_scope, "openalex");
        assert!(report.matches[0].similarity_pct > 25.0);
    }
}
