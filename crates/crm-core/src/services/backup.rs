use std::collections::BTreeSet;
use std::fs;
use std::io::{ErrorKind, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::result::CrmResult;
use crate::storage::{
    self,
    db::{WorkspaceOpenGuard, SIDECAR_EXTENSIONS},
    encryption::{self, DatabaseFormat},
};
use crate::utils::{
    datetime::now_iso8601,
    errors::{CrmError, CrmResult as InternalCrmResult},
    uuid::new_uuid,
};

use super::CrmCore;

const BACKUP_FORMAT_VERSION: u32 = 1;
const BACKUP_METADATA_FILE: &str = "metadata.json";
const MAX_BACKUP_METADATA_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalBackupMetadata {
    pub backup_format_version: u32,
    pub created_at: String,
    pub app_version: String,
    pub schema_version: u32,
    pub device_id: String,
    pub database_file: String,
    #[serde(default)]
    pub encrypted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalBackup {
    pub backup_dir: String,
    pub database_path: String,
    pub metadata_path: String,
    pub metadata: LocalBackupMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalBackupValidation {
    pub backup_dir: String,
    pub database_path: String,
    pub metadata_path: String,
    pub metadata: LocalBackupMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalRestoreResult {
    pub restored_at: String,
    pub database_path: String,
    pub metadata: LocalBackupMetadata,
}

/// Only a failed reopen of a safely recovered workspace may be retried.
/// Failed rollback requires manual recovery using the retained previous file.
#[derive(Debug)]
pub struct LocalRestoreError {
    pub error: CrmError,
    pub retry_previous: bool,
}

impl From<CrmError> for LocalRestoreError {
    fn from(error: CrmError) -> Self {
        Self {
            error,
            retry_previous: false,
        }
    }
}

impl CrmCore {
    /// Creates a full local SQLite backup directory.
    ///
    /// The backup is a standalone SQLite database snapshot plus metadata. The
    /// active workspace's protection is inherited by default.
    pub fn create_local_backup(&self, backup_dir: &Path) -> CrmResult<LocalBackup> {
        self.create_backup(backup_dir, self.db.encryption_key().map(|key| key.as_str()))
    }

    /// Creates an encrypted backup protected by its own passphrase.
    pub fn create_local_backup_with_key(
        &self,
        backup_dir: &Path,
        key: &str,
    ) -> CrmResult<LocalBackup> {
        encryption::validate_new_key(key)?;
        self.create_backup(backup_dir, Some(key))
    }

    fn create_backup(&self, backup_dir: &Path, key: Option<&str>) -> CrmResult<LocalBackup> {
        let database_path = backup_dir.join(storage::Database::database_filename());
        let metadata_path = backup_dir.join(BACKUP_METADATA_FILE);

        ensure_backup_directory(backup_dir, true)?;
        ensure_backup_targets_available(&database_path, &metadata_path)?;

        let schema_version = self.db.schema_version()?;
        let metadata = LocalBackupMetadata {
            backup_format_version: BACKUP_FORMAT_VERSION,
            created_at: now_iso8601(),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            schema_version,
            device_id: self.device_id.clone(),
            database_file: storage::Database::database_filename().to_string(),
            encrypted: key.is_some(),
        };

        // SQLite creates the snapshot inside a private staging directory. Publish
        // both backup children using exclusive opens at their final names.
        let workspace = RestoreWorkspace::new(backup_dir)?;
        let snapshot = workspace.path.join(storage::Database::database_filename());
        self.db.write_snapshot_with_key(&snapshot, key)?;
        let bytes = serde_json::to_vec_pretty(&metadata)?;
        let mut snapshot = fs::File::open(snapshot)?;
        ensure_backup_targets_available(&database_path, &metadata_path)?;
        publish_backup_file(&database_path, |file| {
            std::io::copy(&mut snapshot, file).map(|_| ())
        })?;
        if let Err(error) = publish_backup_file(&metadata_path, |file| {
            std::io::Write::write_all(file, &bytes)
        }) {
            let _ = fs::remove_file(&database_path);
            return Err(error);
        }

        Ok(LocalBackup {
            backup_dir: path_to_string(backup_dir),
            database_path: path_to_string(&database_path),
            metadata_path: path_to_string(&metadata_path),
            metadata,
        })
    }

    /// Validates backup metadata and database compatibility without applying it.
    pub fn validate_local_backup(&self, backup_dir: &Path) -> CrmResult<LocalBackupValidation> {
        self.validate_backup(backup_dir, None)
    }

    pub fn validate_local_backup_with_key(
        &self,
        backup_dir: &Path,
        key: &str,
    ) -> CrmResult<LocalBackupValidation> {
        self.validate_backup(backup_dir, Some(key))
    }

    fn validate_backup(
        &self,
        backup_dir: &Path,
        source_key: Option<&str>,
    ) -> CrmResult<LocalBackupValidation> {
        let workspace = RestoreWorkspace::new(&std::env::temp_dir())?;
        let workspace_key = self.db.encryption_key().map(|key| key.as_str());
        let (validation, _staged_core) = copy_validated_backup(
            backup_dir,
            &workspace.path,
            source_key.or(workspace_key),
            workspace_key,
        )?;
        Ok(validation)
    }

    /// Encrypts the current workspace after staging and validating a keyed replacement.
    /// A failed pre-commit conversion leaves the original workspace in place.
    pub fn enable_workspace_encryption(
        core_slot: &mut Option<Self>,
        app_data_dir: &Path,
        key: &str,
    ) -> CrmResult<()> {
        encryption::validate_new_key(key)?;
        let core = core_slot.as_ref().ok_or_else(|| {
            CrmError::InvalidInput("Open the workspace before enabling encryption".into())
        })?;
        if core.workspace_encrypted() {
            return Err(CrmError::InvalidInput(
                "This workspace already uses encryption".into(),
            ));
        }
        let target = app_data_dir.join(storage::Database::database_filename());
        require_matching_core(core, &target)?;
        let workspace = RestoreWorkspace::new(app_data_dir)?;
        let staged = workspace.path.join("staged.db");
        let guard = WorkspaceOpenGuard::acquire(app_data_dir)?;
        let schema_version = core.db.schema_version()?;
        let key = Arc::new(Zeroizing::new(key.to_owned()));

        drop(core_slot.take());
        let before_commit = (|| {
            if !checkpoint_previous_database(&target, None)? {
                return Err(CrmError::Io("The workspace database is missing".into()));
            }
            let source = encryption::open_existing(&target, None)?;
            encryption::write_snapshot(&source, &target, None, &staged, Some(key.as_str()))?;
            drop(source);
            validate_backup_database(&staged, schema_version, Some(key.as_str()))?;
            reject_backup_sidecars(&staged)?;
            // Same-filesystem replacement commits only after validation. The
            // prior plaintext file is never copied into a recovery directory.
            fs::rename(&staged, &target)?;
            Ok(())
        })();
        if let Err(error) = before_commit {
            *core_slot = Some(guard.open_existing_database(None).and_then(Self::from_database).map_err(|reopen_error| {
                CrmError::Database(format!("Encryption failed: {error}. Could not reopen the workspace: {reopen_error}"))
            })?);
            return Err(error);
        }
        *core_slot = Some(Self::from_database(
            guard.open_existing_database(Some(key))?,
        )?);
        Ok(())
    }

    /// Restores a validated local backup into an app data directory.
    ///
    /// Callers must close any connection to the target database first and
    /// pass `confirm_destructive_restore = true`.
    pub fn restore_local_backup_to_app_data(
        app_data_dir: &Path,
        backup_dir: &Path,
        confirm_destructive_restore: bool,
    ) -> CrmResult<LocalRestoreResult> {
        Self::restore_local_backup_with_core(
            &mut None,
            app_data_dir,
            backup_dir,
            confirm_destructive_restore,
        )
        .map_err(|failure| failure.error)
    }

    /// Restores under the caller's exclusive access to the active core slot.
    /// The slot is left open on successful install or successful rollback.
    pub fn restore_local_backup_with_core(
        core_slot: &mut Option<Self>,
        app_data_dir: &Path,
        backup_dir: &Path,
        confirm_destructive_restore: bool,
    ) -> Result<LocalRestoreResult, LocalRestoreError> {
        Self::restore_backup(
            core_slot,
            app_data_dir,
            backup_dir,
            confirm_destructive_restore,
            None,
        )
    }

    /// Restores using the backup's passphrase while retaining the workspace's own protection.
    pub fn restore_local_backup_with_key(
        core_slot: &mut Option<Self>,
        app_data_dir: &Path,
        backup_dir: &Path,
        confirm_destructive_restore: bool,
        key: &str,
    ) -> Result<LocalRestoreResult, LocalRestoreError> {
        Self::restore_backup(
            core_slot,
            app_data_dir,
            backup_dir,
            confirm_destructive_restore,
            Some(key),
        )
    }

    fn restore_backup(
        core_slot: &mut Option<Self>,
        app_data_dir: &Path,
        backup_dir: &Path,
        confirm_destructive_restore: bool,
        source_key: Option<&str>,
    ) -> Result<LocalRestoreResult, LocalRestoreError> {
        if !confirm_destructive_restore {
            return Err(CrmError::InvalidInput(
                "Local restore is destructive and requires explicit confirmation".to_string(),
            )
            .into());
        }

        let database_filename = storage::Database::database_filename();
        let target_database_path = app_data_dir.join(database_filename);
        reject_self_restore(&backup_dir.join(database_filename), &target_database_path)?;
        let guard = WorkspaceOpenGuard::acquire(app_data_dir)?;
        let target_key = if let Some(core) = core_slot.as_ref() {
            require_matching_core(core, &target_database_path)?;
            core.db.encryption_key().cloned()
        } else {
            if storage::Database::workspace_is_encrypted(app_data_dir)? {
                return Err(CrmError::EncryptionKeyRequired(
                    "Unlock the workspace before restoring a backup".into(),
                )
                .into());
            }
            None
        };
        let target_key_str = target_key.as_ref().map(|key| key.as_str());
        let mut workspace = RestoreWorkspace::new(app_data_dir)?;
        let (validation, staged_core) = copy_validated_backup(
            backup_dir,
            &workspace.path,
            source_key.or(target_key_str),
            target_key_str,
        )?;

        // Export the migrated copy as a complete, standalone SQLite image.
        let staged_database = workspace.path.join("staged.db");
        staged_core
            .db
            .write_snapshot_with_key(&staged_database, target_key_str)?;
        drop(staged_core);
        validate_backup_database(
            &staged_database,
            storage::Database::current_schema_version(),
            target_key_str,
        )?;
        reject_backup_sidecars(&staged_database)?;

        // Existing WAL users block the checkpoint. Keep new openers out of
        // the interval after the checkpoint releases the live file.
        let reopen = || Self::from_database(guard.open_existing_database(target_key.clone())?);
        let had_core = core_slot.is_some();
        drop(core_slot.take());
        let swap_result = install_restored_database(
            &mut workspace,
            &target_database_path,
            &staged_database,
            target_key_str,
            reopen,
        );
        match swap_result {
            Ok(restored_core) => *core_slot = Some(restored_core),
            Err(error) => {
                if had_core && !workspace.preserve {
                    *core_slot = Some(reopen().map_err(|reopen_error| LocalRestoreError {
                        retry_previous: true,
                        error: CrmError::Database(format!(
                            "Restore failed: {error}. Previous database did not reopen: {reopen_error}"
                        )),
                    })?);
                }
                return Err(error.into());
            }
        }

        Ok(LocalRestoreResult {
            restored_at: now_iso8601(),
            database_path: path_to_string(&target_database_path),
            metadata: validation.metadata,
        })
    }
}

fn ensure_backup_directory(path: &Path, allow_missing: bool) -> CrmResult<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => Ok(()),
        Ok(_) => Err(CrmError::InvalidInput(format!(
            "Backup folder '{}' must be a regular directory",
            path.display()
        ))),
        Err(error) if allow_missing && error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

fn ensure_backup_targets_available(database_path: &Path, metadata_path: &Path) -> CrmResult<()> {
    reject_backup_sidecars(database_path)?;
    for (path, name) in [(database_path, "database"), (metadata_path, "metadata")] {
        match fs::symlink_metadata(path) {
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
            Ok(_) => {
                return Err(CrmError::InvalidInput(format!(
                    "Backup {name} '{}' already exists",
                    path.display()
                )));
            }
        }
    }
    Ok(())
}

fn publish_backup_file(
    path: &Path,
    write: impl FnOnce(&mut fs::File) -> std::io::Result<()>,
) -> CrmResult<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    let result = write(&mut file).and_then(|()| file.sync_all());
    drop(file);
    if let Err(error) = result {
        let _ = fs::remove_file(path);
        return Err(error.into());
    }
    Ok(())
}

fn copy_validated_backup(
    backup_dir: &Path,
    work_dir: &Path,
    source_key: Option<&str>,
    workspace_key: Option<&str>,
) -> CrmResult<(LocalBackupValidation, CrmCore)> {
    ensure_backup_directory(backup_dir, false)?;
    let metadata_path = backup_dir.join(BACKUP_METADATA_FILE);
    let metadata = read_metadata(&metadata_path)?;
    validate_metadata(&metadata)?;

    let database_path = backup_dir.join(&metadata.database_file);
    reject_backup_sidecars(&database_path)?;
    let mut source = open_regular_backup_file(&database_path)?;
    let format = encryption::read_database_format(&mut source, &database_path)
        .map_err(|error| invalid_backup_database(&database_path, error))?;
    let encrypted = format == DatabaseFormat::Encrypted;
    if metadata.encrypted != encrypted {
        return Err(invalid_backup_database(
            &database_path,
            "encryption metadata does not match the database file",
        ));
    }
    let copy_path = work_dir.join(&metadata.database_file);
    let staging_key = if encrypted { source_key } else { workspace_key };
    if let (false, Some(key)) = (encrypted, staging_key) {
        encryption::stage_plain_backup(&database_path, &copy_path, key)?;
    } else {
        // Copy bytes without inheriting a read-only source file's permissions.
        // An encrypted input remains encrypted during verification and migration.
        if encrypted && staging_key.is_none() {
            return Err(CrmError::EncryptionKeyRequired(
                "Enter the passphrase for this backup".into(),
            ));
        }
        source.seek(SeekFrom::Start(0))?;
        let mut copy = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&copy_path)?;
        std::io::copy(&mut source, &mut copy)?;
    }
    reject_backup_sidecars(&database_path)?;
    validate_backup_database(&copy_path, metadata.schema_version, staging_key)?;
    let staged_core =
        CrmCore::from_database(storage::Database::open_staged(work_dir, staging_key)?)?;
    validate_operational_schema(&staged_core)?;

    Ok((
        LocalBackupValidation {
            backup_dir: path_to_string(backup_dir),
            database_path: path_to_string(&database_path),
            metadata_path: path_to_string(&metadata_path),
            metadata,
        },
        staged_core,
    ))
}

fn validate_operational_schema(staged: &CrmCore) -> CrmResult<()> {
    // Generate the reference through the same migrations used for a fresh workspace.
    let reference = storage::Database::reference_schema()?;
    let required = operational_columns(&reference.conn)?;
    let actual = operational_columns(&staged.db.conn)?;
    if let Some((table, _, column)) = required.difference(&actual).next() {
        return Err(CrmError::InvalidInput(format!(
            "Backup database schema is missing required column '{table}.{column}'"
        )));
    }
    // A copy with the right columns but no recording triggers would silently
    // stop collecting stage changes as soon as the user resumed work.
    for trigger in ["deal_stage_history_insert", "deal_stage_history_update"] {
        let present: bool = staged.db.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema
             WHERE type = 'trigger' AND tbl_name = 'deals' AND name = ?1)",
            [trigger],
            |row| row.get(0),
        )?;
        if !present {
            return Err(CrmError::InvalidInput(format!(
                "Backup database schema is missing required trigger '{trigger}'"
            )));
        }
    }
    let current_stage = storage::reporting::canonical_stage_sql("d.stage");
    let missing_observation: bool = staged.db.conn.query_row(
        &format!(
            "SELECT EXISTS(
            SELECT 1 FROM deals d WHERE d.deleted_at IS NULL AND {current_stage} IS NOT (
                SELECT h.to_stage FROM deal_stage_history h
                WHERE h.deal_id = d.id ORDER BY h.id DESC LIMIT 1
            )
        )"
        ),
        [],
        |row| row.get(0),
    )?;
    if missing_observation {
        return Err(CrmError::InvalidInput(
            "Backup stage history does not match the current deals".into(),
        ));
    }
    Ok(())
}

fn operational_columns(conn: &Connection) -> CrmResult<BTreeSet<(String, String, String)>> {
    let mut statement = conn.prepare(
        r#"
        SELECT tables.name, tables.type, columns.name
        FROM pragma_table_list AS tables
        CROSS JOIN pragma_table_xinfo(tables.name, 'main') AS columns
        WHERE tables.schema = 'main'
          AND tables.type IN ('table', 'virtual')
          AND tables.name NOT GLOB 'sqlite_*'
        "#,
    )?;
    let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn reject_backup_sidecars(database_path: &Path) -> CrmResult<()> {
    for extension in SIDECAR_EXTENSIONS {
        let sidecar = database_path.with_extension(extension);
        match fs::symlink_metadata(&sidecar) {
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
            Ok(_) => {
                return Err(CrmError::InvalidInput(format!(
                    "Backups require a standalone database. SQLite sidecar '{}' is present",
                    sidecar.display()
                )));
            }
        }
    }
    Ok(())
}

fn read_metadata(metadata_path: &Path) -> CrmResult<LocalBackupMetadata> {
    let file = open_regular_backup_file(metadata_path)?;
    let mut bytes = Vec::new();
    file.take(MAX_BACKUP_METADATA_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|err| {
            CrmError::InvalidInput(format!(
                "Backup metadata '{}' is not readable: {}",
                metadata_path.display(),
                err
            ))
        })?;
    if bytes.len() as u64 > MAX_BACKUP_METADATA_BYTES {
        return Err(CrmError::InvalidInput(format!(
            "Backup metadata '{}' exceeds {MAX_BACKUP_METADATA_BYTES} bytes",
            metadata_path.display()
        )));
    }
    serde_json::from_slice(&bytes).map_err(|err| {
        CrmError::InvalidInput(format!(
            "Backup metadata '{}' is invalid JSON: {}",
            metadata_path.display(),
            err
        ))
    })
}

fn open_regular_backup_file(path: &Path) -> CrmResult<fs::File> {
    let not_regular = || {
        CrmError::InvalidInput(format!(
            "Backup file '{}' must be a regular file",
            path.display()
        ))
    };
    let not_readable = |error| {
        CrmError::InvalidInput(format!(
            "Backup file '{}' is not readable: {error}",
            path.display()
        ))
    };
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_NOCTTY);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
        };
        options
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .share_mode(FILE_SHARE_READ);
    }
    let file = options.open(path).map_err(|error| {
        #[cfg(unix)]
        if error.raw_os_error() == Some(libc::ELOOP) {
            return not_regular();
        }
        not_readable(error)
    })?;
    let metadata = file.metadata().map_err(not_readable)?;
    if !metadata.is_file() {
        return Err(not_regular());
    }
    #[cfg(windows)]
    {
        use std::os::windows::{fs::MetadataExt, io::AsRawHandle};
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileType, FILE_ATTRIBUTE_REPARSE_POINT, FILE_TYPE_DISK,
        };
        // SAFETY: the file owns a live handle for the duration of this call.
        let file_type = unsafe { GetFileType(file.as_raw_handle()) };
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || file_type != FILE_TYPE_DISK
        {
            return Err(not_regular());
        }
    }
    Ok(file)
}

#[cfg(test)]
fn write_metadata(metadata_path: &Path, metadata: &LocalBackupMetadata) -> CrmResult<()> {
    if let Some(parent) = metadata_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let bytes = serde_json::to_vec_pretty(metadata)?;
    fs::write(metadata_path, bytes)?;
    Ok(())
}

fn validate_metadata(metadata: &LocalBackupMetadata) -> CrmResult<()> {
    if metadata.backup_format_version != BACKUP_FORMAT_VERSION {
        return Err(CrmError::InvalidInput(format!(
            "Unsupported backup format version {}",
            metadata.backup_format_version
        )));
    }

    if metadata.schema_version > storage::Database::current_schema_version() {
        return Err(CrmError::InvalidInput(format!(
            "Backup schema version {} is newer than supported schema version {}",
            metadata.schema_version,
            storage::Database::current_schema_version()
        )));
    }

    if metadata.device_id.trim().is_empty() {
        return Err(CrmError::InvalidInput(
            "Backup metadata is missing device_id".to_string(),
        ));
    }

    if metadata.database_file != storage::Database::database_filename() {
        return Err(CrmError::InvalidInput(format!(
            "Backup database file '{}' is not supported",
            metadata.database_file
        )));
    }

    Ok(())
}

fn validate_backup_database(
    database_path: &Path,
    expected_schema_version: u32,
    key: Option<&str>,
) -> CrmResult<()> {
    // FTS5 can require writes during quick_check. This path is always a private stage.
    let conn = encryption::open_staged(database_path, key).map_err(|error| match error {
        CrmError::EncryptionKeyRequired(_) | CrmError::EncryptionKeyRejected(_) => error,
        _ => invalid_backup_database(database_path, error),
    })?;
    let check_result: String = conn
        .query_row("PRAGMA quick_check;", [], |row| row.get(0))
        .map_err(|err| invalid_backup_database(database_path, err))?;
    if check_result != "ok" {
        return Err(CrmError::InvalidInput(format!(
            "Backup database integrity check failed: {check_result}"
        )));
    }
    let actual_schema_version: u32 = conn
        .query_row("PRAGMA user_version;", [], |row| row.get(0))
        .map_err(|err| invalid_backup_database(database_path, err))?;

    if actual_schema_version != expected_schema_version {
        return Err(CrmError::InvalidInput(format!(
            "Backup metadata schema version {} does not match database schema version {}",
            expected_schema_version, actual_schema_version
        )));
    }

    let required_table_count: i64 = conn
        .query_row(
            r#"
        SELECT COUNT(*)
        FROM sqlite_master
        WHERE type = 'table'
          AND name IN ('contacts', 'settings', 'sync_changelog')
        "#,
            [],
            |row| row.get(0),
        )
        .map_err(|err| invalid_backup_database(database_path, err))?;

    if required_table_count != 3 {
        return Err(CrmError::InvalidInput(format!(
            "Backup database is missing required core tables: found {} of 3",
            required_table_count
        )));
    }

    Ok(())
}

fn reject_self_restore(source: &Path, target: &Path) -> CrmResult<()> {
    let same_path =
        source == target || canonicalize_if_exists(source)? == canonicalize_if_exists(target)?;

    if same_path {
        return Err(CrmError::InvalidInput(
            "Backup source and restore target are the same database file".to_string(),
        ));
    }

    Ok(())
}

fn require_matching_core(core: &CrmCore, target: &Path) -> CrmResult<()> {
    if fs::canonicalize(core.db.db_path())? != fs::canonicalize(target)? {
        return Err(CrmError::InvalidInput(
            "The open workspace does not match the target folder".into(),
        ));
    }
    Ok(())
}

struct RestoreWorkspace {
    path: PathBuf,
    preserve: bool,
}

impl RestoreWorkspace {
    fn new(parent: &Path) -> CrmResult<Self> {
        fs::create_dir_all(parent)?;
        let path = parent.join(format!(".900crm-restore-{}", new_uuid()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            fs::DirBuilder::new().mode(0o700).create(&path)?;
        }
        #[cfg(not(unix))]
        fs::create_dir(&path)?;
        Ok(Self {
            path,
            preserve: false,
        })
    }
}

impl Drop for RestoreWorkspace {
    fn drop(&mut self) {
        if !self.preserve {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

fn install_restored_database(
    workspace: &mut RestoreWorkspace,
    target: &Path,
    staged: &Path,
    key: Option<&str>,
    reopen: impl FnOnce() -> CrmResult<CrmCore>,
) -> CrmResult<CrmCore> {
    let previous = workspace.path.join("previous.db");
    let had_database = checkpoint_previous_database(target, key)?;
    if had_database {
        fs::copy(target, &previous)?;
    }
    fs::rename(staged, target)?;

    match reopen() {
        Ok(core) => Ok(core),
        Err(restore_error) => {
            if let Err(rollback_error) = rollback_restore(target, &previous, had_database) {
                workspace.preserve = true;
                return Err(CrmError::Database(format!(
                    "Restored database could not open: {restore_error}. Rollback failed: {rollback_error}. Recovery files are in '{}'",
                    workspace.path.display()
                )));
            }
            Err(restore_error)
        }
    }
}

fn checkpoint_previous_database(target: &Path, key: Option<&str>) -> CrmResult<bool> {
    let exists = match fs::symlink_metadata(target) {
        Ok(metadata) if metadata.is_file() => true,
        Ok(_) => {
            return Err(CrmError::Io(format!(
                "Restore target '{}' must be a regular file",
                target.display()
            )));
        }
        Err(error) if error.kind() == ErrorKind::NotFound => false,
        Err(error) => return Err(error.into()),
    };
    if exists {
        let conn = encryption::open_existing(target, key)?;
        // A read recovers a hot rollback journal. Leaving WAL mode checkpoints
        // committed changes and fails if another SQLite connection still holds WAL.
        conn.query_row("PRAGMA schema_version", [], |_| Ok(()))?;
        let journal_mode: String =
            conn.query_row("PRAGMA journal_mode = DELETE", [], |row| row.get(0))?;
        if journal_mode != "delete" {
            return Err(CrmError::Database(format!(
                "Could not checkpoint the current database for restore (journal mode {journal_mode})"
            )));
        }
    }
    for extension in SIDECAR_EXTENSIONS {
        let sidecar = target.with_extension(extension);
        match fs::symlink_metadata(&sidecar) {
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
            Ok(_) => {
                return Err(CrmError::Io(format!(
                    "Database sidecar '{}' is still present. Restore left the current database in place",
                    sidecar.display()
                )));
            }
        }
    }
    Ok(exists)
}

fn rollback_restore(target: &Path, previous: &Path, had_database: bool) -> CrmResult<()> {
    for extension in SIDECAR_EXTENSIONS {
        match fs::remove_file(target.with_extension(extension)) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    if had_database {
        fs::rename(previous, target)?;
    } else {
        fs::remove_file(target)?;
    }
    Ok(())
}

fn canonicalize_if_exists(path: &Path) -> InternalCrmResult<PathBuf> {
    match fs::canonicalize(path) {
        Ok(path) => Ok(path),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(path.to_path_buf()),
        Err(err) => Err(CrmError::Io(err.to_string())),
    }
}

fn invalid_backup_database(path: &Path, err: impl std::fmt::Display) -> CrmError {
    CrmError::InvalidInput(format!(
        "Backup database '{}' is invalid: {}",
        path.display(),
        err
    ))
}

fn path_to_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORKSPACE_KEY: &str = "fixture workspace's Å passphrase";
    const BACKUP_KEY: &str = "fixture backup's 鍵 passphrase";
    const SENTINEL: &str = "example-private-customer-record";

    fn write_private_contact(core: &CrmCore) {
        core.db
            .conn
            .execute_batch(&format!(
                "INSERT INTO contacts(id, first_name, created_at, updated_at) VALUES
                ('old', 'Deleted', '', ''), ('keep', '{SENTINEL}', '', '');
             DELETE FROM contacts WHERE id = 'old';
             INSERT INTO contacts_fts(contacts_fts) VALUES('rebuild');"
            ))
            .unwrap();
        assert_private_contact(core);
    }

    fn assert_private_contact(core: &CrmCore) {
        let contact: String = core
            .db
            .conn
            .query_row(
                "SELECT c.first_name FROM contacts_fts
             JOIN contacts c ON c.rowid = contacts_fts.rowid
             WHERE contacts_fts MATCH 'private'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(contact, SENTINEL);
    }

    fn assert_opaque_file(path: &Path) {
        let bytes = fs::read(path).unwrap();
        assert!(!bytes.starts_with(b"SQLite format 3\0"));
        assert!(!bytes
            .windows(SENTINEL.len())
            .any(|window| window == SENTINEL.as_bytes()));
    }

    #[test]
    fn encryption_checkpoints_wal_and_preserves_fts_and_identity() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let target = fixture.path.join("live");
        let db_path = target.join("900crm.db");
        let mut slot = Some(CrmCore::open(&target).unwrap());
        let core = slot.as_ref().unwrap();
        let device = core.device_id().to_owned();
        write_private_contact(core);
        assert!(db_path.with_extension("db-wal").exists());
        CrmCore::enable_workspace_encryption(&mut slot, &target, WORKSPACE_KEY).unwrap();
        let core = slot.take().unwrap();
        assert!(core.workspace_encrypted());
        assert_eq!(core.device_id(), device);
        assert_private_contact(&core);
        core.db
            .conn
            .execute(
                "UPDATE contacts SET last_name = ?1 WHERE id = 'keep'",
                [SENTINEL],
            )
            .unwrap();
        assert_opaque_file(&db_path);
        assert_opaque_file(&db_path.with_extension("db-wal"));
        drop(core);

        let original = fs::read(&db_path).unwrap();
        assert!(matches!(
            CrmCore::open(&target),
            Err(CrmError::EncryptionKeyRequired(_))
        ));
        assert!(matches!(
            CrmCore::open_with_key(&target, BACKUP_KEY),
            Err(CrmError::EncryptionKeyRejected(_))
        ));
        assert_eq!(fs::read(&db_path).unwrap(), original);
        assert!(!db_path.with_extension("db-wal").exists());
        assert!(CrmCore::workspace_is_encrypted(&target).unwrap());
        assert_private_contact(&CrmCore::open_with_key(&target, WORKSPACE_KEY).unwrap());
        assert!(fs::read_dir(&target).unwrap().all(|entry| {
            !entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with(".900crm-restore-")
        }));
    }

    #[test]
    fn encrypted_backups_round_trip_and_match_target_protection() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let source = fixture.path.join("source");
        let mut source_slot = Some(CrmCore::open(&source).unwrap());
        write_private_contact(source_slot.as_ref().unwrap());
        let legacy = fixture.path.join("legacy # 50%");
        let plain_backup = source_slot
            .as_ref()
            .unwrap()
            .create_local_backup(&legacy)
            .unwrap();
        // Backups predating encryption did not carry this metadata field.
        let legacy_metadata = Path::new(&plain_backup.metadata_path);
        let mut metadata: serde_json::Value =
            serde_json::from_slice(&fs::read(legacy_metadata).unwrap()).unwrap();
        metadata.as_object_mut().unwrap().remove("encrypted");
        fs::write(legacy_metadata, serde_json::to_vec(&metadata).unwrap()).unwrap();
        let protected = fixture.path.join("plain source encrypted backup");
        let backup = source_slot
            .as_ref()
            .unwrap()
            .create_local_backup_with_key(&protected, BACKUP_KEY)
            .unwrap();
        assert!(backup.metadata.encrypted);
        assert_opaque_file(Path::new(&backup.database_path));
        assert!(matches!(
            source_slot
                .as_ref()
                .unwrap()
                .validate_local_backup(&protected),
            Err(CrmError::EncryptionKeyRequired(_))
        ));
        assert!(matches!(
            source_slot
                .as_ref()
                .unwrap()
                .validate_local_backup_with_key(&protected, WORKSPACE_KEY),
            Err(CrmError::EncryptionKeyRejected(_))
        ));
        source_slot
            .as_ref()
            .unwrap()
            .validate_local_backup_with_key(&protected, BACKUP_KEY)
            .unwrap();

        let plain_target = fixture.path.join("plain restore target");
        let mut plain_slot = Some(CrmCore::open(&plain_target).unwrap());
        CrmCore::restore_local_backup_with_key(
            &mut plain_slot,
            &plain_target,
            &protected,
            true,
            BACKUP_KEY,
        )
        .unwrap();
        assert_private_contact(plain_slot.as_ref().unwrap());
        assert!(!plain_slot.as_ref().unwrap().workspace_encrypted());

        CrmCore::enable_workspace_encryption(&mut source_slot, &source, WORKSPACE_KEY).unwrap();
        let encrypted_source = source_slot.as_ref().unwrap();
        encrypted_source
            .db
            .conn
            .execute(
                "INSERT INTO settings(key, value, updated_at) VALUES ('backup_fixture', ?1, '')",
                [SENTINEL],
            )
            .unwrap();
        assert!(source.join("900crm.db-wal").exists());
        let automatic = fixture.path.join("automatic");
        let independent = fixture.path.join("independent");
        for backup in [
            encrypted_source.create_local_backup(&automatic).unwrap(),
            encrypted_source
                .create_local_backup_with_key(&independent, BACKUP_KEY)
                .unwrap(),
        ] {
            assert!(backup.metadata.encrypted);
            assert_opaque_file(Path::new(&backup.database_path));
        }
        encrypted_source.validate_local_backup(&automatic).unwrap();
        encrypted_source
            .validate_local_backup_with_key(&independent, BACKUP_KEY)
            .unwrap();
        assert!(matches!(
            CrmCore::restore_local_backup_with_key(
                &mut source_slot,
                &source,
                &independent,
                true,
                WORKSPACE_KEY
            )
            .unwrap_err()
            .error,
            CrmError::EncryptionKeyRejected(_)
        ));
        assert_private_contact(source_slot.as_ref().unwrap());
        CrmCore::restore_local_backup_with_key(
            &mut source_slot,
            &source,
            &independent,
            true,
            BACKUP_KEY,
        )
        .unwrap();
        let restored_marker: String = source_slot
            .as_ref()
            .unwrap()
            .db
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key='backup_fixture'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(restored_marker, SENTINEL);
        CrmCore::restore_local_backup_with_core(&mut source_slot, &source, &automatic, true)
            .unwrap();
        CrmCore::restore_local_backup_with_core(&mut source_slot, &source, &legacy, true).unwrap();
        assert_private_contact(source_slot.as_ref().unwrap());
        assert!(source_slot.take().unwrap().workspace_encrypted());
        assert_private_contact(&CrmCore::open_with_key(&source, WORKSPACE_KEY).unwrap());
        assert_opaque_file(&source.join("900crm.db"));
        assert!(fs::read(&plain_backup.database_path)
            .unwrap()
            .starts_with(b"SQLite format 3\0"));
    }

    #[test]
    fn workspace_conversion_leaves_a_busy_plain_workspace_available() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let mut slot = Some(CrmCore::open(&fixture.path).unwrap());
        write_private_contact(slot.as_ref().unwrap());
        let independent = Connection::open(fixture.path.join("900crm.db")).unwrap();
        independent
            .execute_batch("BEGIN; SELECT first_name FROM contacts;")
            .unwrap();
        let result = CrmCore::enable_workspace_encryption(&mut slot, &fixture.path, WORKSPACE_KEY);
        assert!(result.is_err());
        assert!(!CrmCore::workspace_is_encrypted(&fixture.path).unwrap());
        assert_private_contact(slot.as_ref().unwrap());
        drop(independent);
        CrmCore::enable_workspace_encryption(&mut slot, &fixture.path, WORKSPACE_KEY).unwrap();
    }

    #[test]
    fn encrypted_schema_17_backup_is_migrated_without_changing_the_selected_file() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let source = fixture.path.join("original");
        let core = CrmCore::open(&source).unwrap();
        core.db
            .conn
            .execute_batch("DROP TABLE deal_quotes; PRAGMA user_version=17;")
            .unwrap();
        write_private_contact(&core);
        let backup_dir = fixture.path.join("backup");
        let backup = core
            .create_local_backup_with_key(&backup_dir, BACKUP_KEY)
            .unwrap();
        assert_eq!(backup.metadata.schema_version, 17);
        let original = fs::read(&backup.database_path).unwrap();

        let target = fixture.path.join("target");
        let mut slot = Some(CrmCore::open(&target).unwrap());
        CrmCore::restore_local_backup_with_key(&mut slot, &target, &backup_dir, true, BACKUP_KEY)
            .unwrap();
        let restored = slot.unwrap();
        assert_eq!(restored.db.schema_version().unwrap(), 18);
        assert_private_contact(&restored);
        let quote_rows: u32 = restored
            .db
            .conn
            .query_row("SELECT count(*) FROM deal_quotes", [], |row| row.get(0))
            .unwrap();
        assert_eq!(quote_rows, 0);
        assert_eq!(fs::read(&backup.database_path).unwrap(), original);
    }

    #[cfg(unix)]
    #[test]
    fn backup_children_must_be_regular_files_and_cannot_be_dangling_links() {
        use std::os::unix::fs::symlink;

        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let core = CrmCore::open(&fixture.path.join("live")).unwrap();
        let backup_dir = fixture.path.join("backup");
        fs::create_dir(&backup_dir).unwrap();

        for name in [storage::Database::database_filename(), BACKUP_METADATA_FILE] {
            let child = backup_dir.join(name);
            let absent = fixture.path.join("absent");
            symlink(&absent, &child).unwrap();
            assert!(core.create_local_backup(&backup_dir).is_err());
            assert!(!absent.exists());
            assert!(fs::symlink_metadata(&child)
                .unwrap()
                .file_type()
                .is_symlink());
            fs::remove_file(child).unwrap();
        }

        core.create_local_backup(&backup_dir).unwrap();
        for name in [storage::Database::database_filename(), BACKUP_METADATA_FILE] {
            let child = backup_dir.join(name);
            let original = fixture.path.join(name);
            fs::rename(&child, &original).unwrap();
            symlink(&original, &child).unwrap();
            let error = core.validate_local_backup(&backup_dir).unwrap_err();
            assert!(
                matches!(error, CrmError::InvalidInput(message) if message.contains("regular file"))
            );
            fs::remove_file(&child).unwrap();
            fs::rename(original, &child).unwrap();
        }
        assert!(core.validate_local_backup(&backup_dir).is_ok());
    }

    #[test]
    fn backup_validation_enforces_metadata_size_limit() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let core = CrmCore::open(&fixture.path.join("live")).unwrap();
        let backup_dir = fixture.path.join("backup");
        let backup = core.create_local_backup(&backup_dir).unwrap();
        let mut bytes = fs::read(&backup.metadata_path).unwrap();
        bytes.resize(MAX_BACKUP_METADATA_BYTES as usize, b' ');
        fs::write(&backup.metadata_path, &bytes).unwrap();
        assert_eq!(
            core.validate_local_backup(&backup_dir).unwrap().metadata,
            backup.metadata
        );

        bytes.push(b' ');
        fs::write(&backup.metadata_path, &bytes).unwrap();
        assert!(matches!(
            core.validate_local_backup(&backup_dir).unwrap_err(),
            CrmError::InvalidInput(message) if message.contains("exceeds 65536 bytes")
        ));
    }

    #[test]
    fn staged_backup_connections_restrict_schema_and_workspace_waits_for_locks() {
        use rusqlite::config::DbConfig;

        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let core = CrmCore::open(&fixture.path.join("live")).unwrap();
        let timeout: u32 = core
            .db
            .conn
            .pragma_query_value(None, "busy_timeout", |row| row.get(0))
            .unwrap();
        assert_eq!(timeout, 5000);

        let backup_dir = fixture.path.join("backup");
        core.create_local_backup(&backup_dir).unwrap();
        let stage = RestoreWorkspace::new(&fixture.path).unwrap();
        let (_, staged_core) = copy_validated_backup(&backup_dir, &stage.path, None, None).unwrap();
        let conn = &staged_core.db.conn;
        assert!(conn.db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE).unwrap());
        assert!(!conn
            .db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA)
            .unwrap());
    }

    #[test]
    fn backup_validation_and_restore_reject_incomplete_current_schema() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let target_path = fixture.path.join("live");
        let mut target_slot = Some(CrmCore::open(&target_path).unwrap());
        let device_id = target_slot.as_ref().unwrap().device_id().to_owned();

        for (folder, ddl, missing_object) in [
            ("missing-table", "DROP TABLE deals", "deals."),
            (
                "missing-history",
                "DROP TABLE deal_stage_history",
                "deal_stage_history.",
            ),
            (
                "missing-recorder",
                "DROP TRIGGER deal_stage_history_update",
                "deal_stage_history_update",
            ),
            (
                "missing-observation",
                "INSERT INTO deals (id, created_at, updated_at) VALUES ('missing', '', '');
                 DELETE FROM deal_stage_history;",
                "stage history does not match",
            ),
            (
                "missing-column",
                "ALTER TABLE activities RENAME COLUMN title TO incomplete_title",
                "activities.title",
            ),
        ] {
            let backup_dir = fixture.path.join(folder);
            let target = target_slot.as_ref().unwrap();
            let backup = target.create_local_backup(&backup_dir).unwrap();
            let backup_copy = Connection::open(&backup.database_path).unwrap();
            backup_copy.execute_batch(ddl).unwrap();
            drop(backup_copy);

            let validation_error = target.validate_local_backup(&backup_dir).unwrap_err();
            assert!(
                matches!(validation_error, CrmError::InvalidInput(message) if message.contains(missing_object))
            );
            let restore_error = CrmCore::restore_local_backup_with_core(
                &mut target_slot,
                &target_path,
                &backup_dir,
                true,
            )
            .unwrap_err();
            assert!(
                matches!(restore_error.error, CrmError::InvalidInput(message) if message.contains(missing_object))
            );
            let target = target_slot.as_ref().unwrap();
            assert_eq!(target.device_id(), device_id);
            target.db.conn.prepare("SELECT title FROM deals").unwrap();
            target
                .db
                .conn
                .prepare("SELECT title FROM activities")
                .unwrap();
        }
    }

    #[test]
    fn backup_restore_gate_blocks_openers_even_while_the_live_file_is_closed() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let guard = storage::db::WorkspaceOpenGuard::acquire(&fixture.path).unwrap();
        let competitor = Connection::open(fixture.path.join("900crm.restore.lock")).unwrap();
        competitor.busy_timeout(std::time::Duration::ZERO).unwrap();
        assert_eq!(
            competitor
                .execute_batch("BEGIN IMMEDIATE")
                .unwrap_err()
                .sqlite_error_code(),
            Some(rusqlite::ErrorCode::DatabaseBusy)
        );
        let _reopened = guard.open_database().unwrap();
        drop(guard);
        competitor.execute_batch("BEGIN IMMEDIATE").unwrap();
    }

    #[test]
    fn backup_restore_refuses_another_active_workspace_connection() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let target = fixture.path.join("live");
        let mut slot = Some(CrmCore::open(&target).unwrap());
        let other = CrmCore::open(&target).unwrap();
        let backup_dir = fixture.path.join("backup");
        CrmCore::open(&fixture.path.join("new"))
            .unwrap()
            .create_local_backup(&backup_dir)
            .unwrap();
        let failure =
            CrmCore::restore_local_backup_with_core(&mut slot, &target, &backup_dir, true)
                .unwrap_err();
        assert!(!failure.retry_previous);
        assert_eq!(other.device_id(), slot.unwrap().device_id());
    }

    #[test]
    fn backup_validation_and_restore_reject_sqlite_source_sidecars() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let source = CrmCore::open(&fixture.path.join("source")).unwrap();
        let target_path = fixture.path.join("target");
        let target = CrmCore::open(&target_path).unwrap();
        let device_id = target.device_id().to_owned();
        let mut target_slot = Some(target);

        for (folder, setup, extension) in [
            (
                "wal",
                "PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;",
                "db-wal",
            ),
            (
                "rollback",
                "PRAGMA journal_mode = DELETE; BEGIN IMMEDIATE;",
                "db-journal",
            ),
        ] {
            let backup_dir = fixture.path.join(folder);
            let backup = source.create_local_backup(&backup_dir).unwrap();
            let database_path = Path::new(&backup.database_path);
            let writer = Connection::open(database_path).unwrap();
            writer.execute_batch(setup).unwrap();
            writer
                .execute(
                    "INSERT INTO settings (key, value, updated_at) VALUES ('source-write', 'example', '')",
                    [],
                )
                .unwrap();
            let sidecar = database_path.with_extension(extension);
            assert!(fs::metadata(&sidecar).unwrap().len() > 0);

            let validation_error = source.validate_local_backup(&backup_dir).unwrap_err();
            assert!(
                matches!(validation_error, CrmError::InvalidInput(message) if message.contains(extension))
            );
            let restore_error = CrmCore::restore_local_backup_with_core(
                &mut target_slot,
                &target_path,
                &backup_dir,
                true,
            )
            .unwrap_err();
            assert!(
                matches!(restore_error.error, CrmError::InvalidInput(message) if message.contains(extension))
            );
            assert_eq!(target_slot.as_ref().unwrap().device_id(), device_id);
            assert!(sidecar.is_file());
        }
    }

    #[test]
    fn backup_creation_rejects_existing_sqlite_sidecars_without_overwriting_them() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let source = CrmCore::open(&fixture.path.join("source")).unwrap();
        let backup_dir = fixture.path.join("backup");
        fs::create_dir(&backup_dir).unwrap();
        let database = backup_dir.join(storage::Database::database_filename());
        for extension in SIDECAR_EXTENSIONS {
            let sidecar = database.with_extension(extension);
            fs::write(&sidecar, b"existing sidecar").unwrap();
            let error = source.create_local_backup(&backup_dir).unwrap_err();
            assert!(
                matches!(error, CrmError::InvalidInput(message) if message.contains(extension))
            );
            assert_eq!(fs::read(&sidecar).unwrap(), b"existing sidecar");
            assert!(!database.exists());
            assert!(!backup_dir.join(BACKUP_METADATA_FILE).exists());
            fs::remove_file(sidecar).unwrap();
        }
    }

    #[test]
    fn backup_restore_upgrades_prior_version_without_modifying_source() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let source = CrmCore::open(&fixture.path.join("source")).unwrap();
        let backup_dir = fixture.path.join("backup");
        let backup = source.create_local_backup(&backup_dir).unwrap();
        let backup_db = Path::new(&backup.database_path);
        let backup_metadata = Path::new(&backup.metadata_path);
        let legacy = Connection::open(backup_db).unwrap();
        legacy
            .execute_batch(
                "PRAGMA user_version = 14;
                 DELETE FROM settings WHERE key = 'activity_due_time';
                 DROP TRIGGER deal_stage_history_insert;
                 DROP TRIGGER deal_stage_history_update;
                 DROP TABLE deal_stage_history;
                 INSERT INTO deals (id, stage, created_at, updated_at)
                 VALUES ('legacy', ' pROposal ', '2000-01-01', '2000-01-02');",
            )
            .unwrap();
        drop(legacy);
        let mut metadata = backup.metadata;
        metadata.app_version = "0.8.0".into();
        metadata.schema_version = 14;
        write_metadata(backup_metadata, &metadata).unwrap();
        let database_bytes = fs::read(backup_db).unwrap();
        let metadata_bytes = fs::read(backup_metadata).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(backup_db, fs::Permissions::from_mode(0o400)).unwrap();
            fs::set_permissions(&backup_dir, fs::Permissions::from_mode(0o500)).unwrap();
        }

        let result = (|| {
            assert_eq!(
                source.validate_local_backup(&backup_dir)?.metadata,
                metadata
            );
            let target_dir = fixture.path.join("target");
            let restore =
                CrmCore::restore_local_backup_to_app_data(&target_dir, &backup_dir, true)?;
            assert_eq!(restore.metadata, metadata);
            let restored = CrmCore::open(&target_dir)?;
            assert_eq!(
                restored.db.schema_version()?,
                storage::Database::current_schema_version()
            );
            let due_time: String = restored.db.conn.query_row(
                "SELECT value FROM settings WHERE key = 'activity_due_time'",
                [],
                |row| row.get(0),
            )?;
            assert_eq!(due_time, "1");
            let observations: (i64, i64) = restored.db.conn.query_row(
                "SELECT COUNT(*), COUNT(from_stage) FROM deal_stage_history
                 WHERE deal_id = 'legacy' AND to_stage = 'Proposal'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            assert_eq!(observations, (1, 0));
            Ok::<(), CrmError>(())
        })();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&backup_dir, fs::Permissions::from_mode(0o700)).unwrap();
        }
        result.unwrap();
        assert_eq!(fs::read(backup_db).unwrap(), database_bytes);
        assert_eq!(fs::read(backup_metadata).unwrap(), metadata_bytes);
        assert_eq!(fs::read_dir(&backup_dir).unwrap().count(), 2);
    }

    #[test]
    fn backup_restore_rollback_preserves_committed_wal_changes() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let database_name = storage::Database::database_filename();
        let source_dir = fixture.path.join("wal-source");
        let source = CrmCore::open(&source_dir).unwrap();
        let target_dir = fixture.path.join("target");
        fs::create_dir(&target_dir).unwrap();
        let target = target_dir.join(database_name);
        let staged = fixture.path.join("staged.db");
        source.db.write_snapshot(&staged).unwrap();
        source
            .db
            .conn
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .unwrap();
        source
            .db
            .conn
            .execute(
                "INSERT INTO settings (key, value, updated_at) VALUES ('wal-only', 'preserve', '')",
                [],
            )
            .unwrap();
        let source_database = source_dir.join(database_name);
        fs::copy(&source_database, &target).unwrap();
        fs::copy(
            source_database.with_extension("db-wal"),
            target.with_extension("db-wal"),
        )
        .unwrap();

        let mut workspace = RestoreWorkspace::new(&target_dir).unwrap();
        let failed = install_restored_database(&mut workspace, &target, &staged, None, || {
            assert!(!target.with_extension("db-wal").exists());
            // Simulate an interrupted reopen leaving a new sidecar behind.
            fs::write(target.with_extension("db-wal"), b"new sidecar")?;
            Err(CrmError::Database("simulated reopen failure".into()))
        });
        assert!(
            matches!(failed, Err(CrmError::Database(message)) if message == "simulated reopen failure")
        );
        assert!(!target.with_extension("db-wal").exists());
        assert!(!workspace.preserve);
        let reopened = CrmCore::open(&target_dir).unwrap();
        let value: String = reopened
            .db
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'wal-only'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(value, "preserve");
    }

    #[test]
    fn backup_restore_leaves_active_core_open_when_staged_migration_fails() {
        let fixture = RestoreWorkspace::new(&std::env::temp_dir()).unwrap();
        let target = fixture.path.join("live");
        let mut core = Some(CrmCore::open(&target).unwrap());
        let backup_dir = fixture.path.join("backup");
        let backup = core
            .as_ref()
            .unwrap()
            .create_local_backup(&backup_dir)
            .unwrap();
        let backup_db = Connection::open(&backup.database_path).unwrap();
        backup_db
            .execute_batch(
                "ALTER TABLE settings RENAME TO invalid_settings;
                 CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                 PRAGMA user_version = 14;",
            )
            .unwrap();
        drop(backup_db);
        let mut metadata = backup.metadata;
        metadata.schema_version = 14;
        write_metadata(Path::new(&backup.metadata_path), &metadata).unwrap();

        let result = CrmCore::restore_local_backup_with_core(&mut core, &target, &backup_dir, true);
        assert!(result.is_err());
        assert_eq!(
            core.unwrap().db.schema_version().unwrap(),
            storage::Database::current_schema_version()
        );
    }
}
