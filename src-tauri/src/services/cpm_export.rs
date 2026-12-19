//! Academic-grade CPM schedule exports and validated JSON import.
//!
//! Supports pure-Rust offline A4 PDF reports (portrait & landscape, vector AON diagram,
//! vector Gantt timeline, paginated tables with repeated headers, and TrueType Unicode
//! embedding with WinAnsi fallback), OOXML `.xlsx` workbooks, formula-safe `.csv`,
//! versioned `.json`, standalone `.html`, `.tex`, and Markdown summaries.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use base64::Engine as _;
use chrono::Utc;
use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, Stream};
use ttf_parser::Face;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::domain::cpm::*;
use crate::errors::AppError;
use crate::services::cpm_graph::{build_and_validate_graph, CpmDependencyInput, CpmTaskInput};
use crate::services::export_service::ExportService;

const MAX_JSON_IMPORT_BYTES: usize = 10 * 1024 * 1024;
const A4_PORTRAIT: (f32, f32) = (595.28, 841.89);
const A4_LANDSCAPE: (f32, f32) = (841.89, 595.28);

pub struct CpmExportService;

impl CpmExportService {
    pub fn export(
        request: &ScheduleExportRequest,
        result: &CPMProjectResult,
        baseline: Option<&BaselineComparisonResult>,
        pert: Option<&PertProjectResult>,
    ) -> Result<ScheduleExportResult, AppError> {
        let dest = validate_safe_export_path(&request.destination_path)?;
        if let Some(parent) = dest.parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                fs::create_dir_all(parent).map_err(|e| {
                    AppError::coded(
                        "EXPORT_FAILED",
                        format!(
                            "Could not create export directory '{}': {}",
                            parent.display(),
                            e
                        ),
                        false,
                    )
                })?;
            }
        }

        match request.format {
            ScheduleExportFormat::Json => Self::export_json(&dest, result)?,
            ScheduleExportFormat::Csv => Self::export_csv(&dest, result)?,
            ScheduleExportFormat::Xlsx => Self::export_xlsx(&dest, result, baseline, pert)?,
            ScheduleExportFormat::HtmlReport => {
                Self::export_html(&dest, request, result, baseline, pert)?
            }
            ScheduleExportFormat::LatexReport => {
                Self::export_latex(&dest, request, result, baseline, pert)?
            }
            ScheduleExportFormat::SummaryMarkdown => {
                Self::export_markdown_summary(&dest, result, baseline, pert)?
            }
            ScheduleExportFormat::BaselineReport => {
                if ext_is(&dest, "pdf") {
                    Self::export_pdf_report(&dest, request, result, baseline, pert)?;
                } else {
                    Self::export_baseline_markdown(&dest, result, baseline)?;
                }
            }
            ScheduleExportFormat::PertReport => {
                if ext_is(&dest, "pdf") {
                    Self::export_pdf_report(&dest, request, result, baseline, pert)?;
                } else {
                    Self::export_pert_markdown(&dest, result, pert)?;
                }
            }
            ScheduleExportFormat::PdfReport => {
                Self::export_pdf_report(&dest, request, result, baseline, pert)?;
            }
            ScheduleExportFormat::GanttPdf => {
                Self::export_gantt_pdf(&dest, request, result, baseline)?;
            }
        }

        let meta = fs::metadata(&dest).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Export output missing: {}", e),
                false,
            )
        })?;

        Ok(ScheduleExportResult {
            success: true,
            format: request.format,
            output_path: dest.to_string_lossy().to_string(),
            file_size_bytes: meta.len(),
            message: format!("Exported schedule successfully ({} bytes).", meta.len()),
        })
    }

    // =========================================================================
    // Validated JSON Export & Safe Import
    // =========================================================================

    fn export_json(dest: &Path, result: &CPMProjectResult) -> Result<(), AppError> {
        let mut all_deps = Vec::new();
        let mut seen = HashSet::new();
        for t in &result.tasks {
            for dep in &t.incoming_dependencies {
                if seen.insert(dep.id.clone()) {
                    all_deps.push(dep.clone());
                }
            }
        }

        let doc = ScheduleExportJsonDocument {
            format_version: 1,
            exported_at: Utc::now().to_rfc3339(),
            project_id: result.project_id.clone(),
            project_title: result.project_title.clone(),
            settings: result.settings.clone(),
            holidays: result.holidays.clone(),
            tasks: result.tasks.clone(),
            dependencies: all_deps,
            schedule: result.clone(),
        };

        let bytes = serde_json::to_vec_pretty(&doc)?;
        fs::write(dest, bytes).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed writing JSON export: {}", e),
                false,
            )
        })
    }

    /// Validates an imported schedule JSON payload BEFORE mutating live project tables.
    pub fn validate_and_parse_import_json(
        raw: &str,
    ) -> Result<ScheduleExportJsonDocument, AppError> {
        if raw.len() > MAX_JSON_IMPORT_BYTES {
            return Err(AppError::coded(
                "INVALID_DEPENDENCY",
                "Imported schedule JSON exceeds maximum supported size (10 MB).",
                false,
            ));
        }
        let doc: ScheduleExportJsonDocument = serde_json::from_str(raw).map_err(|e| {
            AppError::coded(
                "INVALID_DEPENDENCY",
                format!("Invalid schedule JSON format: {}", e),
                false,
            )
        })?;
        if doc.format_version != 1 {
            return Err(AppError::coded(
                "INVALID_DEPENDENCY",
                format!(
                    "Unsupported schedule JSON format_version '{}'; expected 1.",
                    doc.format_version
                ),
                false,
            ));
        }
        if doc.tasks.len() > 10_000 {
            return Err(AppError::coded(
                "SCHEDULE_OVERFLOW",
                "Imported schedule exceeds maximum 10,000 tasks.",
                false,
            ));
        }

        let mut codes = HashSet::new();
        let mut task_inputs = Vec::with_capacity(doc.tasks.len());
        for t in &doc.tasks {
            let code = t.activity_code.trim();
            if code.is_empty() {
                return Err(AppError::coded(
                    "INVALID_DURATION",
                    format!("Imported task '{}' is missing an activity code.", t.title),
                    false,
                ));
            }
            if !codes.insert(code.to_ascii_uppercase()) {
                return Err(AppError::coded(
                    "SCHEDULE_CONFLICT",
                    format!("Duplicate activity code '{}' in imported JSON.", code),
                    false,
                ));
            }
            if let Some(p) = t.planned_duration_minutes {
                if p < 0 || p > 10_000_000 {
                    return Err(AppError::coded(
                        "INVALID_DURATION",
                        format!("Imported task '{}' has invalid duration {}m.", t.title, p),
                        false,
                    ));
                }
            }
            task_inputs.push(CpmTaskInput {
                task_id: t.task_id.clone(),
                activity_code: t.activity_code.clone(),
                title: t.title.clone(),
                description: t.description.clone(),
                phase: t.phase.clone(),
                status: t.status.clone(),
                priority: t.priority.clone(),
                milestone_id: t.milestone_id.clone(),
                milestone_title: t.milestone_title.clone(),
                parent_task_id: t.parent_task_id.clone(),
                sort_order: 0,
                planned_duration_minutes: t.planned_duration_minutes,
                remaining_duration_minutes: t.remaining_duration_minutes,
                duration_unit: t.duration_unit,
                duration_mode: t.duration_mode,
                include_in_cpm: t.include_in_cpm,
                is_milestone: t.is_milestone,
                constraint_type: t.constraint_type,
                constraint_date: t.constraint_date.clone(),
                start_date: t.scheduled_start.clone(),
                due_date: t.scheduled_finish.clone(),
                actual_start_at: t.actual_start.clone(),
                completed_at: t.actual_finish.clone(),
                estimated_hours: t.estimated_hours,
                actual_hours: t.actual_hours,
                schedule_notes: t.schedule_notes.clone(),
                optimistic_duration_minutes: t.optimistic_duration_minutes,
                most_likely_duration_minutes: t.most_likely_duration_minutes,
                pessimistic_duration_minutes: t.pessimistic_duration_minutes,
                linked_papers_count: t.linked_papers_count,
                reviewed_papers_count: t.reviewed_papers_count,
            });
        }

        let dep_inputs: Vec<CpmDependencyInput> = doc
            .dependencies
            .iter()
            .map(|d| CpmDependencyInput {
                id: d.id.clone(),
                task_id: d.task_id.clone(),
                depends_on_task_id: d.depends_on_task_id.clone(),
                dependency_type: d.dependency_type,
                lag_minutes: d.lag_minutes,
                description: d.description.clone(),
            })
            .collect();

        match build_and_validate_graph(&task_inputs, &dep_inputs) {
            Ok(_) => Ok(doc),
            Err(Err(app_err)) => Err(app_err),
            Err(Ok(cycle)) => Err(AppError::coded("CIRCULAR_DEPENDENCY", cycle.message, false)),
        }
    }

    // =========================================================================
    // CSV Export (Formula Injection Guarded)
    // =========================================================================

    fn export_csv(dest: &Path, result: &CPMProjectResult) -> Result<(), AppError> {
        let mut out = String::from("\u{FEFF}");
        let code_map: HashMap<&str, &str> = result
            .tasks
            .iter()
            .map(|t| (t.task_id.as_str(), t.activity_code.as_str()))
            .collect();

        out.push_str(
            "Activity Code,Title,Phase,Status,Priority,Predecessors,Dependencies,Duration (min),Duration (working days),ES (min),EF (min),LS (min),LF (min),Total Float (min),Free Float (min),Critical,Near-Critical,Planned Start,Planned Finish,Actual Start,Actual Finish,Remaining (min),Linked Papers,Reviewed Papers\r\n",
        );

        let day_mins = result.settings.working_minutes_per_day.max(1) as f64;
        for t in &result.tasks {
            let preds = t
                .incoming_dependencies
                .iter()
                .map(|d| {
                    let c = code_map
                        .get(d.depends_on_task_id.as_str())
                        .copied()
                        .unwrap_or(&d.depends_on_task_id);
                    if d.lag_minutes != 0 {
                        format!(
                            "{c} ({} {:+}m)",
                            d.dependency_type.short_code(),
                            d.lag_minutes
                        )
                    } else {
                        format!("{c} ({})", d.dependency_type.short_code())
                    }
                })
                .collect::<Vec<_>>()
                .join("; ");

            let deps_list = t
                .predecessor_ids
                .iter()
                .map(|pid| code_map.get(pid.as_str()).copied().unwrap_or(pid))
                .collect::<Vec<_>>()
                .join(" ");

            let row = [
                ExportService::escape_csv_cell(&t.activity_code),
                ExportService::escape_csv_cell(&t.title),
                ExportService::escape_csv_cell(&t.phase),
                ExportService::escape_csv_cell(&t.status),
                ExportService::escape_csv_cell(&t.priority),
                ExportService::escape_csv_cell(&deps_list),
                ExportService::escape_csv_cell(&preds),
                t.effective_duration_minutes.to_string(),
                format!("{:.2}", t.effective_duration_minutes as f64 / day_mins),
                t.earliest_start.to_string(),
                t.earliest_finish.to_string(),
                t.latest_start.to_string(),
                t.latest_finish.to_string(),
                t.total_float.to_string(),
                t.free_float.to_string(),
                if t.is_critical { "Yes" } else { "No" }.to_string(),
                if t.is_near_critical { "Yes" } else { "No" }.to_string(),
                ExportService::escape_csv_cell(t.scheduled_start.as_deref().unwrap_or("")),
                ExportService::escape_csv_cell(t.scheduled_finish.as_deref().unwrap_or("")),
                ExportService::escape_csv_cell(t.actual_start.as_deref().unwrap_or("")),
                ExportService::escape_csv_cell(t.actual_finish.as_deref().unwrap_or("")),
                t.remaining_duration_minutes
                    .map(|v| v.to_string())
                    .unwrap_or_default(),
                t.linked_papers_count.to_string(),
                t.reviewed_papers_count.to_string(),
            ];
            out.push_str(&row.join(","));
            out.push_str("\r\n");
        }

        fs::write(dest, out.as_bytes()).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed writing CSV export: {}", e),
                false,
            )
        })
    }

    // =========================================================================
    // Pure-Rust OOXML XLSX Export
    // =========================================================================

    fn export_xlsx(
        dest: &Path,
        result: &CPMProjectResult,
        baseline: Option<&BaselineComparisonResult>,
        pert: Option<&PertProjectResult>,
    ) -> Result<(), AppError> {
        let file = File::create(dest).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Cannot create XLSX file: {}", e),
                false,
            )
        })?;
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        // Build Sheet 1: Summary
        let mut s1_rows: Vec<Vec<XlsxCell>> = vec![
            vec![XlsxCell::Text(
                "Infinity Researcher — CPM Schedule Workbook".into(),
            )],
            vec![
                XlsxCell::Text("Project".into()),
                XlsxCell::Text(result.project_title.clone()),
            ],
            vec![
                XlsxCell::Text("Schedule Version".into()),
                XlsxCell::Text(result.schedule_version.clone()),
            ],
            vec![
                XlsxCell::Text("Health Status".into()),
                XlsxCell::Text(format!("{:?}", result.schedule_health)),
            ],
            vec![
                XlsxCell::Text("Working Duration (minutes)".into()),
                XlsxCell::Num(result.project_duration_minutes as f64),
            ],
            vec![
                XlsxCell::Text("Working Duration (days)".into()),
                XlsxCell::Num(
                    result.project_duration_minutes as f64
                        / result.settings.working_minutes_per_day.max(1) as f64,
                ),
            ],
            vec![
                XlsxCell::Text("Calendar Duration (days)".into()),
                XlsxCell::Num(result.calendar_duration_days as f64),
            ],
            vec![
                XlsxCell::Text("Predicted Finish".into()),
                XlsxCell::Text(
                    result
                        .predicted_finish
                        .clone()
                        .unwrap_or_else(|| "Unspecified".into()),
                ),
            ],
            vec![
                XlsxCell::Text("Target Deadline".into()),
                XlsxCell::Text(
                    result
                        .target_deadline
                        .clone()
                        .unwrap_or_else(|| "None".into()),
                ),
            ],
            vec![
                XlsxCell::Text("Critical Tasks".into()),
                XlsxCell::Num(result.critical_task_count as f64),
            ],
            vec![
                XlsxCell::Text("Total Critical Paths".into()),
                XlsxCell::Num(result.total_critical_path_count as f64),
            ],
        ];
        if let Some(p) = pert {
            s1_rows.push(vec![
                XlsxCell::Text("PERT Expected Duration (min)".into()),
                XlsxCell::Num(p.expected_duration_minutes),
            ]);
            s1_rows.push(vec![
                XlsxCell::Text("PERT Path Std Dev (min)".into()),
                XlsxCell::Num(p.critical_path_std_dev_minutes),
            ]);
            if let Some(prob) = p.deadline_probability {
                s1_rows.push(vec![
                    XlsxCell::Text("PERT Deadline Probability (%)".into()),
                    XlsxCell::Num(prob * 100.0),
                ]);
            }
        }
        if let Some(b) = baseline {
            s1_rows.push(vec![
                XlsxCell::Text("Baseline Name".into()),
                XlsxCell::Text(b.baseline_name.clone()),
            ]);
            s1_rows.push(vec![
                XlsxCell::Text("Baseline Variance (min)".into()),
                XlsxCell::Num(b.schedule_variance_minutes as f64),
            ]);
        }

        // Sheet 2: Calculation Table
        let mut s2_rows: Vec<Vec<XlsxCell>> = vec![vec![
            XlsxCell::Text("Code".into()),
            XlsxCell::Text("Activity Name".into()),
            XlsxCell::Text("Phase".into()),
            XlsxCell::Text("Predecessors".into()),
            XlsxCell::Text("Duration (min)".into()),
            XlsxCell::Text("ES (min)".into()),
            XlsxCell::Text("EF (min)".into()),
            XlsxCell::Text("LS (min)".into()),
            XlsxCell::Text("LF (min)".into()),
            XlsxCell::Text("Total Float (min)".into()),
            XlsxCell::Text("Free Float (min)".into()),
            XlsxCell::Text("Critical".into()),
            XlsxCell::Text("Near-Critical".into()),
            XlsxCell::Text("Planned Start".into()),
            XlsxCell::Text("Planned Finish".into()),
            XlsxCell::Text("Status".into()),
        ]];
        let code_map: HashMap<&str, &str> = result
            .tasks
            .iter()
            .map(|t| (t.task_id.as_str(), t.activity_code.as_str()))
            .collect();
        for t in &result.tasks {
            let preds = t
                .incoming_dependencies
                .iter()
                .map(|d| {
                    let c = code_map
                        .get(d.depends_on_task_id.as_str())
                        .copied()
                        .unwrap_or(&d.depends_on_task_id);
                    format!(
                        "{} ({}{})",
                        c,
                        d.dependency_type.short_code(),
                        if d.lag_minutes != 0 {
                            format!(" {:+}m", d.lag_minutes)
                        } else {
                            String::new()
                        }
                    )
                })
                .collect::<Vec<_>>()
                .join(", ");
            s2_rows.push(vec![
                XlsxCell::Text(t.activity_code.clone()),
                XlsxCell::Text(t.title.clone()),
                XlsxCell::Text(t.phase.clone()),
                XlsxCell::Text(preds),
                XlsxCell::Num(t.effective_duration_minutes as f64),
                XlsxCell::Num(t.earliest_start as f64),
                XlsxCell::Num(t.earliest_finish as f64),
                XlsxCell::Num(t.latest_start as f64),
                XlsxCell::Num(t.latest_finish as f64),
                XlsxCell::Num(t.total_float as f64),
                XlsxCell::Num(t.free_float as f64),
                XlsxCell::Text(if t.is_critical { "Yes" } else { "No" }.into()),
                XlsxCell::Text(if t.is_near_critical { "Yes" } else { "No" }.into()),
                XlsxCell::Text(t.scheduled_start.clone().unwrap_or_default()),
                XlsxCell::Text(t.scheduled_finish.clone().unwrap_or_default()),
                XlsxCell::Text(t.status.clone()),
            ]);
        }

        // Sheet 3: Critical Paths & Warnings
        let mut s3_rows: Vec<Vec<XlsxCell>> = vec![vec![
            XlsxCell::Text("Path".into()),
            XlsxCell::Text("Sequence".into()),
            XlsxCell::Text("Duration (min)".into()),
            XlsxCell::Text("Activities".into()),
        ]];
        for p in &result.critical_paths {
            s3_rows.push(vec![
                XlsxCell::Text(p.name.clone()),
                XlsxCell::Text(p.activity_codes.join(" -> ")),
                XlsxCell::Num(p.duration_minutes as f64),
                XlsxCell::Num(p.task_ids.len() as f64),
            ]);
        }
        s3_rows.push(vec![]);
        s3_rows.push(vec![
            XlsxCell::Text("Warning Code".into()),
            XlsxCell::Text("Severity".into()),
            XlsxCell::Text("Title".into()),
            XlsxCell::Text("Message".into()),
        ]);
        for w in &result.warnings {
            s3_rows.push(vec![
                XlsxCell::Text(w.code.clone()),
                XlsxCell::Text(format!("{:?}", w.severity)),
                XlsxCell::Text(w.title.clone()),
                XlsxCell::Text(w.message.clone()),
            ]);
        }

        let sheets = [
            ("Summary", render_xlsx_sheet_xml(&s1_rows)),
            ("CPM Schedule", render_xlsx_sheet_xml(&s2_rows)),
            (
                "Critical Paths & Diagnostics",
                render_xlsx_sheet_xml(&s3_rows),
            ),
        ];

        write_zip_text(&mut zip, "[Content_Types].xml", opts, XLSX_CONTENT_TYPES)?;
        write_zip_text(&mut zip, "_rels/.rels", opts, XLSX_RELS)?;
        write_zip_text(&mut zip, "xl/styles.xml", opts, XLSX_STYLES)?;
        write_zip_text(
            &mut zip,
            "xl/workbook.xml",
            opts,
            &render_xlsx_workbook_xml(&sheets),
        )?;
        write_zip_text(
            &mut zip,
            "xl/_rels/workbook.xml.rels",
            opts,
            &render_xlsx_workbook_rels(&sheets),
        )?;

        for (idx, (_, xml)) in sheets.iter().enumerate() {
            write_zip_text(
                &mut zip,
                &format!("xl/worksheets/sheet{}.xml", idx + 1),
                opts,
                xml,
            )?;
        }

        zip.finish().map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed finalizing XLSX archive: {}", e),
                false,
            )
        })?;
        Ok(())
    }

    // =========================================================================
    // Pure-Rust Offline Academic PDF Generator (Cover + 12 Sections + Gantt PDF)
    // =========================================================================

    fn export_pdf_report(
        dest: &Path,
        request: &ScheduleExportRequest,
        result: &CPMProjectResult,
        baseline: Option<&BaselineComparisonResult>,
        pert: Option<&PertProjectResult>,
    ) -> Result<(), AppError> {
        let mut pdf = PdfReportWriter::new();
        let day_mins = result.settings.working_minutes_per_day.max(1) as f64;
        let researcher = request
            .researcher_name
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Researcher");

        // Cover Page (Portrait A4)
        pdf.begin_page(A4_PORTRAIT, false);
        pdf.fill_rect(0.0, 700.0, 595.28, 141.89, (0.09, 0.14, 0.24));
        pdf.fill_rect(0.0, 696.0, 595.28, 4.0, (0.23, 0.51, 0.96));
        pdf.text_rgb(
            48.0,
            780.0,
            11.0,
            true,
            (0.65, 0.78, 0.98),
            "INFINITY RESEARCHER  |  CPM INTELLIGENCE SYSTEM",
        );
        pdf.text_rgb(
            48.0,
            742.0,
            22.0,
            true,
            (1.0, 1.0, 1.0),
            "Research Schedule & Critical Path Report",
        );
        pdf.text_rgb(
            48.0,
            718.0,
            11.0,
            false,
            (0.85, 0.90, 0.98),
            &result.project_title,
        );

        let mut y = 630.0;
        pdf.text_bold(48.0, y, 13.0, "Academic Metadata");
        y -= 24.0;
        for (k, v) in [
            ("Project Title:", result.project_title.as_str()),
            ("Researcher:", researcher),
            (
                "Research Domain:",
                result.domain_name.as_deref().unwrap_or("General Research"),
            ),
            ("Project Status:", result.project_status.as_str()),
            ("Schedule Version:", result.schedule_version.as_str()),
            (
                "Scheduling Mode:",
                result.settings.scheduling_mode.as_db_str(),
            ),
            (
                "Generated On:",
                &result.calculated_at[..10.min(result.calculated_at.len())],
            ),
        ] {
            pdf.text_bold(48.0, y, 10.5, k);
            pdf.text_regular(185.0, y, 10.5, v);
            y -= 20.0;
        }

        y -= 20.0;
        pdf.fill_rect(48.0, y - 92.0, 499.0, 96.0, (0.96, 0.97, 0.99));
        pdf.stroke_rect(48.0, y - 92.0, 499.0, 96.0, 0.8, (0.82, 0.85, 0.90));
        pdf.text_bold(62.0, y - 20.0, 11.0, "Executive Schedule Summary");
        pdf.text_regular(
            62.0,
            y - 40.0,
            10.0,
            &format!(
                "Scheduled Working Duration: {} working days ({} min) | Calendar Span: {} days",
                format_days(result.project_duration_minutes, day_mins),
                result.project_duration_minutes,
                result.calendar_duration_days
            ),
        );
        pdf.text_regular(
            62.0,
            y - 57.0,
            10.0,
            &format!(
                "Critical Tasks: {} / {} | Critical Paths: {} | Predicted Finish: {}",
                result.critical_task_count,
                result.total_scheduled_tasks,
                result.total_critical_path_count,
                result
                    .predicted_finish
                    .as_deref()
                    .map(short_iso)
                    .unwrap_or("Unspecified")
            ),
        );
        pdf.text_regular(
            62.0,
            y - 74.0,
            10.0,
            &format!(
                "Target Deadline: {} | Buffer: {}",
                result.target_deadline.as_deref().unwrap_or("Not set"),
                result
                    .deadline_buffer_minutes
                    .map(|b| format!("{:+.1} working days", b as f64 / day_mins))
                    .unwrap_or_else(|| "N/A".into())
            ),
        );

        // Sections 1-3 (Portrait Paginated)
        pdf.begin_page(A4_PORTRAIT, true);
        let mut cy = 785.0;
        cy = pdf.section_heading(cy, "1. Project Overview & 2. Working Calendar Assumptions");
        cy = pdf.paragraph(
            cy,
            &format!(
                "Timezone: {} | Workday: {} - {} ({}h/day) | Working Days: {:?} | Near-Critical Threshold: {} min",
                result.settings.timezone,
                result.settings.workday_start,
                result.settings.workday_end,
                result.settings.working_minutes_per_day as f64 / 60.0,
                result.settings.working_days,
                result.settings.near_critical_threshold_minutes
            ),
        );
        if !result.holidays.is_empty() {
            let hols = result
                .holidays
                .iter()
                .take(8)
                .map(|h| format!("{} ({})", h.holiday_date, h.title))
                .collect::<Vec<_>>()
                .join(", ");
            cy = pdf.paragraph(cy, &format!("Holidays / Leave: {}", hols));
        }
        cy -= 8.0;
        cy = pdf.section_heading(cy, "3. Research Activities & Dependency Register");

        let headers3 = [
            ("Code", 42.0),
            ("Activity Name", 190.0),
            ("Phase", 82.0),
            ("Dur", 58.0),
            ("Predecessors", 127.0),
        ];
        let code_map: HashMap<&str, &str> = result
            .tasks
            .iter()
            .map(|t| (t.task_id.as_str(), t.activity_code.as_str()))
            .collect();

        cy = pdf.draw_table_header(cy, &headers3);
        for t in &result.tasks {
            if cy < 64.0 {
                pdf.begin_page(A4_PORTRAIT, true);
                cy = 785.0;
                cy = pdf.draw_table_header(cy, &headers3);
            }
            let preds = t
                .incoming_dependencies
                .iter()
                .map(|d| {
                    let c = code_map
                        .get(d.depends_on_task_id.as_str())
                        .copied()
                        .unwrap_or("?");
                    if d.lag_minutes != 0 {
                        format!(
                            "{c}({}{:+})",
                            d.dependency_type.short_code(),
                            d.lag_minutes / 60
                        )
                    } else {
                        format!("{c}({})", d.dependency_type.short_code())
                    }
                })
                .collect::<Vec<_>>()
                .join(", ");
            let row = [
                truncate_str(&t.activity_code, 7),
                truncate_str(&t.title, 34),
                truncate_str(&t.phase, 14),
                format!("{}d", format_days(t.effective_duration_minutes, day_mins)),
                truncate_str(if preds.is_empty() { "-" } else { &preds }, 22),
            ];
            cy = pdf.draw_table_row(cy, &headers3, &row, t.is_critical);
        }

        // Section 4: Landscape A4 Vector CPM Network Diagram (or embedded PNG if valid)
        pdf.begin_page(A4_LANDSCAPE, true);
        pdf.text_bold(
            42.0,
            558.0,
            13.0,
            "4. Activity-on-Node (AON) CPM Network Diagram",
        );
        pdf.text_regular(42.0, 542.0, 8.5, "Top row: ES | Duration | EF   |   Middle: Code & Title   |   Bottom row: LS | Total Float | LF   (Red = Critical, Amber = Near-Critical)");
        let embedded_diagram = request
            .diagram_png_base64
            .as_deref()
            .and_then(|b64| pdf.try_embed_png_b64(42.0, 58.0, 757.0, 468.0, b64));
        if embedded_diagram.is_none() {
            pdf.draw_vector_cpm_network(42.0, 52.0, 757.0, 474.0, result, day_mins);
        }

        // Section 5 & Section 6: Pass Explanations & Complete Calculation Table (Portrait A4)
        pdf.begin_page(A4_PORTRAIT, true);
        let mut cy6 = 785.0;
        cy6 = pdf.section_heading(cy6, "5. Forward & Backward Pass Calculation Notes");
        for t in result.tasks.iter().filter(|t| t.is_critical).take(4) {
            if cy6 < 90.0 {
                pdf.begin_page(A4_PORTRAIT, true);
                cy6 = 785.0;
            }
            cy6 = pdf.paragraph(
                cy6,
                &format!(
                    "[{}] {}: {} | {}",
                    t.activity_code, t.title, t.explanation_es, t.explanation_ls
                ),
            );
        }
        cy6 -= 6.0;
        cy6 = pdf.section_heading(
            cy6,
            "6. Complete ES, EF, LS, LF & Float Schedule Table (Working Days)",
        );

        let headers6 = [
            ("Code", 40.0),
            ("Activity", 135.0),
            ("Dur", 42.0),
            ("ES", 42.0),
            ("EF", 42.0),
            ("LS", 42.0),
            ("LF", 42.0),
            ("TF", 42.0),
            ("FF", 42.0),
            ("Status", 32.0),
        ];
        cy6 = pdf.draw_table_header(cy6, &headers6);
        for t in &result.tasks {
            if cy6 < 64.0 {
                pdf.begin_page(A4_PORTRAIT, true);
                cy6 = 785.0;
                cy6 = pdf.draw_table_header(cy6, &headers6);
            }
            let row = [
                truncate_str(&t.activity_code, 6),
                truncate_str(&t.title, 24),
                format_days(t.effective_duration_minutes, day_mins),
                format_days(t.earliest_start, day_mins),
                format_days(t.earliest_finish, day_mins),
                format_days(t.latest_start, day_mins),
                format_days(t.latest_finish, day_mins),
                format_days(t.total_float, day_mins),
                format_days(t.free_float, day_mins),
                if t.is_completed {
                    "DONE"
                } else if t.is_critical {
                    "CRIT"
                } else if t.is_near_critical {
                    "NEAR"
                } else {
                    "NORM"
                }
                .to_string(),
            ];
            cy6 = pdf.draw_table_row(cy6, &headers6, &row, t.is_critical);
        }

        // Section 7: Critical Path Identification
        if cy6 < 180.0 {
            pdf.begin_page(A4_PORTRAIT, true);
            cy6 = 785.0;
        } else {
            cy6 -= 14.0;
        }
        cy6 = pdf.section_heading(cy6, "7. Critical Path Identification & Bottlenecks");
        if result.critical_paths.is_empty() {
            cy6 = pdf.paragraph(cy6, "No critical paths computed.");
        } else {
            for p in result.critical_paths.iter().take(12) {
                if cy6 < 64.0 {
                    pdf.begin_page(A4_PORTRAIT, true);
                    cy6 = 785.0;
                }
                cy6 = pdf.paragraph(
                    cy6,
                    &format!(
                        "{}: {} ({} working days, {} activities)",
                        p.name,
                        p.activity_codes.join(" -> "),
                        format_days(p.duration_minutes, day_mins),
                        p.task_ids.len()
                    ),
                );
            }
        }
        if !result.shared_critical_task_ids.is_empty() {
            let shared: Vec<&str> = result
                .shared_critical_task_ids
                .iter()
                .filter_map(|id| code_map.get(id.as_str()).copied())
                .collect();
            let _ = pdf.paragraph(
                cy6,
                &format!(
                    "Shared critical activities across parallel paths: {}",
                    shared.join(", ")
                ),
            );
        }

        // Section 8: Landscape A4 Vector Gantt Chart
        Self::render_gantt_pages(
            &mut pdf,
            "8. Synchronized Project Gantt Chart",
            result,
            baseline,
            day_mins,
        );

        // Sections 9-12: Deadline, PERT, Baseline & Recommendations
        pdf.begin_page(A4_PORTRAIT, true);
        let mut cy9 = 785.0;
        cy9 = pdf.section_heading(cy9, "9. Deadline & Risk Analysis");
        cy9 = pdf.paragraph(
            cy9,
            &format!(
                "Schedule Health: {:?} | Deadline Buffer: {} | Blocked Tasks: {} | Missing Durations: {}",
                result.schedule_health,
                result.deadline_buffer_minutes.map(|b| format!("{:+.2} working days", b as f64 / day_mins)).unwrap_or_else(|| "No deadline set".into()),
                result.blocked_task_count,
                result.missing_duration_count
            ),
        );
        for w in result.warnings.iter().take(6) {
            if cy9 < 70.0 {
                pdf.begin_page(A4_PORTRAIT, true);
                cy9 = 785.0;
            }
            cy9 = pdf.paragraph(
                cy9,
                &format!(
                    "[{}] {}: {}",
                    format!("{:?}", w.severity),
                    w.title,
                    w.message
                ),
            );
        }

        cy9 -= 8.0;
        if let Some(p) = pert {
            if cy9 < 130.0 {
                pdf.begin_page(A4_PORTRAIT, true);
                cy9 = 785.0;
            }
            cy9 = pdf.section_heading(cy9, "10. PERT Three-Point Uncertainty Analysis");
            cy9 = pdf.paragraph(
                cy9,
                &format!(
                    "Expected Duration (TE): {} working days | Critical Path Std Dev: {:.2} days | Deadline Probability: {}",
                    format_days(p.expected_duration_minutes.round() as i64, day_mins),
                    p.critical_path_std_dev_minutes / day_mins,
                    p.deadline_probability.map(|pr| format!("{:.1}% (Z={:.2})", pr * 100.0, p.z_score.unwrap_or(0.0))).unwrap_or_else(|| "N/A".into())
                ),
            );
        }

        if let Some(b) = baseline {
            if cy9 < 130.0 {
                pdf.begin_page(A4_PORTRAIT, true);
                cy9 = 785.0;
            }
            cy9 = pdf.section_heading(
                cy9,
                &format!("11. Baseline Comparison ({})", b.baseline_name),
            );
            cy9 = pdf.paragraph(
                cy9,
                &format!(
                    "Baseline Duration: {}d | Current Duration: {}d | Variance: {:+}d | Added: {} | Removed: {}",
                    format_days(b.baseline_duration_minutes, day_mins),
                    format_days(b.current_duration_minutes, day_mins),
                    (b.schedule_variance_minutes as f64) / day_mins,
                    b.added_task_count,
                    b.removed_task_count
                ),
            );
        }

        if cy9 < 130.0 {
            pdf.begin_page(A4_PORTRAIT, true);
            cy9 = 785.0;
        }
        cy9 = pdf.section_heading(cy9, "12. Recommendations & Conclusion");
        let rec = if result.deadline_violated {
            "Focus recovery options (parallelizing non-dependent tasks or compressing critical path durations via What-If simulation) to eliminate negative deadline buffer."
        } else if result.missing_duration_count > 0 {
            "Complete missing task duration estimates so all paths and float bounds reflect complete project scope."
        } else {
            "Monitor shared critical activities closely and record baselines prior to major experimental milestones."
        };
        let _ = pdf.paragraph(cy9, rec);

        pdf.finalize_page_numbers();
        pdf.save(dest)
    }

    fn export_gantt_pdf(
        dest: &Path,
        _request: &ScheduleExportRequest,
        result: &CPMProjectResult,
        baseline: Option<&BaselineComparisonResult>,
    ) -> Result<(), AppError> {
        let mut pdf = PdfReportWriter::new();
        let day_mins = result.settings.working_minutes_per_day.max(1) as f64;
        Self::render_gantt_pages(
            &mut pdf,
            &format!("{} — Gantt Schedule", result.project_title),
            result,
            baseline,
            day_mins,
        );
        pdf.finalize_page_numbers();
        pdf.save(dest)
    }

    fn render_gantt_pages(
        pdf: &mut PdfReportWriter,
        title: &str,
        result: &CPMProjectResult,
        baseline: Option<&BaselineComparisonResult>,
        day_mins: f64,
    ) {
        let per_page = 16usize;
        let total = result.tasks.len().max(1);
        let max_ef = result.project_duration_minutes.max(1) as f32;

        let baseline_lookup: HashMap<&str, &BaselineComparisonTaskDiff> = baseline
            .map(|b| {
                b.task_diffs
                    .iter()
                    .map(|d| (d.task_id.as_str(), d))
                    .collect()
            })
            .unwrap_or_default();

        for chunk_start in (0..total).step_by(per_page) {
            pdf.begin_page(A4_LANDSCAPE, true);
            pdf.text_bold(42.0, 558.0, 13.0, title);
            pdf.text_regular(
                42.0,
                542.0,
                8.5,
                &format!(
                    "Scale: 0 to {} working days | Red = Critical, Amber = Near-Critical, Blue = Normal, Green = Completed",
                    format_days(result.project_duration_minutes, day_mins)
                ),
            );

            let label_x = 42.0f32;
            let bar_x = 225.0f32;
            let bar_w = 574.0f32;
            let top_y = 516.0f32;
            let row_h = 27.0f32;

            // Grid ticks
            for i in 0..=5 {
                let gx = bar_x + (bar_w * i as f32) / 5.0;
                pdf.line(
                    gx,
                    top_y - (per_page as f32 * row_h),
                    gx,
                    top_y + 12.0,
                    0.4,
                    (0.86, 0.88, 0.92),
                );
                let day_val = (max_ef as f64 / day_mins) * (i as f64 / 5.0);
                pdf.text_regular(gx - 8.0, top_y + 15.0, 7.5, &format!("D{:.0}", day_val));
            }

            // Target deadline vertical marker if within horizon
            if let Some(dl_mins) = result.deadline_working_minutes {
                if dl_mins >= 0 && (dl_mins as f32) <= max_ef * 1.25 {
                    let dx = bar_x + (dl_mins as f32 / (max_ef * 1.05)).min(1.0) * bar_w;
                    pdf.line(
                        dx,
                        top_y - (per_page as f32 * row_h),
                        dx,
                        top_y + 12.0,
                        1.2,
                        (0.93, 0.27, 0.27),
                    );
                    pdf.text_rgb(
                        dx + 3.0,
                        top_y + 15.0,
                        7.0,
                        true,
                        (0.85, 0.15, 0.15),
                        "Deadline",
                    );
                }
            }

            if result.tasks.is_empty() {
                pdf.text_regular(label_x, top_y - 24.0, 10.0, "No scheduled activities.");
                continue;
            }

            let slice_end = (chunk_start + per_page).min(result.tasks.len());
            for (row_idx, t) in result.tasks[chunk_start..slice_end].iter().enumerate() {
                let y = top_y - (row_idx as f32 + 1.0) * row_h;
                if row_idx % 2 == 1 {
                    pdf.fill_rect(
                        label_x,
                        y,
                        bar_x + bar_w - label_x,
                        row_h,
                        (0.97, 0.98, 0.99),
                    );
                }
                pdf.text_bold(
                    label_x + 4.0,
                    y + 10.0,
                    8.2,
                    &format!("[{}] {}", t.activity_code, truncate_str(&t.title, 26)),
                );

                let x1 = bar_x + (t.earliest_start as f32 / max_ef) * bar_w;
                let w = ((t.effective_duration_minutes as f32 / max_ef) * bar_w)
                    .max(if t.is_milestone { 0.0 } else { 4.0 });
                let fill = if t.is_completed {
                    (0.13, 0.77, 0.37)
                } else if t.is_milestone {
                    (0.55, 0.36, 0.96)
                } else if t.is_critical {
                    (0.94, 0.27, 0.27)
                } else if t.is_near_critical {
                    (0.96, 0.62, 0.04)
                } else {
                    (0.23, 0.51, 0.96)
                };

                if t.is_milestone {
                    pdf.draw_diamond(x1, y + 13.0, 5.5, fill);
                } else {
                    pdf.fill_rect(x1, y + 8.0, w, 12.0, fill);
                }

                // Total float whisker
                if !t.is_critical && t.total_float > 0 {
                    let fw =
                        ((t.total_float as f32 / max_ef) * bar_w).min(bar_x + bar_w - (x1 + w));
                    if fw > 1.0 {
                        pdf.line(
                            x1 + w,
                            y + 14.0,
                            x1 + w + fw,
                            y + 14.0,
                            1.0,
                            (0.65, 0.70, 0.78),
                        );
                    }
                }

                if let Some(diff) = baseline_lookup.get(t.task_id.as_str()) {
                    if let Some(bd) = diff.baseline_duration_minutes {
                        let bw = ((bd as f32 / max_ef) * bar_w).max(3.0);
                        pdf.fill_rect(x1, y + 3.0, bw, 3.0, (0.45, 0.50, 0.58));
                    }
                }
            }
        }
    }

    // =========================================================================
    // HTML, LaTeX & Markdown Reports
    // =========================================================================

    fn export_html(
        dest: &Path,
        request: &ScheduleExportRequest,
        result: &CPMProjectResult,
        baseline: Option<&BaselineComparisonResult>,
        pert: Option<&PertProjectResult>,
    ) -> Result<(), AppError> {
        let day_mins = result.settings.working_minutes_per_day.max(1) as f64;
        let researcher = request.researcher_name.as_deref().unwrap_or("Researcher");
        let mut rows_html = String::new();
        for t in &result.tasks {
            let cls = if t.is_critical {
                "crit"
            } else if t.is_near_critical {
                "near"
            } else {
                ""
            };
            rows_html.push_str(&format!(
                "<tr class=\"{cls}\"><td>{}</td><td>{}</td><td>{}</td><td class=\"num\">{}d</td><td class=\"num\">{}d</td><td class=\"num\">{}d</td><td class=\"num\">{}d</td><td class=\"num\">{}d</td><td class=\"num\">{}d</td><td class=\"num\">{}d</td><td>{}</td></tr>",
                html_escape(&t.activity_code),
                html_escape(&t.title),
                html_escape(&t.phase),
                format_days(t.effective_duration_minutes, day_mins),
                format_days(t.earliest_start, day_mins),
                format_days(t.earliest_finish, day_mins),
                format_days(t.latest_start, day_mins),
                format_days(t.latest_finish, day_mins),
                format_days(t.total_float, day_mins),
                format_days(t.free_float, day_mins),
                if t.is_critical { "Critical" } else if t.is_near_critical { "Near-Critical" } else { "Normal" }
            ));
        }

        let paths_html = result
            .critical_paths
            .iter()
            .map(|p| {
                format!(
                    "<li><strong>{}</strong>: {} ({} working days)</li>",
                    html_escape(&p.name),
                    html_escape(&p.activity_codes.join(" -> ")),
                    format_days(p.duration_minutes, day_mins)
                )
            })
            .collect::<Vec<_>>()
            .join("\n");

        let pert_section = pert.map(|p| format!(
            "<section><h2>PERT Uncertainty Summary</h2><p>Expected Duration: <strong>{}d</strong> | Path Std Dev: <strong>{:.2}d</strong> | Deadline Probability: <strong>{}</strong></p></section>",
            format_days(p.expected_duration_minutes.round() as i64, day_mins),
            p.critical_path_std_dev_minutes / day_mins,
            p.deadline_probability.map(|v| format!("{:.1}%", v * 100.0)).unwrap_or_else(|| "N/A".into())
        )).unwrap_or_default();

        let base_section = baseline.map(|b| format!(
            "<section><h2>Baseline Comparison: {}</h2><p>Baseline: {}d | Current: {}d | Variance: {:+.2}d</p></section>",
            html_escape(&b.baseline_name),
            format_days(b.baseline_duration_minutes, day_mins),
            format_days(b.current_duration_minutes, day_mins),
            b.schedule_variance_minutes as f64 / day_mins
        )).unwrap_or_default();

        let html = format!(
            "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"UTF-8\"><title>{title} - CPM Report</title>\
            <style>body{{font-family:system-ui,-apple-system,sans-serif;color:#111827;max-width:1080px;margin:2rem auto;padding:0 1.5rem;line-height:1.5}}\
            h1,h2{{color:#0f172a}}table{{width:100%;border-collapse:collapse;font-size:12px;margin:1rem 0}}\
            th,td{{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}}th{{background:#f1f5f9}}\
            td.num{{text-align:right;font-variant-numeric:tabular-nums}}tr.crit{{background:#fef2f2;color:#991b1b;font-weight:600}}\
            tr.near{{background:#fffbeb}}@media print{{body{{margin:0;max-width:none}}thead{{display:table-header-group}}}}</style></head>\
            <body><h1>{title} — Critical Path Intelligence Report</h1>\
            <p><strong>Researcher:</strong> {res} | <strong>Version:</strong> {ver} | <strong>Duration:</strong> {dur} working days | <strong>Predicted Finish:</strong> {fin}</p>\
            <h2>Schedule Calculation Table</h2><table><thead><tr><th>Code</th><th>Activity</th><th>Phase</th><th>Dur</th><th>ES</th><th>EF</th><th>LS</th><th>LF</th><th>TF</th><th>FF</th><th>Criticality</th></tr></thead><tbody>{rows}</tbody></table>\
            <h2>Critical Paths</h2><ul>{paths}</ul>{pert}{base}</body></html>",
            title = html_escape(&result.project_title),
            res = html_escape(researcher),
            ver = html_escape(&result.schedule_version),
            dur = format_days(result.project_duration_minutes, day_mins),
            fin = html_escape(result.predicted_finish.as_deref().unwrap_or("Unspecified")),
            rows = rows_html,
            paths = paths_html,
            pert = pert_section,
            base = base_section
        );

        fs::write(dest, html.as_bytes()).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed writing HTML report: {}", e),
                false,
            )
        })
    }

    fn export_latex(
        dest: &Path,
        request: &ScheduleExportRequest,
        result: &CPMProjectResult,
        baseline: Option<&BaselineComparisonResult>,
        pert: Option<&PertProjectResult>,
    ) -> Result<(), AppError> {
        let day_mins = result.settings.working_minutes_per_day.max(1) as f64;
        let researcher = request.researcher_name.as_deref().unwrap_or("Researcher");
        let mut tex = String::new();
        tex.push_str("\\documentclass[a4paper,10pt]{article}\n\\usepackage[margin=2cm]{geometry}\n\\usepackage{booktabs}\n\\usepackage{longtable}\n\\usepackage{xcolor}\n");
        tex.push_str(&format!(
            "\\title{{{}}}\n\\author{{{}}}\n\\begin{{document}}\n\\maketitle\n",
            latex_escape(&format!(
                "{} — Critical Path Schedule",
                result.project_title
            )),
            latex_escape(researcher)
        ));
        tex.push_str("\\section{Schedule Summary}\n");
        tex.push_str(&format!(
            "Scheduled working duration: {} working days ({} calendar days). Critical tasks: {} of {}. Critical paths: {}.\n",
            format_days(result.project_duration_minutes, day_mins),
            result.calendar_duration_days,
            result.critical_task_count,
            result.total_scheduled_tasks,
            result.total_critical_path_count
        ));
        tex.push_str("\\section{CPM Calculation Table}\n\\begin{longtable}{llllrrrrrrr}\n\\toprule\nCode & Activity & Phase & Crit & Dur & ES & EF & LS & LF & TF & FF \\\\\n\\midrule\n");
        for t in &result.tasks {
            tex.push_str(&format!(
                "{} & {} & {} & {} & {} & {} & {} & {} & {} & {} & {} \\\\\n",
                latex_escape(&t.activity_code),
                latex_escape(&t.title),
                latex_escape(&t.phase),
                if t.is_critical { "Yes" } else { "No" },
                format_days(t.effective_duration_minutes, day_mins),
                format_days(t.earliest_start, day_mins),
                format_days(t.earliest_finish, day_mins),
                format_days(t.latest_start, day_mins),
                format_days(t.latest_finish, day_mins),
                format_days(t.total_float, day_mins),
                format_days(t.free_float, day_mins),
            ));
        }
        tex.push_str("\\bottomrule\n\\end{longtable}\n");
        if let Some(p) = pert {
            tex.push_str(&format!(
                "\\section{{PERT Risk Analysis}}\nExpected duration: {} working days. Path SD: {:.2} days.\n",
                format_days(p.expected_duration_minutes.round() as i64, day_mins),
                p.critical_path_std_dev_minutes / day_mins
            ));
        }
        if let Some(b) = baseline {
            tex.push_str(&format!(
                "\\section{{Baseline Comparison}}\nBaseline {} variance: {:+.2} working days.\n",
                latex_escape(&b.baseline_name),
                b.schedule_variance_minutes as f64 / day_mins
            ));
        }
        tex.push_str("\\end{document}\n");
        fs::write(dest, tex.as_bytes()).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed writing LaTeX export: {}", e),
                false,
            )
        })
    }

    fn export_markdown_summary(
        dest: &Path,
        result: &CPMProjectResult,
        baseline: Option<&BaselineComparisonResult>,
        pert: Option<&PertProjectResult>,
    ) -> Result<(), AppError> {
        let day_mins = result.settings.working_minutes_per_day.max(1) as f64;
        let mut md = format!("# {} — Research Schedule Summary\n\n", result.project_title);
        md.push_str(&format!(
            "- **Schedule Version:** `{}`\n",
            result.schedule_version
        ));
        md.push_str(&format!(
            "- **Working Duration:** {} days ({} min)\n",
            format_days(result.project_duration_minutes, day_mins),
            result.project_duration_minutes
        ));
        md.push_str(&format!(
            "- **Calendar Span:** {} days\n",
            result.calendar_duration_days
        ));
        md.push_str(&format!(
            "- **Predicted Finish:** {}\n",
            result.predicted_finish.as_deref().unwrap_or("Unspecified")
        ));
        md.push_str(&format!(
            "- **Health:** {:?}\n\n## Critical Paths ({})\n\n",
            result.schedule_health, result.total_critical_path_count
        ));
        for p in &result.critical_paths {
            md.push_str(&format!(
                "- **{}:** {} ({}d)\n",
                p.name,
                p.activity_codes.join(" -> "),
                format_days(p.duration_minutes, day_mins)
            ));
        }
        if let Some(b) = baseline {
            md.push_str(&format!(
                "\n## Baseline Comparison: {}\n- Variance: {:+.2} working days\n",
                b.baseline_name,
                b.schedule_variance_minutes as f64 / day_mins
            ));
        }
        if let Some(p) = pert {
            md.push_str(&format!(
                "\n## PERT Summary\n- Expected Duration: {}d\n- Std Dev: {:.2}d\n",
                format_days(p.expected_duration_minutes.round() as i64, day_mins),
                p.critical_path_std_dev_minutes / day_mins
            ));
        }
        fs::write(dest, md.as_bytes()).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed writing Markdown summary: {}", e),
                false,
            )
        })
    }

    fn export_baseline_markdown(
        dest: &Path,
        result: &CPMProjectResult,
        baseline: Option<&BaselineComparisonResult>,
    ) -> Result<(), AppError> {
        let day_mins = result.settings.working_minutes_per_day.max(1) as f64;
        let b = baseline.ok_or_else(|| {
            AppError::coded(
                "BASELINE_NOT_FOUND",
                "No baseline selected for Baseline Comparison report.",
                false,
            )
        })?;
        let mut md = format!(
            "# Baseline Comparison Report — {}\n\n- **Baseline:** {} (created {})\n- **Baseline Duration:** {}d\n- **Current Duration:** {}d\n- **Variance:** {:+.2}d\n- **Added Tasks:** {} | **Removed Tasks:** {}\n\n| Code | Activity | Change | Baseline Dur | Current Dur | Variance |\n|---|---|---|---|---|---|\n",
            result.project_title,
            b.baseline_name,
            b.baseline_created_at,
            format_days(b.baseline_duration_minutes, day_mins),
            format_days(b.current_duration_minutes, day_mins),
            b.schedule_variance_minutes as f64 / day_mins,
            b.added_task_count,
            b.removed_task_count
        );
        for d in &b.task_diffs {
            md.push_str(&format!(
                "| {} | {} | {} | {} | {} | {} |\n",
                d.activity_code,
                d.title,
                d.change_kind,
                d.baseline_duration_minutes
                    .map(|v| format!("{}d", format_days(v, day_mins)))
                    .unwrap_or_else(|| "-".into()),
                d.current_duration_minutes
                    .map(|v| format!("{}d", format_days(v, day_mins)))
                    .unwrap_or_else(|| "-".into()),
                d.finish_variance_minutes
                    .map(|v| format!("{:+.2}d", v as f64 / day_mins))
                    .unwrap_or_else(|| "-".into()),
            ));
        }
        fs::write(dest, md.as_bytes()).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed writing baseline report: {}", e),
                false,
            )
        })
    }

    fn export_pert_markdown(
        dest: &Path,
        result: &CPMProjectResult,
        pert: Option<&PertProjectResult>,
    ) -> Result<(), AppError> {
        let day_mins = result.settings.working_minutes_per_day.max(1) as f64;
        let p = pert.ok_or_else(|| {
            AppError::coded(
                "EXPORT_FAILED",
                "PERT analysis result is required for PERT report.",
                false,
            )
        })?;
        let mut md = format!(
            "# PERT Analysis Report — {}\n\n- **Expected Duration (TE):** {} working days\n- **Critical Path Variance:** {:.2} min^2\n- **Standard Deviation:** {:.2} working days\n- **Deadline Probability:** {}\n\n| Code | Activity | O | M | P | Expected TE | Std Dev |\n|---|---|---|---|---|---|---|\n",
            result.project_title,
            format_days(p.expected_duration_minutes.round() as i64, day_mins),
            p.critical_path_variance_minutes_sq,
            p.critical_path_std_dev_minutes / day_mins,
            p.deadline_probability.map(|v| format!("{:.1}%", v * 100.0)).unwrap_or_else(|| "N/A".into())
        );
        for t in &p.tasks {
            md.push_str(&format!(
                "| {} | {} | {}d | {}d | {}d | {:.2}d | {:.2}d |\n",
                t.activity_code,
                t.title,
                format_days(t.optimistic_minutes, day_mins),
                format_days(t.most_likely_minutes, day_mins),
                format_days(t.pessimistic_minutes, day_mins),
                t.expected_minutes / day_mins,
                t.std_dev_minutes / day_mins,
            ));
        }
        fs::write(dest, md.as_bytes()).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed writing PERT report: {}", e),
                false,
            )
        })
    }
}

// =============================================================================
// PDF Writer (TrueType Unicode Embedding + WinAnsi Type1 Fallback)
// =============================================================================

struct LoadedTrueTypeFont {
    data: Vec<u8>,
    units_per_em: f32,
    ascender: i16,
    descender: i16,
    bbox: [i16; 4],
    char_to_gid: HashMap<char, u16>,
    gid_advances: HashMap<u16, u16>,
}

struct PdfPageBuffer {
    size: (f32, f32),
    ops: Vec<Operation>,
    xobjects: Vec<(String, lopdf::ObjectId)>,
    number_page: bool,
}

struct PdfReportWriter {
    doc: Document,
    pages_id: lopdf::ObjectId,
    font_regular_id: lopdf::ObjectId,
    font_bold_id: lopdf::ObjectId,
    ttf_font: Option<LoadedTrueTypeFont>,
    pages: Vec<PdfPageBuffer>,
}

impl PdfReportWriter {
    fn new() -> Self {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();

        let ttf_font = try_load_system_ttf();
        let font_regular_id = if let Some(ref tf) = ttf_font {
            embed_truetype_type0(&mut doc, tf, "IRUnicodeSans")
        } else {
            doc.add_object(dictionary! {
                "Type" => "Font",
                "Subtype" => "Type1",
                "BaseFont" => "Helvetica",
                "Encoding" => "WinAnsiEncoding"
            })
        };

        let font_bold_id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica-Bold",
            "Encoding" => "WinAnsiEncoding"
        });

        Self {
            doc,
            pages_id,
            font_regular_id,
            font_bold_id,
            ttf_font,
            pages: Vec::new(),
        }
    }

    fn begin_page(&mut self, size: (f32, f32), number_page: bool) {
        self.pages.push(PdfPageBuffer {
            size,
            ops: Vec::new(),
            xobjects: Vec::new(),
            number_page,
        });
    }

    fn cur(&mut self) -> &mut PdfPageBuffer {
        self.pages.last_mut().expect("PDF page must exist")
    }

    fn encode_text_obj(&self, text: &str, bold: bool) -> (&'static str, Object) {
        if !bold {
            if let Some(ref tf) = self.ttf_font {
                if let Some(gids) = encode_ttf_hex(tf, text) {
                    return ("F1", Object::String(gids, lopdf::StringFormat::Hexadecimal));
                }
            }
        }
        let font_key = if bold { "F2" } else { "F1" };
        let winansi = to_winansi_safe(text);
        (font_key, Object::string_literal(winansi))
    }

    fn text_rgb(
        &mut self,
        x: f32,
        y: f32,
        size: f32,
        bold: bool,
        rgb: (f32, f32, f32),
        text: &str,
    ) {
        let (fk, obj) = self.encode_text_obj(text, bold);
        let ops = &mut self.cur().ops;
        ops.push(Operation::new("BT", vec![]));
        ops.push(Operation::new(
            "rg",
            vec![rgb.0.into(), rgb.1.into(), rgb.2.into()],
        ));
        ops.push(Operation::new(
            "Tf",
            vec![Object::Name(fk.as_bytes().to_vec()), size.into()],
        ));
        ops.push(Operation::new("Td", vec![x.into(), y.into()]));
        ops.push(Operation::new("Tj", vec![obj]));
        ops.push(Operation::new("ET", vec![]));
    }

    fn text_bold(&mut self, x: f32, y: f32, size: f32, text: &str) {
        self.text_rgb(x, y, size, true, (0.08, 0.11, 0.17), text);
    }

    fn text_regular(&mut self, x: f32, y: f32, size: f32, text: &str) {
        self.text_rgb(x, y, size, false, (0.18, 0.22, 0.29), text);
    }

    fn fill_rect(&mut self, x: f32, y: f32, w: f32, h: f32, rgb: (f32, f32, f32)) {
        let ops = &mut self.cur().ops;
        ops.push(Operation::new("q", vec![]));
        ops.push(Operation::new(
            "rg",
            vec![rgb.0.into(), rgb.1.into(), rgb.2.into()],
        ));
        ops.push(Operation::new(
            "re",
            vec![x.into(), y.into(), w.into(), h.into()],
        ));
        ops.push(Operation::new("f", vec![]));
        ops.push(Operation::new("Q", vec![]));
    }

    fn stroke_rect(&mut self, x: f32, y: f32, w: f32, h: f32, lw: f32, rgb: (f32, f32, f32)) {
        let ops = &mut self.cur().ops;
        ops.push(Operation::new("q", vec![]));
        ops.push(Operation::new("w", vec![lw.into()]));
        ops.push(Operation::new(
            "RG",
            vec![rgb.0.into(), rgb.1.into(), rgb.2.into()],
        ));
        ops.push(Operation::new(
            "re",
            vec![x.into(), y.into(), w.into(), h.into()],
        ));
        ops.push(Operation::new("S", vec![]));
        ops.push(Operation::new("Q", vec![]));
    }

    fn line(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, lw: f32, rgb: (f32, f32, f32)) {
        let ops = &mut self.cur().ops;
        ops.push(Operation::new("q", vec![]));
        ops.push(Operation::new("w", vec![lw.into()]));
        ops.push(Operation::new(
            "RG",
            vec![rgb.0.into(), rgb.1.into(), rgb.2.into()],
        ));
        ops.push(Operation::new("m", vec![x1.into(), y1.into()]));
        ops.push(Operation::new("l", vec![x2.into(), y2.into()]));
        ops.push(Operation::new("S", vec![]));
        ops.push(Operation::new("Q", vec![]));
    }

    fn draw_diamond(&mut self, cx: f32, cy: f32, r: f32, rgb: (f32, f32, f32)) {
        let ops = &mut self.cur().ops;
        ops.push(Operation::new("q", vec![]));
        ops.push(Operation::new(
            "rg",
            vec![rgb.0.into(), rgb.1.into(), rgb.2.into()],
        ));
        ops.push(Operation::new("m", vec![cx.into(), (cy + r).into()]));
        ops.push(Operation::new("l", vec![(cx + r).into(), cy.into()]));
        ops.push(Operation::new("l", vec![cx.into(), (cy - r).into()]));
        ops.push(Operation::new("l", vec![(cx - r).into(), cy.into()]));
        ops.push(Operation::new("h", vec![]));
        ops.push(Operation::new("f", vec![]));
        ops.push(Operation::new("Q", vec![]));
    }

    fn section_heading(&mut self, y: f32, text: &str) -> f32 {
        self.text_rgb(48.0, y, 12.0, true, (0.09, 0.22, 0.45), text);
        self.line(48.0, y - 4.0, 547.0, y - 4.0, 0.7, (0.80, 0.85, 0.92));
        y - 20.0
    }

    fn paragraph(&mut self, mut y: f32, text: &str) -> f32 {
        for line in wrap_text(text, 88) {
            if y < 56.0 {
                self.begin_page(A4_PORTRAIT, true);
                y = 785.0;
            }
            self.text_regular(48.0, y, 9.5, &line);
            y -= 13.5;
        }
        y - 4.0
    }

    fn draw_table_header(&mut self, y: f32, cols: &[(&str, f32)]) -> f32 {
        let total_w: f32 = cols.iter().map(|c| c.1).sum();
        self.fill_rect(48.0, y - 14.0, total_w, 18.0, (0.14, 0.21, 0.34));
        let mut x = 48.0;
        for (title, w) in cols {
            self.text_rgb(x + 4.0, y - 9.0, 8.2, true, (1.0, 1.0, 1.0), title);
            x += *w;
        }
        y - 18.0
    }

    fn draw_table_row(
        &mut self,
        y: f32,
        cols: &[(&str, f32)],
        values: &[String],
        is_critical: bool,
    ) -> f32 {
        let total_w: f32 = cols.iter().map(|c| c.1).sum();
        if is_critical {
            self.fill_rect(48.0, y - 13.0, total_w, 16.0, (0.99, 0.94, 0.94));
        }
        self.line(
            48.0,
            y - 13.0,
            48.0 + total_w,
            y - 13.0,
            0.3,
            (0.88, 0.90, 0.93),
        );
        let mut x = 48.0;
        for ((_, w), val) in cols.iter().zip(values.iter()) {
            let color = if is_critical {
                (0.65, 0.11, 0.11)
            } else {
                (0.15, 0.18, 0.24)
            };
            self.text_rgb(x + 4.0, y - 9.0, 8.0, is_critical, color, val);
            x += *w;
        }
        y - 16.0
    }

    fn try_embed_png_b64(
        &mut self,
        x: f32,
        y: f32,
        max_w: f32,
        max_h: f32,
        b64: &str,
    ) -> Option<()> {
        let clean = b64.split(',').next_back().unwrap_or(b64).trim();
        if clean.is_empty() {
            return None;
        }
        let raw = base64::engine::general_purpose::STANDARD
            .decode(clean)
            .ok()?;
        let dyn_img = image::load_from_memory(&raw).ok()?;
        let rgb = dyn_img.to_rgb8();
        let (w, h) = rgb.dimensions();
        if w == 0 || h == 0 {
            return None;
        }
        let scale = (max_w / w as f32).min(max_h / h as f32);
        let draw_w = w as f32 * scale;
        let draw_h = h as f32 * scale;
        let img_id = self.doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => w as i64,
                "Height" => h as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
            },
            rgb.into_raw(),
        ));
        let name = format!("Im{}", self.cur().xobjects.len() + 1);
        self.cur().xobjects.push((name.clone(), img_id));
        let ops = &mut self.cur().ops;
        ops.push(Operation::new("q", vec![]));
        ops.push(Operation::new(
            "cm",
            vec![
                draw_w.into(),
                0.into(),
                0.into(),
                draw_h.into(),
                x.into(),
                y.into(),
            ],
        ));
        ops.push(Operation::new("Do", vec![Object::Name(name.into_bytes())]));
        ops.push(Operation::new("Q", vec![]));
        Some(())
    }

    fn draw_vector_cpm_network(
        &mut self,
        bx: f32,
        by: f32,
        bw: f32,
        bh: f32,
        result: &CPMProjectResult,
        day_mins: f64,
    ) {
        self.stroke_rect(bx, by, bw, bh, 0.7, (0.84, 0.87, 0.91));
        if result.tasks.is_empty() {
            self.text_regular(
                bx + 20.0,
                by + bh / 2.0,
                10.0,
                "No tasks available for network diagram.",
            );
            return;
        }

        // Compute topological layers by longest predecessor depth
        let mut depth: HashMap<&str, usize> = HashMap::new();
        for _ in 0..result.tasks.len() {
            for t in &result.tasks {
                let d = t
                    .predecessor_ids
                    .iter()
                    .filter_map(|p| depth.get(p.as_str()).copied())
                    .max()
                    .map(|v| v + 1)
                    .unwrap_or(0);
                depth.insert(t.task_id.as_str(), d);
            }
        }

        let max_layer = depth.values().copied().max().unwrap_or(0).max(1);
        let mut layers: Vec<Vec<&CPMTaskResult>> = vec![Vec::new(); max_layer + 1];
        for t in result.tasks.iter().take(36) {
            let l = depth.get(t.task_id.as_str()).copied().unwrap_or(0);
            layers[l].push(t);
        }

        let cols = (max_layer + 1) as f32;
        let max_rows = layers.iter().map(|v| v.len()).max().unwrap_or(1).max(1) as f32;
        let node_w = (bw / (cols + 0.6)).min(115.0).max(66.0);
        let node_h = (bh / (max_rows + 0.7)).min(58.0).max(36.0);

        let mut coords: HashMap<&str, (f32, f32)> = HashMap::new();
        for (l_idx, layer_nodes) in layers.iter().enumerate() {
            let count = layer_nodes.len().max(1) as f32;
            let cx = bx + ((l_idx as f32 + 0.5) / cols) * bw;
            for (r_idx, t) in layer_nodes.iter().enumerate() {
                let cy = by + bh - ((r_idx as f32 + 0.5) / count) * bh;
                coords.insert(t.task_id.as_str(), (cx, cy));
            }
        }

        // Draw edges first
        for e in &result.edges {
            if let (Some(&(x1, y1)), Some(&(x2, y2))) = (
                coords.get(e.from_task_id.as_str()),
                coords.get(e.to_task_id.as_str()),
            ) {
                let sx = x1 + node_w / 2.0;
                let ex = x2 - node_w / 2.0;
                let col = if e.is_critical {
                    (0.92, 0.23, 0.23)
                } else {
                    (0.58, 0.64, 0.72)
                };
                self.line(sx, y1, ex, y2, if e.is_critical { 1.6 } else { 0.8 }, col);
            }
        }

        // Draw 3-row AON nodes
        for (l_idx, layer_nodes) in layers.iter().enumerate() {
            let _ = l_idx;
            for t in layer_nodes {
                let Some(&(cx, cy)) = coords.get(t.task_id.as_str()) else {
                    continue;
                };
                let x = cx - node_w / 2.0;
                let y = cy - node_h / 2.0;
                let border = if t.is_completed {
                    (0.13, 0.77, 0.37)
                } else if t.is_milestone {
                    (0.55, 0.36, 0.96)
                } else if t.is_critical {
                    (0.94, 0.27, 0.27)
                } else if t.is_near_critical {
                    (0.96, 0.62, 0.04)
                } else {
                    (0.23, 0.51, 0.96)
                };
                self.fill_rect(x, y, node_w, node_h, (1.0, 1.0, 1.0));
                self.stroke_rect(
                    x,
                    y,
                    node_w,
                    node_h,
                    if t.is_critical { 1.6 } else { 0.9 },
                    border,
                );
                let row1_y = y + node_h - (node_h * 0.30);
                let row2_y = y + (node_h * 0.34);
                self.line(x, row1_y, x + node_w, row1_y, 0.4, (0.85, 0.88, 0.92));
                self.line(x, row2_y, x + node_w, row2_y, 0.4, (0.85, 0.88, 0.92));

                let top_txt = format!(
                    "{}|{}d|{}",
                    format_days(t.earliest_start, day_mins),
                    format_days(t.effective_duration_minutes, day_mins),
                    format_days(t.earliest_finish, day_mins)
                );
                let mid_txt = truncate_str(&format!("{} {}", t.activity_code, t.title), 14);
                let bot_txt = format!(
                    "{}|TF:{}|{}",
                    format_days(t.latest_start, day_mins),
                    format_days(t.total_float, day_mins),
                    format_days(t.latest_finish, day_mins)
                );

                self.text_regular(x + 3.0, row1_y + 3.0, 6.4, &top_txt);
                self.text_bold(x + 3.0, row2_y + 4.0, 6.8, &mid_txt);
                self.text_regular(x + 3.0, y + 3.0, 6.2, &bot_txt);
            }
        }
    }

    fn finalize_page_numbers(&mut self) {
        let total = self.pages.len();
        for idx in 0..total {
            let number_page = self.pages[idx].number_page;
            let page_w = self.pages[idx].size.0;
            if number_page {
                let label = format!(
                    "Infinity Researcher CPM Report  |  Page {} of {}",
                    idx + 1,
                    total
                );
                let (_, obj) = self.encode_text_obj(&label, false);
                let ops = &mut self.pages[idx].ops;
                ops.push(Operation::new("BT", vec![]));
                ops.push(Operation::new(
                    "rg",
                    vec![0.45.into(), 0.50.into(), 0.58.into()],
                ));
                ops.push(Operation::new(
                    "Tf",
                    vec![Object::Name(b"F1".to_vec()), 8.0.into()],
                ));
                ops.push(Operation::new(
                    "Td",
                    vec![(page_w - 220.0).into(), 26.0.into()],
                ));
                ops.push(Operation::new("Tj", vec![obj]));
                ops.push(Operation::new("ET", vec![]));
            }
        }
    }

    fn save(mut self, dest: &Path) -> Result<(), AppError> {
        let mut kids = Vec::with_capacity(self.pages.len());
        let pages = std::mem::take(&mut self.pages);

        for p in pages {
            let content = Content { operations: p.ops };
            let encoded = content.encode().map_err(|e| {
                AppError::coded(
                    "EXPORT_FAILED",
                    format!("Failed encoding PDF content stream: {}", e),
                    false,
                )
            })?;
            let content_id = self.doc.add_object(Stream::new(dictionary! {}, encoded));

            let mut xobj_dict = lopdf::Dictionary::new();
            for (name, id) in p.xobjects {
                xobj_dict.set(name, id);
            }

            let resources = dictionary! {
                "Font" => dictionary! {
                    "F1" => self.font_regular_id,
                    "F2" => self.font_bold_id,
                },
                "XObject" => xobj_dict,
            };

            let page_id = self.doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => self.pages_id,
                "MediaBox" => vec![0.into(), 0.into(), p.size.0.into(), p.size.1.into()],
                "Contents" => content_id,
                "Resources" => resources,
            });
            kids.push(page_id.into());
        }

        self.doc.objects.insert(
            self.pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => kids,
                "Count" => (self.doc.objects.len().max(1) as i64),
            }),
        );
        // Set exact Count equal to kids len
        if let Some(Object::Dictionary(d)) = self.doc.objects.get_mut(&self.pages_id) {
            if let Ok(Object::Array(arr)) = d.get(b"Kids").cloned() {
                d.set("Count", arr.len() as i64);
            }
        }

        let catalog_id = self.doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => self.pages_id,
        });
        self.doc.trailer.set("Root", catalog_id);
        self.doc.compress();
        self.doc.save(dest).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed saving PDF export '{}': {}", dest.display(), e),
                false,
            )
        })?;
        Ok(())
    }
}

fn try_load_system_ttf() -> Option<LoadedTrueTypeFont> {
    let candidates = [
        r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\calibri.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
    ];
    for p in candidates {
        let Ok(bytes) = fs::read(p) else { continue };
        let Ok(face) = Face::parse(&bytes, 0) else {
            continue;
        };
        if face.units_per_em() == 0 {
            continue;
        }
        let mut char_to_gid = HashMap::new();
        let mut gid_advances = HashMap::new();
        if let Some(subtables) = face.tables().cmap {
            for sub in subtables.subtables {
                if sub.is_unicode() {
                    sub.codepoints(|cp| {
                        if let Some(ch) = char::from_u32(cp) {
                            if let Some(gid) = sub.glyph_index(cp) {
                                char_to_gid.entry(ch).or_insert(gid.0);
                                let adv = face.glyph_hor_advance(gid).unwrap_or(500);
                                gid_advances.entry(gid.0).or_insert(adv);
                            }
                        }
                    });
                }
            }
        }
        if char_to_gid.is_empty() {
            continue;
        }
        let bb = face.global_bounding_box();
        let units_per_em = face.units_per_em() as f32;
        let ascender = face.ascender();
        let descender = face.descender();
        return Some(LoadedTrueTypeFont {
            data: bytes,
            units_per_em,
            ascender,
            descender,
            bbox: [bb.x_min, bb.y_min, bb.x_max, bb.y_max],
            char_to_gid,
            gid_advances,
        });
    }
    None
}

fn embed_truetype_type0(
    doc: &mut Document,
    font: &LoadedTrueTypeFont,
    ps_name: &str,
) -> lopdf::ObjectId {
    let font_stream_id = doc.add_object(Stream::new(
        dictionary! {
            "Length1" => font.data.len() as i64,
        },
        font.data.clone(),
    ));

    let scale = 1000.0 / font.units_per_em.max(1.0);
    let descriptor_id = doc.add_object(dictionary! {
        "Type" => "FontDescriptor",
        "FontName" => ps_name,
        "Flags" => 32,
        "FontBBox" => vec![
            ((font.bbox[0] as f32 * scale) as i64).into(),
            ((font.bbox[1] as f32 * scale) as i64).into(),
            ((font.bbox[2] as f32 * scale) as i64).into(),
            ((font.bbox[3] as f32 * scale) as i64).into(),
        ],
        "ItalicAngle" => 0,
        "Ascent" => (font.ascender as f32 * scale) as i64,
        "Descent" => (font.descender as f32 * scale) as i64,
        "CapHeight" => (font.ascender as f32 * scale * 0.72) as i64,
        "StemV" => 80,
        "FontFile2" => font_stream_id,
    });

    // Build /W array grouped per GID so glyph spacing matches TrueType advance widths cleanly
    let mut gids: Vec<(&u16, &u16)> = font.gid_advances.iter().collect();
    gids.sort_by_key(|(g, _)| **g);
    let mut w_arr: Vec<Object> = Vec::new();
    for (gid, adv) in gids {
        let width_1000 = ((*adv as f32) * scale).round() as i64;
        w_arr.push((*gid as i64).into());
        w_arr.push(Object::Array(vec![width_1000.into()]));
    }

    let cid_font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "CIDFontType2",
        "BaseFont" => ps_name,
        "CIDSystemInfo" => dictionary! {
            "Registry" => Object::string_literal("Adobe"),
            "Ordering" => Object::string_literal("Identity"),
            "Supplement" => 0,
        },
        "FontDescriptor" => descriptor_id,
        "DW" => 500,
        "W" => w_arr,
        "CIDToGIDMap" => "Identity",
    });

    // Build ToUnicode CMap for searchable/copyable PDF text
    let mut pairs: Vec<(u16, char)> = font.char_to_gid.iter().map(|(&c, &g)| (g, c)).collect();
    pairs.sort_by_key(|(g, _)| *g);
    let mut cmap = String::from(
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n",
    );
    for chunk in pairs.chunks(100) {
        cmap.push_str(&format!("{} beginbfchar\n", chunk.len()));
        for (gid, ch) in chunk {
            let mut buf = [0u16; 2];
            let units = ch.encode_utf16(&mut buf);
            let hex: String = units.iter().map(|u| format!("{:04X}", u)).collect();
            cmap.push_str(&format!("<{:04X}> <{}>\n", gid, hex));
        }
        cmap.push_str("endbfchar\n");
    }
    cmap.push_str("endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n");
    let tounicode_id = doc.add_object(Stream::new(dictionary! {}, cmap.into_bytes()));

    doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type0",
        "BaseFont" => ps_name,
        "Encoding" => "Identity-H",
        "DescendantFonts" => vec![cid_font_id.into()],
        "ToUnicode" => tounicode_id,
    })
}

fn encode_ttf_hex(font: &LoadedTrueTypeFont, text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() * 2);
    for ch in text.chars() {
        let gid = font
            .char_to_gid
            .get(&ch)
            .copied()
            .or_else(|| font.char_to_gid.get(&' ').copied())?;
        out.extend_from_slice(&gid.to_be_bytes());
    }
    Some(out)
}

fn to_winansi_safe(s: &str) -> Vec<u8> {
    s.chars()
        .map(|c| match c {
            '→' => b'>',
            '–' | '—' => b'-',
            '’' | '‘' => b'\'',
            '“' | '”' => b'"',
            c if (c as u32) <= 255 => c as u8,
            _ => b'?',
        })
        .collect()
}

// =============================================================================
// OOXML XLSX Helpers
// =============================================================================

enum XlsxCell {
    Text(String),
    Num(f64),
}

const XLSX_CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>"#;

const XLSX_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#;

const XLSX_STYLES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>"#;

fn render_xlsx_workbook_xml(sheets: &[(&str, String)]) -> String {
    let mut s = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>"#,
    );
    for (i, (name, _)) in sheets.iter().enumerate() {
        s.push_str(&format!(
            r#"<sheet name="{}" sheetId="{}" r:id="rId{}"/>"#,
            xml_escape(name),
            i + 1,
            i + 1
        ));
    }
    s.push_str("</sheets></workbook>");
    s
}

fn render_xlsx_workbook_rels(sheets: &[(&str, String)]) -> String {
    let mut s = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    );
    for i in 0..sheets.len() {
        s.push_str(&format!(
            r#"<Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{}.xml"/>"#,
            i + 1,
            i + 1
        ));
    }
    let styles_id = sheets.len() + 1;
    s.push_str(&format!(
        r#"<Relationship Id="rId{styles_id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>"#
    ));
    s.push_str("</Relationships>");
    s
}

fn render_xlsx_sheet_xml(rows: &[Vec<XlsxCell>]) -> String {
    let mut s = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>"#,
    );
    for (r_idx, row) in rows.iter().enumerate() {
        let r_num = r_idx + 1;
        s.push_str(&format!(r#"<row r="{r_num}">"#));
        for (c_idx, cell) in row.iter().enumerate() {
            let col_ref = xlsx_col_name(c_idx);
            let cell_ref = format!("{col_ref}{r_num}");
            match cell {
                XlsxCell::Text(txt) => {
                    let safe = neutralize_formula_text(txt);
                    s.push_str(&format!(
                        r#"<c r="{cell_ref}" t="inlineStr"><is><t>{}</t></is></c>"#,
                        xml_escape(&safe)
                    ));
                }
                XlsxCell::Num(n) => {
                    if n.is_finite() {
                        s.push_str(&format!(r#"<c r="{cell_ref}"><v>{n}</v></c>"#));
                    } else {
                        s.push_str(&format!(
                            r#"<c r="{cell_ref}" t="inlineStr"><is><t>0</t></is></c>"#
                        ));
                    }
                }
            }
        }
        s.push_str("</row>");
    }
    s.push_str("</sheetData></worksheet>");
    s
}

fn xlsx_col_name(mut idx: usize) -> String {
    let mut chars = Vec::new();
    loop {
        chars.push((b'A' + (idx % 26) as u8) as char);
        if idx < 26 {
            break;
        }
        idx = idx / 26 - 1;
    }
    chars.into_iter().rev().collect()
}

fn neutralize_formula_text(raw: &str) -> String {
    let trimmed = raw.trim_start();
    if trimmed.starts_with('=')
        || trimmed.starts_with('+')
        || trimmed.starts_with('-')
        || trimmed.starts_with('@')
        || raw.starts_with('\t')
        || raw.starts_with('\r')
    {
        format!("'{}", raw)
    } else {
        raw.to_string()
    }
}

fn write_zip_text(
    zip: &mut ZipWriter<File>,
    path: &str,
    opts: SimpleFileOptions,
    content: &str,
) -> Result<(), AppError> {
    zip.start_file(path, opts).map_err(|e| {
        AppError::coded(
            "EXPORT_FAILED",
            format!("ZIP entry error '{}': {}", path, e),
            false,
        )
    })?;
    zip.write_all(content.as_bytes()).map_err(|e| {
        AppError::coded(
            "EXPORT_FAILED",
            format!("ZIP write error '{}': {}", path, e),
            false,
        )
    })
}

// =============================================================================
// String, Safety & Formatting Utilities
// =============================================================================

fn validate_safe_export_path(raw: &str) -> Result<PathBuf, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::coded(
            "EXPORT_FAILED",
            "Export destination path cannot be empty.",
            false,
        ));
    }
    let path = PathBuf::from(trimmed);
    for comp in path.components() {
        if matches!(comp, Component::ParentDir) {
            return Err(AppError::coded(
                "EXPORT_FAILED",
                "Export path must not contain parent directory traversal ('..').",
                false,
            ));
        }
    }
    Ok(path)
}

fn ext_is(path: &Path, expected: &str) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(expected))
}

fn format_days(mins: i64, day_mins: f64) -> String {
    let days = mins as f64 / day_mins.max(1.0);
    if (days - days.round()).abs() < 0.01 {
        format!("{}", days.round() as i64)
    } else {
        format!("{:.1}", days)
    }
}

fn short_iso(s: &str) -> &str {
    if s.len() >= 10 {
        &s[..10]
    } else {
        s
    }
}

fn truncate_str(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let head: String = s.chars().take(max_chars.saturating_sub(2)).collect();
        format!("{head}..")
    }
}

fn wrap_text(s: &str, width: usize) -> Vec<String> {
    let mut lines = Vec::new();
    let mut cur = String::new();
    for word in s.split_whitespace() {
        if !cur.is_empty() && cur.chars().count() + word.chars().count() + 1 > width {
            lines.push(cur);
            cur = String::new();
        }
        if !cur.is_empty() {
            cur.push(' ');
        }
        cur.push_str(word);
    }
    if !cur.is_empty() {
        lines.push(cur);
    }
    if lines.is_empty() {
        lines.push(String::new());
    }
    lines
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn html_escape(s: &str) -> String {
    xml_escape(s)
}

fn latex_escape(s: &str) -> String {
    s.replace('\\', "\\textbackslash{}")
        .replace('&', "\\&")
        .replace('%', "\\%")
        .replace('$', "\\$")
        .replace('#', "\\#")
        .replace('_', "\\_")
        .replace('{', "\\{")
        .replace('}', "\\}")
        .replace('~', "\\textasciitilde{}")
        .replace('^', "\\textasciicircum{}")
}
