use super::*;
use crate::services::{importers::trading212::insert_financial, trading::sync::reviews};

async fn add_demo(f: &IngestionFixture) -> T212ImportContext {
    // Same broker account identifier in both environments, for the same owner.
    f.db.execute("INSERT INTO t212_sync_account(user_id,id,environment,broker_account_id,currency)
        VALUES($1,'practice','demo','broker-1','EUR')", &[&f.owner.as_str()]).await.unwrap();
    T212ImportContext { account_id: Some("practice".into()), ..f.manual() }
}

#[tokio::test]
#[ignore = "Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_practice_statements_reviews_and_replays_never_touch_real_finances() {
    let mut f = IngestionFixture::new().await;
    let demo = add_demo(&f).await;
    let live = f.manual();
    let first = f.apply(&report(), &demo).await;
    assert_eq!((first.inserted_count, first.review_count), (5, 0));
    for table in ["trade", "dividend", "interest", "fx_conversion", "instrument"] {
        assert_eq!(f.count(table).await, 0, "practice wrote {table}");
    }
    let overview = crate::services::portfolio::get_portfolio_overview(&f.owner).await.unwrap();
    assert!(overview.positions.is_empty() && overview.performance_components.is_empty());
    assert_eq!((overview.income, overview.total_value), (dec!(0), dec!(0)));
    let tax = crate::services::taxation::get_detailed_capital_gains_tax_report(&f.owner, None, None).await.unwrap();
    assert_eq!(tax.metadata.total_events, 0);

    assert_eq!(f.apply(&report(), &demo).await.matched_count, 5);
    assert_eq!(f.apply(&report(), &live).await.inserted_count, 5);
    assert_eq!(f.apply(&report(), &live).await.matched_count, 5);
    assert_eq!(f.count("t212_practice_activity").await, 5);
    assert_eq!(f.count("t212_activity_event").await, 10);
    let later = csv("Market buy,2026-10-21 12:00:00,US0378331005,100,999,EUR,99900,EUR,demo-later,0,1,0,EUR,\n");
    assert_eq!(f.apply(&later, &demo).await.inserted_count, 1);
    assert_eq!(f.db.query_one("SELECT price FROM instrument WHERE user_id=$1", &[&f.owner.as_str()]).await.unwrap().get::<_, rust_decimal::Decimal>(0), dec!(10));
    let positions = crate::database::queries::position::get_positions(&f.owner, Some("2026-11-01T00:00:00Z".parse().unwrap()), None, None).await.unwrap();
    assert_eq!((positions.len(), positions[0].units), (1, dec!(2)));
    assert_eq!((f.count("dividend").await, f.count("interest").await, f.count("fx_conversion").await), (1, 2, 1));

    // The UI cannot assign a real candidate to practice, even if the incoming
    // raw ID and ledger economics coincide and the owner controls both accounts.
    let changed = csv("Interest on cash,2026-10-17 12:00:00,,,,,7,EUR,cash-1,0,1,0,EUR,\n");
    let correction = f.apply(&changed, &demo).await;
    assert_eq!(correction.review_count, 1);
    let pending = reviews::list(&f.owner, &correction.batch_id, None, 50).await.unwrap();
    let row = &pending.items[0];
    assert_eq!(row.candidates.len(), 1);
    assert!(row.candidates[0].practice);
    let real_id: String = f.db.query_one("SELECT id FROM interest WHERE user_id=$1 AND principal='Cash'", &[&f.owner.as_str()]).await.unwrap().get(0);
    let wrong = serde_json::from_value(json!({"action":"match_existing","batch_id":row.batch_id,"row_number":row.row_number,
        "version":row.version,"account_id":"practice","kind":"interest","ledger_id":real_id,"evidence_version":row.candidates[0].evidence_version,
        "accept_recorded_values":true})).unwrap();
    assert!(reviews::resolve(&f.owner, vec![wrong]).await.is_err());
    let separate = serde_json::from_value(json!({"action":"import_new","batch_id":row.batch_id,"row_number":row.row_number,
        "version":row.version,"account_id":"practice"})).unwrap();
    reviews::resolve(&f.owner, vec![separate]).await.unwrap();
    assert_eq!(f.apply(&changed, &demo).await.matched_count, 1);
    assert_eq!(f.count("interest").await, 2);

    // Unassigned input containing a known practice row stages *all* its rows;
    // account selection cannot quietly reclassify an already inserted sibling.
    let unassigned = T212ImportContext { account_id: None, ..f.manual() };
    let mixed = csv("Market buy,2026-10-21 12:00:00,US0378331005,100,999,EUR,99900,EUR,demo-later,0,1,0,EUR,\nInterest on cash,2026-10-22 12:00:00,,,,,123,EUR,unique,0,1,0,EUR,\n");
    let staged = f.apply(&mixed, &unassigned).await;
    assert_eq!((staged.review_count, staged.inserted_count), (2, 0));
    let rows = reviews::list(&f.owner, &staged.batch_id, None, 50).await.unwrap().items;
    let candidate = &rows[0].candidates[0];
    let confirm = serde_json::from_value(json!({"action":"match_existing","batch_id":staged.batch_id,"row_number":1,"version":rows[0].version,
        "account_id":"practice","kind":candidate.kind,"ledger_id":candidate.ledger_id,"evidence_version":candidate.evidence_version,
        "accept_recorded_values":true})).unwrap();
    let new_row = serde_json::from_value(json!({"action":"import_new","batch_id":staged.batch_id,"row_number":2,
        "version":rows[1].version,"account_id":"practice"})).unwrap();
    reviews::resolve(&f.owner, vec![confirm, new_row]).await.unwrap();
    assert_eq!(f.count("interest").await, 2);
    assert_eq!(f.apply(&mixed, &demo).await.matched_count, 2);
    f.cleanup().await;
}

#[tokio::test]
#[ignore = "Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_practice_migration_retains_legacy_evidence_and_repairs_prices() {
    let mut f = IngestionFixture::new_at(refinery::Target::Version(40)).await;
    let demo = add_demo(&f).await;
    let prepared = prepare_trading212_csv(&f.owner, &report()).await.unwrap();
    let tx = f.db.transaction().await.unwrap();
    // Reproduce the previous writer: real ledger + price update, followed by
    // event linkage and retained observations, all in one transaction.
    tx.execute("INSERT INTO t212_import_batch(user_id,id,account_id,source,status,content_hash) VALUES($1,'old-demo','practice','statement_csv','applied',$2)",
        &[&f.owner.as_str(), &prepared.content_hash]).await.unwrap();
    let earlier = csv("Market buy,2026-10-01 12:00:00,US0378331005,1,8,EUR,8,EUR,real-only,0,1,0,EUR,\n");
    let real = prepare_trading212_csv(&f.owner, &earlier).await.unwrap();
    insert_financial(&f.owner, &tx, "pre-feature-trade", &real.rows[0].financial, false).await.unwrap();
    for row in &prepared.rows {
        let id = format!("old-{}", row.row_number);
        let kind = row.financial.kind();
        let link = match kind { "trade" => "trade_hash", "interest" => "interest_id", "dividend" => "dividend_id", _ => "fx_conversion_id" };
        insert_financial(&f.owner, &tx, &id, &row.financial, false).await.unwrap();
        // A legacy dividend matched by the old demo importer is not proof that
        // the pre-existing user's original dividend itself was fake.
        let origin = if kind == "dividend" { "legacy" } else { "statement_csv" };
        tx.execute(&format!("INSERT INTO t212_activity_event(user_id,id,account_id,kind,created_via,imported_at,fingerprint,{link})
            VALUES($1,$2,'practice',$3,$4,CASE WHEN $4='legacy' THEN NULL ELSE '2026-10-30Z'::timestamptz END,$5,$2)"),
            &[&f.owner.as_str(), &id, &kind, &origin, &row.fingerprint]).await.unwrap();
        tx.execute("INSERT INTO t212_import_row(user_id,batch_id,row_number,kind,raw_action,raw_id,original_timestamp,fingerprint,occurrence,native_payload,normalized_payload,event_id,state)
            VALUES($1,'old-demo',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'inserted')",
            &[&f.owner.as_str(), &row.row_number, &kind, &row.raw_action, &row.raw_id, &row.original_timestamp, &row.fingerprint,
                &row.occurrence, &row.native_payload, &json!({"version":1,"event":row.financial}), &id]).await.unwrap();
    }
    // The same interest was originally inserted from an unassigned CSV. The
    // active link alone cannot erase its real observation or its original row.
    tx.batch_execute("INSERT INTO t212_import_batch(user_id,id,source,content_hash) SELECT user_id,'unassigned','statement_csv','distinct-digest' FROM t212_import_batch;
        INSERT INTO t212_import_row(user_id,batch_id,row_number,kind,raw_action,raw_id,original_timestamp,fingerprint,occurrence,native_payload,normalized_payload,event_id,state)
        SELECT user_id,'unassigned',1,kind,raw_action,raw_id,original_timestamp,fingerprint,occurrence,native_payload,normalized_payload,event_id,state
        FROM t212_import_row WHERE event_id='old-3';
        INSERT INTO performance(user_id,date,total_value,total_invested) SELECT user_id,'2026-09-01Z',10,10 FROM t212_import_batch WHERE id='old-demo';
        INSERT INTO performance(user_id,date,total_value,total_invested) SELECT user_id,'2026-11-01Z',9999,2222 FROM t212_import_batch WHERE id='old-demo';").await.unwrap();
    tx.commit().await.unwrap();
    refinery::embed_migrations!("migrations");
    migrations::runner().run_async(&mut f.db).await.unwrap();
    assert_eq!((f.count("trade").await, f.count("dividend").await, f.count("interest").await, f.count("fx_conversion").await), (1, 1, 1, 0));
    assert_eq!(f.count("t212_practice_activity").await, 5);
    assert_eq!(f.count("performance").await, 2);
    assert_eq!(f.count("portfolio_performance").await, 1);
    let price = f.db.query_one("SELECT price,fallback_price FROM instrument WHERE user_id=$1", &[&f.owner.as_str()]).await.unwrap();
    assert_eq!((price.get::<_,rust_decimal::Decimal>(0), price.get::<_,rust_decimal::Decimal>(1)), (dec!(8), dec!(8)));
    let real_link = f.db.query_one("SELECT e.interest_id,e.ledger_environment FROM t212_import_row o JOIN t212_activity_event e ON (o.user_id,o.event_id)=(e.user_id,e.id)
        WHERE o.user_id=$1 AND o.batch_id='unassigned'", &[&f.owner.as_str()]).await.unwrap();
    assert_eq!((real_link.get::<_,&str>(0), real_link.get::<_,&str>(1)), ("old-3", "live"));
    assert_eq!(f.apply(&report(), &demo).await.matched_count, 5);
    assert_eq!(f.count("t212_practice_activity").await, 5);
    f.cleanup().await;
}
