use std::collections::{HashMap, HashSet};

use chrono::Utc;
use uuid::Uuid;

use crate::database::Database;
use crate::domain::ai::{AiChunkCitation, AiRagContext, GenerateRequestInput};
use crate::domain::publish_guide::*;
use crate::errors::AppError;
use crate::repositories::PublishGuideRepository;
use crate::services::AiProviderService;

const MAX_RETRIEVED_CHUNKS: usize = 8;
const MAX_HISTORY_MESSAGES: usize = 6;
const MAX_PASSAGE_CHARS: usize = 5000;

/// Retrieved guideline chunk normalized for prompt construction and SQLite citation verification.
#[derive(Debug, Clone)]
struct RetrievedChunkEvidence {
    tag: String,
    chunk_id: String,
    version_id: String,
    venue_id: String,
    venue_name: String,
    section_title: Option<String>,
    rule_category: String,
    content_text: String,
    source_url: String,
    retrieved_at: String,
}

pub struct AiGuidanceService;

impl AiGuidanceService {
    /// Grounds a publishing guidance question against stored SQLite `GuidelineChunkSearchHit`s,
    /// `ManuscriptAnalysis`, `VenueRecord`, `GuidelineVersion`, and `ComplianceReport`, invokes
    /// `AiProviderService` (`contains_paper_data = true` whenever manuscript content is bound),
    /// separates Verified Facts / Recommendations / Unverified Info, deterministically verifies
    /// citations against SQLite chunks, and persists both user and assistant `GuidanceMessage`s.
    pub async fn ask_guidance(
        db: &Database,
        ai_service: &AiProviderService,
        session_id: Option<String>,
        prompt: String,
        analysis_id: Option<String>,
        venue_id: Option<String>,
    ) -> Result<GuidanceMessage, AppError> {
        let clean_prompt = prompt.trim().to_string();
        if clean_prompt.is_empty() {
            return Err(AppError::Validation(
                "Guidance prompt must not be empty.".to_string(),
            ));
        }

        let req_session_id = clean_opt(session_id);
        let req_analysis_id = clean_opt(analysis_id);
        let req_venue_id = clean_opt(venue_id);
        let now = Utc::now().to_rfc3339();

        let (
            session,
            analysis,
            venue,
            guideline_version,
            compliance_report,
            history_msgs,
            evidence,
        ) = {
            let mut conn = db.lock()?;

            let session = if let Some(ref sid) = req_session_id {
                PublishGuideRepository::get_guidance_session(&conn, sid)?.ok_or_else(|| {
                    AppError::Validation(format!("Guidance session '{}' not found.", sid))
                })?
            } else {
                let venue_label = if let Some(ref vid) = req_venue_id {
                    PublishGuideRepository::get_venue_by_id(&conn, vid)?.map(|v| v.name)
                } else {
                    None
                };
                let title = build_session_title(venue_label.as_deref(), &clean_prompt);
                let new_session = GuidanceSession {
                    id: Uuid::new_v4().to_string(),
                    title,
                    analysis_id: req_analysis_id.clone(),
                    venue_id: req_venue_id.clone(),
                    created_at: now.clone(),
                    updated_at: now.clone(),
                };
                PublishGuideRepository::create_guidance_session(&conn, &new_session)?
            };

            let effective_analysis_id = req_analysis_id
                .clone()
                .or_else(|| session.analysis_id.clone());
            let effective_venue_id = req_venue_id.clone().or_else(|| session.venue_id.clone());

            let analysis = if let Some(ref aid) = effective_analysis_id {
                let found = PublishGuideRepository::get_manuscript_analysis(&conn, aid)?;
                if found.is_none() && req_analysis_id.is_some() {
                    return Err(AppError::Validation(format!(
                        "Manuscript analysis '{}' not found.",
                        aid
                    )));
                }
                found
            } else {
                None
            };

            let venue = if let Some(ref vid) = effective_venue_id {
                let found = PublishGuideRepository::get_venue_by_id(&conn, vid)?;
                if found.is_none() && req_venue_id.is_some() {
                    return Err(AppError::Validation(format!("Venue '{}' not found.", vid)));
                }
                found
            } else {
                None
            };

            let guideline_version = if let Some(ref v) = venue {
                PublishGuideRepository::get_current_guideline_version(&conn, &v.id)?
            } else {
                None
            };

            let compliance_report = match (&analysis, &venue) {
                (Some(a), Some(v)) => PublishGuideRepository::list_compliance_reports(
                    &conn,
                    Some(&a.id),
                    Some(&v.id),
                    1,
                )?
                .into_iter()
                .next(),
                _ => None,
            };

            let history = PublishGuideRepository::list_guidance_messages(&conn, &session.id)?;

            let user_msg = GuidanceMessage {
                id: Uuid::new_v4().to_string(),
                session_id: session.id.clone(),
                role: GuidanceRole::User,
                content: clean_prompt.clone(),
                citations: Vec::new(),
                guideline_version_ids: guideline_version
                    .as_ref()
                    .map(|g| vec![g.id.clone()])
                    .unwrap_or_default(),
                provider_id: None,
                model_name: None,
                is_verified: true,
                created_at: now.clone(),
            };
            PublishGuideRepository::add_guidance_message(&mut conn, &user_msg)?;

            let evidence = retrieve_guideline_evidence(
                &conn,
                &clean_prompt,
                venue.as_ref(),
                guideline_version.as_ref(),
            )?;

            (
                session,
                analysis,
                venue,
                guideline_version,
                compliance_report,
                history,
                evidence,
            )
        };

        // CRITICAL PRIVACY CONTRACT:
        // Whenever manuscript content (`analysis`) is bound, supply non-empty `AiRagContext` passages
        // so `AiProviderService::generate` computes `contains_paper_data = true` and enforces
        // local_only_mode + cloud_paper_sharing_enabled across primary and fallback providers.
        let rag_ctx = analysis.as_ref().map(|a| {
            build_manuscript_rag_context(
                &clean_prompt,
                a,
                venue.as_ref(),
                compliance_report.as_ref(),
            )
        });

        let llm_prompt = build_guidance_prompt(
            &clean_prompt,
            venue.as_ref(),
            guideline_version.as_ref(),
            compliance_report.as_ref(),
            &evidence,
            &history_msgs,
        );

        let system_instruction = Some(
            "You are a factual academic publishing assistant for Infinity Researcher. \
             Never invent publication fees, deadlines, indexing databases, word/page limits, or external URLs. \
             Structure EVERY answer strictly with these three Markdown headings:\n\
             ### Verified Facts\n\
             (Cite ONLY retrieved guideline chunks `[C1]`, `[C2]`, etc. with source URL and retrieved_at date, or verified venue fields provided below.)\n\
             ### Recommendations\n\
             (Actionable steps tailored to the user's question, manuscript analysis, and compliance gaps.)\n\
             ### Unverified Info\n\
             (Explicitly list any requested details not confirmed by stored guidelines or venue records.)"
                .to_string(),
        );

        let req = GenerateRequestInput {
            prompt: llm_prompt,
            system_instruction,
            paper_id: analysis.as_ref().and_then(|a| a.paper_id.clone()),
            task_type: Some("grounded_qa".to_string()),
            audience_level: Some("researcher".to_string()),
            reading_mode: None,
            rag_scope: analysis.as_ref().map(|_| "paper".to_string()),
            provider_override: None,
            model_override: None,
            ui_context: None,
        };

        let ai_outcome = ai_service.generate(db, &req, rag_ctx.as_ref()).await;

        let (mut answer_text, provider_id, model_name): (
            String,
            Option<String>,
            Option<String>,
        ) = match ai_outcome {
            Ok(resp) if !resp.text.trim().is_empty() => (
                normalize_structured_sections(
                    resp.text.trim(),
                    venue.as_ref(),
                    guideline_version.as_ref(),
                    &evidence,
                ),
                Some(resp.provider_id),
                Some(resp.model_id),
            ),
            Ok(_) => (
                build_deterministic_guidance(
                    &clean_prompt,
                    analysis.as_ref(),
                    venue.as_ref(),
                    guideline_version.as_ref(),
                    compliance_report.as_ref(),
                    &evidence,
                    Some("AI provider returned an empty response; generated deterministic grounded guidance from stored records."),
                ),
                None,
                None,
            ),
            Err(err) => (
                build_deterministic_guidance(
                    &clean_prompt,
                    analysis.as_ref(),
                    venue.as_ref(),
                    guideline_version.as_ref(),
                    compliance_report.as_ref(),
                    &evidence,
                    Some(&format!(
                        "AI generation skipped or blocked ({}); generated deterministic grounded guidance without external transmission.",
                        err
                    )),
                ),
                None,
                None,
            ),
        };

        let (citations, version_ids, msg_verified, unverified_urls) = {
            let conn = db.lock()?;
            verify_citations_and_urls(
                &conn,
                &answer_text,
                venue.as_ref(),
                guideline_version.as_ref(),
                &evidence,
            )?
        };

        if !unverified_urls.is_empty() {
            answer_text.push_str("\n\n> Unverified external URLs mentioned were excluded from verified citations because they are absent from stored venue records and fetched guideline chunks: ");
            answer_text.push_str(&unverified_urls.join(", "));
        }

        let assistant_msg = GuidanceMessage {
            id: Uuid::new_v4().to_string(),
            session_id: session.id,
            role: GuidanceRole::Assistant,
            content: answer_text,
            citations,
            guideline_version_ids: version_ids,
            provider_id,
            model_name,
            is_verified: msg_verified,
            created_at: Utc::now().to_rfc3339(),
        };

        let mut conn = db.lock()?;
        PublishGuideRepository::add_guidance_message(&mut conn, &assistant_msg)
    }
}

fn clean_opt(opt: Option<String>) -> Option<String> {
    opt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn build_session_title(venue_name: Option<&str>, prompt: &str) -> String {
    let snippet: String = prompt
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(48)
        .collect();
    match venue_name {
        Some(v) => {
            if snippet.is_empty() {
                format!("Guidance: {}", v)
            } else {
                format!("{}: {}", v, snippet)
            }
        }
        None if !snippet.is_empty() => format!("Publishing Guidance: {}", snippet),
        None => "Publishing Guidance".to_string(),
    }
}

fn sanitize_fts_query(prompt: &str) -> String {
    let stopwords: HashSet<&str> = [
        "the",
        "and",
        "for",
        "with",
        "that",
        "this",
        "what",
        "when",
        "where",
        "which",
        "how",
        "are",
        "does",
        "can",
        "should",
        "need",
        "about",
        "from",
        "into",
        "your",
        "have",
        "has",
        "will",
        "would",
        "please",
        "tell",
        "give",
        "check",
        "there",
        "their",
        "paper",
        "manuscript",
    ]
    .into_iter()
    .collect();

    let mut tokens: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for raw in prompt.split(|c: char| !c.is_alphanumeric() && c != '_') {
        let low = raw.to_ascii_lowercase();
        if low.len() >= 2 && !stopwords.contains(low.as_str()) && seen.insert(low.clone()) {
            tokens.push(low);
            if tokens.len() >= 10 {
                break;
            }
        }
    }

    if tokens.is_empty() {
        prompt
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .take(5)
            .collect::<Vec<_>>()
            .join(" ")
    } else {
        tokens.join(" OR ")
    }
}

fn retrieve_guideline_evidence(
    conn: &rusqlite::Connection,
    prompt: &str,
    venue: Option<&VenueRecord>,
    guideline_version: Option<&GuidelineVersion>,
) -> Result<Vec<RetrievedChunkEvidence>, AppError> {
    let mut collected: Vec<RetrievedChunkEvidence> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();

    // Cache version metadata (`source_url`, `retrieved_at`) and venue name per venue/version
    let mut version_meta: HashMap<String, (String, String)> = HashMap::new();
    let mut venue_names: HashMap<String, String> = HashMap::new();

    if let Some(gv) = guideline_version {
        version_meta.insert(
            gv.id.clone(),
            (gv.source_url.clone(), gv.retrieved_at.clone()),
        );
    }
    if let Some(v) = venue {
        venue_names.insert(v.id.clone(), v.name.clone());
    }

    let fts_query = sanitize_fts_query(prompt);
    if !fts_query.trim().is_empty() {
        let hits = PublishGuideRepository::search_guideline_chunks(
            conn,
            &fts_query,
            venue.map(|v| v.id.as_str()),
            guideline_version.map(|g| g.id.as_str()),
            true,
            MAX_RETRIEVED_CHUNKS,
        )
        .unwrap_or_default();

        for hit in hits {
            if seen_ids.insert(hit.chunk.id.clone()) {
                let (src_url, ret_at) = resolve_version_meta(
                    conn,
                    &mut version_meta,
                    &hit.chunk.version_id,
                    &hit.chunk.venue_id,
                    venue,
                );
                let v_name = resolve_venue_name(
                    conn,
                    &mut venue_names,
                    &hit.chunk.venue_id,
                    hit.venue_name.as_deref(),
                );
                collected.push(RetrievedChunkEvidence {
                    tag: format!("C{}", collected.len() + 1),
                    chunk_id: hit.chunk.id,
                    version_id: hit.chunk.version_id,
                    venue_id: hit.chunk.venue_id,
                    venue_name: v_name,
                    section_title: hit.chunk.section_title,
                    rule_category: hit.chunk.rule_category,
                    content_text: hit.chunk.content_text,
                    source_url: src_url,
                    retrieved_at: ret_at,
                });
            }
        }
    }

    // Supplement from active version chunks if FTS5 yielded fewer than 3 matches
    if collected.len() < 3 {
        if let Some(gv) = guideline_version {
            let all_chunks = PublishGuideRepository::list_chunks_for_version(conn, &gv.id)?;
            for ch in all_chunks {
                if seen_ids.insert(ch.id.clone()) {
                    let v_name = venue
                        .map(|v| v.name.clone())
                        .unwrap_or_else(|| ch.venue_id.clone());
                    collected.push(RetrievedChunkEvidence {
                        tag: format!("C{}", collected.len() + 1),
                        chunk_id: ch.id,
                        version_id: ch.version_id,
                        venue_id: ch.venue_id,
                        venue_name: v_name,
                        section_title: ch.section_title,
                        rule_category: ch.rule_category,
                        content_text: ch.content_text,
                        source_url: gv.source_url.clone(),
                        retrieved_at: gv.retrieved_at.clone(),
                    });
                    if collected.len() >= MAX_RETRIEVED_CHUNKS {
                        break;
                    }
                }
            }
        }
    }

    Ok(collected)
}

fn resolve_version_meta(
    conn: &rusqlite::Connection,
    cache: &mut HashMap<String, (String, String)>,
    version_id: &str,
    venue_id: &str,
    bound_venue: Option<&VenueRecord>,
) -> (String, String) {
    if let Some(pair) = cache.get(version_id) {
        return pair.clone();
    }
    if let Ok(versions) = PublishGuideRepository::list_guideline_versions(conn, venue_id) {
        for v in versions {
            cache.insert(v.id.clone(), (v.source_url.clone(), v.retrieved_at.clone()));
        }
    }
    if let Some(pair) = cache.get(version_id) {
        return pair.clone();
    }
    let fallback_url = bound_venue
        .and_then(|v| v.guidelines_url.clone())
        .or_else(|| bound_venue.and_then(|v| v.homepage_url.clone()))
        .unwrap_or_default();
    let pair = (fallback_url, String::new());
    cache.insert(version_id.to_string(), pair.clone());
    pair
}

fn resolve_venue_name(
    conn: &rusqlite::Connection,
    cache: &mut HashMap<String, String>,
    venue_id: &str,
    hint: Option<&str>,
) -> String {
    if let Some(name) = cache.get(venue_id) {
        return name.clone();
    }
    if let Some(h) = hint.map(str::trim).filter(|s| !s.is_empty()) {
        cache.insert(venue_id.to_string(), h.to_string());
        return h.to_string();
    }
    if let Ok(Some(v)) = PublishGuideRepository::get_venue_by_id(conn, venue_id) {
        cache.insert(venue_id.to_string(), v.name.clone());
        return v.name;
    }
    venue_id.to_string()
}

fn build_manuscript_rag_context(
    query: &str,
    analysis: &ManuscriptAnalysis,
    venue: Option<&VenueRecord>,
    report: Option<&ComplianceReport>,
) -> AiRagContext {
    let title = analysis
        .title
        .clone()
        .unwrap_or_else(|| analysis.file_name.clone());
    let paper_id_str = analysis
        .paper_id
        .clone()
        .unwrap_or_else(|| analysis.id.clone());

    let mut summary = String::new();
    summary.push_str(&format!(
        "Title: {}\nFile Type: {} | Requires OCR: {}\n",
        title, analysis.file_type, analysis.requires_ocr
    ));
    if let Some(ref m) = analysis.metrics {
        summary.push_str(&format!(
            "Metrics: words={}, pages={:?}, abstract_words={:?}, figures={:?}, tables={:?}, references={:?}, detected_citation_style={:?}, font={:?}/{:?}pt\n",
            m.word_count,
            m.page_count,
            m.abstract_word_count,
            m.figure_count,
            m.table_count,
            m.reference_count,
            m.detected_citation_style,
            m.primary_font,
            m.font_size_pt
        ));
    }
    if let Some(ref domain) = analysis.research_domain {
        summary.push_str(&format!("Research Domain: {}\n", domain));
    }
    if !analysis.subdomains.is_empty() {
        summary.push_str(&format!("Subdomains: {}\n", analysis.subdomains.join(", ")));
    }
    if let Some(ref abs) = analysis.abstract_text {
        summary.push_str(&format!("Abstract: {}\n", abs));
    }
    if let Some(ref meth) = analysis.methodology_summary {
        summary.push_str(&format!("Methodology: {}\n", meth));
    }
    if let Some(ref findings) = analysis.findings_summary {
        summary.push_str(&format!("Findings: {}\n", findings));
    }
    if let Some(ref decls) = analysis.declarations_detected {
        summary.push_str(&format!(
            "Declarations detected: ethics={}, funding={}, coi={}, data_availability={}, ai_disclosure={}\n",
            decls.ethics.detected,
            decls.funding.detected,
            decls.conflict_of_interest.detected,
            decls.data_availability.as_ref().is_some_and(|d| d.detected),
            decls.ai_disclosure.detected
        ));
    }

    let bounded_summary: String = summary.chars().take(MAX_PASSAGE_CHARS).collect();
    let mut passages = vec![AiChunkCitation {
        chunk_id: format!("analysis_{}", analysis.id),
        paper_id: paper_id_str.clone(),
        paper_title: title.clone(),
        page_number: 1,
        section_heading: Some("Manuscript Analysis Summary".to_string()),
        snippet: bounded_summary,
        score: 1.0,
    }];

    if let Some(rep) = report {
        let mut comp_text = format!(
            "Compliance Report for Venue {}: overall={}, score={:.1}%\n",
            venue.map(|v| v.name.as_str()).unwrap_or(&rep.venue_id),
            rep.overall_status.as_str(),
            rep.score
        );
        for item in rep.checks.iter().take(12) {
            comp_text.push_str(&format!(
                "- [{}] {}: {} (Expected: {:?}, Actual: {:?})\n",
                item.status.as_str(),
                item.label,
                item.detail,
                item.expected,
                item.actual
            ));
        }
        passages.push(AiChunkCitation {
            chunk_id: format!("compliance_{}", rep.id),
            paper_id: paper_id_str,
            paper_title: title,
            page_number: 1,
            section_heading: Some("Submission Readiness Checks".to_string()),
            snippet: comp_text.chars().take(MAX_PASSAGE_CHARS).collect(),
            score: 0.95,
        });
    }

    AiRagContext {
        query: query.to_string(),
        scope: "paper".to_string(),
        paper_id: analysis.paper_id.clone(),
        passages,
        warnings: analysis.warnings.clone(),
        is_grounded: true,
    }
}

fn build_guidance_prompt(
    question: &str,
    venue: Option<&VenueRecord>,
    guideline_version: Option<&GuidelineVersion>,
    report: Option<&ComplianceReport>,
    evidence: &[RetrievedChunkEvidence],
    history: &[GuidanceMessage],
) -> String {
    let mut out = String::new();

    if let Some(v) = venue {
        out.push_str("=== TARGET VENUE RECORD (VERIFIED METADATA) ===\n");
        out.push_str(&format!(
            "Name: {}\nType: {:?} | Route: {:?} | Verification Status: {:?}\n",
            v.name, v.venue_type, v.publication_route, v.verification_status
        ));
        if let Some(ref pub_name) = v.publisher {
            out.push_str(&format!("Publisher: {}\n", pub_name));
        }
        if let Some(ref issn) = v.issn {
            out.push_str(&format!("ISSN: {}\n", issn));
        }
        if let Some(ref eissn) = v.eissn {
            out.push_str(&format!("eISSN: {}\n", eissn));
        }
        out.push_str(&format!(
            "Free to read: {:?} | Free to publish: {:?}\n",
            v.is_free_to_read, v.is_free_to_publish
        ));
        if let Some(ref apc) = v.apc_fee {
            out.push_str(&format!("APC Fee: {:?}\n", apc));
        }
        if let Some(ref url) = v.guidelines_url {
            out.push_str(&format!("Official Guidelines URL: {}\n", url));
        }
        if let Some(ref url) = v.homepage_url {
            out.push_str(&format!("Homepage URL: {}\n", url));
        }
        out.push('\n');
    }

    if let Some(gv) = guideline_version {
        out.push_str("=== ACTIVE GUIDELINE VERSION ===\n");
        out.push_str(&format!(
            "Version #{} (id: {}, retrieved_at: {}, source_url: {})\n",
            gv.version_number, gv.id, gv.retrieved_at, gv.source_url
        ));
        if let Some(pl) = gv.parsed_rules.page_limit {
            out.push_str(&format!("Parsed Rule Page Limit: {}\n", pl));
        }
        if let Some(wl) = gv.parsed_rules.word_limit {
            out.push_str(&format!("Parsed Rule Word Limit: {}\n", wl));
        }
        if let Some(ref cs) = gv.parsed_rules.citation_style {
            out.push_str(&format!("Parsed Citation Style: {}\n", cs));
        }
        if let Some(ref rm) = gv.parsed_rules.review_mode {
            out.push_str(&format!("Parsed Review Mode: {}\n", rm));
        }
        out.push('\n');
    }

    if let Some(rep) = report {
        out.push_str(&format!(
            "=== LATEST COMPLIANCE STATUS ===\nOverall: {} ({:.1}%)\n\n",
            rep.overall_status.as_str(),
            rep.score
        ));
    }

    out.push_str("=== RETRIEVED GUIDELINE CHUNKS ===\n");
    if evidence.is_empty() {
        out.push_str("(No stored guideline chunks matched this query yet.)\n\n");
    } else {
        for ev in evidence {
            out.push_str(&format!(
                "[{}] Venue: {} | Section: {} | Category: {} | Source URL: {} | Retrieved At: {}\n{}\n\n",
                ev.tag,
                ev.venue_name,
                ev.section_title.as_deref().unwrap_or("General"),
                ev.rule_category,
                ev.source_url,
                ev.retrieved_at,
                ev.content_text.chars().take(700).collect::<String>()
            ));
        }
    }

    if !history.is_empty() {
        out.push_str("=== RECENT CONVERSATION HISTORY ===\n");
        let skip = history.len().saturating_sub(MAX_HISTORY_MESSAGES);
        for m in &history[skip..] {
            out.push_str(&format!(
                "{:?}: {}\n",
                m.role,
                m.content.chars().take(350).collect::<String>()
            ));
        }
        out.push('\n');
    }

    out.push_str(&format!(
        "=== USER QUESTION ===\n{}\n\n\
         Respond accurately using the exact three headings: ### Verified Facts, ### Recommendations, ### Unverified Info.",
        question
    ));

    out
}

fn normalize_structured_sections(
    raw_text: &str,
    venue: Option<&VenueRecord>,
    guideline_version: Option<&GuidelineVersion>,
    evidence: &[RetrievedChunkEvidence],
) -> String {
    let lower = raw_text.to_ascii_lowercase();
    let has_verified = lower.contains("verified facts");
    let has_recs = lower.contains("recommendations");
    let has_unverified = lower.contains("unverified");

    if has_verified && has_recs && has_unverified {
        return raw_text.to_string();
    }

    let mut out = String::from(raw_text);
    if !has_verified {
        out.push_str("\n\n### Verified Facts\n");
        if evidence.is_empty() && venue.is_none() {
            out.push_str("- No stored guideline chunks were available for citation.\n");
        } else {
            for ev in evidence.iter().take(4) {
                let snippet: String = ev.content_text.chars().take(180).collect();
                out.push_str(&format!(
                    "- [{}] {}: {} (Source: {} | Retrieved: {})\n",
                    ev.tag,
                    ev.section_title.as_deref().unwrap_or(&ev.rule_category),
                    snippet.replace('\n', " "),
                    ev.source_url,
                    ev.retrieved_at
                ));
            }
        }
    }
    if !has_recs {
        out.push_str("\n### Recommendations\n- Verify all submission formatting and declaration items against the official guidelines link prior to upload.\n");
    }
    if !has_unverified {
        out.push_str("\n### Unverified Info\n");
        if let Some(gv) = guideline_version {
            out.push_str(&format!(
                "- Only rules present in fetched guideline version #{} (retrieved {}) are verified; confirm any recent call-for-papers updates on {}.\n",
                gv.version_number, gv.retrieved_at, gv.source_url
            ));
        } else {
            out.push_str("- Full official venue author guidelines have not been polled yet.\n");
        }
    }
    out
}

fn build_deterministic_guidance(
    question: &str,
    analysis: Option<&ManuscriptAnalysis>,
    venue: Option<&VenueRecord>,
    guideline_version: Option<&GuidelineVersion>,
    report: Option<&ComplianceReport>,
    evidence: &[RetrievedChunkEvidence],
    ai_notice: Option<&str>,
) -> String {
    let mut verified_lines: Vec<String> = Vec::new();
    let mut rec_lines: Vec<String> = Vec::new();
    let mut unverified_lines: Vec<String> = Vec::new();

    if let Some(v) = venue {
        verified_lines.push(format!(
            "- **Venue Record**: **{}** ({:?}, route: {:?}, verification: {:?}, free-to-read: {:?}, free-to-publish: {:?}). Guidelines URL: {}",
            v.name,
            v.venue_type,
            v.publication_route,
            v.verification_status,
            v.is_free_to_read,
            v.is_free_to_publish,
            v.guidelines_url
                .as_deref()
                .or(v.homepage_url.as_deref())
                .unwrap_or("not recorded")
        ));
        if let Some(ref apc) = v.apc_fee {
            verified_lines.push(format!("- **Recorded APC**: {:?}", apc));
        } else {
            unverified_lines.push(format!(
                "- Official APC / monetary publication fee details for {} are not verified in stored metadata.",
                v.name
            ));
        }
    }

    if let Some(gv) = guideline_version {
        verified_lines.push(format!(
            "- **Active Guideline Snapshot**: Version #{} retrieved at `{}` from `{}`.",
            gv.version_number, gv.retrieved_at, gv.source_url
        ));
        let r = &gv.parsed_rules;
        if let Some(pl) = r.page_limit {
            verified_lines.push(format!("- **Page Limit**: <= {} pages.", pl));
        }
        if let Some(wl) = r.word_limit {
            verified_lines.push(format!("- **Word Limit**: <= {} words.", wl));
        }
        if let Some(ref cs) = r.citation_style {
            verified_lines.push(format!("- **Citation Style**: {}.", cs));
        }
        if let Some(ref rm) = r.review_mode {
            verified_lines.push(format!("- **Peer Review Mode**: {}.", rm));
        }
    } else if let Some(v) = venue {
        unverified_lines.push(format!(
            "- No fetched `GuidelineVersion` is stored yet for {}; poll guidelines first for verified formatting rules.",
            v.name
        ));
    }

    for ev in evidence.iter().take(5) {
        let snippet: String = ev
            .content_text
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(220)
            .collect();
        verified_lines.push(format!(
            "- [{}] **{}**: {} (Source: `{}` | Retrieved: `{}`)",
            ev.tag,
            ev.section_title.as_deref().unwrap_or(&ev.rule_category),
            snippet,
            ev.source_url,
            ev.retrieved_at
        ));
    }

    if verified_lines.is_empty() {
        verified_lines.push(
            "- No matching stored guideline chunks or venue records were found for this query."
                .to_string(),
        );
    }

    if let Some(rep) = report {
        let failing: Vec<_> = rep
            .checks
            .iter()
            .filter(|c| {
                matches!(
                    c.status,
                    ComplianceCheckStatus::Fail | ComplianceCheckStatus::Warn
                )
            })
            .collect();
        if failing.is_empty() {
            rec_lines.push(format!(
                "- Readiness score is {:.1}% ({}); continue final proofreading before submission.",
                rep.score,
                rep.overall_status.as_str()
            ));
        } else {
            for item in failing.iter().take(5) {
                rec_lines.push(format!(
                    "- Address **{}** ({}): {}",
                    item.label,
                    item.status.as_str(),
                    item.actionable_fix.as_deref().unwrap_or(&item.detail)
                ));
            }
        }
    } else if let Some(a) = analysis {
        rec_lines.push(format!(
            "- Run the Compliance Readiness Check for manuscript \"{}\" against your target venue to verify page limits, declarations, and citation rules.",
            a.title.as_deref().unwrap_or(&a.file_name)
        ));
    } else {
        rec_lines.push(
            "- Poll the venue's official author guidelines and analyze your manuscript to unlock tailored page, declaration, and citation checks."
                .to_string(),
        );
    }

    if let Some(a) = analysis {
        if a.requires_ocr {
            unverified_lines.push("- Manuscript text extraction indicated OCR is required; word/section/declaration checks remain unverified.".to_string());
        }
    }
    if let Some(notice) = ai_notice {
        unverified_lines.push(format!("- {}", notice));
    }
    if unverified_lines.is_empty() {
        unverified_lines.push(format!(
            "- Any policy requirements regarding \"{}\" not explicitly covered in the citations above remain unverified until checked on the venue website.",
            question.chars().take(64).collect::<String>()
        ));
    }

    format!(
        "### Verified Facts\n{}\n\n### Recommendations\n{}\n\n### Unverified Info\n{}",
        verified_lines.join("\n"),
        rec_lines.join("\n"),
        unverified_lines.join("\n")
    )
}

fn verify_citations_and_urls(
    conn: &rusqlite::Connection,
    response_text: &str,
    venue: Option<&VenueRecord>,
    guideline_version: Option<&GuidelineVersion>,
    evidence: &[RetrievedChunkEvidence],
) -> Result<(Vec<GuidanceCitation>, Vec<String>, bool, Vec<String>), AppError> {
    // Load stored SQLite chunks per distinct version ID to verify existence deterministically
    let mut stored_chunks_by_id: HashMap<String, GuidelineChunk> = HashMap::new();
    let mut version_ids_set: HashSet<String> = HashSet::new();

    if let Some(gv) = guideline_version {
        version_ids_set.insert(gv.id.clone());
    }
    for ev in evidence {
        version_ids_set.insert(ev.version_id.clone());
    }

    for vid in &version_ids_set {
        if let Ok(chunks) = PublishGuideRepository::list_chunks_for_version(conn, vid) {
            for ch in chunks {
                stored_chunks_by_id.insert(ch.id.clone(), ch);
            }
        }
    }

    let resp_lower = response_text.to_ascii_lowercase();
    let mut citations: Vec<GuidanceCitation> = Vec::new();
    let mut allowed_urls: HashSet<String> = HashSet::new();

    if let Some(v) = venue {
        for url_opt in [
            v.homepage_url.as_deref(),
            v.guidelines_url.as_deref(),
            v.submission_url.as_deref(),
            v.apc_policy_url.as_deref(),
            v.ethics_policy_url.as_deref(),
            v.rss_feed_url.as_deref(),
            v.fee_source_url.as_deref(),
        ]
        .into_iter()
        .flatten()
        {
            allowed_urls.insert(url_opt.trim_end_matches('/').to_ascii_lowercase());
        }
    }
    if let Some(gv) = guideline_version {
        allowed_urls.insert(gv.source_url.trim_end_matches('/').to_ascii_lowercase());
    }

    for ev in evidence {
        if !ev.source_url.is_empty() {
            allowed_urls.insert(ev.source_url.trim_end_matches('/').to_ascii_lowercase());
        }
        let stored_match = stored_chunks_by_id
            .get(&ev.chunk_id)
            .is_some_and(|ch| ch.version_id == ev.version_id && ch.venue_id == ev.venue_id);
        if !stored_match {
            continue;
        }

        let explicitly_tagged = response_text.contains(&format!("[{}]", ev.tag))
            || response_text.contains(&ev.chunk_id)
            || (!ev.source_url.is_empty() && response_text.contains(&ev.source_url));
        let keyword_overlap = count_chunk_overlap(&ev.content_text, &resp_lower) >= 2
            || ev
                .section_title
                .as_deref()
                .is_some_and(|t| !t.is_empty() && resp_lower.contains(&t.to_ascii_lowercase()));

        let is_verified = explicitly_tagged || keyword_overlap;
        if is_verified {
            let snippet: String = ev
                .content_text
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(240)
                .collect();
            citations.push(GuidanceCitation {
                chunk_id: ev.chunk_id.clone(),
                version_id: ev.version_id.clone(),
                venue_id: ev.venue_id.clone(),
                section_title: ev.section_title.clone(),
                snippet,
                source_url: ev.source_url.clone(),
                retrieved_at: ev.retrieved_at.clone(),
                is_verified: true,
            });
        }
    }

    // Detect any invented external URLs not matching stored venue/guideline records
    let mut unverified_urls: Vec<String> = Vec::new();
    for token in response_text.split_whitespace() {
        let trimmed = token.trim_matches(|c: char| {
            matches!(
                c,
                '(' | ')' | '[' | ']' | '<' | '>' | ',' | '.' | ';' | '`' | '"' | '\''
            )
        });
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            let norm = trimmed.trim_end_matches('/').to_ascii_lowercase();
            let is_known = allowed_urls
                .iter()
                .any(|u| !u.is_empty() && (norm == *u || norm.starts_with(u)));
            if !is_known && !unverified_urls.contains(&trimmed.to_string()) {
                unverified_urls.push(trimmed.to_string());
            }
        }
    }

    let mut version_ids: Vec<String> = version_ids_set.into_iter().collect();
    version_ids.sort();

    let msg_verified = !citations.is_empty() && unverified_urls.is_empty();
    Ok((citations, version_ids, msg_verified, unverified_urls))
}

fn count_chunk_overlap(chunk_text: &str, response_lower: &str) -> usize {
    let mut count = 0usize;
    let mut seen = HashSet::new();
    for word in chunk_text.split(|c: char| !c.is_alphanumeric()) {
        let low = word.to_ascii_lowercase();
        if low.len() >= 5 && seen.insert(low.clone()) && response_lower.contains(&low) {
            count += 1;
            if count >= 4 {
                break;
            }
        }
    }
    count
}
