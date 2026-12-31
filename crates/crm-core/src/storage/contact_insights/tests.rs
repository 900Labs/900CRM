use std::{fs, path::PathBuf, time::Instant};

use rusqlite::{Params, StatementStatus};

use super::*;
use crate::{utils::uuid::new_uuid, CrmCore};

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("900crm-contact-insights-{}", new_uuid())))
    }

    fn open(&self) -> CrmCore {
        CrmCore::open(&self.0).unwrap()
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn contact_insights_preserve_direct_and_linked_pending_rows_and_sort_keys() {
    let workspace = Workspace::new();
    let core = workspace.open();
    core.db
        .conn
        .execute_batch(
            "INSERT INTO contacts (id, created_at, updated_at) VALUES
             ('a', '2026-07-14', '2026-07-14'), ('b', '2026-07-14', '2026-07-14'),
             ('c', '2026-07-14', '2026-07-14'), ('outside', '2026-07-14', '2026-07-14');

             INSERT INTO deals (id, contact_id, stage, created_at, updated_at, deleted_at) VALUES
             ('primary-a', 'a', 'Qualified', '2026-07-14', '2026-07-14', NULL),
             ('second-a', 'a', 'Proposal', '2026-07-14', '2026-07-14', NULL),
             ('closed-a', 'a', 'Closed Lost', '2026-07-14', '2026-07-14', NULL),
             ('closed-b', 'b', '  CLOSEDWON' || char(160), '2026-07-14', '2026-07-14', NULL),
             ('closed-c', 'c', ' closedlost ', '2026-07-14', '2026-07-14', NULL),
             ('archived-b', 'b', 'Lead', '2026-07-14', '2026-07-14', '2026-07-15'),
             ('outside-deal', 'outside', 'Lead', '2026-07-14', '2026-07-14', NULL);

             INSERT INTO deal_contacts (id, deal_id, contact_id, created_at, device_id) VALUES
             ('secondary-b', 'primary-a', 'b', '2026-07-14', 'synthetic');

             INSERT INTO activities
                 (id, title, contact_id, due_date, created_at, updated_at, completed, deleted_at)
             VALUES
             ('early', 'Direct only', 'a', '2026-07-14', '2026-07-12', '2026-07-13', 0, NULL),
             ('same-a', 'Linked only', NULL, '2026-07-15', '2026-07-13', '2026-07-13', 0, NULL),
             ('same-b', 'Shared activity', 'a', '2026-07-15', '2026-07-13', '2026-07-13', 0, NULL),
             ('same-c', 'Older creation', 'c', '2026-07-15', '2026-07-12', '2026-07-14', 0, NULL),
             ('unscheduled', 'Unscheduled', 'b', NULL, '2026-07-14', '2026-07-14', 0, NULL),
             ('completed', 'Complete', 'a', '2026-07-13', '2026-07-13', '2026-07-13', 1, NULL),
             ('archived', 'Archived', 'a', '2026-07-13', '2026-07-13', '2026-07-13', 0, '2026-07-14'),
             ('archived-link', 'Archived link only', NULL, '2026-07-13', '2026-07-13', '2026-07-13', 0, NULL),
             ('other-kind', 'Deal link only', NULL, '2026-07-13', '2026-07-13', '2026-07-13', 0, NULL),
             ('outside-activity', 'Outside requested IDs', 'outside', '2026-07-13', '2026-07-13', '2026-07-13', 0, NULL);

             INSERT INTO activity_links (id, activity_id, entity_type, entity_id, created_at, device_id, deleted_at)
             VALUES
             ('linked-only', 'same-a', 'contact', 'b', '2026-07-13', 'synthetic', NULL),
             ('mirror', 'same-b', 'contact', 'a', '2026-07-13', 'synthetic', NULL),
             ('shared', 'same-b', 'contact', 'b', '2026-07-13', 'synthetic', NULL),
             ('old-mirror', 'same-b', 'contact', 'a', '2026-07-13', 'synthetic', '2026-07-14'),
             ('complete-link', 'completed', 'contact', 'b', '2026-07-13', 'synthetic', NULL),
             ('inactive-activity', 'archived', 'contact', 'b', '2026-07-13', 'synthetic', NULL),
             ('inactive-link', 'archived-link', 'contact', 'b', '2026-07-13', 'synthetic', '2026-07-14'),
             ('non-contact', 'other-kind', 'deal', 'b', '2026-07-13', 'synthetic', NULL);",
        )
        .unwrap();

    let contact_ids = ["b", "a", "b", "c", "missing\"id"].map(str::to_owned);
    let first = core.list_contact_insights(&contact_ids, None, 3).unwrap();
    let second = continue_insights(&core, &contact_ids, &first, 3);
    let third = continue_insights(&core, &contact_ids, &second, 3);
    let last = continue_insights(&core, &contact_ids, &third, 3);
    assert_eq!(first.open_deal_contact_ids, ["a"]);
    assert!(second.open_deal_contact_ids.is_empty());
    assert!(last.next_cursor.is_none());
    let mut pending = [first.pending, second.pending, third.pending, last.pending]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();
    pending.sort_unstable_by(|left, right| {
        left.due_date
            .is_none()
            .cmp(&right.due_date.is_none())
            .then_with(|| left.due_date.cmp(&right.due_date))
            .then_with(|| right.created_at.cmp(&left.created_at))
            .then_with(|| left.activity_id.cmp(&right.activity_id))
            .then_with(|| left.contact_id.cmp(&right.contact_id))
    });
    let rows = pending
        .iter()
        .map(|row| {
            (
                row.contact_id.as_str(),
                row.activity_id.as_str(),
                row.title.as_str(),
                row.due_date.as_deref(),
            )
        })
        .collect::<Vec<_>>();
    assert_eq!(
        rows,
        [
            ("a", "early", "Direct only", Some("2026-07-14")),
            ("b", "same-a", "Linked only", Some("2026-07-15")),
            ("a", "same-b", "Shared activity", Some("2026-07-15")),
            ("b", "same-b", "Shared activity", Some("2026-07-15")),
            ("c", "same-c", "Older creation", Some("2026-07-15")),
            ("b", "unscheduled", "Unscheduled", None),
        ]
    );
    assert_eq!(
        serde_json::to_value(&pending[0]).unwrap(),
        serde_json::json!({
            "contact_id": "a", "activity_id": "early", "title": "Direct only", "due_date": "2026-07-14",
            "created_at": "2026-07-12",
        })
    );
}

#[test]
fn contact_insights_bound_ids_and_page_size() {
    let workspace = Workspace::new();
    let core = workspace.open();
    assert_eq!(
        core.list_contact_insights(&[], None, 500).unwrap(),
        ContactListInsights::default()
    );
    let contact_ids = vec!["same-id".to_owned(); 100];
    assert_eq!(
        core.list_contact_insights(&contact_ids, None, 500).unwrap(),
        ContactListInsights::default()
    );
    for limit in [0, 501] {
        assert!(matches!(
            core.list_contact_insights(&contact_ids, None, limit),
            Err(CrmError::InvalidInput(_))
        ));
    }
    let oversized_ids = vec!["same-id".to_owned(); 101];
    assert!(matches!(
        core.list_contact_insights(&oversized_ids, None, 500),
        Err(CrmError::InvalidInput(_))
    ));
}

#[test]
fn contact_insights_validate_cursors_and_resume_negative_rowids() {
    let workspace = Workspace::new();
    let core = workspace.open();
    core.db.conn.execute_batch(
        "INSERT INTO contacts (id, created_at, updated_at) VALUES
          ('busy', '2026-07-14', '2026-07-14'), ('empty', '2026-07-14', '2026-07-14');
         INSERT INTO activities (rowid, id, contact_id, created_at, updated_at) VALUES
          (-9223372036854775808, 'min-direct', 'busy', '2026-07-14', '2026-07-14'),
          (-2, 'negative-direct', 'busy', '2026-07-14', '2026-07-14'),
          (-1, 'min-link', NULL, '2026-07-14', '2026-07-14'),
          (0, 'max-link', NULL, '2026-07-14', '2026-07-14');
         INSERT INTO activity_links (rowid, id, activity_id, entity_type, entity_id, created_at, device_id) VALUES
          (-9223372036854775808, 'first-link', 'min-link', 'contact', 'busy', '2026-07-14', 'synthetic'),
          (9223372036854775807, 'last-link', 'max-link', 'contact', 'busy', '2026-07-14', 'synthetic');",
    ).unwrap();
    let contact_ids = ["busy", "empty"].map(str::to_owned);
    let first = core.list_contact_insights(&contact_ids, None, 1).unwrap();
    assert_eq!(first.pending[0].activity_id, "min-direct");
    let cursor = first.next_cursor.as_deref().unwrap();
    let reordered_ids = ["empty", "busy", "empty"].map(str::to_owned);
    let second = continue_insights(&core, &reordered_ids, &first, 1);
    assert_eq!(second.pending[0].activity_id, "negative-direct");
    let third = continue_insights(&core, &contact_ids, &second, 1);
    assert_eq!(third.pending[0].activity_id, "min-link");
    let fourth = continue_insights(&core, &contact_ids, &third, 1);
    assert_eq!(fourth.pending[0].activity_id, "max-link");
    let last = continue_insights(&core, &contact_ids, &fourth, 1);
    assert_eq!(last, ContactListInsights::default());

    let (version, hash, position): (u8, &str, ActivityCursor) =
        serde_json::from_str(cursor).unwrap();
    let invalid_cursors = [
        "garbage".to_owned(),
        "x".repeat(257),
        serde_json::to_string(&(version + 1, hash, position)).unwrap(),
        serde_json::to_string(&(
            version,
            hash,
            ActivityCursor {
                contact_index: 2,
                ..position
            },
        ))
        .unwrap(),
        serde_json::to_string(&(
            version,
            hash,
            ActivityCursor {
                after_rowid: None,
                ..position
            },
        ))
        .unwrap(),
    ];
    for invalid in &invalid_cursors {
        assert!(matches!(
            core.list_contact_insights(&contact_ids, Some(invalid), 1),
            Err(CrmError::InvalidInput(_))
        ));
    }
    assert!(matches!(
        core.list_contact_insights(&contact_ids[..1], Some(cursor), 1),
        Err(CrmError::InvalidInput(_))
    ));
}

#[test]
fn contact_insights_large_workspace_avoids_unrelated_rows() {
    let workspace = Workspace::new();
    let core = workspace.open();
    let conn = &core.db.conn;
    let visible_ids = (0..50)
        .map(|id| format!("contact-{id:04}"))
        .collect::<Vec<_>>();
    let ids_json = serde_json::to_string(&visible_ids).unwrap();
    conn.execute_batch(
        "WITH RECURSIVE numbers(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM numbers WHERE i < 49)
         INSERT INTO contacts (id, created_at, updated_at)
         SELECT printf('contact-%04d', i), '2026-07-14', '2026-07-14' FROM numbers;

         INSERT INTO deals (id, contact_id, stage, created_at, updated_at)
         VALUES ('visible-deal', 'contact-0049', 'Lead', '2026-07-14', '2026-07-14');

         WITH RECURSIVE numbers(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM numbers WHERE i < 619)
         INSERT INTO activities (id, contact_id, title, due_date, created_at, updated_at)
         SELECT printf('visible-%04d', i), printf('contact-%04d', i % 50), 'Visible pending',
             '2026-07-15', '2026-07-14', '2026-07-14'
         FROM numbers;

         INSERT INTO activity_links (id, activity_id, entity_type, entity_id, created_at, device_id)
         VALUES ('same-visible', 'visible-0000', 'contact', 'contact-0000', '2026-07-14', 'synthetic'),
                ('linked-visible', 'visible-0000', 'contact', 'contact-0001', '2026-07-14', 'synthetic');",
    )
    .unwrap();

    let first = core.list_contact_insights(&visible_ids, None, 500).unwrap();
    let second = continue_insights(&core, &visible_ids, &first, 500);
    assert_eq!(first.open_deal_contact_ids, ["contact-0049"]);
    assert_eq!(first.pending.len(), 499);
    assert_eq!(second.pending.len(), 122);
    assert!(second.next_cursor.is_none());

    let activity_params = params!["contact-0000", 500, 0];
    let initial_direct_steps = query_steps(conn, DIRECT_QUERIES.1, activity_params);
    let initial_link_steps = query_steps(conn, LINKED_QUERIES.1, activity_params);
    let open_deal_sql = open_deal_contacts_sql();
    let initial_deal_steps = query_steps(conn, &open_deal_sql, [&ids_json]);

    let tx = conn.unchecked_transaction().unwrap();
    tx.execute_batch(
        "WITH RECURSIVE numbers(i) AS (SELECT 50 UNION ALL SELECT i + 1 FROM numbers WHERE i < 9999)
         INSERT INTO contacts (id, created_at, updated_at)
         SELECT printf('contact-%04d', i), '2026-07-14', '2026-07-14' FROM numbers;

         WITH RECURSIVE numbers(i) AS (SELECT 50 UNION ALL SELECT i + 1 FROM numbers WHERE i < 4049)
         INSERT INTO deals (id, contact_id, stage, created_at, updated_at)
         SELECT printf('unrelated-deal-%04d', i), printf('contact-%04d', i), 'Lead',
             '2026-07-14', '2026-07-14' FROM numbers;

         WITH RECURSIVE numbers(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM numbers WHERE i < 49999)
         INSERT INTO activities (id, contact_id, title, due_date, created_at, updated_at)
         SELECT printf('unrelated-%05d', i), printf('contact-%04d', 50 + i % 9950), 'Unrelated',
             '2026-07-13', '2026-07-13', '2026-07-13' FROM numbers;

         INSERT INTO activity_links (id, activity_id, entity_type, entity_id, created_at, device_id)
         SELECT id || '-link', id, 'contact', contact_id, '2026-07-13', 'synthetic'
         FROM activities WHERE id LIKE 'unrelated-%';

         ANALYZE;",
    )
    .unwrap();
    tx.commit().unwrap();

    let started = Instant::now();
    assert_eq!(
        core.list_contact_insights(&visible_ids, None, 500).unwrap(),
        first
    );
    assert_eq!(continue_insights(&core, &visible_ids, &first, 500), second);
    let page_elapsed = started.elapsed();

    let direct_plan = query_plan(conn, DIRECT_QUERIES.1, activity_params);
    assert_keyset_plan(&direct_plan, "idx_activities_contact_id");
    let link_plan = query_plan(conn, LINKED_QUERIES.1, activity_params);
    assert_keyset_plan(&link_plan, "idx_activity_links_active_entity");
    assert!(
        link_plan.contains("SEARCH activity") && link_plan.contains("(id=?)"),
        "{link_plan}"
    );
    let deal_plan = query_plan(conn, &open_deal_sql, [&ids_json]);
    assert!(
        deal_plan.contains("USING INDEX idx_deals_contact_id (contact_id=?)"),
        "{deal_plan}"
    );

    let direct_steps = query_steps(conn, DIRECT_QUERIES.1, activity_params);
    let link_steps = query_steps(conn, LINKED_QUERIES.1, activity_params);
    let deal_steps = query_steps(conn, &open_deal_sql, [&ids_json]);
    println!(
        "Contact insights on 10,000 contacts, 4,001 deals and 50,620 activities: \
         two pages in {page_elapsed:?}, direct VM steps {initial_direct_steps} -> {direct_steps}, \
         link VM steps {initial_link_steps} -> {link_steps}, deal VM steps {initial_deal_steps} -> {deal_steps}\n\
         {direct_plan}\n{link_plan}\n{deal_plan}"
    );
    assert!(direct_steps <= initial_direct_steps * 2 + 100);
    assert!(link_steps <= initial_link_steps * 2 + 100);
    assert!(deal_steps <= initial_deal_steps * 2 + 100);
}

#[test]
fn contact_insights_bound_pages_for_a_dense_contact() {
    let workspace = Workspace::new();
    let core = workspace.open();
    let conn = &core.db.conn;
    conn.execute_batch(
        "INSERT INTO contacts (id, created_at, updated_at) VALUES ('busy', '2026-07-14', '2026-07-14');

         WITH RECURSIVE numbers(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM numbers WHERE i < 12000)
         INSERT INTO activities (rowid, id, contact_id, title, created_at, updated_at, completed)
         SELECT i, printf('direct-%05d', i), 'busy', 'Direct', '2026-07-14', '2026-07-14', i <= 6000
         FROM numbers;

         WITH RECURSIVE numbers(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM numbers WHERE i < 12000)
         INSERT INTO activities (id, title, created_at, updated_at)
         SELECT printf('linked-%05d', i), 'Linked', '2026-07-14', '2026-07-14' FROM numbers;

         INSERT INTO activity_links (rowid, id, activity_id, entity_type, entity_id, created_at, device_id)
         SELECT rowid - 12000, id || '-link', id, 'contact', 'busy', '2026-07-14', 'synthetic'
         FROM activities WHERE id LIKE 'linked-%';

         ANALYZE;",
    )
    .unwrap();

    let contact_ids = ["busy".to_owned()];
    let mut page = core.list_contact_insights(&contact_ids, None, 500).unwrap();
    assert!(page.pending.is_empty());
    assert!(page.next_cursor.is_some());
    let mut pages = 1;
    let mut direct = 6001;
    let mut linked = 1;
    while page.next_cursor.is_some() {
        page = continue_insights(&core, &contact_ids, &page, 500);
        pages += 1;
        assert!(pages <= 49);
        assert!(page.pending.len() <= 500);
        for row in &page.pending {
            if direct <= 12000 {
                assert_eq!(row.activity_id, format!("direct-{direct:05}"));
                direct += 1;
            } else {
                assert_eq!(row.activity_id, format!("linked-{linked:05}"));
                linked += 1;
            }
        }
    }
    assert_eq!((direct, linked), (12001, 12001));

    let first_direct = query_steps(conn, DIRECT_QUERIES.0, params!["busy", 500]);
    let last_direct = query_steps(conn, DIRECT_QUERIES.1, params!["busy", 500, 11500]);
    let first_linked = query_steps(conn, LINKED_QUERIES.0, params!["busy", 500]);
    let last_linked = query_steps(conn, LINKED_QUERIES.1, params!["busy", 500, 11500]);
    println!(
        "Dense history: {pages} pages for 24,000 candidates, direct VM steps {first_direct} -> {last_direct}, \
         link VM steps {first_linked} -> {last_linked}"
    );
    assert!(last_direct <= first_direct * 2 + 100);
    assert!(last_linked <= first_linked * 2 + 100);
}

fn continue_insights(
    core: &CrmCore,
    contact_ids: &[String],
    page: &ContactListInsights,
    limit: u32,
) -> ContactListInsights {
    core.list_contact_insights(
        contact_ids,
        Some(page.next_cursor.as_deref().unwrap()),
        limit,
    )
    .unwrap()
}

fn assert_keyset_plan(plan: &str, index: &str) {
    assert!(plan.contains(index), "{plan}");
    assert!(plan.contains("rowid>?"), "{plan}");
    assert!(!plan.contains("TEMP B-TREE"), "{plan}");
}

fn query_plan(conn: &Connection, sql: &str, params: impl Params) -> String {
    let mut statement = conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
    let plan = statement
        .query_map(params, |row| row.get::<_, String>(3))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    plan.join("\n")
}

fn query_steps(conn: &Connection, sql: &str, params: impl Params) -> i32 {
    let mut statement = conn.prepare(sql).unwrap();
    {
        let mut rows = statement.query(params).unwrap();
        while rows.next().unwrap().is_some() {}
    }
    statement.get_status(StatementStatus::VmStep)
}
