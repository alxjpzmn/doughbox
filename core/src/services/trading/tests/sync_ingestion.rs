use super::*;
use crate::services::importers::trading212::{apply_trading212_batch, prepare_trading212_csv};
use crate::services::trading::sync::{T212ImportContext, T212ImportSource};
use rust_decimal_macros::dec;

#[path = "sync_practice.rs"]
mod practice;

struct ImportEnv(Option<std::ffi::OsString>);
impl Drop for ImportEnv {fn drop(&mut self){match self.0.take(){Some(v)=>std::env::set_var("POSTGRES_URL",v),None=>std::env::remove_var("POSTGRES_URL")}}}
struct IngestionFixture { db: tokio_postgres::Client, schema: String, owner: UserId, account: String, _env:ImportEnv }
impl IngestionFixture {
    async fn new() -> Self {
        Self::new_at(refinery::Target::Latest).await
    }
    async fn new_at(target: refinery::Target) -> Self {
        let url=std::env::var("TEST_POSTGRES_URL").expect("isolated TEST_POSTGRES_URL required");
        let (mut db,connection)=tokio_postgres::connect(&url,NoTls).await.unwrap();tokio::spawn(connection);
        let schema=format!("t212_ingestion_{}",uuid::Uuid::new_v4().simple());
        db.batch_execute(&format!("CREATE SCHEMA {schema};SET search_path TO {schema}")).await.unwrap();
        refinery::embed_migrations!("migrations");migrations::runner().set_target(target).run_async(&mut db).await.unwrap();
        let owner=UserId::new();
        db.execute("INSERT INTO auth_users(id,username,password_hash,totp_secret_encrypted,role,status) VALUES($1,'ingestion-owner','fixture','fixture','member','active')",&[&owner.as_str()]).await.unwrap();
        let account=uuid::Uuid::new_v4().to_string();
        db.execute("INSERT INTO t212_sync_account(user_id,id,broker_account_id,currency) VALUES($1,$2,'broker-1','EUR')",&[&owner.as_str(),&account]).await.unwrap();
        db.execute("INSERT INTO trading_connection(user_id,generation,environment,credentials,account) VALUES($1,'generation','live','encrypted-fixture',$2)",&[&owner.as_str(),&json!({"id":"broker-1","currency":"EUR"})]).await.unwrap();
        db.batch_execute("INSERT INTO fx_rate(hash,date,rate,currency_from,currency_to) VALUES('fixture-usd','2026-01-01',1.2,'EUR','USD'),('fixture-eur','2026-01-01',1,'EUR','EUR')").await.unwrap();
        let mut scoped=reqwest::Url::parse(&url).unwrap();scoped.query_pairs_mut().append_pair("options",&format!("-csearch_path={schema}"));
        let env=ImportEnv(std::env::var_os("POSTGRES_URL"));std::env::set_var("POSTGRES_URL",scoped.to_string().replace('+',"%20"));
        Self {db,schema,owner,account,_env:env}
    }
    fn manual(&self)->T212ImportContext { T212ImportContext{source:T212ImportSource::StatementCsv,account_id:Some(self.account.clone()),sync_run_id:None,statement_job_id:None} }
    async fn api(&self)->T212ImportContext {
        let id=uuid::Uuid::new_v4().to_string();
        self.db.execute("INSERT INTO t212_sync_run(user_id,id,account_id,connection_generation,trigger,range_from,range_to,cursor,report_from,report_to) VALUES($1,$2,$3,'generation','sync_now','2026-10-01Z','2026-11-01Z','2026-10-01Z','2026-10-01Z','2026-11-01Z')",&[&self.owner.as_str(),&id,&self.account]).await.unwrap();
        T212ImportContext{source:T212ImportSource::Trading212Api,account_id:Some(self.account.clone()),sync_run_id:Some(id),statement_job_id:None}
    }
    async fn apply(&mut self,csv:&[u8],context:&T212ImportContext)->crate::services::trading::sync::T212ImportOutcome {
        let prepared=prepare_trading212_csv(&self.owner,csv).await.unwrap();
        apply_trading212_batch(&self.owner,&mut self.db,prepared,context).await.unwrap()
    }
    async fn count(&self,table:&str)->i64 {self.db.query_one(&format!("SELECT count(*) FROM {table} WHERE user_id=$1"),&[&self.owner.as_str()]).await.unwrap().get(0)}
    async fn cleanup(self){self.db.batch_execute(&format!("SET search_path TO public;DROP SCHEMA {} CASCADE",self.schema)).await.unwrap();}
}
const HEADER:&str="Action,Time,ISIN,No. of shares,Price / share,Currency (Price / share),Total,Currency (Total),ID,Currency conversion fee,Exchange rate,Withholding tax,Currency (Withholding tax),Notes\n";
fn csv(rows:&str)->Vec<u8>{format!("{HEADER}{rows}").into_bytes()}
fn report()->Vec<u8>{csv("Market buy,2026-10-15 12:00:00,US0378331005,2,10,EUR,20,EUR,order-1,0,1,0,EUR,\nDividend (Ordinary),2026-10-16 12:00:00,US0378331005,2,3,EUR,5,EUR,dividend-1,0,1,1,EUR,\nInterest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,cash-1,0,1,0,EUR,\nLending interest,2026-10-18 12:00:00,,,,,0.30,EUR,loan-1,0,1,0,EUR,\nCurrency conversion,2026-10-19 12:00:00,,,,,9,EUR,fx-1,0,1,0,EUR,10 USD -> 9 EUR\nDeposit,2026-10-20 12:00:00,,,,,100,EUR,deposit,0,1,0,EUR,\nWithdrawal,2026-10-20 12:00:00,,,,,20,EUR,withdrawal,0,1,0,EUR,\n")}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_import_orders_and_legacy_history(){
    let mut f=IngestionFixture::new().await;
    let api=f.api().await;
    let first=f.apply(&report(),&api).await;
    assert_eq!((first.inserted_count,first.matched_count,first.review_count,first.skipped_count),(5,0,0,2));
    assert_eq!((f.count("trade").await,f.count("dividend").await,f.count("interest").await,f.count("fx_conversion").await),(1,1,2,1));
    let manual=f.manual();let replay=f.apply(&report(),&manual).await;
    assert_eq!((replay.inserted_count,replay.matched_count,replay.review_count),(0,5,0));
    let next=f.api().await;let repeat=f.apply(&report(),&next).await;assert_eq!(repeat.matched_count,5);
    assert_eq!(f.db.query_one("SELECT count(*) FROM t212_activity_event WHERE user_id=$1 AND created_via='trading212_api' AND imported_at IS NOT NULL",&[&f.owner.as_str()]).await.unwrap().get::<_,i64>(0),5);
    assert_eq!(f.db.query_one("SELECT amount FROM dividend WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap().get::<_,rust_decimal::Decimal>(0),dec!(6));
    // Explicit ledger deletion cascades evidence, but not its owner's observation.
    f.db.execute("DELETE FROM trade WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap();
    let restored=f.apply(&report(),&manual).await;assert_eq!((restored.inserted_count,restored.matched_count),(1,4));
    assert_eq!(f.count("trade").await,1);
    f.cleanup().await;

    let mut f=IngestionFixture::new().await;
    let manual=f.manual();let first=f.apply(&report(),&manual).await;assert_eq!(first.inserted_count,5);
    let api=f.api().await;let observed=f.apply(&report(),&api).await;assert_eq!(observed.matched_count,5);
    assert_eq!(f.db.query_one("SELECT count(*) FROM t212_activity_event WHERE user_id=$1 AND created_via='statement_csv'",&[&f.owner.as_str()]).await.unwrap().get::<_,i64>(0),5);
    f.cleanup().await;

    let mut f=IngestionFixture::new().await;
    let prepared=prepare_trading212_csv(&f.owner,&report()).await.unwrap();
    let tx=f.db.transaction().await.unwrap();
    for row in prepared.rows {
        use crate::services::importers::trading212::T212Financial;
        match row.financial {
            financial@T212Financial::Trade(_) => crate::services::importers::trading212::insert_financial(&f.owner,&tx,&crate::services::shared::util::hash_string("Trading212order-1"),&financial,false).await.unwrap(),
            T212Financial::Dividend(payment) => assert!(crate::database::queries::dividend::add_dividend_to_db(&f.owner,payment,None).await.unwrap()),
            T212Financial::Interest(payment) => assert!(crate::database::queries::interest::add_interest_to_db(&f.owner,payment,None).await.unwrap()),
            T212Financial::Fx(conversion) => crate::database::queries::fx_conversion::add_fx_conversion_to_db(&f.owner,conversion).await.unwrap(),
        }
    }
    tx.commit().await.unwrap();
    let hashes_sql="SELECT 'trade:'||hash AS id FROM trade UNION ALL SELECT 'dividend:'||id FROM dividend UNION ALL SELECT 'interest:'||id FROM interest UNION ALL SELECT 'fx:'||id FROM fx_conversion ORDER BY id";
    let original_ids:Vec<String>=f.db.query(hashes_sql,&[]).await.unwrap().iter().map(|row|row.get(0)).collect();
    let api=f.api().await;let staged=f.apply(&report(),&api).await;
    assert_eq!((staged.inserted_count,staged.matched_count,staged.review_count),(0,1,4));
    let pending=crate::services::trading::sync::reviews::list(&f.owner,&staged.batch_id,None,50).await.unwrap();
    let decisions=pending.items.iter().map(|row|serde_json::from_value(json!({"action":"match_existing","batch_id":row.batch_id,"row_number":row.row_number,"version":row.version,"account_id":f.account,"kind":row.kind,"ledger_id":row.candidates[0].ledger_id,"evidence_version":row.candidates[0].evidence_version,"accept_recorded_values":false})).unwrap()).collect();
    crate::services::trading::sync::reviews::resolve(&f.owner,decisions).await.unwrap();
    assert_eq!((f.count("trade").await,f.count("dividend").await,f.count("interest").await,f.count("fx_conversion").await),(1,1,2,1));
    assert_eq!(f.db.query_one("SELECT count(*) FROM t212_activity_event WHERE user_id=$1 AND created_via='legacy' AND imported_at IS NULL",&[&f.owner.as_str()]).await.unwrap().get::<_,i64>(0),5);
    assert_eq!(f.db.query(hashes_sql,&[]).await.unwrap().iter().map(|row|row.get::<_,String>(0)).collect::<Vec<_>>(),original_ids);
    let unassigned=T212ImportContext{source:T212ImportSource::StatementCsv,account_id:None,sync_run_id:None,statement_job_id:None};
    let extra=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,distinct-occurrence,0,1,0,EUR,\n"),&unassigned).await;
    assert_eq!((extra.inserted_count,extra.review_count),(0,1));
    let pending=crate::services::trading::sync::reviews::list(&f.owner,&extra.batch_id,None,50).await.unwrap();
    let row=&pending.items[0];
    let decision=serde_json::from_value(json!({"action":"import_new","batch_id":row.batch_id,"row_number":row.row_number,"version":row.version,"account_id":f.account})).unwrap();
    crate::services::trading::sync::reviews::resolve(&f.owner,vec![decision]).await.unwrap();assert_eq!(f.count("interest").await,3);
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_identity_boundaries_and_concurrency(){
    let mut f=IngestionFixture::new().await;
    let rows="Interest on cash,2026-10-15T12:00:00.123456789Z,,,,,1.2000,EUR,,0,1,0,EUR,\nInterest on cash,2026-10-15T14:00:00.123456+02:00,,,,,1.2,EUR,,0,1,0,EUR,\n";
    let api=f.api().await;let first=f.apply(&csv(rows),&api).await;assert_eq!(first.inserted_count,2);
    let manual=f.manual();let replay=f.apply(&csv(rows),&manual).await;assert_eq!(replay.matched_count,2);assert_eq!(f.count("interest").await,2);
    let bad=csv("Market buy,2026-10-16 12:00:00,US0378331005,2,10,EUR,20,EUR,new-order,0,1,0,EUR,\nInterest on cash,2026-10-17 12:00:00,,,,,not-an-amount,EUR,bad,0,1,0,EUR,\n");
    assert!(prepare_trading212_csv(&f.owner,&bad).await.is_err());assert_eq!(f.count("trade").await,0);
    let prepared=prepare_trading212_csv(&f.owner,&report()).await.unwrap();
    f.db.batch_execute("CREATE FUNCTION reject_t212_test_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture write failure'; END $$; CREATE TRIGGER reject_t212_test_write BEFORE INSERT ON dividend FOR EACH ROW EXECUTE FUNCTION reject_t212_test_write()").await.unwrap();
    assert!(apply_trading212_batch(&f.owner,&mut f.db,prepared,&manual).await.is_err());
    assert_eq!(f.count("trade").await,0);assert_eq!(f.count("interest").await,2);
    assert_eq!(f.count("t212_import_batch").await,2);
    f.cleanup().await;

    let mut f=IngestionFixture::new().await;let manual=f.manual();
    let mut other=crate::services::trading::tests::reconciliation::connect_schema(&f.schema).await;
    let one=prepare_trading212_csv(&f.owner,&report()).await.unwrap();let two=prepare_trading212_csv(&f.owner,&report()).await.unwrap();
    let api=f.api().await;
    let unassigned=T212ImportContext{source:T212ImportSource::StatementCsv,account_id:None,sync_run_id:None,statement_job_id:None};
    let (left,right)=tokio::join!(apply_trading212_batch(&f.owner,&mut f.db,one,&unassigned),apply_trading212_batch(&f.owner,&mut other,two,&api));
    let left=left.unwrap();let right=right.unwrap();assert_eq!(left.inserted_count+right.inserted_count,5);assert_eq!(left.matched_count+right.matched_count+left.review_count+right.review_count,5);
    assert_eq!(f.count("t212_activity_event").await,5);
    let usd=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,USD,usd-distinct,0,1,0,USD,\n"),&manual).await;
    assert_eq!(usd.inserted_count,1);
    assert_eq!(f.db.query_one("SELECT sum(amount_eur) FROM interest WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap().get::<_,rust_decimal::Decimal>(0),dec!(2.5));
    drop(other);f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_unassigned_corrections_and_legacy_currency_collisions_require_review() {
    let mut f=IngestionFixture::new().await;
    let manual=f.manual();f.apply(&report(),&manual).await;
    let unassigned=T212ImportContext{source:T212ImportSource::StatementCsv,account_id:None,sync_run_id:None,statement_job_id:None};
    let correction=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,2.20,EUR,cash-1,0,1,0,EUR,\n"),&unassigned).await;
    assert_eq!((correction.inserted_count,correction.review_count),(0,1));
    assert_eq!(f.count("interest").await,2);
    let pending=crate::services::trading::sync::reviews::list(&f.owner,&correction.batch_id,None,50).await.unwrap();
    let row=&pending.items[0];
    assert_eq!(row.candidates.len(),1);
    assert!(row.candidates[0].values_differ);
    let decision=serde_json::from_value(json!({"action":"match_existing","batch_id":row.batch_id,"row_number":row.row_number,"version":row.version,"account_id":f.account,"kind":row.kind,"ledger_id":row.candidates[0].ledger_id,"evidence_version":row.candidates[0].evidence_version,"accept_recorded_values":true})).unwrap();
    crate::services::trading::sync::reviews::resolve(&f.owner,vec![decision]).await.unwrap();
    let overlap=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,2.20,EUR,cash-1,0,1,0,EUR,\nDeposit,2026-10-20 12:00:00,,,,,100,EUR,deposit,0,1,0,EUR,\n"),&manual).await;
    assert_eq!((overlap.inserted_count,overlap.matched_count,overlap.review_count),(0,1,0));
    assert_eq!(f.db.query_one("SELECT amount FROM interest WHERE user_id=$1 AND principal='Cash'",&[&f.owner.as_str()]).await.unwrap().get::<_,rust_decimal::Decimal>(0),dec!(1.2));
    f.cleanup().await;

    let mut f=IngestionFixture::new().await;
    let euro=csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,,0,1,0,EUR,\n");
    let mut prepared=prepare_trading212_csv(&f.owner,&euro).await.unwrap();
    if let crate::services::importers::trading212::T212Financial::Interest(payment)=prepared.rows.remove(0).financial {
        crate::database::queries::interest::add_interest_to_db(&f.owner,payment,None).await.unwrap();
    } else {panic!("expected fixture interest");}
    let manual=f.manual();
    let usd=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,USD,usd-distinct,0,1,0,USD,\n"),&manual).await;
    assert_eq!((usd.inserted_count,usd.review_count),(0,1));
    assert_eq!(f.count("interest").await,1);
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_shared_ids_cardinality_and_owner_account_boundaries() {
    let mut f=IngestionFixture::new().await;
    let executions="Market buy,2026-10-15 12:00:00,US0378331005,1,10,EUR,10,EUR,shared-order,0,1,0,EUR,\nMarket buy,2026-10-15 12:00:00,US0378331005,2,11,EUR,22,EUR,shared-order,0,1,0,EUR,\nInterest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,income-A,0,1,0,EUR,\nInterest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,income-B,0,1,0,EUR,\n";
    let api=f.api().await;let first=f.apply(&csv(executions),&api).await;assert_eq!(first.inserted_count,4);
    let manual=f.manual();assert_eq!(f.apply(&csv(executions),&manual).await.matched_count,4);
    let extended=format!("{executions}Market buy,2026-10-15 12:00:00,US0378331005,1,10,EUR,10,EUR,shared-order,0,1,0,EUR,\nMarket buy,2026-10-15 12:00:00,US0378331005,3,12,EUR,36,EUR,shared-order,0,1,0,EUR,\n");
    let api=f.api().await;let extra=f.apply(&csv(&extended),&api).await;
    assert_eq!((extra.inserted_count,extra.matched_count,extra.review_count),(2,4,0));
    let api=f.api().await;let replay=f.apply(&csv(&extended),&api).await;
    assert_eq!((replay.inserted_count,replay.matched_count,replay.review_count),(0,6,0));
    assert_eq!(f.db.query_one("SELECT sum(units) FROM trade WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap().get::<_,rust_decimal::Decimal>(0),dec!(7));
    assert_eq!(f.db.query_one("SELECT sum(amount) FROM interest WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap().get::<_,rust_decimal::Decimal>(0),dec!(2.4));
    let disjoint=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,income-C,0,1,0,EUR,\n"),&manual).await;
    assert_eq!((disjoint.inserted_count,disjoint.review_count),(0,1));
    let account=uuid::Uuid::new_v4().to_string();
    f.db.execute("INSERT INTO t212_sync_account(user_id,id,broker_account_id,currency) VALUES($1,$2,'broker-2','EUR')",&[&f.owner.as_str(),&account]).await.unwrap();
    let other_account=T212ImportContext{account_id:Some(account.clone()),..f.manual()};
    assert_eq!(f.apply(&csv(executions),&other_account).await.inserted_count,4);
    let other_owner=UserId::new();let other_id=uuid::Uuid::new_v4().to_string();
    f.db.execute("INSERT INTO auth_users(id,username,password_hash,totp_secret_encrypted,role,status) VALUES($1,'second-ingestion-owner','fixture','fixture','member','active')",&[&other_owner.as_str()]).await.unwrap();
    f.db.execute("INSERT INTO t212_sync_account(user_id,id,broker_account_id,currency) VALUES($1,$2,'broker-1','EUR')",&[&other_owner.as_str(),&other_id]).await.unwrap();
    let prepared=prepare_trading212_csv(&other_owner,&csv(executions)).await.unwrap();
    let context=T212ImportContext{source:T212ImportSource::StatementCsv,account_id:Some(other_id.clone()),sync_run_id:None,statement_job_id:None};
    assert_eq!(apply_trading212_batch(&other_owner,&mut f.db,prepared,&context).await.unwrap().inserted_count,4);
    for (owner,account,count) in [(&f.owner,&f.account,6_i64),(&f.owner,&account,4),(&other_owner,&other_id,4)] {
        assert_eq!(f.db.query_one("SELECT count(*) FROM t212_activity_event WHERE user_id=$1 AND account_id=$2",&[&owner.as_str(),account]).await.unwrap().get::<_,i64>(0),count);
    }
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_digest_assignment_checks_reviewed_identity_aliases() {
    let mut f=IngestionFixture::new().await;
    let unassigned=T212ImportContext{source:T212ImportSource::StatementCsv,account_id:None,sync_run_id:None,statement_job_id:None};
    let unknown=csv("Interest on cash,2026-10-17 12:00:00,,,,,2.20,EUR,,0,1,0,EUR,\n");
    assert_eq!(f.apply(&unknown,&unassigned).await.inserted_count,1);
    let manual=f.manual();
    assert_eq!(f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,known-income,0,1,0,EUR,\n"),&manual).await.inserted_count,1);
    let corrected=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,2.20,EUR,known-income,0,1,0,EUR,\n"),&manual).await;
    assert_eq!(corrected.review_count,1);
    let review=crate::services::trading::sync::reviews::list(&f.owner,&corrected.batch_id,None,50).await.unwrap();
    let row=&review.items[0];let candidate=row.candidates.iter().find(|candidate|candidate.account_id.as_ref()==Some(&f.account)).unwrap();
    let decision=serde_json::from_value(json!({"action":"match_existing","batch_id":row.batch_id,"row_number":row.row_number,"version":row.version,"account_id":f.account,"kind":row.kind,"ledger_id":candidate.ledger_id,"evidence_version":candidate.evidence_version,"accept_recorded_values":true})).unwrap();
    crate::services::trading::sync::reviews::resolve(&f.owner,vec![decision]).await.unwrap();
    let assignment=f.apply(&unknown,&manual).await;
    assert_eq!((assignment.inserted_count,assignment.matched_count,assignment.review_count),(0,0,1));
    assert_eq!(f.db.query_one("SELECT count(*) FROM t212_activity_event WHERE user_id=$1 AND account_id IS NULL",&[&f.owner.as_str()]).await.unwrap().get::<_,i64>(0),1);
    assert_eq!(f.db.query_one("SELECT sum(amount) FROM interest WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap().get::<_,rust_decimal::Decimal>(0),dec!(3.4));
    f.cleanup().await;
}

fn with_column(bytes: &[u8], name: &str, value: &str) -> Vec<u8> {
    let mut reader = csv::Reader::from_reader(bytes);
    let mut headers = reader.headers().unwrap().clone();
    headers.push_field(name);
    let mut writer = csv::Writer::from_writer(Vec::new());
    writer.write_record(&headers).unwrap();
    for record in reader.records() {
        let mut record = record.unwrap();
        record.push_field(value);
        writer.write_record(&record).unwrap();
    }
    writer.into_inner().unwrap()
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_authoritative_withholding_enriches_only_unknown_income() {
    let mut f=IngestionFixture::new().await;
    let rows="Dividend (Ordinary),2026-10-16 12:00:00,US0378331005,2,3,EUR,6,EUR,dividend-tax,0,1,,,\
\nInterest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,interest-tax,0,1,,,\n";
    let history=with_column(&csv(rows),"Withholding tax reported","false");
    let api=f.api().await;
    assert_eq!(f.apply(&history,&api).await.inserted_count,2);
    let before:Vec<(String,String,Option<chrono::DateTime<Utc>>)>=f.db.query(
        "SELECT id,created_via,imported_at FROM t212_activity_event WHERE user_id=$1 ORDER BY id",
        &[&f.owner.as_str()]).await.unwrap().iter().map(|r|(r.get(0),r.get(1),r.get(2))).collect();
    let events=crate::services::events::get_events(&f.owner,"2026-10-01T00:00:00Z".parse().unwrap(),"2026-11-01T00:00:00Z".parse().unwrap()).await.unwrap();
    assert_eq!(events.len(),2);assert!(events.iter().all(|event|event.withholding_tax_percent.is_none()));
    let page=crate::services::events::get_events_page(&f.owner,&crate::services::events::EventPageFilter {
        from_date:"2026-10-01T00:00:00Z".parse().unwrap(),until_date:"2026-11-01T00:00:00Z".parse().unwrap(),
        isin:None,broker:None,event_type:None,limit:10,offset:0,
    }).await.unwrap();
    assert_eq!(page.len(),2);assert!(page.iter().all(|event|event.withholding_tax_percent.is_none()));
    let manual=f.manual();
    let authority=csv("Dividend (Ordinary),2026-10-16 12:00:00,US0378331005,2,3,EUR,5,EUR,dividend-tax,0,1,1,USD,\
\nInterest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,interest-tax,0,1,0.24,EUR,\n");
    let applied=f.apply(&authority,&manual).await;
    assert_eq!((applied.inserted_count,applied.matched_count,applied.review_count),(0,2,0));
    assert_eq!((f.count("dividend").await,f.count("interest").await),(1,1));
    let dividend=f.db.query_one("SELECT amount,withholding_tax,withholding_tax_currency FROM dividend WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap();
    assert_eq!(dividend.get::<_,rust_decimal::Decimal>(0),dec!(6));
    assert_eq!(dividend.get::<_,rust_decimal::Decimal>(1),dec!(1));
    assert_eq!(dividend.get::<_,String>(2),"USD");
    assert_eq!(f.db.query_one("SELECT withholding_tax FROM interest WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap().get::<_,rust_decimal::Decimal>(0),dec!(0.24));
    assert_eq!(f.db.query_one("SELECT count(*) FROM t212_activity_event WHERE user_id=$1 AND withholding_tax_reported",&[&f.owner.as_str()]).await.unwrap().get::<_,i64>(0),2);
    let after:Vec<(String,String,Option<chrono::DateTime<Utc>>)>=f.db.query(
        "SELECT id,created_via,imported_at FROM t212_activity_event WHERE user_id=$1 ORDER BY id",
        &[&f.owner.as_str()]).await.unwrap().iter().map(|r|(r.get(0),r.get(1),r.get(2))).collect();
    assert_eq!(before,after);
    let api=f.api().await;assert_eq!(f.apply(&history,&api).await.matched_count,2);
    let conflict=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,interest-tax,0,1,0.48,EUR,\n"),&manual).await;
    assert_eq!((conflict.inserted_count,conflict.review_count),(0,1));
    assert_eq!(f.db.query_one("SELECT withholding_tax FROM interest WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap().get::<_,rust_decimal::Decimal>(0),dec!(0.24));
    f.cleanup().await;

    let mut f=IngestionFixture::new().await;let manual=f.manual();
    assert_eq!(f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,known-zero,0,1,0,EUR,\n"),&manual).await.inserted_count,1);
    let tax=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,known-zero,0,1,0.24,EUR,\n"),&manual).await;
    assert_eq!((tax.inserted_count,tax.review_count),(0,1));
    let events=crate::services::events::get_events(&f.owner,"2026-10-01T00:00:00Z".parse().unwrap(),"2026-11-01T00:00:00Z".parse().unwrap()).await.unwrap();
    assert_eq!(events[0].withholding_tax_percent,Some(dec!(0)));
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_review_keeps_unknown_tax_and_timestamp_aliases_replay() {
    let mut f=IngestionFixture::new().await;let api=f.api().await;
    let history=with_column(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,corrected-income,0,1,,,\n"),"Withholding tax reported","false");
    assert_eq!(f.apply(&history,&api).await.inserted_count,1);
    let manual=f.manual();
    let correction=f.apply(&csv("Interest on cash,2026-10-18 12:00:00,,,,,2.20,EUR,corrected-income,0,1,0.44,EUR,\n"),&manual).await;
    assert_eq!(correction.review_count,1);
    let page=crate::services::trading::sync::reviews::list(&f.owner,&correction.batch_id,None,50).await.unwrap();
    let row=&page.items[0];assert_eq!(row.candidates.len(),1);assert!(row.candidates[0].values_differ);
    let decision=serde_json::from_value(json!({"action":"match_existing","batch_id":row.batch_id,"row_number":row.row_number,"version":row.version,"account_id":f.account,"kind":row.kind,"ledger_id":row.candidates[0].ledger_id,"evidence_version":row.candidates[0].evidence_version,"accept_recorded_values":true})).unwrap();
    crate::services::trading::sync::reviews::resolve(&f.owner,vec![decision]).await.unwrap();
    let retained=f.db.query_one("SELECT i.amount,i.withholding_tax,e.withholding_tax_reported FROM interest i JOIN t212_activity_event e ON e.user_id=i.user_id AND e.interest_id=i.id WHERE i.user_id=$1",&[&f.owner.as_str()]).await.unwrap();
    assert_eq!(retained.get::<_,rust_decimal::Decimal>(0),dec!(1.2));assert_eq!(retained.get::<_,rust_decimal::Decimal>(1),dec!(0));assert!(!retained.get::<_,bool>(2));
    // Neither the retained timestamp nor the original source ID can discover
    // this row; the accepted correction fingerprint must find its ledger event.
    let replay=f.apply(&csv("Interest on cash,2026-10-18 12:00:00,,,,,2.20,EUR,,0,1,0.44,EUR,\n"),&manual).await;
    assert_eq!((replay.inserted_count,replay.matched_count,replay.review_count),(0,1,0));
    let changed_id=f.apply(&csv("Interest on cash,2026-10-18 12:00:00,,,,,2.20,EUR,new-source-id,0,1,0.44,EUR,\n"),&manual).await;
    assert_eq!((changed_id.inserted_count,changed_id.review_count),(0,1));
    let page=crate::services::trading::sync::reviews::list(&f.owner,&changed_id.batch_id,None,50).await.unwrap();assert_eq!(page.items[0].candidates.len(),1);
    assert_eq!(f.count("interest").await,1);
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_shared_id_extension_requires_each_identical_occurrence() {
    let mut f=IngestionFixture::new().await;
    let execution="Market buy,2026-10-15 12:00:00,US0378331005,1,10,EUR,10,EUR,shared-identical,0,1,0,EUR,\n";
    let changed="Market buy,2026-10-15 12:00:00,US0378331005,2,11,EUR,22,EUR,shared-identical,0,1,0,EUR,\n";
    let api=f.api().await;assert_eq!(f.apply(&csv(&format!("{execution}{execution}")),&api).await.inserted_count,2);
    let api=f.api().await;let correction=f.apply(&csv(&format!("{execution}{changed}")),&api).await;
    assert_eq!((correction.inserted_count,correction.matched_count,correction.review_count),(0,1,1));
    assert_eq!(f.count("trade").await,2);
    // A corrected report is paused for review. Cancel that run before a fresh
    // report establishes all prior occurrences plus the additional execution.
    f.db.execute("UPDATE t212_sync_run SET status='cancelled',finished_at=clock_timestamp() WHERE user_id=$1 AND id=$2",
        &[&f.owner.as_str(),&api.sync_run_id]).await.unwrap();
    let api=f.api().await;let extension=f.apply(&csv(&format!("{execution}{execution}{changed}")),&api).await;
    assert_eq!((extension.inserted_count,extension.matched_count,extension.review_count),(1,2,0));
    assert_eq!(f.count("trade").await,3);
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_mixed_currency_execution_fees_match_normalized_statement_fees() {
    let mut f=IngestionFixture::new().await;
    let execution=csv("Market buy,2026-10-15 12:00:00,US0378331005,1,10,EUR,10,EUR,fee-components,0,1,0,EUR,\n");
    let components=with_column(&execution,"Execution fees",r#"[{"amount":"0.6","currency":"USD","name":"STAMP_DUTY"},{"amount":"0.2","currency":"EUR","name":"FINRA_FEE"}]"#);
    let api=f.api().await;assert_eq!(f.apply(&components,&api).await.inserted_count,1);
    let retained=f.db.query_one("SELECT fees,withholding_tax FROM trade WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap();
    assert_eq!(retained.get::<_,rust_decimal::Decimal>(0),dec!(0.7));assert_eq!(retained.get::<_,rust_decimal::Decimal>(1),dec!(0));
    let manual=f.manual();
    let scalar=f.apply(&csv("Market buy,2026-10-15 12:00:00,US0378331005,1,10,EUR,10,EUR,fee-components,0.7,1,0,EUR,\n"),&manual).await;
    assert_eq!((scalar.inserted_count,scalar.matched_count,scalar.review_count),(0,1,0));
    let changed=f.apply(&csv("Market buy,2026-10-15 12:00:00,US0378331005,1,10,EUR,10,EUR,fee-components,0.8,1,0,EUR,\n"),&manual).await;
    assert_eq!((changed.inserted_count,changed.review_count),(0,1));
    assert_eq!(f.count("trade").await,1);
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_legacy_history_interest_recovers_only_exact_page_digest() {
    let mut f=IngestionFixture::new().await;let api=f.api().await;
    let old_header="Action,Time,ISIN,No. of shares,Price / share,Currency (Price / share),Total,Currency (Total),ID,Currency conversion fee,Exchange rate,Withholding tax,Currency (Withholding tax)\n";
    let old=format!("{old_header}Interest on cash,2026-10-17T12:00:00Z,,0,0,,1.2,EUR,legacy-history,0,1,,\n");
    assert_eq!(f.apply(old.as_bytes(),&api).await.inserted_count,1);
    // Simulate rows written by the old importer (before it marked blank tax
    // as unreported), so this continues to exercise the recovery path.
    f.db.execute("UPDATE t212_import_row SET native_payload=native_payload-'withholding_tax_reported' WHERE user_id=$1",
        &[&f.owner.as_str()]).await.unwrap();
    f.db.execute("UPDATE t212_activity_event SET withholding_tax_reported=true WHERE user_id=$1",
        &[&f.owner.as_str()]).await.unwrap();
    let manual=f.manual();
    let authority=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,legacy-history,0,1,0.24,EUR,\n"),&manual).await;
    assert_eq!((authority.inserted_count,authority.matched_count,authority.review_count),(0,1,0));
    assert_eq!(f.db.query_one("SELECT withholding_tax FROM interest WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap().get::<_,rust_decimal::Decimal>(0),dec!(0.24));
    assert_eq!(f.count("interest").await,1);
    let api=f.api().await;assert_eq!(f.apply(old.as_bytes(),&api).await.matched_count,1);
    // Replaying the old bytes must not turn their blank withholding into a
    // reported-zero alias that could bypass protection on a different file.
    let zero=f.apply(&csv("Interest on cash,2026-10-17 12:00:00,,,,,1.20,EUR,legacy-history,0,1,0,EUR,\n"),&manual).await;
    assert_eq!((zero.inserted_count,zero.review_count),(0,1));
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_shared_order_replacing_a_fill_with_a_duplicate_requires_review() {
    let mut f = IngestionFixture::new().await;
    let a = "Market buy,2026-10-15 12:00:00,US0378331005,1,10,EUR,10,EUR,shared-order,0,1,0,EUR,\n";
    let b = "Market buy,2026-10-15 12:00:01,US0378331005,2,11,EUR,22,EUR,shared-order,0,1,0,EUR,\n";
    let run = f.api().await;
    assert_eq!(f.apply(&csv(&format!("{a}{b}")), &run).await.inserted_count, 2);
    let run = f.api().await;
    let changed = f.apply(&csv(&format!("{a}{a}")), &run).await;
    assert_eq!((changed.matched_count, changed.review_count, changed.inserted_count), (1,1,0));
    assert_eq!(f.count("trade").await, 2);
    let page = crate::services::trading::sync::reviews::list(&f.owner,&changed.batch_id,None,10).await.unwrap();
    assert_eq!(page.items[0].candidates.len(), 1); // A is already claimed.
    assert!(page.items[0].candidates[0].values_differ);
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_identical_reference_free_pages_are_distinct_and_replayable() {
    let mut f = IngestionFixture::new().await;
    let bytes = csv("Dividend (Ordinary),2026-10-15T12:00:00Z,US0378331005,3,2,EUR,6,EUR,,0,1,,,\n");
    for pass in 0..2 {
        let run = f.api().await;
        f.db.execute("UPDATE t212_sync_run SET phase='history_dividends' WHERE user_id=$1 AND id=$2",
            &[&f.owner.as_str(), &run.sync_run_id]).await.unwrap();
        let first = f.apply(&bytes,&run).await;
        assert_eq!(f.apply(&bytes,&run).await.batch_id, first.batch_id); // restart before saving cursor
        let mutated = csv("Dividend (Ordinary),2026-10-15T12:00:00Z,US0378331005,4,2,EUR,8,EUR,,0,1,,,\n");
        let prepared = prepare_trading212_csv(&f.owner,&mutated).await.unwrap();
        assert!(apply_trading212_batch(&f.owner,&mut f.db,prepared,&run).await.is_err());
        f.db.execute("UPDATE t212_sync_run SET report_id='/equity/history/dividends?limit=50&cursor=123' WHERE user_id=$1 AND id=$2",
            &[&f.owner.as_str(), &run.sync_run_id]).await.unwrap();
        let next = f.apply(&bytes,&run).await;
        assert_ne!(first.batch_id,next.batch_id);
        assert_eq!(f.apply(&bytes,&run).await.batch_id, next.batch_id);
        let totals = f.db.query_one("SELECT inserted_count,matched_count,review_count FROM t212_sync_run WHERE user_id=$1 AND id=$2",
            &[&f.owner.as_str(),&run.sync_run_id]).await.unwrap();
        assert_eq!((totals.get::<_,i32>(0),totals.get::<_,i32>(1),totals.get::<_,i32>(2)),
            if pass == 0 { (2,0,0) } else { (0,2,0) });
        assert_eq!(f.count("dividend").await,2);
        f.db.execute("UPDATE t212_sync_run SET status='succeeded' WHERE user_id=$1 AND id=$2",
            &[&f.owner.as_str(),&run.sync_run_id]).await.unwrap();
    }
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_legacy_partially_paged_run_requires_fresh_claims_after_upgrade() {
    let mut f = IngestionFixture::new_at(refinery::Target::Version(40)).await;
    let run = f.api().await;
    f.db.execute("UPDATE t212_sync_run SET phase='history_transactions',report_id='/equity/history/transactions?cursor=42',
        status='needs_review',review_count=1 WHERE user_id=$1 AND id=$2",&[&f.owner.as_str(),&run.sync_run_id]).await.unwrap();
    f.db.execute("INSERT INTO t212_import_batch(user_id,id,account_id,sync_run_id,source,status,content_hash,report_from,report_to,review_count)
        SELECT user_id,'older-page',account_id,id,'trading212_api','needs_review','old-digest',report_from,report_to,1
        FROM t212_sync_run WHERE user_id=$1 AND id=$2",&[&f.owner.as_str(),&run.sync_run_id]).await.unwrap();
    let row = prepare_trading212_csv(&f.owner,&report()).await.unwrap().rows.remove(0);
    f.db.execute("INSERT INTO t212_import_row(user_id,batch_id,row_number,kind,raw_action,raw_id,original_timestamp,
        fingerprint,occurrence,native_payload,normalized_payload,state)
        VALUES($1,'older-page',1,'trade',$2,$3,$4,$5,1,$6,$7,'review')",
        &[&f.owner.as_str(),&row.raw_action,&row.raw_id,&row.original_timestamp,&row.fingerprint,&row.native_payload,
            &json!({"version":1,"event":row.financial})]).await.unwrap();
    refinery::embed_migrations!("migrations");
    migrations::runner().set_target(refinery::Target::Version(41)).run_async(&mut f.db).await.unwrap();
    let failed = f.db.query_one("SELECT error_code,status,cursor=range_from FROM t212_sync_run WHERE user_id=$1 AND id=$2",
        &[&f.owner.as_str(),&run.sync_run_id]).await.unwrap();
    assert_eq!((failed.get::<_,&str>(0),failed.get::<_,&str>(1),failed.get::<_,bool>(2)), ("history_rescan_required","failed",true));
    let review = f.db.query_one("SELECT state,native_payload FROM t212_import_row WHERE user_id=$1 AND batch_id='older-page'",
        &[&f.owner.as_str()]).await.unwrap();
    assert_eq!(review.get::<_,&str>(0),"review");
    assert_eq!(review.get::<_,serde_json::Value>(1),row.native_payload);
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_assigned_report_reviews_corrected_unassigned_id() {
    let mut f = IngestionFixture::new().await;
    let unassigned = T212ImportContext { account_id: None, ..f.manual() };
    let old = csv("Interest on cash,2026-10-15T12:00:00Z,,,,,1,EUR,ref-A,0,1,,,\n");
    assert_eq!(f.apply(&old,&unassigned).await.inserted_count,1);
    let run = f.api().await;
    let new = csv("Interest on cash,2026-10-16T12:00:00Z,,,,,2,EUR,ref-A,0,1,,,\n");
    let correction = f.apply(&new,&run).await;
    assert_eq!((correction.review_count,correction.inserted_count), (1,0));
    assert_eq!(f.count("interest").await,1);
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_tax_enrichment_requires_an_unambiguous_occurrence() {
    let mut f = IngestionFixture::new().await;
    let dividend = |id: &str, tax: &str| format!("Dividend (Ordinary),2026-10-15T12:00:00Z,US0378331005,3,2,EUR,6,EUR,{id},0,1,{tax},EUR,\n");
    let run = f.api().await;
    let original = f.apply(&csv(&(dividend("reference-A","") + &dividend("reference-B",""))),&run).await;
    assert_eq!(original.inserted_count,2);
    let manual = f.manual();
    let ambiguous = f.apply(&csv(&dividend("","0.6")),&manual).await;
    assert_eq!((ambiguous.review_count,ambiguous.matched_count), (1,0));
    // Choose the *second* candidate in reconciliation order to ensure a
    // first-match implementation would enrich the wrong occurrence.
    let known = f.db.query_one("SELECT o.raw_id,o.event_id FROM t212_import_row o JOIN t212_activity_event e ON
        e.id=o.event_id AND e.user_id=o.user_id WHERE o.user_id=$1 AND o.batch_id=$2 ORDER BY e.dividend_id DESC LIMIT 1",
        &[&f.owner.as_str(),&original.batch_id]).await.unwrap();
    let reference: String = known.get(0);
    assert_eq!(f.apply(&csv(&dividend(&reference,"0.6")),&manual).await.matched_count,1);
    let no_reference = f.apply(&csv(&dividend("","0.6")),&manual).await;
    assert_eq!(no_reference.matched_count,1);
    let id: String = f.db.query_one("SELECT event_id FROM t212_import_row WHERE user_id=$1 AND batch_id=$2",
        &[&f.owner.as_str(),&no_reference.batch_id]).await.unwrap().get(0);
    assert_eq!(id, known.get::<_,String>(1));
    assert_eq!(f.db.query_one("SELECT count(*) FROM t212_activity_event WHERE user_id=$1 AND NOT withholding_tax_reported",
        &[&f.owner.as_str()]).await.unwrap().get::<_,i64>(0),1);
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_keep_recorded_preserves_unknown_tax_across_file_and_evidence_replays() {
    let mut f = IngestionFixture::new().await;
    let run = f.api().await;
    let old = "Interest on cash,2026-10-15T12:00:00Z,,,,,2,EUR,ref-A,0,1,,,\n";
    assert_eq!(f.apply(&csv(old),&run).await.inserted_count,1);
    let reported = old.replace("1,,,","1,0.2,EUR,");
    let incoming = csv(&reported);
    let unassigned = T212ImportContext { account_id: None, ..f.manual() };
    let staged = f.apply(&incoming,&unassigned).await;
    let page = crate::services::trading::sync::reviews::list(&f.owner,&staged.batch_id,None,10).await.unwrap();
    let row = &page.items[0];
    let candidate = &row.candidates[0];
    let keep = serde_json::from_value(json!({"action":"match_existing","batch_id":staged.batch_id,
        "account_id":f.account,"row_number":row.row_number,"version":row.version,"kind":row.kind,"ledger_id":candidate.ledger_id,
        "accept_recorded_values":true,"evidence_version":candidate.evidence_version})).unwrap();
    crate::services::trading::sync::reviews::resolve(&f.owner,vec![keep]).await.unwrap();
    let manual = f.manual();
    assert_eq!(f.apply(&incoming,&manual).await.matched_count,1);
    let overlap = csv(&(reported + "Deposit,2026-10-14T12:00:00Z,,,,,5,EUR,,0,1,,,\n"));
    assert_eq!(f.apply(&overlap,&manual).await.matched_count,1);
    assert_eq!(f.apply(&csv(&old.replace("1,,,","1,0.4,EUR,")),&manual).await.review_count,1);
    let tax = f.db.query_one("SELECT i.withholding_tax,e.withholding_tax_reported FROM interest i
        JOIN t212_activity_event e ON e.user_id=i.user_id AND e.interest_id=i.id WHERE i.user_id=$1",
        &[&f.owner.as_str()]).await.unwrap();
    assert_eq!(tax.get::<_,rust_decimal::Decimal>(0),dec!(0)); assert!(!tax.get::<_,bool>(1));
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_broker_settlement_rate_and_currency_are_evidence() {
    let mut f = IngestionFixture::new().await;
    let manual = f.manual();
    let trade = |rate: &str, currency: &str| csv(&format!("Market buy,2026-10-15T12:00:00Z,US0378331005,1,120,USD,96,{currency},order-FX,0,{rate},0,EUR,\n"));
    let run = f.api().await;
    assert_eq!(f.apply(&with_column(&trade("0.8","EUR"),"Exchange rate direction","multiply"),&run).await.inserted_count,1);
    assert_eq!(f.apply(&trade("1.25","EUR"),&manual).await.matched_count,1);
    assert_eq!(f.apply(&trade("1.50","EUR"),&manual).await.review_count,1);
    assert_eq!(f.apply(&trade("1.25","USD"),&manual).await.review_count,1);
    let unit_cost = f.db.query_one("SELECT eur_avg_price_per_unit FROM trade WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap();
    assert_eq!(unit_cost.get::<_,rust_decimal::Decimal>(0),dec!(96));
    f.cleanup().await;
}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_fx_fees_retain_denomination_and_legacy_source_legs_need_review() {
    let mut f = IngestionFixture::new().await;
    f.db.batch_execute("INSERT INTO fx_rate(hash,date,rate,currency_from,currency_to) VALUES('fixture-gbp','2026-01-01',0.8,'EUR','GBP')").await.unwrap();
    let manual = f.manual();
    let conversion = csv("Currency conversion,2026-10-19T12:00:00Z,,,,,9,EUR,fx-1,1,1,,,10 USD -> 9 EUR\n");
    let fee = |currency| with_column(&conversion,"Currency (Currency conversion fee)",currency);
    assert_eq!(f.apply(&fee("GBP"),&manual).await.inserted_count,1);
    assert_eq!(f.apply(&fee("EUR"),&manual).await.review_count,1);
    let recorded = f.db.query_one("SELECT fees FROM fx_conversion WHERE user_id=$1",&[&f.owner.as_str()]).await.unwrap();
    assert_eq!(recorded.get::<_,rust_decimal::Decimal>(0),dec!(-1.25));
    f.db.execute("INSERT INTO fx_conversion(user_id,id,date,broker,from_amount,to_amount,from_currency,to_currency,date_added,fees)
        VALUES($1,'legacy-incomplete','2026-10-18T12:00:00Z','Trading212',30,0,'USD','Unknown',now(),0)",
        &[&f.owner.as_str()]).await.unwrap();
    let completed = csv("Currency conversion,2026-10-18T12:00:00Z,,,,,27,EUR,,0,1,,,30 USD -> 27 EUR\n");
    let staged = f.apply(&completed,&manual).await;
    assert_eq!((staged.review_count,staged.inserted_count),(1,0));
    let page = crate::services::trading::sync::reviews::list(&f.owner,&staged.batch_id,None,10).await.unwrap();
    assert_eq!(page.items[0].candidates[0].ledger_id,"legacy-incomplete");
    assert!(page.items[0].candidates[0].values_differ);
    assert_eq!(f.count("fx_conversion").await,2);
    f.cleanup().await;
}
