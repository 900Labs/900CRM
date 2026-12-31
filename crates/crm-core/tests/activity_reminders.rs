use std::{fs, path::PathBuf};

use chrono::{Duration, Local, TimeZone};
use crm_core::{storage::db::Database, CrmCore};
use rusqlite::{params, Connection};

struct Workspace(PathBuf);

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn reminder_window_crosses_local_midnight_with_only_pending_timed_rows() {
    let workspace =
        Workspace(std::env::temp_dir().join(format!("900crm-reminders-{}", uuid::Uuid::new_v4())));
    let core = CrmCore::open(&workspace.0).unwrap();
    let conn = Connection::open(workspace.0.join(Database::database_filename())).unwrap();
    let midnight = Local
        .with_ymd_and_hms(2026, 7, 14, 0, 0, 0)
        .single()
        .unwrap();
    let after = midnight - Duration::minutes(5);
    let before = midnight + Duration::minutes(15);
    conn.execute(
        "WITH fixtures (id, due_date, completed, deleted_at) AS (VALUES
            ('window-start', ?1, 0, NULL),
            ('all-day', '2026-07-14', 0, NULL),
            ('midnight', ?2, 0, NULL),
            ('completed', ?2, 1, NULL),
            ('deleted', ?2, 0, ?1),
            ('next-day', '2026-07-14T00:05', 0, NULL),
            ('no-due-date', NULL, 0, NULL),
            ('invalid-due-date', 'not-a-due-date', 0, NULL),
            ('window-end', ?3, 0, NULL),
            ('after-window', ?4, 0, NULL)
        )
        INSERT INTO activities (id, title, activity_type, created_at, updated_at, due_date, completed, deleted_at)
        SELECT id, id, 'visit', ?1, ?1, due_date, completed, deleted_at FROM fixtures",
        params![
            after.to_rfc3339(),
            midnight.to_rfc3339(),
            before.to_rfc3339(),
            (before + Duration::milliseconds(1)).to_rfc3339(),
        ],
    )
    .unwrap();

    let reminders = core
        .list_reminder_activities_windowed(&after.to_rfc3339(), &before.to_rfc3339(), 10, 0)
        .unwrap();
    let ids = reminders
        .iter()
        .map(|row| row.id.as_str())
        .collect::<Vec<_>>();

    assert_eq!(ids, ["midnight", "next-day", "window-end"]);
}
