use std::collections::{BTreeSet, HashSet};
use std::time::Duration;

use chrono::Utc;
use quick_xml::events::Event;
use quick_xml::Reader;
use regex::Regex;
use reqwest::header::{ETAG, IF_MODIFIED_SINCE, IF_NONE_MATCH, LAST_MODIFIED};
use reqwest::{Client, StatusCode};
use scraper::{Html, Selector};
use sha2::{Digest, Sha256};
use tracing::{debug, info};

use crate::database::Database;
use crate::domain::ai::GenerateRequestInput;
use crate::domain::publish_guide::*;
use crate::errors::AppError;
use crate::repositories::AiRepository;
use crate::scrapers::engine::CrawlEngine;
use crate::scrapers::robots::RobotsCache;
use crate::services::parsers;
use crate::services::publish_guide::journal_verification_service::{
    build_ssrf_safe_client, is_ieee_restricted_url, url_origin, validate_url_with_test_origin,
};
use crate::services::publish_guide::publication_discovery_service::{
    find_bundled_venue_spec, BundledVenueSpec,
};
use crate::services::AiProviderService;

const POLITE_USER_AGENT: &str = concat!(
    "InfinityResearcher/",
    env!("CARGO_PKG_VERSION"),
    " (Desktop Academic Research App; mailto:researcher@local-desktop.app)"
);
const MAX_CHUNK_CHARS: usize = 1100;

/// Outcome of fetching and parsing a remote or bundled venue guideline snapshot.
#[derive(Debug, Clone)]
pub enum FetchGuidelineOutcome {
    /// Remote server returned HTTP 304 Not Modified; no duplicate version created.
    NotModified(GuidelineVersion),
    /// Remote payload normalized to the identical SHA-256 content hash; no duplicate version created.
    Unchanged(GuidelineVersion),
    /// New or updated guideline snapshot extracted with searchable chunks and diff.
    Updated {
        version: GuidelineVersion,
        chunks: Vec<GuidelineChunk>,
        had_previous_version: bool,
    },
}

/// Fetches, sanitizes, parses, diffs, and chunks official venue author guidelines and RSS/Atom feeds.
#[derive(Clone)]
pub struct GuidelineExtractor {
    http_client: Client,
    robots_cache: RobotsCache,
    allowed_test_origin: Option<String>,
}

impl GuidelineExtractor {
    pub fn new(robots_cache: RobotsCache) -> Self {
        let http_client = build_ssrf_safe_client(Duration::from_secs(15), None);
        Self {
            http_client,
            robots_cache,
            allowed_test_origin: None,
        }
    }

    /// Test-only constructor permitting requests to one specific `wiremock` origin while keeping
    /// strict `UrlGuard`, redirect validation, IEEE policy blocking, and `robots.txt` enforcement.
    pub fn new_with_test_origin(
        robots_cache: RobotsCache,
        allowed_test_origin: Option<String>,
    ) -> Self {
        let clean_origin = allowed_test_origin.map(|s| s.trim_end_matches('/').to_string());
        let http_client = build_ssrf_safe_client(Duration::from_secs(10), clean_origin.clone());
        Self {
            http_client,
            robots_cache,
            allowed_test_origin: clean_origin,
        }
    }

    /// Fetches `guidelines_url` (or `rss_feed_url`), enforces SSRF + redirect + `IEEE_POLICY_RESTRICTION`
    /// + `robots.txt` + bounded 10MB body reading, checks conditional HTTP & SHA-256 diffing, and
    /// extracts structured `GuidelineRules` + `GuidelineChunk`s.
    pub async fn fetch_and_extract(
        &self,
        db: &Database,
        ai_service: &AiProviderService,
        venue: &VenueRecord,
        previous: Option<&GuidelineVersion>,
        force_fetch: bool,
    ) -> Result<FetchGuidelineOutcome, AppError> {
        let target_url_str = venue
            .guidelines_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                venue
                    .rss_feed_url
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            })
            .ok_or_else(|| {
                AppError::Validation(format!(
                    "Venue '{}' has no guidelines_url or rss_feed_url configured.",
                    venue.name
                ))
            })?;

        let parsed_url =
            validate_url_with_test_origin(target_url_str, self.allowed_test_origin.as_deref())
                .map_err(|e| {
                    AppError::Validation(format!("Blocked unsafe guidelines URL: {}", e))
                })?;

        // Tier C / IEEE compliance enforcement
        if is_ieee_restricted_url(&parsed_url) {
            return Err(AppError::Validation(
                "IEEE_POLICY_RESTRICTION: IEEE Xplore terms prohibit automated scraping or polling of IEEE domains. Use the bundled IEEE guidelines or review the official page manually."
                    .to_string(),
            ));
        }

        // Check robots.txt and crawl delay
        let origin = url_origin(&parsed_url);
        let robots = self
            .robots_cache
            .get_or_fetch(&origin, &self.http_client, POLITE_USER_AGENT)
            .await;

        let path_with_query = match parsed_url.query() {
            Some(q) => format!("{}?{}", parsed_url.path(), q),
            None => parsed_url.path().to_string(),
        };
        if !robots.is_allowed(&path_with_query, POLITE_USER_AGENT) {
            return Err(AppError::Validation(format!(
                "Robots.txt policy disallows automated polling of {}",
                parsed_url
            )));
        }
        if let Some(delay) = robots.crawl_delay(POLITE_USER_AGENT) {
            let capped = delay.min(Duration::from_secs(5));
            if !capped.is_zero() {
                debug!(url = %parsed_url, delay_ms = capped.as_millis(), "Honoring robots.txt Crawl-delay");
                tokio::time::sleep(capped).await;
            }
        }

        // Build HTTP request with conditional validation headers unless force_fetch
        let mut req = self
            .http_client
            .get(parsed_url.as_str())
            .header("User-Agent", POLITE_USER_AGENT)
            .header(
                "Accept",
                "text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/xml,text/plain;q=0.9,*/*;q=0.8",
            );

        if !force_fetch {
            if let Some(prev) = previous {
                if let Some(ref etag) = prev.etag {
                    if !etag.trim().is_empty() {
                        req = req.header(IF_NONE_MATCH, etag.trim());
                    }
                }
                if let Some(ref lm) = prev.last_modified {
                    if !lm.trim().is_empty() {
                        req = req.header(IF_MODIFIED_SINCE, lm.trim());
                    }
                }
            }
        }

        let resp = req.send().await.map_err(|e| {
            let msg = e.to_string();
            if msg.contains("IEEE_POLICY_RESTRICTION") {
                AppError::Validation(msg)
            } else if msg.contains("Anti-SSRF") {
                AppError::Validation(format!("Blocked unsafe redirect: {}", msg))
            } else {
                AppError::Network(format!(
                    "Failed fetching guidelines from {}: {}",
                    parsed_url, msg
                ))
            }
        })?;

        let status = resp.status();
        if status == StatusCode::NOT_MODIFIED {
            if let Some(prev) = previous {
                info!(venue_id = %venue.id, url = %parsed_url, "Guidelines returned 304 Not Modified");
                return Ok(FetchGuidelineOutcome::NotModified(prev.clone()));
            }
        }

        if !status.is_success() {
            return Err(AppError::Network(format!(
                "Guidelines endpoint {} returned HTTP {}",
                parsed_url, status
            )));
        }

        let resolved_url = resp.url().as_str().to_string();
        let etag = resp
            .headers()
            .get(ETAG)
            .and_then(|v| v.to_str().ok())
            .map(ToOwned::to_owned);
        let last_modified = resp
            .headers()
            .get(LAST_MODIFIED)
            .and_then(|v| v.to_str().ok())
            .map(ToOwned::to_owned);
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();

        let body = CrawlEngine::read_response_body_bounded(resp)
            .await
            .map_err(AppError::Network)?;

        let is_feed = content_type.contains("rss")
            || content_type.contains("atom")
            || content_type.contains("xml")
            || body.trim_start().starts_with("<rss")
            || body.trim_start().starts_with("<feed")
            || (body.trim_start().starts_with("<?xml")
                && (body.contains("<rss") || body.contains("<feed")));

        let (retrieval_method, extracted_text, effective_date) = if is_feed {
            let (txt, eff_date) = parse_rss_or_atom(&body);
            ("http_rss".to_string(), txt, eff_date)
        } else if content_type.contains("text/plain") || content_type.contains("text/markdown") {
            (
                "http_text".to_string(),
                normalize_extracted_text(&body),
                None,
            )
        } else {
            let txt = parse_html_guidelines(&body);
            ("http_html".to_string(), txt, None)
        };

        if extracted_text.trim().is_empty() {
            return Err(AppError::Validation(format!(
                "Fetched guideline document at {} yielded no readable text.",
                resolved_url
            )));
        }

        let content_hash = sha256_hex(&extracted_text);
        if let Some(prev) = previous {
            if prev.content_hash == content_hash {
                info!(
                    venue_id = %venue.id,
                    hash = %content_hash,
                    "Fetched guideline content hash matches current version; skipping duplicate"
                );
                return Ok(FetchGuidelineOutcome::Unchanged(prev.clone()));
            }
        }

        // Deterministic rules + bundled template baseline
        let mut parsed_rules = extract_rules_deterministically(&extracted_text);
        if let Some(ref tmpl_id) = venue.bundled_template_id {
            if let Some(spec) = find_bundled_venue_spec(tmpl_id) {
                merge_bundled_rules(&mut parsed_rules, spec);
            }
        }

        // Optional AI structured rule enrichment (`contains_paper_data = false` — public guidelines only!)
        if let Some(ai_rules) =
            Self::try_ai_extract_rules(db, ai_service, &venue.name, &extracted_text).await
        {
            merge_missing_rules(&mut parsed_rules, ai_rules);
        }

        let now = Utc::now().to_rfc3339();
        let (diff_opt, change_severity, change_summary) =
            compute_guideline_diff(previous, &parsed_rules, &extracted_text);

        let version_id = format!("gv_{}", uuid::Uuid::new_v4());
        let mut chunks =
            chunk_guideline_text(&version_id, &venue.id, &extracted_text, &resolved_url, &now);

        // Optional local embedding lookup if explicitly configured and healthy
        Self::maybe_attach_embeddings(db, &mut chunks).await;

        let next_ver_num = previous.map(|p| p.version_number + 1).unwrap_or(1);
        let verif_status = if venue.verification_status == VerificationStatus::PredatoryRisk {
            VerificationStatus::Caution
        } else if venue.verification_status == VerificationStatus::Verified {
            VerificationStatus::Verified
        } else {
            VerificationStatus::Caution
        };

        let version = GuidelineVersion {
            id: version_id,
            venue_id: venue.id.clone(),
            version_number: next_ver_num,
            source_url: resolved_url,
            retrieval_method,
            content_hash,
            etag,
            last_modified,
            effective_date,
            retrieved_at: now,
            verification_status: verif_status,
            raw_text: extracted_text,
            parsed_rules,
            diff_from_prev: diff_opt,
            change_summary,
            ai_explanation: None,
            change_severity: Some(change_severity),
            is_current: true,
        };

        Ok(FetchGuidelineOutcome::Updated {
            version,
            chunks,
            had_previous_version: previous.is_some(),
        })
    }

    async fn try_ai_extract_rules(
        db: &Database,
        ai_service: &AiProviderService,
        venue_name: &str,
        raw_text: &str,
    ) -> Option<GuidelineRules> {
        // Only invoke AI when a non-in_app_local or healthy local provider is explicitly ready
        // so offline/test workflows never hang waiting on dead local sockets.
        let providers = {
            let conn = db.lock().ok()?;
            AiRepository::list_providers(&conn).ok()?
        };
        let has_ready_provider = providers.into_iter().any(|p| {
            p.is_enabled
                && p.id != "in_app_local"
                && p.last_health_status == "healthy"
                && (p.is_local || ai_service.is_provider_ready(&p))
                && AiProviderService::verify_privacy_guards(db, &p, false).is_ok()
        });
        if !has_ready_provider {
            return None;
        }

        let bounded: String = raw_text.chars().take(8000).collect();
        let prompt = format!(
            "Extract structured author submission rules for \"{}\" from the official public guideline text below.\n\
             Return ONLY valid JSON matching GuidelineRules fields (use null or [] when not stated; NEVER guess):\n\
             {{\n\
               \"page_limit\": number_or_null,\n\
               \"word_limit\": number_or_null,\n\
               \"abstract_word_limit\": number_or_null,\n\
               \"reference_limit\": number_or_null,\n\
               \"required_sections\": [\"string\"],\n\
               \"required_declarations\": [\"ethics|funding|conflict_of_interest|ai_disclosure|data_availability\"],\n\
               \"citation_style\": \"string_or_null\",\n\
               \"column_layout\": \"string_or_null\",\n\
               \"font_spec\": \"string_or_null\",\n\
               \"margin_spec\": \"string_or_null\",\n\
               \"page_size\": \"string_or_null\",\n\
               \"review_mode\": \"string_or_null\",\n\
               \"submission_formats\": [\"string\"],\n\
               \"ai_policy_summary\": \"string_or_null\",\n\
               \"ethics_requirements\": [\"string\"],\n\
               \"deadlines\": [\"string\"]\n\
             }}\n\nGUIDELINE TEXT:\n{}",
            venue_name, bounded
        );

        let req = GenerateRequestInput {
            prompt,
            system_instruction: Some(
                "Extract factual publishing rules from official venue documentation. Return valid JSON only."
                    .to_string(),
            ),
            paper_id: None,
            task_type: Some("quick_summary".to_string()),
            audience_level: Some("researcher".to_string()),
            reading_mode: None,
            rag_scope: Some("none".to_string()),
            provider_override: None,
            model_override: None,
            ui_context: None,
        };

        // Public venue documentation contains NO confidential user manuscript data (`contains_paper_data = false`).
        let resp = ai_service.generate(db, &req, None).await.ok()?;
        parsers::parse_json_typed::<GuidelineRules>(&resp.text).ok()
    }

    async fn maybe_attach_embeddings(db: &Database, chunks: &mut [GuidelineChunk]) {
        let embed_cfg = {
            let Ok(conn) = db.lock() else {
                return;
            };
            let Ok(Some(route)) = AiRepository::get_task_route(&conn, "embeddings") else {
                return;
            };
            let Ok(Some(provider)) = AiRepository::get_provider(&conn, &route.provider_id) else {
                return;
            };
            if !provider.is_enabled
                || !provider.is_local
                || provider.last_health_status != "healthy"
            {
                return;
            }
            let model = provider
                .embedding_model
                .clone()
                .unwrap_or_else(|| route.model_id.clone());
            Some((provider.id, provider.endpoint_url, model))
        };

        let Some((pid, endpoint, model)) = embed_cfg else {
            return;
        };

        let client = Client::builder()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap_or_default();

        for chunk in chunks.iter_mut().take(16) {
            let embed_opt = if pid == "ollama_local" {
                let url = format!("{}/api/embeddings", endpoint.trim_end_matches('/'));
                match client
                    .post(&url)
                    .json(&serde_json::json!({
                        "model": model,
                        "prompt": chunk.content_text
                    }))
                    .send()
                    .await
                {
                    Ok(r) if r.status().is_success() => r
                        .json::<serde_json::Value>()
                        .await
                        .ok()
                        .and_then(|v| v.get("embedding").cloned())
                        .and_then(|arr| serde_json::to_string(&arr).ok()),
                    _ => None,
                }
            } else {
                None
            };
            chunk.embedding_json = embed_opt;
        }
    }
}

/// Builds a baseline `GuidelineRules`, `Vec<GuidelineChunk>`, and SHA-256 hash from a bundled
/// template specification and its `templates/<id>/guidelines.md` markdown content.
pub(crate) fn build_bundled_guideline_snapshot(
    venue_id: &str,
    spec: &BundledVenueSpec,
    markdown_text: &str,
    now: &str,
) -> (GuidelineRules, Vec<GuidelineChunk>, String) {
    let mut rules = extract_rules_deterministically(markdown_text);
    merge_bundled_rules(&mut rules, spec);

    let version_id = format!("gv_bundled_{}", spec.id);
    let chunks = chunk_guideline_text(
        &version_id,
        venue_id,
        markdown_text,
        spec.guidelines_url,
        now,
    );
    let hash = sha256_hex(markdown_text);
    (rules, chunks, hash)
}

fn merge_bundled_rules(rules: &mut GuidelineRules, spec: &BundledVenueSpec) {
    if rules.page_limit.is_none() {
        rules.page_limit = spec.page_limit;
    }
    if rules.column_layout.is_none() {
        rules.column_layout = Some(spec.column_layout.to_string());
    }
    if rules.font_spec.is_none() {
        rules.font_spec = Some(spec.font_spec.to_string());
    }
    if rules.margin_spec.is_none() {
        rules.margin_spec = Some(spec.margin_spec.to_string());
    }
    if rules.page_size.is_none() {
        rules.page_size = Some(spec.page_size.to_string());
    }
    if rules.citation_style.is_none() {
        rules.citation_style = Some(spec.citation_style.to_string());
    }
    if rules.review_mode.is_none() {
        rules.review_mode = Some(spec.review_mode.to_string());
    }
    if rules.submission_formats.is_empty() {
        rules.submission_formats = vec!["PDF".to_string(), "LaTeX".to_string()];
    }
    for sec in spec.required_sections {
        if !rules
            .required_sections
            .iter()
            .any(|s| s.eq_ignore_ascii_case(sec))
        {
            rules.required_sections.push((*sec).to_string());
        }
    }
    for decl in spec.required_declarations {
        if !rules
            .required_declarations
            .iter()
            .any(|d| d.eq_ignore_ascii_case(decl))
        {
            rules.required_declarations.push((*decl).to_string());
        }
    }
}

fn merge_missing_rules(target: &mut GuidelineRules, ai: GuidelineRules) {
    if target.page_limit.is_none() {
        target.page_limit = ai.page_limit;
    }
    if target.word_limit.is_none() {
        target.word_limit = ai.word_limit;
    }
    if target.abstract_word_limit.is_none() {
        target.abstract_word_limit = ai.abstract_word_limit;
    }
    if target.reference_limit.is_none() {
        target.reference_limit = ai.reference_limit;
    }
    if target.citation_style.is_none() {
        target.citation_style = ai.citation_style;
    }
    if target.column_layout.is_none() {
        target.column_layout = ai.column_layout;
    }
    if target.font_spec.is_none() {
        target.font_spec = ai.font_spec;
    }
    if target.margin_spec.is_none() {
        target.margin_spec = ai.margin_spec;
    }
    if target.page_size.is_none() {
        target.page_size = ai.page_size;
    }
    if target.review_mode.is_none() {
        target.review_mode = ai.review_mode;
    }
    if target.ai_policy_summary.is_none() {
        target.ai_policy_summary = ai.ai_policy_summary;
    }
    if target.required_sections.is_empty() {
        target.required_sections = ai.required_sections;
    }
    if target.required_declarations.is_empty() {
        target.required_declarations = ai.required_declarations;
    }
    if target.submission_formats.is_empty() {
        target.submission_formats = ai.submission_formats;
    }
    if target.ethics_requirements.is_empty() {
        target.ethics_requirements = ai.ethics_requirements;
    }
    if target.deadlines.is_empty() {
        target.deadlines = ai.deadlines;
    }
}

pub(crate) fn sha256_hex(text: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(text.as_bytes());
    format!("{:x}", hasher.finalize())
}

fn normalize_extracted_text(raw: &str) -> String {
    raw.lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Parses HTML author guidelines cleanly into Markdown-structured sections using `scraper`.
pub fn parse_html_guidelines(html: &str) -> String {
    let document = Html::parse_document(html);
    let mut blocks: Vec<String> = Vec::new();

    if let Ok(title_sel) = Selector::parse("title") {
        if let Some(el) = document.select(&title_sel).next() {
            let t = el.text().collect::<Vec<_>>().join(" ");
            let clean = t.split_whitespace().collect::<Vec<_>>().join(" ");
            if !clean.is_empty() {
                blocks.push(format!("# {}", clean));
            }
        }
    }

    let container_sel = Selector::parse("main, article, [role='main'], body").unwrap();
    let item_sel = Selector::parse("h1, h2, h3, h4, p, li, tr").unwrap();

    let root = document.select(&container_sel).next();
    let mut seen = HashSet::new();
    if let Some(root_el) = root {
        for el in root_el.select(&item_sel) {
            // Skip content inside nav/footer/script/style ancestors
            let skip = el.ancestors().any(|anc| {
                anc.value().as_element().is_some_and(|e| {
                    matches!(e.name(), "nav" | "footer" | "script" | "style" | "noscript")
                })
            });
            if skip {
                continue;
            }
            let text = el.text().collect::<Vec<_>>().join(" ");
            let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
            if clean.is_empty() {
                continue;
            }
            let tag = el.value().name();
            let line = match tag {
                "h1" => format!("# {}", clean),
                "h2" => format!("## {}", clean),
                "h3" => format!("### {}", clean),
                "h4" => format!("#### {}", clean),
                "li" => format!("- {}", clean),
                _ => clean,
            };
            if seen.insert(line.clone()) {
                blocks.push(line);
            }
        }
    }

    blocks.join("\n")
}

/// Parses RSS 2.0 or Atom XML feeds using `quick-xml`, returning `(normalized_text, latest_pub_date)`.
pub fn parse_rss_or_atom(xml: &str) -> (String, Option<String>) {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut in_item = false;
    let mut current_tag = String::new();
    let mut title = String::new();
    let mut link = String::new();
    let mut date = String::new();
    let mut desc = String::new();
    let mut entries: Vec<String> = Vec::new();
    let mut latest_date: Option<String> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = std::str::from_utf8(e.local_name().as_ref())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if local == "item" || local == "entry" {
                    in_item = true;
                    title.clear();
                    link.clear();
                    date.clear();
                    desc.clear();
                } else if in_item {
                    current_tag = local;
                    if current_tag == "link" && link.is_empty() {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"href" {
                                if let Ok(v) = attr.unescape_value() {
                                    link = v.trim().to_string();
                                }
                            }
                        }
                    }
                }
            }
            Ok(Event::Empty(ref e)) if in_item => {
                let local = std::str::from_utf8(e.local_name().as_ref())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if local == "link" && link.is_empty() {
                    for attr in e.attributes().flatten() {
                        if attr.key.local_name().as_ref() == b"href" {
                            if let Ok(v) = attr.unescape_value() {
                                link = v.trim().to_string();
                            }
                        }
                    }
                }
            }
            Ok(Event::Text(ref e)) if in_item => {
                if let Ok(t) = e.unescape() {
                    match current_tag.as_str() {
                        "title" => title.push_str(&t),
                        "link" => link.push_str(&t),
                        "pubdate" | "updated" | "published" => date.push_str(&t),
                        "description" | "summary" | "content" => desc.push_str(&t),
                        _ => {}
                    }
                }
            }
            Ok(Event::CData(ref e)) if in_item => {
                if let Ok(t) = std::str::from_utf8(e.as_ref()) {
                    match current_tag.as_str() {
                        "title" => title.push_str(t),
                        "description" | "summary" | "content" => desc.push_str(t),
                        _ => {}
                    }
                }
            }
            Ok(Event::End(ref e)) => {
                let local = std::str::from_utf8(e.local_name().as_ref())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if local == "item" || local == "entry" {
                    in_item = false;
                    let clean_title = title.split_whitespace().collect::<Vec<_>>().join(" ");
                    let clean_date = date.split_whitespace().collect::<Vec<_>>().join(" ");
                    let clean_desc_html = parse_html_guidelines(&desc);
                    let clean_desc = if clean_desc_html.trim().is_empty() {
                        desc.split_whitespace().collect::<Vec<_>>().join(" ")
                    } else {
                        clean_desc_html
                    };
                    if latest_date.is_none() && !clean_date.is_empty() {
                        latest_date = Some(clean_date.clone());
                    }
                    let mut block = String::new();
                    if !clean_title.is_empty() {
                        block.push_str(&format!("## {}\n", clean_title));
                    }
                    if !clean_date.is_empty() {
                        block.push_str(&format!("Published: {}\n", clean_date));
                    }
                    if !link.trim().is_empty() {
                        block.push_str(&format!("Link: {}\n", link.trim()));
                    }
                    if !clean_desc.is_empty() {
                        block.push_str(&clean_desc);
                    }
                    if !block.trim().is_empty() {
                        entries.push(block.trim().to_string());
                    }
                }
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    (entries.join("\n\n"), latest_date)
}

/// Deterministically parses quantitative and structural submission rules from guideline text.
pub fn extract_rules_deterministically(text: &str) -> GuidelineRules {
    let mut rules = GuidelineRules::default();
    let lower = text.to_ascii_lowercase();

    // 1. Page limit
    if let Ok(re) = Regex::new(
        r"(?i)(?:max(?:imum)?|up\s+to|page\s+limit(?:\s+is)?|capped\s+at|limit\s+of)\s*[:\-*]?\s*\*?\*?(?:\d+\s*[–\-]\s*)?(\d{1,3})\s*pages?",
    ) {
        if let Some(caps) = re.captures(text) {
            if let Some(val) = caps.get(1).and_then(|m| m.as_str().parse::<i32>().ok()) {
                if (1..=200).contains(&val) {
                    rules.page_limit = Some(val);
                }
            }
        }
    }

    // 2. Word limit (avoid matching abstract word limit)
    if let Ok(re) = Regex::new(
        r"(?i)(?:manuscript|body|paper|full\s+text|total)\s+(?:word\s+limit|length)\s*[:\-]?\s*(?:max(?:imum)?|up\s+to)?\s*(\d[\d,]{2,5})\s*words?",
    ) {
        if let Some(caps) = re.captures(text) {
            if let Some(val) = caps
                .get(1)
                .and_then(|m| m.as_str().replace(',', "").parse::<i64>().ok())
            {
                rules.word_limit = Some(val);
            }
        }
    }

    // 3. Abstract word limit
    if let Ok(re) = Regex::new(
        r"(?i)abstract[^.\n]{0,40}?(?:max(?:imum)?|up\s+to|limit(?:\s+of)?|no\s+more\s+than)\s*(\d{2,4})\s*words?",
    ) {
        if let Some(caps) = re.captures(text) {
            if let Some(val) = caps.get(1).and_then(|m| m.as_str().parse::<i64>().ok()) {
                rules.abstract_word_limit = Some(val);
            }
        }
    }

    // 4. Reference limit
    if let Ok(re) = Regex::new(r"(?i)(?:max(?:imum)?|up\s+to|limit\s+of)\s*(\d{1,4})\s*references?")
    {
        if let Some(caps) = re.captures(text) {
            if let Some(val) = caps.get(1).and_then(|m| m.as_str().parse::<i64>().ok()) {
                rules.reference_limit = Some(val);
            }
        }
    }

    // 5. Column layout
    if lower.contains("two-column") || lower.contains("two column") || lower.contains("2-column") {
        rules.column_layout = Some("Two-Column".to_string());
    } else if lower.contains("single-column")
        || lower.contains("single column")
        || lower.contains("1-column")
    {
        rules.column_layout = Some("Single-Column".to_string());
    }

    // 6. Page size
    if lower.contains("letterpaper")
        || lower.contains("us letter")
        || lower.contains("8.5 × 11")
        || lower.contains("8.5 x 11")
    {
        rules.page_size = Some("US Letter (8.5 × 11 in)".to_string());
    } else if lower.contains("a4")
        && (lower.contains("210") || lower.contains("margin") || lower.contains("paper"))
    {
        rules.page_size = Some("A4 (210 × 297 mm)".to_string());
    }

    // 7. Citation style
    if lower.contains("natbib")
        || lower.contains("author-year")
        || lower.contains("citep")
        || lower.contains("apa")
    {
        rules.citation_style = Some("Author-Year (natbib)".to_string());
    } else if lower.contains("numeric")
        || lower.contains("ieeenat")
        || lower.contains("ieeetran")
        || lower.contains("vancouver")
    {
        rules.citation_style = Some("Numeric [1]".to_string());
    }

    // 8. Font spec
    if let Ok(re) = Regex::new(
        r"(?i)\b(\d{1,2}\s*pt)\s+(times(?:\s+new\s+roman)?|computer\s+modern|arial|helvetica|calibri)\b",
    ) {
        if let Some(caps) = re.captures(text) {
            let sz = caps
                .get(1)
                .map(|m| m.as_str().replace(' ', ""))
                .unwrap_or_default();
            let fam = caps.get(2).map(|m| m.as_str()).unwrap_or_default();
            rules.font_spec = Some(format!("{} {}", sz, fam));
        }
    }

    // 9. Review mode
    if lower.contains("double-blind") || lower.contains("double blind") {
        rules.review_mode = Some("Double-Blind".to_string());
    } else if lower.contains("single-blind") || lower.contains("single blind") {
        rules.review_mode = Some("Single-Blind".to_string());
    } else if lower.contains("open peer review") {
        rules.review_mode = Some("Open Peer Review".to_string());
    }

    // 10. Required sections
    for (needle, label) in [
        ("limitations", "Limitations"),
        ("broader impact", "Broader Impact"),
        ("impact statement", "Impact Statement"),
        ("abstract", "Abstract"),
        ("introduction", "Introduction"),
        ("conclusion", "Conclusion"),
        ("references", "References"),
    ] {
        if lower.contains(needle)
            && (lower.contains("mandatory")
                || lower.contains("required")
                || lower.contains("must include")
                || lower.contains("always include")
                || matches!(needle, "abstract" | "references"))
        {
            if !rules.required_sections.iter().any(|s| s == label) {
                rules.required_sections.push(label.to_string());
            }
        }
    }

    // 11. Required declarations
    for (pat, key) in [
        ("ethics statement", "ethics"),
        ("ethics approval", "ethics"),
        ("irb", "ethics"),
        ("funding", "funding"),
        ("conflict of interest", "conflict_of_interest"),
        ("competing interest", "conflict_of_interest"),
        ("ai disclosure", "ai_disclosure"),
        ("generative ai", "ai_disclosure"),
        ("data availability", "data_availability"),
    ] {
        if lower.contains(pat)
            && (lower.contains("mandatory")
                || lower.contains("required")
                || lower.contains("must disclose")
                || lower.contains("must declare")
                || lower.contains("declaration"))
            && !rules.required_declarations.iter().any(|d| d == key)
        {
            rules.required_declarations.push(key.to_string());
        }
    }

    // 12. Submission formats
    for (needle, fmt) in [
        ("pdf", "PDF"),
        ("latex", "LaTeX"),
        (".tex", "LaTeX"),
        ("docx", "DOCX"),
        ("word", "DOCX"),
    ] {
        if lower.contains(needle) && !rules.submission_formats.iter().any(|f| f == fmt) {
            rules.submission_formats.push(fmt.to_string());
        }
    }

    // 13. AI policy & ethics & deadlines lines
    for line in text.lines() {
        let trimmed = line.trim();
        let l_low = trimmed.to_ascii_lowercase();
        if rules.ai_policy_summary.is_none()
            && (l_low.contains("generative ai")
                || l_low.contains("ai disclosure")
                || l_low.contains("llm"))
        {
            rules.ai_policy_summary = Some(
                trimmed
                    .trim_start_matches(&['-', '*', '#', ' '][..])
                    .to_string(),
            );
        }
        if (l_low.contains("ethics") || l_low.contains("anonym") || l_low.contains("double-blind"))
            && rules.ethics_requirements.len() < 6
        {
            rules.ethics_requirements.push(
                trimmed
                    .trim_start_matches(&['-', '*', '#', ' '][..])
                    .to_string(),
            );
        }
        if (l_low.contains("deadline")
            || l_low.contains("submission due")
            || l_low.contains("abstract due"))
            && rules.deadlines.len() < 6
        {
            rules.deadlines.push(
                trimmed
                    .trim_start_matches(&['-', '*', '#', ' '][..])
                    .to_string(),
            );
        }
        if (l_low.contains("margin")
            || l_low.contains("booktabs")
            || l_low.contains("figure")
            || l_low.contains("table"))
            && rules.formatting_notes.len() < 8
        {
            rules.formatting_notes.push(
                trimmed
                    .trim_start_matches(&['-', '*', '#', ' '][..])
                    .to_string(),
            );
        }
    }

    rules
}

/// Splits extracted guideline text into section-aware `GuidelineChunk`s for FTS5 citation retrieval.
pub fn chunk_guideline_text(
    version_id: &str,
    venue_id: &str,
    raw_text: &str,
    source_url: &str,
    retrieved_at: &str,
) -> Vec<GuidelineChunk> {
    let mut chunks = Vec::new();
    let mut current_title: Option<String> = None;
    let mut buffer = String::new();
    let mut idx = 0i64;

    let flush_buffer = |title: &Option<String>,
                        buf: &mut String,
                        idx: &mut i64,
                        chunks: &mut Vec<GuidelineChunk>| {
        let trimmed = buf.trim();
        if trimmed.is_empty() {
            buf.clear();
            return;
        }
        let category = classify_rule_category(title.as_deref(), trimmed);
        let token_count = (trimmed.split_whitespace().count() as i64).max(1);
        chunks.push(GuidelineChunk {
            id: format!("gc_{}_{}", version_id, *idx),
            version_id: version_id.to_string(),
            venue_id: venue_id.to_string(),
            chunk_index: *idx,
            rule_category: category,
            section_title: title.clone(),
            content_text: trimmed.to_string(),
            token_count,
            source_url: source_url.to_string(),
            retrieved_at: retrieved_at.to_string(),
            embedding_json: None,
            created_at: retrieved_at.to_string(),
        });
        *idx += 1;
        buf.clear();
    };

    for line in raw_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        if let Some(heading) = trimmed.strip_prefix('#') {
            let h_clean = heading.trim_start_matches('#').trim();
            if !h_clean.is_empty() {
                flush_buffer(&current_title, &mut buffer, &mut idx, &mut chunks);
                current_title = Some(h_clean.to_string());
                continue;
            }
        }

        if buffer.chars().count() + trimmed.chars().count() + 1 > MAX_CHUNK_CHARS
            && !buffer.is_empty()
        {
            flush_buffer(&current_title, &mut buffer, &mut idx, &mut chunks);
        }
        if !buffer.is_empty() {
            buffer.push('\n');
        }
        buffer.push_str(trimmed);
    }

    flush_buffer(&current_title, &mut buffer, &mut idx, &mut chunks);
    chunks
}

fn classify_rule_category(section_title: Option<&str>, text: &str) -> String {
    let combined = format!("{} {}", section_title.unwrap_or(""), text).to_ascii_lowercase();

    if combined.contains("page limit")
        || combined.contains("word limit")
        || combined.contains("pages")
    {
        "length".to_string()
    } else if combined.contains("ethics")
        || combined.contains("double-blind")
        || combined.contains("anonym")
        || combined.contains("conflict of interest")
        || combined.contains("funding")
    {
        "ethics".to_string()
    } else if combined.contains("generative ai") || combined.contains("ai disclosure") {
        "ai_policy".to_string()
    } else if combined.contains("citation")
        || combined.contains("bibliography")
        || combined.contains("reference")
    {
        "citations".to_string()
    } else if combined.contains("deadline") || combined.contains("due") {
        "deadlines".to_string()
    } else if combined.contains("column")
        || combined.contains("margin")
        || combined.contains("font")
        || combined.contains("table")
        || combined.contains("figure")
    {
        "formatting".to_string()
    } else if combined.contains("section")
        || combined.contains("limitations")
        || combined.contains("checklist")
    {
        "sections".to_string()
    } else {
        "general".to_string()
    }
}

/// Computes field-level and section/line diffs comparing a new guideline snapshot against its predecessor.
pub fn compute_guideline_diff(
    previous: Option<&GuidelineVersion>,
    new_rules: &GuidelineRules,
    new_raw_text: &str,
) -> (Option<GuidelineDiff>, ChangeSeverity, Option<String>) {
    let Some(prev) = previous else {
        return (None, ChangeSeverity::None, None);
    };

    let prev_rules = &prev.parsed_rules;
    let mut changed_fields: Vec<GuidelineFieldChange> = Vec::new();

    if prev_rules.page_limit != new_rules.page_limit {
        let severity = match (prev_rules.page_limit, new_rules.page_limit) {
            (Some(old), Some(new)) if new < old => ChangeSeverity::Breaking,
            _ => ChangeSeverity::Major,
        };
        changed_fields.push(GuidelineFieldChange {
            field: "page_limit".to_string(),
            previous_value: prev_rules.page_limit.map(|v| v.to_string()),
            new_value: new_rules.page_limit.map(|v| v.to_string()),
            severity,
        });
    }

    if prev_rules.word_limit != new_rules.word_limit {
        let severity = match (prev_rules.word_limit, new_rules.word_limit) {
            (Some(old), Some(new)) if new < old => ChangeSeverity::Breaking,
            _ => ChangeSeverity::Major,
        };
        changed_fields.push(GuidelineFieldChange {
            field: "word_limit".to_string(),
            previous_value: prev_rules.word_limit.map(|v| v.to_string()),
            new_value: new_rules.word_limit.map(|v| v.to_string()),
            severity,
        });
    }

    if prev_rules.abstract_word_limit != new_rules.abstract_word_limit {
        changed_fields.push(GuidelineFieldChange {
            field: "abstract_word_limit".to_string(),
            previous_value: prev_rules.abstract_word_limit.map(|v| v.to_string()),
            new_value: new_rules.abstract_word_limit.map(|v| v.to_string()),
            severity: ChangeSeverity::Moderate,
        });
    }

    if prev_rules.reference_limit != new_rules.reference_limit {
        changed_fields.push(GuidelineFieldChange {
            field: "reference_limit".to_string(),
            previous_value: prev_rules.reference_limit.map(|v| v.to_string()),
            new_value: new_rules.reference_limit.map(|v| v.to_string()),
            severity: ChangeSeverity::Moderate,
        });
    }

    if prev_rules.review_mode != new_rules.review_mode {
        changed_fields.push(GuidelineFieldChange {
            field: "review_mode".to_string(),
            previous_value: prev_rules.review_mode.clone(),
            new_value: new_rules.review_mode.clone(),
            severity: ChangeSeverity::Breaking,
        });
    }

    if prev_rules.citation_style != new_rules.citation_style {
        changed_fields.push(GuidelineFieldChange {
            field: "citation_style".to_string(),
            previous_value: prev_rules.citation_style.clone(),
            new_value: new_rules.citation_style.clone(),
            severity: ChangeSeverity::Breaking,
        });
    }

    if prev_rules.column_layout != new_rules.column_layout {
        changed_fields.push(GuidelineFieldChange {
            field: "column_layout".to_string(),
            previous_value: prev_rules.column_layout.clone(),
            new_value: new_rules.column_layout.clone(),
            severity: ChangeSeverity::Breaking,
        });
    }

    for (field, prev_opt, new_opt, sev) in [
        (
            "font_spec",
            &prev_rules.font_spec,
            &new_rules.font_spec,
            ChangeSeverity::Moderate,
        ),
        (
            "margin_spec",
            &prev_rules.margin_spec,
            &new_rules.margin_spec,
            ChangeSeverity::Moderate,
        ),
        (
            "page_size",
            &prev_rules.page_size,
            &new_rules.page_size,
            ChangeSeverity::Moderate,
        ),
        (
            "ai_policy_summary",
            &prev_rules.ai_policy_summary,
            &new_rules.ai_policy_summary,
            ChangeSeverity::Major,
        ),
    ] {
        if prev_opt != new_opt {
            changed_fields.push(GuidelineFieldChange {
                field: field.to_string(),
                previous_value: prev_opt.clone(),
                new_value: new_opt.clone(),
                severity: sev,
            });
        }
    }

    for (field, prev_vec, new_vec, sev) in [
        (
            "required_sections",
            &prev_rules.required_sections,
            &new_rules.required_sections,
            ChangeSeverity::Major,
        ),
        (
            "required_declarations",
            &prev_rules.required_declarations,
            &new_rules.required_declarations,
            ChangeSeverity::Major,
        ),
        (
            "submission_formats",
            &prev_rules.submission_formats,
            &new_rules.submission_formats,
            ChangeSeverity::Major,
        ),
        (
            "deadlines",
            &prev_rules.deadlines,
            &new_rules.deadlines,
            ChangeSeverity::Major,
        ),
    ] {
        if prev_vec != new_vec {
            changed_fields.push(GuidelineFieldChange {
                field: field.to_string(),
                previous_value: (!prev_vec.is_empty()).then(|| prev_vec.join(", ")),
                new_value: (!new_vec.is_empty()).then(|| new_vec.join(", ")),
                severity: sev,
            });
        }
    }

    let prev_headings = extract_markdown_headings(&prev.raw_text);
    let new_headings = extract_markdown_headings(new_raw_text);
    let added_sections: Vec<String> = new_headings.difference(&prev_headings).cloned().collect();
    let removed_sections: Vec<String> = prev_headings.difference(&new_headings).cloned().collect();

    let prev_lines: HashSet<&str> = prev
        .raw_text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let new_lines: HashSet<&str> = new_raw_text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let text_lines_added = new_lines.difference(&prev_lines).count() as i64;
    let text_lines_removed = prev_lines.difference(&new_lines).count() as i64;

    let max_severity = changed_fields
        .iter()
        .map(|c| c.severity)
        .max_by_key(|s| severity_rank(*s))
        .unwrap_or_else(|| {
            if !added_sections.is_empty()
                || !removed_sections.is_empty()
                || text_lines_added > 0
                || text_lines_removed > 0
            {
                ChangeSeverity::Minor
            } else {
                ChangeSeverity::None
            }
        });

    let summary = if !changed_fields.is_empty() {
        let parts: Vec<String> = changed_fields
            .iter()
            .take(4)
            .map(|c| {
                format!(
                    "{}: {} -> {}",
                    c.field,
                    c.previous_value.as_deref().unwrap_or("unset"),
                    c.new_value.as_deref().unwrap_or("unset")
                )
            })
            .collect();
        Some(parts.join("; "))
    } else if text_lines_added > 0 || text_lines_removed > 0 {
        Some(format!(
            "Guideline text updated (+{} / -{} lines).",
            text_lines_added, text_lines_removed
        ))
    } else {
        None
    };

    let diff = GuidelineDiff {
        previous_version_id: Some(prev.id.clone()),
        previous_version_number: Some(prev.version_number),
        changed_fields,
        added_sections,
        removed_sections,
        text_lines_added,
        text_lines_removed,
    };

    (Some(diff), max_severity, summary)
}

fn severity_rank(s: ChangeSeverity) -> u8 {
    match s {
        ChangeSeverity::None => 0,
        ChangeSeverity::Minor => 1,
        ChangeSeverity::Moderate => 2,
        ChangeSeverity::Major => 3,
        ChangeSeverity::Breaking => 4,
    }
}

fn extract_markdown_headings(text: &str) -> BTreeSet<String> {
    text.lines()
        .filter_map(|line| {
            let t = line.trim();
            t.strip_prefix('#')
                .map(|rest| rest.trim_start_matches('#').trim().to_string())
                .filter(|h| !h.is_empty())
        })
        .collect()
}
