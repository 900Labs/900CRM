use std::{fs, path::PathBuf};

use crm_core::{
    services::ImportOptions,
    storage::contacts::ContactListParams,
    utils::csv::{parse_contacts_csv, parse_contacts_json_with_row_numbers},
    CrmCore,
};

struct ExportFixture(PathBuf);

impl ExportFixture {
    fn new() -> Self {
        let path =
            std::env::temp_dir().join(format!("900crm-contact-export-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}

impl Drop for ExportFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn create_custom_field(core: &mut CrmCore) -> String {
    core.create_custom_field_def("contact".into(), "Plan #".into(), "text".into(), None, None)
        .unwrap()
        .id
}

#[test]
fn contact_exports_are_complete_and_portable() {
    let fixture = ExportFixture::new();
    let mut source = CrmCore::open(&fixture.0.join("source")).unwrap();
    let mut expected = Vec::new();
    for index in 0..205 {
        let person = source
            .create_contact(
                None,
                Some("Same name".into()),
                None,
                None,
                Some(format!("contact{index}@example.test")),
                None,
                None,
                None,
                None,
                None,
                None,
            )
            .unwrap();
        expected.push((person.id, person.email));
    }
    expected.sort();
    let (last_id, last_email) = expected.last().unwrap();
    source.set_contact_lifecycle(last_id, "lead").unwrap();
    source
        .update_contact(
            last_id,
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
            Some(Some("Morgan".into())),
        )
        .unwrap();
    let organization = source
        .create_organization(
            "Linked organization".into(),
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
    source
        .link_contact_to_organization(last_id, Some(organization.id.clone()))
        .unwrap();
    let field_id = create_custom_field(&mut source);
    source
        .set_custom_field_value(field_id, last_id.clone(), "Gold, \"Tier\"".into())
        .unwrap();

    let legacy = source
        .create_contact(
            Some("organization".into()),
            None,
            None,
            Some("Legacy organization".into()),
            Some("contact0@example.test".into()),
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
    let deleted = source
        .create_contact(
            None,
            Some("Deleted".into()),
            None,
            None,
            Some("deleted@example.test".into()),
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
    source.delete_contact(&deleted.id).unwrap();

    let listing = source
        .list_contacts(Some(ContactListParams {
            per_page: 300,
            ..Default::default()
        }))
        .unwrap();
    assert_eq!(listing.contacts.len(), 200);
    assert_eq!(listing.total, 206);

    let csv_path = fixture.0.join("contacts.csv");
    let json_path = fixture.0.join("contacts.json");
    let csv_path = csv_path.to_str().unwrap();
    let json_path = json_path.to_str().unwrap();
    assert_eq!(source.export_contacts_csv(csv_path).unwrap(), 206);
    assert_eq!(source.export_contacts_json(json_path).unwrap(), 206);

    let csv_rows = parse_contacts_csv(fs::File::open(csv_path).unwrap()).unwrap();
    let json_rows = parse_contacts_json_with_row_numbers(fs::File::open(json_path).unwrap())
        .unwrap()
        .into_iter()
        .map(|(_, row)| row)
        .collect::<Vec<_>>();
    for rows in [&csv_rows, &json_rows] {
        assert_eq!(rows.len(), 206);
        let (first, people) = rows.split_first().unwrap();
        assert_eq!(first.contact_type.as_deref(), Some("organization"));
        assert_eq!(first.org_name.as_deref(), Some(legacy.org_name.as_str()));
        assert_eq!(
            people
                .iter()
                .map(|row| row.email.as_ref().unwrap())
                .collect::<Vec<_>>(),
            expected.iter().map(|(_, email)| email).collect::<Vec<_>>(),
        );
        let last = people.last().unwrap();
        assert_eq!(last.contact_type.as_deref(), Some("person"));
        assert_eq!(last.lifecycle.as_deref(), Some("lead"));
        assert_eq!(last.owner.as_deref(), Some("Morgan"));
        assert_eq!(
            last.organization_id.as_deref(),
            Some(organization.id.as_str())
        );
        assert_eq!(last.custom_fields["custom:Plan %23"], "Gold, \"Tier\"");
    }

    for (format, path) in [("csv", csv_path), ("json", json_path)] {
        let mut target = CrmCore::open(&fixture.0.join(format)).unwrap();
        create_custom_field(&mut target);
        let result = if format == "csv" {
            target.import_contacts_csv(path)
        } else {
            let mapping = [
                "first_name",
                "org_name",
                "email",
                "contact_type",
                "lifecycle",
                "owner",
                "custom:Plan %23",
            ]
            .into_iter()
            .map(|column| (column.to_string(), Some(column.to_string())))
            .collect();
            target.import_contacts_json_with_mapping_and_options(
                path,
                mapping,
                ImportOptions {
                    merge_duplicates: true,
                },
            )
        }
        .unwrap();
        assert_eq!(result.created, 206, "{format}: {:?}", result.errors);
        assert!(result.errors.is_empty());
        // The person and legacy organization share an email. Only the matching
        // contact type is eligible for both preflight and duplicate merging.
        let preview = target.preflight_contacts_csv_import(csv_path).unwrap();
        assert_eq!(preview.duplicate_warning_count, 206);

        let linked_person = target
            .list_contacts(Some(ContactListParams {
                filter_owner: Some("Morgan".into()),
                ..Default::default()
            }))
            .unwrap()
            .contacts
            .pop()
            .unwrap();
        assert_eq!(&linked_person.email, last_email);
        assert_eq!(linked_person.lifecycle, "lead");
        assert_eq!(linked_person.org_name, organization.name);
        assert_eq!(linked_person.organization_id, None);
        let fields = target
            .list_custom_field_values("contact", &linked_person.id)
            .unwrap();
        assert_eq!(fields[0].value, "Gold, \"Tier\"");

        let organizations = target
            .list_contacts(Some(ContactListParams {
                filter_type: Some("organization".into()),
                ..Default::default()
            }))
            .unwrap();
        assert_eq!(organizations.total, 1);
        assert_eq!(organizations.contacts[0].org_name, legacy.org_name);
    }
}
