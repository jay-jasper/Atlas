# MultiChat Desk Phase 4: Advanced Workflows

> **Superseded 2026-07-29.** MultiChat Desk was removed from Atlas together with
> the plugin WebView capability. This document is kept only as a design record;
> nothing here describes shipping behaviour.

**Date:** 2026-07-26
**Status:** Approved
**Target:** Atlas Direct on macOS
**Plugin:** `plugins/multichat-desk/`
**Upstream:** `max-doo/MultiChat-desk` at
`6229f0e409dc7ef9b862ec2418fed4f56c11ee31`

## 1. Summary

Phase 4 completes the approved MultiChat Desk migration with:

- AI-assisted task assignment across the current one-to-four panes;
- a recoverable, two-pane, alternating debate workflow;
- one user-selected file uploaded to the selected provider panes;
- declarative Deep Research and image-generation modes;
- host-controlled generated-image download;
- a compact `quick` plugin command toggled by
  `Command-Shift-Space`.

The implementation remains Atlas-native. It does not import Electron, CDP,
Node.js, upstream API-key storage, arbitrary page JavaScript, or local paths
into the plugin runtime.

## 2. Goals

1. Preserve the macOS-relevant behavior of the seven approved Phase 4
   features.
2. Reuse the Phase 2 broadcast transaction, provider profiles, collection
   logic, and Phase 3 Atlas AI/history infrastructure.
3. Keep provider DOM knowledge in validated plugin data.
4. Make file transfer host-owned and user initiated.
5. Make every long-running workflow cancellable, restart-safe, and honest
   about partial failure.
6. Keep `Command-Shift-Space` limited to the installed MultiChat quick
   command.

## 3. Non-goals

- Upstream Windows selection hooks and clipboard action shortcuts.
- Electron global shortcuts, preload APIs, debugger attachment, or synthetic
  operating-system file paths.
- User-configurable quick-window shortcuts in Phase 4.
- Background or scheduled debate execution after Atlas exits.
- Automatic judging without a user action.
- Making an unsupported provider pretend to support a research or image mode.
- Expanding `files.save` into a general binary filesystem API.

## 4. Alternatives considered

### 4.1 File upload

1. **Chosen: opaque handle plus host-owned WebView transfer.** Atlas shows one
   open panel, stores a plugin-scoped security bookmark, and injects the
   selected bytes directly into each authorized WebView.
2. Expose Base64 bytes to the plugin. Rejected because it unnecessarily gives
   third-party code access to file contents and multiplies memory copies.
3. Click each site's native file chooser. Rejected because one broadcast would
   show up to four dialogs and cannot preserve the upstream select-once flow.

### 4.2 Generated-image download

1. **Chosen: host-owned DOM selection, in-page fetch, validation, and save
   panel.** This supports HTTPS, `blob:`, and `data:` images without returning
   image bytes to the plugin.
2. Generalize `files.save` to arbitrary binary content. Rejected because the
   plugin would receive and retransmit image data.
3. Trust each website's download button. Rejected because WebKit download
   behavior varies and would bypass the explicit Atlas destination flow.

### 4.3 Quick window

1. **Chosen: a second plugin command with native command-specific window
   presentation.** It shares the same provider profiles and plugin storage.
2. Add a MultiChat-specific native screen. Rejected because it duplicates
   plugin UI and couples Atlas to one plugin.
3. Keep the full workspace window and merely resize it. Rejected because it
   retains four-pane state and does not provide a focused single-provider
   experience.

## 5. Architecture

```text
Command-Shift-Space
        │
        ▼
CommandPaletteState ──► PluginPlatformService.toggleCommand("quick")
                              │
                              ▼
                      compact plugin session window
                              │
          ┌───────────────────┴────────────────────┐
          ▼                                        ▼
  quick.tsx / workspace.tsx                 @atlas/api
          │                           files.pick + webview.run
          ▼                                        │
  workflow controllers                             ▼
 task / debate / modes                 capability broker + macOS adapters
          │                                        │
          └──────── declarative plans ─────────────┘
                                                   │
                                                   ▼
                                    plugin/session/node-owned WKWebView
```

The host remains generic. No host type, capability, or window class contains
provider-specific selectors or MultiChat prompt text.

## 6. Reusable host and API changes

### 6.1 `files.user-selected`

`@atlas/api` adds:

```ts
const selection = await files.pick({
  allowedContentTypes: ["image/*", "application/pdf", "text/plain"],
  maxBytes: 16 * 1024 * 1024,
});
```

The result contains only:

```ts
interface UserSelectedFile {
  handle: string;
  name: string;
  contentType: string;
  size: number;
}
```

Rules:

- the open panel is always presented by Atlas following a direct user action;
- one regular file may be selected;
- the host derives name, type, and size; plugin values are not trusted;
- names contain no path separators and are at most 255 UTF-8 bytes;
- the hard host limit is 16 MiB;
- accepted content is limited to images, PDF, and a bounded document/text
  allowlist used by the migrated upstream workflow;
- a handle is a UUID bookmark scoped to the requesting plugin;
- cancellation returns `undefined`, not an error;
- no local path or file bytes cross the plugin boundary.

The broker accepts a targetless `pick` operation. Existing `read` operations
continue to require an opaque bookmark resource. A picked handle cannot be
resolved by another plugin.

### 6.2 Extended declarative WebView steps

The existing `ui.webview.automation` capability gains fixed, typed step fields:

```ts
type WebViewAutomationStep =
  | ExistingStep
  | {
      kind: "click";
      selectors: string[];
      texts?: string[];
      excludeTexts?: string[];
      exactText?: boolean;
      optional?: boolean;
      delayMs?: number;
    }
  | {
      kind: "hover";
      selectors: string[];
      texts?: string[];
      excludeTexts?: string[];
      exactText?: boolean;
      optional?: boolean;
      delayMs?: number;
    }
  | {
      kind: "uploadFile";
      selectors: string[];
      fileHandle: string;
    }
  | {
      kind: "downloadImage";
      selectors: string[];
      suggestedName: string;
    };
```

Text matching is literal and case-insensitive by default. Regex source is not
accepted. Selectors, strings, counts, delays, names, handles, and total request
size are bounded in TypeScript, Rust, and Swift.

An optional step advances only when no candidate matches. Any candidate that
matches a selector must also pass the text inclusion/exclusion filters. Delays
are capped at two seconds. A hover dispatches only pointer/mouse events on the
selected element.

### 6.3 Upload execution

`uploadFile`:

1. resolves the live WebView using plugin + command session + node ID;
2. revalidates HTTPS host and navigation generation;
3. resolves the bookmark using the same plugin ID;
4. reads at most 16 MiB under security scope;
5. passes the data to a fixed Atlas script as encoded arguments;
6. constructs a browser `File` and first assigns it to a matching
   `input[type=file]`, otherwise dispatches fixed drag events at the selected
   drop target;
7. checks cancellation, generation, and host again;
8. returns metadata and never returns bytes.

The plugin supplies selector candidates but cannot supply a path, MIME override,
or script.

### 6.4 Image download execution

`downloadImage`:

1. resolves the last visible selected image or an image beneath the selected
   container;
2. obtains only that element's `currentSrc`/`src`;
3. fetches it in the page world so provider cookies and `blob:` URLs remain
   usable without being exposed;
4. rejects non-image MIME types, invalid Base64, SVG, malformed image magic,
   and content over 16 MiB;
5. presents an `NSSavePanel` with a sanitized `.png`, `.jpg`, `.gif`, or
   `.webp` name;
6. writes atomically under the selected security scope;
7. returns only the final file name.

Cancellation is not a failure. No URL, cookies, bytes, or destination path are
returned to the plugin.

### 6.5 Capability enforcement

Phase 4 does not add a raw browser or filesystem grant. The plugin adds
`files.user-selected`; upload and download remain operations under its existing
`ui.webview.automation` grant and declared `ui.webview:<host>` grants.

Every file WebView step must satisfy all existing automation ownership, HTTPS,
host, generation, deadline, and teardown checks. The file bookmark must also
resolve under the same plugin identity.

## 7. Provider contract extensions

`ProviderDefinition` adds validated, optional data:

```ts
interface FeatureStep {
  selectors: string[];
  texts?: string[];
  excludeTexts?: string[];
  exactText?: boolean;
  optional?: boolean;
  delayMs?: number;
  hover?: boolean;
}

interface ProviderDefinition {
  // existing fields
  uploadSelectors?: string[];
  deepResearch?: { enable: FeatureStep[]; cancel: FeatureStep[] };
  imageGeneration?: { enable: FeatureStep[]; cancel: FeatureStep[] };
  imageDownload?: { steps: FeatureStep[]; imageSelectors: string[] };
}
```

Coverage migrated from the pinned upstream selector set:

| Feature | Providers |
|---|---|
| Deep Research / research mode | ChatGPT, Perplexity, ChatGLM, Gemini, Grok, Qwen, Doubao, DeepSeek |
| Image generation | ChatGPT, ChatGLM, Yiyan, Gemini, Grok, Qwen, Kimi, Doubao, Yuanbao |
| Generated-image download | ChatGPT, Gemini, Doubao |
| User-selected upload | All thirteen through input/drop fallback |

Unsupported feature controls are disabled for that pane and identify the
provider as unsupported. A multi-pane prepare fails before filling if any
selected pane lacks the requested mode, so the user cannot accidentally send
a normal prompt to a subset.

Provider feature plans are versioned data. Contract tests validate every
declared step against static input-ready and generated-image fixtures.

## 8. Broadcast mode extensions

The composer gains:

- mode: Standard, Deep Research, or Image Generation;
- Attach File;
- Task Assignment;
- Debate.

For Deep Research or Image Generation, prepare becomes:

1. validate support for every selected target;
2. enable the mode on every target;
3. fill and verify every prompt;
4. wait for explicit send confirmation.

If mode activation or filling fails, Atlas clears filled inputs and runs the
declared cancel plan on every mode-activated pane. Cancelling a prepared
transaction does the same. Partial sends retain the Phase 2 retry semantics.

After a collected image-generation turn, a pane with image-download support
shows Download Image. Each click invokes one bounded, host-owned save flow.

File upload is independent of the send transaction. The same selected handle
is uploaded concurrently to the current panes, with per-pane success/failure
shown. Successful panes are not repeated automatically. A failed pane can be
retried while the command session remains alive.

## 9. Task assignment

### 9.1 State

```text
editing → splitting → reviewing → preparing → prepared
                                      │            │
                                      └─ failed    └→ sending → collecting
                                                             └→ partial/completed
```

The task view uses the current one-to-four provider slots. It contains an
overall goal and exactly one editable subtask per visible slot.

### 9.2 Atlas AI split

Task splitting uses `ai.generate`, never plugin-owned credentials:

1. check Atlas AI status;
2. start one bounded stateless job with the approved parallel-task system
   prompt and the overall goal;
3. poll with a cursor and collect content events;
4. parse a JSON array, tolerating a Markdown fence but no non-array shape;
5. require exactly the visible slot count;
6. require non-empty, individually bounded text;
7. cancel the job when the user cancels, leaves the route, or closes the
   command.

Invalid output remains in `editing` with an actionable error and does not
populate partial subtasks.

### 9.3 Prepare and send

Each pane receives:

```text
【任务 N】
<edited independent subtask>
```

The existing fill barrier is reused with a different prompt per target. All
subtasks are inserted without sending, then the user confirms once. Fill
failure clears every inserted subtask. Send and collection failures remain
per-pane and retryable.

Completed/partial task assignments are recorded in local conversation history
with product mode `task-assignment`, the overall goal, provider, subtask, answer,
and failure code. No model response is invented.

## 10. Debate

### 10.1 Configuration and state

Debate uses exactly two distinct provider slots:

- slot 0: affirmative;
- slot 1: negative;
- rounds: integer 1 through 10, default 3.

```text
idle → running ⇄ paused → finished
          │                    │
          └──── stop/error ────┘
finished → reset → idle
```

Each turn also records `preparing`, `sending`, `waiting`, or `collected`. This
prevents resume from resending a prompt that was already submitted.

### 10.2 Turn execution

Rounds alternate affirmative then negative. Prompt stages are:

- round 1: opening;
- final round when there is more than one round: closing;
- intervening rounds: argument.

Prompts include the topic, side, current/total round, latest opposing speech,
and the pinned 300-character guidance from upstream. A turn:

1. captures the current response baseline;
2. fills and sends one role prompt;
3. waits for a changed stable response using existing bounded collection;
4. appends the real speech;
5. persists a checkpoint;
6. advances to the other side.

Timeout or selector failure pauses the debate with an error and a retry/stop
choice. It never appends placeholder speech and never silently advances.

### 10.3 Pause, resume, restart, and verdict

Pause aborts the current host request. Resume:

- continues collection without resending if the turn was already sent;
- otherwise restarts the unsent current turn.

The plugin stores a bounded checkpoint after every speech and phase change.
When a command reopens after an interrupted run, `running` is repaired to
`paused` and offered for resume. Finished transcripts remain in local history.

Generate Verdict is a user action after at least one complete pair of speeches.
It opens the existing summary route with the `debate-verdict` role selected and
the two sides' transcript as sources. Atlas AI owns execution and credentials.

## 11. Quick command and macOS window

The manifest adds:

```json
{
  "name": "quick",
  "title": "Open MultiChat Quick",
  "mode": "view"
}
```

`src/quick.tsx` renders:

- one provider dropdown;
- one provider WebView using the same persistent profile name as workspace;
- a compact status/error row.

The last provider is persisted in plugin storage and repaired against the
current catalog. Switching providers:

1. extracts the current unsent input with the typed automation API;
2. mounts the newly selected provider WebView;
3. retries bounded input insertion after registration;
4. clears the old input only after the new insertion succeeds.

Only one WebView is mounted, so no hibernation subsystem is needed.

`PluginPlatformService` gives the `quick` command a 620 × 720 initial window,
480 × 520 minimum size, and floating level. Other plugin commands retain the
existing 1100 × 760 presentation.

`CommandPaletteState` registers key code 49 with Command + Shift when a plugin
platform service exists. The handler calls a generic
`toggleCommand(pluginID:commandID:)` method:

- focused and visible: hide without ending the session;
- hidden: show and focus the existing session;
- absent: start a new command session;
- unavailable plugin: preserve the host error and do not create a blank
  window.

Tests inject the service and simulate the key event. XCTest never registers a
real Carbon hotkey or starts the live plugin runtime.

## 12. Persistence and limits

- Task AI output: at most four subtasks, 32 KiB each.
- Debate: at most ten rounds/twenty speeches, 128 KiB per speech, and a bounded
  serialized checkpoint.
- File: one selection, 16 MiB hard limit.
- Image download: 16 MiB hard limit, raster image types only.
- Automation: 32 steps, 16 selectors per step, two-second per-step delay,
  existing 30-second plan deadline. Debate collection uses repeated bounded
  plans under its controller rather than one unbounded host request.
- Quick carry-over text: 256 KiB, existing replacement limit.

Preference and checkpoint schema versions use repair-on-read. Corrupt or
oversized data is ignored safely.

## 13. Error behavior

| Failure | Behavior |
|---|---|
| Atlas AI unavailable for split | Keep goal editable; show recovery from `ai.status` |
| Split output count/JSON invalid | Keep prior subtasks unchanged; allow retry |
| Unsupported research/image mode | Block prepare before any pane is changed |
| Feature activation fails | Cancel activated modes and clear filled inputs |
| File picker cancelled | No state change and no error |
| File invalid/oversized | Reject before bookmark issuance or upload |
| One upload fails | Preserve per-pane successes; retry only the failed pane |
| Download cancelled | Return to collected state with no error |
| Download MIME/magic invalid | Reject without presenting/writing a file |
| Debate turn times out | Pause on the same turn; do not append a speech |
| Debate command closes | Persist paused checkpoint and cancel WebView plans |
| Quick provider insertion fails | Keep carried draft locally and show Retry |
| Hotkey command unavailable | Keep service error; no duplicate/blank window |

Diagnostics may include plugin version, provider, selector version, operation,
step, duration, byte count, and error code. They exclude prompt/answer/file
contents, file names in logs, paths, handles, URLs, cookies, and page storage.

## 14. Testing

### Rust

- new automation step serialization and validation;
- text/filter/delay/handle/name bounds;
- targetless user file pick versus handle-bound read;
- automation host authorization remains mandatory;
- manifest/broker regressions.

### TypeScript API

- file picker serialization, cancellation, and validation;
- feature step, upload, and download validation/serialization;
- abort behavior and bounded arguments.

### Swift

- picker cancellation, type/size enforcement, opaque handle isolation;
- upload to file input and drag target fixtures without exposing paths;
- wrong-plugin handle, host mismatch, navigation, cancellation, and teardown;
- literal text filtering, exclusion, optional steps, hover, and delay limits;
- image fetch, MIME/magic/size validation, save cancellation, and atomic write;
- quick window sizing, toggle reuse, and hotkey dispatch.

### Plugin

- provider feature schema and exact 8/9/3 coverage;
- feature plan generation and cancellation;
- broadcast mode activation barrier;
- task JSON parser, exact slot count, edits, prepare barrier, and history shape;
- debate prompts, 1/2/3-round stage mapping, state transitions, no duplicate
  send on resume, checkpoint repair, failure honesty, and verdict source;
- upload partial/retry state;
- quick provider persistence and unsent-text carry-over;
- rendered workflow controls and accessibility labels.

### Gates

- all existing Rust, TypeScript, Swift, plugin, packaging, and verifier tests;
- Debug macOS build;
- two consecutive AI Web Hub package builds are byte-identical, verify
  successfully, and preserve the Phase 3 executable-bundle SHA-256
  `f5497068966c18d3393b2bf9b3852326b9ab746a7703644ab643198c373d2f61`;
- MultiChat signed package inspection/build/test;
- manual smoke matrix updated for the seven Phase 4 features.

## 15. Acceptance criteria

Phase 4 and the complete migration are done when:

1. task split uses Atlas AI and returns exactly one editable task per pane;
2. task prepare fills distinct prompts without sending and preserves the
   second confirmation;
3. task partial failures and history are honest;
4. debate alternates two providers for 1–10 rounds;
5. debate pause/resume/stop/reset and interrupted-session recovery pass;
6. debate never appends a timeout placeholder or duplicates a sent turn;
7. a user-selected file can be uploaded to all thirteen provider adapters
   without exposing its path or bytes to the plugin;
8. upload partial failures are individually visible and retryable;
9. research mode has contract coverage for the eight pinned upstream
   providers;
10. image generation has contract coverage for the nine pinned upstream
    providers;
11. image download works through an explicit Atlas save panel for ChatGPT,
    Gemini, and Doubao fixtures;
12. unsupported provider modes are blocked before fill/send;
13. the quick command uses one persistent provider WebView and remembers the
    last provider;
14. provider switching carries unsent text or preserves it for retry;
15. `Command-Shift-Space` creates, focuses, hides, and reuses the quick
    session without duplicates;
16. no new raw JavaScript, path, cookie, storage, Electron, CDP, or plugin API
    credential boundary is introduced;
17. Phase 4 unit, integration, contract, packaging, and macOS build gates pass;
18. all Phase 1–3 gates still pass;
19. attribution, migration notes, README, smoke matrix, and acceptance evidence
    describe the completed migration;
20. the final working tree contains only intentional changes on
    `codex/multichat-desk`.
