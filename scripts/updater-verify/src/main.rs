use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{Error as MinisignError, PublicKey, Signature};
use std::{
    env,
    error::Error,
    fs::{self, File},
    io::{BufRead, BufReader},
    path::Path,
    process::ExitCode,
};

fn main() -> ExitCode {
    match verify() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

fn verify() -> Result<(), Box<dyn Error>> {
    let mut args = env::args().skip(1);
    let key = args.next().ok_or("Missing Tauri updater public key")?;
    let public_key = PublicKey::decode(&decode_envelope(&key)?)
        .map_err(|error| format!("Invalid Tauri updater public key: {error}"))?;

    while let Some(package) = args.next() {
        let signature = args.next().ok_or("Missing package signature")?;
        let path = Path::new(&package);
        let name = path.file_name().unwrap_or(path.as_os_str());
        verify_package(&public_key, path, &signature).map_err(|error| {
            format!(
                "Updater signature verification failed for {}: {error}",
                name.to_string_lossy()
            )
        })?;
    }

    Ok(())
}

fn decode_envelope(encoded: &str) -> Result<String, Box<dyn Error>> {
    Ok(String::from_utf8(STANDARD.decode(encoded)?)?)
}

fn verify_package(
    public_key: &PublicKey,
    package: &Path,
    encoded_signature: &str,
) -> Result<(), Box<dyn Error>> {
    let signature = Signature::decode(&decode_envelope(encoded_signature)?)?;
    let mut verifier = match public_key.verify_stream(&signature) {
        Ok(verifier) => verifier,
        // The application's updater also accepts the older, non-prehashed format.
        Err(MinisignError::UnsupportedLegacyMode) => {
            return Ok(public_key.verify(&fs::read(package)?, &signature, true)?);
        }
        Err(error) => return Err(error.into()),
    };

    let mut reader = BufReader::with_capacity(64 * 1024, File::open(package)?);
    loop {
        let buffer = reader.fill_buf()?;
        if buffer.is_empty() {
            break;
        }
        verifier.update(buffer);
        let length = buffer.len();
        reader.consume(length);
    }
    Ok(verifier.finalize()?)
}
