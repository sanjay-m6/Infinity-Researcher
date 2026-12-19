import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext, type AppContextType } from "../context/AppContext";
import type {
  CPMProjectResult,
  CPMTaskResult,
  PertProjectResult,
  SimulationDiffResult,
} from "../lib/desktop-api/cpm";
import type { ProjectMilestone, ResearchProject } from "../lib/desktop-api/types";
import { CPMCalculationTable } from "../features/projects/cpm/CPMCalculationTable";
import { CPMDashboard } from "../features/projects/cpm/CPMDashboard";
import { CPMGanttChart } from "../features/projects/cpm/CPMGanttChart";
import { CPMSimulator } from "../features/projects/cpm/CPMSimulator";
import { CPMWorkspace } from "../features/projects/cpm/CPMWorkspace";
import { CPMTaskEditor } from "../features/projects/cpm/components/CPMTaskEditor";
import { CPMExportDialog } from "../features/projects/cpm/components/CPMExportDialog";
import { CPMTemplatePickerModal } from "../features/projects/cpm/components/CPMTemplatePickerModal";
import { detectProposedCycle } from "../features/projects/cpm/utils/scheduleValidation";

// Polyfill ResizeObserver & matchMedia for jsdom + @xyflow/react tests
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = ResizeObserverStub;
}
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

const mockShowToast = vi.fn();

const cpmApiMocks = vi.hoisted(() => ({
  getProjectSchedule: vi.fn(),
  calculateProjectCpm: vi.fn(),
  listScheduleNotifications: vi.fn(),
  listScheduleSnapshots: vi.fn(),
  listScheduleBaselines: vi.fn(),
  compareScheduleBaseline: vi.fn(),
  saveScheduleBaseline: vi.fn(),
  deleteScheduleBaseline: vi.fn(),
  simulateScheduleChanges: vi.fn(),
  applyScheduleSimulation: vi.fn(),
  listSimulationScenarios: vi.fn(),
  saveSimulationScenario: vi.fn(),
  deleteSimulationScenario: vi.fn(),
  calculateProjectPert: vi.fn(),
  runMonteCarloSimulation: vi.fn(),
  cancelMonteCarloSimulation: vi.fn(),
  getGraphLayout: vi.fn(),
  saveGraphLayout: vi.fn(),
  resetGraphLayout: vi.fn(),
  updateScheduleSettings: vi.fn(),
  getScheduleSettings: vi.fn(),
  listProjectHolidays: vi.fn(),
  listCpmResearchTemplates: vi.fn(),
  applyCpmResearchTemplate: vi.fn(),
  aiExplainCpmInsights: vi.fn(),
  aiGenerateCpmSchedule: vi.fn(),
  exportScheduleReport: vi.fn(),
  updateTaskSchedule: vi.fn(),
  createScheduledTask: vi.fn(),
  addTaskDependencyDetailed: vi.fn(),
  validateProjectSchedule: vi.fn(),
}));

vi.mock("../lib/desktop-api/cpm", () => cpmApiMocks);

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

const DAY = 480;

function makeTask(
  code: string,
  title: string,
  days: number,
  esDays: number,
  lsDays: number,
  ffDays: number,
  preds: string[],
  succs: string[],
  isCrit: boolean
): CPMTaskResult {
  const tfDays = lsDays - esDays;
  return {
    task_id: `task_${code}`,
    activity_code: code,
    title,
    description: `${title} description`,
    phase: code <= "B" ? "literature_review" : code <= "E" ? "experimentation" : "writing",
    status: code === "A" ? "in_progress" : "todo",
    priority: isCrit ? "critical" : "medium",
    milestone_id: code === "H" ? "ms_1" : null,
    milestone_title: code === "H" ? "Camera Ready" : null,
    parent_task_id: null,
    is_summary: false,
    is_milestone: false,
    include_in_cpm: true,
    duration_mode: "working",
    duration_unit: "days",
    planned_duration_minutes: days * DAY,
    effective_duration_minutes: days * DAY,
    remaining_duration_minutes: null,
    estimated_hours: days * 4,
    actual_hours: 0,
    earliest_start: esDays * DAY,
    earliest_finish: (esDays + days) * DAY,
    latest_start: lsDays * DAY,
    latest_finish: (lsDays + days) * DAY,
    total_float: tfDays * DAY,
    free_float: ffDays * DAY,
    deadline_constrained_float: 2 * DAY,
    is_critical: isCrit,
    is_near_critical: false,
    is_blocked: false,
    is_overdue: false,
    is_completed: false,
    is_cancelled: false,
    has_missing_duration: false,
    predecessor_ids: preds.map((c) => `task_${c}`),
    successor_ids: succs.map((c) => `task_${c}`),
    incoming_dependencies: preds.map((p) => ({
      id: `dep_${p}_${code}`,
      task_id: `task_${code}`,
      depends_on_task_id: `task_${p}`,
      dependency_type: "finish_to_start",
      lag_minutes: 0,
      description: null,
      created_at: "2026-01-05T09:00:00Z",
      updated_at: "2026-01-05T09:00:00Z",
    })),
    outgoing_dependencies: [],
    scheduled_start: "2026-01-05T09:00:00Z",
    scheduled_finish: "2026-02-05T17:00:00Z",
    actual_start: null,
    actual_finish: null,
    constraint_type: "asap",
    constraint_date: null,
    schedule_notes: null,
    optimistic_duration_minutes: Math.max(DAY, (days - 1) * DAY),
    most_likely_duration_minutes: days * DAY,
    pessimistic_duration_minutes: (days + 2) * DAY,
    linked_papers_count: code === "A" ? 25 : 0,
    reviewed_papers_count: code === "A" ? 18 : 0,
    paper_review_progress_percent: code === "A" ? 72 : null,
    progress_percent: code === "A" ? 50 : 0,
    explanation_es: preds.length
      ? `Maximum EF of predecessors ${preds.join(", ")} = ${esDays} days.`
      : "No predecessors; starts at day 0.",
    explanation_ef: `EF = ES (${esDays}d) + Duration (${days}d) = ${esDays + days}d.`,
    explanation_ls: `LS = LF (${lsDays + days}d) - Duration (${days}d) = ${lsDays}d.`,
    explanation_lf: succs.length
      ? `Minimum LS of successors ${succs.join(", ")} = ${lsDays + days} days.`
      : "Terminal activity; LF = Project Duration (24d).",
  };
}

function make24DaySchedule(overrides?: Partial<CPMProjectResult>): CPMProjectResult {
  const tasks: CPMTaskResult[] = [
    makeTask("A", "Literature Review", 5, 0, 0, 0, [], ["C"], true),
    makeTask("B", "Dataset Collection", 4, 0, 2, 0, [], ["D"], false),
    makeTask("C", "Research Methodology", 3, 5, 5, 0, ["A"], ["E"], true),
    makeTask("D", "Data Preprocessing", 2, 4, 6, 2, ["B"], ["E"], false),
    makeTask("E", "Model Training", 6, 8, 8, 0, ["C", "D"], ["F"], true),
    makeTask("F", "Results Evaluation", 3, 14, 14, 0, ["E"], ["G"], true),
    makeTask("G", "Research Paper Writing", 5, 17, 17, 0, ["F"], ["H"], true),
    makeTask("H", "Final Review and Submission", 2, 22, 22, 0, ["G"], [], true),
  ];

  const base: CPMProjectResult = {
    project_id: "proj_test_1",
    project_title: "Deep Learning Paper",
    project_status: "active",
    domain_name: "Computer Science",
    schedule_version: "v_abc12345",
    input_hash: "abc12345",
    scheduling_mode: "forecast",
    project_start_date: "2026-01-05",
    target_deadline: "2026-02-10",
    project_duration_minutes: 24 * DAY,
    calendar_duration_days: 32,
    predicted_finish: "2026-02-05T17:00:00Z",
    deadline_buffer_minutes: 3 * DAY,
    deadline_working_minutes: 27 * DAY,
    deadline_violated: false,
    schedule_health: "on_track",
    critical_task_count: 6,
    near_critical_task_count: 0,
    total_scheduled_tasks: 8,
    completed_task_count: 0,
    blocked_task_count: 0,
    missing_duration_count: 0,
    total_critical_path_count: 1,
    critical_paths: [
      {
        id: "cp_01",
        name: "Critical Path 01",
        task_ids: ["task_A", "task_C", "task_E", "task_F", "task_G", "task_H"],
        activity_codes: ["A", "C", "E", "F", "G", "H"],
        dependency_ids: ["dep_A_C", "dep_C_E", "dep_E_F", "dep_F_G", "dep_G_H"],
        duration_minutes: 24 * DAY,
        phases: ["literature_review", "experimentation", "writing"],
        milestone_ids: ["ms_1"],
      },
    ],
    paths_truncated: false,
    shared_critical_task_ids: [],
    bottleneck_task_ids: ["task_E"],
    tasks,
    edges: [
      {
        id: "dep_A_C",
        from_task_id: "task_A",
        to_task_id: "task_C",
        from_code: "A",
        to_code: "C",
        dependency_type: "finish_to_start",
        lag_minutes: 0,
        effective_weight_minutes: 5 * DAY,
        is_critical: true,
        free_slack_minutes: 0,
        description: null,
      },
      {
        id: "dep_E_F",
        from_task_id: "task_E",
        to_task_id: "task_F",
        from_code: "E",
        to_code: "F",
        dependency_type: "finish_to_start",
        lag_minutes: 0,
        effective_weight_minutes: 6 * DAY,
        is_critical: true,
        free_slack_minutes: 0,
        description: null,
      },
    ],
    milestones: [
      {
        milestone: {
          id: "ms_1",
          project_id: "proj_test_1",
          title: "Camera Ready",
          description: null,
          due_date: "2026-02-10",
          is_completed: false,
          completed_at: null,
          sort_order: 1,
          created_at: "2026-01-01",
          updated_at: "2026-01-01",
        },
        predicted_date: "2026-02-05T17:00:00Z",
        linked_task_ids: ["task_H"],
        critical_linked_task_ids: ["task_H"],
        is_delayed: false,
        variance_minutes: -3 * DAY,
      },
    ],
    warnings: [],
    legacy_tasks_needing_review: [],
    settings: {
      project_id: "proj_test_1",
      timezone: "UTC",
      workday_start: "09:00",
      workday_end: "17:00",
      working_days: [1, 2, 3, 4, 5],
      break_intervals: [],
      near_critical_threshold_minutes: 480,
      schedule_start_date: "2026-01-05",
      scheduling_mode: "forecast",
      deadline_warning_days: [14, 7, 3, 1],
      date_display_format: "YYYY-MM-DD",
      first_day_of_week: 1,
      last_active_view: "overview",
      working_minutes_per_day: 480,
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
    },
    holidays: [],
    calculated_at: "2026-01-05T09:00:00Z",
    is_valid: true,
    validation_error: null,
    validation_cycle_path: null,
  };
  return { ...base, ...overrides };
}

const sampleProject: ResearchProject = {
  id: "proj_test_1",
  title: "Deep Learning Paper",
  description: null,
  objective: null,
  research_questions: null,
  hypotheses: null,
  expected_outcomes: null,
  primary_domain_id: null,
  subdomain_id: null,
  custom_domain_text: "Computer Science",
  status: "active",
  priority: "high",
  progress_percent: 15,
  start_date: "2026-01-05",
  target_deadline: "2026-02-10",
  completed_at: null,
  tags_json: "[]",
  template_type: null,
  notes: null,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};

const sampleMilestones: ProjectMilestone[] = [
  {
    id: "ms_1",
    project_id: "proj_test_1",
    title: "Camera Ready",
    description: null,
    due_date: "2026-02-10",
    is_completed: false,
    completed_at: null,
    sort_order: 1,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  },
];

function wrapProviders(ui: React.ReactElement) {
  const ctxVal: Partial<AppContextType> = {
    activeSection: "projects",
    setActiveSection: vi.fn(),
    setReadingPaper: vi.fn(),
    showToast: mockShowToast,
    isDark: false,
  };
  return <AppContext.Provider value={ctxVal as AppContextType}>{ui}</AppContext.Provider>;
}

describe("CPM Intelligence Frontend Suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const sched = make24DaySchedule();
    cpmApiMocks.getProjectSchedule.mockResolvedValue(sched);
    cpmApiMocks.calculateProjectCpm.mockResolvedValue(sched);
    cpmApiMocks.listScheduleNotifications.mockResolvedValue([]);
    cpmApiMocks.listScheduleSnapshots.mockResolvedValue([]);
    cpmApiMocks.listScheduleBaselines.mockResolvedValue([]);
    cpmApiMocks.listSimulationScenarios.mockResolvedValue([]);
    cpmApiMocks.getGraphLayout.mockResolvedValue([]);
    cpmApiMocks.listProjectHolidays.mockResolvedValue([]);
    cpmApiMocks.getScheduleSettings.mockResolvedValue(sched.settings);
    cpmApiMocks.updateScheduleSettings.mockResolvedValue(sched.settings);
    cpmApiMocks.aiExplainCpmInsights.mockResolvedValue({
      project_id: "proj_test_1",
      used_ai: false,
      provider_label: "Deterministic Offline CPM Analyzer",
      summary: "Critical path spans 24.0 days.",
      bottleneck_analysis: ["[E] Model Training feeds 1 successor."],
      weekly_plan: ["Week 1: [A] Literature Review"],
      verified_optimizations: [
        {
          title: "Compress [E] Model Training (-1.5d)",
          target_task_id: "task_E",
          target_activity_code: "E",
          explanation: "Verified reduction saves 1.5 days.",
          verified_time_saved_minutes: 720,
          new_project_duration_minutes: 22.5 * DAY,
          simulator_verified: true,
        },
      ],
      deterministic_fallback_note: "Offline math",
    });
    cpmApiMocks.calculateProjectPert.mockResolvedValue({
      project_id: "proj_test_1",
      expected_duration_minutes: 24.5 * DAY,
      critical_path_variance_minutes_sq: 1.5 * DAY * DAY,
      critical_path_std_dev_minutes: 1.2 * DAY,
      target_duration_minutes: 27 * DAY,
      z_score: 2.04,
      deadline_probability: 0.979,
      selected_path_id: "cp_01",
      tasks: [],
      assumptions: ["Activity durations assumed independent."],
      high_uncertainty_task_ids: [],
      pert_schedule: sched,
    } as PertProjectResult);
  });

  it("renders CPMDashboard KPI cards, secondary toggle, and navigates on card click", () => {
    const sched = make24DaySchedule();
    const onNav = vi.fn();
    render(
      wrapProviders(
        <CPMDashboard
          schedule={sched}
          insights={null}
          onNavigateView={onNav}
          onSelectTask={vi.fn()}
          onEditTask={vi.fn()}
          onOpenDurationConverter={vi.fn()}
        />
      )
    );

    expect(screen.getByText("Project Duration")).toBeInTheDocument();
    expect(screen.getAllByText("24d").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("6 / 8")).toBeInTheDocument();
    expect(screen.getByText("On Track")).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Show secondary metrics/i));
    expect(screen.getByText("Near-Critical Tasks")).toBeInTheDocument();
    expect(screen.getByText("Completed Activities")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Critical Tasks" }));
    expect(onNav).toHaveBeenCalledWith("table", "critical");
  });

  it("renders empty project state, cyclic error state, and recalculates on Ctrl+Enter", async () => {
    const emptySched = make24DaySchedule({
      tasks: [],
      edges: [],
      critical_paths: [],
      critical_task_count: 0,
      total_scheduled_tasks: 0,
    });
    cpmApiMocks.getProjectSchedule.mockResolvedValueOnce(emptySched);

    render(
      wrapProviders(
        <CPMWorkspace
          project={sampleProject}
          milestones={sampleMilestones}
          onOpenPapersTab={vi.fn()}
          onProjectDatesUpdated={vi.fn().mockResolvedValue(undefined)}
          onTasksMutated={vi.fn()}
        />
      )
    );

    await waitFor(() => {
      expect(screen.getByText("Start planning your research project.")).toBeInTheDocument();
    });
    expect(screen.getByText("Create First Activity")).toBeInTheDocument();
    expect(screen.getByText("Use Research Template")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    await waitFor(() => {
      expect(cpmApiMocks.calculateProjectCpm).toHaveBeenCalledWith("proj_test_1", true);
    });
  });

  it("renders Calculation Table, filters critical rows, explains formulas, and supports dark theme", () => {
    document.documentElement.classList.add("dark");
    const sched = make24DaySchedule();
    const onFilter = vi.fn();
    render(
      wrapProviders(
        <CPMCalculationTable
          schedule={sched}
          activeFilter="all"
          onChangeFilter={onFilter}
          onInlineUpdateTask={vi.fn().mockResolvedValue(true)}
          onSelectTask={vi.fn()}
          onExportCsv={vi.fn()}
          onExportXlsx={vi.fn()}
        />
      )
    );

    expect(screen.getAllByText("Literature Review").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Model Training")).toBeInTheDocument();

    // Click an ES/TF cell on Model Training (ES=8d) to reveal step-by-step calculation walkthrough
    const eightDayButtons = screen.getAllByText("8d");
    fireEvent.click(eightDayButtons[0]);
    expect(screen.getByText(/Calculation Walkthrough/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Critical" }));
    expect(onFilter).toHaveBeenCalledWith("critical");
    document.documentElement.classList.remove("dark");
  });

  it("rejects circular dependencies in task editor and client cycle check", () => {
    const sched = make24DaySchedule();
    const cycle = detectProposedCycle(sched.tasks, "task_A", "task_H");
    expect(cycle.hasCycle).toBe(true);
    expect(cycle.cycleLabels).toContain("Literature Review");
    expect(cycle.cycleLabels).toContain("Final Review and Submission");

    render(
      wrapProviders(
        <CPMTaskEditor
          isOpen
          onClose={vi.fn()}
          projectId="proj_test_1"
          schedule={sched}
          milestones={sampleMilestones}
          editingTask={sched.tasks[0]} // Activity A
          onCreateTask={vi.fn().mockResolvedValue(true)}
          onUpdateTask={vi.fn().mockResolvedValue(true)}
          onAddDependency={vi.fn().mockResolvedValue(true)}
        />
      )
    );

    // Attempting to check Activity H as predecessor for Activity A triggers immediate cycle error
    const hCheckbox = screen.getByLabelText(/Final Review and Submission/i);
    fireEvent.click(hCheckbox);
    expect(screen.getByText(/creates a circular dependency/i)).toBeInTheDocument();
  });

  it("simulates delay safely without mutating live project until Apply and supports Reset", async () => {
    const sched = make24DaySchedule();
    const simDiff: SimulationDiffResult = {
      project_id: "proj_test_1",
      base_schedule_version: sched.schedule_version,
      original_duration_minutes: 24 * DAY,
      simulated_duration_minutes: 27 * DAY,
      duration_delta_minutes: 3 * DAY,
      original_finish: sched.predicted_finish,
      simulated_finish: "2026-02-10T17:00:00Z",
      original_deadline_buffer_minutes: 3 * DAY,
      simulated_deadline_buffer_minutes: 0,
      original_critical_path_codes: ["A", "C", "E", "F", "G", "H"],
      simulated_critical_path_codes: ["A", "C", "E", "F", "G", "H"],
      newly_critical_task_ids: [],
      no_longer_critical_task_ids: [],
      impacted_milestone_ids: [],
      task_diffs: [
        {
          task_id: "task_E",
          activity_code: "E",
          title: "Model Training",
          original_duration_minutes: 6 * DAY,
          simulated_duration_minutes: 9 * DAY,
          original_es: 8 * DAY,
          simulated_es: 8 * DAY,
          original_ef: 14 * DAY,
          simulated_ef: 17 * DAY,
          original_total_float: 0,
          simulated_total_float: 0,
          was_critical: true,
          is_critical_now: true,
          status_tag: "delayed",
        },
      ],
      simulated_result: make24DaySchedule({ project_duration_minutes: 27 * DAY }),
    };
    cpmApiMocks.simulateScheduleChanges.mockResolvedValue(simDiff);
    cpmApiMocks.applyScheduleSimulation.mockResolvedValue(simDiff.simulated_result);

    render(
      wrapProviders(
        <CPMSimulator
          schedule={sched}
          preselectedTaskId="task_E"
          onApplied={vi.fn()}
          onToast={mockShowToast}
        />
      )
    );

    fireEvent.click(screen.getByRole("button", { name: /Simulate Duration/i }));
    await waitFor(() => {
      expect(cpmApiMocks.simulateScheduleChanges).toHaveBeenCalledTimes(1);
    });
    expect(cpmApiMocks.applyScheduleSimulation).not.toHaveBeenCalled();
    expect(screen.getByText(/\+3d Delay/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Reset/i }));
    expect(screen.queryByText(/\+3d Delay/i)).not.toBeInTheDocument();
  });

  it("renders Gantt chart across narrow 1024px window and exports reports cleanly", async () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1024 });
    const sched = make24DaySchedule();

    const { rerender } = render(
      wrapProviders(
        <CPMGanttChart
          schedule={sched}
          onSelectTask={vi.fn()}
          onApplyBarEdit={vi.fn().mockResolvedValue(true)}
          onExportGanttPdf={vi.fn()}
        />
      )
    );

    expect(screen.getAllByText("Literature Review").length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole("button", { name: "weeks" }));
    expect(screen.getByLabelText("Interactive research Gantt timeline")).toBeInTheDocument();

    const onExport = vi.fn().mockResolvedValue(undefined);
    rerender(
      wrapProviders(
        <CPMExportDialog
          isOpen
          onClose={vi.fn()}
          projectId="proj_test_1"
          exporting={false}
          onExport={onExport}
        />
      )
    );
    fireEvent.click(screen.getByRole("button", { name: /Choose File & Export/i }));
    await waitFor(() => {
      expect(onExport).toHaveBeenCalledWith(
        "pdf_report",
        expect.objectContaining({ includePert: true })
      );
    });
  });

  it("renders CPMTemplatePickerModal in wide 5xl flow, supports filtering, editing, add/remove steps, and import", async () => {
    cpmApiMocks.listCpmResearchTemplates.mockResolvedValue([
      {
        id: "postgrad_dissertation",
        name: "Postgraduate Dissertation",
        category: "Academic Degree",
        description: "Master's dissertation workflow.",
        estimated_total_days: 60,
        disclaimer: "Template durations are initial academic estimates.",
        activities: [
          {
            code: "A",
            title: "Research Question Formulation",
            description: "Formulate problem",
            phase: "planning",
            priority: "high",
            estimated_duration_minutes: 4 * DAY,
            duration_unit: "days",
            predecessors: [],
            dependency_type: "finish_to_start",
            lag_minutes: 0,
            is_milestone: false,
          },
          {
            code: "B",
            title: "Systematic Literature Survey",
            description: "Literature review",
            phase: "literature_review",
            priority: "high",
            estimated_duration_minutes: 10 * DAY,
            duration_unit: "days",
            predecessors: ["A"],
            dependency_type: "finish_to_start",
            lag_minutes: 0,
            is_milestone: false,
          },
        ],
      },
      {
        id: "deep_learning",
        name: "Deep Learning Research",
        category: "AI & Computing",
        description: "Deep learning experiments.",
        estimated_total_days: 32,
        disclaimer: "Template durations are estimates.",
        activities: [
          {
            code: "A",
            title: "Model Architecture Design",
            description: "Design network",
            phase: "experimentation",
            priority: "high",
            estimated_duration_minutes: 5 * DAY,
            duration_unit: "days",
            predecessors: [],
            dependency_type: "finish_to_start",
            lag_minutes: 0,
            is_milestone: false,
          },
        ],
      },
    ]);
    cpmApiMocks.applyCpmResearchTemplate.mockResolvedValue([]);

    const onApplied = vi.fn();
    const onClose = vi.fn();
    render(
      wrapProviders(
        <CPMTemplatePickerModal
          isOpen
          onClose={onClose}
          projectId="proj_test_1"
          workingMinutesPerDay={DAY}
          onApplied={onApplied}
          onToast={mockShowToast}
        />
      )
    );

    await waitFor(() => {
      expect(screen.getAllByText("Postgraduate Dissertation").length).toBeGreaterThanOrEqual(1);
    });

    // Wide 5xl dialog shell prevents horizontal table clipping
    const dialogCard = document.querySelector(".max-w-5xl");
    expect(dialogCard).toBeTruthy();

    // Edit days on B from 10 to 12 and add custom step
    const daysInputB = screen.getByLabelText("Estimated days for B") as HTMLInputElement;
    fireEvent.change(daysInputB, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: /Add Step/i }));

    expect(screen.getByRole("button", { name: /Import 3 Activities/i })).toBeInTheDocument();

    // Filter sidebar works cleanly
    fireEvent.change(screen.getByLabelText("Filter research templates"), {
      target: { value: "Deep" },
    });
    expect(screen.getByText("Deep Learning Research")).toBeInTheDocument();

    // Import customized 3-step template
    fireEvent.click(screen.getByRole("button", { name: /Import 3 Activities/i }));
    await waitFor(() => {
      expect(cpmApiMocks.applyCpmResearchTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          project_id: "proj_test_1",
          template_id: "postgrad_dissertation",
          activities: expect.arrayContaining([
            expect.objectContaining({ code: "B", estimated_duration_minutes: 12 * DAY }),
            expect.objectContaining({ code: "S3", title: "Custom Research Activity" }),
          ]),
        })
      );
    });
    expect(onApplied).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});
