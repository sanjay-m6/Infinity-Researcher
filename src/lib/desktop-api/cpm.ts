import { invoke } from "@tauri-apps/api/core";
import { isTauriEnvironment, normalizeCommandError } from "../tauri-bridge";
import type { CreateTaskInput, ProjectMilestone } from "./types";

async function invokeCpm<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriEnvironment()) {
    throw {
      code: "RUNTIME_UNAVAILABLE",
      message: `Desktop runtime is required to execute CPM command '${cmd}'.`,
      retryable: false,
    };
  }
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw normalizeCommandError(err);
  }
}

// =============================================================================
// Core Enums & Primitive Types (1-to-1 with Rust src-tauri/src/domain/cpm.rs)
// =============================================================================

export type DependencyType =
  | "finish_to_start"
  | "start_to_start"
  | "finish_to_finish"
  | "start_to_finish";

export type DurationUnit = "minutes" | "hours" | "days" | "weeks";
export type DurationMode = "working" | "elapsed";
export type SchedulingMode = "planned" | "forecast";

export type TaskConstraintType =
  | "asap"
  | "snet"
  | "snlt"
  | "fnet"
  | "fnlt"
  | "mso"
  | "mfo";

export type ScheduleHealthStatus =
  | "on_track"
  | "at_risk"
  | "delayed"
  | "incomplete_data"
  | "invalid_schedule";

export type WarningSeverity = "info" | "warning" | "critical";

// =============================================================================
// Settings, Calendars & Holidays
// =============================================================================

export interface BreakInterval {
  start: string;
  end: string;
  label?: string | null;
}

export interface ProjectScheduleSettings {
  project_id: string;
  timezone: string;
  workday_start: string;
  workday_end: string;
  working_days: number[];
  break_intervals: BreakInterval[];
  near_critical_threshold_minutes: number;
  schedule_start_date: string | null;
  scheduling_mode: SchedulingMode;
  deadline_warning_days: number[];
  date_display_format: string;
  first_day_of_week: number;
  last_active_view: string;
  working_minutes_per_day: number;
  created_at: string;
  updated_at: string;
}

export interface UpdateScheduleSettingsInput {
  project_id: string;
  timezone?: string;
  workday_start?: string;
  workday_end?: string;
  working_days?: number[];
  break_intervals?: BreakInterval[];
  near_critical_threshold_minutes?: number;
  schedule_start_date?: string | null;
  clear_schedule_start_date?: boolean;
  scheduling_mode?: SchedulingMode;
  deadline_warning_days?: number[];
  date_display_format?: string;
  first_day_of_week?: number;
  last_active_view?: string;
}

export interface HolidayEntry {
  id: string;
  project_id: string;
  holiday_date: string;
  title: string;
  description: string | null;
  category: string;
  created_at: string;
}

export interface CreateHolidayInput {
  project_id: string;
  holiday_date: string;
  title: string;
  description?: string | null;
  category?: string;
}

// =============================================================================
// Task Scheduling Details & Dependencies
// =============================================================================

export interface TaskScheduleDetails {
  task_id: string;
  project_id: string | null;
  activity_code: string;
  planned_duration_minutes: number | null;
  duration_unit: DurationUnit;
  remaining_duration_minutes: number | null;
  duration_mode: DurationMode;
  optimistic_duration_minutes: number | null;
  most_likely_duration_minutes: number | null;
  pessimistic_duration_minutes: number | null;
  actual_start_at: string | null;
  include_in_cpm: boolean;
  is_milestone: boolean;
  constraint_type: TaskConstraintType;
  constraint_date: string | null;
  schedule_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface UpdateTaskScheduleInput {
  task_id: string;
  activity_code?: string;
  planned_duration_minutes?: number;
  clear_planned_duration?: boolean;
  duration_unit?: DurationUnit;
  remaining_duration_minutes?: number;
  clear_remaining_duration?: boolean;
  duration_mode?: DurationMode;
  optimistic_duration_minutes?: number;
  most_likely_duration_minutes?: number;
  pessimistic_duration_minutes?: number;
  clear_pert_estimates?: boolean;
  actual_start_at?: string;
  clear_actual_start_at?: boolean;
  include_in_cpm?: boolean;
  is_milestone?: boolean;
  constraint_type?: TaskConstraintType;
  constraint_date?: string;
  clear_constraint_date?: boolean;
  schedule_notes?: string;
  title?: string;
  description?: string;
  phase?: string;
  status?: string;
  priority?: string;
  milestone_id?: string;
  clear_milestone_id?: boolean;
  start_date?: string;
  due_date?: string;
  estimated_hours?: number;
  actual_hours?: number;
  completed_at?: string;
}

export interface TaskDependencyDetailed {
  id: string;
  task_id: string;
  depends_on_task_id: string;
  dependency_type: DependencyType;
  lag_minutes: number;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface AddDependencyInput {
  task_id: string;
  depends_on_task_id: string;
  dependency_type?: DependencyType;
  lag_minutes?: number;
  description?: string | null;
}

export interface CreateScheduledTaskInput {
  task: CreateTaskInput;
  schedule?: UpdateTaskScheduleInput | null;
  dependencies?: AddDependencyInput[] | null;
}

export interface UpdateDependencyInput {
  id: string;
  dependency_type: DependencyType;
  lag_minutes: number;
  description?: string | null;
}

export interface BatchDurationConversionItem {
  task_id: string;
  planned_duration_minutes: number;
  duration_unit: DurationUnit;
  duration_mode?: DurationMode;
}

// =============================================================================
// CPM Calculation Results
// =============================================================================

export interface CPMTaskResult {
  task_id: string;
  activity_code: string;
  title: string;
  description: string | null;
  phase: string;
  status: string;
  priority: string;
  milestone_id: string | null;
  milestone_title: string | null;
  parent_task_id: string | null;
  is_summary: boolean;
  is_milestone: boolean;
  include_in_cpm: boolean;
  duration_mode: DurationMode;
  duration_unit: DurationUnit;
  planned_duration_minutes: number | null;
  effective_duration_minutes: number;
  remaining_duration_minutes: number | null;
  estimated_hours: number | null;
  actual_hours: number | null;
  earliest_start: number;
  earliest_finish: number;
  latest_start: number;
  latest_finish: number;
  total_float: number;
  free_float: number;
  deadline_constrained_float: number | null;
  is_critical: boolean;
  is_near_critical: boolean;
  is_blocked: boolean;
  is_overdue: boolean;
  is_completed: boolean;
  is_cancelled: boolean;
  has_missing_duration: boolean;
  predecessor_ids: string[];
  successor_ids: string[];
  incoming_dependencies: TaskDependencyDetailed[];
  outgoing_dependencies: TaskDependencyDetailed[];
  scheduled_start: string | null;
  scheduled_finish: string | null;
  actual_start: string | null;
  actual_finish: string | null;
  constraint_type: TaskConstraintType;
  constraint_date: string | null;
  schedule_notes: string | null;
  optimistic_duration_minutes: number | null;
  most_likely_duration_minutes: number | null;
  pessimistic_duration_minutes: number | null;
  linked_papers_count: number;
  reviewed_papers_count: number;
  paper_review_progress_percent: number | null;
  progress_percent: number;
  explanation_es: string;
  explanation_ef: string;
  explanation_ls: string;
  explanation_lf: string;
}

export interface CPMEdgeResult {
  id: string;
  from_task_id: string;
  to_task_id: string;
  from_code: string;
  to_code: string;
  dependency_type: DependencyType;
  lag_minutes: number;
  effective_weight_minutes: number;
  is_critical: boolean;
  free_slack_minutes: number;
  description: string | null;
}

export interface CPMCriticalPath {
  id: string;
  name: string;
  task_ids: string[];
  activity_codes: string[];
  dependency_ids: string[];
  duration_minutes: number;
  phases: string[];
  milestone_ids: string[];
}

export interface ScheduleWarning {
  code: string;
  severity: WarningSeverity;
  task_ids: string[];
  title: string;
  message: string;
  suggested_action: string | null;
}

export interface LegacyTaskReviewItem {
  task_id: string;
  activity_code: string;
  title: string;
  estimated_hours: number | null;
  suggested_minutes: number | null;
  suggested_unit: DurationUnit;
}

export interface ScheduleMilestoneView {
  milestone: ProjectMilestone;
  predicted_date: string | null;
  linked_task_ids: string[];
  critical_linked_task_ids: string[];
  is_delayed: boolean;
  variance_minutes: number | null;
}

export interface CPMProjectResult {
  project_id: string;
  project_title: string;
  project_status: string;
  domain_name: string | null;
  schedule_version: string;
  input_hash: string;
  scheduling_mode: SchedulingMode;
  project_start_date: string | null;
  target_deadline: string | null;
  project_duration_minutes: number;
  calendar_duration_days: number;
  predicted_finish: string | null;
  deadline_buffer_minutes: number | null;
  deadline_working_minutes: number | null;
  deadline_violated: boolean;
  schedule_health: ScheduleHealthStatus;
  critical_task_count: number;
  near_critical_task_count: number;
  total_scheduled_tasks: number;
  completed_task_count: number;
  blocked_task_count: number;
  missing_duration_count: number;
  total_critical_path_count: number;
  critical_paths: CPMCriticalPath[];
  paths_truncated: boolean;
  shared_critical_task_ids: string[];
  bottleneck_task_ids: string[];
  tasks: CPMTaskResult[];
  edges: CPMEdgeResult[];
  milestones: ScheduleMilestoneView[];
  warnings: ScheduleWarning[];
  legacy_tasks_needing_review: LegacyTaskReviewItem[];
  settings: ProjectScheduleSettings;
  holidays: HolidayEntry[];
  calculated_at: string;
  is_valid: boolean;
  validation_error: string | null;
  validation_cycle_path: string[] | null;
}

export interface ScheduleValidationReport {
  is_valid: boolean;
  errors: ScheduleWarning[];
  warnings: ScheduleWarning[];
  cycle_path_ids: string[] | null;
  cycle_path_labels: string[] | null;
}

export interface ScheduleSummary {
  project_id: string;
  schedule_version: string;
  schedule_health: ScheduleHealthStatus;
  project_duration_minutes: number;
  calendar_duration_days: number;
  predicted_finish: string | null;
  deadline_buffer_minutes: number | null;
  critical_task_count: number;
  near_critical_task_count: number;
  total_scheduled_tasks: number;
  total_critical_path_count: number;
  missing_duration_count: number;
  blocked_task_count: number;
}

// =============================================================================
// What-If Simulation
// =============================================================================

export type SimulationChange =
  | {
      kind: "set_task_duration";
      task_id: string;
      duration_minutes: number;
      duration_unit?: DurationUnit;
    }
  | {
      kind: "set_remaining_duration";
      task_id: string;
      remaining_minutes: number;
    }
  | {
      kind: "delay_task_start";
      task_id: string;
      delay_minutes: number;
    }
  | {
      kind: "set_constraint";
      task_id: string;
      constraint_type: TaskConstraintType;
      constraint_date: string | null;
    }
  | {
      kind: "add_dependency";
      task_id: string;
      depends_on_task_id: string;
      dependency_type: DependencyType;
      lag_minutes: number;
    }
  | {
      kind: "remove_dependency";
      task_id: string;
      depends_on_task_id: string;
      dependency_type?: DependencyType | null;
    }
  | {
      kind: "update_dependency";
      dependency_id: string;
      dependency_type: DependencyType;
      lag_minutes: number;
    }
  | {
      kind: "add_holiday";
      holiday_date: string;
      title: string;
    }
  | {
      kind: "remove_holiday";
      holiday_date: string;
    }
  | {
      kind: "update_work_hours";
      workday_start: string;
      workday_end: string;
      working_days: number[];
    }
  | {
      kind: "update_target_deadline";
      target_deadline: string | null;
    }
  | {
      kind: "add_virtual_task";
      temp_id: string;
      activity_code: string;
      title: string;
      phase: string;
      duration_minutes: number;
      duration_unit: DurationUnit;
      predecessor_ids: string[];
    }
  | {
      kind: "remove_task";
      task_id: string;
    };

export interface SimulationRequest {
  project_id: string;
  base_schedule_version?: string | null;
  changes: SimulationChange[];
}

export interface SimulationDiffTask {
  task_id: string;
  activity_code: string;
  title: string;
  original_duration_minutes: number;
  simulated_duration_minutes: number;
  original_es: number;
  simulated_es: number;
  original_ef: number;
  simulated_ef: number;
  original_total_float: number;
  simulated_total_float: number;
  was_critical: boolean;
  is_critical_now: boolean;
  status_tag: "delayed" | "saved" | "reduced_float" | "unchanged" | "added" | "removed" | string;
}

export interface SimulationDiffResult {
  project_id: string;
  base_schedule_version: string;
  original_duration_minutes: number;
  simulated_duration_minutes: number;
  duration_delta_minutes: number;
  original_finish: string | null;
  simulated_finish: string | null;
  original_deadline_buffer_minutes: number | null;
  simulated_deadline_buffer_minutes: number | null;
  original_critical_path_codes: string[];
  simulated_critical_path_codes: string[];
  newly_critical_task_ids: string[];
  no_longer_critical_task_ids: string[];
  impacted_milestone_ids: string[];
  task_diffs: SimulationDiffTask[];
  simulated_result: CPMProjectResult;
}

export interface SavedSimulationScenario {
  id: string;
  project_id: string;
  name: string;
  description: string | null;
  base_schedule_version: string;
  changes: SimulationChange[];
  duration_delta_minutes: number;
  simulated_duration_minutes: number;
  created_at: string;
  updated_at: string;
}

export interface SaveScenarioInput {
  project_id: string;
  name: string;
  description?: string | null;
  base_schedule_version: string;
  changes: SimulationChange[];
}

// =============================================================================
// PERT & Monte Carlo
// =============================================================================

export interface PertTaskResult {
  task_id: string;
  activity_code: string;
  title: string;
  optimistic_minutes: number;
  most_likely_minutes: number;
  pessimistic_minutes: number;
  expected_minutes: number;
  variance_minutes_sq: number;
  std_dev_minutes: number;
  is_on_selected_critical_path: boolean;
  has_explicit_estimates: boolean;
}

export interface PertProjectResult {
  project_id: string;
  expected_duration_minutes: number;
  critical_path_variance_minutes_sq: number;
  critical_path_std_dev_minutes: number;
  target_duration_minutes: number | null;
  z_score: number | null;
  deadline_probability: number | null;
  selected_path_id: string | null;
  tasks: PertTaskResult[];
  assumptions: string[];
  high_uncertainty_task_ids: string[];
  pert_schedule: CPMProjectResult;
}

export type MonteCarloDistribution = "beta_pert" | "triangular";

export interface MonteCarloRequest {
  project_id: string;
  run_id?: string | null;
  iterations: number;
  seed: number;
  distribution: MonteCarloDistribution;
  target_duration_minutes?: number | null;
}

export interface MonteCarloProgress {
  run_id: string;
  project_id: string;
  completed_iterations: number;
  total_iterations: number;
  percentage: number;
  status: "running" | "completed" | "cancelled";
}

export interface MonteCarloHistogramBin {
  range_start_minutes: number;
  range_end_minutes: number;
  count: number;
  frequency: number;
}

export interface MonteCarloTaskStats {
  task_id: string;
  activity_code: string;
  title: string;
  criticality_index: number;
  mean_duration_minutes: number;
}

export interface MonteCarloResult {
  run_id: string;
  project_id: string;
  iterations: number;
  seed: number;
  distribution: MonteCarloDistribution;
  mean_duration_minutes: number;
  std_dev_minutes: number;
  min_duration_minutes: number;
  max_duration_minutes: number;
  p50_minutes: number;
  p80_minutes: number;
  p90_minutes: number;
  p95_minutes: number;
  p50_date: string | null;
  p80_date: string | null;
  p90_date: string | null;
  p95_date: string | null;
  target_duration_minutes: number | null;
  probability_meeting_target: number | null;
  histogram: MonteCarloHistogramBin[];
  task_criticality: MonteCarloTaskStats[];
  duration_ms: number;
}

// =============================================================================
// Baselines, Graph Layout, Templates, Exports & AI
// =============================================================================

export interface ScheduleBaseline {
  id: string;
  project_id: string;
  name: string;
  description: string | null;
  schedule_version: string;
  project_duration_minutes: number;
  projected_finish: string | null;
  task_count: number;
  critical_task_count: number;
  created_at: string;
  snapshot: CPMProjectResult;
}

export interface CreateBaselineInput {
  project_id: string;
  name: string;
  description?: string | null;
}

export interface BaselineComparisonTaskDiff {
  task_id: string;
  activity_code: string;
  title: string;
  baseline_title: string | null;
  change_kind: "unchanged" | "modified" | "added" | "removed" | string;
  baseline_duration_minutes: number | null;
  current_duration_minutes: number | null;
  baseline_start: string | null;
  current_start: string | null;
  baseline_finish: string | null;
  current_finish: string | null;
  finish_variance_minutes: number | null;
  was_critical: boolean;
  is_critical_now: boolean;
  baseline_dependencies: string[];
  current_dependencies: string[];
}

export interface BaselineComparisonResult {
  baseline_id: string;
  baseline_name: string;
  baseline_created_at: string;
  baseline_start_date: string | null;
  current_start_date: string | null;
  baseline_finish: string | null;
  current_finish: string | null;
  baseline_duration_minutes: number;
  current_duration_minutes: number;
  schedule_variance_minutes: number;
  baseline_critical_codes: string[];
  current_critical_codes: string[];
  added_task_count: number;
  removed_task_count: number;
  changed_dependency_count: number;
  changed_duration_count: number;
  delayed_milestone_count: number;
  task_diffs: BaselineComparisonTaskDiff[];
}

export interface GraphNodePosition {
  project_id: string;
  task_id: string;
  position_x: number;
  position_y: number;
  node_width: number | null;
  node_height: number | null;
  is_collapsed: boolean;
  updated_at: string;
}

export interface GraphNodePositionInput {
  task_id: string;
  position_x: number;
  position_y: number;
  node_width?: number | null;
  node_height?: number | null;
  is_collapsed?: boolean;
}

export interface SaveGraphLayoutInput {
  project_id: string;
  nodes: GraphNodePositionInput[];
}

export interface ScheduleNotificationItem {
  id: string;
  project_id: string;
  schedule_version: string;
  dedup_key: string;
  severity: WarningSeverity;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

export interface ScheduleSnapshotRecord {
  id: string;
  project_id: string;
  version: string;
  change_reason: string;
  input_hash: string;
  created_at: string;
}

export interface TemplateActivitySpec {
  code: string;
  title: string;
  description: string;
  phase: string;
  priority: string;
  estimated_duration_minutes: number;
  duration_unit: DurationUnit;
  predecessors: string[];
  dependency_type: DependencyType;
  lag_minutes: number;
  is_milestone: boolean;
}

export interface ResearchTemplateDefinition {
  id: string;
  name: string;
  category: string;
  description: string;
  estimated_total_days: number;
  disclaimer: string;
  activities: TemplateActivitySpec[];
}

export interface ApplyTemplateInput {
  project_id: string;
  template_id: string;
  idempotency_token: string;
  activities: TemplateActivitySpec[];
}

export type ScheduleExportFormat =
  | "pdf_report"
  | "gantt_pdf"
  | "csv"
  | "xlsx"
  | "json"
  | "html_report"
  | "baseline_report"
  | "pert_report"
  | "summary_markdown"
  | "latex_report";

export interface ScheduleExportRequest {
  project_id: string;
  format: ScheduleExportFormat;
  destination_path: string;
  baseline_id?: string | null;
  include_pert?: boolean;
  researcher_name?: string | null;
  diagram_png_base64?: string | null;
}

export interface ScheduleExportResult {
  success: boolean;
  format: ScheduleExportFormat;
  output_path: string;
  file_size_bytes: number;
  message: string;
}

export interface CpmAiScheduleRequest {
  project_id: string;
  user_prompt: string;
  target_days?: number | null;
  include_linked_paper_titles?: boolean;
}

export interface CpmAiProposedActivity {
  code: string;
  title: string;
  description: string;
  phase: string;
  priority: string;
  duration_value: number;
  duration_unit: DurationUnit;
  predecessors: string[];
  dependency_type: DependencyType;
  lag_minutes: number;
  is_milestone: boolean;
  milestone_title?: string | null;
}

export interface CpmAiScheduleProposal {
  project_title: string;
  phases: string[];
  activities: CpmAiProposedActivity[];
  proposed_milestones: string[];
  assumptions: string[];
  missing_information: string[];
  parallel_opportunities: string[];
  risks: string[];
  used_ai: boolean;
  provider_label: string;
  preview_schedule: CPMProjectResult | null;
}

export interface CpmAiOptimizationSuggestion {
  title: string;
  target_task_id: string | null;
  target_activity_code: string | null;
  explanation: string;
  verified_time_saved_minutes: number;
  new_project_duration_minutes: number;
  simulator_verified: boolean;
}

export interface CpmAiInsightsResult {
  project_id: string;
  used_ai: boolean;
  provider_label: string;
  summary: string;
  bottleneck_analysis: string[];
  weekly_plan: string[];
  verified_optimizations: CpmAiOptimizationSuggestion[];
  deterministic_fallback_note: string | null;
}

// =============================================================================
// Typed Tauri IPC Wrappers (Note: top-level Tauri args use camelCase!)
// =============================================================================

export async function getProjectSchedule(projectId: string): Promise<CPMProjectResult> {
  return invokeCpm<CPMProjectResult>("get_project_schedule", { projectId });
}

export async function calculateProjectCpm(
  projectId: string,
  saveSnapshot = true
): Promise<CPMProjectResult> {
  return invokeCpm<CPMProjectResult>("calculate_project_cpm", { projectId, saveSnapshot });
}

export async function validateProjectSchedule(
  projectId: string
): Promise<ScheduleValidationReport> {
  return invokeCpm<ScheduleValidationReport>("validate_project_schedule", { projectId });
}

export async function getProjectScheduleSummary(projectId: string): Promise<ScheduleSummary> {
  return invokeCpm<ScheduleSummary>("get_project_schedule_summary", { projectId });
}

export async function getCriticalPaths(projectId: string): Promise<CPMCriticalPath[]> {
  return invokeCpm<CPMCriticalPath[]>("get_critical_paths", { projectId });
}

export async function getScheduleWarnings(projectId: string): Promise<ScheduleWarning[]> {
  return invokeCpm<ScheduleWarning[]>("get_schedule_warnings", { projectId });
}

export async function getScheduleSettings(projectId: string): Promise<ProjectScheduleSettings> {
  return invokeCpm<ProjectScheduleSettings>("get_schedule_settings", { projectId });
}

export async function updateScheduleSettings(
  input: UpdateScheduleSettingsInput
): Promise<ProjectScheduleSettings> {
  return invokeCpm<ProjectScheduleSettings>("update_schedule_settings", { input });
}

export async function listProjectHolidays(projectId: string): Promise<HolidayEntry[]> {
  return invokeCpm<HolidayEntry[]>("list_project_holidays", { projectId });
}

export async function addProjectHoliday(input: CreateHolidayInput): Promise<HolidayEntry> {
  return invokeCpm<HolidayEntry>("add_project_holiday", { input });
}

export async function deleteProjectHoliday(projectId: string, holidayId: string): Promise<void> {
  return invokeCpm<void>("delete_project_holiday", { projectId, holidayId });
}

export async function createScheduledTask(
  input: CreateScheduledTaskInput
): Promise<TaskScheduleDetails> {
  return invokeCpm<TaskScheduleDetails>("create_scheduled_task", { input });
}

export async function updateTaskSchedule(
  input: UpdateTaskScheduleInput
): Promise<TaskScheduleDetails> {
  return invokeCpm<TaskScheduleDetails>("update_task_schedule", { input });
}

export async function batchConvertEstimatedHours(
  projectId: string,
  items: BatchDurationConversionItem[]
): Promise<number> {
  return invokeCpm<number>("batch_convert_estimated_hours", { projectId, items });
}

export async function addTaskDependencyDetailed(input: AddDependencyInput): Promise<string> {
  return invokeCpm<string>("add_task_dependency_detailed", { input });
}

export async function updateDependencyRelationship(
  input: UpdateDependencyInput
): Promise<TaskDependencyDetailed> {
  return invokeCpm<TaskDependencyDetailed>("update_dependency_relationship", { input });
}

export async function removeDependencyById(dependencyId: string): Promise<void> {
  return invokeCpm<void>("remove_dependency_by_id", { dependencyId });
}

export async function simulateTaskDelay(
  projectId: string,
  taskId: string,
  delayMinutes: number,
  baseScheduleVersion?: string | null
): Promise<SimulationDiffResult> {
  return invokeCpm<SimulationDiffResult>("simulate_task_delay", {
    projectId,
    taskId,
    delayMinutes,
    baseScheduleVersion: baseScheduleVersion ?? null,
  });
}

export async function simulateScheduleChanges(
  request: SimulationRequest
): Promise<SimulationDiffResult> {
  return invokeCpm<SimulationDiffResult>("simulate_schedule_changes", { request });
}

export async function applyScheduleSimulation(
  request: SimulationRequest
): Promise<CPMProjectResult> {
  return invokeCpm<CPMProjectResult>("apply_schedule_simulation", { request });
}

export async function saveSimulationScenario(
  input: SaveScenarioInput
): Promise<SavedSimulationScenario> {
  return invokeCpm<SavedSimulationScenario>("save_simulation_scenario", { input });
}

export async function listSimulationScenarios(
  projectId: string
): Promise<SavedSimulationScenario[]> {
  return invokeCpm<SavedSimulationScenario[]>("list_simulation_scenarios", { projectId });
}

export async function deleteSimulationScenario(scenarioId: string): Promise<void> {
  return invokeCpm<void>("delete_simulation_scenario", { scenarioId });
}

export async function calculateProjectPert(
  projectId: string,
  selectedPathId?: string | null
): Promise<PertProjectResult> {
  return invokeCpm<PertProjectResult>("calculate_project_pert", {
    projectId,
    selectedPathId: selectedPathId ?? null,
  });
}

export async function runMonteCarloSimulation(
  request: MonteCarloRequest
): Promise<MonteCarloResult> {
  return invokeCpm<MonteCarloResult>("run_monte_carlo_simulation", { request });
}

export async function cancelMonteCarloSimulation(runId: string): Promise<boolean> {
  return invokeCpm<boolean>("cancel_monte_carlo_simulation", { runId });
}

export async function saveScheduleBaseline(input: CreateBaselineInput): Promise<ScheduleBaseline> {
  return invokeCpm<ScheduleBaseline>("save_schedule_baseline", { input });
}

export async function listScheduleBaselines(projectId: string): Promise<ScheduleBaseline[]> {
  return invokeCpm<ScheduleBaseline[]>("list_schedule_baselines", { projectId });
}

export async function compareScheduleBaseline(
  projectId: string,
  baselineId: string
): Promise<BaselineComparisonResult> {
  return invokeCpm<BaselineComparisonResult>("compare_schedule_baseline", {
    projectId,
    baselineId,
  });
}

export async function deleteScheduleBaseline(baselineId: string): Promise<void> {
  return invokeCpm<void>("delete_schedule_baseline", { baselineId });
}

export async function saveGraphLayout(input: SaveGraphLayoutInput): Promise<void> {
  return invokeCpm<void>("save_graph_layout", { input });
}

export async function getGraphLayout(projectId: string): Promise<GraphNodePosition[]> {
  return invokeCpm<GraphNodePosition[]>("get_graph_layout", { projectId });
}

export async function resetGraphLayout(projectId: string): Promise<void> {
  return invokeCpm<void>("reset_graph_layout", { projectId });
}

export async function listScheduleSnapshots(
  projectId: string,
  limit = 20
): Promise<ScheduleSnapshotRecord[]> {
  return invokeCpm<ScheduleSnapshotRecord[]>("list_schedule_snapshots", { projectId, limit });
}

export async function listScheduleNotifications(
  projectId: string
): Promise<ScheduleNotificationItem[]> {
  return invokeCpm<ScheduleNotificationItem[]>("list_schedule_notifications", { projectId });
}

export async function markScheduleNotificationRead(notificationId: string): Promise<void> {
  return invokeCpm<void>("mark_schedule_notification_read", { notificationId });
}

export async function listCpmResearchTemplates(): Promise<ResearchTemplateDefinition[]> {
  return invokeCpm<ResearchTemplateDefinition[]>("list_cpm_research_templates");
}

export async function applyCpmResearchTemplate(
  input: ApplyTemplateInput
): Promise<TaskScheduleDetails[]> {
  return invokeCpm<TaskScheduleDetails[]>("apply_cpm_research_template", { input });
}

export async function exportScheduleReport(
  request: ScheduleExportRequest
): Promise<ScheduleExportResult> {
  return invokeCpm<ScheduleExportResult>("export_schedule_report", { request });
}

export async function importScheduleJson(
  projectId: string,
  rawJson: string
): Promise<CPMProjectResult> {
  return invokeCpm<CPMProjectResult>("import_schedule_json", { projectId, rawJson });
}

export async function aiGenerateCpmSchedule(
  request: CpmAiScheduleRequest
): Promise<CpmAiScheduleProposal> {
  return invokeCpm<CpmAiScheduleProposal>("ai_generate_cpm_schedule", { request });
}

export async function aiExplainCpmInsights(projectId: string): Promise<CpmAiInsightsResult> {
  return invokeCpm<CpmAiInsightsResult>("ai_explain_cpm_insights", { projectId });
}
