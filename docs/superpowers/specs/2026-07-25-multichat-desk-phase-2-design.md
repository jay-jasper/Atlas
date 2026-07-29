# MultiChat Desk Phase 2: Core MultiChat Design

> **Superseded 2026-07-29.** MultiChat Desk was removed from Atlas together with
> the plugin WebView capability. This document is kept only as a design record;
> nothing here describes shipping behaviour.

**Date:** 2026-07-25
**Target:** Atlas Direct on macOS
**Plugin:** `plugins/multichat-desk/`
**Upstream:** `max-doo/MultiChat-desk` at
`6229f0e409dc7ef9b862ec2418fed4f56c11ee31`
**Upstream selector baseline:** version 17

## 1. Scope

Phase 2 turns the Phase 1 validation workspace into the complete core
multi-provider chat experience:

- all thirteen upstream providers;
- one, two, three, and four-pane layouts;
- provider switching with one isolated persistent profile per provider;
- a two-step prepare-and-send transaction;
- concurrent response collection without confusing old and new answers;
- per-pane continued waiting and targeted retry;
- redacted provider diagnostics;
- deterministic provider contract fixtures and a manual macOS smoke matrix.

Phase 2 does not implement Atlas AI summaries, the full searchable history UI,
task assignment, debate, file upload, Deep Research, image generation, or the
quick window. Those remain Phases 3 and 4 of the approved program.

## 2. Decisions

| Area | Decision |
|---|---|
| Adapter architecture | Declarative provider catalog plus one transaction engine |
| First-run providers | ChatGPT, Gemini, and Grok |
| Later launches | Restore the last valid one-to-four slot selection |
| Duplicate providers | A provider may occupy at most one visible slot |
| Layouts | One full pane, two columns, three columns, or a two-by-two grid |
| Provider switching | Recreate only the changed slot's WebView |
| Prompt safety | Fill all panes, verify, then require a separate send action |
| Fill failure | Send nothing and clear every pane filled by that preparation |
| Send failure | Preserve successful sends and retry failed panes only |
| Collection timeout | Preserve the page and allow continued waiting without resending |
| DOM boundary | Typed operations and Atlas-owned scripts only |
| Provider failure | Isolate the provider; do not block healthy panes |
| Automated testing | Sanitized fixtures only; CI never logs in to a live provider |

## 3. Architecture

The plugin is divided by responsibility:

```text
plugins/multichat-desk/src/
├── workspace.tsx
├── providers/
│   ├── catalog.json
│   ├── catalog.ts
│   ├── schema.ts
│   └── selectors/
├── automation/
│   ├── plans.ts
│   ├── transaction.ts
│   └── collection.ts
├── state/
│   ├── model.ts
│   └── preferences.ts
└── ui/
    ├── Composer.tsx
    ├── Pane.tsx
    ├── PaneGrid.tsx
    └── StatusBar.tsx
```

`catalog.json` is the single source of truth shared by plugin code and macOS
contract tests; `catalog.ts` validates it and exposes typed definitions.
Provider modules contain data only. They cannot access Swift, `WKWebView`, the
filesystem, network APIs, raw JavaScript, or Atlas host transport.

The transaction engine is provider-neutral. It receives selected provider
definitions and a frozen prompt, creates typed `webview.run` plans, updates the
state machine, and exposes explicit prepare, confirm, cancel, retry, and
continue-waiting operations.

## 4. Reusable Dropdown UI

Provider and layout switching require a real native selection control.
`Form.Dropdown` currently serializes as a text field and cannot express a list
of choices. Phase 2 adds a reusable UI node rather than a MultiChat-specific
control:

```ts
interface DropdownOption {
  value: string;
  title: string;
  disabled?: boolean;
}

interface DropdownProps {
  id: string;
  value: string;
  options: readonly DropdownOption[];
  onChange(value: string): void;
}
```

The UI schema represents `dropdown` with a bounded list of options. The React
renderer emits `dropdown-changed`; the runner routes the value to `onChange`;
and macOS renders it as a SwiftUI `Picker` with menu style.

Limits are 100 options, 256 UTF-8 bytes per value, and 512 UTF-8 bytes per
title. Duplicate option values and a selected value absent from the options are
rejected. These limits apply in Rust before a node reaches Swift.

Adding or removing a slot changes the tree. Changing status text, prompt text,
or transaction state patches existing nodes. A slot WebView ID includes both
slot index and provider ID, for example `slot-0-chatgpt`. Therefore ordinary
patches preserve WebView identity while changing the provider recreates only
that slot.

## 5. Provider Contract

```ts
type ProviderId =
  | "chatgpt"
  | "claude"
  | "gemini"
  | "grok"
  | "perplexity"
  | "deepseek"
  | "qwen"
  | "kimi"
  | "doubao"
  | "yuanbao"
  | "chatglm"
  | "yiyan"
  | "arena";

interface ProviderDefinition {
  id: ProviderId;
  name: string;
  startUrl: string;
  expectedHost: string;
  allowedHosts: readonly string[];
  profile: string;
  inputSelectors: readonly string[];
  sendSelectors: readonly string[];
  responseSelectors: readonly string[];
  settleMs: number;
  postFillDelayMs: number;
  selectorVersion: number;
}
```

The thirteen definitions are:

| ID | Display name | Start URL | Expected host |
|---|---|---|---|
| `chatgpt` | ChatGPT | `https://chatgpt.com/` | `chatgpt.com` |
| `claude` | Claude | `https://claude.ai/new` | `claude.ai` |
| `gemini` | Gemini | `https://gemini.google.com/app` | `gemini.google.com` |
| `grok` | Grok | `https://grok.com/` | `grok.com` |
| `perplexity` | Perplexity | `https://www.perplexity.ai/` | `perplexity.ai` |
| `deepseek` | DeepSeek | `https://chat.deepseek.com/` | `deepseek.com` |
| `qwen` | Qwen | `https://chat.qwen.ai/` | `qwen.ai` |
| `kimi` | Kimi | `https://www.kimi.com/` | `kimi.com` |
| `doubao` | Doubao | `https://www.doubao.com/chat/` | `doubao.com` |
| `yuanbao` | Yuanbao | `https://yuanbao.tencent.com/chat` | `tencent.com` |
| `chatglm` | Zhipu Qingyan | `https://chatglm.cn/main/alltoolsdetail?lang=zh` | `chatglm.cn` |
| `yiyan` | Wenxin Yiyan | `https://chat.baidu.com/` | `baidu.com` |
| `arena` | Arena | `https://arena.ai/` | `arena.ai` |

Each profile is `multichat-<provider-id>`. The catalog is validated at module
load: IDs, profiles, and expected hosts must be unique; selector sets contain
one through sixteen non-empty CSS selectors; start URLs must use HTTPS and fall
within the manifest's declared host scope.

The selector arrays are migrated from upstream selector version 17. Only the
core input, send, and response selectors are copied in Phase 2. Deep Research,
image generation, image download, and upload selectors remain deferred to
Phase 4.

## 6. Workspace State

```ts
type PanePhase =
  | "idle"
  | "preflighting"
  | "filling"
  | "prepared"
  | "sending"
  | "waiting"
  | "generating"
  | "stable"
  | "collected"
  | "fill-failed"
  | "send-failed"
  | "collection-failed"
  | "unavailable";

type BroadcastPhase =
  | "editing"
  | "preparing"
  | "prepared"
  | "sending"
  | "collecting"
  | "partial"
  | "completed"
  | "cancelling";
```

Each pane stores provider ID, phase, baseline answer, collected answer, current
operation token, selector version, and a redacted error descriptor. The
broadcast stores the immutable prepared prompt, target pane IDs, start time,
and one `AbortController`.

Prompt and answer strings never enter diagnostics. Baselines and collected
answers exist only in transaction state until Phase 3 writes the approved
history schema.

Preferences use plugin-isolated `LocalStorage` under
`multichat.preferences.v1`:

```ts
interface PreferencesV1 {
  schemaVersion: 1;
  slotCount: 1 | 2 | 3 | 4;
  providerIds: ProviderId[];
}
```

Invalid or duplicate stored providers are repaired deterministically from the
catalog. First-run preferences are three slots containing ChatGPT, Gemini, and
Grok.

## 7. Prepare and Send Transaction

### 7.1 Prepare

1. Reject an empty prompt, duplicate providers, or another active transaction.
2. Freeze the prompt and selected slot-to-provider mapping.
3. In parallel for every pane:
   - validate that the live WebView is on the expected host;
   - wait for a visible input;
   - extract the current last response as that pane's baseline;
   - replace the input text;
   - wait the provider's bounded post-fill delay;
   - extract the input value and compare it exactly with the prompt.
4. Enter `prepared` only if every pane verified the same frozen prompt.
5. If any pane fails, replace successful inputs with an empty string, report
   fill failures, discard the frozen prompt, and return to `editing`.

The composer is read-only while prepared. Cancel clears every prepared input
and returns to editing.

### 7.2 Confirmed send

1. Create one send plan per prepared pane.
2. Click send concurrently.
3. Successful panes enter `waiting`; failed panes enter `send-failed`.
4. Never send a successful pane again within this transaction.
5. If at least one pane sent, begin independent collection for those panes.
6. If all sends failed, retain the frozen prompt and expose targeted retry.

Retry operates only on panes in `send-failed`. It does not refill or resend
successful panes.

### 7.3 Collection

For each successfully sent pane:

1. Poll the latest visible response using bounded extract plans.
2. Ignore empty text and text equal to the pre-send baseline.
3. Once the latest response differs, mark the pane `generating`.
4. Run `waitForStableContent` for the provider's settle interval.
5. Extract the latest response again.
6. Accept it only when non-empty and still different from the baseline.
7. Store the normalized text in transaction state and mark `collected`.

The first collection budget is 90 seconds per pane. Timeout changes only that
pane to `collection-failed`. “Continue waiting” starts a new collection budget
against the same baseline and never clicks send. Repeated collection returns
replace the same pane result only when a newer stable value is observed.

## 8. Fixed Automation Improvements

The typed public API remains unchanged and exposes no script text. Atlas-owned
macOS scripts gain two provider-neutral corrections needed by the thirteen
sites:

1. `replaceText` focuses the element, uses the native value setter for
   `HTMLInputElement` or `HTMLTextAreaElement`, handles content-editable
   elements, and dispatches bounded `beforeinput`, `input`, `change`, and
   `compositionend` events.
2. text extraction returns `value` for input and textarea elements before
   falling back to `innerText` and `textContent`.

The operation performs no synthetic keyboard capture, arbitrary script
evaluation, cookie access, storage access, or DOM traversal outside the
declared selectors.

## 9. Cancellation and Provider Switching

Every prepare/send/collection sequence owns an operation token in addition to
the Phase 1 WebView generation. A result may mutate state only when both still
match.

The following abort the transaction and remove pending work:

- user cancellation;
- command or plugin window close;
- provider switch;
- slot-count change;
- WebView replacement;
- navigation away from the expected host;
- plugin unload;
- the operation deadline.

Provider switching is disabled while a transaction is sending or collecting.
The user must cancel first. This prevents a late result from being attributed
to a newly selected provider.

## 10. Error Handling and Diagnostics

Errors are pane-scoped unless the prepare barrier fails:

| Failure | Result |
|---|---|
| WebView absent | Mark pane unavailable; do not recreate implicitly |
| Login or input absent | Fail preparation and preserve the page |
| Host mismatch | Cancel that operation immediately |
| Input verification mismatch | Roll back all prepared inputs |
| Send selector absent | Mark only that pane `send-failed` |
| Partial send failure | Continue collection for successful panes |
| No changed response | Offer continue waiting |
| Navigation during operation | Cancel the stale generation |
| Oversized response | Return bounded-output error; retain the page |

Diagnostics contain timestamp, plugin version, provider ID, selector version,
operation, completed step count, duration, and stable error code. They exclude
prompt text, input values, answers, extracted HTML, URLs beyond the provider
host, cookies, credentials, and website storage.

The UI shows provider-local recovery actions: sign in or reload manually,
retry failed send, continue waiting, or cancel the transaction.

## 11. Testing

### 11.1 Rust schema and renderer protocol

- dropdown serialization, validation, bounds, and invalid selected values;
- dropdown event round-trip;
- unchanged validation for every existing UI node;
- automation protocol limits remain enforced.

### 11.2 TypeScript API and renderer

- `Form.Dropdown` serializes options and dispatches `onChange`;
- every provider definition passes schema validation;
- invalid URL, host, duplicate ID/profile, and invalid selector sets fail;
- preference migration and deterministic repair;
- all legal and illegal broadcast state transitions;
- fill barrier rollback;
- cancellation and stale operation tokens;
- partial send and failed-pane-only retry;
- baseline comparison, stabilization, timeout, and continued waiting;
- diagnostics redaction.

### 11.3 Provider fixtures

Each provider owns sanitized fixtures for:

- signed-out or input-unavailable state;
- input-ready state;
- generating state;
- completed response state.

Contract tests prove that selector candidates locate the intended input, send
control, and latest response. Fixtures contain no cookies, account data,
prompt text, or real answer content.

### 11.4 macOS

- native dropdown rendering and change dispatch;
- controlled input and textarea native setter behavior;
- content-editable replacement;
- input value extraction;
- all five typed operations still pass;
- four WebViews retain identity through ordinary patches;
- changing one provider replaces only one WebView;
- close, cancel, timeout, navigation, and replacement remove pending work.

### 11.5 Manual smoke matrix

Every release candidate records macOS results for all thirteen providers:

| Check | Required evidence |
|---|---|
| Open | Start URL loads inside the assigned slot |
| Profile | Login survives closing and reopening Atlas |
| Prepare | Prompt appears exactly once without sending |
| Cancel | Prepared prompt is cleared without sending |
| Send | Confirmed prompt is sent once |
| Collect | A new stable answer, not the old baseline, is returned |
| Retry | A failed pane retries without resending successful panes |

A provider can be marked temporarily unavailable with a date and reason. It
must not be reported as passing, and its failure must not block healthy
providers.

## 12. Acceptance Criteria

Phase 2 is complete when:

1. all thirteen catalog entries and fixtures pass contract validation;
2. users can choose one to four unique providers with a native dropdown;
3. preferences restore the last valid selection and first run uses the
   approved three defaults;
4. each provider uses its own stable persistent profile;
5. prepare fills and verifies every pane without sending;
6. any prepare failure sends nothing and rolls back successful fills;
7. confirmation sends every prepared pane at most once;
8. partial failures preserve successful sends and expose targeted retry;
9. collection accepts only a changed, stable answer;
10. continued waiting never resends;
11. lifecycle and navigation changes cancel stale operations;
12. automated Rust, TypeScript, fixture, Swift, package, and regression gates
    pass;
13. the manual smoke matrix records an honest result for every provider;
14. the `.atlasplugin` builds and verifies with no undeclared capability.

Only after these gates pass does the program move to Phase 3.
