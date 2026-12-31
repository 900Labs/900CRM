use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, ErrorKind, Read};
use std::path::Path;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use argon2::{
    password_hash::{
        Error as PasswordHashError, PasswordHash, PasswordHasher, PasswordVerifier, SaltString,
    },
    Algorithm, Argon2, Params, Version,
};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use crate::keychain::KEYCHAIN_UNAVAILABLE;

const SALT_LEN: usize = 16;
const PARAMS: Params = match Params::new(19 * 1024, 2, 1, Some(32)) {
    Ok(params) => params,
    Err(_) => panic!("invalid app lock Argon2id parameters"),
};
const MAX_VERIFIER_LEN: usize = 128;
const ATTEMPTS_FILE: &str = ".900crm-app-lock-attempts";
const ATTEMPTS_LOCK_FILE: &str = ".900crm-app-lock-attempts.lock";
const RETRY_LATER: &str = "app_lock_retry_later";
const MAX_RECORD_LEN: u64 = 512;
const RETRY_AFTER_FAILURES: u8 = 3;
const MAX_FAILURES: u8 = RETRY_AFTER_FAILURES + 5;
const MAX_DELAY_SECS: u64 = 30;

#[derive(Deserialize, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields)]
struct AttemptRecord {
    account: String,
    failures: u8,
    recorded_at_ms: u64,
}

#[derive(Default, PartialEq, Eq)]
enum DiskRecord {
    #[default]
    Missing,
    Invalid,
    Valid(AttemptRecord),
}

#[derive(Default)]
pub(super) struct AppLockAttempts {
    account: Option<String>,
    observed_record: DiskRecord,
    failures: u8,
    retry_at: Option<Instant>,
}

impl AppLockAttempts {
    pub(super) fn load(directory: &Path, account: &str) -> Self {
        let mut attempts = Self::default();
        attempts.sync(directory, account);
        attempts
    }

    pub(super) fn sync(&mut self, directory: &Path, account: &str) {
        let record = match read_attempt_record(&directory.join(ATTEMPTS_FILE)) {
            Ok(Some(record)) if record.account == account => DiskRecord::Valid(record),
            Ok(_) => DiskRecord::Missing,
            Err(_) => DiskRecord::Invalid,
        };
        let same_account = self.account.as_deref() == Some(account);
        if same_account && record == self.observed_record {
            return;
        }

        let now = Instant::now();
        let mut current = match &record {
            DiskRecord::Valid(record) => record.resume(now, wall_time_ms()),
            DiskRecord::Missing => Self::default(),
            DiskRecord::Invalid => {
                Self::with_delay(RETRY_AFTER_FAILURES, now, retry_delay(RETRY_AFTER_FAILURES))
            }
        };
        if same_account && record != DiskRecord::Missing {
            // A newer record can extend the in-process deadline. A clock change
            // cannot shorten a deadline this instance is already enforcing.
            current.retry_at = current.retry_at.max(self.retry_at);
        }
        current.account = Some(account.to_string());
        current.observed_record = record;
        *self = current;
    }

    pub(super) fn check(&self, now: Instant) -> Result<(), String> {
        if self.retry_at.is_some_and(|retry_at| now < retry_at) {
            return Err(RETRY_LATER.to_string());
        }
        Ok(())
    }

    pub(super) fn reject(&mut self, now: Instant) {
        self.failures = (self.failures + 1).min(MAX_FAILURES);
        let delay = retry_delay(self.failures);
        self.retry_at = (!delay.is_zero()).then(|| now + delay);
    }

    pub(super) fn persist(&mut self, directory: &Path, account: &str) -> io::Result<()> {
        let record = AttemptRecord {
            account: account.to_string(),
            failures: self.failures,
            recorded_at_ms: wall_time_ms(),
        };
        let mut pending = tempfile::NamedTempFile::new_in(directory)?;
        serde_json::to_writer(&mut pending, &record)?;
        pending.as_file().sync_all()?;
        pending.persist(directory.join(ATTEMPTS_FILE))?;
        self.observed_record = DiskRecord::Valid(record);
        Ok(())
    }

    pub(super) fn reset(&mut self) -> bool {
        let had_failures = self.failures > 0;
        self.failures = 0;
        self.retry_at = None;
        had_failures
    }

    pub(super) fn clear_record(&mut self, directory: &Path) -> io::Result<()> {
        match fs::remove_file(directory.join(ATTEMPTS_FILE)) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        self.observed_record = DiskRecord::Missing;
        Ok(())
    }

    fn with_delay(failures: u8, now: Instant, delay: Duration) -> Self {
        Self {
            failures,
            retry_at: (!delay.is_zero()).then(|| now + delay),
            ..Self::default()
        }
    }

    #[cfg(test)]
    pub(super) fn move_retry_to(&mut self, deadline: Instant) {
        assert!(self.retry_at.replace(deadline).is_some());
    }
}

pub(super) fn lock_attempts(directory: &Path) -> Result<File, String> {
    let path = directory.join(ATTEMPTS_LOCK_FILE);
    let error = "900CRM could not access the local app lock retry state.";
    if fs::symlink_metadata(&path).is_ok_and(|metadata| !metadata.is_file()) {
        return Err(error.to_string());
    }
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
        .map_err(|_| error)?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => Err(RETRY_LATER.to_string()),
        Err(TryLockError::Error(_)) => Err(error.to_string()),
    }
}

impl AttemptRecord {
    fn resume(&self, now: Instant, wall_ms: u64) -> AppLockAttempts {
        // A backward wall-clock adjustment can restore a full delay, never more.
        let elapsed = Duration::from_millis(wall_ms.saturating_sub(self.recorded_at_ms));
        let delay = retry_delay(self.failures).saturating_sub(elapsed);
        AppLockAttempts::with_delay(self.failures, now, delay)
    }
}

fn retry_delay(failures: u8) -> Duration {
    if failures < RETRY_AFTER_FAILURES {
        return Duration::ZERO;
    }
    let exponent = failures.min(MAX_FAILURES) - RETRY_AFTER_FAILURES;
    Duration::from_secs((1_u64 << exponent).min(MAX_DELAY_SECS))
}

fn read_attempt_record(path: &Path) -> io::Result<Option<AttemptRecord>> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => {}
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
        Ok(_) => return Err(io::Error::from(ErrorKind::InvalidData)),
    }
    let mut bytes = Vec::new();
    File::open(path)?
        .take(MAX_RECORD_LEN + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_RECORD_LEN {
        return Err(io::Error::from(ErrorKind::InvalidData));
    }
    let record: AttemptRecord = serde_json::from_slice(&bytes)?;
    if record.failures == 0 || record.failures > MAX_FAILURES {
        return Err(io::Error::from(ErrorKind::InvalidData));
    }
    Ok(Some(record))
}

fn wall_time_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .try_into()
        .unwrap_or(u64::MAX)
}

pub(super) struct StoredVerifier<'a> {
    text: &'a str,
    hash: Option<PasswordHash<'a>>,
}

impl<'a> StoredVerifier<'a> {
    pub(super) fn parse(text: &'a str) -> Result<Self, String> {
        if text.len() == 64 && text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Ok(Self { text, hash: None });
        }
        if text.len() > MAX_VERIFIER_LEN {
            return Err(KEYCHAIN_UNAVAILABLE.to_string());
        }

        let hash = PasswordHash::new(text).map_err(|_| KEYCHAIN_UNAVAILABLE)?;
        let mut salt_bytes = [0; SALT_LEN];
        let salt = hash
            .salt
            .and_then(|salt| salt.decode_b64(&mut salt_bytes).ok());
        // Validate the persisted work factors before they can allocate memory or CPU time.
        if hash.algorithm != Algorithm::Argon2id.ident()
            || hash.version != Some(Version::V0x13.into())
            || Params::try_from(&hash).ok().as_ref() != Some(&PARAMS)
            || salt.is_none_or(|salt| salt.len() != SALT_LEN)
        {
            return Err(KEYCHAIN_UNAVAILABLE.to_string());
        }
        Ok(Self {
            text,
            hash: Some(hash),
        })
    }

    pub(super) fn is_legacy(&self) -> bool {
        self.hash.is_none()
    }

    pub(super) fn matches(&self, account: &str, code: &str) -> Result<bool, String> {
        match &self.hash {
            None => {
                let received = legacy_verifier(account, code);
                Ok(bool::from(self.text.as_bytes().ct_eq(received.as_bytes())))
            }
            Some(expected) => match argon2id().verify_password(code.as_bytes(), expected) {
                Ok(()) => Ok(true),
                Err(PasswordHashError::Password) => Ok(false),
                Err(_) => Err(KEYCHAIN_UNAVAILABLE.to_string()),
            },
        }
    }
}

pub(super) fn new_verifier(code: &str) -> Result<Zeroizing<String>, String> {
    let error = "900CRM could not secure the app lock credential.";
    let mut random_salt = [0; SALT_LEN];
    OsRng.try_fill_bytes(&mut random_salt).map_err(|_| error)?;
    let salt = SaltString::encode_b64(&random_salt).map_err(|_| error)?;
    let hash = argon2id()
        .hash_password(code.as_bytes(), &salt)
        .map_err(|_| error)?;
    Ok(Zeroizing::new(hash.to_string()))
}

fn argon2id() -> Argon2<'static> {
    Argon2::new(Algorithm::Argon2id, Version::V0x13, PARAMS)
}

pub(super) fn legacy_verifier(account: &str, code: &str) -> Zeroizing<String> {
    let mut digest = Sha256::new();
    digest.update(account.as_bytes());
    digest.update(code.as_bytes());
    Zeroizing::new(format!("{:x}", digest.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_deadline_doubles_on_failures_and_saturates() {
        let mut attempts = AppLockAttempts::default();
        let start = Instant::now();
        let mut now = start;
        attempts.reject(now);
        attempts.reject(now);
        assert!(attempts.check(now).is_ok());

        for seconds in [1, 2, 4, 8, 16, 30, 30] {
            attempts.reject(now);
            assert!(attempts.check(now).is_err());
            now += Duration::from_secs(seconds);
            assert!(attempts.check(now - Duration::from_millis(1)).is_err());
            assert!(attempts.check(now).is_ok());
        }
        attempts.reset();
        assert!(attempts.check(start).is_ok());
        attempts.reject(now);
        assert!(attempts.check(now).is_ok());
    }

    #[test]
    fn restored_deadline_accounts_for_elapsed_time_and_clock_rollback() {
        let now = Instant::now();
        let record = AttemptRecord {
            account: "synthetic account".to_string(),
            failures: MAX_FAILURES,
            recorded_at_ms: 60_000,
        };
        let resumed = record.resume(now, 75_000);
        assert!(resumed.check(now + Duration::from_secs(14)).is_err());
        assert!(resumed.check(now + Duration::from_secs(15)).is_ok());
        assert!(record.resume(now, 120_000).check(now).is_ok());

        let rolled_back = record.resume(now, 30_000);
        assert!(rolled_back.check(now + Duration::from_secs(29)).is_err());
        assert!(rolled_back.check(now + Duration::from_secs(30)).is_ok());
    }

    #[test]
    fn retry_state_belongs_to_the_marker_account_that_recorded_it() {
        let directory = tempfile::tempdir().unwrap();
        let mut attempts = AppLockAttempts::default();
        attempts.reject(Instant::now());
        attempts.persist(directory.path(), "first account").unwrap();

        assert_eq!(
            AppLockAttempts::load(directory.path(), "first account").failures,
            1
        );
        assert_eq!(
            AppLockAttempts::load(directory.path(), "other account").failures,
            0
        );
    }
}
