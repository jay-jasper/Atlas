# MultiChat Desk Phase 3 Implementation Plan

> **Superseded 2026-07-29.** MultiChat Desk was removed from Atlas together with
> the plugin WebView capability. This document is kept only as a design record;
> nothing here describes shipping behaviour.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver Atlas-global AI summaries, structured reasoning streams, versioned follow-ups, encrypted searchable local history, deletion, and atomic Markdown export for `plugins/multichat-desk`.

**Architecture:** Add reusable bounded host capabilities for stateless AI generation and user-confirmed chunked saves, and complete the encrypted plugin-storage path. Build the MultiChat summary and history domains above those APIs, keeping provider WebViews, Atlas global chat history, credentials, storage namespaces, and exported files isolated.

**Tech Stack:** Rust, Tokio, UniFFI, Swift 6/SwiftUI/AppKit, TypeScript 5.9, React 19, Vitest, XCTest, pnpm, Cargo.

---

## File responsibility map

### Shared Rust and FFI

- `crates/atlas-ai/src/sse.rs` — parse content and reasoning SSE events.
- `crates/atlas-ai/src/client.rs` — emit structured stream callbacks.
- `crates/atlas-ai/src/cli.rs` — route CLI text through content callbacks.
- `crates/atlas-ffi/src/atlas.udl` — expose structured stateless AI and bounded
  plugin-storage records/functions.
- `crates/atlas-ffi/src/lib.rs` — start stateless jobs and scope storage to the
  installed plugin identity.
- `crates/atlas-plugin-host/src/broker.rs` — canonical capability grants and
  storage-operation aliases.
- `crates/atlas-plugin-host/src/storage.rs` — encrypted prefix pagination.
- `crates/atlas-plugin-host/tests/capability_broker.rs` — capability security
  evidence.
- `crates/atlas-plugin-host/tests/storage_isolation.rs` — paging, limit, and
  isolation evidence.

### Public TypeScript API

- `packages/atlas-api/src/ai.ts` — typed `status/start/next/cancel`.
- `packages/atlas-api/src/files.ts` — typed chunked save transaction.
- `packages/atlas-api/src/storage.ts` — bounded `listItems`.
- `packages/atlas-api/src/index.ts` — public exports.
- `packages/atlas-api/test/ai.test.ts` — AI bounds and serialization.
- `packages/atlas-api/test/files.test.ts` — save ordering and validation.
- `packages/atlas-api/test/storage.test.ts` — storage compatibility and paging.

### macOS host

- `platforms/macos/Atlas/AIChat/AIChatBridge.swift` — accept the new reasoning
  callback without changing global transcript behavior.
- `platforms/macos/Atlas/Plugins/PluginPlatformAdapters.swift` — adapter
  lifecycle hook and shared payload decoding only.
- `platforms/macos/Atlas/Plugins/PluginStorageAdapter.swift` — real encrypted
  storage routing.
- `platforms/macos/Atlas/Plugins/PluginAIJobStore.swift` — bounded replay-safe
  in-memory jobs.
- `platforms/macos/Atlas/Plugins/PluginAIAdapter.swift` — global engine
  resolution and long-poll host API.
- `platforms/macos/Atlas/Plugins/PluginFileSaveAdapter.swift` — native save
  panel, chunk order, temporary file, atomic finish.
- `platforms/macos/Atlas/Plugins/PluginPlatformService.swift` — register
  adapters and cancel their session-owned resources.
- `platforms/macos/AtlasTests/PluginStorageAdapterTests.swift` — storage bridge.
- `platforms/macos/AtlasTests/PluginAIJobStoreTests.swift` — job invariants.
- `platforms/macos/AtlasTests/PluginAIAdapterTests.swift` — adapter behavior.
- `platforms/macos/AtlasTests/PluginFileSaveAdapterTests.swift` — export
  behavior.
- `platforms/macos/AtlasTests/PluginPlatformServiceTests.swift` — lifecycle
  integration.

### MultiChat plugin

- `plugins/multichat-desk/package.json` — declare Phase 3 capabilities and bump
  the plugin version.
- `plugins/multichat-desk/src/summaries/prompts/roles.json` — transformed
  pinned upstream prompt assets.
- `plugins/multichat-desk/src/summaries/roles.ts` — four stable role records.
- `plugins/multichat-desk/src/summaries/context.ts` — fair 192 KiB allocator.
- `plugins/multichat-desk/src/summaries/models.ts` — summary session types.
- `plugins/multichat-desk/src/summaries/controller.ts` — polling, cancellation,
  versions, follow-ups, checkpoints.
- `plugins/multichat-desk/src/history/models.ts` — conversation/history schema.
- `plugins/multichat-desk/src/history/repository.ts` — split-key persistence,
  repair, paging, and deletion.
- `plugins/multichat-desk/src/history/retention.ts` — 1000-record/28 MiB policy.
- `plugins/multichat-desk/src/history/search.ts` — cancelable full-content scan.
- `plugins/multichat-desk/src/history/export.ts` — deterministic Markdown and
  chunked host save.
- `plugins/multichat-desk/src/state/navigation.ts` — Workspace/Summary/History
  routes.
- `plugins/multichat-desk/src/ui/SummaryToolbar.tsx` — role/source/context
  controls.
- `plugins/multichat-desk/src/ui/SummaryMessage.tsx` — 48 KiB Markdown paging.
- `plugins/multichat-desk/src/ui/SummaryView.tsx` — summary interaction surface.
- `plugins/multichat-desk/src/ui/HistoryView.tsx` — tabs, search, paging,
  selection, deletion, export.
- `plugins/multichat-desk/src/workspace.tsx` — root orchestration and
  conversation persistence.
- `plugins/multichat-desk/test/*.test.ts(x)` — deterministic domain and UI
  evidence.

## Task 1: Add structured content and reasoning events to `atlas-ai`

**Files:**

- Modify: `crates/atlas-ai/src/sse.rs`
- Modify: `crates/atlas-ai/src/client.rs`
- Modify: `crates/atlas-ai/src/cli.rs`

- [ ] **Step 1: Write failing SSE and sink tests**

Add these tests to `crates/atlas-ai/src/sse.rs`:

```rust
#[test]
fn parses_reasoning_and_content_from_one_event() {
    let mut parser = SseParser::new();
    let events = parser.feed(concat!(
        "data: {\"choices\":[{\"delta\":{",
        "\"reasoning_content\":\"check\",",
        "\"content\":\"answer\"}}]}\n"
    ).as_bytes());
    assert_eq!(
        events,
        vec![
            SseEvent::ReasoningDelta("check".into()),
            SseEvent::ContentDelta("answer".into()),
        ]
    );
}

#[test]
fn accepts_reasoning_compatibility_field() {
    let mut parser = SseParser::new();
    assert_eq!(
        parser.feed(b"data: {\"choices\":[{\"delta\":{\"reasoning\":\"why\"}}]}\n"),
        vec![SseEvent::ReasoningDelta("why".into())]
    );
}

#[test]
fn preserves_split_utf8_event_data() {
    let mut parser = SseParser::new();
    let input = "data: {\"choices\":[{\"delta\":{\"content\":\"你好\"}}]}\n".as_bytes();
    let scalar = input.windows("好".len()).position(|window| window == "好".as_bytes()).unwrap();
    assert!(parser.feed(&input[..scalar + 1]).is_empty());
    assert_eq!(
        parser.feed(&input[scalar + 1..]),
        vec![SseEvent::ContentDelta("你好".into())]
    );
}
```

Update the existing content test to expect `SseEvent::ContentDelta`.

- [ ] **Step 2: Run the focused tests and verify failure**

Run:

```bash
cargo test -p atlas-ai sse
```

Expected: compilation fails because `ContentDelta` and `ReasoningDelta` do not
exist.

- [ ] **Step 3: Implement structured parsing**

Replace the event enum and parser buffer with:

```rust
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SseEvent {
    ContentDelta(String),
    ReasoningDelta(String),
    Done,
    Other,
}

#[derive(Default)]
pub struct SseParser {
    buf: Vec<u8>,
}

impl SseParser {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn feed(&mut self, chunk: &[u8]) -> Vec<SseEvent> {
        self.buf.extend_from_slice(chunk);
        let mut events = Vec::new();
        while let Some(newline) = self.buf.iter().position(|byte| *byte == b'\n') {
            let mut line: Vec<u8> = self.buf.drain(..=newline).collect();
            while matches!(line.last(), Some(b'\n' | b'\r')) {
                line.pop();
            }
            match std::str::from_utf8(&line) {
                Ok(line) => events.extend(Self::parse_line(line)),
                Err(_) => events.push(SseEvent::Other),
            }
        }
        events
    }

fn parse_line(line: &str) -> Vec<SseEvent> {
    let Some(payload) = line.strip_prefix("data:").map(str::trim_start) else {
        return Vec::new();
    };
    if payload.is_empty() {
        return Vec::new();
    }
    if payload == "[DONE]" {
        return vec![SseEvent::Done];
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(payload) else {
        return vec![SseEvent::Other];
    };
    let delta = value.pointer("/choices/0/delta");
    let mut events = Vec::new();
    let reasoning = delta
        .and_then(|value| value.get("reasoning_content"))
        .or_else(|| delta.and_then(|value| value.get("reasoning")))
        .and_then(serde_json::Value::as_str);
    if let Some(text) = reasoning.filter(|text| !text.is_empty()) {
        events.push(SseEvent::ReasoningDelta(text.to_owned()));
    }
    if let Some(text) = delta
        .and_then(|value| value.get("content"))
        .and_then(serde_json::Value::as_str)
        .filter(|text| !text.is_empty())
    {
        events.push(SseEvent::ContentDelta(text.to_owned()));
    }
    if events.is_empty() {
        events.push(SseEvent::Other);
    }
    events
}
}
```

Update every existing parser test to pass byte slices.

- [ ] **Step 4: Update the sink contract and callers**

Use this trait in `client.rs`:

```rust
pub trait StreamSink: Send + Sync {
    fn on_content_delta(&self, text: String);
    fn on_reasoning_delta(&self, text: String);
    fn on_done(&self);
    fn on_error(&self, message: String);
}
```

Route parser events exactly:

```rust
match event {
    SseEvent::ContentDelta(delta) => sink.on_content_delta(delta),
    SseEvent::ReasoningDelta(delta) => sink.on_reasoning_delta(delta),
    SseEvent::Done => {
        sink.on_done();
        return;
    }
    SseEvent::Other => {}
}
```

In `send_streaming`, remove the per-network-chunk
`String::from_utf8_lossy` conversion and call `parser.feed(&bytes)`, preserving
UTF-8 scalars split across transport chunks.

Replace every `sink.on_delta(text)` call in `cli.rs` with
`sink.on_content_delta(text)`. CLI implementations do not synthesize reasoning.

- [ ] **Step 5: Run the crate tests**

Run:

```bash
cargo test -p atlas-ai
```

Expected: all `atlas-ai` tests pass.

- [ ] **Step 6: Commit**

```bash
git add crates/atlas-ai/src/sse.rs crates/atlas-ai/src/client.rs crates/atlas-ai/src/cli.rs
git commit -m "feat(ai): stream structured reasoning events"
```

## Task 2: Expose stateless structured AI generation through UniFFI

**Files:**

- Modify: `crates/atlas-ffi/src/atlas.udl`
- Modify: `crates/atlas-ffi/src/lib.rs`
- Modify: `platforms/macos/Atlas/AIChat/AIChatBridge.swift`

- [ ] **Step 1: Add failing pure conversion tests**

Add to the AI test module in `crates/atlas-ffi/src/lib.rs`:

```rust
#[test]
fn stateless_messages_do_not_require_a_saved_session() {
    let messages = vec![
        AiGenerateMessage {
            role: "user".into(),
            content: "question".into(),
        },
        AiGenerateMessage {
            role: "assistant".into(),
            content: "answer".into(),
        },
    ];
    let converted = stateless_messages(messages).unwrap();
    assert_eq!(converted.len(), 2);
    assert_eq!(converted[0].role, atlas_ai::ChatRole::User);
    assert_eq!(converted[1].role, atlas_ai::ChatRole::Assistant);
    assert!(converted.iter().all(|message| message.image_paths.is_empty()));
}

#[test]
fn stateless_messages_reject_unknown_roles() {
    let error = stateless_messages(vec![AiGenerateMessage {
        role: "system".into(),
        content: "not allowed here".into(),
    }])
    .unwrap_err();
    assert!(error.to_string().contains("role"));
}

#[test]
fn stateless_cli_prompt_is_deterministic() {
    let prompt = stateless_cli_prompt(
        Some("Be exact.".into()),
        vec![
            AiGenerateMessage {
                role: "user".into(),
                content: "Q".into(),
            },
            AiGenerateMessage {
                role: "assistant".into(),
                content: "A".into(),
            },
        ],
    )
    .unwrap();
    assert_eq!(prompt, "[system]\nBe exact.\n\n[user]\nQ\n\n[assistant]\nA");
}
```

- [ ] **Step 2: Run the tests and verify failure**

Run:

```bash
cargo test -p atlas-ffi stateless
```

Expected: compilation fails because the stateless types and helpers are absent.

- [ ] **Step 3: Extend the UDL**

Add:

```udl
dictionary AiGenerateMessage {
    string role;
    string content;
};
```

Extend `AiChatStreamDelegate`:

```udl
callback interface AiChatStreamDelegate {
    void on_delta(u64 request_id, string text);
    void on_reasoning_delta(u64 request_id, string text);
    void on_done(u64 request_id);
    void on_error(u64 request_id, string message);
};
```

Add namespace functions:

```udl
[Throws=AtlasError]
u64 ai_generate_message(AiProviderConfig provider, string api_key, string? system_prompt, sequence<AiGenerateMessage> messages, AiChatStreamDelegate delegate);

[Throws=AtlasError]
u64 ai_generate_via_cli(string cli_id, string cli_path, string? model, string? system_prompt, sequence<AiGenerateMessage> messages, AiChatStreamDelegate delegate);
```

- [ ] **Step 4: Implement stateless conversion and shared request startup**

Add:

```rust
pub struct AiGenerateMessage {
    pub role: String,
    pub content: String,
}

fn stateless_messages(
    messages: Vec<AiGenerateMessage>,
) -> Result<Vec<atlas_ai::ChatMessage>, AtlasError> {
    messages
        .into_iter()
        .enumerate()
        .map(|(index, message)| {
            let role = match message.role.as_str() {
                "user" => atlas_ai::ChatRole::User,
                "assistant" => atlas_ai::ChatRole::Assistant,
                _ => {
                    return Err(AtlasError::AiError(format!(
                        "invalid stateless message role at index {index}"
                    )))
                }
            };
            Ok(atlas_ai::ChatMessage {
                id: format!("stateless-{index}"),
                role,
                text: message.content,
                image_paths: Vec::new(),
                timestamp_ms: 0,
                error: None,
            })
        })
        .collect()
}

fn stateless_cli_prompt(
    system_prompt: Option<String>,
    messages: Vec<AiGenerateMessage>,
) -> Result<String, AtlasError> {
    let mut parts = Vec::new();
    if let Some(system) = system_prompt.filter(|value| !value.trim().is_empty()) {
        parts.push(format!("[system]\n{system}"));
    }
    for message in messages {
        match message.role.as_str() {
            "user" | "assistant" => {
                parts.push(format!("[{}]\n{}", message.role, message.content));
            }
            _ => return Err(AtlasError::AiError("invalid stateless message role".into())),
        }
    }
    if parts.is_empty() {
        return Err(AtlasError::AiError("stateless request has no messages".into()));
    }
    Ok(parts.join("\n\n"))
}
```

Extract the request-ID, token, sink, and runtime spawn setup into a private
`start_ai_request` helper. Both existing session APIs and new stateless APIs
must call it, so cleanup behavior remains identical.

- [ ] **Step 5: Route reasoning through the delegate**

Add this method to `DelegateSink`:

```rust
fn on_reasoning_delta(&self, text: String) {
    self.delegate.on_reasoning_delta(self.request_id, text);
}
```

Rename its content implementation:

```rust
fn on_content_delta(&self, text: String) {
    self.delegate.on_delta(self.request_id, text);
}
```

Implement `ai_generate_message` by constructing `atlas_ai::SendRequest` from
the trusted `AiProviderConfig`, secret argument supplied by Swift, system
prompt, and `stateless_messages(messages)`. Implement
`ai_generate_via_cli` with `stateless_cli_prompt` and
`atlas_ai::run_prompt_via_cli`. Neither function calls `with_ai_store`.

- [ ] **Step 6: Keep the global chat bridge source-compatible**

Add this no-op to the existing Swift `StreamDelegate`:

```swift
func onReasoningDelta(requestId: UInt64, text: String) {
    // Global chat currently renders answer content only.
}
```

- [ ] **Step 7: Run Rust tests and generate-check the bridge**

Run:

```bash
cargo test -p atlas-ai
cargo test -p atlas-ffi
cargo check -p atlas-ffi
```

Expected: all commands pass and UniFFI scaffolding compiles.

- [ ] **Step 8: Commit**

```bash
git add crates/atlas-ffi/src/atlas.udl crates/atlas-ffi/src/lib.rs \
  platforms/macos/Atlas/AIChat/AIChatBridge.swift
git commit -m "feat(ai): expose stateless generation over ffi"
```

## Task 3: Add AI, save, and storage-alias capability enforcement

**Files:**

- Modify: `crates/atlas-plugin-host/src/broker.rs`
- Modify: `crates/atlas-plugin-host/tests/capability_broker.rs`

- [ ] **Step 1: Write failing broker tests**

Add:

```rust
#[test]
fn authorizes_phase3_capabilities_without_targets() {
    let manifest = manifest(&["ai.generate", "files.save", "storage.kv"]);
    let identity = PluginIdentity::from_manifest(&manifest);
    let broker = CapabilityBroker::for_manifest(
        &manifest,
        vec![
            CapabilityGrant::new(CapabilityId::AiGenerate, CapabilityTarget::Any),
            CapabilityGrant::new(CapabilityId::FilesSave, CapabilityTarget::Any),
            CapabilityGrant::new(CapabilityId::StorageKv, CapabilityTarget::Any),
        ],
    )
    .unwrap();

    assert!(broker.authorize(&identity, &request("ai.generate", None)).is_allowed());
    assert!(broker.authorize(&identity, &request("files.save", None)).is_allowed());
    assert!(broker.authorize(&identity, &request("storage.read", Some("history:x"))).is_allowed());
    assert!(broker.authorize(&identity, &request("storage.write", Some("history:x"))).is_allowed());
    assert!(broker.authorize(&identity, &request("storage.list", None)).is_allowed());
}

#[test]
fn phase3_targetless_capabilities_reject_resources() {
    let manifest = manifest(&["ai.generate", "files.save"]);
    let identity = PluginIdentity::from_manifest(&manifest);
    let broker = CapabilityBroker::for_manifest(
        &manifest,
        vec![
            CapabilityGrant::new(CapabilityId::AiGenerate, CapabilityTarget::Any),
            CapabilityGrant::new(CapabilityId::FilesSave, CapabilityTarget::Any),
        ],
    )
    .unwrap();
    assert_eq!(
        broker.authorize(
            &identity,
            &request("ai.generate", Some("https://example.com"))
        ).code(),
        Some("invalid-target")
    );
}
```

- [ ] **Step 2: Verify failure**

Run:

```bash
cargo test -p atlas-plugin-host --test capability_broker phase3
```

Expected: compilation fails because `AiGenerate` and `FilesSave` are absent.

- [ ] **Step 3: Implement canonical IDs and aliases**

Add enum variants and string mappings:

```rust
AiGenerate,
FilesSave,
```

```rust
Self::AiGenerate => "ai.generate",
Self::FilesSave => "files.save",
```

Parse canonical values and storage aliases:

```rust
"ai.generate" => Ok(Self::AiGenerate),
"files.save" => Ok(Self::FilesSave),
"storage.read" | "storage.write" | "storage.list" => Ok(Self::StorageKv),
```

In both manifest-target and request-target normalization, handle
`AiGenerate | FilesSave` explicitly:

```rust
CapabilityId::AiGenerate | CapabilityId::FilesSave => {
    if target.is_some() {
        Err(BrokerError::new(
            "invalid-target",
            format!("{} does not accept a target", capability.as_str()),
        ))
    } else {
        Ok(CapabilityTarget::Any)
    }
}
```

For request targets use the same branch with `resource`.

- [ ] **Step 4: Run broker and malicious-plugin tests**

Run:

```bash
cargo test -p atlas-plugin-host --test capability_broker
cargo test -p atlas-plugin-host --test malicious_plugins
```

Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add crates/atlas-plugin-host/src/broker.rs \
  crates/atlas-plugin-host/tests/capability_broker.rs
git commit -m "feat(plugins): authorize bounded phase3 capabilities"
```

## Task 4: Add bounded encrypted storage pagination and FFI access

**Files:**

- Modify: `crates/atlas-plugin-host/src/storage.rs`
- Modify: `crates/atlas-plugin-host/src/lib.rs`
- Modify: `crates/atlas-plugin-host/tests/storage_isolation.rs`
- Modify: `crates/atlas-ffi/src/atlas.udl`
- Modify: `crates/atlas-ffi/src/lib.rs`

- [ ] **Step 1: Write failing storage paging tests**

Add to `storage_isolation.rs`:

```rust
#[test]
fn list_is_prefix_scoped_cursor_paged_and_bounded() {
    let (_directory, storage) = test_store();
    let identity = PluginIdentity::new("plugin-a", "Atlas");
    for index in 0..60 {
        storage
            .put(
                &identity,
                format!("history:{index:03}").as_bytes(),
                format!("value-{index}").as_bytes(),
            )
            .unwrap();
    }
    storage.put(&identity, b"other:key", b"hidden").unwrap();

    let first = storage
        .list(&identity, b"history:", None, 25, true, 128 * 1024)
        .unwrap();
    assert_eq!(first.items.len(), 25);
    assert!(first.items.iter().all(|item| item.key.starts_with(b"history:")));
    assert!(first.next_cursor.is_some());

    let second = storage
        .list(
            &identity,
            b"history:",
            first.next_cursor.as_deref(),
            25,
            true,
            128 * 1024,
        )
        .unwrap();
    assert_eq!(second.items.len(), 25);
    assert_ne!(first.items[0].key, second.items[0].key);
}

#[test]
fn list_returns_oversized_key_without_value() {
    let (_directory, storage) = test_store();
    let identity = PluginIdentity::new("plugin-a", "Atlas");
    storage
        .put(&identity, b"history:large", &vec![b'x'; 140 * 1024])
        .unwrap();
    let page = storage
        .list(&identity, b"history:", None, 25, true, 128 * 1024)
        .unwrap();
    assert_eq!(page.items.len(), 1);
    assert!(page.items[0].oversized);
    assert!(page.items[0].value.is_none());
}
```

- [ ] **Step 2: Verify failure**

Run:

```bash
cargo test -p atlas-plugin-host --test storage_isolation list_
```

Expected: compilation fails because `PluginStorage::list` is absent.

- [ ] **Step 3: Implement lexical opaque-cursor paging**

Export these records from `storage.rs` and `lib.rs`:

```rust
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageListItem {
    pub key: Vec<u8>,
    pub value: Option<Vec<u8>>,
    pub oversized: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageListPage {
    pub items: Vec<StorageListItem>,
    pub next_cursor: Option<String>,
}
```

Implement:

```rust
pub fn list(
    &self,
    identity: &PluginIdentity,
    prefix: &[u8],
    cursor: Option<&str>,
    limit: usize,
    include_values: bool,
    max_response_bytes: usize,
) -> Result<StorageListPage, StorageError>
```

Validate `prefix` with the key-size limit, require `1..=50` items, decode the
cursor with `URL_SAFE_NO_PAD`, and iterate the existing `BTreeMap` strictly
after the decoded key. Stop on prefix mismatch or item limit. Count key and
included-value bytes; if one value would exceed the response budget, return the
key with `oversized: true`. Encode the final returned key as the next cursor
only when another matching key exists.

- [ ] **Step 4: Add storage FFI records and functions**

Add UDL dictionaries:

```udl
dictionary PluginStorageListItem {
    string key;
    string? value_json;
    boolean oversized;
};

dictionary PluginStorageListPage {
    sequence<PluginStorageListItem> items;
    string? next_cursor;
};
```

Add functions:

```udl
[Throws=AtlasError]
string? plugin_storage_read(string plugin_id, string key);
[Throws=AtlasError]
void plugin_storage_write(string plugin_id, string key, string value_json);
[Throws=AtlasError]
boolean plugin_storage_remove(string plugin_id, string key);
[Throws=AtlasError]
void plugin_storage_clear(string plugin_id);
[Throws=AtlasError]
PluginStorageListPage plugin_storage_list(string plugin_id, string prefix, string? cursor, u32 limit, boolean include_values);
```

Add a private FFI helper that resolves publisher from installed plugin status:

```rust
fn installed_plugin_identity(
    platform: &PluginPlatform,
    plugin_id: &str,
) -> Result<atlas_plugin_host::PluginIdentity, AtlasError> {
    let status = platform
        .manager
        .list_statuses()
        .map_err(plugin_error)?
        .into_iter()
        .find(|status| status.plugin_id == plugin_id)
        .ok_or_else(|| AtlasError::PluginError("plugin status is unavailable".into()))?;
    Ok(atlas_plugin_host::PluginIdentity::new(
        status.plugin_id,
        status.publisher,
    ))
}
```

Each FFI function resolves this identity, gets `PLUGIN_STORAGE`, and calls the
corresponding method. `plugin_storage_list` uses a fixed 128 KiB response budget
and converts keys/values with strict UTF-8; invalid stored JSON or UTF-8 returns
a stable plugin error.

- [ ] **Step 5: Add FFI scoping tests**

Test that `installed_plugin_identity` rejects an unknown plugin and that
storage pages never cross publisher/plugin identities. Use the existing
temporary plugin-platform fixture rather than global production storage.

- [ ] **Step 6: Run Rust tests**

Run:

```bash
cargo test -p atlas-plugin-host --test storage_isolation
cargo test -p atlas-plugin-host
cargo test -p atlas-ffi plugin_storage
```

Expected: all tests pass.

- [ ] **Step 7: Commit**

```bash
git add crates/atlas-plugin-host/src/storage.rs \
  crates/atlas-plugin-host/src/lib.rs \
  crates/atlas-plugin-host/tests/storage_isolation.rs \
  crates/atlas-ffi/src/atlas.udl crates/atlas-ffi/src/lib.rs
git commit -m "feat(plugins): add bounded encrypted storage paging"
```

## Task 5: Add typed AI, storage-list, and chunked-save TypeScript APIs

**Files:**

- Create: `packages/atlas-api/src/ai.ts`
- Create: `packages/atlas-api/src/files.ts`
- Modify: `packages/atlas-api/src/storage.ts`
- Modify: `packages/atlas-api/src/index.ts`
- Create: `packages/atlas-api/test/ai.test.ts`
- Create: `packages/atlas-api/test/files.test.ts`
- Create: `packages/atlas-api/test/storage.test.ts`

- [ ] **Step 1: Write failing public API tests**

In `ai.test.ts`, install a fake host and assert:

```ts
it("serializes a bounded stateless job lifecycle", async () => {
  const calls: Array<{ capability: string; payload: unknown }> = [];
  installHost({
    async request<T>(capability: string, payload: unknown): Promise<T> {
      calls.push({ capability, payload });
      if ((payload as { action: string }).action === "status") {
        return { configured: true, engineKind: "byok", engineName: "OpenAI", reasoningAvailable: true } as T;
      }
      if ((payload as { action: string }).action === "start") {
        return { jobId: "job-1", cursor: 0, engineKind: "byok", engineName: "OpenAI" } as T;
      }
      if ((payload as { action: string }).action === "next") {
        return { jobId: "job-1", cursor: 1, events: [{ sequence: 1, kind: "content", text: "ok" }] } as T;
      }
      return undefined as T;
    },
  });

  await ai.status();
  await ai.start({ systemPrompt: "role", messages: [{ role: "user", content: "question" }] });
  await ai.next("job-1", 0);
  await ai.cancel("job-1");
  expect(calls.map((call) => call.capability)).toEqual([
    "ai.generate", "ai.generate", "ai.generate", "ai.generate",
  ]);
  expect(calls.map((call) => (call.payload as { action: string }).action)).toEqual([
    "status", "start", "next", "cancel",
  ]);
});

it("rejects a start request above 192 KiB", async () => {
  await expect(ai.start({
    systemPrompt: "role",
    messages: [{ role: "user", content: "你".repeat(70_000) }],
  })).rejects.toMatchObject({ code: "invalid-argument" });
});
```

In `files.test.ts`, assert a handle, increasing indices, a 64 KiB chunk limit,
and cancellation. In `storage.test.ts`, assert existing get/set/remove
capabilities are unchanged and `listItems` calls `storage.list` with a page
size no greater than 50.

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm --filter @atlas/api test
```

Expected: new modules and methods are missing.

- [ ] **Step 3: Implement `ai.ts`**

Define the exact spec types and these constants:

```ts
const MAX_SYSTEM_BYTES = 64 * 1024;
const MAX_MESSAGE_BYTES = 128 * 1024;
const MAX_START_BYTES = 192 * 1024;
const MAX_MESSAGES = 64;
```

Use the existing browser-independent UTF-8 byte counter pattern from
`webview.ts`. Validate nonempty job IDs, nonnegative integer cursors, role
values, per-field limits, message count, and
`utf8Length(JSON.stringify(payload)) <= MAX_START_BYTES`.

Dispatch every action with:

```ts
host.request<T>("ai.generate", { action, ...payload });
```

- [ ] **Step 4: Implement `files.ts`**

Export the spec records and:

```ts
export const files = {
  async beginSave(request: SaveStart): Promise<SaveHandle | undefined> {
    validateSuggestedName(request.suggestedName);
    validateTotalBytes(request.totalBytes);
    const result = await host.request<SaveHandle | null>("files.save", {
      action: "begin",
      ...request,
    });
    return result ?? undefined;
  },
  appendSave(id: string, index: number, chunk: string) {
    if (!id.trim() || !Number.isInteger(index) || index < 0) invalid("invalid save chunk");
    if (utf8Length(chunk) > 64 * 1024) invalid("save chunk is too large");
    return host.request<void>("files.save", { action: "append", id, index, chunk });
  },
  finishSave(id: string) {
    return host.request<{ fileName: string }>("files.save", { action: "finish", id });
  },
  cancelSave(id: string) {
    return host.request<void>("files.save", { action: "cancel", id });
  },
};
```

Allow only `text/markdown`, `.md` suggested names up to 255 UTF-8 bytes, and
declared totals from 0 through 16 MiB.

- [ ] **Step 5: Add bounded storage listing**

Add `StorageListOptions`, `StorageListItem`, and `StorageListPage` to
`storage.ts`. Implement:

```ts
listItems(options: StorageListOptions) {
  const limit = options.limit ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return Promise.reject(new AtlasApiError("invalid-argument", "limit must be 1 through 50"));
  }
  return host.request<StorageListPage>("storage.list", {
    prefix: options.prefix,
    cursor: options.cursor,
    limit,
    includeValues: options.includeValues ?? false,
  });
},
```

Keep `getItem`, `setItem`, `removeItem`, `allItems`, and `clear`
source-compatible.

- [ ] **Step 6: Export and verify**

Export `ai`, `files`, and new types from `index.ts`.

Run:

```bash
pnpm --filter @atlas/api test
pnpm --filter @atlas/api typecheck
pnpm --filter @atlas/api build
```

Expected: all commands pass.

- [ ] **Step 7: Commit**

```bash
git add packages/atlas-api/src packages/atlas-api/test
git commit -m "feat(api): add bounded ai storage and save contracts"
```

## Task 6: Connect encrypted plugin storage on macOS

**Files:**

- Create: `platforms/macos/Atlas/Plugins/PluginStorageAdapter.swift`
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformService.swift`
- Create: `platforms/macos/AtlasTests/PluginStorageAdapterTests.swift`

- [ ] **Step 1: Write failing adapter tests**

Define a fake storage service and test typed JSON round trips:

```swift
@MainActor
func testStorageAdapterRoutesReadWriteRemoveClearAndList() async throws {
    let service = FakePluginStorageService()
    service.readResult = #"{"enabled":true}"#
    service.listResult = PluginStorageListPage(
        items: [
            PluginStorageListItem(
                key: "history:1",
                valueJson: #"{"title":"One"}"#,
                oversized: false
            )
        ],
        nextCursor: "cursor"
    )
    let adapter = PluginStorageAdapter(service: service)
    let context = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-a")

    let read = try await adapter.perform(
        context: context,
        request: request(capability: "storage.read", operation: "read", json: ["key": "prefs"])
    )
    XCTAssertEqual((read as? [String: Bool])?["enabled"], true)

    let page = try await adapter.perform(
        context: context,
        request: request(
            capability: "storage.list",
            operation: "list",
            json: ["prefix": "history:", "limit": 25, "includeValues": true]
        )
    )
    XCTAssertEqual(((page as? [String: Any])?["items"] as? [[String: Any]])?.count, 1)
}
```

Also assert plugin ID forwarding, invalid JSON, an unsupported operation, and
an oversized limit.

- [ ] **Step 2: Verify failure**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/PluginStorageAdapterTests
```

Expected: test compilation fails because the adapter is missing.

- [ ] **Step 3: Implement an injectable storage service**

Create:

```swift
protocol PluginStorageServing {
    func read(pluginID: String, key: String) throws -> String?
    func write(pluginID: String, key: String, valueJSON: String) throws
    func remove(pluginID: String, key: String) throws -> Bool
    func clear(pluginID: String) throws
    func list(
        pluginID: String,
        prefix: String,
        cursor: String?,
        limit: UInt32,
        includeValues: Bool
    ) throws -> PluginStorageListPage
}

struct LivePluginStorageService: PluginStorageServing {
    func read(pluginID: String, key: String) throws -> String? {
        try Atlas.pluginStorageRead(pluginId: pluginID, key: key)
    }
    func write(pluginID: String, key: String, valueJSON: String) throws {
        try Atlas.pluginStorageWrite(pluginId: pluginID, key: key, valueJson: valueJSON)
    }
    func remove(pluginID: String, key: String) throws -> Bool {
        try Atlas.pluginStorageRemove(pluginId: pluginID, key: key)
    }
    func clear(pluginID: String) throws {
        try Atlas.pluginStorageClear(pluginId: pluginID)
    }
    func list(
        pluginID: String,
        prefix: String,
        cursor: String?,
        limit: UInt32,
        includeValues: Bool
    ) throws -> PluginStorageListPage {
        try Atlas.pluginStorageList(
            pluginId: pluginID,
            prefix: prefix,
            cursor: cursor,
            limit: limit,
            includeValues: includeValues
        )
    }
}
```

`PluginStorageAdapter.capabilities` is
`["storage.read", "storage.write", "storage.list"]`. Decode payload bytes with
`JSONSerialization`. Write serializes only the `value` field; read/list parse
stored JSON back into Foundation JSON values. Clear and remove return
`NSNull()`.

- [ ] **Step 4: Register and verify**

Register `PluginStorageAdapter()` in the default router before file and
clipboard adapters.

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/PluginStorageAdapterTests \
  -only-testing:AtlasTests/PluginPlatformServiceTests
```

Expected: selected tests pass.

- [ ] **Step 5: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginStorageAdapter.swift \
  platforms/macos/Atlas/Plugins/PluginPlatformService.swift \
  platforms/macos/AtlasTests/PluginStorageAdapterTests.swift
git commit -m "feat(macos): connect encrypted plugin storage"
```

## Task 7: Build a replay-safe bounded macOS AI job store

**Files:**

- Create: `platforms/macos/Atlas/Plugins/PluginAIJobStore.swift`
- Create: `platforms/macos/AtlasTests/PluginAIJobStoreTests.swift`

- [ ] **Step 1: Write failing ownership, replay, limit, and terminal tests**

Add tests using a fixed clock:

```swift
@MainActor
func testBatchReplayAndAcknowledgement() throws {
    let store = PluginAIJobStore(clock: FakePluginClock(now: 100))
    let owner = PluginAIJobOwner(pluginID: "plugin-a", sessionID: "session-a")
    let id = try store.create(owner: owner, engineKind: "byok", engineName: "OpenAI")
    try store.attachRequestID(jobID: id, requestID: 7)
    try store.append(jobID: id, kind: .content, text: "one")
    try store.append(jobID: id, kind: .reasoning, text: "two")

    let first = try store.batch(jobID: id, owner: owner, after: 0)
    let replay = try store.batch(jobID: id, owner: owner, after: 0)
    XCTAssertEqual(first.events, replay.events)
    XCTAssertEqual(first.cursor, 2)
    XCTAssertTrue(try store.batch(jobID: id, owner: owner, after: 2).events.isEmpty)
}

@MainActor
func testForeignOwnerCannotReadOrCancelJob() throws {
    let store = PluginAIJobStore(clock: FakePluginClock(now: 100))
    let owner = PluginAIJobOwner(pluginID: "plugin-a", sessionID: "session-a")
    let foreign = PluginAIJobOwner(pluginID: "plugin-b", sessionID: "session-b")
    let id = try store.create(owner: owner, engineKind: "cli", engineName: "Codex")
    try store.attachRequestID(jobID: id, requestID: 7)
    XCTAssertThrowsError(try store.batch(jobID: id, owner: foreign, after: 0))
    XCTAssertThrowsError(try store.cancel(jobID: id, owner: foreign))
}
```

Also test one active job per owner, 64 KiB batches, 2 MiB total, a 10-minute
deadline, terminal replay for 60 seconds, and `cancel(owner:)` cleanup.

- [ ] **Step 2: Verify failure**

Run the new XCTest class. Expected: compilation fails because the job store is
missing.

- [ ] **Step 3: Implement the pure job store**

Define:

```swift
struct PluginAIJobOwner: Hashable {
    let pluginID: String
    let sessionID: String
}

protocol PluginClock {
    var now: TimeInterval { get }
}

enum PluginAIEventKind: String, Equatable {
    case content
    case reasoning
}

struct PluginAIEvent: Equatable {
    let sequence: Int
    let kind: PluginAIEventKind
    let text: String
}

enum PluginAIJobTerminal: Equatable {
    case completed
    case cancelled
    case failed(code: String, message: String)
}

struct PluginAIJobBatch: Equatable {
    let jobID: String
    let cursor: Int
    let events: [PluginAIEvent]
    let terminal: PluginAIJobTerminal?
}
```

Store an internal job with owner, optional trusted FFI request ID, engine
metadata, events, UTF-8 total, creation/deadline timestamps, and optional
terminal/time. Generate IDs with injected `() -> UUID`. `create` reserves the
owner and returns the opaque job ID before the engine starts;
`attachRequestID(jobID:requestID:)` records the trusted FFI ID exactly once
after startup. `requestID(jobID:owner:)` returns it only to the owning adapter.

`append` increments sequence and rejects any append after terminal or above
2 MiB. `batch` validates owner/cursor and accumulates events until adding the
next event would exceed 64 KiB. `markTerminal` is idempotent only for the same
terminal value. `reap` cancels running jobs past 10 minutes and removes terminal
jobs after 60 seconds. Never expose the FFI request ID in a batch.

- [ ] **Step 4: Run tests**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/PluginAIJobStoreTests
```

Expected: all job-store tests pass.

- [ ] **Step 5: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginAIJobStore.swift \
  platforms/macos/AtlasTests/PluginAIJobStoreTests.swift
git commit -m "feat(macos): add bounded plugin ai job store"
```

## Task 8: Route Atlas global AI through the plugin adapter

**Files:**

- Create: `platforms/macos/Atlas/Plugins/PluginAIAdapter.swift`
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformAdapters.swift`
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformService.swift`
- Create: `platforms/macos/AtlasTests/PluginAIAdapterTests.swift`
- Modify: `platforms/macos/AtlasTests/PluginPlatformServiceTests.swift`

- [ ] **Step 1: Write failing adapter tests with a fake engine**

Define `FakePluginAIEngine` implementing the production protocol. Test:

```swift
@MainActor
func testStartPollReasoningCompletionAndReplay() async throws {
    let engine = FakePluginAIEngine(
        status: .configured(kind: "byok", name: "OpenAI", reasoning: true)
    )
    let adapter = PluginAIAdapter(engine: engine, pollInterval: .milliseconds(1))
    let context = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-a")
    let start = try await adapter.perform(
        context: context,
        request: request(
            capability: "ai.generate",
            operation: "generate",
            json: [
                "action": "start",
                "systemPrompt": "role",
                "messages": [["role": "user", "content": "question"]],
            ]
        )
    ) as! [String: Any]
    let jobID = start["jobId"] as! String

    engine.emitReasoning("check")
    engine.emitContent("answer")
    engine.finish()

    let batch = try await adapter.perform(
        context: context,
        request: request(
            capability: "ai.generate",
            operation: "generate",
            json: ["action": "next", "jobId": jobID, "cursor": 0]
        )
    ) as! [String: Any]
    let events = batch["events"] as! [[String: Any]]
    XCTAssertEqual(events.map { $0["kind"] as! String }, ["reasoning", "content"])
    XCTAssertEqual((batch["terminal"] as! [String: Any])["state"] as! String, "completed")

    let replay = try await adapter.perform(
        context: context,
        request: request(
            capability: "ai.generate",
            operation: "generate",
            json: ["action": "next", "jobId": jobID, "cursor": 0]
        )
    ) as! [String: Any]
    XCTAssertEqual(
        (replay["events"] as! [[String: Any]]).map { $0["sequence"] as! Int },
        events.map { $0["sequence"] as! Int }
    )
}
```

Add tests proving:

- status omits keys, base URLs, provider IDs, and CLI paths;
- start rejects absent global configuration;
- a second start is `ai-busy`;
- cancel calls the trusted FFI request ID;
- a foreign session cannot poll or cancel;
- empty long-poll returns after its injected wait;
- session close cancels and removes the job.

- [ ] **Step 2: Verify failure**

Run the new test class. Expected: compilation fails because the adapter and
engine protocol are missing.

- [ ] **Step 3: Add adapter lifecycle cleanup**

Extend the protocol:

```swift
@MainActor
protocol PlatformCapabilityAdapter: AnyObject {
    var capabilities: Set<String> { get }
    func perform(
        context: PluginCapabilityContext,
        request: PluginHostRequestPayload
    ) async throws -> Any
    func cancelSession(pluginID: String, sessionID: String)
}

extension PlatformCapabilityAdapter {
    func cancelSession(pluginID: String, sessionID: String) {}
}
```

Make `PluginCapabilityRouter` retain one instance per registered adapter:

```swift
private var adapterInstances: [any PlatformCapabilityAdapter] = []
private var adapters: [String: any PlatformCapabilityAdapter] = [:]

init(adapters: [any PlatformCapabilityAdapter] = []) {
    for adapter in adapters {
        register(adapter)
    }
}

func register(_ adapter: any PlatformCapabilityAdapter) {
    adapterInstances.append(adapter)
    for capability in adapter.capabilities {
        adapters[capability] = adapter
    }
}

func cancelSession(pluginID: String, sessionID: String) {
    for adapter in adapterInstances {
        adapter.cancelSession(pluginID: pluginID, sessionID: sessionID)
    }
}
```

The ordered instance array ensures cleanup runs once per registered adapter;
the dictionary remains the capability lookup. Call router cleanup in
`.uiClose`, explicit command cancellation, and service shutdown.

- [ ] **Step 4: Implement the engine boundary**

Define:

```swift
enum PluginAIEngineStatus: Equatable {
    case unconfigured(recovery: String)
    case configured(kind: String, name: String, reasoning: Bool)
}

struct PluginAIInputMessage: Decodable, Equatable {
    let role: String
    let content: String
}

protocol PluginAIEngine: AnyObject {
    func status() -> PluginAIEngineStatus
    func start(
        systemPrompt: String,
        messages: [PluginAIInputMessage],
        sink: any AiChatStreamDelegate
    ) throws -> UInt64
    func cancel(requestID: UInt64)
}
```

`LivePluginAIEngine` owns `AIEngineStore` and `AIKeyVault`. For `.byok`, resolve
the stored provider from `aiListProviders`, read the key from the vault, and
call `aiGenerateMessage`. For `.cli`, call `aiGenerateViaCli` with the trusted
stored path. Return only kind/name/reasoning availability from `status`.

- [ ] **Step 5: Implement adapter actions**

`PluginAIAdapter.capabilities` is `["ai.generate"]`.

- `status`: return configured flag, safe engine fields, and recovery.
- `start`: decode and revalidate the 64-message/192 KiB request, create a job,
  create a delegate scoped to that job, start the engine, and attach its trusted
  request ID. Roll back the job if engine startup throws.
- `next`: reap, return an available batch immediately, otherwise asynchronously
  sleep in 50 ms increments until an event, terminal state, or 15-second
  deadline.
- `cancel`: validate owner, signal engine cancellation, and mark cancelled.

The delegate hops callbacks to `@MainActor`, appends content/reasoning, and marks
terminal with safe error mapping.

- [ ] **Step 6: Register and verify lifecycle**

Register one `PluginAIAdapter()` in the default router. On session close, call
router cleanup before removing the UI model.

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/PluginAIAdapterTests \
  -only-testing:AtlasTests/PluginAIJobStoreTests \
  -only-testing:AtlasTests/PluginPlatformServiceTests
```

Expected: all selected tests pass.

- [ ] **Step 7: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginAIAdapter.swift \
  platforms/macos/Atlas/Plugins/PluginPlatformAdapters.swift \
  platforms/macos/Atlas/Plugins/PluginPlatformService.swift \
  platforms/macos/AtlasTests/PluginAIAdapterTests.swift \
  platforms/macos/AtlasTests/PluginPlatformServiceTests.swift
git commit -m "feat(macos): expose atlas ai to plugins safely"
```

## Task 9: Add native chunked Markdown save transactions

**Files:**

- Create: `platforms/macos/Atlas/Plugins/PluginFileSaveAdapter.swift`
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformService.swift`
- Create: `platforms/macos/AtlasTests/PluginFileSaveAdapterTests.swift`

- [ ] **Step 1: Write failing save transaction tests**

Use a fake save panel and temporary directory. Test begin, two ordered chunks,
finish, and exact output:

```swift
@MainActor
func testChunkedSaveFinishesAtomically() async throws {
    let destination = temporaryDirectory.appendingPathComponent("report.md")
    let panel = FakePluginSavePanel(result: destination)
    let adapter = PluginFileSaveAdapter(panel: panel, timeout: 60)
    let context = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-a")

    let begin = try await adapter.perform(
        context: context,
        request: request(
            capability: "files.save",
            operation: "save",
            json: [
                "action": "begin",
                "suggestedName": "report.md",
                "contentType": "text/markdown",
                "totalBytes": 11,
            ]
        )
    ) as! [String: String]
    let id = begin["id"]!
    _ = try await adapter.perform(
        context: context,
        request: request(
            capability: "files.save",
            operation: "save",
            json: ["action": "append", "id": id, "index": 0, "chunk": "hello "]
        )
    )
    _ = try await adapter.perform(
        context: context,
        request: request(
            capability: "files.save",
            operation: "save",
            json: ["action": "append", "id": id, "index": 1, "chunk": "world"]
        )
    )
    _ = try await adapter.perform(
        context: context,
        request: request(
            capability: "files.save",
            operation: "save",
            json: ["action": "finish", "id": id]
        )
    )
    XCTAssertEqual(try String(contentsOf: destination), "hello world")
    XCTAssertFalse(FileManager.default.fileExists(atPath: adapter.temporaryPathForTest(id)))
}
```

Also test panel cancellation, invalid extension/content type, duplicate or
skipped index, total mismatch, 64 KiB chunk limit, 16 MiB total limit, foreign
session access, explicit cancel, timeout, and session cleanup.

- [ ] **Step 2: Verify failure**

Run the test class. Expected: compilation fails because the adapter is missing.

- [ ] **Step 3: Implement save panel and transaction state**

Define:

```swift
protocol PluginSavePanelPresenting {
    func chooseDestination(suggestedName: String) async -> URL?
}

@MainActor
final class LivePluginSavePanel: PluginSavePanelPresenting {
    func chooseDestination(suggestedName: String) async -> URL? {
        let panel = NSSavePanel()
        panel.title = "保存报告"
        panel.nameFieldStringValue = suggestedName
        panel.allowedContentTypes = [.markdown]
        panel.canCreateDirectories = true
        return panel.runModal() == .OK ? panel.url : nil
    }
}
```

Keep transaction state keyed by opaque UUID with owner, destination,
same-directory temporary URL, expected/observed bytes, next index, file handle,
and last-activity time.

Begin validates fields, asks the user, creates the adjacent temporary file with
owner-only permissions, and returns only the opaque ID. Append validates owner,
index, UTF-8 chunk size, and total before writing. Finish validates exact total,
synchronizes/closes the handle, and atomically replaces or moves the
destination. Cancel and cleanup close the handle and delete the temporary file.

- [ ] **Step 4: Register and verify**

Register `PluginFileSaveAdapter()` and rely on the Task 8 router lifecycle hook
for cleanup.

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/PluginFileSaveAdapterTests \
  -only-testing:AtlasTests/PluginPlatformServiceTests
```

Expected: all selected tests pass.

- [ ] **Step 5: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginFileSaveAdapter.swift \
  platforms/macos/Atlas/Plugins/PluginPlatformService.swift \
  platforms/macos/AtlasTests/PluginFileSaveAdapterTests.swift
git commit -m "feat(macos): add atomic plugin markdown saves"
```

## Task 10: Migrate the four summary roles and bounded context builder

**Files:**

- Create: `plugins/multichat-desk/src/summaries/prompts/roles.json`
- Create: `plugins/multichat-desk/src/summaries/roles.ts`
- Create: `plugins/multichat-desk/src/summaries/context.ts`
- Create: `plugins/multichat-desk/test/roles.test.ts`
- Create: `plugins/multichat-desk/test/context.test.ts`

- [ ] **Step 1: Write failing role and context tests**

Add:

```ts
it("exposes the four immutable roles in approved order", () => {
  expect(SUMMARY_ROLES.map(({ id, name, schemaVersion } ) => ({
    id, name, schemaVersion,
  }))).toEqual([
    { id: "comprehensive-best", name: "综合最佳", schemaVersion: 1 },
    { id: "fact-checker", name: "裁判找茬", schemaVersion: 1 },
    { id: "debate-verdict", name: "辩论裁决", schemaVersion: 1 },
    { id: "final-draft", name: "成稿汇总", schemaVersion: 1 },
  ]);
  expect(DEFAULT_SUMMARY_ROLE_ID).toBe("comprehensive-best");
  expect(SUMMARY_ROLES.every((role) => role.systemPrompt.includes("# Output Format")))
    .toBe(true);
});
```

Context tests must prove:

```ts
it("shares source budget fairly and marks every truncation", () => {
  const result = buildSummaryContext({
    role: SUMMARY_ROLES[0],
    question: "question",
    sources: [
      { providerId: "chatgpt", providerName: "ChatGPT", content: "a".repeat(180_000) },
      { providerId: "claude", providerName: "Claude", content: "b".repeat(180_000) },
    ],
    requirement: "",
    rounds: [],
    currentUserMessage: undefined,
    maxBytes: 192 * 1024,
  });
  expect(utf8Length(JSON.stringify(result.request))).toBeLessThanOrEqual(192 * 1024);
  expect(result.truncatedProviderIds).toEqual(["chatgpt", "claude"]);
  expect(result.request.messages[0].content).toContain("内容因 Atlas 请求上限被截断");
});

it("drops oldest rounds before truncating sources", () => {
  const result = buildSummaryContext(followUpFixture({ contextRounds: 2, maxBytes: 8_000 }));
  expect(result.includedRoundIds).toEqual(["round-2"]);
  expect(result.currentUserIncluded).toBe(true);
});
```

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/roles.test.ts \
  plugins/multichat-desk/test/context.test.ts
```

Expected: modules are missing.

- [ ] **Step 3: Migrate exact upstream prompt assets**

Transform the four YAML-front-matter Markdown files from pinned upstream commit
`6229f0e409dc7ef9b862ec2418fed4f56c11ee31` into one imported JSON array. Each
entry contains `upstreamId`, approved stable `id`, `name`, `description`,
`schemaVersion`, and the complete Markdown body as `systemPrompt`. Preserve the
body byte-for-byte after removing only the front matter and its separator.
Verify the body hashes:

```text
综合最佳  b48e34cd2c67278f1fbbf9ef987ae3b189cf06321bda413166410e5a86d3169d
裁判找茬  7375581635c1da658890687988f80fa7a6bf790182abe5fb1618666be69ed812
辩论裁决  6bfbe79c30cde5d3b4378069628c0a279d70cbb67ced491067554f17796858d1
成稿汇总  5fc65366fccb9ea30f5eb9b719c9ba17280c782a2b882a01fe321bd2af374c7a
```

The source location is:

```text
https://github.com/max-doo/MultiChat-desk/tree/6229f0e409dc7ef9b862ec2418fed4f56c11ee31/src/renderer/src/store/summary-prompts-defaults
```

Import `roles.json` from `roles.ts`; imported JSON is already supported by the
plugin builder and is embedded in the bundle. Validate every entry with a pure
`parsePromptAsset` function requiring the six fields above. The JSON
transformation and upstream source are recorded in `MIGRATION.md`.

- [ ] **Step 4: Implement role mapping and fair allocation**

Map upstream numeric IDs to approved stable IDs in `roles.ts`. Freeze the role
array and role objects.

In `context.ts`, export:

```ts
export interface SummarySource {
  providerId: ProviderId;
  providerName: string;
  content: string;
}

export interface SummaryContextResult {
  request: AIStartRequest;
  truncatedProviderIds: ProviderId[];
  includedRoundIds: string[];
  currentUserIncluded: boolean;
}

export function buildSummaryContext(input: SummaryContextInput): SummaryContextResult;
```

Reserve system prompt, question, labels, requirement, and JSON overhead first.
For initial generation, divide the remaining source bytes equally, then
redistribute unused shares. For follow-up, preserve current user text, include
newest completed rounds up to `contextRounds`, remove oldest rounds until the
request fits, then apply fair source truncation. Use a binary-search
`truncateUtf8` helper and the exact marker from the spec.

- [ ] **Step 5: Run tests and typecheck**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/roles.test.ts \
  plugins/multichat-desk/test/context.test.ts
pnpm --filter com.atlas.multichat-desk typecheck
```

Expected: all tests and typecheck pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/summaries \
  plugins/multichat-desk/test/roles.test.ts \
  plugins/multichat-desk/test/context.test.ts
git commit -m "feat(multichat): add summary roles and bounded context"
```

## Task 11: Implement encrypted conversation and summary history

**Files:**

- Create: `plugins/multichat-desk/src/history/models.ts`
- Create: `plugins/multichat-desk/src/history/repository.ts`
- Create: `plugins/multichat-desk/src/history/retention.ts`
- Create: `plugins/multichat-desk/src/history/search.ts`
- Create: `plugins/multichat-desk/src/summaries/models.ts`
- Create: `plugins/multichat-desk/test/history.test.ts`
- Create: `plugins/multichat-desk/test/retention.test.ts`
- Create: `plugins/multichat-desk/test/search.test.ts`

- [ ] **Step 1: Write failing repository tests**

Use an in-memory storage fake implementing get/set/remove/list. Prove:

```ts
it("records one turn per transaction token and updates partial results", async () => {
  const repository = repositoryFixture();
  await repository.recordWorkspaceState(workspaceResult({
    token: "txn-1",
    phase: "partial",
    prompt: "question",
    panes: [
      collectedPane("chatgpt", "answer-a"),
      failedPane("claude", "collection-timeout"),
    ],
  }));
  await repository.recordWorkspaceState(workspaceResult({
    token: "txn-1",
    phase: "completed",
    prompt: "question",
    panes: [
      collectedPane("chatgpt", "answer-a"),
      collectedPane("claude", "answer-b"),
    ],
  }));
  const record = await repository.getConversation(repository.currentConversationId!);
  expect(record.turns).toHaveLength(1);
  const turn = await repository.getTurn(record.turns[0].id);
  expect(turn.responses.map(({ status }) => status)).toEqual(["collected", "collected"]);
});

it("writes content before index and repairs an orphan", async () => {
  const storage = failingIndexStorage();
  const repository = new HistoryRepository(storage);
  await expect(repository.saveSummary(summaryFixture())).rejects.toThrow("index-write");
  storage.stopFailing();
  await repository.repair();
  expect((await repository.page("summary", undefined, 25)).items).toHaveLength(1);
});
```

Retention tests create 1002 records and a 29 MiB estimate, proving oldest
inactive eviction and protection of open/streaming IDs. Search tests prove full
content matching, cancellation-token replacement, deduplication, newest-first
ordering, and 25-result paging.

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/history.test.ts \
  plugins/multichat-desk/test/retention.test.ts \
  plugins/multichat-desk/test/search.test.ts
```

Expected: modules are missing.

- [ ] **Step 3: Add schema-versioned models**

Implement the exact Phase 3 spec interfaces with `schemaVersion: 1`. Add:

```ts
export type HistoryKind = "conversation" | "summary";

export interface HistoryIndexItem {
  id: string;
  kind: HistoryKind;
  title: string;
  createdAt: number;
  updatedAt: number;
  byteEstimate: number;
}

export interface HistoryPage {
  items: HistoryIndexItem[];
  nextCursor?: string;
}
```

Validate every decoded record: safe ID pattern, finite timestamps, known
provider IDs, known role IDs, bounded arrays, and expected schema version.
Invalid records are quarantined by key and excluded from UI results.

- [ ] **Step 4: Implement split-key repository and repair**

Use the key layout from the design. Index pages contain 25 metadata records.
Content records reference turn/message/version keys.

Write content keys first, index metadata second. Delete index first, then
referenced content. `repair()` uses `LocalStorage.listItems` with page size 25,
reconnects complete orphans, removes dangling references, and leaves malformed
records quarantined. Never call `allItems()`.

`recordWorkspaceState` uses transaction token as turn identity, upserts partial
state, and creates a new conversation anchor when provider selection changes or
the caller explicitly starts a new conversation.

- [ ] **Step 5: Implement retention and search**

`enforceRetention` sorts inactive records oldest first and removes until both
`count <= 1000` and estimated bytes `<= 28 * 1024 * 1024`. If the incoming
record alone exceeds the soft limit, throw `history-record-too-large` before
deleting existing records.

`searchHistory(query, token)` lowercases with `toLocaleLowerCase`, scans bounded
storage pages, loads oversized values by exact key, searches every field named
in the spec, checks token freshness between awaits, deduplicates IDs, and sorts
by `updatedAt` descending.

- [ ] **Step 6: Run tests**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/history.test.ts \
  plugins/multichat-desk/test/retention.test.ts \
  plugins/multichat-desk/test/search.test.ts
```

Expected: all history tests pass.

- [ ] **Step 7: Commit**

```bash
git add plugins/multichat-desk/src/history \
  plugins/multichat-desk/src/summaries/models.ts \
  plugins/multichat-desk/test/history.test.ts \
  plugins/multichat-desk/test/retention.test.ts \
  plugins/multichat-desk/test/search.test.ts
git commit -m "feat(multichat): persist searchable local history"
```

## Task 12: Implement summary streaming, versions, follow-ups, and checkpoints

**Files:**

- Create: `plugins/multichat-desk/src/summaries/controller.ts`
- Create: `plugins/multichat-desk/test/summary-controller.test.ts`

- [ ] **Step 1: Write failing controller tests**

Create a fake AI API and fake repository. Test:

```ts
it("streams content and reasoning into separate fields", async () => {
  const fixture = summaryControllerFixture([
    batch(2, [
      { sequence: 1, kind: "reasoning", text: "check" },
      { sequence: 2, kind: "content", text: "answer" },
    ]),
    terminalBatch(2, "completed"),
  ]);
  await fixture.controller.generate(fixture.input);
  await fixture.controller.settled();
  const version = fixture.controller.snapshot().session!.messages.at(-1)!.versions!.at(-1)!;
  expect(version.reasoning).toBe("check");
  expect(version.content).toBe("answer");
  expect(version.status).toBe("completed");
});

it("regeneration retains the prior completed version", async () => {
  const fixture = completedSummaryFixture("first");
  await fixture.controller.regenerate();
  await fixture.controller.settled();
  const versions = fixture.controller.snapshot().session!.messages.at(-1)!.versions!;
  expect(versions.map(({ content }) => content)).toEqual(["first", "second"]);
  expect(versions.at(-1)!.status).toBe("completed");
});

it("cancel keeps a labelled partial and leaves prior complete current", async () => {
  const fixture = streamingReplacementFixture();
  await fixture.controller.cancel();
  const assistant = fixture.controller.snapshot().session!.messages.at(-1)!;
  expect(assistant.versions!.at(-1)!.status).toBe("cancelled");
  expect(assistant.currentVersionId).toBe(assistant.versions![0].id);
});
```

Also test polling replay, empty batch continuation, failed terminal state,
retry without duplicate user message, context rounds 0/5/20, explicit version
selection, checkpoint cadence, and dispose cancellation.

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/summary-controller.test.ts
```

Expected: controller is missing.

- [ ] **Step 3: Implement controller state and dependencies**

Export:

```ts
export interface SummaryControllerDependencies {
  ai: Pick<typeof ai, "status" | "start" | "next" | "cancel">;
  history: HistoryRepository;
  now(): number;
  createId(): string;
}

export interface SummaryControllerState {
  status: "idle" | "starting" | "streaming" | "completed" | "cancelled" | "failed";
  aiStatus?: AIStatus;
  session?: SummarySession;
  activeJobId?: string;
  cursor: number;
  truncatedProviderIds: ProviderId[];
  errorCode?: string;
}
```

Provide `snapshot`, `subscribe`, `loadStatus`, `generate`, `cancel`,
`regenerate`, `followUp`, `retry`, `selectVersion`, `settled`, and `dispose`.
Only one polling loop may exist.

- [ ] **Step 4: Implement terminal and checkpoint rules**

On every batch:

1. reject a job-ID mismatch;
2. ignore sequence numbers not greater than cursor;
3. append event text to the matching field;
4. advance cursor;
5. checkpoint after 16 KiB of new text or 2 seconds;
6. continue polling unless terminal.

On completion, select the new version. On cancel/failure, keep a prior completed
version current. Persist every terminal state. `dispose` cancels the host job,
checkpoints partial state, clears subscribers, and waits for no further poll.

- [ ] **Step 5: Run tests**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/summary-controller.test.ts
```

Expected: all controller tests pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/summaries/controller.ts \
  plugins/multichat-desk/test/summary-controller.test.ts
git commit -m "feat(multichat): stream versioned atlas ai summaries"
```

## Task 13: Integrate navigation and conversation persistence

**Files:**

- Create: `plugins/multichat-desk/src/state/navigation.ts`
- Modify: `plugins/multichat-desk/src/workspace.tsx`
- Modify: `plugins/multichat-desk/src/ui/Composer.tsx`
- Modify: `plugins/multichat-desk/test/workspace.test.tsx`
- Create: `plugins/multichat-desk/test/navigation.test.ts`

- [ ] **Step 1: Write failing route and persistence tests**

Add:

```ts
it("does not expose summary until at least one answer is collected", () => {
  const fixture = renderWorkspace();
  expect(fixture.find("open-summary")).toBeUndefined();
  fixture.engine.replace(completedWorkspaceState());
  fixture.rerender();
  expect(fixture.find("open-summary")).toBeDefined();
});

it("opens summary without starting Atlas AI", () => {
  const fixture = renderWorkspace({ state: completedWorkspaceState() });
  fixture.dispatch("open-summary");
  expect(fixture.navigation.snapshot().route).toBe("summary");
  expect(fixture.ai.start).not.toHaveBeenCalled();
});

it("persists each terminal transaction token once", async () => {
  const fixture = renderWorkspace();
  fixture.engine.replace(partialWorkspaceState("txn-1"));
  fixture.rerender();
  fixture.engine.replace(completedWorkspaceState("txn-1"));
  fixture.rerender();
  await fixture.flush();
  expect(fixture.history.recordWorkspaceState).toHaveBeenCalledTimes(2);
  expect(fixture.history.turnCount("txn-1")).toBe(1);
});
```

Navigation tests prove Workspace/Summary/History transitions and restoration of
an opened history record.

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/workspace.test.tsx \
  plugins/multichat-desk/test/navigation.test.ts
```

Expected: new route and action are absent.

- [ ] **Step 3: Implement navigation state**

Use:

```ts
export type AppRoute =
  | { kind: "workspace" }
  | { kind: "summary"; summaryId?: string }
  | { kind: "history"; tab: HistoryKind; recordId?: string };

export function createNavigation(initial: AppRoute = { kind: "workspace" }) {
  let route = initial;
  const listeners = new Set<(route: AppRoute) => void>();
  return {
    snapshot: () => route,
    subscribe(listener: (next: AppRoute) => void) {
      listeners.add(listener);
      listener(route);
      return () => listeners.delete(listener);
    },
    navigate(next: AppRoute) {
      route = next;
      for (const listener of listeners) listener(route);
    },
  };
}
```

- [ ] **Step 4: Refactor the root without breaking CoreWorkspace**

Keep `CoreWorkspace` and `WorkspaceEngine` exports for Phase 2 tests. Add
optional `onOpenSummary(snapshot)` and `onOpenHistory()` props. Render
`open-summary` only when a pane is collected.

The default `Workspace` owns one engine, repository, summary controller, and
navigation store. Subscribe to engine state and call
`recordWorkspaceState` only for `partial` or `completed` phases. The repository
upsert makes repeated state emissions safe.

Route switching unmounts only plugin UI nodes. It does not destroy provider
profiles. Returning to Workspace renders the same engine and stable WebView
IDs.

- [ ] **Step 5: Run Phase 2 and new tests**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/workspace.test.tsx \
  plugins/multichat-desk/test/navigation.test.ts \
  plugins/multichat-desk/test/transaction.test.ts \
  plugins/multichat-desk/test/collection.test.ts
```

Expected: all tests pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/state/navigation.ts \
  plugins/multichat-desk/src/workspace.tsx \
  plugins/multichat-desk/src/ui/Composer.tsx \
  plugins/multichat-desk/test/workspace.test.tsx \
  plugins/multichat-desk/test/navigation.test.ts
git commit -m "feat(multichat): connect summary and history navigation"
```

## Task 14: Build the summary UI with bounded Markdown pages

**Files:**

- Create: `plugins/multichat-desk/src/ui/SummaryToolbar.tsx`
- Create: `plugins/multichat-desk/src/ui/SummaryMessage.tsx`
- Create: `plugins/multichat-desk/src/ui/SummaryView.tsx`
- Modify: `plugins/multichat-desk/src/workspace.tsx`
- Create: `plugins/multichat-desk/test/summary-ui.test.tsx`

- [ ] **Step 1: Write failing UI tests**

Render with the Atlas renderer and assert:

```ts
it("renders controls but does not generate on mount", () => {
  const fixture = renderSummary();
  expect(fixture.node("summary-role").value).toBe("comprehensive-best");
  expect(fixture.node("context-rounds").value).toBe("5");
  expect(fixture.node("reasoning-visible").value).toBe(false);
  expect(fixture.controller.generate).not.toHaveBeenCalled();
});

it("dispatches explicit generate stop regenerate followup and version actions", () => {
  const fixture = renderSummary({ state: completedSummaryState() });
  fixture.dispatch("generate-summary");
  fixture.dispatch("stop-summary");
  fixture.dispatch("regenerate-summary");
  fixture.dispatchText("follow-up-input", "What is uncertain?");
  fixture.dispatch("send-follow-up");
  fixture.dispatch("summary-version-previous");
  expect(fixture.controller.calls.map(({ method }) => method)).toEqual([
    "generate", "cancel", "regenerate", "followUp", "selectVersion",
  ]);
});

it("keeps every rendered markdown string at or below 48 KiB", () => {
  const fixture = renderSummary({ content: "你".repeat(80_000) });
  const detail = fixture.node("summary-content");
  expect(utf8Length(detail.markdown)).toBeLessThanOrEqual(48 * 1024);
  expect(fixture.node("summary-page-status").value).toMatch(/1 \\/ \d+/);
});
```

Also test source checkboxes, truncation warnings, unconfigured AI recovery,
reasoning collapse, auto-follow latest page, older-page selection, cancelled
labels, and retry.

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/summary-ui.test.tsx
```

Expected: UI modules are missing.

- [ ] **Step 3: Implement 48 KiB paging**

Export a pure:

```ts
export function markdownPages(value: string, maxBytes = 48 * 1024): string[];
```

Use UTF-8-safe binary truncation to fill pages. Empty content returns `[""]`.
`SummaryMessage` renders only the selected content page and, when enabled, only
the selected reasoning page with `Detail` Markdown nodes. Page actions use
stable IDs and never embed full content in labels or metadata.

- [ ] **Step 4: Implement toolbar and view behavior**

Use existing `Form.Dropdown`, `Form.Checkbox`, `Form.TextField`, `Detail`,
`ActionPanel`, and primitives. Context options are string values `0` through
`20`; default `5`. Role options come from `SUMMARY_ROLES`.

Generate is enabled only for configured AI and one or more selected collected
sources. Mounting, selecting, and navigating never call `ai.start`.

Reasoning is collapsed by default. Stop appears only while streaming.
Regenerate and follow-up require a completed version. Failed/cancelled partial
versions show status without becoming silently current.

- [ ] **Step 5: Run plugin UI tests**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/summary-ui.test.tsx \
  plugins/multichat-desk/test/workspace.test.tsx
```

Expected: all tests pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/ui/SummaryToolbar.tsx \
  plugins/multichat-desk/src/ui/SummaryMessage.tsx \
  plugins/multichat-desk/src/ui/SummaryView.tsx \
  plugins/multichat-desk/src/workspace.tsx \
  plugins/multichat-desk/test/summary-ui.test.tsx
git commit -m "feat(multichat): build streaming summary workspace"
```

## Task 15: Build history UI, deletion, and Markdown export

**Files:**

- Create: `plugins/multichat-desk/src/history/export.ts`
- Create: `plugins/multichat-desk/src/ui/HistoryView.tsx`
- Modify: `plugins/multichat-desk/src/workspace.tsx`
- Modify: `plugins/multichat-desk/package.json`
- Create: `plugins/multichat-desk/test/export.test.ts`
- Create: `plugins/multichat-desk/test/history-ui.test.tsx`

- [ ] **Step 1: Write failing export and UI tests**

Export test:

```ts
it("exports current versions in ordered chunks without private metadata", async () => {
  const host = fakeFiles();
  const markdown = summaryMarkdown(summaryExportFixture());
  await saveMarkdownReport(host, "report.md", markdown, false);
  expect(host.savedText()).toContain("# Summary title");
  expect(host.savedText()).toContain("## ChatGPT");
  expect(host.savedText()).toContain("## 综合最佳");
  expect(host.savedText()).not.toContain("apiKey");
  expect(host.savedText()).not.toContain("/Users/");
  expect(host.appendCalls.every(({ chunk }) => utf8Length(chunk) <= 64 * 1024))
    .toBe(true);
  expect(host.indices()).toEqual(host.indices().map((_, index) => index));
});
```

History UI tests assert:

- conversation/summary tabs;
- 25-item page and Load More;
- 250 ms debounced search;
- stale search cancellation;
- single-delete confirmation;
- bulk exact-count confirmation;
- deleting an open record returns to list;
- source-deleted summary remains readable;
- export cancellation is not shown as an error.

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/export.test.ts \
  plugins/multichat-desk/test/history-ui.test.tsx
```

Expected: modules and capabilities are missing.

- [ ] **Step 3: Implement deterministic Markdown generation**

`summaryMarkdown` and `conversationMarkdown` must emit:

```text
# <title>

- Created: <ISO-8601>
- Updated: <ISO-8601>

## Original question
<question>

## <provider name>
<complete answer>

## <role name>
<current completed content>

### Follow-up
<user and current completed assistant messages>
```

Reasoning is included only when the export checkbox is true. Do not include
failed raw errors, unselected versions, cookies, URLs with query strings,
profile IDs, absolute paths, or diagnostics.

Split Markdown at UTF-8 boundaries into chunks no larger than 64 KiB. Call
`beginSave`, append sequentially, and finish. On any append/finish error call
`cancelSave` in `finally`; on user panel cancellation return `{ cancelled:
true }`.

- [ ] **Step 4: Implement HistoryView**

Use `List` with search text and stable item IDs. Maintain tab, query,
search-generation token, page cursor, selected IDs, pending confirmation, and
opened record. Metadata lists contain no full content.

Render explicit confirmation actions:

```ts
const confirmationTitle = selectedIds.size === 1
  ? "Delete 1 record?"
  : `Delete ${selectedIds.size} records?`;
```

After deletion, refresh the current page and enforce retention. Export appears
on conversation and summary details.

- [ ] **Step 5: Declare capabilities and bump plugin version**

Change version to `0.3.0` and add:

```json
"ai.generate",
"files.save"
```

Keep `storage.kv`, all Phase 2 WebView hosts, and
`ui.webview.automation`.

- [ ] **Step 6: Run plugin tests, typecheck, build, and verifier**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test
pnpm --filter com.atlas.multichat-desk typecheck
phase3_ui_dir="$(mktemp -d /tmp/atlas-multichat-phase3-ui.XXXXXX)"
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output "$phase3_ui_dir/multichat-desk.atlasplugin"
cargo run -p atlas-plugin -- test \
  "$phase3_ui_dir/multichat-desk.atlasplugin"
```

Expected: plugin tests, build, and verifier pass with no undeclared
capability.

- [ ] **Step 7: Commit**

```bash
git add plugins/multichat-desk/src/history/export.ts \
  plugins/multichat-desk/src/ui/HistoryView.tsx \
  plugins/multichat-desk/src/workspace.tsx \
  plugins/multichat-desk/package.json \
  plugins/multichat-desk/test/export.test.ts \
  plugins/multichat-desk/test/history-ui.test.tsx
git commit -m "feat(multichat): add history management and export"
```

## Task 16: Document and run the Phase 3 release gate

**Files:**

- Modify: `plugins/multichat-desk/README.md`
- Modify: `plugins/multichat-desk/MIGRATION.md`
- Modify: `plugins/multichat-desk/SMOKE_MATRIX.md`
- Create: `plugins/multichat-desk/PHASE3_ACCEPTANCE.md`

If a gate exposes a regression, return to the owning task's exact test and
implementation files, make the smallest fix, rerun that task's focused checks,
and commit it as `fix(multichat): correct phase3 regression` before resuming
this gate. Do not mix
implementation fixes into the documentation commit.

- [ ] **Step 1: Document user-visible behavior and provenance**

README must document:

- manual Generate flow;
- Atlas global AI setup dependency;
- four roles;
- Stop/Retry/Regenerate/Follow-up/version controls;
- context-round meaning;
- local history/search/delete;
- Markdown export;
- privacy and size limits.

MIGRATION must name the four upstream prompt assets and pinned commit. The smoke
matrix must add separate CLI and BYOK rows for Generate, content stream,
reasoning stream when supported, Stop, Regenerate, Follow-up, restart
persistence, search, delete, and export. Unexecuted live checks remain
`NOT RUN`.

- [ ] **Step 2: Run formatting and static checks**

```bash
cargo fmt --all -- --check
pnpm --filter @atlas/react-renderer build
pnpm --filter @atlas/api typecheck
pnpm --filter @atlas/api build
pnpm --filter com.atlas.multichat-desk typecheck
```

Expected: every command exits zero.

- [ ] **Step 3: Run Rust regressions**

```bash
cargo test -p atlas-ai
cargo test -p atlas-ui-schema
cargo test -p atlas-plugin-protocol
cargo test -p atlas-plugin-host
cargo test -p atlas-plugin-builder
cargo test -p atlas-plugin-runner
cargo test -p atlas-ffi
cargo test -p atlas-plugin --tests
```

Expected: every command exits zero.

- [ ] **Step 4: Run TypeScript and plugin regressions**

```bash
pnpm --filter @atlas/react-renderer test
pnpm --filter @atlas/api test
pnpm exec vitest run plugins/multichat-desk/test
```

Expected: renderer, API, all Phase 2 suites, and all Phase 3 suites pass.

- [ ] **Step 5: Build-for-testing and run focused macOS suites**

First use the standard runner:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/AIChatBridgeTests \
  -only-testing:AtlasTests/PluginAIJobStoreTests \
  -only-testing:AtlasTests/PluginAIAdapterTests \
  -only-testing:AtlasTests/PluginStorageAdapterTests \
  -only-testing:AtlasTests/PluginFileSaveAdapterTests \
  -only-testing:AtlasTests/PluginPlatformServiceTests \
  -only-testing:AtlasTests/DynamicPluginViewTests \
  -only-testing:AtlasTests/PluginImportBoundaryTests \
  -only-testing:AtlasTests/MultiChatProviderContractTests
```

Expected: all selected tests pass. If the known Xcode worker materialization
issue recurs, record the exact standard-runner failure and run this bounded
fallback:

```bash
phase3_derived="$(mktemp -d /tmp/atlas-phase3-derived.XXXXXX)"
xcodebuild build-for-testing \
  -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -derivedDataPath "$phase3_derived"
phase3_test_bundle="$(find "$phase3_derived/Build/Products/Debug" \
  -name AtlasTests.xctest -print -quit)"
test -n "$phase3_test_bundle"
env DYLD_LIBRARY_PATH="$phase3_derived/Build/Products/Debug/Atlas.app/Contents/MacOS" \
  /Applications/Xcode.app/Contents/Developer/usr/bin/xctest \
  "$phase3_test_bundle"
```

Expected: build-for-testing succeeds and the direct XCTest bundle reports zero
failures. A direct XCTest pass is supplemental evidence; it does not erase the
standard-runner limitation.

Then build:

```bash
xcodebuild -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -configuration Debug -destination 'platform=macOS' build
```

Expected: Debug build succeeds.

- [ ] **Step 6: Build and verify old and new plugins**

```bash
phase3_gate_dir="$(mktemp -d /tmp/atlas-multichat-phase3.XXXXXX)"
cargo run -p atlas-plugin -- build plugins/ai-web-hub \
  --output "$phase3_gate_dir/ai-web-hub.atlasplugin"
cargo run -p atlas-plugin -- test \
  "$phase3_gate_dir/ai-web-hub.atlasplugin"
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output "$phase3_gate_dir/multichat-desk.atlasplugin"
cargo run -p atlas-plugin -- test \
  "$phase3_gate_dir/multichat-desk.atlasplugin"
```

Expected: both packages verify.

- [ ] **Step 7: Record direct evidence for all 19 acceptance criteria**

Create `PHASE3_ACCEPTANCE.md` with one row per criterion from the approved
design:

```markdown
| # | Requirement | Evidence | Result |
|---:|---|---|---|
| 1 | Capability enforcement | `cargo test -p atlas-plugin-host --test capability_broker` plus manifest inspection | PASS |
```

Every row must cite a command, test name, source inspection, built package, or
manual result that directly covers the requirement. `NOT RUN` is required for
live CLI/BYOK checks that cannot be executed without local configuration.
Do not infer live success from fake-engine tests.

- [ ] **Step 8: Check repository state and commit docs/gate fixes**

```bash
git diff --check
git status --short
git add plugins/multichat-desk/README.md \
  plugins/multichat-desk/MIGRATION.md \
  plugins/multichat-desk/SMOKE_MATRIX.md \
  plugins/multichat-desk/PHASE3_ACCEPTANCE.md
git commit -m "docs(multichat): document summaries and history"
```

Expected: no unrelated changes are staged, the commit succeeds, and the
worktree is clean.

## Spec coverage audit

| Design acceptance criterion | Implemented by | Release evidence |
|---:|---|---|
| 1. Capability enforcement | Tasks 3, 5, 15 | Task 16 Steps 3, 6, 7 |
| 2. No plugin-controlled secrets/endpoints/paths | Tasks 3, 8 | Task 16 Steps 5, 7 |
| 3. Stateless CLI and BYOK jobs | Tasks 2, 8 | Task 16 Steps 3, 5, 7 |
| 4. Content/reasoning separation | Tasks 1, 2, 7, 8, 12 | Task 16 Steps 3–5, 7 |
| 5. Bounded replay-safe polling and cleanup | Tasks 7, 8 | Task 16 Steps 5, 7 |
| 6. Four exact upstream roles | Task 10 | Task 16 Steps 4, 7 |
| 7. Manual-only generation | Tasks 13, 14 | Task 16 Steps 4, 7 |
| 8. Fair bounded context | Task 10 | Task 16 Steps 4, 7 |
| 9. Context rounds 0–20, default 5 | Tasks 10, 12, 14 | Task 16 Steps 4, 7 |
| 10. Honest versions/retry/cancellation | Tasks 12, 14 | Task 16 Steps 4, 7 |
| 11. Deduplicated conversation turns | Tasks 11, 13 | Task 16 Steps 4, 7 |
| 12. Restart-safe encrypted isolation | Tasks 4, 6, 11 | Task 16 Steps 3–5, 7 |
| 13. Bounded pages and full-content search | Tasks 4, 5, 11, 15 | Task 16 Steps 3–5, 7 |
| 14. Delete, repair, and retention | Tasks 11, 15 | Task 16 Steps 4, 7 |
| 15. Markdown below UI string limit | Task 14 | Task 16 Steps 4, 5, 7 |
| 16. Atomic chunked Markdown export | Tasks 5, 9, 15 | Task 16 Steps 4, 5, 7 |
| 17. Full automated release gates | Task 16 | Task 16 Steps 2–6 |
| 18. Honest macOS CLI/BYOK matrix | Task 16 | Task 16 Steps 1, 7 |
| 19. Verified `.atlasplugin` | Tasks 15, 16 | Task 16 Step 6 |

## Phase 3 completion rule

Do not begin Phase 4 merely because Tasks 1–15 are implemented. Phase 3 is
complete only after Task 16 has direct evidence for every one of the 19
acceptance criteria, package verification passes, and every unexecuted live
check is labelled honestly.
