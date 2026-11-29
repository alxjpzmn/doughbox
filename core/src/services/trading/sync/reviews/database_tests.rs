use super::{tests::interest_row, *};
use rust_decimal_macros::dec;

struct Fixture {
    db: Client,
    owner: UserId,
    schema: String,
}

impl Fixture {
    async fn new() -> Self {
        let url = std::env::var("TEST_POSTGRES_URL").expect("isolated TEST_POSTGRES_URL required");
        let (mut db, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls).await.unwrap();
        tokio::spawn(connection);
        let schema = format!("t212_review_{}", uuid::Uuid::new_v4().simple());
        db.batch_execute(&format!("CREATE SCHEMA {schema}; SET search_path TO {schema}")).await.unwrap();
        refinery::embed_migrations!("migrations");
        migrations::runner().run_async(&mut db).await.unwrap();
        let owner = UserId::new();
        db.execute("INSERT INTO auth_users(id,username,password_hash,totp_secret_encrypted,role,status)
            VALUES($1,'review-owner','fixture','fixture','member','active')", &[&owner.as_str()]).await.unwrap();
        db.execute("INSERT INTO t212_sync_account(user_id,id,environment,broker_account_id,currency) VALUES
            ($1,'live','live','broker','EUR'),($1,'other','live','other','USD'),($1,'demo','demo','broker','EUR')",
            &[&owner.as_str()]).await.unwrap();
        db.execute("INSERT INTO trading_connection(user_id,generation,environment,credentials,account)
            VALUES($1,'gen','live','fixture','{\"id\":\"broker\"}')", &[&owner.as_str()]).await.unwrap();
        Self { db, owner, schema }
    }

    async fn statement(&self, batch: &str, account: Option<&str>) {
        self.db.execute("INSERT INTO t212_import_batch(user_id,id,account_id,source,content_hash)
            VALUES($1,$2,$3,'statement_csv',$2)", &[&self.owner.as_str(), &batch, &account]).await.unwrap();
    }

    async fn stage(&mut self, batch: &str, n: i32, row: &PreparedT212Row) {
        let tx = self.db.transaction().await.unwrap();
        tx.execute("INSERT INTO t212_import_row(user_id,batch_id,row_number,kind,raw_action,raw_id,original_timestamp,
            fingerprint,occurrence,native_payload,normalized_payload,state)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$3,$9,$10,'review')", &[
            &self.owner.as_str(), &batch, &n, &row.financial.kind(), &row.raw_action, &row.raw_id, &row.original_timestamp,
            &row.fingerprint, &row.native_payload, &json!({"version":1,"event":row.financial}),
        ]).await.unwrap();
        trading212_import::finish_batch(&self.owner, &tx, batch).await.unwrap();
        tx.commit().await.unwrap();
    }

    async fn legacy(&mut self, id: &str, row: &PreparedT212Row) {
        let tx = self.db.transaction().await.unwrap();
        insert_financial(&self.owner, &tx, id, &row.financial, false).await.unwrap();
        tx.commit().await.unwrap();
    }

    async fn page(&mut self, batch: &str) -> Vec<T212ReviewItem> {
        list_on(&self.owner, batch, None, 100, &mut self.db).await.unwrap().items
    }

    async fn resolve(&mut self, decisions: Vec<T212ReviewDecision>) -> anyhow::Result<T212ReviewResponse> {
        resolve_on(&self.owner, decisions, &mut self.db).await
    }

    async fn clean(self) {
        self.db.batch_execute(&format!("SET search_path TO public; DROP SCHEMA {} CASCADE", self.schema)).await.unwrap();
    }
}

fn choose(row: &T212ReviewItem, ledger: &str, account: Option<&str>) -> T212ReviewDecision {
    let candidate = row.candidates.iter().find(|c| c.ledger_id == ledger).unwrap();
    T212ReviewDecision::MatchExisting {
        batch_id: row.batch_id.clone(), row_number: row.row_number, version: row.version,
        kind: row.kind.clone(), ledger_id: ledger.into(), evidence_version: candidate.evidence_version.clone(),
        account_id: account.map(str::to_owned), accept_recorded_values: candidate.values_differ,
    }
}

fn separate(row: &T212ReviewItem, account: Option<&str>) -> T212ReviewDecision {
    T212ReviewDecision::ImportNew { batch_id: row.batch_id.clone(), row_number: row.row_number,
        version: row.version, account_id: account.map(str::to_owned) }
}

fn assert_changed(result: anyhow::Result<T212ReviewResponse>) {
    assert_eq!(result.unwrap_err().downcast_ref::<T212SyncError>().unwrap().code, "TradingSyncReviewChanged");
}

#[tokio::test]
#[ignore = "Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_review_partial_unassigned_survives_external_association() {
    let mut f = Fixture::new().await;
    let incoming = interest_row(dec!(1), "EUR", Some("cash"));
    f.legacy("old", &incoming).await;
    f.statement("partial", None).await;
    f.stage("partial", 1, &incoming).await;
    f.stage("partial", 2, &incoming).await;
    let first = choose(&f.page("partial").await[0], "old", None);
    f.resolve(vec![first.clone()]).await.unwrap();

    f.statement("external", Some("live")).await;
    f.stage("external", 1, &incoming).await;
    let link = choose(&f.page("external").await[0], "old", Some("live"));
    f.resolve(vec![link]).await.unwrap();
    f.resolve(vec![first]).await.unwrap();

    let remaining = f.page("partial").await;
    assert_eq!(remaining.len(), 1);
    assert!(remaining[0].account_locked && remaining[0].allowed_account_ids.is_empty());
    assert!(remaining[0].candidates.is_empty()); // occurrence was claimed by the first row
    assert_changed(f.resolve(vec![separate(&remaining[0], Some("live"))]).await);
    let result = f.resolve(vec![separate(&remaining[0], None)]).await.unwrap();
    assert_eq!(result.batches[0].review_count, 0);
    assert!(result.batches[0].account_id.is_none());
    assert_eq!(f.db.query_one("SELECT account_id FROM t212_activity_event WHERE interest_id='old'", &[])
        .await.unwrap().get::<_, String>(0), "live");
    f.clean().await;
}

#[tokio::test]
#[ignore = "Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_review_rejects_changed_ledger_even_with_prior_acknowledgment() {
    use crate::services::{
        importers::trading212::{apply_trading212_batch, PreparedT212Batch},
        trading::sync::{T212ImportContext, T212ImportSource},
    };
    let mut f = Fixture::new().await;
    let mut original = interest_row(dec!(1), "EUR", Some("cash"));
    original.native_payload["withholding_tax_reported"] = json!(false);
    f.statement("original", Some("live")).await;
    f.stage("original", 1, &original).await;
    let first = separate(&f.page("original").await[0], Some("live"));
    f.resolve(vec![first]).await.unwrap();
    f.statement("later", Some("live")).await;
    let incoming = interest_row(dec!(2), "EUR", Some("cash"));
    f.stage("later", 1, &incoming).await;
    let page = f.page("later").await;
    let c = &page[0].candidates[0];
    assert!(c.values_differ);
    assert_eq!(c.native_source, "observation");
    assert_eq!(c.native, json!([{"raw_id":"cash","native":original.native_payload,"kept_recorded_values":false}]));
    let stale = choose(&page[0], &c.ledger_id, Some("live"));
    // A second import fills in the originally unreported tax. The pending
    // row version and the owner's already-checked acknowledgment are unchanged.
    let mut known = interest_row(dec!(1), "EUR", Some("cash"));
    known.native_payload["withholding_tax"] = json!("0.37");
    let T212Financial::Interest(payment) = &mut known.financial else { unreachable!() };
    payment.withholding_tax = dec!(0.37);
    let applied = apply_trading212_batch(&f.owner, &mut f.db, PreparedT212Batch {
        rows: vec![known], content_hash: "enriched-csv".into(), skipped_actions: BTreeMap::new(),
    }, &T212ImportContext { source: T212ImportSource::StatementCsv, account_id: Some("live".into()),
        sync_run_id: None, statement_job_id: None }).await.unwrap();
    assert_eq!((applied.matched_count, applied.review_count), (1, 0));
    assert_changed(f.resolve(vec![stale]).await);
    let fresh = f.page("later").await;
    assert_eq!(fresh[0].version, page[0].version);
    assert_ne!(fresh[0].candidates[0].evidence_version, c.evidence_version);
    let fresh = choose(&fresh[0], &c.ledger_id, Some("live"));
    // A ledger-only correction, without a new native observation, must also
    // invalidate the confirmation: both halves of the comparison are versioned.
    f.db.execute("UPDATE interest SET amount_eur=1.01 WHERE id=$1", &[&c.ledger_id]).await.unwrap();
    assert_changed(f.resolve(vec![fresh]).await);
    let fresh = choose(&f.page("later").await[0], &c.ledger_id, Some("live"));
    f.resolve(vec![fresh]).await.unwrap();
    assert_eq!(f.db.query_one("SELECT withholding_tax FROM interest WHERE id=$1", &[&c.ledger_id]).await.unwrap()
        .get::<_, Decimal>(0), dec!(0.37));
    f.clean().await;
}

#[tokio::test]
#[ignore = "Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_review_bulk_matches_refresh_accepted_aliases_and_exclude_wrong_account() {
    let mut f = Fixture::new().await;
    let incoming = interest_row(dec!(1), "USD", None);
    f.legacy("old", &interest_row(dec!(1), "EUR", None)).await;
    for id in ["a", "b"] {
        f.statement(id, Some("live")).await;
        f.stage(id, 1, &incoming).await;
    }
    let a = choose(&f.page("a").await[0], "old", Some("live"));
    let b = choose(&f.page("b").await[0], "old", Some("live"));
    // The first match retires legacy-only matching; the second must see the
    // accepted USD fingerprint despite there being no raw ID to find it by.
    let applied = f.resolve(vec![b, a]).await.unwrap();
    assert!(applied.batches.iter().all(|b| b.matched_count == 1 && b.review_count == 0));
    assert_eq!(f.db.query_one("SELECT count(DISTINCT event_id) FROM t212_import_row", &[]).await.unwrap()
        .get::<_, i64>(0), 1);
    f.statement("third", Some("other")).await;
    f.stage("third", 1, &incoming).await;
    let third = f.page("third").await;
    assert!(third[0].account_locked);
    assert_eq!(third[0].allowed_account_ids, ["other"]);
    assert!(third[0].candidates.is_empty());
    f.clean().await;
}

#[tokio::test]
#[ignore = "Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_review_history_pages_share_claims_and_replay_never_wakes_pending_run() {
    let mut f = Fixture::new().await;
    let incoming = interest_row(dec!(1), "EUR", None);
    f.legacy("old", &incoming).await;
    f.db.execute("INSERT INTO t212_sync_run(user_id,id,account_id,connection_generation,trigger,phase,
        range_from,range_to,cursor,report_from,report_to) VALUES($1,'run','live','gen','sync_now','history_transactions',
        '2024-09-01Z','2025-02-01Z','2024-09-01Z','2024-09-01Z','2025-02-01Z')", &[&f.owner.as_str()]).await.unwrap();
    for id in ["a", "b"] {
        f.db.execute("INSERT INTO t212_import_batch(user_id,id,source,account_id,sync_run_id,report_from,report_to,history_page_key,content_hash)
            VALUES($1,$2,'trading212_api','live','run','2024-09-01Z','2025-02-01Z',$2,'identical-pages')",
            &[&f.owner.as_str(), &id]).await.unwrap();
        f.stage(id, 1, &incoming).await;
    }
    let a = choose(&f.page("a").await[0], "old", Some("live"));
    let b = choose(&f.page("b").await[0], "old", Some("live"));
    assert_changed(f.resolve(vec![a.clone(), b]).await);
    let result = f.resolve(vec![a.clone()]).await.unwrap();
    assert_eq!(result.status.runs[0].review_count, 1);
    assert_eq!(result.status.runs[0].status, "needs_review");
    let before: String = f.db.query_one("SELECT xmin::text FROM t212_import_batch WHERE id='a'", &[]).await.unwrap().get(0);
    let replay = f.resolve(vec![a]).await.unwrap();
    assert_eq!(replay.status.runs[0].status, "needs_review");
    assert_eq!(f.db.query_one("SELECT xmin::text FROM t212_import_batch WHERE id='a'", &[]).await.unwrap()
        .get::<_, String>(0), before, "idempotent replay must not finalize the batch");
    let remaining = f.page("b").await;
    assert!(remaining[0].candidates.is_empty());
    let done = f.resolve(vec![separate(&remaining[0], Some("live"))]).await.unwrap();
    assert_eq!(done.status.runs[0].status, "queued");
    assert_eq!(done.status.runs[0].review_count, 0);
    f.clean().await;
}

#[tokio::test]
#[ignore = "Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_review_only_offers_assignable_storage_domains() {
    let mut f = Fixture::new().await;
    let incoming = interest_row(dec!(1), "EUR", None);
    for account in ["demo", "live"] {
        f.statement(account, Some(account)).await;
        f.stage(account, 1, &incoming).await;
        let d = separate(&f.page(account).await[0], Some(account));
        f.resolve(vec![d]).await.unwrap();
    }
    f.statement("open", None).await;
    f.stage("open", 1, &incoming).await;
    let page = f.page("open").await;
    assert!(!page[0].account_locked);
    let practice = page[0].candidates.iter().find(|c| c.practice).unwrap();
    assert_changed(f.resolve(vec![choose(&page[0], &practice.ledger_id, None)]).await);
    let d = choose(&page[0], &practice.ledger_id, Some("demo"));
    f.resolve(vec![d]).await.unwrap();
    assert_eq!(f.db.query_one("SELECT count(*) FROM interest", &[]).await.unwrap().get::<_, i64>(0), 1);

    // An automatic live link constrains the file even though its batch had
    // no explicit account. Neither this occurrence nor practice is selectable.
    f.statement("overlap", None).await;
    f.stage("overlap", 1, &incoming).await;
    f.stage("overlap", 2, &incoming).await;
    f.db.execute("UPDATE t212_import_row SET state='matched',event_id=(
        SELECT event_id FROM t212_import_row WHERE user_id=$1 AND batch_id='live' AND row_number=1)
        WHERE user_id=$1 AND batch_id='overlap' AND row_number=1", &[&f.owner.as_str()]).await.unwrap();
    let overlap = f.page("overlap").await;
    assert!(!overlap[0].account_locked);
    assert_eq!(overlap[0].allowed_account_ids, ["live"]);
    assert!(overlap[0].candidates.is_empty());
    assert_changed(f.resolve(vec![separate(&overlap[0], Some("demo"))]).await);
    f.resolve(vec![separate(&overlap[0], None)]).await.unwrap();
    f.clean().await;
}

#[test]
fn native_fee_components_are_returned_verbatim_and_versioned_without_query_order() {
    let date = DateTime::from_timestamp(1_735_689_600, 0).unwrap();
    let trade = crate::database::models::trade::Trade {
        date, date_added: date, broker: "Trading212".into(), direction: "Buy".into(), isin: "US0000000001".into(),
        security_type: "Equity".into(), units: dec!(2), avg_price_per_unit: dec!(50), eur_avg_price_per_unit: dec!(45),
        currency: "USD".into(), fees: dec!(2.10), withholding_tax: dec!(0), withholding_tax_currency: "EUR".into(),
    };
    let mut candidate = Candidate {
        kind: "trade".into(), ledger_id: "trade".into(), event_id: None, account_id: None, practice: false,
        fingerprint: String::new(), financial: T212Financial::Trade(trade), withholding_tax_reported: true,
        accepted_aliases: Vec::new(), recorded_native: None, observed_fingerprints: HashSet::new(), observations: Vec::new(),
    };
    let reconstructed = CandidateEvidence::from_candidate(&candidate).unwrap();
    assert_eq!(reconstructed.native_source, "ledger_reconstruction");
    let mut native = reconstructed.native.clone();
    native["fees"] = json!("1");
    native["fees_currency"] = json!("GBP");
    native["execution_fees"] = json!([{"amount":"1","currency":"USD"}]);
    candidate.observations = vec![(Some("first".into()), native.clone()), (Some("second".into()), native.clone())];
    let observed = CandidateEvidence::from_candidate(&candidate).unwrap();
    assert_eq!(observed.native_source, "observation");
    assert_eq!(observed.native[0]["native"], native);
    assert_ne!(observed.version, reconstructed.version);
    candidate.observations.reverse();
    assert_eq!(observed.version, CandidateEvidence::from_candidate(&candidate).unwrap().version);
    candidate.accepted_aliases.push(("alias".into(), 0, candidate.financial.clone()));
    let labeled = CandidateEvidence::from_candidate(&candidate).unwrap();
    assert_ne!(observed.version, labeled.version);
    assert!(labeled.native.as_array().unwrap().iter().any(|o| o["raw_id"] == "second" && o["kept_recorded_values"] == true));
    candidate.observations[0].1["execution_fees"][0]["currency"] = json!("EUR");
    assert_ne!(labeled.version, CandidateEvidence::from_candidate(&candidate).unwrap().version);
}
