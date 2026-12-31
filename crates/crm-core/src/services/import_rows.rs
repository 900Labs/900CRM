use super::import_rollback::{ImportRollbackAction, ImportRollbackPlan};
use super::{storage, CrmCore, CrmResult, ImportResult, ACTOR_IMPORT};

pub(super) enum ImportedRow {
    Created(ImportRollbackAction),
    Merged(Option<ImportRollbackAction>),
    Skipped,
}

// A rusqlite Transaction borrows the connection, but the row needs the entire
// service to run the same validation, relationships and audit writes as the UI.
// Hold that borrow here instead. Nested service writes use SQLite savepoints.
struct ImportTransaction<'a>(&'a mut CrmCore);

impl Drop for ImportTransaction<'_> {
    fn drop(&mut self) {
        if !self.0.db.conn.is_autocommit() {
            let _ = self.0.db.conn.execute_batch("ROLLBACK");
        }
    }
}

impl CrmCore {
    pub(super) fn with_import_transaction<T>(
        &mut self,
        apply: impl FnOnce(&mut Self) -> CrmResult<T>,
    ) -> CrmResult<T> {
        self.db.conn.execute_batch("BEGIN IMMEDIATE")?;
        let transaction = ImportTransaction(self);
        let value = apply(transaction.0)?;
        transaction.0.db.conn.execute_batch("COMMIT")?;
        Ok(value)
    }

    pub(super) fn record_import_row(&self, kind: &str, id: &str, merged: bool) -> CrmResult<()> {
        storage::audit::record_audit(
            &self.db.conn,
            ACTOR_IMPORT,
            None,
            if merged {
                "import_row_merge"
            } else {
                "import_row"
            },
            Some(kind),
            Some(id),
            None,
            None,
            &self.device_id,
        )?;
        Ok(())
    }

    pub(super) fn import_rows<R>(
        &mut self,
        rows: Vec<(usize, R)>,
        label: impl Fn(&R) -> String,
        import: impl Fn(&mut Self, usize, &R) -> CrmResult<ImportedRow>,
    ) -> CrmResult<ImportResult> {
        let mut created = 0;
        let mut merged = 0;
        let mut skipped = 0;
        let mut errors = Vec::new();
        let mut actions = Vec::new();

        for (number, row) in rows {
            // Publish counts and undo snapshots only after a successful commit.
            match self.with_import_transaction(|core| import(core, number, &row)) {
                Ok(ImportedRow::Created(action)) => {
                    created += 1;
                    actions.push(action);
                }
                Ok(ImportedRow::Merged(action)) => {
                    merged += 1;
                    actions.extend(action);
                }
                Ok(ImportedRow::Skipped) => skipped += 1,
                Err(error) => {
                    skipped += 1;
                    errors.push(format!("Row {}: {} ({})", number, error, label(&row)));
                }
            }
        }

        Ok(ImportResult {
            created,
            merged,
            skipped,
            errors,
            rollback_plan: ImportRollbackPlan::from_actions(actions),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{services::ImportOptions, utils::uuid::new_uuid};
    use std::{fs, path::PathBuf};

    struct Fixture(PathBuf);

    impl Fixture {
        fn open() -> (Self, CrmCore) {
            let path = std::env::temp_dir().join(format!("900crm-row-{}", new_uuid()));
            let core = CrmCore::open(&path).unwrap();
            (Self(path), core)
        }

        fn csv(&self, data: &str) -> String {
            let file = self.0.join("rows.csv");
            fs::write(&file, data).unwrap();
            file.to_str().unwrap().to_string()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn failed_final_audit_discards_completed_activity_and_custom_fields_only_for_that_row() {
        let (fixture, mut core) = Fixture::open();
        core.create_custom_field_def(
            "activity".into(),
            "Outcome".into(),
            "text".into(),
            None,
            None,
        )
        .unwrap();
        core.db.conn.execute_batch(
            "CREATE TEMP TRIGGER fail_second BEFORE INSERT ON audit_log
             WHEN NEW.action = 'import_row' AND EXISTS (
                 SELECT 1 FROM activities WHERE id = NEW.entity_id AND title = 'Fail' AND completed = 1
             ) BEGIN SELECT RAISE(ABORT, 'late audit failure'); END;"
        ).unwrap();
        let data = fixture.csv("activity_type,title,completed,custom:Outcome\ncall,First,true,Done\ncall,Fail,true,Oops\ncall,Last,false,Pending\n");
        let result = core.import_activities_csv(&data).unwrap();
        assert_eq!((result.created, result.skipped), (2, 1));
        assert!(
            result.errors[0].starts_with("Row 3:"),
            "{:?}",
            result.errors
        );
        assert!(result.errors[0].contains("late audit failure"));
        assert_eq!(core.list_activities().unwrap().len(), 2);
        assert_eq!(
            core.list_custom_field_values_for_type("activity")
                .unwrap()
                .len(),
            2
        );
        let undo = result.rollback_plan.unwrap();
        assert_eq!(undo.actions.len(), 2);
        assert_eq!(
            core.rollback_completed_import(&undo).unwrap().rolled_back,
            2
        );
        assert!(core.list_activities().unwrap().is_empty());
    }

    #[test]
    fn failed_merge_leaves_original_record_and_audit_unchanged() {
        let (fixture, mut core) = Fixture::open();
        let csv = fixture.csv("title,value,notes\nExisting,0,\n");
        core.import_deals_csv(&csv).unwrap();
        let before = core.list_deals().unwrap().pop().unwrap();
        let count = |core: &CrmCore| {
            core.db
                .conn
                .query_row("SELECT COUNT(*) FROM audit_log", [], |row| {
                    row.get::<_, i64>(0)
                })
                .unwrap()
        };
        let original = count(&core);
        core.db
            .conn
            .execute_batch(
                "CREATE TEMP TRIGGER fail_merge BEFORE INSERT ON audit_log
             WHEN NEW.action = 'import_row_merge' BEGIN SELECT RAISE(ABORT, 'failed merge'); END;",
            )
            .unwrap();
        let csv = fixture.csv("title,value,notes\nExisting,45,Added\n");
        let result = core
            .import_deals_csv_with_options(
                &csv,
                ImportOptions {
                    merge_duplicates: true,
                },
            )
            .unwrap();
        assert_eq!((result.merged, result.skipped), (0, 1));
        assert!(result.errors[0].contains("failed merge"));
        assert!(result.rollback_plan.is_none());
        let after = core.get_deal(&before.id).unwrap();
        assert_eq!(
            (after.value, after.notes, after.updated_at),
            (before.value, before.notes, before.updated_at)
        );
        assert_eq!(count(&core), original);
        assert!(core.db.conn.is_autocommit());
    }
}
