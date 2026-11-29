-- NULL means an interrupted request has no trustworthy pre-request snapshot
-- (including requests started by older workers). Never adopt a listed report
-- for such a request merely because its time bounds match.
ALTER TABLE t212_sync_run ADD COLUMN prior_report_ids text[];
