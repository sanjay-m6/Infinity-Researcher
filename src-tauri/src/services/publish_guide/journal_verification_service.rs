use std::time::Duration;

use chrono::Utc;
use reqwest::Client;
use strsim::normalized_levenshtein;
use tracing::{debug, warn};
use url::Url;

use crate::database::Database;
use crate::domain::publish_guide::*;
use crate::errors::AppError;
use crate::repositories::{PublishGuideRepository, SettingsRepository};
use crate::scrapers::url_guard::UrlGuard;
use crate::services::publish_guide::publication_discovery_service::PublicationDiscoveryService;
use crate::services::publish_guide::scopus_service;

const POLITE_USER_AGENT: &str = concat!(
    "InfinityResearcher/",
    env!("CARGO_PKG_VERSION"),
    " (Desktop Academic Research App; mailto:researcher@local-desktop.app)"
);

/// Verifies journal/conference authenticity via ISSN check-digits, cross-registry corroboration
/// (DOAJ, OpenAlex, Crossref, optional Jisc Open Policy Finder), and SSRF-guarded URL checks.
#[derive(Clone)]
pub struct JournalVerificationService {
    discovery: PublicationDiscoveryService,
    http_client: Client,
    allowed_test_origin: Option<String>,
}

impl JournalVerificationService {
    pub fn new(discovery: PublicationDiscoveryService) -> Self {
        let http_client = build_ssrf_safe_client(Duration::from_secs(10), None);
        Self {
            discovery,
            http_client,
            allowed_test_origin: None,
        }
    }

    /// Test-only constructor permitting requests to a single `wiremock` origin while keeping
    /// strict SSRF blocking for all other private/reserved hosts and redirect hops.
    pub fn new_with_test_origin(
        discovery: PublicationDiscoveryService,
        allowed_test_origin: Option<String>,
    ) -> Self {
        let clean_origin = allowed_test_origin.map(|s| s.trim_end_matches('/').to_string());
        let http_client = build_ssrf_safe_client(Duration::from_secs(8), clean_origin.clone());
        Self {
            discovery,
            http_client,
            allowed_test_origin: clean_origin,
        }
    }

    /// Validates an ISSN or eISSN using the ISO 3297 modulo-11 check-digit algorithm.
    /// Returns normalized `"XXXX-XXXX"` on success or a descriptive error message on failure.
    pub fn validate_issn_check_digit(raw: &str) -> Result<String, String> {
        let cleaned: String = raw
            .chars()
            .filter(|c| !c.is_whitespace() && *c != '-')
            .map(|c| c.to_ascii_uppercase())
            .collect();

        if cleaned.len() != 8 {
            return Err(format!(
                "ISSN '{}' must contain 8 characters (7 digits + check digit), found {}.",
                raw.trim(),
                cleaned.len()
            ));
        }

        let bytes = cleaned.as_bytes();
        if !bytes[..7].iter().all(|b| b.is_ascii_digit()) {
            return Err(format!(
                "ISSN '{}' has non-numeric prefix digits.",
                raw.trim()
            ));
        }

        let last_val: u32 = match bytes[7] {
            b'0'..=b'9' => (bytes[7] - b'0') as u32,
            b'X' => 10,
            other => {
                return Err(format!(
                    "ISSN '{}' has invalid check character '{}'.",
                    raw.trim(),
                    other as char
                ));
            }
        };

        let mut weighted_sum: u32 = 0;
        for (idx, b) in bytes[..7].iter().enumerate() {
            let digit = (b - b'0') as u32;
            let weight = (8 - idx) as u32;
            weighted_sum += digit * weight;
        }

        let remainder = weighted_sum % 11;
        let expected = (11 - remainder) % 11;
        if expected != last_val {
            let expected_char = if expected == 10 {
                'X'
            } else {
                char::from_digit(expected, 10).unwrap_or('?')
            };
            return Err(format!(
                "ISSN '{}' failed ISO 3297 check-digit validation (expected '{}', found '{}').",
                raw.trim(),
                expected_char,
                bytes[7] as char
            ));
        }

        Ok(format!("{}-{}", &cleaned[..4], &cleaned[4..8]))
    }

    /// Runs full evidence-based verification for a saved venue and persists updated
    /// `VerificationStatus`, `VerificationSignal`s, and registry links without ever
    /// fabricating Scopus or Web of Science indexing.
    pub async fn verify_venue(
        &self,
        db: &Database,
        venue_id: &str,
    ) -> Result<VenueRecord, AppError> {
        let (mut venue, openalex_key, sherpa_key, scopus_key) = {
            let conn = db.lock()?;
            let v = PublishGuideRepository::get_venue_by_id(&conn, venue_id)?
                .ok_or_else(|| AppError::Validation(format!("Venue '{}' not found.", venue_id)))?;
            let oa_key = SettingsRepository::get(&conn, "openalex_api_key")
                .ok()
                .flatten()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let sh_key = SettingsRepository::get(&conn, "sherpa_api_key")
                .ok()
                .flatten()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let sc_key = SettingsRepository::get(&conn, "scopus_api_key")
                .ok()
                .flatten()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            (v, oa_key, sh_key, sc_key)
        };

        let now = Utc::now().to_rfc3339();
        let mut signals: Vec<VerificationSignal> = Vec::new();
        let mut risk_flags: Vec<String> = Vec::new();
        let mut positive_registries = 0usize;

        // 1. Algorithmic ISSN / eISSN check-digit verification
        let mut valid_issns: Vec<String> = Vec::new();
        for (label, raw_opt) in [
            ("ISSN", venue.issn.as_deref()),
            ("eISSN", venue.eissn.as_deref()),
            ("ISSN-L", venue.issn_l.as_deref()),
        ] {
            if let Some(raw_issn) = raw_opt.map(str::trim).filter(|s| !s.is_empty()) {
                match Self::validate_issn_check_digit(raw_issn) {
                    Ok(norm) => {
                        if !valid_issns.contains(&norm) {
                            valid_issns.push(norm.clone());
                        }
                        signals.push(VerificationSignal {
                            signal_key: format!("issn_checksum_{}", label.to_ascii_lowercase()),
                            source_name: "ISO 3297 Check-Digit Validator".to_string(),
                            status: "pass".to_string(),
                            weight: 0.15,
                            summary: format!(
                                "{} '{}' passed ISO 3297 check-digit validation.",
                                label, norm
                            ),
                            evidence_url: None,
                            checked_at: now.clone(),
                        });
                    }
                    Err(err_msg) => {
                        risk_flags.push(err_msg.clone());
                        signals.push(VerificationSignal {
                            signal_key: format!("issn_checksum_{}", label.to_ascii_lowercase()),
                            source_name: "ISO 3297 Check-Digit Validator".to_string(),
                            status: "fail".to_string(),
                            weight: -0.60,
                            summary: err_msg,
                            evidence_url: None,
                            checked_at: now.clone(),
                        });
                    }
                }
            }
        }

        // 2. Bundled official template check
        let is_bundled = venue.bundled_template_id.is_some();
        if let Some(ref tmpl_id) = venue.bundled_template_id {
            signals.push(VerificationSignal {
                signal_key: "bundled_official_spec".to_string(),
                source_name: "Infinity Researcher Bundled Templates".to_string(),
                status: "pass".to_string(),
                weight: 0.45,
                summary: format!(
                    "Backed by bundled verified template specification '{}'.",
                    tmpl_id
                ),
                evidence_url: venue.guidelines_url.clone(),
                checked_at: now.clone(),
            });
        }

        // 3. Cross-check DOAJ / OpenAlex / Crossref / Scopus
        let mut doaj_status_update: Option<String> = None;
        let mut scopus_status_update: Option<String> = None;
        let mut scopus_caution_or_discontinued = false;
        let lookup_issn = valid_issns.first().cloned();
        let mut title_mismatch_count = 0usize;

        if let Some(ref issn) = lookup_issn {
            let (oa_res, cr_res, doaj_res) = tokio::join!(
                self.discovery
                    .lookup_openalex_by_issn(issn, openalex_key.as_deref()),
                self.discovery.lookup_crossref_by_issn(issn),
                self.discovery.lookup_doaj_by_issn(issn),
            );

            // OpenAlex evaluation
            match oa_res {
                Ok(Some(oa_venue)) => {
                    let sim = title_similarity(&venue.name, &oa_venue.name);
                    if sim < 0.25 && !venue.name.is_empty() {
                        title_mismatch_count += 1;
                        let msg = format!(
                            "ISSN {} in OpenAlex resolves to '{}' (low match to '{}').",
                            issn, oa_venue.name, venue.name
                        );
                        risk_flags.push(msg.clone());
                        signals.push(VerificationSignal {
                            signal_key: "openalex_source".to_string(),
                            source_name: "OpenAlex Sources".to_string(),
                            status: "fail".to_string(),
                            weight: -0.45,
                            summary: msg,
                            evidence_url: oa_venue
                                .openalex_source_id
                                .as_deref()
                                .map(|id| format!("https://openalex.org/{}", id)),
                            checked_at: now.clone(),
                        });
                    } else {
                        positive_registries += 1;
                        if venue.openalex_source_id.is_none() {
                            venue.openalex_source_id = oa_venue.openalex_source_id.clone();
                        }
                        if venue.metrics.is_none() {
                            venue.metrics = oa_venue.metrics.clone();
                        }
                        if venue.publisher.is_none() {
                            venue.publisher = oa_venue.publisher.clone();
                        }
                        signals.push(VerificationSignal {
                            signal_key: "openalex_source".to_string(),
                            source_name: "OpenAlex Sources".to_string(),
                            status: "pass".to_string(),
                            weight: 0.25,
                            summary: format!(
                                "Matched OpenAlex source '{}' (ISSN {}).",
                                oa_venue.name, issn
                            ),
                            evidence_url: oa_venue
                                .openalex_source_id
                                .as_deref()
                                .map(|id| format!("https://openalex.org/{}", id)),
                            checked_at: now.clone(),
                        });
                    }
                }
                Ok(None) => {
                    signals.push(VerificationSignal {
                        signal_key: "openalex_source".to_string(),
                        source_name: "OpenAlex Sources".to_string(),
                        status: "missing".to_string(),
                        weight: 0.0,
                        summary: format!("ISSN {} not found in OpenAlex Sources.", issn),
                        evidence_url: None,
                        checked_at: now.clone(),
                    });
                }
                Err(e) => {
                    signals.push(VerificationSignal {
                        signal_key: "openalex_source".to_string(),
                        source_name: "OpenAlex Sources".to_string(),
                        status: "unavailable".to_string(),
                        weight: 0.0,
                        summary: format!("OpenAlex verification check unavailable: {}", e),
                        evidence_url: None,
                        checked_at: now.clone(),
                    });
                }
            }

            // Crossref evaluation
            match cr_res {
                Ok(Some(cr_venue)) => {
                    let sim = title_similarity(&venue.name, &cr_venue.name);
                    if sim < 0.25 && !venue.name.is_empty() {
                        title_mismatch_count += 1;
                        let msg = format!(
                            "ISSN {} in Crossref resolves to '{}' (low match to '{}').",
                            issn, cr_venue.name, venue.name
                        );
                        risk_flags.push(msg.clone());
                        signals.push(VerificationSignal {
                            signal_key: "crossref_journal".to_string(),
                            source_name: "Crossref Journals".to_string(),
                            status: "fail".to_string(),
                            weight: -0.45,
                            summary: msg,
                            evidence_url: Some(format!(
                                "https://api.crossref.org/journals/{}",
                                issn
                            )),
                            checked_at: now.clone(),
                        });
                    } else {
                        positive_registries += 1;
                        if venue.crossref_issn.is_none() {
                            venue.crossref_issn = cr_venue.crossref_issn.clone();
                        }
                        if venue.publisher.is_none() {
                            venue.publisher = cr_venue.publisher.clone();
                        }
                        signals.push(VerificationSignal {
                            signal_key: "crossref_journal".to_string(),
                            source_name: "Crossref Journals".to_string(),
                            status: "pass".to_string(),
                            weight: 0.25,
                            summary: format!(
                                "Verified active Crossref DOI journal record '{}'.",
                                cr_venue.name
                            ),
                            evidence_url: Some(format!(
                                "https://api.crossref.org/journals/{}",
                                issn
                            )),
                            checked_at: now.clone(),
                        });
                    }
                }
                Ok(None) => {
                    signals.push(VerificationSignal {
                        signal_key: "crossref_journal".to_string(),
                        source_name: "Crossref Journals".to_string(),
                        status: "missing".to_string(),
                        weight: 0.0,
                        summary: format!("ISSN {} not listed in Crossref Journals.", issn),
                        evidence_url: None,
                        checked_at: now.clone(),
                    });
                }
                Err(e) => {
                    signals.push(VerificationSignal {
                        signal_key: "crossref_journal".to_string(),
                        source_name: "Crossref Journals".to_string(),
                        status: "unavailable".to_string(),
                        weight: 0.0,
                        summary: format!("Crossref verification check unavailable: {}", e),
                        evidence_url: None,
                        checked_at: now.clone(),
                    });
                }
            }

            // DOAJ evaluation
            match doaj_res {
                Ok(Some(doaj_venue)) => {
                    positive_registries += 1;
                    doaj_status_update = Some("in_doaj".to_string());
                    if venue.doaj_id.is_none() {
                        venue.doaj_id = doaj_venue.doaj_id.clone();
                    }
                    if venue.apc_fee.is_none() {
                        venue.apc_fee = doaj_venue.apc_fee.clone();
                    }
                    if venue.is_free_to_publish.is_none() {
                        venue.is_free_to_publish = doaj_venue.is_free_to_publish;
                    }
                    if venue.is_free_to_read.is_none() {
                        venue.is_free_to_read = doaj_venue.is_free_to_read;
                    }
                    signals.push(VerificationSignal {
                        signal_key: "doaj_registry".to_string(),
                        source_name: "DOAJ v4".to_string(),
                        status: "pass".to_string(),
                        weight: 0.35,
                        summary: format!(
                            "Listed in Directory of Open Access Journals (DOAJ): '{}'.",
                            doaj_venue.name
                        ),
                        evidence_url: doaj_venue
                            .doaj_id
                            .as_deref()
                            .map(|_id| format!("https://doaj.org/toc/{}", issn))
                            .or_else(|| Some(format!("https://doaj.org/api/journals/{}", issn))),
                        checked_at: now.clone(),
                    });
                }
                Ok(None) => {
                    doaj_status_update = Some("not_in_doaj".to_string());
                    signals.push(VerificationSignal {
                        signal_key: "doaj_registry".to_string(),
                        source_name: "DOAJ v4".to_string(),
                        status: "missing".to_string(),
                        weight: 0.0,
                        summary: format!(
                            "ISSN {} not listed in DOAJ (normal for subscription/hybrid/conference venues).",
                            issn
                        ),
                        evidence_url: None,
                        checked_at: now.clone(),
                    });
                }
                Err(e) => {
                    signals.push(VerificationSignal {
                        signal_key: "doaj_registry".to_string(),
                        source_name: "DOAJ v4".to_string(),
                        status: "unavailable".to_string(),
                        weight: 0.0,
                        summary: format!("DOAJ verification check unavailable: {}", e),
                        evidence_url: None,
                        checked_at: now.clone(),
                    });
                }
            }

            // Optional Jisc Open Policy Finder (Sherpa Romeo v2)
            if let Some(ref key) = sherpa_key {
                let sherpa_signal = self.check_jisc_open_policy_finder(issn, key, &now).await;
                if sherpa_signal.status == "pass" {
                    positive_registries += 1;
                }
                signals.push(sherpa_signal);
            }

            // Optional Elsevier Scopus Serial Title API verification
            if let Some(ref key) = scopus_key {
                let sc_raw = scopus_service::check_scopus_serial_title(
                    self.discovery.client(),
                    &self.discovery.endpoints().scopus_base_url,
                    issn,
                    key,
                    &now,
                )
                .await;
                let (sc, mismatch) = sc_raw.evaluate_for_venue(Some(&venue.name), issn, &now);
                if mismatch {
                    title_mismatch_count += 1;
                    scopus_caution_or_discontinued = true;
                } else if sc.found && sc.is_active == Some(false) {
                    scopus_caution_or_discontinued = true;
                } else if sc.found && sc.scopus_status.as_deref() == Some("verified") {
                    positive_registries += 1;
                }
                if let Some(ref st) = sc.scopus_status {
                    scopus_status_update = Some(st.clone());
                }
                if sc.found && !mismatch {
                    if venue.publisher.is_none() {
                        venue.publisher = sc.publisher.clone();
                    }
                    if venue.eissn.is_none() {
                        venue.eissn = sc.prism_eissn.clone();
                    }
                    if venue.is_open_access.is_none() {
                        venue.is_open_access = sc.is_open_access;
                    }
                    for topic in sc.subject_areas {
                        if !venue
                            .topics
                            .iter()
                            .any(|t| t.name.eq_ignore_ascii_case(&topic.name))
                        {
                            venue.topics.push(topic);
                        }
                    }
                    if !venue.sources_provenance.iter().any(|p| {
                        p.source_name
                            .eq_ignore_ascii_case("Elsevier Scopus Serial Title API")
                    }) {
                        venue.sources_provenance.push(VenueProvenanceEntry {
                            source_name: "Elsevier Scopus Serial Title API".to_string(),
                            source_record_id: sc.source_id.clone(),
                            source_url: sc.evidence_url.clone(),
                            fetched_at: now.clone(),
                        });
                    }
                }
                signals.push(sc.signal);
            } else {
                signals.push(VerificationSignal {
                    signal_key: "scopus_serial_title".to_string(),
                    source_name: "Elsevier Scopus Serial Title API".to_string(),
                    status: "unverified".to_string(),
                    weight: 0.0,
                    summary: "No Elsevier Scopus API key configured; Scopus Serial Title verification skipped (imported official Source Title List status, if any, is preserved)."
                        .to_string(),
                    evidence_url: None,
                    checked_at: now.clone(),
                });
            }
        } else if !is_bundled {
            // No valid ISSN: attempt name corroboration against OpenAlex & Crossref
            let oa_hits = self
                .discovery
                .search_openalex_sources(&venue.name, 3, openalex_key.as_deref())
                .await
                .unwrap_or_default();
            let norm_target = normalize_venue_name(&venue.name);
            if let Some(matched) = oa_hits
                .into_iter()
                .find(|c| normalize_venue_name(&c.name) == norm_target)
            {
                positive_registries += 1;
                signals.push(VerificationSignal {
                    signal_key: "openalex_name_match".to_string(),
                    source_name: "OpenAlex Sources".to_string(),
                    status: "pass".to_string(),
                    weight: 0.25,
                    summary: format!(
                        "Exact venue name matched in OpenAlex Sources ('{}').",
                        matched.name
                    ),
                    evidence_url: matched
                        .openalex_source_id
                        .as_deref()
                        .map(|id| format!("https://openalex.org/{}", id)),
                    checked_at: now.clone(),
                });
            } else if venue.venue_type == VenueType::Journal {
                signals.push(VerificationSignal {
                    signal_key: "missing_issn".to_string(),
                    source_name: "Identifier Check".to_string(),
                    status: "warn".to_string(),
                    weight: -0.10,
                    summary: "Journal record lacks a valid ISSN/eISSN identifier.".to_string(),
                    evidence_url: None,
                    checked_at: now.clone(),
                });
            }

            if scopus_key.is_none() {
                signals.push(VerificationSignal {
                    signal_key: "scopus_serial_title".to_string(),
                    source_name: "Elsevier Scopus Serial Title API".to_string(),
                    status: "unverified".to_string(),
                    weight: 0.0,
                    summary: "No Elsevier Scopus API key configured; Scopus Serial Title verification skipped (imported official Source Title List status, if any, is preserved)."
                        .to_string(),
                    evidence_url: None,
                    checked_at: now.clone(),
                });
            } else {
                signals.push(VerificationSignal {
                    signal_key: "scopus_serial_title".to_string(),
                    source_name: "Elsevier Scopus Serial Title API".to_string(),
                    status: "unverified".to_string(),
                    weight: 0.0,
                    summary:
                        "Scopus Serial Title API lookup requires a valid ISSN or eISSN identifier."
                            .to_string(),
                    evidence_url: None,
                    checked_at: now.clone(),
                });
            }
        }

        // 4. Homepage / Guidelines URL SSRF + TLS + HEAD/GET reachability checks
        let mut url_security_blocked = false;
        let mut url_unreachable_warn = false;
        let mut checked_any_url_ok = false;

        for (field_name, url_opt) in [
            ("homepage_url", venue.homepage_url.as_deref()),
            ("guidelines_url", venue.guidelines_url.as_deref()),
        ] {
            let Some(raw_url) = url_opt.map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            let sig = self.verify_venue_url(field_name, raw_url, &now).await;
            match sig.status.as_str() {
                "fail" => {
                    url_security_blocked = true;
                    risk_flags.push(sig.summary.clone());
                }
                "warn" => {
                    url_unreachable_warn = true;
                }
                "pass" => {
                    checked_any_url_ok = true;
                }
                _ => {}
            }
            signals.push(sig);
        }

        // 5. Honest VerificationStatus mapping (NEVER fabricate Scopus/WoS!)
        let status = if !risk_flags.is_empty() || url_security_blocked || title_mismatch_count >= 2
        {
            VerificationStatus::PredatoryRisk
        } else if scopus_caution_or_discontinued {
            VerificationStatus::Caution
        } else if (is_bundled && !url_unreachable_warn)
            || (positive_registries >= 2 && !valid_issns.is_empty() && !url_unreachable_warn)
        {
            VerificationStatus::Verified
        } else if positive_registries >= 1 || is_bundled || checked_any_url_ok {
            if url_unreachable_warn
                || (venue.venue_type == VenueType::Journal && valid_issns.is_empty())
            {
                VerificationStatus::Caution
            } else if positive_registries >= 2 {
                VerificationStatus::Verified
            } else {
                VerificationStatus::Caution
            }
        } else {
            VerificationStatus::Unverified
        };

        venue.verification_status = status;
        venue.last_verified_at = Some(now.clone());

        {
            let conn = db.lock()?;
            // Persist any newly discovered official metadata/IDs first, then update verification state explicitly
            let saved = PublishGuideRepository::upsert_venue(&conn, &venue)?;
            PublishGuideRepository::update_venue_verification(
                &conn,
                &saved.id,
                status,
                &signals,
                scopus_status_update.as_deref(),
                None, // Never fabricate WoS indexing
                doaj_status_update.as_deref(),
                &now,
            )?;
            PublishGuideRepository::get_venue_by_id(&conn, &saved.id)?
                .ok_or_else(|| AppError::Internal("Verified venue vanished from database.".into()))
        }
    }

    async fn check_jisc_open_policy_finder(
        &self,
        issn: &str,
        api_key: &str,
        now: &str,
    ) -> VerificationSignal {
        let base = self
            .discovery
            .endpoints()
            .sherpa_base_url
            .trim_end_matches('/');
        let Ok(mut url) = Url::parse(base) else {
            return VerificationSignal {
                signal_key: "jisc_open_policy_finder".to_string(),
                source_name: "Jisc Open Policy Finder".to_string(),
                status: "unavailable".to_string(),
                weight: 0.0,
                summary: "Invalid Sherpa/Jisc Open Policy Finder endpoint URL.".to_string(),
                evidence_url: None,
                checked_at: now.to_string(),
            };
        };
        url.query_pairs_mut()
            .append_pair("item-type", "publication")
            .append_pair("api-key", api_key)
            .append_pair("format", "Json")
            .append_pair("filter", &format!(r#"[["issn","equals","{}"]]"#, issn));

        match self
            .discovery
            .client()
            .get(url)
            .header("User-Agent", POLITE_USER_AGENT)
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => {
                let val: serde_json::Value = resp.json().await.unwrap_or_default();
                let count = val
                    .get("items")
                    .and_then(|v| v.as_array())
                    .map(|a| a.len())
                    .unwrap_or(0);
                if count > 0 {
                    let uri = val["items"][0]["system_metadata"]["uri"]
                        .as_str()
                        .map(ToOwned::to_owned);
                    VerificationSignal {
                        signal_key: "jisc_open_policy_finder".to_string(),
                        source_name: "Jisc Open Policy Finder".to_string(),
                        status: "pass".to_string(),
                        weight: 0.20,
                        summary: format!(
                            "Matched {} open-access archiving policy record(s) in Jisc Open Policy Finder.",
                            count
                        ),
                        evidence_url: uri,
                        checked_at: now.to_string(),
                    }
                } else {
                    VerificationSignal {
                        signal_key: "jisc_open_policy_finder".to_string(),
                        source_name: "Jisc Open Policy Finder".to_string(),
                        status: "missing".to_string(),
                        weight: 0.0,
                        summary: format!(
                            "No archiving policy entry found in Jisc Open Policy Finder for ISSN {}.",
                            issn
                        ),
                        evidence_url: None,
                        checked_at: now.to_string(),
                    }
                }
            }
            Ok(resp) => VerificationSignal {
                signal_key: "jisc_open_policy_finder".to_string(),
                source_name: "Jisc Open Policy Finder".to_string(),
                status: "unavailable".to_string(),
                weight: 0.0,
                summary: format!("Jisc Open Policy Finder returned HTTP {}.", resp.status()),
                evidence_url: None,
                checked_at: now.to_string(),
            },
            Err(e) => VerificationSignal {
                signal_key: "jisc_open_policy_finder".to_string(),
                source_name: "Jisc Open Policy Finder".to_string(),
                status: "unavailable".to_string(),
                weight: 0.0,
                summary: format!("Jisc Open Policy Finder request failed: {}", e),
                evidence_url: None,
                checked_at: now.to_string(),
            },
        }
    }

    async fn verify_venue_url(
        &self,
        field_name: &str,
        raw_url: &str,
        now: &str,
    ) -> VerificationSignal {
        let parsed =
            match validate_url_with_test_origin(raw_url, self.allowed_test_origin.as_deref()) {
                Ok(u) => u,
                Err(err) => {
                    return VerificationSignal {
                        signal_key: format!("url_safety_{}", field_name),
                        source_name: "URL Safety & SSRF Guard".to_string(),
                        status: "fail".to_string(),
                        weight: -0.50,
                        summary: format!("{} failed URL safety validation: {}", field_name, err),
                        evidence_url: None,
                        checked_at: now.to_string(),
                    };
                }
            };

        if is_ieee_restricted_url(&parsed) {
            return VerificationSignal {
                signal_key: format!("url_safety_{}", field_name),
                source_name: "IEEE Terms Policy Guard".to_string(),
                status: "policy_restricted".to_string(),
                weight: 0.0,
                summary: format!(
                    "{} points to an IEEE domain; automated HTTP probing skipped per IEEE_POLICY_RESTRICTION.",
                    field_name
                ),
                evidence_url: Some(raw_url.to_string()),
                checked_at: now.to_string(),
            };
        }

        let is_https = parsed.scheme() == "https";
        let is_test_origin = self
            .allowed_test_origin
            .as_deref()
            .is_some_and(|orig| url_origin(&parsed) == orig);

        if !is_https && !is_test_origin {
            return VerificationSignal {
                signal_key: format!("url_safety_{}", field_name),
                source_name: "TLS & Reachability Check".to_string(),
                status: "warn".to_string(),
                weight: -0.05,
                summary: format!("{} uses insecure HTTP instead of HTTPS.", field_name),
                evidence_url: Some(raw_url.to_string()),
                checked_at: now.to_string(),
            };
        }

        // Perform HEAD first, falling back to GET if HEAD is unsupported (405/501)
        debug!(url = %parsed, "Checking venue URL reachability");
        let head_res = self
            .http_client
            .head(parsed.as_str())
            .header("User-Agent", POLITE_USER_AGENT)
            .send()
            .await;

        let final_resp = match head_res {
            Ok(resp)
                if resp.status() == reqwest::StatusCode::METHOD_NOT_ALLOWED
                    || resp.status() == reqwest::StatusCode::NOT_IMPLEMENTED =>
            {
                self.http_client
                    .get(parsed.as_str())
                    .header("User-Agent", POLITE_USER_AGENT)
                    .header("Range", "bytes=0-2048")
                    .send()
                    .await
            }
            other => other,
        };

        match final_resp {
            Ok(resp) if resp.status().is_success() => {
                let resolved = resp.url().as_str().to_string();
                VerificationSignal {
                    signal_key: format!("url_safety_{}", field_name),
                    source_name: "TLS & Reachability Check".to_string(),
                    status: "pass".to_string(),
                    weight: 0.10,
                    summary: format!(
                        "{} reachable over {} (HTTP {}).",
                        field_name,
                        resp.url().scheme().to_ascii_uppercase(),
                        resp.status().as_u16()
                    ),
                    evidence_url: Some(resolved),
                    checked_at: now.to_string(),
                }
            }
            Ok(resp) => VerificationSignal {
                signal_key: format!("url_safety_{}", field_name),
                source_name: "TLS & Reachability Check".to_string(),
                status: "warn".to_string(),
                weight: -0.05,
                summary: format!(
                    "{} returned HTTP {} during verification.",
                    field_name,
                    resp.status().as_u16()
                ),
                evidence_url: Some(resp.url().as_str().to_string()),
                checked_at: now.to_string(),
            },
            Err(e) => {
                let err_str = e.to_string();
                let is_ssrf_redirect =
                    err_str.contains("Anti-SSRF") || err_str.contains("IEEE_POLICY_RESTRICTION");
                warn!(url = %parsed, error = %err_str, "Venue URL verification failed");
                VerificationSignal {
                    signal_key: format!("url_safety_{}", field_name),
                    source_name: "TLS & Reachability Check".to_string(),
                    status: if is_ssrf_redirect { "fail" } else { "warn" }.to_string(),
                    weight: if is_ssrf_redirect { -0.50 } else { -0.05 },
                    summary: format!("{} check failed: {}", field_name, err_str),
                    evidence_url: Some(raw_url.to_string()),
                    checked_at: now.to_string(),
                }
            }
        }
    }
}

fn title_similarity(a: &str, b: &str) -> f64 {
    let na = normalize_venue_name(a);
    let nb = normalize_venue_name(b);
    if na.is_empty() || nb.is_empty() {
        return 0.0;
    }
    normalized_levenshtein(&na, &nb)
}

pub(crate) fn url_origin(url: &Url) -> String {
    match url.port() {
        Some(p) => format!("{}://{}:{}", url.scheme(), url.host_str().unwrap_or(""), p),
        None => format!("{}://{}", url.scheme(), url.host_str().unwrap_or("")),
    }
}

pub(crate) fn is_ieee_restricted_url(url: &Url) -> bool {
    let host_lower = url.host_str().unwrap_or("").to_ascii_lowercase();
    host_lower == "ieeexplore.ieee.org"
        || host_lower == "ieee.org"
        || host_lower.ends_with(".ieee.org")
}

pub(crate) fn validate_url_with_test_origin(
    raw_url: &str,
    allowed_test_origin: Option<&str>,
) -> Result<Url, String> {
    let parsed = Url::parse(raw_url.trim()).map_err(|e| format!("Invalid URL format: {}", e))?;
    if let Some(origin) = allowed_test_origin {
        if url_origin(&parsed) == origin.trim_end_matches('/') {
            let scheme = parsed.scheme();
            if scheme != "http" && scheme != "https" {
                return Err(format!("Unsupported URL scheme: {}", scheme));
            }
            if !parsed.username().is_empty() || parsed.password().is_some() {
                return Err("URL contains embedded credentials".to_string());
            }
            return Ok(parsed);
        }
    }
    UrlGuard::validate_url(raw_url).map_err(|e| e.to_string())
}

pub(crate) fn build_ssrf_safe_client(
    timeout: Duration,
    allowed_test_origin: Option<String>,
) -> Client {
    Client::builder()
        .timeout(timeout)
        .connect_timeout(Duration::from_secs(5))
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() >= 5 {
                return attempt.error("Too many HTTP redirects");
            }
            if is_ieee_restricted_url(attempt.url()) {
                return attempt.error("IEEE_POLICY_RESTRICTION: Redirect to IEEE domain blocked");
            }
            match validate_url_with_test_origin(
                attempt.url().as_str(),
                allowed_test_origin.as_deref(),
            ) {
                Ok(_) => attempt.follow(),
                Err(reason) => attempt.error(format!(
                    "Redirect blocked by Anti-SSRF UrlGuard: {}",
                    reason
                )),
            }
        }))
        .build()
        .unwrap_or_default()
}
