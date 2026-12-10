-- Repair papers that have a downloaded or verified attached PDF file (and are not merged
-- duplicates) whose is_saved flag remained 0 due to an earlier FK-stub import race.
UPDATE papers
SET is_saved = 1,
    updated_at = datetime('now')
WHERE is_saved = 0
  AND merged_into_id IS NULL
  AND (
    has_file = 1
    OR (local_pdf_path IS NOT NULL AND trim(local_pdf_path) != '')
    OR id IN (SELECT DISTINCT paper_id FROM download_jobs WHERE status = 'completed')
  );
