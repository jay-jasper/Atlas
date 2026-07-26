# Phase 2 Acceptance Evidence

Recorded 2026-07-25 on macOS. Live-provider checks remain separate in
`SMOKE_MATRIX.md`.

| # | Criterion | Evidence | Status |
|---|---|---|---|
| 1 | Thirteen catalog entries and fixtures | 9 catalog tests; direct WKWebView contract test iterated all 13 providers and passed | PASS |
| 2 | One to four unique providers | Workspace tests cover all layout options, mutual exclusion, and stable slot IDs | PASS |
| 3 | Defaults and restoration | 4 preference tests plus workspace lifecycle test | PASS |
| 4 | Stable persistent profiles | Catalog uniqueness validation and workspace identity assertions | PASS |
| 5 | Prepare without send | Transaction test verifies fill/delay/exact extraction and zero click plans | PASS |
| 6 | Failed prepare rolls back | Transaction test verifies all successful fills are cleared and no click occurs | PASS |
| 7 | Confirm sends at most once | Transaction click-count assertions | PASS |
| 8 | Partial retry is targeted | Failed-pane-only retry and collected-pane preservation assertions | PASS |
| 9 | Changed stable collection | Collection baseline, non-empty, stabilization, and timeout tests | PASS |
| 10 | Continue waiting never resends | Collection plan assertions contain no click step | PASS |
| 11 | Stale work is cancelled | Token/cancellation tests and direct navigation-generation Swift test | PASS |
| 12 | Automated regressions | Rust, TypeScript, package, Debug build, provider contract, platform, and import tests pass. The final Phase 4 complete regression reran the normal `AtlasTests` target successfully, resolving the earlier worker-materialization environment block. | PASS |
| 13 | Honest live matrix | All 13 rows are present and every untested live cell is `NOT RUN` | PASS |
| 14 | Package capabilities verify | Both `ai-web-hub` and `multichat-desk` build and verify | PASS |

## Gate summary

- `cargo fmt --all -- --check`: pass
- required Rust package tests: pass
- Atlas API and renderer build/typecheck/tests: pass
- MultiChat TypeScript: 32 tests pass
- `.atlasplugin` build and verification: pass
- macOS Debug build and test build: pass
- direct WKWebView provider contract: 1 test, 13 providers, 0 failures
- direct Plugin Platform and Import Boundary regressions: 9 tests, 0 failures
- standard `xcodebuild test`: final complete regression pass

The original Phase 2 run stopped before worker materialization. The final
Phase 4 gate reran the full normal target successfully; this table records that
stronger current-state evidence rather than preserving a stale environment
failure.

No live provider, login persistence, or website interaction is claimed by this
document.
