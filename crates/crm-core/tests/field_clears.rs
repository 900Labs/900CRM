use crm_core::CrmCore;

#[test]
fn cleared_optional_text_stays_empty_after_reopening_and_omitted_fields_survive() {
    let path = std::env::temp_dir().join(format!("900crm-clear-{}", uuid::Uuid::new_v4()));
    let mut core = CrmCore::open(&path).unwrap();
    let contact = core
        .create_contact(
            None,
            Some("Test".into()),
            Some("Family".into()),
            None,
            Some("test@example.test".into()),
            None,
            Some("12 Market Road".into()),
            Some("Kampala".into()),
            Some("Uganda".into()),
            None,
            Some("Keep".into()),
        )
        .unwrap();
    let deal = core
        .create_deal(
            "Test deal".into(),
            Some(50.0),
            None,
            None,
            None,
            None,
            None,
            None,
            Some("Old".into()),
        )
        .unwrap();
    let activity = core
        .create_activity(
            "call".into(),
            "Follow up".into(),
            Some("Old".into()),
            None,
            None,
            None,
        )
        .unwrap();
    core.update_contact(
        &contact.id,
        None,
        None,
        Some(String::new()),
        None,
        Some(String::new()),
        None,
        None,
        Some(String::new()),
        None,
        None,
        None,
    )
    .unwrap();
    core.update_deal(
        &deal.id,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        Some(String::new()),
    )
    .unwrap();
    core.update_activity(
        &activity.id,
        None,
        None,
        Some(String::new()),
        None,
        None,
        None,
        None,
    )
    .unwrap();
    drop(core);

    let reopened = CrmCore::open(&path).unwrap();
    let saved = reopened.get_contact(&contact.id).unwrap();
    assert!(saved.email.is_empty() && saved.last_name.is_empty() && saved.city.is_empty());
    assert_eq!(
        (saved.address, saved.country, saved.notes),
        (contact.address, contact.country, contact.notes)
    );
    let deal = reopened.get_deal(&deal.id).unwrap();
    assert!(deal.notes.is_empty());
    assert_eq!(deal.value, 50.0);
    let activity = reopened.get_activity(&activity.id).unwrap();
    assert!(activity.description.is_empty());
    assert_eq!(activity.title, "Follow up");
    drop(reopened);
    std::fs::remove_dir_all(path).unwrap();
}
