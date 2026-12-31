use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use crm_core::{errors::CrmError, utils::uuid::new_uuid, CrmCore};
use serde::Serialize;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

mod app_lock;

use self::app_lock::{lock_attempts, new_verifier, AppLockAttempts, StoredVerifier};
use crate::commands::path_guard::FileGrants;
use crate::keychain::{AppLockStore, SystemKeychain, KEYCHAIN_UNAVAILABLE};

const APP_LOCK_MARKER: &str = ".900crm-app-lock";
const WORKSPACE_LOCKED: &str = "workspace_locked";

#[derive(Clone, Copy, Serialize)]
pub struct ProtectionStatus {
    pub workspace_encrypted: bool,
    pub app_lock_enabled: bool,
    pub locked: bool,
}

#[derive(PartialEq, Eq)]
enum AppLock {
    Disabled,
    Configured(String),
    Unreadable,
}

impl AppLock {
    fn read(path: &Path) -> Self {
        match fs::symlink_metadata(path) {
            Ok(metadata) if metadata.is_file() && metadata.len() == 36 => {}
            Err(error) if error.kind() == ErrorKind::NotFound => return Self::Disabled,
            _ => return Self::Unreadable,
        }
        match fs::read_to_string(path) {
            Ok(account) if uuid::Uuid::parse_str(&account).is_ok() => Self::Configured(account),
            _ => Self::Unreadable,
        }
    }

    fn enabled(&self) -> bool {
        *self != Self::Disabled
    }
}

pub(crate) struct WorkspaceSession {
    pub(crate) core: Option<CrmCore>,
    pub(crate) needs_reopen: bool,
    workspace_encrypted: bool,
    passphrase: Option<Zeroizing<String>>,
    app_lock: AppLock,
    app_lock_attempts: AppLockAttempts,
    locked: bool,
    generation: u64,
}

impl WorkspaceSession {
    fn status(&self) -> ProtectionStatus {
        ProtectionStatus {
            workspace_encrypted: self.workspace_encrypted,
            app_lock_enabled: self.app_lock.enabled(),
            locked: self.locked,
        }
    }

    pub(crate) fn generation(&self) -> u64 {
        self.generation
    }
}

pub struct AppState {
    session: Mutex<WorkspaceSession>,
    pub data_dir: PathBuf,
    pub(crate) file_grants: FileGrants,
    keychain: Arc<dyn AppLockStore>,
    on_lock: Option<Box<dyn Fn() + Send + Sync>>,
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> Result<Self, String> {
        Self::with_keychain(data_dir, Arc::new(SystemKeychain::default()))
    }

    fn with_keychain(data_dir: PathBuf, keychain: Arc<dyn AppLockStore>) -> Result<Self, String> {
        let app_lock = AppLock::read(&data_dir.join(APP_LOCK_MARKER));
        let app_lock_attempts = match &app_lock {
            AppLock::Configured(account) => AppLockAttempts::load(&data_dir, account),
            _ => AppLockAttempts::default(),
        };
        let workspace_encrypted =
            CrmCore::workspace_is_encrypted(&data_dir).map_err(|error| error.to_string())?;
        let locked = app_lock.enabled() || workspace_encrypted;
        let core = if locked {
            None
        } else {
            Some(CrmCore::open(&data_dir).map_err(|error| error.to_string())?)
        };
        Ok(Self {
            session: Mutex::new(WorkspaceSession {
                core,
                needs_reopen: false,
                workspace_encrypted,
                passphrase: None,
                app_lock,
                app_lock_attempts,
                locked,
                generation: 0,
            }),
            data_dir,
            file_grants: FileGrants::default(),
            keychain,
            on_lock: None,
        })
    }

    pub fn with_lock_notifier(mut self, notifier: impl Fn() + Send + Sync + 'static) -> Self {
        self.on_lock = Some(Box::new(notifier));
        self
    }

    fn session(&self) -> Result<MutexGuard<'_, WorkspaceSession>, String> {
        self.session
            .lock()
            .map_err(|_| "The local workspace is unavailable. Restart 900CRM.".to_string())
    }

    pub(crate) fn open_session(&self) -> Result<MutexGuard<'_, WorkspaceSession>, String> {
        let mut session = self.session()?;
        self.refresh_authorization(&mut session)?;
        if session.locked {
            return Err(WORKSPACE_LOCKED.to_string());
        }

        if session.core.is_none() && session.needs_reopen {
            let core = match &session.passphrase {
                Some(key) => CrmCore::open_with_key(&self.data_dir, key),
                None => CrmCore::open_existing_workspace(&self.data_dir),
            }
            .map_err(|_| {
                "The previous workspace could not reopen after restore. Restart 900CRM.".to_string()
            })?;
            session.core = Some(core);
            session.needs_reopen = false;
        }

        if session.core.is_none() {
            return Err("The local workspace is unavailable. Restart 900CRM.".to_string());
        }
        Ok(session)
    }

    pub(crate) fn protection_status(&self) -> Result<ProtectionStatus, String> {
        let mut session = self.session()?;
        // A lost keychain returns a locked status so the frontend can still prompt.
        let _ = self.refresh_authorization(&mut session);
        Ok(session.status())
    }

    pub(crate) fn unlock_workspace(
        &self,
        code: Option<Zeroizing<String>>,
        passphrase: Option<Zeroizing<String>>,
    ) -> Result<ProtectionStatus, String> {
        let mut session = self.session()?;
        let _ = self.refresh_authorization(&mut session);
        if !session.locked {
            return Ok(session.status());
        }
        let session = &mut *session;
        let (_attempt_guard, legacy) = match &session.app_lock {
            AppLock::Configured(account) => {
                let code = code.as_ref().ok_or("app_lock_code_required")?;
                let (guard, legacy) =
                    self.verify_app_lock(account, code, &mut session.app_lock_attempts)?;
                (Some(guard), legacy.then_some((account, code)))
            }
            AppLock::Unreadable => return Err(KEYCHAIN_UNAVAILABLE.to_string()),
            AppLock::Disabled => (None, None),
        };

        if session.workspace_encrypted {
            let key = passphrase.as_ref().ok_or("workspace_passphrase_required")?;
            session.core =
                Some(CrmCore::open_with_key(&self.data_dir, key).map_err(workspace_key_error)?);
            session.passphrase = passphrase;
        } else {
            session.core = Some(
                CrmCore::open_existing_workspace(&self.data_dir).map_err(workspace_key_error)?,
            );
        }
        if let Some((account, code)) = legacy {
            self.upgrade_legacy_verifier(account, code);
        }
        session.needs_reopen = false;
        session.locked = false;
        Ok(session.status())
    }

    pub(crate) fn enable_workspace_encryption(
        &self,
        passphrase: Zeroizing<String>,
    ) -> Result<ProtectionStatus, String> {
        let mut session = self.open_session()?;
        if session.workspace_encrypted {
            return Ok(session.status());
        }
        if let Err(error) =
            CrmCore::enable_workspace_encryption(&mut session.core, &self.data_dir, &passphrase)
        {
            if session.core.is_none() {
                session.workspace_encrypted =
                    CrmCore::workspace_is_encrypted(&self.data_dir).unwrap_or(true);
                if session.workspace_encrypted {
                    self.close_session(&mut session);
                } else {
                    session.needs_reopen = true;
                }
            }
            return Err(workspace_key_error(error));
        }
        session.workspace_encrypted = true;
        session.passphrase = Some(passphrase);
        Ok(session.status())
    }

    pub(crate) fn enable_app_lock(&self, code: &str) -> Result<ProtectionStatus, String> {
        let mut session = self.open_session()?;
        if session.app_lock.enabled() {
            return Err("App lock is already enabled.".to_string());
        }
        if code.chars().count() < 8 || code.trim().is_empty() {
            return Err("Choose an app lock code with at least 8 characters.".to_string());
        }
        let _attempt_guard = lock_attempts(&self.data_dir)?;
        let account = new_uuid();
        let verifier = new_verifier(code)?;
        self.keychain.write_verifier(&account, &verifier)?;
        let marker = self.data_dir.join(APP_LOCK_MARKER);
        if let Err(error) = self
            .keychain
            .read_verifier(&account)
            .and_then(|stored| {
                bool::from(stored.as_bytes().ct_eq(verifier.as_bytes()))
                    .then_some(())
                    .ok_or_else(|| KEYCHAIN_UNAVAILABLE.to_string())
            })
            .and_then(|_| write_lock_marker(&marker, &account))
        {
            let _ = self.keychain.delete_verifier(&account);
            let _ = self.refresh_authorization(&mut session);
            return Err(error);
        }
        session.app_lock = AppLock::Configured(account);
        session.app_lock_attempts.reset();
        Ok(session.status())
    }

    pub(crate) fn disable_app_lock(&self, code: &str) -> Result<ProtectionStatus, String> {
        let mut session = self.open_session()?;
        let session = &mut *session;
        let AppLock::Configured(account) = &session.app_lock else {
            return Ok(session.status());
        };
        let (_attempt_guard, _) =
            self.verify_app_lock(account, code, &mut session.app_lock_attempts)?;
        fs::remove_file(self.data_dir.join(APP_LOCK_MARKER))
            .map_err(|_| "900CRM could not remove the local app lock marker.")?;
        if self.keychain.delete_verifier(account).is_err() {
            // The authorized removal succeeded. A leftover verifier has no active marker.
            log::warn!(
                "900CRM could not remove an unused app lock entry from the system credential store"
            );
        }
        session.app_lock = AppLock::Disabled;
        Ok(session.status())
    }

    pub(crate) fn lock_workspace(&self) -> Result<ProtectionStatus, String> {
        let mut session = self.session()?;
        if !session.workspace_encrypted && !session.app_lock.enabled() {
            return Err("Enable workspace encryption or app lock first.".to_string());
        }
        self.close_session(&mut session);
        Ok(session.status())
    }

    fn refresh_authorization(&self, session: &mut WorkspaceSession) -> Result<(), String> {
        let marker = AppLock::read(&self.data_dir.join(APP_LOCK_MARKER));
        if marker != session.app_lock {
            session.app_lock = if session.app_lock.enabled() && marker == AppLock::Disabled {
                AppLock::Unreadable
            } else {
                marker
            };
            self.close_session(session);
        }
        if !session.locked {
            if let AppLock::Configured(account) = &session.app_lock {
                if self
                    .keychain
                    .read_verifier(account)
                    .and_then(|stored| StoredVerifier::parse(&stored).map(|_| ()))
                    .is_err()
                {
                    self.close_session(session);
                    return Err(KEYCHAIN_UNAVAILABLE.to_string());
                }
            }
        }
        Ok(())
    }

    fn close_session(&self, session: &mut WorkspaceSession) {
        if session.locked {
            return;
        }
        session.locked = true;
        session.needs_reopen = false;
        session.passphrase = None;
        session.core = None;
        session.generation = session.generation.wrapping_add(1);
        self.file_grants.clear();
        if let Some(notifier) = &self.on_lock {
            notifier();
        }
    }

    fn verify_app_lock(
        &self,
        account: &str,
        code: &str,
        attempts: &mut AppLockAttempts,
    ) -> Result<(fs::File, bool), String> {
        let attempt_guard = lock_attempts(&self.data_dir)?;
        if !matches!(
            AppLock::read(&self.data_dir.join(APP_LOCK_MARKER)),
            AppLock::Configured(active) if active == account
        ) {
            return Err(KEYCHAIN_UNAVAILABLE.to_string());
        }
        attempts.sync(&self.data_dir, account);
        attempts.check(Instant::now())?;
        let stored = self.keychain.read_verifier(account)?;
        let verifier = StoredVerifier::parse(&stored)?;
        if !verifier.matches(account, code)? {
            attempts.reject(Instant::now());
            if attempts.persist(&self.data_dir, account).is_err() {
                log::warn!("900CRM could not save the app lock retry state");
            }
            return Err("app_lock_code_rejected".to_string());
        }
        if attempts.reset() && attempts.clear_record(&self.data_dir).is_err() {
            log::warn!("900CRM could not clear the app lock retry state");
        }
        Ok((attempt_guard, verifier.is_legacy()))
    }

    fn upgrade_legacy_verifier(&self, account: &str, code: &str) {
        // Replace the existing item in place. A failed upgrade leaves the marker
        // and existing credential usable, so a later successful unlock can retry.
        if new_verifier(code)
            .and_then(|verifier| self.keychain.write_verifier(account, &verifier))
            .is_err()
        {
            log::warn!(
                "900CRM could not upgrade the app lock entry in the system credential store"
            );
        }
    }
}

fn write_lock_marker(path: &Path, account: &str) -> Result<(), String> {
    let directory = path.parent().expect("lock marker in app data directory");
    let mut file = tempfile::NamedTempFile::new_in(directory)
        .map_err(|_| "900CRM could not create the local app lock marker.")?;
    file.write_all(account.as_bytes())
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| "900CRM could not save the local app lock marker.")?;
    file.persist_noclobber(path)
        .map_err(|_| "900CRM could not install the local app lock marker.")?;
    Ok(())
}

fn workspace_key_error(error: CrmError) -> String {
    match error {
        CrmError::EncryptionKeyRequired(_) => "workspace_passphrase_required".to_string(),
        CrmError::EncryptionKeyRejected(_) => "workspace_passphrase_rejected".to_string(),
        error => error.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::time::Duration;

    use crm_core::storage::Database;

    use super::app_lock::legacy_verifier;
    use super::*;
    use crate::commands::path_guard::FileOperation;

    const APP_CODE: &str = "synthetic app code";
    const WORKSPACE_KEY: &str = "synthetic workspace passphrase";

    #[derive(Default)]
    struct FakeKeychain {
        unavailable: AtomicBool,
        writes_unavailable: AtomicBool,
        calls: AtomicUsize,
        verifiers: Mutex<HashMap<String, Zeroizing<String>>>,
    }

    impl FakeKeychain {
        fn entries(&self) -> Result<MutexGuard<'_, HashMap<String, Zeroizing<String>>>, String> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            if self.unavailable.load(Ordering::SeqCst) {
                return Err(KEYCHAIN_UNAVAILABLE.to_string());
            }
            Ok(self.verifiers.lock().unwrap())
        }
    }

    impl AppLockStore for FakeKeychain {
        fn read_verifier(&self, account: &str) -> Result<Zeroizing<String>, String> {
            self.entries()?
                .get(account)
                .cloned()
                .ok_or_else(|| KEYCHAIN_UNAVAILABLE.to_string())
        }

        fn write_verifier(&self, account: &str, verifier: &str) -> Result<(), String> {
            if self.writes_unavailable.load(Ordering::SeqCst) {
                return Err(KEYCHAIN_UNAVAILABLE.to_string());
            }
            self.entries()?
                .insert(account.to_string(), secret(verifier));
            Ok(())
        }

        fn delete_verifier(&self, account: &str) -> Result<(), String> {
            self.entries()?.remove(account);
            Ok(())
        }
    }

    fn secret(value: &str) -> Zeroizing<String> {
        Zeroizing::new(value.to_string())
    }

    fn denied<T>(result: Result<T, String>) -> String {
        result.err().expect("expected the request to be denied")
    }

    fn setup_legacy_lock(data_dir: &Path, fake: &Arc<FakeKeychain>) -> (String, Zeroizing<String>) {
        let state = AppState::with_keychain(data_dir.to_path_buf(), fake.clone()).unwrap();
        let account = new_uuid();
        let legacy = legacy_verifier(&account, APP_CODE);
        fake.write_verifier(&account, &legacy).unwrap();
        write_lock_marker(&state.data_dir.join(APP_LOCK_MARKER), &account).unwrap();
        (account, legacy)
    }

    #[test]
    fn new_app_lock_verifier_uses_versioned_argon2id() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().to_path_buf();
        let fake = Arc::new(FakeKeychain::default());
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        let enable = || {
            state.enable_app_lock(APP_CODE).unwrap();
            let account = fs::read_to_string(data_dir.join(APP_LOCK_MARKER)).unwrap();
            let verifier = fake.read_verifier(&account).unwrap();
            assert!(verifier.starts_with("$argon2id$v=19$"));
            assert!(!verifier.contains(APP_CODE));
            let parsed = argon2::password_hash::PasswordHash::new(&verifier).unwrap();
            parsed.salt.unwrap().to_string()
        };
        let first = enable();
        state.disable_app_lock(APP_CODE).unwrap();
        assert_ne!(first, enable());
    }

    #[test]
    fn repeat_incorrect_codes_enforce_retry_delay() {
        let directory = tempfile::tempdir().unwrap();
        let fake = Arc::new(FakeKeychain::default());
        let state = AppState::with_keychain(directory.path().to_path_buf(), fake.clone()).unwrap();
        state.enable_app_lock(APP_CODE).unwrap();
        state.lock_workspace().unwrap();

        for _ in 0..3 {
            assert_eq!(
                denied(state.unlock_workspace(Some(secret("wrong app code")), None)),
                "app_lock_code_rejected"
            );
        }
        state
            .session()
            .unwrap()
            .app_lock_attempts
            .move_retry_to(Instant::now() + Duration::from_secs(60));
        let calls = fake.calls.load(Ordering::SeqCst);
        assert_eq!(
            denied(state.unlock_workspace(Some(secret(APP_CODE)), None)),
            "app_lock_retry_later"
        );
        assert_eq!(fake.calls.load(Ordering::SeqCst), calls);

        state
            .session()
            .unwrap()
            .app_lock_attempts
            .move_retry_to(Instant::now());
        assert!(
            !state
                .unlock_workspace(Some(secret(APP_CODE)), None)
                .unwrap()
                .locked
        );
        state.lock_workspace().unwrap();
        for _ in 0..2 {
            assert_eq!(
                denied(state.unlock_workspace(Some(secret("wrong again")), None)),
                "app_lock_code_rejected"
            );
        }
        assert!(
            !state
                .unlock_workspace(Some(secret(APP_CODE)), None)
                .unwrap()
                .locked
        );
    }

    #[test]
    fn disable_attempts_carry_over_to_unlock_after_relock() {
        let directory = tempfile::tempdir().unwrap();
        let fake = Arc::new(FakeKeychain::default());
        let state = AppState::with_keychain(directory.path().to_path_buf(), fake).unwrap();
        state.enable_app_lock(APP_CODE).unwrap();

        for _ in 0..3 {
            assert_eq!(
                denied(state.disable_app_lock("wrong app code")),
                "app_lock_code_rejected"
            );
        }
        state
            .session()
            .unwrap()
            .app_lock_attempts
            .move_retry_to(Instant::now() + Duration::from_secs(60));
        assert_eq!(
            denied(state.disable_app_lock(APP_CODE)),
            "app_lock_retry_later"
        );
        assert!(state.enable_app_lock("replacement app code").is_err());
        state.lock_workspace().unwrap();
        assert_eq!(
            denied(state.unlock_workspace(Some(secret(APP_CODE)), None)),
            "app_lock_retry_later"
        );
        assert_eq!(denied(state.disable_app_lock(APP_CODE)), WORKSPACE_LOCKED);
        assert_eq!(
            denied(state.enable_app_lock("replacement app code")),
            WORKSPACE_LOCKED
        );
        assert!(state.protection_status().unwrap().locked);
    }

    #[test]
    fn retry_budget_survives_relaunch_and_success_clears_the_record() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().to_path_buf();
        let fake = Arc::new(FakeKeychain::default());
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        state.enable_app_lock(APP_CODE).unwrap();
        assert_eq!(
            denied(state.disable_app_lock("wrong app code")),
            "app_lock_code_rejected"
        );
        drop(state);
        let account = fs::read_to_string(data_dir.join(APP_LOCK_MARKER)).unwrap();
        let record_path = data_dir.join(".900crm-app-lock-attempts");

        for failures in [2, 3] {
            let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
            assert_eq!(
                denied(state.unlock_workspace(Some(secret("wrong app code")), None)),
                "app_lock_code_rejected"
            );
            let persisted = fs::read(&record_path).unwrap();
            let record: serde_json::Value = serde_json::from_slice(&persisted).unwrap();
            assert_eq!(record["account"], account);
            assert_eq!(record["failures"], failures);
            assert_eq!(record.as_object().unwrap().len(), 3);
        }

        // Simulate a wall-clock rollback so the restart test has no time-sensitive assertions.
        let mut record: serde_json::Value =
            serde_json::from_slice(&fs::read(&record_path).unwrap()).unwrap();
        record["recorded_at_ms"] = serde_json::json!(u64::MAX);
        fs::write(&record_path, serde_json::to_vec(&record).unwrap()).unwrap();
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        state
            .session()
            .unwrap()
            .app_lock_attempts
            .move_retry_to(Instant::now() + Duration::from_secs(60));
        assert_eq!(
            denied(state.unlock_workspace(Some(secret(APP_CODE)), None)),
            "app_lock_retry_later"
        );
        state
            .session()
            .unwrap()
            .app_lock_attempts
            .move_retry_to(Instant::now());
        assert!(
            !state
                .unlock_workspace(Some(secret(APP_CODE)), None)
                .unwrap()
                .locked
        );
        assert!(!record_path.exists());
        drop(state);

        let state = AppState::with_keychain(data_dir, fake).unwrap();
        assert!(
            !state
                .unlock_workspace(Some(secret(APP_CODE)), None)
                .unwrap()
                .locked
        );
    }

    #[test]
    fn invalid_retry_record_gives_temporary_backoff_and_keeps_correct_code_usable() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().to_path_buf();
        let fake = Arc::new(FakeKeychain::default());
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        state.enable_app_lock(APP_CODE).unwrap();
        drop(state);
        let record = data_dir.join(".900crm-app-lock-attempts");
        fs::write(&record, "not a retry record").unwrap();

        let state = AppState::with_keychain(data_dir, fake).unwrap();
        state
            .session()
            .unwrap()
            .app_lock_attempts
            .move_retry_to(Instant::now());
        assert!(
            !state
                .unlock_workspace(Some(secret(APP_CODE)), None)
                .unwrap()
                .locked
        );
        assert!(!record.exists());
    }

    #[test]
    fn two_instances_share_one_retry_budget_without_waiting_for_the_file_lock() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().to_path_buf();
        let fake = Arc::new(FakeKeychain::default());
        let first = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        first.enable_app_lock(APP_CODE).unwrap();
        let second = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();

        let guard = lock_attempts(&data_dir).unwrap();
        let calls = fake.calls.load(Ordering::SeqCst);
        assert_eq!(
            denied(second.unlock_workspace(Some(secret(APP_CODE)), None)),
            "app_lock_retry_later"
        );
        assert_eq!(fake.calls.load(Ordering::SeqCst), calls);
        drop(guard);

        assert_eq!(
            denied(second.unlock_workspace(Some(secret("wrong app code")), None)),
            "app_lock_code_rejected"
        );
        assert_eq!(
            denied(first.disable_app_lock("another wrong code")),
            "app_lock_code_rejected"
        );
        assert_eq!(
            denied(second.unlock_workspace(Some(secret("third wrong code")), None)),
            "app_lock_code_rejected"
        );
        let record_path = data_dir.join(".900crm-app-lock-attempts");
        let mut record: serde_json::Value =
            serde_json::from_slice(&fs::read(&record_path).unwrap()).unwrap();
        assert_eq!(record["failures"], 3);
        record["recorded_at_ms"] = serde_json::json!(u64::MAX);
        fs::write(&record_path, serde_json::to_vec(&record).unwrap()).unwrap();

        assert_eq!(
            denied(first.disable_app_lock(APP_CODE)),
            "app_lock_retry_later"
        );
        assert!(first.protection_status().unwrap().app_lock_enabled);
        assert!(second.protection_status().unwrap().locked);
    }

    #[test]
    fn legacy_unlock_migrates_only_after_success_and_can_retry_a_failed_write() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().to_path_buf();
        let fake = Arc::new(FakeKeychain::default());
        let (account, legacy) = setup_legacy_lock(&data_dir, &fake);
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();

        assert_eq!(
            denied(state.unlock_workspace(Some(secret("wrong app code")), None)),
            "app_lock_code_rejected"
        );
        let stored = fake.read_verifier(&account).unwrap();
        assert!(stored.as_str() == legacy.as_str());

        fake.writes_unavailable.store(true, Ordering::SeqCst);
        assert!(
            !state
                .unlock_workspace(Some(secret(APP_CODE)), None)
                .unwrap()
                .locked
        );
        let stored = fake.read_verifier(&account).unwrap();
        assert!(stored.as_str() == legacy.as_str());
        drop(state);

        fake.writes_unavailable.store(false, Ordering::SeqCst);
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        assert!(
            !state
                .unlock_workspace(Some(secret(APP_CODE)), None)
                .unwrap()
                .locked
        );
        assert!(fake
            .read_verifier(&account)
            .unwrap()
            .starts_with("$argon2id$v=19$"));
        assert_eq!(
            fs::read_to_string(data_dir.join(APP_LOCK_MARKER)).unwrap(),
            account
        );
        drop(state);

        let state = AppState::with_keychain(data_dir, fake).unwrap();
        assert!(
            !state
                .unlock_workspace(Some(secret(APP_CODE)), None)
                .unwrap()
                .locked
        );
    }

    #[test]
    fn malformed_verifiers_fail_closed_and_keychain_recovery_still_works() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().to_path_buf();
        let fake = Arc::new(FakeKeychain::default());
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        state.enable_app_lock(APP_CODE).unwrap();
        let account = fs::read_to_string(data_dir.join(APP_LOCK_MARKER)).unwrap();
        let verifier = fake.read_verifier(&account).unwrap();
        for malformed in [
            verifier.replacen("argon2id", "argon2i", 1),
            verifier.replacen("v=19", "v=16", 1),
            verifier.replacen("m=19456", "m=4194304", 1),
            verifier.rsplit_once('$').unwrap().0.to_string(),
            "not a verifier".to_string(),
        ] {
            fake.write_verifier(&account, &malformed).unwrap();
            assert_eq!(denied(state.open_session()), KEYCHAIN_UNAVAILABLE);
            assert_eq!(denied(state.open_session()), WORKSPACE_LOCKED);
            assert_eq!(
                denied(state.unlock_workspace(Some(secret(APP_CODE)), None)),
                KEYCHAIN_UNAVAILABLE
            );
            assert!(state.protection_status().unwrap().locked);
            fake.write_verifier(&account, &verifier).unwrap();
            assert!(
                !state
                    .unlock_workspace(Some(secret(APP_CODE)), None)
                    .unwrap()
                    .locked
            );
        }
    }

    #[test]
    fn default_workspace_opens_without_accessing_the_system_store() {
        let directory = tempfile::tempdir().unwrap();
        let fake = Arc::new(FakeKeychain::default());
        fake.unavailable.store(true, Ordering::SeqCst);
        let data_dir = directory.path().join("first-run");
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();

        let status = state.protection_status().unwrap();
        assert!(!status.locked && !status.app_lock_enabled && !status.workspace_encrypted);
        assert!(state.open_session().unwrap().core.is_some());
        assert_eq!(fake.calls.load(Ordering::SeqCst), 0);

        assert_eq!(
            denied(state.enable_app_lock(APP_CODE)),
            KEYCHAIN_UNAVAILABLE
        );
        assert!(!data_dir.join(APP_LOCK_MARKER).exists());
        assert!(state.open_session().unwrap().core.is_some());
    }

    #[test]
    fn app_lock_survives_restart_and_requires_its_existing_code() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().to_path_buf();
        let fake = Arc::new(FakeKeychain::default());
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        let device = state
            .open_session()
            .unwrap()
            .core
            .as_ref()
            .unwrap()
            .device_id()
            .to_string();

        let status = state.enable_app_lock(APP_CODE).unwrap();
        assert!(status.app_lock_enabled && !status.workspace_encrypted && !status.locked);
        let account = fs::read_to_string(data_dir.join(APP_LOCK_MARKER)).unwrap();
        uuid::Uuid::parse_str(&account).unwrap();
        let verifier = fake.read_verifier(&account).unwrap();
        assert!(verifier.starts_with("$argon2id$v=19$"));
        assert!(!verifier.contains(APP_CODE));
        drop(state);

        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        assert!(state.protection_status().unwrap().locked);
        assert_eq!(denied(state.open_session()), WORKSPACE_LOCKED);
        assert_eq!(
            denied(state.unlock_workspace(Some(secret("wrong app code")), None)),
            "app_lock_code_rejected"
        );
        assert!(
            !state
                .unlock_workspace(Some(secret(APP_CODE)), None)
                .unwrap()
                .locked
        );
        assert_eq!(
            state
                .open_session()
                .unwrap()
                .core
                .as_ref()
                .unwrap()
                .device_id(),
            device
        );
        assert_eq!(
            denied(state.disable_app_lock("wrong app code")),
            "app_lock_code_rejected"
        );
        assert!(!state.disable_app_lock(APP_CODE).unwrap().app_lock_enabled);
        assert!(!data_dir.join(APP_LOCK_MARKER).exists());
        assert!(fake.verifiers.lock().unwrap().is_empty());
        drop(state);

        let state = AppState::with_keychain(data_dir, fake).unwrap();
        assert!(!state.protection_status().unwrap().locked);
    }

    #[test]
    fn losing_keychain_access_closes_the_core_and_invalidates_file_grants() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().join("target");
        let fake = Arc::new(FakeKeychain::default());
        let events = Arc::new(AtomicUsize::new(0));
        let notifications = events.clone();
        let state = AppState::with_keychain(data_dir.clone(), fake.clone())
            .unwrap()
            .with_lock_notifier(move || {
                notifications.fetch_add(1, Ordering::SeqCst);
            });
        state.enable_app_lock(APP_CODE).unwrap();
        let grant = state
            .file_grants
            .issue(directory.path(), FileOperation::BackupRestore)
            .unwrap();
        let generation = state.open_session().unwrap().generation();

        fake.unavailable.store(true, Ordering::SeqCst);
        assert_eq!(denied(state.open_session()), KEYCHAIN_UNAVAILABLE);
        assert_eq!(events.load(Ordering::SeqCst), 1);
        assert!(state.session().unwrap().core.is_none());
        assert!(state.protection_status().unwrap().locked);
        assert_eq!(
            denied(state.unlock_workspace(Some(secret(APP_CODE)), None)),
            KEYCHAIN_UNAVAILABLE
        );
        assert!(data_dir.join(APP_LOCK_MARKER).exists());
        assert!(state
            .file_grants
            .resolve(&grant.grant_id, FileOperation::BackupRestore, false)
            .is_err());

        fake.unavailable.store(false, Ordering::SeqCst);
        state
            .unlock_workspace(Some(secret(APP_CODE)), None)
            .unwrap();
        assert_ne!(state.open_session().unwrap().generation(), generation);
        drop(state);

        fake.verifiers.lock().unwrap().clear();
        let state = AppState::with_keychain(data_dir, fake).unwrap();
        assert!(state.protection_status().unwrap().app_lock_enabled);
        assert_eq!(
            denied(state.unlock_workspace(Some(secret(APP_CODE)), None)),
            KEYCHAIN_UNAVAILABLE
        );
        assert_eq!(
            denied(state.enable_app_lock("replace old app code")),
            WORKSPACE_LOCKED
        );
        assert!(state.session().unwrap().core.is_none());
    }

    #[test]
    fn encrypted_restart_with_app_lock_requires_both_credentials() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().to_path_buf();
        let fake = Arc::new(FakeKeychain::default());
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        state.enable_app_lock(APP_CODE).unwrap();
        state
            .enable_workspace_encryption(secret(WORKSPACE_KEY))
            .unwrap();
        let status = state.lock_workspace().unwrap();
        assert!(status.locked && status.app_lock_enabled && status.workspace_encrypted);

        // A previous restore retry cannot make the common IPC guard reopen a locked core.
        state.session().unwrap().needs_reopen = true;
        assert_eq!(denied(state.open_session()), WORKSPACE_LOCKED);
        assert!(state.session().unwrap().passphrase.is_none());
        drop(state);

        let account = fs::read_to_string(data_dir.join(APP_LOCK_MARKER)).unwrap();
        let legacy = legacy_verifier(&account, APP_CODE);
        fake.write_verifier(&account, &legacy).unwrap();
        let state = AppState::with_keychain(data_dir, fake.clone()).unwrap();
        let status = state.protection_status().unwrap();
        assert!(status.locked && status.app_lock_enabled && status.workspace_encrypted);
        assert_eq!(
            denied(state.unlock_workspace(None, Some(secret(WORKSPACE_KEY)))),
            "app_lock_code_required"
        );
        assert_eq!(
            denied(state.unlock_workspace(Some(secret(APP_CODE)), None)),
            "workspace_passphrase_required"
        );
        assert_eq!(
            denied(
                state.unlock_workspace(Some(secret(APP_CODE)), Some(secret("another passphrase")))
            ),
            "workspace_passphrase_rejected"
        );
        let stored = fake.read_verifier(&account).unwrap();
        assert!(stored.as_str() == legacy.as_str());
        let unlocked = state
            .unlock_workspace(Some(secret(APP_CODE)), Some(secret(WORKSPACE_KEY)))
            .unwrap();
        assert!(!unlocked.locked);
        assert!(fake
            .read_verifier(&account)
            .unwrap()
            .starts_with("$argon2id$v=19$"));
        assert!(state
            .open_session()
            .unwrap()
            .core
            .as_ref()
            .unwrap()
            .workspace_encrypted());
    }

    #[test]
    fn invalid_marker_stays_locked_and_missing_database_is_not_recreated() {
        let directory = tempfile::tempdir().unwrap();
        let data_dir = directory.path().to_path_buf();
        let fake = Arc::new(FakeKeychain::default());
        let marker = data_dir.join(APP_LOCK_MARKER);
        fs::write(&marker, "incomplete marker").unwrap();
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        assert!(state.protection_status().unwrap().locked);
        assert_eq!(denied(state.open_session()), WORKSPACE_LOCKED);
        assert_eq!(
            denied(state.unlock_workspace(Some(secret(APP_CODE)), None)),
            KEYCHAIN_UNAVAILABLE
        );
        drop(state);

        fs::remove_file(marker).unwrap();
        let state = AppState::with_keychain(data_dir.clone(), fake.clone()).unwrap();
        state.enable_app_lock(APP_CODE).unwrap();
        drop(state);
        let db_path = data_dir.join(Database::database_filename());
        fs::remove_file(&db_path).unwrap();

        let state = AppState::with_keychain(data_dir, fake).unwrap();
        assert!(denied(state.unlock_workspace(Some(secret(APP_CODE)), None)).contains("missing"));
        assert!(state.protection_status().unwrap().locked);
        assert!(!db_path.exists());
    }
}
