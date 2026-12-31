use std::fs::{File, OpenOptions};
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};

use rusqlite::backup::{Backup, StepResult};
use rusqlite::config::DbConfig;
use rusqlite::{ffi, params, Connection, ErrorCode, OpenFlags};

use super::db::SIDECAR_EXTENSIONS;
use crate::utils::errors::{CrmError, CrmResult};

const SQLITE_HEADER: &[u8; 16] = b"SQLite format 3\0";
const EXISTING_FLAGS: OpenFlags = OpenFlags::SQLITE_OPEN_READ_WRITE
    .union(OpenFlags::SQLITE_OPEN_NO_MUTEX)
    .union(OpenFlags::SQLITE_OPEN_NOFOLLOW);

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum DatabaseFormat {
    Plain,
    Encrypted,
}

pub(crate) fn database_format(path: &Path) -> CrmResult<Option<DatabaseFormat>> {
    match std::fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => {}
        Ok(_) => {
            return Err(CrmError::Io(format!(
                "Database '{}' must be a regular file",
                path.display()
            )))
        }
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    }

    read_database_format(&mut File::open(path)?, path).map(Some)
}

pub(crate) fn read_database_format(source: &mut File, path: &Path) -> CrmResult<DatabaseFormat> {
    let mut header = [0; SQLITE_HEADER.len()];
    source.read_exact(&mut header).map_err(|error| {
        CrmError::Database(format!(
            "Could not read the database header at '{}': {error}",
            path.display()
        ))
    })?;
    Ok(if &header == SQLITE_HEADER {
        DatabaseFormat::Plain
    } else {
        DatabaseFormat::Encrypted
    })
}

pub(crate) fn validate_new_key(key: &str) -> CrmResult<()> {
    if key.trim().is_empty() || key.chars().count() < 12 {
        return Err(CrmError::InvalidInput(
            "Use a passphrase of at least 12 characters".into(),
        ));
    }
    // SQLCipher interprets these forms as raw key material, bypassing its KDF.
    // Passphrase creation only accepts inputs that SQLCipher will derive as passphrases.
    let bytes = key.as_bytes();
    if [67, 99].contains(&bytes.len())
        && (bytes.starts_with(b"x'") || bytes.starts_with(b"X'"))
        && bytes[2..bytes.len() - 1].iter().all(u8::is_ascii_hexdigit)
    {
        return Err(CrmError::InvalidInput(
            "Use a passphrase instead of raw key material".into(),
        ));
    }
    Ok(())
}

pub(crate) fn open_existing(path: &Path, key: Option<&str>) -> CrmResult<Connection> {
    open_database(path, key, false)
}

pub(crate) fn open_staged(path: &Path, key: Option<&str>) -> CrmResult<Connection> {
    open_database(path, key, true)
}

fn open_database(path: &Path, key: Option<&str>, restrict_schema: bool) -> CrmResult<Connection> {
    match (database_format(path)?, key) {
        (None, _) => {
            return Err(CrmError::Io(format!(
                "Database '{}' is missing",
                path.display()
            )))
        }
        (Some(DatabaseFormat::Encrypted), None) => {
            return Err(CrmError::EncryptionKeyRequired(
                "This database requires its encryption passphrase".into(),
            ));
        }
        (Some(DatabaseFormat::Plain), Some(_)) => {
            return Err(CrmError::InvalidInput(
                "This database does not use a passphrase".into(),
            ));
        }
        _ => {}
    }
    let conn = Connection::open_with_flags(resolve_parent(path)?, EXISTING_FLAGS)?;
    if restrict_schema {
        restrict_staging_schema(&conn)?;
    }
    if let Some(key) = key {
        apply_key(&conn, key)?;
        // Force authentication before setting persistent options or performing any migration.
        conn.query_row("SELECT count(*) FROM sqlite_schema", [], |_| Ok(()))
            .map_err(|error| match error.sqlite_error_code() {
                Some(ErrorCode::NotADatabase | ErrorCode::DatabaseCorrupt) => {
                    CrmError::EncryptionKeyRejected(
                        "The passphrase could not unlock this database".into(),
                    )
                }
                _ => error.into(),
            })?;
    }
    conn.pragma_update(None, "temp_store", "MEMORY")?;
    Ok(conn)
}

fn restrict_staging_schema(conn: &Connection) -> CrmResult<()> {
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    Ok(())
}

pub(crate) fn create_plain(path: &Path) -> CrmResult<Connection> {
    let path = resolve_parent(path)?;
    new_file(&path)?;
    Connection::open_with_flags(&path, EXISTING_FLAGS).map_err(|error| {
        let _ = std::fs::remove_file(path);
        error.into()
    })
}

// SQLite's NOFOLLOW also rejects symlinks in ancestors. Resolve the parent so
// platform aliases such as macOS /var work while the database itself stays guarded.
fn resolve_parent(path: &Path) -> CrmResult<PathBuf> {
    let filename = path
        .file_name()
        .ok_or_else(|| CrmError::Io("Database path needs a filename".into()))?;
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    Ok(parent.canonicalize()?.join(filename))
}

fn apply_key(conn: &Connection, key: &str) -> CrmResult<()> {
    if key.is_empty() {
        return Err(CrmError::EncryptionKeyRequired(
            "Enter the encryption passphrase".into(),
        ));
    }
    let len = i32::try_from(key.len())
        .map_err(|_| CrmError::InvalidInput("Encryption passphrase is too long".into()))?;
    // SAFETY: the live SQLite handle and input bytes are valid for this call.
    // SQLCipher copies the key. It never appears in SQL text or as a filename.
    let result = unsafe { ffi::sqlite3_key(conn.handle(), key.as_ptr().cast(), len) };
    if result != ffi::SQLITE_OK {
        return Err(CrmError::Database(
            "Could not initialize database encryption".into(),
        ));
    }
    Ok(())
}

/// Writes a consistent standalone image while preserving the requested at-rest mode.
pub(crate) fn write_snapshot(
    source: &Connection,
    source_path: &Path,
    source_key: Option<&str>,
    destination: &Path,
    destination_key: Option<&str>,
) -> CrmResult<()> {
    let destination = resolve_parent(destination)?;
    write_snapshot_file(&destination, destination_key.is_some(), || {
        match (source_key, destination_key) {
            (None, None) => source
                .execute(
                    "VACUUM main INTO ?1",
                    [destination.to_string_lossy().as_ref()],
                )
                .map(|_| ())
                .map_err(Into::into),
            (Some(_), Some(key)) => copy_encrypted(source, &destination, key),
            _ => {
                // Use a dedicated connection for the ATTACH containing a bound key.
                // It has no SQLite tracing callback or application hooks.
                export_between_formats(source_path, source_key, &destination, destination_key)
            }
        }
    })
}

/// Copy a standalone plaintext backup directly into encrypted staging, leaving
/// the selected backup untouched and keeping its contents off plaintext staging files.
pub(crate) fn stage_plain_backup(source: &Path, destination: &Path, key: &str) -> CrmResult<()> {
    let source = resolve_parent(source)?;
    let destination = resolve_parent(destination)?;
    let mut uri = url::Url::from_file_path(source).map_err(|_| {
        CrmError::InvalidInput("Could not address the selected backup database".into())
    })?;
    uri.set_query(Some("mode=ro"));

    write_snapshot_file(&destination, true, || {
        let mut target =
            Connection::open_with_flags(&destination, EXISTING_FLAGS | OpenFlags::SQLITE_OPEN_URI)?;
        restrict_staging_schema(&target)?;
        apply_key(&target, key)?;
        target.pragma_update(None, "temp_store", "MEMORY")?;
        target.execute("ATTACH DATABASE ?1 AS snapshot KEY ''", [uri.as_str()])?;
        copy_attached(
            &mut target,
            "snapshot",
            "main",
            "SELECT sqlcipher_export('main', 'snapshot')",
        )?;
        drop(target);
        rebuild_external_fts(&destination, Some(key))
    })
}

fn write_snapshot_file(
    destination: &Path,
    encrypted: bool,
    write: impl FnOnce() -> CrmResult<()>,
) -> CrmResult<()> {
    for extension in SIDECAR_EXTENSIONS {
        match std::fs::symlink_metadata(destination.with_extension(extension)) {
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
            Ok(_) => {
                return Err(CrmError::InvalidInput(
                    "Snapshot destination has SQLite sidecars".into(),
                ))
            }
        }
    }
    new_file(destination).map_err(|error| {
        if error.kind() == ErrorKind::AlreadyExists {
            CrmError::InvalidInput(format!(
                "Backup database '{}' already exists",
                destination.display()
            ))
        } else {
            error.into()
        }
    })?;

    let result = write().and_then(|()| {
        let expected = if encrypted {
            DatabaseFormat::Encrypted
        } else {
            DatabaseFormat::Plain
        };
        if database_format(destination)? != Some(expected) {
            return Err(CrmError::Database(
                "Snapshot protection did not match the requested mode".into(),
            ));
        }
        OpenOptions::new()
            .write(true)
            .open(destination)?
            .sync_all()?;
        Ok(())
    });
    if result.is_err() {
        let _ = std::fs::remove_file(destination);
    }
    result
}

fn new_file(path: &Path) -> std::io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path).map(drop)
}

fn copy_encrypted(source: &Connection, path: &Path, key: &str) -> CrmResult<()> {
    let mut destination = Connection::open_with_flags(path, EXISTING_FLAGS)?;
    apply_key(&destination, key)?;
    // The online backup API preserves page contents, including hidden rowids.
    // A single step yields a consistent snapshot of committed WAL contents.
    let backup = Backup::new(source, &mut destination)?;
    if backup.step(-1)? != StepResult::Done {
        return Err(CrmError::Database(
            "Could not obtain a consistent database snapshot".into(),
        ));
    }
    Ok(())
}

fn export_between_formats(
    source: &Path,
    source_key: Option<&str>,
    destination: &Path,
    destination_key: Option<&str>,
) -> CrmResult<()> {
    let mut source = open_staged(source, source_key)?;
    let path = destination.to_str().ok_or_else(|| {
        CrmError::InvalidInput("Database snapshot path must be valid UTF-8".into())
    })?;
    // An explicit empty key opens a plaintext destination. Omitting KEY would
    // inherit the main database's key. Both inputs are bound as data.
    source
        .execute(
            "ATTACH DATABASE ?1 AS snapshot KEY ?2",
            params![path, destination_key.unwrap_or("").as_bytes()],
        )
        .map_err(|_| CrmError::Database("Could not attach the database snapshot".into()))?;

    copy_attached(
        &mut source,
        "main",
        "snapshot",
        "SELECT sqlcipher_export('snapshot', 'main')",
    )?;
    drop(source);
    rebuild_external_fts(destination, destination_key)
}

fn copy_attached(connection: &mut Connection, from: &str, to: &str, export: &str) -> CrmResult<()> {
    let transaction = connection.transaction()?;
    let schema_version: u32 =
        transaction.pragma_query_value(Some(from), "user_version", |row| row.get(0))?;
    let application_id: i32 =
        transaction.pragma_query_value(Some(from), "application_id", |row| row.get(0))?;
    transaction.query_row(export, [], |_| Ok(()))?;
    transaction.pragma_update(Some(to), "user_version", schema_version)?;
    transaction.pragma_update(Some(to), "application_id", application_id)?;
    transaction.commit()?;
    Ok(())
}

fn rebuild_external_fts(path: &Path, key: Option<&str>) -> CrmResult<()> {
    // sqlcipher_export can renumber implicit rowids. Rebuild the external-content
    // indexes against the copied rows before the image can be published.
    let mut destination = open_staged(path, key)?;
    let transaction = destination.transaction()?;
    for (table, sql) in [
        (
            "contacts_fts",
            "INSERT INTO contacts_fts(contacts_fts) VALUES('rebuild')",
        ),
        (
            "organizations_fts",
            "INSERT INTO organizations_fts(organizations_fts) VALUES('rebuild')",
        ),
        (
            "deals_fts",
            "INSERT INTO deals_fts(deals_fts) VALUES('rebuild')",
        ),
        (
            "activities_fts",
            "INSERT INTO activities_fts(activities_fts) VALUES('rebuild')",
        ),
        (
            "notes_fts",
            "INSERT INTO notes_fts(notes_fts) VALUES('rebuild')",
        ),
        (
            "tags_fts",
            "INSERT INTO tags_fts(tags_fts) VALUES('rebuild')",
        ),
    ] {
        let present: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name = ?1 AND type = 'table')",
            [table],
            |row| row.get(0),
        )?;
        if present {
            transaction.execute(sql, [])?;
        }
    }
    transaction.commit()?;
    Ok(())
}
