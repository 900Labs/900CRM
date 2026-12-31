use crm_core::utils::csv::{
    parse_contacts_csv, parse_contacts_csv_with_mapping, parse_deals_csv, write_audit_log_csv,
    write_contacts_csv, write_deals_csv, AuditLogCsvRow, ContactCsvRow, DealCsvRow,
};
use serde_json::json;

#[test]
fn protected_contact_csv_roundtrips_with_and_without_mapping() {
    let rows = [serde_json::from_value::<ContactCsvRow>(json!({
        "first_name": " =1+1",
        "last_name": "'=literal",
        "phone": "+41 79 123 45 67",
        "notes": "\tLine one\r\nLine two, \"quoted\" ",
        "custom:Source": "\r=2+2",
    }))
    .unwrap()];
    let mut exported = Vec::new();
    write_contacts_csv(&mut exported, &rows).unwrap();

    let mut spreadsheet = csv::Reader::from_reader(exported.as_slice());
    assert_eq!(
        spreadsheet.headers().unwrap().iter().next_back(),
        Some("__900crm_csv_formula_escaped_v1")
    );
    let record = spreadsheet.records().next().unwrap().unwrap();
    assert_eq!(&record[0], "' =1+1");
    assert_eq!(&record[1], "'=literal");
    assert_eq!(&record[4], "'+41 79 123 45 67");
    assert_eq!(&record[8], "'\tLine one\r\nLine two, \"quoted\" ");
    assert_eq!(&record[13], "'\r=2+2");

    let restored = parse_contacts_csv(exported.as_slice()).unwrap().remove(0);
    assert_eq!(restored.first_name, rows[0].first_name);
    assert_eq!(restored.last_name, rows[0].last_name);
    assert_eq!(restored.phone, rows[0].phone);
    assert_eq!(restored.notes, rows[0].notes);
    assert_eq!(restored.custom_fields, rows[0].custom_fields);

    let mapping = ["first_name", "last_name", "phone", "notes"]
        .into_iter()
        .map(|column| (column.to_string(), Some(column.to_string())))
        .collect();
    let (_, mapped) = parse_contacts_csv_with_mapping(exported.as_slice(), &mapping)
        .unwrap()
        .remove(0);
    assert_eq!(mapped.first_name, rows[0].first_name);
    assert_eq!(mapped.last_name, rows[0].last_name);
    assert_eq!(mapped.phone, rows[0].phone);
    assert_eq!(mapped.notes, rows[0].notes);
}

#[test]
fn clean_numeric_export_keeps_headers_and_unmarked_import_keeps_apostrophes() {
    let rows = [serde_json::from_value::<DealCsvRow>(json!({
        "title": "'Literal title",
        "value": "-125.25",
    }))
    .unwrap()];
    let mut exported = Vec::new();
    write_deals_csv(&mut exported, &rows).unwrap();
    assert_eq!(
        std::str::from_utf8(&exported).unwrap(),
        "title,value,currency,stage,expected_close,notes\n'Literal title,-125.25,,,,\n"
    );
    let restored = parse_deals_csv(exported.as_slice()).unwrap().remove(0);
    assert_eq!(restored.title, rows[0].title);
    assert_eq!(restored.value, rows[0].value);
    let external = parse_contacts_csv("first_name\n'=literal\n".as_bytes()).unwrap();
    assert_eq!(external[0].first_name, "'=literal");
}

#[test]
fn marked_import_rejects_bad_indexes_and_unsafe_deal_amounts_are_escaped() {
    for metadata in ["1", "0:0", "+0"] {
        let csv = format!("first_name,__900crm_csv_formula_escaped_v1\n'=1,{metadata}\n");
        assert!(parse_contacts_csv(csv.as_bytes()).is_err());
    }
    assert!(parse_contacts_csv(
        "first_name,__900crm_csv_formula_escaped_v1\n'ordinary,0\n".as_bytes()
    )
    .is_err());

    let rows = [serde_json::from_value::<DealCsvRow>(json!({
        "title": "-Text",
        "value": "-1+2",
    }))
    .unwrap()];
    let mut exported = Vec::new();
    write_deals_csv(&mut exported, &rows).unwrap();
    let mut spreadsheet = csv::Reader::from_reader(exported.as_slice());
    let record = spreadsheet.records().next().unwrap().unwrap();
    assert_eq!(&record[0], "'-Text");
    assert_eq!(&record[1], "'-1+2");
}

#[test]
fn diagnostic_csv_protects_payloads_without_adding_import_metadata() {
    let rows = [serde_json::from_value::<AuditLogCsvRow>(json!({
        "id": "example",
        "actor_type": "desktop",
        "action": "change",
        "before_json": "@text",
        "after_json": "＝1+1",
        "created_at": "2026-12-13",
        "device_id": "local",
    }))
    .unwrap()];
    let mut exported = Vec::new();
    write_audit_log_csv(&mut exported, &rows).unwrap();
    let mut spreadsheet = csv::Reader::from_reader(exported.as_slice());
    assert_eq!(spreadsheet.headers().unwrap().len(), 10);
    let record = spreadsheet.records().next().unwrap().unwrap();
    assert_eq!(&record[6], "'@text");
    assert_eq!(&record[7], "'＝1+1");
}
