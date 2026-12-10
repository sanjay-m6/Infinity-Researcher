use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::{Datelike, Utc};
use reqwest::Client;
use serde::Deserialize;
use tokio::sync::Mutex;
use tracing::{debug, warn};
use url::Url;

use crate::academic_sources::rate_limit::RateLimiter;
use crate::academic_sources::types::ProviderId;
use crate::database::Database;
use crate::domain::publish_guide::*;
use crate::errors::AppError;
use crate::repositories::{PublishGuideRepository, SettingsRepository};

const POLITE_MAILTO: &str = "researcher@local-desktop.app";
const POLITE_USER_AGENT: &str = concat!(
    "InfinityResearcher/",
    env!("CARGO_PKG_VERSION"),
    " (Desktop Academic Research App; mailto:researcher@local-desktop.app)"
);

const DEFAULT_OPENALEX_BASE: &str = "https://api.openalex.org";
const DEFAULT_CROSSREF_BASE: &str = "https://api.crossref.org";
const DEFAULT_DOAJ_BASE: &str = "https://doaj.org/api";
const DEFAULT_SHERPA_BASE: &str = "https://v2.sherpa.ac.uk/cgi/retrieve";
const DEFAULT_SCOPUS_BASE: &str = "https://api.elsevier.com/content/serial/title";

/// Configurable scholarly registry base URLs (injectable for offline `wiremock` testing).
#[derive(Debug, Clone)]
pub struct RegistryEndpoints {
    pub openalex_base_url: String,
    pub crossref_base_url: String,
    pub doaj_base_url: String,
    pub sherpa_base_url: String,
    pub scopus_base_url: String,
}

impl Default for RegistryEndpoints {
    fn default() -> Self {
        Self {
            openalex_base_url: DEFAULT_OPENALEX_BASE.to_string(),
            crossref_base_url: DEFAULT_CROSSREF_BASE.to_string(),
            doaj_base_url: DEFAULT_DOAJ_BASE.to_string(),
            sherpa_base_url: DEFAULT_SHERPA_BASE.to_string(),
            scopus_base_url: DEFAULT_SCOPUS_BASE.to_string(),
        }
    }
}

/// Public discovery client querying OpenAlex Sources, Crossref Journals, and DOAJ Public API v4,
/// plus seeding verified bundled templates.
#[derive(Clone)]
pub struct PublicationDiscoveryService {
    client: Client,
    rate_limiter: RateLimiter,
    doaj_last_request: Arc<Mutex<Option<Instant>>>,
    endpoints: RegistryEndpoints,
}

impl PublicationDiscoveryService {
    /// Creates a discovery service using production scholarly API endpoints and shared `RateLimiter`.
    pub fn new(rate_limiter: RateLimiter) -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(15))
            .connect_timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_default();
        Self::with_client_and_endpoints(rate_limiter, client, RegistryEndpoints::default())
    }

    /// Creates a discovery service with custom HTTP client and base URLs (for `wiremock` integration tests).
    pub fn with_client_and_endpoints(
        rate_limiter: RateLimiter,
        client: Client,
        endpoints: RegistryEndpoints,
    ) -> Self {
        Self {
            client,
            rate_limiter,
            doaj_last_request: Arc::new(Mutex::new(None)),
            endpoints,
        }
    }

    pub fn endpoints(&self) -> &RegistryEndpoints {
        &self.endpoints
    }

    pub fn client(&self) -> &Client {
        &self.client
    }

    async fn wait_for_doaj_slot(&self) {
        let min_interval = Duration::from_millis(250);
        let mut guard = self.doaj_last_request.lock().await;
        if let Some(prev) = *guard {
            let elapsed = prev.elapsed();
            if elapsed < min_interval {
                let wait = min_interval - elapsed;
                drop(guard);
                tokio::time::sleep(wait).await;
                let mut g = self.doaj_last_request.lock().await;
                *g = Some(Instant::now());
                return;
            }
        }
        *guard = Some(Instant::now());
    }

    /// Seeds all 7 verified bundled academic templates into `publish_venues` and inserts
    /// an initial grounded `GuidelineVersion` + chunks if none exists yet.
    pub fn seed_bundled_venues(db: &Database) -> Result<Vec<VenueRecord>, AppError> {
        let mut conn = db.lock()?;
        Self::seed_bundled_venues_with_conn(&mut conn)
    }

    pub fn seed_bundled_venues_with_conn(
        conn: &mut rusqlite::Connection,
    ) -> Result<Vec<VenueRecord>, AppError> {
        let now = Utc::now().to_rfc3339();
        let mut out = Vec::with_capacity(BUNDLED_VENUES.len());

        for spec in &BUNDLED_VENUES {
            let md_text = load_bundled_guidelines_markdown(spec.id, spec.fallback_guidelines);
            let venue_id = format!("bundled_{}", spec.id);

            let (sub_fee, apc_fee, conf_fee) = spec.fee_breakdowns(&now);
            let venue = VenueRecord {
                id: venue_id,
                name: spec.name.to_string(),
                normalized_name: normalize_venue_name(spec.name),
                venue_type: spec.venue_type,
                publisher: Some(spec.publisher.to_string()),
                country_code: spec.country_code.map(ToOwned::to_owned),
                homepage_url: Some(spec.homepage_url.to_string()),
                guidelines_url: Some(spec.guidelines_url.to_string()),
                submission_url: spec.submission_url.map(ToOwned::to_owned),
                apc_policy_url: spec.apc_policy_url.map(ToOwned::to_owned),
                ethics_policy_url: spec.ethics_policy_url.map(ToOwned::to_owned),
                rss_feed_url: spec.rss_feed_url.map(ToOwned::to_owned),
                bundled_template_id: Some(spec.id.to_string()),
                publication_route: spec.publication_route,
                is_open_access: Some(spec.is_open_access),
                is_free_to_read: Some(spec.is_free_to_read),
                is_free_to_publish: spec.is_free_to_publish,
                submission_fee: sub_fee,
                apc_fee,
                oa_fee: None,
                conference_fee: conf_fee,
                extra_charges: Vec::new(),
                waiver_policy: spec.waiver_policy.map(ToOwned::to_owned),
                fee_source_url: Some(spec.guidelines_url.to_string()),
                fee_last_verified_at: Some(now.clone()),
                verification_status: VerificationStatus::Verified,
                peer_review_policy: Some(spec.review_mode.to_string()),
                verification_signals: vec![VerificationSignal {
                    signal_key: "bundled_official_spec".to_string(),
                    source_name: "Infinity Researcher Bundled Templates".to_string(),
                    status: "pass".to_string(),
                    weight: 1.0,
                    summary: format!(
                        "Official bundled template specification and guidelines ({}) verified.",
                        spec.id
                    ),
                    evidence_url: Some(spec.guidelines_url.to_string()),
                    checked_at: now.clone(),
                }],
                last_verified_at: Some(now.clone()),
                sources_provenance: vec![VenueProvenanceEntry {
                    source_name: "bundled_template".to_string(),
                    source_record_id: Some(spec.id.to_string()),
                    source_url: Some(spec.guidelines_url.to_string()),
                    fetched_at: now.clone(),
                }],
                topics: spec
                    .topics
                    .iter()
                    .map(|t| VenueTopic {
                        id: None,
                        name: (*t).to_string(),
                        score: Some(1.0),
                    })
                    .collect(),
                metrics: None,
                is_followed: false,
                created_at: now.clone(),
                updated_at: now.clone(),
                ..Default::default()
            };

            let saved_venue = PublishGuideRepository::upsert_venue(conn, &venue)?;

            // Seed baseline v1 GuidelineVersion + searchable chunks if not yet present
            if PublishGuideRepository::get_current_guideline_version(conn, &saved_venue.id)?
                .is_none()
            {
                let (rules, chunks, content_hash) =
                    crate::services::publish_guide::guideline_extractor::build_bundled_guideline_snapshot(
                        &saved_venue.id,
                        spec,
                        &md_text,
                        &now,
                    );
                let version = GuidelineVersion {
                    venue_id: saved_venue.id.clone(),
                    version_number: 1,
                    source_url: spec.guidelines_url.to_string(),
                    retrieval_method: "bundled_template".to_string(),
                    content_hash,
                    retrieved_at: now.clone(),
                    verification_status: VerificationStatus::Verified,
                    raw_text: md_text,
                    parsed_rules: rules,
                    change_severity: Some(ChangeSeverity::None),
                    is_current: true,
                    ..Default::default()
                };
                PublishGuideRepository::save_guideline_version_and_chunks(conn, &version, &chunks)?;
            }

            out.push(saved_venue);
        }

        Ok(out)
    }

    /// Seeds all 7 bundled templates plus the curated Publishing Directory (verified free Indian
    /// national journals and key CS/AI/Science target journals) cleanly without duplicates.
    pub fn seed_directory_venues(db: &Database) -> Result<Vec<VenueRecord>, AppError> {
        let mut conn = db.lock()?;
        Self::seed_directory_venues_with_conn(&mut conn)
    }

    pub fn seed_directory_venues_with_conn(
        conn: &mut rusqlite::Connection,
    ) -> Result<Vec<VenueRecord>, AppError> {
        let mut out = Self::seed_bundled_venues_with_conn(conn)?;
        let now = Utc::now().to_rfc3339();

        for spec in &CURATED_DIRECTORY_VENUES {
            let venue = build_curated_directory_venue(spec, &now);
            let saved_venue = PublishGuideRepository::upsert_venue(conn, &venue)?;
            out.push(saved_venue);
        }

        Ok(out)
    }

    /// Retrieves live year-by-year publication counts from OpenAlex `counts_by_year` or falls
    /// back to Crossref `/journals/{issn}/works` per-year queries when yearly counts are absent.
    pub async fn get_venue_annual_stats(
        &self,
        db: &Database,
        venue_id: &str,
        start_year: Option<i32>,
    ) -> Result<VenueAnnualStatsResponse, AppError> {
        let clean_id = venue_id.trim();
        if clean_id.is_empty() {
            return Err(AppError::Validation(
                "Venue ID cannot be empty.".to_string(),
            ));
        }

        let (venue, openalex_api_key) = {
            let conn = db.lock()?;
            let v = PublishGuideRepository::get_venue_by_id(&conn, clean_id)?
                .ok_or_else(|| AppError::Validation(format!("Venue '{}' not found.", clean_id)))?;
            let oa_key = SettingsRepository::get(&conn, "openalex_api_key")
                .ok()
                .flatten()
                .map(|k| k.trim().to_string())
                .filter(|k| !k.is_empty());
            (v, oa_key)
        };

        let now_dt = Utc::now();
        let current_year = now_dt.year();
        let today_iso = now_dt.format("%Y-%m-%d").to_string();
        let retrieved_at = now_dt.to_rfc3339();

        let mut warnings: Vec<String> = Vec::new();
        let effective_start_year = match start_year {
            Some(y) if y > current_year => {
                warnings.push(format!(
                    "Requested start year {} is in the future; clamped to {}.",
                    y, current_year
                ));
                Some(current_year)
            }
            other => other,
        };

        let mut resolved_oa_id = clean_str_opt(venue.openalex_source_id.clone())
            .map(|s| {
                s.strip_prefix("https://openalex.org/")
                    .unwrap_or(&s)
                    .trim()
                    .to_string()
            })
            .filter(|s| !s.is_empty());

        let mut candidate_issns: Vec<String> = Vec::new();
        for raw in [
            venue.issn.as_deref(),
            venue.crossref_issn.as_deref(),
            venue.eissn.as_deref(),
            venue.issn_l.as_deref(),
        ]
        .into_iter()
        .flatten()
        {
            if let Some(norm) = normalize_issn_candidate(raw) {
                if !candidate_issns.contains(&norm) {
                    candidate_issns.push(norm);
                }
            }
        }
        let mut resolved_issn = candidate_issns.first().cloned();

        // Step 3 (proactive resolution): if neither OpenAlex ID nor valid ISSN exists,
        // search OpenAlex by exact normalized venue name first.
        let mut oa_item_opt: Option<OpenAlexSourceItem> = None;
        if resolved_oa_id.is_none() && candidate_issns.is_empty() {
            match self
                .fetch_openalex_sources_search(&venue.name, 5, openalex_api_key.as_deref())
                .await
            {
                Ok(items) => {
                    if let Some(matched) = find_matching_openalex_source(&venue.name, items) {
                        let (oa_id, primary_issn, _) = extract_openalex_ids(&matched);
                        if resolved_oa_id.is_none() {
                            resolved_oa_id = oa_id;
                        }
                        if let Some(ref issn) = primary_issn {
                            if !candidate_issns.contains(issn) {
                                candidate_issns.push(issn.clone());
                            }
                            if resolved_issn.is_none() {
                                resolved_issn = Some(issn.clone());
                            }
                        }
                        let has_counts = matched
                            .counts_by_year
                            .as_ref()
                            .is_some_and(|c| !c.is_empty());
                        if has_counts {
                            oa_item_opt = Some(matched);
                        }
                    } else {
                        warnings.push(format!(
                            "No exact OpenAlex source match found for '{}'.",
                            venue.name
                        ));
                    }
                }
                Err(e) => {
                    warnings.push(format!("OpenAlex name lookup failed: {}", e));
                }
            }
        }

        // Step 1: Query OpenAlex `/sources/{id}` or `/sources/issn:{issn}` for `counts_by_year`.
        if oa_item_opt.is_none() {
            if let Some(ref oa_id) = resolved_oa_id {
                match self
                    .fetch_openalex_source_by_id(oa_id, openalex_api_key.as_deref())
                    .await
                {
                    Ok(Some(item)) => oa_item_opt = Some(item),
                    Ok(None) => warnings.push(format!(
                        "OpenAlex source '{}' was not found (HTTP 404).",
                        oa_id
                    )),
                    Err(e) => warnings.push(format!("OpenAlex source lookup failed: {}", e)),
                }
            }
        }
        if oa_item_opt.is_none() && !candidate_issns.is_empty() {
            for issn_try in &candidate_issns {
                match self
                    .fetch_openalex_source_by_issn(issn_try, openalex_api_key.as_deref())
                    .await
                {
                    Ok(Some(item)) => {
                        oa_item_opt = Some(item);
                        break;
                    }
                    Ok(None) => continue,
                    Err(e) => {
                        warnings.push(format!("OpenAlex ISSN lookup ({}) failed: {}", issn_try, e));
                        break;
                    }
                }
            }
        }

        if let Some(ref item) = oa_item_opt {
            let (oa_id, primary_issn, _) = extract_openalex_ids(item);
            if resolved_oa_id.is_none() {
                resolved_oa_id = oa_id;
            }
            if resolved_issn.is_none() {
                resolved_issn = primary_issn.clone();
            }
            if let Some(issn) = primary_issn {
                if !candidate_issns.contains(&issn) {
                    candidate_issns.push(issn);
                }
            }

            let mut oa_stats = extract_openalex_annual_stats(
                item.counts_by_year.as_deref().unwrap_or(&[]),
                effective_start_year,
                current_year,
            );
            if oa_stats.iter().any(|s| s.published_articles.is_some()) {
                oa_stats.sort_by_key(|s| s.year);
                return Ok(VenueAnnualStatsResponse {
                    venue_id: venue.id,
                    venue_name: venue.name,
                    issn: resolved_issn,
                    openalex_source_id: resolved_oa_id,
                    publication_frequency: None,
                    retrieved_at,
                    stats: oa_stats,
                    warnings,
                });
            }

            warnings.push(
                "OpenAlex did not return counts_by_year for this venue; falling back to Crossref if ISSN is available."
                    .to_string(),
            );
        }

        // Step 2: Crossref `/journals/{issn}/works` per-year fallback (capped at 12 years per call).
        if let Some(ref issn) = resolved_issn {
            let default_start = (current_year - 9).max(2015);
            let requested_start = effective_start_year
                .unwrap_or(default_start)
                .clamp(1900, current_year);
            let earliest_allowed = (current_year - 11).max(1900);
            let bounded_start = if requested_start < earliest_allowed {
                warnings.push(format!(
                    "Crossref per-year lookup is capped at 12 years per call; adjusted start year from {} to {}.",
                    requested_start, earliest_allowed
                ));
                earliest_allowed
            } else {
                requested_start
            };

            let mut crossref_stats = Vec::new();
            let mut failed_years = 0usize;
            for year in bounded_start..=current_year {
                let end_date = if year == current_year {
                    today_iso.clone()
                } else {
                    format!("{}-12-31", year)
                };
                let partial_year = year == current_year;
                match self
                    .fetch_crossref_year_article_count(issn, year, &end_date)
                    .await
                {
                    Ok(total) => crossref_stats.push(AnnualPublicationStat {
                        year,
                        published_articles: Some(total),
                        cited_by_count: None,
                        partial_year,
                        source: "Crossref".to_string(),
                        status: "ok".to_string(),
                        error: None,
                    }),
                    Err(err_msg) => {
                        failed_years += 1;
                        crossref_stats.push(AnnualPublicationStat {
                            year,
                            published_articles: None,
                            cited_by_count: None,
                            partial_year,
                            source: "Crossref".to_string(),
                            status: "failed".to_string(),
                            error: Some(err_msg),
                        });
                    }
                }
            }
            if failed_years > 0 {
                warnings.push(format!(
                    "Crossref failed to retrieve article counts for {} of {} requested year(s).",
                    failed_years,
                    crossref_stats.len()
                ));
            }
            crossref_stats.sort_by_key(|s| s.year);

            return Ok(VenueAnnualStatsResponse {
                venue_id: venue.id,
                venue_name: venue.name,
                issn: Some(issn.clone()),
                openalex_source_id: resolved_oa_id,
                publication_frequency: None,
                retrieved_at,
                stats: crossref_stats,
                warnings,
            });
        }

        // Step 3: Neither OpenAlex ID nor ISSN could be resolved.
        warnings.push(
            "Annual publication statistics require a valid ISSN or OpenAlex Source ID. Run Verify Venue or Live Registry Sync first to resolve identifiers."
                .to_string(),
        );
        Ok(VenueAnnualStatsResponse {
            venue_id: venue.id,
            venue_name: venue.name,
            issn: None,
            openalex_source_id: resolved_oa_id,
            publication_frequency: None,
            retrieved_at,
            stats: Vec::new(),
            warnings,
        })
    }

    /// Discovers venues from OpenAlex Sources, Crossref Journals, and DOAJ Public API v4
    /// (when `live_sync == true` and `query` is provided), persists/deduplicates them into SQLite,
    /// and returns matching venues filtered by `filters`.
    pub async fn discover_venues(
        &self,
        db: &Database,
        query: Option<String>,
        filters: Option<PublicationSearchFilters>,
        live_sync: bool,
    ) -> Result<Vec<VenueRecord>, AppError> {
        let mut effective_filters = filters.unwrap_or_default();
        if effective_filters.query.is_none() {
            effective_filters.query = query
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
        }

        let clean_query = effective_filters
            .query
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        if live_sync {
            if let Some(ref q) = clean_query {
                let openalex_api_key = {
                    let conn = db.lock()?;
                    SettingsRepository::get(&conn, "openalex_api_key")
                        .ok()
                        .flatten()
                        .map(|k| k.trim().to_string())
                        .filter(|k| !k.is_empty())
                };

                let per_source = effective_filters.limit.unwrap_or(15).clamp(1, 25);
                let live_venues = self
                    .fetch_all_registries(q, per_source, openalex_api_key.as_deref())
                    .await;

                if !live_venues.is_empty() {
                    let conn = db.lock()?;
                    for venue in &live_venues {
                        if let Err(e) = PublishGuideRepository::upsert_venue(&conn, venue) {
                            warn!(venue = %venue.name, error = %e, "Failed to upsert discovered venue");
                        }
                    }
                }
            }
        }

        let conn = db.lock()?;
        PublishGuideRepository::search_venues(&conn, &effective_filters)
    }

    /// Queries OpenAlex Sources, Crossref Journals, and DOAJ v4 concurrently without writing to SQLite.
    pub async fn fetch_all_registries(
        &self,
        query: &str,
        limit_per_source: usize,
        openalex_api_key: Option<&str>,
    ) -> Vec<VenueRecord> {
        let clean = query.trim();
        if clean.is_empty() {
            return Vec::new();
        }

        if let Some(issn) = normalize_issn_candidate(clean) {
            let (oa_res, cr_res, doaj_res) = tokio::join!(
                self.lookup_openalex_by_issn(&issn, openalex_api_key),
                self.lookup_crossref_by_issn(&issn),
                self.lookup_doaj_by_issn(&issn)
            );
            let mut combined = Vec::new();
            if let Ok(Some(v)) = oa_res {
                combined.push(v);
            }
            if let Ok(Some(v)) = cr_res {
                combined.push(v);
            }
            if let Ok(Some(v)) = doaj_res {
                combined.push(v);
            }
            return combined;
        }

        let (oa_res, cr_res, doaj_res) = tokio::join!(
            self.search_openalex_sources(clean, limit_per_source, openalex_api_key),
            self.search_crossref_journals(clean, limit_per_source),
            self.search_doaj_journals(clean, limit_per_source),
        );

        let mut combined = Vec::new();
        match oa_res {
            Ok(items) => combined.extend(items),
            Err(e) => warn!(error = %e, "OpenAlex Sources discovery request failed"),
        }
        match cr_res {
            Ok(items) => combined.extend(items),
            Err(e) => warn!(error = %e, "Crossref Journals discovery request failed"),
        }
        match doaj_res {
            Ok(items) => combined.extend(items),
            Err(e) => warn!(error = %e, "DOAJ Journals discovery request failed"),
        }
        combined
    }

    /// Searches OpenAlex Sources API (`{base}/sources?search=...`).
    pub async fn search_openalex_sources(
        &self,
        query: &str,
        per_page: usize,
        api_key: Option<&str>,
    ) -> Result<Vec<VenueRecord>, AppError> {
        let items = self
            .fetch_openalex_sources_search(query, per_page, api_key)
            .await?;
        let now = Utc::now().to_rfc3339();
        Ok(items
            .into_iter()
            .filter_map(|item| map_openalex_source(item, &now))
            .collect())
    }

    /// Looks up a single source by ISSN on OpenAlex (`{base}/sources/issn:{issn}`).
    pub async fn lookup_openalex_by_issn(
        &self,
        issn: &str,
        api_key: Option<&str>,
    ) -> Result<Option<VenueRecord>, AppError> {
        let item = self.fetch_openalex_source_by_issn(issn, api_key).await?;
        Ok(item.and_then(|v| map_openalex_source(v, &Utc::now().to_rfc3339())))
    }

    async fn fetch_openalex_sources_search(
        &self,
        query: &str,
        per_page: usize,
        api_key: Option<&str>,
    ) -> Result<Vec<OpenAlexSourceItem>, AppError> {
        self.rate_limiter.wait_for_slot(ProviderId::OpenAlex).await;

        let base = self.endpoints.openalex_base_url.trim_end_matches('/');
        let mut url = Url::parse(&format!("{}/sources", base))
            .map_err(|e| AppError::Network(format!("Invalid OpenAlex base URL: {}", e)))?;
        url.query_pairs_mut()
            .append_pair("search", query.trim())
            .append_pair("per-page", &per_page.clamp(1, 50).to_string())
            .append_pair("mailto", POLITE_MAILTO);
        if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
            url.query_pairs_mut().append_pair("api_key", key);
        }

        debug!(url = %url, "Querying OpenAlex Sources API");
        let resp = self
            .client
            .get(url)
            .header("User-Agent", POLITE_USER_AGENT)
            .send()
            .await
            .map_err(|e| AppError::Network(format!("OpenAlex Sources request failed: {}", e)))?;

        if !resp.status().is_success() {
            return Err(AppError::Network(format!(
                "OpenAlex Sources returned HTTP {}",
                resp.status()
            )));
        }

        let parsed: OpenAlexSourcesResponse = resp
            .json()
            .await
            .map_err(|e| AppError::Network(format!("OpenAlex Sources JSON parse failed: {}", e)))?;
        Ok(parsed.results.unwrap_or_default())
    }

    async fn fetch_openalex_source_by_id(
        &self,
        source_id: &str,
        api_key: Option<&str>,
    ) -> Result<Option<OpenAlexSourceItem>, AppError> {
        let short_id = source_id
            .strip_prefix("https://openalex.org/")
            .unwrap_or(source_id)
            .trim();
        self.fetch_openalex_single_source(&format!("sources/{}", short_id), api_key, "source")
            .await
    }

    async fn fetch_openalex_source_by_issn(
        &self,
        issn: &str,
        api_key: Option<&str>,
    ) -> Result<Option<OpenAlexSourceItem>, AppError> {
        self.fetch_openalex_single_source(&format!("sources/issn:{}", issn.trim()), api_key, "ISSN")
            .await
    }

    async fn fetch_openalex_single_source(
        &self,
        path_suffix: &str,
        api_key: Option<&str>,
        context: &str,
    ) -> Result<Option<OpenAlexSourceItem>, AppError> {
        self.rate_limiter.wait_for_slot(ProviderId::OpenAlex).await;

        let base = self.endpoints.openalex_base_url.trim_end_matches('/');
        let mut url = Url::parse(&format!("{}/{}", base, path_suffix))
            .map_err(|e| AppError::Network(format!("Invalid OpenAlex {} URL: {}", context, e)))?;
        url.query_pairs_mut().append_pair("mailto", POLITE_MAILTO);
        if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
            url.query_pairs_mut().append_pair("api_key", key);
        }

        let resp = self
            .client
            .get(url)
            .header("User-Agent", POLITE_USER_AGENT)
            .send()
            .await
            .map_err(|e| AppError::Network(format!("OpenAlex {} lookup failed: {}", context, e)))?;

        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !resp.status().is_success() {
            return Err(AppError::Network(format!(
                "OpenAlex {} lookup returned HTTP {}",
                context,
                resp.status()
            )));
        }

        let item: OpenAlexSourceItem = resp.json().await.map_err(|e| {
            AppError::Network(format!("OpenAlex {} JSON parse failed: {}", context, e))
        })?;
        Ok(Some(item))
    }

    async fn fetch_crossref_year_article_count(
        &self,
        issn: &str,
        year: i32,
        end_date: &str,
    ) -> Result<i64, String> {
        self.rate_limiter.wait_for_slot(ProviderId::Crossref).await;

        let base = self.endpoints.crossref_base_url.trim_end_matches('/');
        let mut url = Url::parse(&format!("{}/journals/{}/works", base, issn.trim()))
            .map_err(|e| format!("Invalid Crossref works URL: {}", e))?;
        let filter_val = format!(
            "type:journal-article,from-pub-date:{}-01-01,until-pub-date:{}",
            year, end_date
        );
        url.query_pairs_mut()
            .append_pair("filter", &filter_val)
            .append_pair("rows", "0")
            .append_pair("mailto", POLITE_MAILTO);

        let resp = self
            .client
            .get(url)
            .header("User-Agent", POLITE_USER_AGENT)
            .send()
            .await
            .map_err(|e| format!("Crossref works request failed: {}", e))?;

        if !resp.status().is_success() {
            return Err(format!("Crossref works returned HTTP {}", resp.status()));
        }

        let parsed: CrossrefWorksCountResponse = resp
            .json()
            .await
            .map_err(|e| format!("Crossref works JSON parse failed: {}", e))?;
        parsed
            .message
            .and_then(|m| m.total_results)
            .ok_or_else(|| "Crossref works response omitted total-results.".to_string())
    }

    /// Searches Crossref Journals API (`{base}/journals?query=...`).
    pub async fn search_crossref_journals(
        &self,
        query: &str,
        rows: usize,
    ) -> Result<Vec<VenueRecord>, AppError> {
        self.rate_limiter.wait_for_slot(ProviderId::Crossref).await;

        let base = self.endpoints.crossref_base_url.trim_end_matches('/');
        let mut url = Url::parse(&format!("{}/journals", base))
            .map_err(|e| AppError::Network(format!("Invalid Crossref base URL: {}", e)))?;
        url.query_pairs_mut()
            .append_pair("query", query.trim())
            .append_pair("rows", &rows.clamp(1, 50).to_string())
            .append_pair("mailto", POLITE_MAILTO);

        debug!(url = %url, "Querying Crossref Journals API");
        let resp = self
            .client
            .get(url)
            .header("User-Agent", POLITE_USER_AGENT)
            .send()
            .await
            .map_err(|e| AppError::Network(format!("Crossref Journals request failed: {}", e)))?;

        if !resp.status().is_success() {
            return Err(AppError::Network(format!(
                "Crossref Journals returned HTTP {}",
                resp.status()
            )));
        }

        let parsed: CrossrefJournalsListResponse = resp
            .json()
            .await
            .map_err(|e| AppError::Network(format!("Crossref Journals parse failed: {}", e)))?;

        let now = Utc::now().to_rfc3339();
        Ok(parsed
            .message
            .and_then(|m| m.items)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|item| map_crossref_journal(item, &now))
            .collect())
    }

    /// Looks up a single journal by ISSN on Crossref (`{base}/journals/{issn}`).
    pub async fn lookup_crossref_by_issn(
        &self,
        issn: &str,
    ) -> Result<Option<VenueRecord>, AppError> {
        self.rate_limiter.wait_for_slot(ProviderId::Crossref).await;

        let base = self.endpoints.crossref_base_url.trim_end_matches('/');
        let mut url = Url::parse(&format!("{}/journals/{}", base, issn.trim()))
            .map_err(|e| AppError::Network(format!("Invalid Crossref ISSN URL: {}", e)))?;
        url.query_pairs_mut().append_pair("mailto", POLITE_MAILTO);

        let resp = self
            .client
            .get(url)
            .header("User-Agent", POLITE_USER_AGENT)
            .send()
            .await
            .map_err(|e| AppError::Network(format!("Crossref ISSN lookup failed: {}", e)))?;

        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !resp.status().is_success() {
            return Err(AppError::Network(format!(
                "Crossref ISSN lookup returned HTTP {}",
                resp.status()
            )));
        }

        let parsed: CrossrefJournalSingleResponse = resp
            .json()
            .await
            .map_err(|e| AppError::Network(format!("Crossref ISSN JSON parse failed: {}", e)))?;

        Ok(parsed
            .message
            .and_then(|item| map_crossref_journal(item, &Utc::now().to_rfc3339())))
    }

    /// Searches DOAJ Public API v4 (`{base}/search/journals/{query}`).
    pub async fn search_doaj_journals(
        &self,
        query: &str,
        page_size: usize,
    ) -> Result<Vec<VenueRecord>, AppError> {
        self.wait_for_doaj_slot().await;

        let base = self.endpoints.doaj_base_url.trim_end_matches('/');
        let mut url = Url::parse(base)
            .map_err(|e| AppError::Network(format!("Invalid DOAJ base URL: {}", e)))?;
        {
            let mut segs = url
                .path_segments_mut()
                .map_err(|_| AppError::Network("DOAJ base URL cannot be a base".into()))?;
            segs.push("search");
            segs.push("journals");
            segs.push(query.trim());
        }
        url.query_pairs_mut()
            .append_pair("page", "1")
            .append_pair("pageSize", &page_size.clamp(1, 50).to_string());

        debug!(url = %url, "Querying DOAJ Public API v4");
        let resp = self
            .client
            .get(url)
            .header("User-Agent", POLITE_USER_AGENT)
            .send()
            .await
            .map_err(|e| AppError::Network(format!("DOAJ search request failed: {}", e)))?;

        if !resp.status().is_success() {
            return Err(AppError::Network(format!(
                "DOAJ search returned HTTP {}",
                resp.status()
            )));
        }

        let parsed: DoajSearchResponse = resp
            .json()
            .await
            .map_err(|e| AppError::Network(format!("DOAJ JSON parse failed: {}", e)))?;

        let now = Utc::now().to_rfc3339();
        Ok(parsed
            .results
            .unwrap_or_default()
            .into_iter()
            .filter_map(|item| map_doaj_journal(item, &now))
            .collect())
    }

    /// Looks up a single journal by ISSN on DOAJ (`{base}/journals/{issn}`).
    pub async fn lookup_doaj_by_issn(&self, issn: &str) -> Result<Option<VenueRecord>, AppError> {
        self.wait_for_doaj_slot().await;

        let base = self.endpoints.doaj_base_url.trim_end_matches('/');
        let url = format!("{}/journals/{}", base, issn.trim());

        let resp = self
            .client
            .get(&url)
            .header("User-Agent", POLITE_USER_AGENT)
            .send()
            .await
            .map_err(|e| AppError::Network(format!("DOAJ ISSN lookup failed: {}", e)))?;

        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !resp.status().is_success() {
            return Err(AppError::Network(format!(
                "DOAJ ISSN lookup returned HTTP {}",
                resp.status()
            )));
        }

        let raw_val: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| AppError::Network(format!("DOAJ ISSN JSON parse failed: {}", e)))?;
        let now = Utc::now().to_rfc3339();

        // Support both direct DOAJ journal object ({ id, bibjson }) and search wrapper ({ results: [...] })
        if let Some(first) = raw_val
            .get("results")
            .and_then(|v| v.as_array())
            .and_then(|a| a.first())
        {
            if let Ok(item) = serde_json::from_value::<DoajJournalItem>(first.clone()) {
                return Ok(map_doaj_journal(item, &now));
            }
        }
        if let Ok(item) = serde_json::from_value::<DoajJournalItem>(raw_val) {
            return Ok(map_doaj_journal(item, &now));
        }

        Ok(None)
    }
}

// -----------------------------------------------------------------------------
// ISSN Helpers
// -----------------------------------------------------------------------------

pub(crate) fn normalize_issn_candidate(raw: &str) -> Option<String> {
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if clean.len() == 8
        && clean[..7].chars().all(|c| c.is_ascii_digit())
        && clean[7..8].chars().all(|c| c.is_ascii_digit() || c == 'X')
    {
        Some(format!("{}-{}", &clean[..4], &clean[4..8]))
    } else {
        None
    }
}

fn clean_str_opt(opt: Option<String>) -> Option<String> {
    opt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

// -----------------------------------------------------------------------------
// OpenAlex Sources DTOs & Mapper
// -----------------------------------------------------------------------------

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct OpenAlexSourcesResponse {
    results: Option<Vec<OpenAlexSourceItem>>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct OpenAlexApcPrice {
    price: Option<f64>,
    currency: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct OpenAlexSummaryStats {
    #[serde(rename = "2yr_mean_citedness")]
    two_yr_mean_citedness: Option<f64>,
    h_index: Option<i64>,
    i10_index: Option<i64>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct OpenAlexTopicItem {
    id: Option<String>,
    display_name: Option<String>,
    score: Option<f64>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct OpenAlexCountByYear {
    year: Option<i32>,
    works_count: Option<i64>,
    cited_by_count: Option<i64>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct OpenAlexSourceItem {
    id: String,
    display_name: Option<String>,
    issn_l: Option<String>,
    issn: Option<Vec<String>>,
    #[serde(rename = "type")]
    source_type: Option<String>,
    host_organization_name: Option<String>,
    country_code: Option<String>,
    homepage_url: Option<String>,
    is_oa: Option<bool>,
    is_in_doaj: Option<bool>,
    apc_prices: Option<Vec<OpenAlexApcPrice>>,
    apc_usd: Option<f64>,
    works_count: Option<i64>,
    cited_by_count: Option<i64>,
    summary_stats: Option<OpenAlexSummaryStats>,
    counts_by_year: Option<Vec<OpenAlexCountByYear>>,
    topics: Option<Vec<OpenAlexTopicItem>>,
    x_concepts: Option<Vec<OpenAlexTopicItem>>,
}

fn extract_openalex_ids(
    item: &OpenAlexSourceItem,
) -> (Option<String>, Option<String>, Option<String>) {
    let short_id = item
        .id
        .strip_prefix("https://openalex.org/")
        .unwrap_or(&item.id)
        .trim()
        .to_string();
    let oa_id = (!short_id.is_empty()).then_some(short_id);
    let issn_l = item.issn_l.as_deref().and_then(normalize_issn_candidate);
    let mut normalized_issns: Vec<String> = Vec::new();
    if let Some(ref raw_vec) = item.issn {
        for raw in raw_vec {
            if let Some(norm) = normalize_issn_candidate(raw) {
                if !normalized_issns.contains(&norm) {
                    normalized_issns.push(norm);
                }
            }
        }
    }
    let primary_issn = issn_l.or_else(|| normalized_issns.first().cloned());
    let eissn = normalized_issns
        .into_iter()
        .find(|i| Some(i) != primary_issn.as_ref());
    (oa_id, primary_issn, eissn)
}

fn ascii_fold_normalized(name: &str) -> String {
    let folded: String =
        name.chars()
            .map(|c| match c {
                'ā' | 'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'Ā' | 'Á' | 'À' | 'Â' | 'Ä' | 'Ã'
                | 'Å' => 'a',
                'ē' | 'é' | 'è' | 'ê' | 'ë' | 'Ē' | 'É' | 'È' | 'Ê' | 'Ë' => 'e',
                'ī' | 'í' | 'ì' | 'î' | 'ï' | 'Ī' | 'Í' | 'Ì' | 'Î' | 'Ï' => 'i',
                'ō' | 'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ø' | 'Ō' | 'Ó' | 'Ò' | 'Ô' | 'Ö' | 'Õ'
                | 'Ø' => 'o',
                'ū' | 'ú' | 'ù' | 'û' | 'ü' | 'Ū' | 'Ú' | 'Ù' | 'Û' | 'Ü' => 'u',
                'ñ' | 'Ñ' => 'n',
                'ç' | 'Ç' => 'c',
                _ => c,
            })
            .collect();
    normalize_venue_name(&folded)
}

fn find_matching_openalex_source(
    venue_name: &str,
    items: Vec<OpenAlexSourceItem>,
) -> Option<OpenAlexSourceItem> {
    let target_norm = normalize_venue_name(venue_name);
    let target_folded = ascii_fold_normalized(venue_name);
    if target_norm.is_empty() && target_folded.is_empty() {
        return None;
    }

    let mut folded_match: Option<OpenAlexSourceItem> = None;
    for item in items {
        let Some(ref display) = item.display_name else {
            continue;
        };
        if normalize_venue_name(display) == target_norm {
            return Some(item);
        }
        if folded_match.is_none() && ascii_fold_normalized(display) == target_folded {
            folded_match = Some(item);
        }
    }
    folded_match
}

fn extract_openalex_annual_stats(
    counts: &[OpenAlexCountByYear],
    start_year: Option<i32>,
    current_year: i32,
) -> Vec<AnnualPublicationStat> {
    let mut seen_years = HashSet::new();
    let mut stats = Vec::new();
    for entry in counts {
        let Some(year) = entry.year else {
            continue;
        };
        if year > current_year {
            continue;
        }
        if let Some(min_year) = start_year {
            if year < min_year {
                continue;
            }
        }
        if !seen_years.insert(year) {
            continue;
        }
        stats.push(AnnualPublicationStat {
            year,
            published_articles: entry.works_count,
            cited_by_count: entry.cited_by_count,
            partial_year: year == current_year,
            source: "OpenAlex".to_string(),
            status: if entry.works_count.is_some() {
                "ok".to_string()
            } else {
                "empty".to_string()
            },
            error: None,
        });
    }
    stats
}

fn map_openalex_source(item: OpenAlexSourceItem, now: &str) -> Option<VenueRecord> {
    let (oa_id_opt, primary_issn, eissn) = extract_openalex_ids(&item);
    let short_id = oa_id_opt?;
    let issn_l = item.issn_l.as_deref().and_then(normalize_issn_candidate);
    let name = clean_str_opt(item.display_name)?;

    let venue_type = match item
        .source_type
        .as_deref()
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "journal" => VenueType::Journal,
        "conference" => VenueType::Conference,
        "repository" => VenueType::Preprint,
        "book series" => VenueType::BookSeries,
        _ => VenueType::Unknown,
    };

    let is_oa = item.is_oa;
    let is_free_to_read = is_oa;
    let doaj_status = match item.is_in_doaj {
        Some(true) => Some("in_doaj".to_string()),
        Some(false) => Some("not_in_doaj".to_string()),
        None => None,
    };

    // Never invent APC values: only set when explicitly provided by OpenAlex.
    let apc_list = item.apc_prices.unwrap_or_default();
    let (apc_fee, is_free_to_publish, publication_route) =
        classify_openalex_route_and_fee(is_oa, venue_type, item.apc_usd, &apc_list, now);

    let mut topics: Vec<VenueTopic> = Vec::new();
    let raw_topics = item.topics.or(item.x_concepts).unwrap_or_default();
    let mut seen_topics = HashSet::new();
    for t in raw_topics.into_iter().take(12) {
        if let Some(tname) = clean_str_opt(t.display_name) {
            if seen_topics.insert(tname.to_ascii_lowercase()) {
                topics.push(VenueTopic {
                    id: clean_str_opt(t.id),
                    name: tname,
                    score: t.score,
                });
            }
        }
    }

    let metrics = if item.works_count.is_some()
        || item.cited_by_count.is_some()
        || item.summary_stats.is_some()
    {
        let stats = item.summary_stats.unwrap_or_default();
        Some(VenueMetrics {
            works_count: item.works_count,
            cited_by_count: item.cited_by_count,
            h_index: stats.h_index,
            i10_index: stats.i10_index,
            two_yr_mean_citedness: stats.two_yr_mean_citedness,
            metrics_source: Some("openalex".to_string()),
            ..Default::default()
        })
    } else {
        None
    };

    let source_url = format!("https://api.openalex.org/sources/{}", short_id);
    Some(VenueRecord {
        id: format!("oa_{}", short_id),
        name: name.clone(),
        normalized_name: normalize_venue_name(&name),
        venue_type,
        issn: primary_issn,
        eissn,
        issn_l,
        openalex_source_id: Some(short_id.clone()),
        publisher: clean_str_opt(item.host_organization_name),
        country_code: clean_str_opt(item.country_code),
        homepage_url: clean_str_opt(item.homepage_url),
        publication_route,
        is_open_access: is_oa,
        is_free_to_read,
        is_free_to_publish,
        apc_fee,
        fee_source_url: apc_fee_source_url(is_free_to_publish, &source_url),
        fee_last_verified_at: is_free_to_publish.map(|_| now.to_string()),
        doaj_status,
        verification_status: VerificationStatus::Unverified,
        sources_provenance: vec![VenueProvenanceEntry {
            source_name: "openalex".to_string(),
            source_record_id: Some(short_id),
            source_url: Some(source_url),
            fetched_at: now.to_string(),
        }],
        topics,
        metrics,
        created_at: now.to_string(),
        updated_at: now.to_string(),
        ..Default::default()
    })
}

fn apc_fee_source_url(known: Option<bool>, url: &str) -> Option<String> {
    known.map(|_| url.to_string())
}

fn classify_openalex_route_and_fee(
    is_oa: Option<bool>,
    venue_type: VenueType,
    apc_usd: Option<f64>,
    apc_prices: &[OpenAlexApcPrice],
    now: &str,
) -> (Option<FeeBreakdown>, Option<bool>, PublicationRoute) {
    let first_price = apc_prices.iter().find(|p| p.price.is_some());

    if let Some(usd) = apc_usd {
        if usd <= 0.0 {
            let fee = FeeBreakdown {
                label: Some("Article Processing Charge".to_string()),
                amount: Some(0.0),
                currency: Some("USD".to_string()),
                amount_usd_approx: Some(0.0),
                is_free: Some(true),
                source_name: Some("OpenAlex".to_string()),
                last_verified_at: Some(now.to_string()),
                ..Default::default()
            };
            let route = if venue_type == VenueType::Preprint {
                PublicationRoute::GreenOa
            } else if is_oa == Some(true) {
                PublicationRoute::DiamondOa
            } else {
                PublicationRoute::Unknown
            };
            return (Some(fee), Some(true), route);
        }

        let (amt, curr) = first_price
            .map(|p| (p.price, p.currency.clone()))
            .unwrap_or((Some(usd), Some("USD".to_string())));
        let fee = FeeBreakdown {
            label: Some("Article Processing Charge".to_string()),
            amount: amt,
            currency: curr,
            amount_usd_approx: Some(usd),
            is_free: Some(false),
            source_name: Some("OpenAlex".to_string()),
            last_verified_at: Some(now.to_string()),
            ..Default::default()
        };
        let route = match is_oa {
            Some(true) => PublicationRoute::GoldOa,
            Some(false) => PublicationRoute::Hybrid,
            None => PublicationRoute::Unknown,
        };
        return (Some(fee), Some(false), route);
    }

    if let Some(p) = first_price {
        let price = p.price.unwrap_or(0.0);
        let curr = p.currency.clone();
        let is_free = price <= 0.0;
        let usd_approx = if is_free {
            Some(0.0)
        } else if curr
            .as_deref()
            .map(|c| c.eq_ignore_ascii_case("USD"))
            .unwrap_or(false)
        {
            Some(price)
        } else {
            None
        };
        let fee = FeeBreakdown {
            label: Some("Article Processing Charge".to_string()),
            amount: Some(price),
            currency: curr,
            amount_usd_approx: usd_approx,
            is_free: Some(is_free),
            source_name: Some("OpenAlex".to_string()),
            last_verified_at: Some(now.to_string()),
            ..Default::default()
        };
        let route = if is_free && is_oa == Some(true) {
            PublicationRoute::DiamondOa
        } else if !is_free && is_oa == Some(true) {
            PublicationRoute::GoldOa
        } else if !is_free && is_oa == Some(false) {
            PublicationRoute::Hybrid
        } else {
            PublicationRoute::Unknown
        };
        return (Some(fee), Some(is_free), route);
    }

    let route = if venue_type == VenueType::Preprint {
        PublicationRoute::GreenOa
    } else if is_oa == Some(false) {
        PublicationRoute::Subscription
    } else {
        PublicationRoute::Unknown
    };
    (None, None, route)
}

// -----------------------------------------------------------------------------
// Crossref Journals DTOs & Mapper
// -----------------------------------------------------------------------------

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct CrossrefJournalsListResponse {
    message: Option<CrossrefJournalsListMessage>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct CrossrefJournalsListMessage {
    items: Option<Vec<CrossrefJournalItem>>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct CrossrefJournalSingleResponse {
    message: Option<CrossrefJournalItem>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct CrossrefWorksCountResponse {
    message: Option<CrossrefWorksCountMessage>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct CrossrefWorksCountMessage {
    #[serde(rename = "total-results")]
    total_results: Option<i64>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct CrossrefIssnType {
    value: Option<String>,
    #[serde(rename = "type")]
    issn_kind: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct CrossrefCounts {
    #[serde(rename = "current-dois")]
    current_dois: Option<i64>,
    #[serde(rename = "backfile-dois")]
    backfile_dois: Option<i64>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct CrossrefSubject {
    name: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct CrossrefJournalItem {
    title: Option<String>,
    publisher: Option<String>,
    #[serde(rename = "ISSN")]
    issn: Option<Vec<String>>,
    #[serde(rename = "issn-type")]
    issn_type: Option<Vec<CrossrefIssnType>>,
    counts: Option<CrossrefCounts>,
    subjects: Option<Vec<CrossrefSubject>>,
}

fn map_crossref_journal(item: CrossrefJournalItem, now: &str) -> Option<VenueRecord> {
    let name = clean_str_opt(item.title)?;
    let mut print_issn: Option<String> = None;
    let mut electronic_issn: Option<String> = None;
    let mut all_issns: Vec<String> = Vec::new();

    for entry in item.issn_type.unwrap_or_default() {
        if let Some(norm) = entry.value.as_deref().and_then(normalize_issn_candidate) {
            if !all_issns.contains(&norm) {
                all_issns.push(norm.clone());
            }
            match entry
                .issn_kind
                .as_deref()
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str()
            {
                "print" if print_issn.is_none() => print_issn = Some(norm),
                "electronic" if electronic_issn.is_none() => electronic_issn = Some(norm),
                _ => {}
            }
        }
    }

    for raw in item.issn.unwrap_or_default() {
        if let Some(norm) = normalize_issn_candidate(&raw) {
            if !all_issns.contains(&norm) {
                all_issns.push(norm);
            }
        }
    }

    let primary_issn = print_issn.or_else(|| all_issns.first().cloned());
    let eissn = electronic_issn.or_else(|| {
        all_issns
            .iter()
            .find(|i| Some(*i) != primary_issn.as_ref())
            .cloned()
    });
    let crossref_issn = primary_issn.clone().or_else(|| eissn.clone());

    let metrics = item.counts.map(|c| VenueMetrics {
        current_dois_count: c.current_dois,
        backfile_dois_count: c.backfile_dois,
        metrics_source: Some("crossref".to_string()),
        ..Default::default()
    });

    let topics: Vec<VenueTopic> = item
        .subjects
        .unwrap_or_default()
        .into_iter()
        .filter_map(|s| clean_str_opt(s.name))
        .map(|tname| VenueTopic {
            id: None,
            name: tname,
            score: None,
        })
        .collect();

    let source_url = crossref_issn
        .as_deref()
        .map(|i| format!("https://api.crossref.org/journals/{}", i));
    let id = crossref_issn
        .as_deref()
        .map(|i| format!("cr_{}", i))
        .unwrap_or_default();

    Some(VenueRecord {
        id,
        name: name.clone(),
        normalized_name: normalize_venue_name(&name),
        venue_type: VenueType::Journal,
        issn: primary_issn,
        eissn,
        crossref_issn: crossref_issn.clone(),
        publisher: clean_str_opt(item.publisher),
        publication_route: PublicationRoute::Unknown,
        verification_status: VerificationStatus::Unverified,
        sources_provenance: vec![VenueProvenanceEntry {
            source_name: "crossref".to_string(),
            source_record_id: crossref_issn,
            source_url,
            fetched_at: now.to_string(),
        }],
        topics,
        metrics,
        created_at: now.to_string(),
        updated_at: now.to_string(),
        ..Default::default()
    })
}

// -----------------------------------------------------------------------------
// DOAJ Public API v4 DTOs & Mapper
// -----------------------------------------------------------------------------

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajSearchResponse {
    results: Option<Vec<DoajJournalItem>>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajJournalItem {
    id: Option<String>,
    bibjson: Option<DoajBibjson>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajPublisher {
    name: Option<String>,
    country: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajRefs {
    journal: Option<String>,
    aims_scope: Option<String>,
    author_instructions: Option<String>,
    oa_statement: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajEditorial {
    review_process: Option<Vec<String>>,
    review_url: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajApcMax {
    currency: Option<String>,
    price: Option<f64>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajApc {
    has_apc: Option<bool>,
    max: Option<Vec<DoajApcMax>>,
    url: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajWaiver {
    has_waiver: Option<bool>,
    url: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajSubject {
    term: Option<String>,
    code: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DoajBibjson {
    title: Option<String>,
    pissn: Option<String>,
    eissn: Option<String>,
    publisher: Option<DoajPublisher>,
    #[serde(rename = "ref")]
    refs: Option<DoajRefs>,
    editorial: Option<DoajEditorial>,
    apc: Option<DoajApc>,
    waiver: Option<DoajWaiver>,
    subject: Option<Vec<DoajSubject>>,
}

fn map_doaj_journal(item: DoajJournalItem, now: &str) -> Option<VenueRecord> {
    let bib = item.bibjson?;
    let name = clean_str_opt(bib.title)?;
    let doaj_id = clean_str_opt(item.id);
    let pissn = bib.pissn.as_deref().and_then(normalize_issn_candidate);
    let eissn = bib.eissn.as_deref().and_then(normalize_issn_candidate);

    let (publisher, country_code) = match bib.publisher {
        Some(p) => (clean_str_opt(p.name), clean_str_opt(p.country)),
        None => (None, None),
    };

    let refs = bib.refs.unwrap_or_default();
    let homepage_url = clean_str_opt(refs.journal);
    let guidelines_url =
        clean_str_opt(refs.author_instructions).or_else(|| clean_str_opt(refs.aims_scope));

    let (peer_review_policy, editorial_board_url) = match bib.editorial {
        Some(ed) => {
            let proc_list = ed.review_process.unwrap_or_default();
            let policy = (!proc_list.is_empty()).then(|| proc_list.join(", "));
            (policy, clean_str_opt(ed.review_url))
        }
        None => (None, None),
    };

    let apc_info = bib.apc.unwrap_or_default();
    let apc_policy_url = clean_str_opt(apc_info.url);

    let (publication_route, is_free_to_publish, apc_fee) = match apc_info.has_apc {
        Some(false) => (
            PublicationRoute::DiamondOa,
            Some(true),
            Some(FeeBreakdown {
                label: Some("Article Processing Charge".to_string()),
                amount: Some(0.0),
                currency: None,
                amount_usd_approx: Some(0.0),
                is_free: Some(true),
                notes: Some("DOAJ reports no APC (Diamond Open Access).".to_string()),
                source_url: apc_policy_url.clone(),
                source_name: Some("DOAJ".to_string()),
                last_verified_at: Some(now.to_string()),
                ..Default::default()
            }),
        ),
        Some(true) => {
            let max_entry = apc_info.max.unwrap_or_default().into_iter().next();
            let (amount, currency) = match max_entry {
                Some(m) => (m.price, clean_str_opt(m.currency)),
                None => (None, None),
            };
            let usd_approx = match (amount, currency.as_deref()) {
                (Some(a), Some(c)) if c.eq_ignore_ascii_case("USD") => Some(a),
                _ => None,
            };
            (
                PublicationRoute::GoldOa,
                Some(false),
                Some(FeeBreakdown {
                    label: Some("Article Processing Charge".to_string()),
                    amount,
                    currency,
                    amount_usd_approx: usd_approx,
                    is_free: Some(false),
                    source_url: apc_policy_url.clone(),
                    source_name: Some("DOAJ".to_string()),
                    last_verified_at: Some(now.to_string()),
                    ..Default::default()
                }),
            )
        }
        None => (PublicationRoute::Unknown, None, None),
    };

    let waiver_policy = bib.waiver.and_then(|w| match w.has_waiver {
        Some(true) => Some(
            w.url
                .filter(|u| !u.trim().is_empty())
                .map(|u| format!("Fee waiver available ({})", u))
                .unwrap_or_else(|| "Fee waiver policy available (DOAJ)".to_string()),
        ),
        Some(false) => Some("No fee waiver reported (DOAJ)".to_string()),
        None => None,
    });

    let topics: Vec<VenueTopic> = bib
        .subject
        .unwrap_or_default()
        .into_iter()
        .filter_map(|s| {
            clean_str_opt(s.term).map(|term| VenueTopic {
                id: clean_str_opt(s.code),
                name: term,
                score: None,
            })
        })
        .collect();

    let source_url = doaj_id
        .as_deref()
        .map(|id| format!("https://doaj.org/api/journals/{}", id))
        .or_else(|| {
            pissn
                .as_deref()
                .or(eissn.as_deref())
                .map(|i| format!("https://doaj.org/api/journals/{}", i))
        });

    let id = doaj_id
        .as_deref()
        .map(|d| format!("doaj_{}", d))
        .unwrap_or_default();

    Some(VenueRecord {
        id,
        name: name.clone(),
        normalized_name: normalize_venue_name(&name),
        venue_type: VenueType::Journal,
        issn: pissn,
        eissn,
        doaj_id: doaj_id.clone(),
        publisher,
        country_code,
        homepage_url,
        guidelines_url,
        apc_policy_url: apc_policy_url.clone(),
        publication_route,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish,
        apc_fee,
        waiver_policy,
        fee_source_url: apc_policy_url,
        fee_last_verified_at: is_free_to_publish.map(|_| now.to_string()),
        verification_status: VerificationStatus::Unverified,
        doaj_status: Some("in_doaj".to_string()),
        peer_review_policy,
        editorial_board_url,
        sources_provenance: vec![VenueProvenanceEntry {
            source_name: "doaj".to_string(),
            source_record_id: doaj_id,
            source_url,
            fetched_at: now.to_string(),
        }],
        topics,
        created_at: now.to_string(),
        updated_at: now.to_string(),
        ..Default::default()
    })
}

// -----------------------------------------------------------------------------
// Bundled Template Venue Specs (Aligned with BUNDLED_TEMPLATE_SPECS + templates/)
// -----------------------------------------------------------------------------

pub(crate) struct BundledVenueSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub publisher: &'static str,
    pub country_code: Option<&'static str>,
    pub venue_type: VenueType,
    pub homepage_url: &'static str,
    pub guidelines_url: &'static str,
    pub submission_url: Option<&'static str>,
    pub apc_policy_url: Option<&'static str>,
    pub ethics_policy_url: Option<&'static str>,
    pub rss_feed_url: Option<&'static str>,
    pub publication_route: PublicationRoute,
    pub is_open_access: bool,
    pub is_free_to_read: bool,
    pub is_free_to_publish: Option<bool>,
    pub waiver_policy: Option<&'static str>,
    pub column_layout: &'static str,
    pub page_limit: Option<i32>,
    pub page_size: &'static str,
    pub margin_spec: &'static str,
    pub font_spec: &'static str,
    pub citation_style: &'static str,
    pub review_mode: &'static str,
    pub required_sections: &'static [&'static str],
    pub required_declarations: &'static [&'static str],
    pub topics: &'static [&'static str],
    pub fallback_guidelines: &'static str,
}

impl BundledVenueSpec {
    fn fee_breakdowns(
        &self,
        now: &str,
    ) -> (
        Option<FeeBreakdown>,
        Option<FeeBreakdown>,
        Option<FeeBreakdown>,
    ) {
        match self.id {
            "cvpr2025" | "iclr2025" | "neurips2025" | "icml2025" | "acl2025" => (
                Some(FeeBreakdown {
                    label: Some("Submission Fee".to_string()),
                    amount: Some(0.0),
                    currency: Some("USD".to_string()),
                    amount_usd_approx: Some(0.0),
                    is_free: Some(true),
                    notes: Some("No manuscript submission fee.".to_string()),
                    source_url: Some(self.guidelines_url.to_string()),
                    source_name: Some("Official Conference Guidelines".to_string()),
                    last_verified_at: Some(now.to_string()),
                    ..Default::default()
                }),
                Some(FeeBreakdown {
                    label: Some("Article Processing Charge".to_string()),
                    amount: Some(0.0),
                    currency: Some("USD".to_string()),
                    amount_usd_approx: Some(0.0),
                    is_free: Some(true),
                    notes: Some("Proceedings are Diamond OA with no per-article APC.".to_string()),
                    source_url: Some(self.guidelines_url.to_string()),
                    source_name: Some("Official Conference Guidelines".to_string()),
                    last_verified_at: Some(now.to_string()),
                    ..Default::default()
                }),
                Some(FeeBreakdown {
                    label: Some("Conference Registration".to_string()),
                    amount: None,
                    currency: None,
                    amount_usd_approx: None,
                    is_free: Some(false),
                    notes: Some(
                        "Conference registration is typically required for accepted papers; check official registration rates."
                            .to_string(),
                    ),
                    source_url: Some(self.homepage_url.to_string()),
                    source_name: Some("Official Conference Website".to_string()),
                    last_verified_at: Some(now.to_string()),
                    ..Default::default()
                }),
            ),
            "ieee_trans" => (
                Some(FeeBreakdown {
                    label: Some("Mandatory Submission / Publication Fee".to_string()),
                    amount: Some(0.0),
                    currency: Some("USD".to_string()),
                    amount_usd_approx: Some(0.0),
                    is_free: Some(true),
                    notes: Some(
                        "Traditional subscription track has $0 mandatory fee; optional Open Access APC and overlength page charges depend on specific Transactions title."
                            .to_string(),
                    ),
                    source_url: self.apc_policy_url.map(ToOwned::to_owned),
                    source_name: Some("IEEE Author Center".to_string()),
                    last_verified_at: Some(now.to_string()),
                    ..Default::default()
                }),
                None,
                None,
            ),
            "arxiv_preprint" => (
                None,
                Some(FeeBreakdown {
                    label: Some("Preprint Posting Fee".to_string()),
                    amount: Some(0.0),
                    currency: Some("USD".to_string()),
                    amount_usd_approx: Some(0.0),
                    is_free: Some(true),
                    notes: Some("arXiv preprint hosting is free to read and free to submit.".to_string()),
                    source_url: Some(self.guidelines_url.to_string()),
                    source_name: Some("arXiv".to_string()),
                    last_verified_at: Some(now.to_string()),
                    ..Default::default()
                }),
                None,
            ),
            _ => (None, None, None),
        }
    }
}

pub(crate) const BUNDLED_VENUES: [BundledVenueSpec; 7] = [
    BundledVenueSpec {
        id: "cvpr2025",
        name: "CVPR 2025 (IEEE/CVF)",
        publisher: "IEEE / Computer Vision Foundation",
        country_code: Some("US"),
        venue_type: VenueType::Conference,
        homepage_url: "https://cvpr.thecvf.com/",
        guidelines_url: "https://cvpr.thecvf.com/Conferences/2025/AuthorGuidelines",
        submission_url: Some("https://openreview.net/"),
        apc_policy_url: None,
        ethics_policy_url: Some("https://cvpr.thecvf.com/Conferences/2025/EthicsGuidelines"),
        rss_feed_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: true,
        is_free_to_read: true,
        is_free_to_publish: None, // Proceedings are free on CVF Open Access without APC, while conference registration applies
        waiver_policy: Some("Check CVPR diversity/student travel and registration grant programs."),
        column_layout: "Two-Column",
        page_limit: Some(8),
        page_size: "US Letter (8.5 × 11 in)",
        margin_spec: "Top 1.0in · Side 0.68in · Gutter 0.31in",
        font_spec: "10pt Times",
        citation_style: "Numeric [1]",
        review_mode: "Double-Blind (Line #s)",
        required_sections: &["Abstract", "Introduction", "Methodology", "Experiments", "Conclusion", "References"],
        required_declarations: &[],
        topics: &["Computer Vision", "Pattern Recognition", "Deep Learning", "Visual Perception", "Multimodal AI"],
        fallback_guidelines: include_str!("../../../../templates/cvpr2025/guidelines.md"),
    },
    BundledVenueSpec {
        id: "iclr2025",
        name: "ICLR 2025 (Conference)",
        publisher: "International Conference on Learning Representations",
        country_code: Some("US"),
        venue_type: VenueType::Conference,
        homepage_url: "https://iclr.cc/",
        guidelines_url: "https://iclr.cc/Conferences/2025/AuthorGuide",
        submission_url: Some("https://openreview.net/group?id=ICLR.cc/2025/Conference"),
        apc_policy_url: None,
        ethics_policy_url: Some("https://iclr.cc/public/CodeOfEthics"),
        rss_feed_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: true,
        is_free_to_read: true,
        is_free_to_publish: Some(true),
        waiver_policy: Some("Financial assistance grants available for attending authors."),
        column_layout: "Single-Column",
        page_limit: Some(10),
        page_size: "US Letter (8.5 × 11 in)",
        margin_spec: "Top 1.0in · Side 1.5in (5.5in body)",
        font_spec: "10pt Times",
        citation_style: "Author-Year (natbib)",
        review_mode: "Double-Blind (Header Banner)",
        required_sections: &["Abstract", "Introduction", "Methodology", "Experiments", "Conclusion", "References"],
        required_declarations: &[],
        topics: &["Machine Learning", "Representation Learning", "Deep Learning", "Reinforcement Learning", "Generative AI"],
        fallback_guidelines: include_str!("../../../../templates/iclr2025/guidelines.md"),
    },
    BundledVenueSpec {
        id: "neurips2025",
        name: "NeurIPS 2025 (Conference)",
        publisher: "Neural Information Processing Systems Foundation",
        country_code: Some("US"),
        venue_type: VenueType::Conference,
        homepage_url: "https://neurips.cc/",
        guidelines_url: "https://neurips.cc/Conferences/2025/CallForPapers",
        submission_url: Some("https://openreview.net/"),
        apc_policy_url: None,
        ethics_policy_url: Some("https://neurips.cc/public/EthicsGuidelines"),
        rss_feed_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: true,
        is_free_to_read: true,
        is_free_to_publish: None,
        waiver_policy: Some("Registration financial assistance available through NeurIPS Foundation."),
        column_layout: "Single-Column",
        page_limit: Some(9),
        page_size: "US Letter (8.5 × 11 in)",
        margin_spec: "Top 1.0in · Side 1.5in (5.5in body)",
        font_spec: "10pt Computer Modern",
        citation_style: "Author-Year (natbib)",
        review_mode: "Double-Blind (Checklist Required)",
        required_sections: &["Abstract", "Introduction", "Limitations", "Broader Impact", "Conclusion", "References"],
        required_declarations: &["ethics", "funding"],
        topics: &["Machine Learning", "Artificial Intelligence", "Statistical Learning", "Optimization", "Neuroscience"],
        fallback_guidelines: include_str!("../../../../templates/neurips2025/guidelines.md"),
    },
    BundledVenueSpec {
        id: "icml2025",
        name: "ICML 2025 (Conference)",
        publisher: "Proceedings of Machine Learning Research (PMLR)",
        country_code: Some("US"),
        venue_type: VenueType::Conference,
        homepage_url: "https://icml.cc/",
        guidelines_url: "https://icml.cc/Conferences/2025/AuthorInstructions",
        submission_url: Some("https://openreview.net/"),
        apc_policy_url: None,
        ethics_policy_url: Some("https://icml.cc/public/CodeOfEthics"),
        rss_feed_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: true,
        is_free_to_read: true,
        is_free_to_publish: None,
        waiver_policy: Some("ICML financial aid and diversity grants available."),
        column_layout: "Two-Column",
        page_limit: Some(8),
        page_size: "US Letter (8.5 × 11 in)",
        margin_spec: "Top 1.0in · Side 0.75in · Bottom 1.0in",
        font_spec: "10pt Computer Modern",
        citation_style: "Author-Year (natbib)",
        review_mode: "Double-Blind (Anonymous)",
        required_sections: &["Abstract", "Introduction", "Conclusion", "Impact Statement", "References"],
        required_declarations: &[],
        topics: &["Machine Learning", "Artificial Intelligence", "Theory", "Probabilistic Models", "Foundation Models"],
        fallback_guidelines: include_str!("../../../../templates/icml2025/guidelines.md"),
    },
    BundledVenueSpec {
        id: "acl2025",
        name: "ACL / EMNLP 2025 (ARR)",
        publisher: "Association for Computational Linguistics",
        country_code: Some("US"),
        venue_type: VenueType::Conference,
        homepage_url: "https://aclrollingreview.org/",
        guidelines_url: "https://aclrollingreview.org/cfp",
        submission_url: Some("https://openreview.net/group?id=aclweb.org/ACL/ARR"),
        apc_policy_url: None,
        ethics_policy_url: Some("https://www.aclweb.org/portal/content/acl-code-ethics"),
        rss_feed_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: true,
        is_free_to_read: true,
        is_free_to_publish: None,
        waiver_policy: Some("ACL D&I subsidies and student waivers available."),
        column_layout: "Two-Column",
        page_limit: Some(8),
        page_size: "A4 (210 × 297 mm)",
        margin_spec: "All Margins 2.5cm (A4)",
        font_spec: "11pt Times",
        citation_style: "Author-Year (acl_natbib)",
        review_mode: "Double-Blind (ARR Review)",
        required_sections: &["Abstract", "Introduction", "Limitations", "Conclusion", "References"],
        required_declarations: &["ethics"],
        topics: &["Natural Language Processing", "Computational Linguistics", "Large Language Models", "Information Extraction", "Dialogue"],
        fallback_guidelines: include_str!("../../../../templates/acl2025/guidelines.md"),
    },
    BundledVenueSpec {
        id: "ieee_trans",
        name: "IEEE Transactions (Journal)",
        publisher: "IEEE",
        country_code: Some("US"),
        venue_type: VenueType::Journal,
        homepage_url: "https://journals.ieeeauthorcenter.ieee.org/",
        guidelines_url: "https://journals.ieeeauthorcenter.ieee.org/create-your-ieee-journal-article/",
        submission_url: Some("https://ieee.atyponrex.com/"),
        apc_policy_url: Some("https://open.ieee.org/for-authors/publishing-options/"),
        ethics_policy_url: Some("https://journals.ieeeauthorcenter.ieee.org/become-an-ieee-journal-author/publishing-ethics/"),
        rss_feed_url: None,
        publication_route: PublicationRoute::Hybrid,
        is_open_access: false,
        is_free_to_read: false,
        is_free_to_publish: Some(true), // Traditional subscription option has $0 mandatory APC
        waiver_policy: Some("IEEE Open Access waivers/discounts depend on institutional agreements and Research4Life."),
        column_layout: "Two-Column",
        page_limit: Some(12),
        page_size: "US Letter (8.5 × 11 in)",
        margin_spec: "Top 0.75in · Side 0.625in · Bottom 1.0in",
        font_spec: "10pt Times",
        citation_style: "Numeric [1]",
        review_mode: "Single-Blind Peer Review (IEEEtran)",
        required_sections: &["Abstract", "Introduction", "Methodology", "Results", "Conclusion", "References"],
        required_declarations: &["funding", "conflict_of_interest"],
        topics: &["Electrical Engineering", "Computer Engineering", "Signal Processing", "Control Systems", "Communications"],
        fallback_guidelines: include_str!("../../../../templates/ieee_trans/guidelines.md"),
    },
    BundledVenueSpec {
        id: "arxiv_preprint",
        name: "arXiv Preprint (Clean Article)",
        publisher: "Cornell University / arXiv",
        country_code: Some("US"),
        venue_type: VenueType::Preprint,
        homepage_url: "https://arxiv.org/",
        guidelines_url: "https://info.arxiv.org/help/submit/index.html",
        submission_url: Some("https://arxiv.org/submit"),
        apc_policy_url: None,
        ethics_policy_url: Some("https://info.arxiv.org/help/policies/index.html"),
        rss_feed_url: Some("https://rss.arxiv.org/rss/cs"),
        publication_route: PublicationRoute::GreenOa,
        is_open_access: true,
        is_free_to_read: true,
        is_free_to_publish: Some(true),
        waiver_policy: Some("Completely free to submit and read; no fees."),
        column_layout: "Single-Column",
        page_limit: None,
        page_size: "US Letter (8.5 × 11 in)",
        margin_spec: "All Margins 1.0in (6.5in body)",
        font_spec: "11pt Computer Modern",
        citation_style: "Author-Year (natbib)",
        review_mode: "Open Preprint (Moderation)",
        required_sections: &["Abstract", "Introduction", "Conclusion", "References"],
        required_declarations: &[],
        topics: &["Computer Science", "Mathematics", "Physics", "Quantitative Biology", "Statistics"],
        fallback_guidelines: include_str!("../../../../templates/arxiv_preprint/guidelines.md"),
    },
];

pub(crate) fn find_bundled_venue_spec(bundled_id: &str) -> Option<&'static BundledVenueSpec> {
    BUNDLED_VENUES.iter().find(|s| s.id == bundled_id)
}

fn load_bundled_guidelines_markdown(template_id: &str, embedded_fallback: &str) -> String {
    let candidates = [
        PathBuf::from("templates")
            .join(template_id)
            .join("guidelines.md"),
        PathBuf::from("..")
            .join("templates")
            .join(template_id)
            .join("guidelines.md"),
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("templates")
            .join(template_id)
            .join("guidelines.md"),
    ];
    for p in candidates {
        if let Ok(content) = std::fs::read_to_string(&p) {
            if !content.trim().is_empty() {
                return content;
            }
        }
    }
    embedded_fallback.to_string()
}

// -----------------------------------------------------------------------------
// Curated Publishing Directory Venues (Verified Indian + CS/AI/Science Targets)
// -----------------------------------------------------------------------------

struct CuratedDirectoryVenueSpec {
    id: &'static str,
    name: &'static str,
    issn: Option<&'static str>,
    publisher: &'static str,
    country_code: Option<&'static str>,
    homepage_url: &'static str,
    apc_policy_url: Option<&'static str>,
    publication_route: PublicationRoute,
    is_open_access: Option<bool>,
    is_free_to_read: Option<bool>,
    is_free_to_publish: Option<bool>,
    known_apc_usd: Option<f64>,
    fee_source_name: Option<&'static str>,
    fee_notes: Option<&'static str>,
    waiver_policy: Option<&'static str>,
    topics: &'static [&'static str],
}

fn build_curated_directory_venue(spec: &CuratedDirectoryVenueSpec, now: &str) -> VenueRecord {
    let policy_url = spec.apc_policy_url.unwrap_or(spec.homepage_url).to_string();
    let (submission_fee, apc_fee, fee_source_url, fee_last_verified_at) = match spec.known_apc_usd {
        Some(usd) if usd <= 0.0 => (
            None,
            Some(FeeBreakdown {
                label: Some("Article Processing Charge".to_string()),
                amount: Some(0.0),
                currency: Some("USD".to_string()),
                amount_usd_approx: Some(0.0),
                is_free: Some(true),
                notes: spec.fee_notes.map(ToOwned::to_owned),
                source_url: Some(policy_url.clone()),
                source_name: spec.fee_source_name.map(ToOwned::to_owned),
                last_verified_at: Some(now.to_string()),
                ..Default::default()
            }),
            Some(policy_url.clone()),
            Some(now.to_string()),
        ),
        Some(usd) => (
            None,
            Some(FeeBreakdown {
                label: Some("Article Processing Charge".to_string()),
                amount: Some(usd),
                currency: Some("USD".to_string()),
                amount_usd_approx: Some(usd),
                is_free: Some(false),
                billing_unit: Some("per_article".to_string()),
                notes: spec.fee_notes.map(ToOwned::to_owned),
                source_url: Some(policy_url.clone()),
                source_name: spec.fee_source_name.map(ToOwned::to_owned),
                last_verified_at: Some(now.to_string()),
                ..Default::default()
            }),
            Some(policy_url.clone()),
            Some(now.to_string()),
        ),
        None if spec.publication_route == PublicationRoute::Hybrid
            && spec.is_free_to_publish == Some(true) =>
        {
            (
                Some(FeeBreakdown {
                    label: Some("Mandatory Submission / Publication Fee".to_string()),
                    amount: Some(0.0),
                    currency: Some("USD".to_string()),
                    amount_usd_approx: Some(0.0),
                    is_free: Some(true),
                    notes: spec.fee_notes.map(ToOwned::to_owned),
                    source_url: Some(policy_url.clone()),
                    source_name: spec.fee_source_name.map(ToOwned::to_owned),
                    last_verified_at: Some(now.to_string()),
                    ..Default::default()
                }),
                None,
                Some(policy_url.clone()),
                Some(now.to_string()),
            )
        }
        None => (None, None, None, None),
    };

    VenueRecord {
        id: spec.id.to_string(),
        name: spec.name.to_string(),
        normalized_name: normalize_venue_name(spec.name),
        venue_type: VenueType::Journal,
        issn: spec.issn.map(ToOwned::to_owned),
        publisher: Some(spec.publisher.to_string()),
        country_code: spec.country_code.map(ToOwned::to_owned),
        homepage_url: Some(spec.homepage_url.to_string()),
        apc_policy_url: spec.apc_policy_url.map(ToOwned::to_owned),
        publication_route: spec.publication_route,
        is_open_access: spec.is_open_access,
        is_free_to_read: spec.is_free_to_read,
        is_free_to_publish: spec.is_free_to_publish,
        submission_fee,
        apc_fee,
        waiver_policy: spec.waiver_policy.map(ToOwned::to_owned),
        fee_source_url,
        fee_last_verified_at,
        verification_status: VerificationStatus::Unverified,
        sources_provenance: vec![VenueProvenanceEntry {
            source_name: "curated_publishing_directory".to_string(),
            source_record_id: Some(spec.id.to_string()),
            source_url: Some(spec.homepage_url.to_string()),
            fetched_at: now.to_string(),
        }],
        topics: spec
            .topics
            .iter()
            .map(|t| VenueTopic {
                id: None,
                name: (*t).to_string(),
                score: Some(1.0),
            })
            .collect(),
        created_at: now.to_string(),
        updated_at: now.to_string(),
        ..Default::default()
    }
}

const CURATED_DIRECTORY_VENUES: [CuratedDirectoryVenueSpec; 25] = [
    // Verified Free Indian Journals (CSIR-NIScPR, ICMR, INSA, IAS/Springer)
    CuratedDirectoryVenueSpec {
        id: "dir_in_ijems",
        name: "Indian Journal of Engineering and Materials Sciences",
        issn: None,
        publisher: "CSIR-NIScPR",
        country_code: Some("IN"),
        homepage_url: "https://or.niscpr.res.in/",
        apc_policy_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(true),
        known_apc_usd: Some(0.0),
        fee_source_name: Some("CSIR-NIScPR"),
        fee_notes: Some("CSIR-NIScPR Diamond Open Access policy: no author processing or submission charges."),
        waiver_policy: Some("Free to read and free to publish under CSIR-NIScPR policy."),
        topics: &["National (India)", "Engineering", "Materials Science"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_in_ijbb",
        name: "Indian Journal of Biochemistry and Biophysics",
        issn: None,
        publisher: "CSIR-NIScPR",
        country_code: Some("IN"),
        homepage_url: "https://or.niscpr.res.in/",
        apc_policy_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(true),
        known_apc_usd: Some(0.0),
        fee_source_name: Some("CSIR-NIScPR"),
        fee_notes: Some("CSIR-NIScPR Diamond Open Access policy: no author processing or submission charges."),
        waiver_policy: Some("Free to read and free to publish under CSIR-NIScPR policy."),
        topics: &["National (India)", "Biochemistry", "Biophysics"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_in_ijeb",
        name: "Indian Journal of Experimental Biology",
        issn: None,
        publisher: "CSIR-NIScPR",
        country_code: Some("IN"),
        homepage_url: "https://or.niscpr.res.in/",
        apc_policy_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(true),
        known_apc_usd: Some(0.0),
        fee_source_name: Some("CSIR-NIScPR"),
        fee_notes: Some("CSIR-NIScPR Diamond Open Access policy: no author processing or submission charges."),
        waiver_policy: Some("Free to read and free to publish under CSIR-NIScPR policy."),
        topics: &["National (India)", "Experimental Biology", "Life Sciences"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_in_ijmr",
        name: "Indian Journal of Medical Research",
        issn: None,
        publisher: "ICMR",
        country_code: Some("IN"),
        homepage_url: "https://ijmr.org.in/",
        apc_policy_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(true),
        known_apc_usd: Some(0.0),
        fee_source_name: Some("ICMR"),
        fee_notes: Some("ICMR Diamond Open Access policy: no author submission or publication charges."),
        waiver_policy: Some("Free to read and free to publish under ICMR policy."),
        topics: &["National (India)", "Medical Research", "Biomedical Sciences"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_in_pinsa",
        name: "Proceedings of the Indian National Science Academy",
        issn: None,
        publisher: "INSA",
        country_code: Some("IN"),
        homepage_url: "https://insaindia.res.in/journals/",
        apc_policy_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(true),
        known_apc_usd: Some(0.0),
        fee_source_name: Some("INSA"),
        fee_notes: Some("INSA Diamond Open Access policy: no author processing charges."),
        waiver_policy: Some("Free to read and free to publish under INSA policy."),
        topics: &["National (India)", "Multidisciplinary Science", "Engineering"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_in_sadhana",
        name: "Sādhanā",
        issn: None,
        publisher: "Springer / Indian Academy of Sciences",
        country_code: Some("IN"),
        homepage_url: "https://link.springer.com/journal/12046",
        apc_policy_url: None,
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("Indian Academy of Sciences / Springer"),
        fee_notes: Some("Hybrid model: traditional subscription publication has $0 mandatory author fee; optional OA APC applies only if OA is chosen."),
        waiver_policy: Some("No mandatory author fee on subscription track under Indian Academy of Sciences policy."),
        topics: &["National (India)", "Computer Science", "Engineering"],
    },
    // Key Free & Hybrid CS / AI / Science Target Journals
    CuratedDirectoryVenueSpec {
        id: "dir_cs_jmlr",
        name: "Journal of Machine Learning Research",
        issn: None,
        publisher: "JMLR",
        country_code: None,
        homepage_url: "https://jmlr.org/",
        apc_policy_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(true),
        known_apc_usd: Some(0.0),
        fee_source_name: Some("JMLR"),
        fee_notes: Some("Diamond Open Access: free to read and free to publish with no APC."),
        waiver_policy: Some("Diamond OA; no fees charged to authors or readers."),
        topics: &["Computer Science", "Artificial Intelligence", "Machine Learning"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_tmlr",
        name: "Transactions on Machine Learning Research",
        issn: None,
        publisher: "JMLR / TMLR",
        country_code: None,
        homepage_url: "https://jmlr.org/tmlr/",
        apc_policy_url: None,
        publication_route: PublicationRoute::DiamondOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(true),
        known_apc_usd: Some(0.0),
        fee_source_name: Some("TMLR"),
        fee_notes: Some("Diamond Open Access: free to read and free to publish with no APC."),
        waiver_policy: Some("Diamond OA; no fees charged to authors or readers."),
        topics: &["Computer Science", "Artificial Intelligence", "Machine Learning"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_ieee_access",
        name: "IEEE Access",
        issn: Some("2169-3536"),
        publisher: "IEEE",
        country_code: None,
        homepage_url: "https://ieeeaccess.ieee.org/",
        apc_policy_url: Some("https://open.ieee.org/for-authors/article-processing-charges/"),
        publication_route: PublicationRoute::GoldOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(false),
        known_apc_usd: Some(2160.0),
        fee_source_name: Some("IEEE Open"),
        fee_notes: Some("IEEE Access Gold Open Access APC per official IEEE APC schedule (verify current rate before submission)."),
        waiver_policy: Some("IEEE Open Access waivers/discounts depend on institutional agreements and Research4Life."),
        topics: &["Computer Science", "Artificial Intelligence", "Electrical Engineering"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_ieee_tai",
        name: "IEEE Transactions on Artificial Intelligence",
        issn: None,
        publisher: "IEEE",
        country_code: None,
        homepage_url: "https://ieeexplore.ieee.org/",
        apc_policy_url: Some("https://open.ieee.org/for-authors/publishing-options/"),
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("IEEE Author Center"),
        fee_notes: Some("Traditional subscription track has $0 mandatory author fee; optional OA APC applies only if OA is chosen."),
        waiver_policy: Some("IEEE Open Access waivers/discounts depend on institutional agreements and Research4Life."),
        topics: &["Computer Science", "Artificial Intelligence"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_ieee_tnnls",
        name: "IEEE Transactions on Neural Networks and Learning Systems",
        issn: None,
        publisher: "IEEE",
        country_code: None,
        homepage_url: "https://ieeexplore.ieee.org/",
        apc_policy_url: Some("https://open.ieee.org/for-authors/publishing-options/"),
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("IEEE Author Center"),
        fee_notes: Some("Traditional subscription track has $0 mandatory author fee; optional OA APC applies only if OA is chosen."),
        waiver_policy: Some("IEEE Open Access waivers/discounts depend on institutional agreements and Research4Life."),
        topics: &["Computer Science", "Artificial Intelligence", "Neural Networks"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_ieee_tc",
        name: "IEEE Transactions on Computers",
        issn: None,
        publisher: "IEEE",
        country_code: None,
        homepage_url: "https://ieeexplore.ieee.org/",
        apc_policy_url: Some("https://open.ieee.org/for-authors/publishing-options/"),
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("IEEE Author Center"),
        fee_notes: Some("Traditional subscription track has $0 mandatory author fee; optional OA APC applies only if OA is chosen."),
        waiver_policy: Some("IEEE Open Access waivers/discounts depend on institutional agreements and Research4Life."),
        topics: &["Computer Science", "Artificial Intelligence", "Computer Systems"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_ieee_tse",
        name: "IEEE Transactions on Software Engineering",
        issn: None,
        publisher: "IEEE",
        country_code: None,
        homepage_url: "https://ieeexplore.ieee.org/",
        apc_policy_url: Some("https://open.ieee.org/for-authors/publishing-options/"),
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("IEEE Author Center"),
        fee_notes: Some("Traditional subscription track has $0 mandatory author fee; optional OA APC applies only if OA is chosen."),
        waiver_policy: Some("IEEE Open Access waivers/discounts depend on institutional agreements and Research4Life."),
        topics: &["Computer Science", "Artificial Intelligence", "Software Engineering"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_ieee_tcyb",
        name: "IEEE Transactions on Cybernetics",
        issn: None,
        publisher: "IEEE",
        country_code: None,
        homepage_url: "https://ieeexplore.ieee.org/",
        apc_policy_url: Some("https://open.ieee.org/for-authors/publishing-options/"),
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("IEEE Author Center"),
        fee_notes: Some("Traditional subscription track has $0 mandatory author fee; optional OA APC applies only if OA is chosen."),
        waiver_policy: Some("IEEE Open Access waivers/discounts depend on institutional agreements and Research4Life."),
        topics: &["Computer Science", "Artificial Intelligence", "Cybernetics"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_eswa",
        name: "Expert Systems with Applications",
        issn: None,
        publisher: "Elsevier",
        country_code: None,
        homepage_url: "https://www.sciencedirect.com/journal/expert-systems-with-applications",
        apc_policy_url: None,
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("Elsevier"),
        fee_notes: Some("Hybrid model: subscription publishing has $0 mandatory author fee; optional Open Access APC applies only if OA is chosen."),
        waiver_policy: Some("Check ScienceDirect journal page for institutional OA agreements."),
        topics: &["Computer Science", "Artificial Intelligence", "Expert Systems"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_kbs",
        name: "Knowledge-Based Systems",
        issn: None,
        publisher: "Elsevier",
        country_code: None,
        homepage_url: "https://www.sciencedirect.com/journal/knowledge-based-systems",
        apc_policy_url: None,
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("Elsevier"),
        fee_notes: Some("Hybrid model: subscription publishing has $0 mandatory author fee; optional Open Access APC applies only if OA is chosen."),
        waiver_policy: Some("Check ScienceDirect journal page for institutional OA agreements."),
        topics: &["Computer Science", "Artificial Intelligence", "Knowledge Engineering"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_neurocomputing",
        name: "Neurocomputing",
        issn: None,
        publisher: "Elsevier",
        country_code: None,
        homepage_url: "https://www.sciencedirect.com/journal/neurocomputing",
        apc_policy_url: None,
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("Elsevier"),
        fee_notes: Some("Hybrid model: subscription publishing has $0 mandatory author fee; optional Open Access APC applies only if OA is chosen."),
        waiver_policy: Some("Check ScienceDirect journal page for institutional OA agreements."),
        topics: &["Computer Science", "Artificial Intelligence", "Neural Computation"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_pattern_recognition",
        name: "Pattern Recognition",
        issn: None,
        publisher: "Elsevier",
        country_code: None,
        homepage_url: "https://www.sciencedirect.com/journal/pattern-recognition",
        apc_policy_url: None,
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("Elsevier"),
        fee_notes: Some("Hybrid model: subscription publishing has $0 mandatory author fee; optional Open Access APC applies only if OA is chosen."),
        waiver_policy: Some("Check ScienceDirect journal page for institutional OA agreements."),
        topics: &["Computer Science", "Artificial Intelligence", "Pattern Recognition"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_applied_soft_computing",
        name: "Applied Soft Computing",
        issn: None,
        publisher: "Elsevier",
        country_code: None,
        homepage_url: "https://www.sciencedirect.com/journal/applied-soft-computing",
        apc_policy_url: None,
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("Elsevier"),
        fee_notes: Some("Hybrid model: subscription publishing has $0 mandatory author fee; optional Open Access APC applies only if OA is chosen."),
        waiver_policy: Some("Check ScienceDirect journal page for institutional OA agreements."),
        topics: &["Computer Science", "Artificial Intelligence", "Soft Computing"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_information_sciences",
        name: "Information Sciences",
        issn: None,
        publisher: "Elsevier",
        country_code: None,
        homepage_url: "https://www.sciencedirect.com/journal/information-sciences",
        apc_policy_url: None,
        publication_route: PublicationRoute::Hybrid,
        is_open_access: Some(false),
        is_free_to_read: Some(false),
        is_free_to_publish: Some(true),
        known_apc_usd: None,
        fee_source_name: Some("Elsevier"),
        fee_notes: Some("Hybrid model: subscription publishing has $0 mandatory author fee; optional Open Access APC applies only if OA is chosen."),
        waiver_policy: Some("Check ScienceDirect journal page for institutional OA agreements."),
        topics: &["Computer Science", "Artificial Intelligence", "Information Science"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_cs_aij",
        name: "Artificial Intelligence",
        issn: None,
        publisher: "Elsevier",
        country_code: None,
        homepage_url: "https://www.sciencedirect.com/journal/artificial-intelligence",
        apc_policy_url: None,
        publication_route: PublicationRoute::Unknown,
        is_open_access: None,
        is_free_to_read: None,
        is_free_to_publish: None,
        known_apc_usd: None,
        fee_source_name: None,
        fee_notes: None,
        waiver_policy: None,
        topics: &["Computer Science", "Artificial Intelligence"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_sci_srep",
        name: "Scientific Reports",
        issn: None,
        publisher: "Springer Nature",
        country_code: None,
        homepage_url: "https://www.nature.com/srep/",
        apc_policy_url: None,
        publication_route: PublicationRoute::GoldOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(false),
        known_apc_usd: None,
        fee_source_name: None,
        fee_notes: None,
        waiver_policy: Some("Check Springer Nature OA waivers and institutional agreements."),
        topics: &["Computer Science", "Artificial Intelligence", "Multidisciplinary Science"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_sci_plos_one",
        name: "PLOS ONE",
        issn: None,
        publisher: "PLOS",
        country_code: None,
        homepage_url: "https://journals.plos.org/plosone/",
        apc_policy_url: None,
        publication_route: PublicationRoute::GoldOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(false),
        known_apc_usd: None,
        fee_source_name: None,
        fee_notes: None,
        waiver_policy: Some("PLOS Publication Fee Assistance and country-group waivers available."),
        topics: &["Computer Science", "Artificial Intelligence", "Multidisciplinary Science"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_sci_sensors",
        name: "Sensors",
        issn: None,
        publisher: "MDPI",
        country_code: None,
        homepage_url: "https://www.mdpi.com/journal/sensors",
        apc_policy_url: None,
        publication_route: PublicationRoute::GoldOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(false),
        known_apc_usd: None,
        fee_source_name: None,
        fee_notes: None,
        waiver_policy: Some("Check MDPI Institutional Open Access Program (IOAP) and waiver policy."),
        topics: &["Computer Science", "Artificial Intelligence", "Sensors & Instrumentation"],
    },
    CuratedDirectoryVenueSpec {
        id: "dir_sci_applsci",
        name: "Applied Sciences",
        issn: None,
        publisher: "MDPI",
        country_code: None,
        homepage_url: "https://www.mdpi.com/journal/applsci",
        apc_policy_url: None,
        publication_route: PublicationRoute::GoldOa,
        is_open_access: Some(true),
        is_free_to_read: Some(true),
        is_free_to_publish: Some(false),
        known_apc_usd: None,
        fee_source_name: None,
        fee_notes: None,
        waiver_policy: Some("Check MDPI Institutional Open Access Program (IOAP) and waiver policy."),
        topics: &["Computer Science", "Artificial Intelligence", "Applied Sciences"],
    },
];
