use tokio_postgres::GenericClient;

use crate::{
    database::{
        db_client,
        models::{
            asset::{InterestOrigin, TaxTreatment},
            interest::{InterestPayment, InterestRecord},
        },
        queries::QueryFilter,
    },
    services::shared::util::hash_string,
};

/// Linked income is already included by its custom holding's cash/debt calculation.
pub(crate) async fn unlinked_interest_total(user_id: &crate::database::models::auth::UserId, 
    client: &tokio_postgres::Client,
    as_of: chrono::DateTime<chrono::Utc>,
) -> anyhow::Result<rust_decimal::Decimal> {
    let row = client.query_one(
        "SELECT COALESCE(SUM(amount_eur), 0) FROM interest WHERE user_id = $1 AND asset_id IS NULL AND date <= $2",
        &[&user_id.as_str(), &as_of],
    ).await?;
    Ok(row.get(0))
}

/// Add interest payment to database, returns true if inserted, false if duplicate
pub async fn add_interest_to_db(user_id: &crate::database::models::auth::UserId, 
    interest_payment: InterestPayment,
    transaction_id: Option<&str>,
) -> anyhow::Result<bool> {
    let client = db_client().await?;

    // Generate hash - include transaction_id if available
    let hash = if let Some(tx_id) = transaction_id {
        hash_string(
            format!(
                "{}{}{}{}{}",
                interest_payment.date,
                interest_payment.amount,
                interest_payment.broker,
                interest_payment.principal,
                tx_id
            )
            .as_str(),
        )
    } else {
        hash_string(
            format!(
                "{}{}{}{}",
                interest_payment.date,
                interest_payment.amount,
                interest_payment.broker,
                interest_payment.principal
            )
            .as_str(),
        )
    };

    insert_with_id(user_id, &client, &hash, &interest_payment).await
}

pub async fn insert_with_id(
    user_id: &crate::database::models::auth::UserId,
    db: &(impl GenericClient + Sync),
    id: &str,
    interest_payment: &InterestPayment,
) -> anyhow::Result<bool> {
    let inserted = db.execute(
        "INSERT INTO interest (user_id, id, date, amount, broker, principal, currency, amount_eur, withholding_tax, withholding_tax_currency) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT(user_id,id) DO NOTHING",
        &[&user_id.as_str(), &id, &interest_payment.date, &interest_payment.amount, &interest_payment.broker, &interest_payment.principal, &interest_payment.currency, &interest_payment.amount_eur, &interest_payment.withholding_tax, &interest_payment.withholding_tax_currency],
    ).await?;
    Ok(inserted == 1)
}

/// Shared by the income list and asset detail: a missing broker value has no currency
/// or amount. Rows without Trading 212 provenance retain their stored values.
pub(super) const SELECT_INTEREST: &str =
    "SELECT i.id, i.asset_id, i.date, i.amount, i.broker, i.principal, i.currency, i.amount_eur, \
     CASE WHEN provenance.withholding_tax_reported IS NOT FALSE THEN i.withholding_tax END AS withholding_tax, \
     CASE WHEN provenance.withholding_tax_reported IS NOT FALSE THEN i.withholding_tax_currency END AS withholding_tax_currency, \
     i.tax_treatment, i.origin FROM interest i LEFT JOIN t212_activity_event provenance \
       ON provenance.user_id = i.user_id AND provenance.interest_id = i.id \
     WHERE i.user_id = $1";

pub async fn get_interest(user_id: &crate::database::models::auth::UserId, filter: QueryFilter) -> anyhow::Result<Vec<InterestRecord>> {
    let client = db_client().await?;

    let mut statement = String::from(SELECT_INTEREST);
    let owner = user_id.as_str();
    let mut params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = vec![&owner];
    super::append_common_filters(&mut statement, &mut params, &filter);
    statement.push_str(" ORDER BY date DESC");

    let rows = client.query(&statement, &params).await?;
    Ok(rows
        .iter()
        .map(|row| InterestRecord {
            id: row.get("id"),
            asset_id: row.get("asset_id"),
            date: row.get("date"),
            amount: row.get("amount"),
            broker: row.get("broker"),
            principal: row.get("principal"),
            currency: row.get("currency"),
            amount_eur: row.get("amount_eur"),
            withholding_tax: row.get("withholding_tax"),
            withholding_tax_currency: row.get("withholding_tax_currency"),
            tax_treatment: match row.get::<_, &str>("tax_treatment") {
                "Included" => TaxTreatment::Included,
                _ => TaxTreatment::Excluded,
            },
            origin: match row.get::<_, &str>("origin") {
                "Manual" => InterestOrigin::Manual,
                _ => InterestOrigin::Imported,
            },
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{TimeZone, Utc};
    use rust_decimal_macros::dec;

    #[tokio::test]
    #[ignore = "Requires an isolated TEST_POSTGRES_URL"]
    async fn income_database_counts_only_unlinked_credited_interest_once() {
        let url = std::env::var("TEST_POSTGRES_URL").expect("Set an isolated TEST_POSTGRES_URL");
        let (mut client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls).await.unwrap();
        tokio::spawn(async move { connection.await.unwrap(); });
        let schema = format!("income_test_{}_{}", std::process::id(), Utc::now().timestamp_nanos_opt().unwrap());
        client.batch_execute(&format!("CREATE SCHEMA {schema}; SET search_path TO {schema}")).await.unwrap();
        refinery::embed_migrations!("migrations");
        migrations::runner().run_async(&mut client).await.unwrap();
        let owner = crate::database::models::auth::UserId::from_database(client.query_one("SELECT legacy_owner_user_id FROM auth_instance", &[]).await.unwrap().get(0));
        let user_id = &owner;
        client.batch_execute(
            "INSERT INTO asset(user_id, id,name,asset_class,currency,unit_label,current_interest_rate_percent)
             VALUES ((SELECT legacy_owner_user_id FROM auth_instance), 'cash','Cash','CashAccount','EUR','EUR',2);
             INSERT INTO interest(user_id, id,asset_id,date,amount,amount_eur,currency,principal,origin,tax_treatment)
             VALUES ((SELECT legacy_owner_user_id FROM auth_instance), 'unlinked',NULL,'2025-01-01',10,10,'EUR','Cash','Imported','Included'),
                    ((SELECT legacy_owner_user_id FROM auth_instance), 'manual',NULL,'2025-01-01',3,3,'EUR','Cash','Manual','Excluded'),
                    ((SELECT legacy_owner_user_id FROM auth_instance), 'correction',NULL,'2025-01-01',-2,-2,'EUR','Cash','Imported','Included'),
                    ((SELECT legacy_owner_user_id FROM auth_instance), 'linked','cash','2025-01-01',20,20,'EUR','Cash','Imported','Included'),
                    ((SELECT legacy_owner_user_id FROM auth_instance), 'future',NULL,'2025-02-01',50,50,'EUR','Cash','Imported','Included')"
        ).await.unwrap();
        let cutoff = Utc.with_ymd_and_hms(2025, 1, 2, 0, 0, 0).unwrap();
        assert_eq!(unlinked_interest_total(user_id, &client, cutoff).await.unwrap(), dec!(11));
        client.execute("UPDATE interest SET asset_id = NULL WHERE user_id = $1 AND id = 'linked'", &[&user_id.as_str()]).await.unwrap();
        assert_eq!(unlinked_interest_total(user_id, &client, cutoff).await.unwrap(), dec!(31));
        client.batch_execute(&format!("SET search_path TO public; DROP SCHEMA {schema} CASCADE")).await.unwrap();
    }
}
