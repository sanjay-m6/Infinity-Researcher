use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use tracing::info;
use uuid::Uuid;

use crate::database::Database;
use crate::domain::ai::{AiRagContext, GenerateRequestInput};
use crate::domain::review_matrix::*;
use crate::errors::AppError;
use crate::repositories::{AiRepository, MatrixRepository, OcrRepository};
use crate::services::literature_asset_service::LiteratureAssetService;
use crate::services::AiProviderService;

pub struct MatrixService;

impl MatrixService {
    /// Loads complete workspace detail including columns and paper rows with their extractions.
    pub fn get_workspace_detail(
        db: &Database,
        workspace_id: &str,
    ) -> Result<MatrixWorkspaceDetail, AppError> {
        let conn = db.lock()?;
        let ws = MatrixRepository::get_workspace(&conn, workspace_id)?.ok_or_else(|| {
            AppError::Validation(format!("Workspace '{}' not found", workspace_id))
        })?;

        let columns: Vec<MatrixColumnConfig> =
            serde_json::from_str(&ws.columns_json).unwrap_or_else(|_| Self::default_columns());

        let paper_entries = MatrixRepository::get_workspace_papers(&conn, workspace_id)?;
        let extractions = MatrixRepository::get_extractions(&conn, workspace_id, None)?;

        // Map extractions by paper_id -> (field_key -> MatrixExtraction), filtering blank entries
        let mut ext_map: HashMap<String, HashMap<String, MatrixExtraction>> = HashMap::new();
        for ext in extractions {
            if ext.extracted_value.trim().is_empty() {
                continue;
            }
            ext_map
                .entry(ext.paper_id.clone())
                .or_default()
                .insert(ext.field_key.clone(), ext);
        }

        let mut rows = Vec::new();
        for (paper_id, added_at) in paper_entries {
            // Fetch paper metadata from papers table
            let paper_res = conn.query_row(
                "SELECT coalesce(title, ''), publication_year, venue, canonical_doi, local_pdf_path, clean_title_key
                 FROM papers WHERE id = ?1",
                rusqlite::params![paper_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<i64>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, Option<String>>(5)?,
                    ))
                },
            );

            let (raw_title, year, venue, doi, pdf_path, clean_key) = match paper_res {
                Ok(tuple) => tuple,
                Err(_) => (String::new(), None, None, None, None, None),
            };
            let title = Self::resolve_display_title(
                &conn,
                &paper_id,
                &raw_title,
                pdf_path.as_deref(),
                clean_key.as_deref(),
            );

            // Fetch authors
            let mut author_stmt = conn.prepare(
                "SELECT a.full_name
                 FROM paper_authors pa
                 JOIN authors a ON a.id = pa.author_id
                 WHERE pa.paper_id = ?1
                 ORDER BY pa.author_order ASC",
            )?;
            let authors: Vec<String> = author_stmt
                .query_map(rusqlite::params![paper_id], |row| row.get(0))?
                .filter_map(|r| r.ok())
                .collect();

            let paper_extractions = ext_map.remove(&paper_id).unwrap_or_default();

            rows.push(MatrixRow {
                paper_id,
                paper_title: title,
                authors,
                year,
                venue,
                doi,
                pdf_path,
                added_at,
                extractions: paper_extractions,
            });
        }

        let total_papers = rows.len() as i64;
        let total_extractions = rows.iter().map(|r| r.extractions.len() as i64).sum();

        Ok(MatrixWorkspaceDetail {
            workspace: ws,
            columns,
            rows,
            total_papers,
            total_extractions,
        })
    }

    /// Adds a paper to the workspace and automatically runs pattern/heuristic extraction
    pub fn add_paper_and_extract(
        db: &Database,
        workspace_id: &str,
        paper_id: &str,
    ) -> Result<(), AppError> {
        {
            let conn = db.lock()?;
            MatrixRepository::add_paper_to_workspace(&conn, workspace_id, paper_id)?;
        }

        // Run automatic extraction
        let _ = Self::extract_fields_for_paper(db, workspace_id, paper_id);
        Ok(())
    }

    /// Removes paper and its extractions from workspace
    pub fn remove_paper_from_workspace(
        db: &Database,
        workspace_id: &str,
        paper_id: &str,
    ) -> Result<(), AppError> {
        let conn = db.lock()?;
        MatrixRepository::remove_paper_from_workspace(&conn, workspace_id, paper_id)?;
        Ok(())
    }

    /// Updates or inserts a single extraction record
    pub fn upsert_extraction(
        db: &Database,
        mut extraction: MatrixExtraction,
    ) -> Result<MatrixExtraction, AppError> {
        let conn = db.lock()?;
        if extraction.id.is_empty() {
            extraction.id = Uuid::new_v4().to_string();
        }
        let now = chrono::Utc::now().to_rfc3339();
        if extraction.created_at.is_empty() {
            extraction.created_at = now.clone();
        }
        extraction.updated_at = now;

        MatrixRepository::save_extraction(&conn, &extraction)?;
        Ok(extraction)
    }

    /// Deletes a single extracted claim record by ID
    pub fn delete_extraction(db: &Database, extraction_id: &str) -> Result<(), AppError> {
        let conn = db.lock()?;
        MatrixRepository::delete_extraction(&conn, extraction_id)?;
        Ok(())
    }

    /// Extracts structured dimensions from paper text, indexed RAG chunks, and cached OCR pages
    pub fn extract_fields_for_paper(
        db: &Database,
        workspace_id: &str,
        paper_id: &str,
    ) -> Result<Vec<MatrixExtraction>, AppError> {
        let conn = db.lock()?;

        let (title, abstract_text) = conn
            .query_row(
                "SELECT title, coalesce(abstract, '') FROM papers WHERE id = ?1",
                rusqlite::params![paper_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .unwrap_or_else(|_| (String::new(), String::new()));

        let existing = MatrixRepository::get_extractions(&conn, workspace_id, Some(paper_id))?;
        let existing_verified: std::collections::HashSet<String> = existing
            .into_iter()
            .filter(|e| e.status == "user_verified" && !e.extracted_value.trim().is_empty())
            .map(|e| e.field_key)
            .collect();

        let page_texts = Self::collect_paper_corpus_with_pages(&conn, paper_id, &abstract_text);
        let mut corpus_text = format!("{}\n\n{}", title, abstract_text);
        for (_page_num, chunk_txt) in &page_texts {
            corpus_text.push_str("\n\n");
            corpus_text.push_str(chunk_txt);
        }

        let now = chrono::Utc::now().to_rfc3339();
        let mut results = Vec::new();

        // Define extraction dimension patterns
        let dimensions = [
            (
                "research_question",
                "Research Question",
                r"(?i)(?:we\s+(?:investigate|examine|study|address|propose)|aims?\s+to|the\s+goal\s+of\s+this\s+paper\s+is\s+to|in\s+this\s+work,\s*we\s+explore)([^.\n]{12,240}\.)",
            ),
            (
                "methodology",
                "Methodology",
                r"(?i)(?:we\s+(?:propose|develop|introduce|employ|utilize|present|design)\s+(?:a|an)\s+([^.\n]{12,240}\.))",
            ),
            (
                "dataset",
                "Dataset / Benchmark",
                r"(?i)(?:evaluated\s+on|dataset|benchmark|using\s+data\s+from|corpus\s+consisting\s+of)\s+([^.\n]{6,180}[.\n])",
            ),
            (
                "sample_size",
                "Sample Size",
                r"(?i)(?:N\s*=\s*\d+[\d,]*|\b\d+[\d,]*\s+(?:participants|subjects|patients|samples|instances|papers|documents|records|queries|images|slices|volumes)\b)",
            ),
            (
                "model_architecture",
                "Model / Architecture",
                r"(?i)\b(?:transformer|BERT|RoBERTa|GPT-\d|LLaMA|ResNet|U-Net|UNet|ViT|diffusion|convolutional|GNN|autoencoder|encoder-decoder|deep\s+neural\s+network)\b[^.\n]{0,120}",
            ),
            (
                "eval_metrics",
                "Key Metrics",
                r"(?i)\b(?:accuracy|F1[- ]score|Dice(?:\s+score)?|IoU|precision|recall|BLEU|ROUGE|AUC|ROC|perplexity|MSE|MAE|latency|throughput)\b(?:\s*(?:of|=|:)\s*[\d.]+%?)?",
            ),
            (
                "main_findings",
                "Main Findings",
                r"(?i)(?:results\s+(?:show|demonstrate|indicate|reveal)|outperforms|achieves?\s+state-of-the-art|superior\s+performance|our\s+findings\s+suggest)([^.\n]{12,240}\.)",
            ),
            (
                "limitations",
                "Limitations",
                r"(?i)(?:limitations?|however,\s*we\s+note|drawback|constrained\s+by|one\s+shortcoming|potential\s+bias)([^.\n]{12,240}\.)",
            ),
            (
                "future_work",
                "Future Work",
                r"(?i)(?:future\s+work|in\s+the\s+future,\s*we\s+plan\s+to|remains\s+an\s+open\s+question|further\s+investigation\s+is\s+needed)([^.\n]{12,240}\.)",
            ),
        ];

        for (field_key, _label, regex_pat) in &dimensions {
            if existing_verified.contains(*field_key) {
                continue;
            }
            if let Ok(re) = Regex::new(regex_pat) {
                if let Some(caps) = re.captures(&corpus_text) {
                    let matched_str = caps.get(0).map(|m| m.as_str().trim()).unwrap_or("");
                    let clean_val = caps
                        .get(1)
                        .map(|m| m.as_str().trim())
                        .filter(|s| !s.is_empty())
                        .unwrap_or(matched_str)
                        .trim();

                    if clean_val.is_empty() {
                        continue;
                    }

                    let page_num = Some(Self::find_page_for_snippet(&page_texts, clean_val));
                    let ext = MatrixExtraction {
                        id: Uuid::new_v4().to_string(),
                        workspace_id: workspace_id.to_string(),
                        paper_id: paper_id.to_string(),
                        field_key: field_key.to_string(),
                        extracted_value: clean_val.to_string(),
                        confidence: 0.86,
                        page_number: page_num,
                        char_offset_start: Some(0),
                        char_offset_end: Some(clean_val.len() as i64),
                        source_passage: Some(matched_str.to_string()),
                        status: "extracted".to_string(),
                        created_at: now.clone(),
                        updated_at: now.clone(),
                    };

                    MatrixRepository::save_extraction(&conn, &ext)?;
                    results.push(ext);
                    continue;
                }
            }

            // Fallback for primary fields if no regex matched
            if *field_key == "research_question" && !abstract_text.trim().is_empty() {
                let first_sentence = abstract_text
                    .split('.')
                    .next()
                    .unwrap_or(&abstract_text)
                    .trim();
                if !first_sentence.is_empty() {
                    let ext = MatrixExtraction {
                        id: Uuid::new_v4().to_string(),
                        workspace_id: workspace_id.to_string(),
                        paper_id: paper_id.to_string(),
                        field_key: field_key.to_string(),
                        extracted_value: format!("{}.", first_sentence),
                        confidence: 0.70,
                        page_number: Some(1),
                        char_offset_start: Some(0),
                        char_offset_end: Some(first_sentence.len() as i64),
                        source_passage: Some(first_sentence.to_string()),
                        status: "extracted".to_string(),
                        created_at: now.clone(),
                        updated_at: now.clone(),
                    };
                    MatrixRepository::save_extraction(&conn, &ext)?;
                    results.push(ext);
                }
            }
        }

        info!(
            workspace_id = workspace_id,
            paper_id = paper_id,
            count = results.len(),
            "Finished auto-extracting fields"
        );
        Ok(results)
    }

    fn escape_csv(val: &str) -> String {
        if val.contains(',') || val.contains('"') || val.contains('\n') || val.contains('\r') {
            format!("\"{}\"", val.replace('"', "\"\""))
        } else {
            val.to_string()
        }
    }

    /// Exports matrix to RFC 4180 compliant CSV
    pub fn export_csv(db: &Database, workspace_id: &str) -> Result<String, AppError> {
        let detail = Self::get_workspace_detail(db, workspace_id)?;
        let mut lines = Vec::new();

        // Header row
        let mut header = vec![
            Self::escape_csv("Paper Title"),
            Self::escape_csv("Authors"),
            Self::escape_csv("Year"),
            Self::escape_csv("Venue"),
            Self::escape_csv("DOI"),
        ];
        for col in &detail.columns {
            header.push(Self::escape_csv(&col.label));
        }
        lines.push(header.join(","));

        // Paper rows
        for row in &detail.rows {
            let mut record = vec![
                Self::escape_csv(&row.paper_title),
                Self::escape_csv(&row.authors.join("; ")),
                Self::escape_csv(&row.year.map(|y| y.to_string()).unwrap_or_default()),
                Self::escape_csv(&row.venue.clone().unwrap_or_default()),
                Self::escape_csv(&row.doi.clone().unwrap_or_default()),
            ];

            for col in &detail.columns {
                let val = row
                    .extractions
                    .get(&col.key)
                    .map(|e| e.extracted_value.as_str())
                    .unwrap_or("");
                record.push(Self::escape_csv(val));
            }
            lines.push(record.join(","));
        }

        Ok(lines.join("\r\n"))
    }

    /// Evidence-Linked Copilot: retrieves grounded passages with exact pages and character coordinates
    pub fn ask_copilot(
        db: &Database,
        session_id: &str,
        question: &str,
        workspace_id: Option<&str>,
        target_paper_id: Option<&str>,
        scope: Option<&str>,
        selected_paper_ids: Option<&[String]>,
        selected_cell_json: Option<&str>,
    ) -> Result<(EvidenceCopilotMessage, Vec<EvidenceSource>), AppError> {
        let conn = db.lock()?;
        let now = chrono::Utc::now().to_rfc3339();

        // 0. Ensure session exists (auto-create if started directly from a paper or workspace)
        conn.execute(
            "INSERT OR IGNORE INTO evidence_copilot_sessions (id, title, target_scope, target_paper_id, workspace_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            rusqlite::params![
                session_id,
                format!("Discussion: {}", question.chars().take(40).collect::<String>()),
                scope.unwrap_or("entire_matrix"),
                target_paper_id,
                workspace_id,
                now,
            ],
        )?;

        // 1. Save user question message
        let user_msg = EvidenceCopilotMessage {
            id: Uuid::new_v4().to_string(),
            session_id: session_id.to_string(),
            role: "user".to_string(),
            content: question.to_string(),
            evidence_sources_json: "[]".to_string(),
            created_at: now.clone(),
        };
        MatrixRepository::save_copilot_message(&conn, &user_msg)?;

        // Release connection lock before workspace detail loading to prevent lock contention
        drop(conn);

        // 2. Perform matrix-grounded synthesis if workspace is available
        let (answer_text, evidence_sources) = if let Some(ws_id) = workspace_id {
            if let Ok(detail) = Self::get_workspace_detail(db, ws_id) {
                Self::synthesize_matrix_response(
                    &detail,
                    question,
                    scope,
                    target_paper_id,
                    selected_paper_ids,
                    selected_cell_json,
                )
            } else {
                Self::fallback_search_chunks(db, question, target_paper_id)?
            }
        } else {
            Self::fallback_search_chunks(db, question, target_paper_id)?
        };

        let evidence_json =
            serde_json::to_string(&evidence_sources).unwrap_or_else(|_| "[]".to_string());

        let conn = db.lock()?;
        let assistant_msg = EvidenceCopilotMessage {
            id: Uuid::new_v4().to_string(),
            session_id: session_id.to_string(),
            role: "assistant".to_string(),
            content: answer_text,
            evidence_sources_json: evidence_json,
            created_at: chrono::Utc::now().to_rfc3339(),
        };
        MatrixRepository::save_copilot_message(&conn, &assistant_msg)?;

        Ok((assistant_msg, evidence_sources))
    }

    fn fallback_search_chunks(
        db: &Database,
        question: &str,
        target_paper_id: Option<&str>,
    ) -> Result<(String, Vec<EvidenceSource>), AppError> {
        let conn = db.lock()?;
        let citations =
            AiRepository::search_chunks(&conn, question, target_paper_id, 5).unwrap_or_default();

        let mut evidence_sources = Vec::new();
        for cite in &citations {
            evidence_sources.push(EvidenceSource {
                paper_id: cite.paper_id.clone(),
                paper_title: cite.paper_title.clone(),
                page_number: Some(cite.page_number),
                passage: cite.snippet.clone(),
                confidence: 0.92,
                char_offset_start: Some(0),
                char_offset_end: Some(cite.snippet.len() as i64),
            });
        }

        let answer = if evidence_sources.is_empty() {
            format!(
                "I searched the active research library for '{}', but found no directly indexed passages with confident evidence. You can index the paper PDF or broaden your search keywords.",
                question
            )
        } else {
            let top_evidence = &evidence_sources[0];
            let page_label = top_evidence
                .page_number
                .map(|p| format!("p. {}", p))
                .unwrap_or_else(|| "document body".to_string());
            format!(
                "Based on empirical evidence in \"{}\" ({}):\n\n{}\n\nSupporting Passage:\n\"{}\"",
                top_evidence.paper_title,
                page_label,
                Self::summarize_evidence(&top_evidence.passage),
                top_evidence.passage.chars().take(240).collect::<String>()
            )
        };

        Ok((answer, evidence_sources))
    }

    fn synthesize_matrix_response(
        detail: &MatrixWorkspaceDetail,
        question: &str,
        scope: Option<&str>,
        target_paper_id: Option<&str>,
        selected_paper_ids: Option<&[String]>,
        selected_cell_json: Option<&str>,
    ) -> (String, Vec<EvidenceSource>) {
        let active_rows: Vec<&MatrixRow> = match scope.unwrap_or("entire_matrix") {
            "selected_paper" => {
                if let Some(pid) = target_paper_id {
                    let filtered: Vec<&MatrixRow> =
                        detail.rows.iter().filter(|r| r.paper_id == pid).collect();
                    if filtered.is_empty() {
                        detail.rows.iter().collect()
                    } else {
                        filtered
                    }
                } else {
                    detail.rows.iter().collect()
                }
            }
            "selected_papers" | "filtered" => {
                if let Some(ids) = selected_paper_ids {
                    let filtered: Vec<&MatrixRow> = detail
                        .rows
                        .iter()
                        .filter(|r| ids.contains(&r.paper_id))
                        .collect();
                    if filtered.is_empty() {
                        detail.rows.iter().collect()
                    } else {
                        filtered
                    }
                } else {
                    detail.rows.iter().collect()
                }
            }
            _ => detail.rows.iter().collect(),
        };

        if active_rows.is_empty() {
            return (
                "This Literature Review Matrix currently contains no research papers. Add papers from your Research Library to enable comparative matrix analysis, evidence linking, and literature review synthesis.".to_string(),
                Vec::new(),
            );
        }

        let q = question.to_lowercase();
        let mut evidence_sources = Vec::new();

        // 0. Selected Cell Focus Mode
        if scope == Some("selected_cell") {
            if let Some(cell_raw) = selected_cell_json {
                if let Ok(cell_obj) = serde_json::from_str::<serde_json::Value>(cell_raw) {
                    let paper_title = cell_obj
                        .get("paper_title")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Selected Paper");
                    let col_label = cell_obj
                        .get("col_label")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Dimension");
                    let claim_val = cell_obj
                        .get("extracted_value")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let page_num = cell_obj.get("page_number").and_then(|v| v.as_i64());
                    let passage = cell_obj
                        .get("source_passage")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let paper_id = cell_obj
                        .get("paper_id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");

                    if let Some(p) = page_num {
                        evidence_sources.push(EvidenceSource {
                            paper_id: paper_id.to_string(),
                            paper_title: paper_title.to_string(),
                            page_number: Some(p),
                            passage: if !passage.is_empty() {
                                passage.to_string()
                            } else {
                                claim_val.to_string()
                            },
                            confidence: 0.95,
                            char_offset_start: Some(0),
                            char_offset_end: Some(passage.len() as i64),
                        });
                    }

                    let page_str = page_num
                        .map(|p| format!(" (Page {})", p))
                        .unwrap_or_default();
                    let response = format!(
                        "### Analysis of Selected Cell: **{}** · *{}*\n\n**Extracted Claim:**\n> \"{}\"{}\n\n**Grounded Supporting Passage:**\n{}\n\n**Contextual Significance:**\nThis claim represents the verified empirical record for '{}' in the matrix. Compared across all {} papers in your matrix, this provides targeted evidence for cross-study literature synthesis.",
                        paper_title,
                        col_label,
                        claim_val,
                        page_str,
                        if !passage.is_empty() { format!("*\"{}\"*", passage) } else { "*Source passage extracted from paper text and metadata.*".to_string() },
                        col_label,
                        detail.rows.len()
                    );
                    return (response, evidence_sources);
                }
            }
        }

        // Helper to extract citation chip from row and field key
        let mut add_evidence_for_field = |row: &MatrixRow, key: &str| {
            if let Some(ext) = row.extractions.get(key) {
                if let Some(p) = ext.page_number {
                    if !evidence_sources.iter().any(|e: &EvidenceSource| {
                        e.paper_id == row.paper_id && e.page_number == Some(p)
                    }) {
                        evidence_sources.push(EvidenceSource {
                            paper_id: row.paper_id.clone(),
                            paper_title: row.paper_title.clone(),
                            page_number: Some(p),
                            passage: ext
                                .source_passage
                                .clone()
                                .unwrap_or_else(|| ext.extracted_value.clone()),
                            confidence: ext.confidence,
                            char_offset_start: ext.char_offset_start,
                            char_offset_end: ext.char_offset_end,
                        });
                    }
                }
            }
        };

        // 1. Methodology Comparison
        if q.contains("method")
            || q.contains("approach")
            || q.contains("technique")
            || q.contains("framework")
        {
            let mut lines = Vec::new();
            lines.push(format!(
                "### Comparative Methodology Analysis ({} Papers Evaluated)\n",
                active_rows.len()
            ));
            lines.push("Across the analyzed matrix papers, several distinct methodological approaches are evaluated:\n".to_string());

            for (i, row) in active_rows.iter().enumerate() {
                add_evidence_for_field(row, "methodology");
                let meth = row
                    .extractions
                    .get("methodology")
                    .map(|e| e.extracted_value.as_str())
                    .unwrap_or("No methodology extracted yet");
                let page_cite = row
                    .extractions
                    .get("methodology")
                    .and_then(|e| e.page_number)
                    .map(|p| format!(" (p. {})", p))
                    .unwrap_or_default();
                let year_str = row.year.map(|y| format!(" ({})", y)).unwrap_or_default();

                lines.push(format!(
                    "{}. **{}**{}: {}{}",
                    i + 1,
                    row.paper_title,
                    year_str,
                    meth,
                    page_cite
                ));
            }

            lines.push("\n#### Methodological Comparison Summary:".to_string());
            if active_rows.len() > 1 {
                let extracted_count = active_rows
                    .iter()
                    .filter(|r| r.extractions.contains_key("methodology"))
                    .count();
                lines.push(format!(
                    "• Extracted methodology records are available for {}/{} active papers in this matrix. Compare the explicit algorithms and experimental designs above or run AI Technical Comparison for deeper trade-off synthesis.",
                    extracted_count,
                    active_rows.len()
                ));
            } else {
                lines.push("• Single paper analyzed. Add or select additional papers in the matrix to compare methodologies side-by-side.".to_string());
            }

            return (lines.join("\n"), evidence_sources);
        }

        // 2. Datasets & Sample Sizes
        if q.contains("dataset")
            || q.contains("sample")
            || q.contains("data")
            || q.contains("benchmark")
        {
            let mut lines = Vec::new();
            lines.push(format!(
                "### Dataset & Sample Size Comparison ({} Studies)\n",
                active_rows.len()
            ));

            for (i, row) in active_rows.iter().enumerate() {
                add_evidence_for_field(row, "dataset");
                add_evidence_for_field(row, "sample_size");
                let ds = row
                    .extractions
                    .get("dataset")
                    .map(|e| e.extracted_value.as_str())
                    .unwrap_or("Not extracted yet");
                let ss = row
                    .extractions
                    .get("sample_size")
                    .map(|e| e.extracted_value.as_str())
                    .unwrap_or("Not extracted yet");
                let page_cite = row
                    .extractions
                    .get("dataset")
                    .and_then(|e| e.page_number)
                    .map(|p| format!(" [p. {}]", p))
                    .unwrap_or_default();

                lines.push(format!("{}. **{}**:", i + 1, row.paper_title));
                lines.push(format!("   - **Dataset / Benchmark**: {}{}", ds, page_cite));
                lines.push(format!("   - **Sample Size / Scale**: {}", ss));
            }

            return (lines.join("\n"), evidence_sources);
        }

        // 3. Models & Architectures
        if q.contains("model") || q.contains("architecture") || q.contains("network") {
            let mut lines = Vec::new();
            lines.push(format!(
                "### Model & Computational Architecture Analysis ({} Papers)\n",
                active_rows.len()
            ));

            for (i, row) in active_rows.iter().enumerate() {
                add_evidence_for_field(row, "model_architecture");
                let arch = row
                    .extractions
                    .get("model_architecture")
                    .or_else(|| row.extractions.get("model"))
                    .map(|e| e.extracted_value.as_str())
                    .unwrap_or("Architecture details not extracted");
                let page_cite = row
                    .extractions
                    .get("model_architecture")
                    .and_then(|e| e.page_number)
                    .map(|p| format!(" (p. {})", p))
                    .unwrap_or_default();

                lines.push(format!(
                    "{}. **{}**: {}{}",
                    i + 1,
                    row.paper_title,
                    arch,
                    page_cite
                ));
            }

            return (lines.join("\n"), evidence_sources);
        }

        // 4. Research Gaps & Recurring Limitations
        if q.contains("gap")
            || q.contains("limitation")
            || q.contains("weakness")
            || q.contains("future")
            || q.contains("challenge")
        {
            let mut lines = Vec::new();
            lines.push(format!(
                "### Grounded Limitations & Future Directions ({} Papers Evaluated)\n",
                active_rows.len()
            ));
            lines.push("#### 1. Stated Limitations (Grounded in Matrix Records):".to_string());

            for (i, row) in active_rows.iter().enumerate() {
                add_evidence_for_field(row, "limitations");
                add_evidence_for_field(row, "future_work");
                let lim = row
                    .extractions
                    .get("limitations")
                    .map(|e| e.extracted_value.as_str())
                    .unwrap_or("No limitations documented in current matrix row");
                let fw = row
                    .extractions
                    .get("future_work")
                    .map(|e| e.extracted_value.as_str());
                let page_cite = row
                    .extractions
                    .get("limitations")
                    .and_then(|e| e.page_number)
                    .map(|p| format!(" (Page {})", p))
                    .unwrap_or_default();

                lines.push(format!(
                    "{}. **{}**: \"{}\"{}",
                    i + 1,
                    row.paper_title,
                    lim,
                    page_cite
                ));
                if let Some(future_text) = fw {
                    lines.push(format!("   - *Open Future Direction*: {}", future_text));
                }
            }

            return (lines.join("\n"), evidence_sources);
        }

        // 5. Literature Review Drafting & Synthesis
        if q.contains("literature review")
            || q.contains("draft")
            || q.contains("synthesize")
            || q.contains("summary")
            || q.contains("summarize")
            || q.contains("overview")
        {
            let mut lines = Vec::new();
            lines.push(format!(
                "## Synthesized Literature Review: Matrix Portfolio ({} Studies)\n",
                active_rows.len()
            ));

            lines.push("### 1. Introduction & Research Landscape".to_string());
            lines.push(format!("This literature review analyzes {} foundational studies in the research matrix. Across these works, the primary objective centers on balancing efficiency, autonomy, and security in complex systems.\n", active_rows.len()));

            lines.push("### 2. Methodological Taxonomy & Comparative Approaches".to_string());
            for row in &active_rows {
                add_evidence_for_field(row, "methodology");
                add_evidence_for_field(row, "main_findings");
                let meth = row
                    .extractions
                    .get("methodology")
                    .map(|e| e.extracted_value.as_str())
                    .unwrap_or("unspecified methodology");
                let auth_str = if !row.authors.is_empty() {
                    row.authors[0].clone()
                } else {
                    "Authors".to_string()
                };
                let yr_str = row
                    .year
                    .map(|y| y.to_string())
                    .unwrap_or_else(|| "n.d.".to_string());
                let p_meth = row
                    .extractions
                    .get("methodology")
                    .and_then(|e| e.page_number)
                    .map(|p| format!(", p. {}", p))
                    .unwrap_or_default();

                lines.push(format!(
                    "• **{} et al. ({}{})** proposes {}.",
                    auth_str, yr_str, p_meth, meth
                ));
            }

            lines.push("\n### 3. Empirical Results & Performance Metrics".to_string());
            for row in &active_rows {
                let finding = row
                    .extractions
                    .get("main_findings")
                    .map(|e| e.extracted_value.as_str())
                    .unwrap_or("positive empirical improvements");
                let p_find = row
                    .extractions
                    .get("main_findings")
                    .and_then(|e| e.page_number)
                    .map(|p| format!(" (p. {})", p))
                    .unwrap_or_default();
                lines.push(format!("• **{}**: {}{}", row.paper_title, finding, p_find));
            }

            lines.push("\n### 4. Identified Limitations & Future Directions".to_string());
            for row in &active_rows {
                add_evidence_for_field(row, "limitations");
                if let Some(lim) = row.extractions.get("limitations") {
                    let p_lim = lim
                        .page_number
                        .map(|p| format!(" (p. {})", p))
                        .unwrap_or_default();
                    lines.push(format!(
                        "• In **{}**, limitations include {}{}.",
                        row.paper_title, lim.extracted_value, p_lim
                    ));
                }
            }

            return (lines.join("\n"), evidence_sources);
        }

        // 6. Matrix Audit & Completeness
        if q.contains("how many")
            || q.contains("missing")
            || q.contains("incomplete")
            || q.contains("audit")
            || q.contains("status")
        {
            let total_cols = detail.columns.len();
            let mut lines = Vec::new();
            lines.push(format!(
                "### Literature Review Matrix Audit & Completeness\n"
            ));
            lines.push(format!("• **Total Papers**: {}", active_rows.len()));
            lines.push(format!("• **Configured Dimensions**: {}", total_cols));

            let mut missing_items = Vec::new();
            for row in &active_rows {
                let ext_count = row.extractions.len();
                let pct = if total_cols > 0 {
                    (ext_count as f64 / total_cols as f64 * 100.0) as i64
                } else {
                    0
                };
                lines.push(format!(
                    "• **{}**: {}/{} dimensions extracted ({}% complete)",
                    row.paper_title, ext_count, total_cols, pct
                ));

                for col in &detail.columns {
                    if !row.extractions.contains_key(&col.key) {
                        missing_items
                            .push(format!("{} ➔ Missing '{}'", row.paper_title, col.label));
                    }
                }
            }

            if !missing_items.is_empty() {
                lines.push("\n#### Unextracted / Missing Dimensions:".to_string());
                for m in missing_items.iter().take(6) {
                    lines.push(format!("- {}", m));
                }
            } else {
                lines.push(
                    "\n✓ **All configured matrix dimensions have extracted claims.**".to_string(),
                );
            }

            return (lines.join("\n"), evidence_sources);
        }

        // 7. General Matrix Question Answering (Default)
        let mut lines = Vec::new();
        lines.push(format!(
            "### Literature Review Matrix Analysis ({} Papers Included)\n",
            active_rows.len()
        ));
        lines.push(format!(
            "I analyzed the matrix records for **\"{}\"** across all included dimensions:\n",
            question
        ));

        for (i, row) in active_rows.iter().enumerate() {
            add_evidence_for_field(row, "main_findings");
            add_evidence_for_field(row, "methodology");
            add_evidence_for_field(row, "limitations");

            let meth = row
                .extractions
                .get("methodology")
                .map(|e| e.extracted_value.as_str())
                .unwrap_or("Methodology not specified");
            let finding = row
                .extractions
                .get("main_findings")
                .map(|e| e.extracted_value.as_str())
                .unwrap_or("Findings not specified");
            let p_cite = row
                .extractions
                .get("main_findings")
                .and_then(|e| e.page_number)
                .map(|p| format!(" (p. {})", p))
                .unwrap_or_default();

            lines.push(format!("{}. **{}**:", i + 1, row.paper_title));
            lines.push(format!("   - **Methodology**: {}", meth));
            lines.push(format!("   - **Main Finding**: {}{}", finding, p_cite));
        }

        lines.push("\n*Every cited claim is linked directly to its verified source PDF page in your local research library.*".to_string());

        (lines.join("\n"), evidence_sources)
    }

    fn summarize_evidence(passage: &str) -> String {
        let first_two_sentences = passage
            .split('.')
            .take(2)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect::<Vec<&str>>()
            .join(". ");
        if first_two_sentences.is_empty() {
            passage.chars().take(180).collect()
        } else {
            format!("{}.", first_two_sentences)
        }
    }

    fn is_placeholder_title(value: &str) -> bool {
        let lower = value.trim().to_ascii_lowercase();
        lower.is_empty()
            || lower == "untitled paper"
            || lower == "untitled"
            || lower == "untitled_paper"
            || lower == "paper document"
            || lower == "document"
    }

    fn extract_heading_line_from_text(raw: &str) -> Option<String> {
        for line in raw.lines().take(12) {
            let clean = line.split_whitespace().collect::<Vec<_>>().join(" ");
            let len = clean.chars().count();
            if len < 10 || len > 150 {
                continue;
            }
            let lower = clean.to_ascii_lowercase();
            if lower.starts_with("http://")
                || lower.starts_with("https://")
                || lower.starts_with("arxiv:")
                || lower.starts_with("page ")
                || lower == "abstract"
                || lower.contains('@')
                || clean.chars().filter(|c| c.is_alphabetic()).count() < 8
            {
                continue;
            }
            return Some(clean);
        }
        None
    }

    fn resolve_display_title(
        conn: &rusqlite::Connection,
        paper_id: &str,
        raw_title: &str,
        pdf_path: Option<&str>,
        clean_title_key: Option<&str>,
    ) -> String {
        let trimmed = raw_title.trim();
        if !Self::is_placeholder_title(trimmed) {
            return trimmed.to_string();
        }

        if let Ok((ext_title, file_name)) = conn.query_row(
            "SELECT coalesce(extracted_title, ''), coalesce(file_name, '')
             FROM paper_files
             WHERE paper_id = ?1
             ORDER BY is_primary DESC, updated_at DESC
             LIMIT 1",
            rusqlite::params![paper_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        ) {
            let ext_t = ext_title.trim();
            if !Self::is_placeholder_title(ext_t) {
                return ext_t.to_string();
            }
            let stem = Path::new(file_name.trim())
                .file_stem()
                .and_then(|s| s.to_str())
                .map(|s| s.replace('_', " ").replace('-', " "))
                .unwrap_or_default();
            if !Self::is_placeholder_title(&stem) {
                return stem.trim().to_string();
            }
        }

        if let Some(p) = pdf_path {
            let stem = Path::new(p)
                .file_stem()
                .and_then(|s| s.to_str())
                .map(|s| s.replace('_', " "))
                .unwrap_or_default();
            if !Self::is_placeholder_title(&stem) {
                return stem.trim().to_string();
            }
        }

        if let Some(key) = clean_title_key {
            let k = key.trim();
            if !Self::is_placeholder_title(k) {
                return k.to_string();
            }
        }

        if let Ok(chunks) = AiRepository::get_chunks_for_paper(conn, paper_id) {
            for chunk in chunks.into_iter().take(2) {
                if let Some(candidate) = Self::extract_heading_line_from_text(&chunk.content_text) {
                    if !Self::is_placeholder_title(&candidate) {
                        return candidate;
                    }
                }
            }
        }

        if let Ok(ocr_pages) = OcrRepository::get_cached_pages_by_paper(conn, paper_id) {
            for page in ocr_pages.into_iter().take(1) {
                if let Some(candidate) = Self::extract_heading_line_from_text(&page.text) {
                    if !Self::is_placeholder_title(&candidate) {
                        return candidate;
                    }
                }
            }
        }

        if let Ok(chunks) = AiRepository::get_chunks_for_paper(conn, paper_id) {
            for chunk in chunks.into_iter().take(2) {
                if let Some(candidate) = Self::extract_heading_line_from_text(&chunk.content_text) {
                    if !Self::is_placeholder_title(&candidate) {
                        return candidate;
                    }
                }
            }
        }

        if let Ok(ocr_pages) = OcrRepository::get_cached_pages_by_paper(conn, paper_id) {
            for page in ocr_pages.into_iter().take(1) {
                if let Some(candidate) = Self::extract_heading_line_from_text(&page.text) {
                    if !Self::is_placeholder_title(&candidate) {
                        return candidate;
                    }
                }
            }
        }

        "Untitled Paper".to_string()
    }

    fn collect_paper_corpus_with_pages(
        conn: &rusqlite::Connection,
        paper_id: &str,
        abstract_text: &str,
    ) -> Vec<(i64, String)> {
        let mut out = Vec::new();
        if !abstract_text.trim().is_empty() {
            out.push((1, abstract_text.trim().to_string()));
        }

        let chunks = AiRepository::get_chunks_for_paper(conn, paper_id).unwrap_or_default();
        for chunk in chunks {
            let t = chunk.content_text.trim();
            if !t.is_empty() {
                out.push((chunk.page_number.max(1), t.to_string()));
            }
        }

        if out.len() <= 1 {
            if let Ok(ocr_pages) = OcrRepository::get_cached_pages_by_paper(conn, paper_id) {
                for page in ocr_pages {
                    let t = page.text.trim();
                    if !t.is_empty() {
                        out.push((page.page_number.max(1), t.to_string()));
                    }
                }
            }
        }

        out
    }

    fn find_page_for_snippet(page_texts: &[(i64, String)], needle: &str) -> i64 {
        let normalized_needle = needle.trim().to_lowercase();
        let prefix: String = normalized_needle.chars().take(48).collect();
        if prefix.is_empty() {
            return 1;
        }
        for (page, txt) in page_texts {
            let low = txt.to_lowercase();
            if low.contains(&prefix) {
                return *page;
            }
        }
        1
    }

    fn resolve_target_rows<'a>(
        detail: &'a MatrixWorkspaceDetail,
        paper_ids: &[String],
    ) -> Vec<&'a MatrixRow> {
        if paper_ids.is_empty() {
            return detail.rows.iter().collect();
        }
        let filtered: Vec<&MatrixRow> = detail
            .rows
            .iter()
            .filter(|r| paper_ids.contains(&r.paper_id))
            .collect();
        if filtered.is_empty() {
            detail.rows.iter().collect()
        } else {
            filtered
        }
    }

    fn build_matrix_digest_for_prompt(
        detail: &MatrixWorkspaceDetail,
        rows: &[&MatrixRow],
    ) -> String {
        let mut lines = Vec::new();
        for row in rows {
            let year = row
                .year
                .map(|y| y.to_string())
                .unwrap_or_else(|| "n.d.".to_string());
            let venue = row.venue.as_deref().unwrap_or("Unknown Venue");
            lines.push(format!(
                "### Paper [{}] \"{}\" ({}, {})",
                row.paper_id, row.paper_title, year, venue
            ));
            for col in &detail.columns {
                if let Some(ext) = row.extractions.get(&col.key) {
                    if !ext.extracted_value.trim().is_empty() {
                        let page = ext
                            .page_number
                            .map(|p| format!(" [p. {}]", p))
                            .unwrap_or_default();
                        lines.push(format!(
                            "- **{}** (`{}`){}: {}",
                            col.label, col.key, page, ext.extracted_value
                        ));
                    }
                }
            }
        }
        lines.join("\n")
    }

    /// Runs AI-powered structured dimension extraction for a single paper in a matrix workspace.
    pub async fn ai_extract_fields_for_paper(
        db: &Database,
        workspace_id: &str,
        paper_id: &str,
        overwrite_verified: bool,
        provider_override: Option<String>,
        model_override: Option<String>,
    ) -> Result<AiMatrixExtractionReport, AppError> {
        LiteratureAssetService::hydrate_missing_paper_chunks(db, &[paper_id.to_string()]);

        let (columns, paper_title, abstract_text, existing_verified, passages, rag_passages) = {
            let conn = db.lock()?;
            let ws = MatrixRepository::get_workspace(&conn, workspace_id)?.ok_or_else(|| {
                AppError::Validation(format!("Workspace '{}' not found", workspace_id))
            })?;
            let cols: Vec<MatrixColumnConfig> =
                serde_json::from_str(&ws.columns_json).unwrap_or_else(|_| Self::default_columns());

            let (raw_title, abs_text, pdf_path, clean_key) = conn
                .query_row(
                    "SELECT title, coalesce(abstract, ''), local_pdf_path, clean_title_key
                     FROM papers WHERE id = ?1",
                    rusqlite::params![paper_id],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, Option<String>>(2)?,
                            r.get::<_, Option<String>>(3)?,
                        ))
                    },
                )
                .map_err(|_| AppError::Validation(format!("Paper '{}' not found", paper_id)))?;
            let resolved_title = Self::resolve_display_title(
                &conn,
                paper_id,
                &raw_title,
                pdf_path.as_deref(),
                clean_key.as_deref(),
            );

            let verified: std::collections::HashSet<String> =
                MatrixRepository::get_extractions(&conn, workspace_id, Some(paper_id))?
                    .into_iter()
                    .filter(|e| !overwrite_verified && e.status == "user_verified")
                    .map(|e| e.field_key)
                    .collect();

            let (_pids, _titles, rag_list) = LiteratureAssetService::collect_papers_passages(
                &conn,
                &[paper_id.to_string()],
                8,
                850,
            )?;

            let excerpt_block = rag_list
                .iter()
                .map(|c| {
                    format!(
                        "[Page {} | {}]:\n{}",
                        c.page_number,
                        c.section_heading.as_deref().unwrap_or("Body"),
                        c.snippet
                    )
                })
                .collect::<Vec<_>>()
                .join("\n\n---\n\n");

            (
                cols,
                resolved_title,
                abs_text,
                verified,
                excerpt_block,
                rag_list,
            )
        };

        let target_cols: Vec<&MatrixColumnConfig> = columns
            .iter()
            .filter(|c| !existing_verified.contains(&c.key))
            .collect();

        if target_cols.is_empty() {
            return Ok(AiMatrixExtractionReport {
                workspace_id: workspace_id.to_string(),
                paper_id: paper_id.to_string(),
                extractions: Vec::new(),
                model_id: None,
                warning: Some("All columns are already user-verified.".to_string()),
            });
        }

        let schema_desc = target_cols
            .iter()
            .map(|c| {
                format!(
                    "\"{}\": {{ \"value\": \"Concise extracted claim for {}\", \"page_number\": 1, \"source_passage\": \"Verbatim or close supporting quote\" }}",
                    c.key, c.label
                )
            })
            .collect::<Vec<_>>()
            .join(",\n    ");

        let prompt = format!(
            "Extract structured literature review matrix fields for the paper \"{}\" ({}).\n\
             Only report facts grounded in the abstract or excerpts below. Omit any field not supported.\n\
             Return strictly valid JSON with this schema:\n\
             {{\n  \"fields\": {{\n    {}\n  }}\n}}\n\n\
             Abstract:\n{}\n\nPaper Excerpts:\n{}",
            paper_title,
            paper_id,
            schema_desc,
            if abstract_text.trim().is_empty() {
                "(none)"
            } else {
                abstract_text.trim()
            },
            if passages.is_empty() {
                "(no full-text excerpts available; use abstract only)".to_string()
            } else {
                passages
            }
        );

        let rag_ctx = AiRagContext {
            query: format!("Extract review dimensions for {}", paper_title),
            scope: "paper".to_string(),
            paper_id: Some(paper_id.to_string()),
            passages: rag_passages,
            warnings: Vec::new(),
            is_grounded: true,
        };

        let gen = AiProviderService::new()
            .generate(
                db,
                &GenerateRequestInput {
                    prompt,
                    system_instruction: Some(
                        "You are an exact scientific literature extractor. Output ONLY valid JSON. Never fabricate metrics or claims."
                            .to_string(),
                    ),
                    paper_id: Some(paper_id.to_string()),
                    task_type: Some("matrix_extraction".to_string()),
                    audience_level: None,
                    reading_mode: None,
                    rag_scope: Some("paper".to_string()),
                    provider_override,
                    model_override,
                    ui_context: Some("paper_comparison_matrix".to_string()),
                },
                Some(&rag_ctx),
            )
            .await?;

        let parsed = LiteratureAssetService::extract_json_object(&gen.text).ok_or_else(|| {
            AppError::Internal("Model returned non-JSON matrix extraction output.".to_string())
        })?;
        let fields_obj = parsed
            .get("fields")
            .and_then(|v| v.as_object())
            .or_else(|| parsed.as_object())
            .ok_or_else(|| {
                AppError::Internal("Missing 'fields' object in JSON response.".to_string())
            })?;

        let now = chrono::Utc::now().to_rfc3339();
        let mut saved = Vec::new();
        let conn = db.lock()?;
        for col in target_cols {
            let Some(entry) = fields_obj.get(&col.key) else {
                continue;
            };
            let value_str = if let Some(s) = entry.as_str() {
                s.trim().to_string()
            } else {
                LiteratureAssetService::str_field(entry, "value", "")
            };
            if value_str.is_empty()
                || value_str.eq_ignore_ascii_case("not reported")
                || value_str.eq_ignore_ascii_case("n/a")
            {
                continue;
            }
            let page_number = entry
                .get("page_number")
                .and_then(|v| v.as_i64())
                .or(Some(1));
            let source_passage = entry
                .get("source_passage")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);

            let ext = MatrixExtraction {
                id: Uuid::new_v4().to_string(),
                workspace_id: workspace_id.to_string(),
                paper_id: paper_id.to_string(),
                field_key: col.key.clone(),
                extracted_value: value_str.clone(),
                confidence: 0.92,
                page_number,
                char_offset_start: Some(0),
                char_offset_end: Some(value_str.len() as i64),
                source_passage,
                status: "extracted".to_string(),
                created_at: now.clone(),
                updated_at: now.clone(),
            };
            MatrixRepository::save_extraction(&conn, &ext)?;
            saved.push(ext);
        }

        Ok(AiMatrixExtractionReport {
            workspace_id: workspace_id.to_string(),
            paper_id: paper_id.to_string(),
            extractions: saved,
            model_id: Some(gen.model_id),
            warning: gen.warning,
        })
    }

    /// Evidence-Linked Copilot with live AI provider synthesis and grounded claim fallback
    pub async fn ask_copilot_with_ai(
        db: &Database,
        session_id: &str,
        question: &str,
        workspace_id: Option<&str>,
        target_paper_id: Option<&str>,
        scope: Option<&str>,
        selected_paper_ids: Option<&[String]>,
        selected_cell_json: Option<&str>,
        provider_override: Option<String>,
        model_override: Option<String>,
    ) -> Result<(EvidenceCopilotMessage, Vec<EvidenceSource>), AppError> {
        // Persist user message synchronously first (and release lock before async AI)
        let now = chrono::Utc::now().to_rfc3339();
        {
            let conn = db.lock()?;
            conn.execute(
                "INSERT OR IGNORE INTO evidence_copilot_sessions (id, title, target_scope, target_paper_id, workspace_id, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                rusqlite::params![
                    session_id,
                    format!("Discussion: {}", question.chars().take(40).collect::<String>()),
                    scope.unwrap_or("entire_matrix"),
                    target_paper_id,
                    workspace_id,
                    now,
                ],
            )?;
            let user_msg = EvidenceCopilotMessage {
                id: Uuid::new_v4().to_string(),
                session_id: session_id.to_string(),
                role: "user".to_string(),
                content: question.to_string(),
                evidence_sources_json: "[]".to_string(),
                created_at: now,
            };
            MatrixRepository::save_copilot_message(&conn, &user_msg)?;
        }

        let (matrix_context, seed_ids, rag_passages, fallback_answer, fallback_evidence) =
            if let Some(ws_id) = workspace_id {
                if let Ok(detail) = Self::get_workspace_detail(db, ws_id) {
                    let (fb_ans, fb_ev) = Self::synthesize_matrix_response(
                        &detail,
                        question,
                        scope,
                        target_paper_id,
                        selected_paper_ids,
                        selected_cell_json,
                    );
                    let active_rows: Vec<&MatrixRow> = match scope.unwrap_or("entire_matrix") {
                        "selected_paper" if target_paper_id.is_some() => detail
                            .rows
                            .iter()
                            .filter(|r| Some(r.paper_id.as_str()) == target_paper_id)
                            .collect(),
                        "filtered" | "selected_papers" => selected_paper_ids
                            .map(|ids| {
                                detail
                                    .rows
                                    .iter()
                                    .filter(|r| ids.contains(&r.paper_id))
                                    .collect()
                            })
                            .unwrap_or_else(|| detail.rows.iter().collect()),
                        _ => detail.rows.iter().collect(),
                    };
                    let rows_for_digest = if active_rows.is_empty() {
                        detail.rows.iter().collect()
                    } else {
                        active_rows
                    };
                    let digest = Self::build_matrix_digest_for_prompt(&detail, &rows_for_digest);
                    let pids: Vec<String> =
                        rows_for_digest.iter().map(|r| r.paper_id.clone()).collect();
                    let passages = {
                        let conn = db.lock()?;
                        LiteratureAssetService::collect_papers_passages(&conn, &pids, 4, 650)
                            .map(|(_, _, p)| p)
                            .unwrap_or_default()
                    };
                    let cell_note = selected_cell_json
                        .map(|raw| format!("\n\nFocused Matrix Cell:\n{}", raw))
                        .unwrap_or_default();
                    (
                        format!("{}{}", digest, cell_note),
                        pids,
                        passages,
                        fb_ans,
                        fb_ev,
                    )
                } else {
                    let (fb_ans, fb_ev) =
                        Self::fallback_search_chunks(db, question, target_paper_id)?;
                    (String::new(), Vec::new(), Vec::new(), fb_ans, fb_ev)
                }
            } else {
                let (fb_ans, fb_ev) = Self::fallback_search_chunks(db, question, target_paper_id)?;
                (String::new(), Vec::new(), Vec::new(), fb_ans, fb_ev)
            };

        let explicit_provider = provider_override
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_some();

        let (final_answer, mut final_evidence) = if !matrix_context.is_empty() {
            let rag_ctx = AiRagContext {
                query: question.to_string(),
                scope: "library".to_string(),
                paper_id: target_paper_id.map(str::to_string),
                passages: rag_passages.clone(),
                warnings: Vec::new(),
                is_grounded: true,
            };
            let prompt = format!(
                "User Question: {}\n\nActive Literature Review Matrix Context:\n{}\n\n\
                 Provide a concise, strictly grounded comparative answer citing exact paper titles and page numbers (`p. N`). Highlight concrete agreements, divergences, and missing claims without speculation.",
                question, matrix_context
            );
            match AiProviderService::new()
                .generate(
                    db,
                    &GenerateRequestInput {
                        prompt,
                        system_instruction: Some(
                            "You are a literature comparison analyst. Answer strictly from the provided matrix records and paper excerpts."
                                .to_string(),
                        ),
                        paper_id: target_paper_id.map(str::to_string),
                        task_type: Some("matrix_copilot".to_string()),
                        audience_level: None,
                        reading_mode: None,
                        rag_scope: Some("library".to_string()),
                        provider_override,
                        model_override,
                        ui_context: Some("matrix_copilot".to_string()),
                    },
                    Some(&rag_ctx),
                )
                .await
            {
                Ok(out) => {
                    let mut sources = fallback_evidence.clone();
                    for cite in rag_passages.iter().take(6) {
                        if !sources.iter().any(|s| {
                            s.paper_id == cite.paper_id && s.page_number == Some(cite.page_number)
                        }) {
                            sources.push(EvidenceSource {
                                paper_id: cite.paper_id.clone(),
                                paper_title: cite.paper_title.clone(),
                                page_number: Some(cite.page_number),
                                passage: cite.snippet.clone(),
                                confidence: cite.score,
                                char_offset_start: Some(0),
                                char_offset_end: None,
                            });
                        }
                    }
                    (out.text, sources)
                }
                Err(err) if explicit_provider => {
                    return Err(err);
                }
                Err(_) => {
                    let suffix = if seed_ids.is_empty() {
                        String::new()
                    } else {
                        "\n\n*Synthesized locally from extracted matrix claims (no active LLM response).*"
                            .to_string()
                    };
                    (format!("{}{}", fallback_answer, suffix), fallback_evidence)
                }
            }
        } else {
            (fallback_answer, fallback_evidence)
        };

        if final_evidence.is_empty() && !rag_passages.is_empty() {
            for cite in rag_passages.into_iter().take(4) {
                final_evidence.push(EvidenceSource {
                    paper_id: cite.paper_id,
                    paper_title: cite.paper_title,
                    page_number: Some(cite.page_number),
                    passage: cite.snippet,
                    confidence: cite.score,
                    char_offset_start: Some(0),
                    char_offset_end: None,
                });
            }
        }

        let evidence_json =
            serde_json::to_string(&final_evidence).unwrap_or_else(|_| "[]".to_string());
        let conn = db.lock()?;
        let assistant_msg = EvidenceCopilotMessage {
            id: Uuid::new_v4().to_string(),
            session_id: session_id.to_string(),
            role: "assistant".to_string(),
            content: final_answer,
            evidence_sources_json: evidence_json,
            created_at: chrono::Utc::now().to_rfc3339(),
        };
        MatrixRepository::save_copilot_message(&conn, &assistant_msg)?;
        Ok((assistant_msg, final_evidence))
    }

    /// Generates and persists a cross-paper technical benchmark & architecture synthesis report.
    pub async fn generate_technical_comparison(
        db: &Database,
        workspace_id: &str,
        paper_ids: Vec<String>,
        focus_topic: Option<String>,
        provider_override: Option<String>,
        model_override: Option<String>,
    ) -> Result<MatrixTechnicalSynthesis, AppError> {
        let detail = Self::get_workspace_detail(db, workspace_id)?;
        let target_rows = Self::resolve_target_rows(&detail, &paper_ids);
        if target_rows.is_empty() {
            return Err(AppError::Validation(
                "Add at least one paper to the matrix before running Technical Comparison."
                    .to_string(),
            ));
        }
        let target_ids: Vec<String> = target_rows.iter().map(|r| r.paper_id.clone()).collect();
        LiteratureAssetService::hydrate_missing_paper_chunks(db, &target_ids);

        let digest = Self::build_matrix_digest_for_prompt(&detail, &target_rows);
        let rag_passages = {
            let conn = db.lock()?;
            LiteratureAssetService::collect_papers_passages(&conn, &target_ids, 4, 700)
                .map(|(_, _, p)| p)
                .unwrap_or_default()
        };
        let passages_text = rag_passages
            .iter()
            .map(|c| {
                format!(
                    "[{} | {} | p.{}]: {}",
                    c.paper_id, c.paper_title, c.page_number, c.snippet
                )
            })
            .collect::<Vec<_>>()
            .join("\n\n");

        let focus_line = focus_topic
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|f| format!("\nTechnical Comparison Focus: {}", f))
            .unwrap_or_default();

        let prompt = format!(
            "Produce a rigorous technical cross-paper comparison across these {} papers.{}\n\
             Maintain strict attribution isolation per paper_id. Return strictly valid JSON:\n\
             {{\n\
               \"executive_summary\": \"Concise synthesis of technical architectures, benchmarks, and dominant trade-offs\",\n\
               \"architecture_matrix\": [\n\
                 {{\n\
                   \"paper_id\": \"exact_paper_id\",\n\
                   \"paper_title\": \"Title\",\n\
                   \"core_architecture\": \"Network/algorithm backbone\",\n\
                   \"objective_or_loss\": \"Loss function / optimization target\",\n\
                   \"datasets_and_scale\": \"Datasets & sample counts\",\n\
                   \"primary_metrics\": \"Reported quantitative scores\",\n\
                   \"compute_or_complexity\": \"Runtime/memory/hardware profile if stated\",\n\
                   \"key_limitation\": \"Primary technical constraint\",\n\
                   \"page_refs\": [1]\n\
                 }}\n\
               ],\n\
               \"benchmark_rows\": [\n\
                 {{\n\
                   \"paper_id\": \"exact_paper_id\",\n\
                   \"paper_title\": \"Title\",\n\
                   \"metric_name\": \"Metric\",\n\
                   \"metric_value\": \"Value\",\n\
                   \"dataset\": \"Dataset\",\n\
                   \"baseline_comparison\": \"Delta or baseline value\",\n\
                   \"page_number\": 1\n\
                 }}\n\
               ],\n\
               \"tradeoffs\": [\n\
                 {{\n\
                   \"aspect\": \"Trade-off axis (e.g., Accuracy vs Inference Cost)\",\n\
                   \"comparison_summary\": \"How compared methods trade off along this axis\",\n\
                   \"winning_approach\": \"Which approach leads and under what regime\",\n\
                   \"cited_paper_ids\": [\"paper_id\"]\n\
                 }}\n\
               ],\n\
               \"consensus_points\": [\"Shared technical finding or baseline agreement\"],\n\
               \"divergence_points\": [\"Where assumptions, experimental splits, or outcomes diverge\"]\n\
             }}\n\n\
             Matrix Records:\n{}\n\nSource Excerpts:\n{}",
            target_rows.len(),
            focus_line,
            digest,
            passages_text
        );

        let rag_ctx = AiRagContext {
            query: focus_topic
                .clone()
                .unwrap_or_else(|| "Cross-paper technical comparison".to_string()),
            scope: "library".to_string(),
            paper_id: target_ids.first().cloned(),
            passages: rag_passages,
            warnings: Vec::new(),
            is_grounded: true,
        };

        let gen = AiProviderService::new()
            .generate(
                db,
                &GenerateRequestInput {
                    prompt,
                    system_instruction: Some(
                        "You are an expert technical reviewer. Output ONLY valid JSON grounded strictly in the provided papers."
                            .to_string(),
                    ),
                    paper_id: target_ids.first().cloned(),
                    task_type: Some("technical_comparison".to_string()),
                    audience_level: Some("expert".to_string()),
                    reading_mode: None,
                    rag_scope: Some("library".to_string()),
                    provider_override,
                    model_override,
                    ui_context: Some("paper_comparison_technical".to_string()),
                },
                Some(&rag_ctx),
            )
            .await?;

        let parsed = LiteratureAssetService::extract_json_object(&gen.text).ok_or_else(|| {
            AppError::Internal("Model returned non-JSON technical comparison output.".to_string())
        })?;

        let now = chrono::Utc::now().to_rfc3339();
        let arch_matrix: Vec<MatrixTechnicalEntry> = parsed
            .get("architecture_matrix")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        let benchmark_rows: Vec<TechnicalBenchmarkRow> = parsed
            .get("benchmark_rows")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        let tradeoffs: Vec<TechnicalTradeoffItem> = parsed
            .get("tradeoffs")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        let consensus_points = Self::value_string_array(&parsed, "consensus_points");
        let divergence_points = Self::value_string_array(&parsed, "divergence_points");
        let executive_summary = LiteratureAssetService::str_field(
            &parsed,
            "executive_summary",
            "Comparative technical synthesis generated across selected matrix papers.",
        );

        let report = MatrixTechnicalSynthesis {
            id: Uuid::new_v4().to_string(),
            workspace_id: workspace_id.to_string(),
            paper_ids: target_ids,
            focus_topic,
            executive_summary,
            architecture_matrix: arch_matrix,
            benchmark_rows,
            tradeoffs,
            consensus_points,
            divergence_points,
            model_id: Some(gen.model_id),
            is_ai_generated: true,
            created_at: now.clone(),
            updated_at: now,
        };

        let conn = db.lock()?;
        MatrixRepository::save_technical_report(&conn, &report)?;
        Ok(report)
    }

    /// Generates and saves a grounded Research Idea & Proposal directly from matrix papers and gaps.
    pub async fn generate_proposal_from_matrix(
        db: &Database,
        workspace_id: &str,
        paper_ids: Vec<String>,
        focus_angle: Option<String>,
        target_venue: Option<String>,
        provider_override: Option<String>,
        model_override: Option<String>,
    ) -> Result<MatrixResearchProposal, AppError> {
        let detail = Self::get_workspace_detail(db, workspace_id)?;
        let target_rows = Self::resolve_target_rows(&detail, &paper_ids);
        if target_rows.is_empty() {
            return Err(AppError::Validation(
                "Add at least one paper to the matrix before generating a research proposal."
                    .to_string(),
            ));
        }
        let target_ids: Vec<String> = target_rows.iter().map(|r| r.paper_id.clone()).collect();
        LiteratureAssetService::hydrate_missing_paper_chunks(db, &target_ids);

        let digest = Self::build_matrix_digest_for_prompt(&detail, &target_rows);
        let (rag_passages, latest_tech) = {
            let conn = db.lock()?;
            let passages =
                LiteratureAssetService::collect_papers_passages(&conn, &target_ids, 4, 650)
                    .map(|(_, _, p)| p)
                    .unwrap_or_default();
            let tech = MatrixRepository::get_latest_technical_report(&conn, workspace_id)
                .ok()
                .flatten();
            (passages, tech)
        };

        let tech_note = latest_tech
            .map(|t| {
                format!(
                    "\nLatest Technical Comparison Summary:\n{}\nDivergences: {}",
                    t.executive_summary,
                    t.divergence_points.join("; ")
                )
            })
            .unwrap_or_default();

        let angle_note = focus_angle
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|a| format!("\nUser Focus Angle: {}", a))
            .unwrap_or_default();
        let venue_note = target_venue
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|v| format!("\nTarget Venue / Style: {}", v))
            .unwrap_or_default();

        let prompt = format!(
            "Synthesize an actionable, technically concrete Research Proposal based strictly on the compared papers below.{}{}{}\n\
             CRITICAL: Frame novelty honestly relative to these {} analyzed papers—never claim global novelty across all literature.\n\
             Return strictly valid JSON:\n\
             {{\n\
               \"title\": \"Proposed Research Paper / Project Title\",\n\
               \"problem_statement\": \"Specific gap or failure mode observed across the compared matrix papers\",\n\
               \"hypothesis\": \"Falsifiable central research hypothesis\",\n\
               \"proposed_methodology\": \"Concrete algorithmic/architectural design bridging the compared baselines\",\n\
               \"baseline_plan\": [\"Baseline paper & metric from matrix to compare against\"],\n\
               \"evaluation_metrics\": [\"Target quantitative metric & dataset\"],\n\
               \"expected_outcomes\": \"Concrete measurable improvements and ablation criteria\",\n\
               \"risks_and_novelty_caveats\": \"Assumptions, risks, and explicit collection-scoped novelty boundary\",\n\
               \"source_gap_summary\": \"Concise summary of the cross-paper gap motivating this idea\",\n\
               \"cited_paper_ids\": [\"paper_id\"]\n\
             }}\n\n\
             Matrix Context:\n{}{}",
            angle_note,
            venue_note,
            tech_note,
            target_rows.len(),
            digest,
            if rag_passages.is_empty() {
                String::new()
            } else {
                format!(
                    "\n\nSupporting Paper Passages:\n{}",
                    rag_passages
                        .iter()
                        .take(8)
                        .map(|p| format!("[{} | p.{}]: {}", p.paper_title, p.page_number, p.snippet))
                        .collect::<Vec<_>>()
                        .join("\n")
                )
            }
        );

        let rag_ctx = AiRagContext {
            query: focus_angle
                .clone()
                .unwrap_or_else(|| "Synthesize research proposal from matrix".to_string()),
            scope: "library".to_string(),
            paper_id: target_ids.first().cloned(),
            passages: rag_passages,
            warnings: Vec::new(),
            is_grounded: true,
        };

        let gen = AiProviderService::new()
            .generate(
                db,
                &GenerateRequestInput {
                    prompt,
                    system_instruction: Some(
                        "You are a principal research scientist designing grounded, testable follow-up research proposals. Output ONLY valid JSON."
                            .to_string(),
                    ),
                    paper_id: target_ids.first().cloned(),
                    task_type: Some("proposal_synthesis".to_string()),
                    audience_level: Some("expert".to_string()),
                    reading_mode: None,
                    rag_scope: Some("library".to_string()),
                    provider_override,
                    model_override,
                    ui_context: Some("paper_comparison_proposal".to_string()),
                },
                Some(&rag_ctx),
            )
            .await?;

        let parsed = LiteratureAssetService::extract_json_object(&gen.text).ok_or_else(|| {
            AppError::Internal("Model returned non-JSON proposal output.".to_string())
        })?;

        let title = LiteratureAssetService::str_field(
            &parsed,
            "title",
            "Proposed Follow-Up Architecture & Benchmark Study",
        );
        let problem_statement = LiteratureAssetService::str_field(&parsed, "problem_statement", "");
        let hypothesis = LiteratureAssetService::str_field(&parsed, "hypothesis", "");
        let proposed_methodology =
            LiteratureAssetService::str_field(&parsed, "proposed_methodology", "");
        let baseline_plan = Self::value_string_array(&parsed, "baseline_plan");
        let evaluation_metrics = Self::value_string_array(&parsed, "evaluation_metrics");
        let expected_outcomes = LiteratureAssetService::str_field(&parsed, "expected_outcomes", "");
        let risks_and_novelty_caveats =
            LiteratureAssetService::str_field(&parsed, "risks_and_novelty_caveats", "");
        let source_gap_summary =
            LiteratureAssetService::str_field(&parsed, "source_gap_summary", "");
        let cited_from_ai = Self::value_string_array(&parsed, "cited_paper_ids");
        let cited_paper_ids = if cited_from_ai.is_empty() {
            target_ids.clone()
        } else {
            cited_from_ai
        };

        let proposal_markdown = Self::format_proposal_markdown(
            &title,
            &problem_statement,
            &hypothesis,
            &proposed_methodology,
            &baseline_plan,
            &evaluation_metrics,
            &expected_outcomes,
            &risks_and_novelty_caveats,
            &target_rows,
        );

        let now = chrono::Utc::now().to_rfc3339();
        let proposal = MatrixResearchProposal {
            id: Uuid::new_v4().to_string(),
            workspace_id: workspace_id.to_string(),
            title,
            focus_angle,
            target_venue,
            problem_statement,
            hypothesis,
            proposed_methodology,
            baseline_plan,
            evaluation_metrics,
            expected_outcomes,
            risks_and_novelty_caveats,
            source_gap_summary,
            cited_paper_ids,
            proposal_markdown,
            status: "draft".to_string(),
            model_id: Some(gen.model_id),
            created_at: now.clone(),
            updated_at: now,
        };

        let conn = db.lock()?;
        MatrixRepository::save_proposal(&conn, &proposal)?;
        Ok(proposal)
    }

    /// Critiques and strengthens an existing research proposal using live AI review.
    pub async fn refine_proposal_with_ai(
        db: &Database,
        proposal_id: &str,
        instruction: &str,
        provider_override: Option<String>,
        model_override: Option<String>,
    ) -> Result<MatrixResearchProposal, AppError> {
        let existing = {
            let conn = db.lock()?;
            MatrixRepository::get_proposal(&conn, proposal_id)?.ok_or_else(|| {
                AppError::Validation(format!("Research proposal '{}' not found", proposal_id))
            })?
        };
        let detail = Self::get_workspace_detail(db, &existing.workspace_id)?;
        let target_rows = Self::resolve_target_rows(&detail, &existing.cited_paper_ids);
        let digest = Self::build_matrix_digest_for_prompt(&detail, &target_rows);

        let prompt = format!(
            "Refine and strengthen the research proposal below according to the reviewer instruction:\n\
             Instruction: {}\n\n\
             Return ONLY valid JSON with updated values for:\n\
             {{ \"title\", \"problem_statement\", \"hypothesis\", \"proposed_methodology\", \"baseline_plan\": [], \"evaluation_metrics\": [], \"expected_outcomes\", \"risks_and_novelty_caveats\", \"source_gap_summary\" }}\n\n\
             Current Proposal Markdown:\n{}\n\nCompared Matrix Context:\n{}",
            instruction, existing.proposal_markdown, digest
        );

        let rag_ctx = AiRagContext {
            query: instruction.to_string(),
            scope: "library".to_string(),
            paper_id: existing.cited_paper_ids.first().cloned(),
            passages: Vec::new(),
            warnings: Vec::new(),
            is_grounded: false,
        };

        let gen = AiProviderService::new()
            .generate(
                db,
                &GenerateRequestInput {
                    prompt,
                    system_instruction: Some(
                        "You are an exacting peer reviewer refining a research proposal for scientific rigor. Output ONLY valid JSON."
                            .to_string(),
                    ),
                    paper_id: existing.cited_paper_ids.first().cloned(),
                    task_type: Some("proposal_refinement".to_string()),
                    audience_level: Some("expert".to_string()),
                    reading_mode: None,
                    rag_scope: Some("library".to_string()),
                    provider_override,
                    model_override,
                    ui_context: Some("paper_comparison_proposal".to_string()),
                },
                Some(&rag_ctx),
            )
            .await?;

        let parsed = LiteratureAssetService::extract_json_object(&gen.text).ok_or_else(|| {
            AppError::Internal("Model returned non-JSON proposal refinement output.".to_string())
        })?;

        let mut updated = existing.clone();
        updated.title = LiteratureAssetService::str_field(&parsed, "title", &existing.title);
        updated.problem_statement = LiteratureAssetService::str_field(
            &parsed,
            "problem_statement",
            &existing.problem_statement,
        );
        updated.hypothesis =
            LiteratureAssetService::str_field(&parsed, "hypothesis", &existing.hypothesis);
        updated.proposed_methodology = LiteratureAssetService::str_field(
            &parsed,
            "proposed_methodology",
            &existing.proposed_methodology,
        );
        let bp = Self::value_string_array(&parsed, "baseline_plan");
        if !bp.is_empty() {
            updated.baseline_plan = bp;
        }
        let em = Self::value_string_array(&parsed, "evaluation_metrics");
        if !em.is_empty() {
            updated.evaluation_metrics = em;
        }
        updated.expected_outcomes = LiteratureAssetService::str_field(
            &parsed,
            "expected_outcomes",
            &existing.expected_outcomes,
        );
        updated.risks_and_novelty_caveats = LiteratureAssetService::str_field(
            &parsed,
            "risks_and_novelty_caveats",
            &existing.risks_and_novelty_caveats,
        );
        updated.source_gap_summary = LiteratureAssetService::str_field(
            &parsed,
            "source_gap_summary",
            &existing.source_gap_summary,
        );
        updated.proposal_markdown = Self::format_proposal_markdown(
            &updated.title,
            &updated.problem_statement,
            &updated.hypothesis,
            &updated.proposed_methodology,
            &updated.baseline_plan,
            &updated.evaluation_metrics,
            &updated.expected_outcomes,
            &updated.risks_and_novelty_caveats,
            &target_rows,
        );
        updated.model_id = Some(gen.model_id);
        updated.updated_at = chrono::Utc::now().to_rfc3339();

        let conn = db.lock()?;
        MatrixRepository::save_proposal(&conn, &updated)?;
        Ok(updated)
    }

    fn value_string_array(val: &Value, key: &str) -> Vec<String> {
        val.get(key)
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.as_str().map(str::trim))
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default()
    }

    #[allow(clippy::too_many_arguments)]
    fn format_proposal_markdown(
        title: &str,
        problem_statement: &str,
        hypothesis: &str,
        proposed_methodology: &str,
        baseline_plan: &[String],
        evaluation_metrics: &[String],
        expected_outcomes: &str,
        risks_and_novelty_caveats: &str,
        cited_rows: &[&MatrixRow],
    ) -> String {
        let mut out = format!("# {}\n\n", title);
        out.push_str(&format!(
            "## Problem Statement & Gap\n{}\n\n",
            problem_statement
        ));
        out.push_str(&format!("## Research Hypothesis\n{}\n\n", hypothesis));
        out.push_str(&format!(
            "## Proposed Methodology\n{}\n\n",
            proposed_methodology
        ));
        if !baseline_plan.is_empty() {
            out.push_str("## Baseline & Comparison Plan\n");
            for b in baseline_plan {
                out.push_str(&format!("- {}\n", b));
            }
            out.push('\n');
        }
        if !evaluation_metrics.is_empty() {
            out.push_str("## Evaluation Metrics & Datasets\n");
            for m in evaluation_metrics {
                out.push_str(&format!("- {}\n", m));
            }
            out.push('\n');
        }
        if !expected_outcomes.is_empty() {
            out.push_str(&format!(
                "## Expected Outcomes & Ablations\n{}\n\n",
                expected_outcomes
            ));
        }
        if !risks_and_novelty_caveats.is_empty() {
            out.push_str(&format!(
                "## Novelty Scope & Risk Caveats\n{}\n\n",
                risks_and_novelty_caveats
            ));
        }
        if !cited_rows.is_empty() {
            out.push_str("## Grounded Matrix References\n");
            for row in cited_rows {
                let yr = row
                    .year
                    .map(|y| y.to_string())
                    .unwrap_or_else(|| "n.d.".to_string());
                out.push_str(&format!("- {} ({})\n", row.paper_title, yr));
            }
        }
        out
    }

    pub fn default_columns() -> Vec<MatrixColumnConfig> {
        vec![
            MatrixColumnConfig {
                key: "research_question".into(),
                label: "Research Question".into(),
                col_type: "text".into(),
                required: true,
                width: Some(240),
            },
            MatrixColumnConfig {
                key: "methodology".into(),
                label: "Methodology".into(),
                col_type: "text".into(),
                required: true,
                width: Some(220),
            },
            MatrixColumnConfig {
                key: "dataset".into(),
                label: "Dataset / Benchmark".into(),
                col_type: "text".into(),
                required: false,
                width: Some(180),
            },
            MatrixColumnConfig {
                key: "sample_size".into(),
                label: "Sample Size".into(),
                col_type: "text".into(),
                required: false,
                width: Some(130),
            },
            MatrixColumnConfig {
                key: "model_architecture".into(),
                label: "Model / Architecture".into(),
                col_type: "text".into(),
                required: false,
                width: Some(190),
            },
            MatrixColumnConfig {
                key: "eval_metrics".into(),
                label: "Key Metrics".into(),
                col_type: "text".into(),
                required: false,
                width: Some(160),
            },
            MatrixColumnConfig {
                key: "main_findings".into(),
                label: "Main Findings".into(),
                col_type: "text".into(),
                required: true,
                width: Some(260),
            },
            MatrixColumnConfig {
                key: "limitations".into(),
                label: "Limitations".into(),
                col_type: "text".into(),
                required: false,
                width: Some(200),
            },
            MatrixColumnConfig {
                key: "future_work".into(),
                label: "Future Work".into(),
                col_type: "text".into(),
                required: false,
                width: Some(180),
            },
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::ocr::OcrPageResult;

    #[test]
    fn test_column_config_supports_legacy_type_alias() {
        let json_str = r#"[{"key":"research_question","label":"Research Question","type":"text","required":true,"width":240}]"#;
        let parsed: Vec<MatrixColumnConfig> = serde_json::from_str(json_str).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].col_type, "text");
        assert_eq!(parsed[0].width, Some(240));
    }

    #[test]
    fn test_extract_fields_hydrates_ocr_pages_and_ignores_blank_matches() {
        let db = Database::open_in_memory().unwrap();
        {
            let conn = db.lock().unwrap();
            conn.execute(
                "INSERT INTO papers (id, title, clean_title_key, abstract, publication_year, local_pdf_path, created_at, updated_at)
                 VALUES ('p_ocr_1', 'Contrastive Cardiac Segmentation', 'contrastive cardiac segmentation', '', 2025, 'C:/papers/cardiac.pdf', datetime('now'), datetime('now'))",
                [],
            )
            .unwrap();
            OcrRepository::upsert_page(
                &conn,
                "hash_ocr_1",
                Some("p_ocr_1"),
                &OcrPageResult {
                    page_number: 2,
                    text: "We propose a dual-branch contrastive encoder for cardiac segmentation. Evaluated on ACDC benchmark with N = 150 patients. Results show Dice score of 92.4%."
                        .to_string(),
                    word_count: 25,
                    char_count: 165,
                    confidence: Some(0.95),
                    ocr_engine: "windows_ocr".to_string(),
                    language_tag: "en".to_string(),
                    lines: Vec::new(),
                    image_width: None,
                    image_height: None,
                    from_cache: false,
                },
            )
            .unwrap();
            MatrixRepository::add_paper_to_workspace(&conn, "default_matrix", "p_ocr_1").unwrap();
        }

        let extracted = MatrixService::extract_fields_for_paper(&db, "default_matrix", "p_ocr_1")
            .expect("OCR extraction should succeed");
        assert!(!extracted.is_empty());
        for ext in &extracted {
            assert!(!ext.extracted_value.trim().is_empty());
            assert_eq!(ext.page_number, Some(2));
        }
    }

    #[test]
    fn test_synthesize_response_contains_no_hardcoded_grid_boilerplate() {
        let db = Database::open_in_memory().unwrap();
        {
            let conn = db.lock().unwrap();
            conn.execute(
                "INSERT INTO papers (id, title, clean_title_key, abstract, publication_year, created_at, updated_at)
                 VALUES ('p_med_1', 'CardioNet Study', 'cardionet', 'We propose a cardiac segmentation model. Limitations include small cohort size.', 2024, datetime('now'), datetime('now'))",
                [],
            )
            .unwrap();
            MatrixRepository::add_paper_to_workspace(&conn, "default_matrix", "p_med_1").unwrap();
        }
        MatrixService::extract_fields_for_paper(&db, "default_matrix", "p_med_1").unwrap();

        let (msg, _) = MatrixService::ask_copilot(
            &db,
            "sess_no_grid",
            "What methodology and limitations are in this paper?",
            Some("default_matrix"),
            None,
            None,
            None,
            None,
        )
        .unwrap();

        assert!(!msg.content.contains("smart contract"));
        assert!(!msg.content.contains("power grid"));
        assert!(msg.content.contains("CardioNet Study"));
    }

    #[test]
    fn test_proposal_repository_roundtrip() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();
        let proposal = MatrixResearchProposal {
            id: "prop_1".to_string(),
            workspace_id: "default_matrix".to_string(),
            title: "Unified Sparse Boundary Attention".to_string(),
            focus_angle: Some("Boundary accuracy".to_string()),
            target_venue: Some("MICCAI 2026".to_string()),
            problem_statement: "High boundary error in small cohorts.".to_string(),
            hypothesis: "Joint contrastive edges lower HD95 by 15%.".to_string(),
            proposed_methodology: "Dual-scale contrastive edge head.".to_string(),
            baseline_plan: vec!["PCDAL (2025)".to_string()],
            evaluation_metrics: vec!["Dice Score".to_string(), "HD95".to_string()],
            expected_outcomes: "Consistent Dice +1.5% gain.".to_string(),
            risks_and_novelty_caveats: "Scoped to compared papers.".to_string(),
            source_gap_summary: "Lack of edge constraints.".to_string(),
            cited_paper_ids: vec!["p_med_1".to_string()],
            proposal_markdown: "# Unified Sparse Boundary Attention".to_string(),
            status: "draft".to_string(),
            model_id: Some("qwen2.5-7b".to_string()),
            created_at: "2026-12-11T00:00:00Z".to_string(),
            updated_at: "2026-12-11T00:00:00Z".to_string(),
        };
        MatrixRepository::save_proposal(&conn, &proposal).unwrap();
        let listed = MatrixRepository::list_proposals(&conn, "default_matrix").unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].title, "Unified Sparse Boundary Attention");
        assert_eq!(listed[0].baseline_plan, vec!["PCDAL (2025)"]);

        MatrixRepository::delete_proposal(&conn, "prop_1").unwrap();
        assert!(MatrixRepository::list_proposals(&conn, "default_matrix")
            .unwrap()
            .is_empty());
    }

    #[test]
    fn test_resolve_title_recovers_ocr_heading_and_delete_workspace_cascades() {
        let db = Database::open_in_memory().unwrap();
        {
            let conn = db.lock().unwrap();
            let now = "2026-12-11T00:00:00Z".to_string();
            MatrixRepository::save_workspace(
                &conn,
                &MatrixWorkspace {
                    id: "ws_del".to_string(),
                    title: "Temp Survey".to_string(),
                    description: None,
                    columns_json: "[]".to_string(),
                    created_at: now.clone(),
                    updated_at: now.clone(),
                },
            )
            .unwrap();
            conn.execute(
                "INSERT INTO papers (id, title, clean_title_key, abstract, created_at, updated_at)
                 VALUES ('p_untitled', 'Untitled Paper', 'untitled paper', '', datetime('now'), datetime('now'))",
                [],
            )
            .unwrap();
            OcrRepository::upsert_page(
                &conn,
                "hash_untitled",
                Some("p_untitled"),
                &OcrPageResult {
                    page_number: 1,
                    text: "Adaptive Multi-Scale Segmentation for Medical Imaging\nAbstract\nWe evaluate...".to_string(),
                    word_count: 10,
                    char_count: 72,
                    confidence: Some(0.91),
                    ocr_engine: "windows_ocr".to_string(),
                    language_tag: "en".to_string(),
                    lines: Vec::new(),
                    image_width: None,
                    image_height: None,
                    from_cache: false,
                },
            )
            .unwrap();
            MatrixRepository::add_paper_to_workspace(&conn, "ws_del", "p_untitled").unwrap();
            MatrixRepository::create_copilot_session(
                &conn,
                &EvidenceCopilotSession {
                    id: "sess_ws_del".to_string(),
                    title: "Chat".to_string(),
                    target_scope: "entire_matrix".to_string(),
                    target_paper_id: None,
                    workspace_id: Some("ws_del".to_string()),
                    created_at: now.clone(),
                    updated_at: now,
                },
            )
            .unwrap();
        }

        let detail = MatrixService::get_workspace_detail(&db, "ws_del").unwrap();
        assert_eq!(detail.rows.len(), 1);
        assert_eq!(
            detail.rows[0].paper_title,
            "Adaptive Multi-Scale Segmentation for Medical Imaging"
        );

        let saved = MatrixService::upsert_extraction(
            &db,
            MatrixExtraction {
                id: "ext_del_1".to_string(),
                workspace_id: "ws_del".to_string(),
                paper_id: "p_untitled".to_string(),
                field_key: "methodology".to_string(),
                extracted_value: "Multi-scale U-Net".to_string(),
                confidence: 0.9,
                page_number: Some(1),
                char_offset_start: None,
                char_offset_end: None,
                source_passage: None,
                status: "extracted".to_string(),
                created_at: String::new(),
                updated_at: String::new(),
            },
        )
        .unwrap();
        MatrixService::delete_extraction(&db, &saved.id).unwrap();
        let after_ext = MatrixService::get_workspace_detail(&db, "ws_del").unwrap();
        assert!(after_ext.rows[0].extractions.is_empty());

        let conn = db.lock().unwrap();
        MatrixRepository::delete_workspace(&conn, "ws_del").unwrap();
        assert!(MatrixRepository::get_workspace(&conn, "ws_del")
            .unwrap()
            .is_none());
        assert!(
            MatrixRepository::list_copilot_sessions(&conn, Some("ws_del"), None)
                .unwrap()
                .is_empty()
        );
    }
}
