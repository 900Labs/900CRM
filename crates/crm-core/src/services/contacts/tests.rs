use super::*;

fn open_core() -> CrmCore {
    CrmCore::from_database(storage::Database::reference_schema().unwrap()).unwrap()
}

fn create_contact(
    core: &mut CrmCore,
    name: &str,
    email: Option<&str>,
    owner: Option<&str>,
) -> Contact {
    core.create_contact_with_lifecycle(
        None,
        Some(name.into()),
        None,
        None,
        email.map(str::to_owned),
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        owner.map(str::to_owned),
    )
    .unwrap()
}

fn assert_matches(core: &CrmCore, query: &str, ids: &[&str]) {
    let rows = core.search_contacts(query).unwrap();
    assert_eq!(
        rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(),
        ids
    );
    let page = core
        .list_contacts(Some(ContactListParams {
            search_query: Some(query.into()),
            ..Default::default()
        }))
        .unwrap();
    assert_eq!(page.total as usize, ids.len());
    assert_eq!(
        page.contacts
            .iter()
            .map(|row| row.id.as_str())
            .collect::<Vec<_>>(),
        ids
    );
}

fn assert_fts_integrity(core: &CrmCore) {
    core.db
        .conn
        .execute(
            "INSERT INTO contacts_fts(contacts_fts, rank) VALUES ('integrity-check', 1)",
            [],
        )
        .unwrap();
}

#[test]
fn merge_preserves_bookmark_identity_and_titles_and_reassigns_deals() {
    let mut core = open_core();
    let target = create_contact(&mut core, "Primary", None, None);
    let source = create_contact(
        &mut core,
        "Duplicate",
        Some("transfer@example.test"),
        Some("Source owner"),
    );
    let deal = core
        .create_deal(
            "Renewal".into(),
            None,
            None,
            None,
            None,
            None,
            Some(source.id.clone()),
            None,
            None,
        )
        .unwrap();
    for (id, title, kind, destination) in [
        (
            &target.id,
            "Existing account",
            "url",
            "https://example.test/account",
        ),
        (
            &source.id,
            "Archived bookmark",
            "url",
            "https://example.test/archive",
        ),
        (
            &source.id,
            "Source account",
            "url",
            "https://example.test/account",
        ),
        (&source.id, "Source notes", "path", "/work/notes.txt"),
    ] {
        let link = core
            .create_entity_link(
                "contact".into(),
                id.clone(),
                Some(title.into()),
                kind.into(),
                destination.into(),
            )
            .unwrap();
        if title == "Archived bookmark" {
            core.delete_entity_link(&link.id).unwrap();
        }
    }
    let links =
        |core: &CrmCore, id: &str| core.list_entity_links("contact".into(), id.into()).unwrap();
    let target_links = links(&core, &target.id);
    let source_links = links(&core, &source.id);

    let merged = core.merge_contacts(&target.id, &source.id).unwrap();
    assert_eq!(merged.owner.as_deref(), Some("Source owner"));
    let saved_deal = core.get_deal(&deal.id).unwrap();
    assert_eq!(saved_deal.contact_id.as_deref(), Some(target.id.as_str()));
    assert_ne!(saved_deal.updated_at, deal.updated_at);
    let merged_links = links(&core, &target.id);
    assert_eq!(merged_links.len(), 3);
    for original in target_links.iter().chain(&source_links) {
        let moved = merged_links
            .iter()
            .find(|link| link.id == original.id)
            .unwrap();
        assert_eq!(
            (&moved.title, &moved.kind, &moved.target),
            (&original.title, &original.kind, &original.target)
        );
    }
    assert_matches(&core, "transfer", &[&target.id]);
    assert_fts_integrity(&core);

    core.restore_contact(&source.id).unwrap();
    assert!(links(&core, &source.id).is_empty());
    let other = create_contact(&mut core, "Another", None, Some("Keep owner"));
    let merged = core.merge_contacts(&other.id, &source.id).unwrap();
    assert_eq!(merged.owner.as_deref(), Some("Keep owner"));
}

#[test]
fn contact_search_indexes_current_values_across_edits_links_and_restore() {
    let mut core = open_core();
    let contact = create_contact(
        &mut core,
        "Beforetoken",
        Some("beforemail@example.test"),
        None,
    );
    let unrelated = create_contact(&mut core, "Unrelatedtoken", None, None);
    assert_matches(&core, "Beforetoken", &[&contact.id]);
    core.update_contact(
        &contact.id,
        None,
        Some("Aftertoken".into()),
        None,
        Some("Formerorg".into()),
        Some(String::new()),
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .unwrap();
    assert_matches(&core, "Beforetoken", &[]);
    assert_matches(&core, "beforemail", &[]);
    assert_matches(&core, "Aftertoken", &[&contact.id]);
    assert_matches(&core, "Formerorg", &[&contact.id]);

    let organization = core
        .create_organization(
            "Currentorg".into(),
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
        .unwrap();
    core.link_contact_to_organization(&contact.id, Some(organization.id))
        .unwrap();
    assert_matches(&core, "Formerorg", &[]);
    assert_matches(&core, "Currentorg", &[&contact.id]);
    core.link_contact_to_organization(&contact.id, None)
        .unwrap();
    assert_matches(&core, "Currentorg", &[&contact.id]);
    assert_fts_integrity(&core);

    for _ in 0..2 {
        core.delete_contact(&contact.id).unwrap();
        assert_matches(&core, "Aftertoken", &[]);
        assert_fts_integrity(&core);
        core.restore_contact(&contact.id).unwrap();
        assert_matches(&core, "Aftertoken", &[&contact.id]);
        assert_fts_integrity(&core);
    }
    assert_matches(&core, "Unrelatedtoken", &[&unrelated.id]);
}

#[test]
fn rejected_storage_edit_keeps_search_intact_when_outer_transaction_commits() {
    let mut core = open_core();
    let person = create_contact(&mut core, "Unchanged", None, None);
    let tx = core.db.conn.transaction().unwrap();
    storage::contacts::set_contact_owner(&tx, &person.id, Some("seller")).unwrap();
    let result = storage::contacts::update_contact(
        &tx,
        &person.id,
        None,
        Some("Rejected"),
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        Some(Some("absent-organization")),
        None,
        None,
    );
    assert!(matches!(result, Err(CrmError::Database(message)) if message.contains("FOREIGN KEY")));
    tx.commit().unwrap();
    let saved = storage::contacts::get_contact(&core.db.conn, &person.id).unwrap();
    assert_eq!(saved.owner.as_deref(), Some("seller"));
    assert_matches(&core, "Unchanged", &[&person.id]);
    assert_matches(&core, "Rejected", &[]);
    assert_fts_integrity(&core);
}

#[test]
fn failed_merge_rolls_back_bookmarks_owner_deal_and_search_index() {
    let mut core = open_core();
    let target = create_contact(&mut core, "Primary", None, None);
    let source = create_contact(
        &mut core,
        "Duplicate",
        Some("rollbacktoken@example.test"),
        Some("Source owner"),
    );
    let deal = core
        .create_deal(
            "Renewal".into(),
            None,
            None,
            None,
            None,
            None,
            Some(source.id.clone()),
            None,
            None,
        )
        .unwrap();
    let link = core
        .create_entity_link(
            "contact".into(),
            source.id.clone(),
            Some("Source account".into()),
            "url".into(),
            "https://example.test/account".into(),
        )
        .unwrap();
    core.db
        .conn
        .execute_batch(
            "CREATE TRIGGER fail_archive BEFORE UPDATE OF deleted_at ON contacts
         WHEN NEW.deleted_at IS NOT NULL
         BEGIN SELECT RAISE(ABORT, 'archive failed'); END;",
        )
        .unwrap();

    let error = core.merge_contacts(&target.id, &source.id).unwrap_err();
    assert!(matches!(error, CrmError::Database(message) if message.contains("archive failed")));
    let still_target = core.get_contact(&target.id).unwrap();
    assert_eq!(still_target.owner, target.owner);
    assert_eq!(still_target.email, target.email);
    let still_deal = core.get_deal(&deal.id).unwrap();
    assert_eq!(still_deal.contact_id, deal.contact_id);
    assert_eq!(still_deal.updated_at, deal.updated_at);
    let still_link = storage::links::get_link(&core.db.conn, &link.id).unwrap();
    assert_eq!(still_link.entity_id, source.id);
    assert_eq!(still_link.updated_at, link.updated_at);
    assert_matches(&core, "rollbacktoken", &[&source.id]);
    assert_fts_integrity(&core);
}

#[test]
fn contact_list_and_search_propagate_count_query_failures() {
    let mut core = open_core();
    create_contact(&mut core, "Counttoken", None, None);
    core.db
        .conn
        .create_scalar_function(
            "count",
            0,
            rusqlite::functions::FunctionFlags::SQLITE_UTF8,
            |_| -> rusqlite::Result<i64> {
                Err(rusqlite::Error::UserFunctionError(Box::new(
                    std::io::Error::other("contact count failed"),
                )))
            },
        )
        .unwrap();

    for query in [None, Some("Counttoken".into())] {
        let error = core
            .list_contacts(Some(ContactListParams {
                search_query: query,
                ..Default::default()
            }))
            .unwrap_err();
        assert!(
            matches!(error, CrmError::Database(message) if message.contains("contact count failed"))
        );
    }
}
