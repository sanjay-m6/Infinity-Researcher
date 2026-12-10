//! Live academic citation verification against Crossref, OpenAlex, and Retraction Watch metadata.
//!
//! Strictly avoids fabricating verification or overriding unavailable network responses:
//! every check records its authoritative source URL and timestamp or marks the entry `unavailable`.

use std::collections::HashSet;
use std::time::Duration;

use chrono::Utc;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const DEFAULT_CROSSREF_BASE: &str = "https://api.crossref.org";
pub const DEFAULT_OPENALEX_BASE: &str = "https://api.openalex.org";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CitationVerifyInput {
    pub ref_id: String,
    pub key: String,
    #[serde(default)]
    pub doi: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub authors: Vec<String>,
    #[serde(default)]
    pub year: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CitationVerifyResult {
    pub ref_id: String,
    pub key: String,
    /// One of: "verified", "mismatched_metadata", "retracted",
    /// "not_found_hallucination_risk", "rate_limited", "unavailable"
    pub status: String,
    pub source_name: String,
    pub canonical_doi: Option<String>,
    pub resolved_title: Option<String>,
    pub resolved_authors: Vec<String>,
    pub resolved_year: Option<i32>,
    pub resolved_venue: Option<String>,
    pub is_retracted: bool,
    pub retraction_notice: Option<String>,
    pub source_url: Option<String>,
    pub discrepancies: Vec<String>,
    pub checked_at: String,
}

fn clean_doi(raw: &str) -> String {
    raw.trim()
        .trim_start_matches("https://doi.org/")
        .trim_start_matches("http://doi.org/")
        .trim_start_matches("https://dx.doi.org/")
        .trim_start_matches("http://dx.doi.org/")
        .trim_start_matches("doi:")
        .trim_matches(|c: char| matches!(c, '.' | ',' | ';' | ':' | ')' | ']'))
        .trim()
        .to_ascii_lowercase()
}

fn title_token_similarity(a: &str, b: &str) -> f64 {
    let norm = |s: &str| -> HashSet<String> {
        s.to_ascii_lowercase()
            .split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|w| w.len() > 2)
            .map(ToString::to_string)
            .collect()
    };
    let wa = norm(a);
    let wb = norm(b);
    if wa.is_empty() || wb.is_empty() {
        return 0.0;
    }
    let inter = wa.intersection(&wb).count() as f64;
    let union = wa.union(&wb).count() as f64;
    if union == 0.0 {
        0.0
    } else {
        inter / union
    }
}

fn extract_crossref_year(msg: &Value) -> Option<i32> {
    for field in ["published-print", "published-online", "issued", "created"] {
        if let Some(y) = msg[field]["date-parts"][0][0].as_i64() {
            return Some(y as i32);
        }
    }
    None
}

fn extract_crossref_retraction(msg: &Value) -> (bool, Option<String>) {
    if let Some(updates) = msg["update-to"].as_array() {
        for upd in updates {
            let upd_type = upd["type"]
                .as_str()
                .unwrap_or_default()
                .to_ascii_lowercase();
            let label = upd["label"].as_str().unwrap_or_default();
            if upd_type.contains("retract")
                || upd_type.contains("withdraw")
                || label.to_ascii_lowercase().contains("retract")
            {
                let doi = upd["DOI"].as_str().unwrap_or("unspecified update DOI");
                return (
                    true,
                    Some(format!(
                        "Crossref / Retraction Watch update notice ({}): {}",
                        if label.is_empty() { &upd_type } else { label },
                        doi
                    )),
                );
            }
        }
    }
    if let Some(rel) = msg["relation"]["is-retracted-by"].as_array() {
        if !rel.is_empty() {
            let doi = rel[0]["id"]
                .as_str()
                .unwrap_or("retraction notice recorded");
            return (
                true,
                Some(format!("Crossref relation `is-retracted-by`: {doi}")),
            );
        }
    }
    (false, None)
}

fn evaluate_discrepancies(
    input: &CitationVerifyInput,
    resolved_title: Option<&str>,
    resolved_year: Option<i32>,
) -> Vec<String> {
    let mut diffs = Vec::new();
    if let (Some(in_y), Some(res_y)) = (input.year, resolved_year) {
        if (in_y - res_y).abs() > 1 {
            diffs.push(format!(
                "Year mismatch: citation says {in_y}, authoritative registry lists {res_y}."
            ));
        }
    }
    if let (Some(in_t), Some(res_t)) = (input.title.as_deref(), resolved_title) {
        if !in_t.trim().is_empty() && !res_t.trim().is_empty() {
            let sim = title_token_similarity(in_t, res_t);
            if sim < 0.55 {
                diffs.push(format!(
                    "Title mismatch (similarity {:.0}%): expected \"{}\".",
                    sim * 100.0,
                    res_t
                ));
            }
        }
    }
    diffs
}

/// Verifies a batch of parsed citations against Crossref REST API and OpenAlex.
pub async fn verify_citations_live(
    inputs: &[CitationVerifyInput],
    crossref_base: &str,
    openalex_base: &str,
    mailto: Option<&str>,
) -> Vec<CitationVerifyResult> {
    let client = Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent(format!(
            "InfinityResearcher/1.0 ({})",
            mailto.unwrap_or("mailto:support@infinityresearcher.local")
        ))
        .build()
        .unwrap_or_else(|_| Client::new());

    let cr_base = crossref_base.trim_end_matches('/');
    let oa_base = openalex_base.trim_end_matches('/');
    let mut results = Vec::with_capacity(inputs.len());

    for (idx, item) in inputs.iter().enumerate() {
        if idx > 0 {
            tokio::time::sleep(Duration::from_millis(80)).await;
        }
        let now = Utc::now().to_rfc3339();
        let cleaned_doi = item
            .doi
            .as_deref()
            .map(clean_doi)
            .filter(|d| d.starts_with("10."));

        if let Some(doi) = cleaned_doi {
            let encoded = url::form_urlencoded::byte_serialize(doi.as_bytes()).collect::<String>();
            let cr_url = format!("{cr_base}/works/{encoded}");
            let mut cr_req = client.get(&cr_url);
            if let Some(email) = mailto.filter(|s| !s.trim().is_empty()) {
                cr_req = cr_req.query(&[("mailto", email)]);
            }

            match cr_req.send().await {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(json) = resp.json::<Value>().await {
                        let msg = &json["message"];
                        let resolved_title = msg["title"][0].as_str().map(ToString::to_string);
                        let resolved_year = extract_crossref_year(msg);
                        let resolved_venue =
                            msg["container-title"][0].as_str().map(ToString::to_string);
                        let resolved_authors = msg["author"]
                            .as_array()
                            .map(|arr| {
                                arr.iter()
                                    .take(8)
                                    .filter_map(|a| {
                                        let g = a["given"].as_str().unwrap_or_default().trim();
                                        let f = a["family"].as_str().unwrap_or_default().trim();
                                        let full = format!("{g} {f}").trim().to_string();
                                        (!full.is_empty()).then_some(full)
                                    })
                                    .collect::<Vec<_>>()
                            })
                            .unwrap_or_default();

                        let (mut is_retracted, mut retraction_notice) =
                            extract_crossref_retraction(msg);

                        // Also check OpenAlex for `is_retracted` flag if Crossref didn't flag retraction
                        if !is_retracted {
                            if let Ok(oa_res) = client
                                .get(format!("{oa_base}/works/https://doi.org/{doi}"))
                                .send()
                                .await
                            {
                                if oa_res.status().is_success() {
                                    if let Ok(oa_json) = oa_res.json::<Value>().await {
                                        if oa_json["is_retracted"].as_bool() == Some(true) {
                                            is_retracted = true;
                                            retraction_notice = Some(
                                                "Flagged as retracted in OpenAlex / Retraction Watch index."
                                                    .to_string(),
                                            );
                                        }
                                    }
                                }
                            }
                        }

                        let discrepancies =
                            evaluate_discrepancies(item, resolved_title.as_deref(), resolved_year);
                        let status = if is_retracted {
                            "retracted"
                        } else if !discrepancies.is_empty() {
                            "mismatched_metadata"
                        } else {
                            "verified"
                        };

                        results.push(CitationVerifyResult {
                            ref_id: item.ref_id.clone(),
                            key: item.key.clone(),
                            status: status.to_string(),
                            source_name: if is_retracted {
                                "Crossref + Retraction Watch".to_string()
                            } else {
                                "Crossref".to_string()
                            },
                            canonical_doi: Some(doi.clone()),
                            resolved_title,
                            resolved_authors,
                            resolved_year,
                            resolved_venue,
                            is_retracted,
                            retraction_notice,
                            source_url: Some(format!("https://doi.org/{doi}")),
                            discrepancies,
                            checked_at: now,
                        });
                        continue;
                    }
                }
                Ok(resp) if resp.status().as_u16() == 429 => {
                    results.push(CitationVerifyResult {
                        ref_id: item.ref_id.clone(),
                        key: item.key.clone(),
                        status: "rate_limited".to_string(),
                        source_name: "Crossref".to_string(),
                        canonical_doi: Some(doi),
                        resolved_title: None,
                        resolved_authors: Vec::new(),
                        resolved_year: None,
                        resolved_venue: None,
                        is_retracted: false,
                        retraction_notice: None,
                        source_url: None,
                        discrepancies: vec![
                            "Crossref API rate limit reached (HTTP 429).".to_string()
                        ],
                        checked_at: now,
                    });
                    continue;
                }
                Ok(resp) if resp.status().as_u16() == 404 => {
                    // Check OpenAlex before flagging hallucination risk
                    if let Some(oa_hit) =
                        lookup_openalex_work(&client, oa_base, Some(&doi), item).await
                    {
                        results.push(oa_hit);
                        continue;
                    }
                    results.push(CitationVerifyResult {
                        ref_id: item.ref_id.clone(),
                        key: item.key.clone(),
                        status: "not_found_hallucination_risk".to_string(),
                        source_name: "Crossref + OpenAlex".to_string(),
                        canonical_doi: Some(doi),
                        resolved_title: None,
                        resolved_authors: Vec::new(),
                        resolved_year: None,
                        resolved_venue: None,
                        is_retracted: false,
                        retraction_notice: None,
                        source_url: None,
                        discrepancies: vec![
                            "DOI returned HTTP 404 from Crossref and OpenAlex — potential fabricated or erroneous DOI."
                                .to_string(),
                        ],
                        checked_at: now,
                    });
                    continue;
                }
                _ => {
                    // Network/transport failure -> fall through to OpenAlex check or explicit unavailable
                }
            }
        }

        // Title-based OpenAlex lookup (works for references without DOIs or when Crossref was unreachable)
        if let Some(oa_hit) = lookup_openalex_work(&client, oa_base, None, item).await {
            results.push(oa_hit);
            continue;
        }

        results.push(CitationVerifyResult {
            ref_id: item.ref_id.clone(),
            key: item.key.clone(),
            status: "unavailable".to_string(),
            source_name: "Unverified".to_string(),
            canonical_doi: item.doi.clone(),
            resolved_title: None,
            resolved_authors: Vec::new(),
            resolved_year: None,
            resolved_venue: None,
            is_retracted: false,
            retraction_notice: None,
            source_url: None,
            discrepancies: vec![
                "Authoritative Crossref/OpenAlex verification unavailable (offline or unmatched query)."
                    .to_string(),
            ],
            checked_at: now,
        });
    }

    results
}

async fn lookup_openalex_work(
    client: &Client,
    oa_base: &str,
    doi: Option<&str>,
    item: &CitationVerifyInput,
) -> Option<CitationVerifyResult> {
    let now = Utc::now().to_rfc3339();
    let resp = if let Some(d) = doi {
        client
            .get(format!("{oa_base}/works/https://doi.org/{d}"))
            .send()
            .await
            .ok()?
    } else {
        let title = item.title.as_deref()?.trim();
        if title.len() < 8 {
            return None;
        }
        client
            .get(format!("{oa_base}/works"))
            .query(&[("search", title), ("per-page", "1")])
            .send()
            .await
            .ok()?
    };

    if !resp.status().is_success() {
        return None;
    }

    let body = resp.json::<Value>().await.ok()?;
    let work = if doi.is_some() {
        &body
    } else {
        body["results"].as_array()?.first()?
    };

    let res_title = work["title"].as_str().map(ToString::to_string);
    if doi.is_none() {
        let sim = title_token_similarity(
            item.title.as_deref().unwrap_or_default(),
            res_title.as_deref().unwrap_or_default(),
        );
        if sim < 0.65 {
            return Some(CitationVerifyResult {
                ref_id: item.ref_id.clone(),
                key: item.key.clone(),
                status: "not_found_hallucination_risk".to_string(),
                source_name: "OpenAlex".to_string(),
                canonical_doi: None,
                resolved_title: res_title,
                resolved_authors: Vec::new(),
                resolved_year: None,
                resolved_venue: None,
                is_retracted: false,
                retraction_notice: None,
                source_url: None,
                discrepancies: vec![
                    "No sufficiently matching scholarly record found by title in OpenAlex."
                        .to_string(),
                ],
                checked_at: now,
            });
        }
    }

    let res_year = work["publication_year"].as_i64().map(|y| y as i32);
    let res_doi = work["doi"]
        .as_str()
        .map(clean_doi)
        .filter(|d| d.starts_with("10."));
    let res_venue = work["primary_location"]["source"]["display_name"]
        .as_str()
        .map(ToString::to_string);
    let res_authors = work["authorships"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .take(8)
                .filter_map(|a| {
                    a["author"]["display_name"]
                        .as_str()
                        .map(ToString::to_string)
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let is_retracted = work["is_retracted"].as_bool() == Some(true);
    let discrepancies = evaluate_discrepancies(item, res_title.as_deref(), res_year);

    let status = if is_retracted {
        "retracted"
    } else if !discrepancies.is_empty() {
        "mismatched_metadata"
    } else {
        "verified"
    };

    Some(CitationVerifyResult {
        ref_id: item.ref_id.clone(),
        key: item.key.clone(),
        status: status.to_string(),
        source_name: "OpenAlex".to_string(),
        canonical_doi: res_doi.clone(),
        resolved_title: res_title,
        resolved_authors: res_authors,
        resolved_year: res_year,
        resolved_venue: res_venue,
        is_retracted,
        retraction_notice: is_retracted
            .then(|| "Marked as retracted (`is_retracted: true`) in OpenAlex.".to_string()),
        source_url: work["id"]
            .as_str()
            .map(ToString::to_string)
            .or_else(|| res_doi.map(|d| format!("https://doi.org/{d}"))),
        discrepancies,
        checked_at: now,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    #[tokio::test]
    async fn verifies_crossref_metadata_detects_retraction_and_404_hallucination_risk() {
        let cr_server = MockServer::start().await;
        let oa_server = MockServer::start().await;

        // 1. Valid & retracted Crossref record
        Mock::given(method("GET"))
            .and(path("/works/10.1234%2Fretracted.1"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "message": {
                    "title": ["Study on Retracted Findings"],
                    "published-print": { "date-parts": [[2021]] },
                    "container-title": ["Journal of Testing"],
                    "author": [{ "given": "Ada", "family": "Lovelace" }],
                    "update-to": [{ "type": "retraction", "label": "Retraction", "DOI": "10.1234/retraction-notice" }]
                }
            })))
            .mount(&cr_server)
            .await;

        // 2. Mismatched year on valid Crossref record + non-retracted OpenAlex
        Mock::given(method("GET"))
            .and(path("/works/10.5555%2Fvalid.2020"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "message": {
                    "title": ["Attention Mechanism Benchmarking"],
                    "published-print": { "date-parts": [[2020]] },
                    "container-title": ["NeurIPS"],
                    "author": [{ "given": "Alan", "family": "Turing" }]
                }
            })))
            .mount(&cr_server)
            .await;
        Mock::given(method("GET"))
            .and(path("/works/https://doi.org/10.5555/valid.2020"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "is_retracted": false
            })))
            .mount(&oa_server)
            .await;

        // 3. Fabricated DOI returning 404 everywhere
        Mock::given(method("GET"))
            .and(path("/works/10.9999%2Ffake.999"))
            .respond_with(ResponseTemplate::new(404))
            .mount(&cr_server)
            .await;
        Mock::given(method("GET"))
            .and(path("/works/https://doi.org/10.9999/fake.999"))
            .respond_with(ResponseTemplate::new(404))
            .mount(&oa_server)
            .await;

        let inputs = vec![
            CitationVerifyInput {
                ref_id: "r1".into(),
                key: "1".into(),
                doi: Some("10.1234/retracted.1".into()),
                title: Some("Study on Retracted Findings".into()),
                authors: vec!["Ada Lovelace".into()],
                year: Some(2021),
            },
            CitationVerifyInput {
                ref_id: "r2".into(),
                key: "2".into(),
                doi: Some("10.5555/valid.2020".into()),
                title: Some("Attention Mechanism Benchmarking".into()),
                authors: vec!["Alan Turing".into()],
                year: Some(2024), // deliberate year mismatch
            },
            CitationVerifyInput {
                ref_id: "r3".into(),
                key: "3".into(),
                doi: Some("10.9999/fake.999".into()),
                title: Some("Nonexistent AI Citation".into()),
                authors: vec![],
                year: Some(2025),
            },
        ];

        let out = verify_citations_live(
            &inputs,
            &cr_server.uri(),
            &oa_server.uri(),
            Some("test@example.org"),
        )
        .await;

        assert_eq!(out.len(), 3);
        assert_eq!(out[0].status, "retracted");
        assert!(out[0].is_retracted);
        assert_eq!(out[1].status, "mismatched_metadata");
        assert!(!out[1].discrepancies.is_empty());
        assert_eq!(out[2].status, "not_found_hallucination_risk");
    }
}
