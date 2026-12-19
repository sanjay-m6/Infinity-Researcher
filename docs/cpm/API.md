# Backend Tauri Commands & TypeScript IPC API

Rust DTOs reside in `src-tauri/src/domain/cpm.rs` and serialize identically (`snake_case` struct fields) to TypeScript interfaces in `src/lib/desktop-api/cpm.ts`. Top-level Tauri command arguments use standard Tauri v2 camelCase keys (`projectId`, `baselineId`, `runId`, `input`, `request`).

## Command Surface

### Calculation & Diagnostics
- `get_project_schedule(project_id)` -> `CPMProjectResult` (auto-snapshots unique `input_hash` & syncs deduplicated alerts)
- `calculate_project_cpm(project_id, save_snapshot)` -> `CPMProjectResult`
- `validate_project_schedule(project_id)` -> `ScheduleValidationReport`
- `get_project_schedule_summary(project_id)` -> `ScheduleSummary`
- `get_critical_paths(project_id)` -> `Vec<CPMCriticalPath>`
- `get_schedule_warnings(project_id)` -> `Vec<ScheduleWarning>`

### Calendar, Tasks, Dependencies & Templates
- `get_schedule_settings`, `update_schedule_settings`
- `list_project_holidays`, `add_project_holiday`, `delete_project_holiday`
- `create_scheduled_task`, `update_task_schedule`, `batch_convert_estimated_hours`
- `add_task_dependency_detailed`, `update_dependency_relationship`, `remove_dependency_by_id`
- `list_cpm_research_templates`, `apply_cpm_research_template`

### Simulation, PERT, Baselines & Graph Layout
- `simulate_task_delay`, `simulate_schedule_changes`, `apply_schedule_simulation`
- `save_simulation_scenario`, `list_simulation_scenarios`, `delete_simulation_scenario`
- `calculate_project_pert`, `run_monte_carlo_simulation` (emits `"cpm:monte_carlo_progress"` events), `cancel_monte_carlo_simulation`
- `save_schedule_baseline`, `list_schedule_baselines`, `compare_schedule_baseline`, `delete_schedule_baseline`
- `save_graph_layout`, `get_graph_layout`, `reset_graph_layout`
- `list_schedule_snapshots`, `list_schedule_notifications`, `mark_schedule_notification_read`

### Export, Import & AI
- `export_schedule_report` (`pdf_report`, `gantt_pdf`, `csv`, `xlsx`, `json`, `html_report`, `baseline_report`, `pert_report`, `summary_markdown`, `latex_report`)
- `import_schedule_json` (validates schema, durations, version, and acyclicity before atomic SQLite import)
- `ai_generate_cpm_schedule`, `ai_explain_cpm_insights`

## Structured Error Codes

Backend `AppError::coded` produces sanitized `CommandError { code, message, retryable }` values covering:
`PROJECT_NOT_FOUND`, `TASK_NOT_FOUND`, `INVALID_DURATION`, `INVALID_DEPENDENCY`, `CIRCULAR_DEPENDENCY`, `MISSING_DURATION`, `INVALID_CALENDAR`, `INVALID_CONSTRAINT`, `INVALID_LAG`, `SCHEDULE_OVERFLOW`, `SCHEDULE_CONFLICT`, `DATABASE_ERROR`, `BASELINE_NOT_FOUND`, and `EXPORT_FAILED`.
