# MultiChat Desk Phase 1 Implementation Plan

> **Superseded 2026-07-29.** MultiChat Desk was removed from Atlas together with
> the plugin WebView capability. This document is kept only as a design record;
> nothing here describes shipping behaviour.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the reusable, typed, domain-scoped WebView automation foundation and a `plugins/multichat-desk` validation plugin required by the approved MultiChat Desk integration.

**Architecture:** Extend the existing host-request protocol with declarative WebView plans, authorize the umbrella automation capability together with the existing per-host WebView grants, and execute fixed Atlas-owned scripts against live plugin-owned `WKWebView` instances. Keep provider selectors and product behavior in the plugin; Phase 1 supplies only the reusable boundary, lifecycle, diagnostics, and validation harness.

**Tech Stack:** Rust, Serde, UniFFI, Swift 5/SwiftUI/WebKit, TypeScript, React 19, Vitest, Cargo, Xcode XCTest.

---

## File map

**Create**

- `packages/atlas-api/src/webview.ts` — public typed automation API and client-side bounds.
- `platforms/macos/Atlas/Plugins/PluginWebViewRegistry.swift` — plugin/session/node ownership and WebView generation tracking.
- `platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift` — request decoding, fixed scripts, execution, sanitization, cancellation, and adapter.
- `plugins/multichat-desk/package.json` — Phase 1 plugin manifest and all declared provider hosts.
- `plugins/multichat-desk/src/workspace.tsx` — four-pane lifecycle and automation validation command.
- `plugins/multichat-desk/LICENSE` — upstream Apache-2.0 license.
- `plugins/multichat-desk/README.md` — Phase 1 build and validation instructions.
- `plugins/multichat-desk/THIRD_PARTY_NOTICES.md` — upstream attribution.
- `plugins/multichat-desk/MIGRATION.md` — pinned source and one-time migration record.

**Modify**

- `crates/atlas-plugin-protocol/src/lib.rs` — shared automation request/response contract and validation.
- `crates/atlas-plugin-runner/src/runtime/javascript.rs` — propagate an explicit request resource.
- `crates/atlas-plugin-host/src/broker.rs` — recognize the automation capability.
- `crates/atlas-plugin-host/tests/capability_broker.rs` — permission-boundary tests.
- `crates/atlas-plugin-builder/src/manifest.rs` — accept the new no-target capability.
- `crates/atlas-plugin-builder/tests/manifest.rs` — manifest normalization tests.
- `crates/atlas-ffi/src/lib.rs` — pair automation authorization with the declared WebView host.
- `packages/atlas-api/src/index.ts` — export the automation API.
- `packages/atlas-api/test/capabilities.test.ts` — API request and validation tests.
- `platforms/macos/Atlas/Plugins/DynamicPluginView.swift` — register WebViews with stable session/node identity.
- `platforms/macos/Atlas/Plugins/PluginPlatformAdapters.swift` — pass session context to capability adapters.
- `platforms/macos/Atlas/Plugins/PluginPlatformService.swift` — own the registry, route session context, preserve SwiftUI identity, and cancel sessions.
- `platforms/macos/AtlasTests/DynamicPluginViewTests.swift` — registry, profile, and navigation tests.
- `platforms/macos/AtlasTests/PluginPlatformServiceTests.swift` — routing and cancellation tests.
- `platforms/macos/Atlas.xcodeproj/project.pbxproj` — add the two Swift source files.
- `docs/NOTICES.md` — product-level third-party notice.

## Task 1: Define and validate the protocol contract

**Files:**

- Modify: `crates/atlas-plugin-protocol/src/lib.rs`

- [ ] **Step 1: Write failing protocol tests**

Append tests that deserialize a valid plan and reject empty selectors, too many
steps, a non-HTTPS host, and oversized values:

```rust
#[test]
fn validates_webview_automation_plan() {
    let request = WebViewAutomationRequest {
        node_id: "chatgpt-pane".into(),
        expected_host: "chatgpt.com".into(),
        timeout_ms: 15_000,
        steps: vec![
            WebViewAutomationStep {
                kind: WebViewAutomationStepKind::Wait,
                selectors: vec!["textarea".into()],
                value: None,
                match_policy: SelectorMatch::FirstVisible,
                format: None,
                stable_ms: None,
            },
            WebViewAutomationStep {
                kind: WebViewAutomationStepKind::Extract,
                selectors: vec!["[data-message-author-role=assistant]".into()],
                value: None,
                match_policy: SelectorMatch::LastVisible,
                format: Some(ExtractionFormat::SanitizedHtml),
                stable_ms: None,
            },
        ],
    };
    assert_eq!(request.validate(), Ok(()));
}

#[test]
fn rejects_unbounded_webview_automation() {
    let mut request = WebViewAutomationRequest {
        node_id: "pane".into(),
        expected_host: "http://evil.example".into(),
        timeout_ms: 90_000,
        steps: Vec::new(),
    };
    assert_eq!(request.validate(), Err(WebViewAutomationError::InvalidHost));
    request.expected_host = "example.com".into();
    assert_eq!(request.validate(), Err(WebViewAutomationError::EmptySteps));
    request.steps = vec![WebViewAutomationStep {
        kind: WebViewAutomationStepKind::ReplaceText,
        selectors: vec![],
        value: Some("hello".into()),
        match_policy: SelectorMatch::FirstVisible,
        format: None,
        stable_ms: None,
    }];
    assert_eq!(request.validate(), Err(WebViewAutomationError::EmptySelectors));
}
```

- [ ] **Step 2: Run the focused test and verify failure**

Run:

```bash
cargo test -p atlas-plugin-protocol webview_automation -- --nocapture
```

Expected: compilation fails because the automation types do not exist.

- [ ] **Step 3: Add the complete shared contract**

Add these public types and limits before `FrameError`:

```rust
pub const MAX_WEBVIEW_AUTOMATION_STEPS: usize = 32;
pub const MAX_WEBVIEW_SELECTORS: usize = 16;
pub const MAX_WEBVIEW_SELECTOR_BYTES: usize = 2_048;
pub const MAX_WEBVIEW_VALUE_BYTES: usize = 256 * 1_024;
pub const MAX_WEBVIEW_TIMEOUT_MS: u64 = 30_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebViewAutomationRequest {
    pub node_id: String,
    pub expected_host: String,
    pub timeout_ms: u64,
    pub steps: Vec<WebViewAutomationStep>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebViewAutomationStep {
    pub kind: WebViewAutomationStepKind,
    pub selectors: Vec<String>,
    pub value: Option<String>,
    #[serde(default)]
    pub match_policy: SelectorMatch,
    pub format: Option<ExtractionFormat>,
    pub stable_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WebViewAutomationStepKind {
    Wait,
    ReplaceText,
    Click,
    WaitForStableContent,
    Extract,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SelectorMatch {
    #[default]
    FirstVisible,
    LastVisible,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExtractionFormat {
    Text,
    SanitizedHtml,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebViewAutomationResponse {
    pub node_id: String,
    pub completed_steps: usize,
    pub output: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WebViewAutomationError {
    EmptyNodeId,
    InvalidHost,
    InvalidTimeout,
    EmptySteps,
    TooManySteps,
    EmptySelectors,
    TooManySelectors,
    SelectorTooLong,
    ValueTooLong,
    InvalidStep,
}

impl WebViewAutomationRequest {
    pub fn validate(&self) -> Result<(), WebViewAutomationError> {
        if self.node_id.trim().is_empty() {
            return Err(WebViewAutomationError::EmptyNodeId);
        }
        if self.expected_host.contains("://")
            || url::Host::parse(self.expected_host.trim().trim_end_matches('.')).is_err()
        {
            return Err(WebViewAutomationError::InvalidHost);
        }
        if self.timeout_ms == 0 || self.timeout_ms > MAX_WEBVIEW_TIMEOUT_MS {
            return Err(WebViewAutomationError::InvalidTimeout);
        }
        if self.steps.is_empty() {
            return Err(WebViewAutomationError::EmptySteps);
        }
        if self.steps.len() > MAX_WEBVIEW_AUTOMATION_STEPS {
            return Err(WebViewAutomationError::TooManySteps);
        }
        for step in &self.steps {
            if step.selectors.is_empty() {
                return Err(WebViewAutomationError::EmptySelectors);
            }
            if step.selectors.len() > MAX_WEBVIEW_SELECTORS {
                return Err(WebViewAutomationError::TooManySelectors);
            }
            if step.selectors.iter().any(|selector| {
                selector.trim().is_empty() || selector.len() > MAX_WEBVIEW_SELECTOR_BYTES
            }) {
                return Err(WebViewAutomationError::SelectorTooLong);
            }
            if step.value.as_ref().is_some_and(|value| value.len() > MAX_WEBVIEW_VALUE_BYTES) {
                return Err(WebViewAutomationError::ValueTooLong);
            }
            let valid = match step.kind {
                WebViewAutomationStepKind::ReplaceText => step.value.is_some(),
                WebViewAutomationStepKind::Extract => step.format.is_some(),
                WebViewAutomationStepKind::WaitForStableContent => {
                    step.stable_ms.is_some_and(|value| value > 0 && value <= 10_000)
                }
                WebViewAutomationStepKind::Wait | WebViewAutomationStepKind::Click => true,
            };
            if !valid {
                return Err(WebViewAutomationError::InvalidStep);
            }
        }
        Ok(())
    }
}
```

Add `url = "2"` to `crates/atlas-plugin-protocol/Cargo.toml`.

- [ ] **Step 4: Run protocol tests**

Run:

```bash
cargo test -p atlas-plugin-protocol
```

Expected: all protocol and framing tests pass.

- [ ] **Step 5: Commit**

```bash
git add crates/atlas-plugin-protocol
git commit -m "feat(plugin): define webview automation protocol"
```

## Task 2: Add capability and paired host authorization

**Files:**

- Modify: `crates/atlas-plugin-host/src/broker.rs`
- Modify: `crates/atlas-plugin-host/tests/capability_broker.rs`
- Modify: `crates/atlas-plugin-builder/src/manifest.rs`
- Modify: `crates/atlas-plugin-builder/tests/manifest.rs`
- Modify: `crates/atlas-plugin-runner/src/runtime/javascript.rs`
- Modify: `crates/atlas-ffi/src/lib.rs`

- [ ] **Step 1: Add failing broker and manifest tests**

Add a test that grants umbrella automation while retaining a separate host
grant:

```rust
#[test]
fn webview_automation_requires_umbrella_grant() {
    let manifest = manifest(&[
        "ui.webview.automation",
        "ui.webview:chatgpt.com",
    ]);
    let identity = PluginIdentity::from_manifest(&manifest);
    let broker = CapabilityBroker::for_manifest(
        &manifest,
        vec![
            CapabilityGrant::new(
                CapabilityId::UiWebviewAutomation,
                CapabilityTarget::Any,
            ),
            CapabilityGrant::new(
                CapabilityId::UiWebview,
                CapabilityTarget::Host("chatgpt.com".into()),
            ),
        ],
    )
    .unwrap();
    assert!(broker
        .authorize(
            &identity,
            &request("ui.webview.automation", Some("chatgpt.com"))
        )
        .is_allowed());
}
```

Add a builder test that normalizes:

```rust
let source: RaycastPackageJson = serde_json::from_value(serde_json::json!({
    "name": "demo",
    "title": "Demo",
    "description": "Automation test",
    "version": "1.0.0",
    "author": "Atlas",
    "capabilities": [
        "ui.webview.automation",
        "ui.webview:ChatGPT.com"
    ],
    "commands": [{
        "name": "main",
        "title": "Main",
        "mode": "view"
    }]
}))
.unwrap();
let normalized = normalize_manifest(&source).unwrap();
assert!(normalized
    .capabilities
    .contains("ui.webview.automation"));
assert!(normalized
    .capabilities
    .contains("ui.webview:chatgpt.com"));
```

- [ ] **Step 2: Run focused tests and verify failure**

Run:

```bash
cargo test -p atlas-plugin-host --test capability_broker webview_automation
cargo test -p atlas-plugin-builder manifest
```

Expected: failure on the unknown `ui.webview.automation` capability.

- [ ] **Step 3: Implement capability parsing**

Add `UiWebviewAutomation` to `CapabilityId`, map it to
`"ui.webview.automation"`, parse it in `FromStr`, treat its declared target as
`Any`, and treat its request resource as a normalized host:

```rust
CapabilityId::UiWebviewAutomation => target.map_or(
    Ok(CapabilityTarget::Any),
    |_| Err(BrokerError::new(
        "invalid-target",
        "ui.webview.automation does not accept a manifest target",
    )),
),
```

and:

```rust
CapabilityId::UiWebviewAutomation => {
    let host = required_target(resource, "host")?;
    normalize_host(&host).map(CapabilityTarget::Host)
}
```

Add `"ui.webview.automation"` to the builder's known no-target capabilities.

- [ ] **Step 4: Propagate the explicit resource from JavaScript**

Change the runner resource extraction to prefer `payload.resource`:

```rust
let resource = request
    .payload
    .get("resource")
    .or_else(|| request.payload.get("input"))
    .or_else(|| request.payload.get("key"))
    .and_then(serde_json::Value::as_str)
    .map(str::to_owned);
```

Add a runner unit test whose host request payload contains
`"resource":"chatgpt.com"` and assert that the emitted
`CapabilityRequest.resource` matches.

- [ ] **Step 5: Pair automation with the existing WebView host grant**

Extract FFI authorization into a helper. After the normal automation grant
passes, decode `WebViewAutomationRequest`, validate it, and authorize a
synthetic `ui.webview` request for the same host:

```rust
fn authorize_plugin_capability(
    platform: &PluginPlatform,
    identity: &atlas_plugin_host::PluginIdentity,
    request: &atlas_plugin_protocol::CapabilityRequest,
) -> Result<(), String> {
    let decision = platform.broker.authorize(identity, request);
    if !decision.is_allowed() {
        return Err(decision.code().unwrap_or("capability-denied").into());
    }
    if request.capability == "ui.webview.automation" {
        let plan: atlas_plugin_protocol::WebViewAutomationRequest =
            serde_json::from_slice(&request.payload)
                .map_err(|_| "invalid-automation-payload".to_owned())?;
        plan.validate()
            .map_err(|_| "invalid-automation-payload".to_owned())?;
        let webview = atlas_plugin_protocol::CapabilityRequest {
            request_id: request.request_id.clone(),
            capability: "ui.webview".into(),
            operation: "automate".into(),
            resource: Some(plan.expected_host),
            payload: Vec::new(),
        };
        let decision = platform.broker.authorize(identity, &webview);
        if !decision.is_allowed() {
            return Err(decision.code().unwrap_or("target-out-of-scope").into());
        }
    }
    Ok(())
}
```

Use this helper in the `CapabilityRequest` branch. Preserve intrinsic host
capabilities unchanged.

- [ ] **Step 6: Run Rust tests**

Run:

```bash
cargo test -p atlas-plugin-host --test capability_broker
cargo test -p atlas-plugin-builder
cargo test -p atlas-plugin-runner
cargo test -p atlas-ffi
```

Expected: all tests pass, including undeclared automation and host mismatch
cases.

- [ ] **Step 7: Commit**

```bash
git add crates/atlas-plugin-host crates/atlas-plugin-builder crates/atlas-plugin-runner crates/atlas-ffi
git commit -m "feat(plugin): authorize scoped webview automation"
```

## Task 3: Add the public TypeScript automation API

**Files:**

- Create: `packages/atlas-api/src/webview.ts`
- Modify: `packages/atlas-api/src/index.ts`
- Modify: `packages/atlas-api/test/capabilities.test.ts`

- [ ] **Step 1: Write failing API tests**

Add:

```ts
it("maps bounded webview plans to the automation capability", async () => {
  const calls: Array<{ capability: string; payload: unknown }> = [];
  installHost({
    async request<T>(capability: string, payload: unknown): Promise<T> {
      calls.push({ capability, payload });
      return { nodeId: "chatgpt", completedSteps: 1, output: "ready" } as T;
    },
  });
  await webview.run({
    nodeId: "chatgpt",
    expectedHost: "chatgpt.com",
    timeoutMs: 5_000,
    steps: [{ kind: "extract", selectors: ["body"], format: "text" }],
  });
  expect(calls).toEqual([{
    capability: "ui.webview.automation",
    payload: {
      resource: "chatgpt.com",
      nodeId: "chatgpt",
      expectedHost: "chatgpt.com",
      timeoutMs: 5_000,
      steps: [{
        kind: "extract",
        selectors: ["body"],
        matchPolicy: "firstVisible",
        format: "text",
      }],
    },
  }]);
});

it("rejects raw schemes and empty selector lists before host dispatch", async () => {
  await expect(webview.run({
    nodeId: "pane",
    expectedHost: "https://chatgpt.com",
    timeoutMs: 5_000,
    steps: [{ kind: "wait", selectors: [] }],
  })).rejects.toMatchObject({ code: "invalid-argument" });
});
```

- [ ] **Step 2: Run and verify failure**

Run:

```bash
pnpm --filter @atlas/api test -- capabilities.test.ts
```

Expected: TypeScript fails because `webview` is not exported.

- [ ] **Step 3: Implement `webview.ts`**

Define discriminated step types, normalize defaults, enforce the same bounds as
Rust, and dispatch:

```ts
import { AtlasApiError } from "./errors.js";
import { host } from "./host.js";

export type SelectorMatch = "firstVisible" | "lastVisible";
export type ExtractionFormat = "text" | "sanitizedHtml";
export type WebViewAutomationStep =
  | { kind: "wait"; selectors: readonly string[]; matchPolicy?: SelectorMatch }
  | { kind: "replaceText"; selectors: readonly string[]; value: string; matchPolicy?: SelectorMatch }
  | { kind: "click"; selectors: readonly string[]; matchPolicy?: SelectorMatch }
  | { kind: "waitForStableContent"; selectors: readonly string[]; stableMs: number; matchPolicy?: SelectorMatch }
  | { kind: "extract"; selectors: readonly string[]; format: ExtractionFormat; matchPolicy?: SelectorMatch };

export interface WebViewAutomationPlan {
  nodeId: string;
  expectedHost: string;
  timeoutMs: number;
  steps: readonly WebViewAutomationStep[];
  signal?: AbortSignal;
}

export interface WebViewAutomationResult {
  nodeId: string;
  completedSteps: number;
  output?: string;
}

function invalid(message: string): never {
  throw new AtlasApiError("invalid-argument", message);
}

function validate(plan: WebViewAutomationPlan): void {
  if (!plan.nodeId.trim()) invalid("nodeId is required");
  if (!plan.expectedHost.trim() || plan.expectedHost.includes("://")) invalid("expectedHost must be a host");
  if (!Number.isInteger(plan.timeoutMs) || plan.timeoutMs < 1 || plan.timeoutMs > 30_000) invalid("timeoutMs is out of range");
  if (plan.steps.length < 1 || plan.steps.length > 32) invalid("steps must contain 1 through 32 items");
  for (const step of plan.steps) {
    if (step.selectors.length < 1 || step.selectors.length > 16) invalid("selectors must contain 1 through 16 items");
    if (step.selectors.some((selector) => !selector.trim() || new TextEncoder().encode(selector).length > 2_048)) {
      invalid("selector is empty or too long");
    }
    if (step.kind === "replaceText" && new TextEncoder().encode(step.value).length > 256 * 1_024) {
      invalid("replacement value is too long");
    }
    if (step.kind === "waitForStableContent" && (!Number.isInteger(step.stableMs) || step.stableMs < 1 || step.stableMs > 10_000)) {
      invalid("stableMs is out of range");
    }
  }
}

export const webview = {
  async run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult> {
    validate(plan);
    const { signal, ...request } = plan;
    return host.request<WebViewAutomationResult>(
      "ui.webview.automation",
      {
        resource: plan.expectedHost,
        ...request,
        steps: plan.steps.map((step) => ({
          ...step,
          selectors: [...step.selectors],
          matchPolicy: step.matchPolicy ?? "firstVisible",
        })),
      },
      signal,
    );
  },
};
```

Export it from `src/index.ts`.

- [ ] **Step 4: Run API tests and typecheck**

Run:

```bash
pnpm --filter @atlas/api test
pnpm --filter @atlas/api typecheck
```

Expected: all tests and typechecking pass.

- [ ] **Step 5: Commit**

```bash
git add packages/atlas-api
git commit -m "feat(plugin-api): add typed webview automation"
```

## Task 4: Add stable WebView ownership and lifecycle

**Files:**

- Create: `platforms/macos/Atlas/Plugins/PluginWebViewRegistry.swift`
- Modify: `platforms/macos/Atlas/Plugins/DynamicPluginView.swift`
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformService.swift`
- Modify: `platforms/macos/AtlasTests/DynamicPluginViewTests.swift`
- Modify: `platforms/macos/Atlas.xcodeproj/project.pbxproj`

- [ ] **Step 1: Write failing registry tests**

Add tests for plugin/session/node isolation, replacement generations, weak
deallocation, and session cancellation:

```swift
@MainActor
func testWebViewRegistryRejectsStaleGenerationAndCancelsSession() {
    let registry = PluginWebViewRegistry()
    let key = PluginWebViewKey(pluginID: "com.atlas.multichat", sessionID: "s1", nodeID: "chatgpt")
    let first = WKWebView()
    let firstGeneration = registry.register(first, for: key)
    let second = WKWebView()
    let secondGeneration = registry.register(second, for: key)

    XCTAssertNotEqual(firstGeneration, secondGeneration)
    XCTAssertTrue(registry.resolve(key, generation: secondGeneration) === second)
    XCTAssertNil(registry.resolve(key, generation: firstGeneration))

    var cancelled = false
    registry.trackCancellation(for: key) { cancelled = true }
    registry.cancelSession(pluginID: key.pluginID, sessionID: key.sessionID)
    XCTAssertTrue(cancelled)
    XCTAssertNil(registry.resolve(key, generation: secondGeneration))
}
```

- [ ] **Step 2: Run and verify failure**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas -destination 'platform=macOS' -only-testing:AtlasTests/DynamicPluginViewTests
```

Expected: compile failure because registry types do not exist.

- [ ] **Step 3: Implement the registry**

Create value-keyed ownership, monotonically increasing generations, weak
WebView boxes, and cancellation callbacks:

```swift
import WebKit

struct PluginWebViewKey: Hashable, Sendable {
    let pluginID: String
    let sessionID: String
    let nodeID: String
}

@MainActor
final class PluginWebViewRegistry {
    private final class WeakWebView {
        weak var value: WKWebView?
        init(_ value: WKWebView) { self.value = value }
    }
    private struct Entry {
        let webView: WeakWebView
        let generation: UInt64
        var cancellations: [UUID: () -> Void]
    }
    private var entries: [PluginWebViewKey: Entry] = [:]
    private var nextGeneration: UInt64 = 0

    @discardableResult
    func register(_ webView: WKWebView, for key: PluginWebViewKey) -> UInt64 {
        entries[key]?.cancellations.values.forEach { $0() }
        nextGeneration &+= 1
        entries[key] = Entry(
            webView: WeakWebView(webView),
            generation: nextGeneration,
            cancellations: [:]
        )
        return nextGeneration
    }

    func resolve(_ key: PluginWebViewKey, generation: UInt64? = nil) -> WKWebView? {
        guard let entry = entries[key],
              generation == nil || entry.generation == generation,
              let webView = entry.webView.value
        else { return nil }
        return webView
    }

    func generation(for key: PluginWebViewKey) -> UInt64? {
        entries[key]?.generation
    }

    func unregister(_ key: PluginWebViewKey, generation: UInt64) {
        guard entries[key]?.generation == generation else { return }
        entries[key]?.cancellations.values.forEach { $0() }
        entries.removeValue(forKey: key)
    }

    @discardableResult
    func trackCancellation(for key: PluginWebViewKey, _ cancel: @escaping () -> Void) -> UUID? {
        guard var entry = entries[key] else { return nil }
        let id = UUID()
        entry.cancellations[id] = cancel
        entries[key] = entry
        return id
    }

    func removeCancellation(_ id: UUID, for key: PluginWebViewKey) {
        guard var entry = entries[key] else { return }
        entry.cancellations.removeValue(forKey: id)
        entries[key] = entry
    }

    func cancelSession(pluginID: String, sessionID: String) {
        let keys = entries.keys.filter {
            $0.pluginID == pluginID && $0.sessionID == sessionID
        }
        for key in keys {
            entries[key]?.cancellations.values.forEach { $0() }
            entries.removeValue(forKey: key)
        }
    }
}
```

- [ ] **Step 4: Register real plugin WebViews**

Pass `sessionID` and the registry from `PluginSessionWindowView` through every
recursive `DynamicPluginView`. Pass the node ID into `PluginRemoteWebView`.
Register during `makeNSView`, retain the key and generation in the coordinator,
and unregister during `dismantleNSView`.

Remove `.id(session.revision)` from `PluginSessionWindowView`; the published
session dictionary and stable node IDs must update the tree without destroying
all WebViews.

Call `registry.cancelSession` before removing a session on UI close, explicit
cancel, or window close.

- [ ] **Step 5: Add the source to Xcode and run tests**

Add `PluginWebViewRegistry.swift` to the Plugins group and Atlas Sources build
phase in `project.pbxproj`, then run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas -destination 'platform=macOS' -only-testing:AtlasTests/DynamicPluginViewTests -only-testing:AtlasTests/PluginPlatformServiceTests
```

Expected: all selected tests pass and patching a session no longer recreates
its WebView identities.

- [ ] **Step 6: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginWebViewRegistry.swift platforms/macos/Atlas/Plugins/DynamicPluginView.swift platforms/macos/Atlas/Plugins/PluginPlatformService.swift platforms/macos/AtlasTests/DynamicPluginViewTests.swift platforms/macos/Atlas.xcodeproj/project.pbxproj
git commit -m "feat(macos): track plugin webview lifecycles"
```

## Task 5: Pass session context through platform capability adapters

**Files:**

- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformAdapters.swift`
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformService.swift`
- Modify: `platforms/macos/AtlasTests/PluginPlatformServiceTests.swift`

- [ ] **Step 1: Write a failing routing test**

Add a spy adapter and assert the owning instance is passed:

```swift
@MainActor
func testHostRequestCarriesPluginAndSessionContext() async throws {
    let spy = SpyContextAdapter()
    let router = PluginCapabilityRouter(adapters: [spy])
    let runtime = FakePluginPlatformRuntime()
    let service = PluginPlatformService(
        runtime: runtime,
        capabilityRouter: router,
        startImmediately: false,
        presentsSessionWindows: false
    )
    service.receive(Self.event(
        kind: .hostRequest,
        pluginID: "com.atlas.multichat",
        instanceID: "instance-1",
        sessionID: nil,
        requestID: "request-1",
        payload: #"{"capability":"test.context","operation":"read","resource":null,"payload":[]}"#
    ))
    await Task.yield()
    XCTAssertEqual(
        spy.context,
        PluginCapabilityContext(pluginID: "com.atlas.multichat", sessionID: "instance-1")
    )
}
```

- [ ] **Step 2: Run and verify failure**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas -destination 'platform=macOS' -only-testing:AtlasTests/PluginPlatformServiceTests/testHostRequestCarriesPluginAndSessionContext
```

Expected: compile failure because `PluginCapabilityContext` is missing.

- [ ] **Step 3: Introduce the context type and update adapters**

Use:

```swift
struct PluginCapabilityContext: Equatable, Sendable {
    let pluginID: String
    let sessionID: String
}

@MainActor
protocol PlatformCapabilityAdapter {
    var capabilities: Set<String> { get }
    func perform(
        context: PluginCapabilityContext,
        request: PluginHostRequestPayload
    ) async throws -> Any
}
```

Update the router and all existing adapters to receive `context`; replace old
`pluginID` parameters with `context.pluginID`.

In `PluginPlatformService.receive`, require `event.instanceId` for host
requests and call:

```swift
let context = PluginCapabilityContext(
    pluginID: event.pluginId,
    sessionID: instanceID
)
let response = await capabilityRouter.perform(
    context: context,
    request: request
)
```

- [ ] **Step 4: Run platform service tests**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas -destination 'platform=macOS' -only-testing:AtlasTests/PluginPlatformServiceTests
```

Expected: all routing and existing adapter tests pass.

- [ ] **Step 5: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginPlatformAdapters.swift platforms/macos/Atlas/Plugins/PluginPlatformService.swift platforms/macos/AtlasTests/PluginPlatformServiceTests.swift
git commit -m "refactor(macos): route plugin capability context"
```

## Task 6: Execute fixed automation plans in WKWebView

**Files:**

- Create: `platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift`
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformService.swift`
- Modify: `platforms/macos/AtlasTests/DynamicPluginViewTests.swift`
- Modify: `platforms/macos/Atlas.xcodeproj/project.pbxproj`

- [ ] **Step 1: Write failing request, host, and sanitizer tests**

Test that decoding rejects raw schemes, host matching allows subdomains only,
sanitization removes active content, and a navigation-generation change
cancels a plan:

```swift
func testAutomationHostPolicyAndSanitization() throws {
    XCTAssertTrue(PluginWebViewAutomationPolicy.host("auth.chatgpt.com", isWithin: "chatgpt.com"))
    XCTAssertFalse(PluginWebViewAutomationPolicy.host("evilchatgpt.com", isWithin: "chatgpt.com"))
    let html = #"<p onclick="steal()">ok</p><script>steal()</script><iframe src="https://evil.example"></iframe>"#
    let sanitized = PluginWebViewHTMLSanitizer.sanitize(html)
    XCTAssertEqual(sanitized, "<p>ok</p>")
}
```

Use a static `WKWebView.loadHTMLString` fixture containing an editable div, a
button, and an answer element. Run a five-step plan and assert the click
changes the answer and extraction returns only sanitized content.

- [ ] **Step 2: Run and verify failure**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas -destination 'platform=macOS' -only-testing:AtlasTests/DynamicPluginViewTests
```

Expected: compile failure because automation types do not exist.

- [ ] **Step 3: Add Swift request models and bounds**

Define `Decodable` request/step models matching the Rust camel-case contract.
Validate:

- 1–32 steps;
- 1–16 non-empty selectors per step;
- 30-second plan maximum;
- 10-second stability maximum;
- 256 KiB replacement maximum;
- 2,048-byte selector maximum.

Return stable error codes through a `LocalizedError` enum:

```swift
enum PluginWebViewAutomationError: String, LocalizedError {
    case invalidPayload = "invalid-automation-payload"
    case webViewMissing = "webview-missing"
    case hostMismatch = "webview-host-mismatch"
    case navigationChanged = "webview-navigation-changed"
    case selectorMissing = "webview-selector-missing"
    case timedOut = "webview-timeout"
    case cancelled = "webview-cancelled"
    case oversizedOutput = "webview-output-too-large"

    var errorDescription: String? { rawValue }
}
```

- [ ] **Step 4: Implement only Atlas-owned scripts**

Use `WKWebView.callAsyncJavaScript` with values passed through the `arguments`
dictionary. The fixed element lookup must:

- catch invalid selectors;
- filter for visible elements;
- support first or last visible matching;
- dispatch `input` and `change` events after replacement;
- call `.click()` for click steps;
- clone and sanitize extraction content;
- return only strings, booleans, or `nil`.

The sanitizer removes `script`, `style`, `iframe`, `object`, `embed`, `form`,
`input`, `textarea`, and `button` elements; strips attributes beginning with
`on`; and removes `href`/`src` values outside `https:`, `data:image:`, and
`blob:`.

- [ ] **Step 5: Implement bounded polling and lifecycle checks**

Before every step:

1. resolve the key and captured generation from the registry;
2. verify the current URL is HTTPS;
3. verify current and expected hosts;
4. check cancellation and the hard deadline.

Poll wait and stable-content steps every 50 ms. Stability begins only after a
non-empty match and completes when the content is unchanged for `stableMs`.
Cap extracted UTF-8 output at 1 MiB.

Track a cancellation closure in the registry and remove it on every terminal
path with `defer`.

- [ ] **Step 6: Register the automation adapter**

Construct `PluginWebViewAutomationAdapter(registry:)` in the default
`PluginCapabilityRouter` adapter list and expose only
`"ui.webview.automation"`.

- [ ] **Step 7: Add the source to Xcode and run focused tests**

Add `PluginWebViewAutomation.swift` to the Plugins group and Atlas Sources
phase, then run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas -destination 'platform=macOS' -only-testing:AtlasTests/DynamicPluginViewTests -only-testing:AtlasTests/PluginPlatformServiceTests
```

Expected: all selected tests pass, including cancellation and sanitized
extraction.

- [ ] **Step 8: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift platforms/macos/Atlas/Plugins/PluginPlatformService.swift platforms/macos/AtlasTests/DynamicPluginViewTests.swift platforms/macos/Atlas.xcodeproj/project.pbxproj
git commit -m "feat(macos): execute scoped webview automation"
```

## Task 7: Add the MultiChat Desk Phase 1 plugin

**Files:**

- Create: `plugins/multichat-desk/package.json`
- Create: `plugins/multichat-desk/src/workspace.tsx`
- Create: `plugins/multichat-desk/LICENSE`
- Create: `plugins/multichat-desk/README.md`
- Create: `plugins/multichat-desk/THIRD_PARTY_NOTICES.md`
- Create: `plugins/multichat-desk/MIGRATION.md`
- Modify: `docs/NOTICES.md`

- [ ] **Step 1: Create the manifest**

Use plugin ID `com.atlas.multichat-desk`, version `0.1.0`, one view command,
`ui.webview.automation`, `storage.kv`, and scoped WebView grants for:

```json
[
  "ui.webview:chatgpt.com",
  "ui.webview:openai.com",
  "ui.webview:claude.ai",
  "ui.webview:anthropic.com",
  "ui.webview:google.com",
  "ui.webview:grok.com",
  "ui.webview:x.ai",
  "ui.webview:x.com",
  "ui.webview:twitter.com",
  "ui.webview:perplexity.ai",
  "ui.webview:deepseek.com",
  "ui.webview:qwen.ai",
  "ui.webview:kimi.com",
  "ui.webview:doubao.com",
  "ui.webview:tencent.com",
  "ui.webview:chatglm.cn",
  "ui.webview:baidu.com",
  "ui.webview:arena.ai",
  "ui.webview:lmarena.ai"
]
```

The command is:

```json
{
  "name": "workspace",
  "title": "Open MultiChat Desk",
  "description": "Open the Phase 1 four-pane validation workspace",
  "mode": "view"
}
```

- [ ] **Step 2: Create the four-pane validation command**

Render ChatGPT, Claude, Gemini, and Grok in a two-by-two arrangement with
stable IDs and provider-specific persistent profiles. Add one `Action` that
runs a `wait` plus text `extract` on `body` for all four panes and renders a
per-pane readiness result. Do not fill or send production prompts in Phase 1.

The command must abort all pending plans during React effect cleanup using one
`AbortController` per run.

- [ ] **Step 3: Add exact attribution**

Copy the Apache-2.0 text from upstream `LICENSE`.

`THIRD_PARTY_NOTICES.md` must identify:

```markdown
MultiChat Desk
Copyright 2026 MultiChat contributors
Source: https://github.com/max-doo/MultiChat-desk
License: Apache-2.0
```

`MIGRATION.md` must record source commit
`6229f0e409dc7ef9b862ec2418fed4f56c11ee31`, the 2026-07-25 migration date,
the Atlas-native rewrite decision, and the exclusion of Electron, CDP, Node,
and `monio-napi`.

Add the same notice to `docs/NOTICES.md`.

- [ ] **Step 4: Build and test the package**

Run:

```bash
cargo run -p atlas-plugin -- inspect plugins/multichat-desk --format json
cargo run -p atlas-plugin -- build plugins/multichat-desk --output plugins/multichat-desk/multichat-desk.atlasplugin
cargo run -p atlas-plugin -- test plugins/multichat-desk/multichat-desk.atlasplugin
```

Expected: inspection declares the exact manifest upper bound, build succeeds,
and package tests pass.

- [ ] **Step 5: Remove the generated archive and commit sources**

The `.atlasplugin` file is a generated verification artifact and must not be
committed.

```bash
rm -f plugins/multichat-desk/multichat-desk.atlasplugin
git add plugins/multichat-desk docs/NOTICES.md
git commit -m "feat(plugin): add MultiChat Desk foundation"
```

## Task 8: Phase 1 regression and acceptance gate

**Files:**

- Modify only files required to fix failures introduced by Tasks 1–7.

- [ ] **Step 1: Run formatting**

Run:

```bash
cargo fmt --all -- --check
pnpm --filter @atlas/api typecheck
```

Expected: no formatting or type errors. If Rust formatting fails, run
`cargo fmt --all`, review only Phase 1 files, and rerun the check.

- [ ] **Step 2: Run Rust tests**

Run:

```bash
cargo test -p atlas-plugin-protocol
cargo test -p atlas-plugin-host
cargo test -p atlas-plugin-builder
cargo test -p atlas-plugin-runner
cargo test -p atlas-ffi
cargo test -p atlas-plugin --tests
```

Expected: every command exits zero.

- [ ] **Step 3: Run JavaScript tests**

Run:

```bash
pnpm --filter @atlas/api test
pnpm --filter @atlas/api build
```

Expected: all Vitest tests pass and TypeScript emits successfully.

- [ ] **Step 4: Run macOS tests and build**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas -destination 'platform=macOS' -only-testing:AtlasTests/DynamicPluginViewTests -only-testing:AtlasTests/PluginPlatformServiceTests -only-testing:AtlasTests/PluginImportBoundaryTests
xcodebuild -project platforms/macos/Atlas.xcodeproj -scheme Atlas -configuration Debug -destination 'platform=macOS' build
```

Expected: selected tests and the Debug build pass.

- [ ] **Step 5: Rebuild and retest both plugins**

Run:

```bash
cargo run -p atlas-plugin -- build plugins/ai-web-hub --output /tmp/ai-web-hub.atlasplugin
cargo run -p atlas-plugin -- test /tmp/ai-web-hub.atlasplugin
cargo run -p atlas-plugin -- build plugins/multichat-desk --output /tmp/multichat-desk.atlasplugin
cargo run -p atlas-plugin -- test /tmp/multichat-desk.atlasplugin
```

Expected: both existing and new plugin packages pass.

- [ ] **Step 6: Audit Phase 1 invariants**

Inspect current evidence and confirm:

- four WebViews retain identity through UI patches;
- profiles use distinct plugin/profile data stores;
- typed plans cover all five Phase 1 operations;
- current-host checks run before every step;
- raw JavaScript is absent from the public plugin API;
- navigation, close, cancel, timeout, and replacement remove pending work;
- diagnostics contain no prompt or extracted content.

If any invariant lacks direct test evidence, add the missing focused test before
continuing.

- [ ] **Step 7: Commit final verification fixes**

```bash
git add crates/atlas-plugin-protocol crates/atlas-plugin-host crates/atlas-plugin-builder crates/atlas-plugin-runner crates/atlas-ffi packages/atlas-api platforms/macos/Atlas/Plugins platforms/macos/AtlasTests/DynamicPluginViewTests.swift platforms/macos/AtlasTests/PluginPlatformServiceTests.swift platforms/macos/Atlas.xcodeproj/project.pbxproj plugins/multichat-desk docs/NOTICES.md
git commit -m "test(plugin): complete webview automation release gate"
```

Skip this commit only when `git status --short` is empty after verification.

## Execution completion

Phase 1 is complete only after all Task 8 evidence is green. Then update the
approved program checklist and start a new brainstorming/specification cycle
for Phase 2: all thirteen provider adapters, multi-pane state, two-step
broadcast, collection, retry, and diagnostics.
