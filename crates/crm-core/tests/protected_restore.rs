use crm_core::{
    errors::CrmError,
    services::quotes::{QuoteDraft, QuoteLine},
    utils::uuid::new_uuid,
    CrmCore,
};
use std::{fs, path::PathBuf};

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("restore-replay-{}", new_uuid()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const WORKSPACE_KEY: &str = "Synthetic only workspace passphrase";
const BACKUP_KEY: &str = "Synthetic only backup passphrase";

fn create_contact(core: &mut CrmCore, first: &str) -> String {
    core.create_contact(
        None,
        Some(first.into()),
        Some("Example".into()),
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

fn assert_search(core: &CrmCore, term: &str, id: &str) {
    let ids: Vec<_> = core
        .global_search(term, None)
        .unwrap()
        .into_iter()
        .map(|hit| hit.entity_id)
        .collect();
    assert_eq!(ids, [id]);
}

fn transition_counts(core: &CrmCore) -> Vec<(i64, i64)> {
    core.get_pipeline_conversion_report()
        .unwrap()
        .transition_metrics
        .into_iter()
        .map(|metric| (metric.from_count, metric.to_count))
        .collect()
}

fn sample_quote() -> QuoteDraft {
    QuoteDraft {
        title: "Conveyor installation".into(),
        seller: "Sample Workshop".into(),
        seller_details: String::new(),
        customer: "Sample Customer".into(),
        customer_details: String::new(),
        issued_on: "2026-12-14".into(),
        valid_until: None,
        currency: "SEK".into(),
        tax_basis_points: 2500,
        terms: "Fitted onsite".into(),
        lines: vec![QuoteLine {
            description: "Installation".into(),
            quantity_millis: 1500,
            unit_price_minor: 8200,
        }],
    }
}

#[test]
fn keyed_restore_preserves_customer_workflows_and_retries() {
    let fixture = Fixture::new();
    let live_path = fixture.0.join("live");
    let plain_backup_path = fixture.0.join("plain snapshot");
    let protected_backup_path = fixture.0.join("protected snapshot");
    let mut slot = Some(CrmCore::open(&live_path).unwrap());
    let core = slot.as_mut().unwrap();

    let deleted = create_contact(core, "Archivedprint");
    let contact = create_contact(core, "Håmmar");
    core.delete_contact(&deleted).unwrap();
    let deal = core
        .create_deal(
            "Conveyor test order".into(),
            Some(800.0),
            Some("SEK".into()),
            None,
            None,
            None,
            Some(contact.clone()),
            None,
            None,
        )
        .unwrap();
    core.move_deal_stage(&deal.id, "Qualified", None).unwrap();
    let field = core
        .create_custom_field_def(
            "deal".into(),
            "Order route".into(),
            "text".into(),
            None,
            None,
        )
        .unwrap();
    let custom_value = core
        .set_custom_field_value(
            field.id.clone(),
            deal.id.clone(),
            "Åland, loading bay 2".into(),
        )
        .unwrap();
    let quote_draft = sample_quote();
    let quote = core
        .save_deal_quote(&deal.id, None, quote_draft.clone())
        .unwrap();
    let identity = core.device_id().to_owned();
    let expected_transitions = [(1, 1), (1, 0), (0, 0), (0, 0), (0, 0)];
    let assert_snapshot = |core: &CrmCore| {
        assert_eq!(core.device_id(), identity);
        assert!(core
            .global_search("Archivedprint", None)
            .unwrap()
            .is_empty());
        assert_search(core, "Hammar", &contact);
        assert_search(core, "conveyor", &deal.id);
        let retrieved = core.get_deal(&deal.id).unwrap();
        assert_eq!(retrieved.contact_id.as_deref(), Some(contact.as_str()));
        assert_eq!(retrieved.stage, "Qualified");
        assert_eq!(transition_counts(core), expected_transitions);
        assert_eq!(core.get_deal_quote(&deal.id).unwrap(), Some(quote.clone()));
        let custom = core.list_custom_field_values("deal", &deal.id).unwrap();
        assert_eq!(custom.len(), 1);
        assert_eq!(custom[0].value_id, custom_value.id);
        assert_eq!(custom[0].field_def_id, field.id);
        assert_eq!(custom[0].value, custom_value.value);
    };
    assert_snapshot(core);
    let plain = core.create_local_backup(&plain_backup_path).unwrap();
    for protected in [false, true] {
        let snapshot = if protected {
            &protected_backup_path
        } else {
            &plain_backup_path
        };
        if protected {
            CrmCore::enable_workspace_encryption(&mut slot, &live_path, WORKSPACE_KEY).unwrap();
            assert_snapshot(slot.as_ref().unwrap());
        }
        let core = slot.as_mut().unwrap();
        if protected {
            let backup = core
                .create_local_backup_with_key(snapshot, BACKUP_KEY)
                .unwrap();
            assert!(backup.metadata.encrypted);
        } else {
            assert!(!plain.metadata.encrypted);
        }
        let committed_database_bytes = fs::read(snapshot.join("900crm.db")).unwrap();
        let committed_metadata_bytes = fs::read(snapshot.join("metadata.json")).unwrap();
        let newer_contact = create_contact(core, "Newerprint");
        core.move_deal_stage(&deal.id, "Proposal", None).unwrap();
        core.set_custom_field_value(field.id.clone(), deal.id.clone(), "changed field".into())
            .unwrap();
        let mut newer_draft = quote_draft.clone();
        newer_draft.lines[0].unit_price_minor = 400;
        let newer_quote = core
            .save_deal_quote(&deal.id, Some(&quote.updated_at), newer_draft)
            .unwrap();

        if protected {
            let denied = CrmCore::restore_local_backup_with_key(
                &mut slot,
                &live_path,
                snapshot,
                true,
                WORKSPACE_KEY,
            )
            .unwrap_err();
            assert!(matches!(denied.error, CrmError::EncryptionKeyRejected(_)));
            let active = slot.as_ref().unwrap();
            assert_search(active, "Newerprint", &newer_contact);
            assert_eq!(active.get_deal(&deal.id).unwrap().stage, "Proposal");
            assert_eq!(active.get_deal_quote(&deal.id).unwrap(), Some(newer_quote));
            assert_eq!(
                active.list_custom_field_values("deal", &deal.id).unwrap()[0].value,
                "changed field"
            );
            CrmCore::restore_local_backup_with_key(
                &mut slot, &live_path, snapshot, true, BACKUP_KEY,
            )
            .unwrap();
        } else {
            CrmCore::restore_local_backup_with_core(&mut slot, &live_path, snapshot, true).unwrap();
        }
        assert_eq!(
            fs::read(snapshot.join("900crm.db")).unwrap(),
            committed_database_bytes
        );
        assert_eq!(
            fs::read(snapshot.join("metadata.json")).unwrap(),
            committed_metadata_bytes
        );

        drop(slot.take());
        let restored = if protected {
            assert!(matches!(
                CrmCore::open(&live_path),
                Err(CrmError::EncryptionKeyRequired(_))
            ));
            assert!(matches!(
                CrmCore::open_with_key(&live_path, BACKUP_KEY),
                Err(CrmError::EncryptionKeyRejected(_))
            ));
            CrmCore::open_with_key(&live_path, WORKSPACE_KEY).unwrap()
        } else {
            CrmCore::open(&live_path).unwrap()
        };
        assert_eq!(restored.workspace_encrypted(), protected);
        assert_snapshot(&restored);
        assert!(restored
            .global_search("Newerprint", None)
            .unwrap()
            .is_empty());
        slot = Some(restored);
    }
    let restored = slot.as_mut().unwrap();
    restored
        .move_deal_stage(&deal.id, "Proposal", None)
        .unwrap();
    assert_eq!(
        transition_counts(restored),
        [(1, 1), (1, 1), (1, 0), (0, 0), (0, 0)]
    );
    let mut updated_draft = quote_draft;
    updated_draft.terms = "Updated after recovery".into();
    let revision = restored
        .save_deal_quote(&deal.id, Some(&quote.updated_at), updated_draft.clone())
        .unwrap();
    assert_eq!(revision.draft, updated_draft);
    assert_eq!(revision.totals, quote.totals);
    assert_eq!(revision.created_at, quote.created_at);
    assert_ne!(revision.updated_at, quote.updated_at);
}
