use std::fs::File;
use std::io::Write;
use std::path::Path;

use base64::Engine as _;
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::database::Database;
use crate::domain::ai::{AiChunkCitation, AiRagContext, GenerateRequestInput};
use crate::domain::publish_guide::{
    ManuscriptAnalysis, ManuscriptDeclarations, ManuscriptMetrics, ManuscriptReference,
};
use crate::errors::{AppError, CommandError};
use crate::repositories::AiRepository;
use crate::services::file_integrity::FileIntegrityService;
use crate::services::parsers;
use crate::services::publish_guide::PaperAnalyzerService;
use crate::services::AiProviderService;

const MAX_EXCERPT_CHARS: usize = 12_000;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct ExtractedSectionBlock {
    pub id: String,
    pub heading: String,
    pub level: i32,
    pub word_count: i64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct ExtractedManuscriptConcepts {
    pub research_domain: Option<String>,
    pub subdomains: Vec<String>,
    pub objectives: Vec<String>,
    pub methodology_summary: Option<String>,
    pub contributions: Vec<String>,
    pub findings_summary: Option<String>,
    pub ai_provider_used: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct ExtractedManuscriptPackage {
    pub file_name: String,
    pub file_type: String,
    pub file_hash: String,
    pub file_size_bytes: i64,
    pub extraction_method: String,
    pub requires_ocr: bool,
    pub warnings: Vec<String>,
    pub title: Option<String>,
    pub abstract_text: Option<String>,
    pub keywords: Vec<String>,
    pub doi: Option<String>,
    pub full_text: String,
    pub body_without_references_text: String,
    pub references_text: String,
    pub sections: Vec<ExtractedSectionBlock>,
    pub references: Vec<ManuscriptReference>,
    pub detected_citation_style: Option<String>,
    pub declarations_detected: ManuscriptDeclarations,
    pub metrics: ManuscriptMetrics,
    pub concepts: ExtractedManuscriptConcepts,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct AiConceptSynthesisPayload {
    research_domain: Option<String>,
    subdomains: Vec<String>,
    objectives: Vec<String>,
    methodology_summary: Option<String>,
    contributions: Vec<String>,
    findings_summary: Option<String>,
}

/// Extracts complete raw text, per-section blocks, structural metadata, references,
/// and optional AI concepts from a file on disk (`.pdf`, `.doc`, `.docx`, `.txt`, `.md`, `.tex`, `.rtf`).
pub async fn extract_package_from_path(
    db: &Database,
    ai_service: &AiProviderService,
    file_path: &str,
    extract_concepts_with_ai_flag: bool,
    provider_id: Option<String>,
    model_id: Option<String>,
) -> Result<ExtractedManuscriptPackage, CommandError> {
    extract_package_from_path_with_ocr(
        db,
        ai_service,
        None,
        None,
        file_path,
        extract_concepts_with_ai_flag,
        provider_id,
        model_id,
        false,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn extract_package_from_path_with_ocr(
    db: &Database,
    ai_service: &AiProviderService,
    ocr_service: Option<&crate::services::OcrService>,
    app_handle: Option<&tauri::AppHandle>,
    file_path: &str,
    extract_concepts_with_ai_flag: bool,
    provider_id: Option<String>,
    model_id: Option<String>,
    force_ocr: bool,
) -> Result<ExtractedManuscriptPackage, CommandError> {
    let (analysis, raw_text) = PaperAnalyzerService::extract_file_analysis_and_text_with_ocr(
        Some(db),
        ocr_service,
        Some(ai_service),
        app_handle,
        file_path,
        true,
        force_ocr,
    )
    .await
    .map_err(map_app_err)?;

    let mut pkg = build_package_from_analysis(&analysis, raw_text);

    if extract_concepts_with_ai_flag
        && !pkg.requires_ocr
        && pkg.full_text.trim().chars().count() >= 40
    {
        let concepts = extract_concepts_with_ai(
            db,
            ai_service,
            &pkg.full_text,
            pkg.title.as_deref(),
            provider_id,
            model_id,
        )
        .await?;
        pkg.concepts = concepts;
    }

    Ok(pkg)
}

/// Extracts complete raw text, per-section blocks, and concepts from base64-encoded file bytes
/// (supports WebView2 `<input type="file">` and drag-and-drop where OS file paths are absent).
pub async fn extract_package_from_bytes(
    db: &Database,
    ai_service: &AiProviderService,
    file_name: &str,
    base64_content: &str,
    extract_concepts_with_ai_flag: bool,
    provider_id: Option<String>,
    model_id: Option<String>,
) -> Result<ExtractedManuscriptPackage, CommandError> {
    extract_package_from_bytes_with_ocr(
        db,
        ai_service,
        None,
        None,
        file_name,
        base64_content,
        extract_concepts_with_ai_flag,
        provider_id,
        model_id,
        false,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn extract_package_from_bytes_with_ocr(
    db: &Database,
    ai_service: &AiProviderService,
    ocr_service: Option<&crate::services::OcrService>,
    app_handle: Option<&tauri::AppHandle>,
    file_name: &str,
    base64_content: &str,
    extract_concepts_with_ai_flag: bool,
    provider_id: Option<String>,
    model_id: Option<String>,
    force_ocr: bool,
) -> Result<ExtractedManuscriptPackage, CommandError> {
    let safe_name = sanitize_file_name(file_name);
    let ext = Path::new(&safe_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| "txt".to_string());

    let raw_b64 = base64_content
        .split_once(",")
        .map(|(_, payload)| payload)
        .unwrap_or(base64_content)
        .trim();

    let decoded = base64::engine::general_purpose::STANDARD
        .decode(raw_b64)
        .map_err(|e| {
            CommandError::new(
                "ERR_INVALID_BYTES",
                format!("Invalid base64 upload: {e}"),
                false,
            )
        })?;

    if decoded.is_empty() {
        return Err(CommandError::new(
            "ERR_EMPTY_DOCUMENT",
            "Uploaded file is empty.",
            false,
        ));
    }

    if (decoded.len() as u64) > FileIntegrityService::MAX_ALLOWED_FILE_SIZE_BYTES {
        return Err(CommandError::new(
            "ERR_FILE_TOO_LARGE",
            format!(
                "Uploaded file exceeds maximum allowed size ({} MB).",
                FileIntegrityService::MAX_ALLOWED_FILE_SIZE_BYTES / 1024 / 1024
            ),
            false,
        ));
    }

    let suffix = format!(".{}", ext);
    let temp = tempfile::Builder::new()
        .prefix("inf_upload_")
        .suffix(&suffix)
        .tempfile()
        .map_err(|e| {
            CommandError::new(
                "ERR_TEMP_FILE",
                format!("Failed creating temp file: {e}"),
                false,
            )
        })?;

    {
        let mut handle = File::create(temp.path()).map_err(|e| {
            CommandError::new(
                "ERR_TEMP_FILE",
                format!("Failed opening temp file: {e}"),
                false,
            )
        })?;
        handle.write_all(&decoded).map_err(|e| {
            CommandError::new(
                "ERR_TEMP_FILE",
                format!("Failed writing upload bytes: {e}"),
                false,
            )
        })?;
    }

    let temp_path_str = temp.path().to_string_lossy().to_string();
    let mut pkg = extract_package_from_path_with_ocr(
        db,
        ai_service,
        ocr_service,
        app_handle,
        &temp_path_str,
        extract_concepts_with_ai_flag,
        provider_id,
        model_id,
        force_ocr,
    )
    .await?;
    pkg.file_name = safe_name;
    Ok(pkg)
}

/// Uses a configured Local LLM or API Key provider (`ERR_AI_ENGINE_REQUIRED` if none ready)
/// to synthesize structured academic concepts strictly grounded in the extracted manuscript text.
pub async fn extract_concepts_with_ai(
    db: &Database,
    ai_service: &AiProviderService,
    raw_text: &str,
    title: Option<&str>,
    provider_id: Option<String>,
    model_id: Option<String>,
) -> Result<ExtractedManuscriptConcepts, CommandError> {
    if raw_text.trim().chars().count() < 40 {
        return Err(CommandError::new(
            "ERR_TEXT_TOO_SHORT",
            "Extracted text is too short (minimum 40 characters) for concept extraction.",
            false,
        ));
    }

    let has_ready_provider = {
        let conn = db
            .lock()
            .map_err(|e| CommandError::new("ERR_DB", e.to_string(), false))?;
        let providers = AiRepository::list_providers(&conn).unwrap_or_default();
        providers.iter().any(|p| {
            if !p.is_enabled {
                return false;
            }
            if p.is_local {
                p.last_health_status == "healthy" || p.last_health_status == "connected"
            } else {
                ai_service.resolve_credential_for_provider(p).is_some()
            }
        })
    };

    if !has_ready_provider && provider_id.as_deref().is_none_or(|s| s.trim().is_empty()) {
        return Err(CommandError::new(
            "ERR_AI_ENGINE_REQUIRED",
            "No API key configured and no Local LLM installed or running. Configure an API key or install/start a Local LLM to extract AI concepts.",
            false,
        ));
    }

    let doc_title = title.unwrap_or("Uploaded Manuscript");
    let excerpt: String = raw_text.chars().take(MAX_EXCERPT_CHARS).collect();
    let rag_ctx = AiRagContext {
        query: "Extract core concepts, methodology, objectives, contributions, and empirical findings strictly from manuscript text.".into(),
        scope: "paper".into(),
        paper_id: None,
        passages: vec![AiChunkCitation {
            chunk_id: "uploaded_excerpt_1".into(),
            paper_id: "uploaded_manuscript".into(),
            paper_title: doc_title.to_string(),
            page_number: 1,
            section_heading: Some("Manuscript Content".into()),
            snippet: excerpt,
            score: 1.0,
        }],
        warnings: Vec::new(),
        is_grounded: true,
    };

    let prompt = format!(
        "Extract factual scholarly concepts from \"{}\" using ONLY the attached manuscript passages.\n\
         Return ONLY valid JSON matching:\n\
         {{\n\
           \"research_domain\": \"string or null\",\n\
           \"subdomains\": [\"string\"],\n\
           \"objectives\": [\"string\"],\n\
           \"methodology_summary\": \"string or null\",\n\
           \"contributions\": [\"string\"],\n\
           \"findings_summary\": \"string or null\"\n\
         }}\n\
         Rules:\n\
         - Never invent methods, metrics, or results absent from the text.\n\
         - Keep objectives and contributions concise (1 sentence each).",
        doc_title
    );

    let req = GenerateRequestInput {
        prompt,
        system_instruction: Some(
            "You are a factual academic manuscript concept extractor. Output strictly valid JSON grounded solely in provided passages.".into(),
        ),
        paper_id: None,
        task_type: Some("deep_analysis".into()),
        audience_level: Some("researcher".into()),
        reading_mode: None,
        rag_scope: Some("paper".into()),
        provider_override: provider_id,
        model_override: model_id,
        ui_context: None,
    };

    let resp = ai_service
        .generate(db, &req, Some(&rag_ctx))
        .await
        .map_err(|e| {
            CommandError::new(
                "ERR_AI_ENGINE_REQUIRED",
                format!(
                    "{e} — Configure an API key in AI Models & GPU or install/start a Local LLM."
                ),
                true,
            )
        })?;

    let synth =
        parsers::parse_json_typed::<AiConceptSynthesisPayload>(&resp.text).map_err(|e| {
            CommandError::new(
                "ERR_PARSE_CONCEPTS",
                format!("Model returned non-JSON concept output: {e}"),
                false,
            )
        })?;

    Ok(ExtractedManuscriptConcepts {
        research_domain: synth
            .research_domain
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        subdomains: dedup_clean(synth.subdomains),
        objectives: dedup_clean(synth.objectives),
        methodology_summary: synth
            .methodology_summary
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        contributions: dedup_clean(synth.contributions),
        findings_summary: synth
            .findings_summary
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        ai_provider_used: Some(format!("{}:{}", resp.provider_id, resp.model_id)),
    })
}

pub fn build_package_from_analysis(
    analysis: &ManuscriptAnalysis,
    raw_text: String,
) -> ExtractedManuscriptPackage {
    let (sections, body_without_refs, refs_text) = split_sections_with_text(&raw_text);
    let doi = extract_doi_from_text(&raw_text);
    let mut metrics = analysis.metrics.clone().unwrap_or_default();
    if metrics.word_count == 0 && !raw_text.trim().is_empty() {
        metrics.word_count = raw_text.split_whitespace().count() as i64;
    }
    if metrics.char_count.is_none() && !raw_text.is_empty() {
        metrics.char_count = Some(raw_text.chars().count() as i64);
    }
    if metrics.section_count.is_none() && !sections.is_empty() {
        metrics.section_count = Some(sections.len() as i64);
    }

    let file_hash = if analysis.file_hash.is_empty() {
        let mut h = Sha256::new();
        h.update(raw_text.as_bytes());
        format!("{:x}", h.finalize())
    } else {
        analysis.file_hash.clone()
    };

    ExtractedManuscriptPackage {
        file_name: analysis.file_name.clone(),
        file_type: analysis.file_type.clone(),
        file_hash,
        file_size_bytes: metrics.file_size_bytes.unwrap_or(raw_text.len() as i64),
        extraction_method: analysis.extraction_method.clone(),
        requires_ocr: analysis.requires_ocr,
        warnings: analysis.warnings.clone(),
        title: analysis.title.clone(),
        abstract_text: analysis.abstract_text.clone(),
        keywords: analysis.keywords.clone(),
        doi,
        full_text: raw_text,
        body_without_references_text: body_without_refs,
        references_text: refs_text,
        sections,
        references: analysis.references.clone(),
        detected_citation_style: metrics.detected_citation_style.clone(),
        declarations_detected: analysis.declarations_detected.clone().unwrap_or_default(),
        metrics,
        concepts: ExtractedManuscriptConcepts {
            research_domain: analysis.research_domain.clone(),
            subdomains: analysis.subdomains.clone(),
            objectives: analysis.objectives.clone(),
            methodology_summary: analysis.methodology_summary.clone(),
            contributions: analysis.contributions.clone(),
            findings_summary: analysis.findings_summary.clone(),
            ai_provider_used: analysis.ai_provider_used.clone(),
        },
    }
}

/// Splits extracted raw text into navigable section blocks retaining each section's exact body,
/// plus separated body-excluding-references and references strings.
pub fn split_sections_with_text(raw_text: &str) -> (Vec<ExtractedSectionBlock>, String, String) {
    let md_re = Regex::new(r"^(#{1,6})\s+(.+?)\s*#*$").unwrap();
    let tex_re = Regex::new(r"^\\(?:sub)*section\*?\{([^}]+)\}").unwrap();
    let num_re =
        Regex::new(r"^(\d+(?:\.\d+){0,3})\.?\s+([A-Z][A-Za-z0-9\s,&:/()'\-]{1,90})$").unwrap();

    const KNOWN_HEADINGS: &[&str] = &[
        "abstract",
        "introduction",
        "background",
        "related work",
        "literature review",
        "preliminaries",
        "methodology",
        "methods",
        "materials and methods",
        "proposed method",
        "system architecture",
        "experimental setup",
        "experiments",
        "results",
        "evaluation",
        "results and discussion",
        "discussion",
        "limitations",
        "future work",
        "conclusion",
        "conclusions",
        "acknowledgments",
        "acknowledgements",
        "ethics statement",
        "funding",
        "conflict of interest",
        "competing interests",
        "ai disclosure",
        "data availability",
        "references",
        "bibliography",
        "works cited",
        "appendix",
    ];

    let mut sections: Vec<ExtractedSectionBlock> = Vec::new();
    let mut current: Option<(String, i32, Vec<String>)> = None;
    let mut preamble: Vec<String> = Vec::new();
    let mut body_parts: Vec<String> = Vec::new();
    let mut ref_parts: Vec<String> = Vec::new();
    let mut in_refs = false;

    let flush_section = |sec: (String, i32, Vec<String>),
                         idx: usize,
                         out: &mut Vec<ExtractedSectionBlock>,
                         body_parts: &mut Vec<String>,
                         ref_parts: &mut Vec<String>| {
        let (heading, level, lines) = sec;
        let text = lines.join("\n").trim().to_string();
        if text.is_empty() {
            return;
        }
        let wc = text.split_whitespace().count() as i64;
        let h_low = heading.to_ascii_lowercase();
        let is_ref_sec =
            h_low.contains("reference") || h_low.contains("bibliography") || h_low == "works cited";
        if is_ref_sec {
            ref_parts.push(format!("{}\n{}", heading, text));
        } else {
            body_parts.push(format!("{}\n{}", heading, text));
        }
        let slug: String = h_low
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect();
        out.push(ExtractedSectionBlock {
            id: format!("sec_{}_{}", idx, slug.trim_matches('_')),
            heading,
            level,
            word_count: wc,
            text,
        });
    };

    for line in raw_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if let Some((_, _, ref mut lines)) = current {
                if lines.last().is_some_and(|l| !l.is_empty()) {
                    lines.push(String::new());
                }
            }
            continue;
        }

        let mut heading_hit: Option<(String, i32)> = None;
        if let Some(c) = md_re.captures(trimmed) {
            let lvl = c.get(1).map(|m| m.as_str().len() as i32).unwrap_or(1);
            if let Some(h) = c.get(2) {
                heading_hit = Some((h.as_str().trim().to_string(), lvl));
            }
        } else if let Some(c) = tex_re.captures(trimmed) {
            if let Some(h) = c.get(1) {
                let lvl = if trimmed.starts_with("\\subsub") {
                    3
                } else if trimmed.starts_with("\\sub") {
                    2
                } else {
                    1
                };
                heading_hit = Some((h.as_str().trim().to_string(), lvl));
            }
        } else if let Some(c) = num_re.captures(trimmed) {
            if !trimmed.ends_with('.') && trimmed.len() <= 96 {
                let num = c.get(1).map(|m| m.as_str()).unwrap_or("1");
                let lvl = (num.matches('.').count() + 1) as i32;
                heading_hit = Some((trimmed.trim_end_matches(':').to_string(), lvl));
            }
        } else {
            let stripped = trimmed
                .trim_end_matches(&[':', '.'][..])
                .to_ascii_lowercase();
            if KNOWN_HEADINGS.contains(&stripped.as_str()) {
                heading_hit = Some((trimmed.trim_end_matches(':').to_string(), 1));
            }
        }

        if let Some((heading, level)) = heading_hit {
            if let Some(prev) = current.take() {
                let idx = sections.len() + 1;
                flush_section(prev, idx, &mut sections, &mut body_parts, &mut ref_parts);
            }
            let low = heading.to_ascii_lowercase();
            in_refs =
                low.contains("reference") || low.contains("bibliography") || low == "works cited";
            current = Some((heading, level, Vec::new()));
            continue;
        }

        if let Some((_, _, ref mut lines)) = current {
            lines.push(trimmed.to_string());
        } else {
            preamble.push(trimmed.to_string());
        }
    }

    if let Some(last) = current.take() {
        let idx = sections.len() + 1;
        flush_section(last, idx, &mut sections, &mut body_parts, &mut ref_parts);
    }

    if !in_refs && body_parts.is_empty() && !raw_text.trim().is_empty() {
        body_parts.push(raw_text.trim().to_string());
    } else if !preamble.is_empty() && !body_parts.is_empty() {
        body_parts.insert(0, preamble.join("\n"));
    }

    (
        sections,
        body_parts.join("\n\n").trim().to_string(),
        ref_parts.join("\n\n").trim().to_string(),
    )
}

fn sanitize_file_name(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("uploaded_manuscript.txt")
        .trim();
    if base.is_empty() {
        "uploaded_manuscript.txt".to_string()
    } else {
        base.to_string()
    }
}

fn extract_doi_from_text(text: &str) -> Option<String> {
    let re = Regex::new(r"10\.\d{4,9}/[-._;()/:A-Za-z0-9]+").ok()?;
    re.find(text).map(|m| {
        m.as_str()
            .trim_end_matches(&['.', ',', ';'][..])
            .to_string()
    })
}

fn dedup_clean(items: Vec<String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let t = item.trim();
        if !t.is_empty() && seen.insert(t.to_ascii_lowercase()) {
            out.push(t.to_string());
        }
    }
    out
}

fn map_app_err(e: AppError) -> CommandError {
    CommandError::new("ERR_EXTRACTION", e.to_string(), false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::AiProviderService;

    #[test]
    fn splits_sections_and_separates_body_from_references() {
        let sample = "A Survey of Retrieval Engines\n\nAbstract\nWe evaluate dense and lexical retrieval.\n\n1. Introduction\nNeural IR has grown rapidly [1].\n\n2. Methodology\nWe test two-stage rerankers on 10k passages.\n\nReferences\n[1] A. Author, \"Paper,\" 2024. doi: 10.1109/TEST.2024.1";
        let (sections, body, refs) = split_sections_with_text(sample);

        assert_eq!(sections.len(), 4);
        assert_eq!(sections[0].heading, "Abstract");
        assert!(sections[2].text.contains("two-stage rerankers"));
        assert!(!body.contains("10.1109/TEST.2024.1"));
        assert!(refs.contains("10.1109/TEST.2024.1"));
    }

    #[tokio::test]
    async fn extracts_package_from_uploaded_bytes_and_rejects_unconfigured_ai_concepts() {
        let db = Database::open_in_memory().expect("db");
        let ai = AiProviderService::new();
        let doc_text = b"Title: Quantum Graph Indexing\n\nAbstract\nThis manuscript presents a low-latency graph indexer achieving 18.4% speedup.\n\nMethodology\nWe construct compressed adjacency tables.\n\nReferences\n[1] Doe, \"Graph Tables,\" 2025.";
        let b64 = base64::engine::general_purpose::STANDARD.encode(doc_text);

        let pkg = extract_package_from_bytes(&db, &ai, "paper.txt", &b64, false, None, None)
            .await
            .expect("should extract byte package");

        assert_eq!(pkg.file_name, "paper.txt");
        assert!(pkg.sections.len() >= 3);
        assert!(pkg.full_text.contains("18.4% speedup"));

        let err =
            extract_concepts_with_ai(&db, &ai, &pkg.full_text, pkg.title.as_deref(), None, None)
                .await
                .unwrap_err();
        assert_eq!(err.code, "ERR_AI_ENGINE_REQUIRED");
    }
}
