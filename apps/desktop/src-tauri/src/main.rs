// Prevents an additional console window from appearing on Windows in release mode.
// This attribute must appear on the very first line of main.rs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! 900CRM — Tauri v2 application entry point.
//!
//! This file is the Rust binary entry point. It delegates all logic to
//! the library crate (`ninehundredcrm_lib`), following the Tauri v2
//! recommended binary/library split pattern.
//!
//! # Responsibilities
//!
//! 1. Calls [`ninehundredcrm_lib::run`] which:
//!    - Initializes `env_logger` for structured logging.
//!    - Opens (or creates) the SQLite database.
//!    - Constructs the shared [`ninehundredcrm_lib::AppState`].
//!    - Registers all Tauri command handlers.
//!    - Boots the Tauri event loop.
//!
//! # Library crate split
//!
//! All business logic lives in `ninehundredcrm_lib` so it can be unit-tested
//! without starting a full Tauri application. This file is intentionally thin.
//!
//! # Logging
//!
//! Log level is controlled by the `RUST_LOG` environment variable.
//! In development builds the default level is `debug`; in release builds
//! it is `info`.
//!
//! ```sh
//! RUST_LOG=900crm=debug ./900CRM
//! RUST_LOG=trace ./900CRM   # verbose — includes all crate internals
//! ```

use ninehundredcrm_lib::run;

// Leave allocator policy to an administrator or a launcher that chose one.
#[cfg(any(test, all(target_os = "linux", target_env = "gnu")))]
fn allocator_override(key: &std::ffi::OsStr, value: &std::ffi::OsStr) -> bool {
    key.as_encoded_bytes().starts_with(b"MALLOC_")
        || (key == "GLIBC_TUNABLES"
            && value
                .as_encoded_bytes()
                .split(|&byte| byte == b':')
                .any(|setting| setting.starts_with(b"glibc.malloc.")))
}

fn main() {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    if !std::env::vars_os().any(|(key, value)| allocator_override(&key, &value)) {
        // Avoid retaining large temporary buffers as glibc raises its adaptive
        // mmap threshold. This affects only the desktop process.
        // SAFETY: set a supported integer parameter before starting any workers.
        // A rejected hint leaves normal allocation behavior in place.
        unsafe { libc::mallopt(libc::M_MMAP_THRESHOLD, 256 * 1024) };
    }
    run();
}

#[cfg(test)]
mod tests {
    use super::allocator_override;
    use std::ffi::OsStr;

    #[test]
    fn respects_existing_allocator_settings() {
        let configured =
            |key: &str, value: &str| allocator_override(OsStr::new(key), OsStr::new(value));
        assert!(configured("MALLOC_MMAP_THRESHOLD_", "131072"));
        assert!(configured(
            "GLIBC_TUNABLES",
            "glibc.cpu.hwcaps=-AVX:glibc.malloc.trim_threshold=0"
        ));
        assert!(!configured("GLIBC_TUNABLES", "glibc.cpu.hwcaps=-AVX"));
        assert!(!configured("LANG", "C.UTF-8"));
    }
}
