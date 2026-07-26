use ed25519_dalek::{SigningKey, VerifyingKey};
use std::path::Path;

pub fn load_signing_key(path: &Path) -> Result<SigningKey, String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(path)
            .map_err(|error| format!("failed to inspect signing key file: {error}"))?
            .permissions()
            .mode();
        if mode & 0o077 != 0 {
            return Err("signing key file must not be accessible by group or other users".into());
        }
    }
    Ok(SigningKey::from_bytes(&read_hex_key(path)?))
}

pub fn load_verifying_key(path: &Path) -> Result<VerifyingKey, String> {
    VerifyingKey::from_bytes(&read_hex_key(path)?)
        .map_err(|error| format!("invalid Ed25519 public key: {error}"))
}

fn read_hex_key(path: &Path) -> Result<[u8; 32], String> {
    let metadata =
        std::fs::metadata(path).map_err(|error| format!("failed to inspect key file: {error}"))?;
    if metadata.len() > 256 {
        return Err("Ed25519 key file exceeds 256 bytes".into());
    }
    let value = std::fs::read_to_string(path)
        .map_err(|error| format!("failed to read key file: {error}"))?;
    let value = value.trim();
    if value.len() != 64 {
        return Err("Ed25519 key file must contain exactly 64 hexadecimal characters".into());
    }
    let mut bytes = [0_u8; 32];
    for (index, pair) in value.as_bytes().chunks_exact(2).enumerate() {
        bytes[index] = (decode_nibble(pair[0])? << 4) | decode_nibble(pair[1])?;
    }
    Ok(bytes)
}

fn decode_nibble(value: u8) -> Result<u8, String> {
    match value {
        b'0'..=b'9' => Ok(value - b'0'),
        b'a'..=b'f' => Ok(value - b'a' + 10),
        b'A'..=b'F' => Ok(value - b'A' + 10),
        _ => Err("Ed25519 key file contains a non-hexadecimal character".into()),
    }
}

pub fn encode_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}
