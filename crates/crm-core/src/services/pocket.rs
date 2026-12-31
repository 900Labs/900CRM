//! Bounded offline exchanges for the phone companion.

use std::collections::HashSet;

use chrono::DateTime;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::{Uuid, Variant, Version};

use crate::{errors::CrmError, result::CrmResult};

use super::{
    create_activity_in_transaction, record_audit_json, set_completion_in_transaction, CrmCore,
};

const SNAPSHOT_FORMAT: &str = "900crm-pocket-v1";
const LOGS_FORMAT: &str = "900crm-pocket-logs-v1";
const MAX_CONTACTS: usize = 25;
const MAX_ACTIVITIES: u32 = 50;
const MAX_LOGS: usize = 50;
const MAX_PACKET_BYTES: usize = 256 * 1024;
const MAX_INDEX_PROBE_ROWS: u32 = 128;
pub const POCKET_WRONG_WORKSPACE: &str = "pocket_wrong_workspace";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PocketSnapshot {
    pub format: &'static str,
    pub workspace_id: String,
    pub contacts: Vec<PocketContact>,
    pub activities: Vec<PocketActivity>,
}

#[derive(Debug, Serialize)]
pub struct PocketContact {
    pub id: String,
    pub name: String,
    pub phone: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PocketActivity {
    pub title: String,
    pub contact_id: String,
    pub due_date: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PocketLogs {
    pub format: String,
    pub workspace_id: String,
    pub logs: Vec<PocketLog>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PocketLog {
    pub id: String,
    pub contact_id: String,
    #[serde(rename = "type")]
    pub activity_type: PocketLogType,
    pub title: String,
    pub notes: String,
    pub at: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PocketLogType {
    Call,
    Visit,
    Sms,
    Whatsapp,
}

impl PocketLogType {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Call => "call",
            Self::Visit => "visit",
            Self::Sms => "sms",
            Self::Whatsapp => "whatsapp",
        }
    }
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct PocketImportResult {
    pub created: usize,
    pub skipped: usize,
}

impl CrmCore {
    /// Read the selected contacts and pending activities from the same snapshot.
    pub fn get_pocket_snapshot(&self, contact_ids: &[String]) -> CrmResult<PocketSnapshot> {
        if contact_ids.len() > MAX_CONTACTS {
            return Err(invalid(format!(
                "Select at most {MAX_CONTACTS} pocket contacts."
            )));
        }
        let mut unique = HashSet::new();
        for id in contact_ids {
            validate_contact_id(id)?;
            if !unique.insert(id) {
                return Err(invalid("Select each pocket contact only once."));
            }
        }

        let tx = self.db.conn.unchecked_transaction()?;
        let snapshot = PocketSnapshot {
            format: SNAPSHOT_FORMAT,
            workspace_id: self.device_id().to_owned(),
            contacts: read_pocket_contacts(&tx, contact_ids.iter().map(String::as_str))?,
            activities: snapshot_activities(&tx, contact_ids)?,
        };
        validate_packet_size(&snapshot)?;
        tx.commit()?;
        Ok(snapshot)
    }

    /// Validate the return packet and resolve its current contact labels for review.
    pub fn preview_pocket_logs(&self, packet: &PocketLogs) -> CrmResult<Vec<PocketContact>> {
        let validated = validate_logs(packet, self.device_id())?;
        let tx = self.db.conn.unchecked_transaction()?;
        let contacts = read_pocket_contacts(&tx, validated.contact_ids)?;
        validate_packet_size(&contacts)?;
        tx.commit()?;
        Ok(contacts)
    }

    /// Apply all new logs together. The audit marker survives activity deletion.
    pub fn import_pocket_logs(&mut self, packet: PocketLogs) -> CrmResult<PocketImportResult> {
        let device_id = self.device_id().to_owned();
        let validated = validate_logs(&packet, &device_id)?;
        let tx = self.db.conn.savepoint()?;
        let mut result = PocketImportResult::default();
        let mut pending = Vec::new();
        {
            let mut imported = tx.prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM audit_log
                 WHERE entity_type = 'pocket_log' AND entity_id = ?1
                   AND action = 'import' AND device_id = ?2)",
            )?;
            let mut active_contact = tx.prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM contacts WHERE id = ?1 AND deleted_at IS NULL)",
            )?;
            for id in validated.contact_ids {
                if !active_contact.query_row([id], |row| row.get::<_, bool>(0))? {
                    return Err(missing_contact());
                }
            }
            for (id, log) in validated.log_ids.into_iter().zip(&packet.logs) {
                if imported.query_row(params![id, device_id], |row| row.get::<_, bool>(0))? {
                    result.skipped += 1;
                    continue;
                }
                pending.push((id, log));
            }
        }

        for (id, log) in pending {
            let activity = create_activity_in_transaction(
                &tx,
                &device_id,
                log.activity_type.as_str(),
                log.title.trim(),
                Some(&log.notes),
                Some(&log.at),
                Some(&log.contact_id),
                None,
            )?;
            let activity = set_completion_in_transaction(&tx, &device_id, &activity, true)?;
            record_audit_json(
                &tx,
                crate::audit::ACTOR_IMPORT,
                "import",
                Some("pocket_log"),
                Some(&id),
                None::<&()>,
                Some(&activity.id),
                &device_id,
            )?;
            result.created += 1;
        }
        tx.commit()?;
        Ok(result)
    }
}

struct ValidatedLogs<'a> {
    log_ids: Vec<String>,
    contact_ids: Vec<&'a str>,
}

fn validate_logs<'a>(packet: &'a PocketLogs, device_id: &str) -> CrmResult<ValidatedLogs<'a>> {
    if packet.format != LOGS_FORMAT {
        return Err(invalid("Unsupported pocket log format."));
    }
    if packet.workspace_id != device_id {
        return Err(invalid(POCKET_WRONG_WORKSPACE));
    }
    if !(1..=MAX_LOGS).contains(&packet.logs.len()) {
        return Err(invalid(format!(
            "A pocket packet must contain between 1 and {MAX_LOGS} logs."
        )));
    }
    validate_packet_size(packet)?;

    let mut seen_logs = HashSet::new();
    let mut seen_contacts = HashSet::new();
    let mut log_ids = Vec::with_capacity(packet.logs.len());
    let mut contact_ids = Vec::new();
    for (index, log) in packet.logs.iter().enumerate() {
        let line = index + 1;
        let id = Uuid::try_parse(&log.id)
            .ok()
            .filter(|id| {
                log.id.len() == 36
                    && id.get_version() == Some(Version::Random)
                    && id.get_variant() == Variant::RFC4122
            })
            .ok_or_else(|| invalid(format!("Pocket log {line} needs a UUID v4 ID.")))?;
        if !seen_logs.insert(id) {
            return Err(invalid(format!("Pocket log {line} repeats an ID.")));
        }
        log_ids.push(id.to_string());
        validate_contact_id(&log.contact_id)?;
        if seen_contacts.insert(log.contact_id.as_str()) {
            if contact_ids.len() == MAX_CONTACTS {
                return Err(invalid(format!(
                    "Pocket logs can reference at most {MAX_CONTACTS} contacts."
                )));
            }
            contact_ids.push(log.contact_id.as_str());
        }

        let title = log.title.trim();
        if title.is_empty() || title.chars().count() > 120 || title.chars().any(char::is_control) {
            return Err(invalid(format!(
                "Pocket log {line} needs a title of 1–120 characters."
            )));
        }
        if log.notes.chars().count() > 1000
            || log
                .notes
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\t' | '\r' | '\n'))
        {
            return Err(invalid(format!(
                "Pocket log {line} needs valid notes of at most 1,000 characters."
            )));
        }
        let timestamp = log
            .at
            .strip_suffix('Z')
            .or_else(|| log.at.strip_suffix("+00:00"));
        if !timestamp
            .is_some_and(|value| (19..=29).contains(&value.len()) && value.as_bytes()[10] == b'T')
            || DateTime::parse_from_rfc3339(&log.at).is_err()
        {
            return Err(invalid(format!("Pocket log {line} needs a UTC timestamp.")));
        }
    }
    Ok(ValidatedLogs {
        log_ids,
        contact_ids,
    })
}

fn validate_contact_id(id: &str) -> CrmResult<()> {
    // Older records can use opaque identifiers. Resolve them against the local table.
    if id.is_empty()
        || id.len() > MAX_PACKET_BYTES
        || id.trim() != id
        || id.chars().any(char::is_control)
    {
        return Err(invalid("Invalid pocket contact ID."));
    }
    Ok(())
}

fn validate_packet_size(packet: &impl Serialize) -> CrmResult<()> {
    if serde_json::to_vec(packet)?.len() > MAX_PACKET_BYTES {
        return Err(invalid("A pocket packet cannot exceed 256 KiB."));
    }
    Ok(())
}

fn invalid(message: impl Into<String>) -> CrmError {
    CrmError::InvalidInput(message.into())
}

fn missing_contact() -> CrmError {
    invalid("A pocket contact is missing or archived.")
}

fn read_pocket_contacts<'a>(
    conn: &Connection,
    ids: impl IntoIterator<Item = &'a str>,
) -> CrmResult<Vec<PocketContact>> {
    let mut statement = conn.prepare_cached(
        "SELECT first_name, last_name, org_name, phone
         FROM contacts WHERE id = ?1 AND deleted_at IS NULL",
    )?;
    ids.into_iter()
        .map(|id| {
            let (first, last, organization, phone): (String, String, String, String) = statement
                .query_row([id], |row| {
                    Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
                })
                .optional()?
                .ok_or_else(missing_contact)?;
            let name = [first.trim(), last.trim()]
                .into_iter()
                .filter(|value| !value.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            let name = [name.as_str(), organization.trim(), id]
                .into_iter()
                .find(|value| !value.is_empty())
                .unwrap_or(id)
                .to_owned();
            Ok(PocketContact {
                id: id.to_owned(),
                name,
                phone,
            })
        })
        .collect()
}

const POCKET_CONTACT_FIRST_SQL: &str = "WITH pending AS (
            SELECT a.id, a.title, a.contact_id, a.due_date
            FROM json_each(?1) AS requested
            CROSS JOIN activities a INDEXED BY idx_activities_contact_id
            WHERE a.contact_id = requested.value AND a.deleted_at IS NULL AND a.completed = 0
            UNION ALL
            SELECT a.id, a.title, link.entity_id, a.due_date
            FROM json_each(?1) AS requested
            CROSS JOIN activity_links link INDEXED BY idx_activity_links_active_entity
            JOIN activities a ON a.id = link.activity_id
            WHERE link.entity_type = 'contact' AND link.entity_id = requested.value
              AND link.deleted_at IS NULL AND a.deleted_at IS NULL AND a.completed = 0
              AND a.contact_id IS NOT link.entity_id
         )
         SELECT title, contact_id, due_date FROM pending
         ORDER BY due_date IS NULL, due_date, id, contact_id
         LIMIT ?2";

const POCKET_PENDING_FIRST_SQL: &str = "SELECT a.title, requested.value AS contact_id, a.due_date
         FROM activities a INDEXED BY idx_activities_completed
         CROSS JOIN json_each(?1) AS requested
         WHERE a.completed = 0 AND a.deleted_at IS NULL
           AND (a.contact_id = requested.value OR EXISTS (
                SELECT 1 FROM activity_links link INDEXED BY idx_activity_links_active_unique
                WHERE link.activity_id = a.id AND link.entity_type = 'contact'
                  AND link.entity_id = requested.value AND link.deleted_at IS NULL
           ))
         ORDER BY a.due_date IS NULL, a.due_date, a.id, contact_id
         LIMIT ?2";

fn prefer_pending_index(conn: &Connection, ids_json: &str) -> CrmResult<bool> {
    // Both probes stop at the 129th indexed row. For a long contact history,
    // the pending index avoids visiting all of its completed activities and links.
    let large_contact_history: bool = conn
        .prepare_cached(
            "SELECT EXISTS (
            SELECT 1 FROM json_each(?1) AS requested
            CROSS JOIN activities a INDEXED BY idx_activities_contact_id
            WHERE a.contact_id = requested.value
            UNION ALL
            SELECT 1 FROM json_each(?1) AS requested
            CROSS JOIN activity_links link INDEXED BY idx_activity_links_active_entity
            WHERE link.entity_type = 'contact' AND link.entity_id = requested.value
              AND link.deleted_at IS NULL
            LIMIT 1 OFFSET ?2
         )",
        )?
        .query_row(params![ids_json, MAX_INDEX_PROBE_ROWS], |row| row.get(0))?;
    if !large_contact_history {
        return Ok(false);
    }
    // Include soft-deleted activities in the estimate so the probe stays bounded.
    let many_pending: bool = conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM activities INDEXED BY idx_activities_completed
                         WHERE completed = 0 LIMIT 1 OFFSET ?1)",
        )?
        .query_row([MAX_INDEX_PROBE_ROWS], |row| row.get(0))?;
    Ok(!many_pending)
}

fn snapshot_activities(conn: &Connection, ids: &[String]) -> CrmResult<Vec<PocketActivity>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let ids_json = serde_json::to_string(ids)?;
    let query = if prefer_pending_index(conn, &ids_json)? {
        POCKET_PENDING_FIRST_SQL
    } else {
        POCKET_CONTACT_FIRST_SQL
    };
    let mut statement = conn.prepare_cached(query)?;
    let rows = statement.query_map(params![ids_json, MAX_ACTIVITIES], |row| {
        Ok(PocketActivity {
            title: row.get(0)?,
            contact_id: row.get(1)?,
            due_date: row.get(2)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use serde_json::{json, Value};

    use super::*;

    struct Workspace(PathBuf);

    impl Workspace {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("900crm-pocket-{}", Uuid::new_v4())))
        }

        fn open(&self) -> CrmCore {
            CrmCore::open(&self.0).unwrap()
        }
    }

    impl Drop for Workspace {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn make_contacts(core: &CrmCore) {
        core.db.conn.execute_batch(
            "INSERT INTO contacts(id, first_name, last_name, org_name, phone, email, notes,
                                  created_at, updated_at, deleted_at) VALUES
                ('c1', ' Ada ', 'Lovelace', '', '+1234', 'private@example.test', 'Private', '', '', NULL),
                ('c2', '', '', 'Depot', '555', '', '', '', '', NULL),
                ('archived', 'Archived', '', '', '', '', '', '', '', '2026-01-01');",
        ).unwrap();
    }

    fn log(contact_id: &str) -> Value {
        json!({
            "id": Uuid::new_v4().to_string(), "contactId": contact_id,
            "type": "whatsapp", "title": "  Checked the delivery  ", "notes": "Line 1\nLine 2",
            "at": "2026-12-27T13:14:15.123Z"
        })
    }

    fn packet(core: &CrmCore, logs: Vec<Value>) -> Value {
        json!({ "format": LOGS_FORMAT, "workspaceId": core.device_id(), "logs": logs })
    }

    fn import(core: &mut CrmCore, json: &Value) -> CrmResult<PocketImportResult> {
        core.import_pocket_logs(serde_json::from_value(json.clone()).unwrap())
    }

    fn preview(core: &CrmCore, json: &Value) -> CrmResult<Vec<PocketContact>> {
        core.preview_pocket_logs(&serde_json::from_value(json.clone()).unwrap())
    }

    fn write_counts(core: &CrmCore) -> [i64; 4] {
        [
            "activities",
            "activity_links",
            "audit_log",
            "sync_changelog",
        ]
        .map(|table| {
            core.db
                .conn
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap()
        })
    }

    #[test]
    fn pocket_snapshot_projects_active_contacts_and_pending_links_without_duplicate_pairs() {
        let workspace = Workspace::new();
        let core = workspace.open();
        make_contacts(&core);
        core.db
            .conn
            .execute_batch(
                "INSERT INTO activities(id, title, description, contact_id, due_date, completed,
                                    created_at, updated_at, deleted_at) VALUES
                ('a1', 'Due first', 'Private', 'c1', '2027-01-01', 0, '', '', NULL),
                ('a2', 'Later', 'Private', NULL, NULL, 0, '', '', NULL),
                ('a3', 'Hidden', '', 'c2', '2027-01-01', 1, '', '', NULL),
                ('a4', 'Hidden', '', 'c2', '2027-01-01', 0, '', '', '2026-01-01'),
                ('a5', 'Hidden', '', NULL, '2027-01-01', 0, '', '', NULL),
                ('a6', 'Hidden', '', 'archived', '2027-01-01', 0, '', '', NULL);
             INSERT INTO activity_links(id, activity_id, entity_type, entity_id, created_at,
                                        device_id, deleted_at) VALUES
                ('l1', 'a1', 'contact', 'c1', '', '', NULL),
                ('l2', 'a1', 'contact', 'c2', '', '', NULL),
                ('l3', 'a2', 'contact', 'c1', '', '', NULL),
                ('l4', 'a5', 'contact', 'c2', '', '', '2026-01-01');",
            )
            .unwrap();

        let snapshot = core
            .get_pocket_snapshot(&["c1".into(), "c2".into()])
            .unwrap();
        assert_eq!(
            serde_json::to_value(snapshot).unwrap(),
            json!({
                "format": SNAPSHOT_FORMAT, "workspaceId": core.device_id(),
                "contacts": [
                    {"id": "c1", "name": "Ada Lovelace", "phone": "+1234"},
                    {"id": "c2", "name": "Depot", "phone": "555"}
                ],
                "activities": [
                    {"title": "Due first", "contactId": "c1", "dueDate": "2027-01-01"},
                    {"title": "Due first", "contactId": "c2", "dueDate": "2027-01-01"},
                    {"title": "Later", "contactId": "c1", "dueDate": null}
                ]
            })
        );
        for ids in [
            vec!["missing".into()],
            vec!["archived".into()],
            vec!["c1".into(); 2],
        ] {
            assert!(core.get_pocket_snapshot(&ids).is_err());
        }
    }

    #[test]
    fn pocket_snapshot_caps_contacts_activities_and_packet_bytes() {
        let workspace = Workspace::new();
        let core = workspace.open();
        core.db.conn.execute_batch(
            "CREATE TEMP TABLE num (i INTEGER PRIMARY KEY);
             WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<51)
             INSERT INTO num SELECT i FROM seq;
             INSERT INTO contacts(id, created_at, updated_at)
             SELECT 'contact-' || i, '', '' FROM num WHERE i<=26;
             INSERT INTO activities(id, title, contact_id, created_at, updated_at)
             SELECT printf('activity-%02d', i), printf('Task %02d', i), 'contact-1', '', '' FROM num;",
        ).unwrap();
        let ids = (1..=26)
            .map(|id| format!("contact-{id}"))
            .collect::<Vec<_>>();
        let snapshot = core.get_pocket_snapshot(&ids[..25]).unwrap();
        assert_eq!(snapshot.contacts.len(), 25);
        assert_eq!(snapshot.activities.len(), 50);
        assert_eq!(snapshot.activities[49].title, "Task 50");
        assert!(core.get_pocket_snapshot(&ids).is_err());
        core.db
            .conn
            .execute(
                "UPDATE contacts SET phone = ?1 WHERE id = 'contact-1'",
                ["a".repeat(MAX_PACKET_BYTES)],
            )
            .unwrap();
        assert!(core
            .get_pocket_snapshot(&ids[..1])
            .unwrap_err()
            .to_string()
            .contains("256 KiB"));
    }

    #[test]
    fn pocket_snapshot_uses_the_pending_index_for_a_long_completed_history() {
        use rusqlite::StatementStatus;

        let workspace = Workspace::new();
        let core = workspace.open();
        make_contacts(&core);
        let conn = &core.db.conn;
        conn.execute_batch(
            "CREATE TEMP TABLE num (i INTEGER PRIMARY KEY);
             WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<10000)
             INSERT INTO num SELECT i FROM seq;
             INSERT INTO activities(id, contact_id, completed, created_at, updated_at)
             SELECT 'done-' || i, 'c1', 1, '', '' FROM num;
             INSERT INTO activities(id, title, contact_id, due_date, created_at, updated_at) VALUES
                ('a1', 'A', 'c1', '2027-01-01', '', ''), ('a2', 'B', NULL, NULL, '', '');
             INSERT INTO activity_links(id, activity_id, entity_type, entity_id, created_at, device_id)
             SELECT 'link-' || i, 'done-' || i, 'contact', 'c1', '', '' FROM num;
             INSERT INTO activity_links(id, activity_id, entity_type, entity_id, created_at, device_id)
             VALUES ('l1', 'a1', 'contact', 'c1', '', ''), ('l2', 'a2', 'contact', 'c1', '', '');
             ANALYZE;",
        ).unwrap();
        let ids = ["c1".into()];
        let ids_json = serde_json::to_string(&ids).unwrap();
        assert!(prefer_pending_index(conn, &ids_json).unwrap());
        let mut statement = conn.prepare(POCKET_PENDING_FIRST_SQL).unwrap();
        let titles = statement
            .query_map(params![ids_json, MAX_ACTIVITIES], |row| {
                row.get::<_, String>(0)
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(titles, ["A", "B"]);
        assert!(statement.get_status(StatementStatus::VmStep) < 500);
        let from_pending = core.get_pocket_snapshot(&ids).unwrap().activities;
        drop(statement);

        conn.execute(
            "INSERT INTO activities(id, contact_id, created_at, updated_at)
             SELECT 'unrelated-' || i, 'c2', '', '' FROM num WHERE i<=?1",
            [MAX_INDEX_PROBE_ROWS + 1],
        )
        .unwrap();
        assert!(!prefer_pending_index(conn, &ids_json).unwrap());
        let from_history = core.get_pocket_snapshot(&ids).unwrap().activities;
        assert_eq!(
            serde_json::to_value(from_pending).unwrap(),
            serde_json::to_value(from_history).unwrap()
        );
    }

    #[test]
    fn pocket_log_import_validates_shape_content_and_workspace_before_writing() {
        let workspace = Workspace::new();
        let mut core = workspace.open();
        make_contacts(&core);
        let entry = log("c1");
        let base = packet(&core, vec![entry.clone()]);
        let before = write_counts(&core);

        for (field, value) in [
            ("type", json!("meeting")),
            ("at", json!(null)),
            ("unexpected", json!("extra")),
        ] {
            let mut raw = base.clone();
            raw["logs"][0][field] = value;
            assert!(serde_json::from_value::<PocketLogs>(raw).is_err());
        }
        let mut extra = base.clone();
        extra["unexpected"] = json!(true);
        assert!(serde_json::from_value::<PocketLogs>(extra).is_err());

        for (field, value) in [
            ("id", json!("not-a-uuid")),
            ("id", json!("aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa")),
            ("id", json!("aaaaaaaa-aaaa-4aaa-7aaa-aaaaaaaaaaaa")),
            ("contactId", json!(" c1 ")),
            ("contactId", json!("archived")),
            ("contactId", json!("missing")),
            ("title", json!("   ")),
            ("title", json!("é".repeat(121))),
            ("title", json!("bad\u{0}title")),
            ("notes", json!("界".repeat(1001))),
            ("notes", json!("bad\u{0}notes")),
            ("at", json!("2026-12-27")),
            ("at", json!("2026-12-27T14:14:15+01:00")),
            ("at", json!("2026-12-32T13:14:15Z")),
        ] {
            let mut raw = base.clone();
            raw["logs"][0][field] = value;
            assert!(import(&mut core, &raw).is_err(), "accepted invalid {field}");
        }
        for (field, value) in [
            ("format", json!(SNAPSHOT_FORMAT)),
            ("workspaceId", json!("elsewhere")),
        ] {
            let mut raw = base.clone();
            raw[field] = value;
            assert!(import(&mut core, &raw).is_err());
        }

        let mut duplicate = entry.clone();
        duplicate["id"] = json!(entry["id"].as_str().unwrap().to_uppercase());
        let duplicates = packet(&core, vec![entry.clone(), duplicate]);
        assert!(import(&mut core, &duplicates).is_err());
        let many = packet(&core, (0..=MAX_LOGS).map(|_| log("c1")).collect());
        assert!(import(&mut core, &many).is_err());
        let mut large = base;
        large["logs"][0]["notes"] = json!("a".repeat(MAX_PACKET_BYTES));
        assert!(import(&mut core, &large)
            .unwrap_err()
            .to_string()
            .contains("256 KiB"));
        let invalid_contact = packet(&core, vec![entry, log("archived")]);
        assert!(import(&mut core, &invalid_contact).is_err());
        assert_eq!(write_counts(&core), before);
    }

    #[test]
    fn pocket_log_preview_reads_current_contacts_without_loading_activities_or_writing() {
        let workspace = Workspace::new();
        let mut core = workspace.open();
        make_contacts(&core);
        let raw = packet(&core, vec![log("c2"), log("c1"), log("c2")]);
        core.db
            .conn
            .execute(
                "UPDATE contacts SET first_name = 'New', phone = '123' WHERE id = 'c1'",
                [],
            )
            .unwrap();
        core.db
            .conn
            .execute(
                "INSERT INTO activities(id, title, contact_id, created_at, updated_at)
             VALUES ('activity-1', ?1, 'c1', '', '')",
                ["a".repeat(MAX_PACKET_BYTES)],
            )
            .unwrap();
        let before = write_counts(&core);
        assert!(core
            .get_pocket_snapshot(&["c1".into(), "c2".into()])
            .is_err());
        let contacts = preview(&core, &raw).unwrap();
        assert_eq!(
            serde_json::to_value(contacts).unwrap(),
            json!([
                { "id": "c2", "name": "Depot", "phone": "555" },
                { "id": "c1", "name": "New Lovelace", "phone": "123" }
            ])
        );
        assert_eq!(write_counts(&core), before);

        let mut wrong_workspace = raw.clone();
        wrong_workspace["workspaceId"] = json!("elsewhere");
        for error in [
            preview(&core, &wrong_workspace).unwrap_err(),
            import(&mut core, &wrong_workspace).unwrap_err(),
        ] {
            assert!(
                matches!(error, CrmError::InvalidInput(message) if message == POCKET_WRONG_WORKSPACE)
            );
        }
        core.db
            .conn
            .execute(
                "UPDATE contacts SET deleted_at = '2027-01-01' WHERE id = 'c1'",
                [],
            )
            .unwrap();
        assert!(preview(&core, &raw).is_err());
        assert!(import(&mut core, &raw).is_err());
        assert_eq!(write_counts(&core), before);
    }

    #[test]
    fn pocket_log_preview_and_import_enforce_log_and_distinct_contact_limits() {
        let workspace = Workspace::new();
        let mut core = workspace.open();
        core.db
            .conn
            .execute_batch(
                "WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<26)
             INSERT INTO contacts(id, created_at, updated_at)
             SELECT 'contact-' || i, '', '' FROM seq;",
            )
            .unwrap();
        let empty = packet(&core, Vec::new());
        let too_many_contacts = packet(
            &core,
            (1..=26).map(|id| log(&format!("contact-{id}"))).collect(),
        );
        let too_many_logs = packet(&core, (0..=50).map(|_| log("contact-1")).collect());
        let before = write_counts(&core);
        for raw in [empty, too_many_contacts, too_many_logs] {
            assert!(preview(&core, &raw).is_err());
            assert!(import(&mut core, &raw).is_err());
        }
        assert_eq!(write_counts(&core), before);
        let allowed = packet(
            &core,
            (0..50)
                .map(|id| log(&format!("contact-{}", id % 25 + 1)))
                .collect(),
        );
        assert_eq!(preview(&core, &allowed).unwrap().len(), 25);
        assert_eq!(
            import(&mut core, &allowed).unwrap(),
            PocketImportResult {
                created: 50,
                skipped: 0
            }
        );
    }

    #[test]
    fn pocket_log_import_preserves_history_and_skips_replay_after_delete_and_reopen() {
        let workspace = Workspace::new();
        let mut core = workspace.open();
        make_contacts(&core);
        let packet = packet(&core, vec![log("c1")]);
        let result = import(&mut core, &packet).unwrap();
        assert_eq!(
            result,
            PocketImportResult {
                created: 1,
                skipped: 0
            }
        );
        let [activity] = core.list_activities().unwrap().try_into().unwrap();
        assert_eq!(activity.activity_type, "whatsapp");
        assert_eq!(activity.title, "Checked the delivery");
        assert_eq!(activity.description, "Line 1\nLine 2");
        assert_eq!(
            activity.due_date.as_deref(),
            Some("2026-12-27T13:14:15.123Z")
        );
        assert!(activity.completed);
        let links = core.list_activity_links(&activity.id).unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].entity_id, "c1");
        let (activity_audit, activity_sync): (u32, u32) = core
            .db
            .conn
            .query_row(
                "SELECT (SELECT count(*) FROM audit_log WHERE entity_id = ?1
                        AND action IN ('create', 'mark_complete')),
                    (SELECT count(*) FROM sync_changelog WHERE entity_id = ?1
                        AND field_name IN ('__create__', 'completed'))",
                [&activity.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!((activity_audit, activity_sync), (2, 2));

        let before = write_counts(&core);
        assert_eq!(
            import(&mut core, &packet).unwrap(),
            PocketImportResult {
                created: 0,
                skipped: 1
            }
        );
        assert_eq!(write_counts(&core), before);
        core.delete_activity(&activity.id).unwrap();
        drop(core);
        let mut core = workspace.open();
        let before = write_counts(&core);
        assert_eq!(
            import(&mut core, &packet).unwrap(),
            PocketImportResult {
                created: 0,
                skipped: 1
            }
        );
        assert_eq!(write_counts(&core), before);
        assert!(core.list_activities().unwrap().is_empty());
    }

    #[test]
    fn pocket_log_import_rolls_back_activity_links_audit_and_sync_on_second_write_failure() {
        let workspace = Workspace::new();
        let mut core = workspace.open();
        make_contacts(&core);
        let first = log("c1");
        let mut second = log("c2");
        second["title"] = json!("Force rollback");
        let packet = packet(&core, vec![first, second]);
        core.db
            .conn
            .execute_batch(
                "CREATE TRIGGER reject_pocket_activity BEFORE INSERT ON activities
             WHEN NEW.title = 'Force rollback'
             BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END;",
            )
            .unwrap();
        let before = write_counts(&core);
        assert!(import(&mut core, &packet).is_err());
        assert_eq!(write_counts(&core), before);
        core.db
            .conn
            .execute_batch("DROP TRIGGER reject_pocket_activity")
            .unwrap();
        assert_eq!(
            import(&mut core, &packet).unwrap(),
            PocketImportResult {
                created: 2,
                skipped: 0
            }
        );
    }
}
