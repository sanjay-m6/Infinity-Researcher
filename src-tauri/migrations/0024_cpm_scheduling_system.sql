-- Migration 0024: Critical Path Method (CPM) & Research Scheduling System
-- Preserves all existing research projects, tasks, dependencies, milestones, and papers.

-- 1. Extend task_dependencies with relationship type constraints, signed lag_minutes,
--    self-dependency check, and multi-relationship uniqueness per (task_id, depends_on_task_id, dependency_type).
CREATE TABLE IF NOT EXISTS task_dependencies_v2 (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES project_tasks(id) ON DELETE CASCADE,
    depends_on_task_id TEXT NOT NULL REFERENCES project_tasks(id) ON DELETE CASCADE,
    dependency_type TEXT NOT NULL DEFAULT 'finish_to_start'
        CHECK (dependency_type IN ('finish_to_start', 'start_to_start', 'finish_to_finish', 'start_to_finish')),
    lag_minutes INTEGER NOT NULL DEFAULT 0,
    description TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (task_id <> depends_on_task_id),
    UNIQUE(task_id, depends_on_task_id, dependency_type)
);

INSERT OR IGNORE INTO task_dependencies_v2 (
    id, task_id, depends_on_task_id, dependency_type, lag_minutes, description, created_at, updated_at
)
SELECT
    id,
    task_id,
    depends_on_task_id,
    CASE
        WHEN lower(trim(dependency_type)) IN ('fs', 'finish_to_start') THEN 'finish_to_start'
        WHEN lower(trim(dependency_type)) IN ('ss', 'start_to_start') THEN 'start_to_start'
        WHEN lower(trim(dependency_type)) IN ('ff', 'finish_to_finish') THEN 'finish_to_finish'
        WHEN lower(trim(dependency_type)) IN ('sf', 'start_to_finish') THEN 'start_to_finish'
        ELSE 'finish_to_start'
    END,
    0,
    NULL,
    created_at,
    created_at
FROM task_dependencies
WHERE task_id <> depends_on_task_id;

DROP TABLE task_dependencies;
ALTER TABLE task_dependencies_v2 RENAME TO task_dependencies;

CREATE INDEX IF NOT EXISTS idx_task_deps_task ON task_dependencies(task_id);
CREATE INDEX IF NOT EXISTS idx_task_deps_depends ON task_dependencies(depends_on_task_id);

-- 2. Project Schedule & Working Calendar Settings
CREATE TABLE IF NOT EXISTS project_schedule_settings (
    project_id TEXT PRIMARY KEY REFERENCES research_projects(id) ON DELETE CASCADE,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    workday_start TEXT NOT NULL DEFAULT '09:00',
    workday_end TEXT NOT NULL DEFAULT '17:00',
    working_days_json TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
    break_intervals_json TEXT NOT NULL DEFAULT '[]',
    near_critical_threshold_minutes INTEGER NOT NULL DEFAULT 480 CHECK (near_critical_threshold_minutes >= 0),
    schedule_start_date TEXT,
    scheduling_mode TEXT NOT NULL DEFAULT 'planned' CHECK (scheduling_mode IN ('planned', 'forecast')),
    deadline_warning_days_json TEXT NOT NULL DEFAULT '[14,7,3,1]',
    date_display_format TEXT NOT NULL DEFAULT 'YYYY-MM-DD',
    first_day_of_week INTEGER NOT NULL DEFAULT 1 CHECK (first_day_of_week >= 1 AND first_day_of_week <= 7),
    last_active_view TEXT NOT NULL DEFAULT 'overview',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 3. Task Scheduling Details (extends project_tasks without breaking existing columns)
CREATE TABLE IF NOT EXISTS task_schedule_details (
    task_id TEXT PRIMARY KEY REFERENCES project_tasks(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES research_projects(id) ON DELETE CASCADE,
    activity_code TEXT NOT NULL,
    planned_duration_minutes INTEGER CHECK (planned_duration_minutes IS NULL OR planned_duration_minutes >= 0),
    duration_unit TEXT NOT NULL DEFAULT 'days' CHECK (duration_unit IN ('minutes', 'hours', 'days', 'weeks')),
    remaining_duration_minutes INTEGER CHECK (remaining_duration_minutes IS NULL OR remaining_duration_minutes >= 0),
    duration_mode TEXT NOT NULL DEFAULT 'working' CHECK (duration_mode IN ('working', 'elapsed')),
    optimistic_duration_minutes INTEGER CHECK (optimistic_duration_minutes IS NULL OR optimistic_duration_minutes >= 0),
    most_likely_duration_minutes INTEGER CHECK (most_likely_duration_minutes IS NULL OR most_likely_duration_minutes >= 0),
    pessimistic_duration_minutes INTEGER CHECK (pessimistic_duration_minutes IS NULL OR pessimistic_duration_minutes >= 0),
    actual_start_at TEXT,
    include_in_cpm INTEGER NOT NULL DEFAULT 1 CHECK (include_in_cpm IN (0, 1)),
    is_milestone INTEGER NOT NULL DEFAULT 0 CHECK (is_milestone IN (0, 1)),
    constraint_type TEXT NOT NULL DEFAULT 'asap' CHECK (constraint_type IN ('asap', 'snet', 'snlt', 'fnet', 'fnlt', 'mso', 'mfo')),
    constraint_date TEXT,
    schedule_notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_task_sched_project_code
    ON task_schedule_details(project_id, activity_code)
    WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_task_sched_project ON task_schedule_details(project_id);

-- 4. Project Custom Holidays & Academic Leave
CREATE TABLE IF NOT EXISTS project_schedule_holidays (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    holiday_date TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    category TEXT NOT NULL DEFAULT 'holiday',
    created_at TEXT NOT NULL,
    UNIQUE(project_id, holiday_date, title)
);

CREATE INDEX IF NOT EXISTS idx_sched_holidays_proj ON project_schedule_holidays(project_id, holiday_date);

-- 5. Historical Schedule Baselines (immutable snapshots for variance comparison)
CREATE TABLE IF NOT EXISTS project_schedule_baselines (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    schedule_version TEXT NOT NULL,
    project_duration_minutes INTEGER NOT NULL,
    projected_finish TEXT,
    settings_json TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sched_baselines_proj ON project_schedule_baselines(project_id, created_at DESC);

-- 6. Interactive Network Diagram Node Layout Positions (persisted separately from math schedule)
CREATE TABLE IF NOT EXISTS project_graph_layouts (
    project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL,
    position_x REAL NOT NULL,
    position_y REAL NOT NULL,
    node_width REAL,
    node_height REAL,
    is_collapsed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, task_id)
);

CREATE INDEX IF NOT EXISTS idx_graph_layouts_proj ON project_graph_layouts(project_id);

-- 7. Versioned Schedule Snapshots & Change Audit History
CREATE TABLE IF NOT EXISTS project_schedule_snapshots (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    change_reason TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sched_snapshots_proj ON project_schedule_snapshots(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sched_snapshots_hash ON project_schedule_snapshots(project_id, input_hash);

-- 8. Saved What-If Simulation Scenarios
CREATE TABLE IF NOT EXISTS project_schedule_scenarios (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    base_schedule_version TEXT NOT NULL,
    modifications_json TEXT NOT NULL,
    summary_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sched_scenarios_proj ON project_schedule_scenarios(project_id, updated_at DESC);

-- 9. Deduplicated Schedule Notifications
CREATE TABLE IF NOT EXISTS project_schedule_notifications (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    schedule_version TEXT NOT NULL,
    dedup_key TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE(project_id, schedule_version, dedup_key)
);

CREATE INDEX IF NOT EXISTS idx_sched_notifications_proj ON project_schedule_notifications(project_id, is_read, created_at DESC);
