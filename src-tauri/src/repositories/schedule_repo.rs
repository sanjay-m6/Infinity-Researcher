//! Repository layer for CPM research scheduling, calendars, task schedule metadata,
//! graph layouts, immutable baselines, What-If scenarios, snapshots, and notifications.

use std::collections::{HashMap, HashSet};
use std::str::FromStr;

use chrono::{NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::domain::cpm::*;
use crate::domain::projects::*;
use crate::errors::AppError;
use crate::repositories::ProjectRepository;
use crate::services::cpm_engine::CpmCalculationInput;
use crate::services::cpm_graph::{CpmDependencyInput, CpmTaskInput};
use crate::services::schedule_calendar::ScheduleCalendar;

pub struct ScheduleRepository;

impl ScheduleRepository {
    // =========================================================================
    // Project Settings & Working Calendar
    // =========================================================================

    pub fn get_or_init_settings(
        conn: &Connection,
        project_id: &str,
    ) -> Result<ProjectScheduleSettings, AppError> {
        let project = ProjectRepository::get_project(conn, project_id)?.ok_or_else(|| {
            AppError::coded(
                "PROJECT_NOT_FOUND",
                format!("Research project '{}' was not found.", project_id),
                false,
            )
        })?;

        let existing = conn
            .query_row(
                "SELECT project_id, timezone, workday_start, workday_end, working_days_json,
                        break_intervals_json, near_critical_threshold_minutes, schedule_start_date,
                        scheduling_mode, deadline_warning_days_json, date_display_format,
                        first_day_of_week, last_active_view, created_at, updated_at
                 FROM project_schedule_settings
                 WHERE project_id = ?1",
                params![project_id],
                |row| Self::row_to_settings(row),
            )
            .optional()?;

        if let Some(settings) = existing {
            return Ok(settings);
        }

        let now = Utc::now().to_rfc3339();
        let default_days = vec![1u32, 2, 3, 4, 5];
        let default_breaks: Vec<BreakInterval> = Vec::new();
        let default_warn_days = vec![14i64, 7, 3, 1];

        conn.execute(
            "INSERT INTO project_schedule_settings (
                project_id, timezone, workday_start, workday_end, working_days_json,
                break_intervals_json, near_critical_threshold_minutes, schedule_start_date,
                scheduling_mode, deadline_warning_days_json, date_display_format,
                first_day_of_week, last_active_view, created_at, updated_at
             ) VALUES (?1, 'UTC', '09:00', '17:00', '[1,2,3,4,5]', '[]', 480, ?2,
                       'planned', '[14,7,3,1]', 'YYYY-MM-DD', 1, 'overview', ?3, ?4)",
            params![project_id, project.start_date, now, now],
        )?;

        Ok(ProjectScheduleSettings {
            project_id: project_id.to_string(),
            timezone: "UTC".to_string(),
            workday_start: "09:00".to_string(),
            workday_end: "17:00".to_string(),
            working_days: default_days,
            break_intervals: default_breaks,
            near_critical_threshold_minutes: 480,
            schedule_start_date: project.start_date,
            scheduling_mode: SchedulingMode::Planned,
            deadline_warning_days: default_warn_days,
            date_display_format: "YYYY-MM-DD".to_string(),
            first_day_of_week: 1,
            last_active_view: "overview".to_string(),
            working_minutes_per_day: 480,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn update_schedule_settings(
        conn: &Connection,
        input: &UpdateScheduleSettingsInput,
    ) -> Result<ProjectScheduleSettings, AppError> {
        let mut current = Self::get_or_init_settings(conn, &input.project_id)?;

        if let Some(ref tz) = input.timezone {
            current.timezone = tz.trim().to_string();
        }
        if let Some(ref ws) = input.workday_start {
            current.workday_start = ws.trim().to_string();
        }
        if let Some(ref we) = input.workday_end {
            current.workday_end = we.trim().to_string();
        }
        if let Some(ref wd) = input.working_days {
            current.working_days = wd.clone();
        }
        if let Some(ref bi) = input.break_intervals {
            current.break_intervals = bi.clone();
        }
        if let Some(thresh) = input.near_critical_threshold_minutes {
            if thresh < 0 {
                return Err(AppError::coded(
                    "INVALID_CALENDAR",
                    "Near-critical threshold cannot be negative.",
                    false,
                ));
            }
            current.near_critical_threshold_minutes = thresh;
        }
        if input.clear_schedule_start_date.unwrap_or(false) {
            current.schedule_start_date = None;
        } else if let Some(ref sd) = input.schedule_start_date {
            let trimmed = sd.trim();
            if trimmed.is_empty() {
                current.schedule_start_date = None;
            } else {
                NaiveDate::parse_from_str(trimmed, "%Y-%m-%d").map_err(|_| {
                    AppError::coded(
                        "INVALID_CALENDAR",
                        format!(
                            "Invalid schedule_start_date '{}'. Expected YYYY-MM-DD.",
                            trimmed
                        ),
                        false,
                    )
                })?;
                current.schedule_start_date = Some(trimmed.to_string());
            }
        }
        if let Some(mode) = input.scheduling_mode {
            current.scheduling_mode = mode;
        }
        if let Some(ref dwd) = input.deadline_warning_days {
            current.deadline_warning_days = dwd.iter().copied().filter(|&d| d >= 0).collect();
        }
        if let Some(ref df) = input.date_display_format {
            let trimmed = df.trim();
            if !trimmed.is_empty() {
                current.date_display_format = trimmed.to_string();
            }
        }
        if let Some(fdow) = input.first_day_of_week {
            if !(1..=7).contains(&fdow) {
                return Err(AppError::coded(
                    "INVALID_CALENDAR",
                    "First day of week must be between 1 (Monday) and 7 (Sunday).",
                    false,
                ));
            }
            current.first_day_of_week = fdow;
        }
        if let Some(ref lav) = input.last_active_view {
            let trimmed = lav.trim();
            if !trimmed.is_empty() {
                current.last_active_view = trimmed.to_string();
            }
        }

        let holidays = Self::list_holidays(conn, &input.project_id)?;
        let cal = ScheduleCalendar::from_settings(&current, &holidays)?;
        current.working_minutes_per_day = cal.working_minutes_per_day;
        let now = Utc::now().to_rfc3339();
        current.updated_at = now.clone();

        let wd_json = serde_json::to_string(&current.working_days)?;
        let breaks_json = serde_json::to_string(&current.break_intervals)?;
        let warn_json = serde_json::to_string(&current.deadline_warning_days)?;

        conn.execute(
            "UPDATE project_schedule_settings
             SET timezone = ?2, workday_start = ?3, workday_end = ?4, working_days_json = ?5,
                 break_intervals_json = ?6, near_critical_threshold_minutes = ?7,
                 schedule_start_date = ?8, scheduling_mode = ?9, deadline_warning_days_json = ?10,
                 date_display_format = ?11, first_day_of_week = ?12, last_active_view = ?13,
                 updated_at = ?14
             WHERE project_id = ?1",
            params![
                current.project_id,
                current.timezone,
                current.workday_start,
                current.workday_end,
                wd_json,
                breaks_json,
                current.near_critical_threshold_minutes,
                current.schedule_start_date,
                current.scheduling_mode.as_db_str(),
                warn_json,
                current.date_display_format,
                current.first_day_of_week,
                current.last_active_view,
                now
            ],
        )?;

        Ok(current)
    }

    fn row_to_settings(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectScheduleSettings> {
        let project_id: String = row.get(0)?;
        let timezone: String = row.get(1)?;
        let workday_start: String = row.get(2)?;
        let workday_end: String = row.get(3)?;
        let wd_json: String = row.get(4)?;
        let bi_json: String = row.get(5)?;
        let near_crit: i64 = row.get(6)?;
        let schedule_start_date: Option<String> = row.get(7)?;
        let mode_str: String = row.get(8)?;
        let warn_json: String = row.get(9)?;
        let date_display_format: String = row.get(10)?;
        let first_day_of_week: u32 = row.get(11)?;
        let last_active_view: String = row.get(12)?;
        let created_at: String = row.get(13)?;
        let updated_at: String = row.get(14)?;

        let working_days: Vec<u32> =
            serde_json::from_str(&wd_json).unwrap_or_else(|_| vec![1, 2, 3, 4, 5]);
        let break_intervals: Vec<BreakInterval> =
            serde_json::from_str(&bi_json).unwrap_or_default();
        let deadline_warning_days: Vec<i64> =
            serde_json::from_str(&warn_json).unwrap_or_else(|_| vec![14, 7, 3, 1]);
        let scheduling_mode = SchedulingMode::from_str(&mode_str).unwrap_or_default();

        let mut settings = ProjectScheduleSettings {
            project_id,
            timezone,
            workday_start,
            workday_end,
            working_days,
            break_intervals,
            near_critical_threshold_minutes: near_crit,
            schedule_start_date,
            scheduling_mode,
            deadline_warning_days,
            date_display_format,
            first_day_of_week,
            last_active_view,
            working_minutes_per_day: 480,
            created_at,
            updated_at,
        };
        if let Ok(cal) = ScheduleCalendar::from_settings(&settings, &[]) {
            settings.working_minutes_per_day = cal.working_minutes_per_day;
        }
        Ok(settings)
    }

    // =========================================================================
    // Holidays & Research Leave
    // =========================================================================

    pub fn list_holidays(
        conn: &Connection,
        project_id: &str,
    ) -> Result<Vec<HolidayEntry>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, holiday_date, title, description, category, created_at
             FROM project_schedule_holidays
             WHERE project_id = ?1
             ORDER BY holiday_date ASC, title ASC",
        )?;
        let rows = stmt.query_map(params![project_id], |r| {
            Ok(HolidayEntry {
                id: r.get(0)?,
                project_id: r.get(1)?,
                holiday_date: r.get(2)?,
                title: r.get(3)?,
                description: r.get(4)?,
                category: r.get(5)?,
                created_at: r.get(6)?,
            })
        })?;

        let mut items = Vec::new();
        for r in rows {
            items.push(r?);
        }
        Ok(items)
    }

    pub fn add_holiday(
        conn: &Connection,
        input: &CreateHolidayInput,
    ) -> Result<HolidayEntry, AppError> {
        let _ = ProjectRepository::get_project(conn, &input.project_id)?.ok_or_else(|| {
            AppError::coded(
                "PROJECT_NOT_FOUND",
                format!("Research project '{}' was not found.", input.project_id),
                false,
            )
        })?;

        let date_str = input.holiday_date.trim();
        NaiveDate::parse_from_str(date_str, "%Y-%m-%d").map_err(|_| {
            AppError::coded(
                "INVALID_CALENDAR",
                format!("Invalid holiday date '{}'. Expected YYYY-MM-DD.", date_str),
                false,
            )
        })?;

        let title = input.title.trim();
        if title.is_empty() {
            return Err(AppError::coded(
                "INVALID_CALENDAR",
                "Holiday title cannot be empty.",
                false,
            ));
        }

        let id = format!("hol_{}", Uuid::new_v4());
        let now = Utc::now().to_rfc3339();
        let category = input
            .category
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("holiday")
            .to_string();

        conn.execute(
            "INSERT INTO project_schedule_holidays (id, project_id, holiday_date, title, description, category, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, input.project_id, date_str, title, input.description, category, now],
        )
        .map_err(|e| {
            AppError::coded(
                "SCHEDULE_CONFLICT",
                format!("Could not add holiday '{}' on {}: {}", title, date_str, e),
                false,
            )
        })?;

        Ok(HolidayEntry {
            id,
            project_id: input.project_id.clone(),
            holiday_date: date_str.to_string(),
            title: title.to_string(),
            description: input.description.clone(),
            category,
            created_at: now,
        })
    }

    pub fn delete_holiday(
        conn: &Connection,
        project_id: &str,
        holiday_id: &str,
    ) -> Result<(), AppError> {
        let deleted = conn.execute(
            "DELETE FROM project_schedule_holidays WHERE id = ?1 AND project_id = ?2",
            params![holiday_id, project_id],
        )?;
        if deleted == 0 {
            return Err(AppError::coded(
                "INVALID_CALENDAR",
                format!(
                    "Holiday '{}' not found in project '{}'.",
                    holiday_id, project_id
                ),
                false,
            ));
        }
        Ok(())
    }

    // =========================================================================
    // Batched Input Loader (zero per-node DB queries)
    // =========================================================================

    /// Ensures every task in `project_id` has a stable `task_schedule_details` record
    /// without overwriting existing codes or guessing missing durations.
    pub fn ensure_project_task_details(
        conn: &Connection,
        project_id: &str,
    ) -> Result<(), AppError> {
        let mut stmt_existing = conn.prepare(
            "SELECT task_id, activity_code FROM task_schedule_details WHERE project_id = ?1",
        )?;
        let existing_rows = stmt_existing.query_map(params![project_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        let mut has_details = HashSet::new();
        let mut used_codes = HashSet::new();
        for row in existing_rows {
            let (tid, code) = row?;
            has_details.insert(tid);
            used_codes.insert(code);
        }

        let mut stmt_tasks = conn.prepare(
            "SELECT id FROM project_tasks WHERE project_id = ?1 ORDER BY sort_order ASC, created_at ASC, id ASC",
        )?;
        let task_ids: Vec<String> = stmt_tasks
            .query_map(params![project_id], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;

        let missing_ids: Vec<String> = task_ids
            .into_iter()
            .filter(|id| !has_details.contains(id))
            .collect();

        if missing_ids.is_empty() {
            return Ok(());
        }

        let now = Utc::now().to_rfc3339();
        conn.execute_batch("SAVEPOINT ensure_task_sched_sp;")?;
        let res = (|| -> Result<(), AppError> {
            let mut insert_stmt = conn.prepare(
                "INSERT INTO task_schedule_details (
                    task_id, project_id, activity_code, planned_duration_minutes,
                    duration_unit, remaining_duration_minutes, duration_mode,
                    optimistic_duration_minutes, most_likely_duration_minutes, pessimistic_duration_minutes,
                    actual_start_at, include_in_cpm, is_milestone, constraint_type, constraint_date,
                    schedule_notes, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, NULL, 'days', NULL, 'working', NULL, NULL, NULL, NULL, 1, 0, 'asap', NULL, NULL, ?4, ?5)",
            )?;
            for tid in missing_ids {
                let code = next_available_activity_code(&used_codes);
                used_codes.insert(code.clone());
                insert_stmt.execute(params![tid, project_id, code, now, now])?;
            }
            Ok(())
        })();

        match res {
            Ok(()) => {
                conn.execute_batch("RELEASE SAVEPOINT ensure_task_sched_sp;")?;
                Ok(())
            }
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT ensure_task_sched_sp;");
                let _ = conn.execute_batch("RELEASE SAVEPOINT ensure_task_sched_sp;");
                Err(e)
            }
        }
    }

    /// Loads the complete project schedule graph into memory in O(1) batched queries.
    pub fn load_calculation_input(
        conn: &Connection,
        project_id: &str,
    ) -> Result<CpmCalculationInput, AppError> {
        let project = ProjectRepository::get_project(conn, project_id)?.ok_or_else(|| {
            AppError::coded(
                "PROJECT_NOT_FOUND",
                format!("Research project '{}' was not found.", project_id),
                false,
            )
        })?;

        let domain_name: Option<String> = if let Some(ref custom) = project.custom_domain_text {
            if !custom.trim().is_empty() {
                Some(custom.trim().to_string())
            } else {
                Self::lookup_domain_name(conn, project.primary_domain_id.as_deref())?
            }
        } else {
            Self::lookup_domain_name(conn, project.primary_domain_id.as_deref())?
        };

        let settings = Self::get_or_init_settings(conn, project_id)?;
        let holidays = Self::list_holidays(conn, project_id)?;
        let milestones = ProjectRepository::list_milestones(conn, project_id)?;
        Self::ensure_project_task_details(conn, project_id)?;

        // Batch paper review counts (explicitly grounded in papers.reading_status = 'read')
        let mut paper_counts: HashMap<String, (usize, usize)> = HashMap::new();
        {
            let mut p_stmt = conn.prepare(
                "SELECT tp.task_id,
                        COUNT(DISTINCT tp.paper_id) AS total_count,
                        COALESCE(SUM(CASE WHEN lower(COALESCE(p.reading_status, '')) = 'read' THEN 1 ELSE 0 END), 0) AS reviewed_count
                 FROM task_papers tp
                 JOIN project_tasks pt ON pt.id = tp.task_id
                 JOIN papers p ON p.id = tp.paper_id
                 WHERE pt.project_id = ?1
                 GROUP BY tp.task_id",
            )?;
            let p_rows = p_stmt.query_map(params![project_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?.max(0) as usize,
                    r.get::<_, i64>(2)?.max(0) as usize,
                ))
            })?;
            for r in p_rows {
                let (tid, tot, rev) = r?;
                paper_counts.insert(tid, (tot, rev));
            }
        }

        // Batch task + schedule details + milestone titles
        let mut tasks = Vec::new();
        {
            let mut t_stmt = conn.prepare(
                "SELECT pt.id, pt.parent_task_id, pt.milestone_id, pm.title,
                        pt.title, pt.description, pt.phase, pt.status, pt.priority,
                        pt.start_date, pt.due_date, pt.completed_at, pt.estimated_hours,
                        pt.actual_hours, pt.sort_order,
                        tsd.activity_code, tsd.planned_duration_minutes, tsd.remaining_duration_minutes,
                        tsd.duration_unit, tsd.duration_mode, tsd.include_in_cpm, tsd.is_milestone,
                        tsd.constraint_type, tsd.constraint_date, tsd.actual_start_at,
                        tsd.schedule_notes, tsd.optimistic_duration_minutes,
                        tsd.most_likely_duration_minutes, tsd.pessimistic_duration_minutes
                 FROM project_tasks pt
                 JOIN task_schedule_details tsd ON tsd.task_id = pt.id
                 LEFT JOIN project_milestones pm ON pm.id = pt.milestone_id
                 WHERE pt.project_id = ?1
                 ORDER BY pt.sort_order ASC, pt.created_at ASC, pt.id ASC",
            )?;
            let t_rows = t_stmt.query_map(params![project_id], |r| {
                let task_id: String = r.get(0)?;
                let unit_str: String = r.get(18)?;
                let mode_str: String = r.get(19)?;
                let constraint_str: String = r.get(22)?;
                let (linked, reviewed) = paper_counts.get(&task_id).copied().unwrap_or((0, 0));

                Ok(CpmTaskInput {
                    task_id,
                    parent_task_id: r.get(1)?,
                    milestone_id: r.get(2)?,
                    milestone_title: r.get(3)?,
                    title: r.get(4)?,
                    description: r.get(5)?,
                    phase: r.get(6)?,
                    status: r.get(7)?,
                    priority: r.get(8)?,
                    start_date: r.get(9)?,
                    due_date: r.get(10)?,
                    completed_at: r.get(11)?,
                    estimated_hours: r.get(12)?,
                    actual_hours: r.get(13)?,
                    sort_order: r.get(14)?,
                    activity_code: r.get(15)?,
                    planned_duration_minutes: r.get(16)?,
                    remaining_duration_minutes: r.get(17)?,
                    duration_unit: DurationUnit::from_str(&unit_str).unwrap_or_default(),
                    duration_mode: DurationMode::from_str(&mode_str).unwrap_or_default(),
                    include_in_cpm: r.get::<_, i64>(20)? != 0,
                    is_milestone: r.get::<_, i64>(21)? != 0,
                    constraint_type: TaskConstraintType::from_str(&constraint_str)
                        .unwrap_or_default(),
                    constraint_date: r.get(23)?,
                    actual_start_at: r.get(24)?,
                    schedule_notes: r.get(25)?,
                    optimistic_duration_minutes: r.get(26)?,
                    most_likely_duration_minutes: r.get(27)?,
                    pessimistic_duration_minutes: r.get(28)?,
                    linked_papers_count: linked,
                    reviewed_papers_count: reviewed,
                })
            })?;
            for r in t_rows {
                tasks.push(r?);
            }
        }

        // Batch dependencies scoped strictly to this project
        let mut dependencies = Vec::new();
        {
            let mut d_stmt = conn.prepare(
                "SELECT td.id, td.task_id, td.depends_on_task_id, td.dependency_type,
                        td.lag_minutes, td.description
                 FROM task_dependencies td
                 JOIN project_tasks pt ON pt.id = td.task_id
                 WHERE pt.project_id = ?1
                 ORDER BY td.created_at ASC, td.id ASC",
            )?;
            let d_rows = d_stmt.query_map(params![project_id], |r| {
                let dtype_str: String = r.get(3)?;
                Ok(CpmDependencyInput {
                    id: r.get(0)?,
                    task_id: r.get(1)?,
                    depends_on_task_id: r.get(2)?,
                    dependency_type: DependencyType::from_str(&dtype_str).unwrap_or_default(),
                    lag_minutes: r.get(4)?,
                    description: r.get(5)?,
                })
            })?;
            for r in d_rows {
                dependencies.push(r?);
            }
        }

        Ok(CpmCalculationInput {
            project_id: project.id,
            project_title: project.title,
            project_status: project.status,
            domain_name,
            project_start_date: project.start_date,
            target_deadline: project.target_deadline,
            settings,
            holidays,
            tasks,
            dependencies,
            milestones,
            status_timestamp: None,
        })
    }

    fn lookup_domain_name(
        conn: &Connection,
        domain_id: Option<&str>,
    ) -> Result<Option<String>, AppError> {
        let Some(did) = domain_id else {
            return Ok(None);
        };
        let name = conn
            .query_row(
                "SELECT name FROM research_domains WHERE id = ?1",
                params![did],
                |r| r.get::<_, String>(0),
            )
            .optional()?;
        Ok(name)
    }

    // =========================================================================
    // Transactional Task Schedule Creation & Editing
    // =========================================================================

    pub fn create_scheduled_task(
        conn: &Connection,
        input: &CreateScheduledTaskInput,
    ) -> Result<TaskScheduleDetails, AppError> {
        conn.execute_batch("SAVEPOINT create_sched_task_sp;")?;
        let res = (|| -> Result<TaskScheduleDetails, AppError> {
            let task = ProjectRepository::create_task(conn, &input.task)?;

            if let Some(ref pid) = task.project_id {
                Self::ensure_project_task_details(conn, pid)?;
            } else {
                let now = Utc::now().to_rfc3339();
                conn.execute(
                    "INSERT OR IGNORE INTO task_schedule_details (
                        task_id, project_id, activity_code, created_at, updated_at
                     ) VALUES (?1, NULL, ?2, ?3, ?4)",
                    params![task.id, "T-1", now, now],
                )?;
            }

            if let Some(ref sched_patch) = input.schedule {
                let mut patch = sched_patch.clone();
                patch.task_id = task.id.clone();
                Self::update_task_schedule_inner(conn, &patch)?;
            }

            if let Some(ref deps) = input.dependencies {
                for dep in deps {
                    let succ_id = if dep.task_id.trim().is_empty() {
                        task.id.as_str()
                    } else {
                        dep.task_id.as_str()
                    };
                    ProjectRepository::add_dependency_detailed(
                        conn,
                        succ_id,
                        &dep.depends_on_task_id,
                        dep.dependency_type.unwrap_or_default().as_db_str(),
                        dep.lag_minutes.unwrap_or(0),
                        dep.description.as_deref(),
                    )?;
                }
            }

            Self::get_task_schedule_details(conn, &task.id)?.ok_or_else(|| {
                AppError::coded(
                    "TASK_NOT_FOUND",
                    "Created task missing schedule details.",
                    false,
                )
            })
        })();

        match res {
            Ok(out) => {
                conn.execute_batch("RELEASE SAVEPOINT create_sched_task_sp;")?;
                Ok(out)
            }
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT create_sched_task_sp;");
                let _ = conn.execute_batch("RELEASE SAVEPOINT create_sched_task_sp;");
                Err(e)
            }
        }
    }

    pub fn get_task_schedule_details(
        conn: &Connection,
        task_id: &str,
    ) -> Result<Option<TaskScheduleDetails>, AppError> {
        let row = conn
            .query_row(
                "SELECT task_id, project_id, activity_code, planned_duration_minutes,
                        duration_unit, remaining_duration_minutes, duration_mode,
                        optimistic_duration_minutes, most_likely_duration_minutes,
                        pessimistic_duration_minutes, actual_start_at, include_in_cpm,
                        is_milestone, constraint_type, constraint_date, schedule_notes,
                        created_at, updated_at
                 FROM task_schedule_details WHERE task_id = ?1",
                params![task_id],
                |r| {
                    let unit_str: String = r.get(4)?;
                    let mode_str: String = r.get(6)?;
                    let cons_str: String = r.get(13)?;
                    Ok(TaskScheduleDetails {
                        task_id: r.get(0)?,
                        project_id: r.get(1)?,
                        activity_code: r.get(2)?,
                        planned_duration_minutes: r.get(3)?,
                        duration_unit: DurationUnit::from_str(&unit_str).unwrap_or_default(),
                        remaining_duration_minutes: r.get(5)?,
                        duration_mode: DurationMode::from_str(&mode_str).unwrap_or_default(),
                        optimistic_duration_minutes: r.get(7)?,
                        most_likely_duration_minutes: r.get(8)?,
                        pessimistic_duration_minutes: r.get(9)?,
                        actual_start_at: r.get(10)?,
                        include_in_cpm: r.get::<_, i64>(11)? != 0,
                        is_milestone: r.get::<_, i64>(12)? != 0,
                        constraint_type: TaskConstraintType::from_str(&cons_str)
                            .unwrap_or_default(),
                        constraint_date: r.get(14)?,
                        schedule_notes: r.get(15)?,
                        created_at: r.get(16)?,
                        updated_at: r.get(17)?,
                    })
                },
            )
            .optional()?;
        Ok(row)
    }

    pub fn update_task_schedule(
        conn: &Connection,
        input: &UpdateTaskScheduleInput,
    ) -> Result<TaskScheduleDetails, AppError> {
        conn.execute_batch("SAVEPOINT update_task_sched_sp;")?;
        let res = Self::update_task_schedule_inner(conn, input);
        match res {
            Ok(out) => {
                conn.execute_batch("RELEASE SAVEPOINT update_task_sched_sp;")?;
                Ok(out)
            }
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT update_task_sched_sp;");
                let _ = conn.execute_batch("RELEASE SAVEPOINT update_task_sched_sp;");
                Err(e)
            }
        }
    }

    fn update_task_schedule_inner(
        conn: &Connection,
        input: &UpdateTaskScheduleInput,
    ) -> Result<TaskScheduleDetails, AppError> {
        let mut task = ProjectRepository::get_task(conn, &input.task_id)?.ok_or_else(|| {
            AppError::coded(
                "TASK_NOT_FOUND",
                format!("Task '{}' was not found.", input.task_id),
                false,
            )
        })?;

        if let Some(ref pid) = task.project_id {
            Self::ensure_project_task_details(conn, pid)?;
        }

        let mut details =
            Self::get_task_schedule_details(conn, &input.task_id)?.unwrap_or_else(|| {
                let now = Utc::now().to_rfc3339();
                TaskScheduleDetails {
                    task_id: task.id.clone(),
                    project_id: task.project_id.clone(),
                    activity_code: "T-1".to_string(),
                    planned_duration_minutes: None,
                    duration_unit: DurationUnit::Days,
                    remaining_duration_minutes: None,
                    duration_mode: DurationMode::Working,
                    optimistic_duration_minutes: None,
                    most_likely_duration_minutes: None,
                    pessimistic_duration_minutes: None,
                    actual_start_at: None,
                    include_in_cpm: true,
                    is_milestone: false,
                    constraint_type: TaskConstraintType::Asap,
                    constraint_date: None,
                    schedule_notes: None,
                    created_at: now.clone(),
                    updated_at: now,
                }
            });

        // Upsert row if previously detached from a project
        conn.execute(
            "INSERT OR IGNORE INTO task_schedule_details (
                task_id, project_id, activity_code, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                details.task_id,
                details.project_id,
                details.activity_code,
                details.created_at,
                details.updated_at
            ],
        )?;

        if let Some(ref code_raw) = input.activity_code {
            let code = code_raw.trim();
            if code.is_empty() || code.len() > 24 {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    "Activity code must be 1 to 24 non-whitespace characters.",
                    false,
                ));
            }
            if let Some(ref pid) = details.project_id {
                let conflict: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM task_schedule_details WHERE project_id = ?1 AND upper(activity_code) = upper(?2) AND task_id <> ?3",
                        params![pid, code, details.task_id],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if conflict > 0 {
                    return Err(AppError::coded(
                        "SCHEDULE_CONFLICT",
                        format!(
                            "Activity code '{}' is already used by another task in this project.",
                            code
                        ),
                        false,
                    ));
                }
            }
            details.activity_code = code.to_string();
        }

        if input.clear_planned_duration.unwrap_or(false) {
            details.planned_duration_minutes = None;
        } else if let Some(dur) = input.planned_duration_minutes {
            if dur < 0 || dur > 10_000_000 {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    format!(
                        "Planned duration ({} minutes) must be between 0 and 10,000,000.",
                        dur
                    ),
                    false,
                ));
            }
            details.planned_duration_minutes = Some(dur);
        }

        if let Some(u) = input.duration_unit {
            details.duration_unit = u;
        }

        if input.clear_remaining_duration.unwrap_or(false) {
            details.remaining_duration_minutes = None;
        } else if let Some(rem) = input.remaining_duration_minutes {
            if rem < 0 || rem > 10_000_000 {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    format!(
                        "Remaining duration ({} minutes) must be between 0 and 10,000,000.",
                        rem
                    ),
                    false,
                ));
            }
            details.remaining_duration_minutes = Some(rem);
        }

        if let Some(m) = input.duration_mode {
            details.duration_mode = m;
        }

        if input.clear_pert_estimates.unwrap_or(false) {
            details.optimistic_duration_minutes = None;
            details.most_likely_duration_minutes = None;
            details.pessimistic_duration_minutes = None;
        } else {
            if let Some(o) = input.optimistic_duration_minutes {
                details.optimistic_duration_minutes = Some(o);
            }
            if let Some(ml) = input.most_likely_duration_minutes {
                details.most_likely_duration_minutes = Some(ml);
            }
            if let Some(p) = input.pessimistic_duration_minutes {
                details.pessimistic_duration_minutes = Some(p);
            }
            if let (Some(o), Some(ml), Some(p)) = (
                details.optimistic_duration_minutes,
                details.most_likely_duration_minutes,
                details.pessimistic_duration_minutes,
            ) {
                if o < 0 || o > ml || ml > p {
                    return Err(AppError::coded(
                        "INVALID_DURATION",
                        format!("PERT estimates must satisfy 0 <= Optimistic ({}) <= Most Likely ({}) <= Pessimistic ({}).", o, ml, p),
                        false,
                    ));
                }
            } else if details.optimistic_duration_minutes.is_some()
                || details.most_likely_duration_minutes.is_some()
                || details.pessimistic_duration_minutes.is_some()
            {
                if details.optimistic_duration_minutes.is_some_and(|v| v < 0)
                    || details.most_likely_duration_minutes.is_some_and(|v| v < 0)
                    || details.pessimistic_duration_minutes.is_some_and(|v| v < 0)
                {
                    return Err(AppError::coded(
                        "INVALID_DURATION",
                        "PERT duration estimates cannot be negative.",
                        false,
                    ));
                }
            }
        }

        if input.clear_actual_start_at.unwrap_or(false) {
            details.actual_start_at = None;
        } else if let Some(ref raw) = input.actual_start_at {
            details.actual_start_at = if raw.trim().is_empty() {
                None
            } else {
                Some(raw.trim().to_string())
            };
        }

        if let Some(inc) = input.include_in_cpm {
            details.include_in_cpm = inc;
        }
        if let Some(ms) = input.is_milestone {
            details.is_milestone = ms;
        }
        if let Some(ct) = input.constraint_type {
            details.constraint_type = ct;
        }
        if input.clear_constraint_date.unwrap_or(false) {
            details.constraint_date = None;
        } else if let Some(ref cd) = input.constraint_date {
            let trimmed = cd.trim();
            if trimmed.is_empty() {
                details.constraint_date = None;
            } else {
                if let Some(ref pid) = details.project_id {
                    let settings = Self::get_or_init_settings(conn, pid)?;
                    let holidays = Self::list_holidays(conn, pid)?;
                    let cal = ScheduleCalendar::from_settings(&settings, &holidays)?;
                    cal.parse_datetime(trimmed, false).map_err(|_| {
                        AppError::coded(
                            "INVALID_CONSTRAINT",
                            format!("Invalid constraint date '{}'.", trimmed),
                            false,
                        )
                    })?;
                }
                details.constraint_date = Some(trimmed.to_string());
            }
        }
        if let Some(ref notes) = input.schedule_notes {
            details.schedule_notes = if notes.trim().is_empty() {
                None
            } else {
                Some(notes.clone())
            };
        }

        let now = Utc::now().to_rfc3339();
        details.updated_at = now.clone();

        conn.execute(
            "UPDATE task_schedule_details
             SET activity_code = ?2, planned_duration_minutes = ?3, duration_unit = ?4,
                 remaining_duration_minutes = ?5, duration_mode = ?6,
                 optimistic_duration_minutes = ?7, most_likely_duration_minutes = ?8,
                 pessimistic_duration_minutes = ?9, actual_start_at = ?10,
                 include_in_cpm = ?11, is_milestone = ?12, constraint_type = ?13,
                 constraint_date = ?14, schedule_notes = ?15, updated_at = ?16
             WHERE task_id = ?1",
            params![
                details.task_id,
                details.activity_code,
                details.planned_duration_minutes,
                details.duration_unit.as_db_str(),
                details.remaining_duration_minutes,
                details.duration_mode.as_db_str(),
                details.optimistic_duration_minutes,
                details.most_likely_duration_minutes,
                details.pessimistic_duration_minutes,
                details.actual_start_at,
                i64::from(details.include_in_cpm),
                i64::from(details.is_milestone),
                details.constraint_type.as_db_str(),
                details.constraint_date,
                details.schedule_notes,
                now
            ],
        )?;

        // Update optional core ProjectTask fields simultaneously if provided
        let core_changed = input.title.is_some()
            || input.description.is_some()
            || input.phase.is_some()
            || input.status.is_some()
            || input.priority.is_some()
            || input.milestone_id.is_some()
            || input.clear_milestone_id.unwrap_or(false)
            || input.start_date.is_some()
            || input.due_date.is_some()
            || input.estimated_hours.is_some()
            || input.actual_hours.is_some()
            || input.completed_at.is_some();

        if core_changed {
            if let Some(ref t) = input.title {
                let tr = t.trim();
                if tr.is_empty() {
                    return Err(AppError::Validation("Task title cannot be empty.".into()));
                }
                task.title = tr.to_string();
            }
            if let Some(ref d) = input.description {
                task.description = if d.trim().is_empty() {
                    None
                } else {
                    Some(d.clone())
                };
            }
            if let Some(ref ph) = input.phase {
                task.phase = ph.trim().to_string();
            }
            if let Some(ref st) = input.status {
                task.status = st.trim().to_string();
            }
            if let Some(ref pr) = input.priority {
                task.priority = pr.trim().to_string();
            }
            if input.clear_milestone_id.unwrap_or(false) {
                task.milestone_id = None;
            } else if let Some(ref mid) = input.milestone_id {
                task.milestone_id = if mid.trim().is_empty() {
                    None
                } else {
                    Some(mid.clone())
                };
            }
            if let Some(ref sd) = input.start_date {
                task.start_date = if sd.trim().is_empty() {
                    None
                } else {
                    Some(sd.clone())
                };
            }
            if let Some(ref dd) = input.due_date {
                task.due_date = if dd.trim().is_empty() {
                    None
                } else {
                    Some(dd.clone())
                };
            }
            if let Some(eh) = input.estimated_hours {
                task.estimated_hours = Some(eh);
            }
            if let Some(ah) = input.actual_hours {
                task.actual_hours = Some(ah);
            }
            if let Some(ref ca) = input.completed_at {
                task.completed_at = if ca.trim().is_empty() {
                    None
                } else {
                    Some(ca.clone())
                };
            } else if task.status == "completed" && task.completed_at.is_none() {
                task.completed_at = Some(now.clone());
            } else if task.status != "completed" && input.status.is_some() {
                task.completed_at = None;
            }

            conn.execute(
                "UPDATE project_tasks
                 SET title = ?2, description = ?3, phase = ?4, status = ?5, priority = ?6,
                     milestone_id = ?7, start_date = ?8, due_date = ?9, estimated_hours = ?10,
                     actual_hours = ?11, completed_at = ?12, updated_at = ?13
                 WHERE id = ?1",
                params![
                    task.id,
                    task.title,
                    task.description,
                    task.phase,
                    task.status,
                    task.priority,
                    task.milestone_id,
                    task.start_date,
                    task.due_date,
                    task.estimated_hours,
                    task.actual_hours,
                    task.completed_at,
                    now
                ],
            )?;

            if let Some(ref pid) = task.project_id {
                ProjectRepository::recalculate_project_progress(conn, pid)?;
            }
        }

        Ok(details)
    }

    pub fn batch_convert_estimated_hours(
        conn: &Connection,
        project_id: &str,
        items: &[BatchDurationConversionItem],
    ) -> Result<usize, AppError> {
        let _ = ProjectRepository::get_project(conn, project_id)?.ok_or_else(|| {
            AppError::coded(
                "PROJECT_NOT_FOUND",
                format!("Research project '{}' was not found.", project_id),
                false,
            )
        })?;
        Self::ensure_project_task_details(conn, project_id)?;

        conn.execute_batch("SAVEPOINT batch_convert_hours_sp;")?;
        let now = Utc::now().to_rfc3339();
        let res = (|| -> Result<usize, AppError> {
            let mut updated = 0usize;
            for item in items {
                if item.planned_duration_minutes < 0 || item.planned_duration_minutes > 10_000_000 {
                    return Err(AppError::coded(
                        "INVALID_DURATION",
                        format!("Converted duration on task '{}' is invalid.", item.task_id),
                        false,
                    ));
                }
                let belongs: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM project_tasks WHERE id = ?1 AND project_id = ?2",
                        params![item.task_id, project_id],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if belongs == 0 {
                    return Err(AppError::coded(
                        "TASK_NOT_FOUND",
                        format!(
                            "Task '{}' not found in project '{}'.",
                            item.task_id, project_id
                        ),
                        false,
                    ));
                }
                let mode_str = item.duration_mode.unwrap_or_default().as_db_str();
                conn.execute(
                    "UPDATE task_schedule_details
                     SET planned_duration_minutes = ?2, duration_unit = ?3, duration_mode = ?4, updated_at = ?5
                     WHERE task_id = ?1",
                    params![
                        item.task_id,
                        item.planned_duration_minutes,
                        item.duration_unit.as_db_str(),
                        mode_str,
                        now
                    ],
                )?;
                updated += 1;
            }
            Ok(updated)
        })();

        match res {
            Ok(n) => {
                conn.execute_batch("RELEASE SAVEPOINT batch_convert_hours_sp;")?;
                Ok(n)
            }
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT batch_convert_hours_sp;");
                let _ = conn.execute_batch("RELEASE SAVEPOINT batch_convert_hours_sp;");
                Err(e)
            }
        }
    }

    // =========================================================================
    // Dependencies Detailed CRUD
    // =========================================================================

    pub fn update_dependency_relationship(
        conn: &Connection,
        input: &UpdateDependencyInput,
    ) -> Result<TaskDependencyDetailed, AppError> {
        if !(-525_600..=525_600).contains(&input.lag_minutes) {
            return Err(AppError::coded(
                "INVALID_LAG",
                "Dependency lag is outside supported bounds (-365 to +365 days).",
                false,
            ));
        }

        let current = conn
            .query_row(
                "SELECT id, task_id, depends_on_task_id, dependency_type, lag_minutes, description, created_at, updated_at
                 FROM task_dependencies WHERE id = ?1",
                params![input.id],
                |r| {
                    let dtype_str: String = r.get(3)?;
                    Ok(TaskDependencyDetailed {
                        id: r.get(0)?,
                        task_id: r.get(1)?,
                        depends_on_task_id: r.get(2)?,
                        dependency_type: DependencyType::from_str(&dtype_str).unwrap_or_default(),
                        lag_minutes: r.get(4)?,
                        description: r.get(5)?,
                        created_at: r.get(6)?,
                        updated_at: r.get(7)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| {
                AppError::coded(
                    "INVALID_DEPENDENCY",
                    format!("Dependency '{}' was not found.", input.id),
                    false,
                )
            })?;

        let norm_type = input.dependency_type.as_db_str();
        let dup: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM task_dependencies
                 WHERE task_id = ?1 AND depends_on_task_id = ?2 AND dependency_type = ?3 AND id <> ?4",
                params![current.task_id, current.depends_on_task_id, norm_type, current.id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if dup > 0 {
            return Err(AppError::coded(
                "INVALID_DEPENDENCY",
                "A dependency of this relationship type already exists between these tasks.",
                false,
            ));
        }

        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE task_dependencies
             SET dependency_type = ?2, lag_minutes = ?3, description = ?4, updated_at = ?5
             WHERE id = ?1",
            params![
                current.id,
                norm_type,
                input.lag_minutes,
                input.description,
                now
            ],
        )?;

        Ok(TaskDependencyDetailed {
            id: current.id,
            task_id: current.task_id,
            depends_on_task_id: current.depends_on_task_id,
            dependency_type: input.dependency_type,
            lag_minutes: input.lag_minutes,
            description: input.description.clone(),
            created_at: current.created_at,
            updated_at: now,
        })
    }

    pub fn remove_dependency_by_id(conn: &Connection, dependency_id: &str) -> Result<(), AppError> {
        let deleted = conn.execute(
            "DELETE FROM task_dependencies WHERE id = ?1",
            params![dependency_id],
        )?;
        if deleted == 0 {
            return Err(AppError::coded(
                "INVALID_DEPENDENCY",
                format!("Dependency '{}' was not found.", dependency_id),
                false,
            ));
        }
        Ok(())
    }

    // =========================================================================
    // Interactive Graph Layout Positions
    // =========================================================================

    pub fn get_graph_layout(
        conn: &Connection,
        project_id: &str,
    ) -> Result<Vec<GraphNodePosition>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT project_id, task_id, position_x, position_y, node_width, node_height, is_collapsed, updated_at
             FROM project_graph_layouts
             WHERE project_id = ?1",
        )?;
        let rows = stmt.query_map(params![project_id], |r| {
            Ok(GraphNodePosition {
                project_id: r.get(0)?,
                task_id: r.get(1)?,
                position_x: r.get(2)?,
                position_y: r.get(3)?,
                node_width: r.get(4)?,
                node_height: r.get(5)?,
                is_collapsed: r.get::<_, i64>(6)? != 0,
                updated_at: r.get(7)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn save_graph_layout(
        conn: &Connection,
        input: &SaveGraphLayoutInput,
    ) -> Result<(), AppError> {
        let _ = ProjectRepository::get_project(conn, &input.project_id)?.ok_or_else(|| {
            AppError::coded(
                "PROJECT_NOT_FOUND",
                format!("Research project '{}' was not found.", input.project_id),
                false,
            )
        })?;

        let now = Utc::now().to_rfc3339();
        conn.execute_batch("SAVEPOINT save_graph_layout_sp;")?;
        let res = (|| -> Result<(), AppError> {
            let mut stmt = conn.prepare(
                "INSERT INTO project_graph_layouts (
                    project_id, task_id, position_x, position_y, node_width, node_height, is_collapsed, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(project_id, task_id) DO UPDATE SET
                    position_x = excluded.position_x,
                    position_y = excluded.position_y,
                    node_width = excluded.node_width,
                    node_height = excluded.node_height,
                    is_collapsed = excluded.is_collapsed,
                    updated_at = excluded.updated_at",
            )?;
            for n in &input.nodes {
                stmt.execute(params![
                    input.project_id,
                    n.task_id,
                    n.position_x,
                    n.position_y,
                    n.node_width,
                    n.node_height,
                    i64::from(n.is_collapsed.unwrap_or(false)),
                    now
                ])?;
            }
            Ok(())
        })();

        match res {
            Ok(()) => {
                conn.execute_batch("RELEASE SAVEPOINT save_graph_layout_sp;")?;
                Ok(())
            }
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT save_graph_layout_sp;");
                let _ = conn.execute_batch("RELEASE SAVEPOINT save_graph_layout_sp;");
                Err(e)
            }
        }
    }

    pub fn reset_graph_layout(conn: &Connection, project_id: &str) -> Result<(), AppError> {
        conn.execute(
            "DELETE FROM project_graph_layouts WHERE project_id = ?1",
            params![project_id],
        )?;
        Ok(())
    }

    // =========================================================================
    // Immutable Baselines
    // =========================================================================

    pub fn save_baseline(
        conn: &Connection,
        input: &CreateBaselineInput,
        snapshot: &CPMProjectResult,
    ) -> Result<ScheduleBaseline, AppError> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(AppError::Validation(
                "Baseline name cannot be empty.".into(),
            ));
        }

        let id = format!("base_{}", Uuid::new_v4());
        let now = Utc::now().to_rfc3339();
        let settings_json = serde_json::to_string(&snapshot.settings)?;
        let snapshot_json = serde_json::to_string(snapshot)?;

        conn.execute(
            "INSERT INTO project_schedule_baselines (
                id, project_id, name, description, schedule_version,
                project_duration_minutes, projected_finish, settings_json, snapshot_json, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                id,
                input.project_id,
                name,
                input.description,
                snapshot.schedule_version,
                snapshot.project_duration_minutes,
                snapshot.predicted_finish,
                settings_json,
                snapshot_json,
                now
            ],
        )?;

        ProjectRepository::log_activity(
            conn,
            &input.project_id,
            "baseline_saved",
            &format!("Saved baseline '{}'", name),
            Some(&format!(
                "Version {} ({} mins)",
                snapshot.schedule_version, snapshot.project_duration_minutes
            )),
        )?;

        Ok(ScheduleBaseline {
            id,
            project_id: input.project_id.clone(),
            name: name.to_string(),
            description: input.description.clone(),
            schedule_version: snapshot.schedule_version.clone(),
            project_duration_minutes: snapshot.project_duration_minutes,
            projected_finish: snapshot.predicted_finish.clone(),
            task_count: snapshot.tasks.len(),
            critical_task_count: snapshot.critical_task_count,
            created_at: now,
            snapshot: snapshot.clone(),
        })
    }

    pub fn list_baselines(
        conn: &Connection,
        project_id: &str,
    ) -> Result<Vec<ScheduleBaseline>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, name, description, schedule_version,
                    project_duration_minutes, projected_finish, snapshot_json, created_at
             FROM project_schedule_baselines
             WHERE project_id = ?1
             ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map(params![project_id], |r| {
            let snap_json: String = r.get(7)?;
            let snapshot: CPMProjectResult = serde_json::from_str(&snap_json).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    7,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?;
            Ok(ScheduleBaseline {
                id: r.get(0)?,
                project_id: r.get(1)?,
                name: r.get(2)?,
                description: r.get(3)?,
                schedule_version: r.get(4)?,
                project_duration_minutes: r.get(5)?,
                projected_finish: r.get(6)?,
                task_count: snapshot.tasks.len(),
                critical_task_count: snapshot.critical_task_count,
                created_at: r.get(8)?,
                snapshot,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_baseline(
        conn: &Connection,
        baseline_id: &str,
    ) -> Result<ScheduleBaseline, AppError> {
        conn.query_row(
            "SELECT id, project_id, name, description, schedule_version,
                    project_duration_minutes, projected_finish, snapshot_json, created_at
             FROM project_schedule_baselines WHERE id = ?1",
            params![baseline_id],
            |r| {
                let snap_json: String = r.get(7)?;
                let snapshot: CPMProjectResult = serde_json::from_str(&snap_json).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        7,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })?;
                Ok(ScheduleBaseline {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    name: r.get(2)?,
                    description: r.get(3)?,
                    schedule_version: r.get(4)?,
                    project_duration_minutes: r.get(5)?,
                    projected_finish: r.get(6)?,
                    task_count: snapshot.tasks.len(),
                    critical_task_count: snapshot.critical_task_count,
                    created_at: r.get(8)?,
                    snapshot,
                })
            },
        )
        .optional()?
        .ok_or_else(|| {
            AppError::coded(
                "BASELINE_NOT_FOUND",
                format!("Schedule baseline '{}' was not found.", baseline_id),
                false,
            )
        })
    }

    pub fn delete_baseline(conn: &Connection, baseline_id: &str) -> Result<(), AppError> {
        let deleted = conn.execute(
            "DELETE FROM project_schedule_baselines WHERE id = ?1",
            params![baseline_id],
        )?;
        if deleted == 0 {
            return Err(AppError::coded(
                "BASELINE_NOT_FOUND",
                format!("Schedule baseline '{}' was not found.", baseline_id),
                false,
            ));
        }
        Ok(())
    }

    // =========================================================================
    // Saved What-If Scenarios & Transactional Scenario Application
    // =========================================================================

    pub fn save_scenario(
        conn: &Connection,
        input: &SaveScenarioInput,
        diff: &SimulationDiffResult,
    ) -> Result<SavedSimulationScenario, AppError> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(AppError::Validation(
                "Scenario name cannot be empty.".into(),
            ));
        }
        let id = format!("scen_{}", Uuid::new_v4());
        let now = Utc::now().to_rfc3339();
        let mods_json = serde_json::to_string(&input.changes)?;
        let summary_json = serde_json::json!({
            "duration_delta_minutes": diff.duration_delta_minutes,
            "simulated_duration_minutes": diff.simulated_duration_minutes
        })
        .to_string();

        conn.execute(
            "INSERT INTO project_schedule_scenarios (
                id, project_id, name, description, base_schedule_version,
                modifications_json, summary_json, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                input.project_id,
                name,
                input.description,
                input.base_schedule_version,
                mods_json,
                summary_json,
                now,
                now
            ],
        )?;

        Ok(SavedSimulationScenario {
            id,
            project_id: input.project_id.clone(),
            name: name.to_string(),
            description: input.description.clone(),
            base_schedule_version: input.base_schedule_version.clone(),
            changes: input.changes.clone(),
            duration_delta_minutes: diff.duration_delta_minutes,
            simulated_duration_minutes: diff.simulated_duration_minutes,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn list_scenarios(
        conn: &Connection,
        project_id: &str,
    ) -> Result<Vec<SavedSimulationScenario>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, name, description, base_schedule_version,
                    modifications_json, summary_json, created_at, updated_at
             FROM project_schedule_scenarios
             WHERE project_id = ?1
             ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map(params![project_id], |r| {
            let mods_json: String = r.get(5)?;
            let sum_json: String = r.get(6)?;
            let changes: Vec<SimulationChange> =
                serde_json::from_str(&mods_json).unwrap_or_default();
            let sum_val: serde_json::Value = serde_json::from_str(&sum_json).unwrap_or_default();
            Ok(SavedSimulationScenario {
                id: r.get(0)?,
                project_id: r.get(1)?,
                name: r.get(2)?,
                description: r.get(3)?,
                base_schedule_version: r.get(4)?,
                changes,
                duration_delta_minutes: sum_val["duration_delta_minutes"].as_i64().unwrap_or(0),
                simulated_duration_minutes: sum_val["simulated_duration_minutes"]
                    .as_i64()
                    .unwrap_or(0),
                created_at: r.get(7)?,
                updated_at: r.get(8)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn delete_scenario(conn: &Connection, scenario_id: &str) -> Result<(), AppError> {
        conn.execute(
            "DELETE FROM project_schedule_scenarios WHERE id = ?1",
            params![scenario_id],
        )?;
        Ok(())
    }

    /// Transactionally applies a verified `SimulationRequest` to the live project database.
    pub fn apply_simulation_to_project(
        conn: &Connection,
        request: &SimulationRequest,
        active_version: &str,
    ) -> Result<(), AppError> {
        if let Some(ref expected) = request.base_schedule_version {
            if expected != active_version {
                return Err(AppError::coded(
                    "SCHEDULE_CONFLICT",
                    format!(
                        "Schedule changed since this simulation was created (expected '{}', current '{}'). Re-simulate before applying.",
                        expected, active_version
                    ),
                    false,
                ));
            }
        }

        conn.execute_batch("SAVEPOINT apply_simulation_sp;")?;
        let res = (|| -> Result<(), AppError> {
            let mut virtual_id_map: HashMap<String, String> = HashMap::new();

            for change in &request.changes {
                match change {
                    SimulationChange::SetTaskDuration {
                        task_id,
                        duration_minutes,
                        duration_unit,
                    } => {
                        let real_id = virtual_id_map
                            .get(task_id)
                            .cloned()
                            .unwrap_or_else(|| task_id.clone());
                        let patch = UpdateTaskScheduleInput {
                            task_id: real_id,
                            planned_duration_minutes: Some(*duration_minutes),
                            duration_unit: *duration_unit,
                            ..Default::default()
                        };
                        Self::update_task_schedule_inner(conn, &patch)?;
                    }
                    SimulationChange::SetRemainingDuration {
                        task_id,
                        remaining_minutes,
                    } => {
                        let real_id = virtual_id_map
                            .get(task_id)
                            .cloned()
                            .unwrap_or_else(|| task_id.clone());
                        let patch = UpdateTaskScheduleInput {
                            task_id: real_id,
                            remaining_duration_minutes: Some(*remaining_minutes),
                            ..Default::default()
                        };
                        Self::update_task_schedule_inner(conn, &patch)?;
                    }
                    SimulationChange::DelayTaskStart {
                        task_id,
                        delay_minutes,
                    } => {
                        if *delay_minutes < 0 {
                            return Err(AppError::coded(
                                "INVALID_DURATION",
                                "Delay start minutes cannot be negative.",
                                false,
                            ));
                        }
                        let real_id = virtual_id_map
                            .get(task_id)
                            .cloned()
                            .unwrap_or_else(|| task_id.clone());
                        // Push all incoming dependencies forward by delay_minutes, or update SNET if root task
                        let incoming_ids: Vec<String> = {
                            let mut st = conn
                                .prepare("SELECT id FROM task_dependencies WHERE task_id = ?1")?;
                            let rows = st.query_map(params![real_id], |r| r.get(0))?;
                            rows.collect::<Result<Vec<_>, _>>()?
                        };
                        if incoming_ids.is_empty() {
                            let current = Self::load_calculation_input(conn, &request.project_id)?;
                            let cal = ScheduleCalendar::from_settings(
                                &current.settings,
                                &current.holidays,
                            )?;
                            let anchor = cal
                                .parse_datetime(
                                    current
                                        .settings
                                        .schedule_start_date
                                        .as_deref()
                                        .or(current.project_start_date.as_deref())
                                        .unwrap_or("2026-01-05"),
                                    false,
                                )
                                .unwrap_or_else(|_| Utc::now().with_timezone(&cal.tz));
                            let delayed_dt = cal.add_working_minutes(anchor, *delay_minutes)?;
                            let patch = UpdateTaskScheduleInput {
                                task_id: real_id,
                                constraint_type: Some(TaskConstraintType::Snet),
                                constraint_date: Some(delayed_dt.to_rfc3339()),
                                ..Default::default()
                            };
                            Self::update_task_schedule_inner(conn, &patch)?;
                        } else {
                            let now = Utc::now().to_rfc3339();
                            for dep_id in incoming_ids {
                                conn.execute(
                                    "UPDATE task_dependencies SET lag_minutes = lag_minutes + ?2, updated_at = ?3 WHERE id = ?1",
                                    params![dep_id, delay_minutes, now],
                                )?;
                            }
                        }
                    }
                    SimulationChange::SetConstraint {
                        task_id,
                        constraint_type,
                        constraint_date,
                    } => {
                        let real_id = virtual_id_map
                            .get(task_id)
                            .cloned()
                            .unwrap_or_else(|| task_id.clone());
                        let patch = UpdateTaskScheduleInput {
                            task_id: real_id,
                            constraint_type: Some(*constraint_type),
                            constraint_date: constraint_date.clone(),
                            clear_constraint_date: Some(constraint_date.is_none()),
                            ..Default::default()
                        };
                        Self::update_task_schedule_inner(conn, &patch)?;
                    }
                    SimulationChange::AddDependency {
                        task_id,
                        depends_on_task_id,
                        dependency_type,
                        lag_minutes,
                    } => {
                        let succ = virtual_id_map
                            .get(task_id)
                            .cloned()
                            .unwrap_or_else(|| task_id.clone());
                        let pred = virtual_id_map
                            .get(depends_on_task_id)
                            .cloned()
                            .unwrap_or_else(|| depends_on_task_id.clone());
                        ProjectRepository::add_dependency_detailed(
                            conn,
                            &succ,
                            &pred,
                            dependency_type.as_db_str(),
                            *lag_minutes,
                            None,
                        )?;
                    }
                    SimulationChange::RemoveDependency {
                        task_id,
                        depends_on_task_id,
                        dependency_type,
                    } => {
                        if let Some(dt) = dependency_type {
                            conn.execute(
                                "DELETE FROM task_dependencies WHERE task_id = ?1 AND depends_on_task_id = ?2 AND dependency_type = ?3",
                                params![task_id, depends_on_task_id, dt.as_db_str()],
                            )?;
                        } else {
                            ProjectRepository::remove_dependency(
                                conn,
                                task_id,
                                depends_on_task_id,
                            )?;
                        }
                    }
                    SimulationChange::UpdateDependency {
                        dependency_id,
                        dependency_type,
                        lag_minutes,
                    } => {
                        Self::update_dependency_relationship(
                            conn,
                            &UpdateDependencyInput {
                                id: dependency_id.clone(),
                                dependency_type: *dependency_type,
                                lag_minutes: *lag_minutes,
                                description: None,
                            },
                        )?;
                    }
                    SimulationChange::AddHoliday {
                        holiday_date,
                        title,
                    } => {
                        Self::add_holiday(
                            conn,
                            &CreateHolidayInput {
                                project_id: request.project_id.clone(),
                                holiday_date: holiday_date.clone(),
                                title: title.clone(),
                                description: Some("Added from What-If simulation scenario".into()),
                                category: Some("holiday".into()),
                            },
                        )?;
                    }
                    SimulationChange::RemoveHoliday { holiday_date } => {
                        conn.execute(
                            "DELETE FROM project_schedule_holidays WHERE project_id = ?1 AND holiday_date = ?2",
                            params![request.project_id, holiday_date],
                        )?;
                    }
                    SimulationChange::UpdateWorkHours {
                        workday_start,
                        workday_end,
                        working_days,
                    } => {
                        Self::update_schedule_settings(
                            conn,
                            &UpdateScheduleSettingsInput {
                                project_id: request.project_id.clone(),
                                workday_start: Some(workday_start.clone()),
                                workday_end: Some(workday_end.clone()),
                                working_days: Some(working_days.clone()),
                                ..Default::default()
                            },
                        )?;
                    }
                    SimulationChange::UpdateTargetDeadline { target_deadline } => {
                        let now = Utc::now().to_rfc3339();
                        conn.execute(
                            "UPDATE research_projects SET target_deadline = ?2, updated_at = ?3 WHERE id = ?1",
                            params![request.project_id, target_deadline, now],
                        )?;
                    }
                    SimulationChange::AddVirtualTask {
                        temp_id,
                        activity_code,
                        title,
                        phase,
                        duration_minutes,
                        duration_unit,
                        predecessor_ids,
                    } => {
                        let mapped_preds: Vec<String> = predecessor_ids
                            .iter()
                            .map(|p| virtual_id_map.get(p).cloned().unwrap_or_else(|| p.clone()))
                            .collect();
                        let details = Self::create_scheduled_task(
                            conn,
                            &CreateScheduledTaskInput {
                                task: CreateTaskInput {
                                    project_id: Some(request.project_id.clone()),
                                    title: title.clone(),
                                    phase: Some(phase.clone()),
                                    status: Some("todo".into()),
                                    priority: Some("medium".into()),
                                    dependency_task_ids: Some(mapped_preds),
                                    ..Default::default()
                                },
                                schedule: Some(UpdateTaskScheduleInput {
                                    activity_code: Some(activity_code.clone()),
                                    planned_duration_minutes: Some(*duration_minutes),
                                    duration_unit: Some(*duration_unit),
                                    ..Default::default()
                                }),
                                dependencies: None,
                            },
                        )?;
                        virtual_id_map.insert(temp_id.clone(), details.task_id);
                    }
                    SimulationChange::RemoveTask { task_id } => {
                        ProjectRepository::delete_task(conn, task_id)?;
                    }
                }
            }

            ProjectRepository::log_activity(
                conn,
                &request.project_id,
                "simulation_applied",
                "Applied What-If simulation scenario",
                Some(&format!(
                    "Applied {} schedule modifications",
                    request.changes.len()
                )),
            )?;
            Ok(())
        })();

        match res {
            Ok(()) => {
                conn.execute_batch("RELEASE SAVEPOINT apply_simulation_sp;")?;
                Ok(())
            }
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT apply_simulation_sp;");
                let _ = conn.execute_batch("RELEASE SAVEPOINT apply_simulation_sp;");
                Err(e)
            }
        }
    }

    // =========================================================================
    // Versioned Snapshots & Deduplicated Notifications
    // =========================================================================

    pub fn record_snapshot_if_new(
        conn: &Connection,
        result: &CPMProjectResult,
        reason: &str,
    ) -> Result<(), AppError> {
        let existing_id: Option<String> = conn
            .query_row(
                "SELECT id FROM project_schedule_snapshots WHERE project_id = ?1 AND input_hash = ?2 LIMIT 1",
                params![result.project_id, result.input_hash],
                |r| r.get(0),
            )
            .optional()?;
        if existing_id.is_some() {
            return Ok(());
        }

        let id = format!("snap_{}", Uuid::new_v4());
        let now = Utc::now().to_rfc3339();
        let snap_json = serde_json::to_string(result)?;
        conn.execute(
            "INSERT INTO project_schedule_snapshots (id, project_id, version, change_reason, input_hash, snapshot_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, result.project_id, result.schedule_version, reason, result.input_hash, snap_json, now],
        )?;

        // Retain at most 50 recent snapshots per project to bound SQLite growth
        conn.execute(
            "DELETE FROM project_schedule_snapshots
             WHERE project_id = ?1 AND id NOT IN (
                 SELECT id FROM project_schedule_snapshots WHERE project_id = ?1 ORDER BY created_at DESC LIMIT 50
             )",
            params![result.project_id],
        )?;
        Ok(())
    }

    pub fn list_snapshots(
        conn: &Connection,
        project_id: &str,
        limit: usize,
    ) -> Result<Vec<ScheduleSnapshotRecord>, AppError> {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, version, change_reason, input_hash, created_at
             FROM project_schedule_snapshots
             WHERE project_id = ?1
             ORDER BY created_at DESC
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![project_id, limit as i64], |r| {
            Ok(ScheduleSnapshotRecord {
                id: r.get(0)?,
                project_id: r.get(1)?,
                version: r.get(2)?,
                change_reason: r.get(3)?,
                input_hash: r.get(4)?,
                created_at: r.get(5)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn sync_notifications(
        conn: &Connection,
        project_id: &str,
        items: &[ScheduleNotificationItem],
    ) -> Result<Vec<ScheduleNotificationItem>, AppError> {
        for n in items {
            conn.execute(
                "INSERT OR IGNORE INTO project_schedule_notifications (
                    id, project_id, schedule_version, dedup_key, severity, title, message, is_read, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)",
                params![
                    n.id,
                    project_id,
                    n.schedule_version,
                    n.dedup_key,
                    n.severity.as_db_str(),
                    n.title,
                    n.message,
                    n.created_at
                ],
            )?;
        }

        let mut stmt = conn.prepare(
            "SELECT id, project_id, schedule_version, dedup_key, severity, title, message, is_read, created_at
             FROM project_schedule_notifications
             WHERE project_id = ?1
             ORDER BY created_at DESC
             LIMIT 40",
        )?;
        let rows = stmt.query_map(params![project_id], |r| {
            let sev_str: String = r.get(4)?;
            let severity = match sev_str.as_str() {
                "critical" => WarningSeverity::Critical,
                "warning" => WarningSeverity::Warning,
                _ => WarningSeverity::Info,
            };
            Ok(ScheduleNotificationItem {
                id: r.get(0)?,
                project_id: r.get(1)?,
                schedule_version: r.get(2)?,
                dedup_key: r.get(3)?,
                severity,
                title: r.get(5)?,
                message: r.get(6)?,
                is_read: r.get::<_, i64>(7)? != 0,
                created_at: r.get(8)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn mark_notification_read(
        conn: &Connection,
        notification_id: &str,
    ) -> Result<(), AppError> {
        conn.execute(
            "UPDATE project_schedule_notifications SET is_read = 1 WHERE id = ?1",
            params![notification_id],
        )?;
        Ok(())
    }

    // =========================================================================
    // Transactional Idempotent Research Template Import
    // =========================================================================

    pub fn apply_schedule_template(
        conn: &Connection,
        input: &ApplyTemplateInput,
    ) -> Result<Vec<TaskScheduleDetails>, AppError> {
        let _ = ProjectRepository::get_project(conn, &input.project_id)?.ok_or_else(|| {
            AppError::coded(
                "PROJECT_NOT_FOUND",
                format!("Research project '{}' was not found.", input.project_id),
                false,
            )
        })?;

        if input.activities.is_empty() {
            return Err(AppError::Validation(
                "Template must contain at least one activity.".into(),
            ));
        }

        // Guard against accidental double-clicks using an idempotency token recorded in activity log
        let token_marker = format!("template_token:{}", input.idempotency_token.trim());
        let already_applied: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM project_activity WHERE project_id = ?1 AND details LIKE ?2",
                params![input.project_id, format!("%{}%", token_marker)],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if already_applied > 0 {
            return Err(AppError::coded(
                "SCHEDULE_CONFLICT",
                "This template application request has already been applied.",
                false,
            ));
        }

        // Pre-validate internal DAG of template activities before writing
        let mut code_to_spec: HashMap<&str, &TemplateActivitySpec> = HashMap::new();
        for spec in &input.activities {
            if spec.estimated_duration_minutes < 0 {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    format!(
                        "Template activity '{}' has a negative duration.",
                        spec.title
                    ),
                    false,
                ));
            }
            if code_to_spec.insert(spec.code.as_str(), spec).is_some() {
                return Err(AppError::coded(
                    "SCHEDULE_CONFLICT",
                    format!("Duplicate activity code '{}' in template.", spec.code),
                    false,
                ));
            }
        }
        Self::ensure_project_task_details(conn, &input.project_id)?;

        // Collect already existing project codes so template imports into non-empty projects remain unique
        let mut existing_codes = HashSet::new();
        {
            let mut stmt = conn.prepare(
                "SELECT upper(activity_code) FROM task_schedule_details WHERE project_id = ?1",
            )?;
            let rows = stmt.query_map(params![input.project_id], |r| r.get::<_, String>(0))?;
            for r in rows {
                existing_codes.insert(r?);
            }
        }

        conn.execute_batch("SAVEPOINT apply_template_sp;")?;
        let res = (|| -> Result<Vec<TaskScheduleDetails>, AppError> {
            let mut spec_code_to_task_id: HashMap<String, String> = HashMap::new();
            let mut created = Vec::with_capacity(input.activities.len());

            for spec in &input.activities {
                let mut assigned_code = spec.code.trim().to_string();
                if existing_codes.contains(&assigned_code.to_ascii_uppercase()) {
                    assigned_code = next_available_activity_code(&existing_codes);
                }
                existing_codes.insert(assigned_code.to_ascii_uppercase());

                let details = Self::create_scheduled_task(
                    conn,
                    &CreateScheduledTaskInput {
                        task: CreateTaskInput {
                            project_id: Some(input.project_id.clone()),
                            title: spec.title.clone(),
                            description: Some(spec.description.clone()),
                            phase: Some(spec.phase.clone()),
                            status: Some("todo".into()),
                            priority: Some(spec.priority.clone()),
                            ..Default::default()
                        },
                        schedule: Some(UpdateTaskScheduleInput {
                            activity_code: Some(assigned_code),
                            planned_duration_minutes: Some(if spec.is_milestone {
                                0
                            } else {
                                spec.estimated_duration_minutes
                            }),
                            duration_unit: Some(spec.duration_unit),
                            is_milestone: Some(spec.is_milestone),
                            ..Default::default()
                        }),
                        dependencies: None,
                    },
                )?;
                spec_code_to_task_id.insert(spec.code.clone(), details.task_id.clone());
                created.push(details);
            }

            for spec in &input.activities {
                let Some(succ_id) = spec_code_to_task_id.get(&spec.code) else {
                    continue;
                };
                for pred_code in &spec.predecessors {
                    let pred_id = spec_code_to_task_id.get(pred_code).ok_or_else(|| {
                        AppError::coded(
                            "INVALID_DEPENDENCY",
                            format!(
                                "Template activity '{}' references missing predecessor '{}'.",
                                spec.code, pred_code
                            ),
                            false,
                        )
                    })?;
                    ProjectRepository::add_dependency_detailed(
                        conn,
                        succ_id,
                        pred_id,
                        spec.dependency_type.as_db_str(),
                        spec.lag_minutes,
                        None,
                    )?;
                }
            }

            ProjectRepository::log_activity(
                conn,
                &input.project_id,
                "template_applied",
                &format!("Applied schedule template '{}'", input.template_id),
                Some(&format!(
                    "Added {} activities ({})",
                    created.len(),
                    token_marker
                )),
            )?;
            Ok(created)
        })();

        match res {
            Ok(list) => {
                conn.execute_batch("RELEASE SAVEPOINT apply_template_sp;")?;
                Ok(list)
            }
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT apply_template_sp;");
                let _ = conn.execute_batch("RELEASE SAVEPOINT apply_template_sp;");
                Err(e)
            }
        }
    }
}

/// Generates unique, human-friendly activity codes (`A..Z`, `A1..Z1`, `ACT-001`...) without reusing codes.
pub fn next_available_activity_code(used: &HashSet<String>) -> String {
    let used_upper: HashSet<String> = used.iter().map(|s| s.to_ascii_uppercase()).collect();
    for ch in b'A'..=b'Z' {
        let cand = (ch as char).to_string();
        if !used_upper.contains(&cand) {
            return cand;
        }
    }
    for round in 1..=99 {
        for ch in b'A'..=b'Z' {
            let cand = format!("{}{}", ch as char, round);
            if !used_upper.contains(&cand) {
                return cand;
            }
        }
    }
    let mut seq = 1usize;
    loop {
        let cand = format!("ACT-{seq:03}");
        if !used_upper.contains(&cand) {
            return cand;
        }
        seq += 1;
    }
}
