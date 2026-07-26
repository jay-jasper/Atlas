use atlas_plugin_builder::Builder;
use atlas_plugin_package::{sign_archive, PackageLimits};
use std::io::Cursor;
use std::path::Path;

use super::keys;

pub fn run(
    extension: &Path,
    output: &Path,
    signing_key: Option<&Path>,
    key_id: Option<&str>,
) -> Result<(), String> {
    let artifact = Builder::default()
        .build(extension)
        .map_err(|error| error.to_string())?;
    let bytes = match (signing_key, key_id) {
        (Some(path), Some(key_id)) => {
            let signing_key = keys::load_signing_key(path)?;
            sign_archive(
                Cursor::new(artifact.bytes()),
                &PackageLimits::default(),
                key_id,
                &signing_key,
            )
            .map_err(|error| error.to_string())?
        }
        (None, None) => artifact.bytes().to_vec(),
        _ => return Err("signing key and key id must be provided together".into()),
    };
    std::fs::write(output, bytes).map_err(|error| error.to_string())?;
    println!("{}", output.display());
    if let Some(key_id) = key_id {
        println!("signed key_id={key_id}");
    }
    Ok(())
}
