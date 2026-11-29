use std::collections::{HashMap, HashSet};

use anyhow::Context;
use chrono::{DateTime, Utc};
use log;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use tokio::try_join;
use tokio_postgres::{Client, Row};
use typeshare::typeshare;
use utoipa::ToSchema;

use crate::{
    database::{
        db_client,
        models::{auth::UserId, listing_change::ListingChange},
        queries::{
            composite::get_used_isins,
            fx_rate::get_exchange_rate, instrument::batch_get_instrument_names,
            listing_change::get_listing_changes, stock_split::get_stock_splits,
        },
    },
    services::instruments::{
        identifiers::get_changed_identifier,
        stock_splits::{get_split_adjusted_price_per_unit, get_split_adjusted_units},
    },
};

mod page;
pub(crate) use page::{get_events_page, EventPageFilter};

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub enum TradeDirection {
    Buy,
    Sell,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema)]
pub enum EventType {
    CashInterest,
    ShareInterest,
    PrivateDebtInterest,
    Dividend,
    Trade,
    FxConversion,
    DividendAequivalent,
    Deposit,
    Withdrawal,
    PrincipalAdvance,
    PrincipalRepayment,
    OpeningBalance,
    BalanceReconciliation,
    Valuation,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioEvent {
    pub event_id: Option<String>,
    pub date: DateTime<Utc>,
    pub event_type: EventType,
    pub currency: String,
    pub units: Decimal,
    pub price_unit: Decimal,
    pub identifier: Option<String>,
    pub name: Option<String>,
    pub unit_label: Option<String>,
    pub direction: Option<TradeDirection>,
    pub applied_fx_rate: Option<Decimal>,
    pub withholding_tax_percent: Option<Decimal>,
    pub total: Decimal,
    pub total_currency: String,
    pub broker: String,
    pub tax_supported: bool,
    /// Creation method recorded when the ledger row was first reconciled.
    /// Later observations cannot change it.
    pub import_source: Option<String>,
    pub imported_at: Option<DateTime<Utc>>,
}

fn import_provenance(row: &Row) -> anyhow::Result<(Option<String>, Option<DateTime<Utc>>)> {
    if row.columns().iter().any(|column| column.name() == "import_source") {
        Ok((row.try_get("import_source")?, row.try_get("imported_at")?))
    } else {
        Ok((None, None))
    }
}

fn withholding_reported(row: &Row) -> anyhow::Result<bool> {
    if row.columns().iter().any(|column| column.name() == "withholding_tax_reported") {
        Ok(row.try_get::<_, Option<bool>>("withholding_tax_reported")?.unwrap_or(true))
    } else {
        Ok(true)
    }
}

/// Build an owner's timeline; shared OeKB cache rows enter only for that
/// portfolio's canonical used ISINs, while retaining upstream report IDs.
pub async fn get_events(
    user_id: &UserId,
    start_date: DateTime<Utc>,
    end_date: DateTime<Utc>,
) -> anyhow::Result<Vec<PortfolioEvent>> {
    let client = db_client().await?;
    let listing_changes = get_listing_changes().await?;
    // The scoped discovery query applies the shared listing-change canonicalization.
    let used_isins: HashSet<_> = get_used_isins(user_id).await?.into_iter().collect();

    let (
        interest_rows,
        fund_report_rows,
        dividend_rows,
        trade_rows,
        fx_conversion_rows,
        asset_trade_rows,
        asset_transaction_rows,
        asset_snapshot_rows,
        asset_valuation_rows,
    ) = try_join!(
        query_interest(user_id, &client, &start_date, &end_date),
        query_fund_reports(&client, &used_isins, &listing_changes, &start_date, &end_date),
        query_dividends(user_id, &client, &start_date, &end_date),
        query_trades(user_id, &client, &start_date, &end_date),
        query_fx_conversions(user_id, &client, &start_date, &end_date),
        query_asset_trades(user_id, &client, &start_date, &end_date),
        query_asset_transactions(user_id, &client, &start_date, &end_date),
        query_asset_snapshots(user_id, &client, &start_date, &end_date),
        query_asset_valuations(user_id, &client, &start_date, &end_date)
    )?;

    let mut events = Vec::new();
    events.extend(process_interest_rows(interest_rows, None).await?);
    events.extend(process_fund_report_rows(fund_report_rows)?);
    events.extend(process_dividend_rows(user_id, dividend_rows, None).await?);
    events.extend(process_trade_rows(user_id, trade_rows, None).await?);
    events.extend(process_fx_conversion_rows(fx_conversion_rows)?);
    events.extend(process_asset_trade_rows(asset_trade_rows)?);
    events.extend(process_asset_transaction_rows(asset_transaction_rows)?);
    events.extend(process_asset_snapshot_rows(asset_snapshot_rows)?);
    events.extend(process_asset_valuation_rows(asset_valuation_rows)?);

    events.sort_by(|event_a, event_b| event_a.date.cmp(&event_b.date));

    Ok(events)
}

async fn query_interest(
    user_id: &UserId,
    client: &Client,
    start_date: &DateTime<Utc>,
    end_date: &DateTime<Utc>,
) -> anyhow::Result<Vec<Row>> {
    Ok(client
        .query(
            "SELECT i.date, i.amount, i.currency, i.principal, i.withholding_tax, \
             i.withholding_tax_currency, i.amount_eur, i.broker, i.asset_id, \
             i.tax_treatment, a.name, a.unit_label, i.id, \
             provenance.created_via AS import_source, provenance.imported_at, provenance.withholding_tax_reported \
             FROM interest i LEFT JOIN asset a ON a.user_id = i.user_id AND a.id = i.asset_id \
             LEFT JOIN t212_activity_event provenance ON provenance.user_id = i.user_id AND provenance.interest_id = i.id \
             WHERE i.user_id = $1 AND i.date >= $2 AND i.date < $3",
            &[&user_id.as_str(), start_date, end_date],
        )
        .await?)
}

async fn query_asset_trades(
    user_id: &UserId,
    client: &Client,
    start_date: &DateTime<Utc>,
    end_date: &DateTime<Utc>,
) -> anyhow::Result<Vec<Row>> {
    Ok(client
        .query(
            "SELECT t.id AS event_id, t.date, t.units, t.price_per_unit, t.eur_price_per_unit, t.currency, \
              t.direction, t.broker, a.id AS asset_id, a.name, a.unit_label FROM asset_trade t \
             JOIN asset a ON a.user_id = t.user_id AND a.id = t.asset_id WHERE t.user_id = $1 AND t.date >= $2 AND t.date < $3",
            &[&user_id.as_str(), start_date, end_date],
        )
        .await?)
}

async fn query_asset_transactions(
    user_id: &UserId,
    client: &Client,
    start_date: &DateTime<Utc>,
    end_date: &DateTime<Utc>,
) -> anyhow::Result<Vec<Row>> {
    Ok(client
        .query(
            "SELECT t.id AS event_id, t.date, t.kind, t.amount, t.amount_eur, t.currency, \
              a.id AS asset_id, a.name, a.unit_label \
             FROM asset_transaction t JOIN asset a ON a.user_id = t.user_id AND a.id = t.asset_id \
             WHERE t.user_id = $1 AND t.date >= $2 AND t.date < $3",
            &[&user_id.as_str(), start_date, end_date],
        )
        .await?)
}

async fn query_asset_snapshots(
    user_id: &UserId,
    client: &Client,
    start_date: &DateTime<Utc>,
    end_date: &DateTime<Utc>,
) -> anyhow::Result<Vec<Row>> {
    Ok(client
        .query(
            "SELECT s.id AS event_id, s.date, s.kind, s.balance, s.balance_eur, a.currency, \
              a.id AS asset_id, a.name, a.unit_label \
             FROM asset_balance_snapshot s JOIN asset a ON a.user_id = s.user_id AND a.id = s.asset_id \
             WHERE s.user_id = $1 AND s.date >= $2 AND s.date < $3",
            &[&user_id.as_str(), start_date, end_date],
        )
        .await?)
}

async fn query_asset_valuations(
    user_id: &UserId,
    client: &Client,
    start_date: &DateTime<Utc>,
    end_date: &DateTime<Utc>,
) -> anyhow::Result<Vec<Row>> {
    Ok(client
        .query(
            "SELECT v.id AS event_id, v.date, v.price_per_unit, v.eur_price_per_unit, \
              v.currency, a.id AS asset_id, a.name, a.unit_label FROM asset_valuation v \
             JOIN asset a ON a.user_id = v.user_id AND a.id = v.asset_id WHERE v.source = 'Manual' \
             AND v.user_id = $1 AND v.date >= $2 AND v.date < $3",
            &[&user_id.as_str(), start_date, end_date],
        )
        .await?)
}

async fn query_fund_reports(
    client: &Client,
    used_isins: &HashSet<String>,
    listing_changes: &[ListingChange],
    start_date: &DateTime<Utc>,
    end_date: &DateTime<Utc>,
) -> anyhow::Result<Vec<Row>> {
    if used_isins.is_empty() {
        return Ok(Vec::new());
    }
    let rows = client.query(
        "SELECT date, id, currency, isin FROM fund_report_oekb WHERE date >= $1 AND date < $2",
        &[start_date, end_date],
    ).await?;
    let mut relevant = Vec::new();
    for row in rows {
        let isin: String = row.try_get("isin")?;
        if used_isins.contains(&get_changed_identifier(&isin, listing_changes.to_vec())) {
            relevant.push(row);
        }
    }
    Ok(relevant)
}

async fn query_dividends(
    user_id: &UserId,
    client: &Client,
    start_date: &DateTime<Utc>,
    end_date: &DateTime<Utc>,
) -> anyhow::Result<Vec<Row>> {
    Ok(client
        .query(
            "SELECT d.date, d.amount, d.currency, d.isin, d.withholding_tax, d.withholding_tax_currency, \
             d.amount_eur, d.broker, d.id, provenance.created_via AS import_source, provenance.imported_at, provenance.withholding_tax_reported \
             FROM dividend d LEFT JOIN t212_activity_event provenance \
               ON provenance.user_id = d.user_id AND provenance.dividend_id = d.id \
             WHERE d.user_id = $1 AND d.date >= $2 AND d.date < $3",
            &[&user_id.as_str(), start_date, end_date],
        )
        .await?)
}

async fn query_trades(
    user_id: &UserId,
    client: &Client,
    start_date: &DateTime<Utc>,
    end_date: &DateTime<Utc>,
) -> anyhow::Result<Vec<Row>> {
    Ok(client
        .query(
            "SELECT t.date, t.units, t.avg_price_per_unit, t.currency, t.isin, t.direction, t.withholding_tax, \
             t.withholding_tax_currency, t.eur_avg_price_per_unit, t.broker, t.hash, \
             provenance.created_via AS import_source, provenance.imported_at FROM trade t \
             LEFT JOIN t212_activity_event provenance ON provenance.user_id = t.user_id AND provenance.trade_hash = t.hash \
             WHERE t.user_id = $1 AND t.date >= $2 AND t.date < $3",
            &[&user_id.as_str(), start_date, end_date],
        )
        .await?)
}

async fn query_fx_conversions(
    user_id: &UserId,
    client: &Client,
    start_date: &DateTime<Utc>,
    end_date: &DateTime<Utc>,
) -> anyhow::Result<Vec<Row>> {
    Ok(client
        .query(
            "SELECT f.date, f.from_amount, f.to_amount, f.from_currency, f.to_currency, f.broker, f.id, \
             provenance.created_via AS import_source, provenance.imported_at FROM fx_conversion f \
             LEFT JOIN t212_activity_event provenance ON provenance.user_id = f.user_id AND provenance.fx_conversion_id = f.id \
             WHERE f.user_id = $1 AND f.date >= $2 AND f.date < $3",
            &[&user_id.as_str(), start_date, end_date],
        )
        .await?)
}

fn try_get_col<T: for<'a> tokio_postgres::types::FromSql<'a>>(
    row: &Row,
    idx: usize,
    name: &str,
    ctx: &str,
) -> anyhow::Result<T> {
    row.try_get(idx).with_context(|| {
        log::error!("Failed to read column {} ({}) — {}", idx, name, ctx);
        format!("Failed to read column {} ({}) — {}", idx, name, ctx)
    })
}

// The legacy timeline may import missing FX; paged ledger reads must only use
// observations already stored, while sharing the same financial calculations.
async fn event_exchange_rate(
    read_only_client: Option<&Client>,
    from: &str,
    to: &str,
    date: &chrono::NaiveDate,
) -> anyhow::Result<Decimal> {
    match read_only_client {
        Some(client) => Ok(crate::database::queries::fx_rate::quote_conversion(
            client, from, to, date,
        ).await?.rate),
        None => get_exchange_rate(from, to, date).await,
    }
}

/// Income native amounts are gross. Never infer FX from a potentially net/account-
/// currency `amount_eur` total or gross up by only the treaty-creditable tax.
async fn income_tax_values(
    gross: Decimal,
    withholding: Option<Decimal>,
    currency: &str,
    withholding_currency: &str,
    date: DateTime<Utc>,
    read_only_client: Option<&Client>,
) -> anyhow::Result<(Option<Decimal>, Option<Decimal>)> {
    let eur_per_native = if currency == "EUR" {
        dec!(1)
    } else {
        event_exchange_rate(read_only_client, currency, "EUR", &date.date_naive()).await?
    };
    anyhow::ensure!(eur_per_native > dec!(0), "Income FX rate must be positive");
    let native_per_eur = Some(dec!(1) / eur_per_native);
    let Some(withholding) = withholding else { return Ok((native_per_eur, None)); };
    let withholding_native = if withholding == dec!(0) || withholding_currency == currency {
        withholding.abs()
    } else {
        let eur_per_withholding = if withholding_currency == "EUR" {
            dec!(1)
        } else {
            event_exchange_rate(read_only_client, withholding_currency, "EUR", &date.date_naive()).await?
        };
        anyhow::ensure!(eur_per_withholding > dec!(0), "Withholding FX rate must be positive");
        withholding.abs() * eur_per_withholding / eur_per_native
    };
    anyhow::ensure!(gross != dec!(0) || withholding_native == dec!(0), "Withholding with zero gross income requires manual correction on {}", date);
    let percent = if gross != dec!(0) { withholding_native / gross.abs() } else { dec!(0) };
    Ok((native_per_eur, Some(percent)))
}

async fn process_interest_rows(
    rows: Vec<Row>,
    read_only_client: Option<&Client>,
) -> anyhow::Result<Vec<PortfolioEvent>> {
    let mut events = Vec::new();
    for (idx, row) in rows.iter().enumerate() {
        let date: DateTime<Utc> =
            try_get_col(row, 0, "date", &format!("interest row index {}", idx))?;
        let ctx = format!("interest row index {} date={}", idx, date);

        let amount: Decimal = try_get_col(row, 1, "amount", &ctx)?;
        let amount_eur: Decimal = try_get_col(row, 6, "amount_eur", &ctx)?;
        let withholding_tax: Option<Decimal> = try_get_col(row, 4, "withholding_tax", &ctx)?;
        let event_currency: String = try_get_col(row, 2, "currency", &ctx)?;
        let withholding_tax_currency: Option<String> =
            try_get_col(row, 5, "withholding_tax_currency", &ctx)?;
        let principal: Option<String> = try_get_col(row, 3, "principal", &ctx)?;
        let broker: Option<String> = try_get_col(row, 7, "broker", &ctx)?;
        let asset_id: Option<String> = try_get_col(row, 8, "asset_id", &ctx)?;
        let tax_treatment: String = try_get_col(row, 9, "tax_treatment", &ctx)?;
        let asset_name: Option<String> = try_get_col(row, 10, "name", &ctx)?;
        let unit_label: Option<String> = try_get_col(row, 11, "unit_label", &ctx)?;
        let tax_supported = tax_treatment == "Included";

        let (applied_fx_rate, withholding_tax_percent) = if tax_supported {
            let withholding = if withholding_reported(row)? { withholding_tax } else { None };
            income_tax_values(amount, withholding, &event_currency,
                withholding_tax_currency.as_deref().unwrap_or(&event_currency), date, read_only_client).await?
        } else {
            (None, None)
        };

        let (import_source, imported_at) = import_provenance(row)?;
        let event = PortfolioEvent {
            event_id: Some(try_get_col(row, 12, "id", &ctx)?),
            date,
            event_type: match principal.as_deref() {
                Some("Cash") => EventType::CashInterest,
                Some("PrivateDebt") => EventType::PrivateDebtInterest,
                _ => EventType::ShareInterest,
            },
            identifier: asset_id,
            name: asset_name,
            unit_label,
            units: amount,
            price_unit: dec!(1.00),
            currency: event_currency,
            direction: None,
            applied_fx_rate,
            withholding_tax_percent,
            total: amount_eur,
            total_currency: "EUR".to_string(),
            broker: broker.unwrap_or_else(|| "Manual".to_string()),
            tax_supported,
            import_source,
            imported_at,
        };
        events.push(event);
    }
    Ok(events)
}

fn process_fund_report_rows(rows: Vec<Row>) -> anyhow::Result<Vec<PortfolioEvent>> {
    let mut events = Vec::new();
    for (idx, row) in rows.iter().enumerate() {
        let date: DateTime<Utc> =
            try_get_col(row, 0, "date", &format!("fund_report row index {}", idx))?;
        let ctx = format!("fund_report row index {} date={}", idx, date);

        let id: i32 = try_get_col(row, 1, "id", &ctx)?;
        let currency: String = try_get_col(row, 2, "currency", &ctx)?;

        let event = PortfolioEvent {
            event_id: Some(format!("fund-report-{id}")),
            date,
            event_type: EventType::DividendAequivalent,
            identifier: Some(id.to_string()),
            name: None,
            unit_label: None,
            units: dec!(1.00),
            price_unit: dec!(1.00),
            currency: currency.clone(),
            direction: None,
            applied_fx_rate: None,
            withholding_tax_percent: None,
            total: dec!(1.00),
            total_currency: currency.clone(),
            broker: "OeKB Fund Report".to_string(),
            tax_supported: true,
            import_source: None,
            imported_at: None,
        };
        events.push(event);
    }
    Ok(events)
}

async fn process_dividend_rows(
    user_id: &UserId,
    rows: Vec<Row>,
    read_only_client: Option<&Client>,
) -> anyhow::Result<Vec<PortfolioEvent>> {
    let mut events = Vec::new();

    let listing_changes = get_listing_changes().await?;
    let isins: Vec<String> = rows
        .iter()
        .enumerate()
        .map(|(idx, row)| {
            let isin: String = try_get_col(row, 3, "isin", &format!("dividend row index {}", idx))?;
            Ok(get_changed_identifier(&isin, listing_changes.clone()))
        })
        .collect::<anyhow::Result<Vec<_>>>()?
        .into_iter()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let names = batch_get_instrument_names(user_id, &isins).await?;
    let name_map: HashMap<_, _> = isins.iter().zip(names.iter()).collect();

    for (idx, row) in rows.iter().enumerate() {
        let date: DateTime<Utc> =
            try_get_col(row, 0, "date", &format!("dividend row index {}", idx))?;
        let ctx = format!("dividend row index {} date={}", idx, date);

        let amount: Decimal = try_get_col(row, 1, "amount", &ctx)?;
        let amount_eur: Decimal = try_get_col(row, 6, "amount_eur", &ctx)?;
        let withholding_tax: Option<Decimal> = try_get_col(row, 4, "withholding_tax", &ctx)?;
        let event_currency: String = try_get_col(row, 2, "currency", &ctx)?;
        let withholding_tax_currency: Option<String> =
            try_get_col(row, 5, "withholding_tax_currency", &ctx)?;
        let isin: String = try_get_col(row, 3, "isin", &ctx)?;
        let broker: String = try_get_col(row, 7, "broker", &ctx)?;

        let withholding = if withholding_reported(row)? { withholding_tax } else { None };
        let (applied_fx_rate, withholding_tax_percent) =
            income_tax_values(amount, withholding, &event_currency,
                withholding_tax_currency.as_deref().unwrap_or(&event_currency), date, read_only_client).await?;

        let (import_source, imported_at) = import_provenance(row)?;
        let event = PortfolioEvent {
            event_id: Some(try_get_col(row, 8, "id", &ctx)?),
            date,
            event_type: EventType::Dividend,
            identifier: Some(get_changed_identifier(&isin, listing_changes.clone())),
            name: Some(name_map.get(&get_changed_identifier(&isin, listing_changes.clone())).unwrap_or(&&isin).to_string()),
            unit_label: None,
            units: amount,
            price_unit: dec!(1.00),
            currency: event_currency.clone(),
            direction: None,
            applied_fx_rate,
            withholding_tax_percent,
            total: amount_eur,
            total_currency: "EUR".to_string(),
            broker,
            tax_supported: true,
            import_source,
            imported_at,
        };
        events.push(event);
    }
    Ok(events)
}

async fn process_trade_rows(
    user_id: &UserId,
    rows: Vec<Row>,
    read_only_client: Option<&Client>,
) -> anyhow::Result<Vec<PortfolioEvent>> {
    let mut stock_split_information = get_stock_splits().await?;
    let listing_changes = get_listing_changes().await?;

    let isins: Vec<String> = rows
        .iter()
        .enumerate()
        .map(|(idx, row)| {
            let isin: String = try_get_col(row, 4, "isin", &format!("trade row index {}", idx))?;
            Ok(get_changed_identifier(&isin, listing_changes.clone()))
        })
        .collect::<anyhow::Result<Vec<_>>>()?
        .into_iter()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let names = batch_get_instrument_names(user_id, &isins).await?;
    let name_map: HashMap<_, _> = isins.iter().zip(names.iter()).collect();

    let mut events = Vec::new();
    for (idx, row) in rows.iter().enumerate() {
        let date: DateTime<Utc> = try_get_col(row, 0, "date", &format!("trade row index {}", idx))?;
        let ctx = format!("trade row index {} date={}", idx, date);

        let withholding_tax: Option<Decimal> = try_get_col(row, 6, "withholding_tax", &ctx)?;
        let event_currency: String = try_get_col(row, 3, "currency", &ctx)?;
        let withholding_tax_currency: Option<String> =
            try_get_col(row, 7, "withholding_tax_currency", &ctx)?;
        let units: Decimal = try_get_col(row, 1, "units", &ctx)?;
        let price_per_unit: Decimal = try_get_col(row, 2, "avg_price_per_unit", &ctx)?;
        let eur_price_per_unit: Decimal = try_get_col(row, 8, "eur_avg_price_per_unit", &ctx)?;
        let isin_raw: String = try_get_col(row, 4, "isin", &ctx)?;
        let direction: String = try_get_col(row, 5, "direction", &ctx)?;
        let broker: String = try_get_col(row, 9, "broker", &ctx)?;

        let withholding_tax = withholding_tax.unwrap_or(dec!(0.0));
        let withholding_tax_currency =
            withholding_tax_currency.unwrap_or_else(|| event_currency.clone());

        // Prices are gross and fee-exclusive. A zero-value disposal is not a one-unit-price sale.
        let trade_amount = units * price_per_unit;
        let trade_amount_eur = units * eur_price_per_unit;

        // Calculate withholding tax percent
        let withholding_tax_percent = if withholding_tax == dec!(0.0) {
            Some(dec!(0.0))
        } else if trade_amount == dec!(0.0) || trade_amount_eur == dec!(0.0) {
            log::warn!(
                "Skipping withholding tax percent for zero-amount trade on {} (ISIN: {}). Units: {}, Price: {}, EUR Price: {}",
                date, isin_raw, units, price_per_unit, eur_price_per_unit
            );
            None
        } else if withholding_tax_currency == event_currency {
            // Same currency - simple division
            Some(withholding_tax / trade_amount)
        } else if withholding_tax_currency == "EUR" {
            // Withholding tax already in EUR - use trade_amount_eur
            Some(withholding_tax / trade_amount_eur)
        } else if event_currency == "EUR" {
            // Event is in EUR but withholding tax is in different currency - convert tax to EUR
            let naive_date = date.date_naive();
            match event_exchange_rate(read_only_client, &withholding_tax_currency, "EUR", &naive_date).await {
                Ok(fx_rate) => {
                    let withholding_tax_eur = withholding_tax * fx_rate;
                    Some(withholding_tax_eur / trade_amount_eur)
                }
                Err(e) => {
                    return Err(anyhow::anyhow!(
                        "Cannot calculate withholding tax percent for trade on {} (ISIN: {}): \
                         cannot convert withholding tax from {} to EUR. \
                         Event currency: EUR, Withholding tax: {} {}, Trade amount EUR: {}. \
                         Please ensure FX rates are available. Error: {}",
                        date,
                        isin_raw,
                        withholding_tax_currency,
                        withholding_tax,
                        withholding_tax_currency,
                        trade_amount_eur,
                        e
                    ));
                }
            }
        } else {
            // Neither is EUR - convert withholding tax to EUR and calculate
            let naive_date = date.date_naive();
            match event_exchange_rate(read_only_client, &withholding_tax_currency, "EUR", &naive_date).await {
                Ok(fx_rate) => {
                    let withholding_tax_eur = withholding_tax * fx_rate;
                    Some(withholding_tax_eur / trade_amount_eur)
                }
                Err(e) => {
                    return Err(anyhow::anyhow!(
                        "Cannot calculate withholding tax percent for trade on {} (ISIN: {}): \
                         cannot convert withholding tax from {} to EUR. \
                         Event currency: {}, Withholding tax: {} {}, Trade amount EUR: {}. \
                         Please ensure FX rates are available. Error: {}",
                        date,
                        isin_raw,
                        withholding_tax_currency,
                        event_currency,
                        withholding_tax,
                        withholding_tax_currency,
                        trade_amount_eur,
                        e
                    ));
                }
            }
        };

        let split_adjusted_units =
            get_split_adjusted_units(&isin_raw, units, date, &mut stock_split_information);
        let split_adjusted_price_per_unit = get_split_adjusted_price_per_unit(
            &isin_raw,
            price_per_unit,
            date,
            &mut stock_split_information,
        );
        let isin = get_changed_identifier(&isin_raw, listing_changes.clone());

        let applied_fx_rate = if event_currency == "EUR" || price_per_unit == dec!(0) {
            Some(dec!(1))
        } else if eur_price_per_unit > dec!(0) {
            Some(price_per_unit / eur_price_per_unit)
        } else {
            None
        };

        let (import_source, imported_at) = import_provenance(row)?;
        let event = PortfolioEvent {
            event_id: Some(try_get_col(row, 10, "hash", &ctx)?),
            date,
            event_type: EventType::Trade,
            identifier: Some(isin.to_string()),
            name: Some(name_map.get(&isin).unwrap_or(&&isin).to_string()),
            unit_label: None,
            units: split_adjusted_units,
            price_unit: split_adjusted_price_per_unit,
            currency: event_currency.clone(),
            direction: Some(if direction == *"Buy" {
                TradeDirection::Buy
            } else {
                TradeDirection::Sell
            }),
            applied_fx_rate,
            withholding_tax_percent,
            total: split_adjusted_units * split_adjusted_price_per_unit,
            total_currency: event_currency.clone(),
            broker,
            tax_supported: true,
            import_source,
            imported_at,
        };
        events.push(event);
    }
    Ok(events)
}

fn process_fx_conversion_rows(rows: Vec<Row>) -> anyhow::Result<Vec<PortfolioEvent>> {
    let mut events = Vec::new();
    for (idx, row) in rows.iter().enumerate() {
        let date: DateTime<Utc> =
            try_get_col(row, 0, "date", &format!("fx_conversion row index {}", idx))?;
        let ctx = format!("fx_conversion row index {} date={}", idx, date);

        let from_amount: Decimal = try_get_col(row, 1, "from_amount", &ctx)?;
        let to_amount: Decimal = try_get_col(row, 2, "to_amount", &ctx)?;
        let from_currency: String = try_get_col(row, 3, "from_currency", &ctx)?;
        let to_currency: String = try_get_col(row, 4, "to_currency", &ctx)?;
        let broker: String = try_get_col(row, 5, "broker", &ctx)?;

        anyhow::ensure!(from_amount > dec!(0) && to_amount > dec!(0), "FX conversion amounts must be positive on {}", date);
        let (import_source, imported_at) = import_provenance(row)?;
        let event = PortfolioEvent {
            event_id: Some(try_get_col(row, 6, "id", &ctx)?),
            date,
            event_type: EventType::FxConversion,
            currency: from_currency.clone(),
            identifier: Some(format!("{}{}", from_currency, to_currency)),
            name: None,
            unit_label: None,
            direction: Some(if from_currency == *"EUR" {
                TradeDirection::Buy
            } else {
                TradeDirection::Sell
            }),
            applied_fx_rate: Some(to_amount / from_amount),
            units: from_amount,
            price_unit: to_amount / from_amount,
            withholding_tax_percent: None,
            total: from_amount * to_amount / from_amount,
            total_currency: to_currency.clone(),
            broker,
            tax_supported: true,
            import_source,
            imported_at,
        };
        events.push(event);
    }
    Ok(events)
}

fn process_asset_trade_rows(rows: Vec<Row>) -> anyhow::Result<Vec<PortfolioEvent>> {
    rows.iter()
        .map(|row| {
            let date: DateTime<Utc> = row.try_get("date")?;
            let units: Decimal = row.try_get("units")?;
            let price_per_unit: Decimal = row.try_get("price_per_unit")?;
            let eur_price_per_unit: Decimal = row.try_get("eur_price_per_unit")?;
            let direction: String = row.try_get("direction")?;
            Ok(PortfolioEvent {
                event_id: Some(row.try_get("event_id")?),
                date,
                event_type: EventType::Trade,
                currency: row.try_get("currency")?,
                units,
                price_unit: price_per_unit,
                identifier: Some(row.try_get("asset_id")?),
                name: Some(row.try_get("name")?),
                unit_label: Some(row.try_get("unit_label")?),
                direction: Some(if direction == "Buy" {
                    TradeDirection::Buy
                } else {
                    TradeDirection::Sell
                }),
                applied_fx_rate: if eur_price_per_unit == dec!(0) {
                    None
                } else {
                    Some(price_per_unit / eur_price_per_unit)
                },
                withholding_tax_percent: None,
                total: units * eur_price_per_unit,
                total_currency: "EUR".to_string(),
                broker: row.try_get("broker")?,
                tax_supported: false,
                import_source: None,
                imported_at: None,
            })
        })
        .collect()
}

fn process_asset_transaction_rows(rows: Vec<Row>) -> anyhow::Result<Vec<PortfolioEvent>> {
    rows.iter()
        .map(|row| {
            let kind: String = row.try_get("kind")?;
            let event_type = match kind.as_str() {
                "Deposit" => EventType::Deposit,
                "Withdrawal" => EventType::Withdrawal,
                "PrincipalAdvance" => EventType::PrincipalAdvance,
                "PrincipalRepayment" => EventType::PrincipalRepayment,
                _ => return Err(anyhow::anyhow!("Unknown custom asset transaction: {kind}")),
            };
            let amount: Decimal = row.try_get("amount")?;
            let amount_eur: Decimal = row.try_get("amount_eur")?;
            Ok(PortfolioEvent {
                event_id: Some(row.try_get("event_id")?),
                date: row.try_get("date")?,
                event_type,
                currency: row.try_get("currency")?,
                units: amount,
                price_unit: dec!(1),
                identifier: Some(row.try_get("asset_id")?),
                name: Some(row.try_get("name")?),
                unit_label: Some(row.try_get("unit_label")?),
                direction: None,
                applied_fx_rate: if amount_eur > dec!(0) {
                    Some(amount / amount_eur)
                } else {
                    None
                },
                withholding_tax_percent: None,
                total: amount_eur,
                total_currency: "EUR".to_string(),
                broker: "Manual".to_string(),
                tax_supported: false,
                import_source: None,
                imported_at: None,
            })
        })
        .collect()
}

fn process_asset_snapshot_rows(rows: Vec<Row>) -> anyhow::Result<Vec<PortfolioEvent>> {
    rows.iter()
        .map(|row| {
            let kind: String = row.try_get("kind")?;
            let balance: Decimal = row.try_get("balance")?;
            let balance_eur: Decimal = row.try_get("balance_eur")?;
            Ok(PortfolioEvent {
                event_id: Some(row.try_get("event_id")?),
                date: row.try_get("date")?,
                event_type: if kind == "Opening" {
                    EventType::OpeningBalance
                } else {
                    EventType::BalanceReconciliation
                },
                currency: row.try_get("currency")?,
                units: balance,
                price_unit: dec!(1),
                identifier: Some(row.try_get("asset_id")?),
                name: Some(row.try_get("name")?),
                unit_label: Some(row.try_get("unit_label")?),
                direction: None,
                applied_fx_rate: if balance_eur > dec!(0) {
                    Some(balance / balance_eur)
                } else {
                    None
                },
                withholding_tax_percent: None,
                total: balance_eur,
                total_currency: "EUR".to_string(),
                broker: "Manual".to_string(),
                tax_supported: false,
                import_source: None,
                imported_at: None,
            })
        })
        .collect()
}

fn process_asset_valuation_rows(rows: Vec<Row>) -> anyhow::Result<Vec<PortfolioEvent>> {
    rows.iter()
        .map(|row| {
            let price_per_unit: Decimal = row.try_get("price_per_unit")?;
            let eur_price_per_unit: Decimal = row.try_get("eur_price_per_unit")?;
            Ok(PortfolioEvent {
                event_id: Some(row.try_get("event_id")?),
                date: row.try_get("date")?,
                event_type: EventType::Valuation,
                currency: row.try_get("currency")?,
                units: dec!(1),
                price_unit: price_per_unit,
                identifier: Some(row.try_get("asset_id")?),
                name: Some(row.try_get("name")?),
                unit_label: Some(row.try_get("unit_label")?),
                direction: None,
                applied_fx_rate: if eur_price_per_unit > dec!(0) {
                    Some(price_per_unit / eur_price_per_unit)
                } else {
                    None
                },
                withholding_tax_percent: None,
                total: eur_price_per_unit,
                total_currency: "EUR".to_string(),
                broker: "Manual".to_string(),
                tax_supported: false,
                import_source: None,
                imported_at: None,
            })
        })
        .collect()
}

#[cfg(test)]
mod tax_event_tests {
    use super::*;
    use chrono::TimeZone;

    #[tokio::test]
    #[ignore = "Requires an isolated TEST_POSTGRES_URL; also run in CI"]
    async fn tenant_isolation_database_events_filter_private_rows_and_shared_fund_cache() {
        let url = std::env::var("TEST_POSTGRES_URL")
            .expect("Set TEST_POSTGRES_URL to an isolated PostgreSQL instance");
        let (mut client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
            .await.unwrap();
        let connection_task = tokio::spawn(async move { connection.await.unwrap() });
        let schema = format!("events_tenant_test_{}", uuid::Uuid::new_v4().simple());
        client.batch_execute(&format!(
            "CREATE SCHEMA {schema}; SET search_path TO {schema}"
        )).await.unwrap();
        refinery::embed_migrations!("migrations");
        migrations::runner().run_async(&mut client).await.unwrap();
        let owner_a = UserId::from_database(client.query_one(
            "SELECT legacy_owner_user_id FROM auth_instance", &[],
        ).await.unwrap().get(0));
        let owner_b = UserId::new();
        let empty_owner = UserId::new();
        for owner in [&owner_b, &empty_owner] {
            client.execute(
                "INSERT INTO auth_users (id, role, status) VALUES ($1, 'member', 'pending')",
                &[&owner.as_str()],
            ).await.unwrap();
        }
        let start = Utc.with_ymd_and_hms(2025, 1, 1, 0, 0, 0).unwrap();
        let end = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
        for (owner, isin, units) in [
            (&owner_a, "old-fund-a", dec!(1)),
            (&owner_b, "fund-b", dec!(2)),
        ] {
            client.execute(
                "INSERT INTO trade (user_id, hash, broker, date, units, avg_price_per_unit, \
                 eur_avg_price_per_unit, security_type, direction, currency, isin, date_added, fees) \
                 VALUES ($1, 'same-import-hash', 'Test', $2, $3, 10, 10, 'Fund', 'Buy', 'EUR', $4, $2, 0)",
                &[&owner.as_str(), &start, &units, &isin],
            ).await.unwrap();
        }
        client.batch_execute(
            "INSERT INTO fund_report_oekb (id, date, isin, currency) VALUES
             (101, '2025-06-01T00:00:00Z', 'old-fund-a', 'EUR'),
             (102, '2025-06-02T00:00:00Z', 'fund-a', 'EUR'),
             (103, '2025-06-03T00:00:00Z', 'fund-b', 'EUR'),
             (104, '2025-06-04T00:00:00Z', 'unrelated-cache', 'EUR'),
             (105, '2026-01-01T00:00:00Z', 'fund-a', 'EUR')",
        ).await.unwrap();
        let changes = vec![ListingChange {
            id: "fund-renaming".into(), ex_date: start,
            from_factor: dec!(1), to_factor: dec!(1),
            from_identifier: "old-fund-a".into(), to_identifier: "fund-a".into(),
        }];
        let mut canonical_sets = Vec::new();
        for (owner, expected_units) in [
            (&owner_a, Some(dec!(1))), (&owner_b, Some(dec!(2))), (&empty_owner, None),
        ] {
            let rows = query_trades(owner, &client, &start, &end).await.unwrap();
            assert_eq!(rows.first().map(|row| row.get::<_, Decimal>("units")), expected_units);
            assert_eq!(rows.len(), usize::from(expected_units.is_some()));
            canonical_sets.push(rows.iter().map(|row| {
                get_changed_identifier(row.get::<_, &str>("isin"), changes.clone())
            }).collect::<HashSet<_>>());
        }
        for (used_isins, expected_ids) in canonical_sets.iter().zip([
            vec!["fund-report-101", "fund-report-102"],
            vec!["fund-report-103"],
            Vec::new(),
        ]) {
            let rows = query_fund_reports(&client, used_isins, &changes, &start, &end)
                .await.unwrap();
            let events = process_fund_report_rows(rows).unwrap();
            let mut ids: Vec<_> = events.iter()
                .map(|event| event.event_id.as_deref().unwrap()).collect();
            ids.sort_unstable();
            assert_eq!(ids, expected_ids);
            for event in events {
                let id = event.identifier.unwrap().parse::<i32>().unwrap();
                assert_eq!(event.event_id.unwrap(), format!("fund-report-{id}"));
            }
        }
        // Portfolio admission never changes or deletes shared upstream storage.
        assert_eq!(client.query_one("SELECT count(*) FROM fund_report_oekb", &[])
            .await.unwrap().get::<_, i64>(0), 5);
        client.batch_execute(&format!("SET search_path TO public; DROP SCHEMA {schema} CASCADE"))
            .await.unwrap();
        drop(client);
        connection_task.await.unwrap();
    }

    #[tokio::test]
    async fn income_preserves_gross_and_actual_withholding_before_treaty_cap() {
        let date = Utc.with_ymd_and_hms(2024, 6, 1, 0, 0, 0).unwrap();
        let (rate, percent) = income_tax_values(dec!(100), Some(dec!(30)), "EUR", "EUR", date, None).await.unwrap();
        assert_eq!(rate, Some(dec!(1)));
        assert_eq!(percent, Some(dec!(0.30)));
    }

    #[tokio::test]
    async fn income_reversal_preserves_the_refunded_withholding_rate() {
        let date = Utc.with_ymd_and_hms(2024, 6, 1, 0, 0, 0).unwrap();
        let (rate, percent) = income_tax_values(dec!(-100), Some(dec!(-30)), "EUR", "EUR", date, None).await.unwrap();
        assert_eq!(rate, Some(dec!(1)));
        assert_eq!(percent, Some(dec!(0.30)));
    }

    #[tokio::test]
    async fn withholding_on_zero_income_is_an_error_not_silent_zero_tax() {
        let date = Utc.with_ymd_and_hms(2024, 6, 1, 0, 0, 0).unwrap();
        assert!(income_tax_values(dec!(0), Some(dec!(10)), "EUR", "EUR", date, None).await.is_err());
    }

    #[tokio::test]
    async fn income_conversion_retains_unknown_and_explicit_zero() {
        let date = Utc.with_ymd_and_hms(2024, 6, 1, 0, 0, 0).unwrap();
        for withheld in [None, Some(dec!(0))] {
            assert_eq!(income_tax_values(dec!(100), withheld, "EUR", "EUR", date, None).await.unwrap(),
                (Some(dec!(1)), withheld));
        }
    }
}
