# MultiChat Desk

MultiChat Desk is an Atlas-native macOS plugin migration of the upstream
[MultiChat Desk](https://github.com/max-doo/MultiChat-desk) project.

Phase 1 provides a persistent two-by-two validation workspace for ChatGPT,
Claude, Gemini, and Grok. The validation action waits for each page and extracts
visible body text to confirm that Atlas-owned WebView automation is working. It
does not fill or submit prompts.

The complete migration is delivered in phases. See `MIGRATION.md` for source
provenance and architectural exclusions.

## Development

```bash
cargo run -p atlas-plugin -- inspect plugins/multichat-desk --format json
cargo run -p atlas-plugin -- build plugins/multichat-desk \
  --output plugins/multichat-desk/multichat-desk.atlasplugin
cargo run -p atlas-plugin -- test \
  plugins/multichat-desk/multichat-desk.atlasplugin
```

## License

The migrated work retains the upstream Apache License 2.0. See `LICENSE` and
`THIRD_PARTY_NOTICES.md`.
