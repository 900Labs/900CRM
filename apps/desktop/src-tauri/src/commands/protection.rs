use tauri::State;
use zeroize::Zeroizing;

use crate::state::{AppState, ProtectionStatus};

#[tauri::command(rename_all = "snake_case")]
pub async fn get_protection_status(state: State<'_, AppState>) -> Result<ProtectionStatus, String> {
    state.protection_status()
}

#[tauri::command(rename_all = "snake_case")]
pub async fn unlock_workspace(
    state: State<'_, AppState>,
    app_lock_code: Option<String>,
    passphrase: Option<String>,
) -> Result<ProtectionStatus, String> {
    state.unlock_workspace(
        app_lock_code.map(Zeroizing::new),
        passphrase.map(Zeroizing::new),
    )
}

#[tauri::command(rename_all = "snake_case")]
pub async fn enable_workspace_encryption(
    state: State<'_, AppState>,
    passphrase: String,
) -> Result<ProtectionStatus, String> {
    state.enable_workspace_encryption(Zeroizing::new(passphrase))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn enable_app_lock(
    state: State<'_, AppState>,
    app_lock_code: String,
) -> Result<ProtectionStatus, String> {
    state.enable_app_lock(&Zeroizing::new(app_lock_code))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn disable_app_lock(
    state: State<'_, AppState>,
    app_lock_code: String,
) -> Result<ProtectionStatus, String> {
    state.disable_app_lock(&Zeroizing::new(app_lock_code))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn lock_workspace(state: State<'_, AppState>) -> Result<ProtectionStatus, String> {
    state.lock_workspace()
}
