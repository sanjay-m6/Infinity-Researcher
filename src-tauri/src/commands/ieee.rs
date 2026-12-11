use std::io::Read;
use tauri::State;

use crate::domain::ieee::{ImportPdfResult, LocalOaPdfImportInput};
use crate::domain::note::NoteSaveInput;
use crate::domain::paper::{
    compute_clean_title_key, normalize_doi, Author, Paper, EVIDENCE_USER_CONFIRMATION,
    OA_STATUS_USER_CONFIRMED, RETRIEVAL_LOCAL_IMPORT,
};
use crate::errors::CommandError;
use crate::repositories::paper_repo::PaperRepository;
use crate::repositories::pdf_workspace_repo::PdfWorkspaceRepository;
use crate::services::{FileIntegrityService, NoteService, PdfProcessor};
use crate::state::AppState;

#[derive(serde::Serialize, Default)]
pub struct IeeeReadingDetails {
    abstract_text: Option<String>,
    pdf_url: Option<String>,
}

fn reading_details(work: &serde_json::Value, doi: &str) -> IeeeReadingDetails {
    use crate::academic_sources::providers::openalex::reconstruct_abstract;
    use crate::scrapers::url_guard::UrlGuard;

    let work_doi = work["doi"]
        .as_str()
        .unwrap_or("")
        .trim_start_matches("https://doi.org/");
    if !work_doi.eq_ignore_ascii_case(doi) {
        return IeeeReadingDetails::default();
    }
    let abstract_text = serde_json::from_value(work["abstract_inverted_index"].clone())
        .ok()
        .and_then(|index| reconstruct_abstract(&index));
    let pdf_url = std::iter::once(&work["best_oa_location"])
        .chain(work["locations"].as_array().into_iter().flatten())
        .filter(|location| location["is_oa"].as_bool() == Some(true))
        .filter_map(|location| location["pdf_url"].as_str())
        .filter_map(|raw| UrlGuard::validate_url(raw).ok())
        .find(|url| url.scheme() == "https")
        .map(|url| url.to_string());
    IeeeReadingDetails {
        abstract_text,
        pdf_url,
    }
}

#[tauri::command]
pub async fn get_ieee_reading_details(
    state: State<'_, AppState>,
    doi: String,
) -> Result<IeeeReadingDetails, CommandError> {
    use crate::scrapers::engine::CrawlEngine;
    let doi = doi.trim().to_lowercase();
    if !doi.starts_with("10.1109/")
        || doi.len() <= 8
        || doi.len() > 512
        || doi.contains(char::is_whitespace)
    {
        return Err(CommandError::new(
            "INVALID_DOI",
            "Expected an IEEE DOI beginning with 10.1109/.",
            false,
        ));
    }
    let response = state
        .http_client
        .get("https://api.openalex.org/works")
        .query(&[
            ("filter", format!("doi:{doi}")),
            (
                "select",
                "doi,abstract_inverted_index,best_oa_location,locations".into(),
            ),
        ])
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await
        .and_then(|response| response.error_for_status())
        .map_err(|error| CommandError::new("IEEE_METADATA", error.to_string(), true))?;
    let body = CrawlEngine::read_response_body_bounded(response)
        .await
        .map_err(|error| CommandError::new("IEEE_METADATA", error, true))?;
    let data: serde_json::Value = serde_json::from_str(&body)
        .map_err(|error| CommandError::new("IEEE_METADATA", error.to_string(), true))?;
    Ok(reading_details(&data["results"][0], &doi))
}

/// Mode C: General manual local PDF import with user Open Access confirmation.
#[tauri::command]
pub async fn import_local_oa_pdf(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    input: LocalOaPdfImportInput,
) -> Result<ImportPdfResult, CommandError> {
    if !input.user_confirmed_oa {
        return Err(CommandError::new(
            "OA_CONFIRMATION_REQUIRED",
            "Open Access confirmation is required to import this paper into your Open Access workspace.",
            false,
        ));
    }

    let raw_path = std::path::PathBuf::from(input.file_path.trim());
    if !raw_path.exists() {
        return Err(CommandError::new(
            "FILE_NOT_FOUND",
            format!(
                "The specified PDF file was not found: {}",
                raw_path.display()
            ),
            false,
        ));
    }
    if !raw_path.is_file() {
        return Err(CommandError::new(
            "INVALID_PATH",
            format!("The specified path is not a file: {}", raw_path.display()),
            false,
        ));
    }

    let (file_size, hash_opt, inspect_res) = FileIntegrityService::inspect_file(&raw_path);
    if let Err(err) = inspect_res {
        return Err(CommandError::new("FILE_INSPECTION_FAILED", err, false));
    }
    let content_hash = hash_opt
        .ok_or_else(|| CommandError::new("HASH_ERROR", "Failed to compute SHA-256 hash", false))?;

    // Verify %PDF- signature
    let mut f = std::fs::File::open(&raw_path)
        .map_err(|e| CommandError::new("IO_ERROR", format!("Cannot open file: {}", e), false))?;
    let mut header = [0u8; 1024];
    let n = f.read(&mut header).map_err(|e| {
        CommandError::new("IO_ERROR", format!("Cannot read file header: {}", e), false)
    })?;
    let header_str = String::from_utf8_lossy(&header[..n]);
    if !header_str.contains("%PDF-") {
        return Err(CommandError::new(
            "INVALID_PDF_SIGNATURE",
            "The selected file does not contain a valid %PDF- header signature.",
            false,
        ));
    }

    let db = state.db()?;

    // Check duplicate
    {
        let conn = db
            .lock()
            .map_err(|e| CommandError::new("DB_LOCK", e.to_string(), true))?;

        if let Some(existing) = PaperRepository::get_by_content_hash(&conn, &content_hash)
            .map_err(|e| CommandError::new("DB_ERROR", e.to_string(), true))?
        {
            return Ok(ImportPdfResult {
                paper: existing.clone(),
                is_duplicate: true,
                duplicate_paper_id: Some(existing.id),
                file_size_bytes: file_size,
                content_hash,
                storage_path: existing.local_pdf_path.unwrap_or_default(),
            });
        }
    }

    // Storage (or link in-place if copy_to_library is false)
    let should_copy = input.copy_to_library.unwrap_or(true);
    let paper_id = uuid::Uuid::new_v4().to_string();

    let target_filename = if should_copy {
        format!("{}.pdf", paper_id)
    } else {
        raw_path
            .file_name()
            .and_then(|f| f.to_str())
            .unwrap_or("document.pdf")
            .to_string()
    };

    let dest_path = if should_copy {
        let config = state.config.read().await;
        let storage_dir = config.default_library_dir.clone();
        drop(config);

        std::fs::create_dir_all(&storage_dir).map_err(|e| {
            CommandError::new(
                "STORAGE_ERROR",
                format!("Cannot create storage dir: {}", e),
                true,
            )
        })?;

        let dest = storage_dir.join(&target_filename);

        std::fs::copy(&raw_path, &dest).map_err(|e| {
            CommandError::new(
                "STORAGE_ERROR",
                format!("Failed to copy PDF file: {}", e),
                true,
            )
        })?;
        dest
    } else {
        raw_path.clone()
    };

    let pdf_meta = PdfProcessor::process_pdf_file_with_ocr(
        Some(db),
        Some(&state.ocr_service),
        Some(&state.ai_provider_service),
        Some(&app),
        &dest_path,
        None,
        false,
    )
    .await;
    let page_count = if pdf_meta.page_count > 0 {
        Some(pdf_meta.page_count)
    } else {
        None
    };

    let title = if input.title.trim().is_empty() {
        pdf_meta.title.unwrap_or_else(|| {
            raw_path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string()
        })
    } else {
        input.title.trim().to_string()
    };

    let clean_title = compute_clean_title_key(&title);
    let normalized_doi = input.canonical_doi.as_deref().and_then(normalize_doi);
    let now = chrono::Utc::now().to_rfc3339();

    let authors: Vec<Author> = if input.authors.is_empty() {
        if !pdf_meta.authors.is_empty() {
            pdf_meta
                .authors
                .into_iter()
                .enumerate()
                .map(|(idx, name)| Author {
                    id: uuid::Uuid::new_v4().to_string(),
                    full_name: name.trim().to_string(),
                    family_name: None,
                    given_name: None,
                    orcid: None,
                    affiliation: None,
                    author_order: idx as i32,
                    created_at: now.clone(),
                })
                .collect()
        } else if let Some(a_name) = pdf_meta.author {
            vec![Author {
                id: uuid::Uuid::new_v4().to_string(),
                full_name: a_name.trim().to_string(),
                family_name: None,
                given_name: None,
                orcid: None,
                affiliation: None,
                author_order: 0,
                created_at: now.clone(),
            }]
        } else {
            Vec::new()
        }
    } else {
        input
            .authors
            .into_iter()
            .enumerate()
            .map(|(idx, name)| Author {
                id: uuid::Uuid::new_v4().to_string(),
                full_name: name.trim().to_string(),
                family_name: None,
                given_name: None,
                orcid: None,
                affiliation: None,
                author_order: idx as i32,
                created_at: now.clone(),
            })
            .collect()
    };

    let src_label = input
        .source_name
        .unwrap_or_else(|| "Local PDF Import".to_string());

    let paper = Paper {
        id: paper_id.clone(),
        canonical_doi: normalized_doi,
        title,
        clean_title_key: clean_title,
        abstract_text: input
            .abstract_text
            .clone()
            .or(pdf_meta.abstract_text.clone()),
        publication_date: input.publication_year.map(|y| format!("{}-01-01", y)),
        publication_year: input.publication_year,
        venue: input
            .venue
            .map(|v| v.trim().to_string())
            .or(pdf_meta.venue.clone()),
        venue_type: Some("journal".to_string()),
        language: "en".to_string(),
        citation_count: 0,
        reference_count: 0,
        is_open_access: true,
        license: input.license_name.clone(),
        primary_landing_url: input.source_page_url.clone(),
        pdf_url: None,
        has_file: true,
        local_pdf_path: Some(dest_path.to_string_lossy().to_string()),
        content_hash: Some(content_hash.clone()),
        metadata_confidence: "user_verified".to_string(),
        is_saved: true,
        reading_status: "unread".to_string(),
        reading_progress: 0.0,
        last_opened_at: None,
        created_at: now.clone(),
        updated_at: now.clone(),
        open_access_status: OA_STATUS_USER_CONFIRMED.to_string(),
        access_evidence_type: EVIDENCE_USER_CONFIRMATION.to_string(),
        access_evidence_note: Some(
            "Imported via local PDF file import with user Open Access confirmation".to_string(),
        ),
        license_name: input.license_name,
        license_url: input.license_url,
        source_name: Some(src_label.clone()),
        retrieval_method: RETRIEVAL_LOCAL_IMPORT.to_string(),
        access_confirmed_at: Some(now.clone()),
        authors,
        collection_ids: input.target_collection_id.into_iter().collect(),
        tags: vec!["Open Access".to_string(), "Local Import".to_string()],
        source_names: vec![src_label],
    };

    {
        let mut conn = db
            .lock()
            .map_err(|e| CommandError::new("DB_LOCK", e.to_string(), true))?;

        PaperRepository::create(&mut conn, &paper).map_err(|e| {
            CommandError::new("DB_ERROR", format!("Failed to create paper: {}", e), true)
        })?;

        PdfWorkspaceRepository::attach_downloaded_file(
            &conn,
            &paper_id,
            &dest_path.to_string_lossy(),
            &target_filename,
            file_size,
            &content_hash,
            page_count,
            Some("published_version"),
            Some("verified_match"),
            Some(1.0),
            Some("IEEE Open Access Document"),
        )
        .map_err(|e| {
            CommandError::new("DB_ERROR", format!("Failed to attach file: {}", e), true)
        })?;

        if let Some(ref note_content) = input.user_notes {
            if !note_content.trim().is_empty() {
                let note_input = NoteSaveInput {
                    id: None,
                    paper_id: paper_id.clone(),
                    title: Some("Import Notes".to_string()),
                    content_markdown: note_content.trim().to_string(),
                    page_number: None,
                    highlighted_text: None,
                };
                let _ = NoteService::save_note(db, note_input);
            }
        }
    }

    Ok(ImportPdfResult {
        paper,
        is_duplicate: false,
        duplicate_paper_id: None,
        file_size_bytes: file_size,
        content_hash,
        storage_path: dest_path.to_string_lossy().to_string(),
    })
}

#[cfg(test)]
mod ieee_reading_tests {
    use super::reading_details;
    use serde_json::json;

    #[test]
    fn enriches_only_matching_papers_with_public_pdf_locations() {
        let work = json!({
            "doi": "https://doi.org/10.1109/TEST",
            "abstract_inverted_index": {"example": [1], "An": [0]},
            "best_oa_location": {"is_oa": false, "pdf_url": "https://example.org/restricted.pdf"},
            "locations": [{"is_oa": true, "pdf_url": "https://example.org/public.pdf"}]
        });
        let details = reading_details(&work, "10.1109/test");
        assert_eq!(details.abstract_text.as_deref(), Some("An example"));
        assert_eq!(
            details.pdf_url.as_deref(),
            Some("https://example.org/public.pdf")
        );
        let other = reading_details(&work, "10.1109/other");
        assert!(other.abstract_text.is_none() && other.pdf_url.is_none());
    }
}
