//! Pocket files contain the bundled page or a freshly reviewed workspace snapshot.
use super::path_guard::{validate_selected_path, FileGrants, FileOperation};
use crate::AppState;
use crm_core::services::pocket::PocketSnapshot;
use crm_core::CrmCore;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::ffi::OsStr;
use std::fs::{File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
#[cfg(unix)]
use std::path::Component;
use std::path::{Path, PathBuf};
use std::time::SystemTime;
use tauri::State;

const PAGE: &[u8] = include_bytes!("../../../../companion/index.html");
const MAX_PACKET_BYTES: u64 = 256 * 1024;

#[tauri::command(rename_all = "snake_case")]
pub async fn save_pocket_page(state: State<'_, AppState>, grant_id: String) -> Result<(), String> {
    let (path, selection) = {
        let _session = state.open_session()?;
        state
            .file_grants
            .take_pocket(&grant_id, FileOperation::PocketPage)?
    };
    tauri::async_runtime::spawn_blocking(move || {
        selection.save(&path, FileOperation::PocketPage, PAGE)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command(rename_all = "snake_case")]
pub async fn save_pocket_snapshot(
    state: State<'_, AppState>,
    grant_id: String,
    contact_ids: Vec<String>,
    expected: Value,
) -> Result<(), String> {
    let (path, selection, snapshot) = {
        let session = state.open_session()?;
        let core = session
            .core
            .as_ref()
            .ok_or_else(|| "The local workspace is unavailable".to_string())?;
        prepare_snapshot_save(core, &state.file_grants, &grant_id, &contact_ids, &expected)?
    };
    tauri::async_runtime::spawn_blocking(move || save_snapshot_file(&path, selection, &snapshot))
        .await
        .map_err(|error| error.to_string())?
}

fn prepare_snapshot_save(
    core: &CrmCore,
    grants: &FileGrants,
    grant_id: &str,
    contact_ids: &[String],
    expected: &Value,
) -> Result<(PathBuf, PocketSelection, PocketSnapshot), String> {
    let (path, selection) = grants.take_pocket(grant_id, FileOperation::PocketData)?;
    let snapshot = core
        .get_pocket_snapshot(contact_ids)
        .map_err(|error| error.to_string())?;
    let current = serde_json::to_value(&snapshot).map_err(|error| error.to_string())?;
    if &current != expected {
        return Err("The Pocket snapshot changed. Review it again before saving".into());
    }
    Ok((path, selection, snapshot))
}

fn save_snapshot_file(
    path: &Path,
    selection: PocketSelection,
    snapshot: &PocketSnapshot,
) -> Result<(), String> {
    let bytes = serde_json::to_vec(snapshot).map_err(|error| error.to_string())?;
    selection.save(path, FileOperation::PocketData, &bytes)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn read_pocket_logs(
    state: State<'_, AppState>,
    grant_id: String,
) -> Result<String, String> {
    let (generation, workspace, path, selection) = {
        let session = state.open_session()?;
        let workspace = session
            .core
            .as_ref()
            .map(|core| core.device_id().to_owned());
        let (path, selection) = state
            .file_grants
            .take_pocket(&grant_id, FileOperation::PocketReturn)?;
        (session.generation(), workspace, path, selection)
    };
    let content = tauri::async_runtime::spawn_blocking(move || selection.read(&path))
        .await
        .map_err(|error| error.to_string())??;
    let session = state.open_session()?;
    if session.generation() != generation
        || session.core.as_ref().map(|core| core.device_id()) != workspace.as_deref()
    {
        return Err("Choose the Pocket file again after switching workspaces".into());
    }
    Ok(content)
}

pub(super) struct PocketSelection {
    directory: FileIdentity,
    file: Option<ReturnFile>,
}

impl PocketSelection {
    pub(super) fn capture(path: &Path, operation: FileOperation) -> Result<Self, String> {
        let directory = open_directory(path)?;
        let directory_identity = file_identity(directory.handle()).map_err(file_error)?;
        let file = if operation == FileOperation::PocketReturn {
            let mut file = directory.open_file(path)?;
            let revision = FileRevision::read(&file)?;
            let bytes = read_bounded(&mut file, revision.len)?;
            if FileRevision::read(&file)? != revision {
                return Err(changed_file());
            }
            Some(ReturnFile {
                revision,
                digest: Sha256::digest(bytes).into(),
            })
        } else {
            match std::fs::symlink_metadata(path) {
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Ok(_) => return Err(new_file_name(path)),
                Err(error) => return Err(file_error(error)),
            }
            None
        };
        Ok(Self {
            directory: directory_identity,
            file,
        })
    }

    fn directory<'a>(&self, path: &'a Path) -> Result<PocketDirectory<'a>, String> {
        let directory = open_directory(path)?;
        if file_identity(directory.handle()).map_err(file_error)? != self.directory {
            return Err("The Pocket folder changed. Choose the file again".into());
        }
        Ok(directory)
    }

    fn save(self, path: &Path, operation: FileOperation, bytes: &[u8]) -> Result<(), String> {
        validate_selected_path(path, operation)?;
        let directory = self.directory(path)?;
        #[cfg(unix)]
        let stage = directory.private_staging()?;
        #[cfg(unix)]
        let stage_path = stage.folder.path();
        #[cfg(windows)]
        let stage_path = directory.path;
        let mut staging = tempfile::Builder::new()
            .prefix(".900crm-pocket-")
            .tempfile_in(stage_path)
            .map_err(file_error)?;
        #[cfg(unix)]
        stage.check_file(&staging)?;
        staging.write_all(bytes).map_err(file_error)?;
        self.directory(path)?;
        #[cfg(unix)]
        {
            stage.publish(staging, directory.handle(), path)
        }
        #[cfg(windows)]
        {
            directory.publish(staging, path)
        }
    }

    fn read(self, path: &Path) -> Result<String, String> {
        validate_selected_path(path, FileOperation::PocketReturn)?;
        let directory = self.directory(path)?;
        let mut file = directory.open_file(path)?;
        let picked = self.file.as_ref().ok_or_else(changed_file)?;
        if FileRevision::read(&file)? != picked.revision {
            return Err(changed_file());
        }
        let bytes = read_bounded(&mut file, picked.revision.len)?;
        let current = self.directory(path)?.open_file(path)?;
        if FileRevision::read(&file)? != picked.revision
            || FileRevision::read(&current)? != picked.revision
            || Sha256::digest(&bytes)[..] != picked.digest
        {
            return Err(changed_file());
        }
        String::from_utf8(bytes).map_err(|_| "Invalid Pocket file".into())
    }
}

fn read_bounded(file: &mut File, file_length: u64) -> Result<Vec<u8>, String> {
    if file_length > MAX_PACKET_BYTES {
        return Err("Pocket file too large".into());
    }
    let mut content = Vec::with_capacity(file_length as usize);
    file.take(MAX_PACKET_BYTES + 1)
        .read_to_end(&mut content)
        .map_err(file_error)?;
    if content.len() as u64 > MAX_PACKET_BYTES {
        return Err("Pocket file too large".into());
    }
    Ok(content)
}

struct ReturnFile {
    revision: FileRevision,
    digest: [u8; 32],
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct FileIdentity(u64, u64);

#[derive(PartialEq, Eq)]
struct FileRevision {
    identity: FileIdentity,
    len: u64,
    modified: SystemTime,
    #[cfg(unix)]
    changed: (i64, i64),
}

impl FileRevision {
    fn read(file: &File) -> Result<Self, String> {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        let metadata = file.metadata().map_err(file_error)?;
        Ok(Self {
            identity: file_identity(file).map_err(file_error)?,
            len: metadata.len(),
            modified: metadata.modified().map_err(file_error)?,
            #[cfg(unix)]
            changed: (metadata.ctime(), metadata.ctime_nsec()),
        })
    }
}

struct PocketDirectory<'a> {
    path: &'a Path,
    #[cfg(unix)]
    handle: File,
    #[cfg(windows)]
    handles: Vec<File>,
}

impl PocketDirectory<'_> {
    fn handle(&self) -> &File {
        #[cfg(unix)]
        {
            &self.handle
        }
        #[cfg(windows)]
        {
            self.handles.last().expect("opened an absolute directory")
        }
    }

    fn open_file(&self, path: &Path) -> Result<File, String> {
        #[cfg(unix)]
        let file = open_child(self.handle(), file_name(path)?, false).map_err(file_error)?;
        #[cfg(windows)]
        let file =
            open_windows_path(&self.path.join(file_name(path)?), false).map_err(file_error)?;
        let metadata = file.metadata().map_err(file_error)?;
        if !metadata.is_file() || !plain_entry(&metadata) {
            return Err("Choose a regular Pocket file".into());
        }
        Ok(file)
    }

    #[cfg(unix)]
    fn private_staging(&self) -> Result<PocketStaging, String> {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let folder = tempfile::Builder::new()
            .prefix(".900crm-pocket-")
            .permissions(std::fs::Permissions::from_mode(0o700))
            .tempdir_in(self.path)
            .map_err(file_error)?;
        let handle =
            open_child(self.handle(), file_name(folder.path())?, true).map_err(file_error)?;
        let metadata = handle.metadata().map_err(file_error)?;
        // SAFETY: geteuid has no arguments or preconditions.
        if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & 0o022 != 0 {
            return Err("Choose a Pocket folder that supports secure export staging".into());
        }
        Ok(PocketStaging { folder, handle })
    }

    #[cfg(windows)]
    fn publish(&self, staging: tempfile::NamedTempFile, path: &Path) -> Result<(), String> {
        staging
            .persist_noclobber(path)
            .map_err(|error| publish_error(path, error.error))?;
        Ok(())
    }
}

#[cfg(unix)]
struct PocketStaging {
    folder: tempfile::TempDir,
    handle: File,
}

#[cfg(unix)]
impl PocketStaging {
    fn check_file(&self, staging: &tempfile::NamedTempFile) -> Result<(), String> {
        let current =
            open_child(&self.handle, file_name(staging.path())?, false).map_err(file_error)?;
        if file_identity(staging.as_file()).map_err(file_error)?
            != file_identity(&current).map_err(file_error)?
        {
            return Err("The Pocket staging file changed".into());
        }
        Ok(())
    }

    fn publish(
        &self,
        staging: tempfile::NamedTempFile,
        target: &File,
        path: &Path,
    ) -> Result<(), String> {
        use std::os::fd::AsRawFd;
        self.check_file(&staging)?;
        let source = name_bytes(file_name(staging.path())?).map_err(file_error)?;
        let destination = name_bytes(file_name(path)?).map_err(file_error)?;
        publish_unix(
            self.handle.as_raw_fd(),
            &source,
            target.as_raw_fd(),
            &destination,
        )
        .map_err(|error| publish_error(path, error))
    }
}

#[cfg(unix)]
fn publish_unix(
    source_directory: std::os::fd::RawFd,
    source: &std::ffi::CStr,
    target_directory: std::os::fd::RawFd,
    destination: &std::ffi::CStr,
) -> io::Result<()> {
    // Both names are single components relative to held directories. Prefer
    // no-clobber rename, since removable filesystems may not support hard links.
    #[cfg(target_os = "macos")]
    // SAFETY: both descriptors are open directories and CStr supplies terminated names.
    let status = unsafe {
        libc::renameatx_np(
            source_directory,
            source.as_ptr(),
            target_directory,
            destination.as_ptr(),
            libc::RENAME_EXCL,
        )
    };
    #[cfg(target_os = "linux")]
    // SAFETY: both descriptors are open directories and CStr supplies terminated names.
    let status = unsafe {
        libc::renameat2(
            source_directory,
            source.as_ptr(),
            target_directory,
            destination.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        if status == 0 {
            return Ok(());
        }
        let error = io::Error::last_os_error();
        if !matches!(
            error.raw_os_error(),
            Some(libc::ENOSYS | libc::ENOTSUP | libc::EINVAL)
        ) {
            return Err(error);
        }
    }
    // SAFETY: same directories and names as above. linkat never replaces a destination.
    let status = unsafe {
        libc::linkat(
            source_directory,
            source.as_ptr(),
            target_directory,
            destination.as_ptr(),
            0,
        )
    };
    if status != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn file_name(path: &Path) -> Result<&OsStr, String> {
    path.file_name()
        .ok_or_else(|| "Choose a Pocket file name".into())
}

fn open_directory(path: &Path) -> Result<PocketDirectory<'_>, String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Choose a Pocket folder".to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        if !parent.is_absolute() {
            return Err("Choose an absolute Pocket file path".into());
        }
        let mut handle = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
            .open("/")
            .map_err(file_error)?;
        for component in parent.components() {
            match component {
                Component::RootDir => {}
                Component::Normal(name) => {
                    handle = open_child(&handle, name, true).map_err(file_error)?;
                }
                _ => return Err("Choose an absolute Pocket file path".into()),
            }
        }
        Ok(PocketDirectory {
            path: parent,
            handle,
        })
    }
    #[cfg(windows)]
    {
        use std::path::PathBuf;
        let mut prefix = PathBuf::new();
        let mut handles = Vec::new();
        for component in parent.components() {
            prefix.push(component.as_os_str());
            if prefix.is_absolute() {
                let directory = open_windows_path(&prefix, true).map_err(file_error)?;
                let metadata = directory.metadata().map_err(file_error)?;
                if !metadata.is_dir() || !plain_entry(&metadata) {
                    return Err("Choose a Pocket folder without symbolic links".into());
                }
                handles.push(directory);
            }
        }
        if handles.is_empty() {
            return Err("Choose an absolute Pocket file path".into());
        }
        Ok(PocketDirectory {
            path: parent,
            handles,
        })
    }
}

#[cfg(unix)]
fn name_bytes(name: &OsStr) -> io::Result<std::ffi::CString> {
    use std::os::unix::ffi::OsStrExt;
    std::ffi::CString::new(name.as_bytes()).map_err(|_| io::ErrorKind::InvalidInput.into())
}

#[cfg(unix)]
fn open_child(parent: &File, name: &OsStr, directory: bool) -> io::Result<File> {
    use std::os::fd::{AsRawFd, FromRawFd};
    let name = name_bytes(name)?;
    let mut flags =
        libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_NOCTTY;
    if directory {
        flags |= libc::O_DIRECTORY;
    }
    // SAFETY: parent is an open directory, and name is a NUL-terminated single component.
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: openat returned a new descriptor and transfers ownership to File.
    Ok(unsafe { File::from_raw_fd(fd) })
}

#[cfg(windows)]
fn open_windows_path(path: &Path, directory: bool) -> io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileType, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
        FILE_SHARE_WRITE, FILE_TYPE_DISK,
    };
    let flags = FILE_FLAG_OPEN_REPARSE_POINT
        | if directory {
            FILE_FLAG_BACKUP_SEMANTICS
        } else {
            0
        };
    // Holding each ancestor without delete sharing keeps the checked path in place.
    let share = FILE_SHARE_READ | if directory { FILE_SHARE_WRITE } else { 0 };
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(flags)
        .share_mode(share)
        .open(path)?;
    // SAFETY: the live file handle is owned by file.
    if unsafe { GetFileType(file.as_raw_handle()) } != FILE_TYPE_DISK {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(file)
}

#[cfg(unix)]
fn plain_entry(metadata: &Metadata) -> bool {
    !metadata.file_type().is_symlink()
}

#[cfg(windows)]
fn plain_entry(metadata: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
    metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
}

#[cfg(unix)]
fn file_identity(file: &File) -> io::Result<FileIdentity> {
    use std::os::unix::fs::MetadataExt;
    let metadata = file.metadata()?;
    Ok(FileIdentity(metadata.dev(), metadata.ino()))
}

#[cfg(windows)]
fn file_identity(file: &File) -> io::Result<FileIdentity> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the handle is live and information is writable for the entire call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut information) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let index =
        (u64::from(information.nFileIndexHigh) << 32) | u64::from(information.nFileIndexLow);
    Ok(FileIdentity(
        u64::from(information.dwVolumeSerialNumber),
        index,
    ))
}

fn changed_file() -> String {
    "The Pocket return file changed. Choose it again".into()
}

fn new_file_name(path: &Path) -> String {
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    {
        "Choose a new file name for the Pocket snapshot".into()
    } else {
        "Choose a new file name for the Pocket page".into()
    }
}

fn file_error(error: io::Error) -> String {
    format!("Unable to access the Pocket file: {error}")
}

fn publish_error(path: &Path, error: io::Error) -> String {
    if error.kind() == io::ErrorKind::AlreadyExists {
        new_file_name(path)
    } else {
        file_error(error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn save_page(grants: &FileGrants, id: &str) -> Result<(), String> {
        let (path, selection) = grants.take_pocket(id, FileOperation::PocketPage)?;
        selection.save(&path, FileOperation::PocketPage, PAGE)
    }

    fn read_logs(grants: &FileGrants, id: &str) -> Result<String, String> {
        let (path, selection) = grants.take_pocket(id, FileOperation::PocketReturn)?;
        selection.read(&path)
    }

    #[test]
    fn only_a_single_use_pocket_grant_can_write_the_static_page() {
        let root = tempfile::tempdir().unwrap();
        let html = root.path().join("900crm-pocket.html");
        let text = root.path().join("900crm-pocket.json");
        let grants = FileGrants::default();
        for operation in [FileOperation::Export, FileOperation::ExportText] {
            assert!(grants.issue(&html, operation).is_err());
        }
        assert!(grants.issue(&text, FileOperation::PocketPage).is_err());
        let grant = grants.issue(&html, FileOperation::PocketPage).unwrap();
        assert!(grants
            .resolve(&grant.grant_id, FileOperation::ExportText, true)
            .is_err());
        save_page(&grants, &grant.grant_id).unwrap();
        assert_eq!(fs::read(&html).unwrap(), PAGE);
        assert!(save_page(&grants, &grant.grant_id).is_err());
    }

    #[test]
    fn return_file_is_bounded_and_only_read_once() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("return.json");
        let grants = FileGrants::default();
        fs::write(&path, "{}").unwrap();
        let generic = grants.issue(&path, FileOperation::Import).unwrap();
        assert!(read_logs(&grants, &generic.grant_id).is_err());
        assert!(grants
            .resolve(&generic.grant_id, FileOperation::Import, true)
            .is_ok());
        let grant = grants.issue(&path, FileOperation::PocketReturn).unwrap();
        assert_eq!(read_logs(&grants, &grant.grant_id).unwrap(), "{}");
        assert!(read_logs(&grants, &grant.grant_id).is_err());
        fs::write(&path, vec![b' '; MAX_PACKET_BYTES as usize + 1]).unwrap();
        assert!(grants.issue(&path, FileOperation::PocketReturn).is_err());
    }

    #[test]
    fn pocket_page_does_not_replace_an_existing_or_late_file() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("pocket.html");
        let grants = FileGrants::default();
        let grant = grants.issue(&path, FileOperation::PocketPage).unwrap();
        fs::write(&path, "An independent HTML page").unwrap();
        assert!(grants.issue(&path, FileOperation::PocketPage).is_err());
        assert!(save_page(&grants, &grant.grant_id).is_err());
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "An independent HTML page"
        );
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[test]
    fn pocket_snapshot_saves_only_the_current_reviewed_projection() {
        let root = tempfile::tempdir().unwrap();
        let mut core = CrmCore::open(&root.path().join("workspace")).unwrap();
        let contact = core
            .create_contact(
                None,
                Some("Ada".into()),
                None,
                None,
                Some("private@example.test".into()),
                None,
                None,
                None,
                None,
                None,
                Some("Private notes".into()),
            )
            .unwrap();
        let ids = [contact.id.clone()];
        let reviewed = serde_json::to_value(core.get_pocket_snapshot(&ids).unwrap()).unwrap();

        core.create_activity(
            "call".into(),
            "Check in".into(),
            Some("Activity notes".into()),
            None,
            Some(contact.id),
            None,
        )
        .unwrap();

        let path = root.path().join("pocket.json");
        let grants = FileGrants::default();
        let grant = grants.issue(&path, FileOperation::PocketData).unwrap();
        let stale = prepare_snapshot_save(&core, &grants, &grant.grant_id, &ids, &reviewed);
        assert!(stale.err().unwrap().contains("Review it again"));
        assert!(!path.exists());

        let expected = serde_json::to_value(core.get_pocket_snapshot(&ids).unwrap()).unwrap();
        let mut tampered = expected.clone();
        tampered["contacts"][0]["email"] = serde_json::json!("unreviewed@example.test");
        let grant = grants.issue(&path, FileOperation::PocketData).unwrap();
        assert!(prepare_snapshot_save(&core, &grants, &grant.grant_id, &ids, &tampered).is_err());
        assert!(!path.exists());

        let grant = grants.issue(&path, FileOperation::PocketData).unwrap();
        let saved =
            prepare_snapshot_save(&core, &grants, &grant.grant_id, &ids, &expected).unwrap();
        save_snapshot_file(&saved.0, saved.1, &saved.2).unwrap();
        let content = fs::read_to_string(&path).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&content).unwrap(), expected);
        assert!(!content.contains("private@example.test"));
        assert!(!content.contains("Private notes"));
        assert!(!content.contains("Activity notes"));
    }

    #[test]
    fn pocket_snapshot_requires_a_json_save_grant_and_does_not_clobber() {
        let root = tempfile::tempdir().unwrap();
        let core = CrmCore::open(&root.path().join("workspace")).unwrap();
        let expected = serde_json::to_value(core.get_pocket_snapshot(&[]).unwrap()).unwrap();
        let path = root.path().join("pocket.json");
        let html = root.path().join("pocket.html");
        let grants = FileGrants::default();
        assert!(grants.issue(&html, FileOperation::PocketData).is_err());
        let export_grant = grants.issue(&path, FileOperation::Export).unwrap();
        assert!(
            prepare_snapshot_save(&core, &grants, &export_grant.grant_id, &[], &expected).is_err()
        );
        let grant = grants.issue(&path, FileOperation::PocketData).unwrap();
        let saved = prepare_snapshot_save(&core, &grants, &grant.grant_id, &[], &expected).unwrap();
        assert!(prepare_snapshot_save(&core, &grants, &grant.grant_id, &[], &expected).is_err());
        fs::write(&path, "An independent JSON file").unwrap();
        assert!(save_snapshot_file(&saved.0, saved.1, &saved.2).is_err());
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "An independent JSON file"
        );
        assert!(grants.issue(&path, FileOperation::PocketData).is_err());
    }

    #[test]
    fn pocket_return_rejects_replaced_and_edited_files() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("return.json");
        let previous = root.path().join("previous.json");
        let grants = FileGrants::default();
        fs::write(&path, "[]").unwrap();
        let grant = grants.issue(&path, FileOperation::PocketReturn).unwrap();
        fs::rename(&path, &previous).unwrap();
        fs::write(&path, "{}").unwrap();
        assert_eq!(
            read_logs(&grants, &grant.grant_id).unwrap_err(),
            changed_file()
        );
        let grant = grants.issue(&path, FileOperation::PocketReturn).unwrap();
        fs::write(&path, "[1]").unwrap();
        assert_eq!(
            read_logs(&grants, &grant.grant_id).unwrap_err(),
            changed_file()
        );
    }

    #[test]
    fn pocket_grants_reject_a_replaced_parent_folder() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("pocket");
        let previous = root.path().join("previous");
        fs::create_dir(&dir).unwrap();
        let logs = dir.join("return.json");
        let page = dir.join("pocket.html");
        fs::write(&logs, "{}").unwrap();
        let grants = FileGrants::default();
        let read = grants.issue(&logs, FileOperation::PocketReturn).unwrap();
        let save = grants.issue(&page, FileOperation::PocketPage).unwrap();
        fs::rename(&dir, &previous).unwrap();
        fs::create_dir(&dir).unwrap();
        fs::write(&logs, "{}").unwrap();
        assert!(read_logs(&grants, &read.grant_id)
            .unwrap_err()
            .contains("folder changed"));
        assert!(save_page(&grants, &save.grant_id)
            .unwrap_err()
            .contains("folder changed"));
        assert!(!page.exists());
        assert!(!previous.join("pocket.html").exists());
    }

    #[cfg(unix)]
    #[test]
    fn pocket_grants_reject_symlink_swaps() {
        use std::os::unix::fs::symlink;
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("picked");
        let other = root.path().join("other");
        fs::create_dir(&dir).unwrap();
        fs::create_dir(&other).unwrap();
        let logs = dir.join("return.json");
        let page = dir.join("pocket.html");
        let replacement = other.join("return.json");
        fs::write(&logs, "{}").unwrap();
        fs::write(&replacement, "[]").unwrap();
        let grants = FileGrants::default();
        let read = grants.issue(&logs, FileOperation::PocketReturn).unwrap();
        let save = grants.issue(&page, FileOperation::PocketPage).unwrap();
        fs::remove_file(&logs).unwrap();
        symlink(&replacement, &logs).unwrap();
        assert!(read_logs(&grants, &read.grant_id).is_err());
        fs::rename(&dir, root.path().join("original")).unwrap();
        symlink(&other, &dir).unwrap();
        assert!(save_page(&grants, &save.grant_id).is_err());
        assert!(!other.join("pocket.html").exists());
        assert_eq!(fs::read_to_string(replacement).unwrap(), "[]");
    }
}
