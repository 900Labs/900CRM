use crm_core::services::seller_rules::{SellerRule, SellerRuleDraft};
use tauri::State;

use crate::AppState;

#[tauri::command]
pub async fn get_seller_rules(state: State<'_, AppState>) -> Result<Vec<SellerRule>, String> {
    super::lock_core(&state)?
        .get_seller_rules()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_seller_rules(
    state: State<'_, AppState>,
    enabled: Vec<SellerRule>,
) -> Result<Vec<SellerRule>, String> {
    super::lock_core(&state)?
        .save_seller_rules(enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_seller_rule_drafts(
    state: State<'_, AppState>,
) -> Result<Vec<SellerRuleDraft>, String> {
    super::lock_core(&state)?
        .list_seller_rule_drafts()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn confirm_seller_rule_draft(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> Result<String, String> {
    super::lock_core(&state)?
        .confirm_seller_rule_draft(&id, &title)
        .map(|task| task.id)
        .map_err(|e| e.to_string())
}
