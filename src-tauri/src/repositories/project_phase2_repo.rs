use chrono::Utc;
use rusqlite::{params, Connection};
use uuid::Uuid;

use crate::domain::project_phase2::*;
use crate::errors::AppError;
use crate::repositories::ProjectRepository;

pub struct ProjectPhase2Repository;

impl ProjectPhase2Repository {
    // -------------------------------------------------------------------------
    // Project Research Profile (Step 3 Constraints)
    // -------------------------------------------------------------------------

    pub fn get_research_profile(
        conn: &Connection,
        project_id: &str,
    ) -> Result<Option<ProjectResearchProfile>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT project_id, academic_level, experience_level, programming_language,
                    available_duration_days, available_hardware, dataset_availability,
                    publication_goal, budget_tier, intended_output, updated_at
             FROM project_research_profiles
             WHERE project_id = ?1",
        )?;
        let mut rows = stmt.query(params![project_id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(ProjectResearchProfile {
                project_id: row.get(0)?,
                academic_level: row.get(1)?,
                experience_level: row.get(2)?,
                programming_language: row.get(3)?,
                available_duration_days: row.get(4)?,
                available_hardware: row.get(5)?,
                dataset_availability: row.get(6)?,
                publication_goal: row.get(7)?,
                budget_tier: row.get(8)?,
                intended_output: row.get(9)?,
                updated_at: row.get(10)?,
            }))
        } else {
            Ok(None)
        }
    }

    pub fn upsert_research_profile(
        conn: &Connection,
        input: &UpsertResearchProfileInput,
    ) -> Result<ProjectResearchProfile, AppError> {
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO project_research_profiles (
                project_id, academic_level, experience_level, programming_language,
                available_duration_days, available_hardware, dataset_availability,
                publication_goal, budget_tier, intended_output, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(project_id) DO UPDATE SET
                academic_level = excluded.academic_level,
                experience_level = excluded.experience_level,
                programming_language = excluded.programming_language,
                available_duration_days = excluded.available_duration_days,
                available_hardware = excluded.available_hardware,
                dataset_availability = excluded.dataset_availability,
                publication_goal = excluded.publication_goal,
                budget_tier = excluded.budget_tier,
                intended_output = excluded.intended_output,
                updated_at = excluded.updated_at",
            params![
                input.project_id,
                input.academic_level,
                input.experience_level,
                input.programming_language,
                input.available_duration_days,
                input.available_hardware,
                input.dataset_availability,
                input.publication_goal,
                input.budget_tier,
                input.intended_output,
                now,
            ],
        )?;
        Ok(ProjectResearchProfile {
            project_id: input.project_id.clone(),
            academic_level: input.academic_level.clone(),
            experience_level: input.experience_level.clone(),
            programming_language: input.programming_language.clone(),
            available_duration_days: input.available_duration_days,
            available_hardware: input.available_hardware.clone(),
            dataset_availability: input.dataset_availability.clone(),
            publication_goal: input.publication_goal.clone(),
            budget_tier: input.budget_tier.clone(),
            intended_output: input.intended_output.clone(),
            updated_at: now,
        })
    }

    // -------------------------------------------------------------------------
    // Project-Local Paper Screening (separate from global reading_status)
    // -------------------------------------------------------------------------

    pub fn update_paper_screening(
        conn: &Connection,
        project_id: &str,
        paper_id: &str,
        screening_status: &str,
    ) -> Result<(), AppError> {
        let valid = matches!(
            screening_status,
            "undecided" | "include" | "maybe" | "exclude"
        );
        if !valid {
            return Err(AppError::coded(
                "INVALID_SCREENING_STATUS",
                format!("Unsupported screening status: {}", screening_status),
                false,
            ));
        }
        let changed = conn.execute(
            "UPDATE project_papers SET screening_status = ?1 WHERE project_id = ?2 AND paper_id = ?3",
            params![screening_status, project_id, paper_id],
        )?;
        if changed == 0 {
            return Err(AppError::coded(
                "NOT_FOUND",
                "Paper is not linked to this project.",
                false,
            ));
        }
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Topic Candidates
    // -------------------------------------------------------------------------

    pub fn list_topic_candidates(
        conn: &Connection,
        project_id: Option<&str>,
        session_key: Option<&str>,
    ) -> Result<Vec<TopicCandidate>, AppError> {
        let (sql, p_val): (&str, Option<String>) = if let Some(pid) = project_id {
            (
                "SELECT id, project_id, session_key, title, research_question, problem_statement,
                        proposed_solution, gap_note, difficulty, estimated_days, required_data,
                        hardware_needs, limitations, supporting_sources_json, status, created_at
                 FROM project_topic_candidates WHERE project_id = ?1 ORDER BY created_at DESC",
                Some(pid.to_string()),
            )
        } else if let Some(sk) = session_key {
            (
                "SELECT id, project_id, session_key, title, research_question, problem_statement,
                        proposed_solution, gap_note, difficulty, estimated_days, required_data,
                        hardware_needs, limitations, supporting_sources_json, status, created_at
                 FROM project_topic_candidates WHERE session_key = ?1 ORDER BY created_at DESC",
                Some(sk.to_string()),
            )
        } else {
            (
                "SELECT id, project_id, session_key, title, research_question, problem_statement,
                        proposed_solution, gap_note, difficulty, estimated_days, required_data,
                        hardware_needs, limitations, supporting_sources_json, status, created_at
                 FROM project_topic_candidates ORDER BY created_at DESC LIMIT 50",
                None,
            )
        };

        let mut stmt = conn.prepare(sql)?;
        let mapper = |row: &rusqlite::Row<'_>| {
            let src_json: String = row.get(13)?;
            let sources: Vec<TopicSupportingSource> =
                serde_json::from_str(&src_json).unwrap_or_default();
            Ok(TopicCandidate {
                id: row.get(0)?,
                project_id: row.get(1)?,
                session_key: row.get(2)?,
                title: row.get(3)?,
                research_question: row.get(4)?,
                problem_statement: row.get(5)?,
                proposed_solution: row.get(6)?,
                gap_note: row.get(7)?,
                difficulty: row.get(8)?,
                estimated_days: row.get(9)?,
                required_data: row.get(10)?,
                hardware_needs: row.get(11)?,
                limitations: row.get(12)?,
                supporting_sources: sources,
                status: row.get(14)?,
                created_at: row.get(15)?,
            })
        };

        let mut list = Vec::new();
        if let Some(val) = p_val {
            for r in stmt.query_map(params![val], mapper)? {
                list.push(r?);
            }
        } else {
            for r in stmt.query_map([], mapper)? {
                list.push(r?);
            }
        }
        Ok(list)
    }

    pub fn save_topic_candidate(
        conn: &Connection,
        input: &SaveTopicCandidateInput,
    ) -> Result<TopicCandidate, AppError> {
        let id = input
            .id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("topic_{}", Uuid::new_v4()));
        let session_key = input
            .session_key
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "wizard".to_string());
        let status = match input.status.as_deref() {
            Some("shortlisted") => "shortlisted",
            Some("selected") => "selected",
            Some("dismissed") => "dismissed",
            _ => "suggested",
        };
        let now = Utc::now().to_rfc3339();
        let src_json = serde_json::to_string(&input.supporting_sources)?;

        conn.execute(
            "INSERT INTO project_topic_candidates (
                id, project_id, session_key, title, research_question, problem_statement,
                proposed_solution, gap_note, difficulty, estimated_days, required_data,
                hardware_needs, limitations, supporting_sources_json, status, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
             ON CONFLICT(id) DO UPDATE SET
                project_id = excluded.project_id,
                title = excluded.title,
                research_question = excluded.research_question,
                problem_statement = excluded.problem_statement,
                proposed_solution = excluded.proposed_solution,
                gap_note = excluded.gap_note,
                difficulty = excluded.difficulty,
                estimated_days = excluded.estimated_days,
                required_data = excluded.required_data,
                hardware_needs = excluded.hardware_needs,
                limitations = excluded.limitations,
                supporting_sources_json = excluded.supporting_sources_json,
                status = excluded.status",
            params![
                id,
                input.project_id,
                session_key,
                input.title.trim(),
                input.research_question.as_deref().unwrap_or(""),
                input.problem_statement.as_deref().unwrap_or(""),
                input.proposed_solution.as_deref().unwrap_or(""),
                input.gap_note.as_deref().unwrap_or(""),
                input.difficulty.as_deref().unwrap_or("Intermediate"),
                input.estimated_days,
                input.required_data.as_deref().unwrap_or(""),
                input.hardware_needs.as_deref().unwrap_or(""),
                input.limitations.as_deref().unwrap_or(""),
                src_json,
                status,
                now,
            ],
        )?;

        Ok(TopicCandidate {
            id,
            project_id: input.project_id.clone(),
            session_key,
            title: input.title.trim().to_string(),
            research_question: input.research_question.clone().unwrap_or_default(),
            problem_statement: input.problem_statement.clone().unwrap_or_default(),
            proposed_solution: input.proposed_solution.clone().unwrap_or_default(),
            gap_note: input.gap_note.clone().unwrap_or_default(),
            difficulty: input
                .difficulty
                .clone()
                .unwrap_or_else(|| "Intermediate".to_string()),
            estimated_days: input.estimated_days,
            required_data: input.required_data.clone().unwrap_or_default(),
            hardware_needs: input.hardware_needs.clone().unwrap_or_default(),
            limitations: input.limitations.clone().unwrap_or_default(),
            supporting_sources: input.supporting_sources.clone(),
            status: status.to_string(),
            created_at: now,
        })
    }

    pub fn delete_topic_candidate(conn: &Connection, id: &str) -> Result<(), AppError> {
        conn.execute(
            "DELETE FROM project_topic_candidates WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Structured Per-Project Evidence Records
    // -------------------------------------------------------------------------

    pub fn list_evidence(
        conn: &Connection,
        project_id: &str,
    ) -> Result<Vec<ProjectEvidenceRecord>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT e.id, e.project_id, e.paper_id, p.title, e.evidence_type,
                    e.page_number, e.section_label, e.quoted_text, e.interpretation,
                    e.tags_json, e.source_version, e.created_at, e.updated_at
             FROM project_evidence_records e
             LEFT JOIN papers p ON e.paper_id = p.id
             WHERE e.project_id = ?1
             ORDER BY e.created_at DESC",
        )?;
        let rows = stmt.query_map(params![project_id], |row| {
            let tags_json: String = row.get(9)?;
            let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
            Ok(ProjectEvidenceRecord {
                id: row.get(0)?,
                project_id: row.get(1)?,
                paper_id: row.get(2)?,
                paper_title: row.get(3)?,
                evidence_type: row.get(4)?,
                page_number: row.get(5)?,
                section_label: row.get(6)?,
                quoted_text: row.get(7)?,
                interpretation: row.get(8)?,
                tags,
                source_version: row.get(10)?,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        })?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn create_evidence(
        conn: &Connection,
        input: &CreateEvidenceInput,
    ) -> Result<ProjectEvidenceRecord, AppError> {
        if input.quoted_text.trim().is_empty() {
            return Err(AppError::coded(
                "VALIDATION_ERROR",
                "Evidence quotation or statement cannot be empty.",
                false,
            ));
        }
        let ev_type = match input.evidence_type.as_deref() {
            Some("paraphrase") => "paraphrase",
            Some("ai_interpretation") => "ai_interpretation",
            _ => "exact_quote",
        };
        let id = format!("ev_{}", Uuid::new_v4());
        let now = Utc::now().to_rfc3339();
        let tags = input.tags.clone().unwrap_or_default();
        let tags_json = serde_json::to_string(&tags)?;

        conn.execute(
            "INSERT INTO project_evidence_records (
                id, project_id, paper_id, evidence_type, page_number, section_label,
                quoted_text, interpretation, tags_json, source_version, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                id,
                input.project_id,
                input.paper_id,
                ev_type,
                input.page_number,
                input.section_label,
                input.quoted_text.trim(),
                input.interpretation,
                tags_json,
                input.source_version,
                now,
                now,
            ],
        )?;
        let _ = ProjectRepository::log_activity(
            conn,
            &input.project_id,
            "evidence_saved",
            "Saved project evidence record",
            input.section_label.as_deref(),
        );
        let paper_title: Option<String> = conn
            .query_row(
                "SELECT title FROM papers WHERE id = ?1",
                params![input.paper_id],
                |r| r.get(0),
            )
            .ok();
        Ok(ProjectEvidenceRecord {
            id,
            project_id: input.project_id.clone(),
            paper_id: input.paper_id.clone(),
            paper_title,
            evidence_type: ev_type.to_string(),
            page_number: input.page_number,
            section_label: input.section_label.clone(),
            quoted_text: input.quoted_text.trim().to_string(),
            interpretation: input.interpretation.clone(),
            tags,
            source_version: input.source_version.clone(),
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn update_evidence(conn: &Connection, input: &UpdateEvidenceInput) -> Result<(), AppError> {
        let ev_type = match input.evidence_type.as_deref() {
            Some("paraphrase") => "paraphrase",
            Some("ai_interpretation") => "ai_interpretation",
            _ => "exact_quote",
        };
        let tags_json = serde_json::to_string(&input.tags.clone().unwrap_or_default())?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE project_evidence_records
             SET evidence_type = ?1, page_number = ?2, section_label = ?3,
                 quoted_text = ?4, interpretation = ?5, tags_json = ?6,
                 source_version = ?7, updated_at = ?8
             WHERE id = ?9",
            params![
                ev_type,
                input.page_number,
                input.section_label,
                input.quoted_text.trim(),
                input.interpretation,
                tags_json,
                input.source_version,
                now,
                input.id,
            ],
        )?;
        Ok(())
    }

    pub fn delete_evidence(conn: &Connection, id: &str) -> Result<(), AppError> {
        conn.execute(
            "DELETE FROM project_evidence_records WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Study & Experiment Log
    // -------------------------------------------------------------------------

    pub fn list_experiments(
        conn: &Connection,
        project_id: &str,
    ) -> Result<Vec<ProjectExperimentRecord>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, task_id, title, protocol_summary, dataset_name,
                    parameters_json, metrics_json, notes, status, created_at, updated_at
             FROM project_experiment_records
             WHERE project_id = ?1
             ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map(params![project_id], |row| {
            Ok(ProjectExperimentRecord {
                id: row.get(0)?,
                project_id: row.get(1)?,
                task_id: row.get(2)?,
                title: row.get(3)?,
                protocol_summary: row.get(4)?,
                dataset_name: row.get(5)?,
                parameters_json: row.get(6)?,
                metrics_json: row.get(7)?,
                notes: row.get(8)?,
                status: row.get(9)?,
                created_at: row.get(10)?,
                updated_at: row.get(11)?,
            })
        })?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn upsert_experiment(
        conn: &Connection,
        input: &UpsertExperimentInput,
    ) -> Result<ProjectExperimentRecord, AppError> {
        if input.title.trim().is_empty() {
            return Err(AppError::coded(
                "VALIDATION_ERROR",
                "Experiment/study record title cannot be empty.",
                false,
            ));
        }
        let id = input
            .id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("exp_{}", Uuid::new_v4()));
        let status = match input.status.as_deref() {
            Some("running") => "running",
            Some("completed") => "completed",
            Some("discarded") => "discarded",
            _ => "planned",
        };
        let now = Utc::now().to_rfc3339();
        let params_json = input
            .parameters_json
            .clone()
            .unwrap_or_else(|| "{}".to_string());
        let metrics_json = input
            .metrics_json
            .clone()
            .unwrap_or_else(|| "{}".to_string());

        conn.execute(
            "INSERT INTO project_experiment_records (
                id, project_id, task_id, title, protocol_summary, dataset_name,
                parameters_json, metrics_json, notes, status, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(id) DO UPDATE SET
                task_id = excluded.task_id,
                title = excluded.title,
                protocol_summary = excluded.protocol_summary,
                dataset_name = excluded.dataset_name,
                parameters_json = excluded.parameters_json,
                metrics_json = excluded.metrics_json,
                notes = excluded.notes,
                status = excluded.status,
                updated_at = excluded.updated_at",
            params![
                id,
                input.project_id,
                input.task_id,
                input.title.trim(),
                input.protocol_summary.as_deref().unwrap_or(""),
                input.dataset_name,
                params_json,
                metrics_json,
                input.notes,
                status,
                now,
                now,
            ],
        )?;

        Ok(ProjectExperimentRecord {
            id,
            project_id: input.project_id.clone(),
            task_id: input.task_id.clone(),
            title: input.title.trim().to_string(),
            protocol_summary: input.protocol_summary.clone().unwrap_or_default(),
            dataset_name: input.dataset_name.clone(),
            parameters_json: params_json,
            metrics_json,
            notes: input.notes.clone(),
            status: status.to_string(),
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn delete_experiment(conn: &Connection, id: &str) -> Result<(), AppError> {
        conn.execute(
            "DELETE FROM project_experiment_records WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Manual Editorial Submission Tracker
    // -------------------------------------------------------------------------

    pub fn list_submissions(
        conn: &Connection,
        project_id: &str,
    ) -> Result<Vec<ProjectSubmission>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, venue_id, venue_name, reference_code, submitted_at,
                    status, decision_evidence, manuscript_version, notes, created_at, updated_at
             FROM project_submissions
             WHERE project_id = ?1
             ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map(params![project_id], |row| {
            Ok(ProjectSubmission {
                id: row.get(0)?,
                project_id: row.get(1)?,
                venue_id: row.get(2)?,
                venue_name: row.get(3)?,
                reference_code: row.get(4)?,
                submitted_at: row.get(5)?,
                status: row.get(6)?,
                decision_evidence: row.get(7)?,
                manuscript_version: row.get(8)?,
                notes: row.get(9)?,
                created_at: row.get(10)?,
                updated_at: row.get(11)?,
            })
        })?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    fn validate_submission_status(
        status: &str,
        decision_evidence: Option<&str>,
    ) -> Result<(), AppError> {
        let valid = matches!(
            status,
            "drafting"
                | "submitted"
                | "under_review"
                | "revision_requested"
                | "accepted"
                | "rejected"
                | "published"
        );
        if !valid {
            return Err(AppError::coded(
                "INVALID_SUBMISSION_STATUS",
                format!("Unsupported submission status: {}", status),
                false,
            ));
        }
        if status == "published"
            && decision_evidence
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .is_none()
        {
            return Err(AppError::coded(
                "EVIDENCE_REQUIRED",
                "Published status requires explicit evidence (e.g., DOI, volume/issue, or publisher acceptance URL).",
                false,
            ));
        }
        Ok(())
    }

    pub fn create_submission(
        conn: &Connection,
        input: &CreateSubmissionInput,
    ) -> Result<ProjectSubmission, AppError> {
        if input.venue_name.trim().is_empty() {
            return Err(AppError::coded(
                "VALIDATION_ERROR",
                "Venue name cannot be empty.",
                false,
            ));
        }
        let status = input.status.as_deref().unwrap_or("drafting");
        Self::validate_submission_status(status, input.decision_evidence.as_deref())?;

        let id = format!("sub_{}", Uuid::new_v4());
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO project_submissions (
                id, project_id, venue_id, venue_name, reference_code, submitted_at,
                status, decision_evidence, manuscript_version, notes, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                id,
                input.project_id,
                input.venue_id,
                input.venue_name.trim(),
                input.reference_code,
                input.submitted_at,
                status,
                input.decision_evidence,
                input.manuscript_version,
                input.notes,
                now,
                now,
            ],
        )?;
        let _ = ProjectRepository::log_activity(
            conn,
            &input.project_id,
            "submission_recorded",
            &format!("Submission recorded: {}", input.venue_name.trim()),
            Some(status),
        );
        Ok(ProjectSubmission {
            id,
            project_id: input.project_id.clone(),
            venue_id: input.venue_id.clone(),
            venue_name: input.venue_name.trim().to_string(),
            reference_code: input.reference_code.clone(),
            submitted_at: input.submitted_at.clone(),
            status: status.to_string(),
            decision_evidence: input.decision_evidence.clone(),
            manuscript_version: input.manuscript_version.clone(),
            notes: input.notes.clone(),
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn update_submission(
        conn: &Connection,
        input: &UpdateSubmissionInput,
    ) -> Result<ProjectSubmission, AppError> {
        Self::validate_submission_status(&input.status, input.decision_evidence.as_deref())?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE project_submissions
             SET venue_id = ?1, venue_name = ?2, reference_code = ?3, submitted_at = ?4,
                 status = ?5, decision_evidence = ?6, manuscript_version = ?7,
                 notes = ?8, updated_at = ?9
             WHERE id = ?10",
            params![
                input.venue_id,
                input.venue_name.trim(),
                input.reference_code,
                input.submitted_at,
                input.status,
                input.decision_evidence,
                input.manuscript_version,
                input.notes,
                now,
                input.id,
            ],
        )?;
        let row = conn.query_row(
            "SELECT id, project_id, venue_id, venue_name, reference_code, submitted_at,
                    status, decision_evidence, manuscript_version, notes, created_at, updated_at
             FROM project_submissions WHERE id = ?1",
            params![input.id],
            |r| {
                Ok(ProjectSubmission {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    venue_id: r.get(2)?,
                    venue_name: r.get(3)?,
                    reference_code: r.get(4)?,
                    submitted_at: r.get(5)?,
                    status: r.get(6)?,
                    decision_evidence: r.get(7)?,
                    manuscript_version: r.get(8)?,
                    notes: r.get(9)?,
                    created_at: r.get(10)?,
                    updated_at: r.get(11)?,
                })
            },
        )?;
        Ok(row)
    }

    pub fn delete_submission(conn: &Connection, id: &str) -> Result<(), AppError> {
        conn.execute("DELETE FROM project_submissions WHERE id = ?1", params![id])?;
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Generic Project-ID Binding Helpers (additive scoping on existing tables)
    // -------------------------------------------------------------------------

    pub fn bind_record_to_project(
        conn: &Connection,
        table_kind: &str,
        record_id: &str,
        project_id: Option<&str>,
    ) -> Result<(), AppError> {
        let sql = match table_kind {
            "matrix_workspace" => "UPDATE matrix_workspaces SET project_id = ?1 WHERE id = ?2",
            "writing_session" => "UPDATE writing_sessions SET project_id = ?1 WHERE id = ?2",
            "citation_audit" => "UPDATE citation_audits SET project_id = ?1 WHERE id = ?2",
            "integrity_report" => {
                "UPDATE saved_integrity_reports SET project_id = ?1 WHERE id = ?2"
            }
            "readability_report" => "UPDATE readability_reports SET project_id = ?1 WHERE id = ?2",
            "copilot_session" => {
                "UPDATE evidence_copilot_sessions SET project_id = ?1 WHERE id = ?2"
            }
            "publish_analysis" => {
                "UPDATE publish_manuscript_analyses SET project_id = ?1 WHERE id = ?2"
            }
            _ => {
                return Err(AppError::coded(
                    "INVALID_TABLE_KIND",
                    format!("Unsupported scope table kind: {}", table_kind),
                    false,
                ));
            }
        };
        conn.execute(sql, params![project_id, record_id])?;
        Ok(())
    }

    pub fn list_scoped_record_ids(
        conn: &Connection,
        table_kind: &str,
        project_id: Option<&str>,
    ) -> Result<Vec<String>, AppError> {
        let (sql_with_proj, sql_global) = match table_kind {
            "matrix_workspace" => (
                "SELECT id FROM matrix_workspaces WHERE project_id = ?1 ORDER BY updated_at DESC",
                "SELECT id FROM matrix_workspaces WHERE project_id IS NULL ORDER BY updated_at DESC",
            ),
            "writing_session" => (
                "SELECT id FROM writing_sessions WHERE project_id = ?1 ORDER BY updated_at DESC",
                "SELECT id FROM writing_sessions WHERE project_id IS NULL ORDER BY updated_at DESC",
            ),
            "citation_audit" => (
                "SELECT id FROM citation_audits WHERE project_id = ?1 ORDER BY created_at DESC",
                "SELECT id FROM citation_audits WHERE project_id IS NULL ORDER BY created_at DESC",
            ),
            "integrity_report" => (
                "SELECT id FROM saved_integrity_reports WHERE project_id = ?1 ORDER BY created_at DESC",
                "SELECT id FROM saved_integrity_reports WHERE project_id IS NULL ORDER BY created_at DESC",
            ),
            "readability_report" => (
                "SELECT id FROM readability_reports WHERE project_id = ?1 ORDER BY created_at DESC",
                "SELECT id FROM readability_reports WHERE project_id IS NULL ORDER BY created_at DESC",
            ),
            "copilot_session" => (
                "SELECT id FROM evidence_copilot_sessions WHERE project_id = ?1 ORDER BY updated_at DESC",
                "SELECT id FROM evidence_copilot_sessions WHERE project_id IS NULL ORDER BY updated_at DESC",
            ),
            "publish_analysis" => (
                "SELECT id FROM publish_manuscript_analyses WHERE project_id = ?1 ORDER BY updated_at DESC",
                "SELECT id FROM publish_manuscript_analyses WHERE project_id IS NULL ORDER BY updated_at DESC",
            ),
            _ => {
                return Err(AppError::coded(
                    "INVALID_TABLE_KIND",
                    format!("Unsupported scope table kind: {}", table_kind),
                    false,
                ));
            }
        };

        let mut list = Vec::new();
        if let Some(pid) = project_id {
            let mut stmt = conn.prepare(sql_with_proj)?;
            for r in stmt.query_map(params![pid], |row| row.get::<_, String>(0))? {
                list.push(r?);
            }
        } else {
            let mut stmt = conn.prepare(sql_global)?;
            for r in stmt.query_map([], |row| row.get::<_, String>(0))? {
                list.push(r?);
            }
        }
        Ok(list)
    }
}
