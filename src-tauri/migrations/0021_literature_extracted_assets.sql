-- Migration 0021: Literature Workspace Extracted PDF Assets (Figures, Tables, Equations) & AI Paper Explanations
-- SQLite 3 (WAL mode, Foreign Keys ON)

CREATE TABLE IF NOT EXISTS literature_extracted_assets (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL,
    asset_type TEXT NOT NULL CHECK(asset_type IN ('figure', 'table', 'equation')),
    label TEXT NOT NULL,
    title TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    page_number INTEGER NOT NULL DEFAULT 1,
    image_path TEXT,
    table_json TEXT,
    snippet_text TEXT,
    surrounding_context TEXT,
    ai_explanation TEXT,
    ai_takeaways_json TEXT,
    ai_model TEXT,
    extraction_method TEXT NOT NULL DEFAULT 'pdf_text',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lit_assets_paper_id
    ON literature_extracted_assets(paper_id, page_number);

CREATE TABLE IF NOT EXISTS literature_paper_explanations (
    paper_id TEXT PRIMARY KEY,
    audience_level TEXT NOT NULL DEFAULT 'beginner',
    simple_summary TEXT NOT NULL DEFAULT '',
    problem_statement TEXT NOT NULL DEFAULT '',
    methodology_explained TEXT NOT NULL DEFAULT '',
    findings_explained TEXT NOT NULL DEFAULT '',
    limitations_explained TEXT NOT NULL DEFAULT '',
    real_world_takeaway TEXT NOT NULL DEFAULT '',
    matrix_row_json TEXT,
    notes_json TEXT,
    model_id TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE
);
