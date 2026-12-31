//! Desktop IPC commands.
//!
//! Command arguments keep Rust `snake_case` names on the JavaScript side
//! (`rename_all = "snake_case"`). Tauri's default camelCase conversion does not
//! match the existing frontend invoke payloads.

use std::ops::{Deref, DerefMut};
use std::sync::MutexGuard;

use crm_core::CrmCore;
use tauri::State;

use crate::{state::WorkspaceSession, AppState};

pub mod activity_commands;
pub mod audit_pending_commands;
pub mod backup_commands;
pub mod caldav;
pub mod contact_commands;
pub mod custom_field_commands;
pub mod dashboard_commands;
pub mod deal_commands;
pub mod email_commands;
pub mod external_client_commands;
pub mod folder_merge;
pub mod import_export;
pub mod link_commands;
mod mail_network;
mod mail_protocol;
pub mod note_commands;
pub mod organization_commands;
pub(crate) mod path_guard;
pub mod pocket;
pub mod pocket_files;
pub mod protection;
pub mod quotes;
pub mod report_commands;
pub mod saved_view_commands;
pub mod search_commands;
pub mod seller_rules;
pub mod settings_commands;
pub mod sync_commands;
pub mod tag_commands;

pub(crate) struct CoreGuard<'a> {
    guard: MutexGuard<'a, WorkspaceSession>,
}

impl Deref for CoreGuard<'_> {
    type Target = CrmCore;

    fn deref(&self) -> &Self::Target {
        self.guard
            .core
            .as_ref()
            .expect("CrmCore slot should be populated after lock_core succeeds")
    }
}

impl DerefMut for CoreGuard<'_> {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.guard
            .core
            .as_mut()
            .expect("CrmCore slot should be populated after lock_core succeeds")
    }
}

pub(crate) fn lock_core<'a>(state: &'a State<'_, AppState>) -> Result<CoreGuard<'a>, String> {
    let guard = state.open_session()?;
    Ok(CoreGuard { guard })
}
