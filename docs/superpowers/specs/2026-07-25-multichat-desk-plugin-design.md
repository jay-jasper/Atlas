# MultiChat Desk Third-Party Plugin Integration

> **Superseded 2026-07-29.** MultiChat Desk was removed from Atlas together with
> the plugin WebView capability. This document is kept only as a design record;
> nothing here describes shipping behaviour.

**Date:** 2026-07-25
**Status:** Approved for planning
**Target:** Atlas Direct on macOS
**Plugin path:** `plugins/multichat-desk/`
**Upstream:** `max-doo/MultiChat-desk` at
`6229f0e409dc7ef9b862ec2418fed4f56c11ee31`
**License:** Apache-2.0

## 1. Summary

Atlas will perform a one-time, Atlas-native migration of MultiChat Desk's
product capabilities. The result is a true Atlas JavaScript plugin, not an
embedded Electron application, Git submodule, or external sidecar.

The complete program preserves the macOS-relevant MultiChat experience:

- one, two, three, or four AI web panes;
- thirteen supported AI providers;
- isolated persistent login profiles;
- two-step fill and send;
- answer collection and per-provider retry;
- Atlas AI summaries and follow-up conversations;
- local history, report export, task assignment, and debate workflows;
- file upload, Deep Research, image generation, and a quick window.

The work is divided into four separately designed and implemented phases.
This specification defines the overall program and the complete Phase 1
foundation. Later phases receive their own design and implementation plans
after their prerequisites are stable.

## 2. Goals

1. Place the migrated third-party plugin in `plugins/multichat-desk/`.
2. Preserve the complete macOS-relevant MultiChat Desk feature set.
3. Reuse Atlas's signed JavaScript plugin runtime, declarative UI, permission
   broker, isolated storage, and global AI configuration.
4. Add a reusable, typed WebView automation capability without exposing raw
   JavaScript evaluation to plugins.
5. Keep provider-specific DOM knowledge inside the plugin rather than the
   Rust or Swift host.
6. Maintain a clear Apache-2.0 attribution and modification trail.

## 3. Non-goals

- Bundling Electron, Electron preload code, CDP, or Node.js in Atlas.
- Launching MultiChat Desk as an external sidecar process.
- Tracking upstream with a submodule, subtree, or automatic update mechanism.
- Porting the Windows-only `monio-napi` mouse hook or Windows UI Automation
  floating toolbar.
- Running third-party JavaScript plugins in the Atlas Store distribution.
- Allowing plugins to inspect cookies, LocalStorage, credentials, arbitrary
  filesystem paths, or unrestricted page JavaScript results.

## 4. Decisions

| Area | Decision |
|---|---|
| Migration | One-time Atlas-native functional migration |
| Initial platform | macOS |
| Distribution | Atlas Direct only |
| UI | Dedicated resizable plugin window |
| Provider scope | All thirteen providers |
| Login state | One persistent WebView profile per provider |
| Automation consent | One install-time automation grant |
| Runtime boundary | Typed declarative operations; no raw JavaScript |
| AI features | Atlas global AI configuration |
| History | Plugin-isolated local storage |
| Delivery | Four sequential phases |

The single automation grant is not an unrestricted browser grant. Every
operation is still restricted to a WebView owned by the requesting plugin and
to a host declared through `ui.webview:<host>`.

## 5. Architecture

### 5.1 Existing pieces retained

Atlas already supplies:

- JavaScript plugin execution and host request routing;
- capability authorization;
- `@atlas/api` React components;
- `WebView` nodes rendered with `WKWebView`;
- plugin-scoped persistent WebView data stores;
- host allowlists for WebView navigation;
- isolated plugin storage and user-selected file handles;
- signed `.atlasplugin` packaging and verification.

The design extends these seams rather than introducing a MultiChat-specific
runtime.

### 5.2 Host additions

The host adds:

- the `ui.webview.automation` capability;
- typed automation request and response protocol types;
- a registry mapping plugin, command session, and node ID to a live WebView;
- a macOS automation adapter that runs only Atlas-owned scripts;
- navigation, timeout, cancellation, and lifecycle checks;
- sanitized text and HTML extraction;
- redacted automation diagnostics.

### 5.3 Plugin structure

The final plugin owns:

```text
plugins/multichat-desk/
├── LICENSE
├── MIGRATION.md
├── README.md
├── THIRD_PARTY_NOTICES.md
├── package.json
└── src/
    ├── commands/
    ├── providers/
    ├── automation/
    ├── history/
    ├── summaries/
    ├── workflows/
    └── ui/
```

The plugin uses ordinary `HStack`, `VStack`, and stable-ID `WebView` nodes for
its pane layouts. A MultiChat-specific UI node is deliberately avoided.

## 6. Phase plan

### Phase 1: WebView automation foundation

Deliver a reusable host capability, multi-WebView lifecycle support, a typed
plugin API, security enforcement, diagnostics, and a validation harness under
the final plugin directory.

### Phase 2: Core MultiChat

Deliver all thirteen provider adapters, one-to-four pane layouts, provider
switching, isolated login state, two-step broadcast, answer collection,
continued waiting, failed-pane retry, and adapter diagnostics.

### Phase 3: Summaries and history

Deliver Atlas AI integration, four summary roles, streaming, reasoning state,
summary versions, follow-ups, configurable context, searchable paginated local
history, deletion, and Markdown export.

### Phase 4: Advanced workflows

Deliver task assignment, debate, user-selected file upload, Deep Research,
image generation, generated-image download, and a macOS quick window invoked
with `Command-Shift-Space`.

Each phase requires a separate approved design and implementation plan. Phase
2 starts only after Phase 1's API and lifecycle behavior pass their acceptance
gates.

## 7. Phase 1 detailed design

### 7.1 Protocol model

`atlas-plugin-protocol` adds serializable automation types:

```text
WebViewAutomationRequest
  request_id
  node_id
  expected_host
  timeout_ms
  steps[]

WebViewAutomationResponse
  request_id
  node_id
  completed_steps
  output
  error
```

Supported Phase 1 step kinds are:

- `wait`: wait until one selector candidate is present and visible;
- `replace-text`: focus an editable element and replace its value;
- `click`: activate the first visible matching element;
- `wait-for-stable-content`: wait until selected content stops changing;
- `extract`: return text or sanitized HTML from the selected element.

Selectors are ordered candidate lists. Steps may select the first visible or
last visible match. Timeouts are bounded by host limits even when a plugin asks
for a larger value.

No request field can contain executable JavaScript.

### 7.2 Capability enforcement

The manifest requests:

```text
ui.webview.automation
ui.webview:<provider-host>
```

The capability broker authorizes an automation request only when:

1. the installed grant contains `ui.webview.automation`;
2. the plugin declared the requested provider host;
3. the node belongs to the requesting plugin and active command session;
4. the WebView's current main-frame URL is HTTPS;
5. the current host equals or is a subdomain of the declared host;
6. `expected_host` matches the current host.

Authorization is checked before the plan and again before every step. A
navigation can therefore invalidate an in-flight plan.

### 7.3 JavaScript API

`@atlas/api` exposes a typed entry point:

```ts
const result = await webview.run({
  nodeId: "chatgpt-pane",
  expectedHost: "chatgpt.com",
  timeoutMs: 15_000,
  steps: [
    { kind: "wait", selectors: ["textarea", "[contenteditable=true]"] },
    {
      kind: "replaceText",
      selectors: ["textarea", "[contenteditable=true]"],
      value: prompt,
    },
    { kind: "click", selectors: ["button[type=submit]"] },
    {
      kind: "waitForStableContent",
      selectors: ["[data-message-author-role=assistant]"],
      stableMs: 1_200,
    },
    {
      kind: "extract",
      selectors: ["[data-message-author-role=assistant]"],
      match: "lastVisible",
      format: "sanitizedHtml",
    },
  ],
});
```

The API validates structure and bounds before creating a host request. The
runner remains asynchronous while the host operation is pending and receives
the result through the existing host response path.

### 7.4 macOS WebView registry

`PluginWebViewRegistry` is a main-actor service. It identifies a WebView with:

```text
plugin ID + command session ID + node ID
```

Registration happens when a dynamic plugin WebView is created. Deregistration
happens when it is dismantled. Replacing a node with the same ID updates the
registry generation so stale requests cannot target the replacement.

The registry holds weak WebView references and cancellation handles. Closing a
window or command session cancels every associated plan.

### 7.5 macOS automation adapter

`PluginWebViewAutomationAdapter` implements the existing
`PlatformCapabilityAdapter` boundary.

It:

1. decodes and validates the typed request;
2. resolves the WebView from the registry;
3. verifies capability and current navigation state;
4. executes host-owned scripts on the main actor;
5. checks cancellation and navigation generation between steps;
6. sanitizes extraction output;
7. returns a typed result through the capability router.

Plugin selector strings and text values are passed as encoded data to fixed
host scripts. They are never interpolated into executable source.

### 7.6 Extraction rules

Text extraction returns normalized visible text.

Sanitized HTML extraction:

- removes scripts, styles, event attributes, forms, inputs, embeds, iframes,
  and object elements;
- removes URLs with unsupported schemes;
- applies host size limits before returning;
- contains no cookies, storage values, or DOM references.

The plugin may convert sanitized HTML to Markdown in a later phase.

### 7.7 Lifecycle and cancellation

Every plan has:

- a request ID;
- a hard deadline;
- the WebView navigation generation captured at start;
- a command-session cancellation token.

A plan terminates when:

- its deadline expires;
- the plugin cancels it;
- the command session stops;
- the window or WebView closes;
- the main-frame host changes;
- the WebView generation changes.

Host observers and timers are removed in every terminal path.

## 8. Core MultiChat data flow

Phase 2 implements this transaction:

1. The user selects one to four active provider panes.
2. The plugin preflights every pane for URL, readiness, and input availability.
3. If all panes pass, the plugin fills every input without sending.
4. The user confirms the second send action.
5. The plugin triggers each send concurrently, with one plan per pane.
6. Each pane independently reports waiting, generating, stable, collected, or
   failed.
7. Collected content is normalized and stored in plugin-local history.
8. Phase 3 can submit the collected answers to Atlas AI.

If any fill operation fails, no sends are triggered. If sends partially fail,
successful panes are not repeated and only failed panes may be retried.

## 9. Provider adapter contract

Phase 2 implements:

```ts
interface ProviderAdapter {
  id: string;
  hosts: string[];
  startUrl: string;
  input: SelectorSet;
  send: SelectorSet;
  response: SelectorSet;
  newConversation?: AutomationPlan;
  deepResearch?: AutomationPlan;
  imageGeneration?: AutomationPlan;
  upload?: UploadPlan;
  selectorVersion: number;
}
```

The thirteen adapters are:

1. ChatGPT
2. Claude
3. Gemini
4. Grok
5. Perplexity
6. DeepSeek
7. Qwen
8. Kimi
9. Doubao
10. Yuanbao
11. Zhipu Qingyan
12. Wenxin Yiyan
13. Arena

Provider adapters are data and declarative plans only. They cannot call Swift,
WKWebView, filesystem, process, or raw JavaScript APIs.

## 10. Error handling

| Failure | Behavior |
|---|---|
| WebView missing | Fail the pane; do not recreate it implicitly |
| Host mismatch | Cancel immediately and show a blocked-navigation error |
| Selector missing | Mark the adapter step stale and preserve other panes |
| Fill failure | Do not enter the send phase |
| Partial send failure | Preserve successes; retry failed panes only |
| Collection timeout | Preserve the page and allow continued waiting |
| Navigation during plan | Cancel using the navigation generation check |
| Window or command close | Cancel all associated plans and clean observers |
| Oversized extraction | Return a bounded-output error without partial HTML |
| Atlas AI unavailable | Preserve collected answers and allow later summary |

Diagnostics include plugin version, adapter version, provider, operation, step,
duration, and error code. They exclude prompt text, answer text, extracted HTML,
cookies, credentials, and local storage.

## 11. Data and privacy

- Each provider uses a distinct persistent profile.
- Provider cookies and website data remain inside the profile and are never
  returned to the plugin.
- Conversation and summary history use plugin-isolated local storage.
- Atlas global AI owns API credentials; the plugin receives only controlled AI
  responses.
- File upload uses the existing user-selected file broker and temporary opaque
  handles.
- No history or diagnostics are uploaded by default.

## 12. Third-party attribution

The migration copies only code or data that is useful in the Atlas-native
implementation. It does not vendor the full repository.

`plugins/multichat-desk/` must contain:

- the upstream Apache-2.0 `LICENSE`;
- `THIRD_PARTY_NOTICES.md` naming MultiChat Desk and its authors;
- `MIGRATION.md` recording the source URL, pinned commit, migrated areas, and
  prominent modifications;
- source-file notices where copied code requires them.

`docs/NOTICES.md` receives the same attribution at product level.

## 13. Testing

### 13.1 Rust

- protocol serialization and invalid request rejection;
- capability grant and missing-grant behavior;
- declared host, subdomain, undeclared host, HTTP, and redirect cases;
- timeout, cancellation, and bounded payload behavior.

### 13.2 TypeScript

- `@atlas/api` input validation and request serialization;
- selector candidate order and adapter schema validation;
- transaction state transitions;
- fill barrier and failed-pane retry behavior.

### 13.3 Swift

Static HTML fixtures in `WKWebView` test:

- wait, replace text, click, stable-content detection, and extraction;
- profile identity and isolation;
- stale WebView generations;
- navigation cancellation;
- window and command teardown;
- output sanitization and size bounds.

### 13.4 Provider contracts

Each provider owns sanitized DOM fixtures for input, send, response, and
optional feature states. CI never logs in to or depends on a live AI service.

Release candidates require a manual macOS smoke matrix against all thirteen
live providers. A provider may be marked temporarily unavailable without
blocking the remaining providers.

## 14. Phase 1 acceptance criteria

Phase 1 is complete when:

1. four plugin WebViews can remain alive simultaneously with stable node
   identities;
2. distinct profiles have isolated website data stores;
3. a typed plan can wait, replace text, click, detect stable content, and
   extract sanitized output;
4. undeclared, mismatched, redirected, and non-HTTPS main-frame hosts are
   denied;
5. plugins cannot submit arbitrary JavaScript;
6. cancellation and teardown leave no timers, observers, registry entries, or
   pending host requests;
7. Rust, TypeScript, and Swift tests pass;
8. the existing AI Web Hub behavior and plugin test suite do not regress;
9. `plugins/multichat-desk/` contains the attribution and Phase 1 validation
   harness;
10. the generated `.atlasplugin` passes `atlas-plugin inspect`, `build`, and
    `test`.

## 15. Risks and mitigations

| Risk | Mitigation |
|---|---|
| AI sites change DOM frequently | Versioned adapters, ordered selector fallbacks, fixture contracts, independent disable |
| Automation sends unintended content | Preflight barrier and mandatory second confirmation |
| Broad permission is abused | Plugin ownership, declared-host enforcement, fixed scripts, no raw evaluation |
| WebView lifecycle races | Main-actor registry, generation tokens, weak references, cancellation |
| Extraction leaks sensitive page state | Sanitization, bounded output, no storage or cookie APIs |
| Thirteen-provider release is unstable | Independent health state and mandatory manual smoke matrix |
| Electron assumptions leak into Atlas | No Electron compatibility layer; only product logic is migrated |
| Later phases destabilize the protocol | Phase 1 acceptance gate and separate approved designs |

## 16. Success definition

The program succeeds when a macOS Atlas Direct user can open a dedicated
MultiChat plugin window, sign in separately to any of thirteen providers,
compare up to four providers, safely broadcast and collect answers, summarize
them through Atlas AI, retain local history, and use the advanced task and
debate workflows without installing or launching Electron.
