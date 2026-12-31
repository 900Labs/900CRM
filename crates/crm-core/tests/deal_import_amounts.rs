use std::{fs, path::PathBuf};

use crm_core::{
    services::{ImportOptions, ImportPreflightReport, ImportResult},
    utils::{csv::ImportColumnMapping, errors::CrmError, uuid::new_uuid},
    CrmCore,
};

struct ImportFixture(PathBuf);

impl ImportFixture {
    fn new() -> (Self, CrmCore) {
        let fixture = Self(std::env::temp_dir().join(format!("900crm-deal-import-{}", new_uuid())));
        let core = CrmCore::open(&fixture.0).expect("test database should open");
        (fixture, core)
    }

    fn write(&self, name: &str, content: &str) -> String {
        let path = self.0.join(name);
        fs::write(&path, content).expect("import fixture should write");
        path.to_str()
            .expect("fixture path should be UTF-8")
            .to_owned()
    }
}

impl Drop for ImportFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn assert_invalid_amounts(result: &ImportResult, rows: &[usize]) {
    assert_eq!(result.skipped as usize, rows.len());
    assert_eq!(result.errors.len(), rows.len());
    for (error, row) in result.errors.iter().zip(rows) {
        assert!(error.starts_with(&format!("Row {row}:")), "{error}");
        assert!(
            error.contains("Deal value must be a finite number >= 0"),
            "{error}"
        );
    }
}

#[test]
fn deal_csv_reports_invalid_amounts_and_uses_stage_probability_for_valid_rows() {
    let (fixture, mut core) = ImportFixture::new();
    let path = fixture.write(
        "deals.csv",
        concat!(
            "title,value,stage\n",
            "Valid,1234.50,Proposal\n",
            "Grouped,\"1,234.50\",Proposal\n",
            "Malformed,unknown,Proposal\n",
            "Negative,-42,Proposal\n",
            "Nonfinite,NaN,Proposal\n",
            "Overflow,1e309,Proposal\n",
            "Blank, ,\n",
        ),
    );

    let preflight = core.preflight_deals_csv_import(&path).unwrap();
    assert_eq!(preflight.total_rows, 7);
    assert_eq!(preflight.duplicate_warning_count, 0);
    let result = core.import_deals_csv(&path).unwrap();
    assert_eq!(result.created, 2);
    assert_invalid_amounts(&result, &[3, 4, 5, 6, 7]);
    assert_eq!(preflight.validation_errors, result.errors);

    let deals = core.list_deals().unwrap();
    let valid = deals.iter().find(|deal| deal.title == "Valid").unwrap();
    assert_eq!((valid.value, valid.probability), (1234.5, 50));
    let blank = deals.iter().find(|deal| deal.title == "Blank").unwrap();
    assert_eq!((blank.value, blank.probability), (0.0, 10));
}

#[test]
fn mapped_deal_json_validates_amounts_even_when_merge_would_keep_a_value() {
    let (fixture, mut core) = ImportFixture::new();
    let existing = fixture.write(
        "existing.csv",
        "title,value,stage\nHas value,50,Qualified\nEmpty,,\n",
    );
    assert_eq!(core.import_deals_csv(&existing).unwrap().created, 2);

    let path = fixture.write(
        "deals.json",
        r#"[
            {"Name":"Has value","Amount":false,"Notes":"Do not merge"},
            {"Name":"Empty","Amount":"-4","Notes":"Do not merge"},
            {"Name":"Empty","Amount":42.5},
            {"Name":"New","Amount":null,"Stage":"Closed Won"},
            {"Name":"Overflow","Amount":"Infinity","Stage":"Closed Won"}
        ]"#,
    );
    let mapping: ImportColumnMapping = [
        ("Name", "title"),
        ("Amount", "value"),
        ("Notes", "notes"),
        ("Stage", "stage"),
    ]
    .into_iter()
    .map(|(source, target)| (source.to_owned(), Some(target.to_owned())))
    .collect();
    let preflight = core
        .preflight_deals_json_import_with_mapping(&path, mapping.clone())
        .unwrap();
    assert_eq!(preflight.total_rows, 5);
    assert_eq!(preflight.duplicate_warning_count, 1);
    assert_eq!(preflight.warnings[0].row_number, 4);
    let result = core
        .import_deals_json_with_mapping_and_options(
            &path,
            mapping,
            ImportOptions {
                merge_duplicates: true,
            },
        )
        .unwrap();
    assert_eq!((result.created, result.merged), (1, 1));
    assert_invalid_amounts(&result, &[2, 3, 6]);
    assert_eq!(preflight.validation_errors, result.errors);
    let preflight_json = serde_json::to_value(&preflight).unwrap();
    assert_eq!(preflight_json["validation_errors"][0], result.errors[0]);

    let deals = core.list_deals().unwrap();
    let valued = deals.iter().find(|deal| deal.title == "Has value").unwrap();
    assert_eq!((valued.value, valued.probability), (50.0, 25));
    assert!(valued.notes.is_empty());
    let filled = deals.iter().find(|deal| deal.title == "Empty").unwrap();
    assert_eq!((filled.value, filled.probability), (42.5, 10));
    assert!(filled.notes.is_empty());
    let won = deals.iter().find(|deal| deal.title == "New").unwrap();
    assert_eq!((won.value, won.probability), (0.0, 100));
}

#[test]
fn creating_and_updating_deals_reject_negative_and_nonfinite_values() {
    let (fixture, mut core) = ImportFixture::new();
    let path = fixture.write("deals.json", r#"[{"title":"Original","value":19}]"#);
    let preflight = core.preflight_deals_json_import(&path).unwrap();
    let preflight_json = serde_json::to_value(preflight).unwrap();
    assert!(preflight_json.get("validation_errors").is_none());
    let round_trip: ImportPreflightReport = serde_json::from_value(preflight_json).unwrap();
    assert!(round_trip.validation_errors.is_empty());
    assert_eq!(core.import_deals_json(&path).unwrap().created, 1);
    let original = core.list_deals().unwrap().pop().unwrap();

    for value in [-1.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        let result = core.create_deal(
            "Invalid".to_owned(),
            Some(value),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        );
        assert!(
            matches!(result, Err(CrmError::InvalidInput(_))),
            "{result:?}"
        );
        let result = core.update_deal(
            &original.id,
            Some("Updated".to_owned()),
            Some(value),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        );
        assert!(
            matches!(result, Err(CrmError::InvalidInput(_))),
            "{result:?}"
        );
    }
    let deal = core.get_deal(&original.id).unwrap();
    assert_eq!((deal.title.as_str(), deal.value), ("Original", 19.0));
    assert_eq!(core.list_deals().unwrap().len(), 1);
}
