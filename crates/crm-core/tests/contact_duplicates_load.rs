use std::{fs, path::PathBuf, time::Instant};

use crm_core::{
    storage::contacts::find_active_contact_duplicate_page, utils::errors::CrmError, CrmCore,
};
use rusqlite::Connection;

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!(
            "900crm-contact-duplicates-{}",
            uuid::Uuid::new_v4()
        )))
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

#[test]
fn duplicate_candidates_keep_pair_direction_priority_and_trimmed_values() {
    let workspace = Workspace::new();
    let core = workspace.open();
    workspace
        .fixture_connection()
        .execute_batch(
            "INSERT INTO contacts (id, contact_type, first_name, last_name, org_name, email,
                                   phone, created_at, updated_at, deleted_at) VALUES
             ('z-older', 'person', ' Zoe', 'Elder ', '', ' pair@example.test ', ' 555 ',
              '2026-02-01', '2026-02-01', NULL),
             ('a-middle', 'organization', '', '', ' Middle LLC ', 'pair@example.test', '555',
              '2026-02-02', '2026-02-02', NULL),
             ('b-latest', 'person', '', '', '', 'pair@example.test', '777',
              '2026-02-02', '2026-02-02', NULL),
             ('d-phone', 'person', '', '', '', 'phone-only@example.test', '555',
              '2026-02-03', '2026-02-03', NULL),
             ('e-no-email', 'person', '', '', '', '', ' 888 ',
              '2026-02-03', '2026-02-03', NULL),
             ('f-no-email', 'person', '', '', '', '  ', '888',
              '2026-02-03', '2026-02-03', NULL),
             ('g-no-fields', 'person', '', '', '', '', '',
              '2026-02-03', '2026-02-03', NULL),
             ('h-no-fields', 'person', '', '', '', '  ', '  ',
              '2026-02-03', '2026-02-03', NULL),
             ('i-different-case', 'person', '', '', '', 'PAIR@example.test', '5 55',
              '2026-02-03', '2026-02-03', NULL),
             ('j-different-whitespace', 'person', '', '', '', char(9) || 'pair@example.test', '',
              '2026-02-03', '2026-02-03', NULL),
             ('k-trashed-older', 'person', '', '', '', 'pair@example.test', '555',
              '2026-01-30', '2026-02-04', '2026-02-04'),
             ('l-trashed-newer', 'person', '', '', '', 'pair@example.test', '555',
              '2026-02-04', '2026-02-04', '2026-02-04');",
        )
        .unwrap();

    let candidates = core.list_contact_duplicate_candidates().unwrap();
    let actual: Vec<_> = candidates
        .iter()
        .map(|pair| {
            (
                pair.source_id.as_str(),
                pair.target_id.as_str(),
                pair.source_display_label.as_str(),
                pair.target_display_label.as_str(),
                pair.match_type.as_str(),
                pair.matched_value.as_str(),
            )
        })
        .collect();
    assert_eq!(
        actual,
        [
            (
                "b-latest",
                "a-middle",
                "pair@example.test",
                "Middle LLC",
                "email",
                "pair@example.test",
            ),
            (
                "a-middle",
                "z-older",
                "Middle LLC",
                "Zoe Elder",
                "email",
                "pair@example.test",
            ),
            (
                "b-latest",
                "z-older",
                "pair@example.test",
                "Zoe Elder",
                "email",
                "pair@example.test",
            ),
            (
                "d-phone",
                "a-middle",
                "phone-only@example.test",
                "Middle LLC",
                "phone",
                "555",
            ),
            (
                "d-phone",
                "z-older",
                "phone-only@example.test",
                "Zoe Elder",
                "phone",
                "555",
            ),
            ("f-no-email", "e-no-email", "888", "888", "phone", "888"),
        ]
    );
    assert_eq!(
        candidates[0].reason,
        "Same email address: pair@example.test"
    );
    assert_eq!(candidates[3].reason, "Same phone number: 555");

    let conn = workspace.fixture_connection();
    for (index, expected) in candidates.chunks(2).enumerate() {
        let page = find_active_contact_duplicate_page(&conn, index as u64 * 2, 2).unwrap();
        assert_eq!(page.total, candidates.len() as u64);
        assert_eq!(
            serde_json::to_value(page.candidates).unwrap(),
            serde_json::to_value(expected).unwrap()
        );
    }
    for limit in [0, 101] {
        assert!(matches!(
            find_active_contact_duplicate_page(&conn, 0, limit),
            Err(CrmError::InvalidInput(_))
        ));
    }
}

#[test]
fn duplicate_pages_preserve_dense_group_totals_and_order() {
    const CONTACTS: u32 = 500;
    const PAIRS: u64 = 124_750;
    let workspace = Workspace::new();
    let _core = workspace.open();
    let conn = workspace.fixture_connection();
    conn.execute(
        "WITH RECURSIVE numbers(i) AS (
             SELECT 0 UNION ALL SELECT i + 1 FROM numbers WHERE i + 1 < ?1
         )
         INSERT INTO contacts (id, first_name, email, phone, created_at, updated_at)
         SELECT printf('contact-%04d', i), 'Shared office',
                CASE WHEN i < 2 THEN ' team@example.test ' ELSE '' END,
                ' 555-1234 ', '2026-02-01', '2026-02-01'
         FROM numbers",
        [CONTACTS],
    )
    .unwrap();

    let first = find_active_contact_duplicate_page(&conn, 0, 2).unwrap();
    let second = find_active_contact_duplicate_page(&conn, 2, 2).unwrap();
    let started = Instant::now();
    let last = find_active_contact_duplicate_page(&conn, PAIRS - 3, 10).unwrap();
    println!(
        "Last page of {PAIRS} duplicate contact pairs took {:.3?}",
        started.elapsed()
    );
    let past_end = find_active_contact_duplicate_page(&conn, u64::MAX, 10).unwrap();
    assert_eq!(first.total, PAIRS);
    assert_eq!(second.total, PAIRS);
    assert_eq!(last.total, PAIRS);
    assert_eq!(past_end.total, PAIRS);
    assert!(past_end.candidates.is_empty());

    let beginning: Vec<_> = first
        .candidates
        .iter()
        .chain(&second.candidates)
        .map(|pair| {
            (
                pair.match_type.as_str(),
                pair.source_id.as_str(),
                pair.target_id.as_str(),
            )
        })
        .collect();
    assert_eq!(
        beginning,
        [
            ("email", "contact-0001", "contact-0000"),
            ("phone", "contact-0002", "contact-0000"),
            ("phone", "contact-0002", "contact-0001"),
            ("phone", "contact-0003", "contact-0000"),
        ]
    );
    assert_eq!(last.candidates.len(), 3);
    let targets: Vec<_> = last
        .candidates
        .iter()
        .map(|pair| {
            assert_eq!(pair.source_id, "contact-0499");
            assert_eq!(pair.match_type, "phone");
            pair.target_id.as_str()
        })
        .collect();
    assert_eq!(targets, ["contact-0496", "contact-0497", "contact-0498"]);
}
