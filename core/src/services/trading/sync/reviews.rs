//! Owner-local reconciliation of staged financial observations. Review never
//! contacts the broker or recalculates the financial values saved by preparation.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use anyhow::ensure;
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};
use tokio_postgres::{Client, IsolationLevel, Row, Transaction};
use utoipa::ToSchema;

use super::{store, T212ImportBatchSummary, T212SyncError, T212SyncStatus};
use crate::{
    database::{db_client, models::auth::UserId, queries::trading212_import},
    services::{
        auth::AuthError,
        importers::trading212::{
            candidates_for_rows, canonical_timestamp, create_event, current_evidence_conflicts, fingerprint_native,
            insert_financial, legacy_fx_source_matches, legacy_income_key_matches, withholding_reported,
            Candidate, NewActivityEvent, PreparedT212Row, T212Financial,
        },
        shared::util::hash_string,
    },
};

#[derive(Debug, Serialize, ToSchema)]
pub struct T212ReviewCandidate {
    pub kind: String,
    pub ledger_id: String,
    pub event_id: Option<String>,
    pub account_id: Option<String>,
    pub practice: bool,
    pub import_source: Option<String>,
    pub imported_at: Option<DateTime<Utc>>,
    pub evidence_version: String,
    pub native_source: &'static str,
    pub native: Value,
    pub recorded: Value,
    pub values_differ: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct T212ReviewItem {
    pub batch_id: String,
    pub row_number: i32,
    pub version: i32,
    pub source: String,
    pub account_id: Option<String>,
    pub account_locked: bool,
    pub allowed_account_ids: Vec<String>,
    pub raw_id: Option<String>,
    pub raw_action: String,
    pub kind: String,
    pub native: Value,
    pub normalized: Value,
    pub reason: String,
    pub candidates: Vec<T212ReviewCandidate>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct T212ReviewPage {
    pub items: Vec<T212ReviewItem>,
    pub next_cursor: Option<i32>,
}

// Unlike an ordinary Option field, this has no implicit missing-field default.
// Null is an explicit account choice; an omitted account is not a choice.
fn required_account<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<String>, D::Error> {
    Option::<String>::deserialize(deserializer)
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum T212ReviewDecision {
    MatchExisting {
        batch_id: String,
        row_number: i32,
        version: i32,
        #[serde(deserialize_with = "required_account")]
        #[schema(required = true, nullable = true)]
        account_id: Option<String>,
        kind: String,
        ledger_id: String,
        evidence_version: String,
        accept_recorded_values: bool,
    },
    ImportNew {
        batch_id: String,
        row_number: i32,
        version: i32,
        #[serde(deserialize_with = "required_account")]
        #[schema(required = true, nullable = true)]
        account_id: Option<String>,
    },
}

impl T212ReviewDecision {
    fn location(&self) -> (&str, i32, i32, &Option<String>) {
        match self {
            Self::MatchExisting { batch_id, row_number, version, account_id, .. }
            | Self::ImportNew { batch_id, row_number, version, account_id } => {
                (batch_id, *row_number, *version, account_id)
            }
        }
    }
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct T212ReviewRequest {
    pub decisions: Vec<T212ReviewDecision>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct T212ReviewResponse {
    pub batches: Vec<T212ImportBatchSummary>,
    pub status: T212SyncStatus,
}

fn invalid() -> anyhow::Error {
    T212SyncError {
        code: "TradingSyncInvalidReview",
        message: "Choose 1–200 valid review decisions with one explicit account choice per batch.",
    }.into()
}

fn changed() -> anyhow::Error {
    T212SyncError {
        code: "TradingSyncReviewChanged",
        message: "This review or its recorded activity has changed. Refresh the review before deciding again.",
    }.into()
}

fn safe_reason(reason: Option<&str>) -> &'static str {
    match reason {
        Some("Recorded fee or withholding evidence differs") => "Recorded fee or withholding evidence differs",
        Some("Recorded financial evidence differs") => "Recorded financial evidence differs",
        Some("Withholding cannot be assigned to a unique occurrence") => "Withholding cannot be assigned to a unique occurrence",
        Some("A previously observed broker ID has changed native economics") => "A previously observed broker ID has changed native economics",
        Some("Equal native economics have disjoint broker IDs; confirm whether these are the same transaction") => "Equal native economics have disjoint broker IDs; confirm whether these are the same transaction",
        Some("Statement does not establish complete timestamp-bucket cardinality") => "Statement does not establish complete timestamp-bucket cardinality",
        Some("Legacy trade ID conflicts with native economics or another account") => "Legacy trade ID conflicts with native economics or another account",
        Some("Legacy order ID was shared by multiple execution occurrences") => "Legacy order ID was shared by multiple execution occurrences",
        Some("Assigning this formerly unassigned file would collide with known account activity") => "Assigning this formerly unassigned file would collide with known account activity",
        _ => "Historical account ownership or occurrence association requires confirmation",
    }
}

fn prepared_row(row: &Row) -> anyhow::Result<PreparedT212Row> {
    let normalized: Value = row.get("normalized_payload");
    let native: Value = row.get("native_payload");
    ensure!(normalized.get("version").and_then(Value::as_u64) == Some(1), changed());
    let financial: T212Financial = serde_json::from_value(
        normalized.get("event").cloned().ok_or_else(changed)?,
    ).map_err(|_| changed())?;
    let fingerprint: String = row.get("fingerprint");
    ensure!(
        fingerprint_native(&native).map_err(|_| changed())? == fingerprint
            && row.get::<_, String>("kind") == financial.kind()
            && native.get("kind").and_then(Value::as_str) == Some(financial.kind())
            && native.get("timestamp").and_then(Value::as_str)
                == Some(canonical_timestamp(financial.date()).as_str()),
        changed()
    );
    Ok(PreparedT212Row {
        row_number: row.get("row_number"),
        raw_action: row.get("raw_action"),
        raw_id: row.get("raw_id"),
        original_timestamp: row.get("original_timestamp"),
        fingerprint,
        occurrence: row.get("occurrence"),
        native_payload: native,
        financial,
    })
}

fn legacy_trade_id(row: &PreparedT212Row, candidate: &Candidate) -> bool {
    candidate.kind == "trade" && row.financial.kind() == "trade"
        && row.raw_id.as_ref().is_some_and(|id| {
            candidate.ledger_id == hash_string(&format!("Trading212{id}"))
        })
}

fn evidence_backed(row: &PreparedT212Row, candidate: &Candidate) -> bool {
    if row.financial.kind() != candidate.kind {
        return false;
    }
    if candidate.matches_fingerprint(&row.fingerprint) || legacy_trade_id(row, candidate)
        || legacy_income_key_matches(row, candidate) || legacy_fx_source_matches(row, candidate) {
        return true;
    }
    // Review, unlike automatic reconciliation, permits a correction to be
    // linked by an exact observed ID. Shared IDs may suggest several fills:
    // explicit selection, one-to-one use and the value acknowledgment are
    // separately enforced by resolve.
    row.raw_id.as_ref().is_some_and(|raw_id| candidate.has_raw_id(raw_id))
}

fn tax_equal(a: Decimal, a_currency: &str, b: Decimal, b_currency: &str) -> bool {
    a == b && (a.is_zero() || a_currency == b_currency)
}

fn financial_equal(a: &T212Financial, b: &T212Financial) -> bool {
    match (a, b) {
        (T212Financial::Trade(a), T212Financial::Trade(b)) => {
            a.date == b.date && a.isin == b.isin && a.direction == b.direction
                && a.units == b.units && a.avg_price_per_unit == b.avg_price_per_unit
                && a.currency == b.currency && a.eur_avg_price_per_unit == b.eur_avg_price_per_unit
                && a.security_type == b.security_type && a.fees == b.fees
                && tax_equal(a.withholding_tax, &a.withholding_tax_currency, b.withholding_tax, &b.withholding_tax_currency)
        }
        (T212Financial::Dividend(a), T212Financial::Dividend(b)) => {
            a.date == b.date && a.isin == b.isin && a.amount == b.amount
                && a.currency == b.currency && a.amount_eur == b.amount_eur
                && tax_equal(a.withholding_tax, &a.withholding_tax_currency, b.withholding_tax, &b.withholding_tax_currency)
        }
        (T212Financial::Interest(a), T212Financial::Interest(b)) => {
            a.date == b.date && a.principal == b.principal && a.amount == b.amount
                && a.currency == b.currency && a.amount_eur == b.amount_eur
                && tax_equal(a.withholding_tax, &a.withholding_tax_currency, b.withholding_tax, &b.withholding_tax_currency)
        }
        (T212Financial::Fx(a), T212Financial::Fx(b)) => {
            a.date == b.date && a.from_amount == b.from_amount && a.to_amount == b.to_amount
                && a.from_currency == b.from_currency && a.to_currency == b.to_currency && a.fees == b.fees
        }
        _ => false,
    }
}

/// A stable representation of exactly the financial evidence a match retains.
/// In particular, observations are a set: query order must not invalidate an acknowledgment.
struct CandidateEvidence {
    version: String,
    native_source: &'static str,
    native: Value,
    recorded: Value,
}

impl CandidateEvidence {
    fn from_candidate(candidate: &Candidate) -> anyhow::Result<Self> {
        let (native_source, native) = if candidate.observations.is_empty() {
            ("ledger_reconstruction", candidate.native())
        } else {
            let mut observed: Vec<_> = candidate.observations.iter().map(|(raw_id, native)| {
                json!({"raw_id": raw_id, "native": native, "kept_recorded_values": false})
            }).collect();
            // A correction accepted as an alias is a genuine observation,
            // but its amounts were explicitly not applied to the ledger.
            for (_, index, _) in &candidate.accepted_aliases {
                observed[*index]["kept_recorded_values"] = Value::Bool(true);
            }
            observed.sort_by_cached_key(Value::to_string);
            observed.dedup();
            ("observation", Value::Array(observed))
        };
        let mut recorded = serde_json::to_value(&candidate.financial)?;
        if matches!(candidate.financial, T212Financial::Interest(_) | T212Financial::Dividend(_)) {
            recorded["value"]["withholding_tax_reported"] = json!(candidate.withholding_tax_reported);
        }
        let mut digest = blake3::Hasher::new();
        serde_json::to_writer(&mut digest, &(
            "t212-review-v1", &candidate.kind, &candidate.ledger_id, &candidate.event_id,
            &candidate.account_id, candidate.practice, native_source, &native, &recorded,
        ))?;
        let version = digest.finalize().to_hex().to_string();
        Ok(Self { version, native_source, native, recorded })
    }
}

fn values_differ(row: &PreparedT212Row, candidate: &Candidate) -> bool {
    !financial_equal(&row.financial, &candidate.financial)
        || withholding_reported(row) != candidate.withholding_tax_reported
        || current_evidence_conflicts(row, candidate)
}

/// One ledger occurrence may be used only once in a file or in the pages of
/// the same history interval. A new run/interval is free to match it again.
async fn claimed_events(
    user_id: &UserId, tx: &Transaction<'_>, batch_id: &str, event_ids: &[&str],
) -> anyhow::Result<HashSet<String>> {
    if event_ids.is_empty() { return Ok(HashSet::new()); }
    Ok(tx.query(
        "SELECT DISTINCT o.event_id FROM t212_import_batch target
         JOIN t212_import_batch b ON b.user_id=target.user_id AND
             (b.id=target.id OR (target.history_page_key IS NOT NULL AND b.history_page_key IS NOT NULL
               AND b.sync_run_id=target.sync_run_id AND b.report_from=target.report_from AND b.report_to=target.report_to))
         JOIN t212_import_row o ON o.user_id=b.user_id AND o.batch_id=b.id
         WHERE target.user_id=$1 AND target.id=$2 AND o.event_id=ANY($3) AND o.state IN ('matched','inserted')",
        &[&user_id.as_str(), &batch_id, &event_ids],
    ).await?.into_iter().map(|row| row.get(0)).collect())
}

/// SQL-only, owner-scoped pagination over unresolved rows, including CLI batches
/// whose source upload job no longer exists. Cursor is the last row ordinal.
pub async fn list(
    user_id: &UserId, batch_id: &str, cursor: Option<i32>, limit: usize,
) -> anyhow::Result<T212ReviewPage> {
    list_on(user_id, batch_id, cursor, limit, &mut db_client().await?).await
}

async fn list_on(
    user_id: &UserId, batch_id: &str, cursor: Option<i32>, limit: usize, db: &mut Client,
) -> anyhow::Result<T212ReviewPage> {
    ensure!(cursor.is_none_or(|cursor| cursor >= 0) && (1..=200).contains(&limit), invalid());
    let tx = db.build_transaction().isolation_level(IsolationLevel::RepeatableRead).read_only(true).start().await?;
    let batch = tx.query_opt(
        "SELECT b.source,b.account_id,b.account_id IS NOT NULL OR EXISTS
             (SELECT 1 FROM t212_import_row o WHERE o.user_id=b.user_id AND o.batch_id=b.id AND o.resolution IS NOT NULL)
             AS account_locked FROM t212_import_batch b WHERE b.user_id=$1 AND b.id=$2",
        &[&user_id.as_str(), &batch_id],
    ).await?.ok_or(AuthError::NotFound)?;
    let mut rows = tx.query(
        "SELECT * FROM t212_import_row WHERE user_id=$1 AND batch_id=$2
         AND state IN ('pending','review') AND row_number>$3 ORDER BY row_number LIMIT $4",
        &[&user_id.as_str(), &batch_id, &cursor.unwrap_or(0), &(limit as i64 + 1)],
    ).await?;
    let has_more = rows.len() > limit;
    rows.truncate(limit);
    if rows.is_empty() {
        tx.commit().await?;
        return Ok(T212ReviewPage { items: Vec::new(), next_cursor: None });
    }
    let incoming = rows.iter().map(prepared_row).collect::<anyhow::Result<Vec<_>>>()?;
    let account_id: Option<String> = batch.get("account_id");
    let account_locked: bool = batch.get("account_locked");
    let allowed: Vec<(String, bool)> = tx.query(
        "SELECT a.id,a.environment='demo' FROM t212_sync_account a WHERE a.user_id=$1
         AND (NOT $3 OR a.id=$4) AND NOT EXISTS (
             SELECT 1 FROM t212_import_row o JOIN t212_activity_event e ON e.user_id=o.user_id AND e.id=o.event_id
             WHERE o.user_id=a.user_id AND o.batch_id=$2 AND
               (e.account_id<>a.id OR (e.practice_id IS NOT NULL)<>(a.environment='demo')))
         ORDER BY a.id",
        &[&user_id.as_str(), &batch_id, &account_locked, &account_id],
    ).await?.into_iter().map(|r| (r.get(0), r.get(1))).collect();
    let mut candidates = candidates_for_rows(user_id, &tx, &incoming).await?;
    candidates.retain(|c| {
        (account_id.is_none() && c.account_id.is_none() && !c.practice)
            || allowed.iter().any(|(id, practice)| *practice == c.practice
                && c.account_id.as_ref().is_none_or(|owned| owned == id))
    });
    let event_ids: Vec<&str> = candidates.iter().filter_map(|c| c.event_id.as_deref()).collect();
    let claimed = claimed_events(user_id, &tx, batch_id, &event_ids).await?;
    let provenance: HashMap<String, (String, Option<DateTime<Utc>>)> = tx.query(
        "SELECT id,created_via,imported_at FROM t212_activity_event WHERE user_id=$1 AND id=ANY($2)",
        &[&user_id.as_str(), &event_ids],
    ).await?.into_iter().map(|row| (row.get("id"), (row.get("created_via"), row.get("imported_at")))).collect();
    candidates.retain(|c| c.event_id.as_ref().is_none_or(|id| !claimed.contains(id)));
    let mut items = Vec::with_capacity(rows.len());
    for (stored, row) in rows.iter().zip(&incoming) {
        let mut suggested = Vec::new();
        for candidate in candidates.iter().filter(|candidate| evidence_backed(row, candidate)) {
            let metadata = candidate.event_id.as_ref().and_then(|id| provenance.get(id));
            let evidence = CandidateEvidence::from_candidate(candidate)?;
            suggested.push(T212ReviewCandidate {
                kind: candidate.kind.clone(),
                ledger_id: candidate.ledger_id.clone(),
                event_id: candidate.event_id.clone(),
                account_id: candidate.account_id.clone(),
                practice: candidate.practice,
                import_source: metadata.map(|(source, _)| source.clone()),
                imported_at: metadata.and_then(|(_, at)| *at),
                evidence_version: evidence.version,
                native_source: evidence.native_source,
                native: evidence.native,
                recorded: evidence.recorded,
                values_differ: values_differ(row, candidate),
            });
        }
        items.push(T212ReviewItem {
            batch_id: batch_id.to_owned(),
            row_number: row.row_number,
            version: stored.get("version"),
            source: batch.get("source"),
            account_id: account_id.clone(),
            account_locked,
            allowed_account_ids: allowed.iter().map(|(id, _)| id.clone()).collect(),
            raw_id: row.raw_id.clone(),
            raw_action: row.raw_action.clone(),
            kind: row.financial.kind().into(),
            native: row.native_payload.clone(),
            normalized: stored.get("normalized_payload"),
            reason: safe_reason(stored.get::<_, Option<String>>("review_reason").as_deref()).into(),
            candidates: suggested,
        });
    }
    let next_cursor = has_more.then(|| items.last().expect("nonempty full page").row_number);
    tx.commit().await?;
    Ok(T212ReviewPage { items, next_cursor })
}

// Preconditions guard a new write, not a replay. Older accepted decisions
// predate the candidate version; they remain valid, immutable evidence.
fn same_resolution(saved: &Value, incoming: &Value) -> bool {
    match (saved.as_object(), incoming.as_object()) {
        (Some(saved), Some(incoming)) => {
            let choice = |key: &str| !matches!(key, "version" | "evidence_version");
            saved.keys().filter(|k| choice(k)).count() == incoming.keys().filter(|k| choice(k)).count()
                && saved.iter().filter(|(key, _)| choice(key)).all(|(key, value)| incoming.get(key) == Some(value))
        }
        _ => false,
    }
}

fn ledger_location(kind: &str) -> anyhow::Result<(&'static str, &'static str, &'static str)> {
    match kind {
        "trade" => Ok(("trade", "hash", "trade_hash")),
        "dividend" => Ok(("dividend", "id", "dividend_id")),
        "interest" => Ok(("interest", "id", "interest_id")),
        "fx" => Ok(("fx_conversion", "id", "fx_conversion_id")),
        _ => Err(invalid()),
    }
}

/// Apply explicit decisions atomically with the same owner-wide ingestion lock
/// as CSV/API ingestion. Credentials are not needed to resolve staged data;
/// finish_batch independently fences any attempt to advance API coverage.
pub async fn resolve(
    user_id: &UserId, decisions: Vec<T212ReviewDecision>,
) -> anyhow::Result<T212ReviewResponse> {
    resolve_on(user_id, decisions, &mut db_client().await?).await
}

async fn resolve_on(
    user_id: &UserId, decisions: Vec<T212ReviewDecision>, db: &mut Client,
) -> anyhow::Result<T212ReviewResponse> {
    ensure!((1..=200).contains(&decisions.len()), invalid());
    let mut accounts = BTreeMap::<String, Option<String>>::new();
    let mut requested = BTreeMap::<(String, i32), T212ReviewDecision>::new();
    for decision in decisions {
        let (batch, ordinal, version, account) = decision.location();
        ensure!(!batch.is_empty() && ordinal > 0 && version > 0, invalid());
        if let Some(previous) = accounts.get(batch) {
            ensure!(previous == account, invalid());
        } else {
            accounts.insert(batch.to_owned(), account.clone());
        }
        if let T212ReviewDecision::MatchExisting { kind, ledger_id, evidence_version, .. } = &decision {
            ledger_location(kind)?;
            ensure!(!ledger_id.is_empty() && !evidence_version.is_empty(), invalid());
        }
        let key = (batch.to_owned(), ordinal);
        if let Some(previous) = requested.get(&key) {
            ensure!(serde_json::to_value(previous)? == serde_json::to_value(&decision)?, changed());
        } else {
            requested.insert(key, decision);
        }
    }

    let tx = db.transaction().await?;
    trading212_import::lock_owner(user_id, &tx).await?;
    let batch_ids: Vec<String> = accounts.keys().cloned().collect();
    // Discover whether the connection lock is needed before taking ingestion
    // ownership. Owner-first serialization makes this discovery stable.
    let discovered = tx.query(
        "SELECT id,source FROM t212_import_batch WHERE user_id=$1 AND id=ANY($2) ORDER BY id",
        &[&user_id.as_str(), &batch_ids],
    ).await?;
    ensure!(discovered.len() == batch_ids.len(), AuthError::NotFound);
    if discovered.iter().any(|row| row.get::<_, String>("source") == "trading212_api") {
        tx.query_opt("SELECT user_id FROM trading_connection WHERE user_id=$1 FOR UPDATE", &[&user_id.as_str()]).await?;
    }
    trading212_import::lock_ingestion(user_id, &tx).await?;
    let batches = tx.query(
        "SELECT * FROM t212_import_batch WHERE user_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE",
        &[&user_id.as_str(), &batch_ids],
    ).await?;
    let mut account_ids: Vec<String> = accounts.values().filter_map(Clone::clone).collect();
    account_ids.sort_unstable();
    account_ids.dedup();
    let owned_accounts = tx.query(
        "SELECT id,environment='demo' AS practice FROM t212_sync_account WHERE user_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE",
        &[&user_id.as_str(), &account_ids],
    ).await?;
    ensure!(owned_accounts.len() == account_ids.len(), AuthError::NotFound);
    let practice_accounts: HashSet<String> = owned_accounts.iter().filter(|row| row.get::<_, bool>("practice"))
        .map(|row| row.get("id")).collect();
    for batch in &batches {
        let id: String = batch.get("id");
        let previous: Option<String> = batch.get("account_id");
        let desired = &accounts[&id];
        ensure!(previous.is_none() || &previous == desired, changed());
        ensure!(batch.get::<_, String>("source") != "trading212_api" || previous.as_ref() == desired.as_ref(), changed());
        let chosen = serde_json::to_value(desired)?;
        let conflicting = tx.query_opt(
            "SELECT 1 FROM t212_import_row WHERE user_id=$1 AND batch_id=$2
             AND resolution IS NOT NULL AND resolution->'account_id' IS DISTINCT FROM $3::jsonb LIMIT 1",
            &[&user_id.as_str(), &id, &chosen],
        ).await?;
        ensure!(conflicting.is_none(), changed());
    }

    let mut stored_rows = BTreeMap::new();
    let mut linked_events = HashSet::<String>::new();
    for batch_id in &batch_ids {
        let ordinals: Vec<i32> = requested.keys().filter_map(|(batch, ordinal)| (batch == batch_id).then_some(*ordinal)).collect();
        for row in tx.query(
            "SELECT * FROM t212_import_row WHERE user_id=$1 AND batch_id=$2 AND row_number=ANY($3) ORDER BY row_number FOR UPDATE",
            &[&user_id.as_str(), batch_id, &ordinals],
        ).await? {
            stored_rows.insert((batch_id.clone(), row.get::<_, i32>("row_number")), row);
        }
        for row in tx.query(
            "SELECT e.id
             FROM t212_import_row o JOIN t212_activity_event e ON e.user_id=o.user_id AND e.id=o.event_id
             WHERE o.user_id=$1 AND o.batch_id=$2 ORDER BY o.row_number FOR UPDATE OF o",
            &[&user_id.as_str(), batch_id],
        ).await? {
            linked_events.insert(row.get("id"));
        }
    }
    // A missing row in an owned batch is stale review state, not a foreign batch.
    ensure!(stored_rows.len() == requested.len(), changed());

    let mut pending = Vec::new();
    let mut incoming = Vec::new();
    let mut matches = BTreeSet::new();
    for (key, decision) in &requested {
        let stored = &stored_rows[key];
        if let Some(saved) = stored.get::<_, Option<Value>>("resolution") {
            // The locked observation has an owner-scoped foreign key with
            // ON DELETE SET NULL. A missing link is not a successful replay.
            ensure!(same_resolution(&saved, &serde_json::to_value(decision)?)
                && matches!(stored.get::<_, String>("state").as_str(), "matched" | "inserted")
                && stored.get::<_, Option<String>>("event_id").is_some(), changed());
            continue;
        }
        let (_, _, version, account) = decision.location();
        ensure!(stored.get::<_, i32>("version") == version
            && matches!(stored.get::<_, String>("state").as_str(), "pending" | "review"), changed());
        let practice = account.as_ref().is_some_and(|id| practice_accounts.contains(id));
        if let T212ReviewDecision::MatchExisting { kind, ledger_id, .. } = decision {
            matches.insert((practice, kind.as_str(), ledger_id.as_str()));
        }
        pending.push((key, decision, practice));
        incoming.push(prepared_row(stored)?);
    }

    // Lock retained ledger identities before reading their financial values.
    // SQL identifiers come only from the closed server-side kind map.
    for &(practice, kind, ledger_id) in &matches {
        let ledger = if practice {
            tx.query_opt(
                "SELECT e.id FROM t212_practice_activity l LEFT JOIN t212_activity_event e ON
                 e.user_id=l.user_id AND e.practice_id=l.id AND e.kind=l.kind
                 WHERE l.user_id=$1 AND l.id=$2 AND l.kind=$3 FOR UPDATE OF l",
                &[&user_id.as_str(), &ledger_id, &kind],
            ).await?
        } else {
            let (table, key, link) = ledger_location(kind)?;
            let sql = format!("SELECT e.id FROM {table} l LEFT JOIN t212_activity_event e ON
                e.user_id=l.user_id AND e.{link}=l.{key}
                WHERE l.user_id=$1 AND l.{key}=$2 AND l.broker='Trading212' FOR UPDATE OF l");
            tx.query_opt(&sql, &[&user_id.as_str(), &ledger_id]).await?
        }.ok_or_else(changed)?;
        if let Some(id) = ledger.get::<_, Option<String>>(0) {
            linked_events.insert(id);
        }
    }
    let mut event_ids: Vec<String> = linked_events.into_iter().collect();
    event_ids.sort_unstable();
    tx.query(
        "SELECT id FROM t212_activity_event WHERE user_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE",
        &[&user_id.as_str(), &event_ids],
    ).await?;
    let mut candidates = if matches.is_empty() { Vec::new() } else {
        candidates_for_rows(user_id, &tx, &incoming).await?
    };
    let sources: HashMap<String, String> = batches.iter().map(|batch| (batch.get("id"), batch.get("source"))).collect();

    // Compare every choice with the locked pre-request snapshot, not the
    // observation/association added by an earlier decision in this request.
    let mut initial_versions = HashMap::new();
    let mut claimed_batch = None;
    let mut claimed = HashSet::new();
    let mut changed_batches = HashSet::new();
    for (((batch_id, ordinal), decision, practice), row) in pending.into_iter().zip(&incoming) {
        let (_, _, version, account) = decision.location();
        let canonical = serde_json::to_value(decision)?;
        let (event_id, state) = match decision {
            T212ReviewDecision::MatchExisting { kind, ledger_id, evidence_version, accept_recorded_values, .. } => {
                if claimed_batch != Some(batch_id) {
                    let ids: Vec<&str> = candidates.iter().filter_map(|c| c.event_id.as_deref()).collect();
                    claimed = claimed_events(user_id, &tx, batch_id, &ids).await?;
                    claimed_batch = Some(batch_id);
                }
                let (index, candidate) = candidates.iter_mut().enumerate().find(|(_, c)|
                    c.practice == practice && &c.kind == kind && &c.ledger_id == ledger_id).ok_or_else(changed)?;
                let initial = match initial_versions.entry(index) {
                    std::collections::hash_map::Entry::Occupied(v) => v.into_mut(),
                    std::collections::hash_map::Entry::Vacant(v) => v.insert(CandidateEvidence::from_candidate(candidate)?.version),
                };
                ensure!(&*initial == evidence_version, changed());
                ensure!(evidence_backed(row, candidate), changed());
                ensure!(!values_differ(row, candidate) || *accept_recorded_values, invalid());
                ensure!(candidate.account_id.is_none() || &candidate.account_id == account, changed());
                ensure!(candidate.event_id.as_ref().is_none_or(|id| !claimed.contains(id)), changed());
                let id = if let Some(id) = &candidate.event_id {
                    id.clone()
                } else {
                    let id = uuid::Uuid::new_v4().to_string();
                    create_event(user_id, &tx, NewActivityEvent {
                        id: &id,
                        account_id: account.as_deref(),
                        kind,
                        fingerprint: &candidate.fingerprint,
                        source: "legacy",
                        ledger_id,
                        withholding_tax_reported: true,
                    }).await?;
                    id
                };
                if account.is_some() {
                    tx.execute("UPDATE t212_activity_event SET account_id=$3 WHERE user_id=$1 AND id=$2 AND account_id IS NULL", &[&user_id.as_str(), &id, account]).await?;
                }
                candidate.event_id = Some(id.clone());
                if account.is_some() {
                    candidate.account_id = account.clone();
                }
                candidate.accept_match(row, *accept_recorded_values);
                claimed.insert(id.clone());
                (id, "matched")
            }
            T212ReviewDecision::ImportNew { .. } => {
                let id = uuid::Uuid::new_v4().to_string();
                let ledger_id = format!("t212:{id}");
                insert_financial(user_id, &tx, &ledger_id, &row.financial, practice).await?;
                create_event(user_id, &tx, NewActivityEvent {
                    id: &id,
                    account_id: account.as_deref(),
                    kind: row.financial.kind(),
                    fingerprint: &row.fingerprint,
                    source: &sources[batch_id],
                    ledger_id: &ledger_id,
                    withholding_tax_reported: withholding_reported(row),
                }).await?;
                (id, "inserted")
            }
        };
        let count = tx.execute(
            "UPDATE t212_import_row SET event_id=$4,state=$5,review_reason=NULL,resolution=$6,version=version+1
             WHERE user_id=$1 AND batch_id=$2 AND row_number=$3 AND version=$7 AND resolution IS NULL",
            &[&user_id.as_str(), batch_id, ordinal, &event_id, &state, &canonical, &version],
        ).await?;
        ensure!(count == 1, changed());
        changed_batches.insert(batch_id);
    }

    for (batch_id, account) in &accounts {
        if !changed_batches.contains(batch_id) {
            continue;
        }
        // Unassigned is a statement about this batch, not an assertion that
        // every shared event must remain ownerless forever. Never undo a
        // subsequent account association when finishing a partial review.
        if let Some(account_id) = account {
            let practice = practice_accounts.contains(account_id);
            let conflict = tx.query_opt(
                "SELECT 1 FROM t212_activity_event e JOIN t212_import_row o ON o.user_id=e.user_id AND o.event_id=e.id
                 WHERE o.user_id=$1 AND o.batch_id=$2 AND (e.account_id<>$3 OR (e.practice_id IS NOT NULL)<>$4) LIMIT 1",
                &[&user_id.as_str(), batch_id, account_id, &practice],
            ).await?;
            ensure!(conflict.is_none(), changed());
            tx.execute(
                "UPDATE t212_activity_event e SET account_id=$3 FROM t212_import_row o
                 WHERE o.user_id=$1 AND o.batch_id=$2 AND e.user_id=o.user_id AND e.id=o.event_id AND e.account_id IS NULL",
                &[&user_id.as_str(), batch_id, account_id],
            ).await?;
            tx.execute("UPDATE t212_import_batch SET account_id=$3 WHERE user_id=$1 AND id=$2 AND account_id IS NULL",
                &[&user_id.as_str(), batch_id, account_id]).await?;
        }
        trading212_import::finish_batch(user_id, &tx, batch_id).await?;
    }
    let summaries = tx.query(
        "SELECT * FROM t212_import_batch WHERE user_id=$1 AND id=ANY($2) ORDER BY id",
        &[&user_id.as_str(), &batch_ids],
    ).await?.iter().map(store::batch_from_row).collect::<anyhow::Result<Vec<_>>>()?;
    tx.commit().await?;
    Ok(T212ReviewResponse { batches: summaries, status: store::status(user_id, db).await? })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn import_decision() -> Value {
        json!({"action":"import_new","batch_id":"batch","row_number":1,"version":1,"account_id":null})
    }

    fn match_decision() -> Value {
        json!({"action":"match_existing","batch_id":"batch","row_number":1,"version":1,
            "account_id":null,"kind":"dividend","ledger_id":"retained","evidence_version":"evidence","accept_recorded_values":false})
    }

    #[test]
    fn decisions_require_explicit_nullable_account_and_match_acknowledgment() {
        for value in [import_decision(), match_decision()] {
            assert!(serde_json::from_value::<T212ReviewDecision>(value.clone()).is_ok());
            let mut owned = value.clone();
            owned["account_id"] = json!("owned-account");
            assert!(serde_json::from_value::<T212ReviewDecision>(owned).is_ok());
            let mut missing = value;
            missing.as_object_mut().unwrap().remove("account_id");
            assert!(serde_json::from_value::<T212ReviewDecision>(missing).is_err());
        }
        let mut missing = match_decision();
        missing.as_object_mut().unwrap().remove("accept_recorded_values");
        assert!(serde_json::from_value::<T212ReviewDecision>(missing).is_err());
        let mut null = match_decision();
        null["accept_recorded_values"] = Value::Null;
        assert!(serde_json::from_value::<T212ReviewDecision>(null).is_err());
    }

    #[test]
    fn review_json_rejects_unknown_fields_and_cross_action_fields() {
        for value in [import_decision(), match_decision()] {
            for key in ["owner_id", "user_id", "discard", "overwrite"] {
                let mut value = value.clone();
                value[key] = json!(true);
                assert!(serde_json::from_value::<T212ReviewDecision>(value).is_err());
            }
        }
        let mut cross_action = import_decision();
        cross_action["ledger_id"] = json!("arbitrary");
        assert!(serde_json::from_value::<T212ReviewDecision>(cross_action).is_err());
        let mut unknown_action = import_decision();
        unknown_action["action"] = json!("discard");
        assert!(serde_json::from_value::<T212ReviewDecision>(unknown_action).is_err());
        assert!(serde_json::from_value::<T212ReviewRequest>(json!({"decisions":[import_decision()],"owner_id":"other"})).is_err());
    }

    #[test]
    fn required_review_identity_fields_are_not_defaulted() {
        for value in [import_decision(), match_decision()] {
            for key in ["batch_id", "row_number", "version", "action"] {
                let mut value = value.clone();
                value.as_object_mut().unwrap().remove(key);
                assert!(serde_json::from_value::<T212ReviewDecision>(value).is_err());
            }
        }
        for key in ["kind", "ledger_id", "evidence_version"] {
            let mut value = match_decision();
            value.as_object_mut().unwrap().remove(key);
            assert!(serde_json::from_value::<T212ReviewDecision>(value).is_err());
        }
        let mut wrong_account = import_decision();
        wrong_account["account_id"] = json!(123);
        assert!(serde_json::from_value::<T212ReviewDecision>(wrong_account).is_err());
    }

    pub(super) fn interest_row(amount: Decimal, currency: &str, raw_id: Option<&str>) -> PreparedT212Row {
        let date = DateTime::from_timestamp(1_735_689_600, 0).unwrap();
        let native = json!({"version":1,"kind":"interest","timestamp":canonical_timestamp(date),
            "principal":"Cash","amount":amount.normalize().to_string(),"currency":currency,
            "withholding_tax":"0","withholding_tax_currency":currency});
        PreparedT212Row {
            row_number: 1,
            raw_action: "Interest on cash".into(),
            raw_id: raw_id.map(str::to_owned),
            original_timestamp: canonical_timestamp(date),
            fingerprint: fingerprint_native(&native).unwrap(),
            occurrence: 1,
            native_payload: native,
            financial: T212Financial::Interest(crate::database::models::interest::InterestPayment {
                date, amount, broker: "Trading212".into(), principal: "Cash".into(),
                currency: currency.into(), amount_eur: amount,
                withholding_tax: Decimal::ZERO, withholding_tax_currency: currency.into(),
            }),
        }
    }

    #[test]
    fn changed_raw_id_economics_are_reviewable_but_are_not_arbitrary_ledger_matches() {
        let incoming = interest_row(Decimal::new(2, 0), "EUR", Some("opaque-ID"));
        let recorded = interest_row(Decimal::ONE, "EUR", Some("opaque-ID"));
        let mut candidate = Candidate {
            kind: "interest".into(), ledger_id: "retained-interest".into(),
            event_id: Some("event".into()), account_id: Some("account".into()),
            fingerprint: recorded.fingerprint, financial: recorded.financial,
            observed_fingerprints: HashSet::new(),
            practice: false, withholding_tax_reported: true, accepted_aliases: Vec::new(), recorded_native: None,
            observations: vec![(recorded.raw_id, recorded.native_payload)],
        };
        assert!(evidence_backed(&incoming, &candidate));
        assert!(values_differ(&incoming, &candidate));
        candidate.observations[0].0 = Some("opaque-id".into());
        assert!(!evidence_backed(&incoming, &candidate));
        candidate.observations.clear();
        assert!(!evidence_backed(&incoming, &candidate));
    }

    #[test]
    fn native_bucket_and_recorded_value_comparisons_preserve_currency_and_eur_amounts() {
        let incoming = interest_row(Decimal::ONE, "USD", None);
        let mut candidate = Candidate {
            kind: "interest".into(), ledger_id: "retained-interest".into(),
            event_id: None, account_id: None,
            fingerprint: incoming.fingerprint.clone(), financial: incoming.financial.clone(),
            observed_fingerprints: HashSet::new(),
            practice: false, withholding_tax_reported: true, accepted_aliases: Vec::new(), recorded_native: None,
            observations: Vec::new(),
        };
        assert!(evidence_backed(&incoming, &candidate));
        assert!(!values_differ(&incoming, &candidate));
        if let T212Financial::Interest(recorded) = &mut candidate.financial {
            recorded.amount_eur = Decimal::new(95, 2);
        }
        assert!(values_differ(&incoming, &candidate));
        let other_currency = interest_row(Decimal::ONE, "EUR", None);
        candidate.fingerprint = other_currency.fingerprint;
        candidate.financial = other_currency.financial;
        assert!(evidence_backed(&incoming, &candidate));
        assert!(values_differ(&incoming, &candidate));
    }

    #[test]
    fn resolution_replay_ignores_only_concurrency_preconditions() {
        let original = match_decision();
        let mut refreshed = original.clone();
        refreshed["version"] = json!(2);
        assert!(same_resolution(&original, &refreshed));
        refreshed["evidence_version"] = json!("new digest");
        assert!(same_resolution(&original, &refreshed));
        let mut legacy = original.clone();
        legacy.as_object_mut().unwrap().remove("evidence_version");
        assert!(same_resolution(&legacy, &refreshed));
        for (key, value) in [("account_id", json!("account")), ("ledger_id", json!("other")),
            ("accept_recorded_values", json!(true)), ("action", json!("import_new"))] {
            let mut incompatible = refreshed.clone();
            incompatible[key] = value;
            assert!(!same_resolution(&original, &incompatible));
        }
    }
}

#[cfg(test)]
mod database_tests;
