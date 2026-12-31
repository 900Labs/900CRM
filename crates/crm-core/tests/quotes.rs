use std::{fs, path::PathBuf};

use crm_core::{
    errors::CrmError,
    services::quotes::{QuoteDraft, QuoteLine, QUOTE_CONFLICT},
    storage::sync,
    utils::uuid::new_uuid,
    CrmCore,
};
use rusqlite::Connection;

struct QuoteFixture(PathBuf);

impl QuoteFixture {
    fn new() -> (Self, CrmCore) {
        let fixture = Self(std::env::temp_dir().join(format!("900crm-quote-{}", new_uuid())));
        let core = fixture.open();
        (fixture, core)
    }

    fn open(&self) -> CrmCore {
        CrmCore::open(&self.0).unwrap()
    }

    fn connection(&self) -> Connection {
        Connection::open(self.0.join("900crm.db")).unwrap()
    }
}

impl Drop for QuoteFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn draft() -> QuoteDraft {
    QuoteDraft {
        title: "Warehouse installation".to_owned(),
        seller: "Field Services".to_owned(),
        seller_details: "29 Test Street".to_owned(),
        customer: "Atlas Systems".to_owned(),
        customer_details: String::new(),
        issued_on: "2026-12-14".to_owned(),
        valid_until: Some("2026-12-31".to_owned()),
        currency: "USD".to_owned(),
        tax_basis_points: 825,
        terms: "Installation within four weeks.".to_owned(),
        lines: vec![QuoteLine {
            description: "Installation".to_owned(),
            quantity_millis: 1500,
            unit_price_minor: 1099,
        }],
    }
}

fn create_deal(core: &mut CrmCore, name: &str) -> String {
    core.create_deal(
        name.to_owned(),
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
fn saves_one_quote_per_deal_across_reopen_and_rejects_stale_updates() {
    let (fixture, mut core) = QuoteFixture::new();
    let deal = create_deal(&mut core, "Warehouse installation");
    let other_deal = create_deal(&mut core, "Another deal");
    assert_eq!(core.get_deal_quote(&deal).unwrap(), None);

    let first = core.save_deal_quote(&deal, None, draft()).unwrap();
    assert_eq!(first.totals.line_totals_minor, vec![1_649]);
    assert_eq!(first.totals.tax_minor, 136);
    assert_eq!(first.totals.total_minor, 1_785);
    assert_eq!(core.save_deal_quote(&deal, None, draft()).unwrap(), first);
    assert_eq!(core.get_deal_quote(&other_deal).unwrap(), None);
    drop(core);

    let mut core = fixture.open();
    assert_eq!(core.get_deal_quote(&deal).unwrap(), Some(first.clone()));
    let mut changed = draft();
    changed.lines[0].unit_price_minor = 400;
    let updated = core
        .save_deal_quote(&deal, Some(&first.updated_at), changed)
        .unwrap();
    assert_eq!(updated.created_at, first.created_at);
    assert_ne!(updated.updated_at, first.updated_at);
    assert_eq!(updated.totals.total_minor, 650);

    assert!(matches!(
        core.save_deal_quote(&deal, Some(&first.updated_at), draft()),
        Err(CrmError::InvalidInput(message)) if message == QUOTE_CONFLICT
    ));

    let audit = core.list_recent_audit_log(100).unwrap();
    let actions: Vec<_> = audit
        .iter()
        .filter(|entry| entry.entity_type.as_deref() == Some("quote"))
        .map(|entry| entry.action.as_str())
        .collect();
    assert_eq!(actions, ["update", "create"]);
    let connection = fixture.connection();
    let changes = sync::get_all_pending_changes(&connection).unwrap();
    let revisions: Vec<_> = changes
        .iter()
        .filter(|change| change.entity_type == "quote")
        .collect();
    assert_eq!(revisions.len(), 2);
    assert_eq!(revisions[0].entity_id, deal);
    assert_eq!(revisions[0].new_value, revisions[1].old_value);

    core.delete_deal(&deal).unwrap();
    assert!(matches!(
        core.get_deal_quote(&deal),
        Err(CrmError::NotFound(_))
    ));
    assert!(matches!(
        core.save_deal_quote(&deal, Some(&updated.updated_at), draft()),
        Err(CrmError::NotFound(_))
    ));
}

#[test]
fn rolls_back_quote_data_if_audit_recording_fails() {
    let (fixture, mut core) = QuoteFixture::new();
    let deal = create_deal(&mut core, "Warehouse installation");
    let connection = fixture.connection();
    connection
        .execute_batch(
            "CREATE TRIGGER reject_quote_audit
             BEFORE INSERT ON audit_log WHEN NEW.entity_type = 'quote'
             BEGIN
               SELECT RAISE(ABORT, 'fixture rejected audit write');
             END;",
        )
        .unwrap();

    assert!(core.save_deal_quote(&deal, None, draft()).is_err());
    assert_eq!(core.get_deal_quote(&deal).unwrap(), None);
    assert!(!sync::get_all_pending_changes(&connection)
        .unwrap()
        .iter()
        .any(|change| change.entity_type == "quote"));

    connection
        .execute_batch("DROP TRIGGER reject_quote_audit;")
        .unwrap();
    assert!(core.save_deal_quote(&deal, None, draft()).is_ok());
}

#[test]
fn existing_schema_17_deals_can_add_quotes_after_upgrade() {
    let (fixture, mut core) = QuoteFixture::new();
    let deal = create_deal(&mut core, "Existing deal");
    drop(core);

    let connection = fixture.connection();
    connection
        .execute_batch("DROP TABLE deal_quotes; PRAGMA user_version = 17;")
        .unwrap();
    drop(connection);

    let mut upgraded = fixture.open();
    assert_eq!(upgraded.get_deal(&deal).unwrap().title, "Existing deal");
    assert_eq!(upgraded.get_deal_quote(&deal).unwrap(), None);
    assert_eq!(
        upgraded
            .save_deal_quote(&deal, None, draft())
            .unwrap()
            .totals
            .total_minor,
        1_785
    );
}
