-- Migration 0025: Phase 2 — Full Per-Project Isolation, Grounded Topic Candidates,
-- Structured Evidence, Study Logs, Editorial Submissions & Research Profiles.
-- Strictly additive & non-destructive: all legacy rows keep project_id = NULL (global scope).

-- 1. Nullable project_id scoping columns on existing cross-workflow tables
ALTER TABLE matrix_workspaces ADD COLUMN project_id TEXT NULL REFERENCES research_projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_matrix_workspaces_project ON matrix_workspaces(project_id);

ALTER TABLE writing_sessions ADD COLUMN project_id TEXT NULL REFERENCES research_projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_writing_sessions_project ON writing_sessions(project_id);

ALTER TABLE citation_audits ADD COLUMN project_id TEXT NULL REFERENCES research_projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_citation_audits_project ON citation_audits(project_id);

ALTER TABLE saved_integrity_reports ADD COLUMN project_id TEXT NULL REFERENCES research_projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_saved_integrity_reports_project ON saved_integrity_reports(project_id);

ALTER TABLE readability_reports ADD COLUMN project_id TEXT NULL REFERENCES research_projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_readability_reports_project ON readability_reports(project_id);

ALTER TABLE evidence_copilot_sessions ADD COLUMN project_id TEXT NULL REFERENCES research_projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_evidence_copilot_sessions_project ON evidence_copilot_sessions(project_id);

-- 2. Project-local paper screening decision (separate from global Library reading_status)
ALTER TABLE project_papers ADD COLUMN screening_status TEXT NOT NULL DEFAULT 'undecided'
    CHECK (screening_status IN ('undecided', 'include', 'maybe', 'exclude'));

-- 3. Persisted Step 3 Research Profile & Constraints per project
CREATE TABLE IF NOT EXISTS project_research_profiles (
    project_id TEXT PRIMARY KEY REFERENCES research_projects(id) ON DELETE CASCADE,
    academic_level TEXT,
    experience_level TEXT,
    programming_language TEXT,
    available_duration_days INTEGER,
    available_hardware TEXT,
    dataset_availability TEXT,
    publication_goal TEXT,
    budget_tier TEXT,
    intended_output TEXT,
    updated_at TEXT NOT NULL
);

-- 4. Grounded AI & Manual Research Topic Candidates
CREATE TABLE IF NOT EXISTS project_topic_candidates (
    id TEXT PRIMARY KEY,
    project_id TEXT NULL REFERENCES research_projects(id) ON DELETE SET NULL,
    session_key TEXT NOT NULL DEFAULT 'wizard',
    title TEXT NOT NULL,
    research_question TEXT NOT NULL DEFAULT '',
    problem_statement TEXT NOT NULL DEFAULT '',
    proposed_solution TEXT NOT NULL DEFAULT '',
    gap_note TEXT NOT NULL DEFAULT '',
    difficulty TEXT NOT NULL DEFAULT 'Intermediate',
    estimated_days INTEGER,
    required_data TEXT NOT NULL DEFAULT '',
    hardware_needs TEXT NOT NULL DEFAULT '',
    limitations TEXT NOT NULL DEFAULT '',
    supporting_sources_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'suggested'
        CHECK (status IN ('suggested', 'shortlisted', 'selected', 'dismissed')),
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_topic_candidates_project ON project_topic_candidates(project_id);
CREATE INDEX IF NOT EXISTS idx_topic_candidates_session ON project_topic_candidates(session_key);

-- 5. Structured Per-Project Evidence Records (distinct from global paper notes)
CREATE TABLE IF NOT EXISTS project_evidence_records (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    evidence_type TEXT NOT NULL DEFAULT 'exact_quote'
        CHECK (evidence_type IN ('exact_quote', 'paraphrase', 'ai_interpretation')),
    page_number INTEGER,
    section_label TEXT,
    quoted_text TEXT NOT NULL,
    interpretation TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    source_version TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_project_evidence_project ON project_evidence_records(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_evidence_paper ON project_evidence_records(paper_id);

-- 6. Lightweight Study & Experiment Log (metadata log only — not an execution engine)
CREATE TABLE IF NOT EXISTS project_experiment_records (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    task_id TEXT NULL REFERENCES project_tasks(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    protocol_summary TEXT NOT NULL DEFAULT '',
    dataset_name TEXT,
    parameters_json TEXT NOT NULL DEFAULT '{}',
    metrics_json TEXT NOT NULL DEFAULT '{}',
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'planned'
        CHECK (status IN ('planned', 'running', 'completed', 'discarded')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_project_experiments_project ON project_experiment_records(project_id, updated_at DESC);

-- 7. Manual Editorial Submission Tracker (evidence-backed publication record)
CREATE TABLE IF NOT EXISTS project_submissions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    venue_id TEXT NULL REFERENCES publish_venues(id) ON DELETE SET NULL,
    venue_name TEXT NOT NULL,
    reference_code TEXT,
    submitted_at TEXT,
    status TEXT NOT NULL DEFAULT 'drafting'
        CHECK (status IN ('drafting', 'submitted', 'under_review', 'revision_requested', 'accepted', 'rejected', 'published')),
    decision_evidence TEXT,
    manuscript_version TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_project_submissions_project ON project_submissions(project_id, updated_at DESC);
