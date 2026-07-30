# Tool Readiness Matrix

Generated from `config/tools.toml`. `Missing` is an explicit audited gap; `NotRequired:` records an inapplicable dimension with its reason.

| Tool | Status | Production implementation | Core workflow | Settings | Permissions | Resources | Background work | Errors | Localization | Tests | Known limitations |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `ai-load-monitor` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `alt-tab` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `app-audio` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `app-cleaner` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `aspect-guide` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `audio-hub` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `audio-meter` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `audio-recording` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `automation` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `battery-health` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `bluetooth-battery` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `browser-router` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `calendar` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `chapter-marker` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `clipboard` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `color-picker` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `color-sampler` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `ddc-control` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `disk-usage` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `drag-shelf` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `env-manager` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `flow-inbox` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `fn-key` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `gif-processing` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `hosts` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `keyboard-display` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `keyboard-sounds` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `lan-transfer` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `live-caption` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `monitoring` | `releaseCandidate` | platforms/macos/Atlas/MonitoringService.swift#MonitoringService | crates/atlas-core/src/monitor/collector.rs#Collector | platforms/macos/Atlas/ContentView.swift#monitoringInterval | NotRequired:System metrics do not require protected macOS permissions | NotRequired:Monitoring has no downloadable resources | platforms/macos/Atlas/MonitoringService.swift#start | platforms/macos/Atlas/MonitoringService.swift#MonitoringService | platforms/macos/Atlas/AtlasModule.swift#AtlasModule.monitoring | platforms/macos/AtlasTests/MonitoringServiceTests.swift#MonitoringServiceTests | The first sample warms up collectors; network rates stabilize on the next refresh. |
| `network-monitor` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `noise-gate` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `notch` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `now-playing` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `obs-control` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `packet-monitor` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `pomodoro` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `privacy` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `proxy` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `quick-switches` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `recording-editor` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `recording-indicator` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `rss` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `scene-system` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `scratchpad` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `screenshot` | `releaseCandidate` | platforms/macos/Atlas/ScreenshotCaptureFlow.swift#InteractiveScreenCapture | crates/atlas-core/src/capture/engine.rs#CaptureEngine | platforms/macos/Atlas/ScreenshotFeatureSettings.swift#ScreenshotFeatureSettings | platforms/macos/Atlas/MainShell/PermissionStatusRow.swift#ToolPermission.screenRecording | NotRequired:Screenshot has no downloadable resources | platforms/macos/Atlas/ScreenshotScrollingCapture.swift#ScreenshotScrollingCaptureService | platforms/macos/Atlas/ScreenshotCaptureFlow.swift#InteractiveScreenCapture | platforms/macos/Atlas/AtlasModule.swift#AtlasModule.screenshot | platforms/macos/AtlasTests/ScreenshotExportAndRedactionTests.swift#ScreenshotExportAndRedactionTests | Missing |
| `scripting` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `scroll-smoothing` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `skills` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `sound-feedback` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `subtitles` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `system-utilities` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `teleprompter` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `text-expansion` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `tokenbar` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `totp` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `transcription` | `releaseCandidate` | platforms/macos/Atlas/Transcription/TranscriptionService.swift#TranscriptionService | platforms/macos/Atlas/Transcription/TranscriptionService.swift#TranscriptionService | platforms/macos/Atlas/Transcription/TranscriptionService.swift#WhisperModel | platforms/macos/Atlas/MainShell/PermissionStatusRow.swift#ToolPermission.speechRecognition | platforms/macos/Atlas/Transcription/TranscriptionService.swift#WhisperModelStore | platforms/macos/Atlas/Transcription/TranscriptionService.swift#TranscriptionService | platforms/macos/Atlas/Transcription/TranscriptionService.swift#TranscriptionError | platforms/macos/Atlas/AtlasModule.swift#AtlasModule.transcription | platforms/macos/AtlasTests/TranscriptionTests.swift#TranscriptionTests | Local Whisper models must be downloaded on demand. |
| `translation` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `watermark` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `web-wallpaper` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
| `window-manager` | `draft` | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing | Missing |
