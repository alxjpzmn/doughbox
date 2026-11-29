use super::*;
use crate::services::trading::rate_limits::*;
use axum::{routing::post,Router,Json,extract::State,http::StatusCode};
use std::sync::{Arc,atomic::{AtomicUsize,Ordering}};
use std::time::Duration;
use tokio::sync::Notify;
use crate::services::trading::tests::reconciliation::wait_for_blocked_session;

#[derive(Default)]
struct OrderStub {
    posts: AtomicUsize,
    ack_ready: Notify,
    release_ack: Notify,
    pending_read: Notify,
}

async fn order(State(stub): State<Arc<OrderStub>>) -> (StatusCode, [(&'static str,&'static str);1], Json<Value>) {
    match stub.posts.fetch_add(1,Ordering::SeqCst) {
        0 => (StatusCode::TOO_MANY_REQUESTS,[("retry-after","1")],Json(json!({"message":"wait"}))),
        1 => {
            stub.ack_ready.notify_one();
            stub.release_ack.notified().await;
            (StatusCode::OK,[("retry-after","0")],Json(json!({"id":9007199254740993_i64})))
        }
        2 => (StatusCode::TOO_MANY_REQUESTS,[("retry-after","3600")],Json(json!({"message":"wait"}))),
        _ => panic!("unexpected broker dispatch"),
    }
}

async fn send(broker: provider::BrokerClient) -> Result<String,provider::SubmitError> {
    broker.submit_limit(0,"FIXTURE_EQ","buy",rust_decimal::Decimal::ONE,rust_decimal::Decimal::ONE,"DAY").await
}

async fn dispatch_before_next_owner_lock(
    db: &mut tokio_postgres::Client, owner: &UserId, scope: &BrokerRateScope, stub: &OrderStub,
) {
    db.execute("INSERT INTO trading_rate_limit(environment,scope_kind,scope_id,bucket,interval_millis)
        VALUES('live','account','shared-account','pending_orders',6000)", &[]).await.unwrap();
    let tx=db.transaction().await.unwrap();
    let blocker=tx.query_one("SELECT pg_backend_pid() FROM trading_rate_limit WHERE bucket='pending_orders' FOR UPDATE", &[]).await.unwrap().get(0);
    let reader=provider::BrokerClient::new("live",credentials("alice-key"),context(owner,scope.clone())).unwrap();
    let read=tokio::spawn(async move { reader.pending_order_statuses().await });
    let admission=wait_for_blocked_session(&tx,blocker).await;

    // The sender has authorized and is waiting for the budget row. Queue a
    // second lock on its owner, to be granted as soon as admission commits.
    let owner=owner.clone();
    let (release,hold)=tokio::sync::oneshot::channel();
    let competing=tokio::spawn(async move {
        let mut db=crate::database::db_client().await.unwrap();
        let tx=db.transaction().await.unwrap();
        tx.query_one("SELECT 1 FROM auth_users WHERE id=$1 FOR UPDATE", &[&owner.as_str()]).await.unwrap();
        hold.await.unwrap();
        tx.commit().await.unwrap();
    });
    wait_for_blocked_session(&tx,admission).await;
    tx.commit().await.unwrap();
    // A second authorization between admission and dispatch would stall the
    // GET under that owner lock until after its reserved slot expired.
    tokio::time::timeout(Duration::from_secs(5),stub.pending_read.notified()).await.unwrap();
    release.send(()).unwrap();
    competing.await.unwrap();
    assert!(read.await.unwrap().unwrap().is_empty());
}

struct Env(Option<std::ffi::OsString>);
impl Drop for Env {fn drop(&mut self){provider::set_test_broker_url(None).unwrap();match self.0.take(){Some(old)=>std::env::set_var("POSTGRES_URL",old),None=>std::env::remove_var("POSTGRES_URL")}}}
fn credentials(key:&str)->provider::Credentials {provider::Credentials{api_key:key.into(),api_secret:"fixture-secret".into()}}
fn context(user:&UserId,scope:BrokerRateScope)->BrokerRequestContext {BrokerRequestContext{scope,mode:AdmissionMode::Try,access:BrokerAccess::Owner{user_id:user.clone(),generation:"generation".into()}}}

#[tokio::test]
#[ignore="Requires isolated PostgreSQL 17 TEST_POSTGRES_URL"]
async fn trading212_sync_shared_budget_and_dispatch_safety(){
    let url=std::env::var("TEST_POSTGRES_URL").expect("isolated TEST_POSTGRES_URL required");
    let (mut db,connection)=tokio_postgres::connect(&url,NoTls).await.unwrap();tokio::spawn(connection);
    let schema=format!("t212_budget_{}",uuid::Uuid::new_v4().simple());
    db.batch_execute(&format!("CREATE SCHEMA {schema};SET search_path TO {schema}")).await.unwrap();
    refinery::embed_migrations!("migrations");migrations::runner().run_async(&mut db).await.unwrap();
    // Simulate a database clock ahead of the app. Relative Retry-After must
    // use the database's clock, just like the comparison at the next claim.
    db.batch_execute(&format!("SET search_path TO {schema},pg_catalog;
        CREATE FUNCTION {schema}.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE
        AS $$ SELECT pg_catalog.clock_timestamp()+interval '2 hours' $$")).await.unwrap();
    let mut scoped=reqwest::Url::parse(&url).unwrap();scoped.query_pairs_mut().append_pair("options",&format!("-csearch_path={schema},pg_catalog"));
    let _env=Env(std::env::var_os("POSTGRES_URL"));std::env::set_var("POSTGRES_URL",scoped.to_string().replace('+',"%20"));
    let alice=UserId::new();let bob=UserId::new();
    for (owner,name) in [(&alice,"alice"),(&bob,"bob")] {
        db.execute("INSERT INTO auth_users(id,username,password_hash,totp_secret_encrypted,role,status) VALUES($1,$2,'fixture','fixture','member','active')",&[&owner.as_str(),&name]).await.unwrap();
        db.execute("INSERT INTO trading_connection(user_id,generation,environment,credentials,account) VALUES($1,'generation','live','fixture',$2)",&[&owner.as_str(),&json!({"id":"shared-account","currency":"EUR"})]).await.unwrap();
    }
    let account=json!({"id":"shared-account","currency":"EUR"});
    let scope=connection_scope("live",&account,&credentials("alice-key")).await.unwrap();
    let other_scope=connection_scope("live",&account,&credentials("bob-key")).await.unwrap();
    let a=BrokerBudget::new(context(&alice,scope.clone()));let b=BrokerBudget::new(context(&bob,other_scope));
    let (first,second)=tokio::join!(a.admit("export_create",true),b.admit("export_create",true));
    assert!(first.is_ok()^second.is_ok());
    let error=first.err().or_else(||second.err()).unwrap();assert!(error.downcast_ref::<BrokerRateLimited>().unwrap().retry_after_seconds>=30);
    assert!(b.admit("positions",true).await.is_ok());
    let independent=BrokerBudget::new(context(&alice,BrokerRateScope::account("live","different-account")));
    assert!(independent.admit("export_create",true).await.is_ok());
    let rotated=connection_scope("live",&account,&credentials("rotated-key")).await.unwrap();
    assert!(BrokerBudget::new(context(&alice,rotated)).admit("export_create",true).await.is_err());
    let provisional=BrokerRateScope::key("live",&key_hash(&credentials("unknown-key")));
    let provisional_budget=BrokerBudget::new(context(&alice,provisional.clone()));provisional_budget.admit("account_summary",true).await.unwrap();
    let promoted=promote_scope(&provisional,"shared-account",&key_hash(&credentials("unknown-key"))).await.unwrap();
    assert!(BrokerBudget::new(context(&alice,promoted)).admit("account_summary",true).await.is_err());
    let mut headers=reqwest::header::HeaderMap::new();headers.insert("retry-after","120".parse().unwrap());
    assert!(a.observe("positions",reqwest::StatusCode::TOO_MANY_REQUESTS,&headers).await.unwrap()>=119);
    a.observe("transaction_history",reqwest::StatusCode::TOO_MANY_REQUESTS,&headers).await.unwrap();
    assert!(b.admit("transaction_history",true).await.is_err());
    assert!(b.admit("order_history",true).await.is_ok());
    assert!(b.admit("dividend_history",true).await.is_ok());
    headers.insert("retry-after",u64::MAX.to_string().parse().unwrap());
    a.observe("pie_list",reqwest::StatusCode::TOO_MANY_REQUESTS,&headers).await.unwrap();
    let wait=BrokerBudget::new(BrokerRequestContext {mode:AdmissionMode::Wait,..context(&alice,scope.clone())});
    let error=tokio::time::timeout(Duration::from_secs(5),wait.admit("pie_list",true)).await.unwrap().unwrap_err();
    assert_eq!(error.downcast_ref::<BrokerRateLimited>().unwrap().retry_after_seconds,u64::MAX);
    assert!(db.query_one("SELECT blocked_until='infinity' FROM trading_rate_limit WHERE bucket='pie_list'",&[]).await.unwrap().get::<_,bool>(0));
    headers.insert("retry-after","1".parse().unwrap());
    assert!(a.observe("positions",reqwest::StatusCode::OK,&headers).await.unwrap()>=119);
    // Two admitted real POSTs only after the broker definitely refuses the first.
    let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let address=listener.local_addr().unwrap();
    let stub=Arc::new(OrderStub::default());
    let app=Router::new().route("/api/v0/equity/orders/limit",post(order))
        .route("/api/v0/equity/orders",axum::routing::get(|State(stub):State<Arc<OrderStub>>| async move {
            stub.pending_read.notify_one();
            Json(json!([]))
        })).with_state(stub.clone());
    let server=tokio::spawn(async move {axum::serve(listener,app).await.unwrap()});
    provider::set_test_broker_url(Some(format!("http://{address}/api/v0"))).unwrap();
    dispatch_before_next_owner_lock(&mut db,&alice,&scope,&stub).await;
    // Read-only export admission didn't acquire the trade execution lock.
    assert!(store::execution_lock(&alice,&db).await.unwrap());
    let pid: i32=db.query_one("SELECT pg_backend_pid()",&[]).await.unwrap().get(0);
    let broker=|id:&str,executor_pid| provider::BrokerClient::new("live",credentials("alice-key"),BrokerRequestContext{
        scope:scope.clone(),mode:AdmissionMode::Wait,access:BrokerAccess::Approved{
            user_id:alice.clone(),generation:"generation".into(),proposal_id:id.into(),executor_pid,
        },
    }).unwrap();
    let trades=json!([{"ticker":"FIXTURE_EQ","side":"buy","quantity":"1","limit_price":"1","time_validity":"DAY",
        "name":"Fixture","currency":"EUR","status":"pending","broker_order_id":null,"error":null}]);
    db.execute("INSERT INTO trading_proposals(id,user_id,generation,client_request_id,request,title,note,environment,status,trades)
        VALUES('execution',$1,'generation','first','{}','Fixture','','live','executing',$2)",&[&alice.as_str(),&trades]).await.unwrap();
    let task=tokio::spawn(send(broker("execution",pid)));
    tokio::time::timeout(Duration::from_secs(10),stub.ack_ready.notified()).await.unwrap();
    // Hold the response observation beyond reqwest's 20s total timeout. The
    // confirmation body must already have been consumed when SQL is blocked.
    let tx=db.transaction().await.unwrap();
    tx.query_one("SELECT 1 FROM trading_rate_limit WHERE bucket='limit_order' FOR UPDATE",&[]).await.unwrap();
    stub.release_ack.notify_one();
    wait_for_blocked_session(&tx,pid).await;
    tokio::time::pause();
    tokio::time::advance(Duration::from_secs(21)).await;
    tokio::time::resume();
    tx.commit().await.unwrap();
    assert_eq!(task.await.unwrap().unwrap(),"9007199254740993");
    assert_eq!(stub.posts.load(Ordering::SeqCst),2);

    // Lose the original session's lock. Even a still-executing row must
    // not dispatch on the strength of a different lock holder.
    db.batch_execute("SELECT pg_advisory_unlock_all()").await.unwrap();
    let replacement=crate::database::db_client().await.unwrap();
    assert!(store::execution_lock(&alice,&replacement).await.unwrap());
    let next_pid=replacement.query_one("SELECT pg_backend_pid()",&[]).await.unwrap().get::<_,i32>(0);
    let stale=send(broker("execution",pid)).await.unwrap_err();
    assert!(matches!(stale,provider::SubmitError::NotSent(_)) && stale.to_string().contains("lost its database lock"));
    db.execute("UPDATE trading_proposals SET status='completed' WHERE id='execution'",&[]).await.unwrap();
    db.execute("INSERT INTO trading_proposals(id,user_id,generation,client_request_id,request,title,note,environment,status,trades)
        VALUES('next',$1,'generation','second','{}','Fixture','','live','executing',$2)",&[&alice.as_str(),&trades]).await.unwrap();
    let stale=send(broker("execution",next_pid)).await.unwrap_err();
    assert!(matches!(stale,provider::SubmitError::NotSent(_)) && stale.to_string().contains("no longer current"));
    assert_eq!(stub.posts.load(Ordering::SeqCst),2);

    db.execute("UPDATE trading_rate_limit SET next_at='epoch',blocked_until='epoch' WHERE bucket='limit_order'",&[]).await.unwrap();
    let task=tokio::spawn(send(broker("next",next_pid)));
    tokio::time::timeout(Duration::from_secs(10),async {
        loop {
            if db.query_one("SELECT blocked_until>clock_timestamp()+interval '59 minutes' FROM trading_rate_limit WHERE bucket='limit_order'",
                &[]).await.unwrap().get::<_,bool>(0) { break; }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }).await.unwrap();
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    assert_eq!(stub.posts.load(Ordering::SeqCst),3);
    store::recover_on(&alice,&replacement).await.unwrap();
    let recovered:String=db.query_one("SELECT trades->0->>'status' FROM trading_proposals WHERE id='next'",&[]).await.unwrap().get(0);
    assert_eq!(recovered,"discarded","a crash waiting after a definite refusal never makes the order unknown");
    server.abort();let _=server.await;
    db.batch_execute(&format!("SET search_path TO public;DROP SCHEMA {schema} CASCADE")).await.unwrap();
}
