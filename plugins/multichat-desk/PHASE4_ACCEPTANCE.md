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
| 17 | Phase 4 unit, integration, contract, packaging, and macOS build gates pass; | Targeted plugin tests, focused macOS tests, Debug build, and unsigned package build pass | Signed-package smoke: `NOT RUN` | PENDING final gate |
| 18 | all Phase 1–3 gates still pass; | Final complete regression gate pending | Live provider/CLI/BYOK: `NOT RUN` | PENDING final gate |
| 19 | attribution, migration notes, README, smoke matrix, and acceptance evidence describe the completed migration; | Documentation/provenance checks | Documentation review: `NOT RUN` | PASS (automated) |
| 20 | the final working tree contains only intentional changes on `codex/multichat-desk`. | Final Git audit pending | Not applicable | PENDING final gate |

## Package evidence

- Pinned upstream commit:
  `6229f0e409dc7ef9b862ec2418fed4f56c11ee31`
- Upstream license: Apache-2.0
- Phase 3 AI Web Hub reference SHA-256:
  `54e2b1563152b196195e72260b54b02783cfe7b203f903fd5e1ec86f7729ab67`
- Final MultiChat signed package SHA-256: `PENDING final gate`

The final gate will replace pending package evidence with the measured hash and
will update criteria 17, 18, and 20 only after every required command has run.
