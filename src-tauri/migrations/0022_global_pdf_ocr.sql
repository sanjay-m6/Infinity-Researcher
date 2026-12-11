-- Migration 0022: Global PDF OCR Page Cache, Job History & Default Settings
-- SQLite 3 (WAL mode, Foreign Keys ON)

CREATE TABLE IF NOT EXISTS pdf_ocr_pages (
    id TEXT PRIMARY KEY,
    file_hash TEXT NOT NULL,
    paper_id TEXT,
    page_number INTEGER NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    word_count INTEGER NOT NULL DEFAULT 0,
    char_count INTEGER NOT NULL DEFAULT 0,
    confidence REAL,
    ocr_engine TEXT NOT NULL,
    language_tag TEXT NOT NULL DEFAULT 'en-US',
    ocr_lines_json TEXT,
    image_width INTEGER,
    image_height INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(file_hash, page_number, ocr_engine)
);

CREATE INDEX IF NOT EXISTS idx_pdf_ocr_pages_hash
    ON pdf_ocr_pages(file_hash, page_number);

CREATE INDEX IF NOT EXISTS idx_pdf_ocr_pages_paper
    ON pdf_ocr_pages(paper_id, page_number);

CREATE TABLE IF NOT EXISTS ocr_jobs (
    id TEXT PRIMARY KEY,
    paper_id TEXT,
    file_hash TEXT,
    file_path TEXT NOT NULL,
    file_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    engine_mode TEXT NOT NULL DEFAULT 'hybrid_auto',
    engine_used TEXT,
    language_tag TEXT NOT NULL DEFAULT 'en-US',
    total_pages INTEGER NOT NULL DEFAULT 0,
    completed_pages INTEGER NOT NULL DEFAULT 0,
    failed_pages INTEGER NOT NULL DEFAULT 0,
    avg_confidence REAL,
    error_message TEXT,
    started_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ocr_jobs_paper
    ON ocr_jobs(paper_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ocr_jobs_status
    ON ocr_jobs(status, created_at DESC);

INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES
    ('ocr_enabled', 'true', datetime('now')),
    ('ocr_auto_on_scanned', 'true', datetime('now')),
    ('ocr_engine_mode', 'hybrid_auto', datetime('now')),
    ('ocr_language', 'en-US', datetime('now')),
    ('ocr_max_pages', '30', datetime('now')),
    ('ocr_render_dpi', '200', datetime('now')),
    ('ocr_tesseract_path', '', datetime('now'));
