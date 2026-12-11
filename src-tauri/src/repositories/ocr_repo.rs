use chrono::Utc;
use rusqlite::{params, Connection, Result};
use uuid::Uuid;

use crate::domain::ocr::{
    OcrEngineMode, OcrJobSummary, OcrPageResult, OcrSettings, OcrTextLine, PaperOcrCandidate,
};
use crate::repositories::SettingsRepository;

pub struct OcrRepository;

impl OcrRepository {
    pub fn load_settings(conn: &Connection) -> Result<OcrSettings> {
        let mut settings = OcrSettings::default();

        if let Some(v) = SettingsRepository::get(conn, "ocr_enabled")? {
            settings.enabled = !v.trim().eq_ignore_ascii_case("false");
        }
        if let Some(v) = SettingsRepository::get(conn, "ocr_auto_on_scanned")? {
            settings.auto_on_scanned = !v.trim().eq_ignore_ascii_case("false");
        }
        if let Some(v) = SettingsRepository::get(conn, "ocr_engine_mode")? {
            settings.engine_mode = OcrEngineMode::from_str_lossy(&v).as_str().to_string();
        }
        if let Some(v) = SettingsRepository::get(conn, "ocr_language")? {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                settings.language = trimmed.to_string();
            }
        }
        if let Some(v) = SettingsRepository::get(conn, "ocr_max_pages")? {
            if let Ok(parsed) = v.trim().parse::<u32>() {
                settings.max_pages = parsed.clamp(1, 500);
            }
        }
        if let Some(v) = SettingsRepository::get(conn, "ocr_render_dpi")? {
            if let Ok(parsed) = v.trim().parse::<u32>() {
                settings.render_dpi = parsed.clamp(100, 400);
            }
        }
        if let Some(v) = SettingsRepository::get(conn, "ocr_tesseract_path")? {
            let trimmed = v.trim().to_string();
            settings.tesseract_path = (!trimmed.is_empty()).then_some(trimmed);
        }

        Ok(settings)
    }

    pub fn save_settings(conn: &Connection, input: &OcrSettings) -> Result<OcrSettings> {
        let normalized = OcrSettings {
            enabled: input.enabled,
            auto_on_scanned: input.auto_on_scanned,
            engine_mode: OcrEngineMode::from_str_lossy(&input.engine_mode)
                .as_str()
                .to_string(),
            language: if input.language.trim().is_empty() {
                "en-US".to_string()
            } else {
                input.language.trim().to_string()
            },
            max_pages: input.max_pages.clamp(1, 500),
            render_dpi: input.render_dpi.clamp(100, 400),
            tesseract_path: input
                .tesseract_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string),
        };

        SettingsRepository::set(
            conn,
            "ocr_enabled",
            if normalized.enabled { "true" } else { "false" },
        )?;
        SettingsRepository::set(
            conn,
            "ocr_auto_on_scanned",
            if normalized.auto_on_scanned {
                "true"
            } else {
                "false"
            },
        )?;
        SettingsRepository::set(conn, "ocr_engine_mode", &normalized.engine_mode)?;
        SettingsRepository::set(conn, "ocr_language", &normalized.language)?;
        SettingsRepository::set(conn, "ocr_max_pages", &normalized.max_pages.to_string())?;
        SettingsRepository::set(conn, "ocr_render_dpi", &normalized.render_dpi.to_string())?;
        SettingsRepository::set(
            conn,
            "ocr_tesseract_path",
            normalized.tesseract_path.as_deref().unwrap_or(""),
        )?;

        Ok(normalized)
    }

    pub fn upsert_page(
        conn: &Connection,
        file_hash: &str,
        paper_id: Option<&str>,
        page: &OcrPageResult,
    ) -> Result<()> {
        let lines_json = if page.lines.is_empty() {
            None
        } else {
            serde_json::to_string(&page.lines).ok()
        };
        let now = Utc::now().to_rfc3339();
        let word_count = page.text.split_whitespace().count() as i64;
        let char_count = page.text.chars().count() as i64;
        let id = Uuid::new_v4().to_string();

        conn.execute(
            "INSERT INTO pdf_ocr_pages (
                id, file_hash, paper_id, page_number, text, word_count, char_count,
                confidence, ocr_engine, language_tag, ocr_lines_json,
                image_width, image_height, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)
             ON CONFLICT(file_hash, page_number, ocr_engine) DO UPDATE SET
                paper_id = COALESCE(excluded.paper_id, pdf_ocr_pages.paper_id),
                text = excluded.text,
                word_count = excluded.word_count,
                char_count = excluded.char_count,
                confidence = excluded.confidence,
                language_tag = excluded.language_tag,
                ocr_lines_json = excluded.ocr_lines_json,
                image_width = excluded.image_width,
                image_height = excluded.image_height,
                updated_at = excluded.updated_at",
            params![
                id,
                file_hash,
                paper_id,
                page.page_number,
                page.text,
                word_count,
                char_count,
                page.confidence,
                page.ocr_engine,
                page.language_tag,
                lines_json,
                page.image_width,
                page.image_height,
                now,
            ],
        )?;
        Ok(())
    }

    /// Loads cached OCR pages for a SHA-256 `file_hash`, selecting the highest-quality
    /// cached entry per `page_number`.
    pub fn get_cached_pages_by_hash(
        conn: &Connection,
        file_hash: &str,
    ) -> Result<Vec<OcrPageResult>> {
        let mut stmt = conn.prepare(
            "SELECT page_number, text, word_count, char_count, confidence,
                    ocr_engine, language_tag, ocr_lines_json, image_width, image_height
             FROM pdf_ocr_pages
             WHERE file_hash = ?1
             ORDER BY page_number ASC, COALESCE(confidence, 0.5) DESC, updated_at DESC",
        )?;

        let rows = stmt.query_map(params![file_hash], |row| {
            let lines_raw: Option<String> = row.get(7)?;
            let lines: Vec<OcrTextLine> = lines_raw
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            Ok(OcrPageResult {
                page_number: row.get(0)?,
                text: row.get(1)?,
                word_count: row.get(2)?,
                char_count: row.get(3)?,
                confidence: row.get(4)?,
                ocr_engine: row.get(5)?,
                language_tag: row.get(6)?,
                lines,
                image_width: row.get(8)?,
                image_height: row.get(9)?,
                from_cache: true,
            })
        })?;

        let mut deduped: Vec<OcrPageResult> = Vec::new();
        let mut last_page: Option<i64> = None;
        for row in rows {
            let item = row?;
            if last_page == Some(item.page_number) {
                continue;
            }
            last_page = Some(item.page_number);
            deduped.push(item);
        }
        Ok(deduped)
    }

    pub fn get_cached_pages_by_paper(
        conn: &Connection,
        paper_id: &str,
    ) -> Result<Vec<OcrPageResult>> {
        let mut stmt = conn.prepare(
            "SELECT page_number, text, word_count, char_count, confidence,
                    ocr_engine, language_tag, ocr_lines_json, image_width, image_height
             FROM pdf_ocr_pages
             WHERE paper_id = ?1
             ORDER BY page_number ASC, COALESCE(confidence, 0.5) DESC, updated_at DESC",
        )?;

        let rows = stmt.query_map(params![paper_id], |row| {
            let lines_raw: Option<String> = row.get(7)?;
            let lines: Vec<OcrTextLine> = lines_raw
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            Ok(OcrPageResult {
                page_number: row.get(0)?,
                text: row.get(1)?,
                word_count: row.get(2)?,
                char_count: row.get(3)?,
                confidence: row.get(4)?,
                ocr_engine: row.get(5)?,
                language_tag: row.get(6)?,
                lines,
                image_width: row.get(8)?,
                image_height: row.get(9)?,
                from_cache: true,
            })
        })?;

        let mut deduped: Vec<OcrPageResult> = Vec::new();
        let mut last_page: Option<i64> = None;
        for row in rows {
            let item = row?;
            if last_page == Some(item.page_number) {
                continue;
            }
            last_page = Some(item.page_number);
            deduped.push(item);
        }
        Ok(deduped)
    }

    pub fn link_hash_pages_to_paper(
        conn: &Connection,
        file_hash: &str,
        paper_id: &str,
    ) -> Result<usize> {
        conn.execute(
            "UPDATE pdf_ocr_pages SET paper_id = ?1, updated_at = datetime('now')
             WHERE file_hash = ?2 AND (paper_id IS NULL OR paper_id = '')",
            params![paper_id, file_hash],
        )
    }

    pub fn create_job(conn: &Connection, job: &OcrJobSummary) -> Result<()> {
        conn.execute(
            "INSERT INTO ocr_jobs (
                id, paper_id, file_hash, file_path, file_name, status, engine_mode,
                engine_used, language_tag, total_pages, completed_pages, failed_pages,
                avg_confidence, error_message, started_at, completed_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
            params![
                job.id,
                job.paper_id,
                job.file_hash,
                job.file_path,
                job.file_name,
                job.status,
                job.engine_mode,
                job.engine_used,
                job.language_tag,
                job.total_pages,
                job.completed_pages,
                job.failed_pages,
                job.avg_confidence,
                job.error_message,
                job.started_at,
                job.completed_at,
                job.created_at,
                job.updated_at,
            ],
        )?;
        Ok(())
    }

    pub fn update_job(conn: &Connection, job: &OcrJobSummary) -> Result<()> {
        conn.execute(
            "UPDATE ocr_jobs SET
                file_hash = COALESCE(?2, file_hash),
                status = ?3,
                engine_used = COALESCE(?4, engine_used),
                total_pages = ?5,
                completed_pages = ?6,
                failed_pages = ?7,
                avg_confidence = ?8,
                error_message = ?9,
                started_at = COALESCE(?10, started_at),
                completed_at = ?11,
                updated_at = ?12
             WHERE id = ?1",
            params![
                job.id,
                job.file_hash,
                job.status,
                job.engine_used,
                job.total_pages,
                job.completed_pages,
                job.failed_pages,
                job.avg_confidence,
                job.error_message,
                job.started_at,
                job.completed_at,
                job.updated_at,
            ],
        )?;
        Ok(())
    }

    pub fn list_jobs(conn: &Connection, limit: u32) -> Result<Vec<OcrJobSummary>> {
        let mut stmt = conn.prepare(
            "SELECT id, paper_id, file_hash, file_path, file_name, status, engine_mode,
                    engine_used, language_tag, total_pages, completed_pages, failed_pages,
                    avg_confidence, error_message, started_at, completed_at, created_at, updated_at
             FROM ocr_jobs
             ORDER BY created_at DESC
             LIMIT ?1",
        )?;

        let rows = stmt.query_map(params![limit.clamp(1, 200)], |row| {
            Ok(OcrJobSummary {
                id: row.get(0)?,
                paper_id: row.get(1)?,
                file_hash: row.get(2)?,
                file_path: row.get(3)?,
                file_name: row.get(4)?,
                status: row.get(5)?,
                engine_mode: row.get(6)?,
                engine_used: row.get(7)?,
                language_tag: row.get(8)?,
                total_pages: row.get(9)?,
                completed_pages: row.get(10)?,
                failed_pages: row.get(11)?,
                avg_confidence: row.get(12)?,
                error_message: row.get(13)?,
                started_at: row.get(14)?,
                completed_at: row.get(15)?,
                created_at: row.get(16)?,
                updated_at: row.get(17)?,
            })
        })?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn list_papers_needing_ocr(
        conn: &Connection,
        limit: u32,
    ) -> Result<Vec<PaperOcrCandidate>> {
        let mut stmt = conn.prepare(
            "SELECT
                p.id,
                p.title,
                p.local_pdf_path,
                p.content_hash,
                COALESCE((
                    SELECT pf.page_count FROM paper_files pf
                    WHERE pf.paper_id = p.id
                    ORDER BY pf.is_primary DESC, pf.created_at DESC
                    LIMIT 1
                ), 0) AS page_count,
                (SELECT COUNT(*) FROM ai_paper_chunks c WHERE c.paper_id = p.id) AS chunk_cnt,
                (SELECT COUNT(DISTINCT page_number) FROM pdf_ocr_pages o
                 WHERE o.paper_id = p.id OR (p.content_hash IS NOT NULL AND o.file_hash = p.content_hash)) AS ocr_cnt
             FROM papers p
             WHERE p.local_pdf_path IS NOT NULL
               AND TRIM(p.local_pdf_path) != ''
               AND (
                   (SELECT COUNT(*) FROM ai_paper_chunks c WHERE c.paper_id = p.id) = 0
                   OR EXISTS (
                       SELECT 1 FROM paper_files pf
                       WHERE pf.paper_id = p.id AND pf.verification_status = 'no_text'
                   )
               )
             ORDER BY p.updated_at DESC
             LIMIT ?1",
        )?;

        let rows = stmt.query_map(params![limit.clamp(1, 500)], |row| {
            Ok(PaperOcrCandidate {
                paper_id: row.get(0)?,
                title: row.get(1)?,
                local_pdf_path: row.get(2)?,
                content_hash: row.get(3)?,
                page_count: row.get(4)?,
                rag_chunks_count: row.get(5)?,
                cached_ocr_pages: row.get(6)?,
            })
        })?;

        let mut items = Vec::new();
        for r in rows {
            items.push(r?);
        }
        Ok(items)
    }

    pub fn clear_cache(conn: &Connection, paper_id: Option<&str>) -> Result<usize> {
        match paper_id {
            Some(pid) => conn.execute(
                "DELETE FROM pdf_ocr_pages WHERE paper_id = ?1",
                params![pid],
            ),
            None => conn.execute("DELETE FROM pdf_ocr_pages", []),
        }
    }

    pub fn cache_metrics(conn: &Connection) -> Result<(i64, i64)> {
        let pages: i64 = conn.query_row("SELECT COUNT(*) FROM pdf_ocr_pages", [], |r| r.get(0))?;
        let files: i64 = conn.query_row(
            "SELECT COUNT(DISTINCT file_hash) FROM pdf_ocr_pages",
            [],
            |r| r.get(0),
        )?;
        Ok((pages, files))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;
    use crate::domain::ocr::{OcrBoundingBox, OcrTextLine};

    #[test]
    fn test_save_and_load_settings_normalizes_and_clamps() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();

        let input = OcrSettings {
            enabled: false,
            auto_on_scanned: false,
            engine_mode: "unknown_mode".to_string(),
            language: "   ".to_string(),
            max_pages: 9999,
            render_dpi: 25,
            tesseract_path: Some("  C:/Program Files/Tesseract-OCR/tesseract.exe  ".to_string()),
        };

        let saved = OcrRepository::save_settings(&conn, &input).unwrap();
        assert!(!saved.enabled);
        assert!(!saved.auto_on_scanned);
        assert_eq!(saved.engine_mode, OcrEngineMode::HybridAuto.as_str());
        assert_eq!(saved.language, "en-US");
        assert_eq!(saved.max_pages, 500);
        assert_eq!(saved.render_dpi, 100);
        assert_eq!(
            saved.tesseract_path.as_deref(),
            Some("C:/Program Files/Tesseract-OCR/tesseract.exe")
        );

        let loaded = OcrRepository::load_settings(&conn).unwrap();
        assert_eq!(loaded.engine_mode, saved.engine_mode);
        assert_eq!(loaded.max_pages, 500);
        assert_eq!(loaded.render_dpi, 100);
        assert_eq!(loaded.language, "en-US");
    }

    #[test]
    fn test_upsert_page_dedupe_metrics_clear_and_candidates() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();

        conn.execute(
            "INSERT INTO papers (id, title, clean_title_key, local_pdf_path, is_open_access, has_file, is_saved, created_at, updated_at)
             VALUES
               ('paper_ocr_1', 'Scanned Paper A', 'scanned paper a', 'C:/pdfs/a.pdf', 1, 1, 1, datetime('now'), datetime('now')),
               ('paper_ocr_2', 'Scanned Paper B', 'scanned paper b', 'C:/pdfs/b.pdf', 1, 1, 1, datetime('now'), datetime('now'))",
            [],
        )
        .unwrap();

        let page_v1 = OcrPageResult {
            page_number: 1,
            text: "Fig. 1 Overview of framework.".to_string(),
            word_count: 5,
            char_count: 29,
            confidence: Some(0.92),
            ocr_engine: "winrt_ocr".to_string(),
            language_tag: "en-US".to_string(),
            lines: vec![OcrTextLine {
                text: "Fig. 1 Overview of framework.".to_string(),
                bbox: OcrBoundingBox {
                    left: 0.1,
                    top: 0.35,
                    width: 0.38,
                    height: 0.04,
                },
                confidence: Some(0.92),
            }],
            image_width: Some(1200),
            image_height: Some(1600),
            from_cache: false,
        };
        OcrRepository::upsert_page(&conn, "hash_a", Some("paper_ocr_1"), &page_v1).unwrap();

        let page_v2 = OcrPageResult {
            page_number: 1,
            text: "Fig. 1 Overview of the contrastive framework.".to_string(),
            word_count: 7,
            char_count: 45,
            confidence: Some(0.97),
            ocr_engine: "pdfjs_canvas".to_string(),
            language_tag: "en-US".to_string(),
            lines: vec![OcrTextLine {
                text: "Fig. 1 Overview of the contrastive framework.".to_string(),
                bbox: OcrBoundingBox {
                    left: 0.08,
                    top: 0.34,
                    width: 0.4,
                    height: 0.04,
                },
                confidence: Some(0.97),
            }],
            image_width: Some(1200),
            image_height: Some(1600),
            from_cache: false,
        };
        OcrRepository::upsert_page(&conn, "hash_a", Some("paper_ocr_1"), &page_v2).unwrap();

        let paper_b_page = OcrPageResult {
            page_number: 1,
            text: "Equation (1) L = x + y".to_string(),
            word_count: 6,
            char_count: 22,
            confidence: Some(0.90),
            ocr_engine: "winrt_ocr".to_string(),
            language_tag: "en-US".to_string(),
            lines: vec![],
            image_width: Some(1000),
            image_height: Some(1400),
            from_cache: false,
        };
        OcrRepository::upsert_page(&conn, "hash_b", Some("paper_ocr_2"), &paper_b_page).unwrap();

        let cached_hash = OcrRepository::get_cached_pages_by_hash(&conn, "hash_a").unwrap();
        assert_eq!(cached_hash.len(), 1);
        assert_eq!(cached_hash[0].lines.len(), 1);
        assert!(cached_hash[0].text.contains("contrastive"));

        let cached_paper = OcrRepository::get_cached_pages_by_paper(&conn, "paper_ocr_1").unwrap();
        assert_eq!(cached_paper.len(), 1);
        assert_eq!(cached_paper[0].ocr_engine, "pdfjs_canvas");

        // Re-upserting the same engine updates in place via ON CONFLICT(file_hash, page_number, ocr_engine)
        let mut page_v2_update = page_v2.clone();
        page_v2_update.text = "Fig. 1 Overview of the updated contrastive framework.".to_string();
        OcrRepository::upsert_page(&conn, "hash_a", Some("paper_ocr_1"), &page_v2_update).unwrap();

        let (pages_count, files_count) = OcrRepository::cache_metrics(&conn).unwrap();
        assert_eq!((pages_count, files_count), (3, 2));

        let candidates = OcrRepository::list_papers_needing_ocr(&conn, 20).unwrap();
        assert_eq!(candidates.len(), 2);

        let cleared = OcrRepository::clear_cache(&conn, Some("paper_ocr_1")).unwrap();
        assert_eq!(cleared, 2);

        let (after_pages, after_files) = OcrRepository::cache_metrics(&conn).unwrap();
        assert_eq!((after_pages, after_files), (1, 1));
    }
}
