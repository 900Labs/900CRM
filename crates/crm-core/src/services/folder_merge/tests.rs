use std::fs;
use std::path::PathBuf;

use rusqlite::params;

use super::*;

struct Fixture {
    incoming: CrmCore,
    local: CrmCore,
    folder: PathBuf,
    root: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("900crm-transfer-test-{}", new_uuid()));
        let folder = root.join("transfer");
        fs::create_dir_all(&folder).unwrap();
        Self {
            incoming: CrmCore::open(&root.join("incoming")).unwrap(),
            local: CrmCore::open(&root.join("local")).unwrap(),
            folder,
            root,
        }
    }

    fn export(&self) -> FolderMergeExport {
        self.incoming
            .folder_merge_export(&self.folder, true)
            .unwrap()
    }

    fn preview(&self, file: &FolderMergeExport) -> FolderMergePreview {
        self.local
            .folder_merge_preview(&self.folder, &file.file_name)
            .unwrap()
    }

    fn apply(
        &mut self,
        preview: &FolderMergePreview,
        choice: FolderMergeChoice,
    ) -> FolderMergeResult {
        let resolutions = preview
            .conflicts
            .iter()
            .map(|conflict| FolderMergeResolution {
                id: conflict.id.clone(),
                choice,
            })
            .collect();
        self.local
            .folder_merge_apply(
                &self.folder,
                &preview.file_name,
                &preview.preview_token,
                resolutions,
            )
            .unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn seed(core: &CrmCore, sql: &str) {
    core.db.conn.execute_batch(sql).unwrap();
}

fn scalar<T: rusqlite::types::FromSql>(core: &CrmCore, sql: &str) -> T {
    core.db.conn.query_row(sql, [], |row| row.get(0)).unwrap()
}

fn contact(core: &CrmCore, id: &str, name: &str) {
    core.db
        .conn
        .execute(
            "INSERT INTO contacts(id, first_name, created_at, updated_at, device_id)
         VALUES (?, ?, '2026-01-01', '2026-01-01', ?)",
            params![id, name, core.device_id()],
        )
        .unwrap();
}

#[test]
fn copies_business_records_relationships_notes_tags_and_quotes_without_device_data() {
    let mut fixture = Fixture::new();
    contact(&fixture.incoming, "c1", "Alice");
    seed(&fixture.incoming, "
        INSERT INTO organizations(id,name,created_at,updated_at,device_id) VALUES ('o1','Example','2026-01-01','2026-01-01','source');
        UPDATE contacts SET organization_id='o1' WHERE id='c1';
        INSERT INTO deals(id,title,contact_id,organization_id,created_at,updated_at) VALUES ('d1','Software','c1','o1','2026-01-01','2026-01-01');
        INSERT INTO activities(id,title,contact_id,deal_id,completed,created_at,updated_at) VALUES ('a1','Visit','c1','d1',1,'2026-01-01','2026-01-01');
        INSERT INTO notes(id,content,body,entity_type,entity_id,created_at,updated_at) VALUES ('n1','Legacy note','Client note','activity','a1','2026-01-01','2026-01-01');
        INSERT INTO tags(id,name,created_at) VALUES ('t1','Partner','2026-01-01');
        INSERT INTO entity_tags(entity_type,entity_id,tag_id) VALUES ('organization','o1','t1');
        INSERT INTO deal_contacts(id,deal_id,contact_id,role,is_primary,created_at,device_id) VALUES ('dc1','d1','c1','buyer',1,'2026-01-01','source');
        INSERT INTO activity_links(id,activity_id,entity_type,entity_id,created_at,device_id) VALUES ('al1','a1','organization','o1','2026-01-01','source');
        INSERT INTO entity_links(id,entity_type,entity_id,kind,target,created_at,updated_at,device_id) VALUES ('link','deal','d1','file','/private/fixture/secret.txt','2026-01-01','2026-01-01','source');
        INSERT INTO settings(key,value,updated_at) VALUES ('synthetic_secret','source-only-secret','2026-01-01');
        INSERT INTO audit_log(id,actor_type,action,after_json,created_at,device_id)
        VALUES ('foreign-audit','desktop_app','source-only-action','source-audit-secret','2026-01-01','source');
    ");
    let quote = serde_json::json!({
        "title":"Software quote","seller":"Example","sellerDetails":"","customer":"Alice",
        "customerDetails":"","issuedOn":"2026-12-14","validUntil":null,"currency":"USD",
        "taxBasisPoints":825,"terms":"","lines":[{"description":"Installation","quantityMillis":1500,"unitPriceMinor":1099}]
    }).to_string();
    fixture.incoming.db.conn.execute(
        "INSERT INTO deal_quotes(deal_id,data_json,created_at,updated_at,device_id) VALUES ('d1',?,'2026-01-01','2026-01-01','source')",
        [quote],
    ).unwrap();
    seed(
        &fixture.local,
        "
        UPDATE settings SET value='dark' WHERE key='theme';
        INSERT INTO audit_log(id,actor_type,action,created_at,device_id)
        VALUES ('local-audit','desktop_app','existing-local','2026-01-01','local');
    ",
    );
    let local_device = fixture.local.device_id().to_owned();

    assert!(fixture
        .incoming
        .folder_merge_export(&fixture.folder, false)
        .is_err());
    assert_eq!(fs::read_dir(&fixture.folder).unwrap().count(), 0);
    let transfer = fixture.export();
    assert_eq!(transfer.record_count, 10);
    let raw = fs::read_to_string(fixture.folder.join(&transfer.file_name)).unwrap();
    for excluded in [
        "source-only-secret",
        "source-audit-secret",
        "private/fixture",
        fixture.incoming.device_id(),
    ] {
        assert!(
            !raw.contains(excluded),
            "unexpected transfer content {excluded}"
        );
    }
    assert_eq!(
        fixture.local.folder_merge_list(&fixture.folder).unwrap()[0].file_name,
        transfer.file_name
    );
    let preview = fixture.preview(&transfer);
    assert_eq!(preview.new_count, 10);
    assert!(preview.conflicts.is_empty());
    assert_eq!(
        fixture
            .apply(&preview, FolderMergeChoice::Incoming)
            .inserted_count,
        10
    );
    assert_eq!(fixture.local.device_id(), local_device);
    assert_eq!(
        scalar::<String>(
            &fixture.local,
            "SELECT device_id FROM contacts WHERE id='c1'"
        ),
        local_device
    );
    assert_eq!(
        scalar::<String>(
            &fixture.local,
            "SELECT value FROM settings WHERE key='theme'"
        ),
        "dark"
    );
    assert_eq!(
        scalar::<String>(&fixture.local, "SELECT body FROM notes WHERE id='n1'"),
        "Client note"
    );
    assert_eq!(
        scalar::<String>(
            &fixture.local,
            "SELECT json_extract(data_json,'$.title') FROM deal_quotes WHERE deal_id='d1'"
        ),
        "Software quote"
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM deal_contacts WHERE is_primary=1"
        ),
        1
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM activity_links WHERE entity_id='o1'"
        ),
        1
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM entity_tags WHERE tag_id='t1'"
        ),
        1
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM contacts_fts WHERE contacts_fts MATCH 'Alice'"
        ),
        1
    );
    assert_eq!(
        scalar::<i64>(&fixture.local, "SELECT count(*) FROM audit_log"),
        2
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM sync_changelog WHERE field_name='__folder_merge__'"
        ),
        10
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM deal_stage_history WHERE deal_id='d1' AND from_stage IS NULL"
        ),
        1
    );
    let again = fixture.preview(&transfer);
    assert_eq!(again.unchanged_count, 10);
    assert_eq!(
        fixture
            .apply(&again, FolderMergeChoice::Incoming)
            .unchanged_count,
        10
    );
    assert_eq!(
        scalar::<i64>(&fixture.local, "SELECT count(*) FROM audit_log"),
        2
    );
}

#[test]
fn shows_both_versions_and_requires_exact_conflict_choices() {
    let mut fixture = Fixture::new();
    contact(&fixture.incoming, "c1", "Incoming name");
    contact(&fixture.local, "c1", "Local name");
    contact(&fixture.local, "c2", "Independent local contact");
    let file = fixture.export();
    let preview = fixture.preview(&file);
    assert_eq!(preview.conflicts[0].id, "contact:c1");
    assert_eq!(preview.conflicts[0].fields[0].name, "first_name");
    assert_eq!(
        preview.conflicts[0].fields[0].local.as_deref(),
        Some("Local name")
    );
    assert_eq!(
        preview.conflicts[0].fields[0].incoming.as_deref(),
        Some("Incoming name")
    );
    for resolutions in [
        Vec::new(),
        vec![FolderMergeResolution {
            id: "contact:c2".into(),
            choice: FolderMergeChoice::Incoming,
        }],
        vec![
            FolderMergeResolution {
                id: "contact:c1".into(),
                choice: FolderMergeChoice::Incoming,
            },
            FolderMergeResolution {
                id: "contact:c1".into(),
                choice: FolderMergeChoice::Local,
            },
        ],
    ] {
        assert!(fixture
            .local
            .folder_merge_apply(
                &fixture.folder,
                &file.file_name,
                &preview.preview_token,
                resolutions,
            )
            .is_err());
    }
    assert_eq!(
        fixture
            .apply(&preview, FolderMergeChoice::Local)
            .kept_local_count,
        1
    );
    assert_eq!(
        fixture.local.get_contact("c1").unwrap().first_name,
        "Local name"
    );
    let preview = fixture.preview(&file);
    assert_eq!(
        fixture
            .apply(&preview, FolderMergeChoice::Incoming)
            .updated_count,
        1
    );
    assert_eq!(
        fixture.local.get_contact("c1").unwrap().first_name,
        "Incoming name"
    );
    assert_eq!(
        fixture.local.get_contact("c2").unwrap().first_name,
        "Independent local contact"
    );
}

#[test]
fn does_not_restore_archived_rows_or_drop_unshared_relationships() {
    let mut fixture = Fixture::new();
    for core in [&fixture.incoming, &fixture.local] {
        contact(core, "c1", "Existing contact");
        seed(core, "
            INSERT INTO deals(id,title,contact_id,created_at,updated_at) VALUES ('d1','Deal','c1','2026-01-01','2026-01-01');
            INSERT INTO deal_contacts(id,deal_id,contact_id,is_primary,created_at,device_id)
            VALUES ('dc1','d1','c1',1,'2026-01-01','fixture');
        ");
    }
    contact(&fixture.incoming, "c2", "Incoming contact");
    contact(&fixture.incoming, "c3", "Archived locally");
    contact(&fixture.local, "c3", "Archived locally");
    seed(
        &fixture.incoming,
        "
        UPDATE deals SET contact_id='c2' WHERE id='d1';
        UPDATE deal_contacts SET is_primary=0, deleted_at='2026-02-01' WHERE id='dc1';
        INSERT INTO deal_contacts(id,deal_id,contact_id,is_primary,created_at,device_id)
        VALUES ('dc2','d1','c2',1,'2026-01-01','source');
        INSERT INTO notes(id,content,entity_type,entity_id,created_at,updated_at)
        VALUES ('n1','Related to deleted contact','contact','c3','2026-01-01','2026-01-01');
    ",
    );
    seed(
        &fixture.local,
        "UPDATE contacts SET deleted_at='2026-02-02' WHERE id='c3'",
    );
    let file = fixture.export();
    let preview = fixture.preview(&file);
    assert_eq!(preview.skipped_count, 2);
    assert_eq!(preview.conflicts.len(), 1);
    assert_eq!(
        fixture
            .apply(&preview, FolderMergeChoice::Incoming)
            .skipped_count,
        2
    );
    assert!(fixture.local.get_contact("c3").is_err());
    assert_eq!(
        scalar::<i64>(&fixture.local, "SELECT count(*) FROM notes"),
        0
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM deal_contacts WHERE deleted_at IS NULL"
        ),
        2
    );
    assert_eq!(
        scalar::<String>(
            &fixture.local,
            "SELECT contact_id FROM deal_contacts WHERE is_primary=1"
        ),
        "c2"
    );
    assert_eq!(
        fixture.local.get_deal("d1").unwrap().contact_id.as_deref(),
        Some("c2")
    );
}

#[test]
fn uses_local_identity_for_equivalent_independent_tags_and_links() {
    let mut fixture = Fixture::new();
    for core in [&fixture.incoming, &fixture.local] {
        contact(core, "c1", "Contact");
        seed(core, "INSERT INTO activities(id,title,created_at,updated_at) VALUES ('a1','Call','2026-01-01','2026-01-01')");
    }
    seed(&fixture.incoming, "
        INSERT INTO tags(id,name,color,created_at) VALUES ('source-tag','Partner','#333333','2026-01-01');
        INSERT INTO entity_tags(entity_type,entity_id,tag_id) VALUES ('contact','c1','source-tag');
        INSERT INTO activity_links(id,activity_id,entity_type,entity_id,created_at,device_id)
        VALUES ('source-link','a1','contact','c1','2026-01-01','fixture');
    ");
    seed(&fixture.local, "
        INSERT INTO tags(id,name,color,created_at) VALUES ('local-tag','Partner','#000000','2026-01-01');
        INSERT INTO activity_links(id,activity_id,entity_type,entity_id,created_at,device_id)
        VALUES ('local-link','a1','contact','c1','2026-01-01','fixture');
    ");
    let file = fixture.export();
    let preview = fixture.preview(&file);
    assert_eq!(preview.new_count, 1);
    assert_eq!(preview.unchanged_count, 3);
    assert_eq!(preview.conflicts[0].id, "tag:source-tag");
    let result = fixture.apply(&preview, FolderMergeChoice::Incoming);
    assert_eq!((result.inserted_count, result.updated_count), (1, 1));
    assert_eq!(
        scalar::<String>(&fixture.local, "SELECT tag_id FROM entity_tags"),
        "local-tag"
    );
    assert_eq!(
        scalar::<String>(&fixture.local, "SELECT id FROM activity_links"),
        "local-link"
    );
    assert_eq!(fixture.preview(&file).unchanged_count, 5);
}

#[test]
fn legacy_tag_detach_survives_repeat_transfer_and_can_be_reapplied_locally() {
    let mut fixture = Fixture::new();
    for core in [&fixture.incoming, &fixture.local] {
        contact(core, "c1", "Shared customer");
        seed(
            core,
            "
            INSERT INTO tags(id,name,created_at) VALUES ('t1','Partner','2026-01-01');
            INSERT INTO entity_tags(entity_type,entity_id,tag_id) VALUES ('contact','c1','t1');
        ",
        );
    }

    let file = fixture.export();
    assert_eq!(fixture.preview(&file).unchanged_count, 3);

    fixture
        .local
        .remove_tag_from_entity("contact".to_owned(), "c1".to_owned(), "t1".to_owned())
        .unwrap();
    let preview = fixture.preview(&file);
    assert_eq!((preview.new_count, preview.skipped_count), (0, 1));
    assert!(preview.conflicts.is_empty());
    let result = fixture.apply(&preview, FolderMergeChoice::Incoming);
    assert_eq!((result.inserted_count, result.skipped_count), (0, 1));
    assert!(fixture
        .local
        .list_tags_for_entity("contact".to_owned(), "c1".to_owned())
        .unwrap()
        .is_empty());

    fixture
        .local
        .remove_tag_from_entity("contact".to_owned(), "c1".to_owned(), "t1".to_owned())
        .unwrap();
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM tag_links WHERE tag_id='t1' AND deleted_at IS NOT NULL"
        ),
        1
    );
    assert_eq!(
        scalar::<String>(
            &fixture.local,
            "SELECT device_id FROM tag_links WHERE tag_id='t1'"
        ),
        fixture.local.device_id()
    );

    fixture
        .local
        .apply_tag_to_entity("contact".to_owned(), "c1".to_owned(), "t1".to_owned())
        .unwrap();
    assert_eq!(
        fixture
            .local
            .list_tags_for_entity("contact".to_owned(), "c1".to_owned())
            .unwrap()[0]
            .id,
        "t1"
    );
    let preview = fixture.preview(&file);
    assert_eq!((preview.unchanged_count, preview.skipped_count), (3, 0));
    assert!(preview.conflicts.is_empty());
}

#[test]
fn deal_value_keeps_its_exact_bits_in_both_transfer_directions() {
    let mut fixture = Fixture::new();
    let value = 99_943_327_873_337.81_f64;
    let deal = fixture
        .incoming
        .create_deal(
            "Exact deal value".to_owned(),
            Some(value),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
    assert_eq!(deal.value.to_bits(), value.to_bits());

    let file = fixture.export();
    let preview = fixture.preview(&file);
    assert_eq!(preview.new_count, 1);
    let result = fixture.apply(&preview, FolderMergeChoice::Incoming);
    assert_eq!(result.inserted_count, 1);
    assert_eq!(
        fixture.local.get_deal(&deal.id).unwrap().value.to_bits(),
        value.to_bits()
    );

    let preview = fixture.preview(&file);
    assert_eq!(preview.unchanged_count, 1);
    assert!(preview.conflicts.is_empty());
    let reverse_file = fixture
        .local
        .folder_merge_export(&fixture.folder, true)
        .unwrap();
    let reverse = fixture
        .incoming
        .folder_merge_preview(&fixture.folder, &reverse_file.file_name)
        .unwrap();
    assert_eq!(reverse.unchanged_count, 1);
    assert!(reverse.conflicts.is_empty());
}

#[test]
fn equal_name_tags_keep_local_identity_and_links_on_both_devices() {
    let mut fixture = Fixture::new();
    for core in [&fixture.incoming, &fixture.local] {
        contact(core, "c1", "Customer one");
        contact(core, "c2", "Customer two");
    }
    let tag_a = fixture
        .incoming
        .create_tag("Partner".to_owned(), None)
        .unwrap();
    let tag_b = fixture
        .local
        .create_tag("Partner".to_owned(), None)
        .unwrap();
    for (core, tag) in [
        (&mut fixture.incoming, &tag_a),
        (&mut fixture.local, &tag_b),
    ] {
        core.apply_tag_to_entity("contact".to_owned(), "c1".to_owned(), tag.id.clone())
            .unwrap();
    }

    let initial = fixture.preview(&fixture.export());
    assert_eq!(initial.unchanged_count, 4);
    assert_eq!(initial.new_count, 0);
    assert!(initial.conflicts.is_empty());
    fixture.apply(&initial, FolderMergeChoice::Incoming);

    // Send back a tag color edit and a newly linked contact from the first
    // destination. The receiving tag still has its original local ID.
    fixture.local = CrmCore::open(&fixture.root.join("local")).unwrap();
    fixture
        .local
        .update_tag(
            &tag_b.id,
            None,
            Some(super::super::TagColorUpdate::Set("#aa5522".to_owned())),
        )
        .unwrap();
    fixture
        .local
        .apply_tag_to_entity("contact".to_owned(), "c2".to_owned(), tag_b.id.clone())
        .unwrap();
    std::mem::swap(&mut fixture.incoming, &mut fixture.local);
    let back = fixture.preview(&fixture.export());
    assert_eq!(back.new_count, 1);
    assert_eq!(back.unchanged_count, 3);
    assert_eq!(back.conflicts.len(), 1);
    assert_eq!(back.conflicts[0].fields[0].name, "color");
    let result = fixture.apply(&back, FolderMergeChoice::Incoming);
    assert_eq!((result.inserted_count, result.updated_count), (1, 1));
    assert_eq!(fixture.local.list_tags().unwrap().len(), 1);
    assert_eq!(fixture.local.get_tag(&tag_a.id).unwrap().color, "#aa5522");
    assert_eq!(
        fixture
            .local
            .list_tags_for_entity("contact".to_owned(), "c2".to_owned())
            .unwrap()[0]
            .id,
        tag_a.id
    );

    fixture
        .local
        .update_tag(
            &tag_a.id,
            None,
            Some(super::super::TagColorUpdate::Set("#5522aa".to_owned())),
        )
        .unwrap();
    std::mem::swap(&mut fixture.incoming, &mut fixture.local);
    let later = fixture.preview(&fixture.export());
    assert_eq!(later.new_count, 0);
    assert_eq!(later.unchanged_count, 4);
    assert_eq!(later.conflicts.len(), 1);
    let result = fixture.apply(&later, FolderMergeChoice::Incoming);
    assert_eq!((result.inserted_count, result.updated_count), (0, 1));
    assert_eq!(fixture.local.list_tags().unwrap().len(), 1);
    assert_eq!(fixture.local.get_tag(&tag_b.id).unwrap().color, "#5522aa");
}

#[test]
fn rejects_stale_package_and_local_previews_before_writing() {
    let mut fixture = Fixture::new();
    contact(&fixture.incoming, "c1", "Incoming contact");
    let file = fixture.export();
    let preview = fixture.preview(&file);
    let file_path = fixture.folder.join(&file.file_name);
    let original = fs::read(&file_path).unwrap();
    let mut edited = original.clone();
    edited.push(b' ');
    fs::write(&file_path, edited).unwrap();
    let apply = |fixture: &mut Fixture, preview: &FolderMergePreview| {
        fixture
            .local
            .folder_merge_apply(
                &fixture.folder,
                &file.file_name,
                &preview.preview_token,
                Vec::new(),
            )
            .unwrap_err()
            .to_string()
    };
    assert!(apply(&mut fixture, &preview).contains("folder_merge_preview_stale"));
    fs::write(&file_path, original).unwrap();
    let preview = fixture.preview(&file);
    contact(&fixture.local, "c2", "Second local contact");
    assert!(apply(&mut fixture, &preview).contains("folder_merge_preview_stale"));
    let preview = fixture.preview(&file);
    let second_connection = Connection::open(fixture.local.db.db_path()).unwrap();
    second_connection
        .execute(
            "UPDATE contacts SET first_name='External change' WHERE id='c2'",
            [],
        )
        .unwrap();
    assert!(apply(&mut fixture, &preview).contains("folder_merge_preview_stale"));
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM contacts WHERE id='c1'"
        ),
        0
    );
}

#[test]
fn rolls_back_records_links_search_and_audit_after_partway_write_failure() {
    let mut fixture = Fixture::new();
    contact(&fixture.incoming, "c1", "First");
    contact(&fixture.incoming, "c2", "Second");
    seed(
        &fixture.local,
        "
        CREATE TRIGGER injected_failure BEFORE INSERT ON audit_log WHEN NEW.action='folder_merge'
        BEGIN SELECT RAISE(FAIL, 'injected merge audit failure'); END;
    ",
    );
    let file = fixture.export();
    let preview = fixture.preview(&file);
    let error = fixture
        .local
        .folder_merge_apply(
            &fixture.folder,
            &file.file_name,
            &preview.preview_token,
            Vec::new(),
        )
        .unwrap_err();
    assert!(error.to_string().contains("injected merge audit failure"));
    for table in ["contacts", "audit_log", "sync_changelog"] {
        assert_eq!(
            scalar::<i64>(&fixture.local, &format!("SELECT count(*) FROM {table}")),
            0
        );
    }
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM contacts_fts WHERE contacts_fts MATCH 'First'"
        ),
        0
    );
    seed(&fixture.local, "DROP TRIGGER injected_failure");
    let preview = fixture.preview(&file);
    assert_eq!(
        fixture
            .apply(&preview, FolderMergeChoice::Incoming)
            .inserted_count,
        2
    );
}

#[test]
fn rejects_unknown_fields_dangling_links_path_traversal_and_oversized_files() {
    let fixture = Fixture::new();
    contact(&fixture.incoming, "c1", "Incoming contact");
    let file = fixture.export();
    let path = fixture.folder.join(&file.file_name);
    assert!(fixture
        .local
        .folder_merge_preview(&fixture.folder, &format!("../{}", file.file_name))
        .is_err());

    let mut package: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    package["records"][0]["fields"]["setting_key"] = "sensitive_key".into();
    fs::write(&path, package.to_string()).unwrap();
    assert!(fixture
        .local
        .folder_merge_preview(&fixture.folder, &file.file_name)
        .unwrap_err()
        .to_string()
        .contains("Unexpected record fields"));
    package["records"][0]["fields"]
        .as_object_mut()
        .unwrap()
        .remove("setting_key");
    package["records"][0]["fields"]["organization_id"] = "missing-organization".into();
    fs::write(&path, package.to_string()).unwrap();
    assert!(fixture
        .local
        .folder_merge_preview(&fixture.folder, &file.file_name)
        .unwrap_err()
        .to_string()
        .contains("missing record"));
    fs::OpenOptions::new()
        .write(true)
        .open(&path)
        .unwrap()
        .set_len(MAX_BYTES as u64 + 1)
        .unwrap();
    assert!(fixture
        .local
        .folder_merge_preview(&fixture.folder, &file.file_name)
        .unwrap_err()
        .to_string()
        .contains("32 MiB"));
}

#[cfg(unix)]
#[test]
fn ignores_named_symlinks_and_exclusive_write_never_overwrites() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    let file = fixture.export();
    let path = fixture.folder.join(&file.file_name);
    let transfer_id = new_uuid();
    let other_name = files::file_name(&transfer_id);
    symlink(&path, fixture.folder.join(&other_name)).unwrap();
    assert_eq!(
        fixture
            .local
            .folder_merge_list(&fixture.folder)
            .unwrap()
            .len(),
        1
    );
    assert!(fixture
        .local
        .folder_merge_preview(&fixture.folder, &other_name)
        .is_err());
    let original = fs::read(&path).unwrap();
    assert!(files::write(&fixture.folder, &file.file_name, b"overwrite attempt").is_err());
    assert!(files::write(&fixture.folder, &other_name, b"overwrite attempt").is_err());
    assert_eq!(fs::read(path).unwrap(), original);
}

#[test]
fn reverse_transfer_preserves_each_workspace_identity_and_stage_history() {
    let mut fixture = Fixture::new();
    let device_a = fixture.incoming.device_id().to_owned();
    let device_b = fixture.local.device_id().to_owned();
    for core in [&fixture.incoming, &fixture.local] {
        contact(core, "c1", "Shared customer");
        seed(
            core,
            "
            INSERT INTO deals(id,title,stage,contact_id,created_at,updated_at)
            VALUES ('d1','Shared deal','Proposal','c1','2026-01-01','2026-01-01');
            INSERT INTO deal_contacts(id,deal_id,contact_id,is_primary,created_at,device_id)
            VALUES ('primary','d1','c1',1,'2026-01-01','fixture');
        ",
        );
    }
    seed(
        &fixture.incoming,
        "UPDATE deals SET stage=' pRoPoSaL ' WHERE id='d1'",
    );
    contact(&fixture.local, "c2", "Local secondary");
    seed(
        &fixture.local,
        "
        INSERT INTO deal_contacts(id,deal_id,contact_id,created_at,device_id)
        VALUES ('secondary','d1','c2','2026-01-01','fixture');
    ",
    );
    let file = fixture.export();
    let preview = fixture.preview(&file);
    assert_eq!(preview.conflicts.len(), 1);
    assert_eq!(preview.conflicts[0].fields[0].name, "stage");
    assert_eq!(
        fixture
            .apply(&preview, FolderMergeChoice::Incoming)
            .updated_count,
        1
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM deal_stage_history WHERE from_stage IS NOT NULL"
        ),
        0
    );
    seed(&fixture.local, "UPDATE deals SET stage='Won' WHERE id='d1'");

    let back = fixture
        .local
        .folder_merge_export(&fixture.folder, true)
        .unwrap();
    let preview = fixture
        .incoming
        .folder_merge_preview(&fixture.folder, &back.file_name)
        .unwrap();
    assert_eq!(preview.new_count, 2);
    assert_eq!(preview.conflicts.len(), 1);
    let result = fixture
        .incoming
        .folder_merge_apply(
            &fixture.folder,
            &back.file_name,
            &preview.preview_token,
            vec![FolderMergeResolution {
                id: preview.conflicts[0].id.clone(),
                choice: FolderMergeChoice::Incoming,
            }],
        )
        .unwrap();
    assert_eq!((result.inserted_count, result.updated_count), (2, 1));
    assert_eq!(fixture.incoming.device_id(), device_a);
    assert_eq!(fixture.local.device_id(), device_b);
    assert_eq!(
        scalar::<i64>(
            &fixture.incoming,
            "SELECT count(*) FROM deal_contacts WHERE deleted_at IS NULL"
        ),
        2
    );
    assert_eq!(scalar::<i64>(&fixture.incoming, "SELECT count(*) FROM deal_stage_history WHERE from_stage='Proposal' AND to_stage='Won'"), 1);
    assert_eq!(
        fixture.incoming.get_contact("c2").unwrap().first_name,
        "Local secondary"
    );
}

#[test]
fn reopening_same_workspace_requires_a_new_preview() {
    let mut fixture = Fixture::new();
    contact(&fixture.incoming, "c1", "Incoming contact");
    let file = fixture.export();
    let preview = fixture.preview(&file);
    drop(std::mem::replace(
        &mut fixture.local,
        CrmCore::open(&fixture.root.join("spare")).unwrap(),
    ));
    fixture.local = CrmCore::open(&fixture.root.join("local")).unwrap();
    let error = fixture
        .local
        .folder_merge_apply(
            &fixture.folder,
            &file.file_name,
            &preview.preview_token,
            Vec::new(),
        )
        .unwrap_err();
    assert!(error.to_string().contains("folder_merge_preview_stale"));
    let preview = fixture.preview(&file);
    assert_eq!(
        fixture
            .apply(&preview, FolderMergeChoice::Incoming)
            .inserted_count,
        1
    );
}

#[test]
fn archived_relationships_cannot_reappear_through_legacy_mirrors() {
    let mut fixture = Fixture::new();
    for core in [&fixture.incoming, &fixture.local] {
        contact(core, "c1", "Contact");
        seed(
            core,
            "
            INSERT INTO deals(id,title,contact_id,created_at,updated_at)
            VALUES ('d1','Deal with contact','c1','2026-01-01','2026-01-01');
            INSERT INTO deal_contacts(id,deal_id,contact_id,is_primary,created_at,device_id)
            VALUES ('dc1','d1','c1',1,'2026-01-01','fixture');
            INSERT INTO activities(id,title,contact_id,deal_id,created_at,updated_at)
            VALUES ('a1','Visit with contact','c1',NULL,'2026-01-01','2026-01-01'),
                   ('a2','Visit about deal',NULL,'d1','2026-01-01','2026-01-01');
            INSERT INTO activity_links(id,activity_id,entity_type,entity_id,created_at,device_id)
            VALUES ('al1','a1','contact','c1','2026-01-01','fixture'),
                   ('al2','a2','deal','d1','2026-01-01','fixture');
        ",
        );
    }
    seed(
        &fixture.incoming,
        "
        INSERT INTO notes(id,content,entity_type,entity_id,created_at,updated_at)
        VALUES ('n1','New note on active visit','activity','a1','2026-01-01','2026-01-01');
    ",
    );
    seed(
        &fixture.local,
        "
        UPDATE deals SET contact_id=NULL WHERE id='d1';
        UPDATE deal_contacts SET deleted_at='2026-02-01' WHERE id='dc1';
        UPDATE activities SET contact_id=NULL,deal_id=NULL WHERE id IN ('a1','a2');
        UPDATE activity_links SET deleted_at='2026-02-01' WHERE id IN ('al1','al2');
    ",
    );
    let file = fixture.export();
    let preview = fixture.preview(&file);
    assert_eq!(preview.skipped_count, 6);
    assert_eq!(preview.new_count, 1);
    assert!(preview.conflicts.is_empty());
    assert_eq!(
        fixture
            .apply(&preview, FolderMergeChoice::Incoming)
            .inserted_count,
        1
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM deals WHERE contact_id IS NOT NULL"
        ),
        0
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM activities WHERE contact_id IS NOT NULL OR deal_id IS NOT NULL"
        ),
        0
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM deal_contacts WHERE deleted_at IS NULL"
        ),
        0
    );
    assert_eq!(
        scalar::<i64>(
            &fixture.local,
            "SELECT count(*) FROM activity_links WHERE deleted_at IS NULL"
        ),
        0
    );
}

#[test]
fn skips_a_tag_rename_and_its_incoming_links_when_another_local_tag_has_the_name() {
    let mut fixture = Fixture::new();
    contact(&fixture.incoming, "c1", "Incoming contact");
    seed(
        &fixture.incoming,
        "
        INSERT INTO tags(id,name,created_at) VALUES ('g1','Name already in use','2026-01-01');
        INSERT INTO entity_tags(entity_type,entity_id,tag_id) VALUES ('contact','c1','g1');
    ",
    );
    seed(
        &fixture.local,
        "
        INSERT INTO tags(id,name,created_at) VALUES
          ('g1','Current local name','2026-01-01'),
          ('g2','Name already in use','2026-01-01');
    ",
    );
    let file = fixture.export();
    let preview = fixture.preview(&file);
    assert_eq!(preview.skipped_count, 2);
    assert_eq!(preview.new_count, 1);
    assert!(preview.conflicts.is_empty());
    let result = fixture.apply(&preview, FolderMergeChoice::Incoming);
    assert_eq!((result.inserted_count, result.skipped_count), (1, 2));
    assert_eq!(
        scalar::<String>(&fixture.local, "SELECT name FROM tags WHERE id='g1'"),
        "Current local name"
    );
    assert_eq!(
        scalar::<String>(&fixture.local, "SELECT name FROM tags WHERE id='g2'"),
        "Name already in use"
    );
    assert_eq!(
        scalar::<i64>(&fixture.local, "SELECT count(*) FROM entity_tags"),
        0
    );
}

#[test]
fn rejects_transfer_values_the_normal_deal_and_activity_writes_reject() {
    let fixture = Fixture::new();
    seed(
        &fixture.incoming,
        "
        INSERT INTO deals(id,title,value,created_at,updated_at)
        VALUES ('d1','Deal',100,'2026-01-01','2026-01-01');
        INSERT INTO activities(id,title,due_date,created_at,updated_at)
        VALUES ('a1','Visit','2026-01-02','2026-01-01','2026-01-01');
    ",
    );
    let file = fixture.export();
    let path = fixture.folder.join(&file.file_name);
    let original: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    for (index, field, invalid_value) in [
        (0, "value", serde_json::json!(-100)),
        (1, "due_date", serde_json::json!("not a due date")),
    ] {
        let mut package = original.clone();
        package["records"][index]["fields"][field] = invalid_value;
        fs::write(&path, package.to_string()).unwrap();
        assert!(fixture
            .local
            .folder_merge_preview(&fixture.folder, &file.file_name)
            .unwrap_err()
            .to_string()
            .contains("folder_merge_package_invalid"));
    }
}

#[test]
fn tag_colors_are_validated_on_import_and_legacy_exports_are_safe() {
    let fixture = Fixture::new();
    seed(&fixture.incoming, "INSERT INTO tags(id,name,color,created_at) VALUES ('g1','Legacy','red;display:none','2026-01-01');");
    assert_eq!(fixture.incoming.get_tag("g1").unwrap().color, "#6366f1");
    assert_eq!(fixture.incoming.list_tags().unwrap()[0].color, "#6366f1");
    let file = fixture.export();
    let path = fixture.folder.join(&file.file_name);
    let original: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(original["records"][0]["fields"]["color"], "#6366f1");
    assert!(fixture
        .local
        .folder_merge_preview(&fixture.folder, &file.file_name)
        .is_ok());
    for color in ["#123", "#123456;display:none"] {
        let mut package = original.clone();
        package["records"][0]["fields"]["color"] = color.into();
        fs::write(&path, package.to_string()).unwrap();
        assert!(fixture
            .local
            .folder_merge_preview(&fixture.folder, &file.file_name)
            .is_err());
    }
}
