use crm_core::{
    errors::CrmError,
    services::{LocalBackup, LocalBackupValidation, LocalRestoreResult},
    CrmCore,
};
use tauri::State;
use zeroize::Zeroizing;

use super::path_guard::FileOperation;
use crate::AppState;

#[tauri::command(rename_all = "snake_case")]
pub async fn create_local_backup(
    state: State<'_, AppState>,
    grant_id: String,
    passphrase: Option<String>,
) -> Result<LocalBackup, String> {
    let passphrase = passphrase.map(Zeroizing::new);
    let core = super::lock_core(&state)?;
    let backup_dir = state
        .file_grants
        .resolve(&grant_id, FileOperation::BackupCreate, true)?;
    match passphrase {
        Some(key) => core.create_local_backup_with_key(&backup_dir, &key),
        None => core.create_local_backup(&backup_dir),
    }
    .map_err(backup_error)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn validate_local_backup(
    state: State<'_, AppState>,
    grant_id: String,
    passphrase: Option<String>,
) -> Result<LocalBackupValidation, String> {
    let passphrase = passphrase.map(Zeroizing::new);
    let core = super::lock_core(&state)?;
    let backup_dir = state
        .file_grants
        .resolve(&grant_id, FileOperation::BackupRestore, false)?;
    match passphrase {
        Some(key) => core.validate_local_backup_with_key(&backup_dir, &key),
        None => core.validate_local_backup(&backup_dir),
    }
    .map_err(backup_error)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn restore_local_backup_to_app_data(
    state: State<'_, AppState>,
    grant_id: String,
    confirm_destructive_restore: bool,
    passphrase: Option<String>,
) -> Result<LocalRestoreResult, String> {
    let passphrase = passphrase.map(Zeroizing::new);
    restore_with_state(
        &state,
        &grant_id,
        confirm_destructive_restore,
        passphrase.as_deref().map(String::as_str),
    )
}

fn restore_with_state(
    state: &AppState,
    grant_id: &str,
    confirm_destructive_restore: bool,
    passphrase: Option<&str>,
) -> Result<LocalRestoreResult, String> {
    let mut session = state.open_session()?;
    if !confirm_destructive_restore {
        return Err("Local restore is destructive and requires explicit confirmation".to_string());
    }
    let backup_dir = state
        .file_grants
        .resolve(grant_id, FileOperation::BackupRestore, false)?;
    let result = match passphrase {
        Some(key) => CrmCore::restore_local_backup_with_key(
            &mut session.core,
            &state.data_dir,
            &backup_dir,
            confirm_destructive_restore,
            key,
        ),
        None => CrmCore::restore_local_backup_with_core(
            &mut session.core,
            &state.data_dir,
            &backup_dir,
            confirm_destructive_restore,
        ),
    };
    session.needs_reopen = result.as_ref().is_err_and(|failure| failure.retry_previous);
    if !result
        .as_ref()
        .is_err_and(|failure| is_backup_passphrase_error(&failure.error))
    {
        state.file_grants.revoke(grant_id);
    }
    result.map_err(|failure| backup_error(failure.error))
}

fn is_backup_passphrase_error(error: &CrmError) -> bool {
    matches!(
        error,
        CrmError::EncryptionKeyRequired(_) | CrmError::EncryptionKeyRejected(_)
    )
}

fn backup_error(error: CrmError) -> String {
    match error {
        CrmError::EncryptionKeyRequired(_) => "backup_passphrase_required".to_string(),
        CrmError::EncryptionKeyRejected(_) => "backup_passphrase_rejected".to_string(),
        error => error.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Barrier;

    use super::*;

    #[test]
    fn simultaneous_backup_restores_each_reopen_an_operational_core() {
        let fixture = tempfile::tempdir().unwrap();
        let first = fixture.path().join("first");
        let second = fixture.path().join("second");
        let source = CrmCore::open(&fixture.path().join("source")).unwrap();
        source.create_local_backup(&first).unwrap();
        source.create_local_backup(&second).unwrap();
        let state = AppState::new(fixture.path().join("target")).unwrap();
        let first = state
            .file_grants
            .issue(&first, FileOperation::BackupRestore)
            .unwrap();
        let second = state
            .file_grants
            .issue(&second, FileOperation::BackupRestore)
            .unwrap();
        let ready = Barrier::new(2);

        let (first_result, second_result) = std::thread::scope(|scope| {
            let first_restore = scope.spawn(|| {
                ready.wait();
                restore_with_state(&state, &first.grant_id, true, None)
            });
            let second_restore = scope.spawn(|| {
                ready.wait();
                restore_with_state(&state, &second.grant_id, true, None)
            });
            (
                first_restore.join().unwrap(),
                second_restore.join().unwrap(),
            )
        });
        assert_eq!(first_result.unwrap().metadata.device_id, source.device_id());
        assert_eq!(
            second_result.unwrap().metadata.device_id,
            source.device_id()
        );
        let session = state.open_session().unwrap();
        let restored = session.core.as_ref().unwrap();
        assert_eq!(restored.device_id(), source.device_id());
    }

    #[test]
    fn locked_restore_is_denied_and_backup_authentication_can_retry_its_grant() {
        let fixture = tempfile::tempdir().unwrap();
        let source = CrmCore::open(&fixture.path().join("source")).unwrap();
        let backup_dir = fixture.path().join("backup");
        let backup_key = "synthetic backup secret";
        source
            .create_local_backup_with_key(&backup_dir, backup_key)
            .unwrap();

        let workspace_key = "another workspace secret";
        let state = AppState::new(fixture.path().join("target")).unwrap();
        state
            .enable_workspace_encryption(Zeroizing::new(workspace_key.to_string()))
            .unwrap();
        let prior_device = state
            .open_session()
            .unwrap()
            .core
            .as_ref()
            .unwrap()
            .device_id()
            .to_string();
        let grant = state
            .file_grants
            .issue(&backup_dir, FileOperation::BackupRestore)
            .unwrap();
        assert!(state.lock_workspace().unwrap().locked);
        assert_eq!(
            restore_with_state(&state, &grant.grant_id, true, Some(backup_key)).unwrap_err(),
            "workspace_locked"
        );
        state
            .unlock_workspace(None, Some(Zeroizing::new(workspace_key.to_string())))
            .unwrap();

        let grant = state
            .file_grants
            .issue(&backup_dir, FileOperation::BackupRestore)
            .unwrap();
        assert_eq!(
            restore_with_state(&state, &grant.grant_id, true, Some("wrong backup secret"))
                .unwrap_err(),
            "backup_passphrase_rejected"
        );
        assert_eq!(
            state
                .open_session()
                .unwrap()
                .core
                .as_ref()
                .unwrap()
                .device_id(),
            prior_device
        );
        assert_eq!(
            restore_with_state(&state, &grant.grant_id, true, Some(backup_key))
                .unwrap()
                .metadata
                .device_id,
            source.device_id()
        );
        assert!(restore_with_state(&state, &grant.grant_id, true, Some(backup_key)).is_err());
        state.lock_workspace().unwrap();
        assert!(state
            .unlock_workspace(None, Some(Zeroizing::new(backup_key.to_string())))
            .is_err());
        assert!(
            !state
                .unlock_workspace(None, Some(Zeroizing::new(workspace_key.to_string())))
                .unwrap()
                .locked
        );
    }
}
