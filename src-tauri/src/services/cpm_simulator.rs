//! Isolated What-If Delay & Schedule Change Simulator.
//!
//! Operates strictly on cloned in-memory schedule structures and validates optimistic
//! schedule version concurrency before returning comparisons or applying changes.

use std::collections::{HashMap, HashSet};

use crate::domain::cpm::*;
use crate::errors::AppError;
use crate::services::cpm_engine::{calculate_schedule, CpmCalculationInput};
use crate::services::cpm_graph::{CpmDependencyInput, CpmTaskInput};

/// Executes a non-destructive What-If simulation over a cloned copy of `base_input`.
pub fn simulate_schedule_changes(
    base_input: &CpmCalculationInput,
    base_result: &CPMProjectResult,
    request: &SimulationRequest,
) -> Result<SimulationDiffResult, AppError> {
    if let Some(ref expected_ver) = request.base_schedule_version {
        if expected_ver != &base_result.schedule_version {
            return Err(AppError::coded(
                "SCHEDULE_CONFLICT",
                format!(
                    "Schedule version mismatch (expected '{}', active '{}'). Reload or rebase the scenario before simulating.",
                    expected_ver, base_result.schedule_version
                ),
                false,
            ));
        }
    }

    let mut sim_input = base_input.clone();

    for change in &request.changes {
        apply_change_in_memory(&mut sim_input, change)?;
    }

    let sim_res = calculate_schedule(&sim_input)?;
    if !sim_res.is_valid {
        return Err(AppError::coded(
            "CIRCULAR_DEPENDENCY",
            sim_res
                .validation_error
                .unwrap_or_else(|| "Simulated changes create a circular dependency.".to_string()),
            false,
        ));
    }

    Ok(build_diff_result(base_result, sim_res))
}

fn apply_change_in_memory(
    sim: &mut CpmCalculationInput,
    change: &SimulationChange,
) -> Result<(), AppError> {
    match change {
        SimulationChange::SetTaskDuration {
            task_id,
            duration_minutes,
            duration_unit,
        } => {
            if *duration_minutes < 0 {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    "Simulated task duration cannot be negative.",
                    false,
                ));
            }
            let task = sim
                .tasks
                .iter_mut()
                .find(|t| t.task_id == *task_id)
                .ok_or_else(|| {
                    AppError::coded(
                        "TASK_NOT_FOUND",
                        format!("Task '{}' not found in schedule.", task_id),
                        false,
                    )
                })?;
            task.planned_duration_minutes = Some(*duration_minutes);
            if task.remaining_duration_minutes.is_some() {
                task.remaining_duration_minutes = Some(*duration_minutes);
            }
            if let Some(unit) = duration_unit {
                task.duration_unit = *unit;
            }
        }
        SimulationChange::SetRemainingDuration {
            task_id,
            remaining_minutes,
        } => {
            if *remaining_minutes < 0 {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    "Remaining duration cannot be negative.",
                    false,
                ));
            }
            let task = sim
                .tasks
                .iter_mut()
                .find(|t| t.task_id == *task_id)
                .ok_or_else(|| {
                    AppError::coded(
                        "TASK_NOT_FOUND",
                        format!("Task '{}' not found.", task_id),
                        false,
                    )
                })?;
            task.remaining_duration_minutes = Some(*remaining_minutes);
            if task.planned_duration_minutes.is_none() {
                task.planned_duration_minutes = Some(*remaining_minutes);
            }
        }
        SimulationChange::DelayTaskStart {
            task_id,
            delay_minutes,
        } => {
            let task = sim
                .tasks
                .iter_mut()
                .find(|t| t.task_id == *task_id)
                .ok_or_else(|| {
                    AppError::coded(
                        "TASK_NOT_FOUND",
                        format!("Task '{}' not found.", task_id),
                        false,
                    )
                })?;
            // Represent start delay safely by converting into a virtual Start-to-Start lag or adjusting duration/SNET
            let curr = task.planned_duration_minutes.unwrap_or(0);
            let next = curr.checked_add(*delay_minutes).ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Simulated delay overflow.", false)
            })?;
            if next < 0 {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    "Delayed duration cannot result in a negative value.",
                    false,
                ));
            }
            // Add lag on incoming dependencies if present, otherwise adjust planned duration when no predecessors
            let mut had_incoming = false;
            for dep in &mut sim.dependencies {
                if dep.task_id == *task_id {
                    dep.lag_minutes =
                        dep.lag_minutes.checked_add(*delay_minutes).ok_or_else(|| {
                            AppError::coded("SCHEDULE_OVERFLOW", "Simulated lag overflow.", false)
                        })?;
                    had_incoming = true;
                }
            }
            if !had_incoming {
                // Anchor via an SNET offset relative to project start if start_date exists, or extend start delay via virtual predecessor lag
                let base_start = sim
                    .settings
                    .schedule_start_date
                    .as_deref()
                    .or(sim.project_start_date.as_deref());
                if let Some(raw_start) = base_start {
                    let cal = crate::services::schedule_calendar::ScheduleCalendar::from_settings(
                        &sim.settings,
                        &sim.holidays,
                    )?;
                    let start_dt = cal.parse_datetime(raw_start, false)?;
                    let delayed_dt = cal.add_working_minutes(start_dt, *delay_minutes)?;
                    task.constraint_type = TaskConstraintType::Snet;
                    task.constraint_date = Some(delayed_dt.to_rfc3339());
                } else {
                    task.planned_duration_minutes = Some(next);
                }
            }
        }
        SimulationChange::SetConstraint {
            task_id,
            constraint_type,
            constraint_date,
        } => {
            let task = sim
                .tasks
                .iter_mut()
                .find(|t| t.task_id == *task_id)
                .ok_or_else(|| {
                    AppError::coded(
                        "TASK_NOT_FOUND",
                        format!("Task '{}' not found.", task_id),
                        false,
                    )
                })?;
            task.constraint_type = *constraint_type;
            task.constraint_date = constraint_date.clone();
        }
        SimulationChange::AddDependency {
            task_id,
            depends_on_task_id,
            dependency_type,
            lag_minutes,
        } => {
            if task_id == depends_on_task_id {
                return Err(AppError::coded(
                    "INVALID_DEPENDENCY",
                    "A task cannot depend on itself.",
                    false,
                ));
            }
            let duplicate = sim.dependencies.iter().any(|d| {
                d.task_id == *task_id
                    && d.depends_on_task_id == *depends_on_task_id
                    && d.dependency_type == *dependency_type
            });
            if !duplicate {
                sim.dependencies.push(CpmDependencyInput {
                    id: format!("sim_dep_{}_{}", depends_on_task_id, task_id),
                    task_id: task_id.clone(),
                    depends_on_task_id: depends_on_task_id.clone(),
                    dependency_type: *dependency_type,
                    lag_minutes: *lag_minutes,
                    description: Some("Simulated dependency".to_string()),
                });
            }
        }
        SimulationChange::RemoveDependency {
            task_id,
            depends_on_task_id,
            dependency_type,
        } => {
            sim.dependencies.retain(|d| {
                let matches_pair =
                    d.task_id == *task_id && d.depends_on_task_id == *depends_on_task_id;
                let matches_type = dependency_type
                    .map(|dt| d.dependency_type == dt)
                    .unwrap_or(true);
                !(matches_pair && matches_type)
            });
        }
        SimulationChange::UpdateDependency {
            dependency_id,
            dependency_type,
            lag_minutes,
        } => {
            let dep = sim
                .dependencies
                .iter_mut()
                .find(|d| d.id == *dependency_id)
                .ok_or_else(|| {
                    AppError::coded(
                        "INVALID_DEPENDENCY",
                        format!("Dependency '{}' not found.", dependency_id),
                        false,
                    )
                })?;
            dep.dependency_type = *dependency_type;
            dep.lag_minutes = *lag_minutes;
        }
        SimulationChange::AddHoliday {
            holiday_date,
            title,
        } => {
            sim.holidays.push(HolidayEntry {
                id: format!("sim_hol_{}", holiday_date),
                project_id: sim.project_id.clone(),
                holiday_date: holiday_date.clone(),
                title: title.clone(),
                description: None,
                category: "holiday".to_string(),
                created_at: String::new(),
            });
        }
        SimulationChange::RemoveHoliday { holiday_date } => {
            sim.holidays.retain(|h| h.holiday_date != *holiday_date);
        }
        SimulationChange::UpdateWorkHours {
            workday_start,
            workday_end,
            working_days,
        } => {
            sim.settings.workday_start = workday_start.clone();
            sim.settings.workday_end = workday_end.clone();
            sim.settings.working_days = working_days.clone();
        }
        SimulationChange::UpdateTargetDeadline { target_deadline } => {
            sim.target_deadline = target_deadline.clone();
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
            if *duration_minutes < 0 {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    "Virtual task duration cannot be negative.",
                    false,
                ));
            }
            sim.tasks.push(CpmTaskInput {
                task_id: temp_id.clone(),
                activity_code: activity_code.clone(),
                title: title.clone(),
                description: None,
                phase: phase.clone(),
                status: "todo".to_string(),
                priority: "medium".to_string(),
                milestone_id: None,
                milestone_title: None,
                parent_task_id: None,
                sort_order: sim.tasks.len() as i64 + 1,
                planned_duration_minutes: Some(*duration_minutes),
                remaining_duration_minutes: Some(*duration_minutes),
                duration_unit: *duration_unit,
                duration_mode: DurationMode::Working,
                include_in_cpm: true,
                is_milestone: *duration_minutes == 0,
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
            });
            for pred_id in predecessor_ids {
                sim.dependencies.push(CpmDependencyInput {
                    id: format!("sim_dep_{}_{}", pred_id, temp_id),
                    task_id: temp_id.clone(),
                    depends_on_task_id: pred_id.clone(),
                    dependency_type: DependencyType::FinishToStart,
                    lag_minutes: 0,
                    description: None,
                });
            }
        }
        SimulationChange::RemoveTask { task_id } => {
            sim.tasks.retain(|t| t.task_id != *task_id);
            sim.dependencies
                .retain(|d| d.task_id != *task_id && d.depends_on_task_id != *task_id);
        }
    }
    Ok(())
}

fn build_diff_result(base: &CPMProjectResult, sim: CPMProjectResult) -> SimulationDiffResult {
    let base_tasks: HashMap<&str, &CPMTaskResult> =
        base.tasks.iter().map(|t| (t.task_id.as_str(), t)).collect();
    let sim_tasks: HashMap<&str, &CPMTaskResult> =
        sim.tasks.iter().map(|t| (t.task_id.as_str(), t)).collect();

    let mut newly_critical = Vec::new();
    let mut no_longer_critical = Vec::new();
    let mut task_diffs = Vec::new();

    for st in &sim.tasks {
        if let Some(bt) = base_tasks.get(st.task_id.as_str()) {
            if !bt.is_critical && st.is_critical {
                newly_critical.push(st.task_id.clone());
            } else if bt.is_critical && !st.is_critical {
                no_longer_critical.push(st.task_id.clone());
            }

            let status_tag = if st.earliest_finish > bt.earliest_finish {
                "delayed"
            } else if st.earliest_finish < bt.earliest_finish {
                "saved"
            } else if st.total_float < bt.total_float {
                "reduced_float"
            } else {
                "unchanged"
            };

            task_diffs.push(SimulationDiffTask {
                task_id: st.task_id.clone(),
                activity_code: st.activity_code.clone(),
                title: st.title.clone(),
                original_duration_minutes: bt.effective_duration_minutes,
                simulated_duration_minutes: st.effective_duration_minutes,
                original_es: bt.earliest_start,
                simulated_es: st.earliest_start,
                original_ef: bt.earliest_finish,
                simulated_ef: st.earliest_finish,
                original_total_float: bt.total_float,
                simulated_total_float: st.total_float,
                was_critical: bt.is_critical,
                is_critical_now: st.is_critical,
                status_tag: status_tag.to_string(),
            });
        } else {
            if st.is_critical {
                newly_critical.push(st.task_id.clone());
            }
            task_diffs.push(SimulationDiffTask {
                task_id: st.task_id.clone(),
                activity_code: st.activity_code.clone(),
                title: st.title.clone(),
                original_duration_minutes: 0,
                simulated_duration_minutes: st.effective_duration_minutes,
                original_es: 0,
                simulated_es: st.earliest_start,
                original_ef: 0,
                simulated_ef: st.earliest_finish,
                original_total_float: 0,
                simulated_total_float: st.total_float,
                was_critical: false,
                is_critical_now: st.is_critical,
                status_tag: "added".to_string(),
            });
        }
    }

    for bt in &base.tasks {
        if !sim_tasks.contains_key(bt.task_id.as_str()) {
            if bt.is_critical {
                no_longer_critical.push(bt.task_id.clone());
            }
            task_diffs.push(SimulationDiffTask {
                task_id: bt.task_id.clone(),
                activity_code: bt.activity_code.clone(),
                title: bt.title.clone(),
                original_duration_minutes: bt.effective_duration_minutes,
                simulated_duration_minutes: 0,
                original_es: bt.earliest_start,
                simulated_es: 0,
                original_ef: bt.earliest_finish,
                simulated_ef: 0,
                original_total_float: bt.total_float,
                simulated_total_float: 0,
                was_critical: bt.is_critical,
                is_critical_now: false,
                status_tag: "removed".to_string(),
            });
        }
    }

    let base_ms: HashMap<&str, Option<&str>> = base
        .milestones
        .iter()
        .map(|m| (m.milestone.id.as_str(), m.predicted_date.as_deref()))
        .collect();
    let mut impacted_milestones = HashSet::new();
    for sm in &sim.milestones {
        if let Some(b_date) = base_ms.get(sm.milestone.id.as_str()) {
            if *b_date != sm.predicted_date.as_deref() {
                impacted_milestones.insert(sm.milestone.id.clone());
            }
        }
    }

    let original_cp_codes = base
        .critical_paths
        .first()
        .map(|p| p.activity_codes.clone())
        .unwrap_or_default();
    let simulated_cp_codes = sim
        .critical_paths
        .first()
        .map(|p| p.activity_codes.clone())
        .unwrap_or_default();

    SimulationDiffResult {
        project_id: base.project_id.clone(),
        base_schedule_version: base.schedule_version.clone(),
        original_duration_minutes: base.project_duration_minutes,
        simulated_duration_minutes: sim.project_duration_minutes,
        duration_delta_minutes: sim.project_duration_minutes - base.project_duration_minutes,
        original_finish: base.predicted_finish.clone(),
        simulated_finish: sim.predicted_finish.clone(),
        original_deadline_buffer_minutes: base.deadline_buffer_minutes,
        simulated_deadline_buffer_minutes: sim.deadline_buffer_minutes,
        original_critical_path_codes: original_cp_codes,
        simulated_critical_path_codes: simulated_cp_codes,
        newly_critical_task_ids: newly_critical,
        no_longer_critical_task_ids: no_longer_critical,
        impacted_milestone_ids: impacted_milestones.into_iter().collect(),
        task_diffs,
        simulated_result: sim,
    }
}
