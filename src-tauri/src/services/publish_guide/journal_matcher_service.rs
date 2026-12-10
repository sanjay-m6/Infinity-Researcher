use std::collections::HashSet;

use tracing::warn;

use crate::database::Database;
use crate::domain::publish_guide::*;
use crate::errors::AppError;
use crate::repositories::PublishGuideRepository;
use crate::services::publish_guide::publication_discovery_service::PublicationDiscoveryService;

pub struct JournalMatcherService;

impl JournalMatcherService {
    /// Ranks candidate venues for an analyzed manuscript using transparent multi-factor weights
    /// (topic overlap + scope/format fit + verification credibility + cost/route fit),
    /// NEVER ranking by impact factor alone.
    pub async fn recommend_venues(
        db: &Database,
        discovery: &PublicationDiscoveryService,
        analysis_id: &str,
        filters: Option<PublicationSearchFilters>,
        live_discovery: bool,
    ) -> Result<Vec<VenueRecommendation>, AppError> {
        let analysis = {
            let conn = db.lock()?;
            PublishGuideRepository::get_manuscript_analysis(&conn, analysis_id)?.ok_or_else(
                || {
                    AppError::Validation(format!(
                        "Manuscript analysis '{}' not found.",
                        analysis_id
                    ))
                },
            )?
        };

        if live_discovery {
            if let Some(derived_query) = derive_discovery_query(&analysis) {
                if let Err(e) = discovery
                    .discover_venues(db, Some(derived_query), None, true)
                    .await
                {
                    warn!(error = %e, "Live discovery during venue recommendation failed; continuing with local catalog");
                }
            }
        }

        let mut query_filters = filters.unwrap_or_default();
        let requested_limit = query_filters.limit.unwrap_or(20).clamp(1, 100);
        // Fetch broad candidate pool before multi-factor ranking
        query_filters.limit = Some(200);
        query_filters.offset = Some(0);

        let (candidates, guidelines_by_venue) = {
            let conn = db.lock()?;
            let venues = PublishGuideRepository::search_venues(&conn, &query_filters)?;
            let mut g_map = std::collections::HashMap::with_capacity(venues.len());
            for v in &venues {
                if let Ok(Some(gv)) =
                    PublishGuideRepository::get_current_guideline_version(&conn, &v.id)
                {
                    g_map.insert(v.id.clone(), gv);
                }
            }
            (venues, g_map)
        };

        let manuscript_tokens = build_manuscript_tokens(&analysis);
        let mut recommendations: Vec<VenueRecommendation> = candidates
            .into_iter()
            .map(|venue| {
                let gv_opt = guidelines_by_venue.get(&venue.id);
                score_venue(&analysis, &manuscript_tokens, venue, gv_opt, &query_filters)
            })
            .collect();

        recommendations.sort_by(|a, b| {
            b.match_score
                .partial_cmp(&a.match_score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| {
                    b.verification_bonus
                        .partial_cmp(&a.verification_bonus)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .then_with(|| a.venue.name.cmp(&b.venue.name))
        });

        recommendations.truncate(requested_limit);
        Ok(recommendations)
    }
}

fn derive_discovery_query(analysis: &ManuscriptAnalysis) -> Option<String> {
    let mut terms: Vec<String> = Vec::new();
    if let Some(ref dom) = analysis.research_domain {
        let t = dom.trim();
        if !t.is_empty() {
            terms.push(t.to_string());
        }
    }
    for kw in analysis.keywords.iter().take(3) {
        let t = kw.trim();
        if !t.is_empty() && !terms.iter().any(|x| x.eq_ignore_ascii_case(t)) {
            terms.push(t.to_string());
        }
    }
    if terms.is_empty() {
        if let Some(ref title) = analysis.title {
            let tokens: Vec<String> = tokenize(title).into_iter().take(4).collect();
            terms.extend(tokens);
        }
    }
    let joined = terms.join(" ");
    let trimmed = joined.trim().to_string();
    (!trimmed.is_empty()).then_some(trimmed)
}

fn build_manuscript_tokens(analysis: &ManuscriptAnalysis) -> HashSet<String> {
    let mut tokens = HashSet::new();
    if let Some(ref title) = analysis.title {
        tokens.extend(tokenize(title));
    }
    if let Some(ref dom) = analysis.research_domain {
        tokens.extend(tokenize(dom));
    }
    for sub in &analysis.subdomains {
        tokens.extend(tokenize(sub));
    }
    for kw in &analysis.keywords {
        tokens.extend(tokenize(kw));
    }
    if let Some(ref abs) = analysis.abstract_text {
        tokens.extend(tokenize(abs));
    }
    for sec in &analysis.sections {
        tokens.extend(tokenize(&sec.heading));
    }
    tokens
}

fn tokenize(text: &str) -> HashSet<String> {
    const STOPWORDS: &[&str] = &[
        "the",
        "and",
        "for",
        "with",
        "from",
        "that",
        "this",
        "into",
        "using",
        "based",
        "study",
        "paper",
        "approach",
        "method",
        "methods",
        "results",
        "journal",
        "conference",
        "international",
        "proceedings",
        "transactions",
        "review",
        "research",
        "ieee",
        "acm",
    ];
    text.split(|c: char| !c.is_alphanumeric())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s.len() >= 3 && !STOPWORDS.contains(&s.as_str()))
        .collect()
}

fn score_venue(
    analysis: &ManuscriptAnalysis,
    manuscript_tokens: &HashSet<String>,
    venue: VenueRecord,
    guideline_opt: Option<&GuidelineVersion>,
    filters: &PublicationSearchFilters,
) -> VenueRecommendation {
    let mut match_reasons: Vec<String> = Vec::new();
    let mut cautions: Vec<String> = Vec::new();

    // 1. Topic Overlap (0..35 pts)
    let mut venue_tokens = tokenize(&venue.name);
    let mut matched_topics: Vec<String> = Vec::new();
    for topic in &venue.topics {
        let t_tokens = tokenize(&topic.name);
        if !t_tokens.is_empty() && t_tokens.iter().any(|t| manuscript_tokens.contains(t)) {
            matched_topics.push(topic.name.clone());
        }
        venue_tokens.extend(t_tokens);
    }

    let overlap_count = manuscript_tokens.intersection(&venue_tokens).count();
    let topic_score = if !matched_topics.is_empty() {
        let base = 15.0
            + ((matched_topics.len() as f64) * 5.0).min(15.0)
            + ((overlap_count as f64) * 1.5).min(5.0);
        match_reasons.push(format!(
            "Topic alignment: {}",
            matched_topics
                .iter()
                .take(3)
                .cloned()
                .collect::<Vec<_>>()
                .join(", ")
        ));
        base.min(35.0)
    } else if overlap_count > 0 {
        let score = ((overlap_count as f64) * 6.0).min(24.0);
        match_reasons.push(format!(
            "{} shared domain keyword(s) with venue scope.",
            overlap_count
        ));
        score
    } else {
        4.0
    };

    // 2. Scope & Format Fit (0..25 pts)
    let mut scope_score: f64 = 8.0;
    if let Some(gv) = guideline_opt {
        scope_score += 5.0;
        if let Some(limit) = gv.parsed_rules.page_limit {
            if let Some(actual_pages) = analysis.metrics.as_ref().and_then(|m| m.page_count) {
                if actual_pages <= limit as i64 {
                    scope_score += 7.0;
                    match_reasons.push(format!(
                        "Manuscript length ({} pages) fits {}-page limit.",
                        actual_pages, limit
                    ));
                } else if actual_pages <= (limit as i64) + 2 {
                    scope_score += 3.0;
                    cautions.push(format!(
                        "Manuscript has {} pages vs {}-page main limit (verify if references/appendix are excluded).",
                        actual_pages, limit
                    ));
                } else {
                    cautions.push(format!(
                        "Manuscript ({} pages) exceeds venue {}-page limit.",
                        actual_pages, limit
                    ));
                }
            }
        }
        if let (Some(rule_style), Some(actual_style)) = (
            gv.parsed_rules.citation_style.as_deref(),
            analysis
                .metrics
                .as_ref()
                .and_then(|m| m.detected_citation_style.as_deref()),
        ) {
            let r_low = rule_style.to_ascii_lowercase();
            let a_low = actual_style.to_ascii_lowercase();
            if (r_low.contains("numeric") && a_low.contains("numeric"))
                || ((r_low.contains("author") || r_low.contains("natbib"))
                    && a_low.contains("author"))
            {
                scope_score += 5.0;
                match_reasons.push(format!("Citation style matches ({}).", rule_style));
            }
        }
    } else if venue.bundled_template_id.is_some() {
        scope_score += 6.0;
        match_reasons.push("Includes bundled verified LaTeX formatting template.".to_string());
    } else if venue.guidelines_url.is_some() {
        scope_score += 3.0;
    }
    let scope_score = scope_score.min(25.0);

    // 3. Verification Credibility (0..20 pts)
    let (verification_bonus, risk_penalty) = match venue.verification_status {
        VerificationStatus::Verified => {
            match_reasons.push("Verified across authoritative scholarly registries.".to_string());
            (20.0, 0.0)
        }
        VerificationStatus::Caution => {
            cautions.push(
                "Partial verification signals; inspect publisher details before submitting."
                    .to_string(),
            );
            (8.0, 0.0)
        }
        VerificationStatus::Unverified => {
            cautions.push("Not yet verified against ISSN/DOAJ/Crossref registries.".to_string());
            (4.0, 0.0)
        }
        VerificationStatus::PredatoryRisk => {
            cautions.push(
                "Predatory/integrity risk signals detected; exercise extreme caution.".to_string(),
            );
            (0.0, 30.0)
        }
    };

    // 4. Cost & Route Fit (0..20 pts)
    let (cost_fit_score, estimated_cost_label) =
        evaluate_cost_fit(&venue, filters, &mut match_reasons, &mut cautions);

    let match_score = (topic_score + scope_score + cost_fit_score + verification_bonus
        - risk_penalty)
        .clamp(0.0, 100.0);

    let recommended_route = venue.publication_route;

    VenueRecommendation {
        venue,
        match_score: (match_score * 10.0).round() / 10.0,
        topic_score: (topic_score * 10.0).round() / 10.0,
        scope_score: (scope_score * 10.0).round() / 10.0,
        cost_fit_score: (cost_fit_score * 10.0).round() / 10.0,
        verification_bonus,
        match_reasons,
        cautions,
        estimated_cost_label,
        recommended_route,
    }
}

fn evaluate_cost_fit(
    venue: &VenueRecord,
    filters: &PublicationSearchFilters,
    match_reasons: &mut Vec<String>,
    cautions: &mut Vec<String>,
) -> (f64, String) {
    let wants_free =
        filters.free_to_publish_only == Some(true) || filters.max_apc_usd.is_some_and(|m| m <= 0.0);

    if venue.is_free_to_publish == Some(true) {
        let label = match venue.publication_route {
            PublicationRoute::DiamondOa => {
                "Diamond OA ($0 APC · Free to read & publish)".to_string()
            }
            PublicationRoute::GreenOa => {
                "Green OA / Preprint ($0 fee · Free to read & publish)".to_string()
            }
            PublicationRoute::Subscription | PublicationRoute::Hybrid => {
                "Subscription / Hybrid ($0 mandatory author fee · Reader paywall)".to_string()
            }
            _ => "Free to publish ($0 author fee)".to_string(),
        };
        match_reasons.push(label.clone());
        return (20.0, label);
    }

    if let Some(ref fee) = venue.apc_fee.as_ref().or(venue.oa_fee.as_ref()) {
        if fee.is_free == Some(true) {
            let label = "Free to publish ($0 APC)".to_string();
            match_reasons.push(label.clone());
            return (20.0, label);
        }
        if let Some(usd) = fee.amount_usd_approx {
            let label = format!("APC ~USD {:.0}", usd);
            if usd <= 1500.0 {
                return (if wants_free { 8.0 } else { 14.0 }, label);
            }
            cautions.push(format!(
                "Article processing charge (~USD {:.0}); check waiver/institutional coverage.",
                usd
            ));
            return (if wants_free { 2.0 } else { 8.0 }, label);
        }
        if let Some(amt) = fee.amount {
            let curr = fee.currency.as_deref().unwrap_or("Currency N/A");
            let label = format!("APC {} {:.0}", curr, amt);
            cautions.push(format!(
                "{} reported; verify current waiver/institutional options.",
                label
            ));
            return (10.0, label);
        }
    }

    if venue.conference_fee.is_some() && venue.is_free_to_read == Some(true) {
        let label = "Free to read (Proceedings) · Conference registration applies".to_string();
        cautions.push(
            "No per-article APC, but conference registration is required for accepted papers."
                .to_string(),
        );
        return (15.0, label);
    }

    let label = match venue.publication_route {
        PublicationRoute::Subscription => {
            cautions
                .push("Subscription venue; verify whether page/color charges apply.".to_string());
            "Subscription (Author fee unverified)".to_string()
        }
        _ => {
            cautions.push(
                "Publication fee information is unverified; check official venue policy."
                    .to_string(),
            );
            "Fee unverified — check official policy".to_string()
        }
    };
    (10.0, label)
}
