use crm_core::errors::CrmError;
use crm_core::services::pocket::{
    PocketContact, PocketImportResult, PocketLogs, PocketSnapshot, POCKET_WRONG_WORKSPACE,
};
use tauri::State;

use crate::AppState;

#[tauri::command(rename_all = "snake_case")]
pub async fn get_pocket_snapshot(
    state: State<'_, AppState>,
    contact_ids: Vec<String>,
) -> Result<PocketSnapshot, String> {
    super::lock_core(&state)?
        .get_pocket_snapshot(&contact_ids)
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn preview_pocket_logs(
    state: State<'_, AppState>,
    packet: PocketLogs,
) -> Result<Vec<PocketContact>, String> {
    super::lock_core(&state)?
        .preview_pocket_logs(&packet)
        .map_err(log_packet_error)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn import_pocket_logs(
    state: State<'_, AppState>,
    packet: PocketLogs,
) -> Result<PocketImportResult, String> {
    super::lock_core(&state)?
        .import_pocket_logs(packet)
        .map_err(log_packet_error)
}

fn log_packet_error(error: CrmError) -> String {
    match error {
        CrmError::InvalidInput(message) if message == POCKET_WRONG_WORKSPACE => message,
        other => other.to_string(),
    }
}
