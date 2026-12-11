use chrono::Utc;
use rusqlite::{params, Connection, Result};
use uuid::Uuid;

use crate::domain::pdf_workspace::{
    DownloadJob, PaperPdfInfo, PdfAvailabilityStatus, PdfCandidate, ReaderState,
};

/// Bibliographic context loaded from SQLite to guide multi-phase PDF resolution.
#[derive(Debug, Clone)]
pub struct PaperResolutionContext {
    pub paper_id: String,
    pub title: String,
    pub canonical_doi: Option<String>,
    pub primary_landing_url: Option<String>,
    pub pdf_url: Option<String>,
    pub local_pdf_path: Option<String>,
    pub is_open_access: bool,
    pub authors: Vec<String>,
    pub publication_year: Option<i32>,
}

/// Persistent retrieval stage & cached resolution record backed by `retrieval_state`.
#[derive(Debug, Clone)]
pub struct RetrievalStateRecord {
    pub paper_id: String,
    pub query_hash: Option<String>,
    pub stage: String,
    pub candidates_json: String,
    pub last_attempt: String,
    pub retry_count: i64,
    pub next_eligible_retry: Option<String>,
    pub error_code: Option<String>,
    pub is_terminal: bool,
    pub expires_at: String,
    pub created_at: String,
    pub updated_at: String,
}

/// Cached canonical DOI resolution payload backed by `doi_cache`.
#[derive(Debug, Clone)]
pub struct DoiCacheRecord {
    pub doi: String,
    pub canonical_doi: String,
    pub is_valid: bool,
    pub metadata_json: Option<String>,
    pub last_verified_at: String,
    pub expires_at: String,
}

pub struct PdfWorkspaceRepository;

impl PdfWorkspaceRepository {
    // ------------------------------------------------------------------------
    // Download Jobs
    // ------------------------------------------------------------------------

    pub fn create_download_job(conn: &Connection, job: &DownloadJob) -> Result<()> {
        conn.execute(
            "INSERT INTO download_jobs (
                id, paper_id, paper_title, url, source_id, status,
                bytes_downloaded, total_bytes, progress_percent,
                stage_message, error_message, destination_path,
                sha256_hash, retry_count, created_at, updated_at,
                speed_bps, started_at, completed_at, error_category,
                version_type, identity_status, identity_score, identity_notes
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24)",
            params![
                job.id,
                job.paper_id,
                job.paper_title,
                job.url,
                job.source_id,
                job.status,
                job.bytes_downloaded as i64,
                job.total_bytes as i64,
                job.progress_percent,
                job.stage_message,
                job.error_message,
                job.destination_path,
                job.sha256_hash,
                job.retry_count as i32,
                job.created_at,
                job.updated_at,
                job.speed_bps.map(|s| s as i64).unwrap_or(0),
                job.started_at,
                job.completed_at,
                job.error_category,
                job.version_type,
                job.identity_status,
                job.identity_score,
                job.identity_notes,
            ],
        )?;
        Ok(())
    }

    pub fn update_download_job(conn: &Connection, job: &DownloadJob) -> Result<()> {
        conn.execute(
            "UPDATE download_jobs SET
                status = ?1,
                bytes_downloaded = ?2,
                total_bytes = ?3,
                progress_percent = ?4,
                stage_message = ?5,
                error_message = ?6,
                destination_path = ?7,
                sha256_hash = ?8,
                retry_count = ?9,
                updated_at = ?10,
                speed_bps = ?11,
                started_at = ?12,
                completed_at = ?13,
                error_category = ?14,
                version_type = ?15,
                identity_status = ?16,
                identity_score = ?17,
                identity_notes = ?18
            WHERE id = ?19",
            params![
                job.status,
                job.bytes_downloaded as i64,
                job.total_bytes as i64,
                job.progress_percent,
                job.stage_message,
                job.error_message,
                job.destination_path,
                job.sha256_hash,
                job.retry_count as i32,
                job.updated_at,
                job.speed_bps.map(|s| s as i64).unwrap_or(0),
                job.started_at,
                job.completed_at,
                job.error_category,
                job.version_type,
                job.identity_status,
                job.identity_score,
                job.identity_notes,
                job.id,
            ],
        )?;
        Ok(())
    }

    pub fn get_download_job(conn: &Connection, id: &str) -> Result<Option<DownloadJob>> {
        let mut stmt = conn.prepare(
            "SELECT id, paper_id, paper_title, url, source_id, status,
                    bytes_downloaded, total_bytes, progress_percent,
                    stage_message, error_message, destination_path,
                    sha256_hash, retry_count, created_at, updated_at,
                    speed_bps, started_at, completed_at, error_category,
                    version_type, identity_status, identity_score, identity_notes
             FROM download_jobs
             WHERE id = ?1",
        )?;

        let mut rows = stmt.query([id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(Self::map_download_job_row(row)?))
        } else {
            Ok(None)
        }
    }

    pub fn get_active_download_for_paper(
        conn: &Connection,
        paper_id: &str,
    ) -> Result<Option<DownloadJob>> {
        let mut stmt = conn.prepare(
            "SELECT id, paper_id, paper_title, url, source_id, status,
                    bytes_downloaded, total_bytes, progress_percent,
                    stage_message, error_message, destination_path,
                    sha256_hash, retry_count, created_at, updated_at,
                    speed_bps, started_at, completed_at, error_category,
                    version_type, identity_status, identity_score, identity_notes
             FROM download_jobs
             WHERE paper_id = ?1 AND status IN ('queued', 'resolving', 'downloading', 'validating', 'verifying_identity')
             ORDER BY created_at DESC
             LIMIT 1",
        )?;

        let mut rows = stmt.query([paper_id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(Self::map_download_job_row(row)?))
        } else {
            Ok(None)
        }
    }

    pub fn list_download_jobs(conn: &Connection, limit: u32) -> Result<Vec<DownloadJob>> {
        let mut stmt = conn.prepare(
            "SELECT id, paper_id, paper_title, url, source_id, status,
                    bytes_downloaded, total_bytes, progress_percent,
                    stage_message, error_message, destination_path,
                    sha256_hash, retry_count, created_at, updated_at,
                    speed_bps, started_at, completed_at, error_category,
                    version_type, identity_status, identity_score, identity_notes
             FROM download_jobs
             ORDER BY created_at DESC
             LIMIT ?1",
        )?;

        let rows = stmt.query_map([limit as i64], Self::map_download_job_row)?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn clear_completed_download_jobs(conn: &Connection) -> Result<usize> {
        let count = conn.execute(
            "DELETE FROM download_jobs WHERE status IN ('completed', 'cancelled')",
            [],
        )?;
        Ok(count)
    }

    pub fn delete_download_job(conn: &Connection, id: &str) -> Result<usize> {
        let count = conn.execute("DELETE FROM download_jobs WHERE id = ?1", [id])?;
        Ok(count)
    }

    pub fn recover_interrupted_jobs(conn: &Connection) -> Result<usize> {
        let now = Utc::now().to_rfc3339();
        let count = conn.execute(
            "UPDATE download_jobs
             SET status = 'failed',
                 stage_message = 'Interrupted by application restart',
                 error_message = 'Process terminated before download completed',
                 error_category = 'interrupted',
                 completed_at = ?1,
                 updated_at = ?1
             WHERE status IN ('downloading', 'queued', 'resolving', 'validating', 'verifying_identity')",
            params![now],
        )?;
        Ok(count)
    }

    fn map_download_job_row(row: &rusqlite::Row) -> Result<DownloadJob> {
        let bytes_dl: i64 = row.get(6)?;
        let bytes_tot: i64 = row.get(7)?;
        let retries: i32 = row.get(13)?;
        let speed: Option<i64> = row.get(16)?;

        Ok(DownloadJob {
            id: row.get(0)?,
            paper_id: row.get(1)?,
            paper_title: row.get(2)?,
            url: row.get(3)?,
            source_id: row.get(4)?,
            status: row.get(5)?,
            bytes_downloaded: bytes_dl as u64,
            total_bytes: bytes_tot as u64,
            progress_percent: row.get(8)?,
            stage_message: row.get(9)?,
            error_message: row.get(10)?,
            destination_path: row.get(11)?,
            sha256_hash: row.get(12)?,
            retry_count: retries as u32,
            created_at: row.get(14)?,
            updated_at: row.get(15)?,
            speed_bps: speed.map(|s| s.max(0) as u64),
            started_at: row.get(17)?,
            completed_at: row.get(18)?,
            error_category: row.get(19)?,
            version_type: row.get(20)?,
            identity_status: row.get(21)?,
            identity_score: row.get(22)?,
            identity_notes: row.get(23)?,
        })
    }

    // ------------------------------------------------------------------------
    // PDF Candidates
    // ------------------------------------------------------------------------

    pub fn save_pdf_candidate(conn: &Connection, candidate: &PdfCandidate) -> Result<()> {
        conn.execute(
            "INSERT INTO pdf_candidates (
                id, paper_id, url, provider_id, source_type,
                access_status, evidence_notes, last_checked_at, created_at,
                version_type, identity_status, identity_score, provenance_json
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                candidate.id,
                candidate.paper_id,
                candidate.url,
                candidate.provider_id,
                candidate.source_type,
                candidate.access_status.as_str(),
                candidate.evidence_notes,
                candidate.last_checked_at,
                candidate.created_at,
                candidate.version_type,
                candidate.identity_status,
                candidate.identity_score,
                candidate.provenance_json,
            ],
        )?;
        Ok(())
    }

    pub fn get_pdf_candidates(conn: &Connection, paper_id: &str) -> Result<Vec<PdfCandidate>> {
        let mut stmt = conn.prepare(
            "SELECT id, paper_id, url, provider_id, source_type,
                    access_status, evidence_notes, last_checked_at, created_at,
                    version_type, identity_status, identity_score, provenance_json
             FROM pdf_candidates
             WHERE paper_id = ?1
             ORDER BY created_at DESC",
        )?;

        let rows = stmt.query_map([paper_id], |row| {
            let status_str: String = row.get(5)?;
            let status = PdfAvailabilityStatus::from_db_str(&status_str);

            Ok(PdfCandidate {
                id: row.get(0)?,
                paper_id: row.get(1)?,
                url: row.get(2)?,
                provider_id: row.get(3)?,
                source_type: row.get(4)?,
                access_status: status,
                evidence_notes: row.get(6)?,
                last_checked_at: row.get(7)?,
                created_at: row.get(8)?,
                version_type: row.get(9)?,
                identity_status: row.get(10)?,
                identity_score: row.get(11)?,
                provenance_json: row.get(12)?,
            })
        })?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    /// Replaces the stored resolution candidates for `paper_id` so stale entries do not accumulate.
    pub fn replace_pdf_candidates(
        conn: &Connection,
        paper_id: &str,
        candidates: &[PdfCandidate],
    ) -> Result<()> {
        conn.execute("DELETE FROM pdf_candidates WHERE paper_id = ?1", [paper_id])?;
        for candidate in candidates {
            Self::save_pdf_candidate(conn, candidate)?;
        }
        Ok(())
    }

    /// Returns candidate PDFs ordered by verification status, score, and recency,
    /// filtering out URLs known to be restricted or permanently failed.
    pub fn get_ranked_download_candidates(
        conn: &Connection,
        paper_id: &str,
    ) -> Result<Vec<PdfCandidate>> {
        let mut candidates = Self::get_pdf_candidates(conn, paper_id)?;
        candidates.retain(|c| {
            !matches!(
                c.access_status,
                PdfAvailabilityStatus::AccessRestricted
                    | PdfAvailabilityStatus::AuthenticationRequired
                    | PdfAvailabilityStatus::RestrictedOrSubscription
                    | PdfAvailabilityStatus::BlockedByPolicy
                    | PdfAvailabilityStatus::FailedPermanent
                    | PdfAvailabilityStatus::NotFound
            )
        });
        candidates.sort_by(|a, b| {
            let rank = |status: PdfAvailabilityStatus| -> u8 {
                match status {
                    PdfAvailabilityStatus::VerifiedOpenAccess => 3,
                    PdfAvailabilityStatus::VerifiedAuthorizedAccess => 2,
                    PdfAvailabilityStatus::OpenAccessAvailable => 1,
                    _ => 0,
                }
            };
            rank(b.access_status)
                .cmp(&rank(a.access_status))
                .then_with(|| {
                    b.identity_score
                        .unwrap_or(0.0)
                        .partial_cmp(&a.identity_score.unwrap_or(0.0))
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
        });
        Ok(candidates)
    }

    /// Fetches full bibliographic context (including authors and year) needed for PDF resolution.
    pub fn get_paper_resolution_context(
        conn: &Connection,
        paper_id: &str,
    ) -> Result<PaperResolutionContext> {
        let (
            title,
            canonical_doi,
            primary_landing_url,
            pdf_url,
            local_pdf_path,
            is_open_access,
            publication_year,
        ) = conn.query_row(
            "SELECT title, canonical_doi, primary_landing_url, pdf_url, local_pdf_path, is_open_access, publication_year
             FROM papers WHERE id = ?1",
            [paper_id],
            |row| {
                let oa_int: i64 = row.get(5)?;
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    oa_int > 0,
                    row.get::<_, Option<i32>>(6)?,
                ))
            },
        )?;

        let mut authors = Vec::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT a.full_name FROM paper_authors pa
             JOIN authors a ON pa.author_id = a.id
             WHERE pa.paper_id = ?1
             ORDER BY pa.author_order ASC",
        ) {
            if let Ok(rows) = stmt.query_map([paper_id], |r| r.get::<_, String>(0)) {
                for a in rows.flatten() {
                    authors.push(a);
                }
            }
        }

        Ok(PaperResolutionContext {
            paper_id: paper_id.to_string(),
            title,
            canonical_doi,
            primary_landing_url,
            pdf_url,
            local_pdf_path,
            is_open_access,
            authors,
            publication_year,
        })
    }

    // ------------------------------------------------------------------------
    // Retrieval State & DOI Cache (IMARE Cache Layer)
    // ------------------------------------------------------------------------

    pub fn get_retrieval_state(
        conn: &Connection,
        paper_id: &str,
    ) -> Result<Option<RetrievalStateRecord>> {
        let mut stmt = conn.prepare(
            "SELECT paper_id, query_hash, stage, candidates_json, last_attempt,
                    retry_count, next_eligible_retry, error_code, is_terminal,
                    expires_at, created_at, updated_at
             FROM retrieval_state
             WHERE paper_id = ?1",
        )?;

        let mut rows = stmt.query([paper_id])?;
        if let Some(row) = rows.next()? {
            let term_int: i64 = row.get(8)?;
            Ok(Some(RetrievalStateRecord {
                paper_id: row.get(0)?,
                query_hash: row.get(1)?,
                stage: row.get(2)?,
                candidates_json: row.get(3)?,
                last_attempt: row.get(4)?,
                retry_count: row.get(5)?,
                next_eligible_retry: row.get(6)?,
                error_code: row.get(7)?,
                is_terminal: term_int > 0,
                expires_at: row.get(9)?,
                created_at: row.get(10)?,
                updated_at: row.get(11)?,
            }))
        } else {
            Ok(None)
        }
    }

    pub fn upsert_retrieval_state(conn: &Connection, record: &RetrievalStateRecord) -> Result<()> {
        conn.execute(
            "INSERT INTO retrieval_state (
                paper_id, query_hash, stage, candidates_json, last_attempt,
                retry_count, next_eligible_retry, error_code, is_terminal,
                expires_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(paper_id) DO UPDATE SET
                query_hash = excluded.query_hash,
                stage = excluded.stage,
                candidates_json = excluded.candidates_json,
                last_attempt = excluded.last_attempt,
                retry_count = excluded.retry_count,
                next_eligible_retry = excluded.next_eligible_retry,
                error_code = excluded.error_code,
                is_terminal = excluded.is_terminal,
                expires_at = excluded.expires_at,
                updated_at = excluded.updated_at",
            params![
                record.paper_id,
                record.query_hash,
                record.stage,
                record.candidates_json,
                record.last_attempt,
                record.retry_count,
                record.next_eligible_retry,
                record.error_code,
                if record.is_terminal { 1i64 } else { 0i64 },
                record.expires_at,
                record.created_at,
                record.updated_at,
            ],
        )?;
        Ok(())
    }

    pub fn invalidate_retrieval_state(conn: &Connection, paper_id: &str) -> Result<()> {
        conn.execute(
            "DELETE FROM retrieval_state WHERE paper_id = ?1",
            [paper_id],
        )?;
        Ok(())
    }

    pub fn get_doi_cache(conn: &Connection, doi: &str) -> Result<Option<DoiCacheRecord>> {
        let mut stmt = conn.prepare(
            "SELECT doi, canonical_doi, is_valid, metadata_json, last_verified_at, expires_at
             FROM doi_cache
             WHERE doi = ?1",
        )?;
        let mut rows = stmt.query([doi])?;
        if let Some(row) = rows.next()? {
            let valid_int: i64 = row.get(2)?;
            Ok(Some(DoiCacheRecord {
                doi: row.get(0)?,
                canonical_doi: row.get(1)?,
                is_valid: valid_int > 0,
                metadata_json: row.get(3)?,
                last_verified_at: row.get(4)?,
                expires_at: row.get(5)?,
            }))
        } else {
            Ok(None)
        }
    }

    pub fn upsert_doi_cache(conn: &Connection, record: &DoiCacheRecord) -> Result<()> {
        conn.execute(
            "INSERT INTO doi_cache (
                doi, canonical_doi, is_valid, metadata_json, last_verified_at, expires_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(doi) DO UPDATE SET
                canonical_doi = excluded.canonical_doi,
                is_valid = excluded.is_valid,
                metadata_json = excluded.metadata_json,
                last_verified_at = excluded.last_verified_at,
                expires_at = excluded.expires_at",
            params![
                record.doi,
                record.canonical_doi,
                if record.is_valid { 1i64 } else { 0i64 },
                record.metadata_json,
                record.last_verified_at,
                record.expires_at,
            ],
        )?;
        Ok(())
    }

    // ------------------------------------------------------------------------
    // Reader State
    // ------------------------------------------------------------------------

    pub fn save_reader_state(conn: &Connection, state: &ReaderState) -> Result<()> {
        conn.execute(
            "INSERT INTO reader_state (paper_id, file_id, last_page, zoom_level, rotation, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(paper_id) DO UPDATE SET
                file_id = excluded.file_id,
                last_page = excluded.last_page,
                zoom_level = excluded.zoom_level,
                rotation = excluded.rotation,
                updated_at = excluded.updated_at",
            params![
                state.paper_id,
                state.file_id,
                state.last_page as i64,
                state.zoom_level,
                state.rotation,
                state.updated_at,
            ],
        )?;
        Ok(())
    }

    pub fn get_reader_state(conn: &Connection, paper_id: &str) -> Result<Option<ReaderState>> {
        let mut stmt = conn.prepare(
            "SELECT paper_id, file_id, last_page, zoom_level, rotation, updated_at
             FROM reader_state
             WHERE paper_id = ?1",
        )?;

        let mut rows = stmt.query([paper_id])?;
        if let Some(row) = rows.next()? {
            let last_page: i64 = row.get(2)?;
            Ok(Some(ReaderState {
                paper_id: row.get(0)?,
                file_id: row.get(1)?,
                last_page: last_page as u32,
                zoom_level: row.get(3)?,
                rotation: row.get(4)?,
                updated_at: row.get(5)?,
            }))
        } else {
            Ok(None)
        }
    }

    // ------------------------------------------------------------------------
    // Link Downloaded PDF to Paper Record & paper_files
    // ------------------------------------------------------------------------

    pub fn attach_downloaded_file(
        conn: &Connection,
        paper_id: &str,
        file_path: &str,
        file_name: &str,
        byte_size: u64,
        sha256_hash: &str,
        page_count: Option<i32>,
        version_type: Option<&str>,
        identity_status: Option<&str>,
        identity_score: Option<f64>,
        identity_notes: Option<&str>,
    ) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let file_id = Uuid::new_v4().to_string();

        // 1. Mark existing files for this paper as non-primary
        conn.execute(
            "UPDATE paper_files SET is_primary = 0 WHERE paper_id = ?1",
            [paper_id],
        )?;

        // 2. Insert into paper_files
        conn.execute(
            "INSERT INTO paper_files (
                id, paper_id, file_path, file_name, mime_type,
                byte_size, sha256_hash, verification_status,
                page_count, is_primary, verified_at, created_at, updated_at,
                version_type, identity_status, identity_score, identity_notes
            ) VALUES (?1, ?2, ?3, ?4, 'application/pdf', ?5, ?6, 'verified', ?7, 1, ?8, ?8, ?8, ?9, ?10, ?11, ?12)",
            params![
                file_id,
                paper_id,
                file_path,
                file_name,
                byte_size as i64,
                sha256_hash,
                page_count,
                now,
                version_type.unwrap_or("unknown_version"),
                identity_status.unwrap_or("unknown"),
                identity_score.unwrap_or(0.0),
                identity_notes,
            ],
        )?;

        // 3. Update papers table
        conn.execute(
            "UPDATE papers SET
                has_file = 1,
                local_pdf_path = ?1,
                content_hash = ?2,
                pdf_version_type = ?3,
                pdf_identity_status = ?4,
                pdf_identity_score = ?5,
                is_saved = CASE WHEN merged_into_id IS NULL THEN 1 ELSE is_saved END,
                updated_at = ?6
             WHERE id = ?7",
            params![
                file_path,
                sha256_hash,
                version_type.unwrap_or("unknown_version"),
                identity_status.unwrap_or("unknown"),
                identity_score.unwrap_or(0.0),
                now,
                paper_id,
            ],
        )?;

        Ok(())
    }

    // ------------------------------------------------------------------------
    // Get Consolidated Paper PDF Info
    // ------------------------------------------------------------------------

    pub fn get_paper_pdf_info(conn: &Connection, paper_id: &str) -> Result<PaperPdfInfo> {
        // Query primary file
        let mut file_stmt = conn.prepare(
            "SELECT id, file_path, file_name, byte_size, sha256_hash,
                    verification_status, page_count, version_type, identity_status, identity_score
             FROM paper_files
             WHERE paper_id = ?1
             ORDER BY is_primary DESC, created_at DESC
             LIMIT 1",
        )?;

        let primary_file = file_stmt
            .query_row([paper_id], |row| {
                let size: i64 = row.get(3)?;
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    size as u64,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, Option<i32>>(6)?,
                    row.get::<_, Option<String>>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, Option<f64>>(9)?,
                ))
            })
            .ok();

        // Query paper record fallback
        let mut paper_stmt = conn.prepare(
            "SELECT local_pdf_path, content_hash, pdf_url, has_file, pdf_version_type, pdf_identity_status, pdf_identity_score FROM papers WHERE id = ?1",
        )?;

        let (
            legacy_path,
            legacy_hash,
            download_url,
            has_file_flag,
            leg_version,
            leg_identity,
            leg_score,
        ) = paper_stmt
            .query_row([paper_id], |row| {
                let flag: i64 = row.get(3)?;
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    flag > 0,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<f64>>(6)?,
                ))
            })
            .unwrap_or((None, None, None, false, None, None, None));

        // Query reader state
        let reader_state = Self::get_reader_state(conn, paper_id).unwrap_or(None);

        let (
            file_id,
            has_local_file,
            file_name,
            byte_size,
            sha256_hash,
            verification_status,
            page_count,
            version_type,
            identity_status,
            identity_score,
        ) = if let Some((
            f_id,
            f_path,
            f_name,
            f_size,
            f_hash,
            f_status,
            f_pages,
            f_ver,
            f_id_stat,
            f_score,
        )) = primary_file
        {
            let exists = std::path::Path::new(&f_path).exists();
            (
                Some(f_id),
                exists,
                Some(f_name),
                Some(f_size),
                f_hash,
                f_status,
                f_pages,
                f_ver,
                f_id_stat,
                f_score,
            )
        } else if let Some(path) = legacy_path {
            let exists = std::path::Path::new(&path).exists();
            let name = std::path::Path::new(&path)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "document.pdf".to_string());
            (
                None,
                exists,
                Some(name),
                None,
                legacy_hash,
                if exists {
                    "verified".to_string()
                } else {
                    "missing".to_string()
                },
                None,
                leg_version,
                leg_identity,
                leg_score,
            )
        } else {
            (
                None,
                has_file_flag,
                None,
                None,
                None,
                "not_downloaded".to_string(),
                None,
                None,
                None,
                None,
            )
        };

        let is_text_indexed: bool = if let Some(ref fid) = file_id {
            conn.query_row(
                "SELECT COUNT(*) FROM doc_text_fts WHERE file_id = ?1",
                [fid],
                |r| r.get::<_, i64>(0),
            )
            .map(|c| c > 0)
            .unwrap_or(false)
        } else {
            false
        };

        // Determine availability status
        let access_status = if has_local_file {
            PdfAvailabilityStatus::Downloaded
        } else if let Ok(Some(active_job)) = Self::get_active_download_for_paper(conn, paper_id) {
            if active_job.status == "downloading" {
                PdfAvailabilityStatus::Downloading
            } else {
                PdfAvailabilityStatus::DownloadQueued
            }
        } else if download_url.is_some() {
            PdfAvailabilityStatus::OpenAccessAvailable
        } else {
            PdfAvailabilityStatus::Unknown
        };

        Ok(PaperPdfInfo {
            paper_id: paper_id.to_string(),
            file_id,
            has_local_file,
            file_name,
            byte_size,
            sha256_hash,
            verification_status,
            page_count,
            is_text_indexed,
            last_page: reader_state.as_ref().map(|s| s.last_page).unwrap_or(1),
            zoom_level: reader_state.as_ref().map(|s| s.zoom_level).unwrap_or(1.0),
            rotation: reader_state.as_ref().map(|s| s.rotation).unwrap_or(0),
            access_status,
            download_url,
            version_type,
            identity_status,
            identity_score,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;

    fn insert_test_paper(conn: &Connection, id: &str, title: &str) {
        conn.execute(
            "INSERT INTO papers (id, title, clean_title_key, created_at, updated_at) VALUES (?1, ?2, ?3, datetime('now'), datetime('now'))",
            rusqlite::params![id, title, title.to_lowercase()],
        )
        .unwrap();
    }

    #[test]
    fn test_pdf_workspace_download_job_lifecycle() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();

        insert_test_paper(&conn, "paper-1", "Quantum Computation");

        let job = DownloadJob {
            id: "job-1".to_string(),
            paper_id: "paper-1".to_string(),
            paper_title: "Quantum Computation".to_string(),
            url: "https://arxiv.org/pdf/quant-ph/0000001.pdf".to_string(),
            source_id: "arxiv".to_string(),
            status: "downloading".to_string(),
            bytes_downloaded: 1024,
            total_bytes: 2048,
            progress_percent: 50.0,
            stage_message: "Transferring...".to_string(),
            error_message: None,
            destination_path: None,
            sha256_hash: None,
            retry_count: 0,
            speed_bps: Some(0),
            started_at: None,
            completed_at: None,
            error_category: None,
            version_type: Some("preprint".to_string()),
            identity_status: Some("verified_match".to_string()),
            identity_score: Some(0.95),
            identity_notes: Some("arXiv preprint verified".to_string()),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:01Z".to_string(),
        };

        // Create
        PdfWorkspaceRepository::create_download_job(&conn, &job).unwrap();

        // Get
        let fetched = PdfWorkspaceRepository::get_download_job(&conn, "job-1")
            .unwrap()
            .expect("Job should exist");
        assert_eq!(fetched.paper_title, "Quantum Computation");
        assert_eq!(fetched.status, "downloading");

        // Recover interrupted (downloading -> failed_retryable)
        let recovered = PdfWorkspaceRepository::recover_interrupted_jobs(&conn).unwrap();
        assert_eq!(recovered, 1);

        let recovered_job = PdfWorkspaceRepository::get_download_job(&conn, "job-1")
            .unwrap()
            .unwrap();
        assert_eq!(recovered_job.status, "failed");
        assert!(recovered_job.stage_message.contains("Interrupted"));
    }

    #[test]
    fn test_pdf_candidate_persistence() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();

        insert_test_paper(&conn, "paper-123", "Deep Learning Foundations");

        let candidate = PdfCandidate {
            id: "cand-1".to_string(),
            paper_id: "paper-123".to_string(),
            url: "https://example.org/paper.pdf".to_string(),
            provider_id: "unpaywall".to_string(),
            source_type: "open_access_resolver".to_string(),
            access_status: PdfAvailabilityStatus::OpenAccessAvailable,
            evidence_notes: Some("License: CC-BY".to_string()),
            version_type: Some("published_version".to_string()),
            identity_status: Some("verified_match".to_string()),
            identity_score: Some(0.98),
            provenance_json: Some("{\"source\":\"unpaywall\"}".to_string()),
            last_checked_at: "2026-01-01T00:00:00Z".to_string(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
        };

        PdfWorkspaceRepository::save_pdf_candidate(&conn, &candidate).unwrap();
        let list = PdfWorkspaceRepository::get_pdf_candidates(&conn, "paper-123").unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].url, "https://example.org/paper.pdf");
        assert_eq!(
            list[0].access_status,
            PdfAvailabilityStatus::OpenAccessAvailable
        );
    }

    #[test]
    fn test_reader_state_persistence() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();

        insert_test_paper(&conn, "paper-456", "Transformer Architectures");

        let state = ReaderState {
            paper_id: "paper-456".to_string(),
            file_id: None,
            last_page: 7,
            zoom_level: 1.25,
            rotation: 90,
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        };

        PdfWorkspaceRepository::save_reader_state(&conn, &state).unwrap();
        let retrieved = PdfWorkspaceRepository::get_reader_state(&conn, "paper-456")
            .unwrap()
            .expect("Reader state should be saved");
        assert_eq!(retrieved.last_page, 7);
        assert_eq!(retrieved.zoom_level, 1.25);
        assert_eq!(retrieved.rotation, 90);
    }

    #[test]
    fn test_attach_downloaded_file_marks_unmerged_stub_as_saved() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();

        conn.execute(
            "INSERT INTO papers (id, title, clean_title_key, is_saved, created_at, updated_at)
             VALUES ('stub-dl-1', 'Downloaded Stub Paper', 'downloaded stub paper', 0, datetime('now'), datetime('now'))",
            [],
        )
        .unwrap();

        PdfWorkspaceRepository::attach_downloaded_file(
            &conn,
            "stub-dl-1",
            "/tmp/stub-dl-1.pdf",
            "stub-dl-1.pdf",
            1024,
            "sha256-test-hash",
            Some(12),
            Some("preprint"),
            Some("verified_match"),
            Some(1.0),
            None,
        )
        .unwrap();

        let (has_file, is_saved): (bool, bool) = conn
            .query_row(
                "SELECT has_file, is_saved FROM papers WHERE id = 'stub-dl-1'",
                [],
                |row| Ok((row.get::<_, i32>(0)? == 1, row.get::<_, i32>(1)? == 1)),
            )
            .unwrap();
        assert!(has_file);
        assert!(is_saved);
    }

    #[test]
    fn test_retrieval_state_and_doi_cache_roundtrip() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();
        insert_test_paper(&conn, "paper-cache-1", "Contrastive Cardiac Segmentation");

        let rec = RetrievalStateRecord {
            paper_id: "paper-cache-1".to_string(),
            query_hash: Some("hash-1".to_string()),
            stage: "ranked".to_string(),
            candidates_json: "{\"status\":\"access_restricted\"}".to_string(),
            last_attempt: "2026-12-11T00:00:00Z".to_string(),
            retry_count: 1,
            next_eligible_retry: None,
            error_code: Some("access_restricted".to_string()),
            is_terminal: false,
            expires_at: "2099-01-01T00:00:00Z".to_string(),
            created_at: "2026-12-11T00:00:00Z".to_string(),
            updated_at: "2026-12-11T00:00:00Z".to_string(),
        };
        PdfWorkspaceRepository::upsert_retrieval_state(&conn, &rec).unwrap();
        let loaded = PdfWorkspaceRepository::get_retrieval_state(&conn, "paper-cache-1")
            .unwrap()
            .expect("retrieval_state should exist");
        assert_eq!(loaded.stage, "ranked");
        assert_eq!(loaded.retry_count, 1);

        PdfWorkspaceRepository::invalidate_retrieval_state(&conn, "paper-cache-1").unwrap();
        assert!(
            PdfWorkspaceRepository::get_retrieval_state(&conn, "paper-cache-1")
                .unwrap()
                .is_none()
        );

        let doi_rec = DoiCacheRecord {
            doi: "10.1109/icicml.2025.001".to_string(),
            canonical_doi: "10.1109/icicml.2025.001".to_string(),
            is_valid: true,
            metadata_json: Some("{\"is_oa\":false}".to_string()),
            last_verified_at: "2026-12-11T00:00:00Z".to_string(),
            expires_at: "2099-01-01T00:00:00Z".to_string(),
        };
        PdfWorkspaceRepository::upsert_doi_cache(&conn, &doi_rec).unwrap();
        let loaded_doi = PdfWorkspaceRepository::get_doi_cache(&conn, "10.1109/icicml.2025.001")
            .unwrap()
            .expect("doi_cache should exist");
        assert!(loaded_doi.is_valid);
    }

    #[test]
    fn test_ranked_download_candidates_excludes_restricted_and_prefers_verified() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();
        insert_test_paper(&conn, "paper-rank-1", "Ranked Paper");

        let restricted = PdfCandidate {
            id: "c-res".to_string(),
            paper_id: "paper-rank-1".to_string(),
            url: "https://publisher.example.com/paywall.pdf".to_string(),
            provider_id: "canonical_wiley".to_string(),
            source_type: "canonical_open_access".to_string(),
            access_status: PdfAvailabilityStatus::AccessRestricted,
            evidence_notes: None,
            version_type: Some("published_version".to_string()),
            identity_status: Some("unknown".to_string()),
            identity_score: Some(0.0),
            provenance_json: None,
            last_checked_at: "2026-12-11T00:00:00Z".to_string(),
            created_at: "2026-12-11T00:00:02Z".to_string(),
        };
        let verified = PdfCandidate {
            id: "c-ver".to_string(),
            paper_id: "paper-rank-1".to_string(),
            url: "https://arxiv.org/pdf/2501.00001.pdf".to_string(),
            provider_id: "arxiv_mirror".to_string(),
            source_type: "open_access_preprint_mirror".to_string(),
            access_status: PdfAvailabilityStatus::VerifiedOpenAccess,
            evidence_notes: None,
            version_type: Some("preprint".to_string()),
            identity_status: Some("verified_match".to_string()),
            identity_score: Some(92.0),
            provenance_json: None,
            last_checked_at: "2026-12-11T00:00:00Z".to_string(),
            created_at: "2026-12-11T00:00:01Z".to_string(),
        };
        PdfWorkspaceRepository::replace_pdf_candidates(
            &conn,
            "paper-rank-1",
            &[restricted, verified],
        )
        .unwrap();

        let ranked =
            PdfWorkspaceRepository::get_ranked_download_candidates(&conn, "paper-rank-1").unwrap();
        assert_eq!(ranked.len(), 1);
        assert_eq!(ranked[0].id, "c-ver");
    }
}
