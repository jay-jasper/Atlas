use anyhow::{Context, Result};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path};

#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    pub manifest_version: u32,
    #[serde(default)]
    pub resources: Vec<ResourceRecord>,
    #[serde(rename = "tool")]
    pub tools: Vec<ToolRecord>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ResourceRecord {
    pub id: String,
    pub version: String,
    pub url: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ToolRecord {
    pub id: String,
    pub swift_case: String,
    pub title_key: String,
    pub title_zh: String,
    pub title_en: String,
    pub summary_key: String,
    pub summary_zh: String,
    pub summary_en: String,
    pub category: String,
    pub icon: String,
    pub edition: String,
    pub min_macos: String,
    pub readiness: Readiness,
    pub runtime_binding: Option<String>,
    pub settings_binding: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    pub settings_section: Option<String>,
    #[serde(default)]
    pub resources: Vec<String>,
    #[serde(default)]
    pub settings_locations: Vec<String>,
    #[serde(default)]
    pub data_locations: Vec<String>,
    pub known_limitations_key: Option<String>,
    pub known_limitations_zh: Option<String>,
    pub known_limitations_en: Option<String>,
    #[serde(default)]
    pub evidence: EvidenceRecord,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct EvidenceRecord {
    pub production: String,
    pub core_workflow: String,
    pub settings: String,
    pub permissions: String,
    pub resources: String,
    pub background_work: String,
    pub errors: String,
    pub localization: String,
    pub tests: String,
}

impl EvidenceRecord {
    fn entries(&self) -> [(&'static str, &str); 9] {
        [
            ("production", &self.production),
            ("core_workflow", &self.core_workflow),
            ("settings", &self.settings),
            ("permissions", &self.permissions),
            ("resources", &self.resources),
            ("background_work", &self.background_work),
            ("errors", &self.errors),
            ("localization", &self.localization),
            ("tests", &self.tests),
        ]
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Readiness {
    Draft,
    Functional,
    ReleaseCandidate,
    ReleaseReady,
}

pub fn load_manifest(path: impl AsRef<Path>) -> Result<Manifest> {
    let path = path.as_ref();
    let contents =
        std::fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    toml::from_str(&contents).with_context(|| format!("parse {}", path.display()))
}

pub fn validate(
    manifest: &Manifest,
    repo_root: impl AsRef<Path>,
) -> std::result::Result<(), Vec<String>> {
    let repo_root = repo_root.as_ref();
    let mut errors = Vec::new();
    if manifest.manifest_version != 1 {
        errors.push(format!(
            "unsupported manifest_version: {}",
            manifest.manifest_version
        ));
    }

    let mut ids = HashSet::new();
    let mut swift_cases = HashSet::new();
    let resources: HashMap<&str, &ResourceRecord> = manifest
        .resources
        .iter()
        .map(|resource| (resource.id.as_str(), resource))
        .collect();

    for resource in &manifest.resources {
        if !resource.url.starts_with("https://") {
            errors.push(format!("resource {} URL must use HTTPS", resource.id));
        }
        if resource.sha256.len() != 64
            || !resource
                .sha256
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        {
            errors.push(format!(
                "resource {} has invalid lowercase SHA-256",
                resource.id
            ));
        }
        validate_relative_path(&resource.file_name, &mut errors);
        if resource.size_bytes == 0 {
            errors.push(format!("resource {} has zero size", resource.id));
        }
        if resource.version.trim().is_empty() {
            errors.push(format!("resource {} has empty version", resource.id));
        }
    }

    for tool in &manifest.tools {
        if !ids.insert(tool.id.as_str()) {
            errors.push(format!("duplicate tool id: {}", tool.id));
        }
        if !swift_cases.insert(tool.swift_case.as_str()) {
            errors.push(format!("duplicate Swift case: {}", tool.swift_case));
        }
        if tool.id.is_empty()
            || !tool
                .id
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        {
            errors.push(format!("invalid tool id: {}", tool.id));
        }
        for (field, value) in [
            ("title_key", tool.title_key.as_str()),
            ("title_zh", tool.title_zh.as_str()),
            ("title_en", tool.title_en.as_str()),
            ("summary_key", tool.summary_key.as_str()),
            ("summary_zh", tool.summary_zh.as_str()),
            ("summary_en", tool.summary_en.as_str()),
            ("category", tool.category.as_str()),
            ("icon", tool.icon.as_str()),
            ("edition", tool.edition.as_str()),
            ("min_macos", tool.min_macos.as_str()),
        ] {
            if value.trim().is_empty() {
                errors.push(format!("tool {} has empty {}", tool.id, field));
            }
        }
        if tool.readiness == Readiness::ReleaseReady
            && (tool.runtime_binding.is_none() || tool.settings_binding.is_none())
        {
            errors.push(format!(
                "releaseReady tool {} requires runtime_binding and settings_binding",
                tool.id
            ));
        }
        for resource_id in &tool.resources {
            if !resources.contains_key(resource_id.as_str()) {
                errors.push(format!(
                    "tool {} references missing resource {}",
                    tool.id, resource_id
                ));
            }
        }
        for location in tool
            .settings_locations
            .iter()
            .chain(tool.data_locations.iter())
        {
            validate_location(location, &mut errors);
        }

        let mut missing_evidence = false;
        for (field, evidence) in tool.evidence.entries() {
            match evidence.trim() {
                "" | "Missing" => missing_evidence = true,
                value if value.starts_with("NotRequired:") => {
                    if value.trim_start_matches("NotRequired:").trim().is_empty() {
                        errors.push(format!(
                            "tool {} evidence {} has empty NotRequired reason",
                            tool.id, field
                        ));
                    }
                }
                value => validate_evidence_path(&tool.id, field, value, repo_root, &mut errors),
            }
        }
        if missing_evidence && tool.readiness != Readiness::Draft {
            errors.push(format!(
                "tool {} must be draft while required evidence is Missing",
                tool.id
            ));
        }

        let limitation_values = [
            tool.known_limitations_key.as_deref(),
            tool.known_limitations_zh.as_deref(),
            tool.known_limitations_en.as_deref(),
        ];
        let limitation_count = limitation_values
            .iter()
            .filter(|value| value.is_some())
            .count();
        if limitation_count != 0 && limitation_count != limitation_values.len() {
            errors.push(format!(
                "tool {} known limitation requires key, Chinese, and English",
                tool.id
            ));
        }
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

fn validate_location(location: &str, errors: &mut Vec<String>) {
    let Some((kind, value)) = location.split_once(':') else {
        errors.push(format!("invalid data location: {location}"));
        return;
    };
    match kind {
        "defaults" => {
            if value.trim().is_empty() {
                errors.push(format!("empty defaults prefix: {location}"));
            }
        }
        "directory" | "file" => validate_relative_path(value, errors),
        "keychain" => {
            if !value.starts_with("ai.atlas.") {
                errors.push(format!("foreign Keychain service: {value}"));
            }
        }
        _ => errors.push(format!("unsupported data location: {location}")),
    }
}

fn validate_relative_path(value: &str, errors: &mut Vec<String>) {
    let path = Path::new(value);
    let safe = !value.trim().is_empty()
        && !path.is_absolute()
        && path
            .components()
            .all(|component| matches!(component, Component::Normal(_)));
    if !safe {
        errors.push(format!("unsafe relative path: {value}"));
    }
}

fn validate_evidence_path(
    tool_id: &str,
    field: &str,
    evidence: &str,
    repo_root: &Path,
    errors: &mut Vec<String>,
) {
    let Some((path, symbol)) = evidence.split_once('#') else {
        errors.push(format!(
            "tool {tool_id} evidence {field} must use path#symbol"
        ));
        return;
    };
    if symbol.trim().is_empty() {
        errors.push(format!("tool {tool_id} evidence {field} has empty symbol"));
    }
    validate_relative_path(path, errors);
    if !repo_root.join(path).exists() {
        errors.push(format!(
            "tool {tool_id} evidence {field} path does not exist: {path}"
        ));
    }
}

pub fn run() -> Result<()> {
    anyhow::bail!("generation commands are implemented in Task 3")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_duplicate_ids_and_unsafe_locations() {
        let input = r#"
manifest_version = 1

[[tool]]
id = "screenshot"
swift_case = "screenshot"
title_key = "tool.screenshot.title"
title_zh = "截图"
title_en = "Screenshot"
summary_key = "tool.screenshot.summary"
summary_zh = "截图"
summary_en = "Capture"
category = "captureRecording"
icon = "camera"
edition = "free"
min_macos = "14.0"
readiness = "draft"
settings_locations = ["directory:../escape"]

[[tool]]
id = "screenshot"
swift_case = "screenshot"
title_key = "tool.screenshot.title"
title_zh = "截图"
title_en = "Screenshot"
summary_key = "tool.screenshot.summary"
summary_zh = "截图"
summary_en = "Capture"
category = "captureRecording"
icon = "camera"
edition = "free"
min_macos = "14.0"
readiness = "draft"
"#;
        let manifest: Manifest = toml::from_str(input).unwrap();
        let errors = validate(&manifest, "../..").unwrap_err().join("\n");
        assert!(errors.contains("duplicate tool id: screenshot"));
        assert!(errors.contains("unsafe relative path: ../escape"));
    }

    #[test]
    fn production_manifest_has_no_plugins_tool() {
        let manifest = load_manifest("../../config/tools.toml").unwrap();
        validate(&manifest, "../..").unwrap();
        assert!(!manifest.tools.iter().any(|tool| tool.id == "plugins"));
        assert_eq!(manifest.tools.len(), 61);
    }
}
