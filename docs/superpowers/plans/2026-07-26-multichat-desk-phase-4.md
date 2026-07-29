# MultiChat Desk Phase 4 Implementation Plan

> **Superseded 2026-07-29.** MultiChat Desk was removed from Atlas together with
> the plugin WebView capability. This document is kept only as a design record;
> nothing here describes shipping behaviour.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the Atlas-native MultiChat migration with task assignment,
debate, safe file upload, Deep Research, image generation/download, and a
macOS quick window.

**Architecture:** Extend the existing typed WebView automation plan with
bounded host-owned file and feature steps, then build plugin workflow
controllers on the Phase 2 transaction and Phase 3 AI/history services. Add a
second plugin command and a generic native command-window toggle for the fixed
macOS shortcut.

**Tech Stack:** Rust 2021, Serde, TypeScript, React 19, Vitest, Swift 6,
SwiftUI/AppKit/WebKit, XCTest, UniFFI, pnpm, Cargo.

---

## File map

### Host/protocol/API

- Modify `crates/atlas-plugin-protocol/src/lib.rs`: advanced automation step
  wire fields and validation.
- Modify `crates/atlas-plugin-host/src/broker.rs`: authorize targetless
  user-driven file picking while retaining handle targets for reads.
- Modify `crates/atlas-plugin-host/tests/capability_broker.rs`: broker
  regression tests.
- Modify `packages/atlas-api/src/files.ts`: typed user file picker.
- Modify `packages/atlas-api/src/webview.ts`: typed feature, upload, and
  download steps.
- Modify `packages/atlas-api/test/capabilities.test.ts`: API serialization and
  bounds.
- Modify `platforms/macos/Atlas/Plugins/PluginPlatformAdapters.swift`:
  open-panel picker, metadata validation, and bounded bookmark reads.
- Modify `platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift`:
  filtered click/hover, upload, image fetch/download.
- Modify `platforms/macos/Atlas/Plugins/PluginPlatformService.swift`: shared
  bookmark store and quick-window presentation/toggle.
- Modify `platforms/macos/Atlas/AtlasApp.swift`: fixed quick-command hotkey.
- Modify `platforms/macos/AtlasTests/DynamicPluginViewTests.swift`: WebView
  feature/file fixture coverage.
- Modify `platforms/macos/AtlasTests/PluginPlatformServiceTests.swift`: picker,
  quick window, toggle, and command dispatch coverage.
- Modify `platforms/macos/AtlasTests/GlobalHotkeyServiceTests.swift`: fixed
  shortcut simulation coverage.

### Plugin

- Modify `plugins/multichat-desk/package.json`: capability, version, and quick
  command.
- Modify `plugins/multichat-desk/src/providers/schema.ts`: feature plan schema.
- Modify `plugins/multichat-desk/src/providers/catalog.json`: pinned upstream
  8/9/3 feature coverage and upload targets.
- Modify `plugins/multichat-desk/src/automation/plans.ts`: feature/file plan
  builders.
- Modify `plugins/multichat-desk/src/automation/transaction.ts`: per-target
  prompts and mode activation rollback.
- Create `plugins/multichat-desk/src/workflows/modes.ts`: mode support and
  activation helpers.
- Create `plugins/multichat-desk/src/workflows/uploads.ts`: upload batch state
  and failed-pane retry.
- Create `plugins/multichat-desk/src/workflows/task-assignment.ts`: task split
  AI job, parser, state, and assignment preparation.
- Create `plugins/multichat-desk/src/workflows/debate-prompts.ts`: deterministic
  stage and prompt construction.
- Create `plugins/multichat-desk/src/workflows/debate.ts`: debate state machine,
  execution, checkpointing, and recovery.
- Create `plugins/multichat-desk/src/ui/WorkflowToolbar.tsx`: workspace workflow
  and mode controls.
- Create `plugins/multichat-desk/src/ui/TaskAssignmentView.tsx`: task split,
  edit, prepare, and send UI.
- Create `plugins/multichat-desk/src/ui/DebateView.tsx`: debate configuration,
  controls, transcript, and verdict action.
- Create `plugins/multichat-desk/src/ui/UploadStatus.tsx`: upload partial/retry
  presentation.
- Modify `plugins/multichat-desk/src/ui/Composer.tsx`: mode, attach, task, and
  debate entry actions.
- Modify `plugins/multichat-desk/src/ui/Pane.tsx`: generated-image download.
- Modify `plugins/multichat-desk/src/state/navigation.ts`: task and debate
  routes.
- Modify `plugins/multichat-desk/src/workspace.tsx`: compose all Phase 4
  controllers and routes.
- Create `plugins/multichat-desk/src/quick.tsx`: compact single-provider
  command with persisted provider and draft carry.

### Plugin tests and evidence

- Create `plugins/multichat-desk/test/modes.test.ts`
- Create `plugins/multichat-desk/test/uploads.test.ts`
- Create `plugins/multichat-desk/test/task-assignment.test.ts`
- Create `plugins/multichat-desk/test/debate-prompts.test.ts`
- Create `plugins/multichat-desk/test/debate.test.ts`
- Create `plugins/multichat-desk/test/advanced-workflows-ui.test.tsx`
- Create `plugins/multichat-desk/test/quick.test.tsx`
- Modify provider fixture HTML files only where a feature contract needs a
  static feature, file, or generated-image node.
- Create `plugins/multichat-desk/PHASE4_ACCEPTANCE.md`
- Modify `plugins/multichat-desk/README.md`,
  `plugins/multichat-desk/MIGRATION.md`,
  `plugins/multichat-desk/SMOKE_MATRIX.md`, and
  `plugins/multichat-desk/THIRD_PARTY_NOTICES.md`.

## Task 1: Extend the Rust automation protocol

**Files:**
- Modify: `crates/atlas-plugin-protocol/src/lib.rs:134-275`

- [ ] **Step 1: Write failing protocol validation tests**

Add tests that construct:

```rust
WebViewAutomationStep {
    kind: WebViewAutomationStepKind::UploadFile,
    selectors: vec!["input[type=file]".into()],
    value: None,
    match_policy: SelectorMatch::FirstVisible,
    format: None,
    stable_ms: None,
    texts: Vec::new(),
    exclude_texts: Vec::new(),
    exact_text: false,
    optional: false,
    delay_ms: None,
    file_handle: Some("550e8400-e29b-41d4-a716-446655440000".into()),
    suggested_name: None,
}
```

and verify empty/oversized handles, invalid delays, oversized text filters, and
unsafe download names fail while valid click, hover, upload, and download steps
round-trip through JSON.

- [ ] **Step 2: Run the focused test and confirm red**

Run:

```bash
cargo test -p atlas-plugin-protocol webview_automation -- --nocapture
```

Expected: compile failure because the new fields and variants do not exist.

- [ ] **Step 3: Add the minimal wire model and validation**

Add these bounded fields:

```rust
pub const MAX_WEBVIEW_TEXT_FILTERS: usize = 16;
pub const MAX_WEBVIEW_TEXT_FILTER_BYTES: usize = 512;
pub const MAX_WEBVIEW_DELAY_MS: u64 = 2_000;
pub const MAX_WEBVIEW_FILE_HANDLE_BYTES: usize = 128;
pub const MAX_WEBVIEW_FILE_NAME_BYTES: usize = 255;

pub struct WebViewAutomationStep {
    // existing fields
    #[serde(default)]
    pub texts: Vec<String>,
    #[serde(default)]
    pub exclude_texts: Vec<String>,
    #[serde(default)]
    pub exact_text: bool,
    #[serde(default)]
    pub optional: bool,
    pub delay_ms: Option<u64>,
    pub file_handle: Option<String>,
    pub suggested_name: Option<String>,
}

pub enum WebViewAutomationStepKind {
    Wait,
    ReplaceText,
    Click,
    Hover,
    WaitForStableContent,
    Extract,
    UploadFile,
    DownloadImage,
}
```

Require `file_handle` only for `UploadFile`, a safe raster extension only for
`DownloadImage`, and reject file-only fields on other variants.

- [ ] **Step 4: Run protocol tests and formatting**

Run:

```bash
cargo fmt --all -- --check
cargo test -p atlas-plugin-protocol
```

Expected: both pass.

- [ ] **Step 5: Commit**

```bash
git add crates/atlas-plugin-protocol/src/lib.rs
git commit -m "feat(plugins): extend webview automation protocol"
```

## Task 2: Add the typed file picker and API steps

**Files:**
- Modify: `packages/atlas-api/src/files.ts`
- Modify: `packages/atlas-api/src/webview.ts`
- Modify: `packages/atlas-api/test/capabilities.test.ts`

- [ ] **Step 1: Write failing TypeScript tests**

Use the test host to assert:

```ts
await files.pick({
  allowedContentTypes: ["image/*", "application/pdf"],
  maxBytes: 16 * 1024 * 1024,
});
expect(request).toMatchObject({
  capability: "files.user-selected",
  payload: { action: "pick", allowedContentTypes: ["image/*", "application/pdf"] },
});

await webview.run({
  nodeId: "slot-0-chatgpt",
  expectedHost: "chatgpt.com",
  timeoutMs: 10_000,
  steps: [{
    kind: "uploadFile",
    selectors: ["input[type=file]", "#prompt-textarea"],
    fileHandle: "550e8400-e29b-41d4-a716-446655440000",
  }],
});
```

Also assert invalid MIME patterns, more than 16 types, max bytes above 16 MiB,
unsafe suggested names, filter overflow, and delay over 2,000 ms reject before
transport.

- [ ] **Step 2: Run and confirm red**

Run:

```bash
pnpm --filter @atlas/api test
```

Expected: failing imports/types for `files.pick`, `uploadFile`, and
`downloadImage`.

- [ ] **Step 3: Implement `files.pick`**

Add:

```ts
export interface UserSelectedFile {
  handle: string;
  name: string;
  contentType: string;
  size: number;
}

async pick(request: PickFileRequest): Promise<UserSelectedFile | undefined> {
  validatePick(request);
  const result = await host.request<UserSelectedFile | null>(
    "files.user-selected",
    { action: "pick", ...request },
  );
  return result ?? undefined;
}
```

Allow only the design's image, PDF, and document/text content type list and
enforce the 16 MiB host ceiling in the client.

- [ ] **Step 4: Implement advanced WebView step validation**

Add discriminated variants for `hover`, `uploadFile`, and `downloadImage`, and
optional click fields. Serialize selector/text arrays as mutable arrays while
leaving `AbortSignal` outside the payload.

- [ ] **Step 5: Run API tests and typecheck**

Run:

```bash
pnpm --filter @atlas/api test
pnpm --filter @atlas/api typecheck
pnpm --filter @atlas/api build
```

Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add packages/atlas-api/src/files.ts packages/atlas-api/src/webview.ts \
  packages/atlas-api/test/capabilities.test.ts
git commit -m "feat(api): add safe webview file operations"
```

## Task 3: Authorize and present user-selected files

**Files:**
- Modify: `crates/atlas-plugin-host/src/broker.rs:256-409`
- Modify: `crates/atlas-plugin-host/tests/capability_broker.rs`
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformAdapters.swift:210-292`
- Modify: `platforms/macos/AtlasTests/PluginPlatformServiceTests.swift`

- [ ] **Step 1: Write failing broker tests**

Assert:

```rust
assert!(broker
    .authorize(&identity, &request_with("files.user-selected", "pick", None))
    .is_allowed());
assert_eq!(
    broker
        .authorize(&identity, &request_with("files.user-selected", "read", None))
        .code(),
    Some("missing-target")
);
```

Keep the existing opaque handle allowed and absolute path denied assertions.

- [ ] **Step 2: Run broker test and confirm red**

Run:

```bash
cargo test -p atlas-plugin-host --test capability_broker
```

Expected: targetless `pick` is denied.

- [ ] **Step 3: Make request target operation-aware**

Pass the request operation into `request_target` and implement:

```rust
CapabilityId::FilesUserSelected if operation == "pick" && resource.is_none() => {
    Ok(CapabilityTarget::Any)
}
CapabilityId::FilesUserSelected => {
    required_target(resource, "bookmark").map(CapabilityTarget::Bookmark)
}
```

No other capability behavior changes.

- [ ] **Step 4: Write failing Swift picker tests**

Inject a picker closure and bookmark store. Cover selected, cancelled,
oversized, directory, unsafe name, unsupported type, and a handle issued for
plugin A being unreadable for plugin B.

- [ ] **Step 5: Implement the macOS picker**

Add a `PluginFilePicking` seam backed by `NSOpenPanel`, parse a bounded payload,
derive `URLResourceValues`, and return:

```swift
[
    "handle": handle,
    "name": url.lastPathComponent,
    "contentType": contentType,
    "size": size,
]
```

Make `read(pluginID:handle:maxBytes:)` reject content over the bound before
loading it. Keep existing read behavior compatible.

- [ ] **Step 6: Run focused Rust and Swift tests**

Run:

```bash
cargo test -p atlas-plugin-host --test capability_broker
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/PluginPlatformServiceTests
```

Expected: pass.

- [ ] **Step 7: Commit**

```bash
git add crates/atlas-plugin-host/src/broker.rs \
  crates/atlas-plugin-host/tests/capability_broker.rs \
  platforms/macos/Atlas/Plugins/PluginPlatformAdapters.swift \
  platforms/macos/AtlasTests/PluginPlatformServiceTests.swift
git commit -m "feat(plugins): broker user-selected file picks"
```

## Task 4: Execute filtered feature steps in WKWebView

**Files:**
- Modify: `platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift`
- Modify: `platforms/macos/AtlasTests/DynamicPluginViewTests.swift`

- [ ] **Step 1: Add failing WKWebView fixture tests**

Load a static page containing duplicate buttons, excluded text, and a hover
listener. Verify:

```swift
let plan = automationPayload(steps: [
    .click(
        selectors: ["button"],
        texts: ["Deep Research", "深度研究"],
        excludeTexts: ["Search"],
        optional: false,
        delayMs: 10
    ),
    .hover(selectors: [".generated-image"], optional: false),
])
```

clicks only the intended visible node, optional absence advances, required
absence fails, hover sets the fixture flag, and oversized fields fail decode.

- [ ] **Step 2: Run and confirm red**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/DynamicPluginViewTests
```

Expected: new request kinds do not decode.

- [ ] **Step 3: Extend request decoding and element lookup**

Add Swift fields matching the Rust camelCase wire model. Replace `pick()` with
a fixed lookup that:

```javascript
const normalized = value => (value || "").trim().toLocaleLowerCase();
const textMatches = element => {
  const text = normalized(element.innerText || element.textContent || "");
  const included = texts.length === 0 || texts.some(candidate =>
    exactText ? text === normalized(candidate) : text.includes(normalized(candidate))
  );
  return included && !excludeTexts.some(candidate =>
    text.includes(normalized(candidate))
  );
};
```

Selectors and match policy remain data arguments. Add fixed hover events and
bounded post-step delay. Do not interpolate plugin strings into source.

- [ ] **Step 4: Run focused Swift tests**

Run the same DynamicPluginViewTests command. Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift \
  platforms/macos/AtlasTests/DynamicPluginViewTests.swift
git commit -m "feat(plugins): add declarative feature automation"
```

## Task 5: Execute host-owned upload and image download

**Files:**
- Modify: `platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift`
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformService.swift`
- Modify: `platforms/macos/AtlasTests/DynamicPluginViewTests.swift`

- [ ] **Step 1: Add failing upload and download tests**

Use temporary files and static WebViews to prove:

- `uploadFile` sets a real `FileList` on `input[type=file]`;
- fallback drop receives a `File` on the selected target;
- wrong-plugin handles fail;
- navigation/teardown cancels transfer;
- `downloadImage` handles PNG data and blob URLs;
- SVG, HTML, wrong magic, oversized bytes, and unsafe names fail;
- cancelled save returns no output and writes nothing.

The fixture exposes only file name/type/size, never a path.

- [ ] **Step 2: Run and confirm red**

Run DynamicPluginViewTests. Expected: upload/download kinds return unsupported.

- [ ] **Step 3: Share the bookmark store**

Construct one `KeychainPluginBookmarkStore` in `PluginPlatformService.init` and
inject it into both `PluginFileAdapter` and
`PluginWebViewAutomationAdapter`.

- [ ] **Step 4: Implement upload**

Resolve and bounded-read the file under security scope. Pass Base64, file name,
and host-derived type as script arguments. The fixed script creates:

```javascript
const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
const file = new File([bytes], fileName, { type: contentType });
const transfer = new DataTransfer();
transfer.items.add(file);
```

Assign to a matching file input and dispatch `input`/`change`; otherwise
dispatch `dragenter`, `dragover`, and `drop` to the selected target.

- [ ] **Step 5: Implement image download**

Fetch the selected image inside the page, return bounded Base64 to the host
adapter only, validate raster MIME and magic bytes, present an injected save
panel seam, then write with `.atomic`. Return the final file name only.

- [ ] **Step 6: Run focused Swift tests**

Run DynamicPluginViewTests. Expected: pass.

- [ ] **Step 7: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift \
  platforms/macos/Atlas/Plugins/PluginPlatformService.swift \
  platforms/macos/AtlasTests/DynamicPluginViewTests.swift
git commit -m "feat(plugins): transfer files through owned webviews"
```

## Task 6: Migrate advanced provider contracts

**Files:**
- Modify: `plugins/multichat-desk/src/providers/schema.ts`
- Modify: `plugins/multichat-desk/src/providers/catalog.json`
- Modify: `plugins/multichat-desk/test/providers.test.ts`
- Create: `plugins/multichat-desk/test/modes.test.ts`
- Modify: `plugins/multichat-desk/test/fixtures/*/input-ready.html`

- [ ] **Step 1: Write failing schema/coverage tests**

Assert:

```ts
expect(catalog.filter(p => p.deepResearch)).toHaveLength(8);
expect(catalog.filter(p => p.imageGeneration)).toHaveLength(9);
expect(catalog.filter(p => p.imageDownload)).toHaveLength(3);
expect(catalog.every(p => p.uploadSelectors.length > 0)).toBe(true);
```

Verify exact provider ID sets from the design, selector/text/delay bounds,
non-empty cancel plans, and no regex/executable fields.

- [ ] **Step 2: Run and confirm red**

Run:

```bash
pnpm --filter com.atlas.multichat-desk test -- providers.test.ts modes.test.ts
```

Expected: missing schema fields and coverage.

- [ ] **Step 3: Add the feature schema**

Define `ProviderFeatureStep`, `ProviderFeaturePlan`, and
`ProviderImageDownloadPlan`. Validate one-to-eight steps, one-to-sixteen
selectors/texts, 512-byte texts, and 0–2,000 ms delays.

- [ ] **Step 4: Migrate pinned selector data**

Encode the exact eight research, nine image-generation, and three image
download provider plans from upstream commit `6229f0e...`. Convert upstream
regex alternatives to explicit literal text alternatives and preserve ordered
CSS candidates, optional steps, exclusions, delays, and hover behavior.

- [ ] **Step 5: Add fixture nodes and contract assertions**

Each feature fixture includes only the minimum DOM nodes needed for its
declared plan. Use a DOM test harness to assert the first viable ordered step
matches the intended node.

- [ ] **Step 6: Run plugin tests/typecheck**

Run:

```bash
pnpm --filter com.atlas.multichat-desk test
pnpm --filter com.atlas.multichat-desk typecheck
```

Expected: pass.

- [ ] **Step 7: Commit**

```bash
git add plugins/multichat-desk/src/providers \
  plugins/multichat-desk/test/providers.test.ts \
  plugins/multichat-desk/test/modes.test.ts \
  plugins/multichat-desk/test/fixtures
git commit -m "feat(multichat): migrate advanced provider contracts"
```

## Task 7: Extend broadcast preparation for modes and distinct prompts

**Files:**
- Modify: `plugins/multichat-desk/src/automation/plans.ts`
- Modify: `plugins/multichat-desk/src/automation/transaction.ts`
- Create: `plugins/multichat-desk/src/workflows/modes.ts`
- Modify: `plugins/multichat-desk/test/transaction.test.ts`
- Modify: `plugins/multichat-desk/test/modes.test.ts`

- [ ] **Step 1: Write failing transaction tests**

Verify:

```ts
await transaction.prepareAssignments(
  [
    { target: chatgpt, prompt: "【任务 1】\n研究 A" },
    { target: gemini, prompt: "【任务 2】\n研究 B" },
  ],
  { label: "竞品研究", mode: "deepResearch" },
);
```

runs all feature enable plans before any input plan, fills distinct prompts,
requires confirm before send, and rolls back activated modes plus filled inputs
when any pane fails. Unsupported mode must fail before the port is called.

- [ ] **Step 2: Run and confirm red**

Run transaction and modes tests. Expected: method missing.

- [ ] **Step 3: Add feature plan builders**

Convert provider feature data to `webview.run` steps with `click`/`hover`
kinds. Add `enableModePlan`, `cancelModePlan`, `uploadPlan`, and
`downloadImagePlan`.

- [ ] **Step 4: Refactor the transaction minimally**

Keep `prepare(prompt, targets, options?)` as a same-prompt wrapper and add:

```ts
prepareAssignments(
  assignments: readonly { target: PaneTarget; prompt: string }[],
  options: { label: string; mode: BroadcastMode },
): Promise<void>;
```

Track activated target IDs, run support validation synchronously, activate all
targets, then reuse baseline/fill/verify logic per assignment. Cancellation and
prepare failure run both input clear and mode cancel.

- [ ] **Step 5: Run tests and typecheck**

Run plugin test and typecheck. Expected: pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/automation \
  plugins/multichat-desk/src/workflows/modes.ts \
  plugins/multichat-desk/test/transaction.test.ts \
  plugins/multichat-desk/test/modes.test.ts
git commit -m "feat(multichat): add advanced broadcast modes"
```

## Task 8: Add upload batching and workspace controls

**Files:**
- Create: `plugins/multichat-desk/src/workflows/uploads.ts`
- Create: `plugins/multichat-desk/src/ui/UploadStatus.tsx`
- Create: `plugins/multichat-desk/src/ui/WorkflowToolbar.tsx`
- Modify: `plugins/multichat-desk/src/ui/Composer.tsx`
- Modify: `plugins/multichat-desk/src/ui/Pane.tsx`
- Modify: `plugins/multichat-desk/src/workspace.tsx`
- Create: `plugins/multichat-desk/test/uploads.test.ts`
- Create: `plugins/multichat-desk/test/advanced-workflows-ui.test.tsx`

- [ ] **Step 1: Write failing upload controller tests**

Use fake `files.pick` and automation ports. Assert picker cancellation is a
no-op, all current targets receive the same opaque handle, partial outcomes are
preserved, and `retry(["slot-1"])` calls only that target.

- [ ] **Step 2: Write failing rendered-control tests**

Assert the workspace exposes Standard/Deep Research/Image Generation, Attach
File, Task Assignment, and Debate; mode controls lock outside editing; and
Download Image appears only for a collected image result with provider support.

- [ ] **Step 3: Run and confirm red**

Run uploads and UI tests. Expected: modules and controls missing.

- [ ] **Step 4: Implement `UploadController`**

Store:

```ts
interface UploadState {
  phase: "idle" | "picking" | "uploading" | "partial" | "completed";
  file?: UserSelectedFile;
  panes: Record<string, { status: "pending" | "uploaded" | "failed"; errorCode?: string }>;
}
```

Expose `pickAndUpload`, `retry`, `snapshot`, `subscribe`, `cancel`, and
`dispose`. Redact handle and name from error records.

- [ ] **Step 5: Wire workspace UI**

Keep mode in workspace state, pass it into prepare, render per-pane upload
status/retry, and call the download plan from `Pane`. Route entry callbacks are
added now and implemented in later tasks.

- [ ] **Step 6: Run plugin tests/typecheck**

Run all plugin tests and typecheck. Expected: pass.

- [ ] **Step 7: Commit**

```bash
git add plugins/multichat-desk/src/workflows/uploads.ts \
  plugins/multichat-desk/src/ui/UploadStatus.tsx \
  plugins/multichat-desk/src/ui/WorkflowToolbar.tsx \
  plugins/multichat-desk/src/ui/Composer.tsx \
  plugins/multichat-desk/src/ui/Pane.tsx \
  plugins/multichat-desk/src/workspace.tsx \
  plugins/multichat-desk/test/uploads.test.ts \
  plugins/multichat-desk/test/advanced-workflows-ui.test.tsx
git commit -m "feat(multichat): upload files across provider panes"
```

## Task 9: Implement Atlas AI task assignment

**Files:**
- Create: `plugins/multichat-desk/src/workflows/task-assignment.ts`
- Create: `plugins/multichat-desk/test/task-assignment.test.ts`

- [ ] **Step 1: Write failing parser and controller tests**

Cover fenced JSON, leading/trailing prose, string/object items, invalid JSON,
wrong count, empty/oversized tasks, AI unavailable, stream failure, cancel,
edits, and exact per-target prompt preparation.

- [ ] **Step 2: Run and confirm red**

Run task-assignment test. Expected: module missing.

- [ ] **Step 3: Implement the pinned parallel split prompt and parser**

The parser finds the first `[` and last `]`, parses an array, accepts strings or
`{text}`, trims each item, and returns only when count equals `slotCount` and
every item is at most 32 KiB.

- [ ] **Step 4: Implement the AI job controller**

Use `ai.status/start/next/cancel` with a cursor. Store:

```ts
type TaskPhase =
  | "editing" | "splitting" | "reviewing"
  | "preparing" | "prepared" | "sending"
  | "collecting" | "partial" | "completed";
```

`prepare()` calls `prepareAssignments` with `【任务 N】` prompts. `confirm`,
`retry`, and `continueWaiting` delegate to the transaction.

- [ ] **Step 5: Run task tests and typecheck**

Expected: pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/workflows/task-assignment.ts \
  plugins/multichat-desk/test/task-assignment.test.ts
git commit -m "feat(multichat): split and assign parallel tasks"
```

## Task 10: Add task assignment UI, navigation, and history

**Files:**
- Create: `plugins/multichat-desk/src/ui/TaskAssignmentView.tsx`
- Modify: `plugins/multichat-desk/src/state/navigation.ts`
- Modify: `plugins/multichat-desk/src/history/models.ts`
- Modify: `plugins/multichat-desk/src/history/repository.ts`
- Modify: `plugins/multichat-desk/src/workspace.tsx`
- Modify: `plugins/multichat-desk/test/navigation.test.ts`
- Modify: `plugins/multichat-desk/test/history.test.ts`
- Modify: `plugins/multichat-desk/test/advanced-workflows-ui.test.tsx`

- [ ] **Step 1: Write failing route/history/UI tests**

Verify task route navigation, exact slot editor count, split/cancel/prepare/send
controls, error state, and history records containing overall goal, subtask,
provider answer/status without invented content.

- [ ] **Step 2: Run and confirm red**

Run navigation, history, and advanced UI tests. Expected: task route missing.

- [ ] **Step 3: Add task history model**

Add a schema-versioned `productMode: "task-assignment"` payload with bounded
`assignments`. Repair old history records without this optional payload.

- [ ] **Step 4: Build and wire `TaskAssignmentView`**

Render current panes, goal field, one controlled subtask field per slot, and
phase-appropriate actions. Leaving the route disposes/cancels an active split
job and refuses route changes while a prepared send is pending unless cancel
has completed.

- [ ] **Step 5: Run plugin suite/typecheck**

Expected: pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/ui/TaskAssignmentView.tsx \
  plugins/multichat-desk/src/state/navigation.ts \
  plugins/multichat-desk/src/history/models.ts \
  plugins/multichat-desk/src/history/repository.ts \
  plugins/multichat-desk/src/workspace.tsx \
  plugins/multichat-desk/test/navigation.test.ts \
  plugins/multichat-desk/test/history.test.ts \
  plugins/multichat-desk/test/advanced-workflows-ui.test.tsx
git commit -m "feat(multichat): present task assignment workflow"
```

## Task 11: Implement debate prompts and reducer

**Files:**
- Create: `plugins/multichat-desk/src/workflows/debate-prompts.ts`
- Create: `plugins/multichat-desk/src/workflows/debate.ts`
- Create: `plugins/multichat-desk/test/debate-prompts.test.ts`
- Create: `plugins/multichat-desk/test/debate.test.ts`

- [ ] **Step 1: Write failing prompt tests**

Assert one round is opening only, two rounds are opening/closing, three rounds
are opening/argument/closing, roles alternate, opposing speech is quoted, and
all prompts include topic/round/side/300-character guidance.

- [ ] **Step 2: Write failing reducer tests**

Cover legal phases, 1–10 round repair, affirmative/negative advance, sent versus
unsent pause recovery, no placeholder append, natural completion, stop, reset,
and stale run token rejection.

- [ ] **Step 3: Run and confirm red**

Run debate tests. Expected: modules missing.

- [ ] **Step 4: Implement deterministic prompts**

Port the pinned upstream `opening`, `arguing`, and `closing` wording into one
pure builder with no storage or automation dependency.

- [ ] **Step 5: Implement debate state/reducer**

Define:

```ts
interface DebateState {
  schemaVersion: 1;
  phase: "idle" | "running" | "paused" | "finished";
  turnPhase: "preparing" | "sending" | "waiting" | "collected";
  topic: string;
  totalRounds: number;
  currentRound: number;
  currentSide: 0 | 1;
  baseline?: string;
  turns: DebateSpeech[];
  errorCode?: string;
}
```

Pure repair changes persisted `running` to `paused`.

- [ ] **Step 6: Run tests**

Expected: debate prompt and reducer tests pass.

- [ ] **Step 7: Commit**

```bash
git add plugins/multichat-desk/src/workflows/debate-prompts.ts \
  plugins/multichat-desk/src/workflows/debate.ts \
  plugins/multichat-desk/test/debate-prompts.test.ts \
  plugins/multichat-desk/test/debate.test.ts
git commit -m "feat(multichat): model recoverable debate turns"
```

## Task 12: Execute and persist debate turns

**Files:**
- Modify: `plugins/multichat-desk/src/workflows/debate.ts`
- Modify: `plugins/multichat-desk/src/history/models.ts`
- Modify: `plugins/multichat-desk/src/history/repository.ts`
- Modify: `plugins/multichat-desk/test/debate.test.ts`
- Modify: `plugins/multichat-desk/test/history.test.ts`

- [ ] **Step 1: Write failing controller tests**

Using a deterministic port, assert each turn captures baseline, fills, sends,
collects changed stable content, checkpoints after every phase, alternates, and
finishes. Pause during waiting followed by resume must collect without a second
send. Timeout pauses the same turn with zero appended speech.

- [ ] **Step 2: Run and confirm red**

Run debate and history tests. Expected: controller methods missing.

- [ ] **Step 3: Implement execution**

Expose `start`, `pause`, `resume`, `retry`, `stop`, `reset`, `snapshot`,
`subscribe`, and `dispose`. Reuse `baselinePlan`, `inputPlan`, `sendPlan`, and
`collectPane`. Use a run token and `AbortController` to ignore stale results.

- [ ] **Step 4: Implement checkpoint/history persistence**

Store the bounded checkpoint under a versioned plugin-storage key. Write
`productMode: "debate"` history with topic, sides, rounds, real speeches, final
provider URLs when available, and failure code. Never serialize an abort signal,
timer, handle, or WebView state.

- [ ] **Step 5: Run tests/typecheck**

Expected: pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/workflows/debate.ts \
  plugins/multichat-desk/src/history/models.ts \
  plugins/multichat-desk/src/history/repository.ts \
  plugins/multichat-desk/test/debate.test.ts \
  plugins/multichat-desk/test/history.test.ts
git commit -m "feat(multichat): run and recover debates"
```

## Task 13: Add debate UI and verdict route

**Files:**
- Create: `plugins/multichat-desk/src/ui/DebateView.tsx`
- Modify: `plugins/multichat-desk/src/state/navigation.ts`
- Modify: `plugins/multichat-desk/src/ui/SummaryView.tsx`
- Modify: `plugins/multichat-desk/src/workspace.tsx`
- Modify: `plugins/multichat-desk/test/navigation.test.ts`
- Modify: `plugins/multichat-desk/test/summary-ui.test.tsx`
- Modify: `plugins/multichat-desk/test/advanced-workflows-ui.test.tsx`

- [ ] **Step 1: Write failing UI/verdict tests**

Verify two distinct provider selectors, rounds 1–10, topic, phase-specific
start/pause/resume/retry/stop/reset actions, transcript side labels, error
status, and Generate Verdict only after one completed pair.

Verify verdict navigation constructs sources for affirmative and negative and
selects `debate-verdict`.

- [ ] **Step 2: Run and confirm red**

Expected: debate route/UI missing.

- [ ] **Step 3: Add `initialRoleId` to summary UI**

Use the provided role only on controller initialization and retain normal user
role switching:

```tsx
<SummaryView
  controller={summaryController}
  source={source}
  initialRoleId="debate-verdict"
  onBack={...}
/>
```

- [ ] **Step 4: Build and wire `DebateView`**

Render exactly two panes, reject duplicate providers, subscribe to the
controller, and map actions without swallowing controller error state.

- [ ] **Step 5: Run plugin suite/typecheck**

Expected: pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/ui/DebateView.tsx \
  plugins/multichat-desk/src/state/navigation.ts \
  plugins/multichat-desk/src/ui/SummaryView.tsx \
  plugins/multichat-desk/src/workspace.tsx \
  plugins/multichat-desk/test/navigation.test.ts \
  plugins/multichat-desk/test/summary-ui.test.tsx \
  plugins/multichat-desk/test/advanced-workflows-ui.test.tsx
git commit -m "feat(multichat): present debates and verdicts"
```

## Task 14: Add the compact quick plugin command

**Files:**
- Modify: `plugins/multichat-desk/package.json`
- Create: `plugins/multichat-desk/src/quick.tsx`
- Create: `plugins/multichat-desk/test/quick.test.tsx`
- Modify: `plugins/multichat-desk/test/preferences.test.ts`

- [ ] **Step 1: Write failing quick command tests**

Render with fake storage and automation. Assert default provider, repaired
saved provider, only one WebView, same profile as catalog, provider persistence,
successful unsent-text carry/old clear, failed carry preservation and Retry,
and dispose cancellation.

- [ ] **Step 2: Run and confirm red**

Run quick test. Expected: entrypoint missing.

- [ ] **Step 3: Add manifest command and capability**

Set plugin version `0.4.0`, add `files.user-selected`, and add the `quick`
view command from the design. Keep `workspace` first so default launch remains
the full workspace.

- [ ] **Step 4: Implement `quick.tsx`**

Mount one `WebView` with the selected provider's URL/profile/allowed hosts.
Before changing provider, extract input; after the new node registers, attempt
bounded replacement. Clear the old node only after success. Persist a local
pending draft when insertion fails and expose Retry.

- [ ] **Step 5: Run plugin suite, typecheck, and builder**

Run:

```bash
pnpm --filter com.atlas.multichat-desk test
pnpm --filter com.atlas.multichat-desk typecheck
cargo run -p atlas-plugin-cli -- build plugins/multichat-desk
```

Expected: both `workspace` and `quick` entrypoints build.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/package.json \
  plugins/multichat-desk/src/quick.tsx \
  plugins/multichat-desk/test/quick.test.tsx \
  plugins/multichat-desk/test/preferences.test.ts
git commit -m "feat(multichat): add compact quick command"
```

## Task 15: Add native quick-window toggle and fixed hotkey

**Files:**
- Modify: `platforms/macos/Atlas/Plugins/PluginPlatformService.swift`
- Modify: `platforms/macos/Atlas/AtlasApp.swift`
- Modify: `platforms/macos/AtlasTests/PluginPlatformServiceTests.swift`
- Modify: `platforms/macos/AtlasTests/GlobalHotkeyServiceTests.swift`

- [ ] **Step 1: Write failing service/window tests**

With a fake runtime, verify `toggleCommand` starts once, reuses the same quick
session, hides a focused window, reveals a hidden one, uses quick 620 × 720 /
480 × 520/floating presentation, and leaves workspace presentation unchanged.

- [ ] **Step 2: Write failing hotkey dispatch test**

Inject a plugin service and hotkey service into `CommandPaletteState`, simulate
key code 49 with Command + Shift, and assert exactly one
`com.atlas.multichat-desk` / `quick` start or toggle.

- [ ] **Step 3: Run and confirm red**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/PluginPlatformServiceTests \
  -only-testing:AtlasTests/GlobalHotkeyServiceTests
```

Expected: toggle/presentation/hotkey APIs missing.

- [ ] **Step 4: Implement generic command presentation and toggle**

Pass command ID into `PluginSessionWindowController`. For `quick`, use the
compact dimensions and `.floating`; otherwise retain existing values. Expose
`show`, `hide`, and `isVisibleAndFocused`. `toggleCommand` reuses the matching
session/window or starts one command.

- [ ] **Step 5: Register fixed macOS shortcut**

In `CommandPaletteState.init`, when `pluginPlatformService` is non-nil:

```swift
hotkeyService.register(keyCode: 49, modifiers: [.command, .shift]) {
    pluginPlatformService?.toggleCommand(
        pluginID: "com.atlas.multichat-desk",
        commandID: "quick"
    )
}
```

Keep test/runtime guards and existing launcher hotkey behavior.

- [ ] **Step 6: Run focused tests and Debug build**

Run the focused tests, then:

```bash
xcodebuild build -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -configuration Debug -destination 'platform=macOS'
```

Expected: pass/build succeeds.

- [ ] **Step 7: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginPlatformService.swift \
  platforms/macos/Atlas/AtlasApp.swift \
  platforms/macos/AtlasTests/PluginPlatformServiceTests.swift \
  platforms/macos/AtlasTests/GlobalHotkeyServiceTests.swift
git commit -m "feat(multichat): summon the quick window globally"
```

## Task 16: Complete migration evidence and documentation

**Files:**
- Create: `plugins/multichat-desk/PHASE4_ACCEPTANCE.md`
- Modify: `plugins/multichat-desk/README.md`
- Modify: `plugins/multichat-desk/MIGRATION.md`
- Modify: `plugins/multichat-desk/SMOKE_MATRIX.md`
- Modify: `plugins/multichat-desk/THIRD_PARTY_NOTICES.md`
- Modify: `docs/NOTICES.md`

- [ ] **Step 1: Write the 20-row acceptance matrix**

Copy each design acceptance criterion verbatim into a table with automated
evidence, manual evidence, and status. Mark live provider/BYOK/CLI smoke as
`NOT RUN` unless it was actually executed; do not convert unavailable external
credentials into a pass.

- [ ] **Step 2: Update user and migration documentation**

Document task/debate use, attach/retry, supported feature coverage, image save,
quick shortcut, permissions, limits, local data, recovery, pinned provenance,
and Atlas modifications. Keep the Apache-2.0 attribution and upstream commit.

- [ ] **Step 3: Run documentation/provenance checks**

Run:

```bash
rg -n "6229f0e409dc7ef9b862ec2418fed4f56c11ee31|Apache-2.0|Phase 4|Command-Shift-Space" \
  plugins/multichat-desk docs/NOTICES.md
git diff --check
```

Expected: all four subjects are present and diff check is clean.

- [ ] **Step 4: Commit**

```bash
git add plugins/multichat-desk/PHASE4_ACCEPTANCE.md \
  plugins/multichat-desk/README.md \
  plugins/multichat-desk/MIGRATION.md \
  plugins/multichat-desk/SMOKE_MATRIX.md \
  plugins/multichat-desk/THIRD_PARTY_NOTICES.md docs/NOTICES.md
git commit -m "docs(multichat): complete phase4 migration evidence"
```

## Task 17: Run the complete migration gate

**Files:**
- Modify only files required by a demonstrated regression.

- [ ] **Step 1: Run formatting and all Rust tests**

```bash
cargo fmt --all -- --check
cargo test --workspace
```

Expected: pass.

- [ ] **Step 2: Run all JavaScript/TypeScript gates**

```bash
pnpm --filter @atlas/api typecheck
pnpm --filter @atlas/api build
pnpm --filter @atlas/api test
pnpm --filter @atlas/react-renderer typecheck
pnpm --filter @atlas/react-renderer build
pnpm --filter @atlas/react-renderer test
pnpm --filter com.atlas.multichat-desk typecheck
pnpm --filter com.atlas.multichat-desk test
```

Expected: pass.

- [ ] **Step 3: Run all Phase 1–4 macOS suites**

Run the full `AtlasTests` test target first. If the repository has unrelated
pre-existing failures, rerun and record the complete plugin suite list
individually. Expected: every plugin, WebView, AI, storage, history, hotkey, and
quick-window suite passes.

- [ ] **Step 4: Build the macOS app**

```bash
xcodebuild build -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -configuration Debug -destination 'platform=macOS'
```

Expected: build succeeds.

- [ ] **Step 5: Build, inspect, and test the signed plugin**

```bash
cargo run -p atlas-plugin -- inspect plugins/multichat-desk
signed_dir="$(mktemp -d "${TMPDIR:-/tmp}/atlas-signed.XXXXXX")"
cargo run -p atlas-plugin -- keygen \
  --signing-key "$signed_dir/signing-key.hex" \
  --public-key "$signed_dir/public-key.hex"
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output "$signed_dir/multichat-desk.atlasplugin" \
  --signing-key "$signed_dir/signing-key.hex" \
  --key-id atlas.phase4.acceptance
cargo run -p atlas-plugin -- test \
  "$signed_dir/multichat-desk.atlasplugin" \
  --trusted-public-key "$signed_dir/public-key.hex" \
  --key-id atlas.phase4.acceptance
```

Expected: manifest lists `workspace` and `quick`, all grants are declared,
signature verification reports `trust=verified`, and test succeeds.

- [ ] **Step 6: Verify reproducible regression artifacts and working tree**

Build the existing AI Web Hub twice and require byte-identical archives. Verify
the package and compare its executable bundle with the Phase 3 executable
baseline
`f5497068966c18d3393b2bf9b3852326b9ab746a7703644ab643198c373d2f61`.
Record both final package hashes in `PHASE4_ACCEPTANCE.md`. Run:

```bash
audit_dir="$(mktemp -d "${TMPDIR:-/tmp}/atlas-phase4.XXXXXX")"
cargo run -p atlas-plugin -- build plugins/ai-web-hub \
  --output "$audit_dir/ai-web-hub-1.atlasplugin"
cargo run -p atlas-plugin -- build plugins/ai-web-hub \
  --output "$audit_dir/ai-web-hub-2.atlasplugin"
cmp "$audit_dir/ai-web-hub-1.atlasplugin" \
  "$audit_dir/ai-web-hub-2.atlasplugin"
cargo run -p atlas-plugin -- test "$audit_dir/ai-web-hub-1.atlasplugin"
unzip -p "$audit_dir/ai-web-hub-1.atlasplugin" bundle/chatgpt.js |
  shasum -a 256
git diff --check
git status --short
git log --oneline --decorate -20
```

Expected: both archives are identical, package verification succeeds, the
executable-bundle hash matches the Phase 3 baseline, and only an
acceptance-evidence update may remain.

- [ ] **Step 7: Commit final verified evidence if changed**

```bash
git add plugins/multichat-desk/PHASE4_ACCEPTANCE.md
git commit -m "test(multichat): record complete migration gate"
```

- [ ] **Step 8: Final self-review**

Compare the diff and acceptance table with every Phase 4 design section,
confirm no placeholder, secret, path, raw JavaScript API, or Electron boundary
was introduced, and confirm the branch is clean.
