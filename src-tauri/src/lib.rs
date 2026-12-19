pub mod academic_sources;
pub mod agents;
pub mod ai_engine;
pub mod autoraters;
pub mod commands;
pub mod config;
pub mod database;
pub mod domain;
pub mod errors;
pub mod logging;
pub mod pipeline;
pub mod platform;
pub mod prompts;
pub mod repositories;
pub mod scrapers;
pub mod services;
pub mod state;
pub mod tray;

use std::sync::Arc;
use tauri::Manager;

use commands::*;
use database::Database;
use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    logging::init_logging();
    tracing::info!("Starting Infinity Researcher desktop backend");

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve application data directory");
            let legacy_db_path = app_data_dir.join("research-paper-scraper.sqlite3");
            let db_path = if legacy_db_path.exists() {
                legacy_db_path
            } else {
                app_data_dir.join("infinity-researcher.sqlite3")
            };
            tracing::info!(path = %db_path.display(), "Initializing SQLite database");

            let database = Arc::new(
                Database::open_file(&db_path)
                    .expect("Failed to initialize SQLite database at app-data path"),
            );

            let state = AppState::new(crate::config::AppConfig::default(), Some(database.clone()));
            let dm = state.download_manager.clone();
            let ocr_svc = state.ocr_service.clone();
            let ai_svc = state.ai_provider_service.clone();
            let app_handle = app.handle().clone();
            let poller_ai = state.ai_provider_service.clone();
            let poller_robots = state.publish_guide_robots_cache.clone();
            let poller_orchestra = state.paper_orchestra.clone();
            let poller_cancel = state.publish_guide_poller_cancel.clone();
            let dm_app_handle = app_handle.clone();
            tauri::async_runtime::block_on(async move {
                dm.set_app_handle(dm_app_handle).await;
                dm.set_ocr_context(ocr_svc, ai_svc).await;
            });
            crate::services::publish_guide::GuidelineMonitorService::start_background_poller(
                database,
                poller_ai,
                poller_robots,
                poller_orchestra,
                app_handle,
                poller_cancel,
            );
            app.manage(state);
            app.manage(crate::ai_engine::LocalAiState::default());

            if let Err(err) = tray::setup_system_tray(app) {
                tracing::warn!(error = %err, "System tray initialization skipped");
            }

            let launched_via_autostart =
                std::env::args().any(|a| a == crate::services::autostart::AUTOSTART_ARG);
            let mut should_start_minimized = false;
            if launched_via_autostart {
                if let Some(app_state) = app.try_state::<AppState>() {
                    if let Ok(db) = app_state.db() {
                        if let Ok(Some(val)) = crate::services::SettingsService::get_setting(
                            db,
                            crate::commands::window::SETTING_START_MINIMIZED,
                        ) {
                            should_start_minimized = val.eq_ignore_ascii_case("true");
                        }
                    }
                    if should_start_minimized {
                        app_state
                            .launched_minimized
                            .store(true, std::sync::atomic::Ordering::SeqCst);
                        if let Some(main_win) = app.get_webview_window("main") {
                            let _ = main_win.hide();
                        }
                    }
                }
            }

            if !should_start_minimized {
                let failsafe_app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(800)).await;
                    crate::commands::window::reveal_main_window_once(&failsafe_app);
                });
            }

            Ok(())
        })
        .on_page_load(|webview, payload| {
            if webview.label() == "main"
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
            {
                crate::commands::window::reveal_main_window_once(webview.app_handle());
            }
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let app = window.app_handle().clone();
                    let is_quitting = app
                        .try_state::<AppState>()
                        .map(|s| s.is_quitting.load(std::sync::atomic::Ordering::SeqCst))
                        .unwrap_or(false);
                    if !is_quitting {
                        api.prevent_close();
                        tauri::async_runtime::spawn(async move {
                            crate::commands::window::handle_window_close_intent(&app).await;
                        });
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            app_health,
            app_ping,
            app_platform,
            list_papers,
            get_paper,
            create_paper,
            update_paper,
            delete_paper,
            toggle_save_paper,
            touch_paper_opened,
            list_collections,
            create_collection,
            update_collection,
            delete_collection,
            add_paper_to_collection,
            remove_paper_from_collection,
            list_tags,
            assign_tag_to_paper,
            remove_tag_from_paper,
            get_notes_for_paper,
            save_note,
            delete_note,
            search_notes,
            list_saved_searches,
            get_saved_search,
            create_saved_search,
            update_saved_search,
            delete_saved_search,
            touch_saved_search,
            get_app_setting,
            set_app_setting,
            list_app_settings,
            list_sources,
            get_database_info,
            list_academic_providers,
            search_academic_sources,
            import_search_results,
            get_provider_config_status,
            set_provider_api_key,
            check_academic_provider_health,
            get_provider_capabilities,
            enrich_paper_metadata,
            list_crawl_profiles,
            get_crawl_profile,
            create_crawl_profile,
            update_crawl_profile,
            delete_crawl_profile,
            preview_url_extraction,
            start_crawl_job,
            pause_crawl_job,
            resume_crawl_job,
            cancel_crawl_job,
            get_crawl_job,
            list_crawl_jobs,
            list_crawled_papers,
            import_crawled_papers,
            check_website_policy,
            import_single_page,
            search_website_sources,
            list_website_search_sources,
            get_scraping_engine_diagnostics,
            import_discovered_search_result,
            start_website_search_stream,
            cancel_website_search,
            start_python_search_stream,
            cancel_python_search,
            list_python_search_sources,
            get_python_engine_status,
            fetch_remote_pdf_preview,
            get_processing_overview,
            start_metadata_normalization,
            start_duplicate_scan,
            start_pdf_verification,
            list_duplicate_candidates,
            resolve_duplicate_candidate,
            merge_papers,
            list_paper_files,
            list_processing_jobs,
            get_paper_identifiers,
            set_paper_reading_status,
            set_paper_reading_progress,
            bulk_update_reading_status,
            rebuild_search_index,
            bulk_add_to_collection,
            bulk_remove_from_collection,
            create_tag,
            rename_tag,
            delete_tag,
            bulk_assign_tags,
            bulk_remove_tags,
            get_paper_document_status,
            open_paper_document,
            read_paper_pdf,
            get_paper_pdf_info,
            verify_discovered_pdf,
            resolve_paper_pdf,
            enqueue_pdf_download,
            enqueue_bulk_pdf_downloads,
            cancel_pdf_download,
            retry_pdf_download,
            list_pdf_download_jobs,
            clear_completed_pdf_downloads,
            delete_pdf_download_job,
            get_download_storage_metrics,
            clean_orphaned_downloads,
            extract_pdf_metadata,
            save_reader_state,
            get_reader_state,
            prepare_citation_export,
            execute_citation_export,
            get_ieee_reading_details,
            import_local_oa_pdf,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_is_maximized,
            window_start_dragging,
            window_hide_to_tray,
            window_show_from_tray,
            app_frontend_ready,
            app_quit,
            get_active_background_tasks,
            get_system_behavior_settings,
            set_close_behavior,
            set_autostart_enabled,
            set_start_minimized_to_tray,
            check_app_update_fallback,
            download_and_launch_update_installer,
            list_ai_providers,
            get_ai_provider,
            save_ai_provider,
            delete_ai_provider,
            set_ai_provider_enabled,
            set_ai_provider_model,
            set_ai_provider_credential,
            clear_ai_provider_credential,
            test_ai_provider,
            diagnose_ai_system,
            test_ai_generation,
            list_ai_task_routes,
            set_ai_task_route,
            get_ai_settings,
            update_ai_settings,
            index_paper_for_rag,
            index_paper_page_texts,
            get_paper_rag_chunks,
            search_rag_passages,
            search_rag_passages_multi,
            validate_ai_citations,
            generate_ai_response,
            list_ai_chat_sessions,
            create_ai_chat_session,
            delete_ai_chat_session,
            list_ai_chat_messages,
            save_ai_chat_message,
            clear_ai_chat_session,
            get_ai_recommendations,
            submit_recommendation_feedback,
            run_ai_evaluation,
            list_ai_evaluations,
            list_ai_finetuning_jobs,
            get_ai_hardware_info,
            create_ai_finetuning_job,
            list_matrix_workspaces,
            get_matrix_workspace_detail,
            create_matrix_workspace,
            rename_matrix_workspace,
            update_matrix_columns,
            delete_matrix_workspace,
            add_paper_to_matrix,
            remove_paper_from_matrix,
            upsert_matrix_extraction,
            delete_matrix_extraction,
            extract_matrix_fields,
            ai_extract_matrix_fields,
            generate_technical_comparison,
            get_latest_technical_comparison,
            list_matrix_proposals,
            generate_matrix_proposal,
            refine_matrix_proposal,
            upsert_matrix_proposal,
            delete_matrix_proposal,
            export_matrix_csv,
            create_evidence_copilot_session,
            list_evidence_copilot_sessions,
            get_evidence_copilot_messages,
            ask_evidence_copilot,
            clear_evidence_copilot_messages,
            ingest_document_content,
            start_analysis_job,
            get_analysis_job_status,
            cancel_analysis_job,
            save_integrity_report,
            get_integrity_report,
            list_saved_integrity_reports,
            delete_integrity_report,
            update_integrity_finding_review,
            save_citation_audit,
            get_citation_audit,
            list_citation_audits,
            save_writing_revision,
            list_writing_revisions,
            save_readability_report,
            get_readability_report_by_hash,
            extract_document_text,
            extract_manuscript_package,
            extract_manuscript_package_from_bytes,
            extract_manuscript_concepts_ai,
            detect_ai_signals,
            verify_citations_live,
            scan_manuscript_similarity,
            analyze_ai_text_signals,
            auth_signup,
            auth_login,
            auth_logout,
            auth_lock,
            auth_unlock,
            auth_get_current_session,
            auth_restore_remembered_session,
            auth_get_preferences,
            auth_update_preferences,
            auth_change_password,
            auth_touch_activity,
            list_research_domains,
            create_custom_research_domain,
            create_research_project,
            update_research_project,
            get_research_project,
            list_research_projects,
            archive_research_project,
            delete_research_project,
            create_project_milestone,
            update_project_milestone,
            delete_project_milestone,
            list_project_milestones,
            create_project_task,
            update_project_task,
            update_project_task_status,
            delete_project_task,
            list_project_tasks,
            add_task_dependency,
            remove_task_dependency,
            link_paper_to_project,
            unlink_paper_from_project,
            list_project_papers,
            link_paper_to_task,
            unlink_paper_from_task,
            list_task_papers,
            list_project_activity,
            get_project_research_profile,
            upsert_project_research_profile,
            update_project_paper_screening,
            recommend_research_titles,
            list_topic_candidates,
            save_topic_candidate,
            delete_topic_candidate,
            list_project_evidence,
            create_project_evidence,
            update_project_evidence,
            delete_project_evidence,
            list_project_experiments,
            upsert_project_experiment,
            delete_project_experiment,
            list_project_submissions,
            create_project_submission,
            update_project_submission,
            delete_project_submission,
            bind_record_to_project,
            list_scoped_record_ids,
            export_project_bundle,
            generate_ai_project_plan,
            apply_ai_project_plan,
            ask_project_ai_assistant,
            ai_engine::get_hardware_profile,
            ai_engine::download_ai_model,
            ai_engine::list_installed_ai_models,
            ai_engine::start_in_app_ai_engine,
            ai_engine::stop_in_app_ai_engine,
            ai_engine::get_ai_engine_status,
            check_paper_orchestra_health,
            install_builtin_tex_engine,
            check_tex_environment,
            compile_tex_document,
            cancel_tex_compile,
            export_tex_pdf,
            get_paper_orchestra_settings,
            save_paper_orchestra_settings,
            load_cvpr_example,
            list_available_examples,
            load_example_by_id,
            list_available_templates,
            run_upstream_research,
            start_paper_pipeline,
            cancel_paper_pipeline,
            start_batch_paper_pipeline,
            get_pipeline_run_artifacts,
            read_pipeline_binary_file,
            export_latex_zip,
            save_pipeline_pdf_to_path,
            run_autorater_agent_review,
            run_autorater_citation_f1,
            run_autorater_lit_review,
            run_autorater_sxs,
            publish_guide_seed_bundled_venues,
            publish_guide_seed_directory_venues,
            publish_guide_analyze_manuscript,
            publish_guide_list_analyses,
            publish_guide_get_analysis,
            publish_guide_delete_analysis,
            publish_guide_discover_venues,
            publish_guide_search_venues,
            publish_guide_get_venue_details,
            publish_guide_get_venue_annual_stats,
            publish_guide_verify_venue,
            publish_guide_recommend_venues,
            publish_guide_follow_venue,
            publish_guide_unfollow_venue,
            publish_guide_list_monitors,
            publish_guide_poll_venue_guidelines,
            publish_guide_list_guideline_versions,
            publish_guide_search_guidelines,
            publish_guide_check_readiness,
            publish_guide_list_compliance_reports,
            publish_guide_ask_guidance,
            publish_guide_list_guidance_sessions,
            publish_guide_list_guidance_messages,
            publish_guide_delete_guidance_session,
            publish_guide_list_notifications,
            publish_guide_unread_count,
            publish_guide_mark_notification_read,
            publish_guide_mark_all_notifications_read,
            publish_guide_get_preferences,
            publish_guide_save_preferences,
            publish_guide_batch_lookup_venues,
            publish_guide_import_scopus_list,
            literature_ingest_pdf_file,
            literature_extract_paper_assets,
            literature_list_paper_assets,
            literature_read_asset_image,
            literature_get_paper_explanation,
            literature_explain_paper_comprehensive,
            literature_explain_asset,
            literature_synthesize_cross_paper_gaps,
            literature_draft_section_with_ai,
            ocr_get_settings,
            ocr_save_settings,
            ocr_get_capabilities,
            ocr_run_paper,
            ocr_run_file,
            ocr_run_page_images,
            ocr_submit_rendered_pages,
            ocr_read_render_source_bytes,
            ocr_get_paper_pages,
            ocr_run_library_batch,
            ocr_list_candidates,
            ocr_cancel_job,
            ocr_list_jobs,
            ocr_clear_cache,
            ocr_cache_metrics,
            // CPM Scheduling & Intelligence
            get_project_schedule,
            calculate_project_cpm,
            validate_project_schedule,
            get_project_schedule_summary,
            get_critical_paths,
            get_schedule_warnings,
            get_schedule_settings,
            update_schedule_settings,
            list_project_holidays,
            add_project_holiday,
            delete_project_holiday,
            create_scheduled_task,
            update_task_schedule,
            batch_convert_estimated_hours,
            add_task_dependency_detailed,
            update_dependency_relationship,
            remove_dependency_by_id,
            simulate_task_delay,
            simulate_schedule_changes,
            apply_schedule_simulation,
            save_simulation_scenario,
            list_simulation_scenarios,
            delete_simulation_scenario,
            calculate_project_pert,
            run_monte_carlo_simulation,
            cancel_monte_carlo_simulation,
            save_schedule_baseline,
            list_schedule_baselines,
            compare_schedule_baseline,
            delete_schedule_baseline,
            save_graph_layout,
            get_graph_layout,
            reset_graph_layout,
            list_schedule_snapshots,
            list_schedule_notifications,
            mark_schedule_notification_read,
            list_cpm_research_templates,
            apply_cpm_research_template,
            export_schedule_report,
            import_schedule_json,
            ai_generate_cpm_schedule,
            ai_explain_cpm_insights,
        ])
        .build(tauri::generate_context!())
        .expect("Failed to build Tauri desktop application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    state.publish_guide_poller_cancel.cancel();
                    state.ocr_service.cancel_all_sync();
                }
                if let Some(ai_state) = app_handle.try_state::<crate::ai_engine::LocalAiState>() {
                    let mut guard = ai_state
                        .server_process
                        .lock()
                        .unwrap_or_else(|e| e.into_inner());
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                    }
                }
            }
        });
}
