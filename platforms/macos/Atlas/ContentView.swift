import IOKit.ps
import Network
import SwiftUI
import UniformTypeIdentifiers

@MainActor
private final class SceneNetworkStatusService: ObservableObject {
    @Published private(set) var triggerTokens: [String] = []

    private var monitor: NWPathMonitor?
    private let queue = DispatchQueue(label: "ai.atlas.scene.network-monitor")
    private var isRunning = false

    func start() {
        guard isRunning == false else { return }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let tokens = Self.tokens(for: path)
            DispatchQueue.main.async {
                self?.triggerTokens = tokens
            }
        }
        monitor.start(queue: queue)
        self.monitor = monitor
        isRunning = true
    }

    func stop() {
        guard isRunning else { return }
        monitor?.cancel()
        monitor = nil
        triggerTokens = []
        isRunning = false
    }

    deinit {
        if isRunning {
            monitor?.cancel()
        }
    }

    nonisolated private static func tokens(for path: NWPath) -> [String] {
        var tokens: [String] = path.status == .satisfied ? ["online"] : ["offline"]
        let interfaces = path.availableInterfaces
        tokens.append(contentsOf: interfaces.map(\.name))
        tokens.append(contentsOf: interfaces.map { interfaceTypeTitle($0.type) })
        if interfaces.count > 1 {
            tokens.append("multi-homed")
        }
        return Array(Set(tokens)).sorted()
    }

    nonisolated private static func interfaceTypeTitle(_ type: NWInterface.InterfaceType) -> String {
        switch type {
        case .wifi:
            return "wifi"
        case .wiredEthernet:
            return "ethernet"
        case .cellular:
            return "cellular"
        case .loopback:
            return "loopback"
        case .other:
            return "other"
        @unknown default:
            return "unknown"
        }
    }
}

private enum CaptureStatusKind {
    case success
    case error
}



/// Press feedback shared by shell buttons: scale to 0.98 and tighten shadow.
struct GlassPressButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .shadow(color: .black.opacity(configuration.isPressed ? 0.05 : 0.12), radius: configuration.isPressed ? 3 : 8, y: configuration.isPressed ? 1 : 3)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

private struct ShellTabButton: View {
    let title: String
    let icon: String
    let isSelected: Bool
    let action: () -> Void
    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: icon)
                .font(.system(size: 12, weight: isSelected ? .semibold : .regular))
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(
                    isSelected
                        ? AnyShapeStyle(.ultraThinMaterial)
                        : AnyShapeStyle(Color.white.opacity(isHovered ? 0.10 : 0)),
                    in: Capsule()
                )
                .overlay(
                    Capsule()
                        .strokeBorder(
                            Color.white.opacity(isSelected ? 0.45 : (isHovered ? 0.25 : 0)),
                            lineWidth: 1
                        )
                )
                .foregroundStyle(isSelected ? Color.primary : Color.primary.opacity(0.75))
        }
        .buttonStyle(GlassPressButtonStyle())
        .onHover { hovering in
            withAnimation(.easeOut(duration: 0.15)) {
                isHovered = hovering
            }
        }
    }
}

/// Fine-grained sidebar groups for the main window shell (first level of the
/// two-level sidebar). Ordered arrays double as the tool order inside a group.
enum ShellToolGroup: String, CaseIterable, Identifiable {
    case captureRecording
    case audio
    case speech
    case systemMonitor
    case hardware
    case inputFeedback
    case systemTools
    case windowing
    case productivity
    case color
    case network
    case extensions

    var id: String { rawValue }

    var title: String {
        switch self {
        case .captureRecording: return "截图录制"
        case .audio: return "音频"
        case .speech: return "字幕转写"
        case .systemMonitor: return "系统监控"
        case .hardware: return "硬件设备"
        case .inputFeedback: return "键盘反馈"
        case .systemTools: return "系统工具"
        case .windowing: return "窗口管理"
        case .productivity: return "效率"
        case .color: return "颜色"
        case .network: return "网络"
        case .extensions: return "扩展"
        }
    }

    var icon: String {
        switch self {
        case .captureRecording: return "camera.viewfinder"
        case .audio: return "waveform"
        case .speech: return "captions.bubble"
        case .systemMonitor: return "gauge"
        case .hardware: return "cpu"
        case .inputFeedback: return "keyboard"
        case .systemTools: return "wrench.and.screwdriver"
        case .windowing: return "macwindow.on.rectangle"
        case .productivity: return "square.and.pencil"
        case .color: return "paintpalette"
        case .network: return "network"
        case .extensions: return "puzzlepiece.extension"
        }
    }

    var sections: [ToolSection] {
        switch self {
        case .captureRecording:
            return [
                .screenshot, .gifProcessing, .watermark, .recordingIndicator,
                .recordingEditor, .obsControl, .teleprompter, .chapterMarker,
            ]
        case .audio:
            return [.audioHub, .appAudio, .audioMeter, .audioRecording, .noiseGate, .nowPlaying]
        case .speech:
            return [.subtitles, .transcription, .liveCaption, .translation]
        case .systemMonitor:
            return [.sceneCenter, .monitoring, .aiLoad, .tokenBar, .privacy, .systemUtilities]
        case .hardware:
            return [.batteryHealth, .bluetoothBattery, .ddcControl, .diskUsage]
        case .inputFeedback:
            return [.fnKey, .keyboardDisplay, .keyboardSounds, .soundFeedback]
        case .systemTools:
            return [.envManager, .hosts, .appCleaner]
        case .windowing:
            return [
                .windowManager, .altTab, .quickSwitches, .aspectGuide, .notch,
                .scrollSmoothing, .webWallpaper, .dragShelf,
            ]
        case .productivity:
            return [
                .flowInbox, .clipboard, .scratchpad, .textExpansion, .totp,
                .pomodoro, .calendar, .rss,
            ]
        case .color:
            return [.colorPicker, .colorSampler]
        case .network:
            return [.networkMonitor, .packetMonitor, .proxy, .browserRouter, .lanTransfer]
        case .extensions:
            return [.scripting]
        }
    }

    static func group(containing section: ToolSection) -> ShellToolGroup {
        allCases.first { $0.sections.contains(section) } ?? .captureRecording
    }
}

/// Top tab bar entries for the currently selected tool: its live panel plus
/// its settings pages.
enum ShellToolTab: Hashable {
    case overview
    case library
    case settings
    case translation

    var title: String {
        switch self {
        case .overview: return "功能"
        case .library: return "截图库"
        case .settings: return "设置"
        case .translation: return "翻译"
        }
    }

    var icon: String {
        switch self {
        case .overview: return "slider.horizontal.3"
        case .library: return "photo.stack"
        case .settings: return "gearshape"
        case .translation: return "character.bubble"
        }
    }
}

/// Per-tool shell preferences persisted in UserDefaults (favorites and
/// menu-bar-panel visibility), keyed by feature name.
private enum ShellToolPrefs {
    private static let favoritesKey = "atlas.shell.favorites"
    private static let hiddenInPopoverKey = "atlas.shell.hiddenInPopover"
    private static let dashboardKey = "atlas.shell.dashboard"

    /// Starter set for first launch: the everyday tools.
    private static let defaultDashboard: [String] = []

    static func loadDashboard() -> [String] {
        UserDefaults.standard.stringArray(forKey: dashboardKey) ?? defaultDashboard
    }

    static func saveDashboard(_ values: [String]) {
        UserDefaults.standard.set(values, forKey: dashboardKey)
    }

    static func loadFavorites() -> Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: favoritesKey) ?? [])
    }

    static func saveFavorites(_ values: Set<String>) {
        UserDefaults.standard.set(Array(values).sorted(), forKey: favoritesKey)
    }

    static func loadHiddenInPopover() -> Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: hiddenInPopoverKey) ?? [])
    }

    static func saveHiddenInPopover(_ values: Set<String>) {
        UserDefaults.standard.set(Array(values).sorted(), forKey: hiddenInPopoverKey)
    }
}


/// Main window pages: dashboard (card grid of the user's tools), the full
/// tool library (browse/add), and a single tool's detail.
private enum ShellPage: Hashable {
    case dashboard
    case library
    case tool
}


private struct AudioHubSceneModule: SceneControllableModule {
    let isEnabled: Bool
    let service: AudioHubService?

    let moduleID: SceneModuleID = .audioHub
    let isSceneControllable = true
    let configurableSettings = ["default output", "default input", "panel order", "visibility"]
    let supportedActions = ["apply-audio-preset"]

    func capabilitySnapshot() -> SceneModuleCapabilitySnapshot {
        SceneModuleCapabilitySnapshot(
            moduleID: moduleID,
            isAvailable: isEnabled && service != nil,
            stateSummary: service?.statusMessage ?? "Audio Hub unavailable",
            configurableSettings: configurableSettings,
            supportedActions: supportedActions
        )
    }
}

private struct FlowInboxSceneModule: SceneControllableModule {
    let isEnabled: Bool

    let moduleID: SceneModuleID = .flowInbox
    let isSceneControllable = true
    let configurableSettings = ["panel order", "visibility", "favorites preference"]
    let supportedActions = ["save-note"]

    func capabilitySnapshot() -> SceneModuleCapabilitySnapshot {
        SceneModuleCapabilitySnapshot(
            moduleID: moduleID,
            isAvailable: isEnabled,
            stateSummary: isEnabled ? "Flow Inbox is available for recent content and Quick File Send" : "Flow Inbox is unavailable",
            configurableSettings: configurableSettings,
            supportedActions: supportedActions
        )
    }
}

private struct SystemUtilitiesSceneModule: SceneControllableModule {
    let isEnabled: Bool
    let keepAwakeStatus: SystemUtilityStatus
    let presentationStatus: SystemUtilityStatus

    let moduleID: SceneModuleID = .systemUtilities
    let isSceneControllable = true
    let configurableSettings = ["panel order", "visibility"]
    let supportedActions = ["toggle-keep-awake", "toggle-presentation-mode", "open-hand-mirror", "refresh-displays"]

    func capabilitySnapshot() -> SceneModuleCapabilitySnapshot {
        SceneModuleCapabilitySnapshot(
            moduleID: moduleID,
            isAvailable: isEnabled,
            stateSummary: "Keep Awake: \(statusSummary(for: keepAwakeStatus)) • Presentation: \(statusSummary(for: presentationStatus))",
            configurableSettings: configurableSettings,
            supportedActions: supportedActions
        )
    }

    private func statusSummary(for status: SystemUtilityStatus) -> String {
        switch status {
        case .idle:
            return "idle"
        case .running:
            return "running"
        case .unavailable(let detail), .failed(let detail):
            return detail
        }
    }
}

private struct ScratchpadSceneModule: SceneControllableModule {
    let isEnabled: Bool

    let moduleID: SceneModuleID = .scratchpad
    let isSceneControllable = true
    let configurableSettings = ["panel order", "visibility"]
    let supportedActions = ["save-note"]

    func capabilitySnapshot() -> SceneModuleCapabilitySnapshot {
        SceneModuleCapabilitySnapshot(
            moduleID: moduleID,
            isAvailable: isEnabled,
            stateSummary: isEnabled ? "Scratchpad storage is available" : "Scratchpad is unavailable",
            configurableSettings: configurableSettings,
            supportedActions: supportedActions
        )
    }
}

struct ContentView: View {
    @State private var statusText: String = "正在初始化…"
    @State private var features: [AtlasFeature] = []
    @State private var enabledFeatures: [String: Bool] = [:]
    private var snapshot: MonitoringSystemSnapshot? { monitoringModel.snapshot }
    @State private var capturedScreenshot: CapturedScreenshot?
    @State private var recognizedScreenshotText: String = ""
    @State private var isRecognizingScreenshotText: Bool = false
    @State private var translatedScreenshotText: String = ""
    @State private var isTranslatingScreenshotText: Bool = false
    @State private var screenshotLibraryItems: [ScreenshotLibraryItem] = []
    @State private var screenshotLibraryQuery: String = ""
    @State private var clipboardHistoryItems: [ClipboardHistoryItem] = []
    @State private var clipboardHistoryQuery: String = ""
    @State private var activeLibraryItemID: UUID?
    @State private var screenshotFeatureSettings: ScreenshotFeatureSettings = .defaultEnabled
    @State private var translationSettingsDraft: ScreenshotTranslationSettingsDraft = .empty
    @State private var isTranslationConfigured: Bool = false
    @State private var screenshotTextRevision: Int = 0
    @State private var screenshotOCRRevision: Int = 0
    @State private var screenshotTranslationRevision: Int = 0
    @State private var captureStatus: String = ""
    @State private var captureStatusKind: CaptureStatusKind = .success
    @State private var showCaptureStatus: Bool = false
    @State private var statusHideToken: Int = 0
    @State private var annotatedScreenshotData: Data?
    @State private var isRecordingGIF = false
    @State private var lastGIFOutput: ScreenshotGIFOutputItem?
    @State private var gifRecordingSession: ScreenshotGIFRecordingSession?
    @State private var cpuHistory: [Double] = []
    @State private var memoryHistory: [Double] = []
    @State private var tokenBarSummary: TokenBarSummary = .empty
    @State private var localAILoadSnapshot: LocalAILoadSnapshot = .empty
    @State private var privacyPulseSnapshot = PrivacyPulseSnapshot(statuses: [:], events: [])
    @State private var entitlementState: LocalEntitlementState = .fallback
    @StateObject private var keepAwakeService: KeepAwakeService
    @StateObject private var presentationModeService: PresentationModeService
    @StateObject private var handMirrorService = HandMirrorService()
    @StateObject private var displayControlService = DisplayControlService()
    @StateObject private var sceneNetworkStatusService = SceneNetworkStatusService()
    @StateObject private var colorPickerService = ColorPickerService()
    @StateObject private var calendarService = CalendarService()
    @StateObject private var networkMonitorService = NetworkMonitorService()
    @StateObject private var appAudioService = AppAudioService()
    @StateObject private var fnKeyService = FnKeyService()
    @StateObject private var totpService = TOTPService()
    @StateObject private var pomodoroService = PomodoroService()
    @StateObject private var subtitleService = SubtitleService()
    @StateObject private var textExpansionService = TextExpansionService()
    @StateObject private var hostsService = HostsService()
    @StateObject private var browserRouterService = BrowserRouterService()
    @StateObject private var envService = EnvService()
    @StateObject private var diskUsageService = DiskUsageService()
    @StateObject private var proxyService = ProxyService()
    @StateObject private var rssService = RSSService()
    @StateObject private var quickSwitchService = QuickSwitchService()
    @StateObject private var chapterService = ChapterService()
    @StateObject private var appCleanerService = AppCleanerService()
    @StateObject private var aspectGuideService = AspectGuideService()
    @StateObject private var dragShelfService = DragShelfService()
    @StateObject private var batteryHealthService = BatteryHealthService()
    @StateObject private var watermarkService = WatermarkService()
    @StateObject private var obsService = OBSService()
    @StateObject private var teleprompterService = TeleprompterService()
    @StateObject private var webWallpaperService = WebWallpaperService()
    @StateObject private var keyboardDisplayService = KeyboardDisplayService()
    @StateObject private var scrollSmoothingService = ScrollSmoothingService()
    @StateObject private var gifProcessingService = GIFProcessingService()
    @StateObject private var altTabService = AltTabService()
    @StateObject private var colorSamplerService = ColorSamplerService()
    @StateObject private var recordingIndicatorService = RecordingIndicatorService()
    @StateObject private var screenRecordingService = ScreenRecordingService()
    @StateObject private var soundFeedbackService = SoundFeedbackService()
    @StateObject private var keyboardSoundService = KeyboardSoundService()
    @StateObject private var audioMeterService = AudioMeterService()
    @StateObject private var audioRecordingService = AudioRecordingService()
    @StateObject private var lanTransferService = LANTransferService()
    @StateObject private var translationPopupService = TranslationPopupService()
    @StateObject private var bluetoothBatteryService = BluetoothBatteryService()
    @StateObject private var noiseGateService = NoiseGateService()
    @StateObject private var packetMonitorService = PacketMonitorService()
    @StateObject private var nowPlayingService = NowPlayingService()
    @StateObject private var liveCaptionService = LiveCaptionService()
    @StateObject private var notchService = NotchService()
    @ObservedObject private var transcriptionService: TranscriptionService
    @StateObject private var recordingEditorService = RecordingEditorService()
    @StateObject private var scriptingService = ScriptingService()
    @State private var isShowingHandMirror = false
    @State private var isShowingSceneEditor = false
    @State private var isShowingSceneDiagnostics = false
    /// Process-global so the one-time startup runs once per launch even if SwiftUI
    /// recreates the menu bar content view (it would reset a plain @State flag).
    private static var didStartModules = false
    @State private var revealedOnDemandSceneModules = Set<SceneModuleID>()
    @State private var revealedOnDemandSceneID: UUID?
    private let translationConfigurationStore = ScreenshotTranslationConfigurationStore()
    private let screenshotLibraryStore = ScreenshotLibraryStore()
    private let fallbackClipboardHistoryStore = ClipboardHistoryStore()
    private let screenshotDragOutputStore = ScreenshotDragOutputStore()
    private let scrollingCaptureService = ScreenshotScrollingCaptureService()
    private let gifRecorder = ScreenshotGIFRecorder()
    private let gifOutputStore = ScreenshotGIFOutputStore()
    private let hotkeyService: GlobalHotkeyService
    private let workspaceStore = WorkspaceStore()
    private let workspaceService = WorkspaceWindowService()
    private let tokenBarLedger = TokenBarLedger()
    private let localAILoadRefreshService = LocalAILoadRefreshService()
    private let entitlementService: EntitlementService
    private let featureStateStore: FeatureStateStoring
    private var sceneCoordinator: SceneCoordinator? {
        paletteState?.sceneCoordinator
    }
    private var audioHubService: AudioHubService? {
        paletteState?.audioHubService
    }
    private var bluetoothQuickActionsService: BluetoothQuickActionsService? {
        paletteState?.bluetoothQuickActionsService
    }
    private var flowInboxStore: FlowInboxStore {
        paletteState?.flowInboxStore ?? FlowInboxStore()
    }
    private var scratchpadStore: ScratchpadStore {
        paletteState?.sharedScratchpadStore ?? ScratchpadStore()
    }
    private var clipboardHistoryStore: ClipboardHistoryStoring {
        paletteState?.clipboardHistoryStore ?? fallbackClipboardHistoryStore
    }
    private let scratchpadSummarizer = DisabledScratchpadSummarizer()
    let windowManager: WindowManaging
    let windowPermissionChecker: WindowManagementPermissionChecking
    var paletteState: CommandPaletteState?
    /// Where this view is hosted right now (menu bar popover vs. main window).
    /// The same view instance migrates between the two, so layout must react.
    @ObservedObject var shellMode: ShellModeModel
    @Environment(\.colorScheme) private var systemColorScheme
    @State private var selectedShellTool: ToolSection = .screenshot
    @State private var selectedShellTab: ShellToolTab = .overview
    @State private var shellTab: ShellTab = .general
    @State private var toolsSelection: ToolsTab.Selection = .dashboard
    @ObservedObject private var toolInstallStore: ToolInstallStore
    @ObservedObject private var monitoringModel: MonitoringToolModel
    @ObservedObject private var toolPlatform: ToolPlatform
    @State private var shellPage: ShellPage = .dashboard
    @StateObject private var menuWidgetStore = WidgetStore()
    @StateObject private var menuBluetoothBattery = BluetoothBatteryService()
    @State private var shellReturnPage: ShellPage = .dashboard
    @State private var shellLibraryQuery: String = ""
    @State private var dashboardTools: [String] = ShellToolPrefs.loadDashboard()
    @State private var favoriteShellTools: Set<String> = ShellToolPrefs.loadFavorites()
    @State private var popoverHiddenTools: Set<String> = ShellToolPrefs.loadHiddenInPopover()
    private let privacyPulseService: PrivacyPulseService
    private let privacyAccessLogger: PrivacyPulseAccessLogging

    init(
        windowManager: WindowManaging = AccessibilityWindowManager(),
        windowPermissionChecker: WindowManagementPermissionChecking = AccessibilityPermissionChecker(),
        entitlementService: EntitlementService = EntitlementService(provider: EntitlementProviderFactory.make()),
        featureStateStore: FeatureStateStoring = FeatureStateStore(),
        paletteState: CommandPaletteState? = nil,
        privacyPulseService: PrivacyPulseService = PrivacyPulseService(
            statusProvider: PrivacyPulseSystemStatusProvider(),
            eventStore: PrivacyPulseAccessLogger()
        ),
        privacyAccessLogger: PrivacyPulseAccessLogging = NoopPrivacyPulseAccessLogger(),
        toolPlatform: ToolPlatform? = nil,
        shellMode: ShellModeModel = ShellModeModel()
    ) {
        let toolPlatform = toolPlatform ?? ToolPlatform()
        let keepAwakeService = KeepAwakeService()
        _keepAwakeService = StateObject(wrappedValue: keepAwakeService)
        _presentationModeService = StateObject(wrappedValue: PresentationModeService(keepAwakeService: keepAwakeService))
        self.windowManager = windowManager
        self.windowPermissionChecker = windowPermissionChecker
        self.entitlementService = entitlementService
        self.featureStateStore = featureStateStore
        self.paletteState = paletteState
        self.privacyPulseService = privacyPulseService
        self.privacyAccessLogger = privacyAccessLogger
        self.hotkeyService = GlobalHotkeyService(accessLogger: privacyAccessLogger)
        _toolPlatform = ObservedObject(wrappedValue: toolPlatform)
        _toolInstallStore = ObservedObject(wrappedValue: toolPlatform.installStore)
        _monitoringModel = ObservedObject(wrappedValue: toolPlatform.monitoringModel)
        _transcriptionService = ObservedObject(
            wrappedValue: toolPlatform.transcriptionService
        )
        self.shellMode = shellMode
    }

    var body: some View {
        ZStack {
            if shellMode.isMainWindow {
                mainShellView
            } else {
                menuPanelView
            }

            if let capturedScreenshot {
                ScreenshotEditorView(
                    screenshot: capturedScreenshot,
                    capabilities: screenshotFeatureSettings.editorCapabilities,
                    onCopy: copyScreenshot,
                    onSave: saveScreenshot,
                    onPin: pinScreenshot,
                    recognizedText: recognizedScreenshotText,
                    isRecognizingText: isRecognizingScreenshotText,
                    translatedText: translatedScreenshotText,
                    isTranslatingText: isTranslatingScreenshotText,
                    onRecognizeText: recognizeScreenshotText,
                    onCopyRecognizedText: copyRecognizedText,
                    onTranslateRecognizedText: translateRecognizedScreenshotText,
                    onCopyTranslatedText: copyTranslatedText,
                    onClose: closeScreenshotEditor
                )
            }
        }
        .sheet(isPresented: $isShowingHandMirror) {
            CameraPreviewPanel(
                permissionState: handMirrorService.permissionState,
                onRequestAccess: openHandMirror
            )
            .padding()
        }
        .sheet(isPresented: $isShowingSceneEditor) {
            if let sceneCoordinator {
                SceneEditorView(coordinator: sceneCoordinator)
            }
        }
        .sheet(isPresented: $isShowingSceneDiagnostics) {
            if let sceneCoordinator {
                SceneDiagnosticsView(coordinator: sceneCoordinator)
            }
        }
        .onAppear(perform: startModules)
        // Intentionally no `.onDisappear(stopModules)`: this is a menu bar agent,
        // so monitoring, the global hotkey, and the Scene System must keep running
        // while the popover is closed. They're torn down on app termination.
        .onReceive(NotificationCenter.default.publisher(for: .tokenBarSummaryDidChange)) { notification in
            if let summary = notification.object as? TokenBarSummary {
                tokenBarSummary = summary
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .atlasEntitlementDidChange)) { _ in
            refreshEntitlement()
        }
        .onReceive(NotificationCenter.default.publisher(for: .tokenBarCommandStatusDidChange)) { notification in
            if let status = notification.object as? TokenBarCommandStatus {
                showStatus(status.message, kind: status.kind == .success ? .success : .error)
            }
        }
        .onReceive(monitoringModel.$snapshot) { snapshot in
            guard let snapshot else { return }
            appendHistory(&cpuHistory, value: Double(snapshot.cpuUsage))
            let memoryUsage = Double(snapshot.memUsedBytes)
                / Double(max(1, snapshot.memTotalBytes)) * 100
            appendHistory(&memoryHistory, value: memoryUsage)
        }
    }

    /// The designed Shell (`Atlas Shell.dc.html`) as the menu bar home, backed by
    /// real monitoring/feature/scene data and wired to real actions.
    @State private var visitedShellTabs: Set<ShellTab> = [.general]

    @ViewBuilder
    private func shellTabBody(_ tab: ShellTab) -> some View {
        switch tab {
        case .general:
            if let paletteState {
                GeneralSettingsTab(
                    shellThemeRaw: $shellThemeRaw,
                    paletteState: paletteState
                )
            } else {
                Text("初始化中…").foregroundColor(.secondary)
            }
        case .tools:
            toolsTabView
        case .launcher:
            if let paletteState {
                LauncherTab(
                    paletteState: paletteState,
                    onOpenCommands: {
                        shellTab = .tools
                        toolsSelection = .commands
                    }
                )
            } else {
                Text(loc("初始化中…", "Starting…")).foregroundColor(.secondary)
            }
        case .ai:
            AITabView()
        case .about:
            AboutTabView()
        }
    }

    // MARK: - Plugins tab (sidebar layout)

    @ViewBuilder
    private var toolsTabView: some View {
        if let paletteState {
            ToolsTab(
                selection: $toolsSelection,
                installedTools: installedToolEntries,
                dashboardView: { AnyView(self.toolsDashboard) },
                commandsView: {
                    AnyView(CommandsTableView(
                        aliases: paletteState.launcherAliases,
                        hotkeys: paletteState.launcherCommandHotkeys,
                        favorites: paletteState.launcherFavorites,
                        enabled: paletteState.launcherCommandEnabled,
                        hotkeyConflicts: paletteState.commandHotkeyConflicts,
                        rootItems: { [weak controller = paletteState.controller] in
                            controller?.allRootItems() ?? []
                        }
                    ))
                },
                storeView: {
                    AnyView(ToolStoreView(
                        installStore: self.toolInstallStore,
                        isEnabled: { name in
                            self.isToolRunning(name)
                        },
                        setEnabled: { name, enabled in
                            await self.setToolEnabled(name, enabled: enabled)
                        },
                        install: { name in
                            try await self.installTool(name)
                        },
                        uninstall: { tool, alsoDeleteData in
                            await self.uninstallTool(tool, alsoDeleteData: alsoDeleteData)
                        },
                        settingsPage: { section in AnyView(self.toolSettingsPage(section)) },
                        settingsRegistry: self.toolPlatform.settingsRegistry
                    ))
                },
                toolView: { featureName in AnyView(self.installedToolPage(featureName)) }
            )
        } else {
            Text("初始化中…").foregroundColor(.secondary)
        }
    }

    private var toolsDashboard: some View {
        Group {
            switch shellPage {
            case .dashboard:
                shellDashboard
            case .library:
                shellLibrary
            case .tool:
                shellToolPage
            }
        }
    }

    /// Installed tools, alphabetical, for the sidebar.
    private var installedToolEntries: [ToolsTab.ToolEntry] {
        OfficialToolCatalog.all
            .filter { toolInstallStore.isInstalled($0.id) }
            .sorted { $0.title < $1.title }
            .map { ToolsTab.ToolEntry(id: $0.id, title: $0.title, icon: $0.icon) }
    }

    /// The same detail page the store shows, minus the back button: the sidebar
    /// is already the way back.
    @ViewBuilder
    private func installedToolPage(_ featureName: String) -> some View {
        if let tool = OfficialToolCatalog.tool(for: featureName) {
            ToolDetailView(
                tool: tool,
                installStore: toolInstallStore,
                isEnabled: { name in
                    self.isToolRunning(name)
                },
                setEnabled: { name, enabled in
                    await self.setToolEnabled(name, enabled: enabled)
                },
                install: { name in
                    try await self.installTool(name)
                },
                uninstall: { tool, alsoDeleteData in
                    let report = await self.uninstallTool(
                        tool,
                        alsoDeleteData: alsoDeleteData
                    )
                    if report.isClean { self.toolsSelection = .store }
                    return report
                },
                settingsPage: { section in AnyView(self.toolSettingsPage(section)) },
                settingsRegistry: toolPlatform.settingsRegistry
            )
        } else {
            EmptyView()
        }
    }

    private func toolSettingsPage(_ section: ToolSection) -> some View {
        primaryPanelSection(section)
            .glassCard(padding: 12)
    }

    /// The uninstall transaction. Disable first, then clear, then leave every
    /// surface; failures are collected rather than rolled back because deleted
    /// data cannot come back and a half-uninstalled tool is worse.
    private func performUninstall(
        _ tool: OfficialTool,
        alsoDeleteData: Bool
    ) -> ToolCleanupReport {
        if enabledFeatures[tool.id] == true {
            enabledFeatures[tool.id] = false
            handleFeatureChange(tool.id, enabled: false)
        }

        let cleaner = ToolDataCleaner(root: ToolDataCleaner.applicationSupportRoot())
        var failures = cleaner.clear(tool.settingsLocations).failures
        if alsoDeleteData {
            failures += cleaner.clear(tool.dataLocations).failures
        }

        dashboardTools.removeAll { $0 == tool.id }
        ShellToolPrefs.saveDashboard(dashboardTools)
        favoriteShellTools.remove(tool.id)
        ShellToolPrefs.saveFavorites(favoriteShellTools)
        menuWidgetStore.removeWidgets(forFeature: tool.id)

        toolInstallStore.uninstall(tool.id)
        return ToolCleanupReport(failures: failures)
    }

    private func isToolRunning(_ toolID: String) -> Bool {
        guard toolPlatform.runtimeRegistry.registration(for: toolID) != nil else {
            guard let module = AtlasModule(rawValue: toolID) else { return false }
            return isFeatureEnabled(module)
        }
        return toolPlatform.lifecycle.snapshot(for: toolID).phase == .running
    }

    private func installTool(_ toolID: String) async throws {
        guard toolPlatform.runtimeRegistry.registration(for: toolID) != nil else {
            toolInstallStore.install(toolID)
            return
        }
        try await toolPlatform.lifecycle.install(toolID)
    }

    private func setToolEnabled(_ toolID: String, enabled: Bool) async {
        guard toolPlatform.runtimeRegistry.registration(for: toolID) != nil else {
            enabledFeatures[toolID] = enabled
            handleFeatureChange(toolID, enabled: enabled)
            return
        }

        if enabled {
            await toolPlatform.lifecycle.enable(toolID)
        } else {
            await toolPlatform.lifecycle.disable(toolID)
        }
        let isRunning = toolPlatform.lifecycle.snapshot(for: toolID).phase == .running
        enabledFeatures[toolID] = isRunning
        refreshFeature(toolID, enabled: isRunning)
        featureStateStore.saveFeatureStates(enabledFeatures)
    }

    private func uninstallTool(
        _ tool: OfficialTool,
        alsoDeleteData: Bool
    ) async -> ToolCleanupReport {
        var lifecycleFailures: [String] = []
        if toolPlatform.runtimeRegistry.registration(for: tool.id) != nil {
            await toolPlatform.lifecycle.uninstall(tool.id, deleteData: alsoDeleteData)
            enabledFeatures[tool.id] = false
            lifecycleFailures = toolPlatform.lifecycle.snapshot(for: tool.id)
                .diagnostics.issues.map(\.message)
        }
        let cleanup = performUninstall(tool, alsoDeleteData: alsoDeleteData)
        return ToolCleanupReport(failures: lifecycleFailures + cleanup.failures)
    }

    private static func permissions(for section: ToolSection) -> [ToolPermission] {
        switch section {
        case .windowManager, .altTab:
            return [.accessibility]
        case .screenshot, .recordingIndicator, .recordingEditor:
            return [.screenRecording]
        case .liveCaption, .subtitles:
            return [.screenRecording]
        default:
            return []
        }
    }

    // MARK: - MacTools-style menu bar panel

    private var menuPanelView: some View {
        ZStack {
            shellThemeBackground
            MenuPanelView(
                widgetStore: menuWidgetStore,
                widgetContent: { kind in AnyView(self.menuWidget(for: kind)) },
                isFeatureInstalled: { self.toolInstallStore.isInstalled($0) },
                statusBanner: showCaptureStatus
                    ? AnyView(CaptureStatusBanner(message: captureStatus, kind: captureStatusKind))
                    : nil,
                onOpenMainWindow: { AtlasServices.shared.openMainWindow?() },
                onQuit: { NSApp.terminate(nil) }
            )
        }
        .environment(\.shellThemeKind, shellTheme)
        .environment(\.colorScheme, shellThemeColorScheme)
        .onAppear { shellTheme.applyGlobalAppearance() }
        .onChange(of: shellThemeRaw) { _, _ in shellTheme.applyGlobalAppearance() }
    }

        @ViewBuilder
    private func menuWidget(for widget: MenuWidget) -> some View {
        Group {
            switch widget {
            case .builtin(let kind):
                menuBuiltinWidget(for: kind)
            case .tool(let featureName):
                menuToolWidget(featureName)
            }
        }
    }

    /// Generic card for an installed tool without a purpose-built widget:
    /// name, run state, and a tap that opens its settings.
    @ViewBuilder
    private func menuToolWidget(_ featureName: String) -> some View {
        if let tool = OfficialToolCatalog.tool(for: featureName) {
            let running = isFeatureEnabled(tool.module)
            Button {
                AtlasServices.shared.openMainWindow?()
                shellTab = .tools
                toolsSelection = .store
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: tool.icon)
                        .font(.system(size: 15))
                        .frame(width: 26, height: 26)
                        .background(Color.accentColor.opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(tool.title).font(.callout)
                        Text(running ? loc("运行中", "Running") : loc("未启用", "Disabled"))
                            .font(.caption2)
                            .foregroundColor(.secondary)
                    }
                    Spacer()
                    Circle()
                        .fill(running ? Color.green.opacity(0.9) : Color.secondary.opacity(0.3))
                        .frame(width: 6, height: 6)
                }
                .padding(10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .focusable(false)
            .glassCard(cornerRadius: 12, padding: 0)
        }
    }

    @ViewBuilder
    private func menuBuiltinWidget(for kind: WidgetKind) -> some View {
        switch kind {
        case .gauges:
            GaugeQuadWidget(
                cpuPercent: snapshot.map { Double($0.cpuUsage) },
                memUsedBytes: snapshot.map { Double($0.memUsedBytes) },
                memTotalBytes: snapshot.map { Double($0.memTotalBytes) },
                diskUsedBytes: menuRootDisk.map { Double($0.usedBytes) },
                diskTotalBytes: menuRootDisk.map { Double($0.totalBytes) },
                batteryPercent: (snapshot?.battery).map { Double($0.chargePercent) },
                batteryCharging: snapshot?.battery?.isCharging ?? false,
                onEnableMonitoring: { self.enabledFeatures["monitoring"] = true
                    self.handleFeatureChange("monitoring", enabled: true) }
            )
        case .network:
            NetworkWidget(
                downloadBps: snapshot?.netDownloadBps,
                uploadBps: snapshot?.netUploadBps
            )
        case .processTop:
            ProcessTopWidget(rows: (snapshot?.topCpuProcesses ?? []).prefix(5).map { process in
                ProcessTopWidget.Row(
                    id: "\(process.pid)",
                    name: process.name,
                    cpuText: "\(Int(process.cpuUsage.rounded()))%",
                    memText: String(format: "%.0fM", Double(process.memBytes) / 1_048_576)
                )
            })
        case .calendar:
            CalendarWidget()
        case .deviceBattery:
            DeviceBatteryWidget(
                devices: menuBluetoothBattery.devices.map { device in
                    DeviceBatteryWidget.Device(
                        id: device.name,
                        name: device.name,
                        icon: "headphones",
                        percent: device.percent
                    )
                }
            )
            .onAppear { menuBluetoothBattery.refresh() }
        }
    }

    private var menuRootDisk: MonitoringDiskSnapshot? {
        let disks = snapshot?.disks ?? []
        return disks.first { $0.mountPoint == "/" } ?? disks.first
    }

    private static func openPreferencesWindow() {
        // 旧独立设置窗已废弃:设置统一进主界面(通用 tab)。
        AtlasServices.shared.openMainWindow?()
    }

    // MARK: - Main window shell (top category tabs + tool sidebar + detail)

    @AppStorage("atlas.shell.theme") private var shellThemeRaw = ShellThemeKind.plain.rawValue

    private var shellTheme: ShellThemeKind {
        ShellThemeKind(rawValue: shellThemeRaw) ?? .plain
    }

    private var shellThemeColorScheme: ColorScheme {
        shellTheme.spec.colorScheme ?? systemColorScheme
    }

    private var mainShellView: some View {
        ZStack {
            shellThemeBackground
            VStack(alignment: .leading, spacing: 8) {
                // Lives in the transparent titlebar zone, right-aligned with
                // the traffic lights.
                shellTitlebarAccessory
                    .frame(height: 44)
                    .padding(.top, 8)
                // 访问过的 tab 常驻视图树,切换只改透明度 —— 避免整棵重建卡顿。
                ZStack(alignment: .topLeading) {
                    ForEach(ShellTab.allCases) { tab in
                        if visitedShellTabs.contains(tab) {
                            shellTabBody(tab)
                                .opacity(shellTab == tab ? 1 : 0)
                                .allowsHitTesting(shellTab == tab)
                                .accessibilityHidden(shellTab != tab)
                        }
                    }
                }
                .onChange(of: shellTab) { _, tab in
                    visitedShellTabs.insert(tab)
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 14)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
            .ignoresSafeArea(edges: .top)
        }
        .noDefaultFocus()
        .onAppear { shellTheme.applyGlobalAppearance() }
        .onChange(of: shellThemeRaw) { _, _ in shellTheme.applyGlobalAppearance() }
        .environment(\.shellThemeKind, shellTheme)
        // Stage-locked themes override the system appearance: 3D Elements is
        // always a dark stage, Biophilic always a sunlit light one.
        .environment(\.colorScheme, shellThemeColorScheme)
        .frame(minWidth: 960, minHeight: 620)
        .onChange(of: selectedShellTool) { _, newTool in
            if newTool.tabs.contains(selectedShellTab) == false {
                selectedShellTab = .overview
            }
        }
    }

    private func openShellTool(_ section: ToolSection) {
        selectedShellTool = section
        selectedShellTab = .overview
        shellReturnPage = shellPage == .tool ? shellReturnPage : shellPage
        shellPage = .tool
    }

    private func shellBackButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: "chevron.left")
                Text(title)
            }
            .font(.system(size: 12, weight: .medium))
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(.ultraThinMaterial, in: Capsule())
            .overlay(Capsule().strokeBorder(Color.white.opacity(0.25), lineWidth: 1))
        }
        .buttonStyle(GlassPressButtonStyle())
    }

    // MARK: Dashboard

    private var dashboardSections: [ToolSection] {
        dashboardTools.compactMap { ToolSection.section(forFeatureName: $0) }
    }

    private var shellDashboard: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("工具台")
                    .font(.title2.weight(.semibold))

                if showCaptureStatus {
                    CaptureStatusBanner(message: captureStatus, kind: captureStatusKind)
                        .glassCard(padding: 10)
                }

                LazyVGrid(columns: [GridItem(.adaptive(minimum: 210), spacing: 12)], alignment: .leading, spacing: 12) {
                    ForEach(dashboardSections, id: \.self) { section in
                        dashboardCard(section)
                    }
                    dashboardAddCard
                }
            }
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func dashboardCard(_ section: ToolSection) -> some View {
        Button {
            openShellTool(section)
        } label: {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: ShellToolGroup.group(containing: section).icon)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(.secondary)
                    Text(section.module.localizedTitle)
                        .font(.system(size: 13, weight: .semibold))
                        .lineLimit(1)
                    Spacer()
                    Circle()
                        .fill(isFeatureEnabled(section.module) ? Color.green.opacity(0.9) : Color.secondary.opacity(0.3))
                        .frame(width: 6, height: 6)
                }

                dashboardCardBody(section)
                    .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(GlassPressButtonStyle())
        .glassCard(cornerRadius: 14, padding: 14)
        .contextMenu {
            Button("从工具台移除") {
                dashboardTools.removeAll { $0 == section.module.featureName }
                ShellToolPrefs.saveDashboard(dashboardTools)
            }
            Button("打开设置") {
                openShellTool(section)
                selectedShellTab = .settings
            }
        }
    }

    @ViewBuilder
    private func dashboardCardBody(_ section: ToolSection) -> some View {
        if isFeatureEnabled(section.module) {
            switch section {
            case .screenshot:
                HStack(spacing: 6) {
                    dashboardQuickAction("截图", action: showSelectionWindow)
                    dashboardQuickAction(
                        screenRecordingService.isRecording ? "停止录屏" : "录屏",
                        action: toggleScreenRecording
                    )
                }
            case .monitoring:
                if let snapshot {
                    Text("CPU \(Int(snapshot.cpuUsage.rounded()))% · 内存 \(String(format: "%.1f", Double(snapshot.memUsedBytes) / 1_073_741_824)) GB")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    Text("采集中…")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            case .clipboard:
                Text("\(clipboardHistoryItems.count) 条记录")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            default:
                Text("已启用")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } else {
            Text("未启用 · 点击进入开启")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func dashboardQuickAction(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(.bordered)
            .controlSize(.small)
    }

    private var dashboardAddCard: some View {
        Button {
            shellPage = .library
        } label: {
            VStack(spacing: 8) {
                Image(systemName: "plus")
                    .font(.system(size: 18, weight: .medium))
                Text("添加工具")
                    .font(.system(size: 12))
            }
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, minHeight: 78)
            .contentShape(Rectangle())
            .overlay(
                RoundedRectangle(cornerRadius: 14)
                    .strokeBorder(Color.white.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
            )
        }
        .buttonStyle(GlassPressButtonStyle())
    }

    // MARK: Library

    private var shellLibrary: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                shellBackButton("工具台") {
                    shellPage = .dashboard
                }
                Text("全部工具")
                    .font(.headline)
                Spacer()
                TextField("搜索工具…", text: $shellLibraryQuery)
                    .textFieldStyle(.roundedBorder)
                    .frame(width: 220)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(ShellToolGroup.allCases) { group in
                        let sections = librarySections(in: group)
                        if sections.isEmpty == false {
                            VStack(alignment: .leading, spacing: 6) {
                                Label(group.title, systemImage: group.icon)
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                ForEach(sections, id: \.self) { section in
                                    libraryRow(section)
                                }
                            }
                        }
                    }
                }
                .padding(.vertical, 4)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func librarySections(in group: ShellToolGroup) -> [ToolSection] {
        let query = shellLibraryQuery.trimmingCharacters(in: .whitespaces)
        guard query.isEmpty == false else { return group.sections }
        return group.sections.filter {
            $0.module.localizedTitle.localizedCaseInsensitiveContains(query)
                || $0.module.title.localizedCaseInsensitiveContains(query)
        }
    }

    private func libraryRow(_ section: ToolSection) -> some View {
        let isAdded = dashboardTools.contains(section.module.featureName)
        return HStack(spacing: 10) {
            Circle()
                .fill(isFeatureEnabled(section.module) ? Color.green.opacity(0.9) : Color.secondary.opacity(0.3))
                .frame(width: 6, height: 6)
            Button {
                openShellTool(section)
            } label: {
                Text(section.module.localizedTitle)
                    .foregroundStyle(Color.primary)
            }
            .buttonStyle(.plain)
            if favoriteShellTools.contains(section.module.featureName) {
                Image(systemName: "star.fill")
                    .font(.system(size: 8))
                    .foregroundStyle(.yellow)
            }
            Spacer()
            Button(isAdded ? "移除" : "添加") {
                if isAdded {
                    dashboardTools.removeAll { $0 == section.module.featureName }
                } else {
                    dashboardTools.append(section.module.featureName)
                }
                ShellToolPrefs.saveDashboard(dashboardTools)
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .glassCard(cornerRadius: 10, padding: 2)
    }

    // MARK: Tool page

    private var shellToolPage: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                shellBackButton(shellReturnPage == .library ? "全部工具" : "工具台") {
                    shellPage = shellReturnPage
                }
                shellToolTabBar
            }
            shellDetail
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var shellTitlebarAccessory: some View {
        HStack(spacing: 12) {
            Spacer()

            ShellTabBar(selection: $shellTab)

            Spacer()

            // Hidden ⌘1-⌘5 tab switchers.
            ForEach(ShellTab.allCases) { tab in
                Button("") { shellTab = tab }
                    .keyboardShortcut(
                        KeyEquivalent(Character("\(tab.shortcutDigit)")),
                        modifiers: .command
                    )
                    .frame(width: 0, height: 0)
                    .opacity(0)
                    .accessibilityHidden(true)
            }

        }
        .padding(.trailing, 14)
    }

    private var shellThemeBackground: some View {
        shellTheme.spec.makeBackground()
    }

    /// Per-tool tabs, top-aligned with the sidebar columns.
    private var shellToolTabBar: some View {
        HStack(spacing: 6) {
            ForEach(selectedShellTool.tabs, id: \.self) { tab in
                ShellTabButton(
                    title: tab.title,
                    icon: tab.icon,
                    isSelected: selectedShellTab == tab
                ) {
                    selectedShellTab = tab
                }
            }

            Spacer()
        }
        .frame(height: 28)
    }

    private var shellDetail: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                shellDetailHeader
                    .glassCard()

                if showCaptureStatus {
                    CaptureStatusBanner(message: captureStatus, kind: captureStatusKind)
                        .glassCard(padding: 10)
                }

                shellTabContent
            }
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder
    private var shellTabContent: some View {
        switch selectedShellTab {
        case .overview:
            if isFeatureEnabled(selectedShellTool.module) {
                VStack(alignment: .leading, spacing: 12) {
                    primaryPanelSection(selectedShellTool)
                }
                .glassCard()
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    Text("此工具未启用")
                        .font(.headline)
                    Text(shellDisabledHint(for: selectedShellTool.module))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 12)
                .glassCard()
            }
        case .library:
            ScreenshotLibraryPanel(
                items: screenshotLibraryItems,
                onOpen: openLibraryItem,
                onDelete: deleteLibraryItem,
                pngURL: { screenshotLibraryStore.pngURL(for: $0) },
                onRunOCR: screenshotFeatureSettings.editorCapabilities.ocr ? runBackgroundOCR : nil,
                onRunTranslation: screenshotFeatureSettings.editorCapabilities.translation && isTranslationConfigured ? runBackgroundTranslation : nil,
                onUpdateTags: updateLibraryItemTags,
                onCopyText: { text in
                    copyTextToClipboard(text, detail: "Screenshot library copied recognized text to the pasteboard")
                    showStatus("Copied text")
                },
                query: $screenshotLibraryQuery
            )
            .glassCard()
        case .settings:
            shellToolSettings
                .glassCard()
        case .translation:
            TranslationSettingsPanel(
                draft: translationSettingsDraft,
                isConfigured: isTranslationConfigured,
                onSave: saveTranslationSettings,
                onClear: clearTranslationSettings
            )
            .id(translationSettingsPanelIdentity)
            .glassCard()
        }
    }

    private var shellDetailHeader: some View {
        HStack(spacing: 12) {
            Text(selectedShellTool.module.localizedTitle)
                .font(.title2.weight(.semibold))

            let availability = featureAvailability(selectedShellTool.module.featureName)
            if availability.isAvailable == false {
                Text(availability.displayLabel)
                    .font(.caption)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Color.orange.opacity(0.15), in: Capsule())
                    .foregroundStyle(.orange)
            }

            Spacer()

            Toggle("启用", isOn: shellFeatureBinding(for: selectedShellTool.module))
                .toggleStyle(.switch)
                .disabled(featureAvailability(selectedShellTool.module.featureName).isAvailable == false)
        }
    }

    private var shellToolSettings: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("通用")
                .font(.headline)

            Toggle("启用此工具", isOn: shellFeatureBinding(for: selectedShellTool.module))
                .toggleStyle(.switch)
                .disabled(featureAvailability(selectedShellTool.module.featureName).isAvailable == false)

            Toggle("收藏（工具列表显示星标）", isOn: shellFavoriteBinding(for: selectedShellTool.module))
                .toggleStyle(.switch)

            Toggle("在菜单栏面板中显示", isOn: shellPopoverVisibilityBinding(for: selectedShellTool.module))
                .toggleStyle(.switch)

            shellToolSettingsBody
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var shellToolSettingsBody: some View {
        switch selectedShellTool {
        case .screenshot:
            Divider()

            Text("截图设置")
                .font(.headline)

            ScreenshotFeatureSettingsPanel(
                settings: screenshotFeatureSettings,
                onSave: saveScreenshotFeatureSettings
            )
            .id(screenshotFeatureSettingsIdentity)
        case .translation:
            Divider()

            Text("翻译设置")
                .font(.headline)

            TranslationSettingsPanel(
                draft: translationSettingsDraft,
                isConfigured: isTranslationConfigured,
                onSave: saveTranslationSettings,
                onClear: clearTranslationSettings
            )
            .id(translationSettingsPanelIdentity)
        default:
            EmptyView()
        }
    }

    private func shellFeatureBinding(for module: AtlasModule) -> Binding<Bool> {
        Binding(
            get: {
                if toolPlatform.runtimeRegistry.registration(for: module.featureName) != nil {
                    return isToolRunning(module.featureName)
                }
                return enabledFeatures[module.featureName, default: false]
            },
            set: { enabled in
                Task { await setToolEnabled(module.featureName, enabled: enabled) }
            }
        )
    }

    private func shellFavoriteBinding(for module: AtlasModule) -> Binding<Bool> {
        Binding(
            get: { favoriteShellTools.contains(module.featureName) },
            set: { isOn in
                if isOn {
                    favoriteShellTools.insert(module.featureName)
                } else {
                    favoriteShellTools.remove(module.featureName)
                }
                ShellToolPrefs.saveFavorites(favoriteShellTools)
            }
        )
    }

    private func shellPopoverVisibilityBinding(for module: AtlasModule) -> Binding<Bool> {
        Binding(
            get: { popoverHiddenTools.contains(module.featureName) == false },
            set: { isVisible in
                if isVisible {
                    popoverHiddenTools.remove(module.featureName)
                } else {
                    popoverHiddenTools.insert(module.featureName)
                }
                ShellToolPrefs.saveHiddenInPopover(popoverHiddenTools)
            }
        )
    }

    private func shellDisabledHint(for module: AtlasModule) -> String {
        let availability = featureAvailability(module.featureName)
        guard availability.isAvailable else {
            return "当前版本不可用：\(availability.displayLabel)"
        }
        return "使用右上角开关启用「\(module.localizedTitle)」。"
    }

    private static let historyMaxCount = 60

    private func appendHistory(_ history: inout [Double], value: Double) {
        history = Array((history + [value]).suffix(Self.historyMaxCount))
    }

    /// Connects the Pomodoro timer to the Scene System: starting a focus session
    /// activates the "Focus" scene (auto-DND), per the roadmap's cross-cutting
    /// Scene integration.
    private func wirePomodoroToSceneSystem() {
        let paletteStateRef = paletteState
        pomodoroService.onFocusStarted = {
            guard let coordinator = paletteStateRef?.sceneCoordinator else { return }
            guard let focus = coordinator.scenes.first(where: { $0.name == "Focus" }) else { return }
            coordinator.activateScene(id: focus.id, reason: "Pomodoro focus session started")
        }
    }

    /// Screen recording start/stop; keeps the Recording Indicator's screen
    /// flag in sync (its detector can't see our own capture).
    private func toggleScreenRecording() {
        screenRecordingService.onRecordingStateChanged = { [weak recordingIndicatorService] isRecording in
            recordingIndicatorService?.setScreenRecording(isRecording)
        }
        screenRecordingService.onFinished = { url in handleFinishedRecording(url) }
        if screenRecordingService.isRecording {
            screenRecordingService.stop()
        } else {
            startScreenRecordingSelection()
        }
    }

    private func startModules() {
        registerScreenshotSurfaceCleanup()

        // `onAppear` fires every time the menu bar panel opens. Only run this
        // once per launch so the global hotkey + monitoring stay alive while the
        // panel is closed, and the accessibility prompt isn't shown repeatedly.
        guard !Self.didStartModules else { return }
        Self.didStartModules = true

        refreshEntitlement()

        loadScreenshotFeatureSettings()
        loadTranslationSettings()
        loadScreenshotLibrary()
        cleanupScreenshotDragOutput()
        CloudUploadHistoryStore().prune(expiryDays: CloudUploadConfigurationStore().load().historyExpiryDays)
        startHotkeys()
        wirePomodoroToSceneSystem()

        do {
            entitlementState = entitlementService.currentState()
            try AtlasBridge.configureEntitlement(entitlementState.edition)
            let loadedFeatures = try AtlasBridge.listFeatures()
            let storedStates = featureStateStore.loadFeatureStates()
            let managedToolIDs = Set(toolPlatform.runtimeRegistry.registeredToolIDs)
            let bridgeStates = storedStates.merging(
                Dictionary(uniqueKeysWithValues: managedToolIDs.map { ($0, false) })
            ) { _, managed in managed }
            let synchronizedFeatures = try FeatureStateSynchronizer.restore(
                features: loadedFeatures,
                storedStates: bridgeStates,
                isAvailable: { entitlementService.availability(for: $0).isAvailable },
                toggle: AtlasBridge.toggleFeature
            )
            features = entitlementService.applyAvailability(to: synchronizedFeatures)
            enabledFeatures = FeatureStateReducer.enabledMap(from: synchronizedFeatures)
            featureStateStore.saveFeatureStates(enabledFeatures)
            configureSceneRuntime()
            paletteState?.setWindowManagementEnabled(isFeatureEnabled(.windowManager))
            paletteState?.setAudioHubEnabled(isFeatureEnabled(.audioHub))
            paletteState?.setFlowInboxEnabled(isFeatureEnabled(.flowInbox))
            paletteState?.setSceneSystemEnabled(isFeatureEnabled(.sceneSystem))
            paletteState?.setScratchpadEnabled(isFeatureEnabled(.scratchpad))
            syncClipboardFeatureGate()
            loadClipboardHistory()
            if isFeatureEnabled(.sceneSystem) {
                sceneNetworkStatusService.start()
            } else {
                sceneNetworkStatusService.stop()
            }
            tokenBarSummary = isFeatureEnabled(.tokenbar) ? ((try? tokenBarLedger.summary()) ?? .empty) : .empty
            statusText = "Atlas 已就绪"
            if isFeatureEnabled(.aiLoadMonitor) {
                startLocalAILoadRefresh()
            }
            if isFeatureEnabled(.privacy) {
                refreshPrivacyPulse()
            }
            for toolID in managedToolIDs
                where toolInstallStore.isInstalled(toolID) && storedStates[toolID] == true {
                Task { await setToolEnabled(toolID, enabled: true) }
            }
        } catch {
            statusText = "Atlas 功能加载失败"
            showStatus(error.localizedDescription, kind: .error, autoHide: false)
        }
    }

    private func registerScreenshotSurfaceCleanup() {
        toolPlatform.surfaceCoordinator.register(toolID: AtlasModule.screenshot.featureName) {
            gifRecordingSession?.cancel()
            gifRecordingSession = nil
            isRecordingGIF = false
            if screenRecordingService.isRecording {
                screenRecordingService.stop()
            }
            ScreenshotSelectionWindow.dismiss()
            WindowSelectionWindow.dismiss()
            FloatingScreenshotThumbnailWindow.dismiss()
            closeScreenshotEditor()
        }
    }

    private func refreshEntitlement() {
        Task { @MainActor in
            await entitlementService.refresh()
            entitlementState = entitlementService.currentState()
            try? AtlasBridge.configureEntitlement(entitlementState.edition)
            features = entitlementService.applyAvailability(to: features)
        }
    }

    private var screenshotFeatureSettingsIdentity: String {
        ScreenshotSubfeature.allCases
            .map { screenshotFeatureSettings.isEnabled($0) ? "1" : "0" }
            .joined(separator: "")
    }

    private var translationSettingsPanelIdentity: String {
        [
            translationSettingsDraft.endpoint,
            translationSettingsDraft.apiKey,
            translationSettingsDraft.model,
            translationSettingsDraft.targetLanguage,
        ].joined(separator: "\u{1F}")
    }

    private func loadScreenshotFeatureSettings() {
        screenshotFeatureSettings = (
            try? ScreenshotFeatureSettingsStore(
                settingsStore: toolPlatform.settingsStore
            ).load()
        ) ?? .defaultEnabled
    }

    private func saveScreenshotFeatureSettings(_ settings: ScreenshotFeatureSettings) {
        try? ScreenshotFeatureSettingsStore(
            settingsStore: toolPlatform.settingsStore
        ).save(settings)
        loadScreenshotFeatureSettings()
        showStatus("Screenshot feature settings saved")
    }

    private func loadTranslationSettings() {
        translationSettingsDraft = translationConfigurationStore.settingsDraft()
        isTranslationConfigured = translationConfigurationStore.httpConfig() != nil
    }

    private func saveTranslationSettings(_ draft: ScreenshotTranslationSettingsDraft) {
        translationConfigurationStore.save(draft)
        loadTranslationSettings()
        showStatus(isTranslationConfigured ? "Translation settings saved" : "Translation endpoint is invalid", kind: isTranslationConfigured ? .success : .error)
    }

    private func clearTranslationSettings() {
        translationConfigurationStore.clear()
        loadTranslationSettings()
        showStatus("Translation settings cleared")
    }

    private func startHotkeys() {
        hotkeyService.requestAccessibilityIfNeeded()
        hotkeyService.onAreaCapture = { [self] in showSelectionWindow() }
        hotkeyService.start()
        paletteState?.setActions(
            onScreenshot: { self.showSelectionWindow() },
            onScreenRecording: { self.toggleScreenRecording() },
            isSystemUtilitiesEnabled: { isFeatureEnabled(.systemUtilities) },
            onToggleKeepAwake: toggleKeepAwake,
            onTogglePresentationMode: togglePresentationMode,
            onOpenHandMirror: openHandMirror,
            onRefreshDisplays: refreshDisplays
        )

        if let controller = paletteState?.controller {
            controller.screenshotLibraryViewBuilder = {
                AnyView(
                    CommandPaletteScreenshotLibraryView(
                        store: self.screenshotLibraryStore,
                        onOpen: { item in
                            self.openLibraryItem(item)
                            controller.hide()
                        },
                        onDelete: { self.deleteLibraryItem($0) },
                        onRunOCR: self.screenshotFeatureSettings.editorCapabilities.ocr ? { self.runBackgroundOCR() } : nil,
                        onRunTranslation: self.screenshotFeatureSettings.editorCapabilities.translation && self.isTranslationConfigured ? { self.runBackgroundTranslation() } : nil,
                        onUpdateTags: { self.updateLibraryItemTags($0, tags: $1) },
                        onCopyText: { text in
                            self.copyTextToClipboard(text, detail: "Command palette screenshot library copied text to the pasteboard")
                            self.showStatus("Copied text")
                        }
                    )
                )
            }

            controller.portLookupViewBuilder = {
                AnyView(
                    MonitoringPortsPanel()
                )
            }

            controller.windowPickerViewBuilder = {
                let windows = (try? AtlasBridge.listCapturableWindows()) ?? []
                return AnyView(
                    WindowSelectionView(
                        windows: windows,
                        onCancel: {
                            controller.hide()
                        },
                        onSelect: { window in
                            self.captureWindow(window)
                            controller.hide()
                        }
                    )
                )
            }

            controller.workspaceViewBuilder = {
                AnyView(
                    WorkspacePanel(
                        model: workspacePanelModel()
                    )
                )
            }

            controller.tokenBarViewBuilder = {
                AnyView(TokenBarPanel(summary: tokenBarSummary))
            }

            controller.audioHubViewBuilder = {
                guard let audioHubService = self.audioHubService,
                      let bluetoothQuickActionsService = self.bluetoothQuickActionsService else {
                    return AnyView(Text("Audio Hub").padding())
                }
                return AnyView(
                    AudioHubPanel(
                        service: audioHubService,
                        bluetoothService: bluetoothQuickActionsService,
                        onManualAudioOverride: {
                            self.sceneCoordinator?.noteManualActionOverride("apply-audio-preset")
                        }
                    )
                    .padding()
                )
            }

            controller.flowInboxViewBuilder = {
                AnyView(
                    FlowInboxPanel(
                        store: self.flowInboxStore,
                        clipboardStore: self.clipboardHistoryStore,
                        screenshotStore: self.screenshotLibraryStore,
                        scratchpadStore: self.scratchpadStore,
                        behaviorRules: self.sceneCoordinator?.resolvedScene?.behaviorRules ?? .default,
                        skillStore: SkillStore(),
                        makeSkillRunner: SkillRuntimeFactory.makeDefaultRunner,
                        onOpenCommandPalette: { item in
                            self.showStatus("Opening commands for \(item.title)")
                            controller.hide()
                            DispatchQueue.main.async {
                                controller.show()
                            }
                        },
                        onShowStatus: { message in self.showStatus(message) }
                    )
                    .padding()
                )
            }

            controller.textToolboxViewBuilder = {
                AnyView(TextToolboxView())
            }

            controller.sceneEditorViewBuilder = {
                guard let sceneCoordinator = self.sceneCoordinator else {
                    return AnyView(Text("Scene Editor").padding())
                }
                return AnyView(SceneEditorView(coordinator: sceneCoordinator))
            }

            controller.sceneDiagnosticsViewBuilder = {
                guard let sceneCoordinator = self.sceneCoordinator else {
                    return AnyView(Text("Scene Diagnostics").padding())
                }
                return AnyView(SceneDiagnosticsView(coordinator: sceneCoordinator))
            }

            controller.scratchpadViewBuilder = { noteID in
                AnyView(
                    ScratchpadPanel(
                        store: self.scratchpadStore,
                        summarizer: self.scratchpadSummarizer,
                        initialSelectedNoteID: noteID
                    )
                )
            }
        }

        paletteState?.setWorkspaceActions(
            onSaveCurrent: saveCurrentWorkspaceFromPalette,
            onRestore: restoreWorkspaceFromPalette
        )
    }

    private func stopModules() {
        hotkeyService.stop()
        sceneCoordinator?.stop()
        sceneNetworkStatusService.stop()
        localAILoadRefreshService.stop()
        do {
            try AtlasBridge.stopMonitoring()
        } catch {
            showStatus(error.localizedDescription, kind: .error, autoHide: false)
        }
    }

    private func handleFeatureChange(_ feature: String, enabled: Bool) {
        guard featureAvailability(feature).isAvailable else {
            enabledFeatures[feature] = false
            showStatus("\(featureTitle(feature)) is unavailable: \(featureAvailability(feature).displayLabel)", kind: .error)
            return
        }

        do {
            let changed = try AtlasBridge.toggleFeature(name: feature, enabled: enabled)
            guard changed else {
                enabledFeatures[feature] = FeatureStateReducer.rolledBackValue(forRequestedEnabled: enabled)
                showStatus("Unknown feature: \(feature)", kind: .error, autoHide: false)
                return
            }

            enabledFeatures[feature] = enabled
            featureStateStore.saveFeatureStates(enabledFeatures)
            refreshFeature(feature, enabled: enabled)
        } catch {
            enabledFeatures[feature] = FeatureStateReducer.rolledBackValue(forRequestedEnabled: enabled)
            showStatus(error.localizedDescription, kind: .error, autoHide: false)
        }
    }

    private func refreshFeature(_ feature: String, enabled: Bool) {
        features = entitlementService.applyAvailability(
            to: FeatureStateReducer.refreshedFeatures(features, featureName: feature, enabled: enabled)
        )
        let affectsSceneRuntime = [
            AtlasModule.audioHub.featureName,
            AtlasModule.automation.featureName,
            AtlasModule.scratchpad.featureName,
            AtlasModule.skills.featureName,
            AtlasModule.systemUtilities.featureName,
        ].contains(feature)
        defer {
            if affectsSceneRuntime {
                configureSceneRuntime()
            }
        }

        if feature == AtlasModule.windowManager.featureName {
            paletteState?.setWindowManagementEnabled(enabled)
            return
        }

        if feature == AtlasModule.audioHub.featureName {
            paletteState?.setAudioHubEnabled(enabled)
            return
        }

        if feature == AtlasModule.flowInbox.featureName {
            paletteState?.setFlowInboxEnabled(enabled)
            return
        }

        if feature == AtlasModule.sceneSystem.featureName {
            configureSceneRuntime()
            paletteState?.setSceneSystemEnabled(enabled)
            if enabled {
                sceneNetworkStatusService.start()
            } else {
                sceneNetworkStatusService.stop()
            }
            return
        }

        if feature == AtlasModule.tokenbar.featureName {
            tokenBarSummary = enabled ? ((try? tokenBarLedger.summary()) ?? .empty) : .empty
            return
        }

        if feature == AtlasModule.scratchpad.featureName {
            paletteState?.setScratchpadEnabled(enabled)
            return
        }

        if feature == AtlasModule.clipboard.featureName {
            syncClipboardFeatureGate()
            loadClipboardHistory()
            refreshPrivacyPulseIfVisible()
            return
        }

        if feature == AtlasModule.privacy.featureName {
            if enabled {
                refreshPrivacyPulse()
            } else {
                privacyPulseSnapshot = PrivacyPulseSnapshot(statuses: [:], events: [])
            }
            return
        }

        if feature == AtlasModule.aiLoadMonitor.featureName {
            if enabled {
                startLocalAILoadRefresh()
            } else {
                localAILoadRefreshService.stop()
                localAILoadSnapshot = .empty
            }
            return
        }

        if feature == AtlasModule.networkMonitor.featureName {
            if enabled { networkMonitorService.startAutoRefresh() } else { networkMonitorService.stopAutoRefresh() }
            return
        }

        if feature == AtlasModule.appAudio.featureName {
            if enabled { appAudioService.refresh() }
            return
        }

        if feature == AtlasModule.fnKey.featureName {
            if enabled { fnKeyService.refresh() }
            return
        }

        if feature == AtlasModule.totp.featureName {
            if enabled { totpService.reload() }
            return
        }

        if feature == AtlasModule.pomodoro.featureName {
            if !enabled { pomodoroService.reset() }
            return
        }

        if feature == AtlasModule.textExpansion.featureName {
            if !enabled { textExpansionService.stopMonitoring() }
            return
        }

        if feature == AtlasModule.hosts.featureName {
            if enabled { hostsService.reload() }
            return
        }

        if feature == AtlasModule.calendar.featureName {
            if enabled { calendarService.requestAccessIfNeeded() }
            return
        }

        guard feature == AtlasModule.monitoring.featureName else { return }
    }

    private func handleWindowGridResult(_ result: WindowGridSelectionResult) {
        switch result {
        case .performed:
            showStatus("Moved frontmost window")
        case .failed:
            showStatus("No active window to move", kind: .error)
        case .featureDisabled:
            showStatus("Window Manager is disabled", kind: .error)
        case .permissionRequired:
            showStatus("Accessibility permission is required", kind: .error)
        }
    }

    private func workspacePanelModel() -> WorkspacePanelModel {
        WorkspacePanelModel(
            store: workspaceStore,
            service: workspaceService,
            permissionChecker: windowPermissionChecker,
            isFeatureEnabled: { isFeatureEnabled(.windowManager) }
        )
    }

    private func saveCurrentWorkspaceFromPalette() {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        let name = "Workspace \(formatter.string(from: Date()))"
        let model = workspacePanelModel()

        do {
            try model.saveCurrentLayout(named: name)
            showStatus(model.statusMessage, kind: workspaceStatusKind(for: model))
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func restoreWorkspaceFromPalette(_ workspace: Workspace) {
        let model = workspacePanelModel()

        do {
            try model.restore(workspace)
            showStatus(model.statusMessage, kind: workspaceStatusKind(for: model))
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func workspaceStatusKind(for model: WorkspacePanelModel) -> CaptureStatusKind {
        if !model.restoreIssues.isEmpty {
            return .error
        }

        switch model.statusMessage {
        case "Window Manager is disabled",
             "Accessibility permission is required",
             "Workspace name is required":
            return .error
        default:
            return .success
        }
    }

    private func toggleKeepAwake() {
        sceneCoordinator?.noteManualActionOverride("toggle-keep-awake")
        if keepAwakeService.status == .running {
            keepAwakeService.stop()
            showStatus("Keep awake stopped")
            return
        }

        do {
            try keepAwakeService.start()
            showStatus("Keep awake started")
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func togglePresentationMode() {
        sceneCoordinator?.noteManualActionOverride("toggle-presentation-mode")
        if presentationModeService.status == .running {
            presentationModeService.stop()
            showStatus("Presentation mode stopped")
            return
        }

        do {
            try presentationModeService.start()
            showStatus("Presentation mode started")
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func openHandMirror() {
        Task {
            if await handMirrorService.prepareForPreview() {
                isShowingHandMirror = true
            } else {
                showStatus("Camera permission is required", kind: .error)
            }
        }
    }

    private func refreshDisplays() {
        do {
            try displayControlService.refreshDisplays()
            showStatus("Display capabilities refreshed")
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func loadClipboardHistory() {
        clipboardHistoryItems = clipboardHistoryStore.items()
    }

    private func copyClipboardHistoryText(_ text: String) {
        copyTextToClipboard(text, detail: "Clipboard history copied text to the pasteboard")
        showStatus("Copied clipboard item")
    }

    private func deleteClipboardHistoryItem(_ id: UUID) {
        clipboardHistoryStore.delete(id: id)
        loadClipboardHistory()
        showStatus("Clipboard item deleted")
    }

    private func clearClipboardHistory() {
        clipboardHistoryStore.clear()
        loadClipboardHistory()
        showStatus("Clipboard history cleared")
    }

    private func syncClipboardFeatureGate() {
        paletteState?.setClipboardHistoryEnabled(isFeatureEnabled(.clipboard))
        paletteState?.setClipboardHistoryChangedHandler {
            self.loadClipboardHistory()
        }
    }

    private func configureSceneRuntime() {
        guard let sceneCoordinator else { return }
        let isSystemUtilitiesEnabled = isFeatureEnabled(.systemUtilities)
        let isAudioHubEnabled = isFeatureEnabled(.audioHub)
        let isScratchpadEnabled = isFeatureEnabled(.scratchpad)
        sceneCoordinator.configure(
            runtimeContext: SceneRuntimeContext(
                toggleKeepAwake: isSystemUtilitiesEnabled ? toggleKeepAwakeForScene : nil,
                togglePresentationMode: isSystemUtilitiesEnabled ? togglePresentationModeForScene : nil,
                openHandMirror: isSystemUtilitiesEnabled ? openHandMirrorForScene : nil,
                refreshDisplays: isSystemUtilitiesEnabled ? refreshDisplaysForScene : nil,
                applyAudioPreset: isAudioHubEnabled ? { title in
                    audioHubService?.applyPreset(named: title)
                } : nil,
                runAutomation: isFeatureEnabled(.automation) ? { command in
                    await SystemAutomationProcessRunner().run(command)
                } : nil,
                runSkillNamed: isFeatureEnabled(.skills) ? { title in
                    let store = SkillStore()
                    guard let skill = store.skills().first(where: { $0.title.caseInsensitiveCompare(title) == .orderedSame }) else {
                        return false
                    }
                    do {
                        _ = try await SkillRuntimeFactory.makeDefaultRunner().run(skill)
                        return true
                    } catch {
                        return false
                    }
                } : nil,
                saveTextToScratchpad: isScratchpadEnabled ? { title, body in
                    try? scratchpadStore.create(ScratchpadDraft(title: title, markdown: body)).id
                } : nil,
                deleteScratchpadNote: isScratchpadEnabled ? { noteID in
                    try? scratchpadStore.delete(id: noteID)
                } : nil,
                registerSceneHotkey: { keyCode, modifiers, handler in
                    hotkeyService.register(
                        keyCode: keyCode,
                        modifiers: NSEvent.ModifierFlags(rawValue: modifiers),
                        handler: handler
                    )
                },
                unregisterSceneHotkey: { keyCode, modifiers in
                    hotkeyService.unregister(
                        keyCode: keyCode,
                        modifiers: NSEvent.ModifierFlags(rawValue: modifiers)
                    )
                },
                currentAudioDeviceNames: isAudioHubEnabled ? {
                    audioHubService?.currentDeviceNames ?? []
                } : nil,
                currentBluetoothDeviceNames: isAudioHubEnabled ? {
                    bluetoothQuickActionsService?.connectedDeviceNames ?? []
                } : nil,
                currentNetworkTriggerTokens: {
                    sceneNetworkStatusService.triggerTokens
                },
                currentDisplayTriggerTokens: {
                    currentDisplayTriggerTokens()
                },
                currentPowerStateTriggerTokens: {
                    currentPowerStateTriggerTokens()
                },
                currentIdleSeconds: {
                    CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .null)
                },
                currentKeepAwakeActive: {
                    keepAwakeService.status == .running
                },
                currentPresentationModeActive: {
                    presentationModeService.status == .running
                },
                currentAudioRoute: isAudioHubEnabled ? {
                    SceneAudioRoute(
                        outputDeviceID: audioHubService?.defaultOutputDeviceID,
                        inputDeviceID: audioHubService?.defaultInputDeviceID
                    )
                } : nil,
                restoreAudioRoute: isAudioHubEnabled ? { route in
                    if let outputDeviceID = route.outputDeviceID {
                        audioHubService?.setDefaultOutputDevice(outputDeviceID)
                    }
                    if let inputDeviceID = route.inputDeviceID {
                        audioHubService?.setDefaultInputDevice(inputDeviceID)
                    }
                    audioHubService?.refresh()
                } : nil,
                availableAudioPresetTitles: isAudioHubEnabled ? {
                    audioHubService?.presets.map(\.title) ?? []
                } : nil,
                availableSkillTitles: {
                    SkillStore().skills().map(\.title)
                },
                currentCameraPermissionState: {
                    handMirrorService.permissionState
                },
                moduleSnapshots: {
                    sceneModuleSnapshots()
                }
            )
        )
    }

    private func sceneModules() -> [AnySceneControllableModule] {
        [
            AnySceneControllableModule(
                AudioHubSceneModule(
                    isEnabled: isFeatureEnabled(.audioHub),
                    service: audioHubService
                )
            ),
            AnySceneControllableModule(
                FlowInboxSceneModule(
                    isEnabled: isFeatureEnabled(.flowInbox)
                )
            ),
            AnySceneControllableModule(
                SystemUtilitiesSceneModule(
                    isEnabled: isFeatureEnabled(.systemUtilities),
                    keepAwakeStatus: keepAwakeService.status,
                    presentationStatus: presentationModeService.status
                )
            ),
            AnySceneControllableModule(
                ScratchpadSceneModule(
                    isEnabled: isFeatureEnabled(.scratchpad)
                )
            ),
        ]
    }

    private func sceneModuleSnapshots() -> [SceneModuleCapabilitySnapshot] {
        sceneModules()
            .filter(\.isSceneControllable)
            .map { $0.capabilitySnapshot() }
    }

    private func currentDisplayTriggerTokens() -> [String] {
        var tokens = NSScreen.screens.compactMap(\.localizedName)
        tokens.append(NSScreen.screens.count > 1 ? "multiple-displays" : "single-display")
        return Array(Set(tokens)).sorted()
    }

    private func currentPowerStateTriggerTokens() -> [String] {
        var tokens: [String] = []

        if ProcessInfo.processInfo.isLowPowerModeEnabled {
            tokens.append("low-power")
        }

        guard let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),
              let sources = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef],
              let source = sources.first,
              let description = IOPSGetPowerSourceDescription(info, source)?.takeUnretainedValue() as? [String: Any] else {
            if tokens.isEmpty {
                tokens.append("ac")
            }
            return Array(Set(tokens)).sorted()
        }

        let isCharging = description[kIOPSIsChargingKey as String] as? Bool ?? false
        let powerSourceState = (description[kIOPSPowerSourceStateKey as String] as? String) ?? ""
        let currentCapacity = description[kIOPSCurrentCapacityKey as String] as? Double
        let maxCapacity = description[kIOPSMaxCapacityKey as String] as? Double

        if isCharging {
            tokens.append("charging")
            tokens.append("ac")
        } else if powerSourceState == kIOPSBatteryPowerValue {
            tokens.append("battery")
        } else {
            tokens.append("ac")
        }

        if let currentCapacity, let maxCapacity, maxCapacity > 0, (currentCapacity / maxCapacity) <= 0.2 {
            tokens.append("low-battery")
        }

        return Array(Set(tokens)).sorted()
    }

    private func revealOnDemandSceneModule(_ moduleID: SceneModuleID) {
        revealedOnDemandSceneID = sceneCoordinator?.activeSceneID
        revealedOnDemandSceneModules.insert(moduleID)
    }

    private func toggleKeepAwakeForScene() {
        if keepAwakeService.status == .running {
            keepAwakeService.stop()
            return
        }
        try? keepAwakeService.start()
    }

    private func togglePresentationModeForScene() {
        if presentationModeService.status == .running {
            presentationModeService.stop()
            return
        }
        try? presentationModeService.start()
    }

    private func openHandMirrorForScene() {
        Task {
            if await handMirrorService.prepareForPreview() {
                isShowingHandMirror = true
            }
        }
    }

    private func refreshDisplaysForScene() {
        _ = try? displayControlService.refreshDisplays()
    }

    private func startLocalAILoadRefresh() {
        localAILoadRefreshService.start { snapshot in
            DispatchQueue.main.async {
                localAILoadSnapshot = snapshot
            }
        }
    }

    private func isFeatureEnabled(_ module: AtlasModule) -> Bool {
        featureAvailability(module.featureName).isAvailable && enabledFeatures[module.featureName, default: false]
    }

    private func orderedPrimarySections() -> [ToolSection] {
        orderedPrimarySectionsUnfiltered().filter {
            toolInstallStore.isInstalled($0.module.featureName)
                && popoverHiddenTools.contains($0.module.featureName) == false
        }
    }

    private func orderedPrimarySectionsUnfiltered() -> [ToolSection] {
        let baseOrder: [ToolSection] = [
            .sceneCenter,
            .audioHub,
            .flowInbox,
            .screenshot,
            .monitoring,
            .clipboard,
            .privacy,
            .aiLoad,
            .scratchpad,
            .systemUtilities,
            .tokenBar,
            .windowManager,
            .colorPicker,
            .ddcControl,
            .calendar,
            .networkMonitor,
            .appAudio,
            .fnKey,
            .totp,
            .pomodoro,
            .subtitles,
            .textExpansion,
            .hosts,
            .browserRouter,
            .envManager,
            .diskUsage,
            .proxy,
            .rss,
            .quickSwitches,
            .chapterMarker,
            .appCleaner,
            .aspectGuide,
            .dragShelf,
            .batteryHealth,
            .watermark,
            .obsControl,
            .teleprompter,
            .webWallpaper,
            .keyboardDisplay,
            .scrollSmoothing,
            .gifProcessing,
            .altTab,
            .colorSampler,
            .recordingIndicator,
            .soundFeedback,
            .keyboardSounds,
            .audioMeter,
            .audioRecording,
            .lanTransfer,
            .translation,
            .bluetoothBattery,
            .noiseGate,
            .packetMonitor,
            .nowPlaying,
            .liveCaption,
            .notch,
            .transcription,
            .recordingEditor,
            .scripting,
        ]

        guard isFeatureEnabled(.sceneSystem), let sceneCoordinator else {
            return baseOrder
        }

        let defaultIndex = Dictionary(uniqueKeysWithValues: baseOrder.enumerated().map { ($1, $0) })
        return baseOrder.sorted { lhs, rhs in
            let lhsPriority = scenePanelOrder(for: lhs, coordinator: sceneCoordinator) ?? (100 + (defaultIndex[lhs] ?? 0))
            let rhsPriority = scenePanelOrder(for: rhs, coordinator: sceneCoordinator) ?? (100 + (defaultIndex[rhs] ?? 0))
            if lhsPriority == rhsPriority {
                return (defaultIndex[lhs] ?? 0) < (defaultIndex[rhs] ?? 0)
            }
            return lhsPriority < rhsPriority
        }
    }

    private func scenePanelOrder(for section: ToolSection, coordinator: SceneCoordinator) -> Int? {
        switch section {
        case .sceneCenter:
            return -1
        case .audioHub:
            return coordinator.override(for: .audioHub)?.panelOrder
        case .flowInbox:
            return coordinator.override(for: .flowInbox)?.panelOrder
        case .screenshot:
            return coordinator.override(for: .screenshot)?.panelOrder
        case .monitoring:
            return coordinator.override(for: .monitoring)?.panelOrder
        case .clipboard:
            return coordinator.override(for: .clipboard)?.panelOrder
        case .privacy:
            return coordinator.override(for: .privacy)?.panelOrder
        case .aiLoad:
            return coordinator.override(for: .aiLoadMonitor)?.panelOrder
        case .scratchpad:
            return coordinator.override(for: .scratchpad)?.panelOrder
        case .systemUtilities:
            return coordinator.override(for: .systemUtilities)?.panelOrder
        case .tokenBar:
            return coordinator.override(for: .tokenbar)?.panelOrder
        case .windowManager:
            return coordinator.override(for: .windowManager)?.panelOrder
        case .colorPicker, .ddcControl, .calendar, .networkMonitor, .appAudio, .fnKey, .totp, .pomodoro, .subtitles, .textExpansion, .hosts, .browserRouter, .envManager, .diskUsage, .proxy, .rss, .quickSwitches, .chapterMarker, .appCleaner, .aspectGuide, .dragShelf, .batteryHealth, .watermark, .obsControl, .teleprompter, .webWallpaper, .keyboardDisplay, .scrollSmoothing, .gifProcessing, .altTab, .colorSampler, .recordingIndicator, .soundFeedback, .keyboardSounds, .audioMeter, .audioRecording, .lanTransfer, .translation, .bluetoothBattery, .noiseGate, .packetMonitor, .nowPlaying, .liveCaption, .notch, .transcription, .recordingEditor, .scripting:
            return nil
        }
    }

    private func isSceneModuleVisible(_ sceneModuleID: SceneModuleID) -> Bool {
        guard isFeatureEnabled(.sceneSystem), let sceneCoordinator else {
            return true
        }
        guard let override = sceneCoordinator.override(for: sceneModuleID) else {
            return true
        }
        guard override.visibility != .hidden, override.state != .disabled else {
            return false
        }
        if override.state == .onDemand {
            let isRevealedForActiveScene = revealedOnDemandSceneID == sceneCoordinator.activeSceneID
                && revealedOnDemandSceneModules.contains(sceneModuleID)
            return override.visibility == .promoted || isRevealedForActiveScene
        }
        return true
    }

    @ViewBuilder
    private func primaryPanelSection(_ section: ToolSection) -> some View {
        switch section {
        case .sceneCenter:
            if isFeatureEnabled(.sceneSystem), let sceneCoordinator {
                SceneCenterPanel(
                    coordinator: sceneCoordinator,
                    onOpenEditor: { isShowingSceneEditor = true },
                    onOpenDiagnostics: { isShowingSceneDiagnostics = true },
                    onRevealModule: revealOnDemandSceneModule
                )

                Divider()
            }
        case .audioHub:
            if isFeatureEnabled(.audioHub),
               isSceneModuleVisible(.audioHub),
               let audioHubService,
               let bluetoothQuickActionsService {
                AudioHubPanel(
                    service: audioHubService,
                    bluetoothService: bluetoothQuickActionsService,
                    onManualAudioOverride: {
                        sceneCoordinator?.noteManualActionOverride("apply-audio-preset")
                    }
                )

                Divider()
            }
        case .flowInbox:
            if isFeatureEnabled(.flowInbox), isSceneModuleVisible(.flowInbox) {
                FlowInboxPanel(
                    store: flowInboxStore,
                    clipboardStore: clipboardHistoryStore,
                    screenshotStore: screenshotLibraryStore,
                    scratchpadStore: scratchpadStore,
                    behaviorRules: sceneCoordinator?.resolvedScene?.behaviorRules ?? .default,
                    skillStore: SkillStore(),
                    makeSkillRunner: SkillRuntimeFactory.makeDefaultRunner,
                    onOpenCommandPalette: { item in
                        showStatus("Opening commands for \(item.title)")
                        paletteState?.controller.show()
                    },
                    onShowStatus: { message in showStatus(message) }
                )

                Divider()
            }
        case .screenshot:
            if isFeatureEnabled(.screenshot), isSceneModuleVisible(.screenshot) {
                ScreenshotPanel(
                    isScreenRecording: screenRecordingService.isRecording,
                    isGIFRecording: isRecordingGIF,
                    onScreenshot: showSelectionWindow,
                    onScrollingScreenshot: startScrollingWindowCapture,
                    onToggleScreenRecording: toggleScreenRecording,
                    onToggleGIFRecording: toggleGIFRecording
                )

                if let recordingError = screenRecordingService.errorMessage {
                    Text(recordingError)
                        .font(.caption)
                        .foregroundColor(.orange)
                }

                ScreenshotCaptureSettingsView()

                Divider()
            }
        case .monitoring:
            if isFeatureEnabled(.monitoring), isSceneModuleVisible(.monitoring) {
                MonitoringPanel(
                    snapshot: snapshot,
                    cpuHistory: cpuHistory,
                    memoryHistory: memoryHistory
                )

                Divider()
            }
        case .clipboard:
            if isFeatureEnabled(.clipboard), isSceneModuleVisible(.clipboard) {
                ClipboardHistoryPanel(
                    items: clipboardHistoryItems,
                    onCopyText: copyClipboardHistoryText,
                    onDelete: deleteClipboardHistoryItem,
                    onClear: clearClipboardHistory,
                    query: $clipboardHistoryQuery
                )

                Divider()
            }
        case .privacy:
            if isFeatureEnabled(.privacy), isSceneModuleVisible(.privacy) {
                PrivacyPulsePanel(
                    snapshot: privacyPulseSnapshot,
                    onRefresh: refreshPrivacyPulse
                )

                Divider()
            }
        case .aiLoad:
            if isFeatureEnabled(.aiLoadMonitor), isSceneModuleVisible(.aiLoadMonitor) {
                LocalAILoadPanel(snapshot: localAILoadSnapshot)

                Divider()
            }
        case .scratchpad:
            if isFeatureEnabled(.scratchpad), isSceneModuleVisible(.scratchpad) {
                ScratchpadPanel(
                    store: scratchpadStore,
                    summarizer: scratchpadSummarizer
                )

                Divider()
            }
        case .systemUtilities:
            if isFeatureEnabled(.systemUtilities), isSceneModuleVisible(.systemUtilities) {
                SystemUtilitiesPanel(
                    model: SystemUtilitiesPanelModel(
                        state: SystemUtilitiesState(
                            keepAwake: keepAwakeService.status,
                            presentationMode: presentationModeService.status,
                            cameraPermission: handMirrorService.permissionState,
                            displays: displayControlService.displays
                        ),
                        onToggleKeepAwake: toggleKeepAwake,
                        onTogglePresentationMode: togglePresentationMode,
                        onOpenHandMirror: openHandMirror,
                        onRefreshDisplays: refreshDisplays
                    )
                )

                Divider()
            }
        case .tokenBar:
            if isFeatureEnabled(.tokenbar), isSceneModuleVisible(.tokenbar) {
                TokenBarPanel(summary: tokenBarSummary)

                Divider()
            }
        case .windowManager:
            if isFeatureEnabled(.windowManager), isSceneModuleVisible(.windowManager) {
                WindowGridPanel(
                    model: WindowGridPanelModel(
                        windowManager: windowManager,
                        permissionChecker: windowPermissionChecker,
                        isFeatureEnabled: { isFeatureEnabled(.windowManager) }
                    ),
                    onResult: handleWindowGridResult
                )

                Divider()

                WorkspacePanel(
                    model: workspacePanelModel()
                )

                Divider()
            }
        case .colorPicker:
            if isFeatureEnabled(.colorPicker) {
                ColorPickerPanel(service: colorPickerService)
                Divider()
            }
        case .ddcControl:
            if isFeatureEnabled(.ddcControl) {
                DDCPanel(service: displayControlService)
                Divider()
            }
        case .calendar:
            if isFeatureEnabled(.calendar) {
                CalendarPanel(service: calendarService)
                Divider()
            }
        case .networkMonitor:
            if isFeatureEnabled(.networkMonitor) {
                NetworkMonitorPanel(service: networkMonitorService)
                Divider()
            }
        case .appAudio:
            if isFeatureEnabled(.appAudio) {
                AppAudioPanel(service: appAudioService)
                Divider()
            }
        case .fnKey:
            if isFeatureEnabled(.fnKey) {
                FnKeyPanel(service: fnKeyService)
                Divider()
            }
        case .totp:
            if isFeatureEnabled(.totp) {
                TOTPPanel(service: totpService)
                Divider()
            }
        case .pomodoro:
            if isFeatureEnabled(.pomodoro) {
                PomodoroPanel(service: pomodoroService)
                Divider()
            }
        case .subtitles:
            if isFeatureEnabled(.subtitles) {
                SubtitlePanel(service: subtitleService)
                Divider()
            }
        case .textExpansion:
            if isFeatureEnabled(.textExpansion) {
                TextExpansionPanel(service: textExpansionService)
                Divider()
            }
        case .hosts:
            if isFeatureEnabled(.hosts) {
                HostsPanel(service: hostsService)
                Divider()
            }
        case .browserRouter:
            if isFeatureEnabled(.browserRouter) {
                BrowserRouterPanel(service: browserRouterService)
                Divider()
            }
        case .envManager:
            if isFeatureEnabled(.envManager) {
                EnvPanel(service: envService)
                Divider()
            }
        case .diskUsage:
            if isFeatureEnabled(.diskUsage) {
                DiskUsagePanel(service: diskUsageService)
                Divider()
            }
        case .proxy:
            if isFeatureEnabled(.proxy) {
                ProxyPanel(service: proxyService)
                Divider()
            }
        case .rss:
            if isFeatureEnabled(.rss) {
                RSSPanel(service: rssService)
                Divider()
            }
        case .quickSwitches:
            if isFeatureEnabled(.quickSwitches) {
                QuickSwitchPanel(service: quickSwitchService)
                Divider()
            }
        case .chapterMarker:
            if isFeatureEnabled(.chapterMarker) {
                ChapterPanel(service: chapterService)
                Divider()
            }
        case .appCleaner:
            if isFeatureEnabled(.appCleaner) {
                AppCleanerPanel(service: appCleanerService)
                Divider()
            }
        case .aspectGuide:
            if isFeatureEnabled(.aspectGuide) {
                AspectGuidePanel(service: aspectGuideService)
                Divider()
            }
        case .dragShelf:
            if isFeatureEnabled(.dragShelf) {
                DragShelfPanel(service: dragShelfService)
                Divider()
            }
        case .batteryHealth:
            if isFeatureEnabled(.batteryHealth) {
                BatteryHealthPanel(service: batteryHealthService)
                Divider()
            }
        case .watermark:
            if isFeatureEnabled(.watermark) {
                WatermarkPanel(service: watermarkService)
                Divider()
            }
        case .obsControl:
            if isFeatureEnabled(.obsControl) {
                OBSPanel(service: obsService)
                Divider()
            }
        case .teleprompter:
            if isFeatureEnabled(.teleprompter) {
                TeleprompterPanel(service: teleprompterService)
                Divider()
            }
        case .webWallpaper:
            if isFeatureEnabled(.webWallpaper) {
                WebWallpaperPanel(service: webWallpaperService)
                Divider()
            }
        case .keyboardDisplay:
            if isFeatureEnabled(.keyboardDisplay) {
                KeyboardDisplayPanel(service: keyboardDisplayService)
                Divider()
            }
        case .scrollSmoothing:
            if isFeatureEnabled(.scrollSmoothing) {
                ScrollSmoothingPanel(service: scrollSmoothingService)
                Divider()
            }
        case .gifProcessing:
            if isFeatureEnabled(.gifProcessing) {
                GIFProcessingPanel(service: gifProcessingService)
                Divider()
            }
        case .altTab:
            if isFeatureEnabled(.altTab) {
                AltTabPanel(service: altTabService)
                Divider()
            }
        case .colorSampler:
            if isFeatureEnabled(.colorSampler) {
                ColorSamplerPanel(service: colorSamplerService)
                Divider()
            }
        case .recordingIndicator:
            if isFeatureEnabled(.recordingIndicator) {
                RecordingIndicatorPanel(service: recordingIndicatorService)
                Divider()
            }
        case .soundFeedback:
            if isFeatureEnabled(.soundFeedback) {
                SoundFeedbackPanel(service: soundFeedbackService)
                Divider()
            }
        case .keyboardSounds:
            if isFeatureEnabled(.keyboardSounds) {
                KeyboardSoundPanel(service: keyboardSoundService)
                Divider()
            }
        case .audioMeter:
            if isFeatureEnabled(.audioMeter) {
                AudioMeterPanel(service: audioMeterService)
                Divider()
            }
        case .audioRecording:
            if isFeatureEnabled(.audioRecording) {
                AudioRecordingPanel(service: audioRecordingService)
                Divider()
            }
        case .lanTransfer:
            if isFeatureEnabled(.lanTransfer) {
                LANTransferPanel(service: lanTransferService)
                Divider()
            }
        case .translation:
            if isFeatureEnabled(.translation) {
                TranslationPopupPanel(service: translationPopupService)
                Divider()
            }
        case .bluetoothBattery:
            if isFeatureEnabled(.bluetoothBattery) {
                BluetoothBatteryPanel(service: bluetoothBatteryService)
                Divider()
            }
        case .noiseGate:
            if isFeatureEnabled(.noiseGate) {
                NoiseGatePanel(service: noiseGateService)
                Divider()
            }
        case .packetMonitor:
            if isFeatureEnabled(.packetMonitor) {
                PacketMonitorPanel(service: packetMonitorService)
                Divider()
            }
        case .nowPlaying:
            if isFeatureEnabled(.nowPlaying) {
                NowPlayingPanel(service: nowPlayingService)
                Divider()
            }
        case .liveCaption:
            if isFeatureEnabled(.liveCaption) {
                LiveCaptionPanel(service: liveCaptionService)
                Divider()
            }
        case .notch:
            if isFeatureEnabled(.notch) {
                NotchPanel(service: notchService)
                Divider()
            }
        case .transcription:
            if isFeatureEnabled(.transcription) {
                TranscriptionPanel(service: transcriptionService)
                Divider()
            }
        case .recordingEditor:
            if isFeatureEnabled(.recordingEditor) {
                RecordingEditorPanel(service: recordingEditorService)
                Divider()
            }
        case .scripting:
            if isFeatureEnabled(.scripting) {
                ScriptingPanel(service: scriptingService)
                Divider()
            }
        }
    }

    private func featureAvailability(_ featureName: String) -> FeatureAvailability {
        features.first { $0.name == featureName }?.availability ?? entitlementService.availability(for: featureName)
    }

    private func featureTitle(_ featureName: String) -> String {
        features.first { $0.name == featureName }?.title ?? AtlasFeature(name: featureName, isEnabled: false).title
    }

    private func showSelectionWindow() {
        guard screenshotFeatureSettings.captureCapabilities.area else {
            showStatus("Area capture is disabled", kind: .error)
            return
        }

        ScreenshotActions.captureRegion {
            showStatus("Screen capture permission is required", kind: .error)
        }
    }

    private func startScreenRecordingSelection() {
        guard screenshotFeatureSettings.captureCapabilities.screenRecording else {
            showStatus("Screen recording is disabled", kind: .error)
            return
        }
        let settings = ScreenshotSettings.shared
        guard let screen = ScreenRecordingDisplays.resolveScreen(
            index: settings.recordingDisplayIndex
        ) else {
            showStatus("No display is available for recording", kind: .error)
            return
        }

        screenRecordingService.options = settings.screenRecordingOptions

        switch settings.recordingScope {
        case .fullScreen:
            screenRecordingService.start(
                region: CGRect(origin: .zero, size: screen.frame.size),
                screen: screen
            )
        case .region:
            let previewImageData = selectionPreviewImageData()
            ScreenshotSelectionWindow.show(
                previewImageData: previewImageData,
                onCapture: { region in
                    screenRecordingService.start(region: region, screen: screen)
                }
            )
        case .window:
            WindowSelectionWindow.show(
                windows: (try? AtlasBridge.windowCaptureProvider.listWindows()) ?? [],
                onSelect: { window in
                    screenRecordingService.start(
                        windowID: window.id,
                        bounds: window.bounds,
                        screen: screen
                    )
                }
            )
        }
    }

    /// Runs the configured post-recording action.
    private func handleFinishedRecording(_ url: URL) {
        switch ScreenshotSettings.shared.recordingPostAction {
        case .revealInFinder:
            NSWorkspace.shared.activateFileViewerSelecting([url])
        case .openEditor:
            Task { await recordingEditorService.load(url: url) }
            AtlasServices.shared.openMainWindow?()
        case .copyPath:
            let pasteboard = NSPasteboard.general
            pasteboard.clearContents()
            pasteboard.setString(url.path, forType: .string)
            showStatus("已复制录屏路径", kind: .success)
        case .none:
            break
        }
    }

    private func startRegionSelection(onSelect: @escaping (CGRect) -> Void) {
        let previewImageData = selectionPreviewImageData()
        ScreenshotSelectionWindow.show(previewImageData: previewImageData, onCapture: onSelect)
    }

    private func selectionPreviewImageData() -> Data? {
        guard let screen = NSScreen.main else {
            return try? AtlasBridge.captureFullScreen()
        }

        let region = ScreenCaptureCoordinateMapper.pixelRegion(
            fromSelectionRect: CGRect(origin: .zero, size: screen.frame.size),
            backingScaleFactor: screen.backingScaleFactor
        )

        return try? AtlasBridge.captureRegion(
            x: region.x,
            y: region.y,
            width: region.width,
            height: region.height
        )
    }

    private func showWindowSelection() {
        guard screenshotFeatureSettings.captureCapabilities.window else {
            showStatus("Window capture is disabled", kind: .error)
            return
        }

        do {
            let windows = try AtlasBridge.listCapturableWindows()
            guard !windows.isEmpty else {
                showStatus("No capturable windows found", kind: .error)
                return
            }

            WindowSelectionWindow.show(
                windows: windows,
                onCancel: {},
                onSelect: captureWindow
            )
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func captureWindow(_ window: CapturableWindow) {
        do {
            let data = try AtlasBridge.captureWindow(id: window.id)

            guard let bitmap = NSBitmapImageRep(data: data) else {
                showStatus("Captured window image could not be decoded", kind: .error)
                return
            }

            let rect = CGRect(x: 0, y: 0, width: bitmap.pixelsWide, height: bitmap.pixelsHigh)
            setCapturedScreenshot(CapturedScreenshot(pngData: data, rect: rect), source: "Window")
            showStatus("Captured \(window.title)")
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func startScrollingWindowCapture() {
        guard screenshotFeatureSettings.captureCapabilities.scrolling else {
            showStatus("Scrolling capture is disabled", kind: .error)
            return
        }

        do {
            let windows = try AtlasBridge.listCapturableWindows()
            guard !windows.isEmpty else {
                showStatus("No capturable windows found", kind: .error)
                return
            }

            WindowSelectionWindow.show(
                windows: windows,
                onCancel: {},
                onSelect: captureScrollingWindow
            )
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func captureScrollingWindow(_ window: CapturableWindow) {
        do {
            let result = try scrollingCaptureService.capture(
                request: ScrollingCaptureRequest(
                    window: window,
                    maxFrames: 20,
                    scrollDelta: -900,
                    overlapPixels: 80
                )
            )
            let rect = CGRect(
                x: 0,
                y: 0,
                width: result.libraryItem.pixelWidth,
                height: result.libraryItem.pixelHeight
            )
            setCapturedScreenshot(
                CapturedScreenshot(
                    id: result.libraryItem.id,
                    pngData: result.pngData,
                    rect: rect,
                    capturedAt: result.libraryItem.capturedAt
                ),
                source: result.libraryItem.source,
                libraryItemID: result.libraryItem.id
            )
            loadScreenshotLibrary()
            showStatus("Captured scrolling window")
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func startGIFRegionSelection() {
        guard screenshotFeatureSettings.captureCapabilities.gifRecording else {
            showStatus("GIF recording is disabled", kind: .error)
            return
        }

        startRegionSelection(onSelect: startGIFRecording)
    }

    private func toggleGIFRecording() {
        if isRecordingGIF {
            gifRecordingSession?.cancel()
        } else {
            startGIFRegionSelection()
        }
    }

    private func startGIFRecording(in region: CGRect) {
        let session = ScreenshotGIFRecordingSession()
        gifRecordingSession = session
        isRecordingGIF = true

        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let result = try gifRecorder.record(
                    request: ScreenshotGIFRecordingRequest(
                        region: region,
                        frameDelay: 0.12,
                        maximumFrames: 600
                    ),
                    shouldStop: { session.isCancelled }
                )
                let output = try gifOutputStore.writeTemporaryGIF(result.gifData)

                DispatchQueue.main.async {
                    lastGIFOutput = output
                    isRecordingGIF = false
                    gifRecordingSession = nil
                    showStatus("Saved GIF recording")
                }
            } catch {
                DispatchQueue.main.async {
                    isRecordingGIF = false
                    gifRecordingSession = nil
                    showStatus(error.localizedDescription, kind: .error)
                }
            }
        }
    }

    private func copyLastGIFRecording() {
        guard let lastGIFOutput else {
            showStatus("No GIF recording to copy", kind: .error)
            return
        }

        ScreenshotGIFPasteboardWriter.copy(lastGIFOutput)
        showStatus("Copied GIF recording")
    }

    private func saveLastGIFRecording() {
        guard let lastGIFOutput else {
            showStatus("No GIF recording to save", kind: .error)
            return
        }

        let panel = NSSavePanel()
        panel.nameFieldStringValue = lastGIFOutput.filename
        panel.allowedContentTypes = [.gif]
        guard panel.runModal() == .OK, let destination = panel.url else { return }

        do {
            if FileManager.default.fileExists(atPath: destination.path) {
                try FileManager.default.removeItem(at: destination)
            }
            try FileManager.default.copyItem(at: lastGIFOutput.url, to: destination)
            showStatus("Saved GIF recording")
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func captureDesktop() {
        guard screenshotFeatureSettings.captureCapabilities.desktop else {
            showStatus("Desktop capture is disabled", kind: .error)
            return
        }

        let data: Data

        do {
            data = try AtlasBridge.captureFullScreen()
        } catch {
            showStatus(error.localizedDescription, kind: .error)
            return
        }

        guard let bitmap = NSBitmapImageRep(data: data) else {
            showStatus("Captured full-screen image could not be decoded", kind: .error)
            return
        }

        let rect = CGRect(x: 0, y: 0, width: bitmap.pixelsWide, height: bitmap.pixelsHigh)
        setCapturedScreenshot(CapturedScreenshot(pngData: data, rect: rect), source: "Desktop")
        showStatus("Captured full screen")
    }

    private func setCapturedScreenshot(
        _ screenshot: CapturedScreenshot,
        source: String,
        libraryItemID existingLibraryItemID: UUID? = nil
    ) {
        invalidateScreenshotTextTasks()
        clearScreenshotTextState()
        capturedScreenshot = nil
        let libraryItemID = existingLibraryItemID ?? recordScreenshotInLibrary(screenshot, source: source)
        activeLibraryItemID = libraryItemID
        showFloatingThumbnail(for: screenshot, libraryItemID: libraryItemID)
    }

    private func closeScreenshotEditor() {
        invalidateScreenshotTextTasks()
        capturedScreenshot = nil
        activeLibraryItemID = nil
        annotatedScreenshotData = nil
        clearScreenshotTextState()
    }

    private func loadScreenshotLibrary() {
        do {
            screenshotLibraryItems = try screenshotLibraryStore.loadItems()
        } catch {
            showStatus(error.localizedDescription, kind: .error, autoHide: false)
        }
    }

    private func cleanupScreenshotDragOutput() {
        do {
            try screenshotDragOutputStore.cleanupFiles(
                olderThan: ScreenshotDragOutputStore.cleanupCutoff()
            )
        } catch {
            showStatus(error.localizedDescription, kind: .error, autoHide: false)
        }
    }

    private func recordScreenshotInLibrary(_ screenshot: CapturedScreenshot, source: String) -> UUID? {
        do {
            let item = try screenshotLibraryStore.addScreenshot(
                pngData: screenshot.pngData,
                pixelWidth: Int(screenshot.rect.width),
                pixelHeight: Int(screenshot.rect.height),
                source: source,
                capturedAt: screenshot.capturedAt
            )
            activeLibraryItemID = item.id
            loadScreenshotLibrary()
            return item.id
        } catch {
            activeLibraryItemID = nil
            showStatus(error.localizedDescription, kind: .error, autoHide: false)
            return nil
        }
    }

    private func showFloatingThumbnail(for screenshot: CapturedScreenshot, libraryItemID: UUID?) {
        FloatingScreenshotThumbnailWindow.show(
            screenshot: screenshot,
            onOpen: {
                openFloatingThumbnail(screenshot, libraryItemID: libraryItemID)
            },
            onCopy: copyScreenshotFromThumbnail,
            onSave: saveScreenshotFromThumbnail,
            onDismiss: dismissFloatingThumbnail,
            onDragItemProvider: {
                dragItemProvider(for: screenshot)
            }
        )
    }

    private func dragItemProvider(for screenshot: CapturedScreenshot) -> NSItemProvider {
        let dragData = annotatedScreenshotData ?? screenshot.pngData
        do {
            return try screenshotDragOutputStore.makeItemProvider(
                pngData: dragData,
                id: screenshot.id,
                date: screenshot.capturedAt
            )
        } catch {
            showStatus(error.localizedDescription, kind: .error, autoHide: false)
            return NSItemProvider(item: dragData as NSData, typeIdentifier: UTType.png.identifier)
        }
    }

    private func openFloatingThumbnail(
        _ screenshot: CapturedScreenshot,
        libraryItemID: UUID?
    ) -> FloatingScreenshotThumbnailActionResult {
        invalidateScreenshotTextTasks()
        activeLibraryItemID = libraryItemID
        capturedScreenshot = screenshot
        clearScreenshotTextState()
        showStatus("Opened screenshot editor")
        return .openedEditor
    }

    private func updateActiveLibraryItem(
        recognizedText: String? = nil,
        translatedText: String? = nil
    ) {
        guard let activeLibraryItemID else { return }

        do {
            try screenshotLibraryStore.updateText(
                id: activeLibraryItemID,
                recognizedText: recognizedText,
                translatedText: translatedText
            )
            loadScreenshotLibrary()
        } catch {
            showStatus(error.localizedDescription, kind: .error, autoHide: false)
        }
    }

    private func openLibraryItem(_ item: ScreenshotLibraryItem) {
        do {
            let data = try screenshotLibraryStore.pngData(for: item)
            let rect = CGRect(x: 0, y: 0, width: item.pixelWidth, height: item.pixelHeight)
            invalidateScreenshotTextTasks()
            FloatingScreenshotThumbnailWindow.dismiss()
            activeLibraryItemID = item.id
            capturedScreenshot = CapturedScreenshot(
                id: item.id,
                pngData: data,
                rect: rect,
                capturedAt: item.capturedAt
            )
            recognizedScreenshotText = item.recognizedText
            translatedScreenshotText = item.translatedText
            isRecognizingScreenshotText = false
            isTranslatingScreenshotText = false
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func updateLibraryItemTags(_ item: ScreenshotLibraryItem, tags: [String]) {
        do {
            try screenshotLibraryStore.updateTags(id: item.id, tags: tags)
            loadScreenshotLibrary()
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func runBackgroundOCR() {
        guard screenshotFeatureSettings.editorCapabilities.ocr else { return }

        let items = screenshotLibraryItems.filter { $0.recognizedText.isEmpty }
        guard !items.isEmpty else { return }

        showStatus("Running OCR on \(items.count) screenshot\(items.count == 1 ? "" : "s")…")

        DispatchQueue.global(qos: .utility).async {
            for item in items {
                guard let data = try? screenshotLibraryStore.pngData(for: item) else { continue }
                guard let result = try? AtlasBridge.recognizeText(in: data) else { continue }
                try? screenshotLibraryStore.updateText(id: item.id, recognizedText: result.text, translatedText: nil)
            }

            DispatchQueue.main.async {
                loadScreenshotLibrary()
                showStatus("OCR complete")
            }
        }
    }

    private func runBackgroundTranslation() {
        guard screenshotFeatureSettings.editorCapabilities.translation, isTranslationConfigured else { return }

        let items = screenshotLibraryItems.filter { !$0.recognizedText.isEmpty && $0.translatedText.isEmpty }
        guard !items.isEmpty else { return }

        let targetLanguage = translationSettingsDraft.trimmedTargetLanguage
        showStatus("Translating \(items.count) screenshot\(items.count == 1 ? "" : "s")…")

        DispatchQueue.global(qos: .utility).async {
            for item in items {
                guard let result = try? AtlasBridge.translateScreenshotText(item.recognizedText, targetLanguage: targetLanguage) else { continue }
                try? screenshotLibraryStore.updateText(id: item.id, recognizedText: nil, translatedText: result.translatedText)
            }

            DispatchQueue.main.async {
                loadScreenshotLibrary()
                showStatus("Translation complete")
            }
        }
    }

    private func deleteLibraryItem(_ item: ScreenshotLibraryItem) {
        do {
            try screenshotLibraryStore.delete(id: item.id)
            if activeLibraryItemID == item.id {
                closeScreenshotEditor()
            }
            loadScreenshotLibrary()
            showStatus("Deleted screenshot")
        } catch {
            showStatus(error.localizedDescription, kind: .error)
        }
    }

    private func invalidateScreenshotTextTasks() {
        screenshotTextRevision += 1
        screenshotOCRRevision += 1
        screenshotTranslationRevision += 1
    }

    private func clearScreenshotTextState() {
        recognizedScreenshotText = ""
        isRecognizingScreenshotText = false
        translatedScreenshotText = ""
        isTranslatingScreenshotText = false
    }

    private func copyScreenshot(_ data: Data) {
        annotatedScreenshotData = data
        ScreenshotOutput.copyPNGToClipboard(data, accessLogger: privacyAccessLogger)
        refreshPrivacyPulseIfVisible()
        showStatus("Copied screenshot")
    }

    private func saveScreenshot(_ data: Data) {
        annotatedScreenshotData = data
        if let url = ScreenshotOutput.savePNGWithPanel(data) {
            showStatus("Saved \(url.lastPathComponent)")
        }
    }

    private func copyScreenshotFromThumbnail(_ data: Data) -> FloatingScreenshotThumbnailActionResult {
        copyScreenshot(data)
        return .copied
    }

    private func saveScreenshotFromThumbnail(_ data: Data) -> FloatingScreenshotThumbnailActionResult {
        guard let url = ScreenshotOutput.savePNGWithPanel(data) else {
            showStatus("Save cancelled")
            return .saveCancelled
        }

        showStatus("Saved \(url.lastPathComponent)")
        return .saved(filename: url.lastPathComponent)
    }

    private func dismissFloatingThumbnail() -> FloatingScreenshotThumbnailActionResult {
        showStatus("Dismissed screenshot thumbnail")
        return .dismissed
    }

    private func pinScreenshot(_ data: Data) {
        guard screenshotFeatureSettings.editorCapabilities.pinning else {
            showStatus("Pinning is disabled", kind: .error)
            return
        }

        annotatedScreenshotData = data
        PinnedScreenshotWindow.show(data: data)
        showStatus("Pinned screenshot")
    }

    private func recognizeScreenshotText(_ data: Data) {
        guard screenshotFeatureSettings.editorCapabilities.ocr else {
            showStatus("OCR is disabled", kind: .error)
            return
        }

        screenshotOCRRevision += 1
        screenshotTranslationRevision += 1
        let textRevision = screenshotTextRevision
        let ocrRevision = screenshotOCRRevision

        isRecognizingScreenshotText = true
        recognizedScreenshotText = ""
        translatedScreenshotText = ""
        isTranslatingScreenshotText = false

        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result { try AtlasBridge.recognizeText(in: data) }

            DispatchQueue.main.async {
                guard textRevision == screenshotTextRevision,
                      ocrRevision == screenshotOCRRevision else {
                    return
                }

                isRecognizingScreenshotText = false

                switch result {
                case .success(let ocrResult):
                    recognizedScreenshotText = ocrResult.text
                    updateActiveLibraryItem(recognizedText: ocrResult.text)
                    showStatus(ocrResult.text.isEmpty ? "No text found" : "Recognized text")
                case .failure(let error):
                    showStatus(error.localizedDescription, kind: .error)
                }
            }
        }
    }

    private func copyRecognizedText(_ text: String) {
        copyTextToClipboard(text, detail: "Screenshot OCR copied recognized text to the pasteboard")
        showStatus("Copied recognized text")
    }

    private func translateRecognizedScreenshotText(_ text: String) {
        guard screenshotFeatureSettings.editorCapabilities.translation else {
            showStatus("Translation is disabled", kind: .error)
            return
        }

        screenshotTranslationRevision += 1
        let textRevision = screenshotTextRevision
        let translationRevision = screenshotTranslationRevision
        let sourceText = text

        isTranslatingScreenshotText = true
        translatedScreenshotText = ""

        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result {
                try AtlasBridge.translateScreenshotText(text, targetLanguage: translationSettingsDraft.trimmedTargetLanguage)
            }

            DispatchQueue.main.async {
                guard textRevision == screenshotTextRevision,
                      translationRevision == screenshotTranslationRevision,
                      recognizedScreenshotText == sourceText else {
                    return
                }

                isTranslatingScreenshotText = false

                switch result {
                case .success(let translationResult):
                    translatedScreenshotText = translationResult.translatedText
                    updateActiveLibraryItem(translatedText: translationResult.translatedText)
                    showStatus("Translated text")
                case .failure(let error):
                    showStatus(error.localizedDescription, kind: .error)
                }
            }
        }
    }

    private func copyTranslatedText(_ text: String) {
        copyTextToClipboard(text, detail: "Screenshot translation copied translated text to the pasteboard")
        showStatus("Copied translated text")
    }

    private func copyTextToClipboard(_ text: String, detail: String) {
        privacyAccessLogger.record(
            category: .clipboard,
            title: "Clipboard Write",
            detail: detail
        )
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        refreshPrivacyPulseIfVisible()
    }

    private func refreshPrivacyPulse() {
        privacyPulseSnapshot = privacyPulseService.snapshot()
    }

    private func refreshPrivacyPulseIfVisible() {
        if isFeatureEnabled(.privacy) {
            refreshPrivacyPulse()
        }
    }

    private func showStatus(
        _ message: String,
        kind: CaptureStatusKind = .success,
        autoHide: Bool = true
    ) {
        statusHideToken += 1
        let token = statusHideToken
        captureStatus = message
        captureStatusKind = kind
        showCaptureStatus = true

        guard autoHide else { return }

        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            guard statusHideToken == token else { return }
            showCaptureStatus = false
        }
    }
}

private struct CaptureStatusBanner: View {
    let message: String
    let kind: CaptureStatusKind

    var body: some View {
        HStack {
            Image(systemName: iconName).foregroundColor(color)
            Text(message).font(.caption)
        }
        .padding(8)
        .background(color.opacity(0.1))
        .cornerRadius(6)
    }

    private var iconName: String {
        switch kind {
        case .success:
            return "checkmark.circle.fill"
        case .error:
            return "exclamationmark.triangle.fill"
        }
    }

    private var color: Color {
        switch kind {
        case .success:
            return .green
        case .error:
            return .red
        }
    }
}

struct CommandPaletteScreenshotLibraryView: View {
    let store: ScreenshotLibraryStore
    let onOpen: (ScreenshotLibraryItem) -> Void
    let onDelete: (ScreenshotLibraryItem) -> Void
    let onRunOCR: (() -> Void)?
    let onRunTranslation: (() -> Void)?
    let onUpdateTags: (ScreenshotLibraryItem, [String]) -> Void
    let onCopyText: (String) -> Void

    @State private var items: [ScreenshotLibraryItem] = []
    @State private var query: String = ""

    var body: some View {
        ScreenshotLibraryPanel(
            items: items,
            onOpen: onOpen,
            onDelete: { item in
                onDelete(item)
                refresh()
            },
            pngURL: { store.pngURL(for: $0) },
            onRunOCR: onRunOCR,
            onRunTranslation: onRunTranslation,
            onUpdateTags: { item, tags in
                onUpdateTags(item, tags)
                refresh()
            },
            onCopyText: onCopyText,
            query: $query
        )
        .onAppear {
            refresh()
        }
    }

    private func refresh() {
        items = (try? store.loadItems()) ?? []
    }
}

#Preview {
    ContentView()
}
