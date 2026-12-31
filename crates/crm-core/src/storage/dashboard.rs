use chrono::{Local, Months, NaiveDate, TimeZone};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::utils::{
    datetime::{local_day_boundary, parse_date_only},
    errors::{CrmError, CrmResult},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CurrencyPipelineValue {
    pub currency: String,
    pub total_value: f64,
    pub deal_count: i64,
}

pub struct DashboardCounts {
    pub total_contacts: i64,
    pub total_organizations: i64,
    pub new_contacts_this_month: i64,
    pub new_deals_this_month: i64,
}

// SQLite rounds timestamps to milliseconds. Strip fractional seconds first so
// an instant just before a whole-second boundary cannot round into a new month.
const CREATED_IN_MONTH: &str = r#"
    unixepoch(CASE
        WHEN substr(created_at, 20, 1) = '.'
        THEN substr(created_at, 1, 19) || ltrim(substr(created_at, 21), '0123456789')
        ELSE created_at
    END) BETWEEN ?1 AND ?2
"#;

/// Counts records for a local calendar month passed as `YYYY-MM%`.
pub fn get_dashboard_counts(conn: &Connection, month_prefix: &str) -> CrmResult<DashboardCounts> {
    let month = month_prefix.strip_suffix('%').unwrap_or(month_prefix);
    let first_day = parse_date_only(&format!("{month}-01"))?;
    get_dashboard_counts_for_month(conn, first_day, &Local)
}

fn get_dashboard_counts_for_month(
    conn: &Connection,
    first_day: NaiveDate,
    timezone: &impl TimeZone,
) -> CrmResult<DashboardCounts> {
    let next_month = first_day
        .checked_add_months(Months::new(1))
        .ok_or_else(|| CrmError::InvalidInput(format!("Month out of range: {first_day}")))?;
    let start = local_day_boundary(timezone, first_day)?.timestamp();
    let last_second = local_day_boundary(timezone, next_month)?.timestamp() - 1;

    let (total_contacts, new_contacts_this_month) = conn.query_row(
        &format!(
            "SELECT COUNT(*), COUNT(*) FILTER (WHERE {CREATED_IN_MONTH})
             FROM contacts WHERE deleted_at IS NULL AND contact_type = 'person'"
        ),
        params![start, last_second],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;

    let total_organizations = conn.query_row(
        r#"
        SELECT
            (SELECT COUNT(*) FROM contacts
             WHERE deleted_at IS NULL AND contact_type = 'organization')
            +
            (SELECT COUNT(*) FROM organizations
             WHERE deleted_at IS NULL)
        "#,
        [],
        |r| r.get(0),
    )?;

    let new_deals_this_month = conn.query_row(
        &format!("SELECT COUNT(*) FROM deals WHERE deleted_at IS NULL AND {CREATED_IN_MONTH}"),
        params![start, last_second],
        |r| r.get(0),
    )?;

    Ok(DashboardCounts {
        total_contacts,
        total_organizations,
        new_contacts_this_month,
        new_deals_this_month,
    })
}

pub fn get_pipeline_value_by_currency(conn: &Connection) -> CrmResult<Vec<CurrencyPipelineValue>> {
    let stage = super::reporting::canonical_stage_sql("stage");
    let mut stmt = conn.prepare(&format!(
        r#"
        SELECT currency, COALESCE(SUM(value), 0), COUNT(*)
        FROM deals
        WHERE deleted_at IS NULL
          AND {stage} NOT IN ('Closed Won', 'Closed Lost')
        GROUP BY currency
        ORDER BY ABS(SUM(value)) DESC, currency ASC
        "#
    ))?;

    let rows = stmt.query_map([], |row| {
        Ok(CurrencyPipelineValue {
            currency: row.get(0)?,
            total_value: row.get(1)?,
            deal_count: row.get(2)?,
        })
    })?;

    let mut values = Vec::new();
    for row in rows {
        values.push(row?);
    }
    Ok(values)
}

#[cfg(test)]
mod tests {
    use chrono::FixedOffset;

    use super::*;

    #[test]
    fn monthly_counts_follow_both_local_midnights_and_only_count_people() {
        let cases = [
            (
                2 * 3600,
                [
                    ("2026-03-31T21:59:59.999999999Z", 0),
                    ("2026-03-31T22:00:00Z", 1),
                    ("2026-05-01T00:59:59.999999999+03:00", 2),
                    ("2026-04-30T22:00:00+00:00", 2),
                ],
            ),
            (
                -7 * 3600,
                [
                    ("2026-04-01T06:59:59.999999999Z", 0),
                    ("2026-04-01T07:00:00+00:00", 1),
                    ("2026-05-01T06:59:59.999999999Z", 2),
                    ("2026-05-01T07:00:00Z", 2),
                ],
            ),
        ];
        let first_day = NaiveDate::from_ymd_opt(2026, 4, 1).unwrap();
        for (offset, records) in cases {
            let timezone = FixedOffset::east_opt(offset).unwrap();
            let conn = Connection::open_in_memory().unwrap();
            conn.execute_batch(
                "CREATE TABLE contacts (contact_type TEXT, created_at TEXT, deleted_at TEXT);
                 CREATE TABLE organizations (deleted_at TEXT);
                 CREATE TABLE deals (created_at TEXT, deleted_at TEXT);
                 INSERT INTO contacts VALUES ('organization', '2026-04-18T12:00:00Z', NULL);
                 INSERT INTO contacts VALUES ('person', '2026-04-18T12:00:00Z', '2026-04-19');
                 INSERT INTO organizations VALUES (NULL);
                 INSERT INTO deals VALUES ('2026-04-18T12:00:00Z', '2026-04-19');",
            )
            .unwrap();

            for (index, (timestamp, expected_count)) in records.into_iter().enumerate() {
                conn.execute(
                    "INSERT INTO contacts VALUES ('person', ?1, NULL)",
                    [timestamp],
                )
                .unwrap();
                conn.execute("INSERT INTO deals VALUES (?1, NULL)", [timestamp])
                    .unwrap();
                let counts = get_dashboard_counts_for_month(&conn, first_day, &timezone).unwrap();
                assert_eq!(counts.total_contacts, index as i64 + 1);
                assert_eq!(counts.total_organizations, 2);
                assert_eq!(
                    counts.new_contacts_this_month, expected_count,
                    "{timestamp}"
                );
                assert_eq!(counts.new_deals_this_month, expected_count, "{timestamp}");
            }
        }
    }
}
