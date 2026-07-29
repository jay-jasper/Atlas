import AppKit
import SwiftUI

/// Snipaste-style, persisted preferences for the screenshot / annotate / pin
/// flow. A single shared store backed by `UserDefaults`, observed by the
/// settings panel and read by the capture overlay, editor and pin windows.
final class ScreenshotSettings: ObservableObject {
    static let shared = ScreenshotSettings()
    private let store = UserDefaults.standard

    // Annotation defaults
    @Published var defaultColorHex: String { didSet { store.set(defaultColorHex, forKey: K.color) } }
    @Published var defaultLineWidth: Double { didSet { store.set(defaultLineWidth, forKey: K.width) } }

    // Capture behaviour
    @Published var detectWindows: Bool { didSet { store.set(detectWindows, forKey: K.detect) } }
    @Published var showMagnifier: Bool { didSet { store.set(showMagnifier, forKey: K.magnifier) } }
    @Published var pickerUsesHex: Bool { didSet { store.set(pickerUsesHex, forKey: K.hex) } }
    @Published var autoCopyOnFinish: Bool { didSet { store.set(autoCopyOnFinish, forKey: K.autocopy) } }
    @Published var captureDelay: Double { didSet { store.set(captureDelay, forKey: K.delay) } }

    // Output
    @Published var saveDirectory: String { didSet { store.set(saveDirectory, forKey: K.dir) } }
    @Published var filenamePattern: String { didSet { store.set(filenamePattern, forKey: K.name) } }

    // Screen recording. `ScreenRecordingOptions` used to be constructed fresh on
    // every launch, so frame rate, audio and click highlights were unsettable.
    @Published var recordingFrameRate: Int { didSet { store.set(recordingFrameRate, forKey: K.recFps) } }
    @Published var recordingSystemAudio: Bool { didSet { store.set(recordingSystemAudio, forKey: K.recSystemAudio) } }
    @Published var recordingMicrophone: Bool { didSet { store.set(recordingMicrophone, forKey: K.recMic) } }
    @Published var recordingClickHighlights: Bool { didSet { store.set(recordingClickHighlights, forKey: K.recClicks) } }
    @Published var recordingScopeRaw: String { didSet { store.set(recordingScopeRaw, forKey: K.recScope) } }
    /// Index into `NSScreen.screens`; -1 keeps the display holding the mouse.
    @Published var recordingDisplayIndex: Int { didSet { store.set(recordingDisplayIndex, forKey: K.recDisplay) } }

    /// Export Retina captures at their point size (1x) instead of pixel size.
    @Published var exportAtPointSize: Bool { didSet { store.set(exportAtPointSize, forKey: K.exportPointSize) } }

    @Published var recordingKeystrokes: Bool { didSet { store.set(recordingKeystrokes, forKey: K.recKeys) } }
    @Published var recordingPostActionRaw: String { didSet { store.set(recordingPostActionRaw, forKey: K.recPost) } }

    /// How auto-redaction covers a hit.
    @Published var redactionStyleRaw: String { didSet { store.set(redactionStyleRaw, forKey: K.redStyle) } }

    // Auto-redaction categories
    @Published var redactEmail: Bool { didSet { store.set(redactEmail, forKey: K.redEmail) } }
    @Published var redactPhone: Bool { didSet { store.set(redactPhone, forKey: K.redPhone) } }
    @Published var redactCardNumber: Bool { didSet { store.set(redactCardNumber, forKey: K.redCard) } }
    @Published var redactAPIKey: Bool { didSet { store.set(redactAPIKey, forKey: K.redApiKey) } }
    @Published var redactIPAddress: Bool { didSet { store.set(redactIPAddress, forKey: K.redIP) } }
    @Published var redactFaces: Bool { didSet { store.set(redactFaces, forKey: K.redFaces) } }

    // Pin (贴图)
    @Published var pinDefaultOpacity: Double { didSet { store.set(pinDefaultOpacity, forKey: K.opacity) } }

    // Global hotkeys
    @Published var hotkeysEnabled: Bool {
        didSet {
            store.set(hotkeysEnabled, forKey: K.hotkeys)
            ScreenshotHotkeys.applyFromSettings()
        }
    }
    @Published var hotkeyRegionPacked: Int { didSet { store.set(hotkeyRegionPacked, forKey: K.hkRegion); ScreenshotHotkeys.applyFromSettings() } }
    @Published var hotkeyFullPacked: Int { didSet { store.set(hotkeyFullPacked, forKey: K.hkFull); ScreenshotHotkeys.applyFromSettings() } }
    @Published var hotkeyPinPacked: Int { didSet { store.set(hotkeyPinPacked, forKey: K.hkPin); ScreenshotHotkeys.applyFromSettings() } }
    @Published var hotkeyHidePacked: Int { didSet { store.set(hotkeyHidePacked, forKey: K.hkHide); ScreenshotHotkeys.applyFromSettings() } }

    var hotkeyRegion: HotkeyBinding { get { HotkeyBinding(packed: hotkeyRegionPacked) } set { hotkeyRegionPacked = newValue.packed } }
    var hotkeyFull: HotkeyBinding { get { HotkeyBinding(packed: hotkeyFullPacked) } set { hotkeyFullPacked = newValue.packed } }
    var hotkeyPin: HotkeyBinding { get { HotkeyBinding(packed: hotkeyPinPacked) } set { hotkeyPinPacked = newValue.packed } }
    var hotkeyHide: HotkeyBinding { get { HotkeyBinding(packed: hotkeyHidePacked) } set { hotkeyHidePacked = newValue.packed } }

    /// Most-recent finished captures (in-memory history), newest first.
    @Published var recentCaptures: [Data] = []

    private enum K {
        static let color = "ss.defaultColorHex"
        static let width = "ss.defaultLineWidth"
        static let detect = "ss.detectWindows"
        static let magnifier = "ss.showMagnifier"
        static let hex = "ss.pickerUsesHex"
        static let autocopy = "ss.autoCopyOnFinish"
        static let delay = "ss.captureDelay"
        static let dir = "ss.saveDirectory"
        static let name = "ss.filenamePattern"
        static let opacity = "ss.pinDefaultOpacity"
        static let hotkeys = "ss.hotkeysEnabled"
        static let hkRegion = "ss.hkRegion"
        static let hkFull = "ss.hkFull"
        static let hkPin = "ss.hkPin"
        static let hkHide = "ss.hkHide"
        static let recFps = "ss.recordingFrameRate"
        static let recSystemAudio = "ss.recordingSystemAudio"
        static let recMic = "ss.recordingMicrophone"
        static let recClicks = "ss.recordingClickHighlights"
        static let recScope = "ss.recordingScope"
        static let recDisplay = "ss.recordingDisplayIndex"
        static let redEmail = "ss.redactEmail"
        static let redPhone = "ss.redactPhone"
        static let redCard = "ss.redactCardNumber"
        static let redApiKey = "ss.redactAPIKey"
        static let redIP = "ss.redactIPAddress"
        static let redFaces = "ss.redactFaces"
        static let exportPointSize = "ss.exportAtPointSize"
        static let redStyle = "ss.redactionStyle"
        static let recKeys = "ss.recordingKeystrokes"
        static let recPost = "ss.recordingPostAction"
    }

    static var defaultSaveDirectory: String {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Desktop").path
    }

    private init() {
        defaultColorHex = store.string(forKey: K.color) ?? "FF3B30"
        defaultLineWidth = store.object(forKey: K.width) as? Double ?? 3
        detectWindows = store.object(forKey: K.detect) as? Bool ?? true
        showMagnifier = store.object(forKey: K.magnifier) as? Bool ?? true
        pickerUsesHex = store.object(forKey: K.hex) as? Bool ?? true
        autoCopyOnFinish = store.object(forKey: K.autocopy) as? Bool ?? false
        captureDelay = store.object(forKey: K.delay) as? Double ?? 0
        saveDirectory = store.string(forKey: K.dir) ?? Self.defaultSaveDirectory
        filenamePattern = store.string(forKey: K.name) ?? "Atlas-Screenshot-{date}"
        pinDefaultOpacity = store.object(forKey: K.opacity) as? Double ?? 1
        hotkeysEnabled = store.object(forKey: K.hotkeys) as? Bool ?? false
        let hk = ScreenshotHotkeys.defaults
        hotkeyRegionPacked = store.object(forKey: K.hkRegion) as? Int ?? hk.region
        hotkeyFullPacked = store.object(forKey: K.hkFull) as? Int ?? hk.full
        hotkeyPinPacked = store.object(forKey: K.hkPin) as? Int ?? hk.pin
        hotkeyHidePacked = store.object(forKey: K.hkHide) as? Int ?? hk.hide
        recordingFrameRate = store.object(forKey: K.recFps) as? Int ?? 30
        recordingSystemAudio = store.object(forKey: K.recSystemAudio) as? Bool ?? true
        recordingMicrophone = store.object(forKey: K.recMic) as? Bool ?? false
        recordingClickHighlights = store.object(forKey: K.recClicks) as? Bool ?? true
        recordingScopeRaw = store.string(forKey: K.recScope) ?? ScreenRecordingScope.region.rawValue
        recordingDisplayIndex = store.object(forKey: K.recDisplay) as? Int ?? -1
        redactEmail = store.object(forKey: K.redEmail) as? Bool ?? true
        redactPhone = store.object(forKey: K.redPhone) as? Bool ?? true
        redactCardNumber = store.object(forKey: K.redCard) as? Bool ?? true
        redactAPIKey = store.object(forKey: K.redApiKey) as? Bool ?? true
        redactIPAddress = store.object(forKey: K.redIP) as? Bool ?? true
        redactFaces = store.object(forKey: K.redFaces) as? Bool ?? true
        exportAtPointSize = store.object(forKey: K.exportPointSize) as? Bool ?? false
        redactionStyleRaw = store.string(forKey: K.redStyle) ?? ScreenshotRedactionStyle.pixelate.rawValue
        recordingKeystrokes = store.object(forKey: K.recKeys) as? Bool ?? false
        recordingPostActionRaw = store.string(forKey: K.recPost)
            ?? ScreenRecordingPostAction.revealInFinder.rawValue
    }

    var recordingPostAction: ScreenRecordingPostAction {
        get { ScreenRecordingPostAction(rawValue: recordingPostActionRaw) ?? .revealInFinder }
        set { recordingPostActionRaw = newValue.rawValue }
    }

    var redactionStyle: ScreenshotRedactionStyle {
        get { ScreenshotRedactionStyle(rawValue: redactionStyleRaw) ?? .pixelate }
        set { redactionStyleRaw = newValue.rawValue }
    }

    var recordingScope: ScreenRecordingScope {
        get { ScreenRecordingScope(rawValue: recordingScopeRaw) ?? .region }
        set { recordingScopeRaw = newValue.rawValue }
    }

    /// The options the recorder should run with, straight from preferences.
    var screenRecordingOptions: ScreenRecordingOptions {
        ScreenRecordingOptions(
            frameRate: recordingFrameRate,
            captureSystemAudio: recordingSystemAudio,
            captureMicrophone: recordingMicrophone,
            showsClickHighlights: recordingClickHighlights,
            showsKeystrokes: recordingKeystrokes
        )
    }

    /// Which categories auto-redaction should look for.
    var redactionSettings: ScreenshotRedactionService.Settings {
        ScreenshotRedactionService.Settings(
            pii: PIIClassifier.Options(
                email: redactEmail,
                phone: redactPhone,
                cardNumber: redactCardNumber,
                apiKey: redactAPIKey,
                ipAddress: redactIPAddress
            ),
            faces: redactFaces
        )
    }

    var defaultColor: Color { Color(hex: defaultColorHex) }

    /// Resolve the output URL using the configured directory + filename pattern.
    /// `{date}` expands to a sortable timestamp.
    func saveURL(ext: String = "png") -> URL {
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyyMMdd-HHmmss"
        let stamped = filenamePattern.isEmpty ? "Atlas-Screenshot-{date}" : filenamePattern
        let name = stamped.replacingOccurrences(of: "{date}", with: fmt.string(from: Date()))
        let dir = saveDirectory.isEmpty ? Self.defaultSaveDirectory : saveDirectory
        return URL(fileURLWithPath: dir).appendingPathComponent("\(name).\(ext)")
    }

    /// Record a finished capture into the in-memory history (capped).
    func record(_ data: Data) {
        recentCaptures.insert(data, at: 0)
        if recentCaptures.count > 12 { recentCaptures.removeLast(recentCaptures.count - 12) }
    }
}

enum ScreenshotTool: String, CaseIterable, Identifiable {
    case select
    case rectangle
    case ellipse
    case arrow
    case line
    case pen
    case text
    case counter
    case highlight
    case pixelate
    case blur
    case solidFill
    case measure
    case spotlight
    case magnifier
    case sticker
    case eraser
    case pasteImage

    var id: String { rawValue }

    /// Tools that paste/insert immediately on selection rather than via a drag.
    var isInstantAction: Bool { self == .pasteImage }

    /// The neutral pointer tool: it doesn't draw — it selects / crops a region.
    var isSelect: Bool { self == .select }

    /// `.line` is merged into the Arrow tool (selectable as a type), so it isn't
    /// shown as its own toolbar button.
    var isHiddenFromToolbar: Bool { self == .line }

    var title: String {
        switch self {
        case .select: return "Crop / Select"
        case .rectangle: return "Rectangle"
        case .ellipse: return "Ellipse"
        case .arrow: return "Arrow"
        case .line: return "Line"
        case .pen: return "Pen"
        case .text: return "Text"
        case .counter: return "Step Counter"
        case .highlight: return "Highlighter"
        case .pixelate: return "Pixelate"
        case .blur: return "Blur"
        case .solidFill: return "Solid Fill"
        case .measure: return "Ruler"
        case .spotlight: return "Spotlight"
        case .magnifier: return "Magnifier"
        case .sticker: return "Sticker"
        case .eraser: return "Eraser"
        case .pasteImage: return "Paste Image"
        }
    }

    var systemImage: String {
        switch self {
        case .select: return "cursorarrow"
        case .rectangle: return "rectangle"
        case .ellipse: return "circle"
        case .arrow: return "arrow.up.right"
        case .line: return "line.diagonal"
        case .pen: return "pencil"
        case .text: return "textformat"
        case .counter: return "number.circle"
        case .highlight: return "highlighter"
        case .pixelate: return "checkerboard.rectangle"
        case .blur: return "drop"
        case .solidFill: return "square.fill"
        case .measure: return "ruler"
        case .spotlight: return "rays"
        case .magnifier: return "plus.magnifyingglass"
        case .sticker: return "face.smiling"
        case .eraser: return "eraser"
        case .pasteImage: return "photo.on.rectangle"
        }
    }
}

/// Fill treatment for closed shapes (rectangle / ellipse).
enum ScreenshotFillStyle: String, CaseIterable, Identifiable {
    case none
    case semi
    case solid

    var id: String { rawValue }

    var title: String {
        switch self {
        case .none: return "Outline"
        case .semi: return "Semi Fill"
        case .solid: return "Solid Fill"
        }
    }

    var systemImage: String {
        switch self {
        case .none: return "square"
        case .semi: return "square.lefthalf.filled"
        case .solid: return "square.fill"
        }
    }

    /// Fill alpha applied on top of the stroke color; nil = no fill.
    var fillAlpha: CGFloat? {
        switch self {
        case .none: return nil
        case .semi: return 0.35
        case .solid: return 1.0
        }
    }
}

/// Rich-text attributes for text annotations.
struct ScreenshotTextStyle: Equatable {
    enum SizeCategory: String, CaseIterable, Identifiable {
        case small
        case medium
        case large
        case extraLarge

        var id: String { rawValue }

        var pointSize: CGFloat {
            switch self {
            case .small: return 12
            case .medium: return 16
            case .large: return 24
            case .extraLarge: return 36
            }
        }

        var title: String {
            switch self {
            case .small: return "S"
            case .medium: return "M"
            case .large: return "L"
            case .extraLarge: return "XL"
            }
        }
    }

    var isBold: Bool = false
    var isItalic: Bool = false
    var size: SizeCategory = .medium

    func font() -> NSFont {
        var font = NSFont.systemFont(ofSize: size.pointSize, weight: isBold ? .semibold : .medium)
        if isItalic {
            font = NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask)
        }
        return font
    }
}

/// The Arrow tool can draw a single-headed arrow, a plain line, or a
/// double-headed arrow. Selectable at any time from the tool's sub-toolbar.
enum ScreenshotArrowStyle: String, CaseIterable, Identifiable {
    case arrow
    case line
    case doubleArrow

    var id: String { rawValue }

    var title: String {
        switch self {
        case .arrow: return "Arrow"
        case .line: return "Line"
        case .doubleArrow: return "Double Arrow"
        }
    }

    var systemImage: String {
        switch self {
        case .arrow: return "arrow.up.right"
        case .line: return "line.diagonal"
        case .doubleArrow: return "arrow.left.and.right"
        }
    }
}

enum ScreenshotAnnotationColor: String, CaseIterable, Identifiable {
    case red
    case orange
    case yellow
    case green
    case teal
    case blue
    case purple
    case pink
    case white
    case gray
    case black

    var id: String { rawValue }

    var title: String {
        switch self {
        case .red: return "Red"
        case .orange: return "Orange"
        case .yellow: return "Yellow"
        case .green: return "Green"
        case .teal: return "Teal"
        case .blue: return "Blue"
        case .purple: return "Purple"
        case .pink: return "Pink"
        case .white: return "White"
        case .gray: return "Gray"
        case .black: return "Black"
        }
    }

    var color: Color {
        switch self {
        case .red: return .red
        case .orange: return .orange
        case .yellow: return .yellow
        case .green: return .green
        case .teal: return .teal
        case .blue: return .blue
        case .purple: return .purple
        case .pink: return .pink
        case .white: return .white
        case .gray: return .gray
        case .black: return .black
        }
    }

    /// The handful of swatches shown directly in the toolbar; everything else is
    /// reachable through the system color wheel.
    static let presets: [ScreenshotAnnotationColor] = [.red, .orange, .yellow, .green, .blue]
}

struct ScreenshotAnnotationStyle: Equatable {
    static let defaultStyle = ScreenshotAnnotationStyle(colorChoice: .red, lineWidth: 2)

    let colorChoice: ScreenshotAnnotationColor
    let lineWidth: CGFloat

    var color: Color {
        colorChoice.color
    }

    init(colorChoice: ScreenshotAnnotationColor, lineWidth: CGFloat) {
        self.colorChoice = colorChoice
        self.lineWidth = min(12, max(1, lineWidth))
    }
}

struct ScreenshotTextAnnotationDraft: Equatable {
    static let fallbackValue = "Text"
    static let maximumLength = 80

    var rawValue: String
    var style: ScreenshotTextStyle

    var annotationValue: String {
        let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return Self.fallbackValue }
        return String(trimmed.prefix(Self.maximumLength))
    }

    init(rawValue: String = Self.fallbackValue, style: ScreenshotTextStyle = ScreenshotTextStyle()) {
        self.rawValue = rawValue
        self.style = style
    }
}

enum ScreenshotAnnotationKind: Equatable {
    case rectangle
    case ellipse
    case arrow
    case line
    case pen
    case text(String)
    case counter(Int)
    case highlight
    case pixelate
    case blur
    case solidFill
    case measure
    case spotlight
    case magnifier
    case image(Data)
    case doubleArrow
    case sticker(String)
}

struct ScreenshotAnnotation: Identifiable, Equatable {
    let id: UUID
    let kind: ScreenshotAnnotationKind
    var bounds: CGRect
    var color: Color
    var lineWidth: CGFloat
    var points: [CGPoint]
    /// Rotation in radians around the bounds center.
    var rotation: Double = 0
    /// Fill treatment; only rectangle/ellipse honor it.
    var fillStyle: ScreenshotFillStyle = .none
    /// Corner radius; only rectangle honors it.
    var cornerRadius: CGFloat = 0
    /// Rich-text attributes; only text honors it.
    var textStyle: ScreenshotTextStyle = ScreenshotTextStyle()

    /// Translate the annotation (bounds and any anchored points) by a delta.
    func moved(by delta: CGSize) -> ScreenshotAnnotation {
        var copy = self
        copy.bounds = bounds.offsetBy(dx: delta.width, dy: delta.height)
        copy.points = points.map { CGPoint(x: $0.x + delta.width, y: $0.y + delta.height) }
        return copy
    }

    /// Scale the annotation around its bounds origin to a new bounds size.
    /// Points (arrow/pen anchors) scale proportionally inside the bounds.
    func resized(to newBounds: CGRect) -> ScreenshotAnnotation {
        var copy = self
        let old = bounds
        guard old.width > 0, old.height > 0 else {
            copy.bounds = newBounds
            return copy
        }
        let scaleX = newBounds.width / old.width
        let scaleY = newBounds.height / old.height
        copy.bounds = newBounds
        copy.points = points.map { point in
            CGPoint(
                x: newBounds.minX + (point.x - old.minX) * scaleX,
                y: newBounds.minY + (point.y - old.minY) * scaleY
            )
        }
        return copy
    }

    static func rectangle(id: UUID = UUID(), rect: CGRect, color: Color, lineWidth: CGFloat) -> Self {
        ScreenshotAnnotation(id: id, kind: .rectangle, bounds: rect, color: color, lineWidth: lineWidth, points: [])
    }

    static func arrow(id: UUID = UUID(), from start: CGPoint, to end: CGPoint, color: Color, lineWidth: CGFloat) -> Self {
        ScreenshotAnnotation(
            id: id,
            kind: .arrow,
            bounds: CGRect(
                origin: start,
                size: CGSize(width: end.x - start.x, height: end.y - start.y)
            ).standardized,
            color: color,
            lineWidth: lineWidth,
            points: [start, end]
        )
    }

    static func pen(id: UUID = UUID(), points: [CGPoint], color: Color, lineWidth: CGFloat) -> Self {
        let rect = points.reduce(CGRect.null) { partial, point in
            partial.union(CGRect(x: point.x, y: point.y, width: 1, height: 1))
        }
        return ScreenshotAnnotation(id: id, kind: .pen, bounds: rect, color: color, lineWidth: lineWidth, points: points)
    }

    static func text(id: UUID = UUID(), value: String, rect: CGRect, color: Color) -> Self {
        ScreenshotAnnotation(id: id, kind: .text(value), bounds: rect, color: color, lineWidth: 1, points: [])
    }

    static func pixelate(id: UUID = UUID(), rect: CGRect) -> Self {
        ScreenshotAnnotation(id: id, kind: .pixelate, bounds: rect, color: .gray, lineWidth: 1, points: [])
    }

    static func ellipse(id: UUID = UUID(), rect: CGRect, color: Color, lineWidth: CGFloat) -> Self {
        ScreenshotAnnotation(id: id, kind: .ellipse, bounds: rect, color: color, lineWidth: lineWidth, points: [])
    }

    static func line(id: UUID = UUID(), from start: CGPoint, to end: CGPoint, color: Color, lineWidth: CGFloat) -> Self {
        ScreenshotAnnotation(
            id: id,
            kind: .line,
            bounds: CGRect(origin: start, size: CGSize(width: end.x - start.x, height: end.y - start.y)).standardized,
            color: color,
            lineWidth: lineWidth,
            points: [start, end]
        )
    }

    static func doubleArrow(id: UUID = UUID(), from start: CGPoint, to end: CGPoint, color: Color, lineWidth: CGFloat) -> Self {
        ScreenshotAnnotation(
            id: id,
            kind: .doubleArrow,
            bounds: CGRect(origin: start, size: CGSize(width: end.x - start.x, height: end.y - start.y)).standardized,
            color: color,
            lineWidth: lineWidth,
            points: [start, end]
        )
    }

    static func highlight(id: UUID = UUID(), rect: CGRect, color: Color, lineWidth: CGFloat) -> Self {
        ScreenshotAnnotation(id: id, kind: .highlight, bounds: rect, color: color, lineWidth: lineWidth, points: [])
    }

    static func counter(id: UUID = UUID(), number: Int, center: CGPoint, color: Color) -> Self {
        let size: CGFloat = 28
        let rect = CGRect(x: center.x - size / 2, y: center.y - size / 2, width: size, height: size)
        return ScreenshotAnnotation(id: id, kind: .counter(number), bounds: rect, color: color, lineWidth: 2, points: [])
    }

    static func blur(id: UUID = UUID(), rect: CGRect) -> Self {
        ScreenshotAnnotation(id: id, kind: .blur, bounds: rect, color: .gray, lineWidth: 1, points: [])
    }

    /// Opaque block — the strongest censor, since nothing of the original
    /// pixels survives it.
    static func solidFill(id: UUID = UUID(), rect: CGRect, color: Color = .black) -> Self {
        ScreenshotAnnotation(id: id, kind: .solidFill, bounds: rect, color: color, lineWidth: 1, points: [])
    }

    static func measure(id: UUID = UUID(), from start: CGPoint, to end: CGPoint, color: Color, lineWidth: CGFloat) -> Self {
        ScreenshotAnnotation(
            id: id,
            kind: .measure,
            bounds: CGRect(origin: start, size: CGSize(width: end.x - start.x, height: end.y - start.y)).standardized,
            color: color,
            lineWidth: lineWidth,
            points: [start, end]
        )
    }

    static func spotlight(id: UUID = UUID(), rect: CGRect) -> Self {
        ScreenshotAnnotation(id: id, kind: .spotlight, bounds: rect, color: .black, lineWidth: 1, points: [])
    }

    static func magnifier(id: UUID = UUID(), rect: CGRect, lineWidth: CGFloat) -> Self {
        ScreenshotAnnotation(id: id, kind: .magnifier, bounds: rect, color: .white, lineWidth: lineWidth, points: [])
    }

    static func image(id: UUID = UUID(), data: Data, rect: CGRect) -> Self {
        ScreenshotAnnotation(id: id, kind: .image(data), bounds: rect, color: .clear, lineWidth: 1, points: [])
    }

    static func sticker(id: UUID = UUID(), emoji: String, center: CGPoint, size: CGFloat = 48) -> Self {
        let rect = CGRect(x: center.x - size / 2, y: center.y - size / 2, width: size, height: size)
        return ScreenshotAnnotation(id: id, kind: .sticker(emoji), bounds: rect, color: .clear, lineWidth: 1, points: [])
    }

    func withTextValue(_ value: String) -> ScreenshotAnnotation {
        guard case .text = kind else { return self }
        var copy = ScreenshotAnnotation(id: id, kind: .text(value), bounds: bounds, color: color, lineWidth: lineWidth, points: points)
        copy.rotation = rotation
        copy.fillStyle = fillStyle
        copy.cornerRadius = cornerRadius
        copy.textStyle = textStyle
        return copy
    }
}

struct CapturedScreenshot: Identifiable, Equatable {
    let id: UUID
    let pngData: Data
    let rect: CGRect
    let capturedAt: Date

    init(id: UUID = UUID(), pngData: Data, rect: CGRect, capturedAt: Date = Date()) {
        self.id = id
        self.pngData = pngData
        self.rect = rect
        self.capturedAt = capturedAt
    }
}
