//! Activity CRUD operations and scheduling queries for 900CRM.
//!
//! Activities represent tasks, calls, meetings, emails, visits, WhatsApp, and SMS.
//! They can be attached to a contact, a deal, or both.
//!
//! # Activity Types
//!
//! The `activity_type` field is a freeform string. Standard values are:
//! `"task"`, `"call"`, `"meeting"`, `"email"`, `"note"`, `"visit"`, `"whatsapp"`, `"sms"`.
//!
//! # Soft Delete
//!
//! Activities support the same soft-delete pattern as contacts and deals.

use chrono::{DateTime, Days, Local, TimeZone, Utc};
use rusqlite::{functions::FunctionFlags, params, params_from_iter, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::utils::{
    datetime::{local_day_boundary, normalize_activity_due, now_iso8601, parse_due_datetime},
    errors::{CrmError, CrmResult},
    uuid::new_uuid,
};

// ─────────────────────────────────────────────────────────────────────────────
// Domain structs
// ─────────────────────────────────────────────────────────────────────────────

/// An activity (task, call, meeting, or email) in the CRM.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Activity {
    /// UUID v4 primary key.
    pub id: String,

    /// Activity type: `"task"`, `"call"`, `"meeting"`, `"email"`, etc.
    pub activity_type: String,

    /// Short title or subject of the activity.
    pub title: String,

    /// Longer description or body.
    pub description: String,

    /// Optional due date (ISO 8601 or `YYYY-MM-DD`).
    pub due_date: Option<String>,

    /// Whether the activity has been completed (`true`) or is still pending.
    pub completed: bool,

    /// Optional associated contact UUID.
    pub contact_id: Option<String>,

    /// Optional associated deal UUID.
    pub deal_id: Option<String>,

    /// ISO 8601 creation timestamp.
    pub created_at: String,

    /// ISO 8601 last-update timestamp.
    pub updated_at: String,

    /// ISO 8601 soft-delete timestamp (`None` = active).
    pub deleted_at: Option<String>,

    /// ID of the device that created or last modified this record.
    pub device_id: String,
}

/// Fields needed to group, order and reveal an activity in Day.
#[derive(Debug, Serialize)]
pub struct ActivityDayScheduleRow {
    pub id: String,
    pub due_date: Option<String>,
    pub completed: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// Labels for active entities related to the activities visible in Day.
#[derive(Debug, Default, Serialize)]
pub struct ActivityDayLabels {
    pub contacts: Vec<ActivityDayContactLabel>,
    pub organizations: Vec<ActivityDayNamedLabel>,
    pub deals: Vec<ActivityDayNamedLabel>,
}

#[derive(Debug, Serialize)]
pub struct ActivityDayContactLabel {
    pub id: String,
    pub first_name: String,
    pub last_name: String,
    pub email: String,
}

#[derive(Debug, Serialize)]
pub struct ActivityDayNamedLabel {
    pub id: String,
    pub name: String,
}

/// Day shows three activities per page in each of five groups.
pub const MAX_ACTIVITY_DAY_ROWS: usize = 15;

/// Aggregate activity counts used by dashboard orchestration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityStatsCounts {
    pub total: i64,
    pub completed: i64,
    pub overdue: i64,
    pub due_today: i64,
}

/// Supported first-class relationship target types for activity links.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActivityLinkEntityType {
    Contact,
    Organization,
    Deal,
}

impl ActivityLinkEntityType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Contact => "contact",
            Self::Organization => "organization",
            Self::Deal => "deal",
        }
    }
}

impl std::str::FromStr for ActivityLinkEntityType {
    type Err = CrmError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value.trim() {
            "contact" => Ok(Self::Contact),
            "organization" => Ok(Self::Organization),
            "deal" => Ok(Self::Deal),
            other => Err(CrmError::InvalidInput(format!(
                "Unsupported activity link entity type '{}'",
                other
            ))),
        }
    }
}

impl TryFrom<&str> for ActivityLinkEntityType {
    type Error = CrmError;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        value.parse()
    }
}

/// A first-class relationship from an activity to a supported CRM entity.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityLink {
    pub id: String,
    pub activity_id: String,
    pub entity_type: ActivityLinkEntityType,
    pub entity_id: String,
    pub created_at: String,
    pub deleted_at: Option<String>,
    pub device_id: String,
}

/// Local calendar boundaries and their UTC instants, captured from one clock reading.
pub(crate) struct ActivityDueWindow {
    pub(crate) generated_at: String,
    now: i64,
    today: String,
    tomorrow_utc: i64,
    day_eight: String,
    day_eight_utc: i64,
}

impl ActivityDueWindow {
    pub(crate) fn at<Tz: TimeZone>(now: DateTime<Tz>) -> CrmResult<Self> {
        let timezone = now.timezone();
        let today = now.date_naive();
        let tomorrow = today + Days::new(1);
        let day_eight = today + Days::new(8);
        Ok(Self {
            generated_at: now.with_timezone(&Utc).to_rfc3339(),
            now: now.timestamp_millis(),
            today: today.to_string(),
            tomorrow_utc: local_day_boundary(&timezone, tomorrow)?.timestamp_millis(),
            day_eight: day_eight.to_string(),
            day_eight_utc: local_day_boundary(&timezone, day_eight)?.timestamp_millis(),
        })
    }

    pub(crate) fn params(&self) -> (i64, &str, i64, &str, i64) {
        (
            self.now,
            &self.today,
            self.tomorrow_utc,
            &self.day_eight,
            self.day_eight_utc,
        )
    }
}

pub(crate) fn register_due_instant_function(conn: &Connection) -> CrmResult<()> {
    conn.create_scalar_function(
        "crm_activity_due_instant",
        1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DIRECTONLY,
        |args| {
            Ok(args
                .get_raw(0)
                .as_str()
                .ok()
                .and_then(|due| parse_due_datetime(due).ok())
                .map(|instant| instant.timestamp_millis()))
        },
    )?;
    Ok(())
}

// Text dates compare to local calendar keys, while timed values compare as instants.
// Legacy timestamps with explicit offsets and local timestamps remain readable.
pub(crate) const CLASSIFIED_ACTIVITY_DUES: &str = r#"
    WITH scheduled AS (
        SELECT *, trim(due_date) AS due_day, crm_activity_due_instant(due_date) AS due_at
        FROM activities
        WHERE deleted_at IS NULL
    ), classified AS (
        SELECT *, CASE
            WHEN completed = 1 THEN NULL
            WHEN length(due_day) = 10 AND due_at IS NOT NULL THEN CASE
                WHEN due_day < ?2 THEN 'overdue'
                WHEN due_day = ?2 THEN 'today'
                WHEN due_day < ?4 THEN 'next_7_days'
                ELSE 'later'
            END
            WHEN length(due_day) > 10 AND due_at IS NOT NULL THEN CASE
                WHEN due_at < ?1 THEN 'overdue'
                WHEN due_at < ?3 THEN 'today'
                WHEN due_at < ?5 THEN 'next_7_days'
                ELSE 'later'
            END
            ELSE 'unscheduled'
        END AS due_bucket
        FROM scheduled
    )
"#;

/// Loads aggregate activity counts for dashboard statistics.
pub fn get_activity_stats_counts(conn: &Connection) -> CrmResult<ActivityStatsCounts> {
    get_activity_stats_counts_at(conn, &ActivityDueWindow::at(Local::now())?)
}

pub(crate) fn get_activity_stats_counts_at(
    conn: &Connection,
    window: &ActivityDueWindow,
) -> CrmResult<ActivityStatsCounts> {
    Ok(conn.query_row(
        &format!(
            "{CLASSIFIED_ACTIVITY_DUES}
            SELECT COUNT(*), COUNT(CASE WHEN completed = 1 THEN 1 END),
                COUNT(CASE WHEN due_bucket = 'overdue' THEN 1 END),
                COUNT(CASE WHEN due_bucket = 'today' THEN 1 END)
            FROM classified"
        ),
        window.params(),
        |r| {
            Ok(ActivityStatsCounts {
                total: r.get(0)?,
                completed: r.get(1)?,
                overdue: r.get(2)?,
                due_today: r.get(3)?,
            })
        },
    )?)
}

// ─────────────────────────────────────────────────────────────────────────────
// CRUD
// ─────────────────────────────────────────────────────────────────────────────

/// Creates a new activity record.
///
/// # Errors
///
/// Returns [`CrmError::Database`] on SQL failure.
#[allow(clippy::too_many_arguments)]
pub fn create_activity(
    conn: &Connection,
    activity_type: &str,
    title: &str,
    description: &str,
    due_date: Option<&str>,
    contact_id: Option<&str>,
    deal_id: Option<&str>,
    device_id: &str,
) -> CrmResult<Activity> {
    let due_date = due_date.map(normalize_activity_due).transpose()?.flatten();
    let id = new_uuid();
    let now = now_iso8601();

    conn.execute(
        r#"
        INSERT INTO activities
            (id, activity_type, title, description, due_date, completed,
             contact_id, deal_id, created_at, updated_at, device_id)
        VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?9, ?10)
        "#,
        params![
            id,
            activity_type,
            title,
            description,
            due_date,
            contact_id,
            deal_id,
            now,
            now,
            device_id
        ],
    )?;

    log::debug!("Created activity id={} type={}", id, activity_type);
    get_activity(conn, &id)
}

/// Retrieves a single active activity by UUID.
///
/// # Errors
///
/// - [`CrmError::NotFound`] — Activity not found or soft-deleted.
/// - [`CrmError::Database`] — SQL failure.
pub fn get_activity(conn: &Connection, id: &str) -> CrmResult<Activity> {
    conn.query_row(
        r#"
        SELECT id, activity_type, title, description, due_date, completed,
               contact_id, deal_id, created_at, updated_at, deleted_at, device_id
        FROM activities
        WHERE id = ?1 AND deleted_at IS NULL
        "#,
        params![id],
        row_to_activity,
    )
    .map_err(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => {
            CrmError::NotFound(format!("Activity '{}' not found", id))
        }
        other => CrmError::Database(other.to_string()),
    })
}

/// Lists all active activities, ordered by due date ascending (nulls last).
///
/// # Errors
///
/// Returns [`CrmError::Database`] on SQL failure.
pub fn list_activities(conn: &Connection) -> CrmResult<Vec<Activity>> {
    list_activities_windowed(conn, None, 0)
}

/// Lists active activities, optionally windowed in SQL.
pub fn list_activities_windowed(
    conn: &Connection,
    limit: Option<u32>,
    offset: u32,
) -> CrmResult<Vec<Activity>> {
    let sql = if limit.is_some() {
        r#"
        SELECT id, activity_type, title, description, due_date, completed,
               contact_id, deal_id, created_at, updated_at, deleted_at, device_id
        FROM activities
        WHERE deleted_at IS NULL
        ORDER BY due_date ASC NULLS LAST, created_at DESC, id ASC
        LIMIT ?1 OFFSET ?2
        "#
    } else {
        r#"
        SELECT id, activity_type, title, description, due_date, completed,
               contact_id, deal_id, created_at, updated_at, deleted_at, device_id
        FROM activities
        WHERE deleted_at IS NULL
        ORDER BY due_date ASC NULLS LAST, created_at DESC, id ASC
        "#
    };

    let mut stmt = conn.prepare(sql)?;
    let activities = if let Some(limit) = limit {
        let rows = stmt.query_map(params![limit as i64, offset as i64], row_to_activity)?;
        rows.collect::<Result<Vec<_>, _>>()?
    } else {
        let rows = stmt.query_map([], row_to_activity)?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    log::debug!("list_activities: {} results", activities.len());
    Ok(activities)
}

/// Lists active schedule keys in the same stable database order as the activity list.
pub fn list_activity_day_schedule(conn: &Connection) -> CrmResult<Vec<ActivityDayScheduleRow>> {
    let mut statement = conn.prepare(
        "SELECT id, due_date, completed, created_at, updated_at
         FROM activities
         WHERE deleted_at IS NULL
         ORDER BY due_date ASC NULLS LAST, created_at DESC, id ASC",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(ActivityDayScheduleRow {
            id: row.get(0)?,
            due_date: row.get(1)?,
            completed: row.get::<_, i32>(2)? != 0,
            created_at: row.get(3)?,
            updated_at: row.get(4)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Loads the full active activities on Day's currently visible pages.
pub fn get_activity_day_rows(conn: &Connection, ids: &[String]) -> CrmResult<Vec<Activity>> {
    validate_activity_day_limit(ids)?;
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = vec!["?"; ids.len()].join(", ");
    let mut statement = conn.prepare(&format!(
        "SELECT id, activity_type, title, description, due_date, completed,
                contact_id, deal_id, created_at, updated_at, deleted_at, device_id
         FROM activities
         WHERE id IN ({placeholders}) AND deleted_at IS NULL"
    ))?;
    let rows = statement.query_map(params_from_iter(ids), row_to_activity)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Loads compact, deduplicated labels from active links and legacy fields.
pub fn get_activity_day_labels(conn: &Connection, ids: &[String]) -> CrmResult<ActivityDayLabels> {
    validate_activity_day_limit(ids)?;
    let mut labels = ActivityDayLabels::default();
    if ids.is_empty() {
        return Ok(labels);
    }

    let mut statement = conn.prepare(&activity_day_labels_sql(ids.len()))?;
    let mut rows = statement.query(params_from_iter(ids))?;
    while let Some(row) = rows.next()? {
        let entity_type: String = row.get(0)?;
        match ActivityLinkEntityType::try_from(entity_type.as_str())? {
            ActivityLinkEntityType::Contact => labels.contacts.push(ActivityDayContactLabel {
                id: row.get(1)?,
                first_name: row.get(2)?,
                last_name: row.get(3)?,
                email: row.get(4)?,
            }),
            ActivityLinkEntityType::Organization => {
                labels.organizations.push(ActivityDayNamedLabel {
                    id: row.get(1)?,
                    name: row.get(2)?,
                })
            }
            ActivityLinkEntityType::Deal => labels.deals.push(ActivityDayNamedLabel {
                id: row.get(1)?,
                name: row.get(2)?,
            }),
        }
    }
    Ok(labels)
}

fn validate_activity_day_limit(ids: &[String]) -> CrmResult<()> {
    if ids.len() > MAX_ACTIVITY_DAY_ROWS {
        return Err(CrmError::InvalidInput(format!(
            "Day displays at most {MAX_ACTIVITY_DAY_ROWS} activities at a time"
        )));
    }
    Ok(())
}

fn activity_day_labels_sql(count: usize) -> String {
    let values = vec!["(?)"; count].join(", ");
    // CROSS JOIN keeps the small set of IDs on the outside of each lookup.
    // UNION collapses references shared by multiple activities or stored both ways.
    format!(
        r#"
        WITH requested(id) AS (VALUES {values}),
        visible AS (
            SELECT DISTINCT a.id, a.contact_id, a.deal_id
            FROM requested
            CROSS JOIN activities a ON a.id = requested.id
            WHERE a.deleted_at IS NULL
        ),
        refs(entity_type, entity_id) AS (
            SELECT 'contact', contact_id FROM visible WHERE contact_id IS NOT NULL
            UNION
            SELECT 'deal', deal_id FROM visible WHERE deal_id IS NOT NULL
            UNION
            SELECT l.entity_type, l.entity_id
            FROM visible
            CROSS JOIN activity_links l INDEXED BY idx_activity_links_active_unique
                ON l.activity_id = visible.id
            WHERE l.deleted_at IS NULL
        )
        SELECT 'contact', c.id, c.first_name, c.last_name, c.email
        FROM refs CROSS JOIN contacts c ON c.id = refs.entity_id
        WHERE refs.entity_type = 'contact' AND c.deleted_at IS NULL
        UNION ALL
        SELECT 'organization', o.id, o.name, NULL, NULL
        FROM refs CROSS JOIN organizations o ON o.id = refs.entity_id
        WHERE refs.entity_type = 'organization' AND o.deleted_at IS NULL
        UNION ALL
        SELECT 'deal', d.id, d.title, NULL, NULL
        FROM refs CROSS JOIN deals d ON d.id = refs.entity_id
        WHERE refs.entity_type = 'deal' AND d.deleted_at IS NULL
        "#
    )
}

/// Lists a window after matching active normalized relationships and legacy mirrors.
pub fn list_activities_for_entity_windowed(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    limit: u32,
    offset: u32,
) -> CrmResult<Vec<Activity>> {
    let mut stmt = conn.prepare(
        r#"
        SELECT id, activity_type, title, description, due_date, completed,
               contact_id, deal_id, created_at, updated_at, deleted_at, device_id
        FROM activities
        WHERE deleted_at IS NULL AND (
            (?1 = 'contact' AND contact_id = ?2)
            OR (?1 = 'deal' AND deal_id = ?2)
            OR id IN (SELECT activity_id FROM activity_links
                      WHERE deleted_at IS NULL AND entity_type = ?1 AND entity_id = ?2)
        )
        ORDER BY due_date ASC NULLS LAST, created_at DESC, id ASC
        LIMIT ?3 OFFSET ?4
        "#,
    )?;
    let rows = stmt.query_map(
        params![entity_type, entity_id, limit, offset],
        row_to_activity,
    )?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

/// Lists all active activities for a specific contact.
///
/// # Errors
///
/// Returns [`CrmError::Database`] on SQL failure.
pub fn list_activities_for_contact(
    conn: &Connection,
    contact_id: &str,
) -> CrmResult<Vec<Activity>> {
    let mut stmt = conn.prepare(
        r#"
        SELECT id, activity_type, title, description, due_date, completed,
               contact_id, deal_id, created_at, updated_at, deleted_at, device_id
        FROM activities
        WHERE contact_id = ?1 AND deleted_at IS NULL
        ORDER BY due_date ASC NULLS LAST, created_at DESC
        "#,
    )?;

    let rows = stmt.query_map(params![contact_id], row_to_activity)?;
    let activities = rows.collect::<Result<Vec<_>, _>>()?;

    log::debug!(
        "list_activities_for_contact contact_id={}: {} results",
        contact_id,
        activities.len()
    );
    Ok(activities)
}

/// Lists all active activities for a specific deal.
///
/// # Errors
///
/// Returns [`CrmError::Database`] on SQL failure.
pub fn list_activities_for_deal(conn: &Connection, deal_id: &str) -> CrmResult<Vec<Activity>> {
    let mut stmt = conn.prepare(
        r#"
        SELECT id, activity_type, title, description, due_date, completed,
               contact_id, deal_id, created_at, updated_at, deleted_at, device_id
        FROM activities
        WHERE deal_id = ?1 AND deleted_at IS NULL
        ORDER BY due_date ASC NULLS LAST, created_at DESC
        "#,
    )?;

    let rows = stmt.query_map(params![deal_id], row_to_activity)?;
    let activities = rows.collect::<Result<Vec<_>, _>>()?;

    log::debug!(
        "list_activities_for_deal deal_id={}: {} results",
        deal_id,
        activities.len()
    );
    Ok(activities)
}

/// Lists active activities linked to any of the given deals (legacy deal_id or
/// activity_links).
pub fn list_activities_for_deal_ids(
    conn: &Connection,
    deal_ids: &[String],
) -> CrmResult<Vec<Activity>> {
    list_activities_for_deal_ids_windowed(conn, deal_ids, None, 0)
}

pub fn list_activities_for_deal_ids_windowed(
    conn: &Connection,
    deal_ids: &[String],
    limit: Option<u32>,
    offset: u32,
) -> CrmResult<Vec<Activity>> {
    if deal_ids.is_empty() {
        return Ok(Vec::new());
    }

    let placeholders = (1..=deal_ids.len())
        .map(|index| format!("?{index}"))
        .collect::<Vec<_>>()
        .join(", ");
    // Let each relationship path use its own index. UNION deduplicates legacy
    // mirrors and active links. CROSS JOIN keeps the matching IDs on the
    // outside of the join, even when a full batch could prompt an active-row scan.
    let sql = format!(
        r#"
        WITH matching_activities(id) AS (
            SELECT id FROM activities WHERE deal_id IN ({placeholders})
            UNION
            SELECT activity_id FROM activity_links
            WHERE deleted_at IS NULL
              AND entity_type = 'deal'
              AND entity_id IN ({placeholders})
        )
        SELECT a.id, a.activity_type, a.title, a.description, a.due_date, a.completed,
               a.contact_id, a.deal_id, a.created_at, a.updated_at, a.deleted_at, a.device_id
        FROM matching_activities
        CROSS JOIN activities a
        WHERE a.id = matching_activities.id AND a.deleted_at IS NULL
        ORDER BY a.due_date ASC NULLS LAST, a.created_at DESC, a.id ASC
        LIMIT ? OFFSET ?
        "#
    );
    let limit = limit.map_or(-1, i64::from);
    let values = deal_ids.iter().map(|id| id as &dyn rusqlite::ToSql).chain([
        &limit as &dyn rusqlite::ToSql,
        &offset as &dyn rusqlite::ToSql,
    ]);

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(values), row_to_activity)?;
    let activities = rows.collect::<Result<Vec<_>, _>>()?;
    Ok(activities)
}

/// Lists active links for many activities in one query.
pub fn list_activity_links_for_activities(
    conn: &Connection,
    activity_ids: &[String],
) -> CrmResult<Vec<ActivityLink>> {
    list_activity_links_for_activities_windowed(conn, activity_ids, None, 0)
}

pub fn list_activity_links_for_activities_windowed(
    conn: &Connection,
    activity_ids: &[String],
    limit: Option<u32>,
    offset: u32,
) -> CrmResult<Vec<ActivityLink>> {
    if activity_ids.is_empty() {
        return Ok(Vec::new());
    }

    let placeholders = activity_ids
        .iter()
        .map(|_| "?")
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!(
        r#"
        SELECT id, activity_id, entity_type, entity_id, created_at, deleted_at, device_id
        FROM activity_links
        WHERE deleted_at IS NULL AND activity_id IN ({placeholders})
        ORDER BY created_at ASC, id ASC
        LIMIT ? OFFSET ?
        "#
    );
    let mut stmt = conn.prepare(&sql)?;
    let limit = limit.map_or(-1, i64::from);
    let values = activity_ids
        .iter()
        .map(|id| id as &dyn rusqlite::ToSql)
        .chain([
            &limit as &dyn rusqlite::ToSql,
            &offset as &dyn rusqlite::ToSql,
        ]);
    let rows = stmt.query_map(params_from_iter(values), row_to_activity_link)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Only timed activities have a reminder instant. A date alone is due all day.
pub fn list_reminder_activities_windowed(
    conn: &Connection,
    after: i64,
    before: i64,
    limit: u32,
    offset: u32,
) -> CrmResult<Vec<Activity>> {
    let mut stmt = conn.prepare(
        r#"
        WITH pending AS (
            SELECT id, activity_type, title, description, due_date, completed,
                   contact_id, deal_id, created_at, updated_at, deleted_at, device_id,
                   crm_activity_due_instant(due_date) AS due_instant
            FROM activities
            WHERE deleted_at IS NULL AND completed = 0 AND length(trim(due_date)) > 10
        )
        SELECT id, activity_type, title, description, due_date, completed,
               contact_id, deal_id, created_at, updated_at, deleted_at, device_id
        FROM pending
        WHERE due_instant > ?1 AND due_instant <= ?2
        ORDER BY due_instant ASC, id ASC
        LIMIT ?3 OFFSET ?4
        "#,
    )?;
    let rows = stmt.query_map(params![after, before, limit, offset], row_to_activity)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

/// Lists upcoming (incomplete, future due date) activities.
///
/// Returns at most `limit` activities ordered by `due_date` ascending.
/// Excludes completed and soft-deleted activities.
///
/// # Errors
///
/// Returns [`CrmError::Database`] on SQL failure.
pub fn list_upcoming_activities(conn: &Connection, limit: u32) -> CrmResult<Vec<Activity>> {
    let window = ActivityDueWindow::at(Local::now())?;
    let (now, today, tomorrow_utc, day_eight, day_eight_utc) = window.params();
    let mut stmt = conn.prepare(&format!(
        r#"
        {CLASSIFIED_ACTIVITY_DUES}
        SELECT id, activity_type, title, description, due_date, completed,
               contact_id, deal_id, created_at, updated_at, deleted_at, device_id
        FROM classified
        WHERE due_bucket IN ('today', 'next_7_days', 'later')
        ORDER BY due_at ASC, id ASC
        LIMIT ?6
        "#
    ))?;

    let rows = stmt.query_map(
        params![now, today, tomorrow_utc, day_eight, day_eight_utc, limit],
        row_to_activity,
    )?;
    let activities = rows.collect::<Result<Vec<_>, _>>()?;

    log::debug!("list_upcoming_activities: {} results", activities.len());
    Ok(activities)
}

/// Lists overdue (incomplete, past due date) activities.
///
/// Returns activities ordered by due time, earliest first.
///
/// # Errors
///
/// Returns [`CrmError::Database`] on SQL failure.
pub fn list_overdue_activities(conn: &Connection) -> CrmResult<Vec<Activity>> {
    let window = ActivityDueWindow::at(Local::now())?;
    let mut stmt = conn.prepare(&format!(
        r#"
        {CLASSIFIED_ACTIVITY_DUES}
        SELECT id, activity_type, title, description, due_date, completed,
               contact_id, deal_id, created_at, updated_at, deleted_at, device_id
        FROM classified
        WHERE due_bucket = 'overdue'
        ORDER BY due_at ASC, id ASC
        "#
    ))?;

    let rows = stmt.query_map(window.params(), row_to_activity)?;
    let activities = rows.collect::<Result<Vec<_>, _>>()?;

    log::debug!("list_overdue_activities: {} results", activities.len());
    Ok(activities)
}

/// Marks an activity as completed.
///
/// Sets `completed = 1` and `updated_at` to now.
///
/// # Errors
///
/// - [`CrmError::NotFound`] — Activity not found or already deleted.
/// - [`CrmError::Database`] — SQL failure.
pub fn mark_complete(conn: &Connection, id: &str) -> CrmResult<Activity> {
    let now = now_iso8601();
    let changed = conn.execute(
        "UPDATE activities SET completed = 1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;

    if changed == 0 {
        return Err(CrmError::NotFound(format!("Activity '{}' not found", id)));
    }

    log::info!("Marked activity id={} as complete", id);
    get_activity(conn, id)
}

/// Marks an activity as incomplete.
///
/// Sets `completed = 0` and `updated_at` to now.
///
/// # Errors
///
/// - [`CrmError::NotFound`] — Activity not found or already deleted.
/// - [`CrmError::Database`] — SQL failure.
pub fn mark_incomplete(conn: &Connection, id: &str) -> CrmResult<Activity> {
    let now = now_iso8601();
    let changed = conn.execute(
        "UPDATE activities SET completed = 0, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;

    if changed == 0 {
        return Err(CrmError::NotFound(format!("Activity '{}' not found", id)));
    }

    log::info!("Marked activity id={} as incomplete", id);
    get_activity(conn, id)
}

/// Updates an activity's fields.
///
/// All `Option` parameters are applied only if `Some`.
///
/// # Errors
///
/// - [`CrmError::NotFound`] — Activity not found or deleted.
/// - [`CrmError::Database`] — SQL failure.
#[allow(clippy::too_many_arguments)]
pub fn update_activity(
    conn: &Connection,
    id: &str,
    activity_type: Option<&str>,
    title: Option<&str>,
    description: Option<&str>,
    due_date: Option<Option<&str>>,
    completed: Option<bool>,
    contact_id: Option<Option<&str>>,
    deal_id: Option<Option<&str>>,
) -> CrmResult<Activity> {
    let current = get_activity(conn, id)?;
    let now = now_iso8601();
    let due_date = match due_date {
        Some(value) => value.map(normalize_activity_due).transpose()?.flatten(),
        None => current.due_date,
    };

    conn.execute(
        r#"
        UPDATE activities SET
            activity_type = ?1,
            title         = ?2,
            description   = ?3,
            due_date      = ?4,
            completed     = ?5,
            contact_id    = ?6,
            deal_id       = ?7,
            updated_at    = ?8
        WHERE id = ?9 AND deleted_at IS NULL
        "#,
        params![
            activity_type.unwrap_or(&current.activity_type),
            title.unwrap_or(&current.title),
            description.unwrap_or(&current.description),
            due_date,
            completed
                .map(|c| c as i32)
                .unwrap_or(current.completed as i32),
            contact_id.unwrap_or(current.contact_id.as_deref()),
            deal_id.unwrap_or(current.deal_id.as_deref()),
            now,
            id
        ],
    )?;

    log::debug!("Updated activity id={}", id);
    get_activity(conn, id)
}

/// Lists active first-class links for an activity.
///
/// # Errors
///
/// Returns [`CrmError::Database`] on SQL failure.
pub fn list_activity_links(conn: &Connection, activity_id: &str) -> CrmResult<Vec<ActivityLink>> {
    let mut stmt = conn.prepare(
        r#"
        SELECT id, activity_id, entity_type, entity_id, created_at, deleted_at, device_id
        FROM activity_links
        WHERE activity_id = ?1 AND deleted_at IS NULL
        ORDER BY created_at ASC, id ASC
        "#,
    )?;

    let rows = stmt.query_map(params![activity_id], row_to_activity_link)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

/// Returns the active link for an exact activity/entity pair, if present.
pub fn get_active_activity_link(
    conn: &Connection,
    activity_id: &str,
    entity_type: ActivityLinkEntityType,
    entity_id: &str,
) -> CrmResult<Option<ActivityLink>> {
    conn.query_row(
        r#"
        SELECT id, activity_id, entity_type, entity_id, created_at, deleted_at, device_id
        FROM activity_links
        WHERE activity_id = ?1
          AND entity_type = ?2
          AND entity_id = ?3
          AND deleted_at IS NULL
        "#,
        params![activity_id, entity_type.as_str(), entity_id],
        row_to_activity_link,
    )
    .optional()
    .map_err(Into::into)
}

/// Creates an activity link, returning the existing active link when present.
///
/// Reference validation is intentionally done in the service layer so the
/// storage function can stay focused on persistence and transaction reuse.
pub fn add_activity_link(
    conn: &Connection,
    activity_id: &str,
    entity_type: ActivityLinkEntityType,
    entity_id: &str,
    device_id: &str,
) -> CrmResult<ActivityLink> {
    if let Some(link) = get_active_activity_link(conn, activity_id, entity_type, entity_id)? {
        return Ok(link);
    }

    let id = new_uuid();
    let now = now_iso8601();
    conn.execute(
        r#"
        INSERT INTO activity_links
            (id, activity_id, entity_type, entity_id, created_at, deleted_at, device_id)
        VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6)
        "#,
        params![
            id,
            activity_id,
            entity_type.as_str(),
            entity_id,
            now,
            device_id
        ],
    )?;

    get_active_activity_link(conn, activity_id, entity_type, entity_id)?.ok_or_else(|| {
        CrmError::Database(format!(
            "Activity link '{}' was inserted but could not be reloaded",
            id
        ))
    })
}

/// Soft-deletes an active activity link.
pub fn remove_activity_link(
    conn: &Connection,
    activity_id: &str,
    entity_type: ActivityLinkEntityType,
    entity_id: &str,
) -> CrmResult<ActivityLink> {
    let link =
        get_active_activity_link(conn, activity_id, entity_type, entity_id)?.ok_or_else(|| {
            CrmError::NotFound(format!(
                "Activity link '{}:{}:{}' not found",
                activity_id,
                entity_type.as_str(),
                entity_id
            ))
        })?;
    let now = now_iso8601();

    conn.execute(
        "UPDATE activity_links SET deleted_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
        params![now, link.id],
    )?;

    Ok(ActivityLink {
        deleted_at: Some(now),
        ..link
    })
}

/// Soft-deletes an activity.
///
/// # Errors
///
/// - [`CrmError::NotFound`] — Activity not found or already deleted.
/// - [`CrmError::Database`] — SQL failure.
pub fn soft_delete_activity(conn: &Connection, id: &str) -> CrmResult<()> {
    let now = now_iso8601();
    let changed = conn.execute(
        "UPDATE activities SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;

    if changed == 0 {
        return Err(CrmError::NotFound(format!(
            "Activity '{}' not found or already deleted",
            id
        )));
    }

    log::info!("Soft-deleted activity id={}", id);
    Ok(())
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────────────────────────

/// Maps a `rusqlite::Row` to an [`Activity`].
fn row_to_activity(row: &rusqlite::Row<'_>) -> rusqlite::Result<Activity> {
    let completed_int: i32 = row.get(5)?;
    Ok(Activity {
        id: row.get(0)?,
        activity_type: row.get(1)?,
        title: row.get(2)?,
        description: row.get(3)?,
        due_date: row.get(4)?,
        completed: completed_int != 0,
        contact_id: row.get(6)?,
        deal_id: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        deleted_at: row.get(10)?,
        device_id: row.get(11)?,
    })
}

fn row_to_activity_link(row: &rusqlite::Row<'_>) -> rusqlite::Result<ActivityLink> {
    let raw_entity_type: String = row.get(2)?;
    let entity_type =
        ActivityLinkEntityType::try_from(raw_entity_type.as_str()).map_err(|err| {
            rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(err))
        })?;

    Ok(ActivityLink {
        id: row.get(0)?,
        activity_id: row.get(1)?,
        entity_type,
        entity_id: row.get(3)?,
        created_at: row.get(4)?,
        deleted_at: row.get(5)?,
        device_id: row.get(6)?,
    })
}

#[cfg(test)]
mod tests {
    use rusqlite::StatementStatus;

    use super::*;
    use crate::storage::Database;

    #[test]
    fn activity_link_types_round_trip_and_reject_unknown_targets() {
        use ActivityLinkEntityType::{Contact, Deal, Organization};

        for kind in [Contact, Organization, Deal] {
            let value = format!(" {} ", kind.as_str());
            assert_eq!(value.parse::<ActivityLinkEntityType>().unwrap(), kind);
            assert_eq!(
                ActivityLinkEntityType::try_from(value.as_str()).unwrap(),
                kind
            );
        }
        for invalid in ["", "Contact", "task"] {
            assert!(matches!(
                invalid.parse::<ActivityLinkEntityType>(),
                Err(CrmError::InvalidInput(_))
            ));
        }
    }

    #[test]
    fn day_labels_probe_only_visible_relationships_in_a_large_workspace() {
        let directory = std::env::temp_dir().join(format!("900crm-day-labels-{}", new_uuid()));
        let db = Database::new(&directory).unwrap();
        db.conn
            .execute_batch(
                "CREATE TEMP TABLE numbers(i INTEGER PRIMARY KEY);
                 WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<10000)
                 INSERT INTO numbers SELECT i FROM seq;
                 INSERT INTO contacts(id, created_at, updated_at)
                 SELECT 'contact-' || i, '', '' FROM numbers;
                 INSERT INTO organizations(id, name, created_at, updated_at, device_id)
                 SELECT 'org-' || i, '', '', '', '' FROM numbers;
                 INSERT INTO deals(id, created_at, updated_at)
                 SELECT 'deal-' || i, '', '' FROM numbers;
                 INSERT INTO activities(id, contact_id, deal_id, created_at, updated_at)
                 SELECT 'activity-' || i, 'contact-' || i, 'deal-' || i, '', '' FROM numbers;
                 INSERT INTO activity_links(id, activity_id, entity_type, entity_id, created_at,
                                            device_id)
                 SELECT 'link-' || i, 'activity-' || i, 'organization', 'org-' || i, '', ''
                 FROM numbers;
                 ANALYZE;",
            )
            .unwrap();
        let ids = ["activity-1", "activity-10000"];
        let mut statement = db
            .conn
            .prepare(&activity_day_labels_sql(ids.len()))
            .unwrap();
        let count = statement
            .query_map(ids, |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
            .len();
        assert_eq!(count, 6);
        let steps = statement.get_status(StatementStatus::VmStep);
        assert!(steps < 1000, "Day labels used {steps} VM steps");
        drop(statement);
        drop(db);
        std::fs::remove_dir_all(directory).unwrap();
    }
}
