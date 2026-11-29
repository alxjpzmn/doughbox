//! Practice trades are evidence for reconciliation, not entries in any portfolio
//! table. Keep their exact accounting values in the same tagged format as saved
//! observations; only the importer/reviewer needs to read this ledger.
use tokio_postgres::Transaction;

use super::T212Financial;
use crate::database::models::auth::UserId;

pub(super) async fn is_practice(user: &UserId, tx: &Transaction<'_>, account: Option<&str>) -> anyhow::Result<bool> {
    let Some(account) = account else { return Ok(false); };
    Ok(tx.query_one("SELECT environment='demo' FROM t212_sync_account WHERE user_id=$1 AND id=$2",
        &[&user.as_str(), &account]).await?.get(0))
}

pub(super) async fn insert(user: &UserId, tx: &Transaction<'_>, id: &str, financial: &T212Financial) -> anyhow::Result<()> {
    tx.execute("INSERT INTO t212_practice_activity(user_id,id,kind,date,financial) VALUES($1,$2,$3,$4,$5)",
        &[&user.as_str(), &id, &financial.kind(), &financial.date(), &serde_json::to_value(financial)?]).await?;
    Ok(())
}

// All identifiers supplied by the caller are closed server-side literals. Return
// typed PostgreSQL ledger columns for both stores (including exact NUMERICs in
// pre-migration rows), so all matching uses the same financial reconstruction.
pub(super) fn candidate_query(table: &str, key: &str, link: &str, kind: &str) -> String {
    format!("WITH observed AS (
        SELECT o.event_id FROM t212_import_row o WHERE o.user_id=$1 AND o.state IN ('matched','inserted')
        AND (o.raw_id=ANY($4) OR o.fingerprint=ANY($5)))
        SELECT l.*,l.{key} AS ledger_id,e.id AS event_id,e.account_id,
               COALESCE(e.withholding_tax_reported,true) AS withholding_tax_reported,false AS practice
        FROM {table} l LEFT JOIN t212_activity_event e ON e.user_id=l.user_id AND e.{link}=l.{key}
        WHERE $6::boolean IS NOT TRUE AND l.user_id=$1 AND l.broker='Trading212' AND
              (l.date=ANY($2) OR l.{key}=ANY($3) OR e.id IN (SELECT event_id FROM observed))
        UNION ALL
        SELECT l.*,p.id AS ledger_id,e.id AS event_id,e.account_id,e.withholding_tax_reported,true AS practice
        FROM t212_practice_activity p JOIN t212_activity_event e
          ON e.user_id=p.user_id AND e.kind=p.kind AND e.practice_id=p.id
        CROSS JOIN LATERAL jsonb_populate_record(NULL::{table},p.financial->'value') l
        WHERE $6::boolean IS NOT FALSE AND p.user_id=$1 AND p.kind='{kind}' AND
              (p.date=ANY($2) OR p.id=ANY($3) OR e.id IN (SELECT event_id FROM observed))
        ORDER BY ledger_id, practice")
}
