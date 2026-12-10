use chrono::Utc;

use crate::database::Database;
use crate::domain::ai::{AiChunkCitation, AiRagContext, GenerateRequestInput};
use crate::domain::publish_guide::*;
use crate::errors::AppError;
use crate::repositories::PublishGuideRepository;
use crate::services::AiProviderService;

pub const CAT_MANUSCRIPT_FORMAT: &str = "manuscript_format";
pub const CAT_CONTENT: &str = "content";
pub const CAT_REFERENCES: &str = "references";
pub const CAT_FIGURES_TABLES: &str = "figures_tables";
pub const CAT_ETHICS_DECLARATIONS: &str = "ethics_declarations";
pub const CAT_SUBMISSION_DOCS: &str = "submission_docs";

pub struct ComplianceEngineService;

impl ComplianceEngineService {
    /// Evaluates a `ManuscriptAnalysis` against the active `GuidelineVersion` (`GuidelineRules`)
    /// for a venue across all 6 categories, optionally appending an AI executive summary (strictly
    /// passing `contains_paper_data = true` via `AiRagContext`), and persists the `ComplianceReport`.
    pub async fn check_readiness(
        db: &Database,
        ai_service: &AiProviderService,
        analysis_id: &str,
        venue_id: &str,
        include_ai_summary: bool,
    ) -> Result<ComplianceReport, AppError> {
        let (analysis, venue, guideline_opt, chunks) = {
            let conn = db.lock()?;
            let analysis = PublishGuideRepository::get_manuscript_analysis(&conn, analysis_id)?
                .ok_or_else(|| {
                    AppError::Validation(format!(
                        "Manuscript analysis '{}' not found.",
                        analysis_id
                    ))
                })?;
            let venue = PublishGuideRepository::get_venue_by_id(&conn, venue_id)?
                .ok_or_else(|| AppError::Validation(format!("Venue '{}' not found.", venue_id)))?;
            let gv = PublishGuideRepository::get_current_guideline_version(&conn, venue_id)?;
            let chunks = match gv {
                Some(ref g) => PublishGuideRepository::list_chunks_for_version(&conn, &g.id)?,
                None => Vec::new(),
            };
            (analysis, venue, gv, chunks)
        };

        let rules = guideline_opt
            .as_ref()
            .map(|g| g.parsed_rules.clone())
            .unwrap_or_default();
        let source_url = guideline_opt
            .as_ref()
            .map(|g| g.source_url.clone())
            .or_else(|| venue.guidelines_url.clone());

        let mut checks: Vec<ComplianceCheckItem> = Vec::new();

        evaluate_manuscript_format(
            &analysis,
            &rules,
            &chunks,
            source_url.as_deref(),
            &mut checks,
        );
        evaluate_content_requirements(
            &analysis,
            &rules,
            &chunks,
            source_url.as_deref(),
            guideline_opt.is_some(),
            &mut checks,
        );
        evaluate_references(
            &analysis,
            &rules,
            &chunks,
            source_url.as_deref(),
            &mut checks,
        );
        evaluate_figures_tables(
            &analysis,
            &rules,
            &chunks,
            source_url.as_deref(),
            &mut checks,
        );
        evaluate_ethics_declarations(
            &analysis,
            &rules,
            &chunks,
            source_url.as_deref(),
            &mut checks,
        );
        evaluate_submission_docs(
            &analysis,
            &venue,
            &rules,
            guideline_opt.is_some(),
            &chunks,
            source_url.as_deref(),
            &mut checks,
        );

        let (overall_status, score) = compute_overall_compliance(&checks, guideline_opt.is_some());

        let deterministic_summary =
            build_deterministic_summary(&venue.name, overall_status, score, &checks);
        let ai_summary = if include_ai_summary {
            Self::generate_ai_summary(
                db,
                ai_service,
                &analysis,
                &venue,
                overall_status,
                score,
                &checks,
                &deterministic_summary,
            )
            .await
        } else {
            Some(deterministic_summary)
        };

        let report = ComplianceReport {
            analysis_id: analysis.id,
            venue_id: venue.id,
            guideline_version_id: guideline_opt.map(|g| g.id),
            overall_status,
            score,
            checks,
            ai_summary,
            created_at: Utc::now().to_rfc3339(),
            ..Default::default()
        };

        let conn = db.lock()?;
        PublishGuideRepository::save_compliance_report(&conn, &report)
    }

    #[allow(clippy::too_many_arguments)]
    async fn generate_ai_summary(
        db: &Database,
        ai_service: &AiProviderService,
        analysis: &ManuscriptAnalysis,
        venue: &VenueRecord,
        overall_status: ComplianceOverallStatus,
        score: f64,
        checks: &[ComplianceCheckItem],
        deterministic_fallback: &str,
    ) -> Option<String> {
        let issues: Vec<String> = checks
            .iter()
            .filter(|c| {
                matches!(
                    c.status,
                    ComplianceCheckStatus::Fail | ComplianceCheckStatus::Warn
                )
            })
            .map(|c| {
                format!(
                    "- [{}] {}: {} (Fix: {})",
                    c.status.as_str(),
                    c.label,
                    c.detail,
                    c.actionable_fix.as_deref().unwrap_or("Review manually")
                )
            })
            .collect();

        let excerpt = format!(
            "Manuscript: \"{}\" (file: {}, pages: {:?}, words: {:?})\nAbstract: {}\nCompliance Findings ({:.1}%, {:?}):\n{}",
            analysis.title.as_deref().unwrap_or(&analysis.file_name),
            analysis.file_name,
            analysis.metrics.as_ref().and_then(|m| m.page_count),
            analysis.metrics.as_ref().map(|m| m.word_count),
            analysis.abstract_text.as_deref().unwrap_or("N/A"),
            score,
            overall_status,
            if issues.is_empty() {
                "All evaluated checks passed.".to_string()
            } else {
                issues.join("\n")
            }
        );

        // Enforce `contains_paper_data = true` by supplying non-empty AiRagContext
        let rag_ctx = AiRagContext {
            query: format!("Summarize compliance readiness for {}", venue.name),
            scope: "paper".to_string(),
            paper_id: analysis.paper_id.clone(),
            passages: vec![AiChunkCitation {
                chunk_id: "compliance_context".to_string(),
                paper_id: analysis
                    .paper_id
                    .clone()
                    .unwrap_or_else(|| analysis.id.clone()),
                paper_title: analysis
                    .title
                    .clone()
                    .unwrap_or_else(|| analysis.file_name.clone()),
                page_number: 1,
                section_heading: Some("Readiness Audit".to_string()),
                snippet: excerpt,
                score: 1.0,
            }],
            warnings: Vec::new(),
            is_grounded: true,
        };

        let req = GenerateRequestInput {
            prompt: format!(
                "Write a concise 3-4 sentence submission readiness action summary for \"{}\" based ONLY on the compliance findings above.",
                venue.name
            ),
            system_instruction: Some(
                "Summarize manuscript readiness factually from provided audit findings without inventing missing facts."
                    .to_string(),
            ),
            paper_id: analysis.paper_id.clone(),
            task_type: Some("quick_summary".to_string()),
            audience_level: Some("researcher".to_string()),
            reading_mode: None,
            rag_scope: Some("paper".to_string()),
            provider_override: None,
            model_override: None,
            ui_context: None,
        };

        match ai_service.generate(db, &req, Some(&rag_ctx)).await {
            Ok(resp) if !resp.text.trim().is_empty() => Some(resp.text.trim().to_string()),
            Ok(_) | Err(_) => Some(deterministic_fallback.to_string()),
        }
    }
}

fn find_chunk_id(
    chunks: &[GuidelineChunk],
    preferred_categories: &[&str],
    keyword: &str,
) -> Option<String> {
    let kw_low = keyword.to_ascii_lowercase();
    chunks
        .iter()
        .find(|c| {
            preferred_categories.contains(&c.rule_category.as_str())
                && (kw_low.is_empty()
                    || c.content_text.to_ascii_lowercase().contains(&kw_low)
                    || c.section_title
                        .as_deref()
                        .unwrap_or("")
                        .to_ascii_lowercase()
                        .contains(&kw_low))
        })
        .or_else(|| {
            chunks
                .iter()
                .find(|c| preferred_categories.contains(&c.rule_category.as_str()))
        })
        .map(|c| c.id.clone())
}

fn evaluate_manuscript_format(
    analysis: &ManuscriptAnalysis,
    rules: &GuidelineRules,
    chunks: &[GuidelineChunk],
    source_url: Option<&str>,
    checks: &mut Vec<ComplianceCheckItem>,
) {
    let metrics = analysis.metrics.as_ref();

    // 1. Page Limit
    let page_chunk = find_chunk_id(chunks, &["length", "formatting"], "page");
    match rules.page_limit {
        Some(limit) => {
            if analysis.requires_ocr {
                checks.push(ComplianceCheckItem {
                    check_key: "page_limit".to_string(),
                    category: CAT_MANUSCRIPT_FORMAT.to_string(),
                    label: "Page Limit".to_string(),
                    status: ComplianceCheckStatus::Unverified,
                    expected: Some(format!("<= {} pages", limit)),
                    actual: metrics
                        .and_then(|m| m.page_count)
                        .map(|p| format!("{} pages (unextracted text)", p)),
                    detail:
                        "Document requires OCR; verify main body vs appendix page split manually."
                            .to_string(),
                    source_url: source_url.map(ToOwned::to_owned),
                    guideline_chunk_id: page_chunk.clone(),
                    actionable_fix: Some(
                        "Run OCR and verify page count excluding References/Appendix.".to_string(),
                    ),
                });
            } else if let Some(actual) = metrics.and_then(|m| m.page_count) {
                let (status, detail, fix) = if actual <= limit as i64 {
                    (
                        ComplianceCheckStatus::Pass,
                        format!(
                            "Manuscript length ({} pages) is within the {}-page venue limit.",
                            actual, limit
                        ),
                        None,
                    )
                } else if actual <= (limit as i64) + 2 {
                    (
                        ComplianceCheckStatus::Warn,
                        format!(
                            "Total file has {} pages vs {}-page main limit; ensure References/Appendix are excluded from the main cap.",
                            actual, limit
                        ),
                        Some(format!("Confirm main body stops by page {} before References/Appendix.", limit)),
                    )
                } else {
                    (
                        ComplianceCheckStatus::Fail,
                        format!(
                            "Manuscript ({} pages) exceeds the {}-page maximum limit.",
                            actual, limit
                        ),
                        Some(format!("Trim content or move supplementary tables/derivations into Appendix to stay within {} pages.", limit)),
                    )
                };
                checks.push(ComplianceCheckItem {
                    check_key: "page_limit".to_string(),
                    category: CAT_MANUSCRIPT_FORMAT.to_string(),
                    label: "Page Limit".to_string(),
                    status,
                    expected: Some(format!("<= {} pages", limit)),
                    actual: Some(format!("{} pages", actual)),
                    detail,
                    source_url: source_url.map(ToOwned::to_owned),
                    guideline_chunk_id: page_chunk.clone(),
                    actionable_fix: fix,
                });
            } else {
                checks.push(ComplianceCheckItem {
                    check_key: "page_limit".to_string(),
                    category: CAT_MANUSCRIPT_FORMAT.to_string(),
                    label: "Page Limit".to_string(),
                    status: ComplianceCheckStatus::Unverified,
                    expected: Some(format!("<= {} pages", limit)),
                    actual: None,
                    detail: "Page count was not embedded in this file format (e.g. DOCX/Markdown); cannot verify page limit without fabrication.".to_string(),
                    source_url: source_url.map(ToOwned::to_owned),
                    guideline_chunk_id: page_chunk.clone(),
                    actionable_fix: Some(format!("Export to PDF or save pagination metadata in Word, then verify length <= {} pages.", limit)),
                });
            }
        }
        None => {
            checks.push(ComplianceCheckItem {
                check_key: "page_limit".to_string(),
                category: CAT_MANUSCRIPT_FORMAT.to_string(),
                label: "Page Limit".to_string(),
                status: ComplianceCheckStatus::NotApplicable,
                expected: Some("No fixed page limit recorded".to_string()),
                actual: metrics
                    .and_then(|m| m.page_count)
                    .map(|p| format!("{} pages", p)),
                detail: "Venue guidelines do not specify a hard page cap.".to_string(),
                source_url: source_url.map(ToOwned::to_owned),
                guideline_chunk_id: page_chunk,
                actionable_fix: None,
            });
        }
    }

    // 2. Word Limit
    if let Some(word_limit) = rules.word_limit {
        let actual_words = metrics.map(|m| m.word_count).unwrap_or(0);
        let (status, detail, fix) = if analysis.requires_ocr || actual_words == 0 {
            (
                ComplianceCheckStatus::Unverified,
                "Word count unavailable due to empty/OCR-required text.".to_string(),
                Some("Run OCR or upload text-selectable PDF/DOCX.".to_string()),
            )
        } else if actual_words <= word_limit {
            (
                ComplianceCheckStatus::Pass,
                format!(
                    "Word count ({}) is within the {} word limit.",
                    actual_words, word_limit
                ),
                None,
            )
        } else {
            (
                ComplianceCheckStatus::Fail,
                format!(
                    "Word count ({}) exceeds maximum limit of {} words.",
                    actual_words, word_limit
                ),
                Some(format!(
                    "Condense manuscript by at least {} words.",
                    actual_words - word_limit
                )),
            )
        };
        checks.push(ComplianceCheckItem {
            check_key: "word_limit".to_string(),
            category: CAT_MANUSCRIPT_FORMAT.to_string(),
            label: "Word Limit".to_string(),
            status,
            expected: Some(format!("<= {} words", word_limit)),
            actual: (actual_words > 0).then(|| format!("{} words", actual_words)),
            detail,
            source_url: source_url.map(ToOwned::to_owned),
            guideline_chunk_id: find_chunk_id(chunks, &["length", "formatting"], "word"),
            actionable_fix: fix,
        });
    }

    // 3. Abstract Word Limit
    if let Some(abs_limit) = rules.abstract_word_limit {
        let actual_abs = metrics.and_then(|m| m.abstract_word_count);
        let (status, detail, fix) = match actual_abs {
            Some(w) if w <= abs_limit => (
                ComplianceCheckStatus::Pass,
                format!(
                    "Abstract ({} words) fits the {} word ceiling.",
                    w, abs_limit
                ),
                None,
            ),
            Some(w) => (
                ComplianceCheckStatus::Fail,
                format!(
                    "Abstract ({} words) exceeds the {} word ceiling.",
                    w, abs_limit
                ),
                Some(format!("Shorten Abstract by {} words.", w - abs_limit)),
            ),
            None => (
                ComplianceCheckStatus::Unverified,
                "Abstract section was not isolated to measure word count.".to_string(),
                Some("Ensure the Abstract heading is clearly formatted.".to_string()),
            ),
        };
        checks.push(ComplianceCheckItem {
            check_key: "abstract_word_limit".to_string(),
            category: CAT_MANUSCRIPT_FORMAT.to_string(),
            label: "Abstract Word Limit".to_string(),
            status,
            expected: Some(format!("<= {} words", abs_limit)),
            actual: actual_abs.map(|w| format!("{} words", w)),
            detail,
            source_url: source_url.map(ToOwned::to_owned),
            guideline_chunk_id: find_chunk_id(
                chunks,
                &["length", "sections", "formatting"],
                "abstract",
            ),
            actionable_fix: fix,
        });
    }

    // 4. Typography & Page Layout (when DOCX layout metadata or font specs exist)
    if rules.font_spec.is_some() || rules.page_size.is_some() || rules.column_layout.is_some() {
        let mut expected_parts = Vec::new();
        if let Some(ref c) = rules.column_layout {
            expected_parts.push(c.clone());
        }
        if let Some(ref ps) = rules.page_size {
            expected_parts.push(ps.clone());
        }
        if let Some(ref fs) = rules.font_spec {
            expected_parts.push(fs.clone());
        }
        if let Some(ref ms) = rules.margin_spec {
            expected_parts.push(ms.clone());
        }
        let expected_str = expected_parts.join(" · ");

        let actual_font = metrics.and_then(|m| m.primary_font.as_deref());
        let actual_pt = metrics.and_then(|m| m.font_size_pt);
        let actual_w = metrics.and_then(|m| m.page_width_in);
        let actual_h = metrics.and_then(|m| m.page_height_in);

        if actual_font.is_some() || actual_pt.is_some() || actual_w.is_some() {
            let mut actual_parts = Vec::new();
            if let (Some(w), Some(h)) = (actual_w, actual_h) {
                actual_parts.push(format!("{:.2}x{:.2} in", w, h));
            }
            if let Some(f) = actual_font {
                actual_parts.push(f.to_string());
            }
            if let Some(pt) = actual_pt {
                actual_parts.push(format!("{}pt", pt));
            }

            let mut mismatch_reasons = Vec::new();
            if let (Some(ref rule_font), Some(pt)) = (rules.font_spec.as_ref(), actual_pt) {
                let rule_low = rule_font.to_ascii_lowercase();
                if let Some(expected_pt) = extract_pt_number(&rule_low) {
                    if (pt - expected_pt).abs() > 0.6 {
                        mismatch_reasons
                            .push(format!("font size {}pt differs from {}", pt, rule_font));
                    }
                }
            }
            if let (Some(ref rule_ps), Some(w)) = (rules.page_size.as_ref(), actual_w) {
                let r_low = rule_ps.to_ascii_lowercase();
                if r_low.contains("letter") && (w - 8.5).abs() > 0.25 {
                    mismatch_reasons
                        .push(format!("page width {:.2}in is not US Letter (8.5in)", w));
                } else if r_low.contains("a4") && (w - 8.27).abs() > 0.25 {
                    mismatch_reasons.push(format!("page width {:.2}in is not A4 (8.27in)", w));
                }
            }

            let (status, detail, fix) = if mismatch_reasons.is_empty() {
                (
                    ComplianceCheckStatus::Pass,
                    "Measured page dimensions and typography align with venue layout specifications.".to_string(),
                    None,
                )
            } else {
                (
                    ComplianceCheckStatus::Warn,
                    format!(
                        "Layout discrepancy detected: {}.",
                        mismatch_reasons.join("; ")
                    ),
                    Some(format!(
                        "Adjust document setup to match venue specification ({}).",
                        expected_str
                    )),
                )
            };

            checks.push(ComplianceCheckItem {
                check_key: "layout_typography".to_string(),
                category: CAT_MANUSCRIPT_FORMAT.to_string(),
                label: "Page Geometry & Typography".to_string(),
                status,
                expected: Some(expected_str),
                actual: Some(actual_parts.join(" · ")),
                detail,
                source_url: source_url.map(ToOwned::to_owned),
                guideline_chunk_id: find_chunk_id(chunks, &["formatting"], "column"),
                actionable_fix: fix,
            });
        } else {
            checks.push(ComplianceCheckItem {
                check_key: "layout_typography".to_string(),
                category: CAT_MANUSCRIPT_FORMAT.to_string(),
                label: "Page Geometry & Typography".to_string(),
                status: ComplianceCheckStatus::Unverified,
                expected: Some(expected_str.clone()),
                actual: None,
                detail: "Font/margin geometry was not extracted from this file; verify against the official template.".to_string(),
                source_url: source_url.map(ToOwned::to_owned),
                guideline_chunk_id: find_chunk_id(chunks, &["formatting"], "column"),
                actionable_fix: Some(format!("Compile using the venue's official style file ({}).", expected_str)),
            });
        }
    }
}

fn evaluate_content_requirements(
    analysis: &ManuscriptAnalysis,
    rules: &GuidelineRules,
    chunks: &[GuidelineChunk],
    source_url: Option<&str>,
    has_guideline: bool,
    checks: &mut Vec<ComplianceCheckItem>,
) {
    // 1. Title & Abstract presence
    let has_title = analysis
        .title
        .as_deref()
        .is_some_and(|t| !t.trim().is_empty());
    let has_abs = analysis
        .abstract_text
        .as_deref()
        .is_some_and(|a| a.split_whitespace().count() >= 10);

    checks.push(ComplianceCheckItem {
        check_key: "title_abstract_present".to_string(),
        category: CAT_CONTENT.to_string(),
        label: "Title & Abstract".to_string(),
        status: if analysis.requires_ocr {
            ComplianceCheckStatus::Unverified
        } else if has_title && has_abs {
            ComplianceCheckStatus::Pass
        } else if has_title || has_abs {
            ComplianceCheckStatus::Warn
        } else {
            ComplianceCheckStatus::Fail
        },
        expected: Some("Descriptive title and structured abstract".to_string()),
        actual: Some(format!(
            "Title: {} · Abstract: {}",
            if has_title { "detected" } else { "missing" },
            if has_abs { "detected" } else { "missing/short" }
        )),
        detail: if has_title && has_abs {
            "Both manuscript title and abstract were extracted.".to_string()
        } else {
            "Title or abstract could not be reliably extracted; verify manuscript header."
                .to_string()
        },
        source_url: source_url.map(ToOwned::to_owned),
        guideline_chunk_id: find_chunk_id(chunks, &["sections", "general"], "abstract"),
        actionable_fix: (!(has_title && has_abs)).then(|| {
            "Ensure the manuscript has a clear Title and an explicit Abstract section.".to_string()
        }),
    });

    // 2. Required Sections
    let required_list: Vec<&str> = if !rules.required_sections.is_empty() {
        rules.required_sections.iter().map(|s| s.as_str()).collect()
    } else {
        vec!["Abstract", "Introduction", "Conclusion", "References"]
    };

    let present_headings_low: Vec<String> = analysis
        .sections
        .iter()
        .map(|s| s.heading.to_ascii_lowercase())
        .collect();

    let mut missing: Vec<String> = Vec::new();
    for req in &required_list {
        let r_low = req.to_ascii_lowercase();
        let found = match r_low.as_str() {
            "abstract" => has_abs || present_headings_low.iter().any(|h| h.contains("abstract")),
            "methodology" | "methods" => present_headings_low.iter().any(|h| {
                h.contains("method") || h.contains("approach") || h.contains("architecture")
            }),
            "experiments" | "results" => present_headings_low.iter().any(|h| {
                h.contains("experiment") || h.contains("result") || h.contains("evaluation")
            }),
            "conclusion" => present_headings_low
                .iter()
                .any(|h| h.contains("conclusion")),
            "references" => {
                analysis
                    .metrics
                    .as_ref()
                    .and_then(|m| m.reference_count)
                    .unwrap_or(0)
                    > 0
                    || present_headings_low
                        .iter()
                        .any(|h| h.contains("reference") || h.contains("bibliography"))
            }
            other => present_headings_low.iter().any(|h| h.contains(other)),
        };
        if !found {
            missing.push((*req).to_string());
        }
    }

    let (sec_status, sec_detail, sec_fix) = if analysis.requires_ocr {
        (
            ComplianceCheckStatus::Unverified,
            "Cannot inspect section structure while PDF requires OCR.".to_string(),
            Some("Run OCR to extract section headings.".to_string()),
        )
    } else if missing.is_empty() {
        (
            ComplianceCheckStatus::Pass,
            format!(
                "All {} expected sections were detected across {} extracted sections.",
                required_list.len(),
                analysis.sections.len()
            ),
            None,
        )
    } else if has_guideline && !rules.required_sections.is_empty() {
        (
            ComplianceCheckStatus::Fail,
            format!("Missing venue-required section(s): {}.", missing.join(", ")),
            Some(format!(
                "Add explicit section heading(s) for: {}.",
                missing.join(", ")
            )),
        )
    } else {
        (
            ComplianceCheckStatus::Warn,
            format!(
                "Expected baseline section(s) not detected: {}.",
                missing.join(", ")
            ),
            Some(format!(
                "Verify presence of section(s): {}.",
                missing.join(", ")
            )),
        )
    };

    checks.push(ComplianceCheckItem {
        check_key: "required_sections".to_string(),
        category: CAT_CONTENT.to_string(),
        label: "Required Sections".to_string(),
        status: sec_status,
        expected: Some(required_list.join(", ")),
        actual: Some(if analysis.sections.is_empty() {
            "No section headings detected".to_string()
        } else {
            analysis
                .sections
                .iter()
                .map(|s| s.heading.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        }),
        detail: sec_detail,
        source_url: source_url.map(ToOwned::to_owned),
        guideline_chunk_id: find_chunk_id(chunks, &["sections", "general"], "section"),
        actionable_fix: sec_fix,
    });
}

fn evaluate_references(
    analysis: &ManuscriptAnalysis,
    rules: &GuidelineRules,
    chunks: &[GuidelineChunk],
    source_url: Option<&str>,
    checks: &mut Vec<ComplianceCheckItem>,
) {
    let metrics = analysis.metrics.as_ref();
    let ref_count = metrics.and_then(|m| m.reference_count);
    let ref_chunk = find_chunk_id(chunks, &["citations", "general"], "reference");

    // 1. Reference count / presence
    let (rc_status, rc_expected, rc_actual, rc_detail, rc_fix) =
        match (rules.reference_limit, ref_count) {
            (Some(lim), Some(actual)) if actual > lim => (
                ComplianceCheckStatus::Fail,
                Some(format!("1–{} references", lim)),
                Some(format!("{} references", actual)),
                format!(
                    "Reference count ({}) exceeds venue limit of {}.",
                    actual, lim
                ),
                Some(format!("Prune bibliography by {} entries.", actual - lim)),
            ),
            (Some(lim), Some(actual)) if actual > 0 => (
                ComplianceCheckStatus::Pass,
                Some(format!("1–{} references", lim)),
                Some(format!("{} references", actual)),
                format!("Detected {} references (within limit of {}).", actual, lim),
                None,
            ),
            (None, Some(actual)) if actual > 0 => (
                ComplianceCheckStatus::Pass,
                Some("Verified bibliography entries".to_string()),
                Some(format!("{} references", actual)),
                format!("Detected {} bibliographic references.", actual),
                None,
            ),
            _ if analysis.requires_ocr => (
                ComplianceCheckStatus::Unverified,
                rules
                    .reference_limit
                    .map(|l| format!("<= {} references", l)),
                None,
                "Reference list unavailable while document requires OCR.".to_string(),
                Some("Run OCR before validating reference count.".to_string()),
            ),
            _ => (
                ComplianceCheckStatus::Warn,
                Some("At least 1 bibliographic reference".to_string()),
                Some("0 detected".to_string()),
                "No structured References section or entries detected.".to_string(),
                Some(
                    "Ensure a dedicated References / Bibliography heading precedes citations."
                        .to_string(),
                ),
            ),
        };

    checks.push(ComplianceCheckItem {
        check_key: "reference_count".to_string(),
        category: CAT_REFERENCES.to_string(),
        label: "Bibliography & Reference Count".to_string(),
        status: rc_status,
        expected: rc_expected,
        actual: rc_actual,
        detail: rc_detail,
        source_url: source_url.map(ToOwned::to_owned),
        guideline_chunk_id: ref_chunk.clone(),
        actionable_fix: rc_fix,
    });

    // 2. Citation Style
    let actual_style = metrics.and_then(|m| m.detected_citation_style.as_deref());
    match (rules.citation_style.as_deref(), actual_style) {
        (Some(expected_style), Some(actual)) if actual != "unknown" => {
            let e_low = expected_style.to_ascii_lowercase();
            let a_low = actual.to_ascii_lowercase();
            let matches = (e_low.contains("numeric") && a_low.contains("numeric"))
                || ((e_low.contains("author") || e_low.contains("natbib"))
                    && a_low.contains("author"));

            checks.push(ComplianceCheckItem {
                check_key: "citation_style".to_string(),
                category: CAT_REFERENCES.to_string(),
                label: "Citation Style".to_string(),
                status: if matches {
                    ComplianceCheckStatus::Pass
                } else {
                    ComplianceCheckStatus::Warn
                },
                expected: Some(expected_style.to_string()),
                actual: Some(actual.to_string()),
                detail: if matches {
                    format!(
                        "Detected citation style '{}' aligns with venue requirement '{}'.",
                        actual, expected_style
                    )
                } else {
                    format!(
                        "Detected citation style '{}' differs from venue specification '{}'.",
                        actual, expected_style
                    )
                },
                source_url: source_url.map(ToOwned::to_owned),
                guideline_chunk_id: ref_chunk,
                actionable_fix: (!matches)
                    .then(|| format!("Switch bibliography style to {}.", expected_style)),
            });
        }
        (Some(expected_style), _) => {
            checks.push(ComplianceCheckItem {
                check_key: "citation_style".to_string(),
                category: CAT_REFERENCES.to_string(),
                label: "Citation Style".to_string(),
                status: ComplianceCheckStatus::Unverified,
                expected: Some(expected_style.to_string()),
                actual: actual_style.map(ToOwned::to_owned),
                detail: "In-text citation style could not be confidently classified from extracted text.".to_string(),
                source_url: source_url.map(ToOwned::to_owned),
                guideline_chunk_id: ref_chunk,
                actionable_fix: Some(format!("Verify references follow {}.", expected_style)),
            });
        }
        (None, _) => {
            checks.push(ComplianceCheckItem {
                check_key: "citation_style".to_string(),
                category: CAT_REFERENCES.to_string(),
                label: "Citation Style".to_string(),
                status: ComplianceCheckStatus::Unverified,
                expected: None,
                actual: actual_style.map(ToOwned::to_owned),
                detail: "Venue guideline rules do not state a specific citation style.".to_string(),
                source_url: source_url.map(ToOwned::to_owned),
                guideline_chunk_id: ref_chunk,
                actionable_fix: Some(
                    "Confirm citation formatting on the official author guidelines page."
                        .to_string(),
                ),
            });
        }
    }
}

fn evaluate_figures_tables(
    analysis: &ManuscriptAnalysis,
    rules: &GuidelineRules,
    chunks: &[GuidelineChunk],
    source_url: Option<&str>,
    checks: &mut Vec<ComplianceCheckItem>,
) {
    let metrics = analysis.metrics.as_ref();
    let fig_count = metrics.and_then(|m| m.figure_count);
    let tbl_count = metrics.and_then(|m| m.table_count);
    let chunk_id = find_chunk_id(chunks, &["formatting", "general"], "figure");

    if analysis.requires_ocr {
        checks.push(ComplianceCheckItem {
            check_key: "figures_tables_check".to_string(),
            category: CAT_FIGURES_TABLES.to_string(),
            label: "Figures & Tables".to_string(),
            status: ComplianceCheckStatus::Unverified,
            expected: Some("Captioned figures/tables sized to column layout".to_string()),
            actual: None,
            detail: "Cannot detect figure/table captions while manuscript requires OCR."
                .to_string(),
            source_url: source_url.map(ToOwned::to_owned),
            guideline_chunk_id: chunk_id,
            actionable_fix: Some(
                "Run OCR and verify figure/table captions and column widths.".to_string(),
            ),
        });
        return;
    }

    let f = fig_count.unwrap_or(0);
    let t = tbl_count.unwrap_or(0);
    let layout_hint = rules.column_layout.as_deref().unwrap_or("target column");

    let (status, detail, fix) = if f > 0 || t > 0 {
        (
            ComplianceCheckStatus::Pass,
            format!(
                "Detected {} figure(s) and {} table(s). Ensure graphics/booktabs fit cleanly within {} bounds.",
                f, t, layout_hint
            ),
            None,
        )
    } else {
        (
            ComplianceCheckStatus::Warn,
            "No figure or table captions were detected in the manuscript.".to_string(),
            Some("If your paper includes empirical results, add clearly captioned figures/tables (e.g. 'Figure 1:', 'Table 1:').".to_string()),
        )
    };

    checks.push(ComplianceCheckItem {
        check_key: "figures_tables_check".to_string(),
        category: CAT_FIGURES_TABLES.to_string(),
        label: "Figures & Tables".to_string(),
        status,
        expected: Some(format!("Captioned figures/tables fitting {}", layout_hint)),
        actual: Some(format!("{} figure(s), {} table(s)", f, t)),
        detail,
        source_url: source_url.map(ToOwned::to_owned),
        guideline_chunk_id: chunk_id,
        actionable_fix: fix,
    });
}

fn evaluate_ethics_declarations(
    analysis: &ManuscriptAnalysis,
    rules: &GuidelineRules,
    chunks: &[GuidelineChunk],
    source_url: Option<&str>,
    checks: &mut Vec<ComplianceCheckItem>,
) {
    let decls = analysis.declarations_detected.as_ref();
    let ethics_chunk = find_chunk_id(chunks, &["ethics", "ai_policy"], "ethics");

    let mut checked_keys = std::collections::HashSet::new();
    for req in &rules.required_declarations {
        let req_key = req.trim().to_ascii_lowercase();
        checked_keys.insert(req_key.clone());

        let (label, match_opt, fix_msg) = match req_key.as_str() {
            "ethics" => (
                "Ethics Statement / IRB Approval",
                decls.map(|d| &d.ethics),
                "Add an Ethics Statement (or IRB/consent confirmation) before References.",
            ),
            "funding" => (
                "Funding Statement",
                decls.map(|d| &d.funding),
                "Include a Funding / Financial Support disclosure.",
            ),
            "conflict_of_interest" => (
                "Conflict of Interest Disclosure",
                decls.map(|d| &d.conflict_of_interest),
                "Add a Competing Interests / Conflict of Interest declaration.",
            ),
            "ai_disclosure" => (
                "Generative AI Disclosure",
                decls.map(|d| &d.ai_disclosure),
                "Include a Generative AI usage disclosure per venue policy.",
            ),
            "data_availability" => (
                "Data & Code Availability",
                decls.and_then(|d| d.data_availability.as_ref()),
                "Add a Data / Code Availability statement.",
            ),
            _ => continue,
        };

        let detected = match_opt.map(|m| m.detected).unwrap_or(false);
        let snippet = match_opt.and_then(|m| m.snippet.clone());

        checks.push(ComplianceCheckItem {
            check_key: format!("decl_{}", req_key),
            category: CAT_ETHICS_DECLARATIONS.to_string(),
            label: label.to_string(),
            status: if analysis.requires_ocr {
                ComplianceCheckStatus::Unverified
            } else if detected {
                ComplianceCheckStatus::Pass
            } else {
                ComplianceCheckStatus::Fail
            },
            expected: Some("Explicit statement detected".to_string()),
            actual: Some(if detected {
                snippet.unwrap_or_else(|| "Detected".to_string())
            } else {
                "Not detected".to_string()
            }),
            detail: if detected {
                format!("{} detected in manuscript.", label)
            } else {
                format!("Venue requires {}, which was not detected.", label)
            },
            source_url: source_url.map(ToOwned::to_owned),
            guideline_chunk_id: ethics_chunk.clone(),
            actionable_fix: (!detected).then(|| fix_msg.to_string()),
        });
    }

    // Baseline recommended declarations when not strictly required above
    if !checked_keys.contains("ai_disclosure") {
        let ai_det = decls.map(|d| d.ai_disclosure.detected).unwrap_or(false);
        checks.push(ComplianceCheckItem {
            check_key: "decl_ai_disclosure_advisory".to_string(),
            category: CAT_ETHICS_DECLARATIONS.to_string(),
            label: "Generative AI Disclosure (Advisory)".to_string(),
            status: if analysis.requires_ocr {
                ComplianceCheckStatus::Unverified
            } else if ai_det {
                ComplianceCheckStatus::Pass
            } else {
                ComplianceCheckStatus::Warn
            },
            expected: Some("Transparent AI assistance disclosure if AI tools were used".to_string()),
            actual: Some(if ai_det { "Detected".to_string() } else { "Not detected".to_string() }),
            detail: if ai_det {
                "Generative AI disclosure statement detected.".to_string()
            } else {
                "No generative AI disclosure detected; many venues now expect explicit disclosure if LLMs assisted writing or coding.".to_string()
            },
            source_url: source_url.map(ToOwned::to_owned),
            guideline_chunk_id: find_chunk_id(chunks, &["ai_policy", "ethics"], "ai"),
            actionable_fix: (!ai_det).then(|| "Add a brief Generative AI disclosure in Acknowledgments or Methods if applicable.".to_string()),
        });
    }

    // Double-blind anonymization check if venue uses double-blind review
    if rules
        .review_mode
        .as_deref()
        .is_some_and(|m| m.to_ascii_lowercase().contains("double-blind"))
    {
        let header_blob = format!(
            "{} {}",
            analysis.title.as_deref().unwrap_or(""),
            analysis.abstract_text.as_deref().unwrap_or("")
        );
        let has_email_leak = header_blob.contains('@')
            || header_blob.to_ascii_lowercase().contains("university of")
            || header_blob.to_ascii_lowercase().contains("github.com/");
        checks.push(ComplianceCheckItem {
            check_key: "double_blind_anonymization".to_string(),
            category: CAT_ETHICS_DECLARATIONS.to_string(),
            label: "Double-Blind Anonymization".to_string(),
            status: if analysis.requires_ocr {
                ComplianceCheckStatus::Unverified
            } else if has_email_leak {
                ComplianceCheckStatus::Fail
            } else {
                ComplianceCheckStatus::Pass
            },
            expected: Some("No author emails, affiliations, or identifying repository URLs".to_string()),
            actual: Some(if has_email_leak {
                "Potential identifying email/affiliation/URL in header or abstract".to_string()
            } else {
                "No obvious email/URL leaks in title or abstract".to_string()
            }),
            detail: if has_email_leak {
                "Detected potential identifying information (email/institution/GitHub URL) in title or abstract during double-blind check.".to_string()
            } else {
                "No obvious identifying emails or repository URLs detected in title/abstract; still inspect PDF author properties.".to_string()
            },
            source_url: source_url.map(ToOwned::to_owned),
            guideline_chunk_id: find_chunk_id(chunks, &["ethics", "general"], "blind"),
            actionable_fix: Some("Remove author names, affiliations, emails, PDF metadata Author fields, and non-anonymous GitHub links before submitting.".to_string()),
        });
    }
}

fn evaluate_submission_docs(
    analysis: &ManuscriptAnalysis,
    venue: &VenueRecord,
    rules: &GuidelineRules,
    has_guideline: bool,
    chunks: &[GuidelineChunk],
    source_url: Option<&str>,
    checks: &mut Vec<ComplianceCheckItem>,
) {
    let sub_chunk = find_chunk_id(chunks, &["submission", "general"], "submit");

    // 1. OCR & File Format Check
    let actual_fmt = analysis.file_type.to_ascii_uppercase();
    let format_ok = rules.submission_formats.is_empty()
        || rules.submission_formats.iter().any(|f| {
            f.eq_ignore_ascii_case(&actual_fmt)
                || (actual_fmt == "PDF" && f.eq_ignore_ascii_case("LaTeX"))
        });

    let (status, detail, fix) = if analysis.requires_ocr {
        (
            ComplianceCheckStatus::Fail,
            "Manuscript PDF appears scanned/image-only without an embedded OCR text layer.".to_string(),
            Some("Run OCR or export a searchable text PDF directly from LaTeX/Word before submission.".to_string()),
        )
    } else if format_ok {
        (
            ComplianceCheckStatus::Pass,
            format!(
                "File format ({}) is compatible with venue submission expectations.",
                actual_fmt
            ),
            None,
        )
    } else {
        (
            ComplianceCheckStatus::Warn,
            format!(
                "Uploaded file format '{}' may need conversion to venue-accepted format ({}).",
                actual_fmt,
                rules.submission_formats.join(", ")
            ),
            Some(format!(
                "Export manuscript as {} prior to portal upload.",
                rules.submission_formats.join(" or ")
            )),
        )
    };

    checks.push(ComplianceCheckItem {
        check_key: "submission_file_format".to_string(),
        category: CAT_SUBMISSION_DOCS.to_string(),
        label: "Submission File Format & Text Layer".to_string(),
        status,
        expected: if rules.submission_formats.is_empty() {
            Some("Searchable PDF / accepted manuscript format".to_string())
        } else {
            Some(rules.submission_formats.join(", "))
        },
        actual: Some(if analysis.requires_ocr {
            format!("{} (OCR required)", actual_fmt)
        } else {
            actual_fmt
        }),
        detail,
        source_url: source_url.map(ToOwned::to_owned),
        guideline_chunk_id: sub_chunk.clone(),
        actionable_fix: fix,
    });

    // 2. Guideline Snapshot & Template Coverage
    checks.push(ComplianceCheckItem {
        check_key: "guideline_snapshot_coverage".to_string(),
        category: CAT_SUBMISSION_DOCS.to_string(),
        label: "Official Guideline Snapshot Coverage".to_string(),
        status: if has_guideline {
            ComplianceCheckStatus::Pass
        } else {
            ComplianceCheckStatus::Unverified
        },
        expected: Some("Fetched or bundled official venue guideline snapshot".to_string()),
        actual: Some(if has_guideline {
            "Active guideline snapshot verified".to_string()
        } else {
            "No guideline snapshot saved yet".to_string()
        }),
        detail: if has_guideline {
            format!("Evaluated against active guideline snapshot for '{}'.", venue.name)
        } else {
            format!(
                "No official guideline snapshot has been fetched for '{}' yet; checks reflect general scholarly baselines only.",
                venue.name
            )
        },
        source_url: source_url.map(ToOwned::to_owned),
        guideline_chunk_id: sub_chunk,
        actionable_fix: (!has_guideline)
            .then(|| "Click 'Poll Guidelines Now' or link an official guidelines URL to verify venue-specific rules.".to_string()),
    });
}

fn compute_overall_compliance(
    checks: &[ComplianceCheckItem],
    has_guideline: bool,
) -> (ComplianceOverallStatus, f64) {
    let mut applicable = 0usize;
    let mut points = 0.0f64;
    let mut fails = 0usize;
    let mut warns = 0usize;
    let mut unverified = 0usize;

    for c in checks {
        match c.status {
            ComplianceCheckStatus::Pass => {
                applicable += 1;
                points += 1.0;
            }
            ComplianceCheckStatus::Warn => {
                applicable += 1;
                points += 0.5;
                warns += 1;
            }
            ComplianceCheckStatus::Fail => {
                applicable += 1;
                fails += 1;
            }
            ComplianceCheckStatus::Unverified => {
                applicable += 1;
                unverified += 1;
            }
            ComplianceCheckStatus::NotApplicable => {}
        }
    }

    let score = if applicable == 0 {
        0.0
    } else {
        ((points / applicable as f64) * 1000.0).round() / 10.0
    };

    let overall = if fails > 0 {
        ComplianceOverallStatus::Fail
    } else if !has_guideline || (applicable > 0 && unverified * 2 > applicable) {
        ComplianceOverallStatus::Incomplete
    } else if warns > 0 || unverified > 0 {
        ComplianceOverallStatus::NeedsRevision
    } else {
        ComplianceOverallStatus::Pass
    };

    (overall, score)
}

fn build_deterministic_summary(
    venue_name: &str,
    overall: ComplianceOverallStatus,
    score: f64,
    checks: &[ComplianceCheckItem],
) -> String {
    let fail_labels: Vec<&str> = checks
        .iter()
        .filter(|c| c.status == ComplianceCheckStatus::Fail)
        .map(|c| c.label.as_str())
        .collect();
    let warn_labels: Vec<&str> = checks
        .iter()
        .filter(|c| c.status == ComplianceCheckStatus::Warn)
        .map(|c| c.label.as_str())
        .collect();
    let unv_count = checks
        .iter()
        .filter(|c| c.status == ComplianceCheckStatus::Unverified)
        .count();

    format!(
        "Readiness for {} is '{}' ({:.1}%). Failures: {}. Warnings: {}. Unverified items: {}.",
        venue_name,
        overall.as_str(),
        score,
        if fail_labels.is_empty() {
            "none".to_string()
        } else {
            fail_labels.join(", ")
        },
        if warn_labels.is_empty() {
            "none".to_string()
        } else {
            warn_labels.join(", ")
        },
        unv_count
    )
}

fn extract_pt_number(s: &str) -> Option<f64> {
    let re = regex::Regex::new(r"(\d+(?:\.\d+)?)\s*pt").ok()?;
    re.captures(s)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<f64>().ok())
}
