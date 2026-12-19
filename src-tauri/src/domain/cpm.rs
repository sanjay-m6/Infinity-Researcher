use serde::{Deserialize, Serialize};
use std::fmt;
use std::str::FromStr;

use crate::domain::projects::ProjectMilestone;

// =============================================================================
// Core Enums
// =============================================================================

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
#[serde(rename_all = "snake_case")]
pub enum DependencyType {
    #[default]
    FinishToStart,
    StartToStart,
    FinishToFinish,
    StartToFinish,
}

impl DependencyType {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::FinishToStart => "finish_to_start",
            Self::StartToStart => "start_to_start",
            Self::FinishToFinish => "finish_to_finish",
            Self::StartToFinish => "start_to_finish",
        }
    }

    pub fn short_code(self) -> &'static str {
        match self {
            Self::FinishToStart => "FS",
            Self::StartToStart => "SS",
            Self::FinishToFinish => "FF",
            Self::StartToFinish => "SF",
        }
    }
}

impl fmt::Display for DependencyType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_db_str())
    }
}

impl FromStr for DependencyType {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "fs" | "finish_to_start" | "finish-to-start" => Ok(Self::FinishToStart),
            "ss" | "start_to_start" | "start-to-start" => Ok(Self::StartToStart),
            "ff" | "finish_to_finish" | "finish-to-finish" => Ok(Self::FinishToFinish),
            "sf" | "start_to_finish" | "start-to-finish" => Ok(Self::StartToFinish),
            other => Err(format!("Invalid dependency type '{}'", other)),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum DurationUnit {
    Minutes,
    Hours,
    #[default]
    Days,
    Weeks,
}

impl DurationUnit {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::Minutes => "minutes",
            Self::Hours => "hours",
            Self::Days => "days",
            Self::Weeks => "weeks",
        }
    }
}

impl FromStr for DurationUnit {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "m" | "min" | "minute" | "minutes" => Ok(Self::Minutes),
            "h" | "hr" | "hrs" | "hour" | "hours" => Ok(Self::Hours),
            "d" | "day" | "days" | "working_days" => Ok(Self::Days),
            "w" | "wk" | "wks" | "week" | "weeks" | "working_weeks" => Ok(Self::Weeks),
            other => Err(format!("Invalid duration unit '{}'", other)),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum DurationMode {
    #[default]
    Working,
    Elapsed,
}

impl DurationMode {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::Working => "working",
            Self::Elapsed => "elapsed",
        }
    }
}

impl FromStr for DurationMode {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "working" | "work" => Ok(Self::Working),
            "elapsed" | "continuous" | "calendar" => Ok(Self::Elapsed),
            other => Err(format!("Invalid duration mode '{}'", other)),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SchedulingMode {
    #[default]
    Planned,
    Forecast,
}

impl SchedulingMode {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::Planned => "planned",
            Self::Forecast => "forecast",
        }
    }
}

impl FromStr for SchedulingMode {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "planned" | "baseline_plan" => Ok(Self::Planned),
            "forecast" | "actual" => Ok(Self::Forecast),
            other => Err(format!("Invalid scheduling mode '{}'", other)),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum TaskConstraintType {
    #[default]
    Asap,
    Snet,
    Snlt,
    Fnet,
    Fnlt,
    Mso,
    Mfo,
}

impl TaskConstraintType {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::Asap => "asap",
            Self::Snet => "snet",
            Self::Snlt => "snlt",
            Self::Fnet => "fnet",
            Self::Fnlt => "fnlt",
            Self::Mso => "mso",
            Self::Mfo => "mfo",
        }
    }
}

impl FromStr for TaskConstraintType {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "asap" | "as_soon_as_possible" => Ok(Self::Asap),
            "snet" | "start_no_earlier_than" => Ok(Self::Snet),
            "snlt" | "start_no_later_than" => Ok(Self::Snlt),
            "fnet" | "finish_no_earlier_than" => Ok(Self::Fnet),
            "fnlt" | "finish_no_later_than" => Ok(Self::Fnlt),
            "mso" | "must_start_on" => Ok(Self::Mso),
            "mfo" | "must_finish_on" => Ok(Self::Mfo),
            other => Err(format!("Invalid constraint type '{}'", other)),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ScheduleHealthStatus {
    #[default]
    OnTrack,
    AtRisk,
    Delayed,
    IncompleteData,
    InvalidSchedule,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum WarningSeverity {
    #[default]
    Info,
    Warning,
    Critical,
}

impl WarningSeverity {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::Info => "info",
            Self::Warning => "warning",
            Self::Critical => "critical",
        }
    }
}

// =============================================================================
// Settings, Calendars & Holidays
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BreakInterval {
    pub start: String, // HH:MM
    pub end: String,   // HH:MM
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ProjectScheduleSettings {
    pub project_id: String,
    pub timezone: String,
    pub workday_start: String,
    pub workday_end: String,
    pub working_days: Vec<u32>, // ISO weekday numbers: 1=Mon..7=Sun
    pub break_intervals: Vec<BreakInterval>,
    pub near_critical_threshold_minutes: i64,
    pub schedule_start_date: Option<String>,
    pub scheduling_mode: SchedulingMode,
    pub deadline_warning_days: Vec<i64>,
    pub date_display_format: String,
    pub first_day_of_week: u32,
    pub last_active_view: String,
    pub working_minutes_per_day: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdateScheduleSettingsInput {
    pub project_id: String,
    pub timezone: Option<String>,
    pub workday_start: Option<String>,
    pub workday_end: Option<String>,
    pub working_days: Option<Vec<u32>>,
    pub break_intervals: Option<Vec<BreakInterval>>,
    pub near_critical_threshold_minutes: Option<i64>,
    pub schedule_start_date: Option<String>,
    pub clear_schedule_start_date: Option<bool>,
    pub scheduling_mode: Option<SchedulingMode>,
    pub deadline_warning_days: Option<Vec<i64>>,
    pub date_display_format: Option<String>,
    pub first_day_of_week: Option<u32>,
    pub last_active_view: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HolidayEntry {
    pub id: String,
    pub project_id: String,
    pub holiday_date: String, // YYYY-MM-DD
    pub title: String,
    pub description: Option<String>,
    pub category: String, // 'holiday' | 'research_leave' | 'academic_break'
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateHolidayInput {
    pub project_id: String,
    pub holiday_date: String,
    pub title: String,
    pub description: Option<String>,
    pub category: Option<String>,
}

// =============================================================================
// Task Scheduling Details & Dependencies
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TaskScheduleDetails {
    pub task_id: String,
    pub project_id: Option<String>,
    pub activity_code: String,
    pub planned_duration_minutes: Option<i64>,
    pub duration_unit: DurationUnit,
    pub remaining_duration_minutes: Option<i64>,
    pub duration_mode: DurationMode,
    pub optimistic_duration_minutes: Option<i64>,
    pub most_likely_duration_minutes: Option<i64>,
    pub pessimistic_duration_minutes: Option<i64>,
    pub actual_start_at: Option<String>,
    pub include_in_cpm: bool,
    pub is_milestone: bool,
    pub constraint_type: TaskConstraintType,
    pub constraint_date: Option<String>,
    pub schedule_notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdateTaskScheduleInput {
    pub task_id: String,
    pub activity_code: Option<String>,
    pub planned_duration_minutes: Option<i64>,
    pub clear_planned_duration: Option<bool>,
    pub duration_unit: Option<DurationUnit>,
    pub remaining_duration_minutes: Option<i64>,
    pub clear_remaining_duration: Option<bool>,
    pub duration_mode: Option<DurationMode>,
    pub optimistic_duration_minutes: Option<i64>,
    pub most_likely_duration_minutes: Option<i64>,
    pub pessimistic_duration_minutes: Option<i64>,
    pub clear_pert_estimates: Option<bool>,
    pub actual_start_at: Option<String>,
    pub clear_actual_start_at: Option<bool>,
    pub include_in_cpm: Option<bool>,
    pub is_milestone: Option<bool>,
    pub constraint_type: Option<TaskConstraintType>,
    pub constraint_date: Option<String>,
    pub clear_constraint_date: Option<bool>,
    pub schedule_notes: Option<String>,
    // Optional simultaneous core task edits
    pub title: Option<String>,
    pub description: Option<String>,
    pub phase: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub milestone_id: Option<String>,
    pub clear_milestone_id: Option<bool>,
    pub start_date: Option<String>,
    pub due_date: Option<String>,
    pub estimated_hours: Option<f64>,
    pub actual_hours: Option<f64>,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TaskDependencyDetailed {
    pub id: String,
    pub task_id: String,            // successor
    pub depends_on_task_id: String, // predecessor
    pub dependency_type: DependencyType,
    pub lag_minutes: i64,
    pub description: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AddDependencyInput {
    pub task_id: String,
    pub depends_on_task_id: String,
    pub dependency_type: Option<DependencyType>,
    pub lag_minutes: Option<i64>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateScheduledTaskInput {
    pub task: crate::domain::projects::CreateTaskInput,
    pub schedule: Option<UpdateTaskScheduleInput>,
    pub dependencies: Option<Vec<AddDependencyInput>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateDependencyInput {
    pub id: String,
    pub dependency_type: DependencyType,
    pub lag_minutes: i64,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchDurationConversionItem {
    pub task_id: String,
    pub planned_duration_minutes: i64,
    pub duration_unit: DurationUnit,
    pub duration_mode: Option<DurationMode>,
}

// =============================================================================
// CPM Calculation Results & Diagnostics
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CPMTaskResult {
    pub task_id: String,
    pub activity_code: String,
    pub title: String,
    pub description: Option<String>,
    pub phase: String,
    pub status: String,
    pub priority: String,
    pub milestone_id: Option<String>,
    pub milestone_title: Option<String>,
    pub parent_task_id: Option<String>,
    pub is_summary: bool,
    pub is_milestone: bool,
    pub include_in_cpm: bool,
    pub duration_mode: DurationMode,
    pub duration_unit: DurationUnit,
    pub planned_duration_minutes: Option<i64>,
    pub effective_duration_minutes: i64,
    pub remaining_duration_minutes: Option<i64>,
    pub estimated_hours: Option<f64>,
    pub actual_hours: Option<f64>,
    pub earliest_start: i64,
    pub earliest_finish: i64,
    pub latest_start: i64,
    pub latest_finish: i64,
    pub total_float: i64,
    pub free_float: i64,
    pub deadline_constrained_float: Option<i64>,
    pub is_critical: bool,
    pub is_near_critical: bool,
    pub is_blocked: bool,
    pub is_overdue: bool,
    pub is_completed: bool,
    pub is_cancelled: bool,
    pub has_missing_duration: bool,
    pub predecessor_ids: Vec<String>,
    pub successor_ids: Vec<String>,
    pub incoming_dependencies: Vec<TaskDependencyDetailed>,
    pub outgoing_dependencies: Vec<TaskDependencyDetailed>,
    pub scheduled_start: Option<String>,
    pub scheduled_finish: Option<String>,
    pub actual_start: Option<String>,
    pub actual_finish: Option<String>,
    pub constraint_type: TaskConstraintType,
    pub constraint_date: Option<String>,
    pub schedule_notes: Option<String>,
    pub optimistic_duration_minutes: Option<i64>,
    pub most_likely_duration_minutes: Option<i64>,
    pub pessimistic_duration_minutes: Option<i64>,
    pub linked_papers_count: usize,
    pub reviewed_papers_count: usize,
    pub paper_review_progress_percent: Option<f64>,
    pub progress_percent: f64,
    pub explanation_es: String,
    pub explanation_ef: String,
    pub explanation_ls: String,
    pub explanation_lf: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CPMEdgeResult {
    pub id: String,
    pub from_task_id: String,
    pub to_task_id: String,
    pub from_code: String,
    pub to_code: String,
    pub dependency_type: DependencyType,
    pub lag_minutes: i64,
    pub effective_weight_minutes: i64,
    pub is_critical: bool,
    pub free_slack_minutes: i64,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CPMCriticalPath {
    pub id: String,
    pub name: String,
    pub task_ids: Vec<String>,
    pub activity_codes: Vec<String>,
    pub dependency_ids: Vec<String>,
    pub duration_minutes: i64,
    pub phases: Vec<String>,
    pub milestone_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScheduleWarning {
    pub code: String,
    pub severity: WarningSeverity,
    pub task_ids: Vec<String>,
    pub title: String,
    pub message: String,
    pub suggested_action: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LegacyTaskReviewItem {
    pub task_id: String,
    pub activity_code: String,
    pub title: String,
    pub estimated_hours: Option<f64>,
    pub suggested_minutes: Option<i64>,
    pub suggested_unit: DurationUnit,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScheduleMilestoneView {
    pub milestone: ProjectMilestone,
    pub predicted_date: Option<String>,
    pub linked_task_ids: Vec<String>,
    pub critical_linked_task_ids: Vec<String>,
    pub is_delayed: bool,
    pub variance_minutes: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CPMProjectResult {
    pub project_id: String,
    pub project_title: String,
    pub project_status: String,
    pub domain_name: Option<String>,
    pub schedule_version: String,
    pub input_hash: String,
    pub scheduling_mode: SchedulingMode,
    pub project_start_date: Option<String>,
    pub target_deadline: Option<String>,
    pub project_duration_minutes: i64,
    pub calendar_duration_days: i64,
    pub predicted_finish: Option<String>,
    pub deadline_buffer_minutes: Option<i64>,
    pub deadline_working_minutes: Option<i64>,
    pub deadline_violated: bool,
    pub schedule_health: ScheduleHealthStatus,
    pub critical_task_count: usize,
    pub near_critical_task_count: usize,
    pub total_scheduled_tasks: usize,
    pub completed_task_count: usize,
    pub blocked_task_count: usize,
    pub missing_duration_count: usize,
    pub total_critical_path_count: u64,
    pub critical_paths: Vec<CPMCriticalPath>,
    pub paths_truncated: bool,
    pub shared_critical_task_ids: Vec<String>,
    pub bottleneck_task_ids: Vec<String>,
    pub tasks: Vec<CPMTaskResult>,
    pub edges: Vec<CPMEdgeResult>,
    pub milestones: Vec<ScheduleMilestoneView>,
    pub warnings: Vec<ScheduleWarning>,
    pub legacy_tasks_needing_review: Vec<LegacyTaskReviewItem>,
    pub settings: ProjectScheduleSettings,
    pub holidays: Vec<HolidayEntry>,
    pub calculated_at: String,
    pub is_valid: bool,
    pub validation_error: Option<String>,
    pub validation_cycle_path: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleValidationReport {
    pub is_valid: bool,
    pub errors: Vec<ScheduleWarning>,
    pub warnings: Vec<ScheduleWarning>,
    pub cycle_path_ids: Option<Vec<String>>,
    pub cycle_path_labels: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleSummary {
    pub project_id: String,
    pub schedule_version: String,
    pub schedule_health: ScheduleHealthStatus,
    pub project_duration_minutes: i64,
    pub calendar_duration_days: i64,
    pub predicted_finish: Option<String>,
    pub deadline_buffer_minutes: Option<i64>,
    pub critical_task_count: usize,
    pub near_critical_task_count: usize,
    pub total_scheduled_tasks: usize,
    pub total_critical_path_count: u64,
    pub missing_duration_count: usize,
    pub blocked_task_count: usize,
}

// =============================================================================
// What-If Simulation
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SimulationChange {
    SetTaskDuration {
        task_id: String,
        duration_minutes: i64,
        duration_unit: Option<DurationUnit>,
    },
    SetRemainingDuration {
        task_id: String,
        remaining_minutes: i64,
    },
    DelayTaskStart {
        task_id: String,
        delay_minutes: i64,
    },
    SetConstraint {
        task_id: String,
        constraint_type: TaskConstraintType,
        constraint_date: Option<String>,
    },
    AddDependency {
        task_id: String,
        depends_on_task_id: String,
        dependency_type: DependencyType,
        lag_minutes: i64,
    },
    RemoveDependency {
        task_id: String,
        depends_on_task_id: String,
        dependency_type: Option<DependencyType>,
    },
    UpdateDependency {
        dependency_id: String,
        dependency_type: DependencyType,
        lag_minutes: i64,
    },
    AddHoliday {
        holiday_date: String,
        title: String,
    },
    RemoveHoliday {
        holiday_date: String,
    },
    UpdateWorkHours {
        workday_start: String,
        workday_end: String,
        working_days: Vec<u32>,
    },
    UpdateTargetDeadline {
        target_deadline: Option<String>,
    },
    AddVirtualTask {
        temp_id: String,
        activity_code: String,
        title: String,
        phase: String,
        duration_minutes: i64,
        duration_unit: DurationUnit,
        predecessor_ids: Vec<String>,
    },
    RemoveTask {
        task_id: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimulationRequest {
    pub project_id: String,
    pub base_schedule_version: Option<String>,
    pub changes: Vec<SimulationChange>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimulationDiffTask {
    pub task_id: String,
    pub activity_code: String,
    pub title: String,
    pub original_duration_minutes: i64,
    pub simulated_duration_minutes: i64,
    pub original_es: i64,
    pub simulated_es: i64,
    pub original_ef: i64,
    pub simulated_ef: i64,
    pub original_total_float: i64,
    pub simulated_total_float: i64,
    pub was_critical: bool,
    pub is_critical_now: bool,
    pub status_tag: String, // "delayed" | "saved" | "reduced_float" | "unchanged" | "added" | "removed"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimulationDiffResult {
    pub project_id: String,
    pub base_schedule_version: String,
    pub original_duration_minutes: i64,
    pub simulated_duration_minutes: i64,
    pub duration_delta_minutes: i64,
    pub original_finish: Option<String>,
    pub simulated_finish: Option<String>,
    pub original_deadline_buffer_minutes: Option<i64>,
    pub simulated_deadline_buffer_minutes: Option<i64>,
    pub original_critical_path_codes: Vec<String>,
    pub simulated_critical_path_codes: Vec<String>,
    pub newly_critical_task_ids: Vec<String>,
    pub no_longer_critical_task_ids: Vec<String>,
    pub impacted_milestone_ids: Vec<String>,
    pub task_diffs: Vec<SimulationDiffTask>,
    pub simulated_result: CPMProjectResult,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedSimulationScenario {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub description: Option<String>,
    pub base_schedule_version: String,
    pub changes: Vec<SimulationChange>,
    pub duration_delta_minutes: i64,
    pub simulated_duration_minutes: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveScenarioInput {
    pub project_id: String,
    pub name: String,
    pub description: Option<String>,
    pub base_schedule_version: String,
    pub changes: Vec<SimulationChange>,
}

// =============================================================================
// PERT & Monte Carlo Risk Analysis
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PertTaskResult {
    pub task_id: String,
    pub activity_code: String,
    pub title: String,
    pub optimistic_minutes: i64,
    pub most_likely_minutes: i64,
    pub pessimistic_minutes: i64,
    pub expected_minutes: f64,
    pub variance_minutes_sq: f64,
    pub std_dev_minutes: f64,
    pub is_on_selected_critical_path: bool,
    pub has_explicit_estimates: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PertProjectResult {
    pub project_id: String,
    pub expected_duration_minutes: f64,
    pub critical_path_variance_minutes_sq: f64,
    pub critical_path_std_dev_minutes: f64,
    pub target_duration_minutes: Option<f64>,
    pub z_score: Option<f64>,
    pub deadline_probability: Option<f64>,
    pub selected_path_id: Option<String>,
    pub tasks: Vec<PertTaskResult>,
    pub assumptions: Vec<String>,
    pub high_uncertainty_task_ids: Vec<String>,
    pub pert_schedule: CPMProjectResult,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum MonteCarloDistribution {
    #[default]
    BetaPert,
    Triangular,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonteCarloRequest {
    pub project_id: String,
    pub run_id: Option<String>,
    pub iterations: usize,
    pub seed: u64,
    pub distribution: MonteCarloDistribution,
    pub target_duration_minutes: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonteCarloProgress {
    pub run_id: String,
    pub project_id: String,
    pub completed_iterations: usize,
    pub total_iterations: usize,
    pub percentage: f64,
    pub status: String, // "running" | "completed" | "cancelled"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonteCarloHistogramBin {
    pub range_start_minutes: i64,
    pub range_end_minutes: i64,
    pub count: usize,
    pub frequency: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonteCarloTaskStats {
    pub task_id: String,
    pub activity_code: String,
    pub title: String,
    pub criticality_index: f64, // 0.0..=1.0
    pub mean_duration_minutes: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonteCarloResult {
    pub run_id: String,
    pub project_id: String,
    pub iterations: usize,
    pub seed: u64,
    pub distribution: MonteCarloDistribution,
    pub mean_duration_minutes: f64,
    pub std_dev_minutes: f64,
    pub min_duration_minutes: i64,
    pub max_duration_minutes: i64,
    pub p50_minutes: i64,
    pub p80_minutes: i64,
    pub p90_minutes: i64,
    pub p95_minutes: i64,
    pub p50_date: Option<String>,
    pub p80_date: Option<String>,
    pub p90_date: Option<String>,
    pub p95_date: Option<String>,
    pub target_duration_minutes: Option<i64>,
    pub probability_meeting_target: Option<f64>,
    pub histogram: Vec<MonteCarloHistogramBin>,
    pub task_criticality: Vec<MonteCarloTaskStats>,
    pub duration_ms: u64,
}

// =============================================================================
// Baselines & Graph Layout & Notifications
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleBaseline {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub description: Option<String>,
    pub schedule_version: String,
    pub project_duration_minutes: i64,
    pub projected_finish: Option<String>,
    pub task_count: usize,
    pub critical_task_count: usize,
    pub created_at: String,
    pub snapshot: CPMProjectResult,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateBaselineInput {
    pub project_id: String,
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BaselineComparisonTaskDiff {
    pub task_id: String,
    pub activity_code: String,
    pub title: String,
    pub baseline_title: Option<String>,
    pub change_kind: String, // "unchanged" | "modified" | "added" | "removed"
    pub baseline_duration_minutes: Option<i64>,
    pub current_duration_minutes: Option<i64>,
    pub baseline_start: Option<String>,
    pub current_start: Option<String>,
    pub baseline_finish: Option<String>,
    pub current_finish: Option<String>,
    pub finish_variance_minutes: Option<i64>,
    pub was_critical: bool,
    pub is_critical_now: bool,
    pub baseline_dependencies: Vec<String>,
    pub current_dependencies: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BaselineComparisonResult {
    pub baseline_id: String,
    pub baseline_name: String,
    pub baseline_created_at: String,
    pub baseline_start_date: Option<String>,
    pub current_start_date: Option<String>,
    pub baseline_finish: Option<String>,
    pub current_finish: Option<String>,
    pub baseline_duration_minutes: i64,
    pub current_duration_minutes: i64,
    pub schedule_variance_minutes: i64,
    pub baseline_critical_codes: Vec<String>,
    pub current_critical_codes: Vec<String>,
    pub added_task_count: usize,
    pub removed_task_count: usize,
    pub changed_dependency_count: usize,
    pub changed_duration_count: usize,
    pub delayed_milestone_count: usize,
    pub task_diffs: Vec<BaselineComparisonTaskDiff>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphNodePosition {
    pub project_id: String,
    pub task_id: String,
    pub position_x: f64,
    pub position_y: f64,
    pub node_width: Option<f64>,
    pub node_height: Option<f64>,
    pub is_collapsed: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveGraphLayoutInput {
    pub project_id: String,
    pub nodes: Vec<GraphNodePositionInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphNodePositionInput {
    pub task_id: String,
    pub position_x: f64,
    pub position_y: f64,
    pub node_width: Option<f64>,
    pub node_height: Option<f64>,
    pub is_collapsed: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleNotificationItem {
    pub id: String,
    pub project_id: String,
    pub schedule_version: String,
    pub dedup_key: String,
    pub severity: WarningSeverity,
    pub title: String,
    pub message: String,
    pub is_read: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleSnapshotRecord {
    pub id: String,
    pub project_id: String,
    pub version: String,
    pub change_reason: String,
    pub input_hash: String,
    pub created_at: String,
}

// =============================================================================
// Research Templates, Exports & AI Scheduling
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TemplateActivitySpec {
    pub code: String,
    pub title: String,
    pub description: String,
    pub phase: String,
    pub priority: String,
    pub estimated_duration_minutes: i64,
    pub duration_unit: DurationUnit,
    pub predecessors: Vec<String>, // activity codes within template
    pub dependency_type: DependencyType,
    pub lag_minutes: i64,
    pub is_milestone: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResearchTemplateDefinition {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub estimated_total_days: i64,
    pub disclaimer: String,
    pub activities: Vec<TemplateActivitySpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyTemplateInput {
    pub project_id: String,
    pub template_id: String,
    pub idempotency_token: String,
    pub activities: Vec<TemplateActivitySpec>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ScheduleExportFormat {
    PdfReport,
    GanttPdf,
    Csv,
    Xlsx,
    Json,
    HtmlReport,
    BaselineReport,
    PertReport,
    SummaryMarkdown,
    LatexReport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleExportRequest {
    pub project_id: String,
    pub format: ScheduleExportFormat,
    pub destination_path: String,
    pub baseline_id: Option<String>,
    pub include_pert: Option<bool>,
    pub researcher_name: Option<String>,
    pub diagram_png_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleExportResult {
    pub success: bool,
    pub format: ScheduleExportFormat,
    pub output_path: String,
    pub file_size_bytes: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleExportJsonDocument {
    pub format_version: u32,
    pub exported_at: String,
    pub project_id: String,
    pub project_title: String,
    pub settings: ProjectScheduleSettings,
    pub holidays: Vec<HolidayEntry>,
    pub tasks: Vec<CPMTaskResult>,
    pub dependencies: Vec<TaskDependencyDetailed>,
    pub schedule: CPMProjectResult,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CpmAiScheduleRequest {
    pub project_id: String,
    pub user_prompt: String,
    pub target_days: Option<i64>,
    pub include_linked_paper_titles: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CpmAiProposedActivity {
    pub code: String,
    pub title: String,
    pub description: String,
    pub phase: String,
    pub priority: String,
    pub duration_value: i64,
    pub duration_unit: DurationUnit,
    pub predecessors: Vec<String>,
    pub dependency_type: DependencyType,
    pub lag_minutes: i64,
    pub is_milestone: bool,
    pub milestone_title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CpmAiScheduleProposal {
    pub project_title: String,
    pub phases: Vec<String>,
    pub activities: Vec<CpmAiProposedActivity>,
    pub proposed_milestones: Vec<String>,
    pub assumptions: Vec<String>,
    pub missing_information: Vec<String>,
    pub parallel_opportunities: Vec<String>,
    pub risks: Vec<String>,
    pub used_ai: bool,
    pub provider_label: String,
    pub preview_schedule: Option<CPMProjectResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CpmAiOptimizationSuggestion {
    pub title: String,
    pub target_task_id: Option<String>,
    pub target_activity_code: Option<String>,
    pub explanation: String,
    pub verified_time_saved_minutes: i64,
    pub new_project_duration_minutes: i64,
    pub simulator_verified: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CpmAiInsightsResult {
    pub project_id: String,
    pub used_ai: bool,
    pub provider_label: String,
    pub summary: String,
    pub bottleneck_analysis: Vec<String>,
    pub weekly_plan: Vec<String>,
    pub verified_optimizations: Vec<CpmAiOptimizationSuggestion>,
    pub deterministic_fallback_note: Option<String>,
}
