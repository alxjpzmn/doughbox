-- Two different cursors may return identical financial rows. Content hashes
-- verify a replay but cannot identify which occurrences a run has claimed.
ALTER TABLE t212_import_batch ADD COLUMN history_page_key TEXT;
CREATE UNIQUE INDEX t212_history_page_identity
    ON t212_import_batch(user_id,sync_run_id,report_from,report_to,history_page_key)
    WHERE history_page_key IS NOT NULL;

-- A run partway through the old listing protocol has no record of which
-- cursors produced its committed batches. Neither equal nor unequal bytes
-- establish occurrence identity. Start the next scan with an empty claim set,
-- retaining every observation/decision and the last completed checkpoint.
UPDATE t212_sync_run r
SET status='failed', finished_at=clock_timestamp(), error_code='history_rescan_required',
    error_message='History page tracking changed. Start a new sync to reconcile this interval. Previously imported activity and reviews are retained.'
WHERE r.status IN ('queued','running','waiting','needs_review')
  AND r.phase IN ('history_orders','history_dividends','history_transactions')
  AND EXISTS (SELECT 1 FROM t212_import_batch b
              WHERE b.user_id=r.user_id AND b.sync_run_id=r.id
                AND b.report_from=r.report_from AND b.report_to=r.report_to);
