//! Complete Offline Project Export Bundle (.zip).
//! Packages all genuinely project-owned records into a single portable archive using
//! the existing `zip` crate. Performs zero network requests.

use std::fs::{self, File};
use std::io::Write;
use std::path::Path;

use chrono::Utc;
use rusqlite::Connection;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::domain::project_phase2::*;
use crate::errors::AppError;
use crate::repositories::{ProjectPhase2Repository, ProjectRepository, ScheduleRepository};

pub struct ProjectBundleService;

impl ProjectBundleService {
    fn write_entry(
        zip: &mut ZipWriter<File>,
        name: &str,
        opts: SimpleFileOptions,
        content: &str,
    ) -> Result<(), AppError> {
        zip.start_file(name, opts).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("ZIP entry error ({}): {}", name, e),
                false,
            )
        })?;
        zip.write_all(content.as_bytes()).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("ZIP write error ({}): {}", name, e),
                false,
            )
        })?;
        Ok(())
    }

    pub fn build_bibtex(papers: &[crate::domain::projects::ProjectPaper]) -> String {
        papers
            .iter()
            .enumerate()
            .map(|(idx, p)| {
                let first_author = p
                    .paper_authors
                    .first()
                    .map(|a| {
                        a.split_whitespace()
                            .last()
                            .unwrap_or("ref")
                            .chars()
                            .filter(|c| c.is_ascii_alphanumeric())
                            .collect::<String>()
                    })
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "ref".to_string());
                let year = p
                    .publication_year
                    .map(|y| y.to_string())
                    .unwrap_or_else(|| "nd".to_string());
                let key = format!("{}{}{}", first_author, year, idx + 1);
                let authors_joined = if p.paper_authors.is_empty() {
                    "Unknown".to_string()
                } else {
                    p.paper_authors.join(" and ")
                };
                let venue_line = p
                    .venue
                    .as_deref()
                    .filter(|v| !v.trim().is_empty())
                    .map(|v| format!("  journal = {{{}}},\n", v))
                    .unwrap_or_default();
                let year_line = p
                    .publication_year
                    .map(|y| format!("  year = {{{}}},\n", y))
                    .unwrap_or_default();
                format!(
                    "@article{{{},\n  title = {{{}}},\n  author = {{{}}},\n{}{}}}\n",
                    key, p.paper_title, authors_joined, venue_line, year_line
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub fn export_project_bundle(
        conn: &Connection,
        project_id: &str,
        output_path: &str,
    ) -> Result<ProjectBundleExportResult, AppError> {
        let details = ProjectRepository::get_project_with_details(conn, project_id)?
            .ok_or_else(|| AppError::coded("NOT_FOUND", "Project not found.", false))?;
        let p = &details.project;

        let profile = ProjectPhase2Repository::get_research_profile(conn, project_id)?;
        let tasks = ProjectRepository::list_tasks(conn, Some(project_id), None, None, None)?;
        let milestones = ProjectRepository::list_milestones(conn, project_id)?;
        let linked_papers = ProjectRepository::list_project_papers(conn, project_id)?;
        let evidence = ProjectPhase2Repository::list_evidence(conn, project_id)?;
        let experiments = ProjectPhase2Repository::list_experiments(conn, project_id)?;
        let submissions = ProjectPhase2Repository::list_submissions(conn, project_id)?;
        let activity = ProjectRepository::list_project_activity(conn, project_id, Some(200))?;
        let has_existing_schedule: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM project_schedule_settings WHERE project_id = ?1)",
                rusqlite::params![project_id],
                |r| r.get(0),
            )
            .unwrap_or(false);
        let schedule_settings = if has_existing_schedule {
            ScheduleRepository::get_or_init_settings(conn, project_id).ok()
        } else {
            None
        };
        let has_cpm_schedule = schedule_settings.is_some();

        let out = Path::new(output_path);
        if let Some(parent) = out.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| {
                    AppError::coded(
                        "EXPORT_FAILED",
                        format!("Cannot create export directory: {}", e),
                        false,
                    )
                })?;
            }
        }

        let file = File::create(out).map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Cannot create ZIP file: {}", e),
                false,
            )
        })?;
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        let mut files = vec![
            "manifest.json".to_string(),
            "README.txt".to_string(),
            "project_brief.json".to_string(),
            "project_brief.md".to_string(),
            "tasks_and_milestones.json".to_string(),
            "linked_papers.json".to_string(),
            "linked_papers.bib".to_string(),
            "evidence_records.json".to_string(),
            "experiments.json".to_string(),
            "submissions.json".to_string(),
            "notes.md".to_string(),
            "activity_log.json".to_string(),
        ];
        if profile.is_some() {
            files.push("research_profile.json".to_string());
        }
        if has_cpm_schedule {
            files.push("cpm_schedule_settings.json".to_string());
        }

        let manifest = ProjectBundleManifest {
            bundle_version: "1.0.0".to_string(),
            exported_at: Utc::now().to_rfc3339(),
            project_id: p.id.clone(),
            project_title: p.title.clone(),
            files: files.clone(),
            counts: ProjectBundleCounts {
                tasks: tasks.len(),
                milestones: milestones.len(),
                linked_papers: linked_papers.len(),
                evidence_records: evidence.len(),
                experiments: experiments.len(),
                submissions: submissions.len(),
                activity_events: activity.len(),
                has_cpm_schedule,
            },
        };

        let brief_md = format!(
            "# {}\n\n- **Status:** {}\n- **Priority:** {}\n- **Domain:** {}\n- **Start Date:** {}\n- **Target Deadline:** {}\n\n## Objective\n{}\n\n## Background / Description\n{}\n\n## Research Questions\n{}\n\n## Hypotheses\n{}\n\n## Expected Outcomes\n{}\n",
            p.title,
            p.status,
            p.priority,
            details
                .primary_domain_name
                .as_deref()
                .or(p.custom_domain_text.as_deref())
                .unwrap_or("Unspecified"),
            p.start_date.as_deref().unwrap_or("Not set"),
            p.target_deadline.as_deref().unwrap_or("Not set"),
            p.objective.as_deref().unwrap_or("None"),
            p.description.as_deref().unwrap_or("None"),
            p.research_questions.as_deref().unwrap_or("None"),
            p.hypotheses.as_deref().unwrap_or("None"),
            p.expected_outcomes.as_deref().unwrap_or("None"),
        );

        let readme = format!(
            "Infinity Researcher — Project Export Bundle\nProject: {}\nExported: {}\n\nThis archive contains your structured project records exported locally (zero cloud calls).\nGlobal Library PDF files are referenced by metadata and BibTeX in linked_papers.bib.\n",
            p.title, manifest.exported_at
        );

        Self::write_entry(
            &mut zip,
            "manifest.json",
            opts,
            &serde_json::to_string_pretty(&manifest)?,
        )?;
        Self::write_entry(&mut zip, "README.txt", opts, &readme)?;
        Self::write_entry(
            &mut zip,
            "project_brief.json",
            opts,
            &serde_json::to_string_pretty(&details)?,
        )?;
        Self::write_entry(&mut zip, "project_brief.md", opts, &brief_md)?;
        Self::write_entry(
            &mut zip,
            "tasks_and_milestones.json",
            opts,
            &serde_json::to_string_pretty(&serde_json::json!({
                "tasks": tasks,
                "milestones": milestones,
            }))?,
        )?;
        Self::write_entry(
            &mut zip,
            "linked_papers.json",
            opts,
            &serde_json::to_string_pretty(&linked_papers)?,
        )?;
        Self::write_entry(
            &mut zip,
            "linked_papers.bib",
            opts,
            &Self::build_bibtex(&linked_papers),
        )?;
        Self::write_entry(
            &mut zip,
            "evidence_records.json",
            opts,
            &serde_json::to_string_pretty(&evidence)?,
        )?;
        Self::write_entry(
            &mut zip,
            "experiments.json",
            opts,
            &serde_json::to_string_pretty(&experiments)?,
        )?;
        Self::write_entry(
            &mut zip,
            "submissions.json",
            opts,
            &serde_json::to_string_pretty(&submissions)?,
        )?;
        Self::write_entry(&mut zip, "notes.md", opts, p.notes.as_deref().unwrap_or(""))?;
        Self::write_entry(
            &mut zip,
            "activity_log.json",
            opts,
            &serde_json::to_string_pretty(&activity)?,
        )?;

        if let Some(prof) = &profile {
            Self::write_entry(
                &mut zip,
                "research_profile.json",
                opts,
                &serde_json::to_string_pretty(prof)?,
            )?;
        }
        if let Some(sched) = &schedule_settings {
            Self::write_entry(
                &mut zip,
                "cpm_schedule_settings.json",
                opts,
                &serde_json::to_string_pretty(sched)?,
            )?;
        }

        zip.finish().map_err(|e| {
            AppError::coded(
                "EXPORT_FAILED",
                format!("Failed to finalize ZIP archive: {}", e),
                false,
            )
        })?;

        let bytes_written = fs::metadata(out).map(|m| m.len()).unwrap_or(0);
        Ok(ProjectBundleExportResult {
            output_path: output_path.to_string(),
            bytes_written,
            manifest,
        })
    }
}
