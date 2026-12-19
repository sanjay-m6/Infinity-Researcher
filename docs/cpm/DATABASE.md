# CPM Database Schema & Migrations

CPM scheduling extends SQLite cleanly via **Migration 0024** ([0024_cpm_scheduling_system.sql](../../src-tauri/migrations/0024_cpm_scheduling_system.sql)), executed inside Infinity Researcher's versioned migration pipeline (`CURRENT_SCHEMA_VERSION = 24`).

## Legacy Data Preservation

- All existing `research_projects`, `project_tasks`, `project_milestones`, `task_papers`, and `papers` rows are preserved untouched.
- Existing `task_dependencies` rows are migrated atomically into `task_dependencies_v2` defaulting legacy strings to `finish_to_start` and `lag_minutes = 0`, adding `CHECK (task_id <> depends_on_task_id)` and `UNIQUE(task_id, depends_on_task_id, dependency_type)`.
- Legacy tasks automatically receive unique non-colliding `activity_code` rows in `task_schedule_details` with `planned_duration_minutes = NULL` (no silent guessing of effort hours as elapsed duration).

## Tables Added / Extended

| Table | Purpose | Key Constraints / Cascade |
|---|---|---|
| `task_dependencies` | Typed PDM dependencies (`FS`/`SS`/`FF`/`SF`) + signed `lag_minutes` + notes | `ON DELETE CASCADE`, self-dep check, unique `(task_id, depends_on_task_id, dependency_type)` |
| `project_schedule_settings` | Timezone, workday start/end, working days, breaks, near-critical threshold, scheduling mode, active view | `PRIMARY KEY (project_id)` -> `ON DELETE CASCADE` |
| `task_schedule_details` | Activity code, planned & remaining duration (min), unit, working/elapsed mode, constraints, PERT O/M/P, notes | `UNIQUE(project_id, activity_code)`, non-negative duration checks |
| `project_schedule_holidays` | Project holidays, academic breaks, and research leave dates | `UNIQUE(project_id, holiday_date, title)` |
| `project_schedule_baselines` | Immutable historical baseline schedule snapshots (`snapshot_json`, duration, finish) | Remains readable even after live tasks are edited or deleted |
| `project_graph_layouts` | Persisted node canvas coordinates (`position_x`, `position_y`, dimensions) decoupled from math schedule | `PRIMARY KEY (project_id, task_id)` |
| `project_schedule_snapshots` | Deduplicated by `(project_id, input_hash)` audit history (capped at 50 recent per project) | Indexed on `(project_id, created_at DESC)` |
| `project_schedule_scenarios` | Saved What-If scenario change lists & baseline version anchor | Stores JSON change vector safely |
| `project_schedule_notifications` | Schedule alert feed deduplicated by `(project_id, schedule_version, dedup_key)` | Unique dedup index |

## Transactional Integrity

- `ProjectRepository::create_task`, `ScheduleRepository::create_scheduled_task`, `ScheduleRepository::apply_simulation_to_project`, and `ScheduleRepository::apply_schedule_template` wrap multi-step writes inside SQLite `SAVEPOINT` blocks so any missing task reference, cycle violation, or constraint error rolls back cleanly.
