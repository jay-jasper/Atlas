# MultiChat Desk Migration

- Source: https://github.com/max-doo/MultiChat-desk
- Source commit: `6229f0e409dc7ef9b862ec2418fed4f56c11ee31`
- Migration date: 2026-07-25
- License: Apache-2.0
- Migrated selector source: `src/shared/config/selectors.ts`
- Selector version: `17`
- Migrated summary prompt source:
  `src/renderer/src/store/summary-prompts-defaults/*.md`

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

The implementation excludes Electron, Chrome DevTools Protocol, Node.js
runtime APIs, `monio-napi`, upstream raw script generation, and custom page CSS.
Provider interaction uses only Atlas-owned bounded WebView automation plans
checked against declared capability grants.

The four summary prompt Markdown bodies were imported from the same pinned
commit into `src/summaries/prompts/roles.json`. The transformation removes only
the YAML front matter, its closing separator, and the single separating blank
line; the remaining body, including its trailing newlines, is preserved byte for
byte and verified by SHA-256 tests.

## Deferred to approved later phases

Phase 3 covers Atlas AI summaries, versions and follow-ups, explicit context
carry-forward, plugin-local session history/export, command surfaces, and
diagnostic workflow enhancements. Phase 4 covers the remaining advanced
upstream workflows and migration/release cleanup, including research, image,
upload, and download behavior where Atlas can expose them safely.

Automated fixtures are not live-provider evidence. See `SMOKE_MATRIX.md` for
the separate manual status of each service.
