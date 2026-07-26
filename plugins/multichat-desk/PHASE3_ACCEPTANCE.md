# MultiChat Desk Phase 3 Acceptance

Date: 2026-07-26

Automated gates were run from the repository root on macOS. Live CLI and BYOK
engine checks require local Atlas AI configuration and remain `NOT RUN` in
`SMOKE_MATRIX.md`; fake-engine coverage is not presented as a live-engine pass.

| # | Requirement | Direct evidence | Result |
|---:|---|---|---|
| 1 | Declare and enforce `ai.generate`, `files.save`, and canonical `storage.kv`. | `plugin.json`; `cargo test -p atlas-plugin-host --test capability_broker`, especially `authorizes_phase3_capabilities_without_targets` and `phase3_targetless_capabilities_reject_resources`; package verifier. | PASS |
| 2 | Plugin requests cannot provide or receive AI keys, endpoints, executable paths, arbitrary headers, or global chat-session IDs. | `PluginAIAdapterTests.testStatusReturnsOnlySafeEngineFields`; `atlas-ffi` tests `stateless_cli_prompt_is_deterministic` and `stateless_messages_do_not_require_a_saved_session`; TypeScript `Atlas AI capability` serialization tests; manifest/API source inspection. | PASS |
| 3 | CLI and BYOK engines support stateless plugin jobs without global AI history. | `atlas-ffi` stateless-message tests; `AIChatBridgeTests`; `PluginAIAdapterTests.testStartPollReasoningCompletionAndReplay`; job requests expose messages and options but no saved-session ID. Live CLI/BYOK execution is separately `NOT RUN` in the smoke matrix. | PASS |
| 4 | Content and reasoning stream separately through Rust, UniFFI, Swift, TypeScript, and plugin state. | `atlas-ai` test `sse::tests::parses_reasoning_and_content_from_one_event`; `PluginAIAdapterTests.testStartPollReasoningCompletionAndReplay`; API test `serializes a bounded stateless job lifecycle`; plugin test `streams content and reasoning into separate fields`. | PASS |
| 5 | Polling is bounded, replay-safe, cancelable, session-scoped, and cleaned on every terminal path. | `PluginAIJobStoreTests` replay, UTF-8 limit, deadline, terminal, and owner cleanup tests; `PluginAIAdapterTests` busy, cancel, foreign-owner, long-poll, and session-close tests; summary-controller replay/dispose/checkpoint tests. | PASS |
| 6 | All four pinned upstream roles and output contracts are present. | `roles.test.ts` tests `exposes the four immutable roles in approved order`, `preserves the pinned upstream prompt bodies byte for byte`, and malformed/remapped rejection; provenance is pinned in `MIGRATION.md`. | PASS |
| 7 | Summary opens without uploading data and generation requires explicit action. | Workspace test `opens summary without starting Atlas AI`; summary UI tests `renders controls but does not generate on mount` and `dispatches explicit generate stop regenerate followup and version actions`. | PASS |
| 8 | Fair bounded context fits the runtime boundary and visibly identifies truncation. | `context.test.ts` fair-share, redistribution, oldest-round removal, and UTF-8-boundary tests; summary UI test `supports source selection and warns about truncated providers`; API rejects starts above 192 KiB. | PASS |
| 9 | Follow-ups honor 0–20 context rounds with default 5. | `summary-controller.test.ts` test `supports context-round bounds and explicit version selection`; first-run/default preference inspection; README documents the range and default. | PASS |
| 10 | Cancellation, failure, retry, regeneration, and version selection preserve honest state and prior versions. | Summary-controller tests for regeneration, cancel, failed terminal state/retry, replay, and explicit version selection; summary UI cancelled-partial/retry and action-dispatch tests. | PASS |
| 11 | Confirmed broadcasts persist deduplicated conversation turns. | History test `records one turn per transaction token and updates partial results`; workspace test `persists every partial and completed emission with one transaction identity`; transaction reducer ignores stale operation tokens. | PASS |
| 12 | Conversation and summary history survive restart in encrypted, plugin-isolated storage. | `PluginStorageAdapterTests` routing/isolation/limit tests; `cargo test -p atlas-plugin-host --test capability_broker` ownership enforcement; history repository and navigation restore tests; storage is brokered through Atlas encrypted plugin storage. | PASS |
| 13 | History pages and full-content search never require an unbounded storage response. | Search test `matches full content, deduplicates, orders newest first, and pages 25`; HistoryView paging/search tests; API storage paging and page-limit tests. | PASS |
| 14 | Pagination, deletion, repair, 1000-record retention, and 28 MiB soft limit pass deterministic tests. | History UI paging and exact single/bulk deletion tests; history repository orphan repair/quarantine tests; retention tests for count/byte eviction and impossible incoming records. | PASS |
| 15 | Visible Markdown stays within 64 KiB while full content is retained. | Summary UI test `keeps every rendered markdown string at or below 48 KiB`; history details use bounded 48 KiB pages; export tests read retained full records. | PASS |
| 16 | Confirmed Markdown export writes ordered chunks atomically and cleans temporary files on cancel/error. | Export tests for ordered private-metadata-free chunks, reasoning opt-in, panel cancellation, and append failure; `PluginFileSaveAdapterTests` atomic finish, ordered indexes, limits, explicit cancel, timeout, and session cleanup. | PASS |
| 17 | Rust, TypeScript, plugin, Swift, package, verifier, and regression gates pass. | Formatting/static commands, eight Rust package commands, renderer/API/plugin test suites, the nine-suite standard `xcodebuild test` command, Debug build, and both package verifier commands exited zero. | PASS |
| 18 | macOS manual matrix reports honest CLI/BYOK results without secrets or content in diagnostics. | `SMOKE_MATRIX.md` has separate CLI and BYOK rows for every required flow and marks unexecuted live checks `NOT RUN`; `diagnostics.test.ts` verifies a strict metadata-only record. | PASS — live rows NOT RUN |
| 19 | The `.atlasplugin` builds and verifies with no undeclared capability. | `cargo run -p atlas-plugin -- build plugins/multichat-desk ...` and `cargo run -p atlas-plugin -- test ...` verified `com.atlas.multichat-desk`; SHA-256 `799309feb0c30e9b8c46ec08b30f7426c63d82320cae7efdb01571d4735ba2ac`. | PASS |

## Gate Commands

- `cargo fmt --all -- --check`
- renderer build and tests
- API typecheck, build, and tests
- MultiChat typecheck and 79 plugin tests
- Rust tests for `atlas-ai`, `atlas-ui-schema`, `atlas-plugin-protocol`,
  `atlas-plugin-host`, `atlas-plugin-builder`, `atlas-plugin-runner`,
  `atlas-ffi`, and `atlas-plugin`
- focused macOS tests for all nine Phase 3 suites
- macOS Debug build
- build and verification of `ai-web-hub.atlasplugin` and
  `multichat-desk.atlasplugin`

The macOS commands emitted an unrelated warning that the installed
CoreSimulator framework is older than Xcode's simulator support. The selected
destination was native macOS, and all selected tests and the Debug build passed.
