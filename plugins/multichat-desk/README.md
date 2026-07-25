# MultiChat Desk

MultiChat Desk is an Atlas-native macOS plugin migration of
[max-doo/MultiChat-desk](https://github.com/max-doo/MultiChat-desk).

The Core MultiChat workspace opens one to four persistent provider panes.
First run selects ChatGPT, Gemini, and Grok. Use the layout dropdown to choose
the pane count and each pane's provider dropdown to choose among all thirteen
supported services. A provider can appear in only one visible slot.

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

Diagnostics contain provider/version identifiers, operation, step count,
duration, and a stable error code. They never contain prompts, answers, page
HTML, credentials, cookies, or website storage.

## Verification status

Automated tests validate the catalog, transaction model, renderer, package,
and four sanitized DOM states for every provider. These fixtures are synthetic
and do not prove that a live provider page or account works. Live results are
tracked separately and remain `NOT RUN` until tested; see `SMOKE_MATRIX.md`.

## Development

```bash
cargo run -p atlas-plugin -- inspect plugins/multichat-desk --format json
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output plugins/multichat-desk/multichat-desk.atlasplugin
cargo run -p atlas-plugin -- test \
  plugins/multichat-desk/multichat-desk.atlasplugin
```

## License

The migrated work retains the upstream Apache License 2.0. See `LICENSE`,
`THIRD_PARTY_NOTICES.md`, and `MIGRATION.md`.
