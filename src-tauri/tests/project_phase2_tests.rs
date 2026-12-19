use std::fs::File;
use std::io::Read;

use research_paper_scraper_lib::database::migrations::{
    get_schema_version, run_migrations, CURRENT_SCHEMA_VERSION,
};
use research_paper_scraper_lib::domain::project_phase2::*;
use research_paper_scraper_lib::domain::projects::*;
use research_paper_scraper_lib::repositories::{ProjectPhase2Repository, ProjectRepository};
use research_paper_scraper_lib::services::project_bundle::ProjectBundleService;
use research_paper_scraper_lib::services::topic_recommender::TopicRecommenderService;
use rusqlite::{params, Connection};
use zip::ZipArchive;

fn setup_db() -> Connection {
    let mut conn = Connection::open_in_memory().expect("in-memory sqlite open failed");
    conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    run_migrations(&mut conn).expect("migrations failed");
    conn
}

fn insert_test_paper(conn: &Connection, id: &str, title: &str) {
    let now = "2026-12-19T00:00:00Z";
    conn.execute(
        "INSERT INTO papers (id, title, abstract_text, source_name, created_at, updated_at)
         VALUES (?1, ?2, 'Test abstract', 'openalex', ?3, ?3)",
        params![id, title, now],
    )
    .expect("insert test paper failed");
}

#[test]
fn test_schema_v25_tables_and_legacy_null_preservation() {
    let conn = setup_db();
    let version = get_schema_version(&conn).expect("schema version read failed");
    assert_eq!(version, CURRENT_SCHEMA_VERSION);
    assert_eq!(version, 25);

    for table in [
        "project_research_profiles",
        "project_topic_candidates",
        "project_evidence_records",
        "project_experiment_records",
        "project_submissions",
    ] {
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                params![table],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(exists, 1, "Expected table {} to exist", table);
    }

    // Simulate legacy global matrix workspace with NULL project_id
    let now = "2026-12-19T00:00:00Z";
    conn.execute(
        "INSERT INTO matrix_workspaces (id, title, description, columns_json, created_at, updated_at)
         VALUES ('ws_legacy', 'Legacy Matrix', 'pre-phase-2', '[]', ?1, ?1)",
        params![now],
    )
    .unwrap();

    let global_ids =
        ProjectPhase2Repository::list_scoped_record_ids(&conn, "matrix_workspace", None)
            .expect("list global matrix ids failed");
    assert!(global_ids.contains(&"ws_legacy".to_string()));
}

#[test]
fn test_project_a_and_b_isolation_and_independent_screening() {
    let conn = setup_db();

    let proj_a = ProjectRepository::create_project(
        &conn,
        &CreateProjectInput {
            title: "Tamil text classification".to_string(),
            description: Some("Empirical NLP study".to_string()),
            objective: Some("Evaluate transformer baselines".to_string()),
            research_questions: None,
            hypotheses: None,
            expected_outcomes: None,
            primary_domain_id: Some("dom_cs".to_string()),
            subdomain_id: None,
            custom_domain_text: None,
            priority: Some("high".to_string()),
            start_date: None,
            target_deadline: None,
            template_type: Some("empirical_ml".to_string()),
            tags: Some(vec!["tamil".to_string()]),
            notes: None,
        },
    )
    .unwrap();

    let proj_b = ProjectRepository::create_project(
        &conn,
        &CreateProjectInput {
            title: "Review of learning analytics".to_string(),
            description: Some("Literature review".to_string()),
            objective: Some("Synthesize adoption barriers".to_string()),
            research_questions: None,
            hypotheses: None,
            expected_outcomes: None,
            primary_domain_id: Some("dom_cs".to_string()),
            subdomain_id: None,
            custom_domain_text: None,
            priority: Some("medium".to_string()),
            start_date: None,
            target_deadline: None,
            template_type: Some("literature_review".to_string()),
            tags: None,
            notes: None,
        },
    )
    .unwrap();

    // Persist Step 3 research profile on A only
    ProjectPhase2Repository::upsert_research_profile(
        &conn,
        &UpsertResearchProfileInput {
            project_id: proj_a.id.clone(),
            academic_level: Some("Graduate".to_string()),
            experience_level: Some("Intermediate".to_string()),
            programming_language: Some("Python".to_string()),
            available_duration_days: Some(90),
            available_hardware: Some("Consumer GPU".to_string()),
            dataset_availability: Some("Public datasets".to_string()),
            publication_goal: Some("Conference paper".to_string()),
            budget_tier: None,
            intended_output: Some("Research paper (optional venue)".to_string()),
        },
    )
    .unwrap();
    assert!(
        ProjectPhase2Repository::get_research_profile(&conn, &proj_a.id)
            .unwrap()
            .is_some()
    );
    assert!(
        ProjectPhase2Repository::get_research_profile(&conn, &proj_b.id)
            .unwrap()
            .is_none()
    );

    // Link same shared Library paper to both projects with independent screening
    insert_test_paper(&conn, "paper_shared_1", "Shared Benchmark Survey");
    ProjectRepository::link_paper_to_project(
        &conn,
        &proj_a.id,
        "paper_shared_1",
        Some("reference"),
        None,
    )
    .unwrap();
    ProjectRepository::link_paper_to_project(
        &conn,
        &proj_b.id,
        "paper_shared_1",
        Some("reference"),
        None,
    )
    .unwrap();
    ProjectPhase2Repository::update_paper_screening(&conn, &proj_a.id, "paper_shared_1", "include")
        .unwrap();
    ProjectPhase2Repository::update_paper_screening(&conn, &proj_b.id, "paper_shared_1", "exclude")
        .unwrap();

    let papers_a = ProjectRepository::list_project_papers(&conn, &proj_a.id).unwrap();
    let papers_b = ProjectRepository::list_project_papers(&conn, &proj_b.id).unwrap();
    assert_eq!(papers_a[0].screening_status, "include");
    assert_eq!(papers_b[0].screening_status, "exclude");

    // Evidence records isolated per project
    ProjectPhase2Repository::create_evidence(
        &conn,
        &CreateEvidenceInput {
            project_id: proj_a.id.clone(),
            paper_id: "paper_shared_1".to_string(),
            evidence_type: Some("exact_quote".to_string()),
            page_number: Some(4),
            section_label: Some("Results".to_string()),
            quoted_text: "F1 reached 0.89 on low-resource Tamil test set.".to_string(),
            interpretation: Some("Strong baseline reference.".to_string()),
            tags: Some(vec!["baseline".to_string()]),
            source_version: None,
        },
    )
    .unwrap();
    assert_eq!(
        ProjectPhase2Repository::list_evidence(&conn, &proj_a.id)
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        ProjectPhase2Repository::list_evidence(&conn, &proj_b.id)
            .unwrap()
            .len(),
        0
    );

    // Experiments isolated per project
    ProjectPhase2Repository::upsert_experiment(
        &conn,
        &UpsertExperimentInput {
            id: None,
            project_id: proj_a.id.clone(),
            task_id: None,
            title: "XLM-R baseline".to_string(),
            protocol_summary: Some("5-fold stratified CV".to_string()),
            dataset_name: Some("TamilMix".to_string()),
            parameters_json: Some("{\"lr\":2e-5}".to_string()),
            metrics_json: Some("{\"f1\":0.89}".to_string()),
            notes: None,
            status: Some("completed".to_string()),
        },
    )
    .unwrap();
    assert_eq!(
        ProjectPhase2Repository::list_experiments(&conn, &proj_a.id)
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        ProjectPhase2Repository::list_experiments(&conn, &proj_b.id)
            .unwrap()
            .len(),
        0
    );

    // Generic scoping table isolation (matrix_workspaces)
    let now = "2026-12-19T00:00:00Z";
    conn.execute(
        "INSERT INTO matrix_workspaces (id, title, description, columns_json, created_at, updated_at)
         VALUES ('ws_a', 'Matrix A', '', '[]', ?1, ?1), ('ws_b', 'Matrix B', '', '[]', ?1, ?1)",
        params![now],
    )
    .unwrap();
    ProjectPhase2Repository::bind_record_to_project(
        &conn,
        "matrix_workspace",
        "ws_a",
        Some(&proj_a.id),
    )
    .unwrap();
    ProjectPhase2Repository::bind_record_to_project(
        &conn,
        "matrix_workspace",
        "ws_b",
        Some(&proj_b.id),
    )
    .unwrap();
    assert_eq!(
        ProjectPhase2Repository::list_scoped_record_ids(
            &conn,
            "matrix_workspace",
            Some(&proj_a.id)
        )
        .unwrap(),
        vec!["ws_a".to_string()]
    );
    assert_eq!(
        ProjectPhase2Repository::list_scoped_record_ids(
            &conn,
            "matrix_workspace",
            Some(&proj_b.id)
        )
        .unwrap(),
        vec!["ws_b".to_string()]
    );

    // Submission evidence gate for `published` & `has_published_submission`
    let missing_ev = ProjectPhase2Repository::create_submission(
        &conn,
        &CreateSubmissionInput {
            project_id: proj_a.id.clone(),
            venue_id: None,
            venue_name: "ACL".to_string(),
            reference_code: None,
            submitted_at: None,
            status: Some("published".to_string()),
            decision_evidence: Some("   ".to_string()),
            manuscript_version: None,
            notes: None,
        },
    );
    assert!(missing_ev.is_err(), "Published without evidence must fail");

    ProjectPhase2Repository::create_submission(
        &conn,
        &CreateSubmissionInput {
            project_id: proj_a.id.clone(),
            venue_id: None,
            venue_name: "ACL".to_string(),
            reference_code: Some("ACL-2026-101".to_string()),
            submitted_at: Some("2026-12-10T00:00:00Z".to_string()),
            status: Some("accepted".to_string()),
            decision_evidence: None,
            manuscript_version: Some("v1".to_string()),
            notes: None,
        },
    )
    .unwrap();
    let details_accepted = ProjectRepository::get_project_with_details(&conn, &proj_a.id)
        .unwrap()
        .unwrap();
    assert!(
        !details_accepted.has_published_submission,
        "Accepted alone must not set has_published_submission"
    );

    ProjectPhase2Repository::create_submission(
        &conn,
        &CreateSubmissionInput {
            project_id: proj_a.id.clone(),
            venue_id: None,
            venue_name: "ACL".to_string(),
            reference_code: Some("ACL-2026-101".to_string()),
            submitted_at: Some("2026-12-18T00:00:00Z".to_string()),
            status: Some("published".to_string()),
            decision_evidence: Some("https://doi.org/10.18653/v1/2026.acl-short.1".to_string()),
            manuscript_version: Some("camera-ready".to_string()),
            notes: None,
        },
    )
    .unwrap();
    let details_pub = ProjectRepository::get_project_with_details(&conn, &proj_a.id)
        .unwrap()
        .unwrap();
    assert!(details_pub.has_published_submission);

    let details_b = ProjectRepository::get_project_with_details(&conn, &proj_b.id)
        .unwrap()
        .unwrap();
    assert!(!details_b.has_published_submission);
}

#[test]
fn test_topic_recommender_strips_hallucinated_dois() {
    let fetched = vec![TopicSupportingSource {
        title: "Real Survey of Tamil NLP".to_string(),
        doi: Some("10.1000/real-doi-1".to_string()),
        year: Some(2024),
        venue: Some("LREC".to_string()),
        url: None,
        source: Some("openalex".to_string()),
    }];

    let kept = TopicRecommenderService::filter_verified_sources(
        &fetched,
        &[
            "10.1000/real-doi-1".to_string(),
            "10.9999/hallucinated-doi".to_string(),
        ],
        &["Fake Nonexistent Paper".to_string()],
    );
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].doi.as_deref(), Some("10.1000/real-doi-1"));
}

#[test]
fn test_project_bundle_zip_export_contains_expected_files() {
    let conn = setup_db();
    let proj = ProjectRepository::create_project(
        &conn,
        &CreateProjectInput {
            title: "Bundle Export Check".to_string(),
            description: Some("Verifies local zip bundle".to_string()),
            objective: Some("Check manifest and files".to_string()),
            research_questions: None,
            hypotheses: None,
            expected_outcomes: None,
            primary_domain_id: None,
            subdomain_id: None,
            custom_domain_text: None,
            priority: None,
            start_date: None,
            target_deadline: None,
            template_type: Some("custom".to_string()),
            tags: None,
            notes: None,
        },
    )
    .unwrap();
    insert_test_paper(&conn, "p_zip_1", "Zip Export Paper");
    ProjectRepository::link_paper_to_project(&conn, &proj.id, "p_zip_1", Some("reference"), None)
        .unwrap();

    let tmp_path =
        std::env::temp_dir().join(format!("ir_bundle_test_{}.zip", uuid::Uuid::new_v4()));
    let path_str = tmp_path.to_string_lossy().to_string();

    let res = ProjectBundleService::export_project_bundle(&conn, &proj.id, &path_str)
        .expect("export_project_bundle failed");
    assert!(res.bytes_written > 0);
    assert_eq!(res.manifest.counts.linked_papers, 1);

    let file = File::open(&tmp_path).unwrap();
    let mut archive = ZipArchive::new(file).unwrap();
    let mut names = Vec::new();
    for i in 0..archive.len() {
        names.push(archive.by_index(i).unwrap().name().to_string());
    }
    for required in [
        "manifest.json",
        "README.txt",
        "project_brief.json",
        "project_brief.md",
        "tasks_and_milestones.json",
        "linked_papers.json",
        "linked_papers.bib",
        "evidence_records.json",
        "experiments.json",
        "submissions.json",
        "notes.md",
        "activity_log.json",
    ] {
        assert!(
            names.contains(&required.to_string()),
            "Missing {} in exported bundle ({:?})",
            required,
            names
        );
    }

    let mut bib = String::new();
    archive
        .by_name("linked_papers.bib")
        .unwrap()
        .read_to_string(&mut bib)
        .unwrap();
    assert!(bib.contains("Zip Export Paper"));

    let _ = std::fs::remove_file(&tmp_path);
}
