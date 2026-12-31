use std::{collections::HashSet, path::PathBuf};

use chrono::{FixedOffset, MappedLocalTime, NaiveDate, NaiveDateTime};
use rusqlite::params;

use super::{ActivitySeriesFrequency::*, *};
use crate::utils::uuid::new_uuid;

#[test]
fn series_dates_keep_the_original_day_and_respect_the_count_bounds() {
    let monthly = series_due_dates("2024-01-31", Monthly, 5, &Utc).unwrap();
    assert_eq!(
        monthly,
        [
            "2024-01-31",
            "2024-02-29",
            "2024-03-31",
            "2024-04-30",
            "2024-05-31"
        ]
    );
    assert_eq!(
        series_due_dates("2023-01-31", Monthly, 3, &Utc).unwrap(),
        ["2023-01-31", "2023-02-28", "2023-03-31"]
    );
    assert_eq!(
        series_due_dates("2024-12-30", Weekly, 2, &Utc).unwrap(),
        ["2024-12-30", "2025-01-06"],
    );
    let daily = series_due_dates("2024-01-31", Daily, 52, &Utc).unwrap();
    assert_eq!(daily.len(), 52);
    assert_eq!(daily[51], "2024-03-22");

    for (date, count) in [
        ("2024-01-31", 1),
        ("2024-01-31", 53),
        ("", 2),
        ("2024-2-29", 2),
        ("2023-02-29", 2),
        ("2024-01-31T12:3", 2),
        ("2024-01-31T24:00", 2),
        ("2024-01-31T12:30Z", 2),
        ("9999-12-31", 2),
    ] {
        assert!(series_due_dates(date, Daily, count, &Utc).is_err());
    }

    assert!(matches!(
        serde_json::from_str::<ActivitySeriesFrequency>("\"monthly\""),
        Ok(Monthly)
    ));
    assert!(serde_json::from_str::<ActivitySeriesFrequency>("\"yearly\"").is_err());
}

#[test]
fn timed_series_keep_the_wall_time_across_offset_changes() {
    let spring = Transition {
        before: FixedOffset::west_opt(5 * 3600).unwrap(),
        after: FixedOffset::west_opt(4 * 3600).unwrap(),
        at_utc: NaiveDate::from_ymd_opt(2024, 3, 10)
            .unwrap()
            .and_hms_opt(7, 0, 0)
            .unwrap(),
    };
    assert_eq!(
        series_due_dates("2024-03-09T15:00", Daily, 3, &spring).unwrap(),
        [
            "2024-03-09T20:00:00Z",
            "2024-03-10T19:00:00Z",
            "2024-03-11T19:00:00Z"
        ]
    );
    let gap = series_due_dates("2024-03-09T02:30", Daily, 3, &spring).unwrap_err();
    assert!(gap.to_string().contains("2024-03-10 02:30"));

    let fall = Transition {
        before: spring.after,
        after: spring.before,
        at_utc: NaiveDate::from_ymd_opt(2024, 11, 3)
            .unwrap()
            .and_hms_opt(6, 0, 0)
            .unwrap(),
    };
    assert_eq!(
        series_due_dates("2024-11-02T01:30", Daily, 3, &fall).unwrap(),
        [
            "2024-11-02T05:30:00Z",
            "2024-11-03T05:30:00Z",
            "2024-11-04T06:30:00Z"
        ]
    );
}

#[test]
fn create_activity_series_saves_independent_pending_records_with_links_and_history() {
    let workspace = Workspace::new();
    let mut core = workspace.open();
    let activities = core
        .create_activity_series(linked_activity(&core), Monthly, 3)
        .unwrap();
    let ids: HashSet<_> = activities.iter().map(|activity| &activity.id).collect();
    assert_eq!(ids.len(), 3);
    assert_eq!(
        activities
            .iter()
            .map(|activity| activity.due_date.as_deref().unwrap())
            .collect::<Vec<_>>(),
        ["2024-01-31", "2024-02-29", "2024-03-31"]
    );
    drop(core);

    let mut core = workspace.open();
    for activity in &activities {
        let persisted = core.get_activity(&activity.id).unwrap();
        assert_eq!(persisted.activity_type, "meeting");
        assert_eq!(persisted.title, "Customer check-in");
        assert_eq!(persisted.description, "Agenda");
        assert!(!persisted.completed);
        assert_eq!(persisted.contact_id.as_deref(), Some("person"));
        assert_eq!(persisted.deal_id.as_deref(), Some("deal"));
        assert_eq!(
            creation_history(&core, "activity", &activity.id, "create"),
            (1, 1)
        );

        let links = core.list_activity_links(&activity.id).unwrap();
        assert_eq!(links.len(), 3);
        assert_eq!(
            links
                .iter()
                .map(|link| (link.entity_type.as_str(), link.entity_id.as_str()))
                .collect::<HashSet<_>>(),
            HashSet::from([
                ("contact", "person"),
                ("deal", "deal"),
                ("organization", "org")
            ])
        );
        for link in &links {
            let action = format!("link_{}", link.entity_type.as_str());
            assert_eq!(
                creation_history(&core, "activity_link", &link.id, &action),
                (1, 1)
            );
        }
    }

    core.mark_activity_complete(&activities[0].id).unwrap();
    assert!(core.get_activity(&activities[0].id).unwrap().completed);
    assert!(!core.get_activity(&activities[1].id).unwrap().completed);
}

#[test]
fn create_activity_series_rolls_back_activities_links_audit_and_sync_on_a_late_error() {
    let workspace = Workspace::new();
    let mut core = workspace.open();
    let input = linked_activity(&core);
    let existing = core
        .create_activity_with_context(NewActivity {
            title: "Existing activity".into(),
            activity_type: "task".into(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(write_counts(&core), (1, 0, 1, 1));
    core.db
        .conn
        .execute_batch(
            "CREATE TRIGGER reject_last_organization_link BEFORE INSERT ON activity_links
             WHEN NEW.entity_type = 'organization' AND
                  (SELECT due_date FROM activities WHERE id = NEW.activity_id) = '2024-03-31'
             BEGIN SELECT RAISE(ABORT, 'fixture rejected final organization link'); END;",
        )
        .unwrap();
    let error = core.create_activity_series(input, Monthly, 3).unwrap_err();
    assert!(error
        .to_string()
        .contains("fixture rejected final organization link"));
    drop(core);

    let core = workspace.open();
    assert_eq!(write_counts(&core), (1, 0, 1, 1));
    assert_eq!(
        core.get_activity(&existing.id).unwrap().title,
        "Existing activity"
    );
}

#[derive(Clone)]
struct Transition {
    before: FixedOffset,
    after: FixedOffset,
    at_utc: NaiveDateTime,
}

impl TimeZone for Transition {
    type Offset = FixedOffset;

    fn from_offset(_: &Self::Offset) -> Self {
        unreachable!("the fixture requires a transition")
    }

    fn offset_from_local_date(&self, local: &NaiveDate) -> MappedLocalTime<Self::Offset> {
        self.offset_from_local_datetime(&local.and_hms_opt(0, 0, 0).unwrap())
    }

    fn offset_from_local_datetime(&self, local: &NaiveDateTime) -> MappedLocalTime<Self::Offset> {
        let old = self.before.from_local_datetime(local).unwrap().naive_utc();
        let new = self.after.from_local_datetime(local).unwrap().naive_utc();
        match (old < self.at_utc, new >= self.at_utc) {
            (true, true) => MappedLocalTime::Ambiguous(self.before, self.after),
            (true, false) => MappedLocalTime::Single(self.before),
            (false, true) => MappedLocalTime::Single(self.after),
            (false, false) => MappedLocalTime::None,
        }
    }

    fn offset_from_utc_date(&self, utc: &NaiveDate) -> Self::Offset {
        self.offset_from_utc_datetime(&utc.and_hms_opt(0, 0, 0).unwrap())
    }

    fn offset_from_utc_datetime(&self, utc: &NaiveDateTime) -> Self::Offset {
        if *utc < self.at_utc {
            self.before
        } else {
            self.after
        }
    }
}

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("900crm-activity-series-{}", new_uuid())))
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

fn linked_activity(core: &CrmCore) -> NewActivity {
    core.db
        .conn
        .execute_batch(
            "INSERT INTO contacts(id, created_at, updated_at) VALUES ('person', '', '');
             INSERT INTO deals(id, created_at, updated_at) VALUES ('deal', '', '');
             INSERT INTO organizations(id, name, created_at, updated_at, device_id)
             VALUES ('org', 'Customer', '', '', '');",
        )
        .unwrap();
    NewActivity {
        activity_type: "meeting".into(),
        title: "Customer check-in".into(),
        description: Some("Agenda".into()),
        due_date: Some("2024-01-31".into()),
        contact_id: Some(" person ".into()),
        deal_id: Some("deal".into()),
        organization_id: Some("org".into()),
        completed: false,
    }
}

fn creation_history(core: &CrmCore, entity_type: &str, id: &str, action: &str) -> (i64, i64) {
    core.db
        .conn
        .query_row(
            "SELECT (SELECT count(*) FROM audit_log
                     WHERE entity_type = ?1 AND entity_id = ?2 AND action = ?3),
                    (SELECT count(*) FROM sync_changelog
                     WHERE entity_type = ?1 AND entity_id = ?2 AND field_name = '__create__')",
            params![entity_type, id, action],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap()
}

fn write_counts(core: &CrmCore) -> (i64, i64, i64, i64) {
    core.db
        .conn
        .query_row(
            "SELECT (SELECT count(*) FROM activities), (SELECT count(*) FROM activity_links),
                    (SELECT count(*) FROM audit_log), (SELECT count(*) FROM sync_changelog)",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .unwrap()
}
