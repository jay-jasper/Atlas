# MultiChat Desk Migration

- Source: https://github.com/max-doo/MultiChat-desk
- Source commit: `6229f0e409dc7ef9b862ec2418fed4f56c11ee31`
- Migration date: 2026-07-25
- License: Apache-2.0

Atlas uses a one-time, Atlas-native rewrite rather than embedding or tracking
the upstream desktop runtime. The migration preserves the product workflows
while adapting them to Atlas plugin APIs, native SwiftUI presentation, and
scoped WKWebView profiles.

The migrated implementation intentionally excludes Electron, Chrome DevTools
Protocol (CDP), Node.js runtime APIs, and `monio-napi`. Provider interaction is
performed only through Atlas-owned, bounded WebView automation plans that are
checked against the plugin capability grants.

Phase 1 establishes the host automation contract and a four-provider validation
workspace. Later phases add the complete 13-provider workspace, broadcast and
collection, Atlas AI summaries and local history, then advanced workflows.
