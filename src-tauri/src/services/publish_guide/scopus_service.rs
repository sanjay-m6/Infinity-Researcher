use std::collections::{BTreeSet, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use chrono::{Datelike, Utc};
use quick_xml::events::Event;
use quick_xml::Reader;
use regex::Regex;
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use strsim::normalized_levenshtein;
use tauri::{AppHandle, Emitter};
use tracing::{debug, warn};
use url::Url;
use zip::ZipArchive;

use crate::database::Database;
use crate::domain::publish_guide::*;
use crate::errors::AppError;
use crate::repositories::{PublishGuideRepository, SettingsRepository};
use crate::services::file_integrity::FileIntegrityService;
use crate::services::publish_guide::journal_verification_service::JournalVerificationService;
use crate::services::publish_guide::publication_discovery_service::{
    normalize_issn_candidate, PublicationDiscoveryService,
};

const POLITE_USER_AGENT: &str = concat!(
    "InfinityResearcher/",
    env!("CARGO_PKG_VERSION"),
    " (Desktop Academic Research App; mailto:researcher@local-desktop.app)"
);

const SETTINGS_SCOPUS_API_KEY: &str = "scopus_api_key";
const SETTINGS_OPENALEX_API_KEY: &str = "openalex_api_key";

const MAX_BATCH_ENTRIES: usize = 100;
const MAX_ONLINE_ENRICH_ROWS: usize = 15;
const MAX_SUMMARY_VENUES: usize = 250;

pub struct ScopusService;

/// Structured result returned by `check_scopus_serial_title`.
#[derive(Debug, Clone)]
pub struct ScopusSerialTitleOutcome {
    pub found: bool,
    pub scopus_status: Option<String>,
    pub is_active: Option<bool>,
    pub title: Option<String>,
    pub publisher: Option<String>,
    pub prism_issn: Option<String>,
    pub prism_eissn: Option<String>,
    pub source_id: Option<String>,
    pub subject_areas: Vec<VenueTopic>,
    pub is_open_access: Option<bool>,
    pub citescore: Option<f64>,
    pub snip: Option<f64>,
    pub sjr: Option<f64>,
    pub coverage_range: Option<String>,
    pub evidence_url: Option<String>,
    pub signal: VerificationSignal,
}

impl ScopusSerialTitleOutcome {
    /// Evaluates title similarity against an expected venue name (`normalized_levenshtein >= 0.25`)
    /// before permitting `scopus_status = Some("verified")`.
    pub fn evaluate_for_venue(
        mut self,
        expected_title: Option<&str>,
        issn: &str,
        now: &str,
    ) -> (Self, bool) {
        if !self.found {
            return (self, false);
        }

        if let (Some(exp), Some(actual)) = (
            expected_title.map(str::trim).filter(|s| !s.is_empty()),
            self.title.as_deref(),
        ) {
            let norm_exp = normalize_venue_name(exp);
            let norm_act = normalize_venue_name(actual);
            if !norm_exp.is_empty() && !norm_act.is_empty() {
                let sim = normalized_levenshtein(&norm_exp, &norm_act);
                if sim < 0.25 {
                    self.scopus_status = Some("caution".to_string());
                    self.signal = VerificationSignal {
                        signal_key: "scopus_serial_title".to_string(),
                        source_name: "Elsevier Scopus Serial Title API".to_string(),
                        status: "warn".to_string(),
                        weight: -0.25,
                        summary: format!(
                            "ISSN {} in Elsevier Scopus resolves to '{}' (title similarity {:.2} < 0.25 vs '{}').",
                            issn, actual, sim, exp
                        ),
                        evidence_url: self.evidence_url.clone(),
                        checked_at: now.to_string(),
                    };
                    return (self, true);
                }
            }
        }

        (self, false)
    }
}

/// Queries the official Elsevier Scopus Serial Title API (`GET {scopus_base_url}/issn/{issn}`).
/// Respects zero-fabrication: returns `not_in_scopus` on 404/empty response and `unavailable`
/// (with `scopus_status: None`) on auth/rate-limit/network failures.
pub async fn check_scopus_serial_title(
    client: &Client,
    scopus_base_url: &str,
    issn: &str,
    api_key: &str,
    now: &str,
) -> ScopusSerialTitleOutcome {
    let clean_issn = normalize_issn_candidate(issn).unwrap_or_else(|| issn.trim().to_string());
    let clean_key = api_key.trim();

    if clean_issn.is_empty() || clean_key.is_empty() {
        return ScopusSerialTitleOutcome {
            found: false,
            scopus_status: None,
            is_active: None,
            title: None,
            publisher: None,
            prism_issn: None,
            prism_eissn: None,
            source_id: None,
            subject_areas: Vec::new(),
            is_open_access: None,
            citescore: None,
            snip: None,
            sjr: None,
            coverage_range: None,
            evidence_url: None,
            signal: VerificationSignal {
                signal_key: "scopus_serial_title".to_string(),
                source_name: "Elsevier Scopus Serial Title API".to_string(),
                status: "unverified".to_string(),
                weight: 0.0,
                summary: "Scopus Serial Title check skipped: missing ISSN or API key.".to_string(),
                evidence_url: None,
                checked_at: now.to_string(),
            },
        };
    }

    let base = scopus_base_url.trim_end_matches('/');
    let mut url = match Url::parse(base) {
        Ok(u) => u,
        Err(e) => {
            return unavailable_scopus_outcome(
                now,
                format!("Invalid Elsevier Scopus Serial Title endpoint URL: {}", e),
            );
        }
    };
    {
        let Ok(mut segs) = url.path_segments_mut() else {
            return unavailable_scopus_outcome(
                now,
                "Elsevier Scopus Serial Title base URL cannot accept path segments.".to_string(),
            );
        };
        segs.push("issn");
        segs.push(&clean_issn);
    }

    debug!(url = %url, "Querying Elsevier Scopus Serial Title API");
    let resp = match client
        .get(url)
        .header("X-ELS-APIKey", clean_key)
        .header("Accept", "application/json")
        .header("User-Agent", POLITE_USER_AGENT)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return unavailable_scopus_outcome(
                now,
                format!("Elsevier Scopus Serial Title API request failed: {}", e),
            );
        }
    };

    let status = resp.status();
    if status == StatusCode::NOT_FOUND {
        return not_in_scopus_outcome(&clean_issn, now);
    }
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return unavailable_scopus_outcome(
            now,
            format!(
                "Elsevier Scopus API key rejected or lacks Serial Title entitlement (HTTP {}).",
                status.as_u16()
            ),
        );
    }
    if status == StatusCode::TOO_MANY_REQUESTS {
        return unavailable_scopus_outcome(
            now,
            "Elsevier Scopus Serial Title API rate limit reached (HTTP 429).".to_string(),
        );
    }
    if !status.is_success() {
        return unavailable_scopus_outcome(
            now,
            format!(
                "Elsevier Scopus Serial Title API returned HTTP {}.",
                status.as_u16()
            ),
        );
    }

    let payload: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return unavailable_scopus_outcome(
                now,
                format!("Elsevier Scopus Serial Title JSON parse failed: {}", e),
            );
        }
    };

    if let Some(err_code) = extract_scopus_error_code(&payload) {
        if err_code.to_ascii_uppercase().contains("RESOURCE_NOT_FOUND")
            || err_code.to_ascii_uppercase().contains("NOT_FOUND")
        {
            return not_in_scopus_outcome(&clean_issn, now);
        }
        return unavailable_scopus_outcome(
            now,
            format!("Elsevier Scopus Serial Title API error: {}", err_code),
        );
    }

    let entry_opt = payload
        .get("serial-metadata-response")
        .and_then(|r| r.get("entry"))
        .and_then(|e| {
            if let Some(arr) = e.as_array() {
                arr.first()
            } else if e.is_object() {
                Some(e)
            } else {
                None
            }
        });

    let Some(entry) = entry_opt else {
        return not_in_scopus_outcome(&clean_issn, now);
    };

    let title = json_str(entry.get("dc:title")).or_else(|| json_str(entry.get("title")));
    let publisher =
        json_str(entry.get("dc:publisher")).or_else(|| json_str(entry.get("publisher")));
    let prism_issn = json_str(entry.get("prism:issn")).and_then(|s| normalize_issn_candidate(&s));
    let prism_eissn = json_str(entry.get("prism:eIssn"))
        .or_else(|| json_str(entry.get("prism:eissn")))
        .and_then(|s| normalize_issn_candidate(&s));
    let source_id =
        json_str_or_num(entry.get("source-id")).or_else(|| json_str_or_num(entry.get("sourceId")));

    if title.is_none() && source_id.is_none() && prism_issn.is_none() && prism_eissn.is_none() {
        return not_in_scopus_outcome(&clean_issn, now);
    }

    let subject_areas = parse_scopus_subject_areas(entry.get("subject-area"));
    let citescore = extract_citescore(entry);
    let snip = extract_serial_metric(entry, "SNIPList", "SNIP");
    let sjr = extract_serial_metric(entry, "SJRList", "SJR");
    let is_open_access = parse_scopus_oa_flag(entry);
    let (is_active, coverage_range, status_detail) = parse_scopus_active_and_coverage(entry);
    let evidence_url = extract_scopus_evidence_url(entry, source_id.as_deref());

    let mut metrics_parts = Vec::new();
    if let Some(cs) = citescore {
        metrics_parts.push(format!("CiteScore {:.2}", cs));
    }
    if let Some(s) = sjr {
        metrics_parts.push(format!("SJR {:.3}", s));
    }
    if let Some(n) = snip {
        metrics_parts.push(format!("SNIP {:.3}", n));
    }
    let metrics_suffix = if metrics_parts.is_empty() {
        String::new()
    } else {
        format!(" [{}]", metrics_parts.join(", "))
    };
    let cov_suffix = coverage_range
        .as_deref()
        .map(|c| format!(" (Coverage: {})", c))
        .unwrap_or_default();

    let display_title = title.clone().unwrap_or_else(|| clean_issn.clone());

    let (scopus_status, signal) = if is_active == Some(false) {
        let reason = status_detail.unwrap_or_else(|| "Discontinued / Inactive".to_string());
        (
            Some("discontinued".to_string()),
            VerificationSignal {
                signal_key: "scopus_serial_title".to_string(),
                source_name: "Elsevier Scopus Serial Title API".to_string(),
                status: "warn".to_string(),
                weight: -0.20,
                summary: format!(
                    "Journal '{}' (ISSN {}) is marked '{}' in Elsevier Scopus{}{}.",
                    display_title, clean_issn, reason, cov_suffix, metrics_suffix
                ),
                evidence_url: evidence_url.clone(),
                checked_at: now.to_string(),
            },
        )
    } else {
        (
            Some("verified".to_string()),
            VerificationSignal {
                signal_key: "scopus_serial_title".to_string(),
                source_name: "Elsevier Scopus Serial Title API".to_string(),
                status: "pass".to_string(),
                weight: 0.35,
                summary: format!(
                    "Active title '{}' verified in Elsevier Scopus (Source ID: {}){}{}.",
                    display_title,
                    source_id.as_deref().unwrap_or("n/a"),
                    cov_suffix,
                    metrics_suffix
                ),
                evidence_url: evidence_url.clone(),
                checked_at: now.to_string(),
            },
        )
    };

    ScopusSerialTitleOutcome {
        found: true,
        scopus_status,
        is_active,
        title,
        publisher,
        prism_issn,
        prism_eissn,
        source_id,
        subject_areas,
        is_open_access,
        citescore,
        snip,
        sjr,
        coverage_range,
        evidence_url,
        signal,
    }
}

fn not_in_scopus_outcome(issn: &str, now: &str) -> ScopusSerialTitleOutcome {
    ScopusSerialTitleOutcome {
        found: false,
        scopus_status: Some("not_in_scopus".to_string()),
        is_active: None,
        title: None,
        publisher: None,
        prism_issn: None,
        prism_eissn: None,
        source_id: None,
        subject_areas: Vec::new(),
        is_open_access: None,
        citescore: None,
        snip: None,
        sjr: None,
        coverage_range: None,
        evidence_url: None,
        signal: VerificationSignal {
            signal_key: "scopus_serial_title".to_string(),
            source_name: "Elsevier Scopus Serial Title API".to_string(),
            status: "missing".to_string(),
            weight: 0.0,
            summary: format!(
                "ISSN {} was not found in Elsevier Scopus Serial Title API.",
                issn
            ),
            evidence_url: None,
            checked_at: now.to_string(),
        },
    }
}

fn unavailable_scopus_outcome(now: &str, summary: String) -> ScopusSerialTitleOutcome {
    ScopusSerialTitleOutcome {
        found: false,
        scopus_status: None,
        is_active: None,
        title: None,
        publisher: None,
        prism_issn: None,
        prism_eissn: None,
        source_id: None,
        subject_areas: Vec::new(),
        is_open_access: None,
        citescore: None,
        snip: None,
        sjr: None,
        coverage_range: None,
        evidence_url: None,
        signal: VerificationSignal {
            signal_key: "scopus_serial_title".to_string(),
            source_name: "Elsevier Scopus Serial Title API".to_string(),
            status: "unavailable".to_string(),
            weight: 0.0,
            summary,
            evidence_url: None,
            checked_at: now.to_string(),
        },
    }
}

fn json_str(val: Option<&Value>) -> Option<String> {
    val.and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

fn json_str_or_num(val: Option<&Value>) -> Option<String> {
    val.and_then(|v| {
        if let Some(s) = v.as_str() {
            let t = s.trim();
            (!t.is_empty()).then(|| t.to_string())
        } else if let Some(n) = v.as_i64() {
            Some(n.to_string())
        } else {
            v.as_u64().map(|n| n.to_string())
        }
    })
}

fn json_f64(val: Option<&Value>) -> Option<f64> {
    val.and_then(|v| {
        v.as_f64()
            .or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
    })
}

fn extract_scopus_error_code(payload: &Value) -> Option<String> {
    if let Some(err) = payload
        .pointer("/service-error/status/statusCode")
        .or_else(|| payload.pointer("/serial-metadata-response/error"))
    {
        if let Some(s) = err.as_str() {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn parse_scopus_subject_areas(val: Option<&Value>) -> Vec<VenueTopic> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let Some(v) = val else {
        return out;
    };

    let items: Vec<&Value> = if let Some(arr) = v.as_array() {
        arr.iter().collect()
    } else if v.is_object() || v.is_string() {
        vec![v]
    } else {
        Vec::new()
    };

    for item in items {
        let name_opt = if let Some(s) = item.as_str() {
            let t = s.trim();
            (!t.is_empty()).then(|| t.to_string())
        } else {
            json_str(item.get("$"))
                .or_else(|| json_str(item.get("name")))
                .or_else(|| json_str(item.get("@abbrev")))
        };
        if let Some(name) = name_opt {
            if seen.insert(name.to_ascii_lowercase()) {
                out.push(VenueTopic {
                    id: Some("subject_area".to_string()),
                    name,
                    score: None,
                });
            }
        }
    }
    out
}

fn extract_citescore(entry: &Value) -> Option<f64> {
    let info = entry.get("citeScoreYearInfoList")?;
    json_f64(info.get("citeScoreCurrentMetric")).or_else(|| json_f64(info.get("citeScoreTracker")))
}

fn extract_serial_metric(entry: &Value, list_key: &str, item_key: &str) -> Option<f64> {
    let container = entry.get(list_key)?.get(item_key)?;
    let first = if let Some(arr) = container.as_array() {
        arr.first()?
    } else {
        container
    };
    json_f64(first.get("$")).or_else(|| json_f64(first.get("value")))
}

fn parse_scopus_oa_flag(entry: &Value) -> Option<bool> {
    if let Some(b) = entry.get("openaccessArticle").and_then(|v| v.as_bool()) {
        return Some(b);
    }
    match entry.get("openaccess") {
        Some(Value::Bool(b)) => Some(*b),
        Some(Value::Number(n)) => n.as_i64().map(|x| x != 0),
        Some(Value::String(s)) => match s.trim().to_ascii_lowercase().as_str() {
            "1" | "true" | "yes" | "open access" | "doaj" => Some(true),
            "0" | "false" | "no" | "not open access" => Some(false),
            _ => None,
        },
        _ => None,
    }
}

fn parse_scopus_active_and_coverage(
    entry: &Value,
) -> (Option<bool>, Option<String>, Option<String>) {
    let start_yr = json_str_or_num(entry.get("coverageStartYear"))
        .or_else(|| json_str_or_num(entry.get("coverage-start-year")));
    let end_yr = json_str_or_num(entry.get("coverageEndYear"))
        .or_else(|| json_str_or_num(entry.get("coverage-end-year")));
    let cov_raw = json_str(entry.get("coverage"));

    let coverage_range = match (&start_yr, &end_yr) {
        (Some(s), Some(e)) => Some(format!("{}-{}", s, e)),
        (Some(s), None) => Some(format!("{}-present", s)),
        (None, Some(e)) => Some(format!("until {}", e)),
        (None, None) => cov_raw,
    };

    // Check explicit discontinued boolean first
    if let Some(disc) = entry
        .get("discontinued")
        .or_else(|| entry.get("isDiscontinued"))
        .and_then(|v| v.as_bool())
    {
        return (
            Some(!disc),
            coverage_range,
            Some(if disc { "Discontinued" } else { "Active" }.to_string()),
        );
    }
    if let Some(act) = entry.get("active").and_then(|v| v.as_bool()) {
        return (
            Some(act),
            coverage_range,
            Some(if act { "Active" } else { "Inactive" }.to_string()),
        );
    }

    for key in [
        "status",
        "active-or-inactive",
        "activeOrInactive",
        "coverage-status",
        "coverageStatus",
    ] {
        if let Some(raw_status) = json_str(entry.get(key)) {
            let low = raw_status.to_ascii_lowercase();
            if low.contains("inactive")
                || low.contains("discontinued")
                || low.contains("cancelled")
                || low.contains("canceled")
                || low.contains("ceased")
                || low.contains("dropped")
            {
                return (Some(false), coverage_range, Some(raw_status));
            }
            if low == "active" || low.contains("active") || low == "indexed" || low == "current" {
                return (Some(true), coverage_range, Some(raw_status));
            }
        }
    }

    if let Some(ref e) = end_yr {
        let low = e.trim().to_ascii_lowercase();
        if low == "present" || low == "ongoing" || low == "current" {
            return (Some(true), coverage_range, Some("Active".to_string()));
        }
        if let Ok(year_num) = low.parse::<i32>() {
            let current_year = Utc::now().year();
            if year_num > 1900 && year_num < current_year - 1 {
                return (
                    Some(false),
                    coverage_range,
                    Some(format!("Discontinued (coverage ended {})", year_num)),
                );
            }
            return (Some(true), coverage_range, Some("Active".to_string()));
        }
    }

    (Some(true), coverage_range, None)
}

fn extract_scopus_evidence_url(entry: &Value, source_id: Option<&str>) -> Option<String> {
    if let Some(link_val) = entry.get("link") {
        let links: Vec<&Value> = if let Some(arr) = link_val.as_array() {
            arr.iter().collect()
        } else if link_val.is_object() {
            vec![link_val]
        } else {
            Vec::new()
        };
        for link in &links {
            let r = json_str(link.get("@ref")).unwrap_or_default();
            if r.eq_ignore_ascii_case("scopus-source") {
                if let Some(href) = json_str(link.get("@href")) {
                    return Some(href);
                }
            }
        }
        for link in &links {
            if let Some(href) = json_str(link.get("@href")) {
                if href.starts_with("https://") || href.starts_with("http://") {
                    return Some(href);
                }
            }
        }
    }
    source_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|sid| format!("https://www.scopus.com/sourceid/{}", sid))
}

// =============================================================================
// Official Scopus Source Title List Importer (.xlsx / .csv / .tsv)
// =============================================================================

#[derive(Debug, Clone)]
struct ScopusParsedRow {
    source_record_id: Option<String>,
    title: String,
    print_issn: Option<String>,
    e_issn: Option<String>,
    publisher: Option<String>,
    scopus_status: String,
    is_active: bool,
    is_discontinued: bool,
    is_open_access: Option<bool>,
    is_in_doaj: bool,
    venue_type: VenueType,
    subject_areas: Vec<String>,
    warnings: Vec<String>,
}

#[derive(Debug, Default)]
struct ScopusColumnMap {
    source_record_id: Option<usize>,
    title: Option<usize>,
    print_issn: Option<usize>,
    e_issn: Option<usize>,
    publisher: Option<usize>,
    active_status: Option<usize>,
    oa_status: Option<usize>,
    source_type: Option<usize>,
    coverage: Option<usize>,
    subject_cols: Vec<(usize, Option<String>)>,
}

impl ScopusService {
    /// Parses and imports an official Elsevier Scopus Source Title List (`.xlsx`, `.csv`, or `.tsv`)
    /// into `publish_venues`, optionally filtering by subject area and enriching top rows online.
    pub async fn import_scopus_title_list(
        db: &Database,
        discovery: &PublicationDiscoveryService,
        file_path: &str,
        subject_area_filter: Option<String>,
        enrich_online: bool,
    ) -> Result<ScopusTitleListImportSummary, AppError> {
        let (canon_path, ext, file_name) = validate_scopus_list_path(file_path)?;

        let path_for_parse = canon_path.clone();
        let ext_for_parse = ext.clone();
        let (raw_rows, mut warnings) =
            tokio::task::spawn_blocking(move || match ext_for_parse.as_str() {
                "xlsx" => parse_xlsx_rows(&path_for_parse).map(|r| (r, Vec::new())),
                "csv" => parse_delimited_file(&path_for_parse, b','),
                "tsv" => parse_delimited_file(&path_for_parse, b'\t'),
                other => Err(AppError::Validation(format!(
                    "Unsupported Scopus list extension '.{}'.",
                    other
                ))),
            })
            .await
            .map_err(|e| AppError::Internal(format!("Scopus list parser task failed: {}", e)))??;

        let (header_idx, col_map) = detect_scopus_headers(&raw_rows)?;
        let filter_norm = subject_area_filter
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_ascii_lowercase());

        let mut total_rows = 0usize;
        let mut parsed_rows: Vec<ScopusParsedRow> = Vec::new();
        let mut all_subject_areas: BTreeSet<String> = BTreeSet::new();

        for (offset, row) in raw_rows.iter().enumerate().skip(header_idx + 1) {
            if row.iter().all(|c| c.trim().is_empty()) {
                continue;
            }
            total_rows += 1;

            let parsed = map_scopus_data_row(offset + 1, row, &col_map);
            let Some(parsed_row) = parsed else {
                warnings.push(format!(
                    "Row {}: skipped entry with empty Source Title.",
                    offset + 1
                ));
                continue;
            };

            warnings.extend(parsed_row.warnings.iter().cloned());

            if let Some(ref f) = filter_norm {
                let matches_subject = parsed_row
                    .subject_areas
                    .iter()
                    .any(|sa| sa.to_ascii_lowercase().contains(f));
                if !matches_subject {
                    continue;
                }
            }

            for sa in &parsed_row.subject_areas {
                all_subject_areas.insert(sa.clone());
            }
            parsed_rows.push(parsed_row);
        }

        let now = Utc::now().to_rfc3339();
        let mut matched_active_count = 0usize;
        let mut discontinued_count = 0usize;
        let mut imported_count = 0usize;
        let mut imported_venues: Vec<VenueRecord> = Vec::new();

        {
            let mut conn = db.lock()?;
            let tx = conn.transaction()?;

            for row in &parsed_rows {
                if row.is_active {
                    matched_active_count += 1;
                }
                if row.is_discontinued {
                    discontinued_count += 1;
                }

                let venue = build_scopus_list_venue(row, &file_name, &now);
                let saved = PublishGuideRepository::upsert_venue(&tx, &venue)?;
                imported_count += 1;
                if imported_venues.len() < MAX_SUMMARY_VENUES {
                    imported_venues.push(saved);
                }
            }

            tx.commit()?;
        }

        if parsed_rows.len() > MAX_SUMMARY_VENUES {
            warnings.push(format!(
                "Imported {} venues into SQLite; summary preview capped at {} rows.",
                imported_count, MAX_SUMMARY_VENUES
            ));
        }

        let mut enriched_via_registries = 0usize;
        if enrich_online && !imported_venues.is_empty() {
            let openalex_key = {
                let conn = db.lock()?;
                read_setting_opt(&conn, SETTINGS_OPENALEX_API_KEY)
            };

            for venue in imported_venues.iter_mut().take(MAX_ONLINE_ENRICH_ROWS) {
                let lookup_issn = venue
                    .issn
                    .as_deref()
                    .or(venue.eissn.as_deref())
                    .map(ToOwned::to_owned);

                let (oa_res, cr_res, doaj_res) = if let Some(ref issn) = lookup_issn {
                    tokio::join!(
                        discovery.lookup_openalex_by_issn(issn, openalex_key.as_deref()),
                        discovery.lookup_crossref_by_issn(issn),
                        discovery.lookup_doaj_by_issn(issn),
                    )
                } else {
                    let hits = discovery
                        .fetch_all_registries(&venue.name, 3, openalex_key.as_deref())
                        .await;
                    let norm_target = normalize_venue_name(&venue.name);
                    let best = hits.into_iter().find(|c| {
                        let nc = normalize_venue_name(&c.name);
                        nc == norm_target || normalized_levenshtein(&nc, &norm_target) >= 0.75
                    });
                    if let Some(matched) = best {
                        let merged = merge_two_venues(venue.clone(), matched);
                        if let Ok(saved) = upsert_merged_safe(db, merged) {
                            *venue = saved;
                            enriched_via_registries += 1;
                        }
                    }
                    continue;
                };

                let mut candidate = venue.clone();
                let mut any_match = false;
                if let Ok(Some(oa)) = oa_res {
                    candidate = merge_two_venues(candidate, oa);
                    any_match = true;
                }
                if let Ok(Some(cr)) = cr_res {
                    candidate = merge_two_venues(candidate, cr);
                    any_match = true;
                }
                if let Ok(Some(doaj)) = doaj_res {
                    candidate = merge_two_venues(candidate, doaj);
                    any_match = true;
                }

                if any_match {
                    match upsert_merged_safe(db, candidate) {
                        Ok(saved) => {
                            *venue = saved;
                            enriched_via_registries += 1;
                        }
                        Err(e) => {
                            warn!(venue = %venue.name, error = %e, "Online enrichment upsert failed");
                        }
                    }
                }
            }
        }

        Ok(ScopusTitleListImportSummary {
            file_name,
            total_rows,
            imported_count,
            matched_active_count,
            discontinued_count,
            enriched_via_registries,
            subject_areas: all_subject_areas.into_iter().collect(),
            warnings,
            imported_venues,
        })
    }

    // =========================================================================
    // Batch ISSN / Title Lookup
    // =========================================================================

    /// Parses pasted raw text (multi-line blocks, standalone ISSNs, or plain titles) or
    /// structured entries (capped at 100), validates ISSNs, queries local SQLite first,
    /// optionally syncs OpenAlex / Crossref / DOAJ / Scopus Serial Title API, persists to SQLite,
    /// and returns `BatchLookupResult`.
    pub async fn batch_lookup_venues(
        db: &Database,
        discovery: &PublicationDiscoveryService,
        raw_text: Option<String>,
        entries: Option<Vec<BatchLookupEntryInput>>,
        default_subject_area: Option<String>,
        live_sync: bool,
        app_handle: Option<&AppHandle>,
    ) -> Result<BatchLookupResult, AppError> {
        let default_sa = default_subject_area
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        let mut submitted_entries: Vec<BatchLookupEntryInput> = Vec::new();
        let has_structured = entries.as_ref().is_some_and(|v| !v.is_empty());
        let has_raw = raw_text.as_deref().is_some_and(|s| !s.trim().is_empty());

        if let Some(list) = entries {
            for mut item in list {
                if item
                    .subject_area
                    .as_deref()
                    .map(str::trim)
                    .unwrap_or("")
                    .is_empty()
                {
                    item.subject_area = default_sa.clone();
                }
                let has_any = !item.query.trim().is_empty()
                    || item.issn.as_deref().is_some_and(|s| !s.trim().is_empty())
                    || item.eissn.as_deref().is_some_and(|s| !s.trim().is_empty())
                    || item.title.as_deref().is_some_and(|s| !s.trim().is_empty());
                if has_any {
                    submitted_entries.push(item);
                }
            }
        }

        if let Some(ref raw) = raw_text {
            if !raw.trim().is_empty() {
                let parsed = parse_raw_batch_text(raw, default_sa.as_deref());
                submitted_entries.extend(parsed);
            }
        }

        if submitted_entries.is_empty() {
            return Err(AppError::Validation(
                "Provide at least one ISSN, journal title, or structured lookup entry.".to_string(),
            ));
        }

        let total_submitted = submitted_entries.len();
        let mut errors: Vec<BatchLookupFailedEntry> = Vec::new();
        let mut skipped_count = 0usize;

        if submitted_entries.len() > MAX_BATCH_ENTRIES {
            let overflow = submitted_entries.len() - MAX_BATCH_ENTRIES;
            submitted_entries.truncate(MAX_BATCH_ENTRIES);
            skipped_count += overflow;
            errors.push(BatchLookupFailedEntry {
                input: format!("{} excess entries", overflow),
                reason: format!(
                    "Batch lookup is capped at {} entries per request; {} excess entries were skipped.",
                    MAX_BATCH_ENTRIES, overflow
                ),
            });
        }

        let source_label = match (has_structured, has_raw, live_sync) {
            (true, false, true) => "Structured Batch Lookup (Live Registries)".to_string(),
            (true, false, false) => "Structured Batch Lookup (Local Catalog)".to_string(),
            (false, true, true) => "Pasted Text Batch Lookup (Live Registries)".to_string(),
            (false, true, false) => "Pasted Text Batch Lookup (Local Catalog)".to_string(),
            _ if live_sync => "Batch ISSN / Title Lookup (Live Registries)".to_string(),
            _ => "Batch ISSN / Title Lookup (Local Catalog)".to_string(),
        };

        let (openalex_key, scopus_key) = if live_sync {
            let conn = db.lock()?;
            (
                read_setting_opt(&conn, SETTINGS_OPENALEX_API_KEY),
                read_setting_opt(&conn, SETTINGS_SCOPUS_API_KEY),
            )
        } else {
            (None, None)
        };

        let mut venues: Vec<VenueRecord> = Vec::new();
        let mut imported_count = 0usize;
        let mut enriched_count = 0usize;
        let mut scopus_matched_count = 0usize;
        let mut doaj_matched_count = 0usize;
        let total_to_process = submitted_entries.len();

        for (idx, entry) in submitted_entries.into_iter().enumerate() {
            let input_label = build_batch_input_label(&entry);
            let now = Utc::now().to_rfc3339();

            // 1. Validate explicitly supplied or query-embedded ISSNs via ISO 3297 check digit
            let (valid_issn, valid_eissn) = match validate_batch_entry_issns(&entry) {
                Ok(pair) => pair,
                Err(reason) => {
                    skipped_count += 1;
                    errors.push(BatchLookupFailedEntry {
                        input: input_label.clone(),
                        reason,
                    });
                    emit_batch_progress(
                        app_handle,
                        idx + 1,
                        total_to_process,
                        imported_count,
                        errors.len(),
                        &input_label,
                    );
                    continue;
                }
            };

            let explicit_title = entry
                .title
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .or_else(|| {
                    let q = entry.query.trim();
                    if !q.is_empty() && valid_issn.is_none() && valid_eissn.is_none() {
                        Some(q.to_string())
                    } else {
                        None
                    }
                });

            let explicit_publisher = entry
                .publisher
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let entry_subject_area = entry
                .subject_area
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);

            // 2. Local SQLite lookup first (`find_venue_by_issn`, then exact normalized title fallback)
            let local_match = {
                let conn = db.lock()?;
                let mut found = None;
                if let Some(ref i) = valid_issn {
                    found = PublishGuideRepository::find_venue_by_issn(&conn, i)?;
                }
                if found.is_none() {
                    if let Some(ref ei) = valid_eissn {
                        found = PublishGuideRepository::find_venue_by_issn(&conn, ei)?;
                    }
                }
                if found.is_none() {
                    if let Some(ref t) = explicit_title {
                        let norm_t = normalize_venue_name(t);
                        if !norm_t.is_empty() {
                            let candidates = PublishGuideRepository::search_venues(
                                &conn,
                                &PublicationSearchFilters {
                                    query: Some(t.clone()),
                                    limit: Some(10),
                                    ..Default::default()
                                },
                            )?;
                            found = candidates.into_iter().find(|v| v.normalized_name == norm_t);
                        }
                    }
                }
                found
            };

            // 3. Remote registry sync when live_sync == true
            let mut remote_records: Vec<VenueRecord> = Vec::new();
            let mut scopus_outcome: Option<ScopusSerialTitleOutcome> = None;
            let mut remote_contributed = false;

            if live_sync {
                let primary_lookup_issn = valid_issn
                    .as_deref()
                    .or(valid_eissn.as_deref())
                    .or_else(|| local_match.as_ref().and_then(|v| v.issn.as_deref()))
                    .or_else(|| local_match.as_ref().and_then(|v| v.eissn.as_deref()))
                    .map(ToOwned::to_owned);

                if let Some(ref lookup_issn) = primary_lookup_issn {
                    let (oa_res, cr_res, doaj_res, sc_res) = tokio::join!(
                        discovery.lookup_openalex_by_issn(lookup_issn, openalex_key.as_deref()),
                        discovery.lookup_crossref_by_issn(lookup_issn),
                        discovery.lookup_doaj_by_issn(lookup_issn),
                        async {
                            if let Some(ref key) = scopus_key {
                                Some(
                                    check_scopus_serial_title(
                                        discovery.client(),
                                        &discovery.endpoints().scopus_base_url,
                                        lookup_issn,
                                        key,
                                        &now,
                                    )
                                    .await,
                                )
                            } else {
                                None
                            }
                        }
                    );

                    if let Ok(Some(v)) = oa_res {
                        remote_records.push(v);
                        remote_contributed = true;
                    }
                    if let Ok(Some(v)) = cr_res {
                        remote_records.push(v);
                        remote_contributed = true;
                    }
                    if let Ok(Some(v)) = doaj_res {
                        remote_records.push(v);
                        remote_contributed = true;
                    }
                    if let Some(sc) = sc_res {
                        let expected_name = explicit_title
                            .as_deref()
                            .or_else(|| local_match.as_ref().map(|v| v.name.as_str()))
                            .or_else(|| remote_records.first().map(|v| v.name.as_str()));
                        let (evaluated, _mismatch) =
                            sc.evaluate_for_venue(expected_name, lookup_issn, &now);
                        if evaluated.found {
                            remote_contributed = true;
                        }
                        scopus_outcome = Some(evaluated);
                    }
                } else if let Some(ref title_query) = explicit_title {
                    let hits = discovery
                        .fetch_all_registries(title_query, 5, openalex_key.as_deref())
                        .await;
                    let norm_target = normalize_venue_name(title_query);
                    let matched_hits: Vec<VenueRecord> = hits
                        .into_iter()
                        .filter(|v| {
                            let vn = normalize_venue_name(&v.name);
                            vn == norm_target
                                || (!norm_target.is_empty()
                                    && normalized_levenshtein(&vn, &norm_target) >= 0.55)
                        })
                        .collect();
                    if !matched_hits.is_empty() {
                        remote_contributed = true;
                        let discovered_issn = matched_hits
                            .iter()
                            .find_map(|v| v.issn.clone().or_else(|| v.eissn.clone()));
                        remote_records.extend(matched_hits);

                        if let (Some(ref key), Some(ref disc_issn)) =
                            (&scopus_key, &discovered_issn)
                        {
                            let sc = check_scopus_serial_title(
                                discovery.client(),
                                &discovery.endpoints().scopus_base_url,
                                disc_issn,
                                key,
                                &now,
                            )
                            .await;
                            let (evaluated, _) =
                                sc.evaluate_for_venue(Some(title_query), disc_issn, &now);
                            if evaluated.found {
                                remote_contributed = true;
                            }
                            scopus_outcome = Some(evaluated);
                        }
                    }
                }
            }

            // 4. Construct merged VenueRecord without fabricating absent venues
            let scopus_matched_found = scopus_outcome.as_ref().is_some_and(|s| s.found);
            if local_match.is_none() && remote_records.is_empty() && !scopus_matched_found {
                let reason = if valid_issn.is_some() || valid_eissn.is_some() {
                    if live_sync {
                        "No matching venue found in local catalog or external scholarly registries."
                            .to_string()
                    } else {
                        "ISSN not found in local catalog (live registry sync disabled).".to_string()
                    }
                } else if live_sync {
                    "No matching journal found in OpenAlex, Crossref, DOAJ, or Scopus.".to_string()
                } else {
                    "Journal title not found in local catalog (live registry sync disabled)."
                        .to_string()
                };
                skipped_count += 1;
                errors.push(BatchLookupFailedEntry {
                    input: input_label.clone(),
                    reason,
                });
                emit_batch_progress(
                    app_handle,
                    idx + 1,
                    total_to_process,
                    imported_count,
                    errors.len(),
                    &input_label,
                );
                continue;
            }

            let mut merged = match local_match {
                Some(existing) => existing,
                None => {
                    if let Some(first) = remote_records.first().cloned() {
                        first
                    } else if let Some(ref sc) = scopus_outcome {
                        let sc_name = sc
                            .title
                            .clone()
                            .or_else(|| explicit_title.clone())
                            .unwrap_or_else(|| input_label.clone());
                        VenueRecord {
                            id: sc
                                .source_id
                                .as_deref()
                                .map(|sid| format!("scopus_{}", sid))
                                .unwrap_or_default(),
                            name: sc_name.clone(),
                            normalized_name: normalize_venue_name(&sc_name),
                            venue_type: VenueType::Journal,
                            issn: sc.prism_issn.clone().or_else(|| valid_issn.clone()),
                            eissn: sc.prism_eissn.clone().or_else(|| valid_eissn.clone()),
                            publisher: sc.publisher.clone().or_else(|| explicit_publisher.clone()),
                            is_open_access: sc.is_open_access,
                            is_free_to_read: sc.is_open_access,
                            verification_status: VerificationStatus::Caution,
                            created_at: now.clone(),
                            updated_at: now.clone(),
                            ..Default::default()
                        }
                    } else {
                        unreachable!("checked above")
                    }
                }
            };

            let start_idx = if merged.id.is_empty() || remote_records.is_empty() {
                0
            } else if remote_records
                .first()
                .is_some_and(|r| r.id == merged.id && !r.id.is_empty())
            {
                1
            } else {
                0
            };

            for rem in remote_records.into_iter().skip(start_idx) {
                merged = merge_two_venues(merged, rem);
            }

            // Fill missing identifiers/publisher from user batch input without clobbering richer official data
            if merged.issn.is_none() {
                merged.issn = valid_issn.clone();
            }
            if merged.eissn.is_none() {
                merged.eissn = valid_eissn.clone();
            }
            if merged.publisher.is_none() {
                merged.publisher = explicit_publisher.clone();
            }

            // Attach supplied subject_area as VenueTopic { id: Some("subject_area"), ... }
            if let Some(ref area) = entry_subject_area {
                let exists = merged
                    .topics
                    .iter()
                    .any(|t| t.name.eq_ignore_ascii_case(area));
                if !exists {
                    merged.topics.push(VenueTopic {
                        id: Some("subject_area".to_string()),
                        name: area.clone(),
                        score: None,
                    });
                }
            }

            // Apply Scopus Serial Title API findings if present
            let mut scopus_positive = merged
                .scopus_status
                .as_deref()
                .is_some_and(|s| s.eq_ignore_ascii_case("verified"));
            if let Some(sc) = scopus_outcome {
                if sc.found {
                    if let Some(ref status_val) = sc.scopus_status {
                        merged.scopus_status = Some(status_val.clone());
                        if status_val == "verified" {
                            scopus_positive = true;
                        }
                    }
                    if merged.publisher.is_none() {
                        merged.publisher = sc.publisher.clone();
                    }
                    if merged.issn.is_none() {
                        merged.issn = sc.prism_issn.clone();
                    }
                    if merged.eissn.is_none() {
                        merged.eissn = sc.prism_eissn.clone();
                    }
                    if merged.is_open_access.is_none() {
                        merged.is_open_access = sc.is_open_access;
                    }
                    for topic in sc.subject_areas {
                        if !merged
                            .topics
                            .iter()
                            .any(|t| t.name.eq_ignore_ascii_case(&topic.name))
                        {
                            merged.topics.push(topic);
                        }
                    }
                    merged.sources_provenance.push(VenueProvenanceEntry {
                        source_name: "Elsevier Scopus Serial Title API".to_string(),
                        source_record_id: sc.source_id.clone(),
                        source_url: sc.evidence_url.clone(),
                        fetched_at: now.clone(),
                    });
                } else if merged.scopus_status.is_none() {
                    if let Some(ref status_val) = sc.scopus_status {
                        merged.scopus_status = Some(status_val.clone());
                    }
                }
                merged.verification_signals.push(sc.signal);
            }

            // Ensure batch provenance is recorded
            if !merged
                .sources_provenance
                .iter()
                .any(|p| p.source_name.eq_ignore_ascii_case("Batch Lookup"))
            {
                merged.sources_provenance.push(VenueProvenanceEntry {
                    source_name: "Batch Lookup".to_string(),
                    source_record_id: valid_issn.clone().or_else(|| valid_eissn.clone()),
                    source_url: None,
                    fetched_at: now.clone(),
                });
            }

            // Set honest aggregate verification status based on corroborating sources
            let positive_source_count = count_corroborating_sources(&merged);
            if merged.verification_status == VerificationStatus::Unverified
                && positive_source_count >= 2
                && merged.scopus_status.as_deref() != Some("discontinued")
                && merged.scopus_status.as_deref() != Some("caution")
            {
                merged.verification_status = VerificationStatus::Verified;
                merged.last_verified_at = Some(now.clone());
            } else if merged.verification_status == VerificationStatus::Unverified
                && (positive_source_count >= 1
                    || merged.scopus_status.as_deref() == Some("discontinued")
                    || merged.scopus_status.as_deref() == Some("caution"))
            {
                merged.verification_status = VerificationStatus::Caution;
                merged.last_verified_at = Some(now.clone());
            }

            let saved = upsert_merged_safe(db, merged)?;
            imported_count += 1;
            if remote_contributed {
                enriched_count += 1;
            }
            if scopus_positive {
                scopus_matched_count += 1;
            }
            if saved.doaj_status.as_deref() == Some("in_doaj") || saved.doaj_id.is_some() {
                doaj_matched_count += 1;
            }
            venues.push(saved);

            emit_batch_progress(
                app_handle,
                idx + 1,
                total_to_process,
                imported_count,
                errors.len(),
                &input_label,
            );
        }

        Ok(BatchLookupResult {
            total_submitted,
            imported_count,
            enriched_count,
            scopus_matched_count,
            doaj_matched_count,
            skipped_count,
            venues,
            errors,
            source_label,
        })
    }
}

fn emit_batch_progress(
    app_handle: Option<&AppHandle>,
    processed: usize,
    total: usize,
    imported_count: usize,
    errors_count: usize,
    current_input: &str,
) {
    if let Some(app) = app_handle {
        let _ = app.emit(
            "publish_guide:batch_progress",
            json!({
                "processed": processed,
                "total": total,
                "imported_count": imported_count,
                "errors_count": errors_count,
                "current_input": current_input,
            }),
        );
    }
}

fn read_setting_opt(conn: &rusqlite::Connection, key: &str) -> Option<String> {
    SettingsRepository::get(conn, key)
        .ok()
        .flatten()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn count_corroborating_sources(venue: &VenueRecord) -> usize {
    let mut count = 0usize;
    if venue.openalex_source_id.is_some() {
        count += 1;
    }
    if venue.crossref_issn.is_some() {
        count += 1;
    }
    if venue.doaj_id.is_some() || venue.doaj_status.as_deref() == Some("in_doaj") {
        count += 1;
    }
    if venue.scopus_status.as_deref() == Some("verified") {
        count += 1;
    }
    count
}

fn upsert_merged_safe(db: &Database, mut venue: VenueRecord) -> Result<VenueRecord, AppError> {
    let conn = db.lock()?;
    // Guard against UNIQUE(openalex_source_id) / UNIQUE(doaj_id) collisions if another venue row already owns the ID.
    if let Some(ref oa_id) = venue.openalex_source_id {
        if let Ok(existing_id) = conn.query_row(
            "SELECT id FROM publish_venues WHERE openalex_source_id = ?1 LIMIT 1",
            rusqlite::params![oa_id],
            |r| r.get::<_, String>(0),
        ) {
            if !venue.id.is_empty() && existing_id != venue.id {
                venue.openalex_source_id = None;
            }
        }
    }
    if let Some(ref d_id) = venue.doaj_id {
        if let Ok(existing_id) = conn.query_row(
            "SELECT id FROM publish_venues WHERE doaj_id = ?1 LIMIT 1",
            rusqlite::params![d_id],
            |r| r.get::<_, String>(0),
        ) {
            if !venue.id.is_empty() && existing_id != venue.id {
                venue.doaj_id = None;
            }
        }
    }
    PublishGuideRepository::upsert_venue(&conn, &venue)
}

fn merge_two_venues(mut base: VenueRecord, incoming: VenueRecord) -> VenueRecord {
    if base.id.trim().is_empty() {
        base.id = incoming.id;
    }
    if base.name.trim().is_empty() {
        base.name = incoming.name;
        base.normalized_name = incoming.normalized_name;
    }
    if base.venue_type == VenueType::Unknown && incoming.venue_type != VenueType::Unknown {
        base.venue_type = incoming.venue_type;
    }
    if base.issn.is_none() {
        base.issn = incoming.issn;
    }
    if base.eissn.is_none() {
        base.eissn = incoming.eissn;
    }
    if base.issn_l.is_none() {
        base.issn_l = incoming.issn_l;
    }
    if base.openalex_source_id.is_none() {
        base.openalex_source_id = incoming.openalex_source_id;
    }
    if base.crossref_issn.is_none() {
        base.crossref_issn = incoming.crossref_issn;
    }
    let incoming_has_doaj = incoming.doaj_id.is_some();
    if base.doaj_id.is_none() {
        base.doaj_id = incoming.doaj_id;
    }
    if base.publisher.is_none() {
        base.publisher = incoming.publisher;
    }
    if base.country_code.is_none() {
        base.country_code = incoming.country_code;
    }
    if base.homepage_url.is_none() {
        base.homepage_url = incoming.homepage_url;
    }
    if base.guidelines_url.is_none() {
        base.guidelines_url = incoming.guidelines_url;
    }
    if base.submission_url.is_none() {
        base.submission_url = incoming.submission_url;
    }
    if base.apc_policy_url.is_none() {
        base.apc_policy_url = incoming.apc_policy_url;
    }
    if base.ethics_policy_url.is_none() {
        base.ethics_policy_url = incoming.ethics_policy_url;
    }
    if base.publication_route == PublicationRoute::Unknown
        && incoming.publication_route != PublicationRoute::Unknown
    {
        base.publication_route = incoming.publication_route;
    } else if incoming_has_doaj && incoming.publication_route != PublicationRoute::Unknown {
        // DOAJ explicitly certifies Diamond/Gold OA fee structure
        base.publication_route = incoming.publication_route;
    }
    if base.is_open_access.is_none() {
        base.is_open_access = incoming.is_open_access;
    }
    if base.is_free_to_read.is_none() {
        base.is_free_to_read = incoming.is_free_to_read;
    }
    if base.is_free_to_publish.is_none() {
        base.is_free_to_publish = incoming.is_free_to_publish;
    }
    if base.apc_fee.is_none() {
        base.apc_fee = incoming.apc_fee;
    }
    if base.submission_fee.is_none() {
        base.submission_fee = incoming.submission_fee;
    }
    if base.waiver_policy.is_none() {
        base.waiver_policy = incoming.waiver_policy;
    }
    if base.fee_source_url.is_none() {
        base.fee_source_url = incoming.fee_source_url;
    }
    if base.fee_last_verified_at.is_none() {
        base.fee_last_verified_at = incoming.fee_last_verified_at;
    }
    if base.scopus_status.is_none() {
        base.scopus_status = incoming.scopus_status;
    }
    if base.doaj_status.is_none() || incoming.doaj_status.as_deref() == Some("in_doaj") {
        base.doaj_status = incoming.doaj_status;
    }
    if base.peer_review_policy.is_none() {
        base.peer_review_policy = incoming.peer_review_policy;
    }
    if base.editorial_board_url.is_none() {
        base.editorial_board_url = incoming.editorial_board_url;
    }
    if base.metrics.is_none() {
        base.metrics = incoming.metrics;
    }
    for prov in incoming.sources_provenance {
        if !base
            .sources_provenance
            .iter()
            .any(|p| p.source_name.eq_ignore_ascii_case(&prov.source_name))
        {
            base.sources_provenance.push(prov);
        }
    }
    for topic in incoming.topics {
        if !base
            .topics
            .iter()
            .any(|t| t.name.eq_ignore_ascii_case(&topic.name))
        {
            base.topics.push(topic);
        }
    }
    for sig in incoming.verification_signals {
        if !base.verification_signals.iter().any(|s| {
            s.signal_key.eq_ignore_ascii_case(&sig.signal_key)
                && s.source_name.eq_ignore_ascii_case(&sig.source_name)
        }) {
            base.verification_signals.push(sig);
        }
    }
    base
}

// =============================================================================
// Batch Raw Text Parser & ISSN Validator
// =============================================================================

fn build_batch_input_label(entry: &BatchLookupEntryInput) -> String {
    let q = entry.query.trim();
    let issn_part = entry
        .issn
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            entry
                .eissn
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        });

    if !q.is_empty() {
        if let Some(i) = issn_part {
            if !q.contains(i) {
                return format!("{} ({})", q, i);
            }
        }
        q.to_string()
    } else if let Some(t) = entry
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Some(i) = issn_part {
            format!("{} ({})", t, i)
        } else {
            t.to_string()
        }
    } else if let Some(i) = issn_part {
        i.to_string()
    } else {
        "empty entry".to_string()
    }
}

fn validate_batch_entry_issns(
    entry: &BatchLookupEntryInput,
) -> Result<(Option<String>, Option<String>), String> {
    let mut valid_issn = None;
    let mut valid_eissn = None;

    if let Some(raw) = entry
        .issn
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        valid_issn = Some(JournalVerificationService::validate_issn_check_digit(raw)?);
    }
    if let Some(raw) = entry
        .eissn
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        valid_eissn = Some(JournalVerificationService::validate_issn_check_digit(raw)?);
    }

    if valid_issn.is_none() && valid_eissn.is_none() {
        let q = entry.query.trim();
        let bare_issn_re = Regex::new(r"^\d{4}-?\d{3}[\dXx]$").unwrap();
        let labeled_issn_re =
            Regex::new(r"(?i)^(?:[pe]-?)?issn\s*[:#]?\s*([A-Za-z0-9-]+)$").unwrap();

        if bare_issn_re.is_match(q) {
            valid_issn = Some(JournalVerificationService::validate_issn_check_digit(q)?);
        } else if let Some(caps) = labeled_issn_re.captures(q) {
            let candidate = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let norm = JournalVerificationService::validate_issn_check_digit(candidate)?;
            if q.to_ascii_lowercase().starts_with("e") {
                valid_eissn = Some(norm);
            } else {
                valid_issn = Some(norm);
            }
        }
    }

    Ok((valid_issn, valid_eissn))
}

/// Parses pasted raw text into `BatchLookupEntryInput`s:
/// - Multi-line title / ISSN / publisher blocks (numbered, bulleted, or blank-line separated)
/// - Standalone ISSNs (`\b\d{4}-?\d{3}[\dXx]\b` or `ISSN: ...`)
/// - Plain journal titles per line
pub fn parse_raw_batch_text(
    raw_text: &str,
    default_subject_area: Option<&str>,
) -> Vec<BatchLookupEntryInput> {
    let numbered_re = Regex::new(r"^\s*(?:\d+[.)]|[-*•])\s+(.+)$").unwrap();
    let issn_token_re = Regex::new(r"\b(\d{4}-?\d{3}[\dXx])\b").unwrap();
    let labeled_any_issn_re =
        Regex::new(r"(?i)\b([pe]-?issn|issn)\b\s*[:#]?\s*([0-9A-Za-z-]+)").unwrap();
    let bare_issn_only_re = Regex::new(r"^\s*\d{4}-?\d{3}[\dXx]\s*$").unwrap();
    let publisher_prefix_re = Regex::new(r"(?i)^publisher\s*:\s*(.+)$").unwrap();
    let subject_prefix_re = Regex::new(r"(?i)^(?:subject(?:\s+area)?|asjc)\s*:\s*(.+)$").unwrap();

    let is_issn_metadata_line = |line: &str| -> bool {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return false;
        }
        if labeled_any_issn_re.is_match(trimmed) {
            let stripped = labeled_any_issn_re.replace_all(trimmed, "");
            let leftover: String = stripped.chars().filter(|c| c.is_alphanumeric()).collect();
            return leftover.is_empty();
        }
        let stripped_tokens = issn_token_re.replace_all(trimmed, "");
        let leftover: String = stripped_tokens
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect();
        bare_issn_only_re.is_match(trimmed)
            || (issn_token_re.is_match(trimmed) && leftover.is_empty())
    };

    let extract_line_issns = |line: &str| -> (Option<String>, Option<String>, Vec<String>) {
        let mut p_issn: Option<String> = None;
        let mut e_issn: Option<String> = None;
        let mut bare_list: Vec<String> = Vec::new();

        for caps in labeled_any_issn_re.captures_iter(line) {
            let label = caps
                .get(1)
                .map(|m| m.as_str().to_ascii_lowercase())
                .unwrap_or_default();
            let val = caps
                .get(2)
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            if val.is_empty() {
                continue;
            }
            if label.starts_with('e') {
                if e_issn.is_none() {
                    e_issn = Some(val);
                }
            } else if p_issn.is_none() {
                p_issn = Some(val);
            }
        }

        if p_issn.is_none() && e_issn.is_none() {
            for caps in issn_token_re.captures_iter(line) {
                if let Some(m) = caps.get(1) {
                    bare_list.push(m.as_str().to_string());
                }
            }
        }
        (p_issn, e_issn, bare_list)
    };

    let mut entries: Vec<BatchLookupEntryInput> = Vec::new();
    let lines: Vec<&str> = raw_text.lines().collect();

    // First split into contiguous non-blank line groups; inside each group handle numbered starts and lookahead.
    let mut i = 0usize;
    while i < lines.len() {
        let line = lines[i].trim();
        if line.is_empty() {
            i += 1;
            continue;
        }

        // Case 1: Numbered or bulleted block (`1. Journal Name ...`)
        if let Some(caps) = numbered_re.captures(line) {
            let first_title = caps
                .get(1)
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            let mut block_lines = vec![line.to_string()];
            let mut title = (!first_title.is_empty()).then_some(first_title);
            let mut issn: Option<String> = None;
            let mut eissn: Option<String> = None;
            let mut publisher: Option<String> = None;
            let mut subject_area = default_subject_area.map(ToOwned::to_owned);

            // Extract any inline ISSN on the numbered line itself
            let (lp, le, lb) = extract_line_issns(line);
            if lp.is_some() || le.is_some() || !lb.is_empty() {
                issn = lp.or_else(|| lb.first().cloned());
                eissn = le;
                if let Some(ref t) = title {
                    let cleaned = labeled_any_issn_re.replace_all(t, "");
                    let cleaned = issn_token_re
                        .replace_all(&cleaned, "")
                        .trim_matches(&[' ', '-', '·', '|', '(', ')', ',', ';'][..])
                        .trim()
                        .to_string();
                    title = (!cleaned.is_empty()).then_some(cleaned);
                }
            }

            let mut j = i + 1;
            while j < lines.len() {
                let next = lines[j].trim();
                if next.is_empty() || numbered_re.is_match(next) {
                    break;
                }
                block_lines.push(next.to_string());
                if let Some(sc) = subject_prefix_re.captures(next) {
                    subject_area = sc.get(1).map(|m| m.as_str().trim().to_string());
                } else if let Some(pc) = publisher_prefix_re.captures(next) {
                    publisher = pc.get(1).map(|m| m.as_str().trim().to_string());
                } else if is_issn_metadata_line(next)
                    || labeled_any_issn_re.is_match(next)
                    || bare_issn_only_re.is_match(next)
                {
                    let (p, e, bare) = extract_line_issns(next);
                    if issn.is_none() {
                        issn = p.or_else(|| bare.first().cloned());
                    }
                    if eissn.is_none() {
                        eissn = e.or_else(|| bare.get(1).cloned());
                    }
                } else if publisher.is_none() {
                    publisher = Some(next.to_string());
                }
                j += 1;
            }

            let raw_block = block_lines.join("\n");
            let query = title
                .clone()
                .or_else(|| issn.clone())
                .or_else(|| eissn.clone())
                .unwrap_or(raw_block);
            entries.push(BatchLookupEntryInput {
                query,
                issn,
                eissn,
                title,
                subject_area,
                publisher,
            });
            i = j;
            continue;
        }

        // Case 2: Standalone ISSN line (e.g. "2041-1723", "2041-1723, 0028-0836", "ISSN 1111-1111")
        if is_issn_metadata_line(line) {
            let (p, e, bare) = extract_line_issns(line);
            if p.is_some() || e.is_some() {
                entries.push(BatchLookupEntryInput {
                    query: line.to_string(),
                    issn: p,
                    eissn: e,
                    title: None,
                    subject_area: default_subject_area.map(ToOwned::to_owned),
                    publisher: None,
                });
            } else {
                for tok in bare {
                    entries.push(BatchLookupEntryInput {
                        query: tok.clone(),
                        issn: Some(tok),
                        eissn: None,
                        title: None,
                        subject_area: default_subject_area.map(ToOwned::to_owned),
                        publisher: None,
                    });
                }
            }
            i += 1;
            continue;
        }

        // Case 3: Unnumbered multi-line block (Title line followed by ISSN metadata line)
        let next_line = lines.get(i + 1).map(|s| s.trim()).unwrap_or("");
        if !next_line.is_empty() && is_issn_metadata_line(next_line) {
            let (p, e, bare) = extract_line_issns(next_line);
            let issn = p.or_else(|| bare.first().cloned());
            let eissn = e.or_else(|| bare.get(1).cloned());
            let mut publisher: Option<String> = None;
            let mut subject_area = default_subject_area.map(ToOwned::to_owned);
            let mut consumed = 2usize;

            let mut k = i + 2;
            while k < lines.len() {
                let candidate = lines[k].trim();
                if candidate.is_empty()
                    || numbered_re.is_match(candidate)
                    || is_issn_metadata_line(candidate)
                {
                    break;
                }
                // If `candidate` is itself followed by an ISSN line, it starts the next journal block!
                let after_candidate = lines.get(k + 1).map(|s| s.trim()).unwrap_or("");
                if !after_candidate.is_empty() && is_issn_metadata_line(after_candidate) {
                    break;
                }
                if let Some(sc) = subject_prefix_re.captures(candidate) {
                    subject_area = sc.get(1).map(|m| m.as_str().trim().to_string());
                    consumed += 1;
                    k += 1;
                } else if let Some(pc) = publisher_prefix_re.captures(candidate) {
                    publisher = pc.get(1).map(|m| m.as_str().trim().to_string());
                    consumed += 1;
                    k += 1;
                } else if publisher.is_none() {
                    publisher = Some(candidate.to_string());
                    consumed += 1;
                    k += 1;
                } else {
                    break;
                }
            }

            entries.push(BatchLookupEntryInput {
                query: line.to_string(),
                issn,
                eissn,
                title: Some(line.to_string()),
                subject_area,
                publisher,
            });
            i += consumed;
            continue;
        }

        // Case 4: Single line containing both title and ISSN, or comma/semicolon-separated ISSNs
        let all_tokens: Vec<String> = issn_token_re
            .captures_iter(line)
            .filter_map(|c| c.get(1).map(|m| m.as_str().to_string()))
            .collect();
        if !all_tokens.is_empty() {
            let (p, e, _) = extract_line_issns(line);
            let stripped = labeled_any_issn_re.replace_all(line, "");
            let stripped = issn_token_re
                .replace_all(&stripped, "")
                .trim_matches(&[' ', '-', '·', '|', '(', ')', ',', ';'][..])
                .trim()
                .to_string();

            if stripped.is_empty() && p.is_none() && e.is_none() && all_tokens.len() > 1 {
                for tok in all_tokens {
                    entries.push(BatchLookupEntryInput {
                        query: tok.clone(),
                        issn: Some(tok),
                        eissn: None,
                        title: None,
                        subject_area: default_subject_area.map(ToOwned::to_owned),
                        publisher: None,
                    });
                }
            } else {
                entries.push(BatchLookupEntryInput {
                    query: if stripped.is_empty() {
                        line.to_string()
                    } else {
                        stripped.clone()
                    },
                    issn: p.or_else(|| all_tokens.first().cloned()),
                    eissn: e.or_else(|| {
                        if !stripped.is_empty() {
                            None
                        } else {
                            all_tokens.get(1).cloned()
                        }
                    }),
                    title: (!stripped.is_empty()).then_some(stripped),
                    subject_area: default_subject_area.map(ToOwned::to_owned),
                    publisher: None,
                });
            }
            i += 1;
            continue;
        }

        // Case 5: Plain journal title line
        entries.push(BatchLookupEntryInput {
            query: line.to_string(),
            issn: None,
            eissn: None,
            title: Some(line.to_string()),
            subject_area: default_subject_area.map(ToOwned::to_owned),
            publisher: None,
        });
        i += 1;
    }

    entries
}

// =============================================================================
// File Integrity + Native .xlsx / .csv / .tsv Parsing Helpers
// =============================================================================

fn validate_scopus_list_path(raw_path: &str) -> Result<(PathBuf, String, String), AppError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Scopus Source Title List file path cannot be empty.".into(),
        ));
    }

    let path = Path::new(trimmed);
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(AppError::Validation(
            "Path traversal ('..') is not permitted in file paths.".into(),
        ));
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| {
            AppError::Validation(
                "Scopus Source Title List must have a .xlsx, .csv, or .tsv extension.".into(),
            )
        })?;

    if !matches!(ext.as_str(), "xlsx" | "csv" | "tsv") {
        return Err(AppError::Validation(format!(
            "Unsupported Scopus Source Title List extension '.{}'. Supported formats: .xlsx, .csv, .tsv.",
            ext
        )));
    }

    let canon = path.canonicalize().map_err(|e| {
        AppError::Validation(format!(
            "Scopus Source Title List file does not exist or cannot be accessed: {}",
            e
        ))
    })?;
    if !canon.is_file() {
        return Err(AppError::Validation(
            "Scopus Source Title List path must refer to a regular file.".into(),
        ));
    }

    let (file_size, _hash, inspect_res) = FileIntegrityService::inspect_file(&canon);
    if let Err(err) = inspect_res {
        return Err(AppError::Validation(err));
    }
    if file_size > FileIntegrityService::MAX_ALLOWED_FILE_SIZE_BYTES {
        return Err(AppError::Validation(format!(
            "Scopus Source Title List exceeds max allowed size ({} MB).",
            FileIntegrityService::MAX_ALLOWED_FILE_SIZE_BYTES / 1024 / 1024
        )));
    }

    let file_name = canon
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("scopus_source_list")
        .to_string();

    Ok((canon, ext, file_name))
}

fn parse_xlsx_rows(path: &Path) -> Result<Vec<Vec<String>>, AppError> {
    let mut header_check = [0u8; 4];
    {
        let mut f = File::open(path)
            .map_err(|e| AppError::Validation(format!("Cannot open XLSX file: {}", e)))?;
        let n = f
            .read(&mut header_check)
            .map_err(|e| AppError::Validation(format!("Cannot read XLSX header: {}", e)))?;
        if n < 4 || &header_check != b"PK\x03\x04" {
            return Err(AppError::Validation(
                "Invalid XLSX file: missing ZIP PK\\x03\\x04 magic signature.".into(),
            ));
        }
    }

    let file = File::open(path)
        .map_err(|e| AppError::Validation(format!("Cannot reopen XLSX file: {}", e)))?;
    let mut archive = ZipArchive::new(file).map_err(|e| {
        AppError::Validation(format!("XLSX file is not a valid ZIP archive: {}", e))
    })?;

    let shared_strings = if let Ok(mut ss_entry) = archive.by_name("xl/sharedStrings.xml") {
        let mut xml = String::new();
        ss_entry.read_to_string(&mut xml).map_err(|e| {
            AppError::Validation(format!("Failed reading xl/sharedStrings.xml: {}", e))
        })?;
        parse_xlsx_shared_strings(&xml)
    } else {
        Vec::new()
    };

    let sheet_xml = {
        let target_name = if archive.by_name("xl/worksheets/sheet1.xml").is_ok() {
            Some("xl/worksheets/sheet1.xml".to_string())
        } else {
            let mut candidates: Vec<String> = (0..archive.len())
                .filter_map(|i| {
                    archive.by_index(i).ok().and_then(|e| {
                        let name = e.name().to_string();
                        (name.starts_with("xl/worksheets/sheet") && name.ends_with(".xml"))
                            .then_some(name)
                    })
                })
                .collect();
            candidates.sort();
            candidates.into_iter().next()
        }
        .ok_or_else(|| {
            AppError::Validation("Invalid XLSX workbook: missing xl/worksheets/sheet1.xml.".into())
        })?;

        let mut sheet_entry = archive
            .by_name(&target_name)
            .map_err(|e| AppError::Validation(format!("Failed opening {}: {}", target_name, e)))?;
        let mut xml = String::new();
        sheet_entry
            .read_to_string(&mut xml)
            .map_err(|e| AppError::Validation(format!("Failed reading {}: {}", target_name, e)))?;
        xml
    };

    Ok(parse_xlsx_worksheet(&sheet_xml, &shared_strings))
}

fn parse_xlsx_shared_strings(xml: &str) -> Vec<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();
    let mut strings = Vec::new();

    let mut in_si = false;
    let mut phonetic_depth = 0usize;
    let mut in_t = false;
    let mut current = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let lname = e.local_name();
                let local = local_name_bytes(lname.as_ref());
                match local {
                    "si" => {
                        in_si = true;
                        phonetic_depth = 0;
                        in_t = false;
                        current.clear();
                    }
                    "rPh" if in_si => phonetic_depth += 1,
                    "t" if in_si && phonetic_depth == 0 => in_t = true,
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                let lname = e.local_name();
                let local = local_name_bytes(lname.as_ref());
                if local == "si" {
                    strings.push(String::new());
                }
            }
            Ok(Event::Text(ref e)) if in_si && in_t && phonetic_depth == 0 => {
                if let Ok(txt) = e.unescape() {
                    current.push_str(&txt);
                }
            }
            Ok(Event::CData(ref e)) if in_si && in_t && phonetic_depth == 0 => {
                if let Ok(txt) = std::str::from_utf8(e.as_ref()) {
                    current.push_str(txt);
                }
            }
            Ok(Event::End(ref e)) => {
                let lname = e.local_name();
                let local = local_name_bytes(lname.as_ref());
                match local {
                    "t" => in_t = false,
                    "rPh" if phonetic_depth > 0 => phonetic_depth -= 1,
                    "si" => {
                        strings.push(current.clone());
                        in_si = false;
                        in_t = false;
                        phonetic_depth = 0;
                        current.clear();
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    strings
}

fn parse_xlsx_worksheet(xml: &str, shared_strings: &[String]) -> Vec<Vec<String>> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();
    let mut rows: Vec<Vec<String>> = Vec::new();

    let mut in_row = false;
    let mut cur_row: Vec<String> = Vec::new();
    let mut next_col_idx = 0usize;

    let mut in_cell = false;
    let mut cell_col_idx = 0usize;
    let mut cell_type = String::new();
    let mut in_v = false;
    let mut in_is = false;
    let mut in_t = false;
    let mut cell_val_buf = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let lname = e.local_name();
                let local = local_name_bytes(lname.as_ref());
                match local {
                    "row" => {
                        in_row = true;
                        cur_row.clear();
                        next_col_idx = 0;
                    }
                    "c" if in_row => {
                        in_cell = true;
                        cell_col_idx = attr_val(e, "r")
                            .and_then(|r| parse_xlsx_col_index(&r))
                            .unwrap_or(next_col_idx);
                        next_col_idx = cell_col_idx + 1;
                        cell_type = attr_val(e, "t").unwrap_or_default();
                        in_v = false;
                        in_is = false;
                        in_t = false;
                        cell_val_buf.clear();
                    }
                    "v" if in_cell => {
                        in_v = true;
                        cell_val_buf.clear();
                    }
                    "is" if in_cell => {
                        in_is = true;
                        cell_val_buf.clear();
                    }
                    "t" if in_cell && in_is => {
                        in_t = true;
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                let lname = e.local_name();
                let local = local_name_bytes(lname.as_ref());
                if local == "c" && in_row {
                    let col_idx = attr_val(e, "r")
                        .and_then(|r| parse_xlsx_col_index(&r))
                        .unwrap_or(next_col_idx);
                    next_col_idx = col_idx + 1;
                    if cur_row.len() <= col_idx {
                        cur_row.resize(col_idx + 1, String::new());
                    }
                }
            }
            Ok(Event::Text(ref e)) if in_cell && (in_v || (in_is && in_t)) => {
                if let Ok(txt) = e.unescape() {
                    cell_val_buf.push_str(&txt);
                }
            }
            Ok(Event::CData(ref e)) if in_cell && (in_v || (in_is && in_t)) => {
                if let Ok(txt) = std::str::from_utf8(e.as_ref()) {
                    cell_val_buf.push_str(txt);
                }
            }
            Ok(Event::End(ref e)) => {
                let lname = e.local_name();
                let local = local_name_bytes(lname.as_ref());
                match local {
                    "v" => in_v = false,
                    "t" => in_t = false,
                    "is" => in_is = false,
                    "c" if in_cell => {
                        let resolved =
                            resolve_xlsx_cell_value(&cell_type, &cell_val_buf, shared_strings);
                        if cur_row.len() <= cell_col_idx {
                            cur_row.resize(cell_col_idx + 1, String::new());
                        }
                        cur_row[cell_col_idx] = resolved;
                        in_cell = false;
                        cell_val_buf.clear();
                    }
                    "row" if in_row => {
                        rows.push(std::mem::take(&mut cur_row));
                        in_row = false;
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    rows
}

fn resolve_xlsx_cell_value(cell_type: &str, raw: &str, shared_strings: &[String]) -> String {
    match cell_type {
        "s" => raw
            .trim()
            .parse::<usize>()
            .ok()
            .and_then(|idx| shared_strings.get(idx))
            .cloned()
            .unwrap_or_default(),
        "b" => match raw.trim() {
            "1" | "true" | "TRUE" => "TRUE".to_string(),
            "0" | "false" | "FALSE" => "FALSE".to_string(),
            other => other.to_string(),
        },
        _ => raw.to_string(),
    }
}

fn parse_xlsx_col_index(cell_ref: &str) -> Option<usize> {
    let mut col: usize = 0;
    let mut saw_letter = false;
    for b in cell_ref.bytes() {
        if b.is_ascii_alphabetic() {
            saw_letter = true;
            let upper = b.to_ascii_uppercase();
            col = col * 26 + ((upper - b'A') as usize + 1);
        } else {
            break;
        }
    }
    saw_letter.then(|| col - 1)
}

fn local_name_bytes(raw: &[u8]) -> &str {
    std::str::from_utf8(raw).unwrap_or("")
}

fn attr_val(e: &quick_xml::events::BytesStart<'_>, target_local: &str) -> Option<String> {
    for attr in e.attributes().flatten() {
        let aname = attr.key.local_name();
        if local_name_bytes(aname.as_ref()) == target_local {
            if let Ok(val) = attr.unescape_value() {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    None
}

/// Quote- and UTF-8-BOM-aware RFC-4180 parser for `.csv` / `.tsv` files.
fn parse_delimited_file(
    path: &Path,
    default_delim: u8,
) -> Result<(Vec<Vec<String>>, Vec<String>), AppError> {
    let bytes = std::fs::read(path)
        .map_err(|e| AppError::Validation(format!("Failed reading delimited file: {}", e)))?;
    let mut warnings = Vec::new();
    let content = match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) => {
            warnings.push(
                "File contained non-UTF-8 bytes; decoded using lossy UTF-8 replacement."
                    .to_string(),
            );
            String::from_utf8_lossy(e.as_bytes()).into_owned()
        }
    };

    let text = content.strip_prefix('\u{FEFF}').unwrap_or(&content);
    let delim = if default_delim == b',' {
        detect_csv_delimiter(text)
    } else {
        default_delim
    };

    Ok((parse_delimited_str(text, delim as char), warnings))
}

fn detect_csv_delimiter(text: &str) -> u8 {
    let first_line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let mut in_quotes = false;
    let mut commas = 0usize;
    let mut semis = 0usize;
    for ch in first_line.chars() {
        if ch == '"' {
            in_quotes = !in_quotes;
        } else if !in_quotes {
            if ch == ',' {
                commas += 1;
            } else if ch == ';' {
                semis += 1;
            }
        }
    }
    if commas == 0 && semis >= 2 {
        b';'
    } else {
        b','
    }
}

fn parse_delimited_str(text: &str, delim: char) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = text.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
        } else if ch == '"' && field.trim().is_empty() {
            field.clear();
            in_quotes = true;
        } else if ch == delim {
            current_row.push(std::mem::take(&mut field));
        } else if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            current_row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut current_row));
        } else if ch == '\n' {
            current_row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut current_row));
        } else {
            field.push(ch);
        }
    }

    if !field.is_empty() || !current_row.is_empty() {
        current_row.push(field);
        rows.push(current_row);
    }

    rows
}

fn normalize_header_name(raw: &str) -> String {
    raw.trim_start_matches('\u{FEFF}')
        .chars()
        .map(|c| {
            if c.is_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn detect_scopus_headers(rows: &[Vec<String>]) -> Result<(usize, ScopusColumnMap), AppError> {
    let mut checked = 0usize;
    for (idx, row) in rows.iter().enumerate() {
        if row.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        checked += 1;
        if checked > 15 {
            break;
        }

        let mut map = ScopusColumnMap::default();
        let mut score = 0usize;

        for (col_idx, raw_col) in row.iter().enumerate() {
            let norm = normalize_header_name(raw_col);
            if norm.is_empty() {
                continue;
            }
            if matches!(
                norm.as_str(),
                "sourcerecord id" | "source record id" | "source id" | "scopus source id"
            ) {
                map.source_record_id = Some(col_idx);
                score += 2;
            } else if norm == "source title"
                || norm.starts_with("source title ")
                || matches!(
                    norm.as_str(),
                    "journal title" | "publication title" | "title"
                )
            {
                if map.title.is_none() || norm.starts_with("source title") {
                    map.title = Some(col_idx);
                }
                score += 2;
            } else if matches!(norm.as_str(), "print issn" | "pissn" | "p issn" | "issn") {
                if map.print_issn.is_none() || norm.contains("print") {
                    map.print_issn = Some(col_idx);
                }
                score += 2;
            } else if matches!(norm.as_str(), "e issn" | "eissn" | "electronic issn") {
                map.e_issn = Some(col_idx);
                score += 2;
            } else if matches!(
                norm.as_str(),
                "publisher" | "publisher name" | "publishers name" | "publisher s name" | "imprint"
            ) {
                map.publisher = Some(col_idx);
                score += 1;
            } else if matches!(
                norm.as_str(),
                "active or inactive" | "status" | "scopus status" | "coverage status" | "active"
            ) {
                map.active_status = Some(col_idx);
                score += 1;
            } else if matches!(
                norm.as_str(),
                "open access status" | "open access" | "oa status" | "open access doaj"
            ) {
                map.oa_status = Some(col_idx);
                score += 1;
            } else if matches!(norm.as_str(), "source type" | "venue type") {
                map.source_type = Some(col_idx);
            } else if norm == "coverage" {
                map.coverage = Some(col_idx);
            } else if norm == "asjc"
                || norm.starts_with("asjc ")
                || norm.contains("subject area")
                || norm.contains("all science journal classification")
            {
                map.subject_cols.push((col_idx, None));
                score += 1;
            } else if let Some(rest) = norm.strip_prefix("top level ") {
                let pretty = raw_col
                    .split_once(':')
                    .map(|(_, r)| r.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| rest.to_string());
                map.subject_cols.push((col_idx, Some(pretty)));
            }
        }

        if map.title.is_some() && score >= 2 {
            return Ok((idx, map));
        }
    }

    Err(AppError::Validation(
        "Could not recognize official Scopus Source Title List columns (expected Source Title, Print-ISSN/E-ISSN, etc.)."
            .to_string(),
    ))
}

fn cell_str(row: &[String], idx: Option<usize>) -> Option<String> {
    idx.and_then(|i| row.get(i))
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

fn strip_excel_numeric_dot_zero(raw: &str) -> String {
    let t = raw.trim();
    if let Some(stem) = t.strip_suffix(".0") {
        if !stem.is_empty() && stem.chars().all(|c| c.is_ascii_digit()) {
            return stem.to_string();
        }
    }
    t.to_string()
}

fn map_scopus_data_row(
    row_number: usize,
    row: &[String],
    col_map: &ScopusColumnMap,
) -> Option<ScopusParsedRow> {
    let title = cell_str(row, col_map.title)?;
    let source_record_id =
        cell_str(row, col_map.source_record_id).map(|s| strip_excel_numeric_dot_zero(&s));
    let mut warnings = Vec::new();

    let mut print_issn = None;
    if let Some(raw_p) = cell_str(row, col_map.print_issn) {
        let cleaned = strip_excel_numeric_dot_zero(&raw_p);
        if cleaned != "-" && !cleaned.eq_ignore_ascii_case("n/a") {
            match JournalVerificationService::validate_issn_check_digit(&cleaned) {
                Ok(norm) => print_issn = Some(norm),
                Err(reason) => warnings.push(format!("Row {} ({}): {}", row_number, title, reason)),
            }
        }
    }

    let mut e_issn = None;
    if let Some(raw_e) = cell_str(row, col_map.e_issn) {
        let cleaned = strip_excel_numeric_dot_zero(&raw_e);
        if cleaned != "-" && !cleaned.eq_ignore_ascii_case("n/a") {
            match JournalVerificationService::validate_issn_check_digit(&cleaned) {
                Ok(norm) => e_issn = Some(norm),
                Err(reason) => warnings.push(format!("Row {} ({}): {}", row_number, title, reason)),
            }
        }
    }

    let publisher = cell_str(row, col_map.publisher);

    let status_raw = cell_str(row, col_map.active_status)
        .unwrap_or_default()
        .to_ascii_lowercase();
    let (scopus_status, is_active, is_discontinued) = if matches!(
        status_raw.as_str(),
        "active" | "active / indexed" | "indexed" | "yes" | "true" | "1"
    ) || (status_raw.contains("active")
        && !status_raw.contains("inactive"))
    {
        ("verified".to_string(), true, false)
    } else if status_raw.contains("inactive")
        || status_raw.contains("discontinued")
        || status_raw.contains("cancelled")
        || status_raw.contains("canceled")
        || status_raw.contains("ceased")
        || status_raw.contains("dropped")
        || matches!(status_raw.as_str(), "no" | "false" | "0")
    {
        ("discontinued".to_string(), false, true)
    } else {
        ("caution".to_string(), false, false)
    };

    let oa_raw = cell_str(row, col_map.oa_status)
        .unwrap_or_default()
        .to_ascii_lowercase();
    let is_in_doaj = oa_raw.contains("doaj");
    let is_open_access = if oa_raw.is_empty() {
        None
    } else if oa_raw.contains("not open")
        || oa_raw == "no"
        || oa_raw == "false"
        || oa_raw.contains("subscription")
    {
        Some(false)
    } else if is_in_doaj
        || oa_raw.contains("open access")
        || oa_raw.contains("gold")
        || oa_raw == "yes"
        || oa_raw == "true"
    {
        Some(true)
    } else {
        None
    };

    let venue_type = match cell_str(row, col_map.source_type)
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        s if s.contains("conference") || s.contains("proceeding") => VenueType::Conference,
        s if s.contains("book") => VenueType::BookSeries,
        s if s.contains("workshop") => VenueType::Workshop,
        _ => VenueType::Journal,
    };

    let mut subject_areas = Vec::new();
    let mut seen_sa = HashSet::new();
    for (col_idx, fallback_label) in &col_map.subject_cols {
        if let Some(cell) = cell_str(row, Some(*col_idx)) {
            if let Some(ref label) = fallback_label {
                let low = cell.to_ascii_lowercase();
                if matches!(low.as_str(), "x" | "yes" | "true" | "1") {
                    if seen_sa.insert(label.to_ascii_lowercase()) {
                        subject_areas.push(label.clone());
                    }
                    continue;
                } else if matches!(low.as_str(), "no" | "false" | "0" | "-") {
                    continue;
                }
            }
            for part in cell.split([';', '|', '\n']) {
                let clean = part.trim();
                if !clean.is_empty() && seen_sa.insert(clean.to_ascii_lowercase()) {
                    subject_areas.push(clean.to_string());
                }
            }
        }
    }

    Some(ScopusParsedRow {
        source_record_id,
        title,
        print_issn,
        e_issn,
        publisher,
        scopus_status,
        is_active,
        is_discontinued,
        is_open_access,
        is_in_doaj,
        venue_type,
        subject_areas,
        warnings,
    })
}

fn build_scopus_list_venue(row: &ScopusParsedRow, file_name: &str, now: &str) -> VenueRecord {
    let has_valid_issn = row.print_issn.is_some() || row.e_issn.is_some();
    let verification_status = if row.scopus_status == "verified" && has_valid_issn {
        VerificationStatus::Verified
    } else if row.scopus_status == "discontinued" || row.scopus_status == "caution" {
        VerificationStatus::Caution
    } else {
        VerificationStatus::Unverified
    };

    let publication_route = match row.is_open_access {
        Some(true) => PublicationRoute::GoldOa,
        Some(false) => PublicationRoute::Subscription,
        None => PublicationRoute::Unknown,
    };

    let topics: Vec<VenueTopic> = row
        .subject_areas
        .iter()
        .map(|name| VenueTopic {
            id: Some("subject_area".to_string()),
            name: name.clone(),
            score: None,
        })
        .collect();

    let source_record_id = Some(match row.source_record_id {
        Some(ref sid) if !sid.is_empty() => format!("{}#{}", file_name, sid),
        _ => file_name.to_string(),
    });
    let source_url = row
        .source_record_id
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(|sid| format!("https://www.scopus.com/sourceid/{}", sid));

    let id = row
        .source_record_id
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(|sid| format!("scopus_{}", sid))
        .unwrap_or_default();

    let signal_status = if row.scopus_status == "verified" {
        "pass"
    } else {
        "warn"
    };
    let signal_weight = if row.scopus_status == "verified" {
        0.35
    } else if row.scopus_status == "discontinued" {
        -0.20
    } else {
        0.0
    };

    VenueRecord {
        id,
        name: row.title.clone(),
        normalized_name: normalize_venue_name(&row.title),
        venue_type: row.venue_type,
        issn: row.print_issn.clone(),
        eissn: row.e_issn.clone(),
        publisher: row.publisher.clone(),
        publication_route,
        is_open_access: row.is_open_access,
        is_free_to_read: row.is_open_access,
        verification_status,
        scopus_status: Some(row.scopus_status.clone()),
        doaj_status: row.is_in_doaj.then(|| "in_doaj".to_string()),
        verification_signals: vec![VerificationSignal {
            signal_key: "scopus_source_list".to_string(),
            source_name: "Elsevier Scopus Source Title List".to_string(),
            status: signal_status.to_string(),
            weight: signal_weight,
            summary: format!(
                "Imported from official Elsevier Scopus Source Title List '{}' with status '{}'.",
                file_name, row.scopus_status
            ),
            evidence_url: source_url.clone(),
            checked_at: now.to_string(),
        }],
        last_verified_at: Some(now.to_string()),
        sources_provenance: vec![VenueProvenanceEntry {
            source_name: "Elsevier Scopus Source Title List".to_string(),
            source_record_id,
            source_url,
            fetched_at: now.to_string(),
        }],
        topics,
        created_at: now.to_string(),
        updated_at: now.to_string(),
        ..Default::default()
    }
}
