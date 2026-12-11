use chrono::{Duration as ChronoDuration, Utc};
use futures_util::{stream, StreamExt};
use serde_json::Value;
use std::collections::HashSet;
use std::time::{Duration, Instant};
use uuid::Uuid;

use crate::academic_sources::providers::arxiv::parse_arxiv_atom_feed;
use crate::database::Database;
use crate::domain::pdf_workspace::{
    PdfAvailabilityStatus, PdfCandidate, PdfResolutionResult, SourceAttemptDiagnostic,
};
use crate::errors::AppError;
use crate::repositories::pdf_workspace_repo::{
    DoiCacheRecord, PaperResolutionContext, PdfWorkspaceRepository, RetrievalStateRecord,
};
use crate::scrapers::url_guard::UrlGuard;
use crate::services::candidate_verifier::{CandidateVerifier, ProbeRestrictionClass};

const POSITIVE_CACHE_HOURS: i64 = 48;
const NEGATIVE_CACHE_HOURS: i64 = 12;
const DOI_CACHE_DAYS: i64 = 14;
const EARLY_EXIT_CONFIDENCE_THRESHOLD: f64 = 75.0;
const USER_AGENT_RESOLVER: &str =
    "InfinityResearcher/0.2.0 (Desktop; Lawful OA Resolver; mailto:research@infinityresearcher.org)";

/// Optional API credentials loaded from user settings to unlock higher quotas and broader repositories.
#[derive(Debug, Clone, Default)]
pub struct ResolverApiKeys {
    pub openalex_api_key: Option<String>,
    pub semantic_scholar_api_key: Option<String>,
    pub core_api_key: Option<String>,
    pub unpaywall_email: Option<String>,
}

/// Runtime options controlling cache reuse, authenticated aggregator keys, and institutional proxy formatting.
#[derive(Debug, Clone, Default)]
pub struct ResolutionOptions {
    pub force_refresh: bool,
    pub public_only: bool,
    pub excluded_urls: HashSet<String>,
    pub api_keys: ResolverApiKeys,
    pub institutional_proxy_url: Option<String>,
}

/// Discovered PDF candidate together with optional metadata used for bibliographic verification.
#[derive(Debug, Clone)]
pub struct CandidateRecord {
    pub candidate: PdfCandidate,
    pub candidate_title: Option<String>,
    pub bibliographic_score: Option<f64>,
}

pub struct PdfResolverService;

impl PdfResolverService {
    /// Resolves PDF availability for a library paper using default options.
    pub async fn resolve_for_paper(
        db: &Database,
        client: &reqwest::Client,
        paper_id: &str,
    ) -> Result<PdfResolutionResult, AppError> {
        Self::resolve_for_paper_with_options(db, client, paper_id, ResolutionOptions::default())
            .await
    }

    /// Resolves PDF availability for a library paper using full bibliographic context and options.
    pub async fn resolve_for_paper_with_options(
        db: &Database,
        client: &reqwest::Client,
        paper_id: &str,
        options: ResolutionOptions,
    ) -> Result<PdfResolutionResult, AppError> {
        let ctx = {
            let conn = db.lock()?;
            PdfWorkspaceRepository::get_paper_resolution_context(&conn, paper_id).map_err(|e| {
                AppError::Internal(format!("Failed to fetch paper {}: {}", paper_id, e))
            })?
        };

        Self::resolve_with_context(Some(db), client, ctx, options).await
    }

    /// Resolves PDF availability given bibliographic attributes (compatible wrapper for stateless callers).
    #[allow(clippy::too_many_arguments)]
    pub async fn resolve_with_metadata(
        db_opt: Option<&Database>,
        client: &reqwest::Client,
        paper_id: &str,
        title: &str,
        canonical_doi: Option<&str>,
        primary_landing_url: Option<&str>,
        direct_pdf_url: Option<&str>,
        local_pdf_path: Option<&str>,
        is_open_access_hint: bool,
    ) -> Result<PdfResolutionResult, AppError> {
        let ctx = PaperResolutionContext {
            paper_id: paper_id.to_string(),
            title: title.to_string(),
            canonical_doi: canonical_doi.map(str::to_string),
            primary_landing_url: primary_landing_url.map(str::to_string),
            pdf_url: direct_pdf_url.map(str::to_string),
            local_pdf_path: local_pdf_path.map(str::to_string),
            is_open_access: is_open_access_hint,
            authors: Vec::new(),
            publication_year: None,
        };
        Self::resolve_with_context(db_opt, client, ctx, ResolutionOptions::default()).await
    }

    /// Executes the 5-Phase lawful PDF resolution, alternative preprint/IR recovery, and scoring pipeline.
    pub async fn resolve_with_context(
        db_opt: Option<&Database>,
        client: &reqwest::Client,
        ctx: PaperResolutionContext,
        options: ResolutionOptions,
    ) -> Result<PdfResolutionResult, AppError> {
        let paper_id = ctx.paper_id.as_str();
        let clean_title = ctx.title.trim();
        let clean_doi_owned = ctx
            .canonical_doi
            .as_deref()
            .map(Self::strip_doi_prefix)
            .filter(|d| !d.is_empty());
        let clean_doi = clean_doi_owned.as_deref();

        let institutional_access_url = Self::build_institutional_access_url(
            options.institutional_proxy_url.as_deref(),
            clean_doi,
            ctx.primary_landing_url.as_deref(),
        );

        let mut records: Vec<CandidateRecord> = Vec::new();
        let mut evidence: Vec<String> = Vec::new();
        let mut diagnostics: Vec<SourceAttemptDiagnostic> = Vec::new();

        // --------------------------------------------------------------------
        // Phase 0A: Local Disk Check
        // --------------------------------------------------------------------
        if let Some(path_str) = ctx.local_pdf_path.as_deref() {
            let path = std::path::Path::new(path_str);
            if path.exists() {
                evidence.push(format!("Verified local PDF file exists at {}", path_str));
                let sha256 = Self::lookup_local_sha256(db_opt, paper_id, path_str)?;
                return Ok(PdfResolutionResult {
                    paper_id: paper_id.to_string(),
                    status: PdfAvailabilityStatus::Downloaded,
                    best_url: None,
                    candidates: Vec::new(),
                    evidence,
                    local_file_path: Some(path_str.to_string()),
                    sha256_hash: sha256,
                    attempted_sources: vec![SourceAttemptDiagnostic {
                        provider_id: "local_storage".to_string(),
                        outcome: "hit".to_string(),
                        latency_ms: 0,
                        detail: "Local verified PDF exists on disk".to_string(),
                    }],
                    institutional_access_url,
                    from_cache: false,
                });
            }
            evidence.push(format!(
                "Local file record exists but file is missing on disk: {}",
                path_str
            ));
        }

        // --------------------------------------------------------------------
        // Phase 0B: Persistent Retrieval State Cache Reuse (unless force_refresh)
        // --------------------------------------------------------------------
        if !options.force_refresh {
            if let Some(cached) = Self::try_load_cached_resolution(
                db_opt,
                paper_id,
                institutional_access_url.as_deref(),
            ) {
                return Ok(cached);
            }
        }

        // --------------------------------------------------------------------
        // Phase 1A: Direct Connector URL / IEEE API Stamp Resolution
        // --------------------------------------------------------------------
        let mut deferred_pmc_candidate: Option<CandidateRecord> = None;
        if let Some(url_str) = ctx
            .pdf_url
            .as_deref()
            .filter(|url| !options.excluded_urls.contains(*url))
        {
            let trimmed = url_str.trim();
            if !trimmed.is_empty() {
                if let Ok(validated_url) = UrlGuard::validate_url(trimmed) {
                    let is_ncbi_pmc = trimmed.contains("ncbi.nlm.nih.gov/pmc/articles/");
                    let is_ieee_stamp = trimmed.contains("ieeexplore.ieee.org/stamp/stamp.jsp");

                    if is_ieee_stamp {
                        let started = Instant::now();
                        match crate::scrapers::ieee_fetcher::resolve_ieee_direct_pdf_url(
                            validated_url.as_str(),
                            clean_doi,
                            (!clean_title.is_empty()).then_some(clean_title),
                            client,
                        )
                        .await
                        {
                            Ok(resolved_url) => {
                                if let Some(rec) = Self::make_candidate(
                                    paper_id,
                                    &resolved_url,
                                    "ieee_xplore",
                                    "ieee_open_access_stream",
                                    "published_version",
                                    "Resolved verified IEEE Open Access API PDF stream",
                                    "{\"provider\":\"ieee\"}",
                                    Some(clean_title),
                                    None,
                                ) {
                                    evidence.push(format!(
                                        "Direct PDF resolved from IEEE OA APIs: {}",
                                        rec.candidate.url
                                    ));
                                    diagnostics.push(SourceAttemptDiagnostic {
                                        provider_id: "ieee_api".to_string(),
                                        outcome: "hit".to_string(),
                                        latency_ms: started.elapsed().as_millis() as u64,
                                        detail: "Resolved via Crossref/Unpaywall/OpenAlex/S2 IEEE OA APIs".to_string(),
                                    });
                                    records.push(rec);
                                }
                            }
                            Err(msg) => {
                                evidence.push(msg.clone());
                                diagnostics.push(SourceAttemptDiagnostic {
                                    provider_id: "ieee_api".to_string(),
                                    outcome: "restricted".to_string(),
                                    latency_ms: started.elapsed().as_millis() as u64,
                                    detail: msg,
                                });
                            }
                        }
                    } else if let Some(rec) = Self::make_candidate(
                        paper_id,
                        validated_url.as_str(),
                        if is_ncbi_pmc {
                            "ncbi_pmc_web"
                        } else {
                            "direct_source"
                        },
                        if is_ncbi_pmc {
                            "pmc_challenge"
                        } else {
                            "direct_api"
                        },
                        if is_ncbi_pmc {
                            "accepted_manuscript"
                        } else if matches!(
                            validated_url.host_str(),
                            Some("arxiv.org" | "www.biorxiv.org" | "www.medrxiv.org")
                        ) {
                            "preprint"
                        } else {
                            "published_version"
                        },
                        if is_ncbi_pmc {
                            "PubMed Central web link (requires interactive browser POW verification)"
                        } else {
                            "Direct PDF link provided by scholarly source adapter"
                        },
                        "{\"source\":\"direct_connector\"}",
                        Some(clean_title),
                        None,
                    ) {
                        if is_ncbi_pmc {
                            deferred_pmc_candidate = Some(rec);
                        } else {
                            evidence.push(format!(
                                "Source connector provided direct PDF URL: {}",
                                rec.candidate.url
                            ));
                            records.push(rec);
                        }
                    }
                }
            }
        }

        // --------------------------------------------------------------------
        // Phase 1B: Parallel Identifier Fan-Out (Unpaywall, OpenAlex, EPMC, S2, Crossref)
        // --------------------------------------------------------------------
        if options.public_only && ctx.is_open_access && !records.is_empty() {
            let direct = Self::verify_top_candidates(client, records.clone(), clean_title, 1).await;
            if let Some((record, _, true, _)) = direct.into_iter().next() {
                return Ok(PdfResolutionResult {
                    paper_id: paper_id.to_owned(),
                    best_url: Some(record.candidate.url.clone()),
                    status: PdfAvailabilityStatus::VerifiedOpenAccess,
                    candidates: vec![record.candidate],
                    evidence,
                    attempted_sources: diagnostics,
                    institutional_access_url: None,
                    local_file_path: None,
                    sha256_hash: None,
                    from_cache: false,
                });
            }
            records.clear();
        }
        if let Some(doi) = clean_doi {
            let (unpaywall_res, openalex_res, epmc_res, s2_res, crossref_res) = tokio::join!(
                Self::timed_call(
                    "unpaywall",
                    Self::query_unpaywall_all(
                        client,
                        doi,
                        paper_id,
                        options.api_keys.unpaywall_email.as_deref(),
                    )
                ),
                Self::timed_call(
                    "openalex",
                    Self::query_openalex_oa_locations_with_key(
                        client,
                        doi,
                        paper_id,
                        options.api_keys.openalex_api_key.as_deref(),
                    )
                ),
                Self::timed_call(
                    "europe_pmc",
                    Self::query_europe_pmc_oa(client, doi, paper_id)
                ),
                Self::timed_call(
                    "semantic_scholar",
                    Self::query_semantic_scholar_oa_with_key(
                        client,
                        doi,
                        paper_id,
                        options.api_keys.semantic_scholar_api_key.as_deref(),
                    )
                ),
                Self::timed_call(
                    "crossref",
                    Self::query_crossref_oa_links(client, doi, paper_id)
                ),
            );

            // Cache canonical DOI lookup health into doi_cache (14-day TTL)
            let any_doi_hit = !unpaywall_res.2.is_empty()
                || !openalex_res.2.is_empty()
                || epmc_res.2.is_some()
                || s2_res.2.is_some()
                || !crossref_res.2.is_empty();
            Self::record_doi_cache(db_opt, doi, any_doi_hit);

            Self::push_vec_results(
                "Unpaywall",
                unpaywall_res,
                &mut records,
                &mut evidence,
                &mut diagnostics,
            );
            Self::push_vec_results(
                "OpenAlex OA",
                openalex_res,
                &mut records,
                &mut evidence,
                &mut diagnostics,
            );
            Self::push_opt_result(
                "Europe PMC",
                epmc_res,
                &mut records,
                &mut evidence,
                &mut diagnostics,
            );
            Self::push_opt_result(
                "Semantic Scholar OA",
                s2_res,
                &mut records,
                &mut evidence,
                &mut diagnostics,
            );
            Self::push_vec_results(
                "Crossref",
                crossref_res,
                &mut records,
                &mut evidence,
                &mut diagnostics,
            );
        } else {
            diagnostics.push(SourceAttemptDiagnostic {
                provider_id: "doi_resolvers".to_string(),
                outcome: "skipped".to_string(),
                latency_ms: 0,
                detail: "No canonical DOI available; skipping DOI-keyed resolvers".to_string(),
            });
        }

        // Deterministic canonical routes (prioritizing pure OA repositories over commercial probes)
        for cand in Self::generate_canonical_candidates(
            clean_doi,
            ctx.primary_landing_url.as_deref(),
            paper_id,
        ) {
            evidence.push(format!(
                "Generated canonical {} route: {}",
                cand.provider_id, cand.url
            ));
            records.push(CandidateRecord {
                candidate: cand,
                candidate_title: (!clean_title.is_empty()).then(|| clean_title.to_string()),
                bibliographic_score: None,
            });
        }

        // Deduplicate Phase 1 candidates & probe top candidates for early exit
        if options.public_only {
            records.retain(|r| {
                !options.excluded_urls.contains(&r.candidate.url)
                    && r.candidate.provider_id != "crossref_work"
                    && r.candidate.source_type != "publisher_direct_probe"
                    && (ctx.is_open_access || r.candidate.source_type != "direct_api")
            });
        }
        Self::deduplicate_and_prioritize(&mut records);
        let mut verified_list: Vec<(CandidateRecord, f64, bool, ProbeRestrictionClass)> =
            Self::verify_top_candidates(client, records.drain(..).collect(), clean_title, 6).await;

        let has_early_verified = verified_list.iter().any(|(_, score, is_verified, _)| {
            *is_verified && *score >= EARLY_EXIT_CONFIDENCE_THRESHOLD
        });

        // --------------------------------------------------------------------
        // Phase 2: Deep Author + Title Alternative Mirror Recovery
        // (Only executed when Phase 1 did not verify a valid %PDF- copy)
        // --------------------------------------------------------------------
        let landing_candidate: Option<String> = ctx
            .primary_landing_url
            .clone()
            .or_else(|| clean_doi.map(|d| format!("https://doi.org/{}", d)));

        if !has_early_verified {
            let mut phase2_records: Vec<CandidateRecord> = Vec::new();

            // 2A. Landing page meta inspection (skip IEEE HTML per IEEE_OPEN_ACCESS_WORKFLOW.md)
            if let Some(ref landing_url) = landing_candidate {
                let is_ieee = landing_url.to_lowercase().contains("ieeexplore.ieee.org");
                if is_ieee {
                    diagnostics.push(SourceAttemptDiagnostic {
                        provider_id: "landing_page".to_string(),
                        outcome: "skipped".to_string(),
                        latency_ms: 0,
                        detail:
                            "Skipped IEEE HTML inspection per IEEE Open Access anti-scraping policy"
                                .to_string(),
                    });
                } else if let Ok(valid_landing) = UrlGuard::validate_url(landing_url) {
                    let started = Instant::now();
                    let (meta_rec_opt, landing_class) =
                        Self::extract_pdf_from_landing_page_classified(
                            client,
                            &valid_landing,
                            paper_id,
                        )
                        .await;
                    let elapsed = started.elapsed().as_millis() as u64;
                    if let Some(rec) =
                        meta_rec_opt.filter(|_| !options.public_only || ctx.is_open_access)
                    {
                        evidence.push(format!(
                            "Discovered candidate from landing page metadata: {}",
                            rec.candidate.url
                        ));
                        diagnostics.push(SourceAttemptDiagnostic {
                            provider_id: "landing_page".to_string(),
                            outcome: "hit".to_string(),
                            latency_ms: elapsed,
                            detail: format!("Extracted PDF link ({})", rec.candidate.url),
                        });
                        phase2_records.push(rec);
                    } else {
                        let outcome = match landing_class {
                            ProbeRestrictionClass::AuthenticationRequired
                            | ProbeRestrictionClass::AccessRestricted => "restricted",
                            _ => "miss",
                        };
                        let detail = match landing_class {
                            ProbeRestrictionClass::AuthenticationRequired => {
                                "Landing page requires institutional sign-in / CAPTCHA verification"
                            }
                            ProbeRestrictionClass::AccessRestricted => {
                                "Landing page returned HTTP 403 / subscription paywall"
                            }
                            _ => "No direct citation_pdf_url found on landing page",
                        };
                        diagnostics.push(SourceAttemptDiagnostic {
                            provider_id: "landing_page".to_string(),
                            outcome: outcome.to_string(),
                            latency_ms: elapsed,
                            detail: detail.to_string(),
                        });
                    }
                }
            }

            // 2B. Concurrent Preprint & Institutional Repository Recovery by Author + Title + Year
            if clean_title.len() >= 5 {
                let (arxiv_res, oa_title_res, s2_title_res, epmc_title_res, core_res, hal_res) = tokio::join!(
                    Self::timed_call(
                        "arxiv_title",
                        Self::query_arxiv_by_title(
                            client,
                            clean_title,
                            &ctx.authors,
                            ctx.publication_year,
                            paper_id,
                        )
                    ),
                    Self::timed_call(
                        "openalex_title",
                        Self::query_openalex_by_title(
                            client,
                            clean_title,
                            &ctx.authors,
                            ctx.publication_year,
                            options.api_keys.openalex_api_key.as_deref(),
                            paper_id,
                        )
                    ),
                    Self::timed_call(
                        "semantic_scholar_title",
                        Self::query_semantic_scholar_title(
                            client,
                            clean_title,
                            &ctx.authors,
                            ctx.publication_year,
                            options.api_keys.semantic_scholar_api_key.as_deref(),
                            paper_id,
                        )
                    ),
                    Self::timed_call(
                        "europe_pmc_title",
                        Self::query_europe_pmc_title(
                            client,
                            clean_title,
                            &ctx.authors,
                            ctx.publication_year,
                            paper_id,
                        )
                    ),
                    Self::timed_call(
                        "core_ir",
                        Self::query_core_oa_by_title(
                            client,
                            clean_title,
                            &ctx.authors,
                            ctx.publication_year,
                            options.api_keys.core_api_key.as_deref(),
                            paper_id,
                        )
                    ),
                    Self::timed_call(
                        "hal_archive",
                        Self::query_hal_by_title(
                            client,
                            clean_title,
                            &ctx.authors,
                            ctx.publication_year,
                            paper_id,
                        )
                    ),
                );

                Self::push_vec_results(
                    "arXiv Preprint Recovery",
                    arxiv_res,
                    &mut phase2_records,
                    &mut evidence,
                    &mut diagnostics,
                );
                Self::push_vec_results(
                    "OpenAlex Separate-Work OA",
                    oa_title_res,
                    &mut phase2_records,
                    &mut evidence,
                    &mut diagnostics,
                );
                Self::push_vec_results(
                    "Semantic Scholar Preprint",
                    s2_title_res,
                    &mut phase2_records,
                    &mut evidence,
                    &mut diagnostics,
                );
                Self::push_vec_results(
                    "Europe PMC Title",
                    epmc_title_res,
                    &mut phase2_records,
                    &mut evidence,
                    &mut diagnostics,
                );
                Self::push_vec_results(
                    "CORE Repository",
                    core_res,
                    &mut phase2_records,
                    &mut evidence,
                    &mut diagnostics,
                );
                Self::push_vec_results(
                    "HAL Open Archive",
                    hal_res,
                    &mut phase2_records,
                    &mut evidence,
                    &mut diagnostics,
                );
            }

            if phase2_records.is_empty() {
                if let Some(pmc_cand) = deferred_pmc_candidate.take() {
                    evidence.push(format!(
                        "Retaining PubMed Central interactive web link: {}",
                        pmc_cand.candidate.url
                    ));
                    phase2_records.push(pmc_cand);
                }
            }

            let existing_urls: HashSet<String> = verified_list
                .iter()
                .map(|(rec, _, _, _)| rec.candidate.url.clone())
                .collect();
            phase2_records.retain(|r| {
                !existing_urls.contains(&r.candidate.url)
                    && !options.excluded_urls.contains(&r.candidate.url)
            });
            Self::deduplicate_and_prioritize(&mut phase2_records);

            if !phase2_records.is_empty() {
                let mut phase2_verified =
                    Self::verify_top_candidates(client, phase2_records, clean_title, 8).await;
                verified_list.append(&mut phase2_verified);
            }
        } else {
            diagnostics.push(SourceAttemptDiagnostic {
                provider_id: "phase2_recovery".to_string(),
                outcome: "skipped".to_string(),
                latency_ms: 0,
                detail:
                    "Skipped Phase 2 title recovery after verifying authoritative OA PDF stream"
                        .to_string(),
            });
        }

        // --------------------------------------------------------------------
        // Phase 3: Final Ranking (Verified First, Confidence + Academic Version Priority)
        // --------------------------------------------------------------------
        verified_list.sort_by(|a, b| {
            b.2.cmp(&a.2)
                .then_with(|| {
                    if a.2 && b.2 && (b.1 - a.1).abs() <= 5.0 {
                        Self::version_priority(b.0.candidate.version_type.as_deref()).cmp(
                            &Self::version_priority(a.0.candidate.version_type.as_deref()),
                        )
                    } else {
                        std::cmp::Ordering::Equal
                    }
                })
                .then_with(|| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal))
        });

        let any_auth_gate = verified_list
            .iter()
            .any(|(_, _, _, cls)| *cls == ProbeRestrictionClass::AuthenticationRequired)
            || diagnostics.iter().any(|d| {
                d.outcome == "restricted"
                    && (d.detail.contains("login")
                        || d.detail.contains("authentication")
                        || d.detail.contains("CAPTCHA"))
            });
        let any_paywall = verified_list
            .iter()
            .any(|(_, _, _, cls)| *cls == ProbeRestrictionClass::AccessRestricted)
            || diagnostics.iter().any(|d| d.outcome == "restricted");

        let best_verified_url = verified_list
            .iter()
            .find(|(rec, _, is_ver, _)| {
                *is_ver || (!options.public_only && rec.candidate.source_type == "pmc_challenge")
            })
            .map(|(rec, _, _, _)| rec.candidate.url.clone());

        let sorted_candidates: Vec<PdfCandidate> = verified_list
            .into_iter()
            .map(|(rec, _, _, _)| rec.candidate)
            .collect();

        // Replace stored candidates cleanly in SQLite (best-effort for library papers)
        if let Some(db) = db_opt {
            if paper_id != "transient_stream_recovery" {
                if let Ok(conn) = db.lock() {
                    let _ = PdfWorkspaceRepository::replace_pdf_candidates(
                        &conn,
                        paper_id,
                        &sorted_candidates,
                    );
                }
            }
        }

        // --------------------------------------------------------------------
        // Phase 4: Honest Status Evaluation & Cache Persistence
        // --------------------------------------------------------------------
        let status = if let Some(ref best) = best_verified_url {
            if let Some(top_cand) = sorted_candidates.first() {
                evidence.push(format!(
                    "Selected verified PDF from {} [{}]: {}",
                    top_cand.provider_id,
                    top_cand.access_status.as_str(),
                    best
                ));
                top_cand.access_status
            } else {
                PdfAvailabilityStatus::VerifiedOpenAccess
            }
        } else if any_auth_gate {
            PdfAvailabilityStatus::AuthenticationRequired
        } else if any_paywall
            || (clean_doi.is_some() && !ctx.is_open_access && landing_candidate.is_some())
        {
            PdfAvailabilityStatus::AccessRestricted
        } else if ctx.is_open_access && landing_candidate.is_some() {
            PdfAvailabilityStatus::LandingPageOnly
        } else if landing_candidate.is_some() {
            PdfAvailabilityStatus::LandingPageOnly
        } else if clean_doi.is_some() {
            PdfAvailabilityStatus::PublicMetadataOnly
        } else {
            PdfAvailabilityStatus::NotFound
        };

        let result = PdfResolutionResult {
            paper_id: paper_id.to_string(),
            status,
            best_url: best_verified_url,
            candidates: sorted_candidates,
            evidence,
            local_file_path: None,
            sha256_hash: None,
            attempted_sources: diagnostics,
            institutional_access_url,
            from_cache: false,
        };

        Self::save_retrieval_cache(db_opt, paper_id, &result);

        Ok(result)
    }

    /// Strips `https://doi.org/`, `http://dx.doi.org/`, or `doi:` prefixes and trims whitespace.
    pub fn strip_doi_prefix(raw: &str) -> String {
        let trimmed = raw.trim();
        let lower = trimmed.to_lowercase();
        if let Some(rest) = lower.strip_prefix("https://doi.org/") {
            trimmed[trimmed.len() - rest.len()..].trim().to_string()
        } else if let Some(rest) = lower.strip_prefix("http://doi.org/") {
            trimmed[trimmed.len() - rest.len()..].trim().to_string()
        } else if let Some(rest) = lower.strip_prefix("http://dx.doi.org/") {
            trimmed[trimmed.len() - rest.len()..].trim().to_string()
        } else if let Some(rest) = lower.strip_prefix("https://dx.doi.org/") {
            trimmed[trimmed.len() - rest.len()..].trim().to_string()
        } else if let Some(rest) = lower.strip_prefix("doi:") {
            trimmed[trimmed.len() - rest.len()..].trim().to_string()
        } else {
            trimmed.to_string()
        }
    }

    /// Builds a validated HTTPS institutional proxy / OpenURL link when configured by the user.
    pub fn build_institutional_access_url(
        proxy_prefix_opt: Option<&str>,
        clean_doi_opt: Option<&str>,
        landing_url_opt: Option<&str>,
    ) -> Option<String> {
        let prefix = proxy_prefix_opt?.trim();
        if prefix.is_empty() {
            return None;
        }
        let valid_prefix = UrlGuard::validate_url(prefix).ok()?;
        if valid_prefix.scheme() != "https" {
            return None;
        }

        let target_url = landing_url_opt
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .and_then(|u| UrlGuard::validate_url(u).ok())
            .filter(|u| u.scheme() == "https" || u.scheme() == "http")
            .map(|u| u.to_string())
            .or_else(|| clean_doi_opt.map(|d| format!("https://doi.org/{}", d)))?;

        let raw_combined = if prefix.contains("{url}") {
            let encoded: String =
                url::form_urlencoded::byte_serialize(target_url.as_bytes()).collect();
            let replaced = prefix.replace("{url}", &encoded);
            if let Some(d) = clean_doi_opt {
                let enc_doi: String = url::form_urlencoded::byte_serialize(d.as_bytes()).collect();
                replaced.replace("{doi}", &enc_doi)
            } else {
                replaced
            }
        } else if prefix.contains("{doi}") {
            let doi = clean_doi_opt?;
            let enc_doi: String = url::form_urlencoded::byte_serialize(doi.as_bytes()).collect();
            prefix.replace("{doi}", &enc_doi)
        } else if prefix.ends_with('=') {
            let encoded: String =
                url::form_urlencoded::byte_serialize(target_url.as_bytes()).collect();
            format!("{}{}", prefix, encoded)
        } else {
            let encoded: String =
                url::form_urlencoded::byte_serialize(target_url.as_bytes()).collect();
            let sep = if prefix.contains('?') {
                "&url="
            } else {
                "?url="
            };
            format!("{}{}{}", prefix, sep, encoded)
        };

        UrlGuard::validate_url(&raw_combined)
            .ok()
            .filter(|u| u.scheme() == "https")
            .map(|u| u.to_string())
    }

    fn version_priority(version_type: Option<&str>) -> u8 {
        match version_type {
            Some("published_version") => 4,
            Some("accepted_manuscript") => 3,
            Some("repository_version") => 2,
            Some("preprint") => 1,
            _ => 0,
        }
    }

    fn lookup_local_sha256(
        db_opt: Option<&Database>,
        paper_id: &str,
        path_str: &str,
    ) -> Result<Option<String>, AppError> {
        if let Some(db) = db_opt {
            let conn = db.lock()?;
            Ok(conn
                .query_row(
                    "SELECT sha256_hash FROM paper_files WHERE paper_id = ?1 AND file_path = ?2
                     UNION ALL
                     SELECT content_hash FROM papers WHERE id = ?1 AND local_pdf_path = ?2
                     LIMIT 1",
                    rusqlite::params![paper_id, path_str],
                    |r| r.get::<_, Option<String>>(0),
                )
                .unwrap_or(None))
        } else {
            Ok(None)
        }
    }

    fn try_load_cached_resolution(
        db_opt: Option<&Database>,
        paper_id: &str,
        institutional_access_url: Option<&str>,
    ) -> Option<PdfResolutionResult> {
        let db = db_opt?;
        if paper_id == "transient_stream_recovery" {
            return None;
        }
        let conn = db.lock().ok()?;
        let state = PdfWorkspaceRepository::get_retrieval_state(&conn, paper_id).ok()??;
        let expires_at = chrono::DateTime::parse_from_rfc3339(&state.expires_at).ok()?;
        if expires_at <= Utc::now() {
            return None;
        }

        let mut result: PdfResolutionResult = serde_json::from_str(&state.candidates_json).ok()?;
        if result.candidates.is_empty() {
            if let Ok(stored) = PdfWorkspaceRepository::get_pdf_candidates(&conn, paper_id) {
                result.candidates = stored;
            }
        }
        result.institutional_access_url = institutional_access_url.map(str::to_string);
        result.from_cache = true;
        Some(result)
    }

    fn save_retrieval_cache(
        db_opt: Option<&Database>,
        paper_id: &str,
        result: &PdfResolutionResult,
    ) {
        let Some(db) = db_opt else {
            return;
        };
        if paper_id == "transient_stream_recovery" {
            return;
        }
        let Ok(payload) = serde_json::to_string(result) else {
            return;
        };
        let now = Utc::now();
        let ttl_hours = if result.best_url.is_some() {
            POSITIVE_CACHE_HOURS
        } else {
            NEGATIVE_CACHE_HOURS
        };
        let expires_at = (now + ChronoDuration::hours(ttl_hours)).to_rfc3339();
        let now_str = now.to_rfc3339();

        let rec = RetrievalStateRecord {
            paper_id: paper_id.to_string(),
            query_hash: None,
            stage: if result.best_url.is_some() {
                "completed".to_string()
            } else {
                "ranked".to_string()
            },
            candidates_json: payload,
            last_attempt: now_str.clone(),
            retry_count: 1,
            next_eligible_retry: Some(expires_at.clone()),
            error_code: (result.best_url.is_none()).then(|| result.status.as_str().to_string()),
            is_terminal: false,
            expires_at,
            created_at: now_str.clone(),
            updated_at: now_str,
        };

        if let Ok(conn) = db.lock() {
            let _ = PdfWorkspaceRepository::upsert_retrieval_state(&conn, &rec);
        }
    }

    fn record_doi_cache(db_opt: Option<&Database>, doi: &str, has_oa_locations: bool) {
        let Some(db) = db_opt else {
            return;
        };
        let now = Utc::now();
        let expires = (now + ChronoDuration::days(DOI_CACHE_DAYS)).to_rfc3339();
        let rec = DoiCacheRecord {
            doi: doi.to_lowercase(),
            canonical_doi: doi.to_lowercase(),
            is_valid: true,
            metadata_json: Some(format!("{{\"has_oa_locations\":{}}}", has_oa_locations)),
            last_verified_at: now.to_rfc3339(),
            expires_at: expires,
        };
        if let Ok(conn) = db.lock() {
            let _ = PdfWorkspaceRepository::upsert_doi_cache(&conn, &rec);
        }
    }

    async fn timed_call<T, F>(provider_id: &'static str, fut: F) -> (&'static str, u64, T)
    where
        F: std::future::Future<Output = T>,
    {
        let started = Instant::now();
        let out = fut.await;
        (provider_id, started.elapsed().as_millis() as u64, out)
    }

    fn push_vec_results(
        label: &str,
        res: (&'static str, u64, Vec<CandidateRecord>),
        out: &mut Vec<CandidateRecord>,
        evidence: &mut Vec<String>,
        diagnostics: &mut Vec<SourceAttemptDiagnostic>,
    ) {
        let (provider_id, latency_ms, items) = res;
        let count = items.len();
        for item in items {
            evidence.push(format!(
                "{} discovered candidate [{}]: {}",
                label,
                item.candidate.version_type.as_deref().unwrap_or("unknown"),
                item.candidate.url
            ));
            out.push(item);
        }
        diagnostics.push(SourceAttemptDiagnostic {
            provider_id: provider_id.to_string(),
            outcome: if count > 0 { "hit" } else { "miss" }.to_string(),
            latency_ms,
            detail: if count > 0 {
                format!("Returned {} candidate link(s)", count)
            } else {
                "No matching open-access PDF links returned".to_string()
            },
        });
    }

    fn push_opt_result(
        label: &str,
        res: (&'static str, u64, Option<CandidateRecord>),
        out: &mut Vec<CandidateRecord>,
        evidence: &mut Vec<String>,
        diagnostics: &mut Vec<SourceAttemptDiagnostic>,
    ) {
        let (provider_id, latency_ms, item_opt) = res;
        if let Some(item) = item_opt {
            evidence.push(format!(
                "{} discovered candidate [{}]: {}",
                label,
                item.candidate.version_type.as_deref().unwrap_or("unknown"),
                item.candidate.url
            ));
            diagnostics.push(SourceAttemptDiagnostic {
                provider_id: provider_id.to_string(),
                outcome: "hit".to_string(),
                latency_ms,
                detail: format!("Found PDF link ({})", item.candidate.url),
            });
            out.push(item);
        } else {
            diagnostics.push(SourceAttemptDiagnostic {
                provider_id: provider_id.to_string(),
                outcome: "miss".to_string(),
                latency_ms,
                detail: "No open-access full text returned".to_string(),
            });
        }
    }

    fn deduplicate_and_prioritize(records: &mut Vec<CandidateRecord>) {
        let mut seen = HashSet::new();
        records.retain(|r| seen.insert(r.candidate.url.clone()));

        records.sort_by_key(|r| {
            let url = r.candidate.url.to_lowercase();
            let pid = r.candidate.provider_id.to_lowercase();
            if r.candidate.source_type == "publisher_direct_probe" {
                5
            } else if url.contains("arxiv.org") || pid.contains("arxiv") {
                0
            } else if url.contains("europepmc.org") || pid.contains("europe_pmc") {
                1
            } else if pid.contains("unpaywall")
                || pid.contains("openalex")
                || pid.contains("semantic_scholar")
                || pid.contains("core")
                || pid.contains("hal")
            {
                2
            } else if url.contains(".pdf") {
                3
            } else {
                4
            }
        });
    }

    async fn verify_top_candidates(
        client: &reqwest::Client,
        records: Vec<CandidateRecord>,
        expected_title: &str,
        max_probes: usize,
    ) -> Vec<(CandidateRecord, f64, bool, ProbeRestrictionClass)> {
        let expected_opt = (!expected_title.trim().is_empty()).then_some(expected_title.trim());

        stream::iter(records.into_iter().enumerate())
            .map(|(index, mut rec)| async move {
                if index < max_probes {
                    let report = CandidateVerifier::verify_candidate(
                        client,
                        &rec.candidate.url,
                        expected_opt,
                        rec.candidate_title.as_deref(),
                    )
                    .await;

                    if report.is_valid && report.has_pdf_signature {
                        rec.candidate.url = report.final_url.clone();
                        rec.candidate.access_status = PdfAvailabilityStatus::VerifiedOpenAccess;
                        let combined_score = if let Some(bib) = rec.bibliographic_score {
                            (report.score * 0.65 + bib * 100.0 * 0.35).clamp(0.0, 100.0)
                        } else {
                            report.score
                        };
                        rec.candidate.identity_score = Some(combined_score);
                        rec.candidate.evidence_notes = Some(format!(
                            "{} (Verified %PDF- signature, confidence {:.0}%)",
                            rec.candidate.evidence_notes.as_deref().unwrap_or(""),
                            combined_score
                        ));
                        return (rec, combined_score, true, ProbeRestrictionClass::None);
                    }

                    let mapped_status = report.to_availability_status();
                    rec.candidate.access_status = mapped_status;
                    rec.candidate.identity_score = Some(0.0);
                    rec.candidate.evidence_notes = Some(format!(
                        "{} (Rejected: {})",
                        rec.candidate.evidence_notes.as_deref().unwrap_or(""),
                        report.rejection_reason.as_deref().unwrap_or("unavailable")
                    ));
                    return (rec, 0.0, false, report.restriction_class);
                }

                rec.candidate.access_status = PdfAvailabilityStatus::SourceUnverified;
                (rec, 1.0, false, ProbeRestrictionClass::None)
            })
            .buffered(4)
            .collect()
            .await
    }

    #[allow(clippy::too_many_arguments)]
    fn make_candidate(
        paper_id: &str,
        raw_url: &str,
        provider_id: &str,
        source_type: &str,
        version_type: &str,
        evidence_note: &str,
        provenance_json: &str,
        candidate_title: Option<&str>,
        bibliographic_score: Option<f64>,
    ) -> Option<CandidateRecord> {
        let validated = UrlGuard::validate_url(raw_url.trim()).ok()?;
        let now = Utc::now().to_rfc3339();
        Some(CandidateRecord {
            candidate: PdfCandidate {
                id: Uuid::new_v4().to_string(),
                paper_id: paper_id.to_string(),
                url: validated.to_string(),
                provider_id: provider_id.to_string(),
                source_type: source_type.to_string(),
                access_status: PdfAvailabilityStatus::OpenAccessAvailable,
                evidence_notes: Some(evidence_note.to_string()),
                version_type: Some(version_type.to_string()),
                identity_status: Some(if bibliographic_score.is_some() {
                    "probable_match".to_string()
                } else {
                    "unknown".to_string()
                }),
                identity_score: bibliographic_score.map(|s| s * 100.0).or(Some(0.0)),
                provenance_json: Some(provenance_json.to_string()),
                last_checked_at: now.clone(),
                created_at: now,
            },
            candidate_title: candidate_title.map(str::to_string),
            bibliographic_score,
        })
    }

    /// Generates deterministic canonical PDF URLs from DOIs and landing URLs.
    pub fn generate_canonical_candidates(
        doi_opt: Option<&str>,
        landing_opt: Option<&str>,
        paper_id: &str,
    ) -> Vec<PdfCandidate> {
        let mut generated = Vec::new();
        let clean_doi_opt = doi_opt
            .map(Self::strip_doi_prefix)
            .filter(|d| !d.is_empty());
        let clean_doi = clean_doi_opt.as_deref();

        // 1. arXiv canonical route
        let mut arxiv_id = clean_doi.and_then(|doi| {
            let lower = doi.to_lowercase();
            if let Some(pos) = lower.find("arxiv.") {
                Some(doi[pos + 6..].trim().to_string())
            } else if lower.starts_with("arxiv:") {
                Some(doi[6..].trim().to_string())
            } else if lower.starts_with("10.48550/") {
                Some(doi[9..].trim().to_string())
            } else {
                None
            }
        });
        if arxiv_id.is_none() {
            if let Some(landing) = landing_opt {
                let lower = landing.to_lowercase();
                for marker in [
                    "arxiv.org/abs/",
                    "arxiv.org/pdf/",
                    "arxiv.org/html/",
                    "ar5iv.labs.arxiv.org/html/",
                ] {
                    if let Some(pos) = lower.find(marker) {
                        let rest = &landing[pos + marker.len()..];
                        let id = rest.split(['?', '#', '/']).next().unwrap_or("").trim();
                        if !id.is_empty() {
                            arxiv_id = Some(id.to_string());
                            break;
                        }
                    }
                }
            }
        }
        if let Some(aid) = arxiv_id {
            let clean_id = aid.trim_end_matches(".pdf").trim();
            if !clean_id.is_empty() {
                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    &format!("https://arxiv.org/pdf/{}.pdf", clean_id),
                    "canonical_arxiv",
                    "canonical_open_access",
                    "preprint",
                    "Deterministic canonical arXiv PDF route",
                    "{\"provider\":\"arxiv\",\"canonical\":true}",
                    None,
                    None,
                ) {
                    generated.push(rec.candidate);
                }
            }
        }

        // 2. bioRxiv / medRxiv canonical routes (10.1101/)
        let mut biorxiv_doi = clean_doi
            .filter(|d| d.starts_with("10.1101/"))
            .map(str::to_string);
        if biorxiv_doi.is_none() {
            if let Some(landing) = landing_opt {
                if landing.contains("biorxiv.org/content/")
                    || landing.contains("medrxiv.org/content/")
                {
                    if let Some(pos) = landing.find("/content/") {
                        let clean_path = landing[pos + 9..]
                            .trim_end_matches(".full.pdf")
                            .trim_end_matches(".full")
                            .trim_matches('/');
                        if clean_path.starts_with("10.1101/") {
                            biorxiv_doi = Some(clean_path.to_string());
                        }
                    }
                }
            }
        }
        if let Some(b_doi) = biorxiv_doi {
            if let Some(rec) = Self::make_candidate(
                paper_id,
                &format!("https://www.biorxiv.org/content/{}.full.pdf", b_doi),
                "canonical_biorxiv",
                "canonical_open_access",
                "preprint",
                "Deterministic canonical bioRxiv/medRxiv PDF route",
                "{\"provider\":\"biorxiv\",\"canonical\":true}",
                None,
                None,
            ) {
                generated.push(rec.candidate);
            }
        }

        // 3. PLOS canonical route (10.1371/)
        let mut plos_doi = clean_doi
            .filter(|d| d.starts_with("10.1371/"))
            .map(str::to_string);
        if plos_doi.is_none() {
            if let Some(landing) = landing_opt {
                if landing.contains("journals.plos.org") {
                    if let Some(pos) = landing.find("id=10.1371/") {
                        let id = landing[pos + 3..].split('&').next().unwrap_or("").trim();
                        if !id.is_empty() {
                            plos_doi = Some(id.to_string());
                        }
                    }
                }
            }
        }
        if let Some(p_doi) = plos_doi {
            if let Some(rec) = Self::make_candidate(
                paper_id,
                &format!(
                    "https://journals.plos.org/plosone/article/file?id={}&type=printable",
                    p_doi
                ),
                "canonical_plos",
                "canonical_open_access",
                "published_version",
                "Deterministic canonical PLOS printable PDF route",
                "{\"provider\":\"plos\",\"canonical\":true}",
                None,
                None,
            ) {
                generated.push(rec.candidate);
            }
        }

        // 4. MDPI Gold OA (10.3390/)
        if let Some(d) = clean_doi.filter(|d| d.starts_with("10.3390/")) {
            if let Some(rec) = Self::make_candidate(
                paper_id,
                &format!("https://www.mdpi.com/{}/pdf", d),
                "canonical_mdpi",
                "canonical_open_access",
                "published_version",
                "Deterministic canonical MDPI Gold Open Access route",
                "{\"provider\":\"mdpi\",\"canonical\":true}",
                None,
                None,
            ) {
                generated.push(rec.candidate);
            }
        }

        // 5. PubMed Central (PMC)
        let mut pmc_id = None;
        for s in [clean_doi, landing_opt].into_iter().flatten() {
            let upper = s.to_uppercase();
            let mut search_from = 0;
            while let Some(rel_pos) = upper[search_from..].find("PMC") {
                let pos = search_from + rel_pos;
                let digits: String = upper[pos + 3..]
                    .chars()
                    .take_while(|c| c.is_ascii_digit())
                    .collect();
                if !digits.is_empty() {
                    pmc_id = Some(format!("PMC{}", digits));
                    break;
                }
                search_from = pos + 3;
            }
            if pmc_id.is_some() {
                break;
            }
        }
        if let Some(pmcid) = pmc_id {
            if let Some(rec) = Self::make_candidate(
                paper_id,
                &format!("https://www.ncbi.nlm.nih.gov/pmc/articles/{}/pdf/", pmcid),
                "canonical_pmc",
                "canonical_open_access",
                "accepted_manuscript",
                &format!("Deterministic canonical PMC repository route ({})", pmcid),
                &format!("{{\"provider\":\"pmc\",\"pmcid\":\"{}\"}}", pmcid),
                None,
                None,
            ) {
                generated.push(rec.candidate);
            }
        }

        // 6. Frontiers Gold OA (10.3389/)
        if let Some(d) = clean_doi.filter(|d| d.starts_with("10.3389/")) {
            if let Some(rec) = Self::make_candidate(
                paper_id,
                &format!("https://www.frontiersin.org/articles/{}/pdf", d),
                "canonical_frontiers",
                "canonical_open_access",
                "published_version",
                "Deterministic canonical Frontiers Gold Open Access route",
                "{\"provider\":\"frontiers\",\"canonical\":true}",
                None,
                None,
            ) {
                generated.push(rec.candidate);
            }
        }

        // 7–9. Commercial publisher direct PDF probes (verified strictly via CandidateVerifier; sorted last)
        if let Some(d) = clean_doi {
            let publisher_route: Option<(&str, &str, String)> = if d.starts_with("10.1007/")
                || d.starts_with("10.1186/")
                || d.starts_with("10.1038/")
            {
                Some((
                    "canonical_springer",
                    "Springer/Nature direct PDF check",
                    format!("https://link.springer.com/content/pdf/{}.pdf", d),
                ))
            } else if d.starts_with("10.1002/") || d.starts_with("10.1111/") {
                Some((
                    "canonical_wiley",
                    "Wiley Online Library direct PDF check",
                    format!("https://onlinelibrary.wiley.com/doi/pdfdirect/{}", d),
                ))
            } else if d.starts_with("10.1145/") {
                Some((
                    "canonical_acm",
                    "ACM Digital Library direct PDF check",
                    format!("https://dl.acm.org/doi/pdf/{}", d),
                ))
            } else {
                None
            };

            if let Some((provider, note, url)) = publisher_route {
                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    &url,
                    provider,
                    "publisher_direct_probe",
                    "published_version",
                    note,
                    &format!("{{\"provider\":\"{}\",\"probe\":true}}", provider),
                    None,
                    None,
                ) {
                    generated.push(rec.candidate);
                }
            }
        }

        generated
    }

    /// Queries OpenAlex works API for available open-access locations across institutional repositories.
    pub async fn query_openalex_oa_locations(
        client: &reqwest::Client,
        doi: &str,
        paper_id: &str,
    ) -> Vec<PdfCandidate> {
        Self::query_openalex_oa_locations_with_key(client, doi, paper_id, None)
            .await
            .into_iter()
            .map(|r| r.candidate)
            .collect()
    }

    async fn query_openalex_oa_locations_with_key(
        client: &reqwest::Client,
        doi: &str,
        paper_id: &str,
        api_key: Option<&str>,
    ) -> Vec<CandidateRecord> {
        let mut candidates = Vec::new();
        let clean = Self::strip_doi_prefix(doi);
        let encoded_doi =
            url::form_urlencoded::byte_serialize(clean.as_bytes()).collect::<String>();
        let mut url = format!(
            "https://api.openalex.org/works/https://doi.org/{}",
            encoded_doi
        );
        if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
            let enc_k: String = url::form_urlencoded::byte_serialize(key.as_bytes()).collect();
            url.push_str(&format!("?api_key={}", enc_k));
        }

        let resp = match client
            .get(&url)
            .timeout(Duration::from_secs(6))
            .header("User-Agent", USER_AGENT_RESOLVER)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => return candidates,
        };

        let json: Value = match resp.json().await {
            Ok(j) => j,
            Err(_) => return candidates,
        };

        let work_title = json.get("title").and_then(|v| v.as_str());
        let mut seen = HashSet::new();

        let location_iter = json
            .get("best_oa_location")
            .into_iter()
            .chain(
                json.get("locations")
                    .and_then(|v| v.as_array())
                    .into_iter()
                    .flatten()
                    .filter(|loc| loc.get("is_oa").and_then(Value::as_bool) == Some(true)),
            )
            .chain(
                json.get("oa_locations")
                    .and_then(|v| v.as_array())
                    .into_iter()
                    .flatten(),
            )
            .chain(
                json.get("primary_location")
                    .filter(|p| p.get("is_oa").and_then(|v| v.as_bool()) == Some(true)),
            );

        for loc in location_iter {
            let pdf_url_opt = loc
                .get("pdf_url")
                .and_then(|v| v.as_str())
                .or_else(|| loc.get("landing_page_url").and_then(|v| v.as_str()));
            if let Some(raw_url) = pdf_url_opt {
                if !seen.insert(raw_url.to_string()) {
                    continue;
                }
                let version_raw = loc
                    .get("version")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown");
                let version_type = Self::map_oa_version(version_raw);
                let source_name = loc
                    .get("source")
                    .and_then(|s| s.get("display_name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("OpenAlex OA Repository");
                let license = loc
                    .get("license")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Open Access");

                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    raw_url,
                    "openalex_oa",
                    "open_access_resolver",
                    version_type,
                    &format!("{} ({} - {})", source_name, version_type, license),
                    &format!(
                        "{{\"source\":\"openalex\",\"repository\":\"{}\"}}",
                        source_name.replace('\"', "\\\"")
                    ),
                    work_title,
                    None,
                ) {
                    candidates.push(rec);
                }
            }
        }
        candidates
    }

    /// Queries Europe PMC REST API for legally available OA full-text PDFs by DOI.
    pub async fn query_europe_pmc_oa(
        client: &reqwest::Client,
        doi: &str,
        paper_id: &str,
    ) -> Option<CandidateRecord> {
        let encoded_doi = url::form_urlencoded::byte_serialize(doi.as_bytes()).collect::<String>();
        let url = format!(
            "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:\"{}\"&format=json&resultType=core",
            encoded_doi
        );
        let resp = client
            .get(&url)
            .timeout(Duration::from_secs(6))
            .header("User-Agent", USER_AGENT_RESOLVER)
            .send()
            .await
            .ok()
            .filter(|r| r.status().is_success())?;

        let json: Value = resp.json().await.ok()?;
        let first = json.get("resultList")?.get("result")?.as_array()?.first()?;
        if first.get("isOpenAccess").and_then(|v| v.as_str()) != Some("Y") {
            return None;
        }
        let pmcid = first.get("pmcid").and_then(|v| v.as_str())?;
        let pdf_url = format!(
            "https://europepmc.org/backend/ptpmcrender.fcgi?accid={}&blobtype=pdf",
            pmcid
        );
        let cand_title = first.get("title").and_then(|v| v.as_str());

        Self::make_candidate(
            paper_id,
            &pdf_url,
            "europe_pmc_oa",
            "open_access_resolver",
            "accepted_manuscript",
            &format!("Europe PMC Open Access repository ({})", pmcid),
            &format!("{{\"source\":\"europe_pmc\",\"pmcid\":\"{}\"}}", pmcid),
            cand_title,
            None,
        )
    }

    async fn query_unpaywall_all(
        client: &reqwest::Client,
        doi: &str,
        paper_id: &str,
        contact_email: Option<&str>,
    ) -> Vec<CandidateRecord> {
        let mut results = Vec::new();
        let email = contact_email
            .map(str::trim)
            .filter(|e| !e.is_empty() && e.contains('@') && !e.ends_with(".local"))
            .unwrap_or("research@infinityresearcher.org");

        let encoded_doi = url::form_urlencoded::byte_serialize(doi.as_bytes()).collect::<String>();
        let encoded_email =
            url::form_urlencoded::byte_serialize(email.as_bytes()).collect::<String>();
        let unpaywall_url = format!(
            "https://api.unpaywall.org/v2/{}?email={}",
            encoded_doi, encoded_email
        );

        let resp = match client
            .get(&unpaywall_url)
            .timeout(Duration::from_secs(6))
            .header("User-Agent", USER_AGENT_RESOLVER)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => return results,
        };

        let json: Value = match resp.json().await {
            Ok(j) => j,
            Err(_) => return results,
        };
        if !json.get("is_oa").and_then(|v| v.as_bool()).unwrap_or(false) {
            return results;
        }

        let work_title = json.get("title").and_then(|v| v.as_str());
        let mut seen = HashSet::new();

        let locs = json.get("best_oa_location").into_iter().chain(
            json.get("oa_locations")
                .and_then(|v| v.as_array())
                .into_iter()
                .flatten(),
        );

        for loc in locs {
            let pdf_url = match loc
                .get("url_for_pdf")
                .and_then(|v| v.as_str())
                .or_else(|| loc.get("url").and_then(|v| v.as_str()))
            {
                Some(u) if seen.insert(u.to_string()) => u,
                _ => continue,
            };

            let license = loc
                .get("license")
                .and_then(|v| v.as_str())
                .unwrap_or("Open Access (Unpaywall)");
            let version_raw = loc
                .get("version")
                .and_then(|v| v.as_str())
                .unwrap_or("publishedVersion");
            let version_type = Self::map_oa_version(version_raw);
            let host_type = loc
                .get("host_type")
                .and_then(|v| v.as_str())
                .unwrap_or("repository");

            if let Some(rec) = Self::make_candidate(
                paper_id,
                pdf_url,
                "unpaywall",
                "open_access_resolver",
                version_type,
                &format!("License: {} ({}, {})", license, version_type, host_type),
                &format!(
                    "{{\"source\":\"unpaywall\",\"host_type\":\"{}\"}}",
                    host_type
                ),
                work_title,
                None,
            ) {
                results.push(rec);
            }
        }

        results
    }

    /// Public Semantic Scholar DOI lookup wrapper (backwards compatible).
    pub async fn query_semantic_scholar_oa(
        client: &reqwest::Client,
        doi: &str,
        paper_id: &str,
    ) -> Option<PdfCandidate> {
        Self::query_semantic_scholar_oa_with_key(client, doi, paper_id, None)
            .await
            .map(|r| r.candidate)
    }

    async fn query_semantic_scholar_oa_with_key(
        client: &reqwest::Client,
        doi: &str,
        paper_id: &str,
        api_key: Option<&str>,
    ) -> Option<CandidateRecord> {
        let clean_doi = Self::strip_doi_prefix(doi);
        let url = format!(
            "https://api.semanticscholar.org/graph/v1/paper/DOI:{}?fields=openAccessPdf,title,isOpenAccess",
            clean_doi
        );
        let mut req = client
            .get(&url)
            .timeout(Duration::from_secs(5))
            .header("User-Agent", USER_AGENT_RESOLVER);
        if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
            req = req.header("x-api-key", key);
        }

        let resp = req.send().await.ok().filter(|r| r.status().is_success())?;
        let json: Value = resp.json().await.ok()?;
        let oa_pdf = json.get("openAccessPdf")?;
        let pdf_url = oa_pdf.get("url").and_then(|v| v.as_str())?;
        let cand_title = json.get("title").and_then(|v| v.as_str());
        let status_str = oa_pdf
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("open_access");
        let version_type = match status_str.to_uppercase().as_str() {
            "GOLD" | "HYBRID" | "BRONZE" => "published_version",
            "GREEN" => "accepted_manuscript",
            _ => "unknown_version",
        };

        Self::make_candidate(
            paper_id,
            pdf_url,
            "semantic_scholar_oa",
            "open_access_resolver",
            version_type,
            &format!("Semantic Scholar OpenAccessPdf ({})", status_str),
            &format!(
                "{{\"source\":\"semantic_scholar\",\"status\":\"{}\"}}",
                status_str
            ),
            cand_title,
            None,
        )
    }

    /// Queries Crossref Works API for registered direct PDF links.
    pub async fn query_crossref_oa_links(
        client: &reqwest::Client,
        doi: &str,
        paper_id: &str,
    ) -> Vec<CandidateRecord> {
        let mut candidates = Vec::new();
        let clean_doi = Self::strip_doi_prefix(doi);
        let url = format!("https://api.crossref.org/works/{}", clean_doi);
        let resp = match client
            .get(&url)
            .timeout(Duration::from_secs(5))
            .header("User-Agent", USER_AGENT_RESOLVER)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => return candidates,
        };

        let json: Value = match resp.json().await {
            Ok(j) => j,
            Err(_) => return candidates,
        };

        let work_title = json
            .get("message")
            .and_then(|m| m.get("title"))
            .and_then(|t| t.as_array())
            .and_then(|a| a.first())
            .and_then(|v| v.as_str());

        if let Some(links) = json
            .get("message")
            .and_then(|m| m.get("link"))
            .and_then(|v| v.as_array())
        {
            for link in links {
                let content_type = link
                    .get("content-type")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let Some(url_str) = link.get("URL").and_then(|v| v.as_str()) else {
                    continue;
                };

                let lower_u = url_str.to_lowercase();
                if content_type.contains("application/pdf")
                    || lower_u.ends_with(".pdf")
                    || lower_u.contains("/pdf/")
                {
                    let version = link
                        .get("content-version")
                        .and_then(|v| v.as_str())
                        .unwrap_or("vor");
                    let version_type = if version == "vor" {
                        "published_version"
                    } else {
                        "accepted_manuscript"
                    };

                    if let Some(rec) = Self::make_candidate(
                        paper_id,
                        url_str,
                        "crossref_work",
                        "open_access_resolver",
                        version_type,
                        &format!("Crossref Registered PDF ({})", version),
                        &format!(
                            "{{\"source\":\"crossref\",\"content_type\":\"{}\"}}",
                            content_type
                        ),
                        work_title,
                        None,
                    ) {
                        candidates.push(rec);
                    }
                }
            }
        }

        candidates
    }

    pub fn is_title_sufficiently_similar(a: &str, b: &str) -> bool {
        CandidateVerifier::compute_title_similarity(a, b) >= 0.60
    }

    /// Queries arXiv Atom API by sanitized exact title phrase (reusing `parse_arxiv_atom_feed`).
    pub async fn query_arxiv_by_title(
        client: &reqwest::Client,
        title: &str,
        expected_authors: &[String],
        expected_year: Option<i32>,
        paper_id: &str,
    ) -> Vec<CandidateRecord> {
        let mut results = Vec::new();
        let cleaned_phrase = Self::sanitize_arxiv_title_phrase(title);
        if cleaned_phrase.len() < 5 {
            return results;
        }

        let query_expr = format!("ti:\"{}\"", cleaned_phrase);
        let Ok(url) = url::Url::parse_with_params(
            "https://export.arxiv.org/api/query",
            &[("search_query", query_expr.as_str()), ("max_results", "3")],
        ) else {
            return results;
        };

        let resp = match client
            .get(url.as_str())
            .timeout(Duration::from_secs(6))
            .header("User-Agent", USER_AGENT_RESOLVER)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => return results,
        };

        let Ok(xml) = resp.text().await else {
            return results;
        };
        let Ok(works) = parse_arxiv_atom_feed(&xml) else {
            return results;
        };

        for work in works {
            let work_authors: Vec<String> = work.authors.iter().map(|a| a.name.clone()).collect();
            let sim = CandidateVerifier::compute_bibliographic_similarity(
                title,
                &work.title,
                expected_authors,
                &work_authors,
                expected_year,
                work.publication_year,
            );
            if sim < 0.60 {
                continue;
            }
            if let Some(ref pdf_url) = work.pdf_url {
                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    pdf_url,
                    "arxiv_title_mirror",
                    "open_access_preprint_mirror",
                    "preprint",
                    &format!(
                        "arXiv preprint match (bibliographic score {:.0}%)",
                        sim * 100.0
                    ),
                    &format!(
                        "{{\"source\":\"arxiv\",\"id\":\"{}\",\"bib_score\":{:.2}}}",
                        work.provider_record_id.replace('\"', "\\\""),
                        sim
                    ),
                    Some(&work.title),
                    Some(sim),
                ) {
                    results.push(rec);
                }
            }
        }
        results
    }

    /// Queries OpenAlex by title for standalone OA works (e.g., preprint/IR copies unlinked from paywalled DOI).
    async fn query_openalex_by_title(
        client: &reqwest::Client,
        title: &str,
        expected_authors: &[String],
        expected_year: Option<i32>,
        api_key: Option<&str>,
        paper_id: &str,
    ) -> Vec<CandidateRecord> {
        let mut results = Vec::new();
        let clean = Self::sanitize_arxiv_title_phrase(title);
        if clean.len() < 5 {
            return results;
        }
        let filter = format!("title.search:{},is_oa:true", clean);
        let mut params = vec![("filter", filter.as_str()), ("per-page", "4")];
        if let Some(k) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
            params.push(("api_key", k));
        }

        let Ok(url) = url::Url::parse_with_params("https://api.openalex.org/works", &params) else {
            return results;
        };

        let resp = match client
            .get(url.as_str())
            .timeout(Duration::from_secs(6))
            .header("User-Agent", USER_AGENT_RESOLVER)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => return results,
        };

        let Ok(json) = resp.json::<Value>().await else {
            return results;
        };
        let Some(items) = json.get("results").and_then(|r| r.as_array()) else {
            return results;
        };

        for item in items {
            let item_title = item.get("title").and_then(|t| t.as_str()).unwrap_or("");
            let item_year = item
                .get("publication_year")
                .and_then(|y| y.as_i64())
                .map(|y| y as i32);
            let item_authors: Vec<String> = item
                .get("authorships")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|au| {
                            au.get("author")
                                .and_then(|a| a.get("display_name"))
                                .and_then(|n| n.as_str())
                                .map(str::to_string)
                        })
                        .collect()
                })
                .unwrap_or_default();

            let sim = CandidateVerifier::compute_bibliographic_similarity(
                title,
                item_title,
                expected_authors,
                &item_authors,
                expected_year,
                item_year,
            );
            if sim < 0.62 {
                continue;
            }

            let locs = item
                .get("best_oa_location")
                .into_iter()
                .chain(
                    item.get("locations")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .filter(|loc| loc.get("is_oa").and_then(Value::as_bool) == Some(true)),
                )
                .chain(
                    item.get("oa_locations")
                        .and_then(|l| l.as_array())
                        .into_iter()
                        .flatten(),
                );

            for loc in locs {
                let Some(pdf_u) = loc.get("pdf_url").and_then(|u| u.as_str()) else {
                    continue;
                };
                let version_raw = loc
                    .get("version")
                    .and_then(|v| v.as_str())
                    .unwrap_or("submittedVersion");
                let version_type = Self::map_oa_version(version_raw);
                let repo = loc
                    .get("source")
                    .and_then(|s| s.get("display_name"))
                    .and_then(|n| n.as_str())
                    .unwrap_or("OpenAlex OA Work");

                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    pdf_u,
                    "openalex_title_mirror",
                    "open_access_preprint_mirror",
                    version_type,
                    &format!("{} title OA recovery ({:.0}% match)", repo, sim * 100.0),
                    &format!(
                        "{{\"source\":\"openalex_title\",\"repo\":\"{}\"}}",
                        repo.replace('\"', "\\\"")
                    ),
                    Some(item_title),
                    Some(sim),
                ) {
                    results.push(rec);
                }
            }
        }
        results
    }

    /// Queries CORE v3 institutional repository index (using CORE API key when configured).
    async fn query_core_oa_by_title(
        client: &reqwest::Client,
        title: &str,
        expected_authors: &[String],
        expected_year: Option<i32>,
        api_key: Option<&str>,
        paper_id: &str,
    ) -> Vec<CandidateRecord> {
        let mut results = Vec::new();
        let clean = Self::sanitize_arxiv_title_phrase(title);
        if clean.len() < 8 {
            return results;
        }
        let q = format!("title:\"{}\"", clean);
        let Ok(url) = url::Url::parse_with_params(
            "https://api.core.ac.uk/v3/search/works",
            &[("q", q.as_str()), ("limit", "3")],
        ) else {
            return results;
        };

        let mut req = client
            .get(url.as_str())
            .timeout(Duration::from_secs(5))
            .header("User-Agent", USER_AGENT_RESOLVER);
        if let Some(k) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
            req = req.header("Authorization", format!("Bearer {}", k));
        }

        let resp = match req.send().await {
            Ok(r) if r.status().is_success() => r,
            _ => return results,
        };
        let Ok(json) = resp.json::<Value>().await else {
            return results;
        };
        let Some(items) = json.get("results").and_then(|r| r.as_array()) else {
            return results;
        };

        for item in items {
            let item_title = item.get("title").and_then(|t| t.as_str()).unwrap_or("");
            let item_year = item
                .get("yearPublished")
                .and_then(|y| y.as_i64())
                .map(|y| y as i32);
            let item_authors: Vec<String> = item
                .get("authors")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|au| {
                            au.get("name").and_then(|n| n.as_str()).map(str::to_string)
                        })
                        .collect()
                })
                .unwrap_or_default();

            let sim = CandidateVerifier::compute_bibliographic_similarity(
                title,
                item_title,
                expected_authors,
                &item_authors,
                expected_year,
                item_year,
            );
            if sim < 0.62 {
                continue;
            }

            if let Some(dl_url) = item.get("downloadUrl").and_then(|u| u.as_str()) {
                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    dl_url,
                    "core_repository",
                    "open_access_preprint_mirror",
                    "repository_version",
                    &format!(
                        "CORE institutional repository PDF ({:.0}% match)",
                        sim * 100.0
                    ),
                    "{\"source\":\"core_v3\"}",
                    Some(item_title),
                    Some(sim),
                ) {
                    results.push(rec);
                }
            }
        }
        results
    }

    /// Queries HAL Open Archive (`archives-ouvertes.fr`) for author-deposited institutional PDFs.
    async fn query_hal_by_title(
        client: &reqwest::Client,
        title: &str,
        expected_authors: &[String],
        expected_year: Option<i32>,
        paper_id: &str,
    ) -> Vec<CandidateRecord> {
        let mut results = Vec::new();
        let clean = Self::sanitize_arxiv_title_phrase(title);
        if clean.len() < 8 {
            return results;
        }
        let q = format!("title_t:(\"{}\")", clean);
        let Ok(url) = url::Url::parse_with_params(
            "https://api.archives-ouvertes.fr/search/",
            &[
                ("q", q.as_str()),
                ("fl", "title_s,authFullName_s,producedDateY_i,fileMain_s"),
                ("wt", "json"),
                ("rows", "3"),
            ],
        ) else {
            return results;
        };

        let resp = match client
            .get(url.as_str())
            .timeout(Duration::from_secs(5))
            .header("User-Agent", USER_AGENT_RESOLVER)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => return results,
        };
        let Ok(json) = resp.json::<Value>().await else {
            return results;
        };
        let Some(docs) = json
            .get("response")
            .and_then(|r| r.get("docs"))
            .and_then(|d| d.as_array())
        else {
            return results;
        };

        for doc in docs {
            let doc_title = doc
                .get("title_s")
                .and_then(|t| t.as_array())
                .and_then(|a| a.first())
                .and_then(|v| v.as_str())
                .or_else(|| doc.get("title_s").and_then(|v| v.as_str()))
                .unwrap_or("");
            let doc_year = doc
                .get("producedDateY_i")
                .and_then(|y| y.as_i64())
                .map(|y| y as i32);
            let doc_authors: Vec<String> = doc
                .get("authFullName_s")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();

            let sim = CandidateVerifier::compute_bibliographic_similarity(
                title,
                doc_title,
                expected_authors,
                &doc_authors,
                expected_year,
                doc_year,
            );
            if sim < 0.62 {
                continue;
            }

            if let Some(file_url) = doc.get("fileMain_s").and_then(|u| u.as_str()) {
                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    file_url,
                    "hal_open_archive",
                    "open_access_preprint_mirror",
                    "accepted_manuscript",
                    &format!("HAL Open Archive manuscript ({:.0}% match)", sim * 100.0),
                    "{\"source\":\"hal\"}",
                    Some(doc_title),
                    Some(sim),
                ) {
                    results.push(rec);
                }
            }
        }
        results
    }

    async fn query_semantic_scholar_title(
        client: &reqwest::Client,
        title: &str,
        expected_authors: &[String],
        expected_year: Option<i32>,
        api_key: Option<&str>,
        paper_id: &str,
    ) -> Vec<CandidateRecord> {
        let mut candidates = Vec::new();
        let Ok(s2_url) = url::Url::parse_with_params(
            "https://api.semanticscholar.org/graph/v1/paper/search",
            &[
                ("query", title),
                ("limit", "4"),
                ("fields", "title,openAccessPdf,externalIds,year,authors"),
            ],
        ) else {
            return candidates;
        };

        let mut req = client
            .get(s2_url.as_str())
            .timeout(Duration::from_secs(6))
            .header("User-Agent", USER_AGENT_RESOLVER);
        if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
            req = req.header("x-api-key", key);
        }

        let Ok(resp) = req.send().await else {
            return candidates;
        };
        if !resp.status().is_success() {
            return candidates;
        }
        let Ok(json) = resp.json::<Value>().await else {
            return candidates;
        };
        let Some(items) = json.get("data").and_then(|d| d.as_array()) else {
            return candidates;
        };

        for item in items {
            let item_title = item.get("title").and_then(|t| t.as_str()).unwrap_or("");
            let item_year = item.get("year").and_then(|y| y.as_i64()).map(|y| y as i32);
            let item_authors: Vec<String> = item
                .get("authors")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|au| {
                            au.get("name").and_then(|n| n.as_str()).map(str::to_string)
                        })
                        .collect()
                })
                .unwrap_or_default();

            let sim = CandidateVerifier::compute_bibliographic_similarity(
                title,
                item_title,
                expected_authors,
                &item_authors,
                expected_year,
                item_year,
            );
            if sim < 0.60 {
                continue;
            }

            if let Some(pdf_url) = item
                .get("openAccessPdf")
                .and_then(|o| o.get("url"))
                .and_then(|u| u.as_str())
            {
                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    pdf_url,
                    "semantic_scholar_mirror",
                    "open_access_preprint_mirror",
                    "accepted_manuscript",
                    &format!("Semantic Scholar OA mirror ({:.0}% match)", sim * 100.0),
                    &format!(
                        "{{\"title_matched\":true,\"item\":\"{}\"}}",
                        item_title.replace('\"', "\\\"")
                    ),
                    Some(item_title),
                    Some(sim),
                ) {
                    candidates.push(rec);
                }
            }

            if let Some(arxiv_id) = item
                .get("externalIds")
                .and_then(|e| e.get("ArXiv"))
                .and_then(|a| a.as_str())
            {
                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    &format!("https://arxiv.org/pdf/{}.pdf", arxiv_id),
                    "arxiv_mirror",
                    "open_access_preprint_mirror",
                    "preprint",
                    &format!("Discovered author preprint on arXiv: {}", arxiv_id),
                    &format!("{{\"source\":\"arxiv\",\"id\":\"{}\"}}", arxiv_id),
                    Some(item_title),
                    Some(sim),
                ) {
                    candidates.push(rec);
                }
            }

            if let Some(pmc_id) = item
                .get("externalIds")
                .and_then(|e| e.get("PubMedCentral"))
                .and_then(|p| p.as_str())
            {
                let pmc_num = pmc_id.trim_start_matches("PMC");
                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    &format!(
                        "https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC{}&blobtype=pdf",
                        pmc_num
                    ),
                    "europe_pmc_mirror",
                    "open_access_preprint_mirror",
                    "accepted_manuscript",
                    &format!("Discovered full text on PubMed Central: PMC{}", pmc_num),
                    &format!("{{\"source\":\"europe_pmc\",\"pmcid\":\"PMC{}\"}}", pmc_num),
                    Some(item_title),
                    Some(sim),
                ) {
                    candidates.push(rec);
                }
            }
        }
        candidates
    }

    async fn query_europe_pmc_title(
        client: &reqwest::Client,
        title: &str,
        expected_authors: &[String],
        expected_year: Option<i32>,
        paper_id: &str,
    ) -> Vec<CandidateRecord> {
        let mut candidates = Vec::new();
        let ep_query = format!("TITLE:\"{}\"", title);
        let Ok(ep_url) = url::Url::parse_with_params(
            "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
            &[
                ("query", ep_query.as_str()),
                ("format", "json"),
                ("resultType", "core"),
                ("pageSize", "3"),
            ],
        ) else {
            return candidates;
        };

        let Ok(resp) = client
            .get(ep_url.as_str())
            .timeout(Duration::from_secs(6))
            .header("User-Agent", USER_AGENT_RESOLVER)
            .send()
            .await
        else {
            return candidates;
        };
        if !resp.status().is_success() {
            return candidates;
        }
        let Ok(json) = resp.json::<Value>().await else {
            return candidates;
        };
        let Some(items) = json
            .get("resultList")
            .and_then(|r| r.get("result"))
            .and_then(|res| res.as_array())
        else {
            return candidates;
        };

        for item in items {
            let item_title = item.get("title").and_then(|t| t.as_str()).unwrap_or("");
            let item_year = item
                .get("pubYear")
                .and_then(|y| y.as_str())
                .and_then(|s| s.parse::<i32>().ok());
            let author_str = item
                .get("authorString")
                .and_then(|a| a.as_str())
                .unwrap_or("");
            let item_authors: Vec<String> = author_str
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();

            let sim = CandidateVerifier::compute_bibliographic_similarity(
                title,
                item_title,
                expected_authors,
                &item_authors,
                expected_year,
                item_year,
            );
            if sim < 0.60 {
                continue;
            }

            if let Some(pmcid) = item.get("pmcid").and_then(|p| p.as_str()) {
                if let Some(rec) = Self::make_candidate(
                    paper_id,
                    &format!(
                        "https://europepmc.org/backend/ptpmcrender.fcgi?accid={}&blobtype=pdf",
                        pmcid
                    ),
                    "europe_pmc_title",
                    "open_access_preprint_mirror",
                    "accepted_manuscript",
                    &format!("Discovered open-access PMC repository full text: {}", pmcid),
                    &format!("{{\"source\":\"europe_pmc\",\"pmcid\":\"{}\"}}", pmcid),
                    Some(item_title),
                    Some(sim),
                ) {
                    candidates.push(rec);
                }
            }
        }
        candidates
    }

    /// Backwards-compatible title preprint lookup combining Semantic Scholar & Europe PMC.
    pub async fn query_title_preprint_oa(
        client: &reqwest::Client,
        title: &str,
        paper_id: &str,
    ) -> Vec<PdfCandidate> {
        let clean = title.trim();
        if clean.len() < 5 {
            return Vec::new();
        }
        let (s2, ep) = tokio::join!(
            Self::query_semantic_scholar_title(client, clean, &[], None, None, paper_id),
            Self::query_europe_pmc_title(client, clean, &[], None, paper_id),
        );
        s2.into_iter().chain(ep).map(|rec| rec.candidate).collect()
    }

    /// Safely inspects non-IEEE publisher landing pages for Highwire/Open-Access PDF meta tags.
    async fn extract_pdf_from_landing_page_classified(
        client: &reqwest::Client,
        landing_url: &url::Url,
        paper_id: &str,
    ) -> (Option<CandidateRecord>, ProbeRestrictionClass) {
        let resp = match client
            .get(landing_url.as_str())
            .timeout(Duration::from_secs(5))
            .header("User-Agent", USER_AGENT_RESOLVER)
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => return (None, ProbeRestrictionClass::NotPdfOrCorrupt),
        };

        let status = resp.status();
        if !status.is_success() {
            let cls = match status.as_u16() {
                401 | 407 => ProbeRestrictionClass::AuthenticationRequired,
                402 | 403 | 451 => ProbeRestrictionClass::AccessRestricted,
                _ => ProbeRestrictionClass::NotPdfOrCorrupt,
            };
            return (None, cls);
        }

        if let Some(len) = resp.content_length() {
            if len > 5 * 1024 * 1024 {
                return (None, ProbeRestrictionClass::NotPdfOrCorrupt);
            }
        }

        let Ok(body) = resp.text().await else {
            return (None, ProbeRestrictionClass::NotPdfOrCorrupt);
        };

        let html_restriction = CandidateVerifier::classify_html_restriction(&body);

        let candidate_urls: Vec<(String, &'static str)> = {
            let parsed_html = scraper::Html::parse_document(&body);
            let mut urls = Vec::new();

            let selectors = [
                ("meta[name='citation_pdf_url'], meta[property='citation_pdf_url']", "content", "citation_pdf_url"),
                ("meta[name='eprints.document_url']", "content", "eprints.document_url"),
                ("meta[name='biorxiv_pdf'], meta[name='biorxiv_url']", "content", "biorxiv_meta"),
                ("link[type='application/pdf']", "href", "link_alternate_pdf"),
                ("a[data-article-pdf='true'], a.c-pdf-download__link, a.pdf-link, a.download-pdf", "href", "download_button"),
            ];

            for (css, attr, tag) in selectors {
                if let Ok(sel) = scraper::Selector::parse(css) {
                    for el in parsed_html.select(&sel).take(3) {
                        if let Some(val) = el.value().attr(attr) {
                            let trimmed = val.trim();
                            if !trimmed.is_empty() {
                                urls.push((trimmed.to_string(), tag));
                            }
                        }
                    }
                }
            }
            urls
        };

        for (content, tag_name) in candidate_urls {
            if let Some(resolved) = UrlGuard::resolve_link(landing_url, &content) {
                if let Ok(validated) = UrlGuard::validate_url(&resolved) {
                    if let Some(rec) = Self::make_candidate(
                        paper_id,
                        validated.as_str(),
                        "landing_page",
                        "landing_page_meta",
                        "published_version",
                        &format!("Discovered via <{}> metadata tag", tag_name),
                        &format!("{{\"source\":\"landing_page\",\"tag\":\"{}\"}}", tag_name),
                        None,
                        None,
                    ) {
                        return (Some(rec), ProbeRestrictionClass::None);
                    }
                }
            }
        }

        (None, html_restriction)
    }

    fn sanitize_arxiv_title_phrase(title: &str) -> String {
        title
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == '-' || c == ' ' {
                    c
                } else {
                    ' '
                }
            })
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn map_oa_version(raw: &str) -> &'static str {
        match raw {
            "publishedVersion" => "published_version",
            "acceptedVersion" => "accepted_manuscript",
            "submittedVersion" => "preprint",
            _ => "repository_version",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "contacts public scholarly repositories"]
    async fn ieee_repository_smoke() {
        let ctx = PaperResolutionContext {
            paper_id: "ieee-smoke".into(),
            title: "Dual-Student Adversarial Framework With Discriminator and Consistency-Driven Learning for Semi-supervised Medical Image Segmentation".into(),
            canonical_doi: Some("10.1109/JBHI.2025.3597469".into()),
            authors: vec!["Haifan Geng".into(), "Yuhan Geng".into()],
            publication_year: Some(2026),
            primary_landing_url: Some("https://doi.org/10.1109/JBHI.2025.3597469".into()),
            local_pdf_path: None, pdf_url: None, is_open_access: false,
        };
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap();
        let result = PdfResolverService::resolve_with_context(
            None,
            &client,
            ctx,
            ResolutionOptions {
                public_only: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
        eprintln!(
            "IEEE repository lookup: {:?}, URL {:?}",
            result.status, result.best_url
        );
        if let Some(url) = result.best_url {
            assert!(result
                .candidates
                .iter()
                .any(|c| c.url == url
                    && c.access_status == PdfAvailabilityStatus::VerifiedOpenAccess));
            let bytes = client
                .get(url)
                .send()
                .await
                .unwrap()
                .error_for_status()
                .unwrap()
                .bytes()
                .await
                .unwrap();
            assert!(CandidateVerifier::has_valid_pdf_magic_bytes(&bytes));
        } else {
            assert_ne!(result.status, PdfAvailabilityStatus::VerifiedOpenAccess);
        }
    }

    #[test]
    fn test_canonical_route_generation() {
        // arXiv via DOI
        let arxiv_candidates = PdfResolverService::generate_canonical_candidates(
            Some("10.48550/arXiv.1706.03762"),
            None,
            "paper-1",
        );
        assert_eq!(arxiv_candidates.len(), 1);
        assert_eq!(
            arxiv_candidates[0].url,
            "https://arxiv.org/pdf/1706.03762.pdf"
        );
        assert_eq!(arxiv_candidates[0].provider_id, "canonical_arxiv");

        // arXiv via landing URL
        let arxiv_landing = PdfResolverService::generate_canonical_candidates(
            None,
            Some("https://arxiv.org/abs/2301.00001"),
            "paper-2",
        );
        assert_eq!(arxiv_landing.len(), 1);
        assert_eq!(arxiv_landing[0].url, "https://arxiv.org/pdf/2301.00001.pdf");

        // bioRxiv via DOI
        let biorxiv_candidates = PdfResolverService::generate_canonical_candidates(
            Some("10.1101/2020.01.01.123456"),
            None,
            "paper-3",
        );
        assert_eq!(biorxiv_candidates.len(), 1);
        assert_eq!(
            biorxiv_candidates[0].url,
            "https://www.biorxiv.org/content/10.1101/2020.01.01.123456.full.pdf"
        );

        // PLOS via DOI
        let plos_candidates = PdfResolverService::generate_canonical_candidates(
            Some("10.1371/journal.pone.0123456"),
            None,
            "paper-4",
        );
        assert_eq!(plos_candidates.len(), 1);
        assert_eq!(
            plos_candidates[0].url,
            "https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0123456&type=printable"
        );

        // PMC via landing URL
        let pmc_candidates = PdfResolverService::generate_canonical_candidates(
            None,
            Some("https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/"),
            "paper-5",
        );
        assert_eq!(pmc_candidates.len(), 1);
        assert_eq!(
            pmc_candidates[0].url,
            "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/pdf/"
        );

        // arXiv via HTML landing URL
        let arxiv_html = PdfResolverService::generate_canonical_candidates(
            None,
            Some("https://arxiv.org/html/2301.00001v2"),
            "paper-6",
        );
        assert_eq!(arxiv_html.len(), 1);
        assert_eq!(arxiv_html[0].url, "https://arxiv.org/pdf/2301.00001v2.pdf");

        // bioRxiv via landing URL
        let biorxiv_landing = PdfResolverService::generate_canonical_candidates(
            None,
            Some("https://www.biorxiv.org/content/10.1101/2024.01.01.573821v1"),
            "paper-7",
        );
        assert_eq!(biorxiv_landing.len(), 1);
        assert_eq!(
            biorxiv_landing[0].url,
            "https://www.biorxiv.org/content/10.1101/2024.01.01.573821v1.full.pdf"
        );

        // MDPI via DOI
        let mdpi_cand = PdfResolverService::generate_canonical_candidates(
            Some("10.3390/e25010001"),
            None,
            "paper-8",
        );
        assert_eq!(mdpi_cand.len(), 1);
        assert_eq!(
            mdpi_cand[0].url,
            "https://www.mdpi.com/10.3390/e25010001/pdf"
        );
        assert_eq!(mdpi_cand[0].provider_id, "canonical_mdpi");

        // Commercial publisher route should be tagged publisher_direct_probe
        let wiley_cand = PdfResolverService::generate_canonical_candidates(
            Some("10.1002/adma.202400001"),
            None,
            "paper-9",
        );
        assert_eq!(wiley_cand.len(), 1);
        assert_eq!(wiley_cand[0].source_type, "publisher_direct_probe");
    }

    #[test]
    fn test_institutional_proxy_url_builder_enforces_https_and_ssrf_guard() {
        // Valid EZproxy login prefix
        let built = PdfResolverService::build_institutional_access_url(
            Some("https://ezproxy.university.edu/login?url="),
            Some("10.1109/ICICML.2025.10001"),
            Some("https://ieeexplore.ieee.org/document/10001"),
        )
        .expect("HTTPS institutional proxy should construct safely");
        assert!(built.starts_with("https://ezproxy.university.edu/login?url=https%3A%2F%2F"));

        // Reject plaintext http:// or private loopback URLs
        assert!(PdfResolverService::build_institutional_access_url(
            Some("http://ezproxy.university.edu/login?url="),
            Some("10.1109/TEST.2025.1"),
            None,
        )
        .is_none());
        assert!(PdfResolverService::build_institutional_access_url(
            Some("https://127.0.0.1/login?url="),
            Some("10.1109/TEST.2025.1"),
            None,
        )
        .is_none());
    }

    #[test]
    fn test_cached_retrieval_state_short_circuits_resolution() {
        let db = Database::open_in_memory().unwrap();
        {
            let conn = db.lock().unwrap();
            conn.execute(
                "INSERT INTO papers (id, title, clean_title_key, canonical_doi, created_at, updated_at)
                 VALUES ('p-cache', 'Cached IEEE Paper', 'cached ieee paper', '10.1109/CACHE.1', datetime('now'), datetime('now'))",
                [],
            )
            .unwrap();
        }

        let cached_res = PdfResolutionResult {
            paper_id: "p-cache".to_string(),
            status: PdfAvailabilityStatus::AccessRestricted,
            best_url: None,
            candidates: vec![],
            evidence: vec!["Cached evidence".to_string()],
            local_file_path: None,
            sha256_hash: None,
            attempted_sources: vec![],
            institutional_access_url: None,
            from_cache: false,
        };
        PdfResolverService::save_retrieval_cache(Some(&db), "p-cache", &cached_res);

        let loaded = PdfResolverService::try_load_cached_resolution(
            Some(&db),
            "p-cache",
            Some("https://ezproxy.edu/login?url=test"),
        )
        .expect("Cache should return stored state before TTL");
        assert!(loaded.from_cache);
        assert_eq!(loaded.status, PdfAvailabilityStatus::AccessRestricted);
        assert_eq!(
            loaded.institutional_access_url.as_deref(),
            Some("https://ezproxy.edu/login?url=test")
        );
    }

    #[test]
    fn test_sanitize_arxiv_title_phrase_removes_colons_and_quotes() {
        let raw = "CIBCL: A \"Causal-Intervention\" Framework!";
        assert_eq!(
            PdfResolverService::sanitize_arxiv_title_phrase(raw),
            "CIBCL A Causal-Intervention Framework"
        );
    }
}
