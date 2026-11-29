mod approval;
mod catalog;
mod ledger;
mod quotes;
pub mod mcp;
pub mod provider;
pub mod pies;
pub mod account;
mod store;
pub mod sync;
pub mod rate_limits;

use anyhow::{ensure, Context};
use chrono::{DateTime, Utc};
use rand_core::{OsRng, RngCore};
use rust_decimal::Decimal;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_postgres::{Row, Transaction};
use utoipa::ToSchema;

use crate::{
    database::{db_client, models::auth::{AuthSession, CurrentUser, UserId}},
    services::auth::AuthError,
};
use provider::{BrokerClient, Credentials, Instrument, SubmitError};
use rate_limits::{AdmissionMode, BrokerAccess, BrokerRequestContext};

async fn broker_client(
    environment: &str,
    credentials: Credentials,
    account: &Value,
    mode: AdmissionMode,
    access: BrokerAccess,
) -> anyhow::Result<BrokerClient> {
    let scope = rate_limits::connection_scope(environment, account, &credentials).await?;
    BrokerClient::new(environment, credentials, BrokerRequestContext { scope, mode, access })
}

#[derive(Clone, Debug, Deserialize, Serialize, JsonSchema, ToSchema, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct TradeInput {
    /// Exact Trading 212 ticker from search_instruments, not an exchange symbol or ISIN.
    pub ticker: String,
    pub side: String,
    /// Positive exact decimal string, never signed. Fractional shares are subject to
    /// Trading 212's instrument/position quantity precision; do not assume four decimals.
    /// Approved quantities are never automatically rounded.
    pub quantity: String,
    /// Positive decimal string in the instrument's native trading currency (including GBX where applicable).
    pub limit_price: String,
    #[serde(default = "day")]
    pub time_validity: String,
}
fn day() -> String {
    "DAY".into()
}

#[derive(Clone, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct SubmitInput {
    /// Stable key for this proposal. Reuse only for identical requests; retries never create duplicates.
    pub client_request_id: String,
    pub title: String,
    #[serde(default)]
    pub note: String,
    /// One trade or up to 50 trades reviewed together. Execution is sequential, not atomic.
    pub trades: Vec<TradeInput>,
}

#[derive(Clone, Deserialize, Serialize, ToSchema)]
pub struct TradeResult {
    #[serde(flatten)]
    pub trade: TradeInput,
    pub name: String,
    pub currency: String,
    pub status: String,
    pub broker_order_id: Option<String>,
    pub error: Option<String>,
}
#[derive(Serialize, ToSchema)]
pub struct Proposal {
    pub id: String,
    pub client_request_id: String,
    pub title: String,
    pub note: String,
    pub environment: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub broker_account: Option<account::BrokerAccountState>,
    #[serde(flatten)]
    pub content: ProposalContent,
}

#[derive(Serialize, ToSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProposalContent {
    Trades { trades: Vec<TradeResult> },
    Pie { pie: pies::PieResult },
}
impl Proposal {
    pub(crate) fn from_row(row: &Row) -> anyhow::Result<Self> {
        Ok(Self {
            id: row.get("id"),
            client_request_id: row.get("client_request_id"),
            title: row.get("title"),
            note: row.get("note"),
            environment: row.get("environment"),
            status: row.get("status"),
            created_at: row.get("created_at"),
            broker_account: row.get::<_, Option<Value>>("broker_account").map(serde_json::from_value).transpose()?,
            content: match row.get::<_, String>("kind").as_str() {
                "trades" => {
                    ensure!(row.get::<_, Option<Value>>("pie").is_none(), "Malformed trade proposal payload.");
                    ProposalContent::Trades { trades: serde_json::from_value(row.get("trades"))? }
                }
                "pie" => {
                    ensure!(row.get::<_, Value>("trades") == serde_json::json!([]), "Malformed Pie proposal trade payload.");
                    let value: Value = row.get::<_, Option<Value>>("pie").context("Missing Pie proposal payload.")?;
                    ensure!(value.is_object(), "Malformed Pie proposal payload.");
                    ProposalContent::Pie { pie: serde_json::from_value(value)? }
                }
                _ => anyhow::bail!("Unknown trading proposal kind."),
            },
        })
    }
}

pub struct SubmitOutcome {
    pub proposal: Proposal,
    pub created: bool,
}
#[derive(Serialize, ToSchema)]
pub struct TradingState {
    configured: bool,
    connection_generation: String,
    environment: Option<String>,
    account: Option<Value>,
    agent_token_set: bool,
    mcp_path: &'static str,
    setup_error: Option<String>,
    proposals: Vec<Proposal>,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ConnectInput {
    pub api_key: String,
    pub api_secret: String,
    pub environment: String,
}

pub fn check_setup() -> anyhow::Result<()> {
    // The application-wide authentication boundary is mandatory; broker encryption
    // remains separately configured and preserves the existing ciphertext format.
    provider::check_master_key()
}

pub async fn state(user_id: &UserId) -> anyhow::Result<TradingState> {
    store::recover_interrupted(user_id).await?;
    let mut client = db_client().await?;
    let row = client.query_one("SELECT * FROM trading_connection WHERE user_id=$1", &[&user_id.as_str()]).await?;
    let rows = client.query("SELECT * FROM trading_proposals WHERE user_id=$1 AND (status IN ('pending', 'executing') OR id IN (SELECT id FROM trading_proposals WHERE user_id=$1 AND status IN ('completed', 'discarded') ORDER BY created_at DESC LIMIT 50)) ORDER BY created_at DESC", &[&user_id.as_str()]).await?;
    let mut proposals = rows.iter().map(Proposal::from_row).collect::<anyhow::Result<Vec<_>>>()?;
    if let (Some(environment), Some(credentials)) = (row.get::<_, Option<String>>("environment"), row.get::<_, Option<String>>("credentials")) {
        if let Err(error) = reconcile_orders(user_id, &mut client, &environment, &credentials, &row.get::<_, String>("generation"), &row.get::<_, Option<Value>>("account").context("Saved broker account is missing; reconnect Trading 212.")?, &mut proposals).await {
            tracing::warn!(%error, "Trading 212 order status poll failed");
        }
    }
    Ok(TradingState {
        configured: row.get::<_, Option<String>>("credentials").is_some(),
        connection_generation: row.get("generation"),
        environment: row.get("environment"),
        account: row.get("account"),
        agent_token_set: row.get::<_, Option<String>>("agent_token_hash").is_some(),
        mcp_path: "/api/trading/mcp",
        setup_error: check_setup().err().map(|e| e.to_string()),
        proposals,
    })
}

fn tracked(status: &str) -> bool {
    matches!(status, "submitted" | "open" | "partial")
}

async fn reconcile_orders(user_id: &UserId, client: &mut tokio_postgres::Client, environment: &str, credentials: &str, generation: &str, account: &Value, proposals: &mut [Proposal]) -> anyhow::Result<()> {
    let watching = proposals.iter().any(|proposal| proposal.status != "executing" && matches!(&proposal.content, ProposalContent::Trades { trades } if trades.iter().any(|trade| tracked(&trade.status) && trade.broker_order_id.is_some())));
    if !watching {
        return Ok(());
    }
    let broker = broker_client(environment, provider::decrypt_credentials(credentials)?, account, AdmissionMode::Try, BrokerAccess::Owner { user_id: user_id.clone(), generation: generation.to_owned() }).await?;
    let pending = broker.pending_order_statuses().await?;
    let pending_ids: std::collections::HashSet<_> = pending.iter().map(|(id, _)| id.clone()).collect();
    let pending_status: std::collections::HashMap<_, _> = pending.into_iter().collect();
    let mut missing = false;
    for proposal in proposals.iter_mut() {
        if proposal.status == "executing" { continue; }
        let ProposalContent::Trades { trades } = &proposal.content else { continue };
        let mut updates = std::collections::HashMap::new();
        for trade in trades {
            let Some(id) = trade.broker_order_id.as_ref() else { continue };
            if !tracked(&trade.status) { continue; }
            if let Some(status) = pending_status.get(id) {
                if trade.status != *status { updates.insert(id.clone(), status.clone()); }
            } else {
                missing = true;
            }
        }
        if !updates.is_empty() { *proposal = reconcile_current_statuses(user_id, client, generation, &proposal.id, &updates).await?; }
    }
    if !missing {
        return Ok(());
    }
    let history: std::collections::HashMap<_, _> = broker.historical_order_statuses().await?.into_iter().collect();
    for proposal in proposals.iter_mut() {
        if proposal.status == "executing" { continue; }
        let ProposalContent::Trades { trades } = &proposal.content else { continue };
        let mut updates = std::collections::HashMap::new();
        for trade in trades {
            let Some(id) = trade.broker_order_id.as_ref() else { continue };
            if !tracked(&trade.status) || pending_ids.contains(id) { continue; }
            if let Some(status) = history.get(id) {
                if trade.status != *status { updates.insert(id.clone(), status.clone()); }
            }
        }
        if !updates.is_empty() { *proposal = reconcile_current_statuses(user_id, client, generation, &proposal.id, &updates).await?; }
    }
    Ok(())
}

async fn reconcile_current_statuses(
    user_id: &UserId,
    client: &mut tokio_postgres::Client,
    generation: &str,
    id: &str,
    updates: &std::collections::HashMap<String, String>,
) -> anyhow::Result<Proposal> {
    let tx = client.transaction().await?;
    let connection = store::browser_connection(user_id, &tx).await?;
    ensure!(connection.get::<_, &str>("generation") == generation, "Trading connection changed during order status reconciliation.");
    let proposal = store::reconcile_order_statuses(user_id, &tx, id, updates).await?;
    tx.commit().await?;
    Ok(proposal)
}

pub async fn connect(user_id: &UserId, input: ConnectInput) -> anyhow::Result<TradingState> {
    check_setup()?;
    ensure!(
        matches!(input.environment.as_str(), "demo" | "live"),
        "Choose demo or live."
    );
    ensure!(
        !input.api_key.trim().is_empty() && !input.api_secret.trim().is_empty(),
        "API key and secret are required."
    );
    ensure!(
        input.api_key.len() <= 4096 && input.api_secret.len() <= 4096,
        "Credentials are too long."
    );
    let credentials = Credentials {
        api_key: input.api_key,
        api_secret: input.api_secret,
    };
    let encrypted = provider::encrypt_credentials(&credentials)?;
    let expected_generation = {
        let mut client = db_client().await?;
        let tx = client.transaction().await?;
        crate::database::queries::trading212_import::lock_owner(user_id, &tx).await?;
        let row = tx.query_one("SELECT generation FROM trading_connection WHERE user_id=$1 FOR UPDATE", &[&user_id.as_str()]).await?;
        let generation: String = row.get("generation");
        tx.commit().await?;
        generation
    };
    let scope = rate_limits::setup_scope(&input.environment, &credentials).await?;
    let mut broker = BrokerClient::new(&input.environment, credentials, BrokerRequestContext {
        scope, mode: AdmissionMode::Try,
        access: BrokerAccess::ConnectionSetup { user_id: user_id.clone(), expected_generation: expected_generation.clone() },
    })?;
    let account = broker.account().await?;
    broker.identify_account(account.get("id").and_then(Value::as_str).filter(|id| !id.trim().is_empty()).context("Trading 212 returned no account identifier.")?).await?;
    let instruments = broker.instruments().await?;
    ensure!(
        !instruments.is_empty(),
        "Trading 212 returned no supported instruments."
    );
    store::replace_connection(user_id, Some((
        &input.environment,
        &encrypted,
        &account,
        &serde_json::to_value(instruments)?,
    )), Some(&expected_generation))
    .await?;
    state(user_id).await
}
pub async fn disconnect(user_id: &UserId) -> anyhow::Result<TradingState> {
    store::replace_connection(user_id, None, None).await?;
    state(user_id).await
}

pub async fn rotate_token(user_id: &UserId, actor: &CurrentUser, source: &AuthSession) -> anyhow::Result<String> {
    check_setup()?;
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let token = format!("doughbox_trading_{}", blake3::Hash::from(bytes).to_hex());
    let hash = token_hash(&token);
    let mut client = db_client().await.map_err(|_| AuthError::Unavailable)?;
    let tx = client.transaction().await.map_err(AuthError::from)?;
    store::rotate_token_on(user_id, &tx, actor, source, &hash, Utc::now()).await?;
    tx.commit().await.map_err(AuthError::from)?;
    Ok(token)
}
pub fn token_hash(token: &str) -> String {
    blake3::hash(token.as_bytes()).to_hex().to_string()
}
pub async fn authenticate(hash: &str) -> anyhow::Result<UserId> {
    check_setup()?;
    let client = db_client().await?;
    store::authenticate_on(&client, hash).await
}

fn positive_decimal(value: &str) -> anyhow::Result<Decimal> {
    // Strict plain decimals, no exponent/whitespace or silent rounding beyond Decimal precision.
    ensure!(
        value.len() <= 60
            && !value.is_empty()
            && value.bytes().all(|b| b.is_ascii_digit() || b == b'.'),
        "Use positive plain decimal strings."
    );
    let decimal = Decimal::from_str_exact(value).context("Decimal exceeds supported precision.")?;
    ensure!(
        decimal > Decimal::ZERO,
        "Quantity and limit price must be positive."
    );
    Ok(decimal)
}
fn validate_envelope(client_request_id: &str, title: &str, note: &str) -> anyhow::Result<()> {
    ensure!(!client_request_id.trim().is_empty() && client_request_id.len() <= 200, "client_request_id must contain 1–200 characters.");
    ensure!(!title.trim().is_empty() && title.len() <= 200, "Title must contain 1–200 characters.");
    ensure!(note.len() <= 4000, "Note is limited to 4000 characters.");
    Ok(())
}
fn validate(input: &SubmitInput) -> anyhow::Result<()> {
    validate_envelope(&input.client_request_id, &input.title, &input.note)?;
    ensure!(
        (1..=50).contains(&input.trades.len()),
        "Submit between 1 and 50 trades."
    );
    for trade in &input.trades {
        ensure!(
            matches!(trade.side.as_str(), "buy" | "sell"),
            "Side must be buy or sell."
        );
        ensure!(
            matches!(trade.time_validity.as_str(), "DAY" | "GOOD_TILL_CANCEL"),
            "time_validity must be DAY or GOOD_TILL_CANCEL."
        );
        positive_decimal(&trade.quantity)?;
        positive_decimal(&trade.limit_price)?;
    }
    Ok(())
}

pub async fn submit(user_id: &UserId, hash: &str, input: SubmitInput) -> anyhow::Result<SubmitOutcome> {
    check_setup()?;
    validate(&input)?;
    let catalog = catalog::load(user_id, hash).await?;
    let mut client = db_client().await?;
    let tx = client.transaction().await?;
    let request = serde_json::to_value(&input)?;
    let connection = store::agent_connection(user_id, &tx, hash).await?;
    let generation: String = connection.get("generation");
    ensure!(generation == catalog.generation, "Connection changed. Submit a new proposal.");
    if let Some(row) = tx.query_opt("SELECT * FROM trading_proposals WHERE user_id=$1 AND generation=$2 AND client_request_id=$3", &[&user_id.as_str(), &generation, &input.client_request_id]).await? {
        ensure!(row.get::<_, String>("kind") == "trades" && row.get::<_, Value>("request") == request, "Idempotency conflict: client_request_id already has different trades or text.");
        return Ok(SubmitOutcome { proposal: Proposal::from_row(&row)?, created: false });
    }
    tx.commit().await?;
    let broker_account = account::load(user_id, pies::PieAccess::Agent(hash), false).await?;
    account::validate_trades(&input.trades, &catalog.instruments, &broker_account)?;
    let tx = client.transaction().await?;
    let connection = store::agent_connection(user_id, &tx, hash).await?;
    ensure!(connection.get::<_, String>("generation") == generation, "Connection changed. Submit a new proposal.");
    if let Some(row) = tx.query_opt("SELECT * FROM trading_proposals WHERE user_id=$1 AND generation=$2 AND client_request_id=$3", &[&user_id.as_str(), &generation, &input.client_request_id]).await? {
        ensure!(row.get::<_, String>("kind") == "trades" && row.get::<_, Value>("request") == request, "Idempotency conflict: client_request_id already has different trades or text.");
        return Ok(SubmitOutcome { proposal: Proposal::from_row(&row)?, created: false });
    }
    let instruments = catalog.instruments;
    let mut trades = Vec::with_capacity(input.trades.len());
    for trade in &input.trades {
        let instrument = instruments.iter().find(|item| item.ticker == trade.ticker).with_context(|| format!("Unknown Trading 212 ticker: {}. Use search_instruments.", trade.ticker))?;
        trades.push(TradeResult { trade: trade.clone(), name: instrument.name.clone(), currency: instrument.currency.clone(), status: "pending".into(), broker_order_id: None, error: None });
    }
    let id = uuid::Uuid::new_v4().to_string();
    let environment: String = connection.get("environment");
    let account_value = serde_json::to_value(&broker_account)?;
    let row = tx.query_one("INSERT INTO trading_proposals (user_id,id,generation,client_request_id,request,title,note,environment,trades,broker_account) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *", &[&user_id.as_str(), &id, &generation, &input.client_request_id, &request, &input.title, &input.note, &environment, &serde_json::to_value(trades)?, &account_value]).await?;
    let proposal = Proposal::from_row(&row)?;
    tx.commit().await?;
    Ok(SubmitOutcome { proposal, created: true })
}

async fn submit_on(user_id: &UserId, tx: &Transaction<'_>, hash: &str, input: SubmitInput, catalog: catalog::Catalog) -> anyhow::Result<SubmitOutcome> {
    let connection = store::agent_connection(user_id, tx, hash).await?;
    let generation: String = connection.get("generation");
    ensure!(generation == catalog.generation, "Connection changed. Submit a new proposal.");
    let request = serde_json::to_value(&input)?;
    if let Some(row) = tx.query_opt("SELECT * FROM trading_proposals WHERE user_id=$1 AND generation=$2 AND client_request_id=$3", &[&user_id.as_str(), &generation, &input.client_request_id]).await? {
        ensure!(row.get::<_, String>("kind") == "trades" && row.get::<_, Value>("request") == request, "Idempotency conflict: client_request_id already has different trades or text.");
        return Ok(SubmitOutcome { proposal: Proposal::from_row(&row)?, created: false });
    }
    let mut trades = Vec::with_capacity(input.trades.len());
    for trade in &input.trades {
        let instrument = catalog.instruments.iter().find(|item| item.ticker == trade.ticker).with_context(|| format!("Unknown Trading 212 ticker: {}.", trade.ticker))?;
        trades.push(TradeResult { trade: trade.clone(), name: instrument.name.clone(), currency: instrument.currency.clone(), status: "pending".into(), broker_order_id: None, error: None });
    }
    let id = uuid::Uuid::new_v4().to_string();
    let environment: String = connection.get("environment");
    let row = tx.query_one("INSERT INTO trading_proposals (user_id,id,generation,client_request_id,request,title,note,environment,trades) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *", &[&user_id.as_str(), &id, &generation, &input.client_request_id, &request, &input.title, &input.note, &environment, &serde_json::to_value(trades)?]).await?;
    Ok(SubmitOutcome { proposal: Proposal::from_row(&row)?, created: true })
}
pub async fn search(user_id: &UserId, hash: &str, query: &str) -> anyhow::Result<Vec<Instrument>> {
    validate_search(query)?;
    Ok(match_instruments(catalog::load(user_id, hash).await?.instruments, query))
}

fn validate_search(query: &str) -> anyhow::Result<()> {
    ensure!((1..=100).contains(&query.trim().len()), "Search query must contain 1–100 characters.");
    Ok(())
}

fn match_instruments(instruments: Vec<Instrument>, query: &str) -> Vec<Instrument> {
    let query = query.to_lowercase();
    instruments
        .into_iter()
        .filter(|i| {
            i.ticker.to_lowercase().contains(&query)
                || i.name.to_lowercase().contains(&query)
                || i.isin.to_lowercase().contains(&query)
        })
        .take(50)
        .collect()
}

pub async fn browser_search(user_id: &UserId, query: &str) -> anyhow::Result<Vec<Instrument>> {
    validate_search(query)?;
    let mut client = db_client().await?;
    let tx = client.transaction().await?;
    let row = store::browser_connection(user_id, &tx).await?;
    let instruments: Vec<Instrument> = serde_json::from_value(row.get("instruments")).context("Saved instrument catalog is incomplete; reconnect Trading 212.")?;
    tx.commit().await?;
    Ok(match_instruments(instruments, query))
}
pub async fn get_proposal(user_id: &UserId, hash: &str, id: &str) -> anyhow::Result<Proposal> {
    let mut client = db_client().await?;
    let tx = client.transaction().await?;
    store::agent_proposal(user_id, &tx, hash, id).await
}

pub async fn browser_proposal(user_id: &UserId, id: &str) -> anyhow::Result<Proposal> {
    let client = db_client().await?;
    let row = client.query_opt("SELECT * FROM trading_proposals WHERE user_id=$1 AND id=$2", &[&user_id.as_str(), &id]).await?.ok_or(AuthError::NotFound)?;
    Proposal::from_row(&row)
}

pub async fn discard(user_id: &UserId, id: &str) -> anyhow::Result<Proposal> {
    store::discard(user_id, id).await
}
pub async fn approve(user_id: &UserId, id: String, approval: pies::PieApprovalInput) -> anyhow::Result<Proposal> {
    check_setup()?;
    // Browser disconnect does not cancel an approved cycle. Session loss does.
    let user_id = user_id.clone();
    tokio::spawn(async move { execute(&user_id, &id, approval).await }).await?
}
async fn execute(user_id: &UserId, id: &str, approval: pies::PieApprovalInput) -> anyhow::Result<Proposal> {
    let (mut client, session) = crate::database::db_connection().await?;
    tokio::pin!(session);
    let work = execute_locked(user_id, &mut client, id, approval);
    tokio::pin!(work);
    tokio::select! {
        biased;
        _ = &mut session => anyhow::bail!("Trading execution database session was lost; further work was cancelled. Check broker state before proposing another request."),
        result = &mut work => result,
    }
}
async fn execute_locked(user_id: &UserId, client: &mut tokio_postgres::Client, id: &str, approval: pies::PieApprovalInput) -> anyhow::Result<Proposal> {
    ensure!(
        store::execution_lock(user_id, &client).await?,
        "Another proposal is executing. Wait for it to finish."
    );
    store::recover_on(user_id, &client).await?;
    let tx = client.transaction().await?;
    crate::database::queries::trading212_import::lock_owner(user_id, &tx).await?;
    let connection = tx
        .query_one(
            "SELECT * FROM trading_connection WHERE user_id=$1 FOR UPDATE",
            &[&user_id.as_str()],
        )
        .await?;
    let generation: String = connection.get("generation");
    let row = tx
        .query_opt(
            "SELECT *, pg_backend_pid() AS executor_pid FROM trading_proposals WHERE user_id=$1 AND id=$2 FOR UPDATE",
            &[&user_id.as_str(), &id],
        )
        .await?
        .ok_or(AuthError::NotFound)?;
    let mut proposal = Proposal::from_row(&row)?;
    ensure!(
        proposal.status == "pending",
        "Only pending proposals can be approved; execution is never retried."
    );
    ensure!(
        row.get::<_, String>("generation") == generation,
        "Connection changed. Submit a new proposal."
    );
    match &mut proposal.content {
        ProposalContent::Pie { pie } if matches!(pie.mutation, pies::PreparedPieMutation::Delete { .. }) => {
            ensure!(approval.confirm_empty_pie, "Confirm that this Pie's investments and Pie cash were emptied in Trading 212 before approving permanent deletion.");
            pie.empty_confirmed_by_owner = true;
            tx.execute("UPDATE trading_proposals SET pie=jsonb_set(pie,'{empty_confirmed_by_owner}','true') WHERE user_id=$1 AND id=$2 AND kind='pie'", &[&user_id.as_str(), &id]).await?;
        }
        _ => ensure!(!approval.confirm_empty_pie, "Empty-Pie acknowledgement is only valid for deletion."),
    }
    let encrypted: Option<String> = connection.get("credentials");
    let credentials =
        provider::decrypt_credentials(&encrypted.context("Connect Trading 212 first.")?)?;
    let broker = broker_client(&proposal.environment, credentials, &connection.get::<_, Option<Value>>("account").context("Saved broker account is missing; reconnect Trading 212.")?, AdmissionMode::Wait, BrokerAccess::Approved {
        user_id: user_id.clone(), generation: generation.clone(), proposal_id: id.to_owned(), executor_pid: row.get("executor_pid"),
    }).await?;
    tx.execute(
        "UPDATE trading_proposals SET status='executing' WHERE user_id=$1 AND id=$2",
        &[&user_id.as_str(), &id],
    )
    .await?;
    tx.commit().await?;
    proposal.status = "executing".into();
    match &mut proposal.content {
        ProposalContent::Pie { pie } => pies::execute(user_id, client, &broker, id, pie).await?,
        ProposalContent::Trades { trades } => {
            let instruments: Vec<Instrument> = serde_json::from_value(connection.get("instruments")).context("Saved instrument catalog is incomplete; reconnect Trading 212.")?;
            let blocked = match account::load(user_id, pies::PieAccess::Browser, true).await {
                Ok(state) => account::validate_trades(&trades.iter().map(|trade| trade.trade.clone()).collect::<Vec<_>>(), &instruments, &state).err(),
                Err(error) => Some(error),
            };
            if let Some(error) = blocked {
                for trade in trades.iter_mut() {
                    trade.status = "failed".into();
                    trade.error = Some(format!("Trading 212 account state could not be verified before dispatch: {error} Nothing was sent."));
                }
                store::save_trades(user_id, client, id, trades).await?;
            } else {
                for index in 0..trades.len() {
        let trade = &trades[index].trade;
        let outcome = broker
            .submit_limit(
                i32::try_from(index)?,
                &trade.ticker,
                &trade.side,
                positive_decimal(&trade.quantity)?,
                positive_decimal(&trade.limit_price)?,
                &trade.time_validity,
            )
            .await;
        let stop = match outcome {
            Ok(broker_id) => {
                trades[index].status = "submitted".into();
                trades[index].broker_order_id = Some(broker_id);
                false
            }
            Err(error) => {
                let (status, message) = match error {
                    SubmitError::Rejected(message) => ("failed", message),
                    SubmitError::NotSent(error) => ("failed", error.to_string()),
                    SubmitError::Unknown(message) => ("unknown", message),
                };
                trades[index].status = status.into();
                trades[index].error = Some(message);
                true
            }
        };
        if stop {
            for remaining in &mut trades[index + 1..] {
                remaining.status = "discarded".into();
                remaining.error =
                    Some("Not sent: an earlier trade failed or has an uncertain outcome.".into());
            }
        }
        store::save_trades(user_id, &client, id, trades).await?;
        if stop {
            break;
        }
                }
            }
        }
    }
    client
        .execute(
            "UPDATE trading_proposals SET status='completed' WHERE user_id=$1 AND id=$2",
            &[&user_id.as_str(), &id],
        )
        .await?;
    proposal.status = "completed".into();
    Ok(proposal)
}

#[cfg(test)]
mod tests {
    use super::*;
    mod reconciliation;
    mod pies;
    mod sync;
    #[test]
    fn approved_amounts_cannot_round_or_change_sign() {
        for invalid in [
            "0",
            "-1",
            "1e2",
            " 1",
            "1.00000000000000000000000000001",
            "1..2",
            "NaN",
        ] {
            assert!(positive_decimal(invalid).is_err(), "accepted {invalid}");
        }
        assert_eq!(
            positive_decimal("0.00000001").unwrap(),
            Decimal::from_str_exact("0.00000001").unwrap()
        );
    }
}
