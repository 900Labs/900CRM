use std::{collections::BTreeMap, fs, path::PathBuf, time::Instant};

use chrono::{Duration, Local, TimeZone, Utc};
use crm_core::CrmCore;
use rusqlite::{params, Connection};

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("900crm-pagination-{}", uuid::Uuid::new_v4())))
    }

    fn open(&self) -> CrmCore {
        CrmCore::open(&self.0).unwrap()
    }

    fn fixture_connection(&self) -> Connection {
        Connection::open(self.0.join("900crm.db")).unwrap()
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn collect_windowed<T>(
    page_size: u32,
    mut load: impl FnMut(u32, u32) -> Vec<T>,
) -> (Vec<T>, usize) {
    let mut rows = Vec::new();
    let mut calls = 0;
    loop {
        let page = load(page_size, rows.len() as u32);
        calls += 1;
        let last = page.len() < page_size as usize;
        rows.extend(page);
        if last {
            return (rows, calls);
        }
    }
}

#[test]
fn pipeline_board_fixture_measures_deal_activity_and_link_windows() {
    const DEALS: u32 = 501;
    const UNRELATED_ACTIVITIES: u32 = 12_000;
    // Match the desktop Pipeline deal, ID batch, and related-result windows.
    const DEAL_PAGE: u32 = 500;
    const RELATIONSHIP_PAGE: u32 = 200;
    const ID_BATCH: usize = 200;

    let workspace = Workspace::new();
    let core = workspace.open();
    let mut conn = workspace.fixture_connection();
    let tx = conn.transaction().unwrap();
    tx.execute(
        "WITH RECURSIVE numbers(i) AS (
             SELECT 0 UNION ALL SELECT i + 1 FROM numbers WHERE i + 1 < ?1
         )
         INSERT INTO deals (id, title, value, currency, stage, created_at, updated_at)
         SELECT printf('deal-%04d', i), printf('Synthetic deal %04d', i), i + 1,
                CASE i % 2 WHEN 0 THEN 'USD' ELSE 'EUR' END,
                CASE i % 4 WHEN 0 THEN 'Lead' WHEN 1 THEN 'Qualified'
                           WHEN 2 THEN 'Closed Won' ELSE 'Closed Lost' END,
                '2026-07-14', '2026-07-14'
         FROM numbers",
        [DEALS],
    )
    .unwrap();
    tx.execute(
        "WITH RECURSIVE numbers(i) AS (
             SELECT 0 UNION ALL SELECT i + 1 FROM numbers WHERE i + 1 < ?1
         )
         INSERT INTO activities (id, title, due_date, created_at, updated_at)
         SELECT printf('unrelated-%05d', i), 'Unrelated activity', '2026-07-16',
                '2026-07-14', '2026-07-14'
         FROM numbers",
        [UNRELATED_ACTIVITIES],
    )
    .unwrap();
    tx.execute_batch(
        "INSERT INTO deals (id, title, value, created_at, updated_at, deleted_at)
         VALUES ('deleted-deal', 'Trashed deal', 1000000, '2026-07-14', '2026-07-14', '2026-07-15');

         INSERT INTO activities (id, title, deal_id, due_date, created_at, updated_at)
         SELECT id || '-legacy', 'Legacy activity', id, '2026-07-15', '2026-07-14', '2026-07-14'
         FROM deals WHERE deleted_at IS NULL
         UNION ALL
         SELECT id || '-link', 'Normalized activity', NULL, NULL, '2026-07-14', '2026-07-14'
         FROM deals WHERE deleted_at IS NULL
         UNION ALL
         SELECT id || '-both', 'Mirrored activity', id, '2026-07-16', '2026-07-14', '2026-07-14'
         FROM deals WHERE deleted_at IS NULL;

         INSERT INTO activities (id, title, deal_id, created_at, updated_at, deleted_at) VALUES
         ('shared-activity', 'Activity on two deals', 'deal-0000', '2026-07-14', '2026-07-14', NULL),
         ('deleted-activity', 'Trashed activity', 'deal-0000', '2026-07-14', '2026-07-14', '2026-07-15');

         INSERT INTO activity_links (id, activity_id, entity_type, entity_id, created_at, device_id)
         SELECT id || '-link', id || '-link', 'deal', id, '2026-07-14', 'synthetic'
         FROM deals WHERE deleted_at IS NULL
         UNION ALL
         SELECT id || '-both', id || '-both', 'deal', id, '2026-07-14', 'synthetic'
         FROM deals WHERE deleted_at IS NULL;

         INSERT INTO activity_links (id, activity_id, entity_type, entity_id, created_at, device_id,
                                     deleted_at) VALUES
         ('shared-link', 'shared-activity', 'deal', 'deal-0500', '2026-07-14', 'synthetic', NULL),
         ('deleted-activity-link', 'deleted-activity', 'deal', 'deal-0500',
          '2026-07-14', 'synthetic', NULL),
         ('deleted-link', 'unrelated-00000', 'deal', 'deal-0500',
          '2026-07-14', 'synthetic', '2026-07-15');",
    )
    .unwrap();
    tx.commit().unwrap();
    drop(conn);

    let started = Instant::now();
    let (deals, deal_calls) = collect_windowed(DEAL_PAGE, |limit, offset| {
        core.list_deals_windowed(Some(limit), offset).unwrap()
    });
    let deal_elapsed = started.elapsed();
    assert_eq!(deals.len(), DEALS as usize);
    assert_eq!(deals.last().unwrap().id, "deal-0500");
    let open_deals = deals
        .iter()
        .filter(|deal| matches!(deal.stage.as_str(), "Lead" | "Qualified"))
        .collect::<Vec<_>>();
    assert_eq!(open_deals.len(), 251);
    let mut open_totals = BTreeMap::new();
    for deal in open_deals {
        *open_totals.entry(deal.currency.as_str()).or_insert(0.0) += deal.value;
    }
    assert_eq!(
        open_totals,
        BTreeMap::from([("EUR", 31_250.0), ("USD", 31_626.0)])
    );
    let deal_ids = deals.into_iter().map(|deal| deal.id).collect::<Vec<_>>();

    let started = Instant::now();
    let mut activities = BTreeMap::new();
    let mut activity_calls = 0;
    let mut activity_rows = 0;
    for ids in deal_ids.chunks(ID_BATCH) {
        let (page, calls) = collect_windowed(RELATIONSHIP_PAGE, |limit, offset| {
            core.list_activities_for_deal_ids_windowed(ids, Some(limit), offset)
                .unwrap()
        });
        activity_calls += calls;
        activity_rows += page.len();
        activities.extend(
            page.into_iter()
                .map(|activity| (activity.id.clone(), activity)),
        );
    }
    let activity_elapsed = started.elapsed();
    assert_eq!(activities.len(), (DEALS * 3 + 1) as usize);
    assert_eq!(activity_rows, activities.len() + 1);
    assert!(activities.contains_key("deal-0500-link"));
    assert!(activities.contains_key("shared-activity"));
    let activity_ids = activities.into_keys().collect::<Vec<_>>();

    let started = Instant::now();
    let mut links = BTreeMap::new();
    let mut link_calls = 0;
    for ids in activity_ids.chunks(ID_BATCH) {
        let (page, calls) = collect_windowed(RELATIONSHIP_PAGE, |limit, offset| {
            core.list_activity_links_for_activities_windowed(ids, Some(limit), offset)
                .unwrap()
        });
        link_calls += calls;
        links.extend(page.into_iter().map(|link| (link.id.clone(), link)));
    }
    let link_elapsed = started.elapsed();
    assert_eq!(links.len(), (DEALS * 2 + 1) as usize);
    assert_eq!(links["shared-link"].entity_id, "deal-0500");
    assert!(!links.contains_key("deleted-link"));
    assert!(!links.contains_key("deleted-activity-link"));

    println!(
        "Pipeline core reads: {DEALS} deals in {deal_calls} windows ({deal_elapsed:?}); \
         {} activities in {activity_calls} windows ({activity_elapsed:?}); \
         {} links in {link_calls} windows ({link_elapsed:?}); {UNRELATED_ACTIVITIES} unrelated activities",
        activity_ids.len(),
        links.len()
    );
}

#[test]
fn deal_and_activity_windows_keep_tied_rows_in_deterministic_order() {
    let workspace = Workspace::new();
    let core = workspace.open();
    let mut conn = workspace.fixture_connection();
    let tx = conn.transaction().unwrap();

    // Insert in reverse order so an unstable tie-break cannot appear to pass.
    for index in (0..501).rev() {
        let deal_id = format!("deal-{index:03}");
        let activity_id = format!("activity-{index:03}");
        tx.execute(
            "INSERT INTO deals (id, title, created_at, updated_at) VALUES (?1, 'Deal', 'same', 'same')",
            [&deal_id],
        ).unwrap();
        tx.execute(
            "INSERT INTO activities (id, title, activity_type, created_at, updated_at, due_date)
             VALUES (?1, 'Activity', 'task', 'same', 'same', '2026-07-14')",
            [&activity_id],
        )
        .unwrap();
    }
    tx.commit().unwrap();

    let deals = core.list_deals_windowed(Some(500), 0).unwrap();
    assert_eq!(deals.len(), 500);
    assert_eq!(deals[0].id, "deal-000");
    assert_eq!(deals[499].id, "deal-499");
    let next = core.list_deals_windowed(Some(500), 500).unwrap();
    assert_eq!(next.len(), 1);
    assert_eq!(next[0].id, "deal-500");

    let activities = core.list_activities_windowed(Some(500), 0).unwrap();
    assert_eq!(activities.len(), 500);
    assert_eq!(activities[0].id, "activity-000");
    assert_eq!(activities[499].id, "activity-499");
    let next = core.list_activities_windowed(Some(500), 500).unwrap();
    assert_eq!(next.len(), 1);
    assert_eq!(next[0].id, "activity-500");

    for id in ["activity-499", "activity-500"] {
        conn.execute(
            "INSERT INTO activity_links (id, activity_id, entity_type, entity_id, created_at, device_id)
             VALUES (?1, ?1, 'deal', 'deal-500', 'same', '')",
            [id],
        ).unwrap();
    }
    assert_eq!(
        core.list_activities_for_entity_windowed("deal", "deal-500", 1, 0)
            .unwrap()[0]
            .id,
        "activity-499"
    );
    assert_eq!(
        core.list_activities_for_entity_windowed("deal", "deal-500", 1, 1)
            .unwrap()[0]
            .id,
        "activity-500"
    );
    let related = core
        .list_activities_for_deal_ids_windowed(&["deal-500".to_string()], Some(1), 1)
        .unwrap();
    assert_eq!(related[0].id, "activity-500");
    let ids = ["activity-499".to_string(), "activity-500".to_string()];
    let links = core
        .list_activity_links_for_activities_windowed(&ids, Some(1), 1)
        .unwrap();
    assert_eq!(links[0].activity_id, "activity-500");
}

#[test]
fn late_evening_reminder_only_includes_explicit_midnight() {
    let workspace = Workspace::new();
    let core = workspace.open();
    let conn = workspace.fixture_connection();
    let midnight = Local
        .with_ymd_and_hms(2026, 7, 14, 0, 0, 0)
        .single()
        .unwrap();
    conn.execute(
        "INSERT INTO activities (id, title, activity_type, created_at, updated_at, due_date)
         VALUES ('day', 'Date only', 'task', 'same', 'same', '2026-07-14'),
                ('time', 'At midnight', 'task', 'same', 'same', ?1)",
        [midnight.to_rfc3339()],
    )
    .unwrap();
    let reminders = core
        .list_reminder_activities_windowed(
            &(midnight - Duration::minutes(30)).to_rfc3339(),
            &midnight.to_rfc3339(),
            10,
            0,
        )
        .unwrap();
    assert_eq!(reminders.len(), 1);
    assert_eq!(reminders[0].id, "time");
}

#[test]
fn reminder_windows_do_not_let_date_only_rows_hide_timed_followups() {
    let workspace = Workspace::new();
    let core = workspace.open();
    let conn = workspace.fixture_connection();
    let after = Local
        .with_ymd_and_hms(2026, 7, 14, 9, 0, 0)
        .single()
        .unwrap()
        .with_timezone(&Utc);
    let before = after + Duration::minutes(30);
    for index in 0..15 {
        conn.execute(
            "INSERT INTO activities (id, title, activity_type, created_at, updated_at, due_date)
             VALUES (?1, 'Date only', 'task', 'same', 'same', '2026-07-14')",
            [format!("date-{index:02}")],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO activities (id, title, activity_type, created_at, updated_at, due_date)
             VALUES (?1, 'Timed', 'task', 'same', 'same', ?2)",
            params![
                format!("timed-{index:02}"),
                (after + Duration::minutes(10)).to_rfc3339()
            ],
        )
        .unwrap();
    }

    let first = core
        .list_reminder_activities_windowed(&after.to_rfc3339(), &before.to_rfc3339(), 10, 0)
        .unwrap();
    let remainder = core
        .list_reminder_activities_windowed(&after.to_rfc3339(), &before.to_rfc3339(), 10, 10)
        .unwrap();
    assert_eq!(first.len(), 10);
    assert_eq!(remainder.len(), 5);
    assert_eq!(first[0].id, "timed-00");
    assert_eq!(remainder[0].id, "timed-10");
}
