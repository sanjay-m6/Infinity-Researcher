use chrono::Utc;
use rusqlite::{params, types::Value as SqlValue, Connection, Row};
use serde::{de::DeserializeOwned, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

use crate::domain::publish_guide::*;
use crate::errors::AppError;

/// SQLite repository for Infinity Publish Guide venues, manuscript analyses,
/// versioned guidelines, FTS5 guideline chunks, monitors, notifications,
/// compliance reports, and grounded guidance sessions.
///
/// All methods operate synchronously on `&Connection` or `&mut Connection` so
/// callers using `Database::lock()` drop the mutex guard before any `.await`.
pub struct PublishGuideRepository;

const VENUE_SELECT_COLS: &str = "
    id, name, normalized_name, venue_type, issn, eissn, issn_l,
    openalex_source_id, crossref_issn, doaj_id, publisher, country_code,
    homepage_url, guidelines_url, submission_url, apc_policy_url,
    ethics_policy_url, rss_feed_url, bundled_template_id, publication_route,
    is_open_access, is_free_to_read, is_free_to_publish,
    submission_fee_json, apc_fee_json, oa_fee_json, conference_fee_json,
    extra_charges_json, waiver_policy, fee_source_url, fee_last_verified_at,
    verification_status, scopus_status, wos_status, doaj_status,
    peer_review_policy, editorial_board_url, retraction_policy_url,
    verification_signals_json, last_verified_at, sources_provenance_json,
    topics_json, metrics_json, is_followed, created_at, updated_at
";

const ANALYSIS_SELECT_COLS: &str = "
    id, paper_id, project_id, file_path, file_name, file_type, file_hash,
    extraction_method, requires_ocr, title, abstract_text, keywords_json,
    research_domain, subdomains_json, objectives_json, methodology_summary,
    contributions_json, findings_summary, sections_json, references_json,
    metrics_json, declarations_detected_json, ai_provider_used, warnings_json,
    created_at, updated_at
";

const GUIDELINE_VERSION_SELECT_COLS: &str = "
    id, venue_id, version_number, source_url, retrieval_method, content_hash,
    etag, last_modified, effective_date, retrieved_at, verification_status,
    raw_text, parsed_rules_json, diff_from_prev_json, change_summary,
    ai_explanation, change_severity, is_current
";

const MONITOR_SELECT_COLS: &str = "
    id, venue_id, poll_interval_hours, last_checked_at, next_check_at,
    status, consecutive_errors, circuit_state, last_error, created_at, updated_at
";

fn to_json_string<T: Serialize>(value: &T) -> Result<String, AppError> {
    serde_json::to_string(value)
        .map_err(|e| AppError::Internal(format!("Failed to serialize JSON: {}", e)))
}

fn to_opt_json_string<T: Serialize>(value: &Option<T>) -> Result<Option<String>, AppError> {
    value.as_ref().map(to_json_string).transpose()
}

fn parse_opt_json<T: DeserializeOwned>(raw: Option<String>) -> Option<T> {
    raw.and_then(|s| {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            None
        } else {
            serde_json::from_str::<T>(trimmed).ok()
        }
    })
}

fn parse_json_or_default<T: DeserializeOwned + Default>(raw: Option<String>) -> T {
    parse_opt_json(raw).unwrap_or_default()
}

fn clean_opt_str(val: &Option<String>) -> Option<String> {
    val.as_ref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

fn pick_non_empty_opt(incoming: &Option<String>, existing: &Option<String>) -> Option<String> {
    clean_opt_str(incoming).or_else(|| clean_opt_str(existing))
}

fn opt_bool_to_sql(val: Option<bool>) -> Option<i64> {
    val.map(|b| if b { 1 } else { 0 })
}

fn sql_to_opt_bool(val: Option<i64>) -> Option<bool> {
    val.map(|v| v != 0)
}

fn non_empty_id(candidate: &str, prefix: &str) -> String {
    let trimmed = candidate.trim();
    if trimmed.is_empty() {
        format!("{}_{}", prefix, Uuid::new_v4())
    } else {
        trimmed.to_string()
    }
}

fn row_to_venue(row: &Row<'_>) -> rusqlite::Result<VenueRecord> {
    let venue_type_raw: String = row.get(3)?;
    let route_raw: String = row.get(19)?;
    let verif_raw: String = row.get(31)?;

    Ok(VenueRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        normalized_name: row.get(2)?,
        venue_type: VenueType::from_db_str(&venue_type_raw),
        issn: row.get(4)?,
        eissn: row.get(5)?,
        issn_l: row.get(6)?,
        openalex_source_id: row.get(7)?,
        crossref_issn: row.get(8)?,
        doaj_id: row.get(9)?,
        publisher: row.get(10)?,
        country_code: row.get(11)?,
        homepage_url: row.get(12)?,
        guidelines_url: row.get(13)?,
        submission_url: row.get(14)?,
        apc_policy_url: row.get(15)?,
        ethics_policy_url: row.get(16)?,
        rss_feed_url: row.get(17)?,
        bundled_template_id: row.get(18)?,
        publication_route: PublicationRoute::from_db_str(&route_raw),
        is_open_access: sql_to_opt_bool(row.get(20)?),
        is_free_to_read: sql_to_opt_bool(row.get(21)?),
        is_free_to_publish: sql_to_opt_bool(row.get(22)?),
        submission_fee: parse_opt_json(row.get(23)?),
        apc_fee: parse_opt_json(row.get(24)?),
        oa_fee: parse_opt_json(row.get(25)?),
        conference_fee: parse_opt_json(row.get(26)?),
        extra_charges: parse_json_or_default(row.get(27)?),
        waiver_policy: row.get(28)?,
        fee_source_url: row.get(29)?,
        fee_last_verified_at: row.get(30)?,
        verification_status: VerificationStatus::from_db_str(&verif_raw),
        scopus_status: row.get(32)?,
        wos_status: row.get(33)?,
        doaj_status: row.get(34)?,
        peer_review_policy: row.get(35)?,
        editorial_board_url: row.get(36)?,
        retraction_policy_url: row.get(37)?,
        verification_signals: parse_json_or_default(row.get(38)?),
        last_verified_at: row.get(39)?,
        sources_provenance: parse_json_or_default(row.get(40)?),
        topics: parse_json_or_default(row.get(41)?),
        metrics: parse_opt_json(row.get(42)?),
        is_followed: row.get::<_, i64>(43)? != 0,
        created_at: row.get(44)?,
        updated_at: row.get(45)?,
    })
}

fn row_to_analysis(row: &Row<'_>) -> rusqlite::Result<ManuscriptAnalysis> {
    Ok(ManuscriptAnalysis {
        id: row.get(0)?,
        paper_id: row.get(1)?,
        project_id: row.get(2)?,
        file_path: row.get(3)?,
        file_name: row.get(4)?,
        file_type: row.get(5)?,
        file_hash: row.get(6)?,
        extraction_method: row.get(7)?,
        requires_ocr: row.get::<_, i64>(8)? != 0,
        title: row.get(9)?,
        abstract_text: row.get(10)?,
        keywords: parse_json_or_default(row.get(11)?),
        research_domain: row.get(12)?,
        subdomains: parse_json_or_default(row.get(13)?),
        objectives: parse_json_or_default(row.get(14)?),
        methodology_summary: row.get(15)?,
        contributions: parse_json_or_default(row.get(16)?),
        findings_summary: row.get(17)?,
        sections: parse_json_or_default(row.get(18)?),
        references: parse_json_or_default(row.get(19)?),
        metrics: parse_opt_json(row.get(20)?),
        declarations_detected: parse_opt_json(row.get(21)?),
        ai_provider_used: row.get(22)?,
        warnings: parse_json_or_default(row.get(23)?),
        created_at: row.get(24)?,
        updated_at: row.get(25)?,
    })
}

fn row_to_guideline_version(row: &Row<'_>) -> rusqlite::Result<GuidelineVersion> {
    let verif_raw: String = row.get(10)?;
    let sev_raw: Option<String> = row.get(16)?;

    Ok(GuidelineVersion {
        id: row.get(0)?,
        venue_id: row.get(1)?,
        version_number: row.get(2)?,
        source_url: row.get(3)?,
        retrieval_method: row.get(4)?,
        content_hash: row.get(5)?,
        etag: row.get(6)?,
        last_modified: row.get(7)?,
        effective_date: row.get(8)?,
        retrieved_at: row.get(9)?,
        verification_status: VerificationStatus::from_db_str(&verif_raw),
        raw_text: row.get(11)?,
        parsed_rules: parse_json_or_default(row.get(12)?),
        diff_from_prev: parse_opt_json(row.get(13)?),
        change_summary: row.get(14)?,
        ai_explanation: row.get(15)?,
        change_severity: sev_raw.map(|s| ChangeSeverity::from_db_str(&s)),
        is_current: row.get::<_, i64>(17)? != 0,
    })
}

fn row_to_guideline_chunk(row: &Row<'_>) -> rusqlite::Result<GuidelineChunk> {
    Ok(GuidelineChunk {
        id: row.get(0)?,
        version_id: row.get(1)?,
        venue_id: row.get(2)?,
        chunk_index: row.get(3)?,
        rule_category: row.get(4)?,
        section_title: row.get(5)?,
        content_text: row.get(6)?,
        token_count: row.get(7)?,
        source_url: row.get(8)?,
        retrieved_at: row.get(9)?,
        embedding_json: row.get(10)?,
        created_at: row.get(11)?,
    })
}

fn row_to_monitor(row: &Row<'_>) -> rusqlite::Result<VenueMonitor> {
    let status_raw: String = row.get(5)?;
    let circuit_raw: String = row.get(7)?;
    Ok(VenueMonitor {
        id: row.get(0)?,
        venue_id: row.get(1)?,
        poll_interval_hours: row.get(2)?,
        last_checked_at: row.get(3)?,
        next_check_at: row.get(4)?,
        status: MonitorStatus::from_db_str(&status_raw),
        consecutive_errors: row.get(6)?,
        circuit_state: CircuitState::from_db_str(&circuit_raw),
        last_error: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

fn row_to_notification(row: &Row<'_>) -> rusqlite::Result<PublishNotification> {
    let sev_raw: String = row.get(5)?;
    Ok(PublishNotification {
        id: row.get(0)?,
        venue_id: row.get(1)?,
        monitor_id: row.get(2)?,
        guideline_version_id: row.get(3)?,
        notification_type: row.get(4)?,
        severity: NotificationSeverity::from_db_str(&sev_raw),
        title: row.get(6)?,
        message: row.get(7)?,
        diff: parse_opt_json(row.get(8)?),
        official_source_url: row.get(9)?,
        is_read: row.get::<_, i64>(10)? != 0,
        email_sent_at: row.get(11)?,
        created_at: row.get(12)?,
    })
}

fn row_to_compliance_report(row: &Row<'_>) -> rusqlite::Result<ComplianceReport> {
    let status_raw: String = row.get(4)?;
    Ok(ComplianceReport {
        id: row.get(0)?,
        analysis_id: row.get(1)?,
        venue_id: row.get(2)?,
        guideline_version_id: row.get(3)?,
        overall_status: ComplianceOverallStatus::from_db_str(&status_raw),
        score: row.get(5)?,
        checks: parse_json_or_default(row.get(6)?),
        ai_summary: row.get(7)?,
        created_at: row.get(8)?,
    })
}

fn merge_provenance(
    existing: &[VenueProvenanceEntry],
    incoming: &[VenueProvenanceEntry],
) -> Vec<VenueProvenanceEntry> {
    if incoming.is_empty() {
        return existing.to_vec();
    }
    let mut merged = incoming.to_vec();
    let seen: HashSet<String> = incoming
        .iter()
        .map(|p| p.source_name.to_ascii_lowercase())
        .collect();
    for item in existing {
        if !seen.contains(&item.source_name.to_ascii_lowercase()) {
            merged.push(item.clone());
        }
    }
    merged
}

fn merge_signals(
    existing: &[VerificationSignal],
    incoming: &[VerificationSignal],
) -> Vec<VerificationSignal> {
    if incoming.is_empty() {
        return existing.to_vec();
    }
    let mut merged = incoming.to_vec();
    let seen: HashSet<(String, String)> = incoming
        .iter()
        .map(|s| {
            (
                s.signal_key.to_ascii_lowercase(),
                s.source_name.to_ascii_lowercase(),
            )
        })
        .collect();
    for item in existing {
        let key = (
            item.signal_key.to_ascii_lowercase(),
            item.source_name.to_ascii_lowercase(),
        );
        if !seen.contains(&key) {
            merged.push(item.clone());
        }
    }
    merged
}

fn merge_topics(existing: &[VenueTopic], incoming: &[VenueTopic]) -> Vec<VenueTopic> {
    if incoming.is_empty() {
        return existing.to_vec();
    }
    let mut merged = incoming.to_vec();
    let seen: HashSet<String> = incoming
        .iter()
        .map(|t| t.name.trim().to_ascii_lowercase())
        .collect();
    for item in existing {
        if !seen.contains(&item.name.trim().to_ascii_lowercase()) {
            merged.push(item.clone());
        }
    }
    merged
}

fn effective_apc_usd(venue: &VenueRecord) -> Option<f64> {
    if venue.is_free_to_publish == Some(true) {
        return Some(0.0);
    }
    for fee in [&venue.apc_fee, &venue.oa_fee, &venue.submission_fee]
        .into_iter()
        .flatten()
    {
        if fee.is_free == Some(true) {
            return Some(0.0);
        }
        if let Some(usd) = fee.amount_usd_approx {
            return Some(usd);
        }
        if let Some(amt) = fee.amount {
            if fee
                .currency
                .as_deref()
                .map(|c| c.eq_ignore_ascii_case("USD"))
                .unwrap_or(false)
            {
                return Some(amt);
            }
        }
    }
    None
}

fn build_fts_query(raw_query: &str) -> Option<String> {
    const STOPWORDS: &[&str] = &[
        "a", "an", "the", "in", "on", "at", "to", "for", "of", "with", "by", "from", "is", "are",
        "was", "were", "be", "been", "being", "have", "has", "had", "do", "does", "did", "what",
        "which", "who", "whom", "this", "that", "these", "those", "it", "its", "they", "them",
        "their", "and", "or", "but", "if", "so", "as", "than", "too", "very", "can", "will",
        "just",
    ];

    let sanitized: String = raw_query
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' {
                c
            } else {
                ' '
            }
        })
        .collect();

    let all_tokens: Vec<&str> = sanitized
        .split_whitespace()
        .filter(|w| w.len() > 1 || w.chars().all(|c| c.is_numeric()))
        .collect();

    if all_tokens.is_empty() {
        return None;
    }

    let filtered: Vec<&str> = all_tokens
        .iter()
        .copied()
        .filter(|w| !STOPWORDS.contains(&w.to_ascii_lowercase().as_str()))
        .collect();

    let chosen = if filtered.is_empty() {
        all_tokens
    } else {
        filtered
    };

    // Quote each token so FTS5 reserved keywords (AND, OR, NOT, NEAR) are treated as literals.
    let quoted: Vec<String> = chosen.into_iter().map(|t| format!("\"{}\"", t)).collect();
    Some(quoted.join(" OR "))
}

impl PublishGuideRepository {
    // -------------------------------------------------------------------------
    // Venues Catalog
    // -------------------------------------------------------------------------

    /// Finds a venue by primary ID.
    pub fn get_venue_by_id(conn: &Connection, id: &str) -> Result<Option<VenueRecord>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_venues WHERE id = ?1",
            VENUE_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params![id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_venue(row)?))
        } else {
            Ok(None)
        }
    }

    /// Finds a venue matching any of its ISSN, eISSN, or ISSN-L identifiers.
    pub fn find_venue_by_issn(
        conn: &Connection,
        issn: &str,
    ) -> Result<Option<VenueRecord>, AppError> {
        let trimmed = issn.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }
        let sql = format!(
            "SELECT {} FROM publish_venues
             WHERE issn = ?1 OR eissn = ?1 OR issn_l = ?1 OR crossref_issn = ?1
             LIMIT 1",
            VENUE_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params![trimmed])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_venue(row)?))
        } else {
            Ok(None)
        }
    }

    fn find_venue_by_column(
        conn: &Connection,
        column: &str,
        value: &str,
    ) -> Result<Option<VenueRecord>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_venues WHERE {} = ?1 LIMIT 1",
            VENUE_SELECT_COLS, column
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params![value])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_venue(row)?))
        } else {
            Ok(None)
        }
    }

    fn find_existing_venue(
        conn: &Connection,
        incoming: &VenueRecord,
        norm_name: &str,
    ) -> Result<Option<VenueRecord>, AppError> {
        if !incoming.id.trim().is_empty() {
            if let Some(found) = Self::get_venue_by_id(conn, incoming.id.trim())? {
                return Ok(Some(found));
            }
        }

        if let Some(oa_id) = clean_opt_str(&incoming.openalex_source_id) {
            if let Some(found) = Self::find_venue_by_column(conn, "openalex_source_id", &oa_id)? {
                return Ok(Some(found));
            }
        }

        if let Some(doaj_id) = clean_opt_str(&incoming.doaj_id) {
            if let Some(found) = Self::find_venue_by_column(conn, "doaj_id", &doaj_id)? {
                return Ok(Some(found));
            }
        }

        for issn_candidate in [
            clean_opt_str(&incoming.issn),
            clean_opt_str(&incoming.eissn),
            clean_opt_str(&incoming.issn_l),
            clean_opt_str(&incoming.crossref_issn),
        ]
        .into_iter()
        .flatten()
        {
            if let Some(found) = Self::find_venue_by_issn(conn, &issn_candidate)? {
                return Ok(Some(found));
            }
        }

        if !norm_name.is_empty() {
            if let Some(found) = Self::find_venue_by_column(conn, "normalized_name", norm_name)? {
                return Ok(Some(found));
            }
        }

        Ok(None)
    }

    /// Inserts or updates a venue record, deduplicating on ID, OpenAlex ID, DOAJ ID,
    /// ISSN variants, or normalized name while preserving non-empty existing fields.
    pub fn upsert_venue(conn: &Connection, venue: &VenueRecord) -> Result<VenueRecord, AppError> {
        let now = Utc::now().to_rfc3339();
        let norm_name = if venue.normalized_name.trim().is_empty() {
            normalize_venue_name(&venue.name)
        } else {
            normalize_venue_name(&venue.normalized_name)
        };

        let merged = if let Some(existing) = Self::find_existing_venue(conn, venue, &norm_name)? {
            let resolved_name = if venue.name.trim().is_empty() {
                existing.name.clone()
            } else {
                venue.name.trim().to_string()
            };
            let resolved_norm = if norm_name.is_empty() {
                existing.normalized_name.clone()
            } else {
                norm_name
            };
            let resolved_type = if venue.venue_type == VenueType::Unknown
                && existing.venue_type != VenueType::Unknown
            {
                existing.venue_type
            } else {
                venue.venue_type
            };
            let resolved_route = if venue.publication_route == PublicationRoute::Unknown
                && existing.publication_route != PublicationRoute::Unknown
            {
                existing.publication_route
            } else {
                venue.publication_route
            };
            let resolved_verif = if venue.verification_status == VerificationStatus::Unverified
                && existing.verification_status != VerificationStatus::Unverified
            {
                existing.verification_status
            } else {
                venue.verification_status
            };

            VenueRecord {
                id: existing.id.clone(),
                name: resolved_name,
                normalized_name: resolved_norm,
                venue_type: resolved_type,
                issn: pick_non_empty_opt(&venue.issn, &existing.issn),
                eissn: pick_non_empty_opt(&venue.eissn, &existing.eissn),
                issn_l: pick_non_empty_opt(&venue.issn_l, &existing.issn_l),
                openalex_source_id: pick_non_empty_opt(
                    &venue.openalex_source_id,
                    &existing.openalex_source_id,
                ),
                crossref_issn: pick_non_empty_opt(&venue.crossref_issn, &existing.crossref_issn),
                doaj_id: pick_non_empty_opt(&venue.doaj_id, &existing.doaj_id),
                publisher: pick_non_empty_opt(&venue.publisher, &existing.publisher),
                country_code: pick_non_empty_opt(&venue.country_code, &existing.country_code),
                homepage_url: pick_non_empty_opt(&venue.homepage_url, &existing.homepage_url),
                guidelines_url: pick_non_empty_opt(&venue.guidelines_url, &existing.guidelines_url),
                submission_url: pick_non_empty_opt(&venue.submission_url, &existing.submission_url),
                apc_policy_url: pick_non_empty_opt(&venue.apc_policy_url, &existing.apc_policy_url),
                ethics_policy_url: pick_non_empty_opt(
                    &venue.ethics_policy_url,
                    &existing.ethics_policy_url,
                ),
                rss_feed_url: pick_non_empty_opt(&venue.rss_feed_url, &existing.rss_feed_url),
                bundled_template_id: pick_non_empty_opt(
                    &venue.bundled_template_id,
                    &existing.bundled_template_id,
                ),
                publication_route: resolved_route,
                is_open_access: venue.is_open_access.or(existing.is_open_access),
                is_free_to_read: venue.is_free_to_read.or(existing.is_free_to_read),
                is_free_to_publish: venue.is_free_to_publish.or(existing.is_free_to_publish),
                submission_fee: venue
                    .submission_fee
                    .clone()
                    .or_else(|| existing.submission_fee.clone()),
                apc_fee: venue.apc_fee.clone().or_else(|| existing.apc_fee.clone()),
                oa_fee: venue.oa_fee.clone().or_else(|| existing.oa_fee.clone()),
                conference_fee: venue
                    .conference_fee
                    .clone()
                    .or_else(|| existing.conference_fee.clone()),
                extra_charges: if venue.extra_charges.is_empty() {
                    existing.extra_charges.clone()
                } else {
                    venue.extra_charges.clone()
                },
                waiver_policy: pick_non_empty_opt(&venue.waiver_policy, &existing.waiver_policy),
                fee_source_url: pick_non_empty_opt(&venue.fee_source_url, &existing.fee_source_url),
                fee_last_verified_at: pick_non_empty_opt(
                    &venue.fee_last_verified_at,
                    &existing.fee_last_verified_at,
                ),
                verification_status: resolved_verif,
                scopus_status: pick_non_empty_opt(&venue.scopus_status, &existing.scopus_status),
                wos_status: pick_non_empty_opt(&venue.wos_status, &existing.wos_status),
                doaj_status: pick_non_empty_opt(&venue.doaj_status, &existing.doaj_status),
                peer_review_policy: pick_non_empty_opt(
                    &venue.peer_review_policy,
                    &existing.peer_review_policy,
                ),
                editorial_board_url: pick_non_empty_opt(
                    &venue.editorial_board_url,
                    &existing.editorial_board_url,
                ),
                retraction_policy_url: pick_non_empty_opt(
                    &venue.retraction_policy_url,
                    &existing.retraction_policy_url,
                ),
                verification_signals: merge_signals(
                    &existing.verification_signals,
                    &venue.verification_signals,
                ),
                last_verified_at: pick_non_empty_opt(
                    &venue.last_verified_at,
                    &existing.last_verified_at,
                ),
                sources_provenance: merge_provenance(
                    &existing.sources_provenance,
                    &venue.sources_provenance,
                ),
                topics: merge_topics(&existing.topics, &venue.topics),
                metrics: venue.metrics.clone().or_else(|| existing.metrics.clone()),
                is_followed: existing.is_followed || venue.is_followed,
                created_at: existing.created_at,
                updated_at: now.clone(),
            }
        } else {
            let mut created = venue.clone();
            created.id = non_empty_id(&venue.id, "ven");
            created.name = venue.name.trim().to_string();
            created.normalized_name = if norm_name.is_empty() {
                normalize_venue_name(&created.name)
            } else {
                norm_name
            };
            created.issn = clean_opt_str(&venue.issn);
            created.eissn = clean_opt_str(&venue.eissn);
            created.issn_l = clean_opt_str(&venue.issn_l);
            created.openalex_source_id = clean_opt_str(&venue.openalex_source_id);
            created.crossref_issn = clean_opt_str(&venue.crossref_issn);
            created.doaj_id = clean_opt_str(&venue.doaj_id);
            created.publisher = clean_opt_str(&venue.publisher);
            created.country_code = clean_opt_str(&venue.country_code);
            created.homepage_url = clean_opt_str(&venue.homepage_url);
            created.guidelines_url = clean_opt_str(&venue.guidelines_url);
            created.submission_url = clean_opt_str(&venue.submission_url);
            created.apc_policy_url = clean_opt_str(&venue.apc_policy_url);
            created.ethics_policy_url = clean_opt_str(&venue.ethics_policy_url);
            created.rss_feed_url = clean_opt_str(&venue.rss_feed_url);
            created.bundled_template_id = clean_opt_str(&venue.bundled_template_id);
            created.waiver_policy = clean_opt_str(&venue.waiver_policy);
            created.fee_source_url = clean_opt_str(&venue.fee_source_url);
            created.fee_last_verified_at = clean_opt_str(&venue.fee_last_verified_at);
            created.scopus_status = clean_opt_str(&venue.scopus_status);
            created.wos_status = clean_opt_str(&venue.wos_status);
            created.doaj_status = clean_opt_str(&venue.doaj_status);
            created.peer_review_policy = clean_opt_str(&venue.peer_review_policy);
            created.editorial_board_url = clean_opt_str(&venue.editorial_board_url);
            created.retraction_policy_url = clean_opt_str(&venue.retraction_policy_url);
            created.last_verified_at = clean_opt_str(&venue.last_verified_at);
            if created.created_at.trim().is_empty() {
                created.created_at = now.clone();
            }
            created.updated_at = now;
            created
        };

        let sub_fee_json = to_opt_json_string(&merged.submission_fee)?;
        let apc_fee_json = to_opt_json_string(&merged.apc_fee)?;
        let oa_fee_json = to_opt_json_string(&merged.oa_fee)?;
        let conf_fee_json = to_opt_json_string(&merged.conference_fee)?;
        let extra_json = to_json_string(&merged.extra_charges)?;
        let signals_json = to_json_string(&merged.verification_signals)?;
        let prov_json = to_json_string(&merged.sources_provenance)?;
        let topics_json = to_json_string(&merged.topics)?;
        let metrics_json = to_opt_json_string(&merged.metrics)?;

        conn.execute(
            "INSERT INTO publish_venues (
                id, name, normalized_name, venue_type, issn, eissn, issn_l,
                openalex_source_id, crossref_issn, doaj_id, publisher, country_code,
                homepage_url, guidelines_url, submission_url, apc_policy_url,
                ethics_policy_url, rss_feed_url, bundled_template_id, publication_route,
                is_open_access, is_free_to_read, is_free_to_publish,
                submission_fee_json, apc_fee_json, oa_fee_json, conference_fee_json,
                extra_charges_json, waiver_policy, fee_source_url, fee_last_verified_at,
                verification_status, scopus_status, wos_status, doaj_status,
                peer_review_policy, editorial_board_url, retraction_policy_url,
                verification_signals_json, last_verified_at, sources_provenance_json,
                topics_json, metrics_json, is_followed, created_at, updated_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10, ?11, ?12,
                ?13, ?14, ?15, ?16,
                ?17, ?18, ?19, ?20,
                ?21, ?22, ?23,
                ?24, ?25, ?26, ?27,
                ?28, ?29, ?30, ?31,
                ?32, ?33, ?34, ?35,
                ?36, ?37, ?38,
                ?39, ?40, ?41,
                ?42, ?43, ?44, ?45, ?46
            )
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                normalized_name = excluded.normalized_name,
                venue_type = excluded.venue_type,
                issn = excluded.issn,
                eissn = excluded.eissn,
                issn_l = excluded.issn_l,
                openalex_source_id = excluded.openalex_source_id,
                crossref_issn = excluded.crossref_issn,
                doaj_id = excluded.doaj_id,
                publisher = excluded.publisher,
                country_code = excluded.country_code,
                homepage_url = excluded.homepage_url,
                guidelines_url = excluded.guidelines_url,
                submission_url = excluded.submission_url,
                apc_policy_url = excluded.apc_policy_url,
                ethics_policy_url = excluded.ethics_policy_url,
                rss_feed_url = excluded.rss_feed_url,
                bundled_template_id = excluded.bundled_template_id,
                publication_route = excluded.publication_route,
                is_open_access = excluded.is_open_access,
                is_free_to_read = excluded.is_free_to_read,
                is_free_to_publish = excluded.is_free_to_publish,
                submission_fee_json = excluded.submission_fee_json,
                apc_fee_json = excluded.apc_fee_json,
                oa_fee_json = excluded.oa_fee_json,
                conference_fee_json = excluded.conference_fee_json,
                extra_charges_json = excluded.extra_charges_json,
                waiver_policy = excluded.waiver_policy,
                fee_source_url = excluded.fee_source_url,
                fee_last_verified_at = excluded.fee_last_verified_at,
                verification_status = excluded.verification_status,
                scopus_status = excluded.scopus_status,
                wos_status = excluded.wos_status,
                doaj_status = excluded.doaj_status,
                peer_review_policy = excluded.peer_review_policy,
                editorial_board_url = excluded.editorial_board_url,
                retraction_policy_url = excluded.retraction_policy_url,
                verification_signals_json = excluded.verification_signals_json,
                last_verified_at = excluded.last_verified_at,
                sources_provenance_json = excluded.sources_provenance_json,
                topics_json = excluded.topics_json,
                metrics_json = excluded.metrics_json,
                is_followed = excluded.is_followed,
                updated_at = excluded.updated_at",
            params![
                merged.id,
                merged.name,
                merged.normalized_name,
                merged.venue_type.as_str(),
                merged.issn,
                merged.eissn,
                merged.issn_l,
                merged.openalex_source_id,
                merged.crossref_issn,
                merged.doaj_id,
                merged.publisher,
                merged.country_code,
                merged.homepage_url,
                merged.guidelines_url,
                merged.submission_url,
                merged.apc_policy_url,
                merged.ethics_policy_url,
                merged.rss_feed_url,
                merged.bundled_template_id,
                merged.publication_route.as_str(),
                opt_bool_to_sql(merged.is_open_access),
                opt_bool_to_sql(merged.is_free_to_read),
                opt_bool_to_sql(merged.is_free_to_publish),
                sub_fee_json,
                apc_fee_json,
                oa_fee_json,
                conf_fee_json,
                extra_json,
                merged.waiver_policy,
                merged.fee_source_url,
                merged.fee_last_verified_at,
                merged.verification_status.as_str(),
                merged.scopus_status,
                merged.wos_status,
                merged.doaj_status,
                merged.peer_review_policy,
                merged.editorial_board_url,
                merged.retraction_policy_url,
                signals_json,
                merged.last_verified_at,
                prov_json,
                topics_json,
                metrics_json,
                if merged.is_followed { 1 } else { 0 },
                merged.created_at,
                merged.updated_at,
            ],
        )?;

        Ok(merged)
    }

    /// Searches persisted venues matching the provided filters.
    pub fn search_venues(
        conn: &Connection,
        filters: &PublicationSearchFilters,
    ) -> Result<Vec<VenueRecord>, AppError> {
        let mut clauses: Vec<String> = Vec::new();
        let mut bind_vals: Vec<SqlValue> = Vec::new();

        if let Some(q) = clean_opt_str(&filters.query) {
            let like = format!("%{}%", q.to_ascii_lowercase());
            let norm_like = format!("%{}%", normalize_venue_name(&q));
            let idx = bind_vals.len() + 1;
            let idx_norm = idx + 1;
            clauses.push(format!(
                "(LOWER(name) LIKE ?{0} OR normalized_name LIKE ?{1} OR LOWER(COALESCE(publisher, '')) LIKE ?{0} OR LOWER(COALESCE(issn, '')) LIKE ?{0} OR LOWER(COALESCE(eissn, '')) LIKE ?{0} OR LOWER(topics_json) LIKE ?{0})",
                idx, idx_norm
            ));
            bind_vals.push(SqlValue::Text(like));
            bind_vals.push(SqlValue::Text(norm_like));
        }

        if let Some(vt) = filters.venue_type {
            let idx = bind_vals.len() + 1;
            clauses.push(format!("venue_type = ?{}", idx));
            bind_vals.push(SqlValue::Text(vt.as_str().to_string()));
        }

        if let Some(route) = filters.publication_route {
            let idx = bind_vals.len() + 1;
            clauses.push(format!("publication_route = ?{}", idx));
            bind_vals.push(SqlValue::Text(route.as_str().to_string()));
        }

        if filters.free_to_publish_only == Some(true) {
            clauses.push("is_free_to_publish = 1".to_string());
        }
        if filters.free_to_read_only == Some(true) {
            clauses.push("is_free_to_read = 1".to_string());
        }
        if filters.open_access_only == Some(true) {
            clauses.push("is_open_access = 1".to_string());
        }
        if filters.verified_only == Some(true) {
            clauses.push("verification_status = 'verified'".to_string());
        }
        if filters.scopus_verified_only == Some(true) {
            clauses.push(
                "LOWER(COALESCE(scopus_status, '')) IN ('verified', 'active', 'newly_accepted')"
                    .to_string(),
            );
        }
        if filters.followed_only == Some(true) {
            clauses.push("is_followed = 1".to_string());
        }
        if let Some(has_tmpl) = filters.has_bundled_template {
            if has_tmpl {
                clauses.push(
                    "bundled_template_id IS NOT NULL AND trim(bundled_template_id) != ''"
                        .to_string(),
                );
            } else {
                clauses.push(
                    "(bundled_template_id IS NULL OR trim(bundled_template_id) = '')".to_string(),
                );
            }
        }
        if let Some(cc) = clean_opt_str(&filters.country_code) {
            let idx = bind_vals.len() + 1;
            clauses.push(format!(
                "UPPER(COALESCE(country_code, '')) = UPPER(?{})",
                idx
            ));
            bind_vals.push(SqlValue::Text(cc));
        }

        let where_sql = if clauses.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", clauses.join(" AND "))
        };

        let limit = filters.limit.unwrap_or(50).clamp(1, 250);
        let offset = filters.offset.unwrap_or(0);

        let sql = if filters.max_apc_usd.is_some() {
            format!(
                "SELECT {} FROM publish_venues {} ORDER BY is_followed DESC, updated_at DESC, name ASC",
                VENUE_SELECT_COLS, where_sql
            )
        } else {
            let lim_idx = bind_vals.len() + 1;
            let off_idx = bind_vals.len() + 2;
            bind_vals.push(SqlValue::Integer(limit as i64));
            bind_vals.push(SqlValue::Integer(offset as i64));
            format!(
                "SELECT {} FROM publish_venues {} ORDER BY is_followed DESC, updated_at DESC, name ASC LIMIT ?{} OFFSET ?{}",
                VENUE_SELECT_COLS, where_sql, lim_idx, off_idx
            )
        };

        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(bind_vals), row_to_venue)?;
        let mut results = Vec::new();
        for r in rows {
            results.push(r?);
        }

        if let Some(max_usd) = filters.max_apc_usd {
            results.retain(|v| {
                effective_apc_usd(v)
                    .map(|cost| cost <= max_usd)
                    .unwrap_or(false)
            });
            let sliced: Vec<VenueRecord> = results.into_iter().skip(offset).take(limit).collect();
            return Ok(sliced);
        }

        Ok(results)
    }

    /// Lists all followed venues ordered by update recency and name.
    pub fn list_followed_venues(conn: &Connection) -> Result<Vec<VenueRecord>, AppError> {
        Self::search_venues(
            conn,
            &PublicationSearchFilters {
                followed_only: Some(true),
                limit: Some(250),
                ..Default::default()
            },
        )
    }

    /// Updates a venue's followed status explicitly.
    pub fn set_venue_followed(
        conn: &Connection,
        venue_id: &str,
        is_followed: bool,
    ) -> Result<bool, AppError> {
        let affected = conn.execute(
            "UPDATE publish_venues SET is_followed = ?1, updated_at = ?2 WHERE id = ?3",
            params![
                if is_followed { 1 } else { 0 },
                Utc::now().to_rfc3339(),
                venue_id
            ],
        )?;
        Ok(affected > 0)
    }

    /// Updates a venue's verification assessment, signals, and indexing statuses.
    #[allow(clippy::too_many_arguments)]
    pub fn update_venue_verification(
        conn: &Connection,
        venue_id: &str,
        status: VerificationStatus,
        signals: &[VerificationSignal],
        scopus_status: Option<&str>,
        wos_status: Option<&str>,
        doaj_status: Option<&str>,
        last_verified_at: &str,
    ) -> Result<bool, AppError> {
        let signals_json = to_json_string(&signals)?;
        let now = Utc::now().to_rfc3339();
        let affected = conn.execute(
            "UPDATE publish_venues SET
                verification_status = ?1,
                verification_signals_json = ?2,
                scopus_status = COALESCE(?3, scopus_status),
                wos_status = COALESCE(?4, wos_status),
                doaj_status = COALESCE(?5, doaj_status),
                last_verified_at = ?6,
                updated_at = ?7
             WHERE id = ?8",
            params![
                status.as_str(),
                signals_json,
                scopus_status,
                wos_status,
                doaj_status,
                last_verified_at,
                now,
                venue_id,
            ],
        )?;
        Ok(affected > 0)
    }

    /// Deletes a venue by ID (cascading guidelines, chunks, monitors, and compliance reports).
    pub fn delete_venue(conn: &Connection, venue_id: &str) -> Result<bool, AppError> {
        let affected = conn.execute(
            "DELETE FROM publish_venues WHERE id = ?1",
            params![venue_id],
        )?;
        Ok(affected > 0)
    }

    // -------------------------------------------------------------------------
    // Manuscript Analyses
    // -------------------------------------------------------------------------

    /// Inserts or updates a manuscript analysis record.
    pub fn save_manuscript_analysis(
        conn: &Connection,
        analysis: &ManuscriptAnalysis,
    ) -> Result<ManuscriptAnalysis, AppError> {
        let now = Utc::now().to_rfc3339();
        let mut saved = analysis.clone();
        saved.id = non_empty_id(&analysis.id, "man");
        if saved.created_at.trim().is_empty() {
            saved.created_at = now.clone();
        }
        saved.updated_at = now;

        let keywords_json = to_json_string(&saved.keywords)?;
        let subdomains_json = to_json_string(&saved.subdomains)?;
        let objectives_json = to_json_string(&saved.objectives)?;
        let contributions_json = to_json_string(&saved.contributions)?;
        let sections_json = to_json_string(&saved.sections)?;
        let references_json = to_json_string(&saved.references)?;
        let metrics_json = to_opt_json_string(&saved.metrics)?;
        let decl_json = to_opt_json_string(&saved.declarations_detected)?;
        let warnings_json = to_json_string(&saved.warnings)?;

        conn.execute(
            "INSERT INTO publish_manuscript_analyses (
                id, paper_id, project_id, file_path, file_name, file_type, file_hash,
                extraction_method, requires_ocr, title, abstract_text, keywords_json,
                research_domain, subdomains_json, objectives_json, methodology_summary,
                contributions_json, findings_summary, sections_json, references_json,
                metrics_json, declarations_detected_json, ai_provider_used, warnings_json,
                created_at, updated_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10, ?11, ?12,
                ?13, ?14, ?15, ?16,
                ?17, ?18, ?19, ?20,
                ?21, ?22, ?23, ?24,
                ?25, ?26
            )
            ON CONFLICT(id) DO UPDATE SET
                paper_id = excluded.paper_id,
                project_id = excluded.project_id,
                file_path = excluded.file_path,
                file_name = excluded.file_name,
                file_type = excluded.file_type,
                file_hash = excluded.file_hash,
                extraction_method = excluded.extraction_method,
                requires_ocr = excluded.requires_ocr,
                title = excluded.title,
                abstract_text = excluded.abstract_text,
                keywords_json = excluded.keywords_json,
                research_domain = excluded.research_domain,
                subdomains_json = excluded.subdomains_json,
                objectives_json = excluded.objectives_json,
                methodology_summary = excluded.methodology_summary,
                contributions_json = excluded.contributions_json,
                findings_summary = excluded.findings_summary,
                sections_json = excluded.sections_json,
                references_json = excluded.references_json,
                metrics_json = excluded.metrics_json,
                declarations_detected_json = excluded.declarations_detected_json,
                ai_provider_used = excluded.ai_provider_used,
                warnings_json = excluded.warnings_json,
                updated_at = excluded.updated_at",
            params![
                saved.id,
                saved.paper_id,
                saved.project_id,
                saved.file_path,
                saved.file_name,
                saved.file_type,
                saved.file_hash,
                saved.extraction_method,
                if saved.requires_ocr { 1 } else { 0 },
                saved.title,
                saved.abstract_text,
                keywords_json,
                saved.research_domain,
                subdomains_json,
                objectives_json,
                saved.methodology_summary,
                contributions_json,
                saved.findings_summary,
                sections_json,
                references_json,
                metrics_json,
                decl_json,
                saved.ai_provider_used,
                warnings_json,
                saved.created_at,
                saved.updated_at,
            ],
        )?;

        Ok(saved)
    }

    /// Retrieves a manuscript analysis by ID.
    pub fn get_manuscript_analysis(
        conn: &Connection,
        id: &str,
    ) -> Result<Option<ManuscriptAnalysis>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_manuscript_analyses WHERE id = ?1",
            ANALYSIS_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params![id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_analysis(row)?))
        } else {
            Ok(None)
        }
    }

    /// Finds the most recent manuscript analysis matching a SHA-256 file hash.
    pub fn find_manuscript_analysis_by_hash(
        conn: &Connection,
        file_hash: &str,
    ) -> Result<Option<ManuscriptAnalysis>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_manuscript_analyses WHERE file_hash = ?1 ORDER BY updated_at DESC LIMIT 1",
            ANALYSIS_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params![file_hash])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_analysis(row)?))
        } else {
            Ok(None)
        }
    }

    /// Lists manuscript analyses ordered by update recency.
    pub fn list_manuscript_analyses(
        conn: &Connection,
        limit: usize,
    ) -> Result<Vec<ManuscriptAnalysis>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_manuscript_analyses ORDER BY updated_at DESC LIMIT ?1",
            ANALYSIS_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![limit.clamp(1, 200) as i64], row_to_analysis)?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    /// Deletes a manuscript analysis by ID.
    pub fn delete_manuscript_analysis(conn: &Connection, id: &str) -> Result<bool, AppError> {
        let affected = conn.execute(
            "DELETE FROM publish_manuscript_analyses WHERE id = ?1",
            params![id],
        )?;
        Ok(affected > 0)
    }

    // -------------------------------------------------------------------------
    // Guideline Versions & Chunks (with FTS5 via chunk_id join)
    // -------------------------------------------------------------------------

    /// Atomically saves a guideline version and its chunks. When `version.is_current`
    /// is true, previous current versions for that venue are rotated to `is_current = 0`.
    /// Passing `version_number <= 0` automatically assigns `MAX(version_number) + 1`.
    pub fn save_guideline_version_and_chunks(
        conn: &mut Connection,
        version: &GuidelineVersion,
        chunks: &[GuidelineChunk],
    ) -> Result<GuidelineVersion, AppError> {
        let tx = conn.transaction()?;
        let now = Utc::now().to_rfc3339();

        let next_ver = if version.version_number > 0 {
            version.version_number
        } else {
            let max_ver: i64 = tx.query_row(
                "SELECT COALESCE(MAX(version_number), 0) FROM publish_guideline_versions WHERE venue_id = ?1",
                params![version.venue_id],
                |row| row.get(0),
            )?;
            max_ver + 1
        };

        let mut saved = version.clone();
        saved.id = non_empty_id(&version.id, "gv");
        saved.version_number = next_ver;
        if saved.retrieved_at.trim().is_empty() {
            saved.retrieved_at = now.clone();
        }

        if saved.is_current {
            tx.execute(
                "UPDATE publish_guideline_versions SET is_current = 0 WHERE venue_id = ?1 AND is_current = 1",
                params![saved.venue_id],
            )?;
        }

        let rules_json = to_json_string(&saved.parsed_rules)?;
        let diff_json = to_opt_json_string(&saved.diff_from_prev)?;
        let sev_str = saved.change_severity.map(|s| s.as_str().to_string());

        tx.execute(
            "INSERT INTO publish_guideline_versions (
                id, venue_id, version_number, source_url, retrieval_method, content_hash,
                etag, last_modified, effective_date, retrieved_at, verification_status,
                raw_text, parsed_rules_json, diff_from_prev_json, change_summary,
                ai_explanation, change_severity, is_current
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6,
                ?7, ?8, ?9, ?10, ?11,
                ?12, ?13, ?14, ?15,
                ?16, ?17, ?18
            )",
            params![
                saved.id,
                saved.venue_id,
                saved.version_number,
                saved.source_url,
                saved.retrieval_method,
                saved.content_hash,
                saved.etag,
                saved.last_modified,
                saved.effective_date,
                saved.retrieved_at,
                saved.verification_status.as_str(),
                saved.raw_text,
                rules_json,
                diff_json,
                saved.change_summary,
                saved.ai_explanation,
                sev_str,
                if saved.is_current { 1 } else { 0 },
            ],
        )?;

        for (idx, chunk) in chunks.iter().enumerate() {
            let chunk_id = non_empty_id(&chunk.id, "gc");
            let chunk_index = if chunk.chunk_index >= 0 {
                chunk.chunk_index
            } else {
                idx as i64
            };
            let source_url = if chunk.source_url.trim().is_empty() {
                saved.source_url.as_str()
            } else {
                chunk.source_url.as_str()
            };
            let retrieved_at = if chunk.retrieved_at.trim().is_empty() {
                saved.retrieved_at.as_str()
            } else {
                chunk.retrieved_at.as_str()
            };
            let created_at = if chunk.created_at.trim().is_empty() {
                now.as_str()
            } else {
                chunk.created_at.as_str()
            };

            tx.execute(
                "INSERT INTO publish_guideline_chunks (
                    id, version_id, venue_id, chunk_index, rule_category,
                    section_title, content_text, token_count, source_url,
                    retrieved_at, embedding_json, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    chunk_id,
                    saved.id,
                    saved.venue_id,
                    chunk_index,
                    chunk.rule_category,
                    chunk.section_title,
                    chunk.content_text,
                    chunk.token_count,
                    source_url,
                    retrieved_at,
                    chunk.embedding_json,
                    created_at,
                ],
            )?;
        }

        tx.commit()?;
        Ok(saved)
    }

    /// Retrieves the active (`is_current = 1`) guideline version for a venue.
    pub fn get_current_guideline_version(
        conn: &Connection,
        venue_id: &str,
    ) -> Result<Option<GuidelineVersion>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_guideline_versions
             WHERE venue_id = ?1 AND is_current = 1
             ORDER BY version_number DESC LIMIT 1",
            GUIDELINE_VERSION_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params![venue_id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_guideline_version(row)?))
        } else {
            Ok(None)
        }
    }

    /// Retrieves a specific guideline version by ID.
    pub fn get_guideline_version(
        conn: &Connection,
        version_id: &str,
    ) -> Result<Option<GuidelineVersion>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_guideline_versions WHERE id = ?1",
            GUIDELINE_VERSION_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params![version_id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_guideline_version(row)?))
        } else {
            Ok(None)
        }
    }

    /// Lists all guideline versions for a venue ordered newest-first.
    pub fn list_guideline_versions(
        conn: &Connection,
        venue_id: &str,
    ) -> Result<Vec<GuidelineVersion>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_guideline_versions
             WHERE venue_id = ?1
             ORDER BY version_number DESC",
            GUIDELINE_VERSION_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![venue_id], row_to_guideline_version)?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    /// Updates the AI explanation text for an existing guideline version.
    pub fn update_guideline_ai_explanation(
        conn: &Connection,
        version_id: &str,
        explanation: &str,
    ) -> Result<bool, AppError> {
        let affected = conn.execute(
            "UPDATE publish_guideline_versions SET ai_explanation = ?1 WHERE id = ?2",
            params![explanation, version_id],
        )?;
        Ok(affected > 0)
    }

    /// Lists all chunks belonging to a guideline version ordered by `chunk_index`.
    pub fn list_chunks_for_version(
        conn: &Connection,
        version_id: &str,
    ) -> Result<Vec<GuidelineChunk>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, version_id, venue_id, chunk_index, rule_category,
                    section_title, content_text, token_count, source_url,
                    retrieved_at, embedding_json, created_at
             FROM publish_guideline_chunks
             WHERE version_id = ?1
             ORDER BY chunk_index ASC",
        )?;
        let rows = stmt.query_map(params![version_id], row_to_guideline_chunk)?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    /// Updates a chunk's section title or content text (triggering FTS5 re-indexing).
    pub fn update_guideline_chunk_content(
        conn: &Connection,
        chunk_id: &str,
        section_title: Option<&str>,
        content_text: &str,
    ) -> Result<bool, AppError> {
        let affected = conn.execute(
            "UPDATE publish_guideline_chunks
             SET section_title = ?1, content_text = ?2
             WHERE id = ?3",
            params![section_title, content_text, chunk_id],
        )?;
        Ok(affected > 0)
    }

    /// Deletes a guideline version and cascades to chunks + FTS5 index via delete trigger.
    pub fn delete_guideline_version(conn: &Connection, version_id: &str) -> Result<bool, AppError> {
        let affected = conn.execute(
            "DELETE FROM publish_guideline_versions WHERE id = ?1",
            params![version_id],
        )?;
        Ok(affected > 0)
    }

    /// Searches guideline chunks via FTS5 BM25 joined strictly on `c.id = fts.chunk_id`.
    pub fn search_guideline_chunks(
        conn: &Connection,
        query: &str,
        venue_id: Option<&str>,
        version_id: Option<&str>,
        current_only: bool,
        limit: usize,
    ) -> Result<Vec<GuidelineChunkSearchHit>, AppError> {
        let Some(fts_query) = build_fts_query(query) else {
            return Ok(Vec::new());
        };

        let mut filters_sql = vec!["publish_guideline_chunks_fts MATCH ?1".to_string()];
        let mut bind_vals: Vec<SqlValue> = vec![SqlValue::Text(fts_query)];

        if let Some(vid) = venue_id.map(str::trim).filter(|s| !s.is_empty()) {
            let idx = bind_vals.len() + 1;
            filters_sql.push(format!("c.venue_id = ?{}", idx));
            bind_vals.push(SqlValue::Text(vid.to_string()));
        }
        if let Some(ver_id) = version_id.map(str::trim).filter(|s| !s.is_empty()) {
            let idx = bind_vals.len() + 1;
            filters_sql.push(format!("c.version_id = ?{}", idx));
            bind_vals.push(SqlValue::Text(ver_id.to_string()));
        } else if current_only {
            filters_sql.push("gv.is_current = 1".to_string());
        }

        let lim_idx = bind_vals.len() + 1;
        bind_vals.push(SqlValue::Integer(limit.clamp(1, 100) as i64));

        // Join strictly on c.id = fts.chunk_id (never rowid, since TEXT PRIMARY KEY rows can diverge on FTS update/delete).
        let sql = format!(
            "SELECT c.id, c.version_id, c.venue_id, c.chunk_index, c.rule_category,
                    c.section_title, c.content_text, c.token_count, c.source_url,
                    c.retrieved_at, c.embedding_json, c.created_at,
                    v.name, gv.version_number,
                    bm25(publish_guideline_chunks_fts) AS rank
             FROM publish_guideline_chunks_fts fts
             JOIN publish_guideline_chunks c ON c.id = fts.chunk_id
             LEFT JOIN publish_venues v ON v.id = c.venue_id
             LEFT JOIN publish_guideline_versions gv ON gv.id = c.version_id
             WHERE {}
             ORDER BY rank ASC
             LIMIT ?{}",
            filters_sql.join(" AND "),
            lim_idx
        );

        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(bind_vals), |row| {
            let chunk = row_to_guideline_chunk(row)?;
            let venue_name: Option<String> = row.get(12)?;
            let version_number: Option<i64> = row.get(13)?;
            let rank: f64 = row.get(14).unwrap_or(0.0);
            let score = (1.0 / (1.0 + rank.abs())).min(1.0);
            Ok(GuidelineChunkSearchHit {
                chunk,
                venue_name,
                version_number,
                score,
            })
        })?;

        let mut hits = Vec::new();
        for r in rows {
            hits.push(r?);
        }
        Ok(hits)
    }

    // -------------------------------------------------------------------------
    // Monitors
    // -------------------------------------------------------------------------

    /// Inserts or updates a venue monitor (keyed uniquely by `venue_id`).
    pub fn upsert_monitor(
        conn: &Connection,
        monitor: &VenueMonitor,
    ) -> Result<VenueMonitor, AppError> {
        let now = Utc::now().to_rfc3339();
        let existing = Self::get_monitor_by_venue(conn, &monitor.venue_id)?;
        let saved = VenueMonitor {
            id: existing
                .as_ref()
                .map(|m| m.id.clone())
                .unwrap_or_else(|| non_empty_id(&monitor.id, "mon")),
            venue_id: monitor.venue_id.clone(),
            poll_interval_hours: monitor.poll_interval_hours.max(1),
            last_checked_at: monitor
                .last_checked_at
                .clone()
                .or_else(|| existing.as_ref().and_then(|m| m.last_checked_at.clone())),
            next_check_at: monitor
                .next_check_at
                .clone()
                .or_else(|| existing.as_ref().and_then(|m| m.next_check_at.clone())),
            status: monitor.status,
            consecutive_errors: monitor.consecutive_errors,
            circuit_state: monitor.circuit_state,
            last_error: monitor.last_error.clone(),
            created_at: existing
                .map(|m| m.created_at)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| {
                    if monitor.created_at.trim().is_empty() {
                        now.clone()
                    } else {
                        monitor.created_at.clone()
                    }
                }),
            updated_at: now,
        };

        conn.execute(
            "INSERT INTO publish_venue_monitors (
                id, venue_id, poll_interval_hours, last_checked_at, next_check_at,
                status, consecutive_errors, circuit_state, last_error, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
            ON CONFLICT(venue_id) DO UPDATE SET
                poll_interval_hours = excluded.poll_interval_hours,
                last_checked_at = excluded.last_checked_at,
                next_check_at = excluded.next_check_at,
                status = excluded.status,
                consecutive_errors = excluded.consecutive_errors,
                circuit_state = excluded.circuit_state,
                last_error = excluded.last_error,
                updated_at = excluded.updated_at",
            params![
                saved.id,
                saved.venue_id,
                saved.poll_interval_hours,
                saved.last_checked_at,
                saved.next_check_at,
                saved.status.as_str(),
                saved.consecutive_errors,
                saved.circuit_state.as_str(),
                saved.last_error,
                saved.created_at,
                saved.updated_at,
            ],
        )?;

        Ok(saved)
    }

    /// Retrieves a monitor by ID.
    pub fn get_monitor(conn: &Connection, id: &str) -> Result<Option<VenueMonitor>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_venue_monitors WHERE id = ?1",
            MONITOR_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params![id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_monitor(row)?))
        } else {
            Ok(None)
        }
    }

    /// Retrieves the monitor configured for a given venue.
    pub fn get_monitor_by_venue(
        conn: &Connection,
        venue_id: &str,
    ) -> Result<Option<VenueMonitor>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_venue_monitors WHERE venue_id = ?1",
            MONITOR_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params![venue_id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_monitor(row)?))
        } else {
            Ok(None)
        }
    }

    /// Lists all venue monitors ordered by next scheduled check time.
    pub fn list_monitors(conn: &Connection) -> Result<Vec<VenueMonitor>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_venue_monitors ORDER BY next_check_at IS NULL DESC, next_check_at ASC",
            MONITOR_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], row_to_monitor)?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    /// Lists active monitors whose `next_check_at` is missing or at/before `now_rfc3339`.
    pub fn list_due_monitors(
        conn: &Connection,
        now_rfc3339: &str,
    ) -> Result<Vec<VenueMonitor>, AppError> {
        let sql = format!(
            "SELECT {} FROM publish_venue_monitors
             WHERE status = 'active'
               AND circuit_state != 'open'
               AND (next_check_at IS NULL OR next_check_at <= ?1)
             ORDER BY next_check_at IS NULL DESC, next_check_at ASC",
            MONITOR_SELECT_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![now_rfc3339], row_to_monitor)?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    /// Records the outcome of a monitor polling attempt.
    #[allow(clippy::too_many_arguments)]
    pub fn record_monitor_check_result(
        conn: &Connection,
        monitor_id: &str,
        last_checked_at: &str,
        next_check_at: &str,
        status: MonitorStatus,
        consecutive_errors: i64,
        circuit_state: CircuitState,
        last_error: Option<&str>,
    ) -> Result<bool, AppError> {
        let affected = conn.execute(
            "UPDATE publish_venue_monitors SET
                last_checked_at = ?1,
                next_check_at = ?2,
                status = ?3,
                consecutive_errors = ?4,
                circuit_state = ?5,
                last_error = ?6,
                updated_at = ?7
             WHERE id = ?8",
            params![
                last_checked_at,
                next_check_at,
                status.as_str(),
                consecutive_errors,
                circuit_state.as_str(),
                last_error,
                Utc::now().to_rfc3339(),
                monitor_id,
            ],
        )?;
        Ok(affected > 0)
    }

    /// Deletes the monitor associated with a venue.
    pub fn delete_monitor_by_venue(conn: &Connection, venue_id: &str) -> Result<bool, AppError> {
        let affected = conn.execute(
            "DELETE FROM publish_venue_monitors WHERE venue_id = ?1",
            params![venue_id],
        )?;
        Ok(affected > 0)
    }

    // -------------------------------------------------------------------------
    // Notifications
    // -------------------------------------------------------------------------

    /// Persists a new Publish Guide notification.
    pub fn create_notification(
        conn: &Connection,
        notif: &PublishNotification,
    ) -> Result<PublishNotification, AppError> {
        let now = Utc::now().to_rfc3339();
        let mut saved = notif.clone();
        saved.id = non_empty_id(&notif.id, "pnot");
        if saved.created_at.trim().is_empty() {
            saved.created_at = now;
        }
        let diff_json = to_opt_json_string(&saved.diff)?;

        conn.execute(
            "INSERT INTO publish_notifications (
                id, venue_id, monitor_id, guideline_version_id, notification_type,
                severity, title, message, diff_json, official_source_url,
                is_read, email_sent_at, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                saved.id,
                saved.venue_id,
                saved.monitor_id,
                saved.guideline_version_id,
                saved.notification_type,
                saved.severity.as_str(),
                saved.title,
                saved.message,
                diff_json,
                saved.official_source_url,
                if saved.is_read { 1 } else { 0 },
                saved.email_sent_at,
                saved.created_at,
            ],
        )?;

        Ok(saved)
    }

    /// Lists notifications ordered newest-first, optionally restricted to unread alerts.
    pub fn list_notifications(
        conn: &Connection,
        unread_only: bool,
        limit: usize,
    ) -> Result<Vec<PublishNotification>, AppError> {
        let where_clause = if unread_only { "WHERE is_read = 0" } else { "" };
        let sql = format!(
            "SELECT id, venue_id, monitor_id, guideline_version_id, notification_type,
                    severity, title, message, diff_json, official_source_url,
                    is_read, email_sent_at, created_at
             FROM publish_notifications
             {}
             ORDER BY created_at DESC
             LIMIT ?1",
            where_clause
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![limit.clamp(1, 500) as i64], row_to_notification)?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    /// Returns the total count of unread Publish Guide notifications.
    pub fn count_unread_notifications(conn: &Connection) -> Result<i64, AppError> {
        let count = conn.query_row(
            "SELECT COUNT(*) FROM publish_notifications WHERE is_read = 0",
            [],
            |row| row.get(0),
        )?;
        Ok(count)
    }

    /// Marks a single notification read or unread.
    pub fn mark_notification_read(
        conn: &Connection,
        id: &str,
        is_read: bool,
    ) -> Result<bool, AppError> {
        let affected = conn.execute(
            "UPDATE publish_notifications SET is_read = ?1 WHERE id = ?2",
            params![if is_read { 1 } else { 0 }, id],
        )?;
        Ok(affected > 0)
    }

    /// Marks all unread notifications as read and returns the number updated.
    pub fn mark_all_notifications_read(conn: &Connection) -> Result<usize, AppError> {
        let affected = conn.execute(
            "UPDATE publish_notifications SET is_read = 1 WHERE is_read = 0",
            [],
        )?;
        Ok(affected)
    }

    /// Records the timestamp when a notification email digest was sent.
    pub fn mark_notification_email_sent(
        conn: &Connection,
        id: &str,
        sent_at: &str,
    ) -> Result<bool, AppError> {
        let affected = conn.execute(
            "UPDATE publish_notifications SET email_sent_at = ?1 WHERE id = ?2",
            params![sent_at, id],
        )?;
        Ok(affected > 0)
    }

    // -------------------------------------------------------------------------
    // Compliance Reports
    // -------------------------------------------------------------------------

    /// Inserts or updates a manuscript compliance report.
    pub fn save_compliance_report(
        conn: &Connection,
        report: &ComplianceReport,
    ) -> Result<ComplianceReport, AppError> {
        let now = Utc::now().to_rfc3339();
        let mut saved = report.clone();
        saved.id = non_empty_id(&report.id, "crep");
        if saved.created_at.trim().is_empty() {
            saved.created_at = now;
        }
        let checks_json = to_json_string(&saved.checks)?;

        conn.execute(
            "INSERT INTO publish_compliance_reports (
                id, analysis_id, venue_id, guideline_version_id, overall_status,
                score, checks_json, ai_summary, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            ON CONFLICT(id) DO UPDATE SET
                guideline_version_id = excluded.guideline_version_id,
                overall_status = excluded.overall_status,
                score = excluded.score,
                checks_json = excluded.checks_json,
                ai_summary = excluded.ai_summary",
            params![
                saved.id,
                saved.analysis_id,
                saved.venue_id,
                saved.guideline_version_id,
                saved.overall_status.as_str(),
                saved.score,
                checks_json,
                saved.ai_summary,
                saved.created_at,
            ],
        )?;

        Ok(saved)
    }

    /// Retrieves a compliance report by ID.
    pub fn get_compliance_report(
        conn: &Connection,
        id: &str,
    ) -> Result<Option<ComplianceReport>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, analysis_id, venue_id, guideline_version_id, overall_status,
                    score, checks_json, ai_summary, created_at
             FROM publish_compliance_reports
             WHERE id = ?1",
        )?;
        let mut rows = stmt.query(params![id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row_to_compliance_report(row)?))
        } else {
            Ok(None)
        }
    }

    /// Lists compliance reports filtered optionally by `analysis_id` and/or `venue_id`.
    pub fn list_compliance_reports(
        conn: &Connection,
        analysis_id: Option<&str>,
        venue_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<ComplianceReport>, AppError> {
        let mut clauses: Vec<String> = Vec::new();
        let mut bind_vals: Vec<SqlValue> = Vec::new();

        if let Some(aid) = analysis_id.map(str::trim).filter(|s| !s.is_empty()) {
            let idx = bind_vals.len() + 1;
            clauses.push(format!("analysis_id = ?{}", idx));
            bind_vals.push(SqlValue::Text(aid.to_string()));
        }
        if let Some(vid) = venue_id.map(str::trim).filter(|s| !s.is_empty()) {
            let idx = bind_vals.len() + 1;
            clauses.push(format!("venue_id = ?{}", idx));
            bind_vals.push(SqlValue::Text(vid.to_string()));
        }

        let where_sql = if clauses.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", clauses.join(" AND "))
        };
        let lim_idx = bind_vals.len() + 1;
        bind_vals.push(SqlValue::Integer(limit.clamp(1, 200) as i64));

        let sql = format!(
            "SELECT id, analysis_id, venue_id, guideline_version_id, overall_status,
                    score, checks_json, ai_summary, created_at
             FROM publish_compliance_reports
             {}
             ORDER BY created_at DESC
             LIMIT ?{}",
            where_sql, lim_idx
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(
            rusqlite::params_from_iter(bind_vals),
            row_to_compliance_report,
        )?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    /// Deletes a compliance report by ID.
    pub fn delete_compliance_report(conn: &Connection, id: &str) -> Result<bool, AppError> {
        let affected = conn.execute(
            "DELETE FROM publish_compliance_reports WHERE id = ?1",
            params![id],
        )?;
        Ok(affected > 0)
    }

    // -------------------------------------------------------------------------
    // Guidance Sessions & Messages
    // -------------------------------------------------------------------------

    /// Creates a new Publish Guidance conversation session.
    pub fn create_guidance_session(
        conn: &Connection,
        session: &GuidanceSession,
    ) -> Result<GuidanceSession, AppError> {
        let now = Utc::now().to_rfc3339();
        let mut saved = session.clone();
        saved.id = non_empty_id(&session.id, "pgs");
        if saved.created_at.trim().is_empty() {
            saved.created_at = now.clone();
        }
        saved.updated_at = now;

        conn.execute(
            "INSERT INTO publish_guidance_sessions (id, title, analysis_id, venue_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                saved.id,
                saved.title,
                saved.analysis_id,
                saved.venue_id,
                saved.created_at,
                saved.updated_at,
            ],
        )?;

        Ok(saved)
    }

    /// Retrieves a guidance session by ID.
    pub fn get_guidance_session(
        conn: &Connection,
        id: &str,
    ) -> Result<Option<GuidanceSession>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, title, analysis_id, venue_id, created_at, updated_at
             FROM publish_guidance_sessions
             WHERE id = ?1",
        )?;
        let mut rows = stmt.query(params![id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(GuidanceSession {
                id: row.get(0)?,
                title: row.get(1)?,
                analysis_id: row.get(2)?,
                venue_id: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            }))
        } else {
            Ok(None)
        }
    }

    /// Lists guidance sessions filtered optionally by `venue_id` and/or `analysis_id`.
    pub fn list_guidance_sessions(
        conn: &Connection,
        venue_id: Option<&str>,
        analysis_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<GuidanceSession>, AppError> {
        let mut clauses: Vec<String> = Vec::new();
        let mut bind_vals: Vec<SqlValue> = Vec::new();

        if let Some(vid) = venue_id.map(str::trim).filter(|s| !s.is_empty()) {
            let idx = bind_vals.len() + 1;
            clauses.push(format!("venue_id = ?{}", idx));
            bind_vals.push(SqlValue::Text(vid.to_string()));
        }
        if let Some(aid) = analysis_id.map(str::trim).filter(|s| !s.is_empty()) {
            let idx = bind_vals.len() + 1;
            clauses.push(format!("analysis_id = ?{}", idx));
            bind_vals.push(SqlValue::Text(aid.to_string()));
        }

        let where_sql = if clauses.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", clauses.join(" AND "))
        };
        let lim_idx = bind_vals.len() + 1;
        bind_vals.push(SqlValue::Integer(limit.clamp(1, 200) as i64));

        let sql = format!(
            "SELECT id, title, analysis_id, venue_id, created_at, updated_at
             FROM publish_guidance_sessions
             {}
             ORDER BY updated_at DESC
             LIMIT ?{}",
            where_sql, lim_idx
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(bind_vals), |row| {
            Ok(GuidanceSession {
                id: row.get(0)?,
                title: row.get(1)?,
                analysis_id: row.get(2)?,
                venue_id: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    /// Deletes a guidance session and its messages via cascade.
    pub fn delete_guidance_session(conn: &Connection, id: &str) -> Result<bool, AppError> {
        let affected = conn.execute(
            "DELETE FROM publish_guidance_sessions WHERE id = ?1",
            params![id],
        )?;
        Ok(affected > 0)
    }

    /// Appends a message to a guidance session and bumps the session's `updated_at`.
    pub fn add_guidance_message(
        conn: &mut Connection,
        msg: &GuidanceMessage,
    ) -> Result<GuidanceMessage, AppError> {
        let tx = conn.transaction()?;
        let now = Utc::now().to_rfc3339();
        let mut saved = msg.clone();
        saved.id = non_empty_id(&msg.id, "pgm");
        if saved.created_at.trim().is_empty() {
            saved.created_at = now.clone();
        }

        let citations_json = to_json_string(&saved.citations)?;
        let gv_ids_json = to_json_string(&saved.guideline_version_ids)?;

        tx.execute(
            "INSERT INTO publish_guidance_messages (
                id, session_id, role, content, citations_json,
                guideline_version_ids_json, provider_id, model_name, is_verified, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                saved.id,
                saved.session_id,
                saved.role.as_str(),
                saved.content,
                citations_json,
                gv_ids_json,
                saved.provider_id,
                saved.model_name,
                if saved.is_verified { 1 } else { 0 },
                saved.created_at,
            ],
        )?;

        tx.execute(
            "UPDATE publish_guidance_sessions SET updated_at = ?1 WHERE id = ?2",
            params![now, saved.session_id],
        )?;

        tx.commit()?;
        Ok(saved)
    }

    /// Lists all messages for a guidance session ordered chronologically.
    pub fn list_guidance_messages(
        conn: &Connection,
        session_id: &str,
    ) -> Result<Vec<GuidanceMessage>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, session_id, role, content, citations_json,
                    guideline_version_ids_json, provider_id, model_name, is_verified, created_at
             FROM publish_guidance_messages
             WHERE session_id = ?1
             ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![session_id], |row| {
            let role_raw: String = row.get(2)?;
            Ok(GuidanceMessage {
                id: row.get(0)?,
                session_id: row.get(1)?,
                role: GuidanceRole::from_db_str(&role_raw),
                content: row.get(3)?,
                citations: parse_json_or_default(row.get(4)?),
                guideline_version_ids: parse_json_or_default(row.get(5)?),
                provider_id: row.get(6)?,
                model_name: row.get(7)?,
                is_verified: row.get::<_, i64>(8)? != 0,
                created_at: row.get(9)?,
            })
        })?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;

    fn sample_venue(id: &str, name: &str) -> VenueRecord {
        VenueRecord {
            id: id.to_string(),
            name: name.to_string(),
            normalized_name: normalize_venue_name(name),
            venue_type: VenueType::Journal,
            issn: Some("1234-5678".to_string()),
            openalex_source_id: Some("S12345".to_string()),
            publisher: Some("Open Science Society".to_string()),
            homepage_url: Some("https://journal.example.org".to_string()),
            guidelines_url: Some("https://journal.example.org/guidelines".to_string()),
            publication_route: PublicationRoute::DiamondOa,
            is_open_access: Some(true),
            is_free_to_read: Some(true),
            is_free_to_publish: Some(true),
            apc_fee: Some(FeeBreakdown {
                amount: Some(0.0),
                currency: Some("USD".to_string()),
                amount_usd_approx: Some(0.0),
                is_free: Some(true),
                source_name: Some("DOAJ".to_string()),
                ..Default::default()
            }),
            verification_status: VerificationStatus::Verified,
            topics: vec![VenueTopic {
                id: Some("T1".to_string()),
                name: "Machine Learning".to_string(),
                score: Some(0.95),
            }],
            sources_provenance: vec![VenueProvenanceEntry {
                source_name: "openalex".to_string(),
                source_record_id: Some("S12345".to_string()),
                source_url: Some("https://api.openalex.org/sources/S12345".to_string()),
                fetched_at: "2026-01-01T00:00:00Z".to_string(),
            }],
            ..Default::default()
        }
    }

    #[test]
    fn test_venue_upsert_preserves_non_empty_fields() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();

        let initial = sample_venue("ven_1", "Journal of Open Systems");
        let saved = PublishGuideRepository::upsert_venue(&conn, &initial).unwrap();
        assert_eq!(saved.id, "ven_1");
        assert_eq!(
            saved.homepage_url.as_deref(),
            Some("https://journal.example.org")
        );

        PublishGuideRepository::set_venue_followed(&conn, "ven_1", true).unwrap();

        // Upsert matching by ISSN with a different ID and partial/empty fields
        let partial_update = VenueRecord {
            id: "ven_other".to_string(),
            name: "Journal of Open Systems".to_string(),
            issn: Some("1234-5678".to_string()),
            doaj_id: Some("doaj_99".to_string()),
            doaj_status: Some("in_doaj".to_string()),
            homepage_url: Some("   ".to_string()),
            guidelines_url: None,
            publisher: None,
            venue_type: VenueType::Unknown,
            publication_route: PublicationRoute::Unknown,
            verification_status: VerificationStatus::Unverified,
            is_followed: false,
            sources_provenance: vec![VenueProvenanceEntry {
                source_name: "doaj".to_string(),
                source_record_id: Some("doaj_99".to_string()),
                source_url: Some("https://doaj.org/api/journals/doaj_99".to_string()),
                fetched_at: "2026-01-02T00:00:00Z".to_string(),
            }],
            ..Default::default()
        };

        let merged = PublishGuideRepository::upsert_venue(&conn, &partial_update).unwrap();
        assert_eq!(merged.id, "ven_1", "Existing primary ID must be preserved");
        assert_eq!(
            merged.homepage_url.as_deref(),
            Some("https://journal.example.org")
        );
        assert_eq!(
            merged.guidelines_url.as_deref(),
            Some("https://journal.example.org/guidelines")
        );
        assert_eq!(merged.publisher.as_deref(), Some("Open Science Society"));
        assert_eq!(merged.openalex_source_id.as_deref(), Some("S12345"));
        assert_eq!(merged.doaj_id.as_deref(), Some("doaj_99"));
        assert_eq!(merged.venue_type, VenueType::Journal);
        assert_eq!(merged.publication_route, PublicationRoute::DiamondOa);
        assert_eq!(merged.verification_status, VerificationStatus::Verified);
        assert!(
            merged.is_followed,
            "Followed flag must not be clobbered by enrichment upsert"
        );
        assert!(merged.apc_fee.is_some());
        assert_eq!(merged.sources_provenance.len(), 2);

        let filtered = PublishGuideRepository::search_venues(
            &conn,
            &PublicationSearchFilters {
                free_to_publish_only: Some(true),
                verified_only: Some(true),
                followed_only: Some(true),
                max_apc_usd: Some(0.0),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].id, "ven_1");
    }

    #[test]
    fn test_guideline_version_rotation_and_fts5_chunk_id_join() {
        let db = Database::open_in_memory().unwrap();
        let mut conn = db.lock().unwrap();

        let venue = sample_venue("ven_conf", "International Conference on Learning");
        PublishGuideRepository::upsert_venue(&conn, &venue).unwrap();

        let v1 = GuidelineVersion {
            id: "gv_1".to_string(),
            venue_id: "ven_conf".to_string(),
            version_number: 0, // auto-assign 1
            source_url: "https://conf.example.org/2025/cfp".to_string(),
            retrieval_method: "http_html".to_string(),
            content_hash: "hash_v1".to_string(),
            verification_status: VerificationStatus::Verified,
            raw_text: "Main body limit is 8 pages. Double-blind review required.".to_string(),
            parsed_rules: GuidelineRules {
                page_limit: Some(8),
                review_mode: Some("double_blind".to_string()),
                ..Default::default()
            },
            is_current: true,
            ..Default::default()
        };
        let v1_chunks = vec![GuidelineChunk {
            id: "gc_v1_1".to_string(),
            chunk_index: 0,
            rule_category: "length".to_string(),
            section_title: Some("Page Limits".to_string()),
            content_text: "Main body submissions must not exceed 8 pages excluding references."
                .to_string(),
            token_count: 11,
            ..Default::default()
        }];

        let saved_v1 =
            PublishGuideRepository::save_guideline_version_and_chunks(&mut conn, &v1, &v1_chunks)
                .unwrap();
        assert_eq!(saved_v1.version_number, 1);
        assert!(saved_v1.is_current);

        // Rotate to version 2
        let v2 = GuidelineVersion {
            id: "gv_2".to_string(),
            venue_id: "ven_conf".to_string(),
            version_number: 0, // auto-assign 2
            source_url: "https://conf.example.org/2026/cfp".to_string(),
            retrieval_method: "http_html".to_string(),
            content_hash: "hash_v2".to_string(),
            verification_status: VerificationStatus::Verified,
            raw_text: "Main body limit expanded to 9 pages. Mandatory AI disclosure section."
                .to_string(),
            parsed_rules: GuidelineRules {
                page_limit: Some(9),
                required_declarations: vec!["ai_disclosure".to_string()],
                ..Default::default()
            },
            change_summary: Some("Page limit increased to 9; AI disclosure added.".to_string()),
            change_severity: Some(ChangeSeverity::Major),
            is_current: true,
            ..Default::default()
        };
        let v2_chunks = vec![
            GuidelineChunk {
                id: "gc_v2_1".to_string(),
                chunk_index: 0,
                rule_category: "length".to_string(),
                section_title: Some("Page Limits".to_string()),
                content_text: "Main body submissions may use up to 9 pages.".to_string(),
                token_count: 9,
                ..Default::default()
            },
            GuidelineChunk {
                id: "gc_v2_2".to_string(),
                chunk_index: 1,
                rule_category: "ethics".to_string(),
                section_title: Some("Artificial Intelligence Disclosure".to_string()),
                content_text:
                    "Authors must include an explicit generative AI disclosure statement."
                        .to_string(),
                token_count: 9,
                ..Default::default()
            },
        ];

        let saved_v2 =
            PublishGuideRepository::save_guideline_version_and_chunks(&mut conn, &v2, &v2_chunks)
                .unwrap();
        assert_eq!(saved_v2.version_number, 2);

        let old_v1 = PublishGuideRepository::get_guideline_version(&conn, "gv_1")
            .unwrap()
            .unwrap();
        assert!(!old_v1.is_current, "v1 must be rotated to non-current");

        let current = PublishGuideRepository::get_current_guideline_version(&conn, "ven_conf")
            .unwrap()
            .unwrap();
        assert_eq!(current.id, "gv_2");
        assert_eq!(current.version_number, 2);

        // FTS5 search restricted to current version via chunk_id join
        let hits = PublishGuideRepository::search_guideline_chunks(
            &conn,
            "generative disclosure",
            Some("ven_conf"),
            None,
            true,
            10,
        )
        .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].chunk.id, "gc_v2_2");
        assert_eq!(hits[0].version_number, Some(2));

        // Update chunk content and ensure FTS5 trigger updates index cleanly (still matching c.id = fts.chunk_id)
        PublishGuideRepository::update_guideline_chunk_content(
            &conn,
            "gc_v2_2",
            Some("LLM & AI Disclosure"),
            "Authors must disclose large language model assistance in acknowledgments.",
        )
        .unwrap();

        let updated_hits = PublishGuideRepository::search_guideline_chunks(
            &conn,
            "acknowledgments",
            Some("ven_conf"),
            None,
            true,
            10,
        )
        .unwrap();
        assert_eq!(updated_hits.len(), 1);
        assert_eq!(updated_hits[0].chunk.id, "gc_v2_2");
        assert_eq!(
            updated_hits[0].chunk.section_title.as_deref(),
            Some("LLM & AI Disclosure")
        );

        // Delete v1 and ensure FTS5 delete trigger removes v1 chunks while keeping v2 searchable
        PublishGuideRepository::delete_guideline_version(&conn, "gv_1").unwrap();
        let after_del_hits = PublishGuideRepository::search_guideline_chunks(
            &conn,
            "excluding",
            Some("ven_conf"),
            None,
            false,
            10,
        )
        .unwrap();
        assert!(after_del_hits.is_empty());
    }

    #[test]
    fn test_notifications_monitors_and_compliance_crud() {
        let db = Database::open_in_memory().unwrap();
        let mut conn = db.lock().unwrap();

        let venue = sample_venue("ven_2", "Biomedical Informatics Review");
        PublishGuideRepository::upsert_venue(&conn, &venue).unwrap();

        // Monitor CRUD + due query
        let monitor = VenueMonitor {
            id: "mon_1".to_string(),
            venue_id: "ven_2".to_string(),
            poll_interval_hours: 12,
            next_check_at: Some("2026-01-01T00:00:00Z".to_string()),
            status: MonitorStatus::Active,
            circuit_state: CircuitState::Closed,
            ..Default::default()
        };
        PublishGuideRepository::upsert_monitor(&conn, &monitor).unwrap();
        let due = PublishGuideRepository::list_due_monitors(&conn, "2026-01-02T00:00:00Z").unwrap();
        assert_eq!(due.len(), 1);

        // Notification read state
        let n1 = PublishNotification {
            id: "not_1".to_string(),
            venue_id: Some("ven_2".to_string()),
            monitor_id: Some("mon_1".to_string()),
            notification_type: "guideline_changed".to_string(),
            severity: NotificationSeverity::Warning,
            title: "Guidelines updated".to_string(),
            message: "Reference limit updated to 50.".to_string(),
            is_read: false,
            ..Default::default()
        };
        let n2 = PublishNotification {
            id: "not_2".to_string(),
            venue_id: Some("ven_2".to_string()),
            notification_type: "verification_checked".to_string(),
            severity: NotificationSeverity::Info,
            title: "DOAJ confirmed".to_string(),
            message: "DOAJ listing verified.".to_string(),
            is_read: false,
            ..Default::default()
        };
        PublishGuideRepository::create_notification(&conn, &n1).unwrap();
        PublishGuideRepository::create_notification(&conn, &n2).unwrap();
        assert_eq!(
            PublishGuideRepository::count_unread_notifications(&conn).unwrap(),
            2
        );

        assert!(PublishGuideRepository::mark_notification_read(&conn, "not_1", true).unwrap());
        assert_eq!(
            PublishGuideRepository::count_unread_notifications(&conn).unwrap(),
            1
        );
        assert_eq!(
            PublishGuideRepository::list_notifications(&conn, true, 10)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            PublishGuideRepository::mark_all_notifications_read(&conn).unwrap(),
            1
        );
        assert_eq!(
            PublishGuideRepository::count_unread_notifications(&conn).unwrap(),
            0
        );

        // Manuscript analysis + Compliance Report CRUD + Guidance Session
        let analysis = ManuscriptAnalysis {
            id: "man_1".to_string(),
            file_name: "draft.pdf".to_string(),
            file_type: "pdf".to_string(),
            file_hash: "sha256_abc".to_string(),
            extraction_method: "pymupdf".to_string(),
            title: Some("Neural Clinical Decision Support".to_string()),
            metrics: Some(ManuscriptMetrics {
                word_count: 4200,
                page_count: Some(8),
                ..Default::default()
            }),
            ..Default::default()
        };
        PublishGuideRepository::save_manuscript_analysis(&conn, &analysis).unwrap();
        assert!(
            PublishGuideRepository::find_manuscript_analysis_by_hash(&conn, "sha256_abc")
                .unwrap()
                .is_some()
        );

        let report = ComplianceReport {
            id: "crep_1".to_string(),
            analysis_id: "man_1".to_string(),
            venue_id: "ven_2".to_string(),
            overall_status: ComplianceOverallStatus::NeedsRevision,
            score: 82.5,
            checks: vec![ComplianceCheckItem {
                check_key: "page_limit".to_string(),
                category: "length".to_string(),
                label: "Page Limit".to_string(),
                status: ComplianceCheckStatus::Pass,
                expected: Some("<= 10 pages".to_string()),
                actual: Some("8 pages".to_string()),
                detail: "Within limit".to_string(),
                ..Default::default()
            }],
            ai_summary: Some("Ready pending ethics statement.".to_string()),
            ..Default::default()
        };
        PublishGuideRepository::save_compliance_report(&conn, &report).unwrap();
        let fetched_rep = PublishGuideRepository::get_compliance_report(&conn, "crep_1")
            .unwrap()
            .unwrap();
        assert_eq!(
            fetched_rep.overall_status,
            ComplianceOverallStatus::NeedsRevision
        );
        assert_eq!(fetched_rep.checks.len(), 1);
        assert_eq!(
            PublishGuideRepository::list_compliance_reports(&conn, Some("man_1"), None, 10)
                .unwrap()
                .len(),
            1
        );
        assert!(PublishGuideRepository::delete_compliance_report(&conn, "crep_1").unwrap());
        assert!(
            PublishGuideRepository::get_compliance_report(&conn, "crep_1")
                .unwrap()
                .is_none()
        );

        // Guidance session & messages
        let sess = PublishGuideRepository::create_guidance_session(
            &conn,
            &GuidanceSession {
                id: "pgs_1".to_string(),
                title: "Submission Advice".to_string(),
                analysis_id: Some("man_1".to_string()),
                venue_id: Some("ven_2".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        let msg = GuidanceMessage {
            id: "pgm_1".to_string(),
            session_id: sess.id.clone(),
            role: GuidanceRole::Assistant,
            content: "Please check ethics disclosure.".to_string(),
            is_verified: true,
            ..Default::default()
        };
        PublishGuideRepository::add_guidance_message(&mut conn, &msg).unwrap();
        let msgs = PublishGuideRepository::list_guidance_messages(&conn, &sess.id).unwrap();
        assert_eq!(msgs.len(), 1);
        assert!(msgs[0].is_verified);
    }
}
