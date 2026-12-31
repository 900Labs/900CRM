use std::{fs, path::PathBuf};

use super::{CrmCore, ImportRollbackPlan};
use crate::{services::ImportOptions, utils::uuid::new_uuid};

struct Fixture {
    core: CrmCore,
    directory: TestDirectory,
}

impl Fixture {
    fn new() -> Self {
        let directory =
            TestDirectory(std::env::temp_dir().join(format!("900crm-undo-{}", new_uuid())));
        let core = CrmCore::open(&directory.0).unwrap();
        Self { core, directory }
    }

    fn csv(&self, content: &str) -> PathBuf {
        let path = self.directory.0.join("import.csv");
        fs::write(&path, content).unwrap();
        path
    }

    fn import_deals(&mut self, content: &str) -> ImportRollbackPlan {
        let path = self.csv(content);
        let imported = self
            .core
            .import_deals_csv_with_options(path.to_str().unwrap(), merge_duplicates())
            .unwrap();
        assert!(imported.errors.is_empty(), "{:?}", imported.errors);
        let plan = imported.rollback_plan.unwrap();
        // The desktop serializes the plan before sending it back for rollback.
        serde_json::from_slice(&serde_json::to_vec(&plan).unwrap()).unwrap()
    }
}

struct TestDirectory(PathBuf);

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn merge_duplicates() -> ImportOptions {
    ImportOptions {
        merge_duplicates: true,
    }
}

#[test]
fn undo_removes_deal_created_and_merged_in_the_same_import() {
    let mut fixture = Fixture::new();
    let plan = fixture.import_deals("title,value,notes\nRenewal,0,\nRenewal,250,Imported\n");
    assert_eq!(plan.actions.len(), 2);
    assert_eq!(fixture.core.list_deals().unwrap()[0].value, 250.0);

    let undo = fixture.core.rollback_completed_import(&plan).unwrap();
    assert_eq!(undo.rolled_back, 2);
    assert!(undo.errors.is_empty());
    assert!(fixture.core.list_deals().unwrap().is_empty());
}

#[test]
fn undo_accepts_older_plans_without_ownership_metadata() {
    let mut fixture = Fixture::new();
    let plan = fixture.import_deals("title,value\nRenewal,0\nRenewal,250\n");
    let mut old_plan = serde_json::to_value(plan).unwrap();
    for action in old_plan["actions"].as_array_mut().unwrap() {
        for field in ["before_import", "post_import"] {
            if let Some(snapshot) = action[field].as_object_mut() {
                snapshot.remove("ownership");
            }
        }
    }
    let plan = serde_json::from_value(old_plan).unwrap();
    let undo = fixture.core.rollback_completed_import(&plan).unwrap();
    assert_eq!(undo.rolled_back, 2);
    assert!(undo.errors.is_empty());
    assert!(fixture.core.list_deals().unwrap().is_empty());
}

#[test]
fn undo_restores_repeated_deal_merges_to_original_state() {
    let mut fixture = Fixture::new();
    fixture.import_deals("title,value,notes\nRenewal,0,\n");
    let id = fixture.core.list_deals().unwrap()[0].id.clone();
    fixture.core.set_deal_owner(&id, Some("Sales")).unwrap();
    let plan = fixture.import_deals("title,value,notes\nRenewal,250,\nRenewal,0,Imported\n");
    assert_eq!(plan.actions.len(), 2);

    let undo = fixture.core.rollback_completed_import(&plan).unwrap();
    assert_eq!(undo.rolled_back, 2);
    assert!(undo.errors.is_empty());
    let restored = fixture.core.get_deal(&id).unwrap();
    assert_eq!(restored.value, 0.0);
    assert!(restored.notes.is_empty());
    assert_eq!(restored.owner.as_deref(), Some("Sales"));
}

#[test]
fn undo_refuses_all_rows_for_a_record_edited_after_import() {
    let mut fixture = Fixture::new();
    let plan = fixture.import_deals("title,value,notes\nRenewal,0,\nRenewal,250,Imported\n");
    let id = fixture.core.list_deals().unwrap()[0].id.clone();
    fixture
        .core
        .set_deal_owner(&id, Some("Later edit"))
        .unwrap();

    let undo = fixture.core.rollback_completed_import(&plan).unwrap();
    assert_eq!(undo.rolled_back, 0);
    assert_eq!(undo.skipped, 2);
    assert!(undo.errors.iter().all(|error| error.code == "conflict"));
    let unchanged = fixture.core.get_deal(&id).unwrap();
    assert_eq!(unchanged.value, 250.0);
    assert_eq!(unchanged.owner.as_deref(), Some("Later edit"));
}

#[test]
fn undo_refuses_a_chain_with_an_edit_between_import_rows() {
    let mut fixture = Fixture::new();
    let mut plan = fixture.import_deals("title,value\nRenewal,0\n");
    let id = fixture.core.list_deals().unwrap()[0].id.clone();
    fixture
        .core
        .set_deal_owner(&id, Some("Intervening edit"))
        .unwrap();
    let next = fixture.import_deals("title,value\nRenewal,250\n");
    plan.actions.extend(next.actions);

    let undo = fixture.core.rollback_completed_import(&plan).unwrap();
    assert_eq!((undo.rolled_back, undo.skipped), (0, 2));
    assert!(undo.errors.iter().all(|error| error.code == "conflict"));
    let deal = fixture.core.get_deal(&id).unwrap();
    assert_eq!(deal.value, 250.0);
    assert_eq!(deal.owner.as_deref(), Some("Intervening edit"));
}

#[test]
fn undo_restores_repeated_contact_merges_and_keeps_lifecycle() {
    let mut fixture = Fixture::new();
    let contact = fixture
        .core
        .create_contact_with_lifecycle(
            Some("person".into()),
            Some("Ada".into()),
            None,
            None,
            Some("ada@example.test".into()),
            None,
            None,
            None,
            None,
            None,
            None,
            Some("lead".into()),
            Some("Sales".into()),
        )
        .unwrap();
    let path = fixture.csv("first_name,last_name,email,city\nAda,Lovelace,ada@example.test,\nAda,,ada@example.test,London\n");
    let result = fixture
        .core
        .import_contacts_csv_with_options(path.to_str().unwrap(), merge_duplicates())
        .unwrap();
    assert_eq!(result.merged, 2);

    let undo = fixture
        .core
        .rollback_completed_import(&result.rollback_plan.unwrap())
        .unwrap();
    assert_eq!(undo.rolled_back, 2);
    assert!(undo.errors.is_empty());
    let restored = fixture.core.get_contact(&contact.id).unwrap();
    assert!(restored.last_name.is_empty());
    assert!(restored.city.is_empty());
    assert_eq!(restored.lifecycle, "lead");
    assert_eq!(restored.owner.as_deref(), Some("Sales"));
}

#[test]
fn undo_removes_organization_created_and_merged_in_the_same_import() {
    let mut fixture = Fixture::new();
    let path = fixture.csv("name,city,description\nAcme,,\nAcme,Lagos,\nAcme,,Imported\n");
    let result = fixture
        .core
        .import_organizations_csv_with_options(path.to_str().unwrap(), merge_duplicates())
        .unwrap();
    assert_eq!((result.created, result.merged), (1, 2));

    let undo = fixture
        .core
        .rollback_completed_import(&result.rollback_plan.unwrap())
        .unwrap();
    assert_eq!(undo.rolled_back, 3);
    assert!(undo.errors.is_empty());
    assert!(fixture.core.list_organizations().unwrap().is_empty());
}

#[test]
fn undo_keeps_imported_deal_with_a_later_note() {
    let mut fixture = Fixture::new();
    let plan = fixture.import_deals("title,value\nRenewal,0\n");
    let deal = fixture.core.list_deals().unwrap().remove(0);
    let note = fixture
        .core
        .create_note("deal".into(), deal.id.clone(), "Later note".into())
        .unwrap();
    assert_eq!(
        fixture.core.get_deal(&deal.id).unwrap().updated_at,
        deal.updated_at
    );

    let undo = fixture.core.rollback_completed_import(&plan).unwrap();
    assert_eq!((undo.rolled_back, undo.skipped), (0, 1));
    assert_eq!(undo.errors[0].code, "conflict");
    assert!(fixture.core.get_deal(&deal.id).is_ok());
    assert_eq!(
        fixture.core.get_note(&note.id).unwrap().content,
        "Later note"
    );
}

#[test]
fn undo_keeps_imported_legacy_organization_with_a_later_contact() {
    let mut fixture = Fixture::new();
    let path = fixture
        .csv("first_name,contact_type,org_name\n,organization,Linked\n,organization,Unlinked\n");
    let imported = fixture
        .core
        .import_contacts_csv(path.to_str().unwrap())
        .unwrap();
    assert_eq!(imported.created, 2);
    let linked = fixture
        .core
        .list_contacts(None)
        .unwrap()
        .contacts
        .into_iter()
        .find(|contact| contact.org_name == "Linked")
        .unwrap();
    let child = fixture
        .core
        .create_contact(
            None,
            Some("Unimported child".into()),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(linked.id.clone()),
            None,
        )
        .unwrap();

    let undo = fixture
        .core
        .rollback_completed_import(&imported.rollback_plan.unwrap())
        .unwrap();
    assert_eq!((undo.rolled_back, undo.skipped), (1, 1));
    assert_eq!(undo.errors[0].code, "conflict");
    assert_eq!(undo.errors[0].entity_id, linked.id);
    assert!(fixture.core.get_contact(&linked.id).is_ok());
    let child = fixture.core.get_contact(&child.id).unwrap();
    assert_eq!(child.org_id.as_deref(), Some(linked.id.as_str()));
}

#[test]
fn undo_reverts_database_writes_if_custom_field_cleanup_fails() {
    let mut fixture = Fixture::new();
    fixture
        .core
        .create_custom_field_def("deal".into(), "Outcome".into(), "text".into(), None, None)
        .unwrap();
    let plan = fixture.import_deals("title,custom:Outcome\nRenewal,Confirmed\nAnother deal,\n");
    let renewal = fixture
        .core
        .list_deals()
        .unwrap()
        .into_iter()
        .find(|deal| deal.title == "Renewal")
        .unwrap();
    fixture
        .core
        .db
        .conn
        .execute_batch(
            "CREATE TEMP TRIGGER fail_cleanup BEFORE DELETE ON custom_field_values
         BEGIN SELECT RAISE(ABORT, 'unable to clean up'); END;",
        )
        .unwrap();
    let undo = fixture.core.rollback_completed_import(&plan).unwrap();
    assert_eq!((undo.rolled_back, undo.skipped), (1, 0));
    assert_eq!(undo.errors.len(), 1);
    assert_eq!(undo.errors[0].code, "rollback_failed");
    let deals = fixture.core.list_deals().unwrap();
    assert_eq!(deals.len(), 1);
    assert_eq!(deals[0].title, "Renewal");
    assert_eq!(
        fixture
            .core
            .list_custom_field_values("deal", &deals[0].id)
            .unwrap()[0]
            .value,
        "Confirmed"
    );
    let deleted_audit_count: i64 = fixture
        .core
        .db
        .conn
        .query_row(
            "SELECT COUNT(*) FROM audit_log WHERE entity_id = ?1 AND action = 'delete'",
            [&renewal.id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(deleted_audit_count, 0);
}
