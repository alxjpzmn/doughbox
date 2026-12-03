ALTER TABLE trading_rate_limit DROP CONSTRAINT trading_rate_limit_bucket_check;
ALTER TABLE trading_rate_limit ADD CHECK (bucket IN (
    'account_summary','positions','instruments','pending_orders','order_history',
    'dividend_history','transaction_history','limit_order','pie_list','pie_request','export_create','export_status'
));

-- The old orders bucket may contain a refusal from any history endpoint.
-- Preserve outstanding deadlines across deployment, then pace each feed independently.
INSERT INTO trading_rate_limit(environment,scope_kind,scope_id,bucket,next_at,blocked_until,interval_millis)
SELECT old.environment,old.scope_kind,old.scope_id,new.bucket,old.next_at,old.blocked_until,old.interval_millis
FROM trading_rate_limit old CROSS JOIN (VALUES ('dividend_history'),('transaction_history')) AS new(bucket)
WHERE old.bucket='order_history';
