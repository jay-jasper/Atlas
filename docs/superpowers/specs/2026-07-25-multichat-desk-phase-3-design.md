# MultiChat Desk Phase 3: Summaries and History Design

> **Superseded 2026-07-29.** MultiChat Desk was removed from Atlas together with
> the plugin WebView capability. This document is kept only as a design record;
> nothing here describes shipping behaviour.

**Date:** 2026-07-25
**Target:** Atlas Direct on macOS
**Plugin:** `plugins/multichat-desk/`
**Upstream:** `max-doo/MultiChat-desk` at
`6229f0e409dc7ef9b862ec2418fed4f56c11ee31`

## 1. Scope

Phase 3 adds the complete summary and local-history experience to the Phase 2
multi-provider workspace:

- Atlas global AI engine integration without exposing credentials to plugins;
- the four upstream summary roles;
- separate streaming content and reasoning state;
- cancellation, retry, regeneration, and retained summary versions;
- follow-up conversations with configurable context;
- plugin-isolated conversation and summary history;
- bounded full-content search, pagination, single deletion, and bulk deletion;
- user-confirmed, chunked Markdown export through a native macOS save panel.

Phase 3 also completes the live `storage.kv` host path required by history. The
existing TypeScript storage facade is covered by unit tests but its host
capability aliases and macOS adapter are not complete enough for a real plugin
window. History cannot ship on a mock-only storage path.

Phase 3 does not implement task assignment, debate orchestration, file upload,
Deep Research, image generation, image download, or the global quick window.
Those remain Phase 4. The `辩论裁决` role is delivered now and can summarize
appropriately formatted answers; Phase 4 later preselects it and supplies the
structured debate transcript.

## 2. Decisions

| Area | Decision |
|---|---|
| Summary trigger | Manual action after answer collection |
| AI configuration | Reuse the current Atlas global CLI or BYOK engine |
| Credentials | Remain in Atlas Keychain and never enter plugin payloads |
| AI transport | Bounded job API with `status`, `start`, `next`, and `cancel` actions |
| Streaming | Long-poll batches with separate content and reasoning events |
| Global AI history | Plugin jobs are stateless and never create Atlas chat sessions |
| Concurrent jobs | At most one active AI job per plugin command session |
| Summary roles | Four versioned, immutable upstream-derived defaults |
| Context | Frozen source answers plus 0–20 recent follow-up rounds; default 5 |
| Versions | Regeneration appends a version and never overwrites an old version |
| History ownership | Encrypted plugin-local `storage.kv` namespace |
| History retention | At most 1000 records and a 28 MiB plugin soft limit |
| Search | Cancelable, bounded page scan over complete local record content |
| Export | Explicit `NSSavePanel`, chunked write, atomic completion |
| Diagnostics | Metadata only; never prompt, answer, summary, reasoning, or key text |

Automatic summarization is deliberately not part of Phase 3. Answer collection
does not silently submit webpage content to Atlas AI. A future explicit
preference may add it, but manual generation is the only release behavior.

## 3. Architecture

Phase 3 changes shared Atlas layers only where a reusable bounded capability is
required:

```text
crates/
├── atlas-ai/
│   ├── src/client.rs              # structured content/reasoning stream
│   └── src/sse.rs                 # compatible SSE delta parsing
├── atlas-ffi/
│   ├── src/atlas.udl              # stateless AI and plugin-storage FFI
│   └── src/lib.rs
├── atlas-plugin-host/
│   ├── src/broker.rs              # ai.generate/files.save and storage aliases
│   └── src/storage.rs             # encrypted bounded list/read/write
└── atlas-plugin-builder/
    └── src/source.rs              # capability analysis

packages/atlas-api/src/
├── ai.ts                          # typed bounded AI job API
├── files.ts                       # chunked save API
└── storage.ts                     # bounded prefix pagination

platforms/macos/Atlas/
├── AIChat/
│   └── AIChatBridge.swift         # consumes structured content events
└── Plugins/
    ├── PluginAIAdapter.swift
    ├── PluginStorageAdapter.swift
    ├── PluginFileSaveAdapter.swift
    └── PluginPlatformService.swift

plugins/multichat-desk/src/
├── history/
│   ├── models.ts
│   ├── repository.ts
│   ├── retention.ts
│   ├── search.ts
│   └── export.ts
├── summaries/
│   ├── roles.ts
│   ├── prompts/
│   ├── context.ts
│   ├── models.ts
│   └── controller.ts
├── state/
│   └── navigation.ts
└── ui/
    ├── HistoryView.tsx
    ├── SummaryView.tsx
    ├── SummaryMessage.tsx
    └── SummaryToolbar.tsx
```

Provider automation remains independent of Atlas AI. A summary consumes a
frozen snapshot of normalized Phase 2 collection results, not live WebView
references. Navigating, reloading, or closing a provider pane after collection
cannot mutate a summary already in progress.

## 4. Host Capability Model

### 4.1 `ai.generate`

`ai.generate` is a targetless manifest capability. It authorizes use of the
user's already configured Atlas AI engine, not arbitrary network access. The
plugin manifest declares it once:

```json
{
  "permissions": [
    "ai.generate"
  ]
}
```

The TypeScript API always sends the canonical capability `ai.generate`. An
`action` field selects one of four operations:

```ts
type AIAction = "status" | "start" | "next" | "cancel";
```

The broker rejects a target suffix, URL, provider ID, model endpoint, API key,
header set, executable path, or filesystem path supplied by the plugin.

### 4.2 `files.save`

`files.save` is a separate targetless manifest capability. It permits only a
native user-confirmed save operation. It does not grant arbitrary path writes,
directory enumeration, bookmark issuance, file reads, or subsequent access to
the selected path.

### 4.3 `storage.kv`

The manifest continues to declare `storage.kv`. Existing public API operations
use `storage.read` and `storage.write`; Phase 3 treats these as compatibility
aliases for broker authorization and adds `storage.list` as another alias.
All three map to the same encrypted plugin namespace and the same `StorageKv`
grant.

The alias is intentionally resolved in the broker. Existing rebuilt plugins do
not need a source migration, while authorization still compares against the
canonical manifest upper bound.

## 5. Atlas AI Job API

### 5.1 Public TypeScript contract

```ts
interface AIStatus {
  configured: boolean;
  engineKind?: "cli" | "byok";
  engineName?: string;
  reasoningAvailable: boolean;
  recovery?: string;
}

interface AIMessage {
  role: "user" | "assistant";
  content: string;
}

interface AIStartRequest {
  systemPrompt: string;
  messages: readonly AIMessage[];
}

interface AIJobStart {
  jobId: string;
  cursor: number;
  engineKind: "cli" | "byok";
  engineName: string;
}

type AIStreamEvent =
  | { sequence: number; kind: "content"; text: string }
  | { sequence: number; kind: "reasoning"; text: string };

interface AIJobBatch {
  jobId: string;
  cursor: number;
  events: readonly AIStreamEvent[];
  terminal?: {
    state: "completed" | "cancelled" | "failed";
    errorCode?: string;
    message?: string;
  };
}

const ai: {
  status(): Promise<AIStatus>;
  start(request: AIStartRequest): Promise<AIJobStart>;
  next(jobId: string, cursor: number): Promise<AIJobBatch>;
  cancel(jobId: string): Promise<void>;
};
```

The API performs the same validation as the host so malformed requests fail
before crossing the process boundary. Host validation remains authoritative.

### 5.2 Limits

| Limit | Value |
|---|---:|
| System prompt | 64 KiB UTF-8 |
| Messages | 1–64 |
| One message | 128 KiB UTF-8 |
| Serialized `start` request | 192 KiB |
| One returned stream batch | 64 KiB |
| Combined content plus reasoning per job | 2 MiB |
| One active job | Per plugin ID and command session |
| Long-poll wait | At most 15 seconds |
| Running job deadline | 10 minutes |
| Terminal job retention | 60 seconds after final delivery |

The 192 KiB start and 64 KiB batch limits stay safely below the runner's
256 KiB output boundary after JSON overhead. Byte limits are measured as UTF-8
and truncation never splits a scalar value.

### 5.3 Status and engine selection

`status` reads `AIEngineStore`:

- a configured CLI engine uses the stored CLI identifier, trusted executable
  path, and optional model;
- a configured BYOK engine resolves its provider and retrieves the secret from
  `AIKeyVault`;
- the plugin receives only engine kind, display name, reasoning availability,
  and a safe recovery message.

If no engine is configured, generation is disabled but collected answers and
history remain available. The UI tells the user to configure Atlas AI. It does
not offer an API-key field inside the plugin.

### 5.4 Starting a stateless job

Starting a job creates an unguessable job ID scoped to `(pluginID, sessionID)`.
The host rejects cross-session access even if another plugin learns the ID.

The adapter resolves global engine configuration and calls new stateless FFI
entry points. These entry points accept messages and a system prompt but no
Atlas chat-session ID. Therefore they do not load, save, rename, or export a
global `AiChatSession`.

Starting while another job is active returns `ai-busy`. It does not implicitly
cancel the existing job. Regeneration first cancels or finishes the current
version, then starts a new job explicitly.

### 5.5 Polling, replay, and cleanup

Events receive monotonically increasing sequence numbers. `next(jobId, cursor)`
returns events strictly after the supplied cursor. Repeating the same cursor
returns the same bounded batch, making a lost response safe to retry. Advancing
the cursor acknowledges earlier events.

If no event is available, `next` waits asynchronously for up to 15 seconds and
returns an empty nonterminal batch. It never blocks the macOS main thread.

Terminal state is returned with the final batch. After the terminal cursor has
been delivered, the host retains the job for 60 seconds so a lost response can
be replayed, then removes buffers, delegates, timers, and cancellation tokens.

Closing the command session cancels and removes all its jobs immediately.

### 5.6 Cancellation

`cancel` is idempotent for an owned live job. It signals the existing Rust
`CancellationToken`, preserves already delivered content and reasoning, and
ends the job as `cancelled`. Unknown, expired, or foreign job IDs return
redacted stable errors.

The plugin saves a cancelled partial version with its status. A partial version
is visibly labelled and is never presented as a completed summary.

## 6. Structured AI Streaming

The current `atlas-ai::StreamSink` exposes only `on_delta`. Phase 3 extends the
stream model to:

```text
content delta
reasoning delta
done
error
```

The OpenAI-compatible SSE parser recognizes:

- `choices[].delta.content` as visible answer content;
- `choices[].delta.reasoning_content` as reasoning;
- `choices[].delta.reasoning` as a compatibility reasoning field;
- `[DONE]` as terminal completion.

Unknown event fields are ignored. Reasoning is never inferred from tags inside
visible content. A provider or CLI that does not emit structured reasoning
produces no reasoning events.

UniFFI exposes separate content and reasoning callbacks. `AIChatBridge` keeps
its existing visible transcript behavior by consuming content callbacks and
may ignore reasoning. `PluginAIAdapter` records both kinds in the job buffer.

Error messages crossing into plugins contain stable codes and safe summaries.
HTTP response bodies, request headers, API keys, executable arguments, and raw
provider payloads are not returned or logged.

## 7. Summary Roles

Phase 3 migrates the complete text and output contracts of the four upstream
prompt files. The Atlas-native role IDs are stable strings:

| ID | Display name | Purpose |
|---|---|---|
| `comprehensive-best` | 综合最佳 | Deduplicate, cross-check, reconcile, and produce the strongest answer |
| `fact-checker` | 裁判找茬 | Find factual, logical, freshness, and quality defects |
| `debate-verdict` | 辩论裁决 | Trace attacks and defenses, score both sides, and issue a verdict |
| `final-draft` | 成稿汇总 | Reorder task fragments into a coherent deliverable |

Each role contains:

- `id`;
- localized display name and description;
- `schemaVersion: 1`;
- immutable system prompt;
- expected Markdown section contract.

`comprehensive-best` is the default. Role defaults are source-controlled plugin
assets, not mutable global AI presets. Phase 3 does not add prompt-file editing.
The user may add a one-off requirement in the summary composer; it is appended
as user content and cannot replace the role's safety or output contract.

The migrated prompt assets retain required upstream attribution.

## 8. Context Construction

### 8.1 Initial summary

The initial request contains:

1. the selected role system prompt;
2. the frozen original user question;
3. each selected provider's display name and normalized collected answer;
4. an optional one-off user requirement.

Only panes in `collected` state are selectable. A failed or still-generating
pane is excluded rather than represented as an invented answer.

### 8.2 Fair bounded source allocation

Full provider answers remain in local history, but the AI request must fit the
192 KiB start boundary. Context construction is deterministic:

1. reserve bytes for JSON framing, role prompt, question, labels, and optional
   requirement;
2. divide the remaining source budget evenly among selected providers;
3. redistribute unused shares from short answers to longer answers;
4. truncate only at a UTF-8 boundary;
5. append an explicit `[内容因 Atlas 请求上限被截断]` marker.

The Summary toolbar identifies every truncated provider before generation. No
provider receives priority based on slot order.

### 8.3 Follow-ups

The frozen original question and selected source answers form the base context
for every follow-up request. The context-round preference controls only prior
completed follow-up pairs:

- allowed range: `0...20`;
- default: `5`;
- `0` means no previous follow-up pair;
- the current user message is always included;
- cancelled or failed assistant versions are excluded from future context.

The newest complete version of each included assistant message is used. Changing
the displayed old version does not silently change future context; the user
must explicitly make a version current.

The same fair byte allocator applies after adding follow-up history. It preserves
the current user message, then the newest rounds, and drops the oldest rounds
first before truncating source answers.

## 9. Summary Session and Versions

```ts
interface SummaryVersion {
  id: string;
  createdAt: number;
  engineKind: "cli" | "byok";
  engineName: string;
  content: string;
  reasoning: string;
  status: "streaming" | "completed" | "cancelled" | "failed";
  errorCode?: string;
}

interface SummaryMessage {
  id: string;
  role: "user" | "assistant";
  createdAt: number;
  content?: string;
  versions?: SummaryVersion[];
  currentVersionId?: string;
}

interface SummarySession {
  schemaVersion: 1;
  id: string;
  sourceConversationId: string;
  sourceTurnId: string;
  title: string;
  roleId: string;
  providerIds: string[];
  createdAt: number;
  updatedAt: number;
  contextRounds: number;
  messages: SummaryMessage[];
}
```

The initial user input is represented by the frozen source snapshot and optional
requirement. Each assistant response owns one or more versions.

Regenerate creates a new `streaming` version under the same assistant message.
The prior version remains readable. Completion selects the new version;
cancellation or failure leaves the last completed version current unless no
completed version exists.

Follow-up creates a user message and a following assistant message. Retrying a
failed follow-up adds a version to that assistant message rather than duplicating
the user message.

Stream state is persisted after bounded checkpoints and on every terminal path.
A crash may lose only the latest uncheckpointed delta, not prior completed
versions.

## 10. Conversation History

Phase 3 starts persistence at the Phase 2 transaction boundary:

```ts
interface ConversationRecord {
  schemaVersion: 1;
  id: string;
  title: string;
  providerIds: string[];
  createdAt: number;
  updatedAt: number;
  turns: ConversationTurnRef[];
}

interface ConversationTurn {
  id: string;
  conversationId: string;
  prompt: string;
  startedAt: number;
  completedAt?: number;
  responses: Array<{
    providerId: string;
    status: "collected" | "failed" | "cancelled";
    content?: string;
    errorCode?: string;
  }>;
}
```

A confirmed broadcast creates a turn. Collection updates that turn using the
transaction ID, so retry and continued waiting cannot create duplicate turns.
Later broadcasts in the same unchanged workspace append to the current
conversation. Starting a new conversation, changing the provider set, or
opening a history record creates or restores an explicit conversation anchor.

Partial results are retained honestly. Error codes may be stored; raw adapter
diagnostics, DOM fragments, cookies, and credentials are not.

## 11. Storage Contract

### 11.1 Live storage adapter

Phase 3 adds a macOS `PluginStorageAdapter` backed by the existing Rust
`PluginStorage`. Minimal FFI functions expose scoped read, write, remove, and
bounded list operations. Swift supplies the authorized plugin ID; the plugin
cannot select another namespace.

Writes retain existing storage invariants:

- key: at most 1024 bytes;
- one value: at most 8 MiB;
- encrypted namespace: at most 32 MiB.

### 11.2 Bounded list API

```ts
interface StorageListOptions {
  prefix: string;
  cursor?: string;
  limit?: number;
  includeValues?: boolean;
}

interface StorageListPage {
  items: Array<{ key: string; value?: string }>;
  nextCursor?: string;
}

LocalStorage.listItems(options: StorageListOptions): Promise<StorageListPage>;
```

Limits are:

- prefix: 1024 bytes;
- page size: 1–50, default 25;
- combined returned keys and values: at most 128 KiB;
- cursor: opaque, namespace-scoped, and invalidated safely by incompatible
  mutations.

If the next single value would exceed the response budget, the host returns its
key without its value and an `oversized` marker. The caller can fetch that value
directly by key.

`allItems()` remains for compatibility but is not used by MultiChat history.
New code must use `listItems()` so a 32 MiB namespace never becomes one runtime
response.

### 11.3 Key layout and crash consistency

```text
history:index:conversation:<page>
history:index:summary:<page>
history:conversation:<conversation-id>
history:turn:<turn-id>
history:summary:<summary-id>
history:summary-message:<message-id>
history:summary-version:<version-id>
history:retention
```

Large logical records are split into independently bounded values. Index pages
contain metadata and references only.

Create and update write content first and index metadata second. Delete removes
the index reference first and content keys second. Startup repair scans bounded
prefix pages, reconnects valid orphan content when possible, and removes stale
unreferenced content. Interrupted writes therefore produce repairable orphans,
not index entries pointing to missing data.

### 11.4 Retention

Retention runs after a terminal conversation turn, terminal summary version,
deletion, startup repair, and import-free schema migration.

The repository retains at most:

- 1000 combined conversation and summary records;
- 28 MiB estimated encrypted payload before host overhead.

When either limit is exceeded, the oldest inactive records are removed until
both limits pass. The open conversation, open summary, and any streaming job are
never evicted. If one new record alone cannot fit, it fails with
`history-record-too-large`; unrelated history is not erased in an attempt to
make an impossible record fit.

## 12. History Navigation, Search, and Deletion

The plugin window gains `Workspace`, `Summary`, and `History` routes. Navigation
is plugin state, not a new native window.

History has two tabs:

- Conversations;
- Summaries.

Normal browsing uses metadata index pages of 25 records, newest first. Opening a
record fetches referenced content on demand.

Search is case-insensitive Unicode substring matching over:

- title;
- original prompt and follow-up prompts;
- provider display names and collected answer content;
- summary role name;
- completed summary content and reasoning.

Search scans `storage.list` pages incrementally under the 128 KiB response
budget. Input is debounced by 250 ms. A monotonically increasing search token
discards stale results when the query changes or the view closes. Results are
deduplicated by record ID, sorted newest first, and paginated 25 at a time.

An empty query returns to index browsing. Search text and results are never sent
to Atlas AI or diagnostics.

Single delete asks for confirmation. Bulk mode permits selecting records across
the currently loaded result set and confirms the exact count. Deleting a source
conversation does not cascade-delete a summary; the summary retains its frozen
source snapshot and marks the source link unavailable. Deleting an open record
navigates back to History.

## 13. Summary UI

### 13.1 Entry

`生成摘要` appears after at least one pane has a collected answer. Activating it
opens Summary with:

- selected source-answer checkboxes;
- role dropdown;
- context-round control;
- reasoning visibility toggle;
- optional one-off requirement;
- AI status;
- explicit Generate button.

No host request starts when the route opens.

### 13.2 Streaming

Content and reasoning are separate visual regions. Reasoning is collapsed by
default and shown only when the user enables it. The UI exposes:

- Stop while streaming;
- Retry after failure;
- Regenerate after a terminal version;
- previous/next version controls;
- Follow up after a completed version.

The renderer permits at most 64 KiB per UI string, so Markdown is split into
UTF-8-safe pages of at most 48 KiB. Only the current content page and current
reasoning page are rendered. Streaming follows the newest page until the user
selects an older page; older-page selection disables auto-follow until the user
returns to Latest.

Full text remains in plugin state and storage. UI paging never truncates
persisted history or export.

### 13.3 Failure states

| Failure | Behavior |
|---|---|
| AI not configured | Preserve sources; disable Generate; show Atlas AI recovery |
| Engine removed before start | Refresh status and return `ai-not-configured` |
| Start input oversized | Rebuild with fair allocator; never silently drop a provider |
| Host busy | Preserve draft controls; offer Stop current job |
| Poll timeout | Continue polling; do not mark failed |
| Network/provider failure | Save failed or partial version with safe error |
| User cancel | Save partial version as cancelled |
| Plugin window close | Cancel job and checkpoint partial text |
| History quota failure | Keep current in-memory result and show local-save failure |
| Storage corruption | Isolate invalid record, continue bounded repair |
| Export cancel | Report cancellation without creating a history error |

## 14. Chunked Markdown Export

Directly sending a complete report would exceed the 256 KiB runtime boundary.
`files.save` therefore uses an explicit chunked transaction:

```ts
interface SaveStart {
  suggestedName: string;
  contentType: "text/markdown";
  totalBytes: number;
}

interface SaveHandle {
  id: string;
}

const files: {
  beginSave(request: SaveStart): Promise<SaveHandle | undefined>;
  appendSave(id: string, index: number, chunk: string): Promise<void>;
  finishSave(id: string): Promise<{ fileName: string }>;
  cancelSave(id: string): Promise<void>;
};
```

`beginSave` opens `NSSavePanel` with a Markdown filter and `.md` default
extension. Cancellation returns `undefined`. The plugin receives an opaque
handle, not the selected absolute path.

The host writes UTF-8 chunks of at most 64 KiB to a private adjacent temporary
file. Indices must start at zero and increase by one. The declared and observed
total are capped at 16 MiB. `finishSave` verifies byte count, flushes, and
atomically replaces the approved destination. `cancelSave`, session close,
timeout, or sequence error removes the temporary file.

An exported summary report contains:

1. title and timestamps;
2. original question;
3. selected provider names and complete collected answers;
4. role name;
5. the currently selected summary version;
6. optional reasoning, controlled by an export checkbox;
7. follow-up messages and their current completed versions.

It excludes credentials, cookies, profile identifiers, absolute local paths,
raw URLs containing query data, diagnostics, failed-version raw errors, and
unselected historical versions.

Conversation records without a summary can also export their question and
collected provider answers using the same Markdown transaction.

## 15. Privacy and Diagnostics

- Provider webpage data reaches Atlas AI only after the user presses Generate.
- Atlas global AI credentials never cross the plugin capability response.
- CLI paths and command arguments never cross into plugin state.
- Conversation and summary history remain in the encrypted plugin namespace.
- Reasoning is treated as private content and follows the same storage and
  diagnostic restrictions as answer text.
- File export occurs only after an explicit native save-panel selection.
- AI and export diagnostics include plugin version, action, engine kind,
  duration, byte counts, terminal status, and safe error code.
- Diagnostics exclude prompts, answers, summaries, reasoning, API keys,
  provider response bodies, storage values, file contents, and selected paths.

## 16. Testing

### 16.1 Rust AI

- SSE content delta parsing;
- `reasoning_content` and `reasoning` compatibility parsing;
- interleaved content and reasoning order;
- split UTF-8/SSE chunks;
- unknown fields and malformed events;
- `[DONE]`, stream EOF, cancellation, and error termination;
- request-body limits and absence of plugin-supplied endpoint or key fields.

### 16.2 Rust plugin host and FFI

- `ai.generate` and `files.save` manifest parsing;
- target rejection and undeclared/user-denied paths;
- storage read/write/list aliases authorize only through `storage.kv`;
- plugin/session job ownership;
- one-active-job policy;
- cursor replay and acknowledgement;
- batch, total-output, deadline, and terminal-retention limits;
- cancellation and session cleanup;
- storage list paging, opaque cursors, response budget, and mutation handling;
- encrypted namespace and 32 MiB hard-limit regressions.

### 16.3 TypeScript API

- start request validation and UTF-8 byte accounting;
- status/start/next/cancel serialization;
- stream cursor progression, replay, and safe cancellation;
- chunked save order, size, finish, and cleanup;
- storage list pagination;
- backward-compatible LocalStorage get/set/remove behavior.

### 16.4 MultiChat plugin

- exact four-role IDs, text, descriptions, and schema versions;
- manual-only trigger;
- fair context allocation and truncation markers;
- context rounds 0, default 5, and maximum 20;
- oldest-round removal before source truncation;
- separate content and reasoning reducers;
- cancel, retry, regenerate, and version selection;
- duplicate transaction prevention in conversation history;
- summary and conversation repository crash recovery;
- 1000-record and 28 MiB retention;
- full-content search cancellation, sorting, and pagination;
- single and bulk deletion;
- 48 KiB Markdown UI paging;
- deterministic Markdown report generation.

### 16.5 macOS

- global CLI and BYOK status resolution with no secret in responses;
- content/reasoning callback routing;
- asynchronous long poll without main-thread blocking;
- job cleanup on window and command-session close;
- storage adapter plugin scoping;
- `NSSavePanel` cancellation;
- chunk order, temporary-file cleanup, and atomic save completion;
- capability router registration and unsupported-operation failures.

### 16.6 Integration and manual smoke

Automated integration uses fake AI engines and temporary encrypted storage. It
proves a Phase 2 collected answer can:

1. create a conversation turn;
2. enter Summary without starting a request;
3. stream content and reasoning;
4. cancel or complete;
5. regenerate and switch versions;
6. follow up with bounded context;
7. survive plugin-window restart;
8. appear in paginated search;
9. delete cleanly;
10. export through a fake chunked save adapter.

The macOS manual matrix records separate CLI and BYOK results for Generate,
stream, Stop, Regenerate, Follow up, restart persistence, search, delete, and
Markdown export. A missing locally configured engine is recorded as `NOT RUN`,
not as a pass.

## 17. Acceptance Criteria

Phase 3 is complete when:

1. the plugin declares and the broker enforces `ai.generate`, `files.save`, and
   canonical `storage.kv`;
2. no plugin request can provide or receive an AI key, endpoint, executable
   path, arbitrary header, or global chat-session ID;
3. Atlas CLI and BYOK engines can run stateless plugin jobs without adding
   global AI history;
4. content and reasoning stream separately through Rust, UniFFI, Swift, the
   TypeScript API, and plugin state;
5. polling is bounded, replay-safe, cancelable, session-scoped, and fully
   cleaned on every terminal path;
6. all four upstream roles and their output contracts are present;
7. Summary opens without uploading data and generation starts only from an
   explicit user action;
8. fair context construction fits the runtime boundary and visibly identifies
   truncation;
9. follow-ups honor 0–20 context rounds with default 5;
10. cancellation, failure, retry, regeneration, and version selection preserve
    honest terminal state and all prior versions;
11. confirmed broadcasts persist deduplicated conversation turns;
12. conversation and summary history survive restart in encrypted,
    plugin-isolated storage;
13. history pages and full-content search never require an unbounded storage
    response;
14. pagination, single deletion, bulk deletion, repair, 1000-record retention,
    and the 28 MiB soft limit pass deterministic tests;
15. visible Markdown stays within the 64 KiB string limit while full content is
    retained;
16. user-confirmed Markdown export writes ordered chunks atomically and removes
    temporary files on cancellation or error;
17. Rust, TypeScript, plugin, Swift, package build, verifier, and regression
    gates pass;
18. the macOS manual matrix reports honest CLI and BYOK results with no secrets
    or content in diagnostics;
19. the `.atlasplugin` builds and verifies with no undeclared capability.

Only after these gates pass does the program move to Phase 4.
