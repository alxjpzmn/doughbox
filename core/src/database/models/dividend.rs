use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use tabled::Tabled;
use typeshare::typeshare;
use utoipa::ToSchema;

#[derive(Debug, Clone, Tabled, Serialize, Deserialize, ToSchema)]
pub struct Dividend {
    pub isin: String,
    pub date: DateTime<Utc>,
    pub amount: Decimal,
    pub broker: String,
    pub currency: String,
    pub amount_eur: Decimal,
    pub withholding_tax: Decimal,
    pub withholding_tax_currency: String,
}

/// Read model: an absent withholding amount is not a broker-reported zero.
#[typeshare]
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename = "Dividend")]
#[schema(as = Dividend)]
pub struct DividendRecord {
    pub isin: String,
    pub date: DateTime<Utc>,
    pub amount: Decimal,
    pub broker: String,
    pub currency: String,
    pub amount_eur: Decimal,
    #[typeshare(typescript(type = "string | null"))]
    pub withholding_tax: Option<Decimal>,
    #[typeshare(typescript(type = "string | null"))]
    pub withholding_tax_currency: Option<String>,
}
