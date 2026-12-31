use crm_core::{services::NewActivity, CrmCore};
use rusqlite::Connection;
use std::path::PathBuf;

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("900crm-history-{}", uuid::Uuid::new_v4())))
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

fn organization(core: &mut CrmCore) -> String {
    core.create_organization(
        "Depot".into(),
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .unwrap()
    .id
}

#[test]
fn scheduled_and_completed_activities_keep_their_own_histories_after_reopen() {
    let workspace = Workspace::new();
    let mut core = workspace.open();
    let org = organization(&mut core);
    let contact = core
        .create_contact(
            None,
            Some("Test".into()),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap()
        .id;
    let deal = core
        .create_deal(
            "Renewal".into(),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap()
        .id;
    let visit = core
        .create_activity_with_context(NewActivity {
            activity_type: "visit".into(),
            title: "Afternoon visit".into(),
            due_date: Some("2030-01-15T15:00:00-08:00".into()),
            contact_id: Some(contact.clone()),
            organization_id: Some(org.clone()),
            deal_id: Some(deal.clone()),
            ..Default::default()
        })
        .unwrap();
    assert!(!visit.completed);
    let ping = core
        .create_activity_with_context(NewActivity {
            activity_type: "whatsapp".into(),
            title: "WhatsApp".into(),
            due_date: Some("2030-01-15T23:15:00Z".into()),
            contact_id: Some(contact.clone()),
            completed: true,
            ..Default::default()
        })
        .unwrap();
    let sms = core
        .create_activity_with_context(NewActivity {
            activity_type: "sms".into(),
            title: "SMS".into(),
            due_date: Some("2030-01-15T23:30:00Z".into()),
            organization_id: Some(org.clone()),
            completed: true,
            ..Default::default()
        })
        .unwrap();
    drop(core);

    let core = workspace.open();
    assert_eq!(core.list_activity_links(&visit.id).unwrap().len(), 3);
    assert_eq!(core.list_activity_links(&sms.id).unwrap().len(), 1);
    assert!(core.get_activity(&ping.id).unwrap().completed);
    assert!(core.get_activity(&sms.id).unwrap().completed);
    let history = |kind, id| {
        core.list_activities_for_entity_windowed(kind, id, 100, 0)
            .unwrap()
            .into_iter()
            .map(|a| a.id)
            .collect::<Vec<_>>()
    };
    assert_eq!(history("contact", &contact), [visit.id.clone(), ping.id]);
    assert_eq!(history("organization", &org), [visit.id.clone(), sms.id]);
    assert_eq!(history("deal", &deal), [visit.id]);
}

#[test]
fn failed_relationship_or_completion_rolls_back_the_whole_log() {
    let workspace = Workspace::new();
    let mut core = workspace.open();
    let org = organization(&mut core);
    let db = Connection::open(workspace.0.join("900crm.db")).unwrap();
    let counts = || {
        db.query_row(
            "SELECT (SELECT count(*) FROM activities), (SELECT count(*) FROM activity_links),
                (SELECT count(*) FROM sync_changelog), (SELECT count(*) FROM audit_log)",
            [],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            },
        )
        .unwrap()
    };
    let initial = counts();
    let log = |organization_id| NewActivity {
        activity_type: "sms".into(),
        title: "Test message".into(),
        organization_id: Some(organization_id),
        completed: true,
        ..Default::default()
    };
    assert!(core
        .create_activity_with_context(log("missing".into()))
        .is_err());
    assert_eq!(counts(), initial);
    db.execute_batch(
        "CREATE TRIGGER reject_completion BEFORE UPDATE OF completed ON activities
         WHEN NEW.completed = 1 BEGIN SELECT RAISE(ABORT, 'fixture completion failure'); END;",
    )
    .unwrap();
    let failure = core
        .create_activity_with_context(log(org.clone()))
        .unwrap_err();
    assert!(failure.to_string().contains("fixture completion failure"));
    assert_eq!(counts(), initial);
    db.execute_batch("DROP TRIGGER reject_completion;").unwrap();
    assert!(
        core.create_activity_with_context(log(org))
            .unwrap()
            .completed
    );
    // One activity creation, one organization link and one completion.
    assert_eq!(
        counts(),
        (initial.0 + 1, initial.1 + 1, initial.2 + 3, initial.3 + 3)
    );
}

#[test]
fn day_loads_only_schedule_fields_and_bounds_details_to_visible_active_ids() {
    let workspace = Workspace::new();
    let mut core = workspace.open();
    let mut create = |title: &str, due_date: Option<&str>, completed| {
        core.create_activity_with_context(NewActivity {
            activity_type: "task".into(),
            title: title.into(),
            description: Some(format!("Private notes for {title}")),
            due_date: due_date.map(str::to_owned),
            completed,
            ..Default::default()
        })
        .unwrap()
    };
    let scheduled = create("Scheduled", Some("2030-01-15"), false);
    let completed = create("Logged", Some("2030-01-15T15:00:00-08:00"), true);
    let hidden = create("Unscheduled", None, false);
    let deleted = create("Deleted", Some("2030-01-14"), false);
    core.delete_activity(&deleted.id).unwrap();

    let schedule = core.list_activity_day_schedule().unwrap();
    assert_eq!(
        schedule
            .iter()
            .map(|row| row.id.as_str())
            .collect::<Vec<_>>(),
        [&scheduled.id, &completed.id, &hidden.id]
    );
    assert_eq!(
        serde_json::to_value(&schedule[1]).unwrap(),
        serde_json::json!({
            "id": completed.id,
            "due_date": "2030-01-15T23:00:00Z",
            "completed": true,
            "created_at": completed.created_at,
            "updated_at": completed.updated_at
        })
    );
    let rows = core
        .get_activity_day_rows(&[scheduled.id.clone(), deleted.id, scheduled.id.clone()])
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].id, scheduled.id);
    assert_eq!(rows[0].description, "Private notes for Scheduled");
    assert!(core.get_activity_day_rows(&[]).unwrap().is_empty());
    assert!(core.get_activity_day_rows(&vec![hidden.id; 16]).is_err());
}

#[test]
fn day_labels_include_only_active_visible_references_and_fields() {
    let workspace = Workspace::new();
    let core = workspace.open();
    let db = Connection::open(workspace.0.join("900crm.db")).unwrap();
    db.execute_batch(
        "INSERT INTO contacts(id, first_name, last_name, email, notes,
                              created_at, updated_at, deleted_at) VALUES
            ('contact-legacy', 'Ada', 'Lovelace', 'ada@example.test', 'Private', '', '', NULL),
            ('contact-linked', '', '', 'linked@example.test', 'Private', '', '', NULL),
            ('contact-deleted', 'Deleted', '', '', 'Private', '', '', '2026-01-01');
         INSERT INTO organizations(id, name, created_at, updated_at, device_id) VALUES
            ('org-linked', 'Depot', '', '', ''),
            ('org-removed', 'Removed link', '', '', ''),
            ('org-hidden', 'Hidden activity', '', '', ''),
            ('org-deleted-activity', 'Deleted activity', '', '', '');
         INSERT INTO deals(id, title, created_at, updated_at, deleted_at) VALUES
            ('deal-legacy', 'Renewal', '', '', NULL),
            ('deal-deleted', 'Deleted deal', '', '', '2026-01-01');
         INSERT INTO activities(id, contact_id, deal_id, created_at, updated_at, deleted_at)
            VALUES
            ('visible-legacy', 'contact-legacy', 'deal-legacy', '', '', NULL),
            ('visible-linked', 'contact-deleted', 'deal-deleted', '', '', NULL),
            ('hidden', NULL, NULL, '', '', NULL),
            ('deleted', NULL, NULL, '', '', '2026-01-01');
         INSERT INTO activity_links(id, activity_id, entity_type, entity_id, created_at,
                                    device_id, deleted_at) VALUES
            ('link-1', 'visible-legacy', 'contact', 'contact-legacy', '', '', NULL),
            ('link-2', 'visible-linked', 'contact', 'contact-linked', '', '', NULL),
            ('link-3', 'visible-legacy', 'organization', 'org-linked', '', '', NULL),
            ('link-4', 'visible-linked', 'organization', 'org-linked', '', '', NULL),
            ('link-5', 'visible-linked', 'organization', 'org-removed', '', '', '2026-01-01'),
            ('link-6', 'visible-linked', 'deal', 'deal-deleted', '', '', NULL),
            ('link-7', 'visible-linked', 'organization', 'org-missing', '', '', NULL),
            ('link-8', 'hidden', 'organization', 'org-hidden', '', '', NULL),
            ('link-9', 'deleted', 'organization', 'org-deleted-activity', '', '', NULL);",
    )
    .unwrap();

    let ids = [
        "visible-linked",
        "visible-legacy",
        "visible-linked",
        "deleted",
        "missing",
    ]
    .map(str::to_owned);
    let mut labels = core.get_activity_day_labels(&ids).unwrap();
    labels.contacts.sort_by(|a, b| a.id.cmp(&b.id));
    assert_eq!(
        serde_json::to_value(labels).unwrap(),
        serde_json::json!({
            "contacts": [
                {"id": "contact-legacy", "first_name": "Ada", "last_name": "Lovelace",
                 "email": "ada@example.test"},
                {"id": "contact-linked", "first_name": "", "last_name": "",
                 "email": "linked@example.test"}
            ],
            "organizations": [{"id": "org-linked", "name": "Depot"}],
            "deals": [{"id": "deal-legacy", "name": "Renewal"}]
        })
    );
    assert_eq!(
        serde_json::to_value(core.get_activity_day_labels(&[]).unwrap()).unwrap(),
        serde_json::json!({"contacts": [], "organizations": [], "deals": []})
    );
    assert!(core
        .get_activity_day_labels(&vec!["hidden".into(); 15])
        .is_ok());
    assert!(core
        .get_activity_day_labels(&vec!["hidden".into(); 16])
        .is_err());
}

#[test]
fn day_payload_excludes_unrelated_notes_in_a_large_workspace() {
    let workspace = Workspace::new();
    let core = workspace.open();
    let db = Connection::open(workspace.0.join("900crm.db")).unwrap();
    let note = "x".repeat(1024);
    db.execute(
        "WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<10007)
         INSERT INTO activities(id, title, description, due_date, created_at, updated_at)
         SELECT printf('task-%05d', i), 'Visit', ?1, '2030-01-15',
                '2026-01-01T10:00:00Z', '2026-01-01T10:00:00Z' FROM seq",
        [&note],
    )
    .unwrap();

    let schedule = core.list_activity_day_schedule().unwrap();
    assert_eq!(schedule.len(), 10_007);
    let ids: Vec<_> = schedule.iter().take(3).map(|row| row.id.clone()).collect();
    let visible = core.get_activity_day_rows(&ids).unwrap();
    assert_eq!(visible.len(), 3);
    assert!(visible.iter().all(|row| row.description == note));
    let schedule_json = serde_json::to_vec(&schedule).unwrap();
    let day_bytes = schedule_json.len() + serde_json::to_vec(&visible).unwrap().len();
    // Compare serialized data only. The legacy desktop paged these full rows.
    let full_bytes = serde_json::to_vec(&core.list_activities().unwrap())
        .unwrap()
        .len();
    eprintln!("Day with 10,007 one-KiB notes: {day_bytes} bytes vs {full_bytes} for full rows");
    assert!(day_bytes * 5 < full_bytes);

    // Replacing every off-screen note must not change the schedule at all.
    db.execute(
        "UPDATE activities SET description = '' WHERE id > 'task-00003'",
        [],
    )
    .unwrap();
    let revised = core.list_activity_day_schedule().unwrap();
    assert!(serde_json::to_vec(&revised).unwrap() == schedule_json);
}
