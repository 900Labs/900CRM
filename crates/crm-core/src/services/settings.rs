use std::collections::HashMap;

use crate::audit::ACTOR_DESKTOP_APP;
use crate::result::CrmResult;
use crate::storage::{self, settings::Setting};

use super::{record_audit_json, CrmCore};

impl CrmCore {
    pub fn get_settings(&self) -> CrmResult<HashMap<String, String>> {
        let all = storage::settings::get_all_settings(&self.db.conn)?;
        Ok(all.into_iter().map(|s| (s.key, s.value)).collect())
    }

    pub fn get_setting(&self, key: &str) -> CrmResult<Option<Setting>> {
        storage::settings::get_setting(&self.db.conn, key)
    }

    const ALLOWED_SETTING_KEYS: &[&str] = &[
        "language",
        "currency",
        "theme",
        "date_format",
        "sync_enabled",
        "sync_url",
        "notifications_enabled",
        "reminder_lead_minutes",
        "email_integration_enabled",
        "smtp_host",
        "smtp_port",
        "smtp_username",
        "smtp_from",
        "imap_host",
        "imap_port",
        "imap_username",
    ];

    pub fn update_setting(&mut self, key: String, value: String) -> CrmResult<Setting> {
        if !Self::ALLOWED_SETTING_KEYS.contains(&key.as_str()) {
            return Err(crate::utils::errors::CrmError::InvalidInput(format!(
                "Unknown setting key '{key}'"
            )));
        }
        let before = storage::settings::get_setting(&self.db.conn, &key)?;
        let device_id = self.device_id.clone();
        let tx = self.db.conn.unchecked_transaction()?;
        let setting = storage::settings::set_setting(&tx, &key, &value)?;
        storage::sync::record_change(&tx, "setting", &key, &key, None, Some(&value), &device_id)?;
        record_audit_json(
            &tx,
            ACTOR_DESKTOP_APP,
            "update",
            Some("setting"),
            Some(&key),
            before.as_ref(),
            Some(&setting),
            &device_id,
        )?;
        tx.commit()?;
        Ok(setting)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::{errors::CrmError, uuid::new_uuid};

    #[test]
    fn settings_ignore_legacy_passwords_and_reject_writes_without_history() {
        let directory = std::env::temp_dir().join(format!("900crm-settings-test-{}", new_uuid()));
        let mut core = CrmCore::open(&directory).unwrap();
        core.db
            .conn
            .execute_batch(
                "INSERT INTO settings (key, value, updated_at) VALUES
                    ('smtp_password', 'synthetic-legacy-smtp', ''),
                    ('imap_password', 'synthetic-legacy-imap', '');",
            )
            .unwrap();
        let all_settings = core.get_settings().unwrap();
        for key in ["smtp_password", "imap_password"] {
            assert!(!all_settings.contains_key(key));
            assert!(core.get_setting(key).unwrap().is_none());
            for value in ["synthetic-new-password", ""] {
                assert!(matches!(
                    core.update_setting(key.into(), value.into()),
                    Err(CrmError::InvalidInput(_))
                ));
            }
            assert!(matches!(
                storage::settings::set_setting(&core.db.conn, key, "synthetic-direct-write"),
                Err(CrmError::InvalidInput(_))
            ));
        }

        let setting = core.update_setting("theme".into(), "dark".into()).unwrap();
        assert_eq!(setting.value, "dark");
        for table in ["audit_log", "sync_changelog"] {
            let counts: (u32, u32) = core
                .db
                .conn
                .query_row(
                    &format!(
                        "SELECT COUNT(*), SUM(entity_id = 'theme') FROM {table}
                              WHERE entity_type = 'setting'"
                    ),
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .unwrap();
            assert_eq!(counts, (1, 1));
        }

        drop(core);
        std::fs::remove_dir_all(directory).unwrap();
    }
}
