# MultiChat Desk Phase 4 Acceptance

This table tracks the complete Phase 4 acceptance criteria from the approved
design. Automated evidence is not treated as live-provider, Atlas CLI, or BYOK
evidence. Those manual checks remain `NOT RUN` unless explicitly recorded.

| # | Acceptance criterion | Automated evidence | Manual evidence | Status |
|---|---|---|---|---|
| 1 | task split uses Atlas AI and returns exactly one editable task per pane; | `task-assignment.test.ts`, `advanced-workflows-ui.test.tsx` | Atlas AI live split: `NOT RUN` | PASS (automated) |
| 2 | task prepare fills distinct prompts without sending and preserves the second confirmation; | `task-assignment.test.ts`, `transaction.test.ts`, `advanced-workflows-ui.test.tsx` | Live providers: `NOT RUN` | PASS (automated) |
| 3 | task partial failures and history are honest; | `task-assignment.test.ts`, `history.test.ts` | Live failure recovery: `NOT RUN` | PASS (automated) |
| 4 | debate alternates two providers for 1–10 rounds; | `debate-prompts.test.ts`, `debate.test.ts`, `advanced-workflows-ui.test.tsx` | Live debate: `NOT RUN` | PASS (automated) |
| 5 | debate pause/resume/stop/reset and interrupted-session recovery pass; | `debate.test.ts`, `advanced-workflows-ui.test.tsx` | Interrupted live session: `NOT RUN` | PASS (automated) |
| 6 | debate never appends a timeout placeholder or duplicates a sent turn; | `debate.test.ts` | Live timeout: `NOT RUN` | PASS (automated) |
| 7 | a user-selected file can be uploaded to all thirteen provider adapters without exposing its path or bytes to the plugin; | Rust protocol/broker tests, Swift file/WebView tests, `providers.test.ts`, `uploads.test.ts` | Thirteen authenticated providers: `NOT RUN` | PASS (automated) |
| 8 | upload partial failures are individually visible and retryable; | `uploads.test.ts`, `advanced-workflows-ui.test.tsx` | Live partial upload: `NOT RUN` | PASS (automated) |
| 9 | research mode has contract coverage for the eight pinned upstream providers; | `providers.test.ts`, `modes.test.ts` | Live research mode: `NOT RUN` | PASS (automated) |
| 10 | image generation has contract coverage for the nine pinned upstream providers; | `providers.test.ts`, `modes.test.ts` | Live generation: `NOT RUN` | PASS (automated) |
| 11 | image download works through an explicit Atlas save panel for ChatGPT, Gemini, and Doubao fixtures; | Rust/Swift save broker tests, `providers.test.ts`, `advanced-workflows-ui.test.tsx` | Live image save: `NOT RUN` | PASS (automated) |
| 12 | unsupported provider modes are blocked before fill/send; | `modes.test.ts`, `transaction.test.ts` | Live unsupported mode: `NOT RUN` | PASS (automated) |
| 13 | the quick command uses one persistent provider WebView and remembers the last provider; | `quick.test.tsx`, `preferences.test.ts` | Reopen installed plugin: `NOT RUN` | PASS (automated) |
| 14 | provider switching carries unsent text or preserves it for retry; | `quick.test.tsx` | Live provider switch: `NOT RUN` | PASS (automated) |
| 15 | `Command-Shift-Space` creates, focuses, hides, and reuses the quick session without duplicates; | `PluginPlatformServiceTests`, `GlobalHotkeyServiceTests` | Installed global shortcut: `NOT RUN` | PASS (automated) |
| 16 | no new raw JavaScript, path, cookie, storage, Electron, CDP, or plugin API credential boundary is introduced; | Typed protocol/API tests and final source audit | Security review: `NOT RUN` | PASS (automated) |
| 17 | Phase 4 unit, integration, contract, packaging, and macOS build gates pass; | 132 plugin tests, complete Rust workspace tests, complete macOS tests, Debug build, CLI inspect, two byte-identical package builds, unchanged Phase 3 executable-bundle hash, Ed25519 signed-package build, and trusted-public-key verification pass | Signed/notarized app distribution smoke: `NOT RUN` | PASS (approved reproducible gate) |
| 18 | all Phase 1–3 gates still pass; | Complete Rust, API, renderer, plugin, macOS, inspect, build, and package verification gates pass | Live provider/CLI/BYOK: `NOT RUN` | PASS (automated) |
| 19 | attribution, migration notes, README, smoke matrix, and acceptance evidence describe the completed migration; | Documentation/provenance checks | Documentation review: `NOT RUN` | PASS (automated) |
| 20 | the final working tree contains only intentional changes on `codex/multichat-desk`. | Final branch diff, status, whitespace, and prohibited-boundary audits pass | Not applicable | PASS (automated) |

## Package evidence

- Pinned upstream commit:
  `6229f0e409dc7ef9b862ec2418fed4f56c11ee31`
- Upstream license: Apache-2.0
- Reproducible unsigned MultiChat package SHA-256 (two byte-identical builds):
  `6f2543a778925b182b680d5f313a4dc63ac9e9cc481bb4ce89598af55f0c9f17`
- Signed MultiChat acceptance package SHA-256 (two byte-identical builds with
  the same ephemeral gate key):
  `29e90633ef981095048b337aed0bbee534c61dec8e5a4d238105323dba2ba9bf`
- Signed package key ID and verified trust:
  `atlas.phase4.acceptance`, `verified`
- Final MultiChat verified package root:
  `6ab42028d6bb0bccb8925ed6f8ae3158ced197b02d748b3487220f3fe78c81c3`
- Final AI Web Hub package SHA-256 (two byte-identical builds):
  `d867c4a08062a8840241b97cb1899403e501fdd5af291cf8572c1afadcfe994f`
- Final AI Web Hub verified package root:
  `ba373b9e5f9f6c84931ee2911db3c350d86c9f8657df721419d1aabae8bced9d`

## Phase 3 package reproducibility note

The Phase 3 AI Web Hub archive recorded
`54e2b1563152b196195e72260b54b02783cfe7b203f903fd5e1ec86f7729ab67`.
Two pre-fix rebuilds instead produced
`1d57ad25...` and `c5f023f8...`; the only content difference was an esbuild
source-label comment containing the process-specific temporary bootstrap path.
The package builder now normalizes that generated source label and has a
regression test for process-specific paths. Two post-fix AI Web Hub builds are
byte-identical at the SHA-256 above, so the legacy archive hash is retained as
historical evidence rather than presented as a reproducible invariant.

A normalized rebuild from the Phase 3 completion commit (`c5c9494`) produced
archive SHA-256 `8f37eaaf62ee07b3c1514c7a4ddbf76421a4dd59440313befd27d4d447b19fba`
and package root
`d3764465929559b43b86fad8112fef1cfba202cc7ead3d462759a9d3a3ff497d`.
Its executable bundles are byte-identical to the final rebuild
(`f5497068966c18d3393b2bf9b3852326b9ab746a7703644ab643198c373d2f61`);
only the source map changed as the shared Atlas API sources evolved. This proves
the existing plugin's executable behavior did not regress, but it does not make
the literal legacy archive SHA-256 reproducible. The approved Phase 4 gate
therefore requires stable post-fix archives, unchanged executable-bundle hashes,
and successful package verification; all three requirements pass.

For completeness, the Phase 3 builder was rebuilt at `c5c9494`; two legacy
archives produced `a576e491...` and `07093215...`. A temporary recovery tool
first reproduced the complete `a576e491...` archive byte for byte from its
process-specific label, then exhaustively tested every macOS PID from 1 through
99,999 against the recorded `54e2b156...` target. No PID produced that target.
The repository contains neither the `54e2b156...` archive nor another provenance
record for it, so the value cannot serve as a verifiable regression baseline.

The package catalog contains both `workspace` and `quick`. Catalog serialization
is deterministic and sorted; the host explicitly prefers `workspace` as the
default command, with regression coverage, while `Command-Shift-Space` targets
the reusable `quick` session.
