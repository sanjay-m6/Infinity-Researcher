use std::fs;
use std::io::Read;

use lopdf::Document;
use research_paper_scraper_lib::database::Database;
use research_paper_scraper_lib::domain::cpm::*;
use research_paper_scraper_lib::domain::projects::*;
use research_paper_scraper_lib::repositories::{ProjectRepository, ScheduleRepository};
use research_paper_scraper_lib::services::cpm_ai_service::{
    parse_and_validate_ai_proposal, CpmAiService,
};
use research_paper_scraper_lib::services::cpm_engine::{calculate_schedule, CpmCalculationInput};
use research_paper_scraper_lib::services::cpm_export::CpmExportService;
use research_paper_scraper_lib::services::cpm_graph::{CpmDependencyInput, CpmTaskInput};
use research_paper_scraper_lib::services::cpm_simulator::simulate_schedule_changes;
use research_paper_scraper_lib::services::cpm_templates::list_research_templates;
use research_paper_scraper_lib::services::pert_engine::{calculate_pert, run_monte_carlo};
use research_paper_scraper_lib::services::schedule_analysis::compare_schedule_baseline;
use research_paper_scraper_lib::services::AiProviderService;
use tempfile::TempDir;
use tokio_util::sync::CancellationToken;

fn create_test_project(db: &Database, title: &str) -> ResearchProject {
    let conn = db.lock().unwrap();
    ProjectRepository::create_project(
        &conn,
        &CreateProjectInput {
            title: title.to_string(),
            description: Some("CPM Integration Test Project".into()),
            objective: None,
            research_questions: None,
            hypotheses: None,
            expected_outcomes: None,
            primary_domain_id: None,
            subdomain_id: None,
            custom_domain_text: Some("Computer Science".into()),
            priority: Some("high".into()),
            start_date: Some("2026-01-05".into()),
            target_deadline: Some("2026-02-09".into()),
            tags: None,
            template_type: None,
            notes: None,
        },
    )
    .expect("project created")
}

#[test]
fn test_migration_preserves_legacy_projects_tasks_and_null_durations() {
    let db = Database::open_in_memory().expect("in-memory db");
    let proj = create_test_project(&db, "Legacy Research Paper");

    let t1_id;
    let t2_id;
    {
        let conn = db.lock().unwrap();
        let t1 = ProjectRepository::create_task(
            &conn,
            &CreateTaskInput {
                project_id: Some(proj.id.clone()),
                title: "Legacy Literature Search".into(),
                estimated_hours: Some(12.0),
                ..Default::default()
            },
        )
        .unwrap();
        let t2 = ProjectRepository::create_task(
            &conn,
            &CreateTaskInput {
                project_id: Some(proj.id.clone()),
                title: "Legacy Experiment".into(),
                estimated_hours: None,
                dependency_task_ids: Some(vec![t1.id.clone()]),
                ..Default::default()
            },
        )
        .unwrap();
        t1_id = t1.id;
        t2_id = t2.id;
    }

    let input = {
        let conn = db.lock().unwrap();
        ScheduleRepository::load_calculation_input(&conn, &proj.id).unwrap()
    };
    assert_eq!(input.tasks.len(), 2);
    // Critical guarantee: legacy tasks preserve NULL planned_duration_minutes cleanly
    assert_eq!(input.tasks[0].planned_duration_minutes, None);
    assert_eq!(input.tasks[1].planned_duration_minutes, None);
    assert_eq!(input.dependencies.len(), 1);
    assert_eq!(
        input.dependencies[0].dependency_type,
        DependencyType::FinishToStart
    );
    assert_eq!(input.dependencies[0].lag_minutes, 0);

    let res = calculate_schedule(&input).unwrap();
    assert_eq!(res.missing_duration_count, 2);
    assert_eq!(res.legacy_tasks_needing_review.len(), 2);
    assert_eq!(res.schedule_health, ScheduleHealthStatus::IncompleteData);

    // Explicit batch conversion sets confirmed duration
    {
        let conn = db.lock().unwrap();
        let count = ScheduleRepository::batch_convert_estimated_hours(
            &conn,
            &proj.id,
            &[
                BatchDurationConversionItem {
                    task_id: t1_id,
                    planned_duration_minutes: 720,
                    duration_unit: DurationUnit::Hours,
                    duration_mode: Some(DurationMode::Working),
                },
                BatchDurationConversionItem {
                    task_id: t2_id,
                    planned_duration_minutes: 960,
                    duration_unit: DurationUnit::Days,
                    duration_mode: Some(DurationMode::Working),
                },
            ],
        )
        .unwrap();
        assert_eq!(count, 2);
    }

    let updated = {
        let conn = db.lock().unwrap();
        ScheduleRepository::load_calculation_input(&conn, &proj.id).unwrap()
    };
    let res2 = calculate_schedule(&updated).unwrap();
    assert_eq!(res2.missing_duration_count, 0);
    assert_eq!(res2.project_duration_minutes, 720 + 960);
}

#[test]
fn test_create_scheduled_task_rolls_back_on_invalid_dependency() {
    let db = Database::open_in_memory().unwrap();
    let proj = create_test_project(&db, "Atomic Transaction Rollback Test");

    {
        let conn = db.lock().unwrap();
        let err = ScheduleRepository::create_scheduled_task(
            &conn,
            &CreateScheduledTaskInput {
                task: CreateTaskInput {
                    project_id: Some(proj.id.clone()),
                    title: "Orphaned Risk Task".into(),
                    dependency_task_ids: Some(vec!["non_existent_task_id".into()]),
                    ..Default::default()
                },
                schedule: Some(UpdateTaskScheduleInput {
                    activity_code: Some("ROLL-1".into()),
                    planned_duration_minutes: Some(480),
                    ..Default::default()
                }),
                dependencies: None,
            },
        );
        assert!(err.is_err(), "Missing dependency must fail atomically");

        let tasks = ProjectRepository::list_tasks(&conn, Some(&proj.id), None, None, None).unwrap();
        assert!(
            tasks.is_empty(),
            "Failed dependency insertion must roll back task creation cleanly"
        );
    }
}

#[test]
fn test_mandatory_24_day_fixture_through_sqlite_and_simulations_and_baselines() {
    let db = Database::open_in_memory().unwrap();
    let proj = create_test_project(&db, "24-Day Research Pipeline");

    let templates = list_research_templates();
    assert!(
        templates.len() >= 14,
        "All 14 academic research templates must exist"
    );
    let pub_tpl = templates
        .iter()
        .find(|t| t.id == "research_paper_publication")
        .expect("Research Paper Publication template");

    {
        let conn = db.lock().unwrap();
        // Idempotent apply
        ScheduleRepository::apply_schedule_template(
            &conn,
            &ApplyTemplateInput {
                project_id: proj.id.clone(),
                template_id: pub_tpl.id.clone(),
                idempotency_token: "tok_abc_1".into(),
                activities: pub_tpl.activities.clone(),
            },
        )
        .unwrap();

        // Duplicate double-click must be rejected safely without creating duplicate tasks
        let dup = ScheduleRepository::apply_schedule_template(
            &conn,
            &ApplyTemplateInput {
                project_id: proj.id.clone(),
                template_id: pub_tpl.id.clone(),
                idempotency_token: "tok_abc_1".into(),
                activities: pub_tpl.activities.clone(),
            },
        );
        assert!(dup.is_err());
    }

    let input = {
        let conn = db.lock().unwrap();
        ScheduleRepository::load_calculation_input(&conn, &proj.id).unwrap()
    };
    let base_res = calculate_schedule(&input).unwrap();
    assert_eq!(base_res.project_duration_minutes, 24 * 480);
    assert_eq!(base_res.critical_task_count, 6);
    assert_eq!(base_res.total_scheduled_tasks, 8);
    assert_eq!(
        base_res.critical_paths[0].activity_codes,
        vec!["A", "C", "E", "F", "G", "H"]
    );

    // Save Baseline 1 before deleting a task later
    let baseline = {
        let conn = db.lock().unwrap();
        ScheduleRepository::save_baseline(
            &conn,
            &CreateBaselineInput {
                project_id: proj.id.clone(),
                name: "Initial Plan".into(),
                description: Some("24-day benchmark baseline".into()),
            },
            &base_res,
        )
        .unwrap()
    };

    // What-If Simulation: increase Activity B (4d -> 6d) creates TWO critical paths without touching DB
    let b_id = base_res
        .tasks
        .iter()
        .find(|t| t.activity_code == "B")
        .unwrap()
        .task_id
        .clone();
    let e_id = base_res
        .tasks
        .iter()
        .find(|t| t.activity_code == "E")
        .unwrap()
        .task_id
        .clone();
    let a_id = base_res
        .tasks
        .iter()
        .find(|t| t.activity_code == "A")
        .unwrap()
        .task_id
        .clone();
    let h_id = base_res
        .tasks
        .iter()
        .find(|t| t.activity_code == "H")
        .unwrap()
        .task_id
        .clone();

    let diff_b6 = simulate_schedule_changes(
        &input,
        &base_res,
        &SimulationRequest {
            project_id: proj.id.clone(),
            base_schedule_version: Some(base_res.schedule_version.clone()),
            changes: vec![SimulationChange::SetTaskDuration {
                task_id: b_id.clone(),
                duration_minutes: 6 * 480,
                duration_unit: Some(DurationUnit::Days),
            }],
        },
    )
    .unwrap();
    assert_eq!(diff_b6.simulated_duration_minutes, 24 * 480);
    assert_eq!(diff_b6.simulated_result.total_critical_path_count, 2);

    // Cycle injection via What-If simulator (H -> A) must reject cleanly
    let sim_cycle = simulate_schedule_changes(
        &input,
        &base_res,
        &SimulationRequest {
            project_id: proj.id.clone(),
            base_schedule_version: Some(base_res.schedule_version.clone()),
            changes: vec![SimulationChange::AddDependency {
                task_id: a_id.clone(),
                depends_on_task_id: h_id.clone(),
                dependency_type: DependencyType::FinishToStart,
                lag_minutes: 0,
            }],
        },
    );
    assert!(sim_cycle.is_err());

    // Live DB dependency cycle H -> A rejected preserving stored graph
    {
        let conn = db.lock().unwrap();
        let dep_err = ProjectRepository::add_dependency_detailed(
            &conn,
            &a_id,
            &h_id,
            "finish_to_start",
            0,
            None,
        );
        assert!(dep_err.is_err());
    }

    // Apply E = 9 days cleanly -> live schedule becomes 27 days, old baseline version rejected if stale
    {
        let conn = db.lock().unwrap();
        ScheduleRepository::apply_simulation_to_project(
            &conn,
            &SimulationRequest {
                project_id: proj.id.clone(),
                base_schedule_version: Some(base_res.schedule_version.clone()),
                changes: vec![SimulationChange::SetTaskDuration {
                    task_id: e_id,
                    duration_minutes: 9 * 480,
                    duration_unit: Some(DurationUnit::Days),
                }],
            },
            &base_res.schedule_version,
        )
        .unwrap();

        // Stale base_schedule_version attempt must fail cleanly
        let stale_attempt = ScheduleRepository::apply_simulation_to_project(
            &conn,
            &SimulationRequest {
                project_id: proj.id.clone(),
                base_schedule_version: Some(base_res.schedule_version.clone()),
                changes: vec![],
            },
            "v_newer_version",
        );
        assert!(stale_attempt.is_err());
    }

    // Verify Baseline Comparison detects +3 working days variance
    let after_input = {
        let conn = db.lock().unwrap();
        ScheduleRepository::load_calculation_input(&conn, &proj.id).unwrap()
    };
    let after_res = calculate_schedule(&after_input).unwrap();
    assert_eq!(after_res.project_duration_minutes, 27 * 480);

    let cmp = compare_schedule_baseline(&baseline, &after_res);
    assert_eq!(cmp.schedule_variance_minutes, 3 * 480);

    // Delete B from live DB and verify historical baseline remains completely readable
    {
        let conn = db.lock().unwrap();
        ProjectRepository::delete_task(&conn, &b_id).unwrap();
        let persisted_b = ScheduleRepository::get_baseline(&conn, &baseline.id).unwrap();
        assert_eq!(persisted_b.task_count, 8);
    }
}

#[test]
fn test_all_exports_and_validated_json_import_and_formula_safety() {
    let db = Database::open_in_memory().unwrap();
    let proj = create_test_project(&db, "=CMD|' /C calc'!A0 Injection & Unicode Title α→β");
    let dir = TempDir::new().unwrap();

    {
        let conn = db.lock().unwrap();
        ScheduleRepository::create_scheduled_task(
            &conn,
            &CreateScheduledTaskInput {
                task: CreateTaskInput {
                    project_id: Some(proj.id.clone()),
                    title: "=1+1 Malicious Activity".into(),
                    ..Default::default()
                },
                schedule: Some(UpdateTaskScheduleInput {
                    activity_code: Some("A1".into()),
                    planned_duration_minutes: Some(480),
                    optimistic_duration_minutes: Some(240),
                    most_likely_duration_minutes: Some(480),
                    pessimistic_duration_minutes: Some(960),
                    ..Default::default()
                }),
                dependencies: None,
            },
        )
        .unwrap();
    }

    let input = {
        let conn = db.lock().unwrap();
        ScheduleRepository::load_calculation_input(&conn, &proj.id).unwrap()
    };
    let res = calculate_schedule(&input).unwrap();
    let pert = calculate_pert(&input, None).unwrap();

    // 1. Academic A4 PDF Report
    let pdf_path = dir.path().join("report.pdf");
    let pdf_out = CpmExportService::export(
        &ScheduleExportRequest {
            project_id: proj.id.clone(),
            format: ScheduleExportFormat::PdfReport,
            destination_path: pdf_path.to_string_lossy().to_string(),
            baseline_id: None,
            include_pert: Some(true),
            researcher_name: Some("Dr. Test".into()),
            diagram_png_base64: None,
        },
        &res,
        None,
        Some(&pert),
    )
    .unwrap();
    assert!(pdf_out.success && pdf_out.file_size_bytes > 500);
    let loaded_pdf = Document::load(&pdf_path).expect("valid PDF generated");
    assert!(
        loaded_pdf.get_pages().len() >= 4,
        "PDF report must contain cover, tables, network, gantt, and summary pages"
    );

    // 2. Gantt PDF
    let gantt_path = dir.path().join("gantt.pdf");
    CpmExportService::export(
        &ScheduleExportRequest {
            project_id: proj.id.clone(),
            format: ScheduleExportFormat::GanttPdf,
            destination_path: gantt_path.to_string_lossy().to_string(),
            baseline_id: None,
            include_pert: None,
            researcher_name: None,
            diagram_png_base64: None,
        },
        &res,
        None,
        None,
    )
    .unwrap();
    assert!(Document::load(&gantt_path).unwrap().get_pages().len() >= 1);

    // 3. CSV formula injection check
    let csv_path = dir.path().join("schedule.csv");
    CpmExportService::export(
        &ScheduleExportRequest {
            project_id: proj.id.clone(),
            format: ScheduleExportFormat::Csv,
            destination_path: csv_path.to_string_lossy().to_string(),
            baseline_id: None,
            include_pert: None,
            researcher_name: None,
            diagram_png_base64: None,
        },
        &res,
        None,
        None,
    )
    .unwrap();
    let csv_str = fs::read_to_string(&csv_path).unwrap();
    assert!(csv_str.contains("'=1+1 Malicious Activity"));

    // 4. XLSX Archive check + formula neutralization
    let xlsx_path = dir.path().join("schedule.xlsx");
    CpmExportService::export(
        &ScheduleExportRequest {
            project_id: proj.id.clone(),
            format: ScheduleExportFormat::Xlsx,
            destination_path: xlsx_path.to_string_lossy().to_string(),
            baseline_id: None,
            include_pert: Some(true),
            researcher_name: None,
            diagram_png_base64: None,
        },
        &res,
        None,
        Some(&pert),
    )
    .unwrap();
    let mut zip = zip::ZipArchive::new(fs::File::open(&xlsx_path).unwrap()).unwrap();
    let mut sheet2 = String::new();
    zip.by_name("xl/worksheets/sheet2.xml")
        .unwrap()
        .read_to_string(&mut sheet2)
        .unwrap();
    assert!(sheet2.contains("&apos;=1+1 Malicious Activity"));
    assert!(!sheet2.contains("<t>=1+1"));

    // 5. JSON Export + Import validation (rejects cyclic payload cleanly)
    let json_path = dir.path().join("schedule.json");
    CpmExportService::export(
        &ScheduleExportRequest {
            project_id: proj.id.clone(),
            format: ScheduleExportFormat::Json,
            destination_path: json_path.to_string_lossy().to_string(),
            baseline_id: None,
            include_pert: None,
            researcher_name: None,
            diagram_png_base64: None,
        },
        &res,
        None,
        None,
    )
    .unwrap();
    let json_raw = fs::read_to_string(&json_path).unwrap();
    let parsed_doc = CpmExportService::validate_and_parse_import_json(&json_raw).unwrap();
    assert_eq!(parsed_doc.format_version, 1);

    // Reject path traversal cleanly
    let traversal = CpmExportService::export(
        &ScheduleExportRequest {
            project_id: proj.id.clone(),
            format: ScheduleExportFormat::Csv,
            destination_path: "../escape.csv".into(),
            baseline_id: None,
            include_pert: None,
            researcher_name: None,
            diagram_png_base64: None,
        },
        &res,
        None,
        None,
    );
    assert!(traversal.is_err());
}

#[tokio::test]
async fn test_ai_proposal_validation_rejects_cycles_and_runs_offline_fallback() {
    let db = Database::open_in_memory().unwrap();
    let proj = create_test_project(&db, "AI Deep Learning Project");
    let input = {
        let conn = db.lock().unwrap();
        ScheduleRepository::load_calculation_input(&conn, &proj.id).unwrap()
    };

    // Cyclic AI JSON rejected
    let cyclic_json = r#"{
        "activities": [
            {"code":"A","title":"Review","duration_value":3,"predecessors":["B"]},
            {"code":"B","title":"Train","duration_value":5,"predecessors":["A"]}
        ]
    }"#;
    assert!(parse_and_validate_ai_proposal(cyclic_json, &input).is_err());

    // Negative duration AI JSON rejected
    let neg_json = r#"{
        "activities": [
            {"code":"A","title":"Review","duration_value":-2,"predecessors":[]}
        ]
    }"#;
    assert!(parse_and_validate_ai_proposal(neg_json, &input).is_err());

    // Offline AI fallback generates deterministic validated schedule proposal
    let ai_service = AiProviderService::new();
    let proposal = CpmAiService::generate_cpm_schedule(
        &ai_service,
        &db,
        &input,
        &CpmAiScheduleRequest {
            project_id: proj.id.clone(),
            user_prompt:
                "Complete deep learning research paper within 45 days. Dataset already collected."
                    .into(),
            target_days: Some(45),
            include_linked_paper_titles: Some(false),
        },
        &[],
    )
    .await
    .unwrap();
    assert!(!proposal.activities.is_empty());
    assert!(proposal.preview_schedule.is_some());
}

#[test]
fn test_project_deletion_cascades_and_monte_carlo_cancellation() {
    let db = Database::open_in_memory().unwrap();
    let proj = create_test_project(&db, "Cascade & MC Test");

    {
        let conn = db.lock().unwrap();
        ScheduleRepository::get_or_init_settings(&conn, &proj.id).unwrap();
        ScheduleRepository::add_holiday(
            &conn,
            &CreateHolidayInput {
                project_id: proj.id.clone(),
                holiday_date: "2026-01-12".into(),
                title: "Founders Day".into(),
                description: None,
                category: Some("holiday".into()),
            },
        )
        .unwrap();
        ScheduleRepository::save_graph_layout(
            &conn,
            &SaveGraphLayoutInput {
                project_id: proj.id.clone(),
                nodes: vec![GraphNodePositionInput {
                    task_id: "t_x".into(),
                    position_x: 120.0,
                    position_y: 80.0,
                    node_width: None,
                    node_height: None,
                    is_collapsed: None,
                }],
            },
        )
        .unwrap();
    }

    let input = {
        let conn = db.lock().unwrap();
        ScheduleRepository::load_calculation_input(&conn, &proj.id).unwrap()
    };
    let cancel = CancellationToken::new();
    cancel.cancel();
    let cancelled_mc = run_monte_carlo(
        &input,
        &MonteCarloRequest {
            project_id: proj.id.clone(),
            run_id: Some("mc_cancel".into()),
            iterations: 500,
            seed: 7,
            distribution: MonteCarloDistribution::BetaPert,
            target_duration_minutes: None,
        },
        &cancel,
        |_| {},
    );
    assert!(cancelled_mc.is_err());

    {
        let conn = db.lock().unwrap();
        ProjectRepository::delete_project(&conn, &proj.id).unwrap();
        let hol_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM project_schedule_holidays WHERE project_id = ?1",
                rusqlite::params![proj.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(hol_count, 0);
        let lay_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM project_graph_layouts WHERE project_id = ?1",
                rusqlite::params![proj.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(lay_count, 0);
    }
}

#[test]
fn test_schedule_edge_cases_summary_blocked_cancelled_overflow_and_milestones() {
    let settings = ProjectScheduleSettings {
        project_id: "edge".into(),
        timezone: "UTC".into(),
        workday_start: "09:00".into(),
        workday_end: "17:00".into(),
        working_days: vec![1, 2, 3, 4, 5],
        break_intervals: vec![],
        near_critical_threshold_minutes: 480,
        schedule_start_date: Some("2026-01-05".into()),
        scheduling_mode: SchedulingMode::Planned,
        deadline_warning_days: vec![7],
        date_display_format: "YYYY-MM-DD".into(),
        first_day_of_week: 1,
        last_active_view: "overview".into(),
        working_minutes_per_day: 480,
        created_at: String::new(),
        updated_at: String::new(),
    };

    // Empty graph
    let empty_in = CpmCalculationInput {
        project_id: "edge".into(),
        project_title: "Empty".into(),
        project_status: "active".into(),
        domain_name: None,
        project_start_date: Some("2026-01-05".into()),
        target_deadline: None,
        settings: settings.clone(),
        holidays: vec![],
        tasks: vec![],
        dependencies: vec![],
        milestones: vec![],
        status_timestamp: None,
    };
    let empty_res = calculate_schedule(&empty_in).unwrap();
    assert!(empty_res.is_valid);
    assert_eq!(empty_res.project_duration_minutes, 0);

    // Zero-duration milestone + blocked + cancelled + parent summary rollup
    let task_base = CpmTaskInput {
        task_id: String::new(),
        activity_code: String::new(),
        title: String::new(),
        description: None,
        phase: "experimentation".into(),
        status: "todo".into(),
        priority: "medium".into(),
        milestone_id: None,
        milestone_title: None,
        parent_task_id: None,
        sort_order: 0,
        planned_duration_minutes: Some(480),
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
    };

    let parent = CpmTaskInput {
        task_id: "P".into(),
        activity_code: "P".into(),
        title: "Summary Parent".into(),
        planned_duration_minutes: Some(9999),
        ..task_base.clone()
    };
    let child1 = CpmTaskInput {
        task_id: "C1".into(),
        activity_code: "C1".into(),
        title: "Subtask 1".into(),
        parent_task_id: Some("P".into()),
        planned_duration_minutes: Some(960),
        status: "blocked".into(),
        ..task_base.clone()
    };
    let ms = CpmTaskInput {
        task_id: "M1".into(),
        activity_code: "M1".into(),
        title: "Review Gate".into(),
        is_milestone: true,
        planned_duration_minutes: Some(0),
        ..task_base.clone()
    };
    let cancelled = CpmTaskInput {
        task_id: "X1".into(),
        activity_code: "X1".into(),
        title: "Dropped Experiment".into(),
        status: "cancelled".into(),
        planned_duration_minutes: Some(4800),
        ..task_base.clone()
    };

    let mixed_in = CpmCalculationInput {
        tasks: vec![parent, child1, ms, cancelled],
        dependencies: vec![CpmDependencyInput {
            id: "d1".into(),
            task_id: "M1".into(),
            depends_on_task_id: "C1".into(),
            dependency_type: DependencyType::FinishToStart,
            lag_minutes: 0,
            description: None,
        }],
        ..empty_in.clone()
    };
    let mixed_res = calculate_schedule(&mixed_in).unwrap();
    // Summary parent (9999m) and Cancelled (4800m) must NOT inflate total duration (2d = 960m)!
    assert_eq!(mixed_res.project_duration_minutes, 960);
    // Both C1 (status="blocked") and its downstream successor M1 (waiting on C1) count as blocked.
    assert_eq!(mixed_res.blocked_task_count, 2);
    assert!(mixed_res
        .warnings
        .iter()
        .any(|w| w.code == "BLOCKED_UNKNOWN_RELEASE"));

    // Checked integer arithmetic overflow guard
    let overflow_task = CpmTaskInput {
        task_id: "OV".into(),
        activity_code: "OV".into(),
        title: "Huge Duration".into(),
        planned_duration_minutes: Some(i64::MAX / 2),
        ..task_base
    };
    let overflow_in = CpmCalculationInput {
        tasks: vec![
            overflow_task.clone(),
            CpmTaskInput {
                task_id: "OV2".into(),
                activity_code: "OV2".into(),
                ..overflow_task
            },
        ],
        dependencies: vec![CpmDependencyInput {
            id: "ovd".into(),
            task_id: "OV2".into(),
            depends_on_task_id: "OV".into(),
            dependency_type: DependencyType::FinishToStart,
            lag_minutes: i64::MAX / 2,
            description: None,
        }],
        ..empty_in
    };
    assert!(calculate_schedule(&overflow_in).is_err());
}
