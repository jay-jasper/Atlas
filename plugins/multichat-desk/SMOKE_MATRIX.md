# MultiChat Desk Live Smoke Matrix

`NOT RUN` means no claim has been made about the current live website or an
authenticated account. Automated DOM fixtures are tracked by the test suite,
not in this table.

| Provider | Date | macOS | Open | Profile | Prepare | Cancel | Send | Collect | Retry | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| ChatGPT | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Claude | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Gemini | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Grok | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Perplexity | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| DeepSeek | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Qwen | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Kimi | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Doubao | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Yuanbao | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Zhipu Qingyan | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Wenxin Yiyan | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |
| Arena | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Live login required |

## Atlas AI, history, and export

CLI and BYOK are tracked separately. A row remains `NOT RUN` unless that engine
was configured locally and the complete macOS flow was exercised manually.
Automated fake-engine, persistence, search, deletion, and save-adapter tests are
release evidence, but they are not substituted for these live results.

| Engine | Date | macOS | Generate | Content stream | Reasoning stream | Stop | Regenerate | Follow-up | Restart persistence | Search | Delete | Export | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Atlas CLI | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Requires a locally configured Atlas CLI engine |
| Atlas BYOK | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Requires a locally configured Atlas BYOK provider |

## Phase 4 advanced workflows

The seven Phase 4 rows below require an installed, granted plugin and real
accounts or locally configured Atlas AI. Contract, fixture, and fake-adapter
tests do not change these manual statuses.

| Feature | Date | macOS | Start | Success | Failure/retry | Persistence/recovery | Notes |
|---|---|---|---|---|---|---|---|
| Task assignment | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Requires Atlas AI and at least one live provider |
| Debate | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Requires two authenticated providers |
| File upload | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Exercise native picker and all available live adapters |
| Deep Research | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Exercise the eight covered providers |
| Image Generation | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Exercise the nine covered providers |
| Image download | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Exercise native save panel for ChatGPT, Gemini, and Doubao |
| MultiChat Quick | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN | Exercise `Command-Shift-Space`, reuse, provider memory, and draft carry |
