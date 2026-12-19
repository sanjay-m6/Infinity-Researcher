//! Pure-Rust, deterministic Critical Path Method (CPM) mathematical engine.
//!
//! Supports standard Finish-to-Start as well as generalized Precedence Diagram Method
//! (FS, SS, FF, SF with signed lags), working/elapsed duration calendars, forecast vs
//! planned modes, explicit date constraints, separate unconstrained vs deadline float
//! analysis, DP critical-path counting, bounded path enumeration, and human-readable
//! step-by-step calculation explanations.

use std::collections::{BTreeSet, HashMap, HashSet};

use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use sha2::{Digest, Sha256};

use crate::domain::cpm::*;
use crate::domain::projects::ProjectMilestone;
use crate::errors::AppError;
use crate::services::cpm_graph::{
    build_and_validate_graph, CpmDependencyInput, CpmTaskInput, ValidatedCpmGraph,
};
use crate::services::schedule_calendar::ScheduleCalendar;

pub const MAX_ENUMERATED_CRITICAL_PATHS: usize = 200;

/// Full input bundle required to compute a project schedule purely in memory.
#[derive(Debug, Clone)]
pub struct CpmCalculationInput {
    pub project_id: String,
    pub project_title: String,
    pub project_status: String,
    pub domain_name: Option<String>,
    pub project_start_date: Option<String>,
    pub target_deadline: Option<String>,
    pub settings: ProjectScheduleSettings,
    pub holidays: Vec<HolidayEntry>,
    pub tasks: Vec<CpmTaskInput>,
    pub dependencies: Vec<CpmDependencyInput>,
    pub milestones: Vec<ProjectMilestone>,
    pub status_timestamp: Option<DateTime<Utc>>,
}

/// Computes the deterministic input hash for caching & optimistic concurrency.
pub fn compute_schedule_input_hash(input: &CpmCalculationInput) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.project_id.as_bytes());
    hasher.update(input.project_start_date.as_deref().unwrap_or("").as_bytes());
    hasher.update(input.target_deadline.as_deref().unwrap_or("").as_bytes());
    hasher.update(input.settings.timezone.as_bytes());
    hasher.update(input.settings.workday_start.as_bytes());
    hasher.update(input.settings.workday_end.as_bytes());
    hasher.update(input.settings.scheduling_mode.as_db_str().as_bytes());
    hasher.update(input.settings.near_critical_threshold_minutes.to_le_bytes());

    for wd in &input.settings.working_days {
        hasher.update(wd.to_le_bytes());
    }
    for h in &input.holidays {
        hasher.update(h.holiday_date.as_bytes());
    }

    let mut tasks_sorted: Vec<&CpmTaskInput> = input.tasks.iter().collect();
    tasks_sorted.sort_by(|a, b| a.task_id.cmp(&b.task_id));
    for t in tasks_sorted {
        hasher.update(t.task_id.as_bytes());
        hasher.update(t.activity_code.as_bytes());
        hasher.update(t.status.as_bytes());
        hasher.update(t.planned_duration_minutes.unwrap_or(-1).to_le_bytes());
        hasher.update(t.remaining_duration_minutes.unwrap_or(-1).to_le_bytes());
        hasher.update(t.duration_mode.as_db_str().as_bytes());
        hasher.update([u8::from(t.include_in_cpm), u8::from(t.is_milestone)]);
        hasher.update(t.constraint_type.as_db_str().as_bytes());
        hasher.update(t.constraint_date.as_deref().unwrap_or("").as_bytes());
    }

    let mut deps_sorted: Vec<&CpmDependencyInput> = input.dependencies.iter().collect();
    deps_sorted.sort_by(|a, b| {
        a.task_id
            .cmp(&b.task_id)
            .then_with(|| a.depends_on_task_id.cmp(&b.depends_on_task_id))
            .then_with(|| {
                a.dependency_type
                    .as_db_str()
                    .cmp(b.dependency_type.as_db_str())
            })
    });
    for d in deps_sorted {
        hasher.update(d.task_id.as_bytes());
        hasher.update(d.depends_on_task_id.as_bytes());
        hasher.update(d.dependency_type.as_db_str().as_bytes());
        hasher.update(d.lag_minutes.to_le_bytes());
    }

    let digest = hasher.finalize();
    let hex_chars: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
    hex_chars
}

/// Executes the complete deterministic CPM schedule calculation in memory without DB access.
pub fn calculate_schedule(input: &CpmCalculationInput) -> Result<CPMProjectResult, AppError> {
    let calendar = ScheduleCalendar::from_settings(&input.settings, &input.holidays)?;
    let input_hash = compute_schedule_input_hash(input);
    let schedule_version = format!("v_{}", &input_hash[..12.min(input_hash.len())]);
    let now_utc = input.status_timestamp.unwrap_or_else(Utc::now);

    let anchor_dt = resolve_project_anchor(&calendar, input, now_utc)?;

    // Build & validate DAG
    let graph = match build_and_validate_graph(&input.tasks, &input.dependencies) {
        Ok(g) => g,
        Err(Err(app_err)) => return Err(app_err),
        Err(Ok(cycle_err)) => {
            return Ok(build_invalid_cycle_result(
                input,
                &schedule_version,
                &input_hash,
                &cycle_err.message,
                cycle_err.cycle_ids,
                now_utc,
            ));
        }
    };

    calculate_on_validated_graph(
        input,
        &calendar,
        &graph,
        anchor_dt,
        &schedule_version,
        &input_hash,
        now_utc,
    )
}

fn resolve_project_anchor(
    calendar: &ScheduleCalendar,
    input: &CpmCalculationInput,
    now_utc: DateTime<Utc>,
) -> Result<DateTime<Tz>, AppError> {
    let candidate = input
        .settings
        .schedule_start_date
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            input
                .project_start_date
                .as_deref()
                .filter(|s| !s.trim().is_empty())
        });

    if let Some(raw) = candidate {
        let dt = calendar.parse_datetime(raw, false)?;
        calendar.snap_forward_to_work_start(dt)
    } else {
        let today = now_utc.with_timezone(&calendar.tz).date_naive();
        let today_start = calendar.parse_datetime(&today.format("%Y-%m-%d").to_string(), false)?;
        calendar.snap_forward_to_work_start(today_start)
    }
}

fn calculate_on_validated_graph(
    input: &CpmCalculationInput,
    calendar: &ScheduleCalendar,
    graph: &ValidatedCpmGraph,
    anchor_dt: DateTime<Tz>,
    schedule_version: &str,
    input_hash: &str,
    now_utc: DateTime<Utc>,
) -> Result<CPMProjectResult, AppError> {
    let n = graph.nodes.len();
    let mut warnings = graph.warnings.clone();
    let status_dt = now_utc.with_timezone(&calendar.tz);
    let status_offset = calendar
        .working_minutes_between(anchor_dt, status_dt)?
        .max(0);

    // 1. Collect legacy tasks needing duration review and effective durations
    let mut legacy_review = Vec::new();
    let mut missing_duration_ids = Vec::new();
    let mut durations = vec![0i64; n];
    let mut is_completed = vec![false; n];
    let mut has_missing_duration = vec![false; n];
    let mut actual_start_offsets: Vec<Option<i64>> = vec![None; n];
    let mut actual_finish_offsets: Vec<Option<i64>> = vec![None; n];
    let mut min_start_constraints = vec![0i64; n];
    let mut max_finish_constraints: Vec<Option<i64>> = vec![None; n];

    let is_forecast = input.settings.scheduling_mode == SchedulingMode::Forecast;

    for (i, node) in graph.nodes.iter().enumerate() {
        is_completed[i] = node.status == "completed";

        // Validate mixed duration mode / lag warnings if any
        if node.is_milestone {
            durations[i] = 0;
            if let Some(p) = node.planned_duration_minutes {
                if p > 0 {
                    warnings.push(ScheduleWarning {
                        code: "MILESTONE_NONZERO_DURATION".to_string(),
                        severity: WarningSeverity::Info,
                        task_ids: vec![node.task_id.clone()],
                        title: "Milestone duration normalized to 0".to_string(),
                        message: format!(
                            "Activity '{}' ({}) is marked as a milestone, so its scheduling duration is treated as 0.",
                            node.title, node.activity_code
                        ),
                        suggested_action: None,
                    });
                }
            }
        } else if is_forecast && is_completed[i] {
            // Preserve historical completion; remaining effort is 0 after actual completion
            let hist_dur = node.planned_duration_minutes.unwrap_or(0).max(0);
            durations[i] = hist_dur;
        } else if is_forecast {
            let eff = node
                .remaining_duration_minutes
                .or(node.planned_duration_minutes);
            match eff {
                Some(d) => durations[i] = d.max(0),
                None => {
                    has_missing_duration[i] = true;
                    missing_duration_ids.push(node.task_id.clone());
                    durations[i] = 0;
                    legacy_review.push(build_legacy_review_item(node));
                }
            }
        } else {
            match node.planned_duration_minutes {
                Some(d) => durations[i] = d.max(0),
                None => {
                    has_missing_duration[i] = true;
                    missing_duration_ids.push(node.task_id.clone());
                    durations[i] = 0;
                    legacy_review.push(build_legacy_review_item(node));
                }
            }
        }

        // Convert elapsed duration into equivalent working-span axis minutes when starting at anchor
        // (and on edges below, evaluate calendar boundaries directly when Elapsed mode is used).
        if node.duration_mode == DurationMode::Elapsed && durations[i] > 0 && !node.is_milestone {
            // Note: actual wall-clock span is preserved via `calendar.add_elapsed_minutes` on output timestamps.
        }

        // Actual dates in Forecast mode
        if is_forecast {
            if let Some(ref raw_as) = node.actual_start_at.as_ref().or(node.start_date.as_ref()) {
                if !raw_as.trim().is_empty() {
                    if let Ok(dt) = calendar.parse_datetime(raw_as, false) {
                        actual_start_offsets[i] =
                            Some(calendar.working_minutes_between(anchor_dt, dt)?);
                    }
                }
            }
            if is_completed[i] {
                if let Some(ref raw_af) = node.completed_at.as_ref().or(node.due_date.as_ref()) {
                    if !raw_af.trim().is_empty() {
                        if let Ok(dt) = calendar.parse_datetime(raw_af, true) {
                            actual_finish_offsets[i] =
                                Some(calendar.working_minutes_between(anchor_dt, dt)?);
                        }
                    }
                }
            }
            if let (Some(a_s), Some(a_f)) = (actual_start_offsets[i], actual_finish_offsets[i]) {
                if a_f < a_s {
                    warnings.push(ScheduleWarning {
                        code: "INCONSISTENT_ACTUAL_DATES".to_string(),
                        severity: WarningSeverity::Warning,
                        task_ids: vec![node.task_id.clone()],
                        title: "Recorded completion precedes actual start date".to_string(),
                        message: format!(
                            "Activity '{}' ({}) has a recorded finish earlier than its start date.",
                            node.title, node.activity_code
                        ),
                        suggested_action: Some("Review actual start and finish dates".to_string()),
                    });
                }
            }
        }

        // Explicit task date constraints
        if node.constraint_type != TaskConstraintType::Asap {
            if let Some(ref c_raw) = node.constraint_date {
                let end_of_day = matches!(
                    node.constraint_type,
                    TaskConstraintType::Fnet | TaskConstraintType::Fnlt | TaskConstraintType::Mfo
                );
                let c_dt = calendar.parse_datetime(c_raw, end_of_day).map_err(|_| {
                    AppError::coded(
                        "INVALID_CONSTRAINT",
                        format!(
                            "Invalid constraint date '{}' on activity '{}' ({}).",
                            c_raw, node.title, node.activity_code
                        ),
                        false,
                    )
                })?;
                let c_off = calendar.working_minutes_between(anchor_dt, c_dt)?;
                match node.constraint_type {
                    TaskConstraintType::Snet => {
                        min_start_constraints[i] = min_start_constraints[i].max(c_off);
                    }
                    TaskConstraintType::Snlt => {
                        let max_f = c_off.checked_add(durations[i]).ok_or_else(|| {
                            AppError::coded(
                                "SCHEDULE_OVERFLOW",
                                "Constraint offset overflow.",
                                false,
                            )
                        })?;
                        max_finish_constraints[i] =
                            Some(max_finish_constraints[i].map_or(max_f, |prev| prev.min(max_f)));
                    }
                    TaskConstraintType::Fnet => {
                        let min_s = c_off.checked_sub(durations[i]).ok_or_else(|| {
                            AppError::coded(
                                "SCHEDULE_OVERFLOW",
                                "Constraint offset overflow.",
                                false,
                            )
                        })?;
                        min_start_constraints[i] = min_start_constraints[i].max(min_s);
                    }
                    TaskConstraintType::Fnlt => {
                        max_finish_constraints[i] =
                            Some(max_finish_constraints[i].map_or(c_off, |prev| prev.min(c_off)));
                    }
                    TaskConstraintType::Mso => {
                        min_start_constraints[i] = min_start_constraints[i].max(c_off);
                        let max_f = c_off.checked_add(durations[i]).ok_or_else(|| {
                            AppError::coded(
                                "SCHEDULE_OVERFLOW",
                                "Constraint offset overflow.",
                                false,
                            )
                        })?;
                        max_finish_constraints[i] =
                            Some(max_finish_constraints[i].map_or(max_f, |prev| prev.min(max_f)));
                    }
                    TaskConstraintType::Mfo => {
                        let min_s = c_off.checked_sub(durations[i]).ok_or_else(|| {
                            AppError::coded(
                                "SCHEDULE_OVERFLOW",
                                "Constraint offset overflow.",
                                false,
                            )
                        })?;
                        min_start_constraints[i] = min_start_constraints[i].max(min_s);
                        max_finish_constraints[i] =
                            Some(max_finish_constraints[i].map_or(c_off, |prev| prev.min(c_off)));
                    }
                    TaskConstraintType::Asap => {}
                }
            } else {
                warnings.push(ScheduleWarning {
                    code: "MISSING_CONSTRAINT_DATE".to_string(),
                    severity: WarningSeverity::Warning,
                    task_ids: vec![node.task_id.clone()],
                    title: "Constraint type configured without a constraint date".to_string(),
                    message: format!(
                        "Activity '{}' ({}) has constraint {:?} but no constraint date.",
                        node.title, node.activity_code, node.constraint_type
                    ),
                    suggested_action: Some("Set a constraint date or reset to ASAP".to_string()),
                });
            }
        }

        // In Forecast mode, unfinished work cannot start before status_offset unless already started
        if is_forecast && !is_completed[i] {
            if let Some(a_start) = actual_start_offsets[i] {
                if node.status == "in_progress" {
                    // Started at actual_start; remaining work runs from max(status_offset, actual_start)
                    let resume = status_offset.max(a_start);
                    min_start_constraints[i] = min_start_constraints[i].max(resume);
                } else {
                    min_start_constraints[i] = min_start_constraints[i].max(status_offset);
                }
            } else {
                min_start_constraints[i] = min_start_constraints[i].max(status_offset);
            }
        }
    }

    if !missing_duration_ids.is_empty() {
        warnings.push(ScheduleWarning {
            code: "MISSING_DURATION".to_string(),
            severity: WarningSeverity::Warning,
            task_ids: missing_duration_ids.clone(),
            title: format!("{} activities have no planned duration", missing_duration_ids.len()),
            message: format!(
                "{} activities are missing planned scheduling durations. Complete their scheduling details or review estimated hours to compute the full critical path.",
                missing_duration_ids.len()
            ),
            suggested_action: Some("Review missing durations or convert estimated hours".to_string()),
        });
    }

    if n > 0 && graph.edges.is_empty() {
        warnings.push(ScheduleWarning {
            code: "NO_DEPENDENCIES".to_string(),
            severity: WarningSeverity::Info,
            task_ids: Vec::new(),
            title: "Activities run independently".to_string(),
            message: "These activities currently run independently. Add dependencies to model the order of your research work.".to_string(),
            suggested_action: None,
        });
    }

    // 2. Compute effective edge weights on the shared linear time axis (with checked arithmetic)
    //    For generalized PDM:
    //    FS(L): W = D_i + L
    //    SS(L): W = L
    //    FF(L): W = D_i + L - D_j
    //    SF(L): W = L - D_j
    let m = graph.edges.len();
    let mut edge_weights = vec![0i64; m];
    for (e_idx, edge) in graph.edges.iter().enumerate() {
        let p_idx = graph.index_by_id[&edge.depends_on_task_id];
        let s_idx = graph.index_by_id[&edge.task_id];
        let d_pred = durations[p_idx];
        let d_succ = durations[s_idx];

        let w = match edge.dependency_type {
            DependencyType::FinishToStart => {
                d_pred.checked_add(edge.lag_minutes).ok_or_else(|| {
                    AppError::coded("SCHEDULE_OVERFLOW", "Edge weight overflow.", false)
                })?
            }
            DependencyType::StartToStart => edge.lag_minutes,
            DependencyType::FinishToFinish => d_pred
                .checked_add(edge.lag_minutes)
                .and_then(|v| v.checked_sub(d_succ))
                .ok_or_else(|| {
                    AppError::coded("SCHEDULE_OVERFLOW", "Edge weight overflow.", false)
                })?,
            DependencyType::StartToFinish => {
                edge.lag_minutes.checked_sub(d_succ).ok_or_else(|| {
                    AppError::coded("SCHEDULE_OVERFLOW", "Edge weight overflow.", false)
                })?
            }
        };
        edge_weights[e_idx] = w;
    }

    // 3. Forward Pass in topological order
    let mut es = vec![0i64; n];
    let mut ef = vec![0i64; n];
    let mut es_driving_preds: Vec<Vec<(usize, usize, i64)>> = vec![Vec::new(); n];

    for &u in &graph.topo_order {
        let mut best_es = min_start_constraints[u];
        let mut driving = Vec::new();

        for &e_idx in &graph.incoming[u] {
            let p = graph.index_by_id[&graph.edges[e_idx].depends_on_task_id];
            // If forecast mode & predecessor is completed, respect its recorded finish if valid, else 0
            let pred_base_es = if is_forecast && is_completed[p] {
                if let Some(af) = actual_finish_offsets[p] {
                    af.checked_sub(durations[p]).unwrap_or(es[p])
                } else {
                    es[p]
                }
            } else {
                es[p]
            };

            let candidate_es = if graph.nodes[p].duration_mode == DurationMode::Elapsed
                && graph.nodes[p].task_id != graph.nodes[u].task_id
            {
                // Mixed calendar evaluation: convert elapsed end to anchor working minutes
                let p_start_dt = calendar.working_offset_to_start_dt(anchor_dt, pred_base_es)?;
                let p_end_dt = calendar.add_elapsed_minutes(p_start_dt, durations[p])?;
                let eff_finish_working = calendar.working_minutes_between(anchor_dt, p_end_dt)?;
                match graph.edges[e_idx].dependency_type {
                    DependencyType::FinishToStart => {
                        eff_finish_working.checked_add(graph.edges[e_idx].lag_minutes)
                    }
                    DependencyType::StartToStart => {
                        pred_base_es.checked_add(graph.edges[e_idx].lag_minutes)
                    }
                    DependencyType::FinishToFinish => eff_finish_working
                        .checked_add(graph.edges[e_idx].lag_minutes)
                        .and_then(|v| v.checked_sub(durations[u])),
                    DependencyType::StartToFinish => pred_base_es
                        .checked_add(graph.edges[e_idx].lag_minutes)
                        .and_then(|v| v.checked_sub(durations[u])),
                }
                .ok_or_else(|| {
                    AppError::coded(
                        "SCHEDULE_OVERFLOW",
                        "Forward pass duration overflow.",
                        false,
                    )
                })?
            } else {
                pred_base_es
                    .checked_add(edge_weights[e_idx])
                    .ok_or_else(|| {
                        AppError::coded(
                            "SCHEDULE_OVERFLOW",
                            "Forward pass duration overflow.",
                            false,
                        )
                    })?
            };

            if candidate_es > best_es {
                best_es = candidate_es;
                driving.clear();
                driving.push((p, e_idx, candidate_es));
            } else if candidate_es == best_es {
                driving.push((p, e_idx, candidate_es));
            }
        }

        // In forecast mode, completed tasks keep their recorded historical start/finish if present
        if is_forecast && is_completed[u] {
            if let (Some(a_s), Some(a_f)) = (actual_start_offsets[u], actual_finish_offsets[u]) {
                es[u] = a_s;
                ef[u] = a_f.max(a_s);
            } else {
                es[u] = best_es;
                ef[u] = best_es.checked_add(durations[u]).ok_or_else(|| {
                    AppError::coded("SCHEDULE_OVERFLOW", "Earliest finish overflow.", false)
                })?;
            }
        } else {
            es[u] = best_es;
            ef[u] = best_es.checked_add(durations[u]).ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Earliest finish overflow.", false)
            })?;
        }
        es_driving_preds[u] = driving;
    }

    let project_duration_minutes = ef.iter().copied().max().unwrap_or(0).max(0);

    // 4. Backward Pass in reverse topological order (unconstrained by project target deadline)
    let mut ls = vec![0i64; n];
    let mut lf = vec![project_duration_minutes; n];
    let mut lf_driving_succs: Vec<Vec<(usize, usize, i64)>> = vec![Vec::new(); n];

    for &u in graph.topo_order.iter().rev() {
        let mut best_ls = project_duration_minutes
            .checked_sub(durations[u])
            .ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Backward pass underflow.", false)
            })?;

        if let Some(max_fin) = max_finish_constraints[u] {
            let max_start = max_fin.checked_sub(durations[u]).ok_or_else(|| {
                AppError::coded(
                    "SCHEDULE_OVERFLOW",
                    "Constraint backward pass underflow.",
                    false,
                )
            })?;
            best_ls = best_ls.min(max_start);
        }

        let mut driving = Vec::new();
        for &e_idx in &graph.outgoing[u] {
            let succ = graph.index_by_id[&graph.edges[e_idx].task_id];
            let cand_ls = ls[succ].checked_sub(edge_weights[e_idx]).ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Backward pass underflow.", false)
            })?;
            if cand_ls < best_ls {
                best_ls = cand_ls;
                driving.clear();
                driving.push((succ, e_idx, cand_ls));
            } else if cand_ls == best_ls {
                driving.push((succ, e_idx, cand_ls));
            }
        }

        if is_forecast && is_completed[u] {
            ls[u] = es[u];
            lf[u] = ef[u];
        } else {
            ls[u] = best_ls;
            lf[u] = best_ls.checked_add(durations[u]).ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Latest finish overflow.", false)
            })?;
        }
        lf_driving_succs[u] = driving;
    }

    // 5. Total Float, Free Float, Criticality, and Near-Criticality
    let mut total_float = vec![0i64; n];
    let mut free_float = vec![0i64; n];
    let mut is_critical = vec![false; n];
    let mut is_near_critical = vec![false; n];
    let mut has_negative_float = false;

    for i in 0..n {
        total_float[i] = ls[i]
            .checked_sub(es[i])
            .ok_or_else(|| AppError::coded("SCHEDULE_OVERFLOW", "Total float overflow.", false))?;

        if total_float[i] < 0 {
            has_negative_float = true;
        }

        // Generalized Free Float = min(project boundary slack, min outgoing constraint slack)
        let boundary_slack = project_duration_minutes
            .checked_sub(ef[i])
            .unwrap_or(0)
            .max(0);
        let mut min_ff = boundary_slack;
        for &e_idx in &graph.outgoing[i] {
            let succ = graph.index_by_id[&graph.edges[e_idx].task_id];
            let edge_slack = es[succ]
                .checked_sub(es[i].checked_add(edge_weights[e_idx]).unwrap_or(es[i]))
                .unwrap_or(0);
            min_ff = min_ff.min(edge_slack);
        }
        free_float[i] = min_ff;

        if is_forecast && is_completed[i] {
            total_float[i] = 0;
            free_float[i] = 0;
            is_critical[i] = false;
            is_near_critical[i] = false;
        } else {
            is_critical[i] = total_float[i] <= 0;
            is_near_critical[i] = total_float[i] > 0
                && total_float[i] <= input.settings.near_critical_threshold_minutes;
        }
    }

    if has_negative_float {
        let neg_ids: Vec<String> = (0..n)
            .filter(|&i| total_float[i] < 0)
            .map(|i| graph.nodes[i].task_id.clone())
            .collect();
        warnings.push(ScheduleWarning {
            code: "NEGATIVE_FLOAT".to_string(),
            severity: WarningSeverity::Critical,
            task_ids: neg_ids,
            title: "Negative schedule float detected".to_string(),
            message: "Hard date constraints cause negative float on one or more activities; review constraint dates or reduce predecessor durations.".to_string(),
            suggested_action: Some("Relax hard date constraints or shorten critical predecessors".to_string()),
        });
    }

    // 6. Critical Edges & DP Critical Path Analysis
    let mut is_edge_critical = vec![false; m];
    let mut edge_free_slack = vec![0i64; m];
    for (e_idx, edge) in graph.edges.iter().enumerate() {
        let p = graph.index_by_id[&edge.depends_on_task_id];
        let s = graph.index_by_id[&edge.task_id];
        let w = edge_weights[e_idx];
        edge_free_slack[e_idx] = es[s].saturating_sub(es[p].saturating_add(w));
        is_edge_critical[e_idx] = is_critical[p]
            && is_critical[s]
            && es[p].saturating_add(w) == es[s]
            && ls[p].saturating_add(w) == ls[s];
    }

    let (total_critical_path_count, critical_paths, paths_truncated, shared_critical_task_ids) =
        compute_critical_paths_dp_and_bounded(
            graph,
            &durations,
            &es,
            &ef,
            &is_critical,
            &is_edge_critical,
            project_duration_minutes,
        );

    // 7. Deadline Buffer & Calendar Dates
    let predicted_finish_dt = if n == 0 {
        None
    } else if project_duration_minutes == 0 {
        Some(anchor_dt)
    } else {
        Some(calendar.working_offset_to_finish_dt(
            anchor_dt,
            project_duration_minutes,
            project_duration_minutes,
        )?)
    };

    let (deadline_working_minutes, deadline_buffer_minutes, deadline_violated) =
        if let Some(ref raw_deadline) = input.target_deadline {
            if !raw_deadline.trim().is_empty() {
                if let Ok(dl_dt) = calendar.parse_datetime(raw_deadline, true) {
                    let dl_work = calendar.working_minutes_between(anchor_dt, dl_dt)?;
                    let buffer =
                        dl_work
                            .checked_sub(project_duration_minutes)
                            .ok_or_else(|| {
                                AppError::coded(
                                    "SCHEDULE_OVERFLOW",
                                    "Deadline buffer overflow.",
                                    false,
                                )
                            })?;
                    (Some(dl_work), Some(buffer), buffer < 0)
                } else {
                    warnings.push(ScheduleWarning {
                        code: "INVALID_CALENDAR".to_string(),
                        severity: WarningSeverity::Warning,
                        task_ids: Vec::new(),
                        title: "Target deadline could not be parsed".to_string(),
                        message: format!("Unable to parse project deadline '{}'.", raw_deadline),
                        suggested_action: Some("Update target deadline in Settings".to_string()),
                    });
                    (None, None, false)
                }
            } else {
                (None, None, false)
            }
        } else {
            (None, None, false)
        };

    if let Some(buf) = deadline_buffer_minutes {
        if buf < 0 {
            let days_late = (-buf as f64 / calendar.working_minutes_per_day as f64).ceil() as i64;
            warnings.push(ScheduleWarning {
                code: "DEADLINE_EXCEEDED".to_string(),
                severity: WarningSeverity::Critical,
                task_ids: Vec::new(),
                title: "Predicted completion exceeds submission deadline".to_string(),
                message: format!(
                    "Your research project is predicted to finish approximately {} working day(s) after the submission deadline.",
                    days_late.max(1)
                ),
                suggested_action: Some("Run What-If Delay Simulator to evaluate schedule compression".to_string()),
            });
        } else {
            let days_left = buf / calendar.working_minutes_per_day;
            let is_near_threshold = input
                .settings
                .deadline_warning_days
                .iter()
                .any(|&d| days_left <= d);
            if is_near_threshold && n > 0 {
                warnings.push(ScheduleWarning {
                    code: "DEADLINE_APPROACHING".to_string(),
                    severity: WarningSeverity::Warning,
                    task_ids: Vec::new(),
                    title: "Submission deadline buffer is tight".to_string(),
                    message: format!("Remaining deadline buffer is {} working day(s).", days_left),
                    suggested_action: Some(
                        "Monitor critical and near-critical activities closely".to_string(),
                    ),
                });
            }
        }
    }

    // 8. Build per-task results + explanations + blocked detection
    let mut blocked_count = 0usize;
    let mut completed_count = 0usize;
    let mut task_results = Vec::with_capacity(n);

    for (i, node) in graph.nodes.iter().enumerate() {
        if is_completed[i] {
            completed_count += 1;
        }
        let mut unmet_preds = Vec::new();
        let mut pred_ids = Vec::with_capacity(graph.incoming[i].len());
        let mut incoming_deps = Vec::with_capacity(graph.incoming[i].len());
        for &e_idx in &graph.incoming[i] {
            let dep = &graph.edges[e_idx];
            pred_ids.push(dep.depends_on_task_id.clone());
            let p_idx = graph.index_by_id[&dep.depends_on_task_id];
            if !is_completed[p_idx] {
                unmet_preds.push(graph.nodes[p_idx].activity_code.clone());
            }
            incoming_deps.push(TaskDependencyDetailed {
                id: dep.id.clone(),
                task_id: dep.task_id.clone(),
                depends_on_task_id: dep.depends_on_task_id.clone(),
                dependency_type: dep.dependency_type,
                lag_minutes: dep.lag_minutes,
                description: dep.description.clone(),
                created_at: String::new(),
                updated_at: String::new(),
            });
        }

        let mut succ_ids = Vec::with_capacity(graph.outgoing[i].len());
        let mut outgoing_deps = Vec::with_capacity(graph.outgoing[i].len());
        for &e_idx in &graph.outgoing[i] {
            let dep = &graph.edges[e_idx];
            succ_ids.push(dep.task_id.clone());
            outgoing_deps.push(TaskDependencyDetailed {
                id: dep.id.clone(),
                task_id: dep.task_id.clone(),
                depends_on_task_id: dep.depends_on_task_id.clone(),
                dependency_type: dep.dependency_type,
                lag_minutes: dep.lag_minutes,
                description: dep.description.clone(),
                created_at: String::new(),
                updated_at: String::new(),
            });
        }

        let is_blocked = !is_completed[i] && (node.status == "blocked" || !unmet_preds.is_empty());
        if is_blocked {
            blocked_count += 1;
            if node.status == "blocked" && unmet_preds.is_empty() {
                warnings.push(ScheduleWarning {
                    code: "BLOCKED_UNKNOWN_RELEASE".to_string(),
                    severity: WarningSeverity::Warning,
                    task_ids: vec![node.task_id.clone()],
                    title: "Blocked activity without predecessor link".to_string(),
                    message: format!(
                        "Activity '{}' ({}) is marked blocked without an explicit prerequisite release task; predicted dates carry uncertainty.",
                        node.title, node.activity_code
                    ),
                    suggested_action: Some("Link the blocking prerequisite or clear blocked status".to_string()),
                });
            }
        }

        let sched_start_dt = if is_forecast && is_completed[i] && actual_start_offsets[i].is_some()
        {
            calendar
                .working_offset_to_start_dt(anchor_dt, actual_start_offsets[i].unwrap_or(es[i]))?
        } else {
            calendar.working_offset_to_start_dt(anchor_dt, es[i])?
        };
        let sched_finish_dt =
            if is_forecast && is_completed[i] && actual_finish_offsets[i].is_some() {
                calendar.working_offset_to_finish_dt(
                    anchor_dt,
                    actual_finish_offsets[i].unwrap_or(ef[i]),
                    durations[i],
                )?
            } else if node.duration_mode == DurationMode::Elapsed
                && !node.is_milestone
                && durations[i] > 0
            {
                calendar.add_elapsed_minutes(sched_start_dt, durations[i])?
            } else {
                calendar.working_offset_to_finish_dt(anchor_dt, ef[i], durations[i])?
            };

        let is_overdue = !is_completed[i] && sched_finish_dt < status_dt;
        let deadline_constrained_float =
            deadline_buffer_minutes.map(|buf| total_float[i].saturating_add(buf));

        let paper_progress = if node.linked_papers_count > 0 {
            Some((node.reviewed_papers_count as f64 / node.linked_papers_count as f64) * 100.0)
        } else {
            None
        };

        let progress_percent = if is_completed[i] {
            100.0
        } else if let (Some(p), Some(r)) = (
            node.planned_duration_minutes,
            node.remaining_duration_minutes,
        ) {
            if p > 0 {
                (((p - r).clamp(0, p) as f64) / (p as f64)) * 100.0
            } else {
                0.0
            }
        } else if node.status == "in_progress" {
            50.0
        } else {
            0.0
        };

        let (explanation_es, explanation_ef, explanation_ls, explanation_lf) =
            format_task_explanations(
                node,
                i,
                durations[i],
                es[i],
                ef[i],
                ls[i],
                lf[i],
                project_duration_minutes,
                calendar.working_minutes_per_day,
                graph,
                &es_driving_preds[i],
                &lf_driving_succs[i],
            );

        task_results.push(CPMTaskResult {
            task_id: node.task_id.clone(),
            activity_code: node.activity_code.clone(),
            title: node.title.clone(),
            description: node.description.clone(),
            phase: node.phase.clone(),
            status: node.status.clone(),
            priority: node.priority.clone(),
            milestone_id: node.milestone_id.clone(),
            milestone_title: node.milestone_title.clone(),
            parent_task_id: node.parent_task_id.clone(),
            is_summary: false,
            is_milestone: node.is_milestone,
            include_in_cpm: node.include_in_cpm,
            duration_mode: node.duration_mode,
            duration_unit: node.duration_unit,
            planned_duration_minutes: node.planned_duration_minutes,
            effective_duration_minutes: durations[i],
            remaining_duration_minutes: node.remaining_duration_minutes,
            estimated_hours: node.estimated_hours,
            actual_hours: node.actual_hours,
            earliest_start: es[i],
            earliest_finish: ef[i],
            latest_start: ls[i],
            latest_finish: lf[i],
            total_float: total_float[i],
            free_float: free_float[i],
            deadline_constrained_float,
            is_critical: is_critical[i],
            is_near_critical: is_near_critical[i],
            is_blocked,
            is_overdue,
            is_completed: is_completed[i],
            is_cancelled: false,
            has_missing_duration: has_missing_duration[i],
            predecessor_ids: pred_ids,
            successor_ids: succ_ids,
            incoming_dependencies: incoming_deps,
            outgoing_dependencies: outgoing_deps,
            scheduled_start: Some(sched_start_dt.to_rfc3339()),
            scheduled_finish: Some(sched_finish_dt.to_rfc3339()),
            actual_start: node.actual_start_at.clone(),
            actual_finish: node.completed_at.clone(),
            constraint_type: node.constraint_type,
            constraint_date: node.constraint_date.clone(),
            schedule_notes: node.schedule_notes.clone(),
            optimistic_duration_minutes: node.optimistic_duration_minutes,
            most_likely_duration_minutes: node.most_likely_duration_minutes,
            pessimistic_duration_minutes: node.pessimistic_duration_minutes,
            linked_papers_count: node.linked_papers_count,
            reviewed_papers_count: node.reviewed_papers_count,
            paper_review_progress_percent: paper_progress,
            progress_percent,
            explanation_es,
            explanation_ef,
            explanation_ls,
            explanation_lf,
        });
    }

    // 9. Build edge results
    let edge_results: Vec<CPMEdgeResult> = graph
        .edges
        .iter()
        .enumerate()
        .map(|(e_idx, edge)| {
            let p_idx = graph.index_by_id[&edge.depends_on_task_id];
            let s_idx = graph.index_by_id[&edge.task_id];
            CPMEdgeResult {
                id: edge.id.clone(),
                from_task_id: edge.depends_on_task_id.clone(),
                to_task_id: edge.task_id.clone(),
                from_code: graph.nodes[p_idx].activity_code.clone(),
                to_code: graph.nodes[s_idx].activity_code.clone(),
                dependency_type: edge.dependency_type,
                lag_minutes: edge.lag_minutes,
                effective_weight_minutes: edge_weights[e_idx],
                is_critical: is_edge_critical[e_idx],
                free_slack_minutes: edge_free_slack[e_idx],
                description: edge.description.clone(),
            }
        })
        .collect();

    // 10. Bottleneck identification (critical tasks with highest out-degree or shared across paths)
    let mut bottleneck_ids: Vec<(usize, String)> = (0..n)
        .filter(|&i| is_critical[i] || is_near_critical[i])
        .map(|i| {
            let fan = graph.outgoing[i].len() + graph.incoming[i].len();
            let shared_bonus =
                usize::from(shared_critical_task_ids.contains(&graph.nodes[i].task_id)) * 3;
            let crit_bonus = usize::from(is_critical[i]) * 2;
            (
                fan + shared_bonus + crit_bonus,
                graph.nodes[i].task_id.clone(),
            )
        })
        .collect();
    bottleneck_ids.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let bottleneck_task_ids: Vec<String> = bottleneck_ids
        .into_iter()
        .take(5)
        .map(|(_, id)| id)
        .collect();

    // 11. Milestone views
    let milestone_views =
        build_milestone_views(&input.milestones, &task_results, calendar, anchor_dt)?;

    let calendar_duration_days = predicted_finish_dt
        .map(|f| ScheduleCalendar::calendar_days_between(anchor_dt, f))
        .unwrap_or(0);

    let critical_task_count = is_critical.iter().filter(|&&c| c).count();
    let near_critical_task_count = is_near_critical.iter().filter(|&&c| c).count();
    let missing_duration_count = has_missing_duration.iter().filter(|&&m| m).count();

    let schedule_health = if has_negative_float || deadline_violated {
        ScheduleHealthStatus::Delayed
    } else if missing_duration_count > 0 {
        ScheduleHealthStatus::IncompleteData
    } else if warnings.iter().any(|w| {
        matches!(
            w.severity,
            WarningSeverity::Warning | WarningSeverity::Critical
        )
    }) {
        ScheduleHealthStatus::AtRisk
    } else {
        ScheduleHealthStatus::OnTrack
    };

    Ok(CPMProjectResult {
        project_id: input.project_id.clone(),
        project_title: input.project_title.clone(),
        project_status: input.project_status.clone(),
        domain_name: input.domain_name.clone(),
        schedule_version: schedule_version.to_string(),
        input_hash: input_hash.to_string(),
        scheduling_mode: input.settings.scheduling_mode,
        project_start_date: Some(anchor_dt.to_rfc3339()),
        target_deadline: input.target_deadline.clone(),
        project_duration_minutes,
        calendar_duration_days,
        predicted_finish: predicted_finish_dt.map(|d| d.to_rfc3339()),
        deadline_buffer_minutes,
        deadline_working_minutes,
        deadline_violated,
        schedule_health,
        critical_task_count,
        near_critical_task_count,
        total_scheduled_tasks: n,
        completed_task_count: completed_count,
        blocked_task_count: blocked_count,
        missing_duration_count,
        total_critical_path_count,
        critical_paths,
        paths_truncated,
        shared_critical_task_ids,
        bottleneck_task_ids,
        tasks: task_results,
        edges: edge_results,
        milestones: milestone_views,
        warnings,
        legacy_tasks_needing_review: legacy_review,
        settings: input.settings.clone(),
        holidays: input.holidays.clone(),
        calculated_at: now_utc.to_rfc3339(),
        is_valid: true,
        validation_error: None,
        validation_cycle_path: None,
    })
}

fn compute_critical_paths_dp_and_bounded(
    graph: &ValidatedCpmGraph,
    durations: &[i64],
    es: &[i64],
    ef: &[i64],
    is_critical: &[bool],
    is_edge_critical: &[bool],
    project_duration: i64,
) -> (u64, Vec<CPMCriticalPath>, bool, Vec<String>) {
    let n = graph.nodes.len();
    if n == 0 || !is_critical.iter().any(|&c| c) {
        return (0, Vec::new(), false, Vec::new());
    }

    // Build tight critical adjacency
    let mut crit_out: Vec<Vec<(usize, usize)>> = vec![Vec::new(); n];
    let mut crit_in_count = vec![0usize; n];
    for (e_idx, edge) in graph.edges.iter().enumerate() {
        if is_edge_critical[e_idx] {
            let p = graph.index_by_id[&edge.depends_on_task_id];
            let s = graph.index_by_id[&edge.task_id];
            crit_out[p].push((s, e_idx));
            crit_in_count[s] += 1;
        }
    }

    // Identify valid start & finish nodes on tight critical chains
    let mut is_crit_end = vec![false; n];
    for i in 0..n {
        if is_critical[i] && crit_out[i].is_empty() && ef[i] == project_duration {
            is_crit_end[i] = true;
        }
    }

    // DP in reverse topological order: number of critical paths from u to any critical finish
    let mut dp_count = vec![0u64; n];
    for &u in graph.topo_order.iter().rev() {
        if !is_critical[u] {
            continue;
        }
        if is_crit_end[u] {
            dp_count[u] = 1;
        } else {
            let mut sum = 0u64;
            for &(v, _) in &crit_out[u] {
                sum = sum.saturating_add(dp_count[v]);
            }
            dp_count[u] = sum;
        }
    }

    let mut crit_starts = Vec::new();
    let mut total_paths = 0u64;
    for &u in &graph.topo_order {
        if is_critical[u] && crit_in_count[u] == 0 && dp_count[u] > 0 {
            crit_starts.push(u);
            total_paths = total_paths.saturating_add(dp_count[u]);
        }
    }

    // Bounded enumeration up to MAX_ENUMERATED_CRITICAL_PATHS
    let mut enumerated: Vec<CPMCriticalPath> = Vec::new();
    let mut truncated = total_paths > MAX_ENUMERATED_CRITICAL_PATHS as u64;
    let mut cur_nodes: Vec<usize> = Vec::new();
    let mut cur_edges: Vec<usize> = Vec::new();

    for start in crit_starts {
        if enumerated.len() >= MAX_ENUMERATED_CRITICAL_PATHS {
            truncated = true;
            break;
        }
        enumerate_paths_dfs(
            start,
            graph,
            &crit_out,
            &is_crit_end,
            &dp_count,
            &mut cur_nodes,
            &mut cur_edges,
            &mut enumerated,
            &mut truncated,
            durations,
            es,
            ef,
            project_duration,
        );
    }

    // Identify critical tasks shared across >= 2 enumerated critical paths
    let mut task_path_freq: HashMap<String, usize> = HashMap::new();
    for path in &enumerated {
        for tid in &path.task_ids {
            *task_path_freq.entry(tid.clone()).or_insert(0) += 1;
        }
    }
    let mut shared_ids: Vec<String> = if enumerated.len() >= 2 {
        task_path_freq
            .into_iter()
            .filter(|(_, count)| *count >= 2)
            .map(|(id, _)| id)
            .collect()
    } else {
        Vec::new()
    };
    shared_ids.sort();

    (total_paths, enumerated, truncated, shared_ids)
}

#[allow(clippy::too_many_arguments)]
fn enumerate_paths_dfs(
    u: usize,
    graph: &ValidatedCpmGraph,
    crit_out: &[Vec<(usize, usize)>],
    is_crit_end: &[bool],
    dp_count: &[u64],
    cur_nodes: &mut Vec<usize>,
    cur_edges: &mut Vec<usize>,
    out_paths: &mut Vec<CPMCriticalPath>,
    truncated: &mut bool,
    _durations: &[i64],
    _es: &[i64],
    _ef: &[i64],
    project_duration: i64,
) {
    if out_paths.len() >= MAX_ENUMERATED_CRITICAL_PATHS {
        *truncated = true;
        return;
    }

    cur_nodes.push(u);

    if is_crit_end[u] && crit_out[u].is_empty() {
        let idx = out_paths.len() + 1;
        let task_ids: Vec<String> = cur_nodes
            .iter()
            .map(|&i| graph.nodes[i].task_id.clone())
            .collect();
        let activity_codes: Vec<String> = cur_nodes
            .iter()
            .map(|&i| graph.nodes[i].activity_code.clone())
            .collect();
        let dependency_ids: Vec<String> = cur_edges
            .iter()
            .map(|&ei| graph.edges[ei].id.clone())
            .collect();

        let mut phase_set = BTreeSet::new();
        let mut ms_set = BTreeSet::new();
        for &ni in cur_nodes.iter() {
            phase_set.insert(graph.nodes[ni].phase.clone());
            if let Some(ref mid) = graph.nodes[ni].milestone_id {
                ms_set.insert(mid.clone());
            }
        }

        out_paths.push(CPMCriticalPath {
            id: format!("cp_{:02}", idx),
            name: format!("Critical Path {:02}", idx),
            task_ids,
            activity_codes,
            dependency_ids,
            duration_minutes: project_duration,
            phases: phase_set.into_iter().collect(),
            milestone_ids: ms_set.into_iter().collect(),
        });
    } else {
        for &(v, e_idx) in &crit_out[u] {
            if dp_count[v] == 0 {
                continue;
            }
            if out_paths.len() >= MAX_ENUMERATED_CRITICAL_PATHS {
                *truncated = true;
                break;
            }
            cur_edges.push(e_idx);
            enumerate_paths_dfs(
                v,
                graph,
                crit_out,
                is_crit_end,
                dp_count,
                cur_nodes,
                cur_edges,
                out_paths,
                truncated,
                _durations,
                _es,
                _ef,
                project_duration,
            );
            cur_edges.pop();
        }
    }

    cur_nodes.pop();
}

#[allow(clippy::too_many_arguments)]
fn format_task_explanations(
    node: &CpmTaskInput,
    _idx: usize,
    duration: i64,
    es: i64,
    ef: i64,
    ls: i64,
    lf: i64,
    project_duration: i64,
    work_mins_per_day: i64,
    graph: &ValidatedCpmGraph,
    driving_preds: &[(usize, usize, i64)],
    driving_succs: &[(usize, usize, i64)],
) -> (String, String, String, String) {
    let fmt_val = |mins: i64| -> String {
        if work_mins_per_day > 0 && mins % work_mins_per_day == 0 {
            format!("{}d ({}m)", mins / work_mins_per_day, mins)
        } else if mins % 60 == 0 {
            format!("{}h ({}m)", mins / 60, mins)
        } else {
            format!("{}m", mins)
        }
    };

    let es_exp = if graph.incoming[_idx].is_empty() {
        format!(
            "No predecessors; {} starts at {} (ES = {}).",
            node.activity_code,
            fmt_val(es),
            fmt_val(es)
        )
    } else {
        let mut parts = Vec::new();
        for &(p_idx, e_idx, val) in driving_preds {
            let p_node = &graph.nodes[p_idx];
            let dep = &graph.edges[e_idx];
            parts.push(format!(
                "{} ({}) via {} => {}",
                p_node.title,
                p_node.activity_code,
                dep.dependency_type.short_code(),
                fmt_val(val)
            ));
        }
        format!(
            "Maximum across predecessor constraints [{}] => ES = {}.",
            parts.join("; "),
            fmt_val(es)
        )
    };

    let ef_exp = format!(
        "EF = ES ({}) + Duration ({}) = {}.",
        fmt_val(es),
        fmt_val(duration),
        fmt_val(ef)
    );

    let lf_exp = if graph.outgoing[_idx].is_empty() {
        format!(
            "Terminal activity; LF bounded by Project Duration ({}) => LF = {}.",
            fmt_val(project_duration),
            fmt_val(lf)
        )
    } else {
        let mut parts = Vec::new();
        for &(s_idx, e_idx, val) in driving_succs {
            let s_node = &graph.nodes[s_idx];
            let dep = &graph.edges[e_idx];
            parts.push(format!(
                "{} ({}) via {} => LS bound {}",
                s_node.title,
                s_node.activity_code,
                dep.dependency_type.short_code(),
                fmt_val(val)
            ));
        }
        format!(
            "Minimum across successor constraints [{}] => LF = {}.",
            parts.join("; "),
            fmt_val(lf)
        )
    };

    let ls_exp = format!(
        "LS = LF ({}) - Duration ({}) = {}.",
        fmt_val(lf),
        fmt_val(duration),
        fmt_val(ls)
    );

    (es_exp, ef_exp, ls_exp, lf_exp)
}

fn build_legacy_review_item(node: &CpmTaskInput) -> LegacyTaskReviewItem {
    let (suggested_minutes, suggested_unit) = match node.estimated_hours {
        Some(h) if h > 0.0 => {
            let mins = (h * 60.0).round() as i64;
            let unit = if mins % 480 == 0 {
                DurationUnit::Days
            } else {
                DurationUnit::Hours
            };
            (Some(mins), unit)
        }
        _ => (None, DurationUnit::Days),
    };

    LegacyTaskReviewItem {
        task_id: node.task_id.clone(),
        activity_code: node.activity_code.clone(),
        title: node.title.clone(),
        estimated_hours: node.estimated_hours,
        suggested_minutes,
        suggested_unit,
    }
}

fn build_milestone_views(
    milestones: &[ProjectMilestone],
    tasks: &[CPMTaskResult],
    calendar: &ScheduleCalendar,
    anchor_dt: DateTime<Tz>,
) -> Result<Vec<ScheduleMilestoneView>, AppError> {
    let mut views = Vec::with_capacity(milestones.len());
    for ms in milestones {
        let linked: Vec<&CPMTaskResult> = tasks
            .iter()
            .filter(|t| t.milestone_id.as_deref() == Some(ms.id.as_str()))
            .collect();
        let linked_task_ids: Vec<String> = linked.iter().map(|t| t.task_id.clone()).collect();
        let critical_linked_task_ids: Vec<String> = linked
            .iter()
            .filter(|t| t.is_critical)
            .map(|t| t.task_id.clone())
            .collect();

        let max_ef = linked.iter().map(|t| t.earliest_finish).max();
        let predicted_dt = if let Some(ef_mins) = max_ef {
            Some(calendar.working_offset_to_finish_dt(anchor_dt, ef_mins, ef_mins)?)
        } else {
            None
        };

        let (is_delayed, variance_minutes) =
            if let (Some(pred), Some(ref due_raw)) = (predicted_dt, &ms.due_date) {
                if let Ok(due_dt) = calendar.parse_datetime(due_raw, true) {
                    let var = calendar.working_minutes_between(pred, due_dt)?; // negative if pred > due
                    (var < 0 && !ms.is_completed, Some(var))
                } else {
                    (false, None)
                }
            } else {
                (false, None)
            };

        views.push(ScheduleMilestoneView {
            milestone: ms.clone(),
            predicted_date: predicted_dt.map(|d| d.to_rfc3339()),
            linked_task_ids,
            critical_linked_task_ids,
            is_delayed,
            variance_minutes,
        });
    }
    Ok(views)
}

fn build_invalid_cycle_result(
    input: &CpmCalculationInput,
    schedule_version: &str,
    input_hash: &str,
    error_message: &str,
    cycle_ids: Vec<String>,
    now_utc: DateTime<Utc>,
) -> CPMProjectResult {
    let cycle_set: HashSet<&str> = cycle_ids.iter().map(String::as_str).collect();
    let tasks: Vec<CPMTaskResult> = input
        .tasks
        .iter()
        .map(|t| CPMTaskResult {
            task_id: t.task_id.clone(),
            activity_code: t.activity_code.clone(),
            title: t.title.clone(),
            description: t.description.clone(),
            phase: t.phase.clone(),
            status: t.status.clone(),
            priority: t.priority.clone(),
            milestone_id: t.milestone_id.clone(),
            milestone_title: t.milestone_title.clone(),
            parent_task_id: t.parent_task_id.clone(),
            is_summary: false,
            is_milestone: t.is_milestone,
            include_in_cpm: t.include_in_cpm,
            duration_mode: t.duration_mode,
            duration_unit: t.duration_unit,
            planned_duration_minutes: t.planned_duration_minutes,
            effective_duration_minutes: t.planned_duration_minutes.unwrap_or(0),
            remaining_duration_minutes: t.remaining_duration_minutes,
            estimated_hours: t.estimated_hours,
            actual_hours: t.actual_hours,
            earliest_start: 0,
            earliest_finish: 0,
            latest_start: 0,
            latest_finish: 0,
            total_float: 0,
            free_float: 0,
            deadline_constrained_float: None,
            is_critical: cycle_set.contains(t.task_id.as_str()),
            is_near_critical: false,
            is_blocked: true,
            is_overdue: false,
            is_completed: t.status == "completed",
            is_cancelled: t.status == "cancelled",
            has_missing_duration: t.planned_duration_minutes.is_none(),
            predecessor_ids: Vec::new(),
            successor_ids: Vec::new(),
            incoming_dependencies: Vec::new(),
            outgoing_dependencies: Vec::new(),
            scheduled_start: None,
            scheduled_finish: None,
            actual_start: t.actual_start_at.clone(),
            actual_finish: t.completed_at.clone(),
            constraint_type: t.constraint_type,
            constraint_date: t.constraint_date.clone(),
            schedule_notes: t.schedule_notes.clone(),
            optimistic_duration_minutes: t.optimistic_duration_minutes,
            most_likely_duration_minutes: t.most_likely_duration_minutes,
            pessimistic_duration_minutes: t.pessimistic_duration_minutes,
            linked_papers_count: t.linked_papers_count,
            reviewed_papers_count: t.reviewed_papers_count,
            paper_review_progress_percent: None,
            progress_percent: 0.0,
            explanation_es: error_message.to_string(),
            explanation_ef: error_message.to_string(),
            explanation_ls: error_message.to_string(),
            explanation_lf: error_message.to_string(),
        })
        .collect();

    CPMProjectResult {
        project_id: input.project_id.clone(),
        project_title: input.project_title.clone(),
        project_status: input.project_status.clone(),
        domain_name: input.domain_name.clone(),
        schedule_version: schedule_version.to_string(),
        input_hash: input_hash.to_string(),
        scheduling_mode: input.settings.scheduling_mode,
        project_start_date: input.project_start_date.clone(),
        target_deadline: input.target_deadline.clone(),
        project_duration_minutes: 0,
        calendar_duration_days: 0,
        predicted_finish: None,
        deadline_buffer_minutes: None,
        deadline_working_minutes: None,
        deadline_violated: false,
        schedule_health: ScheduleHealthStatus::InvalidSchedule,
        critical_task_count: 0,
        near_critical_task_count: 0,
        total_scheduled_tasks: tasks.len(),
        completed_task_count: 0,
        blocked_task_count: 0,
        missing_duration_count: 0,
        total_critical_path_count: 0,
        critical_paths: Vec::new(),
        paths_truncated: false,
        shared_critical_task_ids: Vec::new(),
        bottleneck_task_ids: Vec::new(),
        tasks,
        edges: Vec::new(),
        milestones: Vec::new(),
        warnings: vec![ScheduleWarning {
            code: "CIRCULAR_DEPENDENCY".to_string(),
            severity: WarningSeverity::Critical,
            task_ids: cycle_ids.clone(),
            title: "Circular dependency detected".to_string(),
            message: error_message.to_string(),
            suggested_action: Some(
                "Remove one of the cycle edges to restore DAG validity".to_string(),
            ),
        }],
        legacy_tasks_needing_review: Vec::new(),
        settings: input.settings.clone(),
        holidays: input.holidays.clone(),
        calculated_at: now_utc.to_rfc3339(),
        is_valid: false,
        validation_error: Some(error_message.to_string()),
        validation_cycle_path: Some(cycle_ids),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 480; // 8h * 60m

    fn make_settings(mode: SchedulingMode) -> ProjectScheduleSettings {
        ProjectScheduleSettings {
            project_id: "proj_test".into(),
            timezone: "UTC".into(),
            workday_start: "09:00".into(),
            workday_end: "17:00".into(),
            working_days: vec![1, 2, 3, 4, 5],
            break_intervals: vec![],
            near_critical_threshold_minutes: DAY,
            schedule_start_date: Some("2026-01-05".into()),
            scheduling_mode: mode,
            deadline_warning_days: vec![14, 7, 3, 1],
            date_display_format: "YYYY-MM-DD".into(),
            first_day_of_week: 1,
            last_active_view: "overview".into(),
            working_minutes_per_day: DAY,
            created_at: "2026-01-01T00:00:00Z".into(),
            updated_at: "2026-01-01T00:00:00Z".into(),
        }
    }

    fn make_task(code: &str, title: &str, days: Option<i64>) -> CpmTaskInput {
        CpmTaskInput {
            task_id: format!("t_{}", code),
            activity_code: code.into(),
            title: title.into(),
            description: None,
            phase: "research".into(),
            status: "todo".into(),
            priority: "medium".into(),
            milestone_id: None,
            milestone_title: None,
            parent_task_id: None,
            sort_order: 0,
            planned_duration_minutes: days.map(|d| d * DAY),
            remaining_duration_minutes: None,
            duration_unit: DurationUnit::Days,
            duration_mode: DurationMode::Working,
            include_in_cpm: true,
            is_milestone: false,
            constraint_type: TaskConstraintType::Asap,
            constraint_date: None,
            start_date: None,
            due_date: None,
            actual_start_at: None,
            completed_at: None,
            estimated_hours: None,
            actual_hours: None,
            schedule_notes: None,
            optimistic_duration_minutes: None,
            most_likely_duration_minutes: None,
            pessimistic_duration_minutes: None,
            linked_papers_count: 0,
            reviewed_papers_count: 0,
        }
    }

    fn make_dep(
        pred: &str,
        succ: &str,
        dep_type: DependencyType,
        lag_days: i64,
    ) -> CpmDependencyInput {
        CpmDependencyInput {
            id: format!("d_{}_{}_{}", pred, succ, dep_type.short_code()),
            task_id: format!("t_{}", succ),
            depends_on_task_id: format!("t_{}", pred),
            dependency_type: dep_type,
            lag_minutes: lag_days * DAY,
            description: None,
        }
    }

    fn mandatory_24_day_fixture() -> CpmCalculationInput {
        CpmCalculationInput {
            project_id: "proj_test".into(),
            project_title: "Deep Learning Paper".into(),
            project_status: "active".into(),
            domain_name: Some("Machine Learning".into()),
            project_start_date: Some("2026-01-05".into()),
            target_deadline: None,
            settings: make_settings(SchedulingMode::Planned),
            holidays: vec![],
            tasks: vec![
                make_task("A", "Literature Review", Some(5)),
                make_task("B", "Dataset Collection", Some(4)),
                make_task("C", "Research Methodology", Some(3)),
                make_task("D", "Data Preprocessing", Some(2)),
                make_task("E", "Model Training", Some(6)),
                make_task("F", "Results Evaluation", Some(3)),
                make_task("G", "Research Paper Writing", Some(5)),
                make_task("H", "Final Review and Submission", Some(2)),
            ],
            dependencies: vec![
                make_dep("A", "C", DependencyType::FinishToStart, 0),
                make_dep("B", "D", DependencyType::FinishToStart, 0),
                make_dep("C", "E", DependencyType::FinishToStart, 0),
                make_dep("D", "E", DependencyType::FinishToStart, 0),
                make_dep("E", "F", DependencyType::FinishToStart, 0),
                make_dep("F", "G", DependencyType::FinishToStart, 0),
                make_dep("G", "H", DependencyType::FinishToStart, 0),
            ],
            milestones: vec![],
            status_timestamp: None,
        }
    }

    #[test]
    fn test_mandatory_24_day_cpm_fixture_and_simulations() {
        let base = mandatory_24_day_fixture();
        let res = calculate_schedule(&base).expect("base calculation");
        assert!(res.is_valid);
        assert_eq!(res.project_duration_minutes, 24 * DAY);
        assert_eq!(res.critical_task_count, 6);
        assert_eq!(res.total_scheduled_tasks - res.critical_task_count, 2);
        assert_eq!(res.total_critical_path_count, 1);
        assert_eq!(
            res.critical_paths[0].activity_codes,
            vec!["A", "C", "E", "F", "G", "H"]
        );

        let by_code: HashMap<&str, &CPMTaskResult> = res
            .tasks
            .iter()
            .map(|t| (t.activity_code.as_str(), t))
            .collect();
        let check = |c: &str, es: i64, ef: i64, ls: i64, lf: i64, tf: i64, ff: i64| {
            let t = by_code[c];
            assert_eq!(t.earliest_start, es * DAY, "{c} ES");
            assert_eq!(t.earliest_finish, ef * DAY, "{c} EF");
            assert_eq!(t.latest_start, ls * DAY, "{c} LS");
            assert_eq!(t.latest_finish, lf * DAY, "{c} LF");
            assert_eq!(t.total_float, tf * DAY, "{c} TF");
            assert_eq!(t.free_float, ff * DAY, "{c} FF");
        };
        check("A", 0, 5, 0, 5, 0, 0);
        check("B", 0, 4, 2, 6, 2, 0);
        check("C", 5, 8, 5, 8, 0, 0);
        check("D", 4, 6, 6, 8, 2, 2);
        check("E", 8, 14, 8, 14, 0, 0);
        check("F", 14, 17, 14, 17, 0, 0);
        check("G", 17, 22, 17, 22, 0, 0);
        check("H", 22, 24, 22, 24, 0, 0);

        // Simulation test 1: Increase Activity E from 6 days to 9 days => 27 days
        let mut sim1 = base.clone();
        sim1.tasks[4].planned_duration_minutes = Some(9 * DAY);
        assert_eq!(
            calculate_schedule(&sim1).unwrap().project_duration_minutes,
            27 * DAY
        );

        // Simulation test 2: Increase Activity B from 4 days to 5 days => 24 days
        let mut sim2 = base.clone();
        sim2.tasks[1].planned_duration_minutes = Some(5 * DAY);
        assert_eq!(
            calculate_schedule(&sim2).unwrap().project_duration_minutes,
            24 * DAY
        );

        // Simulation test 3: Increase Activity B from 4 days to 6 days => 24 days + 2 critical paths
        let mut sim3 = base.clone();
        sim3.tasks[1].planned_duration_minutes = Some(6 * DAY);
        let r3 = calculate_schedule(&sim3).unwrap();
        assert_eq!(r3.project_duration_minutes, 24 * DAY);
        assert_eq!(r3.total_critical_path_count, 2);
        let paths: Vec<Vec<String>> = r3
            .critical_paths
            .iter()
            .map(|p| p.activity_codes.clone())
            .collect();
        assert!(paths.contains(&vec![
            "A".into(),
            "C".into(),
            "E".into(),
            "F".into(),
            "G".into(),
            "H".into()
        ]));
        assert!(paths.contains(&vec![
            "B".into(),
            "D".into(),
            "E".into(),
            "F".into(),
            "G".into(),
            "H".into()
        ]));

        // Simulation test 4: Increase Activity B from 4 days to 7 days => 25 days, B->D->E->F->G->H critical
        let mut sim4 = base.clone();
        sim4.tasks[1].planned_duration_minutes = Some(7 * DAY);
        let r4 = calculate_schedule(&sim4).unwrap();
        assert_eq!(r4.project_duration_minutes, 25 * DAY);
        assert_eq!(r4.total_critical_path_count, 1);
        assert_eq!(
            r4.critical_paths[0].activity_codes,
            vec!["B", "D", "E", "F", "G", "H"]
        );

        // Simulation test 5: Introduce dependency H -> A => rejected circular dependency
        let mut sim5 = base;
        sim5.dependencies
            .push(make_dep("H", "A", DependencyType::FinishToStart, 0));
        let r5 = calculate_schedule(&sim5).unwrap();
        assert!(!r5.is_valid);
        assert_eq!(r5.schedule_health, ScheduleHealthStatus::InvalidSchedule);
        assert!(r5.validation_cycle_path.is_some());
    }

    #[test]
    fn test_generalized_ss_ff_sf_and_lag_lead() {
        // A (4d) -> B (3d) via SS + 1d => B starts at day 1, finishes day 4
        // B (3d) -> C (2d) via FF + 1d => C finishes >= 4 + 1 = 5 => C starts day 3, finishes day 5
        // C (2d) -> D (2d) via SF + 4d => D finishes >= 3 + 4 = 7 => D starts day 5, finishes day 7
        let input = CpmCalculationInput {
            project_id: "p_gen".into(),
            project_title: "PDM".into(),
            project_status: "active".into(),
            domain_name: None,
            project_start_date: Some("2026-01-05".into()),
            target_deadline: None,
            settings: make_settings(SchedulingMode::Planned),
            holidays: vec![],
            tasks: vec![
                make_task("A", "A", Some(4)),
                make_task("B", "B", Some(3)),
                make_task("C", "C", Some(2)),
                make_task("D", "D", Some(2)),
            ],
            dependencies: vec![
                make_dep("A", "B", DependencyType::StartToStart, 1),
                make_dep("B", "C", DependencyType::FinishToFinish, 1),
                make_dep("C", "D", DependencyType::StartToFinish, 4),
            ],
            milestones: vec![],
            status_timestamp: None,
        };
        let res = calculate_schedule(&input).unwrap();
        assert_eq!(res.project_duration_minutes, 7 * DAY);
        let map: HashMap<&str, &CPMTaskResult> = res
            .tasks
            .iter()
            .map(|t| (t.activity_code.as_str(), t))
            .collect();
        assert_eq!(map["A"].earliest_start, 0);
        assert_eq!(map["B"].earliest_start, 1 * DAY);
        assert_eq!(map["C"].earliest_start, 3 * DAY);
        assert_eq!(map["D"].earliest_start, 5 * DAY);
        assert_eq!(map["D"].earliest_finish, 7 * DAY);

        // FS negative lead (-2d): A(5d) -> B(3d) FS - 2d => B starts day 3, finishes day 6
        let lead_in = CpmCalculationInput {
            dependencies: vec![make_dep("A", "B", DependencyType::FinishToStart, -2)],
            tasks: vec![make_task("A", "A", Some(5)), make_task("B", "B", Some(3))],
            ..input
        };
        let lead_res = calculate_schedule(&lead_in).unwrap();
        assert_eq!(lead_res.project_duration_minutes, 6 * DAY);
    }

    #[test]
    fn test_deadline_preserves_baseline_critical_path() {
        let mut input = mandatory_24_day_fixture();
        // Set generous deadline 30 working days after Monday 2026-01-05 (6 weeks = Feb 13 17:00)
        input.target_deadline = Some("2026-02-13".into());
        let res = calculate_schedule(&input).unwrap();
        assert_eq!(res.project_duration_minutes, 24 * DAY);
        assert_eq!(res.critical_task_count, 6);
        assert!(res.deadline_buffer_minutes.unwrap() > 0);
        assert!(!res.deadline_violated);

        // Earlier deadline: 20 working days (Jan 30) => negative buffer (-4d)
        input.target_deadline = Some("2026-01-30".into());
        let late = calculate_schedule(&input).unwrap();
        assert!(late.deadline_violated);
        assert_eq!(late.deadline_buffer_minutes, Some(-4 * DAY));
        assert_eq!(late.schedule_health, ScheduleHealthStatus::Delayed);
    }

    #[test]
    fn test_critical_edges_do_not_falsely_connect_two_critical_tasks() {
        // A(5) -> C(5), and A(5) -> B(1) -> C(5) where A and C are critical,
        // wait: A->B is non-critical, B->C is non-critical.
        // Now test A(5)->B(5)->D(5) (all critical) PLUS a slack edge A->D (FS=0)!
        // Both A and D are critical (TF=0), yet edge A->D has slack = ES(D) - EF(A) = 10 - 5 = 5 != 0!
        let input = CpmCalculationInput {
            project_id: "p_edge".into(),
            project_title: "Edge Check".into(),
            project_status: "active".into(),
            domain_name: None,
            project_start_date: Some("2026-01-05".into()),
            target_deadline: None,
            settings: make_settings(SchedulingMode::Planned),
            holidays: vec![],
            tasks: vec![
                make_task("A", "A", Some(5)),
                make_task("B", "B", Some(5)),
                make_task("D", "D", Some(5)),
            ],
            dependencies: vec![
                make_dep("A", "B", DependencyType::FinishToStart, 0),
                make_dep("B", "D", DependencyType::FinishToStart, 0),
                make_dep("A", "D", DependencyType::FinishToStart, 0),
            ],
            milestones: vec![],
            status_timestamp: None,
        };
        let res = calculate_schedule(&input).unwrap();
        assert_eq!(res.total_critical_path_count, 1);
        assert_eq!(res.critical_paths[0].activity_codes, vec!["A", "B", "D"]);
        let ad_edge = res
            .edges
            .iter()
            .find(|e| e.from_code == "A" && e.to_code == "D")
            .unwrap();
        assert!(
            !ad_edge.is_critical,
            "Slack edge A->D between two critical nodes must not be critical"
        );
    }

    #[test]
    fn test_randomized_dag_cpm_invariants() {
        use rand::{rngs::StdRng, Rng, SeedableRng};
        let mut rng = StdRng::seed_from_u64(42_1337);
        for trial in 0..25 {
            let n = rng.gen_range(5..30);
            let mut tasks = Vec::new();
            for i in 0..n {
                let d = rng.gen_range(0..=10);
                tasks.push(make_task(
                    &format!("T{}", i),
                    &format!("Task {}", i),
                    Some(d),
                ));
            }
            let mut deps = Vec::new();
            for i in 0..n {
                for j in (i + 1)..n {
                    if rng.gen_bool(0.28) {
                        deps.push(make_dep(
                            &format!("T{}", i),
                            &format!("T{}", j),
                            DependencyType::FinishToStart,
                            0,
                        ));
                    }
                }
            }
            let input = CpmCalculationInput {
                project_id: format!("rand_{}", trial),
                project_title: "Rand".into(),
                project_status: "active".into(),
                domain_name: None,
                project_start_date: Some("2026-01-05".into()),
                target_deadline: None,
                settings: make_settings(SchedulingMode::Planned),
                holidays: vec![],
                tasks,
                dependencies: deps,
                milestones: vec![],
                status_timestamp: None,
            };
            let res = calculate_schedule(&input).unwrap();
            assert!(res.is_valid);
            let by_id: HashMap<&str, &CPMTaskResult> =
                res.tasks.iter().map(|t| (t.task_id.as_str(), t)).collect();
            for t in &res.tasks {
                assert_eq!(
                    t.earliest_finish,
                    t.earliest_start + t.effective_duration_minutes
                );
                assert_eq!(
                    t.latest_finish,
                    t.latest_start + t.effective_duration_minutes
                );
                assert_eq!(t.total_float, t.latest_start - t.earliest_start);
                assert!(t.earliest_finish <= res.project_duration_minutes);
            }
            for e in &res.edges {
                let p = by_id[e.from_task_id.as_str()];
                let s = by_id[e.to_task_id.as_str()];
                assert!(s.earliest_start >= p.earliest_finish + e.lag_minutes);
            }
        }
    }
}
