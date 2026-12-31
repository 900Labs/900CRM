//! An explicit, local exchange of active business records from two CRM copies.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::Path;

use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::audit::ACTOR_DESKTOP_APP;
use crate::storage::{contacts, sync};
use crate::utils::{datetime::now_iso8601, errors::CrmResult, uuid::new_uuid};

use super::{record_audit_json, CrmCore};
use model::{
    invalid, invalid_package, limit, tag_link_id, Kind, Package, Scalar, TransferRow, FORMAT,
    MAX_BYTES, MAX_CONFLICT_BYTES, MAX_ROWS, VERSION,
};
use store::LocalRow;

mod files;
mod model;
mod store;

const MAX_CONFLICTS: usize = 1_000;

#[derive(Debug, Serialize)]
pub struct FolderMergeFile {
    pub file_name: String,
    pub modified_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct FolderMergeExport {
    pub file_name: String,
    pub exported_at: String,
    pub record_count: usize,
}

#[derive(Debug, Serialize)]
pub struct FolderMergePreview {
    pub preview_token: String,
    pub file_name: String,
    pub exported_at: String,
    pub new_count: usize,
    pub unchanged_count: usize,
    pub skipped_count: usize,
    pub conflicts: Vec<FolderMergeConflict>,
}

#[derive(Debug, Serialize)]
pub struct FolderMergeConflict {
    pub id: String,
    pub kind: &'static str,
    pub label: String,
    pub fields: Vec<FolderMergeField>,
}

#[derive(Debug, Serialize)]
pub struct FolderMergeField {
    pub name: &'static str,
    pub local: Option<String>,
    pub incoming: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FolderMergeChoice {
    Local,
    Incoming,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FolderMergeResolution {
    pub id: String,
    pub choice: FolderMergeChoice,
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct FolderMergeResult {
    pub inserted_count: usize,
    pub updated_count: usize,
    pub kept_local_count: usize,
    pub unchanged_count: usize,
    pub skipped_count: usize,
}

impl CrmCore {
    pub fn folder_merge_list(&self, folder: &Path) -> CrmResult<Vec<FolderMergeFile>> {
        files::list(folder)
    }

    pub fn folder_merge_export(
        &self,
        folder: &Path,
        allow_unencrypted: bool,
    ) -> CrmResult<FolderMergeExport> {
        if !allow_unencrypted {
            return Err(invalid(
                "Confirm the unencrypted CRM transfer before exporting",
            ));
        }
        let tx = self.db.conn.unchecked_transaction()?;
        let mut package = Package {
            format: FORMAT.to_string(),
            version: VERSION,
            package_id: new_uuid(),
            exported_at: now_iso8601(),
            records: store::export_rows(&tx)?,
        };
        tx.commit()?;
        package.validate()?;
        let mut data = BoundedBuffer(Vec::new());
        serde_json::to_writer(&mut data, &package).map_err(|error| {
            if error.is_io() {
                limit("This CRM exceeds the 32 MiB transfer limit")
            } else {
                invalid("Could not encode the CRM transfer package")
            }
        })?;
        let file_name = files::file_name(&package.package_id);
        files::write(folder, &file_name, &data.0)?;
        Ok(FolderMergeExport {
            file_name,
            exported_at: package.exported_at,
            record_count: package.records.len(),
        })
    }

    pub fn folder_merge_preview(
        &self,
        folder: &Path,
        file_name: &str,
    ) -> CrmResult<FolderMergePreview> {
        let bytes = files::read(folder, file_name)?;
        let package = decode_package(&bytes, file_name)?;
        let tx = self.db.conn.unchecked_transaction()?;
        let plan = plan_merge(&tx, package.records)?;
        let preview_token = seal(&tx, &self.merge_preview_nonce, &bytes, &plan)?;
        let mut preview = FolderMergePreview {
            preview_token,
            file_name: file_name.to_owned(),
            exported_at: package.exported_at,
            new_count: 0,
            unchanged_count: 0,
            skipped_count: 0,
            conflicts: Vec::new(),
        };
        let mut conflict_bytes = 0;
        for entry in &plan {
            if entry.skipped {
                preview.skipped_count += 1;
            } else if let Some(local) = &entry.local {
                if local.row.fields == entry.incoming.fields {
                    preview.unchanged_count += 1;
                    continue;
                }
                let conflict = describe_conflict(&local.row, &entry.incoming);
                conflict_bytes += conflict
                    .fields
                    .iter()
                    .map(|field| {
                        field.local.as_ref().map_or(0, String::len)
                            + field.incoming.as_ref().map_or(0, String::len)
                    })
                    .sum::<usize>();
                if preview.conflicts.len() >= MAX_CONFLICTS || conflict_bytes > MAX_CONFLICT_BYTES {
                    return Err(limit(
                        "This transfer has too many conflict values to review safely",
                    ));
                }
                preview.conflicts.push(conflict);
            } else {
                preview.new_count += 1;
            }
        }
        tx.commit()?;
        Ok(preview)
    }

    pub fn folder_merge_apply(
        &mut self,
        folder: &Path,
        file_name: &str,
        preview_token: &str,
        resolutions: Vec<FolderMergeResolution>,
    ) -> CrmResult<FolderMergeResult> {
        if resolutions.len() > MAX_CONFLICTS {
            return Err(invalid("Too many transfer conflict choices"));
        }
        let mut choices = BTreeMap::new();
        for resolution in resolutions {
            if choices.insert(resolution.id, resolution.choice).is_some() {
                return Err(invalid("Choose one result per conflict"));
            }
        }
        let bytes = files::read(folder, file_name).map_err(|_| stale())?;
        let package = decode_package(&bytes, file_name).map_err(|_| stale())?;
        let tx = self
            .db
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let plan = plan_merge(&tx, package.records).map_err(|_| stale())?;
        if seal(&tx, &self.merge_preview_nonce, &bytes, &plan)? != preview_token {
            return Err(stale());
        }
        // The legacy contacts.org_id field can reference a contact with a
        // later sort position. Validate every foreign key before commit.
        tx.pragma_update(None, "defer_foreign_keys", "ON")?;
        let result = apply_plan(&tx, &self.device_id, plan, choices)?;
        if result.inserted_count + result.updated_count > 0 {
            record_audit_json(
                &tx,
                ACTOR_DESKTOP_APP,
                "folder_merge",
                Some("folder_merge"),
                Some(&package.package_id),
                None::<()>,
                Some(&result),
                &self.device_id,
            )?;
        }
        tx.commit()?;
        Ok(result)
    }
}

struct BoundedBuffer(Vec<u8>);

impl std::io::Write for BoundedBuffer {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        if self.0.len().saturating_add(data.len()) > MAX_BYTES {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "transfer limit exceeded",
            ));
        }
        self.0.extend_from_slice(data);
        Ok(data.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn decode_package(bytes: &[u8], file_name: &str) -> CrmResult<Package> {
    let mut package: Package = serde_json::from_slice(bytes)
        .map_err(|_| invalid_package("This transfer package is incomplete or invalid"))?;
    if package.package_id != files::package_id(file_name)? {
        return Err(invalid_package(
            "The transfer package does not match its filename",
        ));
    }
    if package.records.len() > MAX_ROWS {
        return Err(limit("Transfer package contains too many records"));
    }
    package.validate().map_err(invalid_package)?;
    Ok(package)
}

struct Entry {
    incoming: TransferRow,
    local: Option<LocalRow>,
    skipped: bool,
}

impl Entry {
    fn conflict_id(&self) -> String {
        conflict_id(&self.incoming)
    }

    fn active_locally(&self) -> bool {
        self.local.as_ref().is_some_and(|local| !local.archived)
    }
}

fn plan_merge(conn: &Connection, mut rows: Vec<TransferRow>) -> CrmResult<Vec<Entry>> {
    let mut local = BTreeMap::new();
    let mut tag_ids = BTreeMap::new();
    let mut resolved_tags = BTreeSet::new();
    let mut local_bytes = 0;
    for incoming in &rows {
        if incoming.kind == Kind::TagLink {
            continue;
        }
        if let Some(found) = store::read_local(conn, incoming)? {
            if incoming.kind == Kind::Tag {
                if !resolved_tags.insert(found.row.id.clone()) {
                    return Err(invalid("Multiple incoming tags match the same local tag"));
                }
                tag_ids.insert(incoming.id.clone(), found.row.id.clone());
            }
            local_bytes += store::row_bytes(&found.row);
            if local_bytes > MAX_BYTES * 2 {
                return Err(limit(
                    "Too much local data would need to be reviewed in this transfer",
                ));
            }
            local.insert((incoming.kind, incoming.id.clone()), found);
        }
    }

    let keys: BTreeMap<_, _> = rows
        .iter()
        .enumerate()
        .map(|(index, row)| ((row.kind, row.id.clone()), index))
        .collect();
    let mut dependents = vec![Vec::new(); rows.len()];
    let mut plan = Vec::with_capacity(rows.len());
    let mut blocked = VecDeque::new();
    for (index, mut incoming) in rows.drain(..).enumerate() {
        for (kind, id) in incoming.dependencies()? {
            let Some(parent) = keys.get(&(kind, id.to_owned())) else {
                return Err(invalid("Transfer package refers to a missing record"));
            };
            dependents[*parent].push(index);
        }
        let found = if incoming.kind == Kind::TagLink {
            if let Some(id) = incoming.text("tag_id").and_then(|id| tag_ids.get(id)) {
                incoming
                    .fields
                    .insert("tag_id".to_string(), Scalar::Text(id.clone()));
                incoming.id = tag_link_id(&incoming);
            }
            store::read_local(conn, &incoming)?
        } else {
            local.remove(&(incoming.kind, incoming.id.clone()))
        };
        let tag_collision = match &found {
            Some(local) => store::tag_name_taken(conn, &incoming, local)?,
            None => false,
        };
        // A legacy mirror is also a readable relationship. Protect its
        // normalized tombstone even if the package has no matching link row.
        let skipped = tag_collision
            || found.as_ref().is_some_and(|row| row.archived)
            || store::has_archived_mirror(conn, &incoming)?;
        if skipped && (tag_collision || found.as_ref().is_none_or(|row| row.archived)) {
            blocked.push_back(index);
        }
        plan.push(Entry {
            incoming,
            local: found,
            skipped,
        });
    }

    // Keep local archives and tag names. Rows depending on an unavailable
    // parent or a competing tag name are skipped along with that source row.
    while let Some(index) = blocked.pop_front() {
        for &dependent in &dependents[index] {
            let entry = &mut plan[dependent];
            if !entry.skipped {
                entry.skipped = true;
                if !entry.active_locally() {
                    blocked.push_back(dependent);
                }
            }
        }
    }
    Ok(plan)
}

fn conflict_id(row: &TransferRow) -> String {
    format!("{}:{}", row.kind.name(), row.id)
}

fn describe_conflict(local: &TransferRow, incoming: &TransferRow) -> FolderMergeConflict {
    let fields = incoming
        .kind
        .schema()
        .fields
        .iter()
        .filter_map(|field| {
            let before = &local.fields[field.name];
            let after = &incoming.fields[field.name];
            (before != after).then(|| FolderMergeField {
                name: field.name,
                local: before.display(),
                incoming: after.display(),
            })
        })
        .collect();
    FolderMergeConflict {
        id: conflict_id(incoming),
        kind: incoming.kind.name(),
        label: incoming.label(),
        fields,
    }
}

fn seal(conn: &Connection, nonce: &str, bytes: &[u8], plan: &[Entry]) -> CrmResult<String> {
    let data_version: u64 = conn.pragma_query_value(None, "data_version", |row| row.get(0))?;
    let total_changes: u64 = conn.query_row("SELECT total_changes()", [], |row| row.get(0))?;
    let mut hash = Sha256::new();
    hash.update(b"900CRM folder merge preview v1");
    hash.update(Sha256::digest(bytes));
    hash.update(data_version.to_le_bytes());
    hash.update(total_changes.to_le_bytes());
    for entry in plan {
        hash.update([u8::from(entry.skipped)]);
        if let Some(local) = &entry.local {
            hash.update(Sha256::digest(serde_json::to_vec(local)?));
        } else {
            hash.update([0; 32]);
        }
    }
    // Only this open workspace can issue previews. Reopen or restore requires
    // a fresh review even if the transfer and database bytes are unchanged.
    hash.update(nonce.as_bytes());
    Ok(format!("{:x}", hash.finalize()))
}

fn stale() -> crate::errors::CrmError {
    invalid(
        "folder_merge_preview_stale: The transfer or this CRM changed. Preview the transfer again",
    )
}

fn apply_plan(
    conn: &Connection,
    device_id: &str,
    plan: Vec<Entry>,
    mut choices: BTreeMap<String, FolderMergeChoice>,
) -> CrmResult<FolderMergeResult> {
    let expected = plan
        .iter()
        .filter(|entry| {
            !entry.skipped
                && entry
                    .local
                    .as_ref()
                    .is_some_and(|local| local.row.fields != entry.incoming.fields)
        })
        .count();
    if choices.len() != expected {
        return Err(invalid(
            "Choose a local or incoming value for every transfer conflict",
        ));
    }

    let mut result = FolderMergeResult::default();
    let mut affected_deals = BTreeSet::new();
    let mut contacts_changed = false;
    let now = now_iso8601();
    for entry in plan {
        if entry.skipped {
            result.skipped_count += 1;
            continue;
        }
        if let Some(local) = &entry.local {
            if local.row.fields == entry.incoming.fields {
                result.unchanged_count += 1;
                continue;
            }
            match choices.remove(&entry.conflict_id()) {
                Some(FolderMergeChoice::Local) => {
                    result.kept_local_count += 1;
                    continue;
                }
                Some(FolderMergeChoice::Incoming) => result.updated_count += 1,
                None => {
                    return Err(invalid(
                        "Choose a local or incoming value for every transfer conflict",
                    ))
                }
            }
        } else {
            result.inserted_count += 1;
        }
        let incoming = &entry.incoming;
        store::write_row(conn, incoming, entry.local.as_ref(), device_id, &now)?;
        let actual_id = entry
            .local
            .as_ref()
            .map_or(incoming.id.as_str(), |local| local.row.id.as_str());
        sync::record_change(
            conn,
            incoming.kind.name(),
            actual_id,
            "__folder_merge__",
            None,
            None,
            device_id,
        )?;
        contacts_changed |= incoming.kind == Kind::Contact;
        if incoming.kind == Kind::Deal {
            affected_deals.insert(actual_id.to_owned());
        } else if incoming.kind == Kind::DealContact {
            if let Some(deal_id) = incoming.text("deal_id") {
                affected_deals.insert(deal_id.to_owned());
            }
        }
    }
    for deal_id in affected_deals {
        store::sync_deal_contact_primary(conn, &deal_id)?;
    }
    if contacts_changed {
        contacts::rebuild_contacts_fts(conn)?;
    }
    Ok(result)
}

#[cfg(test)]
mod tests;
