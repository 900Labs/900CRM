//! Relationship lookups for the visible Contacts list.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{errors::CrmError, result::CrmResult};

use super::reporting::canonical_stage_sql;

#[cfg(test)]
mod tests;

const MAX_CONTACT_IDS: usize = 100;
const MAX_PENDING_PAGE: u32 = 500;
const CURSOR_VERSION: u8 = 1;

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct ContactListInsights {
    pub open_deal_contact_ids: Vec<String>,
    pub pending: Vec<ContactInsightActivity>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ContactInsightActivity {
    pub contact_id: String,
    pub activity_id: String,
    pub title: String,
    pub due_date: Option<String>,
    pub created_at: String,
}

// SQLite stores rowid after the declared columns in these indexes. With the
// relationship columns fixed, the queries can seek and read in rowid order.
macro_rules! rowid_queries {
    ($select:literal, $rowid:literal) => {
        (
            concat!($select, "\nORDER BY ", $rowid, " ASC LIMIT ?2"),
            concat!(
                $select,
                "\nAND ",
                $rowid,
                " > ?3",
                "\nORDER BY ",
                $rowid,
                " ASC LIMIT ?2"
            ),
        )
    };
}

// Return every visited relationship row, with a flag for whether it contributes
// an insight. A page's work is bounded even when most rows are inactive or mirrors.
const DIRECT_QUERIES: (&str, &str) = rowid_queries!(
    r#"
    SELECT activity.rowid, activity.id, activity.title, activity.due_date, activity.created_at,
           activity.deleted_at IS NULL AND activity.completed = 0
    FROM activities AS activity INDEXED BY idx_activities_contact_id
    WHERE activity.contact_id = ?1
    "#,
    "activity.rowid"
);

const LINKED_QUERIES: (&str, &str) = rowid_queries!(
    r#"
    SELECT link.rowid, activity.id, activity.title, activity.due_date, activity.created_at,
           activity.id IS NOT NULL AND activity.deleted_at IS NULL AND activity.completed = 0
               AND activity.contact_id IS NOT ?1
    FROM activity_links AS link INDEXED BY idx_activity_links_active_entity
    LEFT JOIN activities AS activity ON activity.id = link.activity_id
    WHERE link.entity_type = 'contact' AND link.entity_id = ?1 AND link.deleted_at IS NULL
    "#,
    "link.rowid"
);

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum ActivitySource {
    #[default]
    Direct,
    Linked,
}

impl ActivitySource {
    fn query(self, after_rowid: Option<i64>) -> &'static str {
        let (first, continuation) = match self {
            Self::Direct => DIRECT_QUERIES,
            Self::Linked => LINKED_QUERIES,
        };
        if after_rowid.is_some() {
            continuation
        } else {
            first
        }
    }
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ActivityCursor {
    contact_index: usize,
    source: ActivitySource,
    after_rowid: Option<i64>,
}

impl ActivityCursor {
    fn advance_source(&mut self) {
        self.after_rowid = None;
        self.source = match self.source {
            ActivitySource::Direct => ActivitySource::Linked,
            ActivitySource::Linked => {
                self.contact_index += 1;
                ActivitySource::Direct
            }
        };
    }

    fn decode(value: &str, fingerprint: &str, contact_count: usize) -> CrmResult<Self> {
        let invalid = || CrmError::InvalidInput("Invalid contact insights cursor.".to_owned());
        if value.len() > 256 {
            return Err(invalid());
        }
        let (version, batch, position): (u8, &str, Self) =
            serde_json::from_str(value).map_err(|_| invalid())?;
        if version != CURSOR_VERSION
            || batch != fingerprint
            || position.contact_index >= contact_count
            || position.after_rowid.is_none()
        {
            return Err(invalid());
        }
        Ok(position)
    }
}

fn open_deal_contacts_sql() -> String {
    let stage = canonical_stage_sql("deal.stage");
    // Contacts has always counted the primary contact mirror for open deals.
    format!(
        r#"
        SELECT requested.value
        FROM json_each(?1) AS requested
        WHERE EXISTS (
            SELECT 1 FROM deals AS deal INDEXED BY idx_deals_contact_id
            WHERE deal.contact_id = requested.value AND deal.deleted_at IS NULL
              AND {stage} NOT IN ('Closed Won', 'Closed Lost')
        )
        ORDER BY requested.value ASC
        "#
    )
}

pub(crate) fn list_contact_insights(
    conn: &Connection,
    contact_ids: &[String],
    cursor: Option<&str>,
    limit: u32,
) -> CrmResult<ContactListInsights> {
    if contact_ids.len() > MAX_CONTACT_IDS {
        return Err(CrmError::InvalidInput(format!(
            "Pass at most {MAX_CONTACT_IDS} contact IDs."
        )));
    }
    if !(1..=MAX_PENDING_PAGE).contains(&limit) {
        return Err(CrmError::InvalidInput(format!(
            "The contact insights limit must be between 1 and {MAX_PENDING_PAGE}."
        )));
    }
    if contact_ids.is_empty() && cursor.is_none() {
        return Ok(ContactListInsights::default());
    }

    let mut contact_ids = contact_ids.iter().map(String::as_str).collect::<Vec<_>>();
    contact_ids.sort_unstable();
    contact_ids.dedup();
    let contact_ids_json = serde_json::to_string(&contact_ids)?;
    let fingerprint = format!("{:x}", Sha256::digest(contact_ids_json.as_bytes()));
    let position = cursor
        .map(|value| ActivityCursor::decode(value, &fingerprint, contact_ids.len()))
        .transpose()?
        .unwrap_or_default();
    let tx = conn.unchecked_transaction()?;
    let open_deal_contact_ids = if cursor.is_none() {
        let mut stmt = tx.prepare_cached(&open_deal_contacts_sql())?;
        let rows = stmt.query_map([&contact_ids_json], |row| row.get(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    } else {
        Vec::new()
    };
    let (pending, continuation) = pending_page(&tx, &contact_ids, position, limit)?;
    tx.commit()?;
    let next_cursor = continuation
        .map(|position| serde_json::to_string(&(CURSOR_VERSION, fingerprint, position)))
        .transpose()?;

    Ok(ContactListInsights {
        open_deal_contact_ids,
        pending,
        next_cursor,
    })
}

fn pending_page(
    conn: &Connection,
    contact_ids: &[&str],
    mut position: ActivityCursor,
    mut remaining: u32,
) -> CrmResult<(Vec<ContactInsightActivity>, Option<ActivityCursor>)> {
    let mut pending = Vec::new();
    while let Some(&contact_id) = contact_ids.get(position.contact_index) {
        let mut stmt = conn.prepare_cached(position.source.query(position.after_rowid))?;
        let mut rows = match position.after_rowid {
            Some(rowid) => stmt.query(params![contact_id, remaining, rowid])?,
            None => stmt.query(params![contact_id, remaining])?,
        };
        while let Some(row) = rows.next()? {
            if row.get::<_, bool>(5)? {
                pending.push(ContactInsightActivity {
                    contact_id: contact_id.to_owned(),
                    activity_id: row.get(1)?,
                    title: row.get(2)?,
                    due_date: row.get(3)?,
                    created_at: row.get(4)?,
                });
            }
            remaining -= 1;
            if remaining == 0 {
                position.after_rowid = Some(row.get(0)?);
                return Ok((pending, Some(position)));
            }
        }
        position.advance_source();
    }
    Ok((pending, None))
}
