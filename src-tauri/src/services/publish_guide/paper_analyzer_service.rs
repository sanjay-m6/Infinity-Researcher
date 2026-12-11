use std::collections::HashSet;
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use quick_xml::events::Event;
use quick_xml::Reader;
use regex::Regex;
use rusqlite::params;
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use tracing::{info, warn};

use crate::database::Database;
use crate::domain::ai::{AiChunkCitation, AiRagContext, GenerateRequestInput};
use crate::domain::publish_guide::{
    DeclarationMatch, ManuscriptAnalysis, ManuscriptDeclarations, ManuscriptMetrics,
    ManuscriptReference, ManuscriptSection,
};
use crate::errors::AppError;
use crate::repositories::{AiRepository, PaperRepository, PublishGuideRepository};
use crate::services::candidate_verifier::CandidateVerifier;
use crate::services::file_integrity::FileIntegrityService;
use crate::services::parsers;
use crate::services::pdf_processor::PdfProcessor;
use crate::services::python_engine::PythonEngineService;
use crate::services::AiProviderService;

const MAX_EXCERPT_CHARS: usize = 10_000;
const MAX_STORED_REFS: usize = 25;

pub struct PaperAnalyzerService;

#[derive(Debug, Deserialize)]
#[serde(default)]
struct PythonSectionPayload {
    heading: String,
    level: Option<i32>,
    word_count: i64,
}

impl Default for PythonSectionPayload {
    fn default() -> Self {
        Self {
            heading: String::new(),
            level: None,
            word_count: 0,
        }
    }
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct PythonDeclarationItem {
    detected: bool,
    snippet: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct PythonDeclarationsPayload {
    ethics: PythonDeclarationItem,
    funding: PythonDeclarationItem,
    conflict_of_interest: PythonDeclarationItem,
    ai_disclosure: PythonDeclarationItem,
    data_availability: Option<PythonDeclarationItem>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct PythonDocxLayoutPayload {
    page_width_in: Option<f64>,
    page_height_in: Option<f64>,
    margin_top_in: Option<f64>,
    margin_bottom_in: Option<f64>,
    margin_left_in: Option<f64>,
    margin_right_in: Option<f64>,
    primary_font: Option<String>,
    font_size_pt: Option<f64>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct PythonAnalyzerPayload {
    file_path: String,
    file_name: String,
    file_type: String,
    file_hash: String,
    file_size_bytes: Option<i64>,
    title: Option<String>,
    abstract_text: Option<String>,
    abstract_word_count: Option<i64>,
    keywords: Vec<String>,
    sections: Vec<PythonSectionPayload>,
    section_count: Option<i64>,
    word_count: i64,
    char_count: Option<i64>,
    page_count: Option<i64>,
    figure_count: Option<i64>,
    table_count: Option<i64>,
    reference_count: Option<i64>,
    sample_references: Vec<String>,
    detected_citation_style: Option<String>,
    declarations_detected: Option<PythonDeclarationsPayload>,
    docx_layout: Option<PythonDocxLayoutPayload>,
    extraction_method: String,
    requires_ocr: bool,
    warnings: Vec<String>,
    raw_text: String,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct AiManuscriptSynthesis {
    research_domain: Option<String>,
    subdomains: Vec<String>,
    objectives: Vec<String>,
    methodology_summary: Option<String>,
    contributions: Vec<String>,
    findings_summary: Option<String>,
}

impl PaperAnalyzerService {
    /// Validates a manuscript file path (extension, canonical path, size ceiling, magic bytes)
    /// and returns `(canonical_path, normalized_file_type, file_size_bytes, sha256_hash)`.
    pub fn validate_and_inspect_file(
        raw_path: &str,
    ) -> Result<(PathBuf, String, u64, String), AppError> {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation(
                "Manuscript file path cannot be empty.".into(),
            ));
        }

        let path = Path::new(trimmed);
        if path.components().any(|c| matches!(c, Component::ParentDir)) {
            return Err(AppError::Validation(
                "Path traversal ('..') is not permitted in manuscript file paths.".into(),
            ));
        }

        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .ok_or_else(|| {
                AppError::Validation(
                    "Manuscript file must have an extension (.pdf, .docx, .txt, or .md).".into(),
                )
            })?;

        let file_type = match ext.as_str() {
            "pdf" => "pdf".to_string(),
            "docx" => "docx".to_string(),
            "doc" => "doc".to_string(),
            "txt" => "txt".to_string(),
            "md" | "markdown" => "md".to_string(),
            "tex" | "bib" => "tex".to_string(),
            "rtf" => "rtf".to_string(),
            other => {
                return Err(AppError::Validation(format!(
                    "Unsupported manuscript file extension '.{}'. Supported formats: .pdf, .doc, .docx, .txt, .md, .tex, .rtf.",
                    other
                )));
            }
        };

        let canon = path.canonicalize().map_err(|e| {
            AppError::Validation(format!(
                "Manuscript file does not exist or cannot be accessed: {}",
                e
            ))
        })?;
        if !canon.is_file() {
            return Err(AppError::Validation(
                "Manuscript path must refer to a regular file.".into(),
            ));
        }

        let (file_size, hash_opt, inspect_res) = FileIntegrityService::inspect_file(&canon);
        if let Err(err) = inspect_res {
            return Err(AppError::Validation(err));
        }
        if file_size > FileIntegrityService::MAX_ALLOWED_FILE_SIZE_BYTES {
            return Err(AppError::Validation(format!(
                "Manuscript exceeds max allowed size ({} MB).",
                FileIntegrityService::MAX_ALLOWED_FILE_SIZE_BYTES / 1024 / 1024
            )));
        }
        let file_hash = hash_opt.ok_or_else(|| {
            AppError::Internal("Failed to compute manuscript SHA-256 hash.".into())
        })?;

        Self::verify_magic_bytes(&canon, &file_type)?;
        Ok((canon, file_type, file_size, file_hash))
    }

    fn verify_magic_bytes(path: &Path, file_type: &str) -> Result<(), AppError> {
        let mut f = File::open(path)
            .map_err(|e| AppError::Validation(format!("Cannot open manuscript file: {}", e)))?;
        let mut header = [0u8; 4096];
        let n = f
            .read(&mut header)
            .map_err(|e| AppError::Validation(format!("Cannot read manuscript header: {}", e)))?;
        let slice = &header[..n];

        match file_type {
            "pdf" => {
                if !CandidateVerifier::has_valid_pdf_magic_bytes(slice) {
                    return Err(AppError::Validation(
                        "Invalid PDF file: missing %PDF- magic bytes (or HTML/corrupt file)."
                            .into(),
                    ));
                }
            }
            "docx" => {
                if slice.len() < 4 || &slice[..4] != b"PK\x03\x04" {
                    return Err(AppError::Validation(
                        "Invalid DOCX file: missing ZIP PK\\x03\\x04 magic signature.".into(),
                    ));
                }
                let zip_file = File::open(path).map_err(|e| {
                    AppError::Validation(format!("Failed to reopen DOCX archive: {}", e))
                })?;
                let mut archive = zip::ZipArchive::new(zip_file).map_err(|e| {
                    AppError::Validation(format!("DOCX file is not a valid ZIP archive: {}", e))
                })?;
                if archive.by_name("word/document.xml").is_err() {
                    return Err(AppError::Validation(
                        "Invalid DOCX archive: missing word/document.xml.".into(),
                    ));
                }
            }
            "txt" | "md" | "tex" | "rtf" => {
                if slice.contains(&0) {
                    return Err(AppError::Validation(
                        "Text/Markdown/LaTeX file appears to contain binary NUL bytes.".into(),
                    ));
                }
            }
            "doc" => {
                if slice.is_empty() {
                    return Err(AppError::Validation("Uploaded .doc file is empty.".into()));
                }
            }
            _ => {}
        }

        Ok(())
    }

    /// Analyzes a manuscript from an explicit file path OR a saved `paper_id` in SQLite,
    /// optionally enriching domain/objectives/methods/contributions/findings via AI (with
    /// `contains_paper_data = true` strictly enforced), and persists to SQLite.
    pub async fn analyze_manuscript(
        db: &Database,
        ai_service: &AiProviderService,
        file_path: Option<String>,
        paper_id: Option<String>,
        project_id: Option<String>,
        use_ai_enrichment: bool,
    ) -> Result<ManuscriptAnalysis, AppError> {
        Self::analyze_manuscript_inner(
            db,
            ai_service,
            None,
            None,
            file_path,
            paper_id,
            project_id,
            use_ai_enrichment,
            true,
            false,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn analyze_manuscript_with_ocr(
        db: &Database,
        ai_service: &AiProviderService,
        ocr_service: Option<&crate::services::OcrService>,
        app_handle: Option<&tauri::AppHandle>,
        file_path: Option<String>,
        paper_id: Option<String>,
        project_id: Option<String>,
        use_ai_enrichment: bool,
        force_ocr: bool,
    ) -> Result<ManuscriptAnalysis, AppError> {
        Self::analyze_manuscript_inner(
            db,
            ai_service,
            ocr_service,
            app_handle,
            file_path,
            paper_id,
            project_id,
            use_ai_enrichment,
            true,
            force_ocr,
        )
        .await
    }

    /// Test-friendly variant allowing callers to skip spawning the Python sidecar subprocess
    /// and exercise the deterministic Rust fallback directly.
    pub async fn analyze_manuscript_with_options(
        db: &Database,
        ai_service: &AiProviderService,
        file_path: Option<String>,
        paper_id: Option<String>,
        project_id: Option<String>,
        use_ai_enrichment: bool,
        use_python_sidecar: bool,
    ) -> Result<ManuscriptAnalysis, AppError> {
        Self::analyze_manuscript_inner(
            db,
            ai_service,
            None,
            None,
            file_path,
            paper_id,
            project_id,
            use_ai_enrichment,
            use_python_sidecar,
            false,
        )
        .await
    }

    /// Extracts deterministic structural analysis and raw text from a local file, recovering scanned PDFs via `OcrService` when enabled or forced.
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn extract_file_analysis_and_text_with_ocr(
        db_opt: Option<&Database>,
        ocr_service_opt: Option<&crate::services::OcrService>,
        ai_service_opt: Option<&AiProviderService>,
        app_handle: Option<&tauri::AppHandle>,
        path_str: &str,
        use_python_sidecar: bool,
        force_ocr: bool,
    ) -> Result<(ManuscriptAnalysis, String), AppError> {
        let (mut analysis, mut raw_text) =
            Self::extract_file_analysis_and_text(path_str, use_python_sidecar).await?;

        let non_ws_chars = raw_text.chars().filter(|c| !c.is_whitespace()).count();
        if analysis.file_type.eq_ignore_ascii_case("pdf")
            && (analysis.requires_ocr || non_ws_chars < 40 || force_ocr)
        {
            if let (Some(db), Some(ocr), Some(ai)) = (db_opt, ocr_service_opt, ai_service_opt) {
                let should_run = db
                    .lock()
                    .ok()
                    .and_then(|conn| crate::repositories::OcrRepository::load_settings(&conn).ok())
                    .map(|s| s.enabled && (s.auto_on_scanned || force_ocr))
                    .unwrap_or(false);

                if should_run {
                    let canon_path = Path::new(
                        &analysis
                            .file_path
                            .clone()
                            .unwrap_or_else(|| path_str.to_string()),
                    )
                    .to_path_buf();
                    match ocr
                        .run_ocr_on_file(
                            db,
                            ai,
                            app_handle,
                            &canon_path,
                            crate::services::OcrRunOptions {
                                paper_id: analysis.paper_id.clone(),
                                force_refresh: force_ocr,
                                index_rag: false,
                                ..Default::default()
                            },
                        )
                        .await
                    {
                        Ok(ocr_doc)
                            if ocr_doc
                                .full_text
                                .chars()
                                .filter(|c| !c.is_whitespace())
                                .count()
                                >= 40 =>
                        {
                            let recovered = ocr_doc.full_text.clone();
                            let file_size_bytes = analysis
                                .metrics
                                .as_ref()
                                .and_then(|m| m.file_size_bytes)
                                .unwrap_or(0)
                                .max(0) as u64;
                            let page_count = analysis
                                .metrics
                                .as_ref()
                                .and_then(|m| m.page_count)
                                .or(Some(ocr_doc.total_pages));
                            let mut warnings: Vec<String> = analysis
                                .warnings
                                .into_iter()
                                .filter(|w| !w.to_ascii_lowercase().contains("requires ocr"))
                                .collect();
                            let conf_msg = ocr_doc
                                .avg_confidence
                                .map(|c| format!(" ({:.0}% confidence)", c * 100.0))
                                .unwrap_or_default();
                            warnings.push(format!(
                                "Recovered text from {} scanned page(s) using {} OCR{}.",
                                ocr_doc.ocr_pages_count, ocr_doc.engine_used, conf_msg
                            ));

                            let mut rebuilt = analyze_plain_text_structure(
                                &recovered,
                                analysis.file_path.as_deref().unwrap_or(path_str),
                                &analysis.file_name,
                                "pdf",
                                &analysis.file_hash,
                                file_size_bytes,
                                &format!("ocr_{}", ocr_doc.engine_used),
                                page_count,
                                None,
                                None,
                                warnings,
                            );
                            rebuilt.paper_id = analysis.paper_id;
                            rebuilt.project_id = analysis.project_id;
                            if rebuilt.title.is_none() {
                                rebuilt.title = analysis.title;
                            }
                            analysis = rebuilt;
                            raw_text = recovered;
                        }
                        Ok(ocr_doc) if !ocr_doc.warnings.is_empty() => {
                            analysis.warnings.extend(ocr_doc.warnings);
                        }
                        Err(e) => {
                            analysis
                                .warnings
                                .push(format!("OCR attempt did not complete: {}", e));
                        }
                        _ => {}
                    }
                }
            }
        }

        Ok((analysis, raw_text))
    }

    /// Extracts deterministic structural analysis and raw text from a local file without DB writes.
    pub(crate) async fn extract_file_analysis_and_text(
        path_str: &str,
        use_python_sidecar: bool,
    ) -> Result<(ManuscriptAnalysis, String), AppError> {
        let (canon_path, file_type, file_size_bytes, file_hash) =
            Self::validate_and_inspect_file(path_str)?;
        let canon_str = canon_path.to_string_lossy().to_string();
        let file_name = canon_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("manuscript")
            .to_string();

        let py_supported = matches!(file_type.as_str(), "pdf" | "docx" | "txt" | "md");
        if use_python_sidecar && py_supported {
            match PythonEngineService::execute_rpc(
                "analyze_manuscript_document",
                json!({ "file_path": canon_str }),
            )
            .await
            {
                Ok(val) => match serde_json::from_value::<PythonAnalyzerPayload>(val) {
                    Ok(py_payload) => {
                        return Ok(Self::map_python_payload(
                            py_payload,
                            &canon_str,
                            &file_name,
                            &file_type,
                            &file_hash,
                            file_size_bytes,
                        ));
                    }
                    Err(e) => {
                        warn!(error = %e, "Failed to deserialize Python analyzer output; using Rust fallback");
                        let mut fb = Self::analyze_file_rust_fallback(
                            &canon_path,
                            &file_type,
                            &file_hash,
                            file_size_bytes,
                        )
                        .await?;
                        fb.0.warnings.push(format!(
                            "Python analyzer payload parse error ({}); used built-in Rust analyzer.",
                            e
                        ));
                        return Ok(fb);
                    }
                },
                Err(err) => {
                    info!(code = %err.code, "Python sidecar unavailable for manuscript analysis; falling back to Rust");
                    let mut fb = Self::analyze_file_rust_fallback(
                        &canon_path,
                        &file_type,
                        &file_hash,
                        file_size_bytes,
                    )
                    .await?;
                    fb.0.warnings.push(format!(
                        "Python sidecar unavailable ({}); used built-in Rust analyzer.",
                        err.code
                    ));
                    return Ok(fb);
                }
            }
        }

        Self::analyze_file_rust_fallback(&canon_path, &file_type, &file_hash, file_size_bytes).await
    }

    #[allow(clippy::too_many_arguments)]
    async fn analyze_manuscript_inner(
        db: &Database,
        ai_service: &AiProviderService,
        ocr_service: Option<&crate::services::OcrService>,
        app_handle: Option<&tauri::AppHandle>,
        file_path: Option<String>,
        paper_id: Option<String>,
        project_id: Option<String>,
        use_ai_enrichment: bool,
        use_python_sidecar: bool,
        force_ocr: bool,
    ) -> Result<ManuscriptAnalysis, AppError> {
        let clean_file_path = file_path
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let clean_paper_id = paper_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let clean_project_id = project_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if clean_file_path.is_none() && clean_paper_id.is_none() {
            return Err(AppError::Validation(
                "Either file_path or paper_id must be provided to analyze a manuscript.".into(),
            ));
        }

        // Resolve target file path or library fallback when only paper_id is provided.
        let mut resolved_file_path = clean_file_path.clone();
        let mut library_paper_fallback = None;

        if resolved_file_path.is_none() {
            if let Some(ref pid) = clean_paper_id {
                let conn = db.lock()?;
                let paper = PaperRepository::get_by_id(&conn, pid)?
                    .ok_or_else(|| AppError::Validation(format!("Paper '{}' not found.", pid)))?;

                let file_from_table: Option<String> = conn
                    .query_row(
                        "SELECT file_path FROM paper_files WHERE paper_id = ?1 ORDER BY is_primary DESC, created_at DESC LIMIT 1",
                        params![pid],
                        |r| r.get(0),
                    )
                    .ok();

                let candidate_disk_path = paper
                    .local_pdf_path
                    .clone()
                    .filter(|p| Path::new(p).is_file())
                    .or_else(|| file_from_table.filter(|p| Path::new(p).is_file()));

                if let Some(disk_path) = candidate_disk_path {
                    resolved_file_path = Some(disk_path);
                } else {
                    let chunks = AiRepository::get_chunks_for_paper(&conn, pid).unwrap_or_default();
                    library_paper_fallback = Some((paper, chunks));
                }
            }
        }

        let (mut analysis, raw_text) = if let Some(path_str) = resolved_file_path {
            let mut extracted = Self::extract_file_analysis_and_text_with_ocr(
                Some(db),
                ocr_service,
                Some(ai_service),
                app_handle,
                &path_str,
                use_python_sidecar,
                force_ocr,
            )
            .await?;
            extracted.0.paper_id = clean_paper_id.clone();
            extracted.0.project_id = clean_project_id.clone();
            extracted
        } else if let Some((paper, chunks)) = library_paper_fallback {
            Self::analyze_from_library_metadata(&paper, &chunks, clean_project_id.clone())
        } else {
            return Err(AppError::Validation(
                "Unable to resolve manuscript file or library record.".into(),
            ));
        };

        // Optional AI enrichment strictly from extracted text (NEVER fabricating absent content).
        if use_ai_enrichment {
            if analysis.requires_ocr {
                analysis.warnings.push(
                    "AI enrichment skipped: document requires OCR because insufficient text was extracted."
                        .to_string(),
                );
            } else if raw_text.trim().chars().count() < 40 {
                analysis.warnings.push(
                    "AI enrichment skipped: extracted manuscript text is too short for semantic synthesis."
                        .to_string(),
                );
            } else {
                Self::enrich_with_ai(db, ai_service, &mut analysis, &raw_text).await;
            }
        }

        let conn = db.lock()?;
        PublishGuideRepository::save_manuscript_analysis(&conn, &analysis)
    }

    fn map_python_payload(
        py: PythonAnalyzerPayload,
        canon_path: &str,
        file_name: &str,
        file_type: &str,
        file_hash: &str,
        file_size_bytes: u64,
    ) -> (ManuscriptAnalysis, String) {
        let sections: Vec<ManuscriptSection> = py
            .sections
            .into_iter()
            .filter(|s| !s.heading.trim().is_empty())
            .map(|s| ManuscriptSection {
                heading: s.heading,
                level: s.level,
                word_count: s.word_count,
                page_start: None,
                summary: None,
            })
            .collect();

        let references: Vec<ManuscriptReference> = py
            .sample_references
            .into_iter()
            .enumerate()
            .take(MAX_STORED_REFS)
            .map(|(idx, raw)| ManuscriptReference {
                index: Some((idx + 1) as i64),
                doi: extract_doi_from_text(&raw),
                year: extract_year_from_text(&raw),
                raw_text: raw,
            })
            .collect();

        let layout = py.docx_layout.unwrap_or_default();
        let section_count = py.section_count.or_else(|| {
            if sections.is_empty() {
                None
            } else {
                Some(sections.len() as i64)
            }
        });

        let metrics = ManuscriptMetrics {
            word_count: py.word_count,
            char_count: py.char_count,
            abstract_word_count: py.abstract_word_count,
            section_count,
            page_count: py.page_count,
            figure_count: py.figure_count,
            table_count: py.table_count,
            reference_count: py.reference_count,
            file_size_bytes: Some(py.file_size_bytes.unwrap_or(file_size_bytes as i64)),
            detected_citation_style: py.detected_citation_style,
            page_width_in: layout.page_width_in,
            page_height_in: layout.page_height_in,
            margin_top_in: layout.margin_top_in,
            margin_bottom_in: layout.margin_bottom_in,
            margin_left_in: layout.margin_left_in,
            margin_right_in: layout.margin_right_in,
            primary_font: layout.primary_font,
            font_size_pt: layout.font_size_pt,
        };

        let rust_data_avail = detect_data_availability(&py.raw_text);
        let declarations = if let Some(d) = py.declarations_detected {
            ManuscriptDeclarations {
                ethics: DeclarationMatch {
                    detected: d.ethics.detected,
                    snippet: d.ethics.snippet,
                },
                funding: DeclarationMatch {
                    detected: d.funding.detected,
                    snippet: d.funding.snippet,
                },
                conflict_of_interest: DeclarationMatch {
                    detected: d.conflict_of_interest.detected,
                    snippet: d.conflict_of_interest.snippet,
                },
                ai_disclosure: DeclarationMatch {
                    detected: d.ai_disclosure.detected,
                    snippet: d.ai_disclosure.snippet,
                },
                data_availability: d
                    .data_availability
                    .map(|item| DeclarationMatch {
                        detected: item.detected,
                        snippet: item.snippet,
                    })
                    .or(Some(rust_data_avail)),
            }
        } else {
            detect_all_declarations(&py.raw_text)
        };

        let analysis = ManuscriptAnalysis {
            file_path: Some(canon_path.to_string()),
            file_name: if py.file_name.trim().is_empty() {
                file_name.to_string()
            } else {
                py.file_name
            },
            file_type: if py.file_type.trim().is_empty() {
                file_type.to_string()
            } else {
                py.file_type
            },
            file_hash: file_hash.to_string(),
            extraction_method: if py.extraction_method.trim().is_empty() {
                "python_sidecar".to_string()
            } else {
                py.extraction_method
            },
            requires_ocr: py.requires_ocr,
            title: py.title,
            abstract_text: py.abstract_text,
            keywords: py.keywords,
            sections,
            references,
            metrics: Some(metrics),
            declarations_detected: Some(declarations),
            warnings: py.warnings,
            ..Default::default()
        };

        (analysis, py.raw_text)
    }

    async fn analyze_file_rust_fallback(
        path: &Path,
        file_type: &str,
        file_hash: &str,
        file_size_bytes: u64,
    ) -> Result<(ManuscriptAnalysis, String), AppError> {
        let file_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("manuscript")
            .to_string();
        let file_path_str = path.to_string_lossy().to_string();

        match file_type {
            "pdf" => {
                let path_clone = path.to_path_buf();
                let pdf_meta = tokio::task::spawn_blocking(move || {
                    PdfProcessor::process_pdf_file(&path_clone)
                })
                .await
                .map_err(|e| AppError::Internal(format!("PDF worker failed: {}", e)))?;

                let mut warnings = Vec::new();
                if let Some(w) = pdf_meta.warning.clone() {
                    warnings.push(w);
                }

                if pdf_meta.is_encrypted {
                    return Ok((
                        ManuscriptAnalysis {
                            file_path: Some(file_path_str),
                            file_name,
                            file_type: "pdf".to_string(),
                            file_hash: file_hash.to_string(),
                            extraction_method: "lopdf_encrypted".to_string(),
                            requires_ocr: false,
                            metrics: Some(ManuscriptMetrics {
                                file_size_bytes: Some(file_size_bytes as i64),
                                ..Default::default()
                            }),
                            warnings,
                            ..Default::default()
                        },
                        String::new(),
                    ));
                }

                let raw_text = pdf_meta.full_text.clone().unwrap_or_default();
                let non_ws_chars = raw_text.chars().filter(|c| !c.is_whitespace()).count();
                let page_count = (pdf_meta.page_count > 0).then_some(pdf_meta.page_count as i64);

                if pdf_meta.is_scanned || (pdf_meta.page_count > 0 && non_ws_chars < 40) {
                    if warnings.is_empty() {
                        warnings.push(
                            "PDF contains pages with negligible extractable text; OCR is required."
                                .to_string(),
                        );
                    }
                    return Ok((
                        ManuscriptAnalysis {
                            file_path: Some(file_path_str),
                            file_name,
                            file_type: "pdf".to_string(),
                            file_hash: file_hash.to_string(),
                            extraction_method: "lopdf_fallback".to_string(),
                            requires_ocr: true,
                            title: clean_non_generic_title(pdf_meta.title.as_deref()),
                            metrics: Some(ManuscriptMetrics {
                                word_count: 0,
                                char_count: Some(0),
                                page_count,
                                file_size_bytes: Some(file_size_bytes as i64),
                                ..Default::default()
                            }),
                            warnings,
                            ..Default::default()
                        },
                        raw_text,
                    ));
                }

                let mut analysis = analyze_plain_text_structure(
                    &raw_text,
                    &file_path_str,
                    &file_name,
                    "pdf",
                    file_hash,
                    file_size_bytes,
                    "lopdf_fallback",
                    page_count,
                    None,
                    None,
                    warnings,
                );
                if analysis.title.is_none() {
                    analysis.title = clean_non_generic_title(pdf_meta.title.as_deref());
                }
                if analysis.abstract_text.is_none() {
                    analysis.abstract_text = pdf_meta.abstract_text;
                }
                Ok((analysis, raw_text))
            }
            "docx" => {
                let path_clone = path.to_path_buf();
                let docx_res = tokio::task::spawn_blocking(move || extract_docx_rust(&path_clone))
                    .await
                    .map_err(|e| AppError::Internal(format!("DOCX worker failed: {}", e)))??;

                let mut analysis = analyze_plain_text_structure(
                    &docx_res.raw_text,
                    &file_path_str,
                    &file_name,
                    "docx",
                    file_hash,
                    file_size_bytes,
                    "rust_docx_xml_fallback",
                    docx_res.page_count,
                    Some(docx_res.table_count),
                    Some(docx_res.image_count),
                    docx_res.warnings,
                );
                if analysis.title.is_none() {
                    analysis.title = clean_non_generic_title(docx_res.core_title.as_deref());
                }
                if analysis.keywords.is_empty() && !docx_res.core_keywords.is_empty() {
                    analysis.keywords = docx_res.core_keywords;
                }
                if let Some(ref mut metrics) = analysis.metrics {
                    metrics.page_width_in = docx_res.page_width_in;
                    metrics.page_height_in = docx_res.page_height_in;
                    metrics.margin_top_in = docx_res.margin_top_in;
                    metrics.margin_bottom_in = docx_res.margin_bottom_in;
                    metrics.margin_left_in = docx_res.margin_left_in;
                    metrics.margin_right_in = docx_res.margin_right_in;
                    metrics.primary_font = docx_res.primary_font;
                    metrics.font_size_pt = docx_res.font_size_pt;
                }
                Ok((analysis, docx_res.raw_text))
            }
            "doc" => {
                let path_clone = path.to_path_buf();
                let doc_res = tokio::task::spawn_blocking(move || {
                    crate::services::doc_extractor::extract_doc_from_path(&path_clone)
                })
                .await
                .map_err(|e| AppError::Internal(format!("DOC worker failed: {}", e)))??;

                let method = format!("rust_{}", doc_res.detected_subformat);
                let mut analysis = analyze_plain_text_structure(
                    &doc_res.raw_text,
                    &file_path_str,
                    &file_name,
                    "doc",
                    file_hash,
                    file_size_bytes,
                    &method,
                    doc_res.page_count,
                    None,
                    None,
                    doc_res.warnings,
                );
                if analysis.title.is_none() {
                    analysis.title = clean_non_generic_title(doc_res.title.as_deref());
                }
                if analysis.keywords.is_empty() && !doc_res.keywords.is_empty() {
                    analysis.keywords = doc_res.keywords;
                }
                Ok((analysis, doc_res.raw_text))
            }
            "txt" | "md" | "tex" | "rtf" => {
                let raw_bytes = tokio::fs::read(path).await.map_err(|e| {
                    AppError::Validation(format!("Failed to read manuscript text: {}", e))
                })?;
                let raw_text = if file_type == "rtf" {
                    crate::services::doc_extractor::strip_rtf_to_text(&String::from_utf8_lossy(
                        &raw_bytes,
                    ))
                } else {
                    String::from_utf8_lossy(&raw_bytes).to_string()
                };
                let method = match file_type {
                    "rtf" => "rust_rtf_strip",
                    "tex" => "rust_latex_text",
                    _ => "rust_plain_text",
                };
                let analysis = analyze_plain_text_structure(
                    &raw_text,
                    &file_path_str,
                    &file_name,
                    file_type,
                    file_hash,
                    file_size_bytes,
                    method,
                    None,
                    None,
                    None,
                    Vec::new(),
                );
                Ok((analysis, raw_text))
            }
            other => Err(AppError::Validation(format!(
                "Unsupported manuscript file type: {}",
                other
            ))),
        }
    }

    fn analyze_from_library_metadata(
        paper: &crate::domain::paper::Paper,
        chunks: &[crate::domain::ai::AiPaperChunk],
        project_id: Option<String>,
    ) -> (ManuscriptAnalysis, String) {
        let mut combined = String::new();
        combined.push_str(&paper.title);
        combined.push_str("\n\n");
        if let Some(ref abs) = paper.abstract_text {
            combined.push_str("Abstract\n");
            combined.push_str(abs);
            combined.push_str("\n\n");
        }
        for c in chunks {
            if let Some(ref h) = c.section_heading {
                combined.push_str(h);
                combined.push('\n');
            }
            combined.push_str(&c.content_text);
            combined.push_str("\n\n");
        }

        let mut hasher = Sha256::new();
        hasher.update(combined.as_bytes());
        let fallback_hash = paper
            .content_hash
            .clone()
            .unwrap_or_else(|| format!("{:x}", hasher.finalize()));

        let max_page = chunks
            .iter()
            .map(|c| c.page_number)
            .max()
            .filter(|&p| p > 0);
        let warnings = vec![
            "No local manuscript file attached to this library paper; analyzed from stored metadata and indexed text chunks."
                .to_string(),
        ];

        let mut analysis = analyze_plain_text_structure(
            &combined,
            "",
            &format!("{}.txt", paper.id),
            "library_record",
            &fallback_hash,
            0,
            "library_metadata_chunks",
            max_page,
            None,
            None,
            warnings,
        );
        analysis.file_path = None;
        analysis.paper_id = Some(paper.id.clone());
        analysis.project_id = project_id;
        analysis.title = Some(paper.title.clone());
        if analysis.abstract_text.is_none() {
            analysis.abstract_text = paper.abstract_text.clone();
        }
        (analysis, combined)
    }

    async fn enrich_with_ai(
        db: &Database,
        ai_service: &AiProviderService,
        analysis: &mut ManuscriptAnalysis,
        raw_text: &str,
    ) {
        let excerpt = build_bounded_excerpt(analysis, raw_text, MAX_EXCERPT_CHARS);
        let paper_title = analysis
            .title
            .clone()
            .unwrap_or_else(|| analysis.file_name.clone());

        // CRITICAL PRIVACY CONTRACT: Always attach manuscript content as non-empty AiRagContext
        // passages so AiProviderService::generate computes `contains_paper_data = true` and
        // enforces local_only_mode + cloud_paper_sharing_enabled on both primary & fallback providers.
        let rag_ctx = AiRagContext {
            query: "Synthesize manuscript research metadata strictly from extracted text".into(),
            scope: "paper".into(),
            paper_id: analysis.paper_id.clone(),
            passages: vec![AiChunkCitation {
                chunk_id: "manuscript_excerpt_1".into(),
                paper_id: analysis
                    .paper_id
                    .clone()
                    .unwrap_or_else(|| "uploaded_manuscript".into()),
                paper_title: paper_title.clone(),
                page_number: 1,
                section_heading: Some("Manuscript Excerpt".into()),
                snippet: excerpt,
                score: 1.0,
            }],
            warnings: Vec::new(),
            is_grounded: true,
        };

        let prompt = format!(
            "Analyze the provided manuscript excerpt for \"{}\" and return ONLY valid JSON matching this exact schema:\n\
             {{\n\
               \"research_domain\": \"string or null\",\n\
               \"subdomains\": [\"string\"],\n\
               \"objectives\": [\"string\"],\n\
               \"methodology_summary\": \"string or null\",\n\
               \"contributions\": [\"string\"],\n\
               \"findings_summary\": \"string or null\"\n\
             }}\n\
             Rules:\n\
             - Base EVERY field strictly on the extracted manuscript passages.\n\
             - Do NOT invent datasets, metrics, results, or claims absent from the text.\n\
             - Use null or [] if a field is not supported by the text.\n\
             - Return raw JSON only.",
            paper_title
        );

        let req = GenerateRequestInput {
            prompt,
            system_instruction: Some(
                "You are a factual academic manuscript classifier. Output strictly valid JSON grounded solely in the provided manuscript passages."
                    .to_string(),
            ),
            paper_id: analysis.paper_id.clone(),
            task_type: Some("deep_analysis".to_string()),
            audience_level: Some("researcher".to_string()),
            reading_mode: None,
            rag_scope: Some("paper".to_string()),
            provider_override: None,
            model_override: None,
            ui_context: None,
        };

        match ai_service.generate(db, &req, Some(&rag_ctx)).await {
            Ok(resp) => match parsers::parse_json_typed::<AiManuscriptSynthesis>(&resp.text) {
                Ok(synth) => {
                    analysis.research_domain = synth
                        .research_domain
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    analysis.subdomains = clean_string_list(synth.subdomains);
                    analysis.objectives = clean_string_list(synth.objectives);
                    analysis.methodology_summary = synth
                        .methodology_summary
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    analysis.contributions = clean_string_list(synth.contributions);
                    analysis.findings_summary = synth
                        .findings_summary
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    analysis.ai_provider_used =
                        Some(format!("{}:{}", resp.provider_id, resp.model_id));
                }
                Err(e) => {
                    analysis.warnings.push(format!(
                        "AI enrichment produced non-JSON output ({}); persisted deterministic structural analysis.",
                        e
                    ));
                }
            },
            Err(err) => {
                analysis.warnings.push(format!(
                    "AI enrichment skipped ({}); persisted deterministic structural analysis.",
                    err
                ));
            }
        }
    }
}

fn clean_string_list(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let t = item.trim();
        if !t.is_empty() && seen.insert(t.to_ascii_lowercase()) {
            out.push(t.to_string());
        }
    }
    out
}

fn build_bounded_excerpt(
    analysis: &ManuscriptAnalysis,
    raw_text: &str,
    max_chars: usize,
) -> String {
    let mut out = String::new();
    if let Some(ref t) = analysis.title {
        out.push_str(&format!("Title: {}\n", t));
    }
    if let Some(ref abs) = analysis.abstract_text {
        out.push_str(&format!("Abstract: {}\n", abs));
    }
    if !analysis.keywords.is_empty() {
        out.push_str(&format!("Keywords: {}\n", analysis.keywords.join(", ")));
    }
    if !analysis.sections.is_empty() {
        let headings: Vec<&str> = analysis
            .sections
            .iter()
            .map(|s| s.heading.as_str())
            .collect();
        out.push_str(&format!("Sections: {}\n", headings.join(" | ")));
    }
    out.push('\n');

    let remaining = max_chars.saturating_sub(out.chars().count());
    if remaining > 0 {
        let body: String = raw_text.chars().take(remaining).collect();
        out.push_str(&body);
    }
    out
}

fn clean_non_generic_title(candidate: Option<&str>) -> Option<String> {
    let raw = candidate?.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = raw.to_ascii_lowercase();
    if raw.len() < 4 || raw.len() > 300 {
        return None;
    }
    if matches!(
        lower.as_str(),
        "untitled"
            | "document"
            | "document1"
            | "abstract"
            | "introduction"
            | "manuscript"
            | "paper"
            | "draft"
    ) || lower.starts_with("microsoft word")
        || lower.ends_with(".pdf")
        || lower.ends_with(".docx")
    {
        return None;
    }
    Some(raw)
}

#[derive(Debug, Default)]
struct RustDocxExtraction {
    raw_text: String,
    page_count: Option<i64>,
    core_title: Option<String>,
    core_keywords: Vec<String>,
    table_count: i64,
    image_count: i64,
    page_width_in: Option<f64>,
    page_height_in: Option<f64>,
    margin_top_in: Option<f64>,
    margin_bottom_in: Option<f64>,
    margin_left_in: Option<f64>,
    margin_right_in: Option<f64>,
    primary_font: Option<String>,
    font_size_pt: Option<f64>,
    warnings: Vec<String>,
}

fn extract_docx_rust(path: &Path) -> Result<RustDocxExtraction, AppError> {
    let file = File::open(path)
        .map_err(|e| AppError::Validation(format!("Cannot open DOCX file: {}", e)))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| AppError::Validation(format!("Invalid DOCX archive: {}", e)))?;

    let mut result = RustDocxExtraction::default();

    // 1. docProps/app.xml -> real page count (never estimate if absent)
    if let Ok(mut app_xml) = archive.by_name("docProps/app.xml") {
        let mut buf = String::new();
        if app_xml.read_to_string(&mut buf).is_ok() {
            if let Some(pages) =
                extract_xml_tag_text(&buf, "Pages").and_then(|s| s.parse::<i64>().ok())
            {
                if pages > 0 {
                    result.page_count = Some(pages);
                }
            }
        }
    }
    if result.page_count.is_none() {
        result.warnings.push(
            "DOCX page count is absent in docProps/app.xml; page_count left as null rather than estimated."
                .to_string(),
        );
    }

    // 2. docProps/core.xml -> title & keywords
    if let Ok(mut core_xml) = archive.by_name("docProps/core.xml") {
        let mut buf = String::new();
        if core_xml.read_to_string(&mut buf).is_ok() {
            result.core_title =
                clean_non_generic_title(extract_xml_tag_text(&buf, "title").as_deref());
            if let Some(kw) = extract_xml_tag_text(&buf, "keywords") {
                result.core_keywords = split_keywords(&kw);
            }
        }
    }

    // 3. word/styles.xml -> default font & size
    if let Ok(mut styles_xml) = archive.by_name("word/styles.xml") {
        let mut buf = String::new();
        if styles_xml.read_to_string(&mut buf).is_ok() {
            let (font, pt) = extract_docx_styles_defaults(&buf);
            result.primary_font = font;
            result.font_size_pt = pt;
        }
    }

    // 4. word/document.xml -> paragraphs, headings, tables, images, page layout
    let doc_xml = {
        let mut doc_entry = archive.by_name("word/document.xml").map_err(|_| {
            AppError::Validation("Invalid DOCX archive: missing word/document.xml.".into())
        })?;
        let mut buf = String::new();
        doc_entry.read_to_string(&mut buf).map_err(|e| {
            AppError::Validation(format!("Failed reading word/document.xml: {}", e))
        })?;
        buf
    };

    let mut reader = Reader::from_str(&doc_xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();

    let mut in_paragraph = false;
    let mut in_text = false;
    let mut cur_para = String::new();
    let mut cur_style: Option<String> = None;
    let mut paragraphs: Vec<String> = Vec::new();
    let mut font_fallback: Option<String> = None;
    let mut size_fallback: Option<f64> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                let lname = e.local_name();
                let local = local_name_str(lname.as_ref());
                match local {
                    "p" => {
                        in_paragraph = true;
                        cur_para.clear();
                        cur_style = None;
                    }
                    "pStyle" if in_paragraph => {
                        cur_style = attr_val(e, "val");
                    }
                    "t" | "instrText" if in_paragraph => {
                        in_text = true;
                    }
                    "tab" if in_paragraph => cur_para.push(' '),
                    "br" if in_paragraph => cur_para.push('\n'),
                    "tbl" => result.table_count += 1,
                    "drawing" | "pict" => result.image_count += 1,
                    "pgSz" => {
                        if let Some(w) = attr_val(e, "w").and_then(|s| s.parse::<f64>().ok()) {
                            result.page_width_in = Some((w / 1440.0 * 100.0).round() / 100.0);
                        }
                        if let Some(h) = attr_val(e, "h").and_then(|s| s.parse::<f64>().ok()) {
                            result.page_height_in = Some((h / 1440.0 * 100.0).round() / 100.0);
                        }
                    }
                    "pgMar" => {
                        if let Some(v) = attr_val(e, "top").and_then(|s| s.parse::<f64>().ok()) {
                            result.margin_top_in = Some((v / 1440.0 * 100.0).round() / 100.0);
                        }
                        if let Some(v) = attr_val(e, "bottom").and_then(|s| s.parse::<f64>().ok()) {
                            result.margin_bottom_in = Some((v / 1440.0 * 100.0).round() / 100.0);
                        }
                        if let Some(v) = attr_val(e, "left").and_then(|s| s.parse::<f64>().ok()) {
                            result.margin_left_in = Some((v / 1440.0 * 100.0).round() / 100.0);
                        }
                        if let Some(v) = attr_val(e, "right").and_then(|s| s.parse::<f64>().ok()) {
                            result.margin_right_in = Some((v / 1440.0 * 100.0).round() / 100.0);
                        }
                    }
                    "rFonts" if font_fallback.is_none() => {
                        font_fallback = attr_val(e, "ascii").or_else(|| attr_val(e, "hAnsi"));
                    }
                    "sz" if size_fallback.is_none() => {
                        if let Some(v) = attr_val(e, "val").and_then(|s| s.parse::<f64>().ok()) {
                            size_fallback = Some((v / 2.0 * 10.0).round() / 10.0);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Text(ref e)) if in_paragraph && in_text => {
                if let Ok(txt) = e.unescape() {
                    cur_para.push_str(&txt);
                }
            }
            Ok(Event::End(ref e)) => {
                let lname = e.local_name();
                let local = local_name_str(lname.as_ref());
                match local {
                    "t" | "instrText" => in_text = false,
                    "p" => {
                        let trimmed = cur_para.trim();
                        if !trimmed.is_empty() {
                            if let Some(ref st) = cur_style {
                                let sl = st.to_ascii_lowercase();
                                if let Some(lvl_str) = sl.strip_prefix("heading") {
                                    let lvl =
                                        lvl_str.trim().parse::<usize>().unwrap_or(1).clamp(1, 6);
                                    paragraphs.push(format!("{} {}", "#".repeat(lvl), trimmed));
                                } else {
                                    paragraphs.push(trimmed.to_string());
                                }
                            } else {
                                paragraphs.push(trimmed.to_string());
                            }
                        }
                        in_paragraph = false;
                        in_text = false;
                        cur_para.clear();
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    if result.primary_font.is_none() {
        result.primary_font = font_fallback;
    }
    if result.font_size_pt.is_none() {
        result.font_size_pt = size_fallback;
    }
    result.raw_text = paragraphs.join("\n\n");
    Ok(result)
}

fn local_name_str(raw: &[u8]) -> &str {
    std::str::from_utf8(raw).unwrap_or("")
}

fn attr_val(e: &quick_xml::events::BytesStart<'_>, target_local: &str) -> Option<String> {
    for attr in e.attributes().flatten() {
        let aname = attr.key.local_name();
        let local = local_name_str(aname.as_ref());
        if local == target_local {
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

fn extract_xml_tag_text(xml: &str, tag_local: &str) -> Option<String> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut inside = false;
    let mut out = String::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                if local_name_str(e.local_name().as_ref()) == tag_local {
                    inside = true;
                }
            }
            Ok(Event::Text(ref e)) if inside => {
                if let Ok(t) = e.unescape() {
                    out.push_str(&t);
                }
            }
            Ok(Event::End(ref e)) => {
                if local_name_str(e.local_name().as_ref()) == tag_local {
                    let trimmed = out.trim();
                    return (!trimmed.is_empty()).then(|| trimmed.to_string());
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    None
}

fn extract_docx_styles_defaults(xml: &str) -> (Option<String>, Option<f64>) {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut font: Option<String> = None;
    let mut size_pt: Option<f64> = None;
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                let lname = e.local_name();
                let local = local_name_str(lname.as_ref());
                if local == "rFonts" && font.is_none() {
                    font = attr_val(e, "ascii").or_else(|| attr_val(e, "hAnsi"));
                } else if local == "sz" && size_pt.is_none() {
                    if let Some(v) = attr_val(e, "val").and_then(|s| s.parse::<f64>().ok()) {
                        size_pt = Some((v / 2.0 * 10.0).round() / 10.0);
                    }
                }
                if font.is_some() && size_pt.is_some() {
                    break;
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    (font, size_pt)
}

fn split_keywords(raw: &str) -> Vec<String> {
    raw.split([',', ';', '|'])
        .map(|s| s.trim().trim_matches('.').to_string())
        .filter(|s| s.len() >= 2 && s.len() <= 80)
        .collect()
}

#[allow(clippy::too_many_arguments)]
fn analyze_plain_text_structure(
    raw_text: &str,
    file_path: &str,
    file_name: &str,
    file_type: &str,
    file_hash: &str,
    file_size_bytes: u64,
    extraction_method: &str,
    page_count: Option<i64>,
    structural_tables: Option<i64>,
    structural_images: Option<i64>,
    warnings: Vec<String>,
) -> ManuscriptAnalysis {
    let md_re = Regex::new(r"^(#{1,6})\s+(.+?)\s*#*$").unwrap();
    let num_head_re =
        Regex::new(r"^(\d+(?:\.\d+){0,3})\.?\s+([A-Z][A-Za-z0-9\s,&:/()'\-]{1,90})$").unwrap();
    let fig_cap_re =
        Regex::new(r"(?i)^(?:figure|fig\.?)\s+(\d+|[IVX]+)(?:\s*[:.\-\u2014]|\s+[A-Z])").unwrap();
    let tbl_cap_re =
        Regex::new(r"(?i)^(?:table|tab\.?)\s+(\d+|[IVX]+)(?:\s*[:.\-\u2014]|\s+[A-Z])").unwrap();

    const STANDARD_HEADINGS: &[&str] = &[
        "abstract",
        "introduction",
        "background",
        "related work",
        "literature review",
        "methodology",
        "methods",
        "materials and methods",
        "proposed method",
        "experimental setup",
        "experiments",
        "results",
        "evaluation",
        "discussion",
        "limitations",
        "broader impact",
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
        "appendix",
    ];

    let mut title: Option<String> = None;
    let mut abstract_lines: Vec<String> = Vec::new();
    let mut keywords: Vec<String> = Vec::new();
    let mut sections: Vec<ManuscriptSection> = Vec::new();
    let mut cur_heading: Option<(String, i32, Vec<String>)> = None;
    let mut in_abstract = false;
    let mut in_references = false;
    let mut reference_lines: Vec<String> = Vec::new();
    let mut fig_captions = HashSet::new();
    let mut tbl_captions = HashSet::new();

    for line in raw_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        if let Some(caps) = fig_cap_re.captures(trimmed) {
            if let Some(num) = caps.get(1) {
                fig_captions.insert(num.as_str().to_ascii_lowercase());
            }
        }
        if let Some(caps) = tbl_cap_re.captures(trimmed) {
            if let Some(num) = caps.get(1) {
                tbl_captions.insert(num.as_str().to_ascii_lowercase());
            }
        }

        // Inline keywords
        let lower = trimmed.to_ascii_lowercase();
        if keywords.is_empty()
            && (lower.starts_with("keywords:")
                || lower.starts_with("key words:")
                || lower.starts_with("index terms:"))
        {
            if let Some((_, rest)) = trimmed.split_once(':') {
                keywords = split_keywords(rest);
                in_abstract = false;
                continue;
            }
        }

        // Heading detection
        let mut detected_heading: Option<(String, i32)> = None;
        if let Some(caps) = md_re.captures(trimmed) {
            let level = caps.get(1).map(|m| m.as_str().len() as i32).unwrap_or(1);
            let h_text = caps.get(2).map(|m| m.as_str().trim()).unwrap_or("");
            if title.is_none() && level == 1 && sections.is_empty() && cur_heading.is_none() {
                if let Some(valid) = clean_non_generic_title(Some(h_text)) {
                    title = Some(valid);
                    continue;
                }
            }
            if !h_text.is_empty() {
                detected_heading = Some((h_text.to_string(), level));
            }
        } else if let Some(caps) = num_head_re.captures(trimmed) {
            if !trimmed.ends_with('.') {
                let num = caps.get(1).map(|m| m.as_str()).unwrap_or("1");
                let level = (num.matches('.').count() + 1) as i32;
                detected_heading = Some((trimmed.trim_end_matches(':').to_string(), level));
            }
        } else {
            let stripped = trimmed
                .trim_end_matches(&[':', '.'][..])
                .to_ascii_lowercase();
            if STANDARD_HEADINGS.contains(&stripped.as_str()) {
                detected_heading = Some((trimmed.trim_end_matches(':').to_string(), 1));
            }
        }

        if let Some((heading, level)) = detected_heading {
            if let Some((prev_h, prev_l, prev_words)) = cur_heading.take() {
                let wc = prev_words.join(" ").split_whitespace().count() as i64;
                sections.push(ManuscriptSection {
                    heading: prev_h,
                    level: Some(prev_l),
                    word_count: wc,
                    page_start: None,
                    summary: None,
                });
            }
            let h_low = heading.to_ascii_lowercase();
            in_abstract = h_low == "abstract";
            in_references = h_low == "references" || h_low == "bibliography";
            cur_heading = Some((heading, level, Vec::new()));
            continue;
        }

        if title.is_none() && sections.is_empty() && cur_heading.is_none() && !in_abstract {
            if let Some(valid) = clean_non_generic_title(Some(trimmed)) {
                title = Some(valid);
                continue;
            }
        }

        if in_abstract {
            abstract_lines.push(trimmed.to_string());
        } else if in_references {
            reference_lines.push(trimmed.to_string());
        }

        if let Some((_, _, ref mut body_lines)) = cur_heading {
            body_lines.push(trimmed.to_string());
        }
    }

    if let Some((prev_h, prev_l, prev_words)) = cur_heading.take() {
        let wc = prev_words.join(" ").split_whitespace().count() as i64;
        sections.push(ManuscriptSection {
            heading: prev_h,
            level: Some(prev_l),
            word_count: wc,
            page_start: None,
            summary: None,
        });
    }

    // Inline "Abstract: ..." support if not matched as a separate heading
    if abstract_lines.is_empty() {
        if let Ok(abs_re) = Regex::new(r"(?im)^abstract\s*[:.\-\u2014]\s*(.+)$") {
            if let Some(caps) = abs_re.captures(raw_text) {
                if let Some(m) = caps.get(1) {
                    abstract_lines.push(m.as_str().trim().to_string());
                }
            }
        }
    }

    let abstract_text = if abstract_lines.is_empty() {
        None
    } else {
        Some(abstract_lines.join(" "))
    };
    let abstract_word_count = abstract_text
        .as_deref()
        .map(|a| a.split_whitespace().count() as i64);

    let references = parse_references(&reference_lines);
    let ref_count = if references.is_empty() {
        None
    } else {
        Some(references.len() as i64)
    };

    let detected_citation_style = detect_citation_style(raw_text);
    let word_count = raw_text.split_whitespace().count() as i64;
    let char_count = Some(raw_text.chars().count() as i64);
    let figure_count = Some((fig_captions.len() as i64).max(structural_images.unwrap_or(0)));
    let table_count = Some((tbl_captions.len() as i64).max(structural_tables.unwrap_or(0)));
    let section_count = (!sections.is_empty()).then_some(sections.len() as i64);

    let declarations = detect_all_declarations(raw_text);

    ManuscriptAnalysis {
        file_path: (!file_path.is_empty()).then(|| file_path.to_string()),
        file_name: file_name.to_string(),
        file_type: file_type.to_string(),
        file_hash: file_hash.to_string(),
        extraction_method: extraction_method.to_string(),
        requires_ocr: false,
        title,
        abstract_text,
        keywords,
        sections,
        references: references.into_iter().take(MAX_STORED_REFS).collect(),
        metrics: Some(ManuscriptMetrics {
            word_count,
            char_count,
            abstract_word_count,
            section_count,
            page_count,
            figure_count,
            table_count,
            reference_count: ref_count,
            file_size_bytes: Some(file_size_bytes as i64),
            detected_citation_style,
            ..Default::default()
        }),
        declarations_detected: Some(declarations),
        warnings,
        ..Default::default()
    }
}

fn parse_references(lines: &[String]) -> Vec<ManuscriptReference> {
    let numbered_re = Regex::new(r"^(?:\[(\d+)\]|(\d+)\.)\s+(.+)$").unwrap();
    let mut entries: Vec<String> = Vec::new();
    for line in lines {
        if numbered_re.is_match(line) || entries.is_empty() {
            entries.push(line.clone());
        } else if let Some(last) = entries.last_mut() {
            last.push(' ');
            last.push_str(line);
        }
    }

    entries
        .into_iter()
        .enumerate()
        .map(|(i, raw)| ManuscriptReference {
            index: Some((i + 1) as i64),
            doi: extract_doi_from_text(&raw),
            year: extract_year_from_text(&raw),
            raw_text: raw,
        })
        .collect()
}

fn extract_doi_from_text(text: &str) -> Option<String> {
    let re = Regex::new(r"10\.\d{4,9}/[-._;()/:A-Za-z0-9]+").ok()?;
    re.find(text).map(|m| {
        m.as_str()
            .trim_end_matches(&['.', ',', ';'][..])
            .to_string()
    })
}

fn extract_year_from_text(text: &str) -> Option<i32> {
    let re = Regex::new(r"\b(19\d{2}|20\d{2})\b").ok()?;
    re.find(text).and_then(|m| m.as_str().parse::<i32>().ok())
}

fn detect_citation_style(text: &str) -> Option<String> {
    let numeric_re = Regex::new(r"\[\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\]").ok()?;
    let author_year_re =
        Regex::new(r"\([A-Z][A-Za-z'\-]+(?:\s+et\s+al\.?)?,?\s*(?:19|20)\d{2}[a-z]?\)").ok()?;

    let num_hits = numeric_re.find_iter(text).count();
    let ay_hits = author_year_re.find_iter(text).count();

    if num_hits == 0 && ay_hits == 0 {
        Some("unknown".to_string())
    } else if num_hits >= ay_hits {
        Some("numeric_bracket".to_string())
    } else {
        Some("author_year".to_string())
    }
}

fn detect_all_declarations(text: &str) -> ManuscriptDeclarations {
    ManuscriptDeclarations {
        ethics: match_declaration(
            text,
            r"(?im)(?:ethics\s+(?:statement|approval|committee)|institutional\s+review\s+board|\bIRB\b|informed\s+consent|declaration\s+of\s+helsinki)",
        ),
        funding: match_declaration(
            text,
            r"(?im)(?:this\s+(?:work|research|study)\s+was\s+(?:supported|funded)|funded\s+by|no\s+(?:external\s+)?funding|\bgrant\s+(?:no\.?|number|id)\b)",
        ),
        conflict_of_interest: match_declaration(
            text,
            r"(?im)(?:conflicts?[-\s]+of[-\s]+interest|competing[-\s]+interests?|nothing\s+to\s+disclose|declare(?:s)?\s+no\s+(?:competing|conflict))",
        ),
        ai_disclosure: match_declaration(
            text,
            r"(?im)(?:ai\s+disclosure|generative\s+ai\s+disclosure|use\s+of\s+(?:generative\s+)?ai|authors?\s+(?:confirm|did\s+not\s+use|used)\s+(?:generative\s+)?ai)",
        ),
        data_availability: Some(detect_data_availability(text)),
    }
}

fn detect_data_availability(text: &str) -> DeclarationMatch {
    match_declaration(
        text,
        r"(?im)(?:data\s+availability|code\s+availability|available\s+(?:upon\s+reasonable\s+request|at\s+https?://)|(?:zenodo|figshare|dryad|osf\.io))",
    )
}

fn match_declaration(text: &str, pattern: &str) -> DeclarationMatch {
    let Ok(re) = Regex::new(pattern) else {
        return DeclarationMatch::default();
    };
    if let Some(m) = re.find(text) {
        let start = floor_char_boundary(text, m.start().saturating_sub(60));
        let end = ceil_char_boundary(text, (m.end() + 140).min(text.len()));
        let snippet = text[start..end]
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        DeclarationMatch {
            detected: true,
            snippet: Some(snippet),
        }
    } else {
        DeclarationMatch::default()
    }
}

fn floor_char_boundary(s: &str, mut idx: usize) -> usize {
    if idx >= s.len() {
        return s.len();
    }
    while idx > 0 && !s.is_char_boundary(idx) {
        idx -= 1;
    }
    idx
}

fn ceil_char_boundary(s: &str, mut idx: usize) -> usize {
    if idx >= s.len() {
        return s.len();
    }
    while idx < s.len() && !s.is_char_boundary(idx) {
        idx += 1;
    }
    idx
}
