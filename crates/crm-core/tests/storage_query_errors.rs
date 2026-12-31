use std::{fs, path::PathBuf};

use crm_core::{
    errors::CrmError,
    storage::{dashboard, links, saved_views, sync, tags, Database},
    utils::uuid::new_uuid,
    CrmCore,
};
use rusqlite::Connection;

struct Workspace(PathBuf);

impl Workspace {
    fn open() -> (Self, CrmCore, Connection) {
        let workspace = Self(std::env::temp_dir().join(format!("900crm-queries-{}", new_uuid())));
        let core = CrmCore::open(&workspace.0).unwrap();
        let conn = Connection::open(workspace.0.join(Database::database_filename())).unwrap();
        (workspace, core, conn)
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn dashboard_returns_a_database_error_for_bad_rows_and_missing_tables() {
    let (_workspace, core, conn) = Workspace::open();
    conn.execute(
        "INSERT INTO deals (id, currency, created_at, updated_at)
         VALUES ('bad-currency', x'FF', '2026-04-03', '2026-04-03')",
        [],
    )
    .unwrap();
    assert!(matches!(
        dashboard::get_pipeline_value_by_currency(&conn),
        Err(CrmError::Database(_))
    ));

    conn.execute_batch("DELETE FROM deals; DROP TABLE organizations;")
        .unwrap();
    assert!(matches!(
        core.get_dashboard_stats(),
        Err(CrmError::Database(_))
    ));
}

#[test]
fn pipeline_report_propagates_stage_history_query_errors() {
    let (_workspace, core, conn) = Workspace::open();
    conn.execute("DROP TABLE deal_stage_history", []).unwrap();
    assert!(matches!(
        core.get_pipeline_conversion_report(),
        Err(CrmError::Database(_))
    ));
}

#[test]
fn links_saved_views_and_tag_links_reject_bad_rows() {
    let (_workspace, _core, conn) = Workspace::open();
    conn.execute_batch(
        "INSERT INTO entity_links
             (id, entity_type, entity_id, title, kind, target, created_at, updated_at, device_id)
             VALUES ('link', 'contact', 'person', x'FF', 'url', 'https://example.test', '', '', '');
         INSERT INTO saved_views
             (id, entity_type, name, filters_json, created_at, updated_at, device_id)
             VALUES ('view', 'contact', x'FF', '{}', '', '', '');
         INSERT INTO contacts (id, created_at, updated_at) VALUES ('person', '', '');
         INSERT INTO tags (id, name, created_at) VALUES (x'FF', 'tag', '');
         INSERT INTO entity_tags (entity_type, entity_id, tag_id)
             VALUES ('contact', 'person', x'FF');",
    )
    .unwrap();
    assert!(matches!(
        links::list_links_for_entity(&conn, "contact", "person"),
        Err(CrmError::Database(_))
    ));
    assert!(matches!(
        saved_views::list_saved_views(&conn, "contact"),
        Err(CrmError::Database(_))
    ));
    assert!(matches!(
        tags::list_active_tag_links(&conn),
        Err(CrmError::Database(_))
    ));
}

#[test]
fn sync_status_counts_only_pending_rows_without_reading_payloads() {
    let (_workspace, core, conn) = Workspace::open();
    assert_eq!(core.get_sync_status().unwrap().pending_changes, 0);

    sync::record_change(&conn, "contact", "first", "name", None, Some("A"), "device").unwrap();
    sync::mark_changes_synced(&conn).unwrap();
    sync::record_change(
        &conn,
        "contact",
        "second",
        "name",
        None,
        Some("B"),
        "device",
    )
    .unwrap();
    conn.execute(
        "UPDATE sync_changelog SET new_value = x'FF' WHERE synced_at IS NULL",
        [],
    )
    .unwrap();

    assert!(sync::get_all_pending_changes(&conn).is_err());
    assert_eq!(core.get_sync_status().unwrap().pending_changes, 1);
}
