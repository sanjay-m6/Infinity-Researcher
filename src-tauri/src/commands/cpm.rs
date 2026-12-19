//! Tauri command handlers for Critical Path Method (CPM) scheduling, calendar management,
//! What-If simulation, PERT/Monte Carlo analysis, baselines, graph layouts, AI scheduling,
//! and academic report exports.

use tauri::{AppHandle, Emitter, State};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::database::Database;
use crate::domain::cpm::*;
use crate::domain::projects::*;
use crate::errors::{AppError, CommandError};
use crate::repositories::{ProjectRepository, ScheduleRepository};
use crate::services::cpm_ai_service::CpmAiService;
use crate::services::cpm_engine::calculate_schedule;
use crate::services::cpm_export::CpmExportService;
use crate::services::cpm_graph::build_and_validate_graph;
use crate::services::cpm_simulator;
use crate::services::cpm_templates::list_research_templates;
use crate::services::pert_engine::{calculate_pert, run_monte_carlo};
use crate::services::schedule_analysis::{self, build_schedule_notifications};
use crate::state::AppState;

fn require_db(state: &AppState) -> Result<std::sync::Arc<Database>, CommandError> {
    state.database.clone().ok_or_else(|| {
        AppError::coded("DATABASE_ERROR", "Database is not initialized.", true).into()
    })
}

async fn run_blocking_app<T, F>(f: F) -> Result<T, CommandError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, AppError> + Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| {
            CommandError::from(AppError::coded(
                "DATABASE_ERROR",
                format!("Background scheduling worker panicked: {}", e),
                true,
            ))
        })?
        .map_err(CommandError::from)
}

fn load_and_calculate_sync(
    db: &Database,
    project_id: &str,
    snapshot_reason: Option<&str>,
) -> Result<CPMProjectResult, AppError> {
    let input = {
        let conn = db.lock()?;
        ScheduleRepository::load_calculation_input(&conn, project_id)?
    };
    let result = calculate_schedule(&input)?;

    if result.is_valid {
        let conn = db.lock()?;
        if let Some(reason) = snapshot_reason {
            ScheduleRepository::record_snapshot_if_new(&conn, &result, reason)?;
        }
        let notifications = build_schedule_notifications(&result);
        let _ = ScheduleRepository::sync_notifications(&conn, project_id, &notifications)?;
    }

    Ok(result)
}

#[tauri::command]
pub async fn get_project_schedule(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<CPMProjectResult, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || load_and_calculate_sync(&db, &project_id, Some("auto_sync"))).await
}

#[tauri::command]
pub async fn calculate_project_cpm(
    state: State<'_, AppState>,
    project_id: String,
    save_snapshot: Option<bool>,
) -> Result<CPMProjectResult, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let reason = if save_snapshot.unwrap_or(true) {
            Some("manual_recalculation")
        } else {
            None
        };
        load_and_calculate_sync(&db, &project_id, reason)
    })
    .await
}

#[tauri::command]
pub async fn validate_project_schedule(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<ScheduleValidationReport, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let input = {
            let conn = db.lock()?;
            ScheduleRepository::load_calculation_input(&conn, &project_id)?
        };
        match build_and_validate_graph(&input.tasks, &input.dependencies) {
            Ok(_) => {
                let res = calculate_schedule(&input)?;
                let mut errors = Vec::new();
                let mut warnings = Vec::new();
                for w in res.warnings {
                    if matches!(w.severity, WarningSeverity::Critical) {
                        errors.push(w);
                    } else {
                        warnings.push(w);
                    }
                }
                Ok(ScheduleValidationReport {
                    is_valid: res.is_valid && errors.is_empty(),
                    errors,
                    warnings,
                    cycle_path_ids: None,
                    cycle_path_labels: None,
                })
            }
            Err(Err(err)) => Ok(ScheduleValidationReport {
                is_valid: false,
                errors: vec![ScheduleWarning {
                    code: "SCHEDULE_VALIDATION_ERROR".to_string(),
                    severity: WarningSeverity::Critical,
                    task_ids: Vec::new(),
                    title: "Schedule validation error".to_string(),
                    message: err.to_string(),
                    suggested_action: None,
                }],
                warnings: Vec::new(),
                cycle_path_ids: None,
                cycle_path_labels: None,
            }),
            Err(Ok(cycle)) => Ok(ScheduleValidationReport {
                is_valid: false,
                errors: vec![ScheduleWarning {
                    code: "CIRCULAR_DEPENDENCY".to_string(),
                    severity: WarningSeverity::Critical,
                    task_ids: cycle.cycle_ids.clone(),
                    title: "Circular dependency detected".to_string(),
                    message: cycle.message,
                    suggested_action: Some(
                        "Remove one dependency from the highlighted cycle.".into(),
                    ),
                }],
                warnings: Vec::new(),
                cycle_path_ids: Some(cycle.cycle_ids),
                cycle_path_labels: Some(cycle.cycle_labels),
            }),
        }
    })
    .await
}

#[tauri::command]
pub async fn get_project_schedule_summary(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<ScheduleSummary, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let res = load_and_calculate_sync(&db, &project_id, None)?;
        Ok(ScheduleSummary {
            project_id: res.project_id,
            schedule_version: res.schedule_version,
            schedule_health: res.schedule_health,
            project_duration_minutes: res.project_duration_minutes,
            calendar_duration_days: res.calendar_duration_days,
            predicted_finish: res.predicted_finish,
            deadline_buffer_minutes: res.deadline_buffer_minutes,
            critical_task_count: res.critical_task_count,
            near_critical_task_count: res.near_critical_task_count,
            total_scheduled_tasks: res.total_scheduled_tasks,
            total_critical_path_count: res.total_critical_path_count,
            missing_duration_count: res.missing_duration_count,
            blocked_task_count: res.blocked_task_count,
        })
    })
    .await
}

#[tauri::command]
pub async fn get_critical_paths(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<CPMCriticalPath>, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let res = load_and_calculate_sync(&db, &project_id, None)?;
        Ok(res.critical_paths)
    })
    .await
}

#[tauri::command]
pub async fn get_schedule_warnings(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ScheduleWarning>, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let res = load_and_calculate_sync(&db, &project_id, None)?;
        Ok(res.warnings)
    })
    .await
}

#[tauri::command]
pub async fn get_schedule_settings(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<ProjectScheduleSettings, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::get_or_init_settings(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn update_schedule_settings(
    state: State<'_, AppState>,
    input: UpdateScheduleSettingsInput,
) -> Result<ProjectScheduleSettings, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::update_schedule_settings(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn list_project_holidays(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<HolidayEntry>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::list_holidays(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn add_project_holiday(
    state: State<'_, AppState>,
    input: CreateHolidayInput,
) -> Result<HolidayEntry, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::add_holiday(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_project_holiday(
    state: State<'_, AppState>,
    project_id: String,
    holiday_id: String,
) -> Result<(), CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::delete_holiday(&conn, &project_id, &holiday_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn create_scheduled_task(
    state: State<'_, AppState>,
    input: CreateScheduledTaskInput,
) -> Result<TaskScheduleDetails, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::create_scheduled_task(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn update_task_schedule(
    state: State<'_, AppState>,
    input: UpdateTaskScheduleInput,
) -> Result<TaskScheduleDetails, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::update_task_schedule(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn batch_convert_estimated_hours(
    state: State<'_, AppState>,
    project_id: String,
    items: Vec<BatchDurationConversionItem>,
) -> Result<usize, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::batch_convert_estimated_hours(&conn, &project_id, &items)
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn add_task_dependency_detailed(
    state: State<'_, AppState>,
    input: AddDependencyInput,
) -> Result<String, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ProjectRepository::add_dependency_detailed(
        &conn,
        &input.task_id,
        &input.depends_on_task_id,
        input.dependency_type.unwrap_or_default().as_db_str(),
        input.lag_minutes.unwrap_or(0),
        input.description.as_deref(),
    )
    .map_err(CommandError::from)
}

#[tauri::command]
pub async fn update_dependency_relationship(
    state: State<'_, AppState>,
    input: UpdateDependencyInput,
) -> Result<TaskDependencyDetailed, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::update_dependency_relationship(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn remove_dependency_by_id(
    state: State<'_, AppState>,
    dependency_id: String,
) -> Result<(), CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::remove_dependency_by_id(&conn, &dependency_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn simulate_task_delay(
    state: State<'_, AppState>,
    project_id: String,
    task_id: String,
    delay_minutes: i64,
    base_schedule_version: Option<String>,
) -> Result<SimulationDiffResult, CommandError> {
    let req = SimulationRequest {
        project_id,
        base_schedule_version,
        changes: vec![SimulationChange::DelayTaskStart {
            task_id,
            delay_minutes,
        }],
    };
    simulate_schedule_changes(state, req).await
}

#[tauri::command]
pub async fn simulate_schedule_changes(
    state: State<'_, AppState>,
    request: SimulationRequest,
) -> Result<SimulationDiffResult, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let base_input = {
            let conn = db.lock()?;
            ScheduleRepository::load_calculation_input(&conn, &request.project_id)?
        };
        let base_result = calculate_schedule(&base_input)?;
        cpm_simulator::simulate_schedule_changes(&base_input, &base_result, &request)
    })
    .await
}

#[tauri::command]
pub async fn apply_schedule_simulation(
    state: State<'_, AppState>,
    request: SimulationRequest,
) -> Result<CPMProjectResult, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let (base_input, base_result) = {
            let conn = db.lock()?;
            let inp = ScheduleRepository::load_calculation_input(&conn, &request.project_id)?;
            let res = calculate_schedule(&inp)?;
            (inp, res)
        };
        // Validate simulation before committing to database
        let _diff = cpm_simulator::simulate_schedule_changes(&base_input, &base_result, &request)?;
        {
            let conn = db.lock()?;
            ScheduleRepository::apply_simulation_to_project(
                &conn,
                &request,
                &base_result.schedule_version,
            )?;
        }
        load_and_calculate_sync(&db, &request.project_id, Some("simulation_applied"))
    })
    .await
}

#[tauri::command]
pub async fn save_simulation_scenario(
    state: State<'_, AppState>,
    input: SaveScenarioInput,
) -> Result<SavedSimulationScenario, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let base_input = {
            let conn = db.lock()?;
            ScheduleRepository::load_calculation_input(&conn, &input.project_id)?
        };
        let base_res = calculate_schedule(&base_input)?;
        let req = SimulationRequest {
            project_id: input.project_id.clone(),
            base_schedule_version: Some(input.base_schedule_version.clone()),
            changes: input.changes.clone(),
        };
        let diff = cpm_simulator::simulate_schedule_changes(&base_input, &base_res, &req)?;
        let conn = db.lock()?;
        ScheduleRepository::save_scenario(&conn, &input, &diff)
    })
    .await
}

#[tauri::command]
pub async fn list_simulation_scenarios(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<SavedSimulationScenario>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::list_scenarios(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_simulation_scenario(
    state: State<'_, AppState>,
    scenario_id: String,
) -> Result<(), CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::delete_scenario(&conn, &scenario_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn calculate_project_pert(
    state: State<'_, AppState>,
    project_id: String,
    selected_path_id: Option<String>,
) -> Result<PertProjectResult, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let input = {
            let conn = db.lock()?;
            ScheduleRepository::load_calculation_input(&conn, &project_id)?
        };
        calculate_pert(&input, selected_path_id.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn run_monte_carlo_simulation(
    app: AppHandle,
    state: State<'_, AppState>,
    request: MonteCarloRequest,
) -> Result<MonteCarloResult, CommandError> {
    let db = require_db(&state)?;
    let run_id = request
        .run_id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("mc_{}", Uuid::new_v4()));

    let cancel = CancellationToken::new();
    {
        let mut map = state.monte_carlo_cancels.lock().map_err(|_| {
            CommandError::from(AppError::coded(
                "DATABASE_ERROR",
                "Simulation registry lock poisoned",
                true,
            ))
        })?;
        map.insert(run_id.clone(), cancel.clone());
    }

    let mut req_owned = request.clone();
    req_owned.run_id = Some(run_id.clone());
    let cancels_arc = state.monte_carlo_cancels.clone();
    let app_clone = app.clone();
    let run_id_clone = run_id.clone();

    let res = run_blocking_app(move || {
        let input = {
            let conn = db.lock()?;
            ScheduleRepository::load_calculation_input(&conn, &req_owned.project_id)?
        };
        let out = run_monte_carlo(&input, &req_owned, &cancel, |prog| {
            let _ = app_clone.emit("cpm:monte_carlo_progress", &prog);
        });
        if let Ok(mut map) = cancels_arc.lock() {
            map.remove(&run_id_clone);
        }
        out
    })
    .await;

    if res.is_err() {
        if let Ok(mut map) = state.monte_carlo_cancels.lock() {
            map.remove(&run_id);
        }
    }
    res
}

#[tauri::command]
pub async fn cancel_monte_carlo_simulation(
    state: State<'_, AppState>,
    run_id: String,
) -> Result<bool, CommandError> {
    let map = state.monte_carlo_cancels.lock().map_err(|_| {
        CommandError::from(AppError::coded(
            "DATABASE_ERROR",
            "Simulation lock error",
            true,
        ))
    })?;
    if let Some(tok) = map.get(&run_id) {
        tok.cancel();
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub async fn save_schedule_baseline(
    state: State<'_, AppState>,
    input: CreateBaselineInput,
) -> Result<ScheduleBaseline, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let res = load_and_calculate_sync(&db, &input.project_id, Some("baseline_saved"))?;
        let conn = db.lock()?;
        ScheduleRepository::save_baseline(&conn, &input, &res)
    })
    .await
}

#[tauri::command]
pub async fn list_schedule_baselines(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ScheduleBaseline>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::list_baselines(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn compare_schedule_baseline(
    state: State<'_, AppState>,
    project_id: String,
    baseline_id: String,
) -> Result<BaselineComparisonResult, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let current = load_and_calculate_sync(&db, &project_id, None)?;
        let baseline = {
            let conn = db.lock()?;
            ScheduleRepository::get_baseline(&conn, &baseline_id)?
        };
        if baseline.project_id != project_id {
            return Err(AppError::coded(
                "BASELINE_NOT_FOUND",
                "Baseline does not belong to the requested project.",
                false,
            ));
        }
        Ok(schedule_analysis::compare_schedule_baseline(
            &baseline, &current,
        ))
    })
    .await
}

#[tauri::command]
pub async fn delete_schedule_baseline(
    state: State<'_, AppState>,
    baseline_id: String,
) -> Result<(), CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::delete_baseline(&conn, &baseline_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn save_graph_layout(
    state: State<'_, AppState>,
    input: SaveGraphLayoutInput,
) -> Result<(), CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::save_graph_layout(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn get_graph_layout(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<GraphNodePosition>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::get_graph_layout(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn reset_graph_layout(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<(), CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::reset_graph_layout(&conn, &project_id).map_err(CommandError::from)
}

#[tauri::command]
pub async fn list_schedule_snapshots(
    state: State<'_, AppState>,
    project_id: String,
    limit: Option<usize>,
) -> Result<Vec<ScheduleSnapshotRecord>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::list_snapshots(&conn, &project_id, limit.unwrap_or(20))
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn list_schedule_notifications(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ScheduleNotificationItem>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::sync_notifications(&conn, &project_id, &[]).map_err(CommandError::from)
}

#[tauri::command]
pub async fn mark_schedule_notification_read(
    state: State<'_, AppState>,
    notification_id: String,
) -> Result<(), CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::mark_notification_read(&conn, &notification_id).map_err(CommandError::from)
}

#[tauri::command]
pub fn list_cpm_research_templates() -> Vec<ResearchTemplateDefinition> {
    list_research_templates()
}

#[tauri::command]
pub async fn apply_cpm_research_template(
    state: State<'_, AppState>,
    input: ApplyTemplateInput,
) -> Result<Vec<TaskScheduleDetails>, CommandError> {
    let db = require_db(&state)?;
    let conn = db.lock().map_err(CommandError::from)?;
    ScheduleRepository::apply_schedule_template(&conn, &input).map_err(CommandError::from)
}

#[tauri::command]
pub async fn export_schedule_report(
    state: State<'_, AppState>,
    request: ScheduleExportRequest,
) -> Result<ScheduleExportResult, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let input = {
            let conn = db.lock()?;
            ScheduleRepository::load_calculation_input(&conn, &request.project_id)?
        };
        let result = calculate_schedule(&input)?;

        let baseline_cmp = if let Some(ref bid) = request.baseline_id {
            let b = {
                let conn = db.lock()?;
                ScheduleRepository::get_baseline(&conn, bid)?
            };
            Some(schedule_analysis::compare_schedule_baseline(&b, &result))
        } else {
            None
        };

        let pert_res = if request.include_pert.unwrap_or(false)
            || matches!(request.format, ScheduleExportFormat::PertReport)
        {
            calculate_pert(&input, None).ok()
        } else {
            None
        };

        CpmExportService::export(&request, &result, baseline_cmp.as_ref(), pert_res.as_ref())
    })
    .await
}

#[tauri::command]
pub async fn import_schedule_json(
    state: State<'_, AppState>,
    project_id: String,
    raw_json: String,
) -> Result<CPMProjectResult, CommandError> {
    let db = require_db(&state)?;
    run_blocking_app(move || {
        let doc = CpmExportService::validate_and_parse_import_json(&raw_json)?;
        {
            let conn = db.lock()?;
            let _ = ProjectRepository::get_project(&conn, &project_id)?.ok_or_else(|| {
                AppError::coded(
                    "PROJECT_NOT_FOUND",
                    format!("Research project '{}' was not found.", project_id),
                    false,
                )
            })?;

            conn.execute_batch("SAVEPOINT import_schedule_json_sp;")?;
            let tx_res = (|| -> Result<(), AppError> {
                // Update project schedule settings safely
                ScheduleRepository::update_schedule_settings(
                    &conn,
                    &UpdateScheduleSettingsInput {
                        project_id: project_id.clone(),
                        timezone: Some(doc.settings.timezone.clone()),
                        workday_start: Some(doc.settings.workday_start.clone()),
                        workday_end: Some(doc.settings.workday_end.clone()),
                        working_days: Some(doc.settings.working_days.clone()),
                        break_intervals: Some(doc.settings.break_intervals.clone()),
                        near_critical_threshold_minutes: Some(
                            doc.settings.near_critical_threshold_minutes,
                        ),
                        schedule_start_date: doc.settings.schedule_start_date.clone(),
                        clear_schedule_start_date: Some(doc.settings.schedule_start_date.is_none()),
                        scheduling_mode: Some(doc.settings.scheduling_mode),
                        deadline_warning_days: Some(doc.settings.deadline_warning_days.clone()),
                        date_display_format: Some(doc.settings.date_display_format.clone()),
                        first_day_of_week: Some(doc.settings.first_day_of_week),
                        last_active_view: None,
                    },
                )?;

                // Import tasks as fresh activities mapped from old task_id -> new task_id
                let mut old_to_new: std::collections::HashMap<String, String> =
                    std::collections::HashMap::new();
                for t in &doc.tasks {
                    let details = ScheduleRepository::create_scheduled_task(
                        &conn,
                        &CreateScheduledTaskInput {
                            task: CreateTaskInput {
                                project_id: Some(project_id.clone()),
                                title: t.title.clone(),
                                description: t.description.clone(),
                                phase: Some(t.phase.clone()),
                                status: Some(t.status.clone()),
                                priority: Some(t.priority.clone()),
                                estimated_hours: t.estimated_hours,
                                ..Default::default()
                            },
                            schedule: Some(UpdateTaskScheduleInput {
                                activity_code: Some(t.activity_code.clone()),
                                planned_duration_minutes: t.planned_duration_minutes,
                                duration_unit: Some(t.duration_unit),
                                remaining_duration_minutes: t.remaining_duration_minutes,
                                duration_mode: Some(t.duration_mode),
                                optimistic_duration_minutes: t.optimistic_duration_minutes,
                                most_likely_duration_minutes: t.most_likely_duration_minutes,
                                pessimistic_duration_minutes: t.pessimistic_duration_minutes,
                                include_in_cpm: Some(t.include_in_cpm),
                                is_milestone: Some(t.is_milestone),
                                constraint_type: Some(t.constraint_type),
                                constraint_date: t.constraint_date.clone(),
                                schedule_notes: t.schedule_notes.clone(),
                                ..Default::default()
                            }),
                            dependencies: None,
                        },
                    )?;
                    old_to_new.insert(t.task_id.clone(), details.task_id);
                }

                for dep in &doc.dependencies {
                    if let (Some(succ), Some(pred)) = (
                        old_to_new.get(&dep.task_id),
                        old_to_new.get(&dep.depends_on_task_id),
                    ) {
                        ProjectRepository::add_dependency_detailed(
                            &conn,
                            succ,
                            pred,
                            dep.dependency_type.as_db_str(),
                            dep.lag_minutes,
                            dep.description.as_deref(),
                        )?;
                    }
                }

                for h in &doc.holidays {
                    let _ = ScheduleRepository::add_holiday(
                        &conn,
                        &CreateHolidayInput {
                            project_id: project_id.clone(),
                            holiday_date: h.holiday_date.clone(),
                            title: h.title.clone(),
                            description: h.description.clone(),
                            category: Some(h.category.clone()),
                        },
                    );
                }

                ProjectRepository::log_activity(
                    &conn,
                    &project_id,
                    "schedule_imported",
                    "Imported CPM JSON schedule",
                    Some(&format!(
                        "Imported {} tasks and {} dependencies",
                        doc.tasks.len(),
                        doc.dependencies.len()
                    )),
                )?;
                Ok(())
            })();

            match tx_res {
                Ok(()) => {
                    conn.execute_batch("RELEASE SAVEPOINT import_schedule_json_sp;")?;
                }
                Err(e) => {
                    let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT import_schedule_json_sp;");
                    let _ = conn.execute_batch("RELEASE SAVEPOINT import_schedule_json_sp;");
                    return Err(e);
                }
            }
        }
        load_and_calculate_sync(&db, &project_id, Some("json_import"))
    })
    .await
}

#[tauri::command]
pub async fn ai_generate_cpm_schedule(
    state: State<'_, AppState>,
    request: CpmAiScheduleRequest,
) -> Result<CpmAiScheduleProposal, CommandError> {
    let db = require_db(&state)?;
    let (base_input, paper_titles) = {
        let conn = db.lock().map_err(CommandError::from)?;
        let inp = ScheduleRepository::load_calculation_input(&conn, &request.project_id)
            .map_err(CommandError::from)?;
        let papers = ProjectRepository::list_project_papers(&conn, &request.project_id)
            .unwrap_or_default()
            .into_iter()
            .map(|p| p.paper_title)
            .collect::<Vec<_>>();
        (inp, papers)
    };

    CpmAiService::generate_cpm_schedule(
        &state.ai_provider_service,
        &db,
        &base_input,
        &request,
        &paper_titles,
    )
    .await
    .map_err(CommandError::from)
}

#[tauri::command]
pub async fn ai_explain_cpm_insights(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<CpmAiInsightsResult, CommandError> {
    let db = require_db(&state)?;
    let (base_input, result) = {
        let conn = db.lock().map_err(CommandError::from)?;
        let inp = ScheduleRepository::load_calculation_input(&conn, &project_id)
            .map_err(CommandError::from)?;
        let res = calculate_schedule(&inp).map_err(CommandError::from)?;
        (inp, res)
    };

    CpmAiService::generate_insights(&state.ai_provider_service, &db, &base_input, &result)
        .await
        .map_err(CommandError::from)
}
