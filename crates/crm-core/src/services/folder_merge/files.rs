use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

use crate::utils::errors::{CrmError, CrmResult};

use super::model::{invalid, invalid_package, limit, valid_package_id, MAX_BYTES};
use super::FolderMergeFile;

const PREFIX: &str = "900crm-merge-";
const SUFFIX: &str = ".json";
const MAX_DIRECTORY_ENTRIES: usize = 20_000;

pub(super) fn file_name(package_id: &str) -> String {
    format!("{PREFIX}{package_id}{SUFFIX}")
}

pub(super) fn package_id(name: &str) -> CrmResult<&str> {
    name.strip_prefix(PREFIX)
        .and_then(|name| name.strip_suffix(SUFFIX))
        .filter(|id| valid_package_id(id))
        .ok_or_else(|| invalid_package("Choose a 900CRM folder transfer package"))
}

fn validate_folder(folder: &Path) -> CrmResult<()> {
    if !folder.is_absolute() || !plain_dir(&fs::symlink_metadata(folder)?) {
        return Err(invalid("Choose an existing transfer folder"));
    }
    Ok(())
}

pub(super) fn list(folder: &Path) -> CrmResult<Vec<FolderMergeFile>> {
    validate_folder(folder)?;
    let mut files = Vec::new();
    for (index, entry) in fs::read_dir(folder)?.enumerate() {
        if index >= MAX_DIRECTORY_ENTRIES {
            return Err(limit(
                "Choose a smaller folder or a folder dedicated to 900CRM transfers",
            ));
        }
        let entry = entry?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if package_id(&name).is_ok() {
            let metadata = match fs::symlink_metadata(entry.path()) {
                Ok(metadata) => metadata,
                Err(error) if error.kind() == ErrorKind::NotFound => continue,
                Err(error) => return Err(error.into()),
            };
            if plain_file(&metadata) {
                files.push(FolderMergeFile {
                    file_name: name,
                    modified_at: metadata
                        .modified()
                        .ok()
                        .map(|time| chrono::DateTime::<chrono::Utc>::from(time).to_rfc3339()),
                });
            }
        }
    }
    files.sort_unstable_by(|a, b| {
        b.modified_at
            .cmp(&a.modified_at)
            .then_with(|| a.file_name.cmp(&b.file_name))
    });
    Ok(files)
}

pub(super) fn read(folder: &Path, name: &str) -> CrmResult<Vec<u8>> {
    let path = approved_file(folder, name)?;
    let before = fs::symlink_metadata(&path)?;
    if !plain_file(&before) {
        return Err(invalid_package("Choose a regular transfer package"));
    }
    if before.len() > MAX_BYTES as u64 {
        return Err(limit("Use a transfer package of at most 32 MiB"));
    }
    let file = File::open(&path)?;
    let opened = file.metadata()?;
    let after = fs::symlink_metadata(&path)?;
    if !plain_file(&opened)
        || !plain_file(&after)
        || !same_file(&before, &opened)
        || !same_file(&opened, &after)
    {
        return Err(invalid("The selected transfer file changed while opening"));
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > MAX_BYTES {
        return Err(limit("Use a transfer package of at most 32 MiB"));
    }
    Ok(bytes)
}

pub(super) fn write(folder: &Path, name: &str, data: &[u8]) -> CrmResult<()> {
    let path = approved_file(folder, name)?;
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    // Exclusive create works on removable filesystems that lack hard links.
    // A copy interrupted before completion cannot be used as a valid package.
    let mut file = options.open(&path)?;
    file.write_all(data)
        .and_then(|()| file.sync_all())
        .map_err(|error| CrmError::Io(format!("Transfer could not finish writing {name}: {error}")))
}

fn approved_file(folder: &Path, name: &str) -> CrmResult<PathBuf> {
    package_id(name)?;
    validate_folder(folder)?;
    Ok(folder.join(name))
}

fn plain_file(metadata: &Metadata) -> bool {
    metadata.is_file() && !is_reparse(metadata)
}

fn plain_dir(metadata: &Metadata) -> bool {
    metadata.is_dir() && !is_reparse(metadata)
}

fn is_reparse(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    metadata.file_type().is_symlink()
}

fn same_file(a: &Metadata, b: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        a.dev() == b.dev() && a.ino() == b.ino()
    }
    #[cfg(not(unix))]
    {
        a.created().ok() == b.created().ok()
    }
}
