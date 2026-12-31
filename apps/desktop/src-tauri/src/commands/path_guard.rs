use std::collections::HashMap;
use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crm_core::utils::uuid::new_uuid;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FilePath, MessageDialogButtons};
use tauri_plugin_shell::ShellExt;

use super::pocket_files::PocketSelection;
use crate::state::WorkspaceSession;
use crate::AppState;

const GRANT_LIFETIME: Duration = Duration::from_secs(60 * 60);
const MAX_GRANTS: usize = 64;
const BOOKMARK_EXTENSIONS: &[&str] = &[
    "pdf", "txt", "csv", "json", "docx", "xlsx", "pptx", "odt", "ods", "odp", "png", "jpg", "jpeg",
    "webp", "gif", "bmp", "tif", "tiff",
];

const SECRET_DENYLIST: &[&str] = &[
    ".ssh",
    ".aws",
    ".gnupg",
    ".config",
    ".env",
    "id_rsa",
    "id_dsa",
    "id_ecdsa",
    "id_ed25519",
    "credentials",
    ".netrc",
    ".npmrc",
    ".gitconfig",
    ".docker",
];

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileOperation {
    Import,
    Export,
    ExportText,
    PocketPage,
    PocketData,
    PocketReturn,
    BackupCreate,
    BackupRestore,
    FolderMerge,
}

impl FileOperation {
    fn title(self) -> &'static str {
        match self {
            Self::Import => "900CRM: Choose a file to import",
            Self::Export => "900CRM: Save a CRM export",
            Self::ExportText => "900CRM: Save a report export",
            Self::PocketPage => "900CRM: Save the offline Pocket page",
            Self::PocketData => "900CRM: Save the Pocket snapshot",
            Self::PocketReturn => "900CRM: Choose a Pocket return file",
            Self::BackupCreate => "900CRM: Choose a folder to create a backup",
            Self::BackupRestore => "900CRM: Choose a backup to validate or restore",
            Self::FolderMerge => "900CRM: Choose a folder for a CRM transfer",
        }
    }

    fn is_save(self) -> bool {
        matches!(
            self,
            Self::Export | Self::ExportText | Self::PocketPage | Self::PocketData
        )
    }

    fn expects_folder(self) -> bool {
        matches!(
            self,
            Self::BackupCreate | Self::BackupRestore | Self::FolderMerge
        )
    }

    fn permits_extension(self, extension: &str) -> bool {
        match self {
            Self::PocketPage => extension.eq_ignore_ascii_case("html"),
            Self::PocketData | Self::PocketReturn => extension.eq_ignore_ascii_case("json"),
            _ => {
                extension.eq_ignore_ascii_case("csv")
                    || extension.eq_ignore_ascii_case("json")
                    || (self == Self::ExportText && extension.eq_ignore_ascii_case("txt"))
            }
        }
    }
}

#[derive(Serialize)]
pub struct FileSelection {
    pub grant_id: String,
    pub display_path: String,
}

struct FileGrant {
    path: PathBuf,
    operation: FileOperation,
    issued: Instant,
    pocket: Option<PocketSelection>,
}

impl FileGrant {
    fn prepare(path: &Path, operation: FileOperation) -> Result<Self, String> {
        let path = validate_selected_path(path, operation)?;
        let pocket = match operation {
            FileOperation::PocketPage | FileOperation::PocketData | FileOperation::PocketReturn => {
                Some(PocketSelection::capture(&path, operation)?)
            }
            _ => None,
        };
        Ok(Self {
            path,
            operation,
            issued: Instant::now(),
            pocket,
        })
    }
}

#[derive(Default)]
pub(crate) struct FileGrants(Mutex<HashMap<String, FileGrant>>);

impl FileGrants {
    pub(crate) fn clear(&self) {
        if let Ok(mut grants) = self.0.lock() {
            grants.clear();
        }
    }

    pub(crate) fn revoke(&self, id: &str) {
        if let Ok(mut grants) = self.0.lock() {
            grants.remove(id);
        }
    }

    // Only the native picker and Rust-created pre-import snapshots issue grants.
    pub(crate) fn issue(
        &self,
        path: &Path,
        operation: FileOperation,
    ) -> Result<FileSelection, String> {
        self.issue_prepared(FileGrant::prepare(path, operation)?)
    }

    fn issue_prepared(&self, grant: FileGrant) -> Result<FileSelection, String> {
        let mut grants = self.0.lock().map_err(|error| error.to_string())?;
        grants.retain(|_, grant| grant.issued.elapsed() < GRANT_LIFETIME);
        if grants.len() >= MAX_GRANTS {
            if let Some(oldest) = grants
                .iter()
                .min_by_key(|(_, grant)| grant.issued)
                .map(|(id, _)| id.clone())
            {
                grants.remove(&oldest);
            }
        }
        let grant_id = new_uuid();
        let display_path = grant
            .path
            .to_str()
            .ok_or_else(|| "Choose a path with a supported file name".to_string())?
            .to_owned();
        grants.insert(grant_id.clone(), grant);
        Ok(FileSelection {
            grant_id,
            display_path,
        })
    }

    pub(crate) fn resolve(
        &self,
        id: &str,
        operation: FileOperation,
        consume: bool,
    ) -> Result<PathBuf, String> {
        let mut grants = self.0.lock().map_err(|error| error.to_string())?;
        grants.retain(|_, grant| grant.issued.elapsed() < GRANT_LIFETIME);
        let grant = grants
            .get(id)
            .filter(|grant| grant.operation == operation && grant.pocket.is_none())
            .ok_or_else(|| "Choose a file or folder for this operation again".to_string())?;
        let path = validate_selected_path(&grant.path, operation)?;
        if consume {
            grants.remove(id);
        }
        Ok(path)
    }

    pub(super) fn take_pocket(
        &self,
        id: &str,
        operation: FileOperation,
    ) -> Result<(PathBuf, PocketSelection), String> {
        let mut grants = self.0.lock().map_err(|error| error.to_string())?;
        grants.retain(|_, grant| grant.issued.elapsed() < GRANT_LIFETIME);
        if !grants
            .get(id)
            .is_some_and(|grant| grant.operation == operation && grant.pocket.is_some())
        {
            return Err("Choose a Pocket file again".into());
        }
        let grant = grants
            .remove(id)
            .expect("checked while holding the grant lock");
        let selection = grant.pocket.expect("checked while holding the grant lock");
        Ok((grant.path, selection))
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn pick_local_file(
    state: State<'_, AppState>,
    window: WebviewWindow,
    operation: FileOperation,
    title: Option<String>,
    suggested_name: Option<String>,
) -> Result<Option<FileSelection>, String> {
    let session_generation = state.open_session()?.generation();
    let title = title
        .as_deref()
        .and_then(|title| title.lines().next())
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .map_or_else(
            || operation.title().to_string(),
            |title| {
                format!(
                    "{} — {}",
                    operation.title(),
                    title.chars().take(100).collect::<String>()
                )
            },
        );
    let mut dialog = window.dialog().file().set_parent(&window).set_title(title);
    let suggested_name = suggested_name.as_deref().filter(|name| safe_basename(name));
    let extension = suggested_name
        .and_then(|name| Path::new(name).extension()?.to_str())
        .map(str::to_ascii_lowercase);
    if operation.is_save() {
        if let Some(name) = suggested_name {
            dialog = dialog.set_file_name(name);
        }
    }
    if !operation.expects_folder() {
        dialog = match extension
            .as_deref()
            .filter(|ext| operation.permits_extension(ext))
        {
            Some("csv") => dialog.add_filter("CSV", &["csv"]),
            Some("json") => dialog.add_filter("JSON", &["json"]),
            Some("txt") => dialog.add_filter("Text", &["txt"]),
            _ if operation == FileOperation::PocketPage => dialog.add_filter("HTML", &["html"]),
            _ if matches!(
                operation,
                FileOperation::PocketData | FileOperation::PocketReturn
            ) =>
            {
                dialog.add_filter("JSON", &["json"])
            }
            _ if operation == FileOperation::ExportText => {
                dialog.add_filter("Reports", &["csv", "json", "txt"])
            }
            _ => dialog.add_filter("CRM data files", &["csv", "json"]),
        };
    }

    let selection = tauri::async_runtime::spawn_blocking(move || {
        let selection = match operation {
            FileOperation::Import | FileOperation::PocketReturn => dialog.blocking_pick_file(),
            FileOperation::Export
            | FileOperation::ExportText
            | FileOperation::PocketPage
            | FileOperation::PocketData => dialog.blocking_save_file(),
            FileOperation::BackupCreate
            | FileOperation::BackupRestore
            | FileOperation::FolderMerge => dialog.blocking_pick_folder(),
        };
        selection
            .map(|selection| match selection {
                FilePath::Path(path) => FileGrant::prepare(&path, operation),
                FilePath::Url(_) => Err("Choose a local file or folder".to_string()),
            })
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())??;
    let session = state.open_session()?;
    if session.generation() != session_generation {
        return Err("Choose a file or folder again after unlocking 900CRM".to_string());
    }
    selection
        .map(|grant| state.file_grants.issue_prepared(grant))
        .transpose()
}

#[tauri::command(rename_all = "snake_case")]
pub async fn pick_local_bookmark(
    state: State<'_, AppState>,
    window: WebviewWindow,
) -> Result<Option<String>, String> {
    let generation = state.open_session()?.generation();
    let dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("900CRM: Choose a document bookmark")
        .add_filter("Documents and images", BOOKMARK_EXTENSIONS);
    let selection = tauri::async_runtime::spawn_blocking(move || dialog.blocking_pick_file())
        .await
        .map_err(|error| error.to_string())?;
    let session = state.open_session()?;
    if session.generation() != generation {
        return Err("Choose a file again after unlocking 900CRM".into());
    }
    selection
        .map(|selection| match selection {
            FilePath::Path(path) => bookmark_path(&path),
            FilePath::Url(_) => Err("Choose a local document".into()),
        })
        .transpose()
}

#[tauri::command(rename_all = "snake_case")]
pub async fn open_local_bookmark(
    app: AppHandle,
    state: State<'_, AppState>,
    window: WebviewWindow,
    entity_type: String,
    entity_id: String,
    link_id: String,
) -> Result<(), String> {
    let (generation, path) = {
        let session = state.open_session()?;
        let path = saved_bookmark_path(&app, &session, &entity_type, &entity_id, &link_id)?;
        (session.generation(), path)
    };
    let confirmation = window
        .dialog()
        .message(format!(
            "Open this file in its default application?\n\n{path}"
        ))
        .title("900CRM: Open document bookmark")
        .parent(&window)
        .buttons(MessageDialogButtons::OkCancel);
    let accepted = tauri::async_runtime::spawn_blocking(move || confirmation.blocking_show())
        .await
        .map_err(|error| error.to_string())?;
    if !accepted {
        return Ok(());
    }

    let session = state.open_session()?;
    if session.generation() != generation
        || saved_bookmark_path(&app, &session, &entity_type, &entity_id, &link_id)? != path
    {
        return Err("Open this bookmark again to confirm the current file".into());
    }
    // Rust is the only caller that can dispatch a local path to the OS handler.
    #[allow(deprecated)]
    app.shell()
        .open(path, None)
        .map_err(|error| error.to_string())
}

fn saved_bookmark_path(
    app: &AppHandle,
    session: &WorkspaceSession,
    entity_type: &str,
    entity_id: &str,
    link_id: &str,
) -> Result<String, String> {
    let link = session
        .core
        .as_ref()
        .ok_or_else(|| "Open the workspace before opening bookmarks".to_string())?
        .list_entity_links(entity_type.to_owned(), entity_id.to_owned())
        .map_err(|error| error.to_string())?
        .into_iter()
        .find(|link| link.id == link_id && link.kind == "path")
        .ok_or_else(|| "Local file bookmark not found".to_string())?;
    let path = Path::new(link.target.trim());
    if path.is_absolute() {
        return bookmark_path(path);
    }
    // Preserve older home-relative bookmarks, without interpreting a URL or a
    // Windows drive-relative/root-relative path as a home-relative filename.
    #[cfg(not(windows))]
    reject_network_style_prefix(path)?;
    let Some(Component::Normal(first)) = path.components().next() else {
        return Err("Choose a local document bookmark".into());
    };
    if first.to_string_lossy().contains(':') {
        return Err("Choose a local document bookmark".into());
    }
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    bookmark_path(&home.join(path))
}

fn bookmark_path(path: &Path) -> Result<String, String> {
    if path.to_string_lossy().chars().any(|character| {
        character.is_control()
            || matches!(character, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
    }) {
        return Err("Unsupported bookmark path".into());
    }
    let (path, resolved) = validate_filesystem_path(path, None)?;
    let allowed_extension = |path: &Path| {
        path.extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| {
                BOOKMARK_EXTENSIONS
                    .iter()
                    .any(|allowed| ext.eq_ignore_ascii_case(allowed))
            })
    };
    if !allowed_extension(&path) || !allowed_extension(&resolved) {
        return Err("Choose a supported document or image for this bookmark".into());
    }
    path.into_os_string()
        .into_string()
        .map_err(|_| "Unsupported bookmark path".into())
}

fn safe_basename(name: &str) -> bool {
    if name.contains(['/', '\\', ':']) || name.chars().any(char::is_control) {
        return false;
    }
    let mut components = Path::new(name).components();
    matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none()
}

pub(super) fn validate_selected_path(
    path: &Path,
    operation: FileOperation,
) -> Result<PathBuf, String> {
    validate_filesystem_path(path, Some(operation)).map(|(path, _)| path)
}

fn validate_filesystem_path(
    path: &Path,
    operation: Option<FileOperation>,
) -> Result<(PathBuf, PathBuf), String> {
    if !path.is_absolute() {
        return Err("Choose an absolute local path".to_string());
    }
    reject_nonlocal_root(path)?;
    let path = system_path(path);
    reject_if_secret(&path)?;
    if operation.is_some_and(|operation| {
        !operation.expects_folder()
            && !path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| operation.permits_extension(ext))
    }) {
        return Err("Choose a file with a supported extension".to_string());
    }

    let mut prefix = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir | Component::CurDir => {
                return Err("Path contains a relative component".to_string());
            }
            #[cfg(windows)]
            Component::Normal(part) if part.to_string_lossy().contains(':') => {
                return Err("Alternate data streams are unsupported".to_string());
            }
            _ => {}
        }
        prefix.push(component.as_os_str());
        // A Windows drive prefix is not an absolute filesystem entry until it
        // is followed by its root separator.
        if !prefix.is_absolute() {
            continue;
        }
        let is_leaf = prefix == path;
        let metadata = match fs::symlink_metadata(&prefix) {
            Ok(metadata) => metadata,
            Err(error)
                if error.kind() == ErrorKind::NotFound
                    && is_leaf
                    && operation.is_some_and(FileOperation::is_save) =>
            {
                let resolved_parent =
                    resolve_local_path(prefix.parent().ok_or_else(|| {
                        "Choose a file with a local parent directory".to_string()
                    })?)?;
                let name = path
                    .file_name()
                    .ok_or_else(|| "Choose a file name".to_string())?;
                let resolved = resolved_parent.join(name);
                return Ok((path, resolved));
            }
            Err(error) => {
                return Err(format!("Unable to inspect '{}': {error}", prefix.display()));
            }
        };
        if is_link(&metadata) {
            return Err(format!(
                "Symbolic links are not allowed: {}",
                prefix.display()
            ));
        }
        let valid_type = if !is_leaf || operation.is_some_and(FileOperation::expects_folder) {
            metadata.is_dir()
        } else {
            metadata.is_file()
        };
        if !valid_type {
            return Err(format!("Unexpected file type: {}", prefix.display()));
        }
    }
    let resolved = resolve_local_path(&path)?;
    Ok((path, resolved))
}

fn reject_nonlocal_root(path: &Path) -> Result<(), String> {
    #[cfg(not(windows))]
    reject_network_style_prefix(path)?;
    #[cfg(windows)]
    {
        use std::path::Prefix;
        use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;

        let Some(Component::Prefix(prefix)) = path.components().next() else {
            return Err("Choose a regular local filesystem path".into());
        };
        let drive = match prefix.kind() {
            Prefix::Disk(drive) | Prefix::VerbatimDisk(drive) => drive,
            _ => return Err("Network and device paths are unsupported".into()),
        };
        let root = [u16::from(drive), b':' as u16, b'\\' as u16, 0];
        // GetDriveTypeW takes a NUL-terminated drive root, including its trailing slash.
        const DRIVE_REMOVABLE: u32 = 2;
        const DRIVE_FIXED: u32 = 3;
        const DRIVE_REMOTE: u32 = 4;
        const DRIVE_CDROM: u32 = 5;
        const DRIVE_RAMDISK: u32 = 6;
        match unsafe { GetDriveTypeW(root.as_ptr()) } {
            DRIVE_REMOVABLE | DRIVE_FIXED | DRIVE_CDROM | DRIVE_RAMDISK => {}
            DRIVE_REMOTE => return Err("Network drives are unsupported".into()),
            _ => return Err("Choose a path on a recognized local drive".into()),
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn reject_network_style_prefix(path: &Path) -> Result<(), String> {
    if matches!(
        path.as_os_str().as_encoded_bytes(),
        [b'/' | b'\\', b'/' | b'\\', ..]
    ) {
        return Err("Network paths are unsupported".into());
    }
    Ok(())
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    metadata.file_type().is_symlink()
}

fn system_path(path: &Path) -> PathBuf {
    // macOS presents these fixed system aliases even for normal picker paths.
    // Use their physical roots and still inspect every descendant.
    #[cfg(target_os = "macos")]
    for (alias, physical) in [("/tmp", "/private/tmp"), ("/var", "/private/var")] {
        if let Ok(relative) = path.strip_prefix(alias) {
            return Path::new(physical).join(relative);
        }
    }
    path.to_path_buf()
}

fn reject_if_secret(path: &Path) -> Result<(), String> {
    let lower = path.to_string_lossy().to_lowercase();
    let forbidden = SECRET_DENYLIST
        .iter()
        .any(|fragment| lower.contains(fragment));
    let secret_hidden_file = path.file_name().is_some_and(|name| {
        let lower = name.to_string_lossy().to_lowercase();
        lower.starts_with('.')
            && ["key", "cred", "token", "secret"]
                .iter()
                .any(|word| lower.contains(word))
    });
    if forbidden || secret_hidden_file {
        return Err(format!(
            "Path refers to a sensitive location and is not allowed: {}",
            path.display()
        ));
    }
    Ok(())
}

fn resolve_local_path(path: &Path) -> Result<PathBuf, String> {
    let resolved = fs::canonicalize(path)
        .map_err(|error| format!("Unable to resolve '{}': {error}", path.display()))?;
    reject_nonlocal_root(&resolved)?;
    reject_if_secret(&resolved)?;
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("900crm-grant-test-{}", new_uuid()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn bookmark_regular_file_control() {
        let fixture = Fixture::new();
        let file = fixture.0.join("Quote with spaces.PDF");
        fs::write(&file, "synthetic quote").unwrap();
        assert_eq!(
            bookmark_path(&file).unwrap(),
            system_path(&file).to_str().unwrap(),
        );
    }

    #[test]
    fn bookmark_rejects_directory_and_unsupported_types() {
        let fixture = Fixture::new();
        let directory = fixture.0.join("folder.pdf");
        fs::create_dir(&directory).unwrap();
        assert!(bookmark_path(&directory).unwrap_err().contains("file type"));

        for name in [
            "shortcut.lnk",
            "script.pdf.exe",
            "launcher.desktop",
            "web.url",
        ] {
            let file = fixture.0.join(name);
            fs::write(&file, "synthetic bookmark").unwrap();
            assert!(bookmark_path(&file)
                .unwrap_err()
                .contains("supported document"));
        }
    }

    #[cfg(unix)]
    #[test]
    fn grants_reject_network_style_prefix_and_bookmarks_reject_symlinks() {
        let fixture = Fixture::new();
        let file = fixture.0.join("data.csv");
        fs::write(&file, "name\nSynthetic\n").unwrap();
        let network_form = PathBuf::from(format!("/{}", file.display()));
        assert!(validate_selected_path(&network_form, FileOperation::Import)
            .unwrap_err()
            .contains("Network paths"));

        let alias = fixture.0.join("alias.csv");
        std::os::unix::fs::symlink(&file, &alias).unwrap();
        assert!(bookmark_path(&alias)
            .unwrap_err()
            .contains("Symbolic links"));
    }

    #[cfg(windows)]
    #[test]
    fn grants_reject_unc_and_device_roots_before_filesystem_access() {
        for path in [
            r"\\example.invalid\share\data.csv",
            r"\\?\UNC\example.invalid\share\data.csv",
            r"//example.invalid/share/data.csv",
            r"\\.\PhysicalDrive0\data.csv",
            r"\\?\GLOBALROOT\Device\data.csv",
        ] {
            let error = validate_selected_path(Path::new(path), FileOperation::Import).unwrap_err();
            assert!(error.contains("Network and device paths"), "{error}");
        }
    }

    #[test]
    fn native_grants_are_operation_bound_and_single_use_for_writes() {
        let fixture = Fixture::new();
        let file = fixture.0.join("data.csv");
        let grants = FileGrants::default();
        fs::write(&file, "name\nAlice\n").unwrap();

        let selected = grants.issue(&file, FileOperation::Import).unwrap();
        assert!(grants
            .resolve(&selected.display_path, FileOperation::Import, false)
            .is_err());
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::Export, true)
            .is_err());
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::Import, false)
            .is_ok());
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::Import, false)
            .is_ok());

        let selected = grants.issue(&file, FileOperation::Export).unwrap();
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::ExportText, true)
            .is_err());
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::Export, true)
            .is_ok());
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::Export, true)
            .is_err());

        let selected = grants
            .issue(&fixture.0, FileOperation::BackupRestore)
            .unwrap();
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::BackupCreate, true)
            .is_err());
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::BackupRestore, false)
            .is_ok());
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::BackupRestore, true)
            .is_ok());
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::BackupRestore, false)
            .is_err());
    }

    #[test]
    fn folder_transfer_grants_are_reusable_but_cleared_on_session_change() {
        let fixture = Fixture::new();
        let grants = FileGrants::default();
        let selected = grants
            .issue(&fixture.0, FileOperation::FolderMerge)
            .unwrap();
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::BackupCreate, false)
            .is_err());
        for _ in 0..2 {
            assert!(grants
                .resolve(&selected.grant_id, FileOperation::FolderMerge, false)
                .is_ok());
        }
        grants.clear();
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::FolderMerge, false)
            .is_err());
    }

    #[cfg(unix)]
    #[test]
    fn grants_reject_links_at_selection_and_when_redeemed() {
        use std::os::unix::fs::symlink;

        let fixture = Fixture::new();
        let original_parent = fixture.0.join("selected");
        let different_parent = fixture.0.join("other");
        fs::create_dir(&original_parent).unwrap();
        fs::create_dir(&different_parent).unwrap();
        let file = original_parent.join("export.csv");
        let grants = FileGrants::default();

        symlink(fixture.0.join("missing.csv"), &file).unwrap();
        assert!(grants.issue(&file, FileOperation::Export).is_err());
        fs::remove_file(&file).unwrap();
        let selected = grants.issue(&file, FileOperation::Export).unwrap();

        fs::rename(&original_parent, fixture.0.join("before")).unwrap();
        symlink(&different_parent, &original_parent).unwrap();
        assert!(grants
            .issue(&original_parent, FileOperation::BackupCreate)
            .is_err());
        assert!(grants
            .issue(
                &original_parent.join("a/b/export.csv"),
                FileOperation::Export
            )
            .is_err());
        assert!(grants
            .resolve(&selected.grant_id, FileOperation::Export, true)
            .is_err());
        assert!(!different_parent.join("export.csv").exists());
    }
}
