use crm_core::{
    errors::CrmError,
    services::quotes::{DealQuote, QuoteDraft, QUOTE_CONFLICT},
};
use tauri::State;

use crate::AppState;

#[tauri::command(rename_all = "snake_case")]
pub async fn get_deal_quote(
    state: State<'_, AppState>,
    deal_id: String,
) -> Result<Option<DealQuote>, String> {
    let core = super::lock_core(&state)?;
    core.get_deal_quote(&deal_id)
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn save_deal_quote(
    state: State<'_, AppState>,
    deal_id: String,
    expected_updated_at: Option<String>,
    draft: QuoteDraft,
) -> Result<DealQuote, String> {
    let mut core = super::lock_core(&state)?;
    core.save_deal_quote(&deal_id, expected_updated_at.as_deref(), draft)
        .map_err(|error| match error {
            CrmError::InvalidInput(message) if message == QUOTE_CONFLICT => message,
            other => other.to_string(),
        })
}
