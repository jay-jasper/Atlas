use atlas_plugin_package::{verify_archive, PackageLimits, TrustTier, TrustedKeyStore};
use std::fs::File;
use std::path::Path;

use super::keys;

pub fn run(
    package: &Path,
    trusted_public_key: Option<&Path>,
    key_id: Option<&str>,
) -> Result<(), String> {
    let mut trusted_keys = TrustedKeyStore::default();
    match (trusted_public_key, key_id) {
        (Some(path), Some(key_id)) => {
            trusted_keys.insert(key_id, keys::load_verifying_key(path)?, TrustTier::Verified);
        }
        (None, None) => {}
        _ => return Err("trusted public key and key id must be provided together".into()),
    }
    let file = File::open(package).map_err(|error| error.to_string())?;
    let verified = verify_archive(file, &PackageLimits::default(), &trusted_keys)
        .map_err(|error| error.to_string())?;
    println!(
        "verified {} {} trust={}",
        verified.manifest().id,
        verified.root().to_hex(),
        trust_label(verified.trust_tier()),
    );
    Ok(())
}

fn trust_label(trust: TrustTier) -> &'static str {
    match trust {
        TrustTier::Untrusted => "untrusted",
        TrustTier::Sideloaded => "sideloaded",
        TrustTier::Verified => "verified",
        TrustTier::HubReviewed => "hub-reviewed",
        TrustTier::DeveloperMode => "developer-mode",
    }
}
