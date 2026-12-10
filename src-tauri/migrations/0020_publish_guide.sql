-- Migration 0020: Infinity Publish Guide Schema
-- SQLite 3 (WAL mode, Foreign Keys ON, FTS5 enabled)

-- 1. Canonical Publication Venues Catalog
CREATE TABLE IF NOT EXISTS publish_venues (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    venue_type TEXT NOT NULL DEFAULT 'unknown',
    issn TEXT,
    eissn TEXT,
    issn_l TEXT,
    openalex_source_id TEXT UNIQUE,
    crossref_issn TEXT,
    doaj_id TEXT UNIQUE,
    publisher TEXT,
    country_code TEXT,
    homepage_url TEXT,
    guidelines_url TEXT,
    submission_url TEXT,
    apc_policy_url TEXT,
    ethics_policy_url TEXT,
    rss_feed_url TEXT,
    bundled_template_id TEXT,
    publication_route TEXT NOT NULL DEFAULT 'unknown',
    is_open_access INTEGER,
    is_free_to_read INTEGER,
    is_free_to_publish INTEGER,
    submission_fee_json TEXT,
    apc_fee_json TEXT,
    oa_fee_json TEXT,
    conference_fee_json TEXT,
    extra_charges_json TEXT NOT NULL DEFAULT '[]',
    waiver_policy TEXT,
    fee_source_url TEXT,
    fee_last_verified_at TEXT,
    verification_status TEXT NOT NULL DEFAULT 'unverified',
    scopus_status TEXT,
    wos_status TEXT,
    doaj_status TEXT,
    peer_review_policy TEXT,
    editorial_board_url TEXT,
    retraction_policy_url TEXT,
    verification_signals_json TEXT NOT NULL DEFAULT '[]',
    last_verified_at TEXT,
    sources_provenance_json TEXT NOT NULL DEFAULT '[]',
    topics_json TEXT NOT NULL DEFAULT '[]',
    metrics_json TEXT,
    is_followed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publish_venues_norm_name ON publish_venues(normalized_name);
CREATE INDEX IF NOT EXISTS idx_publish_venues_issn ON publish_venues(issn) WHERE issn IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_publish_venues_eissn ON publish_venues(eissn) WHERE eissn IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_publish_venues_issn_l ON publish_venues(issn_l) WHERE issn_l IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_publish_venues_followed ON publish_venues(is_followed);
CREATE INDEX IF NOT EXISTS idx_publish_venues_type ON publish_venues(venue_type);
CREATE INDEX IF NOT EXISTS idx_publish_venues_verification ON publish_venues(verification_status);

-- 2. Manuscript Analyses
CREATE TABLE IF NOT EXISTS publish_manuscript_analyses (
    id TEXT PRIMARY KEY NOT NULL,
    paper_id TEXT NULL REFERENCES papers(id) ON DELETE SET NULL,
    project_id TEXT NULL REFERENCES research_projects(id) ON DELETE SET NULL,
    file_path TEXT,
    file_name TEXT NOT NULL,
    file_type TEXT NOT NULL,
    file_hash TEXT NOT NULL,
    extraction_method TEXT NOT NULL,
    requires_ocr INTEGER NOT NULL DEFAULT 0,
    title TEXT,
    abstract_text TEXT,
    keywords_json TEXT NOT NULL DEFAULT '[]',
    research_domain TEXT,
    subdomains_json TEXT NOT NULL DEFAULT '[]',
    objectives_json TEXT NOT NULL DEFAULT '[]',
    methodology_summary TEXT,
    contributions_json TEXT NOT NULL DEFAULT '[]',
    findings_summary TEXT,
    sections_json TEXT NOT NULL DEFAULT '[]',
    references_json TEXT NOT NULL DEFAULT '[]',
    metrics_json TEXT,
    declarations_detected_json TEXT,
    ai_provider_used TEXT,
    warnings_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publish_analyses_paper ON publish_manuscript_analyses(paper_id);
CREATE INDEX IF NOT EXISTS idx_publish_analyses_project ON publish_manuscript_analyses(project_id);
CREATE INDEX IF NOT EXISTS idx_publish_analyses_hash ON publish_manuscript_analyses(file_hash);

-- 3. Versioned Venue Author Guidelines
CREATE TABLE IF NOT EXISTS publish_guideline_versions (
    id TEXT PRIMARY KEY NOT NULL,
    venue_id TEXT NOT NULL REFERENCES publish_venues(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL,
    source_url TEXT NOT NULL,
    retrieval_method TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    etag TEXT,
    last_modified TEXT,
    effective_date TEXT,
    retrieved_at TEXT NOT NULL,
    verification_status TEXT NOT NULL DEFAULT 'unverified',
    raw_text TEXT NOT NULL,
    parsed_rules_json TEXT NOT NULL DEFAULT '{}',
    diff_from_prev_json TEXT,
    change_summary TEXT,
    ai_explanation TEXT,
    change_severity TEXT,
    is_current INTEGER NOT NULL DEFAULT 1,
    UNIQUE(venue_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_publish_gv_venue ON publish_guideline_versions(venue_id);
CREATE INDEX IF NOT EXISTS idx_publish_gv_current ON publish_guideline_versions(venue_id, is_current);
CREATE INDEX IF NOT EXISTS idx_publish_gv_hash ON publish_guideline_versions(venue_id, content_hash);

-- 4. Guideline Chunks & FTS5 Index (Join ONLY via c.id = fts.chunk_id)
CREATE TABLE IF NOT EXISTS publish_guideline_chunks (
    id TEXT PRIMARY KEY NOT NULL,
    version_id TEXT NOT NULL REFERENCES publish_guideline_versions(id) ON DELETE CASCADE,
    venue_id TEXT NOT NULL REFERENCES publish_venues(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    rule_category TEXT NOT NULL,
    section_title TEXT,
    content_text TEXT NOT NULL,
    token_count INTEGER NOT NULL DEFAULT 0,
    source_url TEXT NOT NULL,
    retrieved_at TEXT NOT NULL,
    embedding_json TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publish_gc_version ON publish_guideline_chunks(version_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_publish_gc_venue ON publish_guideline_chunks(venue_id);
CREATE INDEX IF NOT EXISTS idx_publish_gc_category ON publish_guideline_chunks(rule_category);

CREATE VIRTUAL TABLE IF NOT EXISTS publish_guideline_chunks_fts USING fts5(
    chunk_id UNINDEXED,
    venue_id UNINDEXED,
    version_id UNINDEXED,
    rule_category UNINDEXED,
    source_url UNINDEXED,
    retrieved_at UNINDEXED,
    section_title,
    content_text,
    tokenize='unicode61 remove_diacritics 1'
);

CREATE TRIGGER IF NOT EXISTS trg_publish_guideline_chunks_insert
AFTER INSERT ON publish_guideline_chunks
BEGIN
    INSERT INTO publish_guideline_chunks_fts (
        chunk_id, venue_id, version_id, rule_category, source_url, retrieved_at, section_title, content_text
    )
    VALUES (
        NEW.id, NEW.venue_id, NEW.version_id, NEW.rule_category, NEW.source_url, NEW.retrieved_at,
        coalesce(NEW.section_title, ''), NEW.content_text
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_publish_guideline_chunks_update
AFTER UPDATE OF version_id, venue_id, rule_category, source_url, retrieved_at, section_title, content_text ON publish_guideline_chunks
BEGIN
    DELETE FROM publish_guideline_chunks_fts WHERE chunk_id = OLD.id;
    INSERT INTO publish_guideline_chunks_fts (
        chunk_id, venue_id, version_id, rule_category, source_url, retrieved_at, section_title, content_text
    )
    VALUES (
        NEW.id, NEW.venue_id, NEW.version_id, NEW.rule_category, NEW.source_url, NEW.retrieved_at,
        coalesce(NEW.section_title, ''), NEW.content_text
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_publish_guideline_chunks_delete
AFTER DELETE ON publish_guideline_chunks
BEGIN
    DELETE FROM publish_guideline_chunks_fts WHERE chunk_id = OLD.id;
END;

-- 5. Venue Monitors (Followed Venues & Circuit Breaker State)
CREATE TABLE IF NOT EXISTS publish_venue_monitors (
    id TEXT PRIMARY KEY NOT NULL,
    venue_id TEXT NOT NULL UNIQUE REFERENCES publish_venues(id) ON DELETE CASCADE,
    poll_interval_hours INTEGER NOT NULL DEFAULT 24,
    last_checked_at TEXT,
    next_check_at TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    consecutive_errors INTEGER NOT NULL DEFAULT 0,
    circuit_state TEXT NOT NULL DEFAULT 'closed',
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publish_monitors_due ON publish_venue_monitors(status, next_check_at);

-- 6. Publish Guide Notifications Feed
CREATE TABLE IF NOT EXISTS publish_notifications (
    id TEXT PRIMARY KEY NOT NULL,
    venue_id TEXT NULL REFERENCES publish_venues(id) ON DELETE SET NULL,
    monitor_id TEXT NULL REFERENCES publish_venue_monitors(id) ON DELETE SET NULL,
    guideline_version_id TEXT NULL REFERENCES publish_guideline_versions(id) ON DELETE SET NULL,
    notification_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    diff_json TEXT,
    official_source_url TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    email_sent_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publish_notifications_unread ON publish_notifications(is_read, created_at);
CREATE INDEX IF NOT EXISTS idx_publish_notifications_venue ON publish_notifications(venue_id, created_at);

-- 7. Manuscript-vs-Venue Compliance Reports
CREATE TABLE IF NOT EXISTS publish_compliance_reports (
    id TEXT PRIMARY KEY NOT NULL,
    analysis_id TEXT NOT NULL REFERENCES publish_manuscript_analyses(id) ON DELETE CASCADE,
    venue_id TEXT NOT NULL REFERENCES publish_venues(id) ON DELETE CASCADE,
    guideline_version_id TEXT NULL REFERENCES publish_guideline_versions(id) ON DELETE SET NULL,
    overall_status TEXT NOT NULL,
    score REAL NOT NULL DEFAULT 0.0,
    checks_json TEXT NOT NULL DEFAULT '[]',
    ai_summary TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publish_compliance_analysis ON publish_compliance_reports(analysis_id, created_at);
CREATE INDEX IF NOT EXISTS idx_publish_compliance_venue ON publish_compliance_reports(venue_id, created_at);

-- 8. Publish Guidance Sessions & Messages
CREATE TABLE IF NOT EXISTS publish_guidance_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    analysis_id TEXT NULL REFERENCES publish_manuscript_analyses(id) ON DELETE SET NULL,
    venue_id TEXT NULL REFERENCES publish_venues(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publish_guidance_sessions_updated ON publish_guidance_sessions(updated_at);

CREATE TABLE IF NOT EXISTS publish_guidance_messages (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES publish_guidance_sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    citations_json TEXT NOT NULL DEFAULT '[]',
    guideline_version_ids_json TEXT NOT NULL DEFAULT '[]',
    provider_id TEXT,
    model_name TEXT,
    is_verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publish_guidance_messages_session ON publish_guidance_messages(session_id, created_at);
