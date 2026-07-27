# MultiChat Desk

MultiChat Desk is an Atlas-native macOS plugin migration of
[max-doo/MultiChat-desk](https://github.com/max-doo/MultiChat-desk).

The Core MultiChat workspace opens one to four persistent provider panes.
First run selects ChatGPT, Gemini, and Grok. The top bar switches among Multi AI,
Task Assignment, and Debate, opens settings/history, and changes the one-to-four
pane layout. Each rounded provider card has its own provider picker and reload
button; browser addresses and external-browser actions are intentionally absent.
A provider can appear in only one visible slot.

The workspace shell, pane cards, compact layout controls, and unified bottom
composer follow upstream commit
[`6229f0e`](https://github.com/max-doo/MultiChat-desk/tree/6229f0e409dc7ef9b862ec2418fed4f56c11ee31)
while retaining Atlas-native security boundaries and macOS controls.

## Login and profiles

Sign in inside each provider pane. Every provider uses a separate, stable
`multichat-<provider>` WebView profile, so credentials are not shared between
services and a valid login can survive closing and reopening Atlas.

## Safe broadcast workflow

1. Enter a prompt and choose **Prepare**.
2. Atlas captures the old response, fills every selected provider, and verifies
   the input without clicking Send.
3. If every pane is ready, choose **Confirm Send**. Choose **Cancel** instead to
   clear prepared inputs without sending.
4. Atlas sends once per prepared pane and collects only a non-empty, changed,
   stable answer.

A failed send exposes **Retry Send** for that pane only; successful panes are
not resent. A collection timeout exposes **Continue Waiting**, which restarts
only the collection budget and never sends again.

## Advanced workflows

The bottom AI Image and Deep Research actions keep the same prepare/confirm
safety boundary:

- **Deep Research** activates only on the eight providers covered by the pinned
  upstream contract.
- **Image Generation** activates only on the nine covered providers. Collected
  images from ChatGPT, Gemini, and Doubao can be saved only through Atlas's
  native save panel.
- **Attach File** opens Atlas's native picker and uploads an opaque, temporary
  handle to each selected pane. The plugin never receives a local path or file
  bytes. Partial failures are shown per pane and retried independently.

Unsupported provider/mode combinations are rejected before any prompt is
filled or sent.

### Task assignment

Choose **Task Assignment** in the top mode bar, enter the overall goal, and ask Atlas AI to split it
into exactly one editable task per pane. Review every task, choose Prepare to
fill distinct prompts without sending, then use the normal second confirmation.
Partial results and failures are recorded without invented answers.

### Debate

Choose **Debate** in the top mode bar, select two different providers, a topic, and 1–10 rounds.
The providers alternate affirmative and negative speeches. Pause, resume,
retry a failed turn, stop, reset, and interrupted-session recovery preserve the
last real state without timeout placeholders or duplicate sends. After at least
one complete speech pair, **Generate Verdict** opens Atlas AI with the
`debate-verdict` role and the two real transcripts as sources.

## MultiChat Quick

The `quick` command mounts one persistent provider WebView. `Command-Shift-Space`
opens the 620 × 720 floating window, focuses or hides it, and reuses the same
session. The selected provider is remembered. When switching providers,
MultiChat carries the current unsent input; if insertion fails, the draft stays
in isolated plugin storage and **Retry** remains available.

Diagnostics contain provider/version identifiers, operation, step count,
duration, and a stable error code. They never contain prompts, answers, page
HTML, credentials, cookies, or website storage.

## Atlas AI summaries

Summary is available after at least one provider answer has been collected.
Opening Summary keeps every answer local and does not start an AI request.
Review the selected sources, role, context rounds, reasoning toggle, and
optional requirement, then choose **Generate** explicitly.

Summary uses the AI engine already configured globally in Atlas. The plugin
cannot read or supply an API key, endpoint, executable path, model command, or
global chat-session ID. If Atlas AI is not configured, collected answers remain
available and Generate stays disabled with a setup message.

The four pinned upstream roles are:

| Role | Purpose |
|---|---|
| 综合最佳 | Reconcile, cross-check, and synthesize the strongest answer |
| 裁判找茬 | Identify factual, logical, freshness, and quality defects |
| 辩论裁决 | Trace a debate and issue a scored verdict |
| 成稿汇总 | Turn task fragments into one coherent deliverable |

While a summary streams, content and reasoning remain separate and **Stop**
preserves the partial result as cancelled. Completed versions support
**Regenerate**, **Follow up**, and previous/next version selection. Failed or
cancelled versions remain labelled honestly and expose **Retry** without
discarding earlier versions.

Context rounds control how many earlier user/assistant pairs may accompany a
follow-up: `0` sends no earlier rounds, `20` is the maximum, and `5` is the
default. The current user message is always preserved. When input exceeds the
Atlas request boundary, source answers receive a fair UTF-8 byte allocation and
the affected provider names are shown in the truncation warning.

## Local history and export

Conversation turns and summary versions are saved in MultiChat Desk's encrypted,
plugin-isolated storage. History provides separate Conversations and Summaries
tabs, newest-first pages of 25 records, full-content Unicode search after a
250 ms debounce, single deletion, and exact-count bulk deletion. Deleting a
source conversation does not delete its summary because the summary retains a
frozen source snapshot.

Conversation and summary details can be exported only after the native macOS
save panel approves a Markdown destination. Summary reasoning is excluded unless
the export checkbox is enabled. Export omits credentials, cookies, profile IDs,
local paths, diagnostics, failed raw errors, query data, and unselected summary
versions.

Relevant bounds are:

- AI start request: 192 KiB; one returned stream batch: 64 KiB;
- combined content plus reasoning: 2 MiB per job;
- visible Markdown: UTF-8-safe 48 KiB pages, while full text stays in history;
- history: 1,000 combined records and a 28 MiB soft limit;
- storage list response: at most 128 KiB;
- Markdown export: ordered 64 KiB chunks and 16 MiB total.
- file selection: one user-approved opaque handle with Atlas-enforced type and
  size checks; no path disclosure;
- quick unsent draft: 256 KiB;
- debate: two distinct providers, 1–10 rounds, 512 KiB combined transcript;
- task assignment: one non-empty task for every active pane.

Closing a command cancels its in-flight WebView, upload, task, debate, summary,
and quick-carry work. Debate checkpoints, quick pending drafts, preferences,
history, and summaries remain plugin-local and are repaired or rejected on
load if their schema or bounds are invalid.

## Verification status

Automated tests validate the catalog, transaction model, renderer, package,
summary controller, local history, search, retention, export transaction,
advanced modes, uploads, tasks, debates, Quick, global hotkey, and sanitized DOM
states for every provider. These fixtures and fake AI/save adapters are
synthetic and do not prove that a live provider page, account, CLI engine, or
BYOK engine works. Live results are tracked separately and remain `NOT RUN`
until tested; see `SMOKE_MATRIX.md` and `PHASE4_ACCEPTANCE.md`.

## Development

```bash
cargo run -p atlas-plugin -- inspect plugins/multichat-desk --format json
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output plugins/multichat-desk/multichat-desk.atlasplugin
cargo run -p atlas-plugin -- test \
  plugins/multichat-desk/multichat-desk.atlasplugin
```

To exercise the signed-package gate, use `atlas-plugin keygen`, then pass
`--signing-key` and `--key-id` to `build`; verify it with
`test --trusted-public-key ... --key-id ...`. The complete command sequence and
measured evidence are in `PHASE4_ACCEPTANCE.md`.

## License

The migrated work retains the upstream Apache License 2.0. See `LICENSE`,
`THIRD_PARTY_NOTICES.md`, and `MIGRATION.md`.
