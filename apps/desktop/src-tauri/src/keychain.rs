use std::sync::{Arc, Mutex};

use keyring_core::api::CredentialStore;
use keyring_core::{Entry, Error};
use zeroize::Zeroizing;

pub(crate) const KEYCHAIN_UNAVAILABLE: &str = "keychain_unavailable";
const APP_LOCK_SERVICE: &str = "com.900labs.crm.app-lock.v1";

pub(crate) trait AppLockStore: Send + Sync {
    fn read_verifier(&self, account: &str) -> Result<Zeroizing<String>, String>;
    fn write_verifier(&self, account: &str, verifier: &str) -> Result<(), String>;
    fn delete_verifier(&self, account: &str) -> Result<(), String>;
}

#[derive(Default)]
pub(crate) struct SystemKeychain(Mutex<Option<Arc<CredentialStore>>>);

impl SystemKeychain {
    fn with_entry<T>(
        &self,
        account: &str,
        operation: impl FnOnce(Entry) -> keyring_core::Result<T>,
    ) -> Result<T, String> {
        let mut store = self.0.lock().map_err(|_| KEYCHAIN_UNAVAILABLE)?;
        if store.is_none() {
            *store = Some(platform_store().map_err(|_| KEYCHAIN_UNAVAILABLE)?);
        }
        let store_ref = store.as_ref().expect("credential store initialized");
        #[cfg(target_os = "windows")]
        let modifiers = std::collections::HashMap::from([("persistence", "local")]);
        #[cfg(target_os = "windows")]
        let modifiers = Some(&modifiers);
        #[cfg(not(target_os = "windows"))]
        let modifiers = None;
        store_ref
            .build(APP_LOCK_SERVICE, account, modifiers)
            .and_then(operation)
            .map_err(|_| {
                // Allow a later unlock to reconnect if the system store comes back.
                *store = None;
                KEYCHAIN_UNAVAILABLE.to_string()
            })
    }
}

impl AppLockStore for SystemKeychain {
    fn read_verifier(&self, account: &str) -> Result<Zeroizing<String>, String> {
        self.with_entry(account, |entry| entry.get_password().map(Zeroizing::new))
    }

    fn write_verifier(&self, account: &str, verifier: &str) -> Result<(), String> {
        self.with_entry(account, |entry| entry.set_password(verifier))
    }

    fn delete_verifier(&self, account: &str) -> Result<(), String> {
        self.with_entry(account, |entry| match entry.delete_credential() {
            Err(Error::NoEntry) => Ok(()),
            result => result,
        })
    }
}

#[cfg(target_os = "macos")]
fn platform_store() -> keyring_core::Result<Arc<CredentialStore>> {
    apple_native_keyring_store::keychain::Store::new().map(|store| store as Arc<CredentialStore>)
}

#[cfg(target_os = "windows")]
fn platform_store() -> keyring_core::Result<Arc<CredentialStore>> {
    windows_native_keyring_store::Store::new().map(|store| store as Arc<CredentialStore>)
}

#[cfg(target_os = "linux")]
fn platform_store() -> keyring_core::Result<Arc<CredentialStore>> {
    zbus_secret_service_keyring_store::Store::new().map(|store| store as Arc<CredentialStore>)
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn platform_store() -> keyring_core::Result<Arc<CredentialStore>> {
    Err(Error::NoDefaultStore)
}
