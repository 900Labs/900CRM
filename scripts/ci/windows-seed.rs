// Built only as a temporary example in the checked-out v0.9.0 crm-core.
// Generate a real schema 10 workspace without requiring the old UI to start.
use crm_core::CrmCore;
use serde_json::json;
use std::{env, fs, path::PathBuf};

fn main() {
    let dir = PathBuf::from(env::var_os("RUNNER_TEMP").unwrap()).join("900crm-legacy");
    fs::create_dir(&dir).unwrap();
    let mut core = CrmCore::open(&dir.join("workspace")).unwrap();
    let contact = core
        .create_contact(
            None,
            Some("Synthetic Windows".into()),
            Some("Upgrade Sentinel".into()),
            None,
            Some("upgrade@example.test".into()),
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
    let deal = core
        .create_deal(
            "Synthetic Upgrade Deal".into(),
            Some(123.45),
            Some("EUR".into()),
            Some("Lead".into()),
            Some(25),
            None,
            Some(contact.id.clone()),
            None,
            None,
        )
        .unwrap();
    let call = core
        .create_activity(
            "call".into(),
            "Synthetic Upgrade Call".into(),
            None,
            Some("2027-01-15T14:00:00Z".into()),
            Some(contact.id.clone()),
            Some(deal.id.clone()),
        )
        .unwrap();
    core.update_setting("language".into(), "fr".into()).unwrap();
    let snapshot = core.create_local_backup(&dir.join("snapshot")).unwrap();
    assert_eq!(snapshot.metadata.schema_version, 10);
    let ids = json!({ "contact": contact.id, "deal": deal.id, "call": call.id });
    fs::write(dir.join("ids.json"), ids.to_string()).unwrap();
}
