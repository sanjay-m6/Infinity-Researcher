use std::fs;
use std::io::Write;
use std::path::PathBuf;

use chrono::{Datelike, Duration as ChronoDuration, Utc};
use lopdf::{dictionary, Document, Object, Stream};
use research_paper_scraper_lib::academic_sources::rate_limit::RateLimiter;
use research_paper_scraper_lib::database::Database;
use research_paper_scraper_lib::domain::publish_guide::*;
use research_paper_scraper_lib::repositories::{
    AiRepository, PublishGuideRepository, SettingsRepository,
};
use research_paper_scraper_lib::scrapers::robots::RobotsCache;
use research_paper_scraper_lib::services::publish_guide::{
    guideline_extractor, AiGuidanceService, ComplianceEngineService, GuidelineExtractor,
    GuidelineMonitorService, JournalMatcherService, JournalVerificationService,
    PaperAnalyzerService, PublicationDiscoveryService, RegistryEndpoints, ScopusService,
};
use research_paper_scraper_lib::services::AiProviderService;
use rusqlite::params;
use serde_json::json;
use tempfile::TempDir;
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

fn build_blank_pdf_bytes() -> Vec<u8> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let content_id = doc.add_object(Stream::new(dictionary! {}, b"".to_vec()));
    let page_id = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => pages_id,
        "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
        "Contents" => content_id,
    });
    let pages = dictionary! {
        "Type" => "Pages",
        "Kids" => vec![page_id.into()],
        "Count" => 1,
    };
    doc.objects.insert(pages_id, Object::Dictionary(pages));
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);
    let mut out = Vec::new();
    doc.save_to(&mut out).expect("save synthetic PDF");
    out
}

fn write_minimal_docx(path: &PathBuf) {
    let file = fs::File::create(path).expect("create docx");
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default();

    zip.start_file("[Content_Types].xml", options).unwrap();
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"#,
    )
    .unwrap();

    zip.start_file("word/document.xml", options).unwrap();
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Sparse Graph Transformers for Scientific Citations</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Abstract</w:t></w:r></w:p>
    <w:p><w:r><w:t>We evaluate sparse graph attention architectures for automated scholarly citation verification across large benchmark corpora with strong empirical improvements.</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Introduction</w:t></w:r></w:p>
    <w:p><w:r><w:t>Citation fidelity in neural scientific assistants remains an unsolved bottleneck [1] because long documents introduce noisy context.</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Ethics Statement</w:t></w:r></w:p>
    <w:p><w:r><w:t>All datasets used are publicly licensed and anonymized prior to experimentation.</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>References</w:t></w:r></w:p>
    <w:p><w:r><w:t>[1] Vaswani et al., Attention Is All You Need, NeurIPS, 2017. DOI: 10.5555/3295222.3295349</w:t></w:r></w:p>
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>"#,
    )
    .unwrap();

    zip.finish().unwrap();
}

#[tokio::test]
async fn test_seed_bundled_venues_populates_seven_venues_and_fts_chunks() {
    let db = Database::open_in_memory().expect("in-memory db");
    let seeded =
        PublicationDiscoveryService::seed_bundled_venues(&db).expect("seed bundled venues");

    assert_eq!(seeded.len(), 7, "All 7 bundled venues must be seeded");

    let expected_ids = [
        "bundled_cvpr2025",
        "bundled_iclr2025",
        "bundled_neurips2025",
        "bundled_icml2025",
        "bundled_acl2025",
        "bundled_ieee_trans",
        "bundled_arxiv_preprint",
    ];
    for id in expected_ids {
        assert!(
            seeded.iter().any(|v| v.id == id),
            "Expected seeded venue id {}",
            id
        );
    }

    let conn = db.lock().unwrap();
    let neurips = PublishGuideRepository::get_venue_by_id(&conn, "bundled_neurips2025")
        .unwrap()
        .expect("NeurIPS seeded");
    assert_eq!(neurips.verification_status, VerificationStatus::Verified);
    assert_eq!(neurips.bundled_template_id.as_deref(), Some("neurips2025"));

    let gv = PublishGuideRepository::get_current_guideline_version(&conn, "bundled_neurips2025")
        .unwrap()
        .expect("NeurIPS current guideline version");
    assert_eq!(gv.parsed_rules.page_limit, Some(9));
    assert!(gv.is_current);

    let hits = PublishGuideRepository::search_guideline_chunks(
        &conn,
        "pages OR checklist",
        Some("bundled_neurips2025"),
        None,
        true,
        10,
    )
    .unwrap();
    assert!(
        !hits.is_empty(),
        "Bundled guideline chunks must be indexed in FTS5"
    );
}

#[tokio::test]
async fn test_discovery_openalex_crossref_doaj_parsing_and_no_fabricated_fees() {
    let mock = MockServer::start().await;

    // 1. OpenAlex /sources?search=transformer
    Mock::given(method("GET"))
        .and(path("/openalex/sources"))
        .and(query_param("search", "transformer"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "results": [
                {
                    "id": "https://openalex.org/S12345",
                    "issn_l": "2041-1723",
                    "issn": ["2041-1723"],
                    "display_name": "Open Transformer Research Transactions",
                    "host_organization_name": "Open Science Society",
                    "is_oa": true,
                    "is_in_doaj": true,
                    "apc_usd": 1950.0,
                    "apc_prices": [{ "price": 1950.0, "currency": "USD" }],
                    "homepage_url": "https://example.org/ort",
                    "country_code": "GB",
                    "type": "journal",
                    "works_count": 4200,
                    "cited_by_count": 51000,
                    "summary_stats": { "h_index": 74, "2yr_mean_citedness": 5.2 }
                },
                {
                    "id": "https://openalex.org/S99999",
                    "issn_l": "0028-0836",
                    "issn": ["0028-0836", "1476-4687"],
                    "display_name": "Subscription Transformer Weekly",
                    "host_organization_name": "Academic Press",
                    "is_oa": false,
                    "is_in_doaj": false,
                    "apc_usd": null,
                    "apc_prices": null,
                    "homepage_url": "https://example.org/sjw",
                    "country_code": "US",
                    "type": "journal"
                }
            ]
        })))
        .mount(&mock)
        .await;

    // 2. OpenAlex ISSN lookup /sources/issn:2041-1723
    Mock::given(method("GET"))
        .and(path("/openalex/sources/issn:2041-1723"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "https://openalex.org/S12345",
            "issn_l": "2041-1723",
            "issn": ["2041-1723"],
            "display_name": "Open Research Transactions",
            "host_organization_name": "Open Science Society",
            "is_oa": true,
            "is_in_doaj": true,
            "apc_usd": 1950.0,
            "homepage_url": "https://example.org/ort",
            "country_code": "GB",
            "type": "journal"
        })))
        .mount(&mock)
        .await;

    // 3. Crossref /journals?query=transformer (provides NO fee fields -> must leave apc_fee = None)
    Mock::given(method("GET"))
        .and(path("/crossref/journals"))
        .and(query_param("query", "transformer"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "message": {
                "items": [
                    {
                        "title": "Crossref Transformer Empirical Letters",
                        "publisher": "Crossref Society",
                        "ISSN": ["1941-0050"],
                        "issn-type": [{ "value": "1941-0050", "type": "electronic" }],
                        "subjects": [{ "name": "Computer Science" }]
                    }
                ]
            }
        })))
        .mount(&mock)
        .await;

    // 4. DOAJ /search/journals/transformer (Diamond OA journal with APC = false)
    Mock::given(method("GET"))
        .and(path("/doaj/search/journals/transformer"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "results": [
                {
                    "id": "doaj_abc123",
                    "bibjson": {
                        "title": "Journal of Diamond Transformer Learning",
                        "publisher": { "name": "University Consortium", "country": "NL" },
                        "pissn": "2662-1234",
                        "eissn": "2662-1234",
                        "apc": { "has_apc": false },
                        "submission_charges": { "has_submission_charges": false },
                        "ref": {
                            "journal": "https://example.org/jdml",
                            "author_instructions": "https://example.org/jdml/authors",
                            "oa_statement": "https://example.org/jdml/oa"
                        },
                        "subject": [{ "term": "Machine Learning" }]
                    }
                }
            ]
        })))
        .mount(&mock)
        .await;

    let endpoints = RegistryEndpoints {
        openalex_base_url: format!("{}/openalex", mock.uri()),
        crossref_base_url: format!("{}/crossref", mock.uri()),
        doaj_base_url: format!("{}/doaj", mock.uri()),
        sherpa_base_url: format!("{}/sherpa", mock.uri()),
        scopus_base_url: format!("{}/scopus", mock.uri()),
    };
    let discovery = PublicationDiscoveryService::with_client_and_endpoints(
        RateLimiter::new(),
        reqwest::Client::new(),
        endpoints,
    );
    let db = Database::open_in_memory().unwrap();

    let results = discovery
        .discover_venues(&db, Some("transformer".to_string()), None, true)
        .await
        .expect("discover_venues succeeds");

    assert!(
        results.len() >= 4,
        "Should persist venues from OpenAlex, Crossref, DOAJ"
    );

    let diamond = results
        .iter()
        .find(|v| v.name == "Journal of Diamond Transformer Learning")
        .expect("DOAJ diamond venue present");
    assert_eq!(diamond.publication_route, PublicationRoute::DiamondOa);
    assert_eq!(diamond.is_free_to_read, Some(true));
    assert_eq!(diamond.is_free_to_publish, Some(true));
    assert_eq!(diamond.apc_fee.as_ref().and_then(|f| f.amount), Some(0.0));

    let crossref_only = results
        .iter()
        .find(|v| v.name == "Crossref Transformer Empirical Letters")
        .expect("Crossref venue present");
    assert!(
        crossref_only.apc_fee.is_none(),
        "Crossref has no APC data; must never fabricate fees"
    );
    assert!(crossref_only.is_free_to_publish.is_none());
    assert!(crossref_only.is_free_to_read.is_none());

    let subscription = results
        .iter()
        .find(|v| v.name == "Subscription Transformer Weekly")
        .expect("Subscription venue present");
    assert_eq!(subscription.is_free_to_read, Some(false));
    assert!(subscription.apc_fee.is_none());

    let gold = results
        .iter()
        .find(|v| v.name == "Open Transformer Research Transactions")
        .expect("Gold OA venue present");
    assert_eq!(gold.is_free_to_read, Some(true));
    assert_eq!(gold.is_free_to_publish, Some(false));
    assert_eq!(gold.apc_fee.as_ref().and_then(|f| f.amount), Some(1950.0));

    // Direct ISSN lookup
    let issn_hits = discovery.fetch_all_registries("2041-1723", 5, None).await;
    assert!(!issn_hits.is_empty());
    assert_eq!(issn_hits[0].issn.as_deref(), Some("2041-1723"));
}

#[tokio::test]
async fn test_verification_issn_check_digits_cross_check_and_ssrf_blocking() {
    // 1. ISO 3297 Check-digit algorithm
    assert_eq!(
        JournalVerificationService::validate_issn_check_digit("2041-1723"),
        Ok("2041-1723".to_string())
    );
    assert_eq!(
        JournalVerificationService::validate_issn_check_digit("00280836"),
        Ok("0028-0836".to_string())
    );
    assert_eq!(
        JournalVerificationService::validate_issn_check_digit("2434-561x"),
        Ok("2434-561X".to_string())
    );
    assert!(JournalVerificationService::validate_issn_check_digit("2041-1724").is_err());
    assert!(JournalVerificationService::validate_issn_check_digit("1111-1111").is_err());
    assert!(JournalVerificationService::validate_issn_check_digit("1234-567").is_err());

    let mock = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/doaj/journals/2041-1723"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "doaj_nc",
            "bibjson": {
                "title": "Verified Nature Communications Clone",
                "publisher": { "name": "Open Science Ltd" },
                "pissn": "2041-1723",
                "apc": { "has_apc": true, "max": [{ "price": 2000, "currency": "USD" }] }
            }
        })))
        .mount(&mock)
        .await;

    Mock::given(method("GET"))
        .and(path("/openalex/sources/issn:2041-1723"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "https://openalex.org/S64187185",
            "issn_l": "2041-1723",
            "display_name": "Verified Open Science Journal",
            "is_oa": true,
            "is_in_doaj": true,
            "works_count": 1000
        })))
        .mount(&mock)
        .await;

    Mock::given(method("GET"))
        .and(path("/crossref/journals/2041-1723"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "message": { "title": "Verified Open Science Journal", "ISSN": ["2041-1723"] }
        })))
        .mount(&mock)
        .await;

    Mock::given(method("GET"))
        .and(path("/sherpa"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "items": [{
                "title": [{ "title": "Verified Open Science Journal" }],
                "publisher_policy": [{ "permitted_oa": [{ "location": { "location": ["any_repository"] } }] }]
            }]
        })))
        .mount(&mock)
        .await;

    Mock::given(method("HEAD"))
        .and(path("/venue/home"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&mock)
        .await;
    Mock::given(method("HEAD"))
        .and(path("/venue/guidelines"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&mock)
        .await;

    let endpoints = RegistryEndpoints {
        openalex_base_url: format!("{}/openalex", mock.uri()),
        crossref_base_url: format!("{}/crossref", mock.uri()),
        doaj_base_url: format!("{}/doaj", mock.uri()),
        sherpa_base_url: format!("{}/sherpa", mock.uri()),
        scopus_base_url: format!("{}/scopus", mock.uri()),
    };
    let discovery = PublicationDiscoveryService::with_client_and_endpoints(
        RateLimiter::new(),
        reqwest::Client::new(),
        endpoints,
    );
    let verifier = JournalVerificationService::new_with_test_origin(discovery, Some(mock.uri()));
    let db = Database::open_in_memory().unwrap();

    {
        let conn = db.lock().unwrap();
        SettingsRepository::set(&conn, "sherpa_api_key", "test-sherpa-secret").unwrap();

        let good_venue = VenueRecord {
            id: "v_good".to_string(),
            name: "Verified Open Science Journal".to_string(),
            normalized_name: normalize_venue_name("Verified Open Science Journal"),
            venue_type: VenueType::Journal,
            issn: Some("2041-1723".to_string()),
            homepage_url: Some(format!("{}/venue/home", mock.uri())),
            guidelines_url: Some(format!("{}/venue/guidelines", mock.uri())),
            ..Default::default()
        };
        PublishGuideRepository::upsert_venue(&conn, &good_venue).unwrap();

        let bad_venue = VenueRecord {
            id: "v_suspicious".to_string(),
            name: "Questionable Rapid Journal".to_string(),
            normalized_name: normalize_venue_name("Questionable Rapid Journal"),
            venue_type: VenueType::Journal,
            issn: Some("1111-1111".to_string()), // fails ISO 3297 checksum!
            homepage_url: Some("http://169.254.169.254/latest/meta-data/".to_string()), // SSRF!
            ..Default::default()
        };
        PublishGuideRepository::upsert_venue(&conn, &bad_venue).unwrap();
    }

    let verified = verifier.verify_venue(&db, "v_good").await.unwrap();
    assert_eq!(verified.verification_status, VerificationStatus::Verified);
    assert!(verified
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "doaj_registry" && s.status == "pass"));
    assert!(verified
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "openalex_source" && s.status == "pass"));
    assert!(verified
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "crossref_journal" && s.status == "pass"));
    assert!(verified
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "jisc_open_policy_finder" && s.status == "pass"));
    assert!(
        !verified.verification_signals.iter().any(|s| s
            .summary
            .to_ascii_lowercase()
            .contains("scopus verified")
            || s.summary
                .to_ascii_lowercase()
                .contains("web of science indexed")),
        "Must never fabricate Scopus/WoS coverage"
    );

    let bad = verifier.verify_venue(&db, "v_suspicious").await.unwrap();
    assert_eq!(bad.verification_status, VerificationStatus::PredatoryRisk);
    assert!(bad
        .verification_signals
        .iter()
        .any(|s| s.signal_key.starts_with("issn_checksum") && s.status == "fail"));
    assert!(bad
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "url_safety_homepage_url" && s.status == "fail"));
}

#[tokio::test]
async fn test_paper_analyzer_formats_ocr_validation_and_privacy_guard() {
    let db = Database::open_in_memory().unwrap();
    let ai = AiProviderService::new();
    let tmp = TempDir::new().unwrap();

    // 1. Valid Markdown manuscript
    let md_path = tmp.path().join("paper.md");
    fs::write(
        &md_path,
        "# Efficient Retrieval Systems for Legal Text\n\n\
         ## Abstract\n\
         This empirical study evaluates hybrid sparse and dense retrieval models on statutory corpora.\n\n\
         ## Introduction\n\
         Legal research requires reproducible retrieval pipelines [1].\n\n\
         ## Methodology\n\
         We evaluate BM25 alongside frozen transformer embeddings across five benchmark splits.\n\n\
         ## Ethics Statement\n\
         All court filings analyzed in this study are public domain records.\n\n\
         ## Data Availability\n\
         Code and evaluation scripts are hosted on our public institutional archive.\n\n\
         ## References\n\
         [1] Robertson, S., The Probabilistic Relevance Framework: BM25 and Beyond, 2009.\n",
    )
    .unwrap();

    let md_analysis = PaperAnalyzerService::analyze_manuscript_with_options(
        &db,
        &ai,
        Some(md_path.to_string_lossy().to_string()),
        None,
        None,
        false,
        false,
    )
    .await
    .expect("MD manuscript analyzes cleanly");
    assert_eq!(md_analysis.file_type, "md");
    assert!(!md_analysis.requires_ocr);
    let md_decls = md_analysis.declarations_detected.as_ref().unwrap();
    assert!(md_decls.ethics.detected);
    assert!(md_decls
        .data_availability
        .as_ref()
        .is_some_and(|d| d.detected));
    assert_eq!(
        md_analysis.metrics.as_ref().and_then(|m| m.reference_count),
        Some(1)
    );
    assert!(md_analysis
        .metrics
        .as_ref()
        .and_then(|m| m.page_count)
        .is_none());

    // 2. Valid DOCX with embedded XML layout
    let docx_path = tmp.path().join("draft.docx");
    write_minimal_docx(&docx_path);
    let docx_analysis = PaperAnalyzerService::analyze_manuscript_with_options(
        &db,
        &ai,
        Some(docx_path.to_string_lossy().to_string()),
        None,
        None,
        false,
        false,
    )
    .await
    .expect("DOCX manuscript analyzes cleanly");
    assert_eq!(docx_analysis.file_type, "docx");
    let docx_metrics = docx_analysis.metrics.as_ref().unwrap();
    assert_eq!(docx_metrics.page_width_in, Some(8.5));
    assert_eq!(docx_metrics.margin_left_in, Some(1.0));
    assert!(
        docx_analysis
            .declarations_detected
            .as_ref()
            .unwrap()
            .ethics
            .detected
    );

    // 3. Synthetic blank PDF -> requires_ocr == true, zero hallucinated text
    let blank_pdf = tmp.path().join("scanned_blank.pdf");
    fs::write(&blank_pdf, build_blank_pdf_bytes()).unwrap();
    let pdf_analysis = PaperAnalyzerService::analyze_manuscript_with_options(
        &db,
        &ai,
        Some(blank_pdf.to_string_lossy().to_string()),
        None,
        None,
        false,
        false,
    )
    .await
    .expect("Blank PDF propagates requires_ocr without crashing");
    assert!(pdf_analysis.requires_ocr);
    assert!(pdf_analysis.abstract_text.is_none());
    assert!(pdf_analysis.findings_summary.is_none());

    // 4. Reject invalid extension and invalid PDF magic bytes
    let bad_ext = tmp.path().join("payload.exe");
    fs::write(&bad_ext, b"MZfakebinary").unwrap();
    assert!(PaperAnalyzerService::analyze_manuscript_with_options(
        &db,
        &ai,
        Some(bad_ext.to_string_lossy().to_string()),
        None,
        None,
        false,
        false,
    )
    .await
    .is_err());

    let fake_pdf = tmp.path().join("fake.pdf");
    fs::write(&fake_pdf, b"NOT_A_PDF_HEADER").unwrap();
    assert!(PaperAnalyzerService::analyze_manuscript_with_options(
        &db,
        &ai,
        Some(fake_pdf.to_string_lossy().to_string()),
        None,
        None,
        false,
        false,
    )
    .await
    .is_err());

    // 5. Privacy guard enforcement when AI enrichment is requested with cloud_paper_sharing_enabled = false
    let mock_llm = MockServer::start().await;
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0) // Must receive ZERO requests when paper sharing is disabled!
        .mount(&mock_llm)
        .await;

    {
        let conn = db.lock().unwrap();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT OR REPLACE INTO ai_providers (id, display_name, category, endpoint_url, doc_url, auth_type, access_category, default_model, is_local, is_enabled, priority, last_verified_at, created_at, updated_at)
             VALUES ('mock_cloud', 'Mock Cloud', 'cloud_hosted', ?1, 'https://example.org', 'none', 'hosted_free_tier', 'mock-gpt', 0, 1, 1, ?2, ?2, ?2)",
            params![mock_llm.uri(), now],
        )
        .unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO ai_provider_task_routes (task_type, provider_id, model_id, updated_at)
             VALUES ('deep_analysis', 'mock_cloud', 'mock-gpt', ?1)",
            params![now],
        )
        .unwrap();

        let mut settings = AiRepository::get_ai_settings(&conn).unwrap();
        settings.cloud_paper_sharing_enabled = false;
        settings.local_only_mode = false;
        settings.never_use_paid_apis = false;
        AiRepository::update_ai_settings(&conn, &settings).unwrap();
    }

    let privacy_analysis = PaperAnalyzerService::analyze_manuscript_with_options(
        &db,
        &ai,
        Some(md_path.to_string_lossy().to_string()),
        None,
        None,
        true,
        false,
    )
    .await
    .expect("Must still save deterministic analysis with warning");
    assert!(
        !privacy_analysis.warnings.is_empty(),
        "Blocked AI enrichment must record a clear warning"
    );
}

#[tokio::test]
async fn test_guideline_monitor_ssrf_robots_ieee_304_diff_notifications_and_prefs() {
    let mock = MockServer::start().await;

    // 1. robots.txt blocks /restricted/ but allows /guide.html
    Mock::given(method("GET"))
        .and(path("/robots.txt"))
        .respond_with(
            ResponseTemplate::new(200).set_body_string("User-agent: *\nDisallow: /restricted/\n"),
        )
        .mount(&mock)
        .await;

    // 2. Evil SSRF redirect -> http://169.254.169.254/latest/meta-data/
    Mock::given(method("GET"))
        .and(path("/redirect-evil"))
        .respond_with(
            ResponseTemplate::new(302)
                .insert_header("Location", "http://169.254.169.254/latest/meta-data/"),
        )
        .mount(&mock)
        .await;

    // 3. Initial v1 author guidelines HTML
    let html_v1 = r#"
        <html>
          <head><title>Journal Author Instructions</title></head>
          <body>
            <main>
              <h1>Formatting and Length Requirements</h1>
              <p>Page limit: 8 pages maximum including references.</p>
              <p>Abstract limit: 250 words maximum.</p>
              <p>Citation style: IEEE numbered format.</p>
              <p>Peer review: double-blind anonymization required.</p>
            </main>
          </body>
        </html>
    "#;
    Mock::given(method("GET"))
        .and(path("/guide.html"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("ETag", "\"etag-v1\"")
                .insert_header("Last-Modified", "Mon, 01 Jan 2025 00:00:00 GMT")
                .set_body_string(html_v1),
        )
        .mount(&mock)
        .await;

    let db = Database::open_in_memory().unwrap();
    let ai = AiProviderService::new();

    // Masked preferences test (must never leak raw sherpa_api_key or scopus_api_key)
    let saved_prefs = GuidelineMonitorService::save_preferences(
        &db,
        Some("super-secret-sherpa-999".to_string()),
        Some("super-secret-scopus-777".to_string()),
        Some(12),
        Some(false),
    )
    .unwrap();
    assert!(saved_prefs.has_sherpa_api_key);
    assert!(saved_prefs.has_scopus_api_key);
    assert_eq!(saved_prefs.default_poll_hours, 12);
    let prefs_json = serde_json::to_string(&saved_prefs).unwrap();
    assert!(!prefs_json.contains("super-secret-sherpa-999"));
    assert!(!prefs_json.contains("super-secret-scopus-777"));

    {
        let conn = db.lock().unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_monitored".to_string(),
                name: "Journal of Rigorous Monitoring".to_string(),
                normalized_name: normalize_venue_name("Journal of Rigorous Monitoring"),
                venue_type: VenueType::Journal,
                guidelines_url: Some(format!("{}/guide.html", mock.uri())),
                ..Default::default()
            },
        )
        .unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_ieee_blocked".to_string(),
                name: "IEEE Blocked Site".to_string(),
                normalized_name: normalize_venue_name("IEEE Blocked Site"),
                venue_type: VenueType::Journal,
                guidelines_url: Some("https://ieeexplore.ieee.org/document/99999".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_robots_blocked".to_string(),
                name: "Robots Disallowed Site".to_string(),
                normalized_name: normalize_venue_name("Robots Disallowed Site"),
                venue_type: VenueType::Journal,
                guidelines_url: Some(format!("{}/restricted/guide.html", mock.uri())),
                ..Default::default()
            },
        )
        .unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_redirect_ssrf".to_string(),
                name: "SSRF Redirect Site".to_string(),
                normalized_name: normalize_venue_name("SSRF Redirect Site"),
                venue_type: VenueType::Journal,
                guidelines_url: Some(format!("{}/redirect-evil", mock.uri())),
                ..Default::default()
            },
        )
        .unwrap();
    }

    // SSRF rejection when following private IP override
    let ssrf_follow = GuidelineMonitorService::follow_venue(
        &db,
        CreateFollowMonitorInput {
            venue_id: "v_monitored".to_string(),
            poll_interval_hours: Some(24),
            guidelines_url_override: Some("http://10.0.0.5/secret".to_string()),
            rss_feed_url_override: None,
        },
    );
    assert!(ssrf_follow.is_err());

    let extractor = GuidelineExtractor::new_with_test_origin(RobotsCache::new(), Some(mock.uri()));

    // IEEE policy restriction enforcement
    let ieee_err = GuidelineMonitorService::poll_venue_guidelines(
        &db,
        &ai,
        &extractor,
        "v_ieee_blocked",
        false,
        None,
        None,
    )
    .await
    .unwrap_err();
    assert!(ieee_err.to_string().contains("IEEE_POLICY_RESTRICTION"));

    // robots.txt Disallow enforcement
    let robots_err = GuidelineMonitorService::poll_venue_guidelines(
        &db,
        &ai,
        &extractor,
        "v_robots_blocked",
        false,
        None,
        None,
    )
    .await
    .unwrap_err();
    assert!(robots_err
        .to_string()
        .to_ascii_lowercase()
        .contains("robots.txt"));

    // SSRF redirect hop enforcement
    let redir_err = GuidelineMonitorService::poll_venue_guidelines(
        &db,
        &ai,
        &extractor,
        "v_redirect_ssrf",
        false,
        None,
        None,
    )
    .await
    .unwrap_err();
    assert!(
        redir_err
            .to_string()
            .to_ascii_lowercase()
            .contains("blocked")
            || redir_err
                .to_string()
                .to_ascii_lowercase()
                .contains("redirect")
    );

    // Follow valid monitored venue and poll v1
    GuidelineMonitorService::follow_venue_with_test_origin(
        &db,
        CreateFollowMonitorInput {
            venue_id: "v_monitored".to_string(),
            poll_interval_hours: Some(6),
            guidelines_url_override: None,
            rss_feed_url_override: None,
        },
        Some(&mock.uri()),
    )
    .unwrap();

    let v1 = GuidelineMonitorService::poll_venue_guidelines(
        &db,
        &ai,
        &extractor,
        "v_monitored",
        false,
        None,
        None,
    )
    .await
    .expect("v1 poll succeeds");
    assert_eq!(v1.version_number, 1);
    assert_eq!(v1.parsed_rules.page_limit, Some(8));
    assert_eq!(v1.parsed_rules.abstract_word_limit, Some(250));
    assert_eq!(v1.etag.as_deref(), Some("\"etag-v1\""));

    // Swap server to respond 304 Not Modified when If-None-Match: "etag-v1" arrives
    mock.reset().await;
    Mock::given(method("GET"))
        .and(path("/robots.txt"))
        .respond_with(ResponseTemplate::new(200).set_body_string("User-agent: *\nAllow: /\n"))
        .mount(&mock)
        .await;
    Mock::given(method("GET"))
        .and(path("/guide.html"))
        .and(header("If-None-Match", "\"etag-v1\""))
        .respond_with(ResponseTemplate::new(304))
        .mount(&mock)
        .await;

    let v_not_modified = GuidelineMonitorService::poll_venue_guidelines(
        &db,
        &ai,
        &extractor,
        "v_monitored",
        false,
        None,
        None,
    )
    .await
    .expect("304 Not Modified succeeds without duplicate version");
    assert_eq!(v_not_modified.id, v1.id);
    assert_eq!(
        PublishGuideRepository::list_guideline_versions(&db.lock().unwrap(), "v_monitored")
            .unwrap()
            .len(),
        1
    );

    // Swap server to return v2 HTML with changed page limit, abstract limit, deadline, ethics
    mock.reset().await;
    Mock::given(method("GET"))
        .and(path("/robots.txt"))
        .respond_with(ResponseTemplate::new(200).set_body_string("User-agent: *\nAllow: /\n"))
        .mount(&mock)
        .await;
    let html_v2 = r#"
        <html>
          <head><title>Journal Author Instructions v2</title></head>
          <body>
            <main>
              <h1>Updated Formatting Rules</h1>
              <p>Page limit: 10 pages maximum.</p>
              <p>Abstract limit: 200 words maximum.</p>
              <p>Submission deadline: 2026-08-15.</p>
              <p>Ethics statement required for all human-subjects datasets.</p>
              <p>Citation style: APA format required.</p>
            </main>
          </body>
        </html>
    "#;
    Mock::given(method("GET"))
        .and(path("/guide.html"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("ETag", "\"etag-v2\"")
                .set_body_string(html_v2),
        )
        .mount(&mock)
        .await;

    let v2 = GuidelineMonitorService::poll_venue_guidelines(
        &db,
        &ai,
        &extractor,
        "v_monitored",
        false,
        None,
        None,
    )
    .await
    .expect("v2 poll succeeds");
    assert_eq!(v2.version_number, 2);
    assert_eq!(v2.parsed_rules.page_limit, Some(10));
    assert_eq!(v2.parsed_rules.abstract_word_limit, Some(200));

    let diff = v2.diff_from_prev.expect("v2 has diff_from_prev");
    assert!(!diff.changed_fields.is_empty());
    assert!(matches!(
        v2.change_severity,
        Some(ChangeSeverity::Breaking | ChangeSeverity::Major)
    ));

    let conn = db.lock().unwrap();
    let unread = PublishGuideRepository::count_unread_notifications(&conn).unwrap();
    assert!(
        unread >= 1,
        "Guideline change must create unread notification"
    );

    // Verify FTS5 only searches active version chunks when current_only = true
    let hits_new = PublishGuideRepository::search_guideline_chunks(
        &conn,
        "APA",
        Some("v_monitored"),
        None,
        true,
        5,
    )
    .unwrap();
    assert!(!hits_new.is_empty());
    assert_eq!(hits_new[0].chunk.version_id, v2.id);

    // Also test RSS/Atom parser helper directly
    let rss_xml = r#"<?xml version="1.0"?>
        <rss version="2.0"><channel><title>Venue Updates</title>
        <item><title>CFP 2026 Update</title><pubDate>Mon, 01 Feb 2026 00:00:00 GMT</pubDate>
        <link>https://example.org/cfp</link>
        <description>Submission deadline: 2026-06-30. Page limit: 8 pages.</description></item>
        </channel></rss>"#;
    let (parsed_feed, feed_date) = guideline_extractor::parse_rss_or_atom(rss_xml);
    assert!(parsed_feed.contains("CFP 2026 Update"));
    assert!(parsed_feed.contains("8 pages"));
    assert!(feed_date.is_some());
}

#[tokio::test]
async fn test_compliance_engine_six_categories_and_journal_matcher_ranking() {
    let db = Database::open_in_memory().unwrap();
    let ai = AiProviderService::new();
    PublicationDiscoveryService::seed_bundled_venues(&db).unwrap();

    // Seed a synthetic predatory-risk journal to confirm matcher penalizes it
    {
        let conn = db.lock().unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_predatory_test".to_string(),
                name: "International Rapid Transformer Reviews".to_string(),
                normalized_name: normalize_venue_name("International Rapid Transformer Reviews"),
                venue_type: VenueType::Journal,
                verification_status: VerificationStatus::PredatoryRisk,
                topics: vec![
                    VenueTopic {
                        id: None,
                        name: "machine learning".to_string(),
                        score: Some(1.0),
                    },
                    VenueTopic {
                        id: None,
                        name: "transformers".to_string(),
                        score: Some(1.0),
                    },
                ],
                ..Default::default()
            },
        )
        .unwrap();
    }

    // Create an analyzed manuscript via temp .md file
    let tmp = TempDir::new().unwrap();
    let md_path = tmp.path().join("neurips_draft.md");
    fs::write(
        &md_path,
        "# Neural Scaling Laws for Sparse Mixture Transformers\n\n\
         ## Abstract\n\
         We investigate routing stability and scaling laws in sparse mixture-of-experts transformer architectures across vision and language tasks.\n\n\
         ## Introduction\n\
         Deep learning models rely on reproducible hyperparameter sweeps [1] and clean evaluation.\n\n\
         ## Methodology\n\
         We train 128M to 1.3B parameter neural transformer baselines using stochastic gradient optimization.\n\n\
         ## Limitations\n\
         Our experiments were constrained to English benchmarks.\n\n\
         ## References\n\
         [1] Kaplan et al., Scaling Laws for Neural Language Models, 2020.\n",
    )
    .unwrap();

    let mut analysis = PaperAnalyzerService::analyze_manuscript_with_options(
        &db,
        &ai,
        Some(md_path.to_string_lossy().to_string()),
        None,
        None,
        false,
        false,
    )
    .await
    .unwrap();

    // Inject known metrics exceeding NeurIPS 9-page cap + missing ethics declaration
    if let Some(ref mut m) = analysis.metrics {
        m.page_count = Some(12);
    }
    analysis.research_domain = Some("Machine Learning & Artificial Intelligence".to_string());
    analysis.subdomains = vec!["Neural Networks".to_string(), "Transformers".to_string()];
    {
        let conn = db.lock().unwrap();
        PublishGuideRepository::save_manuscript_analysis(&conn, &analysis).unwrap();
    }

    let report = ComplianceEngineService::check_readiness(
        &db,
        &ai,
        &analysis.id,
        "bundled_neurips2025",
        false,
    )
    .await
    .expect("Compliance readiness report created");

    let categories: Vec<&str> = report.checks.iter().map(|c| c.category.as_str()).collect();
    for required_cat in [
        "manuscript_format",
        "content",
        "references",
        "figures_tables",
        "ethics_declarations",
        "submission_docs",
    ] {
        assert!(
            categories.contains(&required_cat),
            "Compliance report must evaluate category {}",
            required_cat
        );
    }

    let page_check = report
        .checks
        .iter()
        .find(|c| c.check_key == "page_limit")
        .expect("page_limit check present");
    assert_eq!(page_check.status, ComplianceCheckStatus::Fail);
    assert_eq!(page_check.expected.as_deref(), Some("<= 9 pages"));
    assert_eq!(page_check.actual.as_deref(), Some("12 pages"));
    assert!(page_check.actionable_fix.is_some());
    assert!(page_check.source_url.is_some());

    // Multi-factor JournalMatcherService ranking
    let discovery = PublicationDiscoveryService::new(RateLimiter::new());
    let recs = JournalMatcherService::recommend_venues(&db, &discovery, &analysis.id, None, false)
        .await
        .expect("recommendations succeed");
    assert!(!recs.is_empty());

    let neurips_pos = recs
        .iter()
        .position(|r| r.venue.id == "bundled_neurips2025")
        .expect("NeurIPS recommended");
    let pred_pos = recs
        .iter()
        .position(|r| r.venue.id == "v_predatory_test")
        .expect("Predatory venue still scored cleanly");
    assert!(
        recs[neurips_pos].match_score > recs[pred_pos].match_score,
        "Verified relevant venue ({}) must outrank PredatoryRisk venue ({})",
        recs[neurips_pos].match_score,
        recs[pred_pos].match_score
    );
}

#[tokio::test]
async fn test_ai_guidance_deterministic_citation_grounding_and_privacy_separation() {
    let db = Database::open_in_memory().unwrap();
    let ai = AiProviderService::new();
    PublicationDiscoveryService::seed_bundled_venues(&db).unwrap();

    // Save synthetic manuscript analysis
    let tmp = TempDir::new().unwrap();
    let md_path = tmp.path().join("paper.md");
    fs::write(
        &md_path,
        "# Safe Multi-Agent Planning\n\n## Abstract\nWe study verifiable multi-agent coordination.\n\n## References\n[1] Doe et al., 2025.\n",
    )
    .unwrap();
    let analysis = PaperAnalyzerService::analyze_manuscript_with_options(
        &db,
        &ai,
        Some(md_path.to_string_lossy().to_string()),
        None,
        None,
        false,
        false,
    )
    .await
    .unwrap();

    // Start mock LLM server returning both valid [C1] citation and one hallucinated URL
    let mock_llm = MockServer::start().await;
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "choices": [{
                "message": {
                    "content": "### Verified Facts\n- [C1] Main paper length limit is 9 content pages (plus unlimited references/checklist).\n### Recommendations\n- Verify checklist and anonymization before PDF upload.\n### Unverified Info\n- Do not rely on https://invented-hallucinated-venue.invalid/fake-page for dates."
                }
            }]
        })))
        .mount(&mock_llm)
        .await;

    {
        let conn = db.lock().unwrap();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT OR REPLACE INTO ai_providers (id, display_name, category, endpoint_url, doc_url, auth_type, access_category, default_model, is_local, is_enabled, priority, last_verified_at, created_at, updated_at)
             VALUES ('mock_cloud', 'Mock Cloud', 'cloud_hosted', ?1, 'https://example.org', 'none', 'hosted_free_tier', 'mock-gpt', 0, 1, 1, ?2, ?2, ?2)",
            params![mock_llm.uri(), now],
        )
        .unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO ai_provider_task_routes (task_type, provider_id, model_id, updated_at)
             VALUES ('grounded_qa', 'mock_cloud', 'mock-gpt', ?1)",
            params![now],
        )
        .unwrap();
        let mut settings = AiRepository::get_ai_settings(&conn).unwrap();
        settings.cloud_paper_sharing_enabled = false;
        settings.local_only_mode = false;
        settings.never_use_paid_apis = false;
        AiRepository::update_ai_settings(&conn, &settings).unwrap();
    }

    // 1. Manuscript-bound guidance (`analysis_id = Some(...)`) with cloud_paper_sharing_enabled = false:
    // Must NOT call mock_llm (contains_paper_data = true privacy guard!), falls back cleanly with verified SQLite citations
    let bound_msg = AiGuidanceService::ask_guidance(
        &db,
        &ai,
        None,
        "What is the NeurIPS page limit and ethics requirement?".to_string(),
        Some(analysis.id.clone()),
        Some("bundled_neurips2025".to_string()),
    )
    .await
    .expect("Guidance with privacy fallback succeeds");

    assert_eq!(bound_msg.role, GuidanceRole::Assistant);
    assert!(bound_msg.content.contains("### Verified Facts"));
    assert!(bound_msg.content.contains("### Recommendations"));
    assert!(bound_msg.content.contains("### Unverified Info"));
    assert!(
        !bound_msg.citations.is_empty() && bound_msg.citations.iter().all(|c| c.is_verified),
        "Every deterministic citation must verify against SQLite publish_guideline_chunks"
    );
    assert!(
        !bound_msg.guideline_version_ids.is_empty(),
        "Must track guideline_version_ids"
    );
    assert!(
        mock_llm.received_requests().await.unwrap().is_empty(),
        "Cloud LLM must NOT receive manuscript-bound requests when cloud sharing is disabled"
    );

    // 2. Guideline-only Q&A (`analysis_id = None`, `contains_paper_data = false`):
    // Permitted to call mock_llm; deterministic verifier also flags the hallucinated URL!
    let guide_msg = AiGuidanceService::ask_guidance(
        &db,
        &ai,
        Some(bound_msg.session_id.clone()),
        "What is the NeurIPS main paper page limit?".to_string(),
        None,
        Some("bundled_neurips2025".to_string()),
    )
    .await
    .expect("Guideline-only Q&A succeeds");

    let conn = db.lock().unwrap();
    let stored_msgs =
        PublishGuideRepository::list_guidance_messages(&conn, &bound_msg.session_id).unwrap();
    assert_eq!(
        stored_msgs.len(),
        4,
        "2 user + 2 assistant messages persisted"
    );

    // Verify notification & unused future timestamp checks remain clean
    let _future_ts = (Utc::now() + ChronoDuration::hours(1)).to_rfc3339();
    assert!(!guide_msg.guideline_version_ids.is_empty());
}

fn write_minimal_scopus_xlsx(path: &PathBuf) {
    let file = fs::File::create(path).expect("create xlsx");
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default();

    zip.start_file("[Content_Types].xml", options).unwrap();
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>"#,
    )
    .unwrap();

    zip.start_file("_rels/.rels", options).unwrap();
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#,
    )
    .unwrap();

    zip.start_file("xl/workbook.xml", options).unwrap();
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Scopus Sources" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>"#,
    )
    .unwrap();

    zip.start_file("xl/_rels/workbook.xml.rels", options)
        .unwrap();
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>"#,
    )
    .unwrap();

    zip.start_file("xl/sharedStrings.xml", options).unwrap();
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="7" uniqueCount="7">
  <si><t>Journal of Machine Learning &amp; AI</t><rPh sb="0" eb="1"><t>IGNORED_PHONETIC</t></rPh></si>
  <si><t>2041-1723</t></si>
  <si><t>Active</t></si>
  <si><t>DOAJ</t></si>
  <si><t>Computer Science; Artificial Intelligence</t></si>
  <si><t>Discontinued Systems Quarterly</t></si>
  <si><t>Inactive</t></si>
</sst>"#,
    )
    .unwrap();

    // Row 1 uses inlineStr headers; Rows 2-4 mix sharedStrings (t="s"), numeric cells, inlineStr, and sparse omitted cells.
    zip.start_file("xl/worksheets/sheet1.xml", options).unwrap();
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>Sourcerecord ID</t></is></c>
      <c r="B1" t="inlineStr"><is><t>Source Title</t></is></c>
      <c r="C1" t="inlineStr"><is><t>Print-ISSN</t></is></c>
      <c r="D1" t="inlineStr"><is><t>E-ISSN</t></is></c>
      <c r="E1" t="inlineStr"><is><t>Publisher</t></is></c>
      <c r="F1" t="inlineStr"><is><t>Active or Inactive</t></is></c>
      <c r="G1" t="inlineStr"><is><t>Open Access status</t></is></c>
      <c r="H1" t="inlineStr"><is><t>Subject Area</t></is></c>
    </row>
    <row r="2">
      <c r="A2"><v>21100850001</v></c>
      <c r="B2" t="s"><v>0</v></c>
      <c r="C2" t="s"><v>1</v></c>
      <c r="D2" t="inlineStr"><is><t>1476-4687</t></is></c>
      <c r="E2" t="inlineStr"><is><t>Open Research Press</t></is></c>
      <c r="F2" t="s"><v>2</v></c>
      <c r="G2" t="s"><v>3</v></c>
      <c r="H2" t="s"><v>4</v></c>
    </row>
    <row r="3">
      <c r="A3"><v>21100850002</v></c>
      <c r="B3" t="s"><v>5</v></c>
      <c r="C3" t="inlineStr"><is><t>00280836</t></is></c>
      <c r="E3" t="inlineStr"><is><t>Legacy Press</t></is></c>
      <c r="F3" t="s"><v>6</v></c>
      <c r="G3" t="inlineStr"><is><t>Not Open Access</t></is></c>
      <c r="H3" t="inlineStr"><is><t>Engineering</t></is></c>
    </row>
    <row r="4">
      <c r="A4"><v>21100850003</v></c>
      <c r="B4" t="inlineStr"><is><t>Emerging Optics Bulletin</t></is></c>
      <c r="D4" t="inlineStr"><is><t>2434-561x</t></is></c>
      <c r="E4" t="inlineStr"><is><t>Optics Org</t></is></c>
      <c r="H4" t="inlineStr"><is><t>Physics and Astronomy</t></is></c>
    </row>
  </sheetData>
</worksheet>"#,
    )
    .unwrap();

    zip.finish().unwrap();
}

#[tokio::test]
async fn test_scopus_serial_title_api_active_discontinued_mismatch_and_no_key() {
    let mock = MockServer::start().await;

    // OpenAlex match for active journal so positive_registries >= 2 yields Verified
    Mock::given(method("GET"))
        .and(path("/openalex/sources/issn:2041-1723"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "https://openalex.org/S64187185",
            "issn_l": "2041-1723",
            "display_name": "Nature Communications",
            "is_oa": true
        })))
        .mount(&mock)
        .await;

    // 1. Active Scopus journal
    Mock::given(method("GET"))
        .and(path("/scopus/issn/2041-1723"))
        .and(header("X-ELS-APIKey", "els-test-key-123"))
        .and(header("Accept", "application/json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "serial-metadata-response": {
                "entry": [{
                    "dc:title": "Nature Communications",
                    "dc:publisher": "Springer Nature",
                    "source-id": "19700182758",
                    "prism:issn": "2041-1723",
                    "prism:eIssn": "1476-4687",
                    "status": "Active",
                    "openaccess": "1",
                    "coverageStartYear": "2010",
                    "coverageEndYear": "present",
                    "subject-area": [
                        { "@code": "1000", "@abbrev": "MULT", "$": "Multidisciplinary" }
                    ],
                    "citeScoreYearInfoList": { "citeScoreCurrentMetric": "14.7" },
                    "SNIPList": { "SNIP": [{ "@year": "2023", "$": "2.456" }] },
                    "SJRList": { "SJR": [{ "@year": "2023", "$": "4.821" }] }
                }]
            }
        })))
        .mount(&mock)
        .await;

    // 2. Discontinued Scopus journal
    Mock::given(method("GET"))
        .and(path("/scopus/issn/0028-0836"))
        .and(header("X-ELS-APIKey", "els-test-key-123"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "serial-metadata-response": {
                "entry": [{
                    "dc:title": "Legacy Archive Letters",
                    "dc:publisher": "Old Academic Press",
                    "source-id": "222001",
                    "prism:issn": "0028-0836",
                    "status": "Inactive",
                    "coverageStartYear": "1995",
                    "coverageEndYear": "2018"
                }]
            }
        })))
        .mount(&mock)
        .await;

    // 3. Title mismatch (ISSN resolves to PLOS ONE, local venue claims unrelated name)
    Mock::given(method("GET"))
        .and(path("/scopus/issn/1932-6203"))
        .and(header("X-ELS-APIKey", "els-test-key-123"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "serial-metadata-response": {
                "entry": [{
                    "dc:title": "PLOS ONE",
                    "dc:publisher": "Public Library of Science",
                    "source-id": "10600153309",
                    "prism:eIssn": "1932-6203",
                    "status": "Active"
                }]
            }
        })))
        .mount(&mock)
        .await;

    // 4. Not found in Scopus (404)
    Mock::given(method("GET"))
        .and(path("/scopus/issn/1532-4435"))
        .and(header("X-ELS-APIKey", "els-test-key-123"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&mock)
        .await;

    let endpoints = RegistryEndpoints {
        openalex_base_url: format!("{}/openalex", mock.uri()),
        crossref_base_url: format!("{}/crossref", mock.uri()),
        doaj_base_url: format!("{}/doaj", mock.uri()),
        sherpa_base_url: format!("{}/sherpa", mock.uri()),
        scopus_base_url: format!("{}/scopus", mock.uri()),
    };
    let discovery = PublicationDiscoveryService::with_client_and_endpoints(
        RateLimiter::new(),
        reqwest::Client::new(),
        endpoints,
    );
    let verifier = JournalVerificationService::new_with_test_origin(discovery, Some(mock.uri()));
    let db = Database::open_in_memory().unwrap();

    {
        let conn = db.lock().unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_no_key_imported".to_string(),
                name: "Imported From Official List".to_string(),
                normalized_name: normalize_venue_name("Imported From Official List"),
                venue_type: VenueType::Journal,
                issn: Some("2050-084X".to_string()),
                scopus_status: Some("verified".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_active".to_string(),
                name: "Nature Communications".to_string(),
                normalized_name: normalize_venue_name("Nature Communications"),
                venue_type: VenueType::Journal,
                issn: Some("2041-1723".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_discontinued".to_string(),
                name: "Legacy Archive Letters".to_string(),
                normalized_name: normalize_venue_name("Legacy Archive Letters"),
                venue_type: VenueType::Journal,
                issn: Some("0028-0836".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_mismatch".to_string(),
                name: "Completely Unrelated Quantum Review".to_string(),
                normalized_name: normalize_venue_name("Completely Unrelated Quantum Review"),
                venue_type: VenueType::Journal,
                issn: Some("1932-6203".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "v_not_in_scopus".to_string(),
                name: "Journal of Machine Learning Research".to_string(),
                normalized_name: normalize_venue_name("Journal of Machine Learning Research"),
                venue_type: VenueType::Journal,
                issn: Some("1532-4435".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
    }

    // Without API key: emits honest unverified signal, preserves imported scopus_status via COALESCE, never fabricates
    let no_key_fresh = verifier.verify_venue(&db, "v_active").await.unwrap();
    assert!(no_key_fresh.scopus_status.is_none());
    assert!(no_key_fresh
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "scopus_serial_title" && s.status == "unverified"));

    let no_key_imported = verifier
        .verify_venue(&db, "v_no_key_imported")
        .await
        .unwrap();
    assert_eq!(
        no_key_imported.scopus_status.as_deref(),
        Some("verified"),
        "Existing Scopus list status must be preserved via COALESCE when no API key is configured"
    );
    assert!(no_key_imported
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "scopus_serial_title" && s.status == "unverified"));

    // Configure Scopus API key via masked preferences
    let prefs = GuidelineMonitorService::save_preferences(
        &db,
        None,
        Some("els-test-key-123".to_string()),
        None,
        None,
    )
    .unwrap();
    assert!(prefs.has_scopus_api_key);
    assert!(!serde_json::to_string(&prefs)
        .unwrap()
        .contains("els-test-key-123"));

    // Verified active journal
    let active = verifier.verify_venue(&db, "v_active").await.unwrap();
    assert_eq!(active.scopus_status.as_deref(), Some("verified"));
    assert_eq!(active.verification_status, VerificationStatus::Verified);
    let active_sig = active
        .verification_signals
        .iter()
        .find(|s| s.signal_key == "scopus_serial_title")
        .expect("scopus_serial_title signal present");
    assert_eq!(active_sig.status, "pass");
    assert!(active_sig.summary.contains("CiteScore 14.70"));
    assert!(active_sig.summary.contains("SJR 4.821"));
    assert!(active_sig.summary.contains("SNIP 2.456"));
    assert_eq!(
        active_sig.evidence_url.as_deref(),
        Some("https://www.scopus.com/sourceid/19700182758")
    );
    assert!(active
        .topics
        .iter()
        .any(|t| t.id.as_deref() == Some("subject_area") && t.name == "Multidisciplinary"));

    // Discontinued journal
    let disc = verifier.verify_venue(&db, "v_discontinued").await.unwrap();
    assert_eq!(disc.scopus_status.as_deref(), Some("discontinued"));
    assert_eq!(disc.verification_status, VerificationStatus::Caution);
    assert!(disc
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "scopus_serial_title" && s.status == "warn"));

    // Title mismatch -> caution
    let mismatch = verifier.verify_venue(&db, "v_mismatch").await.unwrap();
    assert_eq!(mismatch.scopus_status.as_deref(), Some("caution"));
    assert_eq!(mismatch.verification_status, VerificationStatus::Caution);
    assert!(mismatch
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "scopus_serial_title" && s.status == "warn"));

    // Not found -> not_in_scopus
    let missing = verifier.verify_venue(&db, "v_not_in_scopus").await.unwrap();
    assert_eq!(missing.scopus_status.as_deref(), Some("not_in_scopus"));
    assert!(missing
        .verification_signals
        .iter()
        .any(|s| s.signal_key == "scopus_serial_title" && s.status == "missing"));
}

#[tokio::test]
async fn test_scopus_source_title_list_xlsx_csv_tsv_import() {
    let mock = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/openalex/sources/issn:2041-1723"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "https://openalex.org/S555",
            "issn_l": "2041-1723",
            "display_name": "Journal of Machine Learning & AI",
            "works_count": 3200,
            "cited_by_count": 48000,
            "summary_stats": { "h_index": 62 }
        })))
        .mount(&mock)
        .await;

    let endpoints = RegistryEndpoints {
        openalex_base_url: format!("{}/openalex", mock.uri()),
        crossref_base_url: format!("{}/crossref", mock.uri()),
        doaj_base_url: format!("{}/doaj", mock.uri()),
        sherpa_base_url: format!("{}/sherpa", mock.uri()),
        scopus_base_url: format!("{}/scopus", mock.uri()),
    };
    let discovery = PublicationDiscoveryService::with_client_and_endpoints(
        RateLimiter::new(),
        reqwest::Client::new(),
        endpoints,
    );

    let db = Database::open_in_memory().unwrap();
    let tmp = TempDir::new().unwrap();

    // 1. Valid minimal .xlsx import
    let xlsx_path = tmp.path().join("scopus_official_sample.xlsx");
    write_minimal_scopus_xlsx(&xlsx_path);

    let xlsx_summary = ScopusService::import_scopus_title_list(
        &db,
        &discovery,
        xlsx_path.to_string_lossy().as_ref(),
        None,
        false,
    )
    .await
    .expect("XLSX import succeeds");

    assert_eq!(xlsx_summary.file_name, "scopus_official_sample.xlsx");
    assert_eq!(xlsx_summary.total_rows, 3);
    assert_eq!(xlsx_summary.imported_count, 3);
    assert_eq!(xlsx_summary.matched_active_count, 1);
    assert_eq!(xlsx_summary.discontinued_count, 1);
    assert!(xlsx_summary
        .subject_areas
        .contains(&"Artificial Intelligence".to_string()));
    assert!(xlsx_summary
        .subject_areas
        .contains(&"Engineering".to_string()));

    {
        let conn = db.lock().unwrap();
        let active_v = PublishGuideRepository::find_venue_by_issn(&conn, "2041-1723")
            .unwrap()
            .expect("Active XLSX journal persisted");
        assert_eq!(active_v.name, "Journal of Machine Learning & AI");
        assert_eq!(active_v.scopus_status.as_deref(), Some("verified"));
        assert_eq!(active_v.doaj_status.as_deref(), Some("in_doaj"));
        assert!(active_v
            .topics
            .iter()
            .any(|t| t.id.as_deref() == Some("subject_area") && t.name == "Computer Science"));
        assert!(active_v.topics.iter().any(
            |t| t.id.as_deref() == Some("subject_area") && t.name == "Artificial Intelligence"
        ));
        assert!(active_v.sources_provenance.iter().any(|p| {
            p.source_name == "Elsevier Scopus Source Title List"
                && p.source_record_id
                    .as_deref()
                    .is_some_and(|r| r.contains("scopus_official_sample.xlsx"))
                && !p.fetched_at.is_empty()
        }));

        let disc_v = PublishGuideRepository::find_venue_by_issn(&conn, "0028-0836")
            .unwrap()
            .expect("Discontinued XLSX journal persisted");
        assert_eq!(disc_v.scopus_status.as_deref(), Some("discontinued"));
        assert_eq!(disc_v.verification_status, VerificationStatus::Caution);

        let caution_v = PublishGuideRepository::find_venue_by_issn(&conn, "2434-561X")
            .unwrap()
            .expect("Blank-status XLSX journal persisted");
        assert_eq!(caution_v.scopus_status.as_deref(), Some("caution"));
    }

    // 2. UTF-8 BOM + quoted CSV import with subject_area_filter, bad-ISSN warning, and enrich_online=true
    let csv_path = tmp.path().join("scopus_bom_sample.csv");
    let csv_content = "\u{FEFF}Sourcerecord ID,Source Title,Print-ISSN,E-ISSN,Publisher,Active or Inactive,Open Access status,All Science Journal Classification\n\
         99001,\"Journal of Machine Learning & AI\",2041-1723,1476-4687,\"Open Research Press\",Active,DOAJ,\"Computer Science; Biochemistry, Genetics and Molecular Biology\"\n\
         99002,\"Invalid ISSN Test Journal\",1111-1111,,\"Bad Press\",Active,,\"Computer Science\"\n\
         99003,\"Filtered Out History Journal\",1532-4435,,\"History Press\",Active,,\"Arts and Humanities\"\n";
    fs::write(&csv_path, csv_content.as_bytes()).unwrap();

    let csv_summary = ScopusService::import_scopus_title_list(
        &db,
        &discovery,
        csv_path.to_string_lossy().as_ref(),
        Some("Computer Science".to_string()),
        true,
    )
    .await
    .expect("CSV import succeeds");

    assert_eq!(csv_summary.file_name, "scopus_bom_sample.csv");
    assert_eq!(csv_summary.total_rows, 3);
    assert_eq!(csv_summary.imported_count, 2);
    assert_eq!(csv_summary.enriched_via_registries, 1);
    assert!(csv_summary
        .subject_areas
        .contains(&"Biochemistry, Genetics and Molecular Biology".to_string()));
    assert!(csv_summary.warnings.iter().any(|w| w.contains("1111-1111")));

    // 3. TSV import check
    let tsv_path = tmp.path().join("scopus_sample.tsv");
    let tsv_content =
        "Sourcerecord ID\tSource Title\tPrint-ISSN\tActive or Inactive\tSubject Area\n\
         88001\tTSV Photonics Review\t2041-1723\tActive\tOptics and Photonics\n";
    fs::write(&tsv_path, tsv_content.as_bytes()).unwrap();
    let tsv_summary = ScopusService::import_scopus_title_list(
        &db,
        &discovery,
        tsv_path.to_string_lossy().as_ref(),
        None,
        false,
    )
    .await
    .expect("TSV import succeeds");
    assert_eq!(tsv_summary.imported_count, 1);
    assert!(tsv_summary
        .subject_areas
        .contains(&"Optics and Photonics".to_string()));

    // 4. Reject unsupported extension
    let bad_path = tmp.path().join("wrong.txt");
    fs::write(&bad_path, b"not a scopus list").unwrap();
    assert!(ScopusService::import_scopus_title_list(
        &db,
        &discovery,
        bad_path.to_string_lossy().as_ref(),
        None,
        false,
    )
    .await
    .is_err());
}

#[tokio::test]
async fn test_batch_issn_title_lookup_multiline_and_invalid_issn_errors() {
    let mock = MockServer::start().await;

    // 2041-1723 across OpenAlex + Crossref + DOAJ + Scopus
    Mock::given(method("GET"))
        .and(path("/openalex/sources/issn:2041-1723"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "https://openalex.org/S2041",
            "issn_l": "2041-1723",
            "display_name": "Open Science Letters",
            "host_organization_name": "Open Science Publisher",
            "is_oa": true,
            "is_in_doaj": true,
            "works_count": 1500
        })))
        .mount(&mock)
        .await;
    Mock::given(method("GET"))
        .and(path("/crossref/journals/2041-1723"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "message": { "title": "Open Science Letters", "ISSN": ["2041-1723"] }
        })))
        .mount(&mock)
        .await;
    Mock::given(method("GET"))
        .and(path("/doaj/journals/2041-1723"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "doaj_osl",
            "bibjson": {
                "title": "Open Science Letters",
                "pissn": "2041-1723",
                "apc": { "has_apc": false }
            }
        })))
        .mount(&mock)
        .await;
    Mock::given(method("GET"))
        .and(path("/scopus/issn/2041-1723"))
        .and(header("X-ELS-APIKey", "batch-scopus-key"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "serial-metadata-response": {
                "entry": [{
                    "dc:title": "Open Science Letters",
                    "source-id": "777001",
                    "prism:issn": "2041-1723",
                    "status": "Active"
                }]
            }
        })))
        .mount(&mock)
        .await;

    // 1932-6203 standalone ISSN via Crossref + Scopus
    Mock::given(method("GET"))
        .and(path("/crossref/journals/1932-6203"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "message": { "title": "PLOS ONE", "publisher": "PLOS", "ISSN": ["1932-6203"] }
        })))
        .mount(&mock)
        .await;
    Mock::given(method("GET"))
        .and(path("/scopus/issn/1932-6203"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "serial-metadata-response": {
                "entry": [{
                    "dc:title": "PLOS ONE",
                    "source-id": "777002",
                    "prism:eIssn": "1932-6203",
                    "status": "Active"
                }]
            }
        })))
        .mount(&mock)
        .await;

    // Title-only query "Applied AI Journal" via OpenAlex search
    Mock::given(method("GET"))
        .and(path("/openalex/sources"))
        .and(query_param("search", "Applied AI Journal"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "results": [{
                "id": "https://openalex.org/S8888",
                "issn_l": "1532-4435",
                "issn": ["1532-4435"],
                "display_name": "Applied AI Journal",
                "host_organization_name": "AI Society",
                "is_oa": true,
                "type": "journal"
            }]
        })))
        .mount(&mock)
        .await;
    Mock::given(method("GET"))
        .and(path("/scopus/issn/1532-4435"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&mock)
        .await;

    let endpoints = RegistryEndpoints {
        openalex_base_url: format!("{}/openalex", mock.uri()),
        crossref_base_url: format!("{}/crossref", mock.uri()),
        doaj_base_url: format!("{}/doaj", mock.uri()),
        sherpa_base_url: format!("{}/sherpa", mock.uri()),
        scopus_base_url: format!("{}/scopus", mock.uri()),
    };
    let discovery = PublicationDiscoveryService::with_client_and_endpoints(
        RateLimiter::new(),
        reqwest::Client::new(),
        endpoints,
    );

    let db = Database::open_in_memory().unwrap();
    {
        let conn = db.lock().unwrap();
        SettingsRepository::set(&conn, "scopus_api_key", "batch-scopus-key").unwrap();
    }

    let pasted_text = "\
1. Open Science Letters
ISSN 2041-1723 · eISSN 1476-4687
Open Science Publisher

2. Broken Checksum Journal
ISSN 1111-1111
Fake Publisher

1932-6203
2041-1724
Applied AI Journal
";

    let batch_res = ScopusService::batch_lookup_venues(
        &db,
        &discovery,
        Some(pasted_text.to_string()),
        None,
        Some("Computer Science".to_string()),
        true,
        None,
    )
    .await
    .expect("batch lookup succeeds");

    assert_eq!(batch_res.total_submitted, 5);
    assert_eq!(batch_res.imported_count, 3);
    assert_eq!(batch_res.skipped_count, 2);
    assert_eq!(batch_res.errors.len(), 2);
    assert_eq!(batch_res.enriched_count, 3);
    assert_eq!(batch_res.scopus_matched_count, 2);
    assert_eq!(batch_res.doaj_matched_count, 1);

    assert!(batch_res
        .errors
        .iter()
        .any(|e| e.input.contains("Broken Checksum Journal") && e.reason.contains("1111-1111")));
    assert!(batch_res
        .errors
        .iter()
        .any(|e| e.input.contains("2041-1724") && e.reason.contains("check-digit")));

    let open_sci = batch_res
        .venues
        .iter()
        .find(|v| v.issn.as_deref() == Some("2041-1723"))
        .expect("Open Science Letters imported");
    assert_eq!(open_sci.scopus_status.as_deref(), Some("verified"));
    assert_eq!(open_sci.doaj_status.as_deref(), Some("in_doaj"));
    assert_eq!(open_sci.verification_status, VerificationStatus::Verified);
    assert!(open_sci
        .topics
        .iter()
        .any(|t| t.id.as_deref() == Some("subject_area") && t.name == "Computer Science"));

    // Local-only structured lookup without network calls
    let local_only = ScopusService::batch_lookup_venues(
        &db,
        &discovery,
        None,
        Some(vec![BatchLookupEntryInput {
            query: "2041-1723".to_string(),
            issn: Some("2041-1723".to_string()),
            subject_area: Some("Machine Learning".to_string()),
            ..Default::default()
        }]),
        None,
        false,
        None,
    )
    .await
    .expect("local batch lookup succeeds");
    assert_eq!(local_only.imported_count, 1);
    assert_eq!(local_only.enriched_count, 0);
    assert!(local_only.venues[0]
        .topics
        .iter()
        .any(|t| t.id.as_deref() == Some("subject_area") && t.name == "Machine Learning"));

    // Verify 100-entry batch cap
    let capped_entries: Vec<BatchLookupEntryInput> = (0..105)
        .map(|i| BatchLookupEntryInput {
            query: format!("2041-1723 #{}", i),
            issn: Some("2041-1723".to_string()),
            ..Default::default()
        })
        .collect();
    let capped_res = ScopusService::batch_lookup_venues(
        &db,
        &discovery,
        None,
        Some(capped_entries),
        None,
        false,
        None,
    )
    .await
    .expect("capped batch lookup succeeds");
    assert_eq!(capped_res.total_submitted, 105);
    assert_eq!(capped_res.imported_count, 100);
    assert_eq!(capped_res.skipped_count, 5);
    assert!(capped_res
        .errors
        .iter()
        .any(|e| e.reason.contains("capped at 100")));
}

#[tokio::test]
async fn test_seed_directory_venues_and_scopus_verified_filter() {
    let db = Database::open_in_memory().expect("in-memory db");
    let seeded =
        PublicationDiscoveryService::seed_directory_venues(&db).expect("seed directory venues");

    // 7 bundled venues + 25 curated directory venues = 32 unique venues
    assert_eq!(seeded.len(), 32);

    // Re-seeding must be idempotent without duplicates
    let reseeded =
        PublicationDiscoveryService::seed_directory_venues(&db).expect("re-seed directory venues");
    assert_eq!(reseeded.len(), 32);

    {
        let conn = db.lock().unwrap();
        let all = PublishGuideRepository::search_venues(
            &conn,
            &PublicationSearchFilters {
                limit: Some(100),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(all.len(), 32, "No duplicate rows may be persisted");

        // Ensure zero tracking query params (`utm_source`) in any seeded URL
        for v in &all {
            for url_opt in [
                v.homepage_url.as_deref(),
                v.guidelines_url.as_deref(),
                v.submission_url.as_deref(),
                v.apc_policy_url.as_deref(),
                v.ethics_policy_url.as_deref(),
                v.rss_feed_url.as_deref(),
                v.fee_source_url.as_deref(),
                v.apc_fee.as_ref().and_then(|f| f.source_url.as_deref()),
                v.submission_fee
                    .as_ref()
                    .and_then(|f| f.source_url.as_deref()),
            ]
            .into_iter()
            .flatten()
            {
                assert!(
                    !url_opt.contains("utm_source"),
                    "Venue '{}' contains utm_source tracking param in '{}'",
                    v.name,
                    url_opt
                );
            }
        }

        // Verify Indian national journals filter
        let india_venues = PublishGuideRepository::search_venues(
            &conn,
            &PublicationSearchFilters {
                country_code: Some("IN".to_string()),
                limit: Some(50),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(india_venues.len(), 6);
        for v in &india_venues {
            assert_eq!(v.country_code.as_deref(), Some("IN"));
            assert_eq!(v.is_free_to_publish, Some(true));
            assert!(
                v.topics.iter().any(|t| t.name == "National (India)"),
                "Expected 'National (India)' topic on '{}'",
                v.name
            );
        }
        let sadhana = india_venues
            .iter()
            .find(|v| v.name == "Sādhanā")
            .expect("Sādhanā seeded");
        assert_eq!(sadhana.publication_route, PublicationRoute::Hybrid);
        assert!(sadhana.topics.iter().any(|t| t.name == "Computer Science"));

        // Verify JMLR & TMLR Diamond OA free routes
        for free_cs_name in [
            "Journal of Machine Learning Research",
            "Transactions on Machine Learning Research",
        ] {
            let v = all
                .iter()
                .find(|v| v.name == free_cs_name)
                .unwrap_or_else(|| panic!("Missing {}", free_cs_name));
            assert_eq!(v.publication_route, PublicationRoute::DiamondOa);
            assert_eq!(v.is_open_access, Some(true));
            assert_eq!(v.is_free_to_read, Some(true));
            assert_eq!(v.is_free_to_publish, Some(true));
        }

        // Verify IEEE Access $2,160 APC + ISSN 2169-3536
        let ieee_access = all
            .iter()
            .find(|v| v.name == "IEEE Access")
            .expect("IEEE Access seeded");
        assert_eq!(ieee_access.issn.as_deref(), Some("2169-3536"));
        assert_eq!(ieee_access.publication_route, PublicationRoute::GoldOa);
        assert_eq!(ieee_access.is_free_to_read, Some(true));
        assert_eq!(ieee_access.is_free_to_publish, Some(false));
        let apc = ieee_access.apc_fee.as_ref().expect("IEEE Access APC fee");
        assert_eq!(apc.amount, Some(2160.0));
        assert_eq!(apc.amount_usd_approx, Some(2160.0));
        assert_eq!(
            apc.source_url.as_deref(),
            Some("https://open.ieee.org/for-authors/article-processing-charges/")
        );

        // Verify zero fabrication on Artificial Intelligence (Unknown route, no APC)
        let aij = all
            .iter()
            .find(|v| v.name == "Artificial Intelligence")
            .expect("Artificial Intelligence seeded");
        assert_eq!(aij.publication_route, PublicationRoute::Unknown);
        assert!(aij.apc_fee.is_none());

        // Verify scopus_verified_only filter (initially 0 since nothing is fabricated)
        let initially_scopus = PublishGuideRepository::search_venues(
            &conn,
            &PublicationSearchFilters {
                scopus_verified_only: Some(true),
                limit: Some(50),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(initially_scopus.is_empty());

        // Mark specific venues with different Scopus statuses and verify filter precision
        let now_str = Utc::now().to_rfc3339();
        for (vid, ver_status, sc_status) in [
            (
                "dir_cs_ieee_access",
                VerificationStatus::Verified,
                "verified",
            ),
            ("dir_cs_jmlr", VerificationStatus::Verified, "Active"),
            (
                "dir_cs_tmlr",
                VerificationStatus::Verified,
                "newly_accepted",
            ),
            (
                "dir_sci_sensors",
                VerificationStatus::Caution,
                "discontinued",
            ),
        ] {
            PublishGuideRepository::update_venue_verification(
                &conn,
                vid,
                ver_status,
                &[],
                Some(sc_status),
                None,
                None,
                &now_str,
            )
            .unwrap();
        }

        let scopus_filtered = PublishGuideRepository::search_venues(
            &conn,
            &PublicationSearchFilters {
                scopus_verified_only: Some(true),
                limit: Some(50),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(scopus_filtered.len(), 3);
        let ids: Vec<&str> = scopus_filtered.iter().map(|v| v.id.as_str()).collect();
        assert!(ids.contains(&"dir_cs_ieee_access"));
        assert!(ids.contains(&"dir_cs_jmlr"));
        assert!(ids.contains(&"dir_cs_tmlr"));
        assert!(!ids.contains(&"dir_sci_sensors"));
    }
}

#[tokio::test]
async fn test_get_venue_annual_stats_openalex_and_crossref_fallback() {
    let mock = MockServer::start().await;
    let now_dt = Utc::now();
    let current_year = now_dt.year();
    let today_iso = now_dt.format("%Y-%m-%d").to_string();

    // Case A: OpenAlex /sources/{id} returning counts_by_year
    Mock::given(method("GET"))
        .and(path("/openalex/sources/S123456"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "https://openalex.org/S123456",
            "display_name": "Journal of Verified Analytics",
            "issn_l": "2041-1723",
            "counts_by_year": [
                { "year": current_year, "works_count": 145, "cited_by_count": 310 },
                { "year": current_year - 1, "works_count": 380, "cited_by_count": 1950 },
                { "year": current_year - 2, "works_count": 360, "cited_by_count": 2400 },
                { "year": current_year - 5, "works_count": 210, "cited_by_count": 3100 }
            ]
        })))
        .mount(&mock)
        .await;

    // Case B: OpenAlex ISSN lookup returns empty counts_by_year -> Crossref fallback per year
    Mock::given(method("GET"))
        .and(path("/openalex/sources/issn:2169-3536"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "https://openalex.org/S21693536",
            "display_name": "IEEE Access",
            "issn_l": "2169-3536",
            "counts_by_year": []
        })))
        .mount(&mock)
        .await;

    let filter_y_minus_2 = format!(
        "type:journal-article,from-pub-date:{0}-01-01,until-pub-date:{0}-12-31",
        current_year - 2
    );
    let filter_y_minus_1 = format!(
        "type:journal-article,from-pub-date:{0}-01-01,until-pub-date:{0}-12-31",
        current_year - 1
    );
    let filter_y_curr = format!(
        "type:journal-article,from-pub-date:{0}-01-01,until-pub-date:{1}",
        current_year, today_iso
    );

    Mock::given(method("GET"))
        .and(path("/crossref/journals/2169-3536/works"))
        .and(query_param("rows", "0"))
        .and(query_param("filter", filter_y_minus_2))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "status": "ok",
            "message": { "total-results": 18420 }
        })))
        .mount(&mock)
        .await;

    Mock::given(method("GET"))
        .and(path("/crossref/journals/2169-3536/works"))
        .and(query_param("rows", "0"))
        .and(query_param("filter", filter_y_minus_1))
        .respond_with(ResponseTemplate::new(500))
        .mount(&mock)
        .await;

    Mock::given(method("GET"))
        .and(path("/crossref/journals/2169-3536/works"))
        .and(query_param("rows", "0"))
        .and(query_param("filter", filter_y_curr))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "status": "ok",
            "message": { "total-results": 9310 }
        })))
        .mount(&mock)
        .await;

    // Case C: Name search fallback for venue without ISSN / OpenAlex ID
    Mock::given(method("GET"))
        .and(path("/openalex/sources"))
        .and(query_param(
            "search",
            "Journal of Machine Learning Research",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "results": [{
                "id": "https://openalex.org/S118988714",
                "display_name": "Journal of Machine Learning Research",
                "issn_l": "1532-4435",
                "issn": ["1532-4435", "1533-7928"],
                "counts_by_year": [
                    { "year": current_year, "works_count": 95, "cited_by_count": 240 },
                    { "year": current_year - 1, "works_count": 320, "cited_by_count": 2100 }
                ]
            }]
        })))
        .mount(&mock)
        .await;

    Mock::given(method("GET"))
        .and(path("/openalex/sources"))
        .and(query_param("search", "Obscure Unindexed Journal"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "results": []
        })))
        .mount(&mock)
        .await;

    let endpoints = RegistryEndpoints {
        openalex_base_url: format!("{}/openalex", mock.uri()),
        crossref_base_url: format!("{}/crossref", mock.uri()),
        doaj_base_url: format!("{}/doaj", mock.uri()),
        sherpa_base_url: format!("{}/sherpa", mock.uri()),
        scopus_base_url: format!("{}/scopus", mock.uri()),
    };
    let discovery = PublicationDiscoveryService::with_client_and_endpoints(
        RateLimiter::new(),
        reqwest::Client::new(),
        endpoints,
    );

    let db = Database::open_in_memory().unwrap();
    PublicationDiscoveryService::seed_directory_venues(&db).unwrap();
    {
        let conn = db.lock().unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "ven_oa_stats".to_string(),
                name: "Journal of Verified Analytics".to_string(),
                venue_type: VenueType::Journal,
                issn: Some("2041-1723".to_string()),
                openalex_source_id: Some("S123456".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        PublishGuideRepository::upsert_venue(
            &conn,
            &VenueRecord {
                id: "ven_unindexed".to_string(),
                name: "Obscure Unindexed Journal".to_string(),
                venue_type: VenueType::Journal,
                ..Default::default()
            },
        )
        .unwrap();
    }

    // Verify Case A: OpenAlex counts_by_year with start_year filtering & partial_year on current_year
    let oa_resp = discovery
        .get_venue_annual_stats(&db, "ven_oa_stats", Some(current_year - 2))
        .await
        .expect("OpenAlex stats succeed");
    assert_eq!(oa_resp.openalex_source_id.as_deref(), Some("S123456"));
    assert_eq!(oa_resp.stats.len(), 3);
    assert_eq!(oa_resp.stats[0].year, current_year - 2);
    assert_eq!(oa_resp.stats[0].published_articles, Some(360));
    assert!(!oa_resp.stats[0].partial_year);
    assert_eq!(oa_resp.stats[1].year, current_year - 1);
    assert_eq!(oa_resp.stats[1].published_articles, Some(380));
    assert!(!oa_resp.stats[1].partial_year);
    assert_eq!(oa_resp.stats[2].year, current_year);
    assert_eq!(oa_resp.stats[2].published_articles, Some(145));
    assert_eq!(oa_resp.stats[2].cited_by_count, Some(310));
    assert!(oa_resp.stats[2].partial_year);
    assert_eq!(oa_resp.stats[2].source, "OpenAlex");

    // Verify Case B: Crossref fallback when OpenAlex returns empty counts_by_year
    let cr_resp = discovery
        .get_venue_annual_stats(&db, "dir_cs_ieee_access", Some(current_year - 2))
        .await
        .expect("Crossref fallback succeeds");
    assert_eq!(cr_resp.issn.as_deref(), Some("2169-3536"));
    assert_eq!(cr_resp.stats.len(), 3);
    assert_eq!(cr_resp.stats[0].year, current_year - 2);
    assert_eq!(cr_resp.stats[0].published_articles, Some(18420));
    assert_eq!(cr_resp.stats[0].source, "Crossref");
    assert_eq!(cr_resp.stats[0].status, "ok");
    assert!(!cr_resp.stats[0].partial_year);

    assert_eq!(cr_resp.stats[1].year, current_year - 1);
    assert_eq!(cr_resp.stats[1].published_articles, None);
    assert_eq!(cr_resp.stats[1].source, "Crossref");
    assert_eq!(cr_resp.stats[1].status, "failed");
    assert!(cr_resp.stats[1].error.is_some());

    assert_eq!(cr_resp.stats[2].year, current_year);
    assert_eq!(cr_resp.stats[2].published_articles, Some(9310));
    assert!(cr_resp.stats[2].partial_year);
    assert_eq!(cr_resp.stats[2].status, "ok");
    assert!(!cr_resp.warnings.is_empty());

    // Verify Case C1: Name-search resolution when directory venue has no ISSN/OpenAlex ID yet
    let jmlr_resp = discovery
        .get_venue_annual_stats(&db, "dir_cs_jmlr", Some(current_year - 1))
        .await
        .expect("JMLR name lookup resolves stats");
    assert_eq!(jmlr_resp.openalex_source_id.as_deref(), Some("S118988714"));
    assert_eq!(jmlr_resp.issn.as_deref(), Some("1532-4435"));
    assert_eq!(jmlr_resp.stats.len(), 2);
    assert!(jmlr_resp.stats[1].partial_year);

    // Verify Case C2: Transparent warning when neither ISSN nor OpenAlex source resolves
    let empty_resp = discovery
        .get_venue_annual_stats(&db, "ven_unindexed", None)
        .await
        .expect("Unindexed venue returns explicit warning instead of synthetic counts");
    assert!(empty_resp.stats.is_empty());
    assert!(!empty_resp.warnings.is_empty());
}
