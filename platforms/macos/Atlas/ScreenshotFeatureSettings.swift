import Foundation

enum ScreenshotSubfeature: String, CaseIterable, Identifiable {
    case desktopCapture = "desktop-capture"
    case windowCapture = "window-capture"
    case areaCapture = "area-capture"
    case scrollingCapture = "scrolling-capture"
    case gifRecording = "gif-recording"
    case annotations
    case pinning
    case ocr
    case translation
    case redaction
    case cutout
    case beautify
    case screenRecording = "screen-recording"
    case cloudUpload = "cloud-upload"
    case qrDetection = "qr-detection"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .desktopCapture:
            return "Desktop Capture"
        case .windowCapture:
            return "Window Capture"
        case .areaCapture:
            return "Area Capture"
        case .scrollingCapture:
            return "Scrolling Capture"
        case .gifRecording:
            return "GIF Recording"
        case .annotations:
            return "Annotations"
        case .pinning:
            return "Pinning"
        case .ocr:
            return "OCR"
        case .translation:
            return "Translation"
        case .redaction:
            return "Auto Redaction"
        case .cutout:
            return "Cutout"
        case .beautify:
            return "Beautify"
        case .screenRecording:
            return "Screen Recording"
        case .cloudUpload:
            return "Cloud Upload"
        case .qrDetection:
            return "QR Detection"
        }
    }

    var detail: String {
        switch self {
        case .desktopCapture:
            return "Capture the full desktop."
        case .windowCapture:
            return "Capture a selected application window."
        case .areaCapture:
            return "Capture a selected screen region."
        case .scrollingCapture:
            return "Capture and stitch a scrollable window."
        case .gifRecording:
            return "Record a selected region as an animated GIF."
        case .annotations:
            return "Show rectangle, arrow, pen, text, and pixelate tools."
        case .pinning:
            return "Pin screenshots in a floating window."
        case .ocr:
            return "Recognize text from screenshots."
        case .translation:
            return "Translate recognized screenshot text."
        case .redaction:
            return "Detect and cover sensitive data (PII, faces)."
        case .cutout:
            return "Lift the subject onto a transparent background."
        case .beautify:
            return "Wrap exports in a styled backdrop."
        case .screenRecording:
            return "Record the screen to MP4 with audio."
        case .cloudUpload:
            return "Upload captures to an S3-compatible bucket."
        case .qrDetection:
            return "Detect QR/barcodes in screenshots."
        }
    }

    /// Chinese display strings for the UI. `title`/`detail` stay English —
    /// they are part of the tested public surface.
    var localizedTitle: String {
        switch self {
        case .desktopCapture:
            return "全屏截图"
        case .windowCapture:
            return "窗口截图"
        case .areaCapture:
            return "区域截图"
        case .scrollingCapture:
            return "滚动长截图"
        case .gifRecording:
            return "GIF 录制"
        case .annotations:
            return "标注"
        case .pinning:
            return "贴图"
        case .ocr:
            return "OCR 文字识别"
        case .translation:
            return "翻译"
        case .redaction:
            return "隐私自动打码"
        case .cutout:
            return "抠图"
        case .beautify:
            return "美化"
        case .screenRecording:
            return "屏幕录制"
        case .cloudUpload:
            return "云上传"
        case .qrDetection:
            return "二维码识别"
        }
    }

    var localizedDetail: String {
        switch self {
        case .desktopCapture:
            return "截取整个桌面。"
        case .windowCapture:
            return "截取选中的应用窗口。"
        case .areaCapture:
            return "截取选中的屏幕区域。"
        case .scrollingCapture:
            return "滚动截取并拼接可滚动窗口。"
        case .gifRecording:
            return "将选中区域录制为 GIF 动图。"
        case .annotations:
            return "提供矩形、箭头、画笔、文字、马赛克工具。"
        case .pinning:
            return "把截图钉在悬浮窗口。"
        case .ocr:
            return "识别截图中的文字。"
        case .translation:
            return "翻译识别出的截图文字。"
        case .redaction:
            return "自动检测并打码敏感信息（邮箱/手机号/卡号/密钥/IP/人脸）。"
        case .cutout:
            return "识别主体并抠出为透明背景图（macOS 14+）。"
        case .beautify:
            return "导出时套用渐变背景、圆角、投影与窗口边框。"
        case .screenRecording:
            return "录制屏幕为 MP4（系统声/麦克风/点击高亮）。"
        case .cloudUpload:
            return "截图/录屏一键上传到 S3 兼容存储（R2/AWS/MinIO…）。"
        case .qrDetection:
            return "识别截图中的二维码/条形码并可复制打开。"
        }
    }

    var systemImage: String {
        switch self {
        case .desktopCapture:
            return "display"
        case .windowCapture:
            return "macwindow"
        case .areaCapture:
            return "selection.pin.in.out"
        case .scrollingCapture:
            return "rectangle.stack.badge.plus"
        case .gifRecording:
            return "record.circle"
        case .annotations:
            return "pencil.and.outline"
        case .pinning:
            return "pin"
        case .ocr:
            return "text.viewfinder"
        case .translation:
            return "globe"
        case .redaction:
            return "eye.slash"
        case .cutout:
            return "person.and.background.dotted"
        case .beautify:
            return "sparkles.rectangle.stack"
        case .screenRecording:
            return "video"
        case .cloudUpload:
            return "icloud.and.arrow.up"
        case .qrDetection:
            return "qrcode.viewfinder"
        }
    }
}

struct ScreenshotCaptureCapabilities: Equatable {
    var desktop: Bool
    var window: Bool
    var area: Bool
    var scrolling: Bool
    var gifRecording: Bool
    var screenRecording: Bool = true

    static let allEnabled = ScreenshotCaptureCapabilities(
        desktop: true,
        window: true,
        area: true,
        scrolling: true,
        gifRecording: true,
        screenRecording: true
    )
}

struct ScreenshotEditorCapabilities: Equatable {
    var annotations: Bool
    var pinning: Bool
    var ocr: Bool
    var translation: Bool
    var redaction: Bool = true
    var cutout: Bool = true
    var beautify: Bool = true
    var cloudUpload: Bool = true
    var qrDetection: Bool = true

    static let allEnabled = ScreenshotEditorCapabilities(
        annotations: true,
        pinning: true,
        ocr: true,
        translation: true,
        redaction: true,
        cutout: true,
        beautify: true,
        cloudUpload: true,
        qrDetection: true
    )
}

struct ScreenshotFeatureSettings: Equatable, Codable {
    private var enabledByFeature: [ScreenshotSubfeature: Bool]

    static let defaultEnabled = ScreenshotFeatureSettings(
        enabledByFeature: Dictionary(
            uniqueKeysWithValues: ScreenshotSubfeature.allCases.map { ($0, true) }
        )
    )

    init(enabledByFeature: [ScreenshotSubfeature: Bool]) {
        self.enabledByFeature = enabledByFeature
    }

    private enum CodingKeys: String, CodingKey {
        case enabled
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
            .decode([String: Bool].self, forKey: .enabled)
        enabledByFeature = Dictionary(
            uniqueKeysWithValues: ScreenshotSubfeature.allCases.map { feature in
                (feature, values[feature.rawValue, default: true])
            }
        )
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(
            Dictionary(
                uniqueKeysWithValues: ScreenshotSubfeature.allCases.map {
                    ($0.rawValue, isEnabled($0))
                }
            ),
            forKey: .enabled
        )
    }

    func isEnabled(_ feature: ScreenshotSubfeature) -> Bool {
        enabledByFeature[feature, default: true]
    }

    mutating func setEnabled(_ enabled: Bool, for feature: ScreenshotSubfeature) {
        enabledByFeature[feature] = enabled
    }

    var enabledCount: Int {
        ScreenshotSubfeature.allCases.filter { isEnabled($0) }.count
    }

    var captureCapabilities: ScreenshotCaptureCapabilities {
        ScreenshotCaptureCapabilities(
            desktop: isEnabled(.desktopCapture),
            window: isEnabled(.windowCapture),
            area: isEnabled(.areaCapture),
            scrolling: isEnabled(.scrollingCapture),
            gifRecording: isEnabled(.gifRecording),
            screenRecording: isEnabled(.screenRecording)
        )
    }

    var editorCapabilities: ScreenshotEditorCapabilities {
        ScreenshotEditorCapabilities(
            annotations: isEnabled(.annotations),
            pinning: isEnabled(.pinning),
            ocr: isEnabled(.ocr),
            translation: isEnabled(.translation),
            redaction: isEnabled(.redaction),
            cutout: isEnabled(.cutout),
            beautify: isEnabled(.beautify),
            cloudUpload: isEnabled(.cloudUpload),
            qrDetection: isEnabled(.qrDetection)
        )
    }
}

struct ScreenshotFeatureSettingsStore {
    private static let schemaVersion = 1
    private let settingsStore: ToolSettingsStore

    init(
        settingsStore: ToolSettingsStore = ToolSettingsStore(
            root: ToolDataCleaner.applicationSupportRoot()
                .appendingPathComponent("Settings", isDirectory: true)
        )
    ) {
        self.settingsStore = settingsStore
    }

    func load() throws -> ScreenshotFeatureSettings {
        try settingsStore.load(
            ScreenshotFeatureSettings.self,
            toolID: "screenshot",
            schemaVersion: Self.schemaVersion,
            defaultValue: .defaultEnabled
        )
    }

    func save(_ settings: ScreenshotFeatureSettings) throws {
        try settingsStore.save(
            settings,
            toolID: "screenshot",
            schemaVersion: Self.schemaVersion
        )
    }

    func reset() throws {
        try settingsStore.reset(toolID: "screenshot")
    }
}
