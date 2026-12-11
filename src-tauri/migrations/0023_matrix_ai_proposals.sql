-- Migration 0023: Matrix Technical Comparison Reports & Research Idea / Proposal Lab
-- Persists structured cross-paper technical syntheses and actionable grounded research proposals per workspace.

CREATE TABLE IF NOT EXISTS matrix_technical_reports (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    paper_ids_json TEXT NOT NULL DEFAULT '[]',
    focus_topic TEXT,
    executive_summary TEXT NOT NULL,
    architecture_matrix_json TEXT NOT NULL DEFAULT '[]',
    benchmark_rows_json TEXT NOT NULL DEFAULT '[]',
    tradeoffs_json TEXT NOT NULL DEFAULT '[]',
    consensus_points_json TEXT NOT NULL DEFAULT '[]',
    divergence_points_json TEXT NOT NULL DEFAULT '[]',
    model_id TEXT,
    is_ai_generated INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES matrix_workspaces(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_matrix_tech_reports_ws
    ON matrix_technical_reports(workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS matrix_proposals (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL,
    focus_angle TEXT,
    target_venue TEXT,
    problem_statement TEXT NOT NULL,
    hypothesis TEXT NOT NULL,
    proposed_methodology TEXT NOT NULL,
    baseline_plan_json TEXT NOT NULL DEFAULT '[]',
    evaluation_metrics_json TEXT NOT NULL DEFAULT '[]',
    expected_outcomes TEXT NOT NULL DEFAULT '',
    risks_and_novelty_caveats TEXT NOT NULL DEFAULT '',
    source_gap_summary TEXT NOT NULL DEFAULT '',
    cited_paper_ids_json TEXT NOT NULL DEFAULT '[]',
    proposal_markdown TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    model_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES matrix_workspaces(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_matrix_proposals_ws
    ON matrix_proposals(workspace_id, updated_at DESC);
