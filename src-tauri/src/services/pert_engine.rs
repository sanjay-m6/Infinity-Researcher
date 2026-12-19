//! Three-point PERT estimation, normal CDF deadline probability, and reproducible
//! seeded Monte Carlo schedule risk simulation (Beta-PERT & Triangular distributions).

use std::collections::HashSet;
use std::time::Instant;

use rand::{rngs::StdRng, Rng, SeedableRng};
use tokio_util::sync::CancellationToken;

use crate::domain::cpm::*;
use crate::errors::AppError;
use crate::services::cpm_engine::{calculate_schedule, CpmCalculationInput};
use crate::services::cpm_graph::build_and_validate_graph;
use crate::services::schedule_calendar::ScheduleCalendar;

/// Computes classical three-point PERT expected durations, variances, and deadline probability.
pub fn calculate_pert(
    input: &CpmCalculationInput,
    selected_path_id: Option<&str>,
) -> Result<PertProjectResult, AppError> {
    let mut pert_input = input.clone();
    let mut pert_meta: Vec<(String, i64, i64, i64, f64, f64, f64, bool)> = Vec::new();

    for t in &mut pert_input.tasks {
        let has_explicit = t.optimistic_duration_minutes.is_some()
            && t.most_likely_duration_minutes.is_some()
            && t.pessimistic_duration_minutes.is_some();

        let (o, m, p) = if let (Some(o), Some(m), Some(p)) = (
            t.optimistic_duration_minutes,
            t.most_likely_duration_minutes,
            t.pessimistic_duration_minutes,
        ) {
            if o < 0 || o > m || m > p {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    format!(
                        "Invalid PERT estimates on '{}' ({}): must satisfy 0 <= Optimistic ({}) <= Most Likely ({}) <= Pessimistic ({}).",
                        t.title, t.activity_code, o, m, p
                    ),
                    false,
                ));
            }
            (o, m, p)
        } else {
            let det = t.planned_duration_minutes.unwrap_or(0).max(0);
            (det, det, det)
        };

        let te = (o as f64 + 4.0 * m as f64 + p as f64) / 6.0;
        let sd = (p - o) as f64 / 6.0;
        let var = sd * sd;

        if t.include_in_cpm && !t.is_milestone && t.status != "cancelled" {
            t.planned_duration_minutes = Some(te.round() as i64);
            if t.remaining_duration_minutes.is_some() {
                t.remaining_duration_minutes = Some(te.round() as i64);
            }
        }

        pert_meta.push((t.task_id.clone(), o, m, p, te, var, sd, has_explicit));
    }

    let pert_schedule = calculate_schedule(&pert_input)?;

    let chosen_path = if let Some(pid) = selected_path_id {
        pert_schedule
            .critical_paths
            .iter()
            .find(|p| p.id == pid)
            .or_else(|| pert_schedule.critical_paths.first())
    } else {
        pert_schedule.critical_paths.first()
    };

    let path_task_set: HashSet<&str> = chosen_path
        .map(|p| p.task_ids.iter().map(String::as_str).collect())
        .unwrap_or_default();

    let mut path_variance = 0.0f64;
    let mut expected_total = 0.0f64;
    let mut tasks_out = Vec::with_capacity(pert_schedule.tasks.len());
    let mut high_uncertainty = Vec::new();

    for task in &pert_schedule.tasks {
        if let Some((_, o, m, p, te, var, sd, has_explicit)) =
            pert_meta.iter().find(|r| r.0 == task.task_id)
        {
            let on_path = path_task_set.contains(task.task_id.as_str());
            if on_path {
                path_variance += *var;
                expected_total += *te;
            }
            if *te > 0.0 && (*sd / *te) >= 0.2 {
                high_uncertainty.push(task.task_id.clone());
            }
            tasks_out.push(PertTaskResult {
                task_id: task.task_id.clone(),
                activity_code: task.activity_code.clone(),
                title: task.title.clone(),
                optimistic_minutes: *o,
                most_likely_minutes: *m,
                pessimistic_minutes: *p,
                expected_minutes: *te,
                variance_minutes_sq: *var,
                std_dev_minutes: *sd,
                is_on_selected_critical_path: on_path,
                has_explicit_estimates: *has_explicit,
            });
        }
    }

    if chosen_path.is_none() {
        expected_total = pert_schedule.project_duration_minutes as f64;
    }
    let path_sd = path_variance.sqrt();

    let target_mins = pert_schedule.deadline_working_minutes.map(|w| w as f64);
    let (z_score, prob) = if let Some(target) = target_mins {
        if path_sd <= 1e-9 {
            let p_val = if target >= expected_total { 1.0 } else { 0.0 };
            (None, Some(p_val))
        } else {
            let z = (target - expected_total) / path_sd;
            (Some(z), Some(normal_cdf(z)))
        }
    } else {
        (None, None)
    };

    Ok(PertProjectResult {
        project_id: input.project_id.clone(),
        expected_duration_minutes: expected_total,
        critical_path_variance_minutes_sq: path_variance,
        critical_path_std_dev_minutes: path_sd,
        target_duration_minutes: target_mins,
        z_score,
        deadline_probability: prob,
        selected_path_id: chosen_path.map(|p| p.id.clone()),
        tasks: tasks_out,
        assumptions: vec![
            "Approximation uses the selected deterministic critical path under expected durations.".to_string(),
            "Activity durations are assumed statistically independent.".to_string(),
            "Parallel near-critical paths can become dominant under uncertainty (merge bias); run Monte Carlo simulation to evaluate path-switching risk.".to_string(),
            "Computed probability is a statistical model estimate, not a guarantee of completion.".to_string(),
        ],
        high_uncertainty_task_ids: high_uncertainty,
        pert_schedule,
    })
}

/// Runs a reproducible, seeded Monte Carlo simulation with full DAG recalculation per trial.
pub fn run_monte_carlo<F>(
    input: &CpmCalculationInput,
    request: &MonteCarloRequest,
    cancel: &CancellationToken,
    mut on_progress: F,
) -> Result<MonteCarloResult, AppError>
where
    F: FnMut(MonteCarloProgress),
{
    if request.iterations == 0 || request.iterations > 50_000 {
        return Err(AppError::coded(
            "INVALID_DURATION",
            "Monte Carlo iterations must be between 1 and 50,000.",
            false,
        ));
    }

    let start_instant = Instant::now();
    let calendar = ScheduleCalendar::from_settings(&input.settings, &input.holidays)?;
    let graph = match build_and_validate_graph(&input.tasks, &input.dependencies) {
        Ok(g) => g,
        Err(Err(e)) => return Err(e),
        Err(Ok(cycle)) => {
            return Err(AppError::coded("CIRCULAR_DEPENDENCY", cycle.message, false));
        }
    };

    let n = graph.nodes.len();
    let run_id = request
        .run_id
        .clone()
        .unwrap_or_else(|| format!("mc_{}", uuid::Uuid::new_v4()));

    // Validate O <= M <= P upfront
    let mut triplets: Vec<(f64, f64, f64)> = Vec::with_capacity(n);
    for node in &graph.nodes {
        if node.is_milestone {
            triplets.push((0.0, 0.0, 0.0));
            continue;
        }
        if let (Some(o), Some(m), Some(p)) = (
            node.optimistic_duration_minutes,
            node.most_likely_duration_minutes,
            node.pessimistic_duration_minutes,
        ) {
            if o < 0 || o > m || m > p {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    format!(
                        "Invalid PERT estimates on '{}' ({}): 0 <= O <= M <= P violated.",
                        node.title, node.activity_code
                    ),
                    false,
                ));
            }
            triplets.push((o as f64, m as f64, p as f64));
        } else {
            let det = node.planned_duration_minutes.unwrap_or(0).max(0) as f64;
            triplets.push((det, det, det));
        }
    }

    let mut rng = StdRng::seed_from_u64(request.seed);
    let mut samples_project_dur: Vec<i64> = Vec::with_capacity(request.iterations);
    let mut crit_counts = vec![0usize; n];
    let mut duration_sums = vec![0.0f64; n];

    let mut trial_durations = vec![0i64; n];
    let mut es = vec![0i64; n];
    let mut ef = vec![0i64; n];
    let mut ls = vec![0i64; n];

    for iter in 0..request.iterations {
        if cancel.is_cancelled() {
            on_progress(MonteCarloProgress {
                run_id: run_id.clone(),
                project_id: input.project_id.clone(),
                completed_iterations: iter,
                total_iterations: request.iterations,
                percentage: (iter as f64 / request.iterations as f64) * 100.0,
                status: "cancelled".to_string(),
            });
            return Err(AppError::Command(
                "Monte Carlo simulation cancelled.".to_string(),
            ));
        }

        // Sample activity durations
        for i in 0..n {
            let (o, m, p) = triplets[i];
            let sampled = match request.distribution {
                MonteCarloDistribution::BetaPert => sample_beta_pert(&mut rng, o, m, p),
                MonteCarloDistribution::Triangular => sample_triangular(&mut rng, o, m, p),
            };
            duration_sums[i] += sampled;
            trial_durations[i] = sampled.round().max(0.0) as i64;
        }

        // Forward pass
        for &u in &graph.topo_order {
            let mut best_es = 0i64;
            for &e_idx in &graph.incoming[u] {
                let dep = &graph.edges[e_idx];
                let p = graph.index_by_id[&dep.depends_on_task_id];
                let w = match dep.dependency_type {
                    DependencyType::FinishToStart => trial_durations[p] + dep.lag_minutes,
                    DependencyType::StartToStart => dep.lag_minutes,
                    DependencyType::FinishToFinish => {
                        trial_durations[p] + dep.lag_minutes - trial_durations[u]
                    }
                    DependencyType::StartToFinish => dep.lag_minutes - trial_durations[u],
                };
                best_es = best_es.max(es[p] + w);
            }
            es[u] = best_es;
            ef[u] = best_es + trial_durations[u];
        }

        let proj_dur = ef.iter().copied().max().unwrap_or(0).max(0);
        samples_project_dur.push(proj_dur);

        // Backward pass for criticality index
        for &u in graph.topo_order.iter().rev() {
            let mut best_ls = proj_dur - trial_durations[u];
            for &e_idx in &graph.outgoing[u] {
                let dep = &graph.edges[e_idx];
                let succ = graph.index_by_id[&dep.task_id];
                let w = match dep.dependency_type {
                    DependencyType::FinishToStart => trial_durations[u] + dep.lag_minutes,
                    DependencyType::StartToStart => dep.lag_minutes,
                    DependencyType::FinishToFinish => {
                        trial_durations[u] + dep.lag_minutes - trial_durations[succ]
                    }
                    DependencyType::StartToFinish => dep.lag_minutes - trial_durations[succ],
                };
                best_ls = best_ls.min(ls[succ] - w);
            }
            ls[u] = best_ls;
            if ls[u] - es[u] <= 0 {
                crit_counts[u] += 1;
            }
        }

        if iter % 50 == 0 || iter + 1 == request.iterations {
            on_progress(MonteCarloProgress {
                run_id: run_id.clone(),
                project_id: input.project_id.clone(),
                completed_iterations: iter + 1,
                total_iterations: request.iterations,
                percentage: ((iter + 1) as f64 / request.iterations as f64) * 100.0,
                status: if iter + 1 == request.iterations {
                    "completed".to_string()
                } else {
                    "running".to_string()
                },
            });
        }
    }

    samples_project_dur.sort_unstable();
    let count = samples_project_dur.len();
    let mean = samples_project_dur.iter().map(|&v| v as f64).sum::<f64>() / count as f64;
    let variance = samples_project_dur
        .iter()
        .map(|&v| {
            let d = v as f64 - mean;
            d * d
        })
        .sum::<f64>()
        / count as f64;
    let std_dev = variance.sqrt();

    let min_dur = *samples_project_dur.first().unwrap_or(&0);
    let max_dur = *samples_project_dur.last().unwrap_or(&0);
    let percentile = |q: f64| -> i64 {
        let idx = ((q * (count - 1) as f64).round() as usize).min(count - 1);
        samples_project_dur[idx]
    };

    let p50 = percentile(0.50);
    let p80 = percentile(0.80);
    let p90 = percentile(0.90);
    let p95 = percentile(0.95);

    // Resolve calendar percentile dates
    let anchor_str = input
        .settings
        .schedule_start_date
        .as_deref()
        .or(input.project_start_date.as_deref());
    let anchor_dt = if let Some(raw) = anchor_str.filter(|s| !s.trim().is_empty()) {
        let dt = calendar.parse_datetime(raw, false)?;
        calendar.snap_forward_to_work_start(dt)?
    } else {
        let today = chrono::Utc::now().with_timezone(&calendar.tz).date_naive();
        calendar.snap_forward_to_work_start(
            calendar.parse_datetime(&today.format("%Y-%m-%d").to_string(), false)?,
        )?
    };

    let to_date_str = |mins: i64| -> Option<String> {
        calendar
            .working_offset_to_finish_dt(anchor_dt, mins, mins)
            .ok()
            .map(|d| d.to_rfc3339())
    };

    let target_minutes = if let Some(explicit) = request.target_duration_minutes {
        Some(explicit)
    } else if let Some(ref dl_raw) = input.target_deadline {
        if !dl_raw.trim().is_empty() {
            calendar
                .parse_datetime(dl_raw, true)
                .ok()
                .and_then(|dl_dt| calendar.working_minutes_between(anchor_dt, dl_dt).ok())
        } else {
            None
        }
    } else {
        None
    };

    let prob_target = target_minutes.map(|target| {
        let hits = samples_project_dur.iter().filter(|&&d| d <= target).count();
        hits as f64 / count as f64
    });

    // Histogram (12 bins)
    let histogram = build_histogram(&samples_project_dur, min_dur, max_dur, 12);

    let mut task_criticality: Vec<MonteCarloTaskStats> = graph
        .nodes
        .iter()
        .enumerate()
        .map(|(i, node)| MonteCarloTaskStats {
            task_id: node.task_id.clone(),
            activity_code: node.activity_code.clone(),
            title: node.title.clone(),
            criticality_index: crit_counts[i] as f64 / count as f64,
            mean_duration_minutes: duration_sums[i] / count as f64,
        })
        .collect();
    task_criticality.sort_by(|a, b| {
        b.criticality_index
            .total_cmp(&a.criticality_index)
            .then_with(|| a.activity_code.cmp(&b.activity_code))
    });

    Ok(MonteCarloResult {
        run_id,
        project_id: input.project_id.clone(),
        iterations: count,
        seed: request.seed,
        distribution: request.distribution,
        mean_duration_minutes: mean,
        std_dev_minutes: std_dev,
        min_duration_minutes: min_dur,
        max_duration_minutes: max_dur,
        p50_minutes: p50,
        p80_minutes: p80,
        p90_minutes: p90,
        p95_minutes: p95,
        p50_date: to_date_str(p50),
        p80_date: to_date_str(p80),
        p90_date: to_date_str(p90),
        p95_date: to_date_str(p95),
        target_duration_minutes: target_minutes,
        probability_meeting_target: prob_target,
        histogram,
        task_criticality,
        duration_ms: start_instant.elapsed().as_millis() as u64,
    })
}

fn build_histogram(
    samples: &[i64],
    min_v: i64,
    max_v: i64,
    num_bins: usize,
) -> Vec<MonteCarloHistogramBin> {
    if samples.is_empty() {
        return Vec::new();
    }
    if min_v == max_v {
        return vec![MonteCarloHistogramBin {
            range_start_minutes: min_v,
            range_end_minutes: max_v,
            count: samples.len(),
            frequency: 1.0,
        }];
    }
    let bins = num_bins.max(1);
    let span = (max_v - min_v) as f64;
    let width = (span / bins as f64).ceil().max(1.0) as i64;
    let mut counts = vec![0usize; bins];
    for &s in samples {
        let idx = (((s - min_v) / width) as usize).min(bins - 1);
        counts[idx] += 1;
    }
    counts
        .into_iter()
        .enumerate()
        .map(|(i, c)| {
            let start = min_v + (i as i64) * width;
            let end = (start + width).min(max_v);
            MonteCarloHistogramBin {
                range_start_minutes: start,
                range_end_minutes: end,
                count: c,
                frequency: c as f64 / samples.len() as f64,
            }
        })
        .collect()
}

/// Standard normal cumulative distribution function Phi(z) using Abramowitz & Stegun 7.1.26.
pub fn normal_cdf(z: f64) -> f64 {
    let x = z / std::f64::consts::SQRT_2;
    let sign = if x < 0.0 { -1.0 } else { 1.0 };
    let abs_x = x.abs();
    let t = 1.0 / (1.0 + 0.3275911 * abs_x);
    let y = 1.0
        - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t
            + 0.254829592)
            * t
            * (-abs_x * abs_x).exp();
    0.5 * (1.0 + sign * y)
}

fn sample_triangular(rng: &mut StdRng, o: f64, m: f64, p: f64) -> f64 {
    if (p - o).abs() < 1e-9 {
        return m;
    }
    let u: f64 = rng.gen_range(0.0..1.0);
    let fc = (m - o) / (p - o);
    if u < fc {
        o + (u * (p - o) * (m - o)).sqrt()
    } else {
        p - ((1.0 - u) * (p - o) * (p - m)).sqrt()
    }
}

fn sample_beta_pert(rng: &mut StdRng, o: f64, m: f64, p: f64) -> f64 {
    let range = p - o;
    if range.abs() < 1e-9 {
        return m;
    }
    let mu = (o + 4.0 * m + p) / 6.0;
    let alpha = 1.0 + 4.0 * ((mu - o) / range);
    let beta = 1.0 + 4.0 * ((p - mu) / range);
    let g1 = sample_gamma(rng, alpha.max(0.01));
    let g2 = sample_gamma(rng, beta.max(0.01));
    let sum = g1 + g2;
    let unit = if sum > 0.0 { g1 / sum } else { 0.5 };
    o + unit * range
}

/// Marsaglia & Tsang Gamma sampler for shape `alpha > 0`.
fn sample_gamma(rng: &mut StdRng, alpha: f64) -> f64 {
    if alpha < 1.0 {
        let u: f64 = rng.gen_range(1e-12..1.0);
        return sample_gamma(rng, alpha + 1.0) * u.powf(1.0 / alpha);
    }
    let d = alpha - 1.0 / 3.0;
    let c = 1.0 / (9.0 * d).sqrt();
    loop {
        let u1: f64 = rng.gen_range(1e-12..1.0);
        let u2: f64 = rng.gen_range(0.0..1.0);
        let z = (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos();
        let v = (1.0 + c * z).powi(3);
        if v <= 0.0 {
            continue;
        }
        let u: f64 = rng.gen_range(1e-12..1.0);
        let z2 = z * z;
        if u < 1.0 - 0.0331 * (z2 * z2) {
            return d * v;
        }
        if u.ln() < 0.5 * z2 + d * (1.0 - v + v.ln()) {
            return d * v;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 480;

    fn sample_input_with_pert() -> CpmCalculationInput {
        let settings = ProjectScheduleSettings {
            project_id: "p_pert".into(),
            timezone: "UTC".into(),
            workday_start: "09:00".into(),
            workday_end: "17:00".into(),
            working_days: vec![1, 2, 3, 4, 5],
            break_intervals: vec![],
            near_critical_threshold_minutes: DAY,
            schedule_start_date: Some("2026-01-05".into()),
            scheduling_mode: SchedulingMode::Planned,
            deadline_warning_days: vec![14, 7, 3, 1],
            date_display_format: "YYYY-MM-DD".into(),
            first_day_of_week: 1,
            last_active_view: "overview".into(),
            working_minutes_per_day: DAY,
            created_at: "2026-01-01T00:00:00Z".into(),
            updated_at: "2026-01-01T00:00:00Z".into(),
        };

        let mk = |code: &str, o: i64, m: i64, p: i64| crate::services::cpm_graph::CpmTaskInput {
            task_id: format!("t_{}", code),
            activity_code: code.into(),
            title: code.into(),
            description: None,
            phase: "research".into(),
            status: "todo".into(),
            priority: "medium".into(),
            milestone_id: None,
            milestone_title: None,
            parent_task_id: None,
            sort_order: 0,
            planned_duration_minutes: Some(m * DAY),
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
            optimistic_duration_minutes: Some(o * DAY),
            most_likely_duration_minutes: Some(m * DAY),
            pessimistic_duration_minutes: Some(p * DAY),
            linked_papers_count: 0,
            reviewed_papers_count: 0,
        };

        let dep = |pred: &str, succ: &str| crate::services::cpm_graph::CpmDependencyInput {
            id: format!("d_{}_{}", pred, succ),
            task_id: format!("t_{}", succ),
            depends_on_task_id: format!("t_{}", pred),
            dependency_type: DependencyType::FinishToStart,
            lag_minutes: 0,
            description: None,
        };

        CpmCalculationInput {
            project_id: "p_pert".into(),
            project_title: "PERT Test".into(),
            project_status: "active".into(),
            domain_name: None,
            project_start_date: Some("2026-01-05".into()),
            target_deadline: Some("2026-01-23".into()), // 15 working days from Jan 5
            settings,
            holidays: vec![],
            tasks: vec![mk("A", 2, 4, 12), mk("B", 3, 5, 13)],
            dependencies: vec![dep("A", "B")],
            milestones: vec![],
            status_timestamp: None,
        }
    }

    #[test]
    fn test_pert_expected_duration_and_zero_variance() {
        let input = sample_input_with_pert();
        let res = calculate_pert(&input, None).unwrap();
        // A: (2 + 16 + 12)/6 = 5d; B: (3 + 20 + 13)/6 = 6d => total = 11d
        assert!((res.expected_duration_minutes - 11.0 * DAY as f64).abs() < 1e-6);
        assert!(res.critical_path_std_dev_minutes > 0.0);
        assert!(res.deadline_probability.unwrap() > 0.8);

        // Zero variance check (O == M == P)
        let mut zero_var = input;
        for t in &mut zero_var.tasks {
            t.optimistic_duration_minutes = t.planned_duration_minutes;
            t.most_likely_duration_minutes = t.planned_duration_minutes;
            t.pessimistic_duration_minutes = t.planned_duration_minutes;
        }
        let z_res = calculate_pert(&zero_var, None).unwrap();
        assert_eq!(z_res.critical_path_std_dev_minutes, 0.0);
        assert_eq!(z_res.deadline_probability, Some(1.0));
    }

    #[test]
    fn test_reproducible_seeded_monte_carlo() {
        let input = sample_input_with_pert();
        let req = MonteCarloRequest {
            project_id: "p_pert".into(),
            run_id: Some("seed_check".into()),
            iterations: 300,
            seed: 987654,
            distribution: MonteCarloDistribution::BetaPert,
            target_duration_minutes: Some(12 * DAY),
        };
        let cancel = CancellationToken::new();
        let r1 = run_monte_carlo(&input, &req, &cancel, |_| {}).unwrap();
        let r2 = run_monte_carlo(&input, &req, &cancel, |_| {}).unwrap();
        assert_eq!(r1.p50_minutes, r2.p50_minutes);
        assert_eq!(r1.p90_minutes, r2.p90_minutes);
        assert_eq!(r1.mean_duration_minutes, r2.mean_duration_minutes);
        assert!(r1.p50_minutes <= r1.p80_minutes && r1.p80_minutes <= r1.p95_minutes);
    }
}
