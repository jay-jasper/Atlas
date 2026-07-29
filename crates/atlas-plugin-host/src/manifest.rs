//! Parsing and validation of `plugin.toml` manifests for both plugin tracks.

use crate::broker::{BrokerError, CapabilityGrant, CapabilityId, CapabilityTarget};
use serde::{Deserialize, Serialize};

pub use atlas_plugin_package::PluginManifestV2;

/// Which runtime track a plugin uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum RuntimeKind {
    /// Track A — wasmtime + WIT component model.
    #[default]
    Wasm,
    /// Track B — Model Context Protocol subprocess.
    Mcp,
    /// Track C — embedded, sandboxed QuickJS runtime.
    Js,
}

/// Runtime configuration. For MCP plugins, `command`/`args` launch the server.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Default)]
pub struct Runtime {
    #[serde(rename = "type", default)]
    pub kind: RuntimeKind,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
}

/// Declared capabilities a plugin requests; enforced at the host API boundary.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Capabilities {
    /// P0 target-scoped capability declarations. Legacy fields below are
    /// accepted only as a migration adapter.
    #[serde(default, alias = "grants")]
    pub requested: Vec<String>,
    /// Allowed network hosts (exact host match). Empty = no network.
    #[serde(default)]
    pub network: Vec<String>,
    #[serde(default)]
    pub storage: bool,
    #[serde(default)]
    pub clipboard: bool,
    /// Removed capabilities. Parsed only so that manifests still declaring them
    /// fail loudly instead of silently installing without the capability.
    #[serde(default, rename = "webview")]
    pub legacy_webview: Option<bool>,
    #[serde(default, rename = "webview_bridge")]
    pub legacy_webview_bridge: Option<bool>,
    /// For MCP plugins: the tool names the plugin exposes.
    #[serde(default)]
    pub exposed_tools: Vec<String>,
}

impl Capabilities {
    pub fn declared_grants(&self) -> Result<Vec<CapabilityGrant>, BrokerError> {
        let mut grants = self
            .requested
            .iter()
            .map(|value| CapabilityGrant::parse(value))
            .collect::<Result<Vec<_>, _>>()?;
        grants.extend(self.network.iter().map(|host| {
            CapabilityGrant::new(
                CapabilityId::NetworkHttps,
                CapabilityTarget::Host(host.clone()),
            )
        }));
        if self.storage {
            grants.extend([
                CapabilityGrant::new(CapabilityId::StorageKv, CapabilityTarget::Any),
                CapabilityGrant::new(CapabilityId::StorageFiles, CapabilityTarget::Any),
            ]);
        }
        if self.clipboard {
            grants.extend([
                CapabilityGrant::new(CapabilityId::ClipboardRead, CapabilityTarget::Any),
                CapabilityGrant::new(CapabilityId::ClipboardWrite, CapabilityTarget::Any),
            ]);
        }
        grants.extend(self.exposed_tools.iter().map(|tool| {
            CapabilityGrant::new(CapabilityId::McpTools, CapabilityTarget::Tool(tool.clone()))
        }));
        Ok(grants)
    }

    /// True when a manifest still declares the removed webview capability, in
    /// either the legacy boolean form or the P0 target-scoped form.
    pub fn declares_removed_webview(&self) -> bool {
        self.legacy_webview.is_some()
            || self.legacy_webview_bridge.is_some()
            || self.requested.iter().any(|value| {
                value == "ui.webview"
                    || value.starts_with("ui.webview:")
                    || value.starts_with("ui.webview.")
            })
    }
}

/// A parsed `plugin.toml`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct PluginManifest {
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub runtime: Runtime,
    #[serde(default)]
    pub capabilities: Capabilities,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ManifestError {
    #[error("manifest is not valid TOML: {0}")]
    Toml(String),
    #[error("manifest field '{0}' is required")]
    MissingField(&'static str),
    #[error("MCP plugins must specify runtime.command")]
    McpMissingCommand,
    #[error("the webview capability was removed; plugins must use urls.open instead")]
    WebViewRemoved,
}

impl PluginManifest {
    /// Parses and validates a manifest from TOML text.
    pub fn parse(toml_text: &str) -> Result<Self, ManifestError> {
        let manifest: PluginManifest =
            toml::from_str(toml_text).map_err(|e| ManifestError::Toml(e.message().to_string()))?;
        manifest.validate()?;
        Ok(manifest)
    }

    fn validate(&self) -> Result<(), ManifestError> {
        if self.name.trim().is_empty() {
            return Err(ManifestError::MissingField("name"));
        }
        if self.version.trim().is_empty() {
            return Err(ManifestError::MissingField("version"));
        }
        if self.runtime.kind == RuntimeKind::Mcp && self.runtime.command.is_none() {
            return Err(ManifestError::McpMissingCommand);
        }
        if self.capabilities.declares_removed_webview() {
            return Err(ManifestError::WebViewRemoved);
        }
        Ok(())
    }

    /// A stable identifier for the plugin (`name@version`).
    pub fn id(&self) -> String {
        format!("{}@{}", self.name, self.version)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_minimal_wasm_manifest() {
        let manifest = PluginManifest::parse(
            r#"
            name = "translator"
            version = "0.1.0"
            "#,
        )
        .unwrap();
        assert_eq!(manifest.name, "translator");
        assert_eq!(manifest.runtime.kind, RuntimeKind::Wasm);
        assert_eq!(manifest.id(), "translator@0.1.0");
    }

    #[test]
    fn parses_capabilities() {
        let manifest = PluginManifest::parse(
            r#"
            name = "t"
            version = "1.0.0"
            description = "Quick text translation"
            author = "Jay"

            [capabilities]
            requested = ["notifications.post"]
            network = ["api.deepl.com"]
            storage = true
            clipboard = true
            "#,
        )
        .unwrap();
        assert_eq!(manifest.capabilities.network, vec!["api.deepl.com"]);
        assert_eq!(manifest.capabilities.requested, vec!["notifications.post"]);
        assert!(manifest.capabilities.storage);
        assert!(manifest.capabilities.clipboard);
    }

    #[test]
    fn parses_mcp_manifest() {
        let manifest = PluginManifest::parse(
            r#"
            name = "github-assistant"
            version = "0.2.0"

            [runtime]
            type = "mcp"
            command = "node"
            args = ["index.js"]

            [capabilities]
            network = ["api.github.com"]
            exposed_tools = ["create_pr", "review_pr"]
            "#,
        )
        .unwrap();
        assert_eq!(manifest.runtime.kind, RuntimeKind::Mcp);
        assert_eq!(manifest.runtime.command.as_deref(), Some("node"));
        assert_eq!(manifest.capabilities.exposed_tools.len(), 2);
    }

    #[test]
    fn parses_js_manifest() {
        let manifest = PluginManifest::parse(
            r#"
            name = "palette-helper"
            version = "0.1.0"
            [runtime]
            type = "js"
            "#,
        )
        .unwrap();
        assert_eq!(manifest.runtime.kind, RuntimeKind::Js);
    }

    #[test]
    fn rejects_missing_name() {
        let err = PluginManifest::parse("version = \"1.0.0\"").unwrap_err();
        // serde reports the missing field before our own validation.
        assert!(matches!(
            err,
            ManifestError::Toml(_) | ManifestError::MissingField("name")
        ));
    }

    #[test]
    fn rejects_mcp_without_command() {
        let err = PluginManifest::parse(
            r#"
            name = "x"
            version = "1.0.0"
            [runtime]
            type = "mcp"
            "#,
        )
        .unwrap_err();
        assert_eq!(err, ManifestError::McpMissingCommand);
    }

    #[test]
    fn rejects_removed_webview_capability() {
        for capabilities in [
            "webview = true",
            "webview_bridge = true",
            r#"requested = ["ui.webview:chatgpt.com"]"#,
            r#"requested = ["ui.webview.automation"]"#,
        ] {
            let err = PluginManifest::parse(&format!(
                r#"
                name = "x"
                version = "1.0.0"
                [capabilities]
                {capabilities}
                "#,
            ))
            .unwrap_err();
            assert_eq!(err, ManifestError::WebViewRemoved, "{capabilities}");
        }
    }

    #[test]
    fn rejects_invalid_toml() {
        assert!(matches!(
            PluginManifest::parse("not = = toml").unwrap_err(),
            ManifestError::Toml(_)
        ));
    }
}
