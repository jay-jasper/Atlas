use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Component, Path};

#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    pub manifest_version: u32,
    #[serde(default, rename = "resource")]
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
    let mut localization_keys = HashSet::new();
    let mut resource_ids = HashSet::new();
    let resources: HashMap<&str, &ResourceRecord> = manifest
        .resources
        .iter()
        .map(|resource| (resource.id.as_str(), resource))
        .collect();

    for resource in &manifest.resources {
        if !resource_ids.insert(resource.id.as_str()) {
            errors.push(format!("duplicate resource id: {}", resource.id));
        }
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
        for key in [&tool.title_key, &tool.summary_key] {
            if !localization_keys.insert(key.as_str()) {
                errors.push(format!("duplicate localization key: {key}"));
            }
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

    let actual_ids = manifest
        .tools
        .iter()
        .map(|tool| tool.id.as_str())
        .collect::<Vec<_>>();
    let mut sorted_ids = actual_ids.clone();
    sorted_ids.sort_unstable();
    if actual_ids != sorted_ids {
        errors.push("tool records must be sorted by id".into());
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

#[derive(Debug, Parser)]
#[command(name = "tool-catalog-gen")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    Generate {
        #[arg(long)]
        manifest: std::path::PathBuf,
        #[arg(long)]
        repo_root: std::path::PathBuf,
    },
    Check {
        #[arg(long)]
        manifest: std::path::PathBuf,
        #[arg(long)]
        repo_root: std::path::PathBuf,
    },
}

pub fn run() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Command::Generate {
            manifest,
            repo_root,
        } => generate(&manifest, &repo_root),
        Command::Check {
            manifest,
            repo_root,
        } => check(&manifest, &repo_root),
    }
}

pub fn generate(manifest_path: &Path, repo_root: &Path) -> Result<()> {
    let manifest = load_manifest(manifest_path)?;
    validate(&manifest, repo_root).map_err(|errors| anyhow::anyhow!(errors.join("\n")))?;
    for (relative_path, contents) in render_outputs(&manifest, repo_root)? {
        atomic_write(&repo_root.join(relative_path), &contents)?;
    }
    Ok(())
}

pub fn check(manifest_path: &Path, repo_root: &Path) -> Result<()> {
    let manifest = load_manifest(manifest_path)?;
    validate(&manifest, repo_root).map_err(|errors| anyhow::anyhow!(errors.join("\n")))?;
    let mut stale = Vec::new();
    for (relative_path, expected) in render_outputs(&manifest, repo_root)? {
        let path = repo_root.join(&relative_path);
        match std::fs::read_to_string(&path) {
            Ok(actual) if normalize_newlines(&actual) == expected => {}
            _ => stale.push(relative_path),
        }
    }
    if stale.is_empty() {
        Ok(())
    } else {
        anyhow::bail!("generated files are stale:\n{}", stale.join("\n"))
    }
}

fn render_outputs(manifest: &Manifest, repo_root: &Path) -> Result<BTreeMap<String, String>> {
    let mut outputs = BTreeMap::new();
    outputs.insert(
        "crates/atlas-core/src/generated_features.rs".into(),
        render_rust_features(manifest),
    );
    outputs.insert(
        "platforms/macos/Atlas/AtlasModule.swift".into(),
        render_atlas_module(manifest),
    );
    outputs.insert(
        "platforms/macos/Atlas/Tools/GeneratedToolCatalog.swift".into(),
        render_swift_catalog(manifest),
    );
    outputs.insert(
        "platforms/macos/Atlas/Tools/GeneratedResourceCatalog.swift".into(),
        render_resource_catalog(manifest),
    );
    outputs.insert(
        "platforms/macos/Atlas/Tools/ToolSection.swift".into(),
        render_tool_sections(manifest),
    );
    outputs.insert(
        "platforms/macos/Atlas/Resources/Localizable.xcstrings".into(),
        render_string_catalog(manifest, repo_root)?,
    );
    outputs.insert(
        "docs/release/tool-readiness-matrix.md".into(),
        render_readiness_matrix(manifest),
    );
    Ok(outputs)
}

fn render_rust_features(manifest: &Manifest) -> String {
    let mut output = String::from(
        "// Generated by tool-catalog-gen. Do not edit.\n\
use crate::features::Edition;\n\n\
#[derive(Debug, Clone, Copy)]\n\
pub struct FeatureDefinition {\n    pub id: &'static str,\n    pub required_edition: Edition,\n}\n\n\
pub const FEATURE_DEFINITIONS: &[FeatureDefinition] = &[\n",
    );
    for tool in &manifest.tools {
        output.push_str(&format!(
            "    FeatureDefinition {{\n        id: {:?},\n        required_edition: Edition::{},\n    }},\n",
            tool.id,
            rust_edition(&tool.edition)
        ));
    }
    output.push_str("];\n");
    output
}

fn render_atlas_module(manifest: &Manifest) -> String {
    let mut output =
        String::from("// Generated by tool-catalog-gen. Do not edit.\nimport Foundation\n\n");
    output.push_str("enum AtlasModule: String, CaseIterable, Identifiable {\n");
    for tool in &manifest.tools {
        if tool.swift_case == tool.id {
            output.push_str(&format!("    case {}\n", tool.swift_case));
        } else {
            output.push_str(&format!("    case {} = {:?}\n", tool.swift_case, tool.id));
        }
    }
    output.push_str(
        "\n    var id: String { rawValue }\n\
         \n    var featureName: String { rawValue }\n\
         \n    var title: String {\n\
         \tOfficialToolCatalog.tool(for: rawValue)?.localizedTitle(locale: Locale(identifier: \"en\")) ?? rawValue\n\
         \t}\n\
         \n    var localizedTitle: String {\n\
         \tOfficialToolCatalog.tool(for: rawValue)?.title ?? rawValue\n\
         \t}\n\
         }\n",
    );
    output
}

fn render_swift_catalog(manifest: &Manifest) -> String {
    let mut output = String::from(
        "// Generated by tool-catalog-gen. Do not edit.\nimport Foundation\n\n\
         enum OfficialToolCatalog {\n\
         \tstatic let all: [OfficialTool] = [\n",
    );
    for tool in &manifest.tools {
        output.push_str("        OfficialTool(\n");
        output.push_str(&format!("            module: .{},\n", tool.swift_case));
        output.push_str(&format!(
            "            titleKey: {:?},\n            titleZh: {:?},\n            titleEn: {:?},\n            summaryKey: {:?},\n            summaryZh: {:?},\n            summaryEn: {:?},\n",
            tool.title_key,
            tool.title_zh,
            tool.title_en,
            tool.summary_key,
            tool.summary_zh,
            tool.summary_en
        ));
        output.push_str(&format!(
            "            category: .{},\n            icon: {:?},\n",
            tool.category, tool.icon
        ));
        output.push_str(&format!(
            "            permissions: {},\n",
            swift_cases(&tool.permissions)
        ));
        output.push_str(&format!(
            "            settingsSection: {},\n",
            tool.settings_section
                .as_ref()
                .map(|value| format!(".{value}"))
                .unwrap_or_else(|| "nil".into())
        ));
        output.push_str(&format!(
            "            resourceIDs: {},\n",
            swift_strings(&tool.resources)
        ));
        output.push_str(&format!(
            "            settingsLocations: {},\n",
            swift_locations(&tool.settings_locations)
        ));
        output.push_str(&format!(
            "            dataLocations: {},\n",
            swift_locations(&tool.data_locations)
        ));
        output.push_str(&format!(
            "            readiness: .{},\n",
            swift_readiness(tool.readiness)
        ));
        output.push_str(&format!(
            "            runtimeBinding: {},\n            settingsBinding: {},\n",
            swift_optional_string(tool.runtime_binding.as_deref()),
            swift_optional_string(tool.settings_binding.as_deref())
        ));
        output.push_str(&format!(
            "            knownLimitationsKey: {},\n            knownLimitationsZh: {},\n            knownLimitationsEn: {}\n",
            swift_optional_string(tool.known_limitations_key.as_deref()),
            swift_optional_string(tool.known_limitations_zh.as_deref()),
            swift_optional_string(tool.known_limitations_en.as_deref())
        ));
        output.push_str("        ),\n");
    }
    output.push_str(
        "    ]\n\n\
         \tprivate static let index = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })\n\
         \n    static let releaseTools = all.filter { $0.readiness == .releaseReady }\n\
         \n    static func tool(for featureName: String) -> OfficialTool? { index[featureName] }\n\
         \n    static func tools(for audience: ToolCatalogAudience) -> [OfficialTool] {\n\
         \t\tswitch audience {\n\
         \t\tcase .debug: all\n\
         \t\tcase .release: releaseTools\n\
         \t\t}\n\
         \t}\n\
         }\n",
    );
    output
}

fn render_resource_catalog(manifest: &Manifest) -> String {
    let mut output = String::from(
        "// Generated by tool-catalog-gen. Do not edit.\nimport Foundation\n\n\
         enum GeneratedResourceCatalog {\n\
         \tstatic let all: [ResourcePackDescriptor] = [\n",
    );
    for resource in &manifest.resources {
        output.push_str(&format!(
            "        ResourcePackDescriptor(id: {:?}, version: {:?}, url: URL(string: {:?})!, fileName: {:?}, sizeBytes: {}, sha256: {:?}),\n",
            resource.id,
            resource.version,
            resource.url,
            resource.file_name,
            resource.size_bytes,
            resource.sha256
        ));
    }
    output.push_str(
        "    ]\n\
         \n    private static let index = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })\n\
         \n    static func resource(for id: String) -> ResourcePackDescriptor? { index[id] }\n\
         }\n",
    );
    output
}

fn render_tool_sections(manifest: &Manifest) -> String {
    let mut sections = Vec::<(&str, &ToolRecord)>::new();
    let mut seen = HashSet::new();
    for tool in &manifest.tools {
        if let Some(section) = tool.settings_section.as_deref() {
            if seen.insert(section) {
                sections.push((section, tool));
            }
        }
    }
    let mut output = String::from(
        "// Generated by tool-catalog-gen. Do not edit.\nimport Foundation\nimport SwiftUI\n\n\
         enum ToolSection: Hashable, CaseIterable {\n",
    );
    for (section, _) in &sections {
        output.push_str(&format!("    case {section}\n"));
    }
    output.push_str(
        "}\n\nextension ToolSection {\n\
         \tstatic func section(forFeatureName name: String) -> ToolSection? {\n\
         \t\tallCases.first { $0.module.featureName == name }\n\
         \t}\n\
         \n    var tabs: [ShellToolTab] {\n\
         \t\tswitch self {\n\
         \t\tcase .screenshot: [.overview, .library, .settings, .translation]\n\
         \t\tcase .translation: [.overview, .settings]\n\
         \t\tdefault: [.overview, .settings]\n\
         \t\t}\n\
         \t}\n\
         \n    var module: AtlasModule {\n\
         \t\tswitch self {\n",
    );
    for (section, tool) in &sections {
        output.push_str(&format!("        case .{section}: .{}\n", tool.swift_case));
    }
    output.push_str("        }\n    }\n}\n");
    output
}

fn render_string_catalog(manifest: &Manifest, repo_root: &Path) -> Result<String> {
    let path = repo_root.join("platforms/macos/Atlas/Resources/Localizable.xcstrings");
    let mut root = match std::fs::read_to_string(path) {
        Ok(contents) => serde_json::from_str::<Value>(&contents)?,
        Err(_) => json!({"sourceLanguage": "en", "strings": {}, "version": "1.0"}),
    };
    let strings = root
        .as_object_mut()
        .context("String Catalog root must be an object")?
        .entry("strings")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .context("String Catalog strings must be an object")?;
    strings.retain(|key, _| !key.starts_with("tool."));
    for tool in &manifest.tools {
        insert_localization(strings, &tool.title_key, &tool.title_en, &tool.title_zh);
        insert_localization(
            strings,
            &tool.summary_key,
            &tool.summary_en,
            &tool.summary_zh,
        );
        if let (Some(key), Some(en), Some(zh)) = (
            tool.known_limitations_key.as_deref(),
            tool.known_limitations_en.as_deref(),
            tool.known_limitations_zh.as_deref(),
        ) {
            insert_localization(strings, key, en, zh);
        }
    }
    let sorted = strings
        .iter()
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect::<BTreeMap<_, _>>();
    *strings = sorted.into_iter().collect();
    Ok(format!("{}\n", serde_json::to_string_pretty(&root)?))
}

fn insert_localization(strings: &mut Map<String, Value>, key: &str, en: &str, zh: &str) {
    strings.insert(
        key.into(),
        json!({
            "localizations": {
                "en": {"stringUnit": {"state": "translated", "value": en}},
                "zh-Hans": {"stringUnit": {"state": "translated", "value": zh}}
            }
        }),
    );
}

fn render_readiness_matrix(manifest: &Manifest) -> String {
    let mut output = String::from(
        "# Tool Readiness Matrix\n\n\
         Generated from `config/tools.toml`. `Missing` is an explicit audited gap; \
         `NotRequired:` records an inapplicable dimension with its reason.\n\n\
         | Tool | Status | Production implementation | Core workflow | Settings | Permissions | Resources | Background work | Errors | Localization | Tests | Known limitations |\n\
         |---|---|---|---|---|---|---|---|---|---|---|---|\n",
    );
    for tool in &manifest.tools {
        let evidence = tool.evidence.entries();
        let limitation = tool.known_limitations_en.as_deref().unwrap_or("Missing");
        output.push_str(&format!(
            "| `{}` | `{}` | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} |\n",
            tool.id,
            readiness_text(tool.readiness),
            matrix_cell(evidence[0].1),
            matrix_cell(evidence[1].1),
            matrix_cell(evidence[2].1),
            matrix_cell(evidence[3].1),
            matrix_cell(evidence[4].1),
            matrix_cell(evidence[5].1),
            matrix_cell(evidence[6].1),
            matrix_cell(evidence[7].1),
            matrix_cell(evidence[8].1),
            matrix_cell(limitation)
        ));
    }
    output
}

fn atomic_write(path: &Path, contents: &str) -> Result<()> {
    if path
        .parent()
        .is_some_and(|parent| !parent.as_os_str().is_empty())
    {
        std::fs::create_dir_all(path.parent().expect("checked parent"))?;
    }
    let temporary = path.with_extension(format!(
        "{}.tmp",
        path.extension()
            .and_then(|extension| extension.to_str())
            .unwrap_or_default()
    ));
    std::fs::write(&temporary, contents)?;
    std::fs::rename(&temporary, path)?;
    Ok(())
}

fn normalize_newlines(value: &str) -> String {
    value.replace("\r\n", "\n")
}

fn rust_edition(value: &str) -> &'static str {
    match value {
        "pro" => "Pro",
        "community" => "Community",
        _ => "Free",
    }
}

fn swift_readiness(value: Readiness) -> &'static str {
    match value {
        Readiness::Draft => "draft",
        Readiness::Functional => "functional",
        Readiness::ReleaseCandidate => "releaseCandidate",
        Readiness::ReleaseReady => "releaseReady",
    }
}

fn readiness_text(value: Readiness) -> &'static str {
    swift_readiness(value)
}

fn swift_cases(values: &[String]) -> String {
    format!(
        "[{}]",
        values
            .iter()
            .map(|value| format!(".{value}"))
            .collect::<Vec<_>>()
            .join(", ")
    )
}

fn swift_strings(values: &[String]) -> String {
    format!(
        "[{}]",
        values
            .iter()
            .map(|value| format!("{value:?}"))
            .collect::<Vec<_>>()
            .join(", ")
    )
}

fn swift_optional_string(value: Option<&str>) -> String {
    value
        .map(|value| format!("{value:?}"))
        .unwrap_or_else(|| "nil".into())
}

fn swift_locations(values: &[String]) -> String {
    format!(
        "[{}]",
        values
            .iter()
            .map(|location| {
                let (kind, value) = location.split_once(':').expect("validated location");
                match kind {
                    "defaults" => format!(".defaultsPrefix({value:?})"),
                    "directory" => format!(".directory(relativePath: {value:?})"),
                    "file" => format!(".file(relativePath: {value:?})"),
                    "keychain" => format!(".keychain(service: {value:?})"),
                    _ => unreachable!("validated location"),
                }
            })
            .collect::<Vec<_>>()
            .join(", ")
    )
}

fn matrix_cell(value: &str) -> String {
    let value = if value.trim().is_empty() {
        "Missing"
    } else {
        value
    };
    value.replace('|', "\\|")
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

    #[test]
    fn generation_is_deterministic_and_check_detects_drift() {
        let root = tempfile::tempdir().unwrap();
        let manifest_path = root.path().join("tools.toml");
        std::fs::write(
            &manifest_path,
            r#"
manifest_version = 1

[[tool]]
id = "monitoring"
swift_case = "monitoring"
title_key = "tool.monitoring.title"
title_zh = "系统监控"
title_en = "Monitoring"
summary_key = "tool.monitoring.summary"
summary_zh = "系统指标"
summary_en = "System metrics"
category = "systemMonitor"
icon = "gauge"
edition = "free"
min_macos = "14.0"
readiness = "draft"
"#,
        )
        .unwrap();

        generate(&manifest_path, root.path()).unwrap();
        check(&manifest_path, root.path()).unwrap();

        let generated = root
            .path()
            .join("platforms/macos/Atlas/Tools/GeneratedToolCatalog.swift");
        std::fs::write(generated, "stale").unwrap();
        assert!(check(&manifest_path, root.path())
            .unwrap_err()
            .to_string()
            .contains("GeneratedToolCatalog.swift"));
    }
}
