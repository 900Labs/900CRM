//! A deal's editable local quote and its exact, currency-minor-unit totals.

use chrono::{Datelike, TimeDelta, Utc};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};

use crate::audit::ACTOR_DESKTOP_APP;
use crate::errors::CrmError;
use crate::result::CrmResult;
use crate::storage::sync;
use crate::utils::datetime::{parse_date_only, parse_iso8601};

use super::{record_audit_json, CrmCore};

pub(crate) const MIGRATION_SQL: &str = r#"
    CREATE TABLE IF NOT EXISTS deal_quotes (
        deal_id TEXT NOT NULL PRIMARY KEY REFERENCES deals(id) ON DELETE CASCADE,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        device_id TEXT NOT NULL
    );
"#;

pub const QUOTE_CONFLICT: &str = "quote_conflict";
const MAX_LINES: usize = 100;
const QUANTITY_SCALE: i128 = 1_000;
const TAX_SCALE: i128 = 10_000;
const MAX_QUANTITY_MILLIS: i64 = 1_000_000_000;
const MAX_UNIT_PRICE_MINOR: i64 = 100_000_000_000;
const MAX_TOTAL_MINOR: i128 = 100_000_000_000_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuoteLine {
    pub description: String,
    pub quantity_millis: i64,
    pub unit_price_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuoteDraft {
    pub title: String,
    pub seller: String,
    pub seller_details: String,
    pub customer: String,
    pub customer_details: String,
    pub issued_on: String,
    pub valid_until: Option<String>,
    pub currency: String,
    pub tax_basis_points: i64,
    pub terms: String,
    pub lines: Vec<QuoteLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteTotals {
    pub line_totals_minor: Vec<i64>,
    pub subtotal_minor: i64,
    pub tax_minor: i64,
    pub total_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DealQuote {
    pub deal_id: String,
    #[serde(flatten)]
    pub draft: QuoteDraft,
    pub totals: QuoteTotals,
    pub created_at: String,
    pub updated_at: String,
}

impl CrmCore {
    pub fn get_deal_quote(&self, deal_id: &str) -> CrmResult<Option<DealQuote>> {
        load_quote(&self.db.conn, deal_id)
    }

    pub fn save_deal_quote(
        &mut self,
        deal_id: &str,
        expected_updated_at: Option<&str>,
        draft: QuoteDraft,
    ) -> CrmResult<DealQuote> {
        let (draft, totals) = validate_draft(draft)?;
        let tx = self
            .db
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let before = load_quote(&tx, deal_id)?;
        if let Some(quote) = &before {
            // A retry after a lost response leaves the same quote and audit history.
            if quote.draft == draft {
                return Ok(quote.clone());
            }
        }
        if before.as_ref().map(|quote| quote.updated_at.as_str()) != expected_updated_at {
            return Err(invalid(QUOTE_CONFLICT));
        }

        let updated_at = next_revision_timestamp(before.as_ref())?;
        let created_at = before
            .as_ref()
            .map_or_else(|| updated_at.clone(), |quote| quote.created_at.clone());
        let data_json = serde_json::to_string(&draft)?;
        tx.execute(
            "INSERT INTO deal_quotes (deal_id, data_json, created_at, updated_at, device_id)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(deal_id) DO UPDATE SET data_json = excluded.data_json,
                 updated_at = excluded.updated_at, device_id = excluded.device_id",
            params![deal_id, data_json, created_at, updated_at, self.device_id],
        )?;
        let quote = DealQuote {
            deal_id: deal_id.to_owned(),
            draft,
            totals,
            created_at,
            updated_at,
        };
        let before_json = before
            .as_ref()
            .map(|before| serde_json::to_string(&before.draft))
            .transpose()?;
        let (action, field) = if before.is_some() {
            ("update", "__update__")
        } else {
            ("create", "__create__")
        };
        sync::record_change(
            &tx,
            "quote",
            deal_id,
            field,
            before_json.as_deref(),
            Some(&data_json),
            &self.device_id,
        )?;
        record_audit_json(
            &tx,
            ACTOR_DESKTOP_APP,
            action,
            Some("quote"),
            Some(deal_id),
            before.as_ref(),
            Some(&quote),
            &self.device_id,
        )?;
        tx.commit()?;
        Ok(quote)
    }
}

/// Validates and canonicalizes a whole quote snapshot for folder merge.
pub fn canonical_quote_data(data_json: &str) -> CrmResult<String> {
    let (draft, _) = validate_draft(serde_json::from_str(data_json)?)?;
    Ok(serde_json::to_string(&draft)?)
}

fn load_quote(conn: &Connection, deal_id: &str) -> CrmResult<Option<DealQuote>> {
    let stored = conn
        .query_row(
            "SELECT quote.data_json, quote.created_at, quote.updated_at
             FROM deals AS deal
             LEFT JOIN deal_quotes AS quote ON quote.deal_id = deal.id
             WHERE deal.id = ?1 AND deal.deleted_at IS NULL",
            [deal_id],
            |row| {
                let Some(data_json) = row.get::<_, Option<String>>(0)? else {
                    return Ok(None);
                };
                Ok(Some((
                    data_json,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                )))
            },
        )
        .optional()?
        .ok_or_else(|| CrmError::NotFound(format!("Deal '{deal_id}' not found")))?;

    stored
        .map(|(data_json, created_at, updated_at)| {
            let (draft, totals) = validate_draft(serde_json::from_str(&data_json)?)?;
            Ok(DealQuote {
                deal_id: deal_id.to_owned(),
                draft,
                totals,
                created_at,
                updated_at,
            })
        })
        .transpose()
}

fn next_revision_timestamp(before: Option<&DealQuote>) -> CrmResult<String> {
    let now = Utc::now();
    if let Some(quote) = before {
        let previous = parse_iso8601(&quote.updated_at)?;
        if previous >= now {
            return previous
                .checked_add_signed(TimeDelta::nanoseconds(1))
                .map(|timestamp| timestamp.to_rfc3339())
                .ok_or_else(|| invalid("Quote revision timestamp exceeds the supported range"));
        }
    }
    Ok(now.to_rfc3339())
}

fn validate_draft(mut draft: QuoteDraft) -> CrmResult<(QuoteDraft, QuoteTotals)> {
    validate_text(&mut draft.title, "Title", 160, true)?;
    validate_text(&mut draft.seller, "Seller", 160, true)?;
    validate_text(&mut draft.seller_details, "Seller details", 500, false)?;
    validate_text(&mut draft.customer, "Customer", 160, true)?;
    validate_text(&mut draft.customer_details, "Customer details", 500, false)?;
    validate_text(&mut draft.terms, "Terms", 2_000, false)?;
    validate_date(&draft.issued_on)?;
    if let Some(valid_until) = &draft.valid_until {
        validate_date(valid_until)?;
        if valid_until < &draft.issued_on {
            return Err(invalid("Quote validity date precedes the quote date"));
        }
    }

    draft.currency = draft.currency.trim().to_ascii_uppercase();
    if draft.currency.len() != 3 || !draft.currency.bytes().all(|c| c.is_ascii_uppercase()) {
        return Err(invalid("Quote currency must be a three-letter code"));
    }
    if !(0..=10_000).contains(&draft.tax_basis_points) {
        return Err(invalid("Quote tax rate must be between 0 and 100 percent"));
    }
    if draft.lines.is_empty() || draft.lines.len() > MAX_LINES {
        return Err(invalid("Quote must have between 1 and 100 line items"));
    }

    for line in &mut draft.lines {
        validate_text(&mut line.description, "Line description", 280, true)?;
        if !(1..=MAX_QUANTITY_MILLIS).contains(&line.quantity_millis) {
            return Err(invalid("Quote quantity is out of range"));
        }
        if !(0..=MAX_UNIT_PRICE_MINOR).contains(&line.unit_price_minor) {
            return Err(invalid("Quote unit price is out of range"));
        }
    }

    let totals = calculate_totals(&draft)?;
    Ok((draft, totals))
}

fn validate_text(value: &mut String, field: &str, limit: usize, required: bool) -> CrmResult<()> {
    let trimmed = value.trim();
    if required && trimmed.is_empty() {
        return Err(invalid(format!("{field} is required")));
    }
    if trimmed.chars().count() > limit {
        return Err(invalid(format!("{field} is limited to {limit} characters")));
    }
    *value = trimmed.to_owned();
    Ok(())
}

fn validate_date(value: &str) -> CrmResult<()> {
    let date = parse_date_only(value)?;
    if !(1..=9_999).contains(&date.year()) || date.to_string() != value {
        return Err(invalid("Quote dates must use YYYY-MM-DD"));
    }
    Ok(())
}

fn calculate_totals(draft: &QuoteDraft) -> CrmResult<QuoteTotals> {
    let line_totals: Vec<i128> = draft
        .lines
        .iter()
        .map(|line| {
            let extended = i128::from(line.quantity_millis) * i128::from(line.unit_price_minor);
            (extended + QUANTITY_SCALE / 2) / QUANTITY_SCALE
        })
        .collect();
    // Round each extended price to a minor unit, then apply tax to their sum.
    let subtotal = line_totals.iter().sum::<i128>();
    let tax = (subtotal * i128::from(draft.tax_basis_points) + TAX_SCALE / 2) / TAX_SCALE;
    let total = subtotal + tax;
    if total > MAX_TOTAL_MINOR {
        return Err(invalid("Quote total exceeds the supported amount"));
    }
    // Values are nonnegative and each smaller than the bounded total.
    Ok(QuoteTotals {
        line_totals_minor: line_totals
            .into_iter()
            .map(|amount| amount as i64)
            .collect(),
        subtotal_minor: subtotal as i64,
        tax_minor: tax as i64,
        total_minor: total as i64,
    })
}

fn invalid(message: impl Into<String>) -> CrmError {
    CrmError::InvalidInput(message.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft_from_json() -> QuoteDraft {
        serde_json::from_value(serde_json::json!({
            "title": "  Annual installation  ",
            "seller": "Field Services",
            "sellerDetails": "",
            "customer": "Atlas Systems",
            "customerDetails": "",
            "issuedOn": "2028-02-29",
            "validUntil": "2028-03-31",
            "currency": " usd ",
            "taxBasisPoints": 2500,
            "terms": "",
            "lines": [
                {"description": "First", "quantityMillis": 500, "unitPriceMinor": 1},
                {"description": "Second", "quantityMillis": 500, "unitPriceMinor": 1}
            ]
        }))
        .unwrap()
    }

    #[test]
    fn rounds_each_line_then_rounds_tax_on_the_subtotal() {
        let (draft, totals) = validate_draft(draft_from_json()).unwrap();
        assert_eq!(draft.title, "Annual installation");
        assert_eq!(draft.currency, "USD");
        assert_eq!(
            totals,
            QuoteTotals {
                line_totals_minor: vec![1, 1],
                subtotal_minor: 2,
                tax_minor: 1,
                total_minor: 3,
            }
        );
    }

    #[test]
    fn rejects_invalid_dates_and_unbounded_amounts() {
        let mut draft = draft_from_json();
        draft.valid_until = Some("2028-02-28".to_owned());
        assert!(validate_draft(draft.clone()).is_err());
        draft.valid_until = Some("2028-3-31".to_owned());
        assert!(validate_draft(draft.clone()).is_err());
        draft.valid_until = None;
        draft.lines[0].quantity_millis = MAX_QUANTITY_MILLIS;
        draft.lines[0].unit_price_minor = MAX_UNIT_PRICE_MINOR;
        assert!(validate_draft(draft).is_err());
    }

    #[test]
    fn validates_merge_snapshots_using_the_same_canonical_representation() {
        let input = serde_json::to_string(&draft_from_json()).unwrap();
        let canonical = canonical_quote_data(&input).unwrap();
        assert_eq!(canonical_quote_data(&canonical).unwrap(), canonical);
        assert!(canonical_quote_data(&input.replace("quantityMillis", "quantity")).is_err());
    }
}
