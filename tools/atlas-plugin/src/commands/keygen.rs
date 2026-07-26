use ed25519_dalek::SigningKey;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;

use super::keys;

pub fn run(signing_key_path: &Path, public_key_path: &Path) -> Result<(), String> {
    if signing_key_path == public_key_path {
        return Err("signing-key and public-key paths must be different".into());
    }
    if signing_key_path.exists() || public_key_path.exists() {
        return Err("keygen refuses to overwrite an existing key file".into());
    }

    let mut seed = [0_u8; 32];
    getrandom::fill(&mut seed).map_err(|error| format!("key generation failed: {error}"))?;
    let signing_key = SigningKey::from_bytes(&seed);
    let encoded_signing_key = keys::encode_hex(&seed);
    seed.fill(0);
    write_new(signing_key_path, &encoded_signing_key, true)?;
    if let Err(error) = write_new(
        public_key_path,
        &keys::encode_hex(signing_key.verifying_key().as_bytes()),
        false,
    ) {
        let _ = std::fs::remove_file(signing_key_path);
        return Err(error);
    }

    println!("signing key: {}", signing_key_path.display());
    println!("public key: {}", public_key_path.display());
    Ok(())
}

fn write_new(path: &Path, value: &str, private: bool) -> Result<(), String> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(if private { 0o600 } else { 0o644 });
    }
    let mut file = options
        .open(path)
        .map_err(|error| format!("failed to create key file: {error}"))?;
    writeln!(file, "{value}").map_err(|error| format!("failed to write key file: {error}"))
}
