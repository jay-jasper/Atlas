# MultiChat Desk Phase 2 Implementation Plan

> **Superseded 2026-07-29.** MultiChat Desk was removed from Atlas together with
> the plugin WebView capability. This document is kept only as a design record;
> nothing here describes shipping behaviour.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete thirteen-provider Core MultiChat workflow on macOS, including native provider/layout selection, isolated panes, atomic two-step broadcast, changed-answer collection, targeted retry, diagnostics, and provider contract evidence.

**Architecture:** Add a reusable dropdown node across the existing Rust → React renderer → SwiftUI pipeline. Keep all provider-specific knowledge in a validated declarative catalog, while one plugin-local transaction engine owns prepare, send, retry, collection, cancellation, and redacted diagnostics. Reuse the Phase 1 scoped WebView automation capability and strengthen only its fixed Atlas-owned input/extraction scripts.

**Tech Stack:** Rust/Serde, TypeScript 5, React 19, Vitest, SwiftUI, WebKit/WKWebView, UniFFI-backed Atlas plugin runtime, pnpm, Cargo, Xcode.

---

## File Structure

### Host and shared API

- `crates/atlas-ui-schema/src/lib.rs` — add bounded dropdown node and value patches.
- `crates/atlas-ui-schema/src/validate.rs` — validate dropdown options and selection.
- `packages/atlas-react-renderer/src/types.ts` — add dropdown node/event wire types.
- `packages/atlas-react-renderer/src/reconciler.ts` — route `dropdown-changed`.
- `packages/atlas-react-renderer/test/reconciler.test.tsx` — prove dropdown dispatch.
- `packages/atlas-api/src/components/Form.tsx` — expose a real `Form.Dropdown`.
- `packages/atlas-api/test/components.test.tsx` — prove public serialization.
- `platforms/macos/Atlas/Plugins/BlockKit.swift` — decode dropdown schema.
- `platforms/macos/Atlas/Plugins/BlockKitView.swift` — shared native Picker and event.
- `platforms/macos/Atlas/Plugins/DynamicPluginView.swift` — decode and render dropdown.
- `platforms/macos/Atlas/Plugins/PluginsService.swift` — serialize dropdown change.
- `platforms/macos/AtlasTests/DynamicPluginViewTests.swift` — decode/render evidence.
- `platforms/macos/AtlasTests/PluginPlatformServiceTests.swift` — event routing evidence.
- `platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift` — controlled-input write and value extraction.

### Plugin

- `plugins/multichat-desk/src/providers/schema.ts` — provider types and validation.
- `plugins/multichat-desk/src/providers/catalog.json` — shared provider metadata and selectors.
- `plugins/multichat-desk/src/providers/catalog.ts` — thirteen provider definitions.
- `plugins/multichat-desk/src/state/model.ts` — pane/broadcast state and reducer.
- `plugins/multichat-desk/src/state/preferences.ts` — persisted slot repair and defaults.
- `plugins/multichat-desk/src/automation/plans.ts` — typed provider-neutral plans.
- `plugins/multichat-desk/src/automation/transaction.ts` — prepare/send/cancel/retry orchestration.
- `plugins/multichat-desk/src/automation/collection.ts` — baseline-aware stable collection.
- `plugins/multichat-desk/src/automation/diagnostics.ts` — redacted diagnostic records.
- `plugins/multichat-desk/src/ui/Composer.tsx` — prompt and two-step actions.
- `plugins/multichat-desk/src/ui/Pane.tsx` — provider selector, WebView, and pane actions.
- `plugins/multichat-desk/src/ui/PaneGrid.tsx` — one-to-four layouts.
- `plugins/multichat-desk/src/ui/StatusBar.tsx` — transaction/pane statuses.
- `plugins/multichat-desk/src/workspace.tsx` — compose state, engine, and UI.
- `plugins/multichat-desk/test/*.test.ts` — catalog, state, transaction, collection, diagnostics.
- `plugins/multichat-desk/test/fixtures/<provider>/*.html` — sanitized DOM contracts.
- `platforms/macos/AtlasTests/MultiChatProviderContractTests.swift` — execute selectors against fixtures in WKWebView.
- `plugins/multichat-desk/SMOKE_MATRIX.md` — honest thirteen-provider manual results.
- `plugins/multichat-desk/README.md` and `MIGRATION.md` — Phase 2 operation and provenance.

## Task 1: Add a bounded dropdown to the Rust UI schema

**Files:**

- Modify: `crates/atlas-ui-schema/src/lib.rs`
- Modify: `crates/atlas-ui-schema/src/validate.rs`

- [ ] **Step 1: Write failing schema tests**

Add tests in `crates/atlas-ui-schema/src/lib.rs` that parse:

```rust
let node = UiNode::parse(
    r#"{
      "kind":"dropdown",
      "id":"provider",
      "value":"chatgpt",
      "options":[
        {"value":"chatgpt","title":"ChatGPT"},
        {"value":"claude","title":"Claude","disabled":true}
      ]
    }"#,
)
.unwrap();
assert_eq!(node.id().as_str(), "provider");
```

Also assert rejection for 101 options, duplicate values, a missing selected value,
an option value longer than 256 UTF-8 bytes, and a title longer than 512 UTF-8
bytes. Add a patch test proving `UiPatch::SetValue` accepts a string only when it
matches an enabled option.

- [ ] **Step 2: Run the focused tests and verify failure**

Run:

```bash
cargo test -p atlas-ui-schema dropdown
```

Expected: FAIL because `UiNode` has no `Dropdown` variant.

- [ ] **Step 3: Implement the schema**

Add:

```rust
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DropdownOption {
    pub value: String,
    pub title: String,
    #[serde(default)]
    pub disabled: bool,
}
```

Add this `UiNode` variant:

```rust
Dropdown {
    #[serde(default)]
    id: NodeId,
    value: String,
    options: Vec<DropdownOption>,
},
```

Update `id`, ID assignment, child access, and every exhaustive `UiNode` match.
In `validate.rs`, enforce:

```rust
const MAX_DROPDOWN_OPTIONS: usize = 100;
const MAX_DROPDOWN_VALUE_BYTES: usize = 256;
const MAX_DROPDOWN_TITLE_BYTES: usize = 512;
```

Reject duplicate option values, empty values, oversized strings, and selections
that are absent or disabled. Extend `set_value` to accept a JSON string and
revalidate membership before assignment. Add stable `UiError` variants for each
invalid condition.

- [ ] **Step 4: Run schema tests**

Run:

```bash
cargo test -p atlas-ui-schema
cargo fmt --all -- --check
```

Expected: all tests pass and formatting is clean.

- [ ] **Step 5: Commit**

```bash
git add crates/atlas-ui-schema
git commit -m "feat(plugin-ui): add bounded dropdown nodes"
```

## Task 2: Route dropdowns through the React plugin API

**Files:**

- Modify: `packages/atlas-react-renderer/src/types.ts`
- Modify: `packages/atlas-react-renderer/src/reconciler.ts`
- Modify: `packages/atlas-react-renderer/test/reconciler.test.tsx`
- Modify: `packages/atlas-api/src/components/Form.tsx`
- Modify: `packages/atlas-api/test/components.test.tsx`

- [ ] **Step 1: Write failing renderer and API tests**

Render:

```tsx
<Form.Dropdown
  id="provider"
  value="chatgpt"
  options={[
    { value: "chatgpt", title: "ChatGPT" },
    { value: "claude", title: "Claude", disabled: true },
  ]}
  onChange={onChange}
/>
```

Assert the emitted node is:

```json
{
  "kind": "dropdown",
  "id": "provider",
  "value": "chatgpt",
  "options": [
    {"value":"chatgpt","title":"ChatGPT"},
    {"value":"claude","title":"Claude","disabled":true}
  ]
}
```

Dispatch:

```ts
renderer.dispatch({ kind: "dropdown-changed", id: "provider", value: "claude" });
expect(onChange).toHaveBeenCalledWith("claude");
```

- [ ] **Step 2: Verify tests fail**

Run:

```bash
pnpm --filter @atlas/react-renderer test
pnpm --filter @atlas/api test
```

Expected: FAIL because dropdown currently serializes as `text-field`.

- [ ] **Step 3: Implement public and renderer types**

In `Form.tsx`, define:

```ts
export interface DropdownOption {
  value: string;
  title: string;
  disabled?: boolean;
}

type DropdownProps = FieldProps<string> & {
  options: readonly DropdownOption[];
};

const Dropdown = ({ options, ...props }: DropdownProps) => (
  <atlas-dropdown {...props} options={options.map((option) => ({ ...option }))} />
);
```

Declare `atlas-dropdown` in React JSX intrinsic elements. Add `"dropdown"` to
the renderer's `UiNodeKind`. Add:

```ts
| { kind: "dropdown-changed"; id: string; value: string }
```

to `UiEvent`. Treat it like other `onChange` events in `findHandler`.

- [ ] **Step 4: Run TypeScript gates**

Run:

```bash
pnpm --filter @atlas/react-renderer test
pnpm --filter @atlas/react-renderer build
pnpm --filter @atlas/api test
pnpm --filter @atlas/api typecheck
pnpm --filter @atlas/api build
```

Expected: all commands pass.

- [ ] **Step 5: Commit**

```bash
git add packages/atlas-react-renderer packages/atlas-api
git commit -m "feat(plugin-api): expose native dropdown controls"
```

## Task 3: Render and route native dropdowns on macOS

**Files:**

- Modify: `platforms/macos/Atlas/Plugins/BlockKit.swift`
- Modify: `platforms/macos/Atlas/Plugins/BlockKitView.swift`
- Modify: `platforms/macos/Atlas/Plugins/DynamicPluginView.swift`
- Modify: `platforms/macos/Atlas/Plugins/PluginsService.swift`
- Modify: `platforms/macos/AtlasTests/DynamicPluginViewTests.swift`
- Modify: `platforms/macos/AtlasTests/PluginPlatformServiceTests.swift`

- [ ] **Step 1: Write failing decode and routing tests**

Decode the same dropdown JSON from Task 2 and assert:

```swift
XCTAssertEqual(node.kind, .dropdown)
XCTAssertEqual(node.value, .string("chatgpt"))
XCTAssertEqual(node.options.map(\.value), ["chatgpt", "claude"])
XCTAssertTrue(node.options[1].disabled)
```

Route:

```swift
service.handle(
    event: .dropdownChanged(id: "provider", value: "claude"),
    sessionID: "session-a"
)
XCTAssertEqual(runtime.lastUIEvent?.kind, "dropdown-changed")
XCTAssertEqual(runtime.lastUIEvent?.value, "claude")
```

- [ ] **Step 2: Run selected tests and verify failure**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/DynamicPluginViewTests \
  -only-testing:AtlasTests/PluginPlatformServiceTests
```

Expected: compile failure for missing dropdown cases.

- [ ] **Step 3: Implement decoding and Picker rendering**

Add:

```swift
struct DynamicPluginDropdownOption: Decodable, Equatable {
    let value: String
    let title: String
    let disabled: Bool
}
```

Decode an `options` array, add `.dropdown` to node kinds, and render:

```swift
Picker("", selection: Binding(
    get: { node.value?.stringValue ?? "" },
    set: { onEvent(.dropdownChanged(id: node.id, value: $0)) }
)) {
    ForEach(node.options, id: \.value) { option in
        Text(option.title).tag(option.value).disabled(option.disabled)
    }
}
.pickerStyle(.menu)
```

Add `dropdownChanged` to `BlockKitEvent` and serialize it as
`{"kind":"dropdown-changed","id":"provider","value":"claude"}` in
`PluginsService`.

- [ ] **Step 4: Run macOS tests and build**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/DynamicPluginViewTests \
  -only-testing:AtlasTests/PluginPlatformServiceTests
xcodebuild -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -configuration Debug -destination 'platform=macOS' build
```

Expected: tests and Debug build pass.

- [ ] **Step 5: Commit**

```bash
git add platforms/macos/Atlas/Plugins platforms/macos/AtlasTests
git commit -m "feat(macos): render plugin dropdowns"
```

## Task 4: Harden fixed WebView text replacement and extraction

**Files:**

- Modify: `platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift`
- Modify: `platforms/macos/AtlasTests/DynamicPluginViewTests.swift`

- [ ] **Step 1: Add failing controlled-input tests**

Load a fixture with:

```html
<textarea id="react-input"></textarea>
<div id="editor" contenteditable="true"></div>
<script>
  window.events = [];
  for (const id of ["react-input", "editor"]) {
    const node = document.getElementById(id);
    for (const type of ["beforeinput", "input", "change", "compositionend"]) {
      node.addEventListener(type, () => window.events.push(id + ":" + type));
    }
  }
</script>
```

Run `replaceText` followed by `extract` on each element. Assert the textarea
extract returns its `value`, content-editable extract returns its text, and both
dispatch input/change events. Add a native setter spy to prove the textarea
prototype setter is invoked.

- [ ] **Step 2: Verify failure**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/DynamicPluginViewTests/testAutomationWritesControlledInputsAndExtractsValues
```

Expected: FAIL because extraction ignores textarea `value`.

- [ ] **Step 3: Implement fixed-script behavior**

In the Atlas-owned replacement script:

```js
element.focus();
element.dispatchEvent(new InputEvent("beforeinput", {
  bubbles: true, cancelable: true, data: value, inputType: "insertText"
}));
if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
  const prototype = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter ? setter.call(element, value) : (element.value = value);
} else {
  element.textContent = value;
}
element.dispatchEvent(new InputEvent("input", {
  bubbles: true, data: value, inputType: "insertText"
}));
element.dispatchEvent(new Event("change", { bubbles: true }));
element.dispatchEvent(new CompositionEvent("compositionend", {
  bubbles: true, data: value
}));
```

For text extraction:

```js
if ("value" in element && typeof element.value === "string") return element.value;
return element.innerText || element.textContent || "";
```

Keep selectors and values passed through `callAsyncJavaScript` arguments.

- [ ] **Step 4: Run automation regression tests**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/DynamicPluginViewTests
```

Expected: all automation, sanitization, timeout, profile, and input tests pass.

- [ ] **Step 5: Commit**

```bash
git add platforms/macos/Atlas/Plugins/PluginWebViewAutomation.swift \
  platforms/macos/AtlasTests/DynamicPluginViewTests.swift
git commit -m "fix(macos): support controlled plugin web inputs"
```

## Task 5: Build and validate the thirteen-provider catalog

**Files:**

- Create: `plugins/multichat-desk/src/providers/schema.ts`
- Create: `plugins/multichat-desk/src/providers/catalog.json`
- Create: `plugins/multichat-desk/src/providers/catalog.ts`
- Create: `plugins/multichat-desk/test/providers.test.ts`
- Modify: `plugins/multichat-desk/package.json`

- [ ] **Step 1: Write failing catalog tests**

Assert:

```ts
expect(PROVIDERS).toHaveLength(13);
expect(validateCatalog(PROVIDERS)).toEqual(PROVIDERS);
expect(new Set(PROVIDERS.map((item) => item.id)).size).toBe(13);
expect(new Set(PROVIDERS.map((item) => item.profile)).size).toBe(13);
for (const provider of PROVIDERS) {
  expect(new URL(provider.startUrl).protocol).toBe("https:");
  expect(provider.inputSelectors.length).toBeGreaterThan(0);
  expect(provider.sendSelectors.length).toBeGreaterThan(0);
  expect(provider.responseSelectors.length).toBeGreaterThan(0);
  expect(provider.selectorVersion).toBe(17);
}
```

Add invalid fixtures for duplicate IDs/profiles, non-HTTPS URLs, start host
outside allowed hosts, empty selectors, more than 16 selectors, empty selector
strings, and non-positive timing bounds.

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/providers.test.ts
```

Expected: FAIL because catalog modules do not exist.

- [ ] **Step 3: Implement schema validation**

Export the exact `ProviderId` and `ProviderDefinition` types from the Phase 2
spec. Implement:

```ts
export function validateCatalog(
  definitions: readonly ProviderDefinition[],
): readonly ProviderDefinition[] {
  if (definitions.length !== 13) throw new Error("provider-count");
  // Validate uniqueness, HTTPS URL, host containment, selector bounds,
  // selector byte length, selector version, settleMs, and postFillDelayMs.
  return definitions;
}
```

Use the browser-independent UTF-8 length function already established in
`@atlas/api`; do not instantiate `TextEncoder` or `URL` at plugin runtime.
Validate URLs and host containment from literal metadata during tests/build,
then keep literal `expectedHost` in runtime objects.

- [ ] **Step 4: Migrate all core selectors**

Populate `catalog.json` with all thirteen definitions listed in the design and
have `catalog.ts` validate and export that imported data. Copy only
`textarea`, `sendButton`, and `messageContainer` arrays from upstream
`src/shared/config/selectors.ts` at
`6229f0e409dc7ef9b862ec2418fed4f56c11ee31`. Preserve order, cap each array at
16, set `selectorVersion: 17`, and use:

```ts
profile: `multichat-${id}`
```

Do not copy upstream raw script generation, custom CSS, research, image, upload,
or download behavior.

- [ ] **Step 5: Run catalog and package gates**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/providers.test.ts
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output /tmp/multichat-phase2-catalog.atlasplugin
cargo run -p atlas-plugin -- test /tmp/multichat-phase2-catalog.atlasplugin
```

Expected: 13 catalog tests pass and the package verifies.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk
git commit -m "feat(multichat): add thirteen provider catalog"
```

## Task 6: Implement preferences and the broadcast state machine

**Files:**

- Create: `plugins/multichat-desk/src/state/model.ts`
- Create: `plugins/multichat-desk/src/state/preferences.ts`
- Create: `plugins/multichat-desk/test/state.test.ts`
- Create: `plugins/multichat-desk/test/preferences.test.ts`

- [ ] **Step 1: Write failing preference tests**

Test first-run defaults:

```ts
expect(repairPreferences(undefined)).toEqual({
  schemaVersion: 1,
  slotCount: 3,
  providerIds: ["chatgpt", "gemini", "grok"],
});
```

Test restoration, invalid IDs, duplicate IDs, fewer IDs than `slotCount`, more
than four IDs, invalid schema version, and deterministic filling from catalog
order.

- [ ] **Step 2: Write failing reducer tests**

Define a complete transition table and assert:

```ts
expect(reduce(editing, {
  type: "prepare-started",
  token: "txn-1",
  prompt: "hello",
  targets: [{ paneId: "slot-0", providerId: "chatgpt" }],
})).toMatchObject({
  phase: "preparing",
});
expect(() => reduce(editing, { type: "send-confirmed" })).toThrow("illegal-transition");
expect(reduce(partial, { type: "retry-send", paneIds: ["slot-1"] }))
  .toMatchObject({ panes: { "slot-1": { phase: "sending" } } });
```

Cover every pane phase and broadcast phase from the design, plus stale
operation tokens and cancellation.

- [ ] **Step 3: Run tests and verify failure**

Run:

```bash
pnpm exec vitest run \
  plugins/multichat-desk/test/preferences.test.ts \
  plugins/multichat-desk/test/state.test.ts
```

Expected: FAIL because state modules do not exist.

- [ ] **Step 4: Implement deterministic preferences**

Export `DEFAULT_PREFERENCES`, `repairPreferences`, `loadPreferences`, and
`savePreferences`. Use only `LocalStorage` key `multichat.preferences.v1`.
Reject duplicate visible providers and persist after a valid slot/provider
change.

- [ ] **Step 5: Implement a pure reducer**

Use discriminated unions for actions. The reducer must:

- freeze prompt and target mapping on `prepare-started`;
- reject events with a stale operation token;
- permit send only from `prepared`;
- preserve `collected` and `waiting` panes during failed-pane retry;
- permit continue-waiting only from `collection-failed`;
- clear transient prompt/baseline/result data on cancellation.

The reducer performs no host calls and no storage calls.

- [ ] **Step 6: Run tests**

Run:

```bash
pnpm exec vitest run \
  plugins/multichat-desk/test/preferences.test.ts \
  plugins/multichat-desk/test/state.test.ts
```

Expected: all tests pass.

- [ ] **Step 7: Commit**

```bash
git add plugins/multichat-desk/src/state plugins/multichat-desk/test
git commit -m "feat(multichat): model workspace transactions"
```

## Task 7: Implement atomic prepare, send, cancellation, and retry

**Files:**

- Create: `plugins/multichat-desk/src/automation/plans.ts`
- Create: `plugins/multichat-desk/src/automation/transaction.ts`
- Create: `plugins/multichat-desk/test/transaction.test.ts`

- [ ] **Step 1: Write a fake automation port and failing tests**

Use:

```ts
interface AutomationPort {
  run(plan: WebViewAutomationPlan): Promise<WebViewAutomationResult>;
  delay(ms: number, signal: AbortSignal): Promise<void>;
}
```

The fake records plans and resolves scripted outputs. Test:

- all panes preflight, baseline, fill, delay, and verify concurrently;
- no click plan is emitted during prepare;
- one fill verification failure emits clear plans for every successful fill;
- confirm emits one click plan per prepared pane;
- one send failure leaves successful panes untouched;
- retry emits click plans only for `send-failed` pane IDs;
- cancel aborts pending calls and clears prepared inputs;
- late results with stale tokens cannot update state.

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/transaction.test.ts
```

Expected: FAIL because the transaction engine does not exist.

- [ ] **Step 3: Implement typed plan factories**

Add:

```ts
export function inputPlan(pane: PaneTarget, value: string): WebViewAutomationPlan;
export function inputValuePlan(pane: PaneTarget): WebViewAutomationPlan;
export function baselinePlan(pane: PaneTarget): WebViewAutomationPlan;
export function sendPlan(pane: PaneTarget): WebViewAutomationPlan;
```

Every plan uses the pane's stable node ID, literal expected host, ordered
selectors, a 15-second timeout, and only Phase 1 typed operations.

- [ ] **Step 4: Implement the engine**

Expose:

```ts
class BroadcastTransaction {
  prepare(prompt: string, targets: readonly PaneTarget[]): Promise<void>;
  confirmSend(): Promise<void>;
  retryFailed(paneIds: readonly string[]): Promise<void>;
  cancel(): Promise<void>;
  snapshot(): WorkspaceState;
  subscribe(listener: (state: WorkspaceState) => void): () => void;
}
```

Create one `AbortController` per transaction. Run pane work with `Promise.all`
but convert each pane failure into typed pane state so one rejection never
discards other results. Roll back fills on a failed barrier. Never call
`confirmSend` internally.

- [ ] **Step 5: Run transaction and API compatibility tests**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/transaction.test.ts
pnpm --filter @atlas/api test
cargo test -p atlas-plugin-runner
```

Expected: all tests pass, including the real QuickJS React plugin fixture.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk/src/automation \
  plugins/multichat-desk/test/transaction.test.ts
git commit -m "feat(multichat): add atomic broadcast transaction"
```

## Task 8: Add changed-answer collection and redacted diagnostics

**Files:**

- Create: `plugins/multichat-desk/src/automation/collection.ts`
- Create: `plugins/multichat-desk/src/automation/diagnostics.ts`
- Create: `plugins/multichat-desk/test/collection.test.ts`
- Create: `plugins/multichat-desk/test/diagnostics.test.ts`
- Modify: `plugins/multichat-desk/src/automation/transaction.ts`

- [ ] **Step 1: Write failing collection tests**

Script fake outputs:

```ts
["old answer", "old answer", "", "new partial", "new partial", "new final"]
```

Assert old/empty values are ignored, `generating` begins only after changed
content, stable collection returns `new final`, timeout produces
`collection-failed`, and continue-waiting reuses the baseline without any
send/click plan.

Also test independent pane completion, oversized-output errors, cancellation,
and replacement of a previously collected result only by a newer stable value.

- [ ] **Step 2: Write failing redaction tests**

Pass an error containing a prompt, answer, HTML, query URL, cookie-like text,
and credential-like text. Assert the record has exactly:

```ts
{
  timestamp: expect.any(Number),
  pluginVersion: expect.any(String),
  providerId: "chatgpt",
  selectorVersion: 17,
  operation: "collect",
  completedSteps: expect.any(Number),
  durationMs: expect.any(Number),
  errorCode: expect.any(String),
}
```

and its serialized form contains none of the sensitive fixture strings.

- [ ] **Step 3: Verify failure**

Run:

```bash
pnpm exec vitest run \
  plugins/multichat-desk/test/collection.test.ts \
  plugins/multichat-desk/test/diagnostics.test.ts
```

Expected: FAIL because modules do not exist.

- [ ] **Step 4: Implement collection**

Poll with bounded `extract` plans and an abortable delay. Compare normalized
text against the frozen baseline. After the first changed value, run
`waitForStableContent` using the provider's `settleMs`, extract again, and
accept only non-empty changed text. Use a 90-second budget per attempt.

Expose:

```ts
collectPane(target, baseline, signal, onPhase): Promise<string>
continueWaiting(paneId): Promise<void>
```

Continue waiting calls collection only; it cannot reach the send plan factory.

- [ ] **Step 5: Implement diagnostics**

Map thrown host and state errors to stable codes. Construct records field by
field; never spread an error, plan, payload, state, or host response into a
diagnostic object.

- [ ] **Step 6: Run tests**

Run:

```bash
pnpm exec vitest run \
  plugins/multichat-desk/test/collection.test.ts \
  plugins/multichat-desk/test/diagnostics.test.ts \
  plugins/multichat-desk/test/transaction.test.ts
```

Expected: all tests pass.

- [ ] **Step 7: Commit**

```bash
git add plugins/multichat-desk/src/automation plugins/multichat-desk/test
git commit -m "feat(multichat): collect changed answers safely"
```

## Task 9: Build the complete Core MultiChat workspace

**Files:**

- Create: `plugins/multichat-desk/src/ui/Composer.tsx`
- Create: `plugins/multichat-desk/src/ui/Pane.tsx`
- Create: `plugins/multichat-desk/src/ui/PaneGrid.tsx`
- Create: `plugins/multichat-desk/src/ui/StatusBar.tsx`
- Modify: `plugins/multichat-desk/src/workspace.tsx`
- Create: `plugins/multichat-desk/test/workspace.test.tsx`
- Modify: `plugins/multichat-desk/package.json`

- [ ] **Step 1: Write failing workspace tests**

Render with a fake engine and assert:

- first run contains three WebViews for ChatGPT, Gemini, and Grok;
- layout choices are 1, 2, 3, and 4;
- each provider dropdown excludes providers used by other slots;
- pane IDs are `slot-<index>-<provider>`;
- profile names are stable and distinct;
- a status-only state update preserves all WebView IDs;
- changing slot 1 changes only slot 1's WebView ID;
- prepare, confirm, cancel, retry, and continue-waiting actions call the exact
  engine method;
- prompt is read-only in `prepared`, `sending`, and `collecting`;
- provider/layout changes are disabled during sending or collecting.

- [ ] **Step 2: Verify failure**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test/workspace.test.tsx
```

Expected: FAIL because the Phase 1 workspace lacks these controls.

- [ ] **Step 3: Implement focused UI components**

`Composer` owns controlled prompt input and action labels. `Pane` renders one
provider dropdown, status text, recovery actions, and:

```tsx
<WebView
  id={`slot-${slotIndex}-${provider.id}`}
  url={provider.startUrl}
  allowedHosts={[...provider.allowedHosts]}
  profile={provider.profile}
  persistent
/>
```

`PaneGrid` renders one pane, two/three panes in `HStack`, and four panes as two
`HStack` rows. `StatusBar` derives user-visible text from state and never shows
diagnostic payloads.

- [ ] **Step 4: Compose workspace lifecycle**

Load preferences once, create one engine instance, subscribe to snapshots, and
abort/unsubscribe in `useEffect` cleanup. Persist only valid idle provider and
layout changes. Do not create timers outside the engine's abortable delay.

- [ ] **Step 5: Run UI, package, and QuickJS gates**

Run:

```bash
pnpm exec vitest run plugins/multichat-desk/test
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output /tmp/multichat-phase2-ui.atlasplugin
cargo run -p atlas-plugin -- test /tmp/multichat-phase2-ui.atlasplugin
cargo test -p atlas-plugin-runner
```

Expected: all unit tests pass, package verifies, and QuickJS opens the command.

- [ ] **Step 6: Commit**

```bash
git add plugins/multichat-desk
git commit -m "feat(multichat): build core workspace"
```

## Task 10: Add thirteen-provider DOM contract fixtures

**Files:**

- Create: `plugins/multichat-desk/test/fixtures/<provider>/signed-out.html`
- Create: `plugins/multichat-desk/test/fixtures/<provider>/input-ready.html`
- Create: `plugins/multichat-desk/test/fixtures/<provider>/generating.html`
- Create: `plugins/multichat-desk/test/fixtures/<provider>/completed.html`
- Create: `platforms/macos/AtlasTests/MultiChatProviderContractTests.swift`
- Modify: `platforms/macos/Atlas.xcodeproj/project.pbxproj`

- [ ] **Step 1: Create sanitized fixture contracts**

Create four fixtures for each of the thirteen provider IDs. Every
`input-ready.html` contains a visible input and send control matching at least
one migrated selector. Every `generating.html` contains a changed partial
response. Every `completed.html` contains two response nodes so
`lastVisible` must select the new response. Signed-out fixtures contain no
matching input.

Use only synthetic strings such as `fixture-old`, `fixture-partial`, and
`fixture-final`; include no copied account data, cookies, or live page source.

- [ ] **Step 2: Write the failing WKWebView contract test**

Read the source-of-truth
`plugins/multichat-desk/src/providers/catalog.json`. For each provider:

```swift
let input = try await loadedWebView(fixture: provider, state: "input-ready")
XCTAssertTrue(try await matchesAny(provider.inputSelectors, in: input))
XCTAssertTrue(try await matchesAny(provider.sendSelectors, in: input))

let completed = try await loadedWebView(fixture: provider, state: "completed")
XCTAssertEqual(
    try await extractLast(provider.responseSelectors, in: completed),
    "fixture-final"
)
```

Also assert signed-out does not match an input and generating differs from the
old baseline.

- [ ] **Step 3: Add the test source to Xcode**

Add `MultiChatProviderContractTests.swift` to the AtlasTests group and Sources
build phase. Resolve repository fixtures relative to `#filePath`; fail with a
clear path when any expected file is absent.

- [ ] **Step 4: Run contract tests**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/MultiChatProviderContractTests
```

Expected: 13 provider contracts pass in real WKWebView.

- [ ] **Step 5: Commit**

```bash
git add plugins/multichat-desk/test/fixtures \
  platforms/macos/AtlasTests/MultiChatProviderContractTests.swift \
  platforms/macos/Atlas.xcodeproj/project.pbxproj
git commit -m "test(multichat): cover provider DOM contracts"
```

## Task 11: Document the smoke matrix and migration

**Files:**

- Create: `plugins/multichat-desk/SMOKE_MATRIX.md`
- Modify: `plugins/multichat-desk/README.md`
- Modify: `plugins/multichat-desk/MIGRATION.md`
- Modify: `plugins/multichat-desk/package.json`

- [ ] **Step 1: Write the matrix**

Add one row per provider and columns for date, macOS version, open, profile,
prepare, cancel, send, collect, retry, and notes. Initialize every live-only
cell to `NOT RUN`; never initialize it to pass.

- [ ] **Step 2: Update plugin documentation**

Document:

- first-run defaults and provider/layout switching;
- separate login per provider;
- prepare/confirm/cancel behavior;
- partial send retry and continue waiting;
- diagnostic privacy;
- current automated fixture status versus live smoke status.

Update the command description from Phase 1 validation language to Core
MultiChat. In `MIGRATION.md`, list the exact migrated upstream selector file,
selector version 17, retained behavior, and intentionally deferred Phase 3/4
areas.

- [ ] **Step 3: Verify attribution and package**

Run:

```bash
curl -fsSL \
  https://raw.githubusercontent.com/max-doo/MultiChat-desk/6229f0e409dc7ef9b862ec2418fed4f56c11ee31/LICENSE \
  | diff -u - plugins/multichat-desk/LICENSE
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output /tmp/multichat-phase2-docs.atlasplugin
cargo run -p atlas-plugin -- test /tmp/multichat-phase2-docs.atlasplugin
```

Expected: exact license match and verified package.

- [ ] **Step 4: Commit**

```bash
git add plugins/multichat-desk docs/NOTICES.md
git commit -m "docs(multichat): document core workflow"
```

## Task 12: Phase 2 release and acceptance gate

**Files:**

- Modify only files required to fix regressions introduced by Tasks 1–11.

- [ ] **Step 1: Run formatting and static checks**

```bash
cargo fmt --all -- --check
pnpm --filter @atlas/react-renderer build
pnpm --filter @atlas/api typecheck
pnpm --filter @atlas/api build
```

Expected: all commands exit zero.

- [ ] **Step 2: Run Rust regressions**

```bash
cargo test -p atlas-ui-schema
cargo test -p atlas-plugin-protocol
cargo test -p atlas-plugin-host
cargo test -p atlas-plugin-builder
cargo test -p atlas-plugin-runner
cargo test -p atlas-ffi
cargo test -p atlas-plugin --tests
```

Expected: every command exits zero.

- [ ] **Step 3: Run TypeScript and plugin tests**

```bash
pnpm --filter @atlas/react-renderer test
pnpm --filter @atlas/api test
pnpm exec vitest run plugins/multichat-desk/test
```

Expected: renderer, API, catalog, state, transaction, collection, diagnostics,
and workspace suites pass.

- [ ] **Step 4: Run macOS regressions**

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -destination 'platform=macOS' \
  -only-testing:AtlasTests/DynamicPluginViewTests \
  -only-testing:AtlasTests/PluginPlatformServiceTests \
  -only-testing:AtlasTests/PluginImportBoundaryTests \
  -only-testing:AtlasTests/MultiChatProviderContractTests
xcodebuild -project platforms/macos/Atlas.xcodeproj -scheme Atlas \
  -configuration Debug -destination 'platform=macOS' build
```

Expected: selected tests and Debug build pass.

- [ ] **Step 5: Build and verify old and new plugins**

```bash
phase2_gate_dir="$(mktemp -d /tmp/atlas-multichat-phase2.XXXXXX)"
cargo run -p atlas-plugin -- build plugins/ai-web-hub \
  --output "$phase2_gate_dir/ai-web-hub.atlasplugin"
cargo run -p atlas-plugin -- test \
  "$phase2_gate_dir/ai-web-hub.atlasplugin"
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output "$phase2_gate_dir/multichat-desk.atlasplugin"
cargo run -p atlas-plugin -- test \
  "$phase2_gate_dir/multichat-desk.atlasplugin"
```

Expected: both packages verify.

- [ ] **Step 6: Audit every acceptance criterion**

Record direct evidence for all fourteen Phase 2 acceptance criteria in the
design. Automated fixture results do not count as live smoke results. Preserve
`NOT RUN` or an honest unavailable result for providers that cannot be tested
without user login.

- [ ] **Step 7: Commit release-gate fixes**

```bash
git diff --check
git add crates/atlas-ui-schema packages/atlas-react-renderer packages/atlas-api \
  platforms/macos/Atlas/Plugins platforms/macos/AtlasTests \
  platforms/macos/Atlas.xcodeproj/project.pbxproj plugins/multichat-desk
git commit -m "test(multichat): complete core workflow release gate"
```

Skip the commit only when `git status --short` is empty.

## Execution Completion

Phase 2 is complete only when Tasks 1–12 pass and the acceptance audit
distinguishes automated evidence from live provider evidence. Then begin the
separate approved design and implementation cycle for Phase 3: Atlas AI
summaries, versions, follow-ups, context, and plugin-local history/export.
