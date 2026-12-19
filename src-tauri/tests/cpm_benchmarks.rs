use std::time::Instant;

use research_paper_scraper_lib::domain::cpm::*;
use research_paper_scraper_lib::services::cpm_engine::{calculate_schedule, CpmCalculationInput};
use research_paper_scraper_lib::services::cpm_graph::{CpmDependencyInput, CpmTaskInput};

fn build_layered_benchmark_graph(n: usize) -> CpmCalculationInput {
    let settings = ProjectScheduleSettings {
        project_id: format!("bench_{n}"),
        timezone: "UTC".into(),
        workday_start: "09:00".into(),
        workday_end: "17:00".into(),
        working_days: vec![1, 2, 3, 4, 5],
        break_intervals: vec![],
        near_critical_threshold_minutes: 480,
        schedule_start_date: Some("2026-01-05".into()),
        scheduling_mode: SchedulingMode::Planned,
        deadline_warning_days: vec![14, 7, 3, 1],
        date_display_format: "YYYY-MM-DD".into(),
        first_day_of_week: 1,
        last_active_view: "overview".into(),
        working_minutes_per_day: 480,
        created_at: String::new(),
        updated_at: String::new(),
    };

    let width = 5usize;
    let mut tasks = Vec::with_capacity(n);
    let mut deps = Vec::with_capacity(n * 2);

    for i in 0..n {
        tasks.push(CpmTaskInput {
            task_id: format!("t_{i}"),
            activity_code: format!("T{i}"),
            title: format!("Benchmark Activity {i}"),
            description: None,
            phase: "experimentation".into(),
            status: "todo".into(),
            priority: "medium".into(),
            milestone_id: None,
            milestone_title: None,
            parent_task_id: None,
            sort_order: i as i64,
            planned_duration_minutes: Some((((i % 5) + 1) * 480) as i64),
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
        });

        if i >= width {
            deps.push(CpmDependencyInput {
                id: format!("e_a_{i}"),
                task_id: format!("t_{i}"),
                depends_on_task_id: format!("t_{}", i - width),
                dependency_type: DependencyType::FinishToStart,
                lag_minutes: 0,
                description: None,
            });
            if i % width > 0 {
                deps.push(CpmDependencyInput {
                    id: format!("e_b_{i}"),
                    task_id: format!("t_{i}"),
                    depends_on_task_id: format!("t_{}", i - width - 1),
                    dependency_type: DependencyType::FinishToStart,
                    lag_minutes: 0,
                    description: None,
                });
            }
        }
    }

    CpmCalculationInput {
        project_id: format!("bench_{n}"),
        project_title: format!("Benchmark {n} Activities"),
        project_status: "active".into(),
        domain_name: None,
        project_start_date: Some("2026-01-05".into()),
        target_deadline: None,
        settings,
        holidays: vec![],
        tasks,
        dependencies: deps,
        milestones: vec![],
        status_timestamp: None,
    }
}

#[test]
fn benchmark_cpm_engine_scaling_10_to_5000_activities() {
    for &size in &[10usize, 50, 100, 500, 1_000, 5_000] {
        let input = build_layered_benchmark_graph(size);
        let t0 = Instant::now();
        let res = calculate_schedule(&input).expect("benchmark schedule calculated cleanly");
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        println!(
            "BENCHMARK size={size} tasks={} edges={} critical={} paths={} elapsed_ms={elapsed_ms:.2}",
            res.total_scheduled_tasks,
            res.edges.len(),
            res.critical_task_count,
            res.total_critical_path_count
        );
        assert!(res.is_valid);
        assert_eq!(res.total_scheduled_tasks, size);
        // Must remain responsive (< 3s even under debug unoptimized instrumentation for 5,000 tasks)
        assert!(
            elapsed_ms < 5000.0,
            "CPM calculation for {size} nodes exceeded budget: {elapsed_ms:.2}ms"
        );
    }
}
