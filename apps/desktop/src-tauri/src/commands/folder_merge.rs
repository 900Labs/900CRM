use std::path::PathBuf;

use crm_core::services::folder_merge::{
    FolderMergeExport, FolderMergeFile, FolderMergePreview, FolderMergeResolution,
    FolderMergeResult,
};
use tauri::State;

use super::path_guard::FileOperation;
use crate::AppState;

#[tauri::command(rename_all = "snake_case")]
pub async fn folder_merge_export(
    state: State<'_, AppState>,
    grant_id: String,
    allow_unencrypted: bool,
) -> Result<FolderMergeExport, String> {
    let core = super::lock_core(&state)?;
    let folder = folder_grant(&state, &grant_id)?;
    core.folder_merge_export(&folder, allow_unencrypted)
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn folder_merge_list(
    state: State<'_, AppState>,
    grant_id: String,
) -> Result<Vec<FolderMergeFile>, String> {
    let core = super::lock_core(&state)?;
    let folder = folder_grant(&state, &grant_id)?;
    core.folder_merge_list(&folder)
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn folder_merge_preview(
    state: State<'_, AppState>,
    grant_id: String,
    file_name: String,
) -> Result<FolderMergePreview, String> {
    let core = super::lock_core(&state)?;
    let folder = folder_grant(&state, &grant_id)?;
    core.folder_merge_preview(&folder, &file_name)
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn folder_merge_apply(
    state: State<'_, AppState>,
    grant_id: String,
    file_name: String,
    preview_token: String,
    resolutions: Vec<FolderMergeResolution>,
) -> Result<FolderMergeResult, String> {
    let mut core = super::lock_core(&state)?;
    let folder = folder_grant(&state, &grant_id)?;
    core.folder_merge_apply(&folder, &file_name, &preview_token, resolutions)
        .map_err(|error| error.to_string())
}

fn folder_grant(state: &AppState, id: &str) -> Result<PathBuf, String> {
    state
        .file_grants
        .resolve(id, FileOperation::FolderMerge, false)
        .map_err(|error| format!("folder_merge_grant_invalid: {error}"))
}
