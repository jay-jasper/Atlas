# MultiChat Desk Migration

- Source: https://github.com/max-doo/MultiChat-desk
- Source commit: `6229f0e409dc7ef9b862ec2418fed4f56c11ee31`
- Migration date: 2026-07-25
- License: Apache-2.0
- Migrated selector source: `src/shared/config/selectors.ts`
- Selector version: `17`
- Migrated summary prompt source:
  `src/renderer/src/store/summary-prompts-defaults/*.md`
- Pinned prompt assets:
  - `综合最佳.md` → `comprehensive-best`
  - `裁判找茬.md` → `fact-checker`
  - `辩论裁决.md` → `debate-verdict`
  - `成稿汇总.md` → `final-draft`

Atlas uses a one-time, Atlas-native rewrite rather than embedding or tracking
the upstream desktop runtime. The exact ordered `textarea`, `sendButton`, and
`messageContainer` selector candidates were migrated for thirteen providers.
They are represented by the validated Atlas catalog and exercised by sanitized
DOM fixtures.

## Retained in Core MultiChat

- one to four unique provider panes and per-provider persistent profiles;
- thirteen provider start URLs and core input/send/response selectors;
- shared prompt broadcast with an explicit prepare/confirm barrier;
- rollback when any prepare or exact-value verification fails;
- partial-send isolation and retry of failed panes only;
- changed-response detection, stabilization, collection timeout, and
  continue-waiting without resend;
- provider-local status and metadata-only diagnostics.
- Atlas AI task splitting with one editable assignment per pane;
- two-provider, 1–10-round debates with checkpoints and verdict sources;
- eight-provider research and nine-provider image-generation contracts;
- native-picked file upload across all thirteen provider adapters;
- native-panel image save for ChatGPT, Gemini, and Doubao;
- the one-WebView Quick command with provider memory and unsent-text recovery.

The implementation excludes Electron, Chrome DevTools Protocol, Node.js
runtime APIs, `monio-napi`, upstream raw script generation, and custom page CSS.
Provider interaction uses only Atlas-owned bounded WebView automation plans
checked against declared capability grants.

The four named summary prompt Markdown bodies were imported from pinned commit
`6229f0e409dc7ef9b862ec2418fed4f56c11ee31` into
`src/summaries/prompts/roles.json`. The transformation removes only the YAML
front matter, its closing separator, and the single separating blank line; the
remaining body, including its trailing newlines, is preserved byte for byte.
`test/roles.test.ts` verifies these SHA-256 values:

| Asset | SHA-256 of migrated prompt body |
|---|---|
| `综合最佳.md` | `b48e34cd2c67278f1fbbf9ef987ae3b189cf06321bda413166410e5a86d3169d` |
| `裁判找茬.md` | `7375581635c1da658890687988f80fa7a6bf790182abe5fb1618666be69ed812` |
| `辩论裁决.md` | `6bfbe79c30cde5d3b4378069628c0a279d70cbb67ced491067554f17796858d1` |
| `成稿汇总.md` | `5fc65366fccb9ea30f5eb9b719c9ba17280c782a2b882a01fe321bd2af374c7a` |

## Phase 4 Atlas modifications

Phase 3 now includes Atlas AI summaries, versions and follow-ups, explicit
context carry-forward, encrypted plugin-local conversation/summary history,
full-content search, deletion, retention, and native-panel Markdown export.

Phase 4 completes the approved functional migration. Atlas's typed WebView
automation protocol gained declarative feature steps, opaque-handle upload, and
validated image download. The native capability broker owns file selection,
authorization, save panels, host checks, cancellation, and teardown. The macOS
host gained generic plugin-command window presentation and session reuse so the
`quick` command can use a 620 × 720 floating window and the fixed
`Command-Shift-Space` shortcut without embedding an Electron window.

The provider feature selectors and debate behavior were migrated from pinned
upstream commit `6229f0e409dc7ef9b862ec2418fed4f56c11ee31`.
Atlas rewrites execution around its own confirmation barriers, bounded typed
plans, isolated storage, Atlas AI, and native permission surfaces. No upstream
Electron, Node.js, CDP, raw JavaScript injection, local path, cookie, website
storage, or credential API boundary was retained.

Automated fixtures are not live-provider evidence. See `SMOKE_MATRIX.md` for
the separate manual status of each service.
