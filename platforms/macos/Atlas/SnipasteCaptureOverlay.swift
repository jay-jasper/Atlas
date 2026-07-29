import AppKit
import SwiftUI

/// Snipaste-style region capture: drag to select, move/resize the selection, a
/// loupe with pixel color + coordinates, and an annotation toolbar that appears
/// on the overlay itself (no jump to a separate editor). Copy / save / pin
/// flatten the cropped region + annotations.
final class SnipasteCaptureWindow {
    private static var window: NSWindow?
    private static var delegate: WindowDelegate?

    static func show(previewImageData: Data?) {
        if Thread.isMainThread {
            showOnMain(previewImageData)
        } else {
            DispatchQueue.main.async { showOnMain(previewImageData) }
        }
    }

    private static func showOnMain(_ previewImageData: Data?) {
        close()
        guard let screen = NSScreen.main ?? NSScreen.screens.first else { return }
        let frame = screen.frame

        let overlay = SnipasteCaptureOverlay(previewImageData: previewImageData) { close() }
        let controller = NSHostingController(rootView: overlay)
        let panel = OverlayWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
        let windowDelegate = WindowDelegate { window = nil; delegate = nil }

        panel.contentViewController = controller
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.level = .screenSaver
        panel.acceptsMouseMovedEvents = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        panel.delegate = windowDelegate
        panel.isReleasedWhenClosed = false
        panel.setFrame(frame, display: true)
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        panel.orderFrontRegardless()

        window = panel
        delegate = windowDelegate
    }

    static func close() {
        window?.close()
        window = nil
        delegate = nil
    }

    /// Hide the overlay, let the user grab a fresh interactive capture of the live
    /// screen, then restore the overlay and return the PNG.
    static func addCapture(_ completion: @escaping (Data?) -> Void) {
        let overlay = window
        overlay?.orderOut(nil)
        let path = NSTemporaryDirectory() + "atlas-add-\(UUID().uuidString).png"
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        process.arguments = ["-i", "-o", path]
        process.terminationHandler = { _ in
            let url = URL(fileURLWithPath: path)
            let data = try? Data(contentsOf: url)
            try? FileManager.default.removeItem(at: url)
            DispatchQueue.main.async {
                overlay?.makeKeyAndOrderFront(nil)
                overlay?.orderFrontRegardless()
                completion(data)
            }
        }
        do { try process.run() } catch { DispatchQueue.main.async { overlay?.orderFrontRegardless(); completion(nil) } }
    }

    // Plain borderless NSWindow (NSPanel hides when the app's main window is active).
    private final class OverlayWindow: NSWindow {
        override var canBecomeKey: Bool { true }
        override var canBecomeMain: Bool { true }
    }

    private final class WindowDelegate: NSObject, NSWindowDelegate {
        private let onClose: () -> Void
        init(onClose: @escaping () -> Void) { self.onClose = onClose }
        func windowWillClose(_: Notification) { onClose() }
    }
}

struct SnipasteCaptureOverlay: View {
    let previewImageData: Data?
    let onClose: () -> Void

    private enum Handle: CaseIterable {
        case topLeft, top, topRight, right, bottomRight, bottom, bottomLeft, left
    }
    private enum Mode {
        case idle, drawing, moving(CGRect), resizing(CGRect, Handle), annotating
    }
    private struct WindowItem { let id: CGWindowID; let rect: CGRect }

    @State private var selection: CGRect?
    @State private var mode: Mode = .idle
    /// Aspect-ratio lock (w/h) for new drags; nil = free. Cycled with R.
    @State private var aspectLock: CGFloat?
    @State private var cursor: CGPoint = .zero
    @State private var viewSize: CGSize = .zero

    private let settings = ScreenshotSettings.shared
    @State private var tool: ScreenshotTool?
    @State private var arrowStyle: ScreenshotArrowStyle = .arrow
    @State private var annotations: [ScreenshotAnnotation] = []
    @State private var redoStack: [ScreenshotAnnotation] = []
    @State private var selectedColor: Color = .red
    @State private var lineWidth: CGFloat = 3
    @State private var activeAnnotationID: UUID?
    @State private var penPoints: [CGPoint] = []
    @State private var counter = 0
    @State private var hexMode = true
    @State private var keyMonitor: Any?
    @State private var windowItems: [WindowItem] = []
    @State private var selectedWindowID: CGWindowID?
    @State private var windowCaptureData: Data?
    @State private var backdropOn = false
    @State private var annoStart: CGPoint?
    @State private var annoCurrent: CGPoint?

    private var previewImage: NSImage? { previewImageData.flatMap(NSImage.init(data:)) }
    private var previewBitmap: NSBitmapImageRep? { previewImageData.flatMap(NSBitmapImageRep.init(data:)) }

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .topLeading) {
                base(geo.size)
                dimLayer(highlightRect, geo.size)
                if let sel = selection {
                    if let winImage = windowCaptureImage {
                        Image(nsImage: winImage).resizable().scaledToFill()
                            .frame(width: sel.width, height: sel.height)
                            .position(x: sel.midX, y: sel.midY)
                            .allowsHitTesting(false)
                    }
                    annotationLayer(sel)
                    selectionChrome(sel, geo.size)
                } else if let win = windowRect(at: cursor) {
                    Rectangle().stroke(Color.accentColor, lineWidth: 2)
                        .frame(width: win.width, height: win.height)
                        .position(x: win.midX, y: win.midY)
                        .allowsHitTesting(false)
                }
                if settings.showMagnifier, tool == nil, !isAdjustingSelection,
                   selection == nil || selection!.insetBy(dx: -2, dy: -2).contains(cursor) {
                    loupe(geo.size)
                }
                if selection == nil {
                    Text("拖动框选，或点击窗口 · F 全屏 · Esc 取消")
                        .font(.system(size: 13, weight: .medium)).foregroundColor(.white)
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(Color.black.opacity(0.7), in: Capsule())
                        .position(x: geo.size.width / 2, y: 56)
                        .allowsHitTesting(false)
                }
                SelectionKeyboardBridge { handleKey($0, geo.size) }.frame(width: 0, height: 0)
            }
            .onAppear {
                viewSize = geo.size
                installKeyMonitor()
                windowItems = settings.detectWindows ? detectWindows() : []
                selectedColor = settings.defaultColor
                lineWidth = settings.defaultLineWidth
                hexMode = settings.pickerUsesHex
            }
            .onDisappear { if let m = keyMonitor { NSEvent.removeMonitor(m) } }
            .onChange(of: geo.size) { viewSize = $0 }
        }
        .ignoresSafeArea()
    }

    // MARK: - Layers

    /// The brightly-lit region: the active selection, or the window under the
    /// cursor when nothing is selected yet.
    private var highlightRect: CGRect? {
        if let selection { return selection }
        return windowRect(at: cursor)
    }

    private var windowCaptureImage: NSImage? {
        windowCaptureData.flatMap(NSImage.init(data:))
    }

    private func base(_ size: CGSize) -> some View {
        Group {
            if let previewImage {
                Image(nsImage: previewImage).resizable().scaledToFill()
            } else {
                Color.black
            }
        }
        .frame(width: size.width, height: size.height)
        .contentShape(Rectangle())
        .gesture(primaryDrag(size))
        .onContinuousHover { phase in
            if case let .active(p) = phase { cursor = SelectionGeometry.clamp(p, bounds: size) }
        }
    }

    /// Dims everything except `hole` using a single even-odd fill. Far cheaper
    /// than masking a full-resolution preview image every drag frame.
    private func dimLayer(_ hole: CGRect?, _ size: CGSize) -> some View {
        Path { p in
            p.addRect(CGRect(origin: .zero, size: size))
            if let hole { p.addRect(hole) }
        }
        .fill(Color.black.opacity(0.45), style: FillStyle(eoFill: true))
        .allowsHitTesting(false)
    }

    private func annotationLayer(_ sel: CGRect) -> some View {
        ZStack(alignment: .topLeading) {
            ForEach(annotations) { annoView($0) }
            if let preview = previewAnnotation { annoView(preview) }
        }
        .frame(width: viewSize.width, height: viewSize.height, alignment: .topLeading)
        .mask(Rectangle().frame(width: sel.width, height: sel.height).position(x: sel.midX, y: sel.midY))
        .allowsHitTesting(false)
    }

    private func selectionChrome(_ sel: CGRect, _ size: CGSize) -> some View {
        ZStack(alignment: .topLeading) {
            Rectangle().stroke(Color.accentColor, lineWidth: 1.5)
                .frame(width: sel.width, height: sel.height)
                .position(x: sel.midX, y: sel.midY)
                .allowsHitTesting(false)

            ForEach(Array(Handle.allCases.enumerated()), id: \.offset) { _, h in
                let p = handlePoint(h, sel)
                Circle().fill(.white).overlay(Circle().stroke(Color.accentColor, lineWidth: 1.5))
                    .frame(width: 9, height: 9).position(x: p.x, y: p.y)
                    .allowsHitTesting(false)
            }

            Text(SelectionGeometry.sizeLabel(for: sel))
                .font(.system(size: 12, weight: .medium, design: .monospaced)).foregroundColor(.white)
                .padding(.horizontal, 8).padding(.vertical, 3)
                .background(Color.black.opacity(0.78)).cornerRadius(5)
                .position(x: sel.minX + 54, y: max(14, sel.minY - 16))
                .allowsHitTesting(false)

            // Hide the toolbar while the selection is being drawn / moved / resized;
            // show it once the mouse is released.
            if !isAdjustingSelection {
                toolbar(sel, size)
            }
        }
    }

    private var isAdjustingSelection: Bool {
        switch mode {
        case .drawing, .moving, .resizing: return true
        default: return false
        }
    }

    @ViewBuilder
    private func annoView(_ a: ScreenshotAnnotation) -> some View {
        switch a.kind {
        case .rectangle:
            Rectangle().stroke(a.color, lineWidth: a.lineWidth)
                .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
        case .ellipse:
            Ellipse().stroke(a.color, lineWidth: a.lineWidth)
                .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
        case .arrow:
            ArrowShape(points: a.points).stroke(a.color, style: StrokeStyle(lineWidth: a.lineWidth, lineCap: .round, lineJoin: .round))
        case .doubleArrow:
            ArrowShape(points: a.points, doubleHeaded: true).stroke(a.color, style: StrokeStyle(lineWidth: a.lineWidth, lineCap: .round, lineJoin: .round))
        case .line:
            Path { p in if a.points.count == 2 { p.move(to: a.points[0]); p.addLine(to: a.points[1]) } }
                .stroke(a.color, style: StrokeStyle(lineWidth: a.lineWidth, lineCap: .round))
        case .pen:
            Path { p in if let f = a.points.first { p.move(to: f); a.points.dropFirst().forEach { p.addLine(to: $0) } } }
                .stroke(a.color, style: StrokeStyle(lineWidth: a.lineWidth, lineCap: .round, lineJoin: .round))
        case .text(let value):
            Text(value).foregroundColor(a.color).font(.system(size: max(13, a.bounds.height * 0.7), weight: .semibold))
                .position(x: a.bounds.midX, y: a.bounds.midY)
        case .counter(let n):
            ZStack { Circle().fill(a.color); Text("\(n)").foregroundColor(.white).font(.system(size: a.bounds.height * 0.5, weight: .bold)) }
                .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
        case .highlight:
            Rectangle().fill(a.color.opacity(0.35))
                .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
        case .solidFill:
            Rectangle().fill(a.color)
                .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
        case .pixelate, .blur:
            Rectangle().fill(.ultraThinMaterial)
                .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
        case .measure:
            Path { p in
                guard a.points.count == 2 else { return }
                let s = a.points[0], e = a.points[1]
                p.move(to: s); p.addLine(to: e)
                let angle = atan2(e.y - s.y, e.x - s.x) + .pi / 2
                for pt in [s, e] {
                    p.move(to: CGPoint(x: pt.x - 6 * cos(angle), y: pt.y - 6 * sin(angle)))
                    p.addLine(to: CGPoint(x: pt.x + 6 * cos(angle), y: pt.y + 6 * sin(angle)))
                }
            }
            .stroke(a.color, style: StrokeStyle(lineWidth: a.lineWidth, lineCap: .round))
        case .spotlight:
            Rectangle().stroke(Color.yellow, style: StrokeStyle(lineWidth: 1.5, dash: [5]))
                .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
        case .magnifier:
            Circle().stroke(Color.white, lineWidth: max(2, a.lineWidth))
                .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
        case .image(let data):
            if let image = NSImage(data: data) {
                Image(nsImage: image).resizable()
                    .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
            }
        case .sticker(let emoji):
            Text(emoji).font(.system(size: max(12, a.bounds.height * 0.82)))
                .frame(width: a.bounds.width, height: a.bounds.height).position(x: a.bounds.midX, y: a.bounds.midY)
        }
    }

    // MARK: - Toolbar

    private static let toolList: [ScreenshotTool] = [.rectangle, .ellipse, .arrow, .pen, .highlight, .counter, .text, .measure, .spotlight, .magnifier, .pixelate, .blur, .eraser, .pasteImage]

    private var toolUsesColor: Bool {
        switch tool {
        case .rectangle, .ellipse, .arrow, .line, .pen, .text, .counter, .highlight, .measure: return true
        default: return false
        }
    }

    private func toolbar(_ sel: CGRect, _ size: CGSize) -> some View {
        VStack(spacing: 6) {
            HStack(spacing: 6) {
                toolButtons
                Divider().frame(height: 16)
                Button { backdropOn.toggle() } label: {
                    Image(systemName: "rectangle.portrait.on.rectangle.portrait").frame(width: 20, height: 18)
                }
                .buttonStyle(.borderless)
                .background(backdropOn ? Color.accentColor.opacity(0.25) : Color.clear)
                .cornerRadius(5).help("Backdrop")
                iconButton("plus.viewfinder") { addCapture() }
                Divider().frame(height: 16)
                iconButton("arrow.uturn.backward", enabled: !annotations.isEmpty) { if let l = annotations.popLast() { redoStack.append(l) } }
                iconButton("arrow.uturn.forward", enabled: !redoStack.isEmpty) { if let r = redoStack.popLast() { annotations.append(r) } }
                Divider().frame(height: 16)
                iconButton("xmark") { cancel() }
                iconButton("pin") { finish(.pin) }
                iconButton("square.and.arrow.down") { finish(.save) }
                iconButton("doc.on.doc") { finish(.copy) }
            }
            if toolUsesColor {
                HStack(spacing: 8) {
                    if tool == .arrow {
                        ForEach(ScreenshotArrowStyle.allCases) { s in
                            Button { arrowStyle = s; reskinActiveArrow() } label: {
                                Image(systemName: s.systemImage).frame(width: 20, height: 18)
                            }
                            .buttonStyle(.borderless)
                            .background(arrowStyle == s ? Color.accentColor.opacity(0.25) : Color.clear)
                            .cornerRadius(5)
                            .help(s.title)
                        }
                        Divider().frame(height: 14)
                    }
                    colorButtons
                    Divider().frame(height: 14)
                    Image(systemName: "lineweight").foregroundColor(.secondary)
                    Slider(value: $lineWidth, in: 1 ... 12, step: 1) { editing in
                        if !editing { reskinActive() }
                    }
                    .frame(width: 90)
                    Text("\(Int(lineWidth))").font(.system(.caption2, design: .monospaced)).frame(width: 16)
                }
            }
        }
        .padding(7)
        .background(.regularMaterial)
        .clipShape(RoundedRectangle(cornerRadius: 9))
        .shadow(radius: 6)
        .fixedSize()
        .position(toolbarCenter(sel, size))
    }

    private var toolButtons: some View {
        ForEach(Self.toolList) { t in
            Button {
                if t.isInstantAction {
                    let center = selection.map { CGPoint(x: $0.midX, y: $0.midY) } ?? CGPoint(x: viewSize.width / 2, y: viewSize.height / 2)
                    pasteClipboardImage(at: center)
                } else {
                    tool = (tool == t) ? nil : t
                    activeAnnotationID = nil // sub-toolbar edits target the next drawn shape
                }
            } label: {
                Image(systemName: t == .arrow ? arrowStyle.systemImage : t.systemImage).frame(width: 20, height: 18)
            }
            .buttonStyle(.borderless)
            .background(tool == t ? Color.accentColor.opacity(0.25) : Color.clear)
            .cornerRadius(5)
            .help(t.title)
        }
    }

    private var colorButtons: some View {
        HStack(spacing: 6) {
            ForEach(ScreenshotAnnotationColor.presets) { c in
                Button { selectedColor = c.color; reskinActive() } label: {
                    Circle().fill(c.color).frame(width: 13, height: 13)
                        .overlay(Circle().stroke(selectedColor == c.color ? Color.primary : Color.secondary.opacity(0.4), lineWidth: selectedColor == c.color ? 2 : 1))
                }
                .buttonStyle(.plain)
                .help(c.title)
            }
            // Free color: opens the macOS system color wheel next to the toolbar.
            ColorWheelButton(color: $selectedColor, onChange: reskinActive)
        }
    }

    /// Re-apply the current color / width to the annotation just drawn with the
    /// active tool, so the sub-toolbar edits that one in place (and only it).
    private func reskinActive() {
        guard let id = activeAnnotationID, let idx = annotations.firstIndex(where: { $0.id == id }) else { return }
        annotations[idx].color = selectedColor
        annotations[idx].lineWidth = lineWidth
    }

    /// Swap the active arrow annotation between arrow / line / double-arrow,
    /// keeping its endpoints, color and width.
    private func reskinActiveArrow() {
        guard tool == .arrow, let id = activeAnnotationID,
              let idx = annotations.firstIndex(where: { $0.id == id }),
              annotations[idx].points.count == 2 else { return }
        let a = annotations[idx]
        let from = a.points[0], to = a.points[1]
        switch arrowStyle {
        case .arrow: annotations[idx] = .arrow(id: id, from: from, to: to, color: a.color, lineWidth: a.lineWidth)
        case .line: annotations[idx] = .line(id: id, from: from, to: to, color: a.color, lineWidth: a.lineWidth)
        case .doubleArrow: annotations[idx] = .doubleArrow(id: id, from: from, to: to, color: a.color, lineWidth: a.lineWidth)
        }
    }

    private func iconButton(_ name: String, enabled: Bool = true, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: name).frame(width: 20, height: 18) }
            .buttonStyle(.borderless)
            .disabled(!enabled)
    }

    /// Place the toolbar just below the selection; flip above if there's no room,
    /// and clamp horizontally so it never sits off-screen.
    private func toolbarCenter(_ sel: CGRect, _ size: CGSize) -> CGPoint {
        let estWidth: CGFloat = 500
        let estHeight: CGFloat = toolUsesColor ? 84 : 44
        var y = sel.maxY + 8 + estHeight / 2
        if y + estHeight / 2 > size.height - 6 { y = sel.minY - 8 - estHeight / 2 }
        if y - estHeight / 2 < 6 { y = min(size.height - estHeight / 2 - 6, sel.maxY - estHeight / 2 - 8) }
        let halfW = estWidth / 2
        let x = min(max(halfW + 6, sel.midX), size.width - halfW - 6)
        return CGPoint(x: x, y: y)
    }

    // MARK: - Loupe

    private func loupe(_ size: CGSize) -> some View {
        let probe = previewBitmap.flatMap { SelectionPixelProbe.probe(bitmap: $0, point: cursor, viewSize: size) }
        let hex = probe?.hexColor ?? "#000000"
        let rgb = Self.rgb(fromHex: hex)
        return VStack(alignment: .leading, spacing: 6) {
            if let previewImage {
                Loupe(image: previewImage, bounds: size, cursor: cursor)
            }
            Text("(\(Int(cursor.x)), \(Int(cursor.y)))")
                .font(.system(size: 11, weight: .medium, design: .monospaced)).foregroundColor(.white)
            HStack(spacing: 6) {
                RoundedRectangle(cornerRadius: 3).fill(Color(hex: hex)).frame(width: 12, height: 12)
                    .overlay(RoundedRectangle(cornerRadius: 3).stroke(.white.opacity(0.5)))
                Text(hexMode ? hex.uppercased() : "rgb(\(rgb.r), \(rgb.g), \(rgb.b))")
                    .font(.system(size: 11, weight: .medium, design: .monospaced)).foregroundColor(.white)
            }
            Text("按 C 复制颜色值").font(.system(size: 10)).foregroundColor(.white.opacity(0.7))
            Text("按 Shift 切换 RGB/HEX").font(.system(size: 10)).foregroundColor(.white.opacity(0.7))
        }
        .padding(8)
        .background(Color.black.opacity(0.8))
        .cornerRadius(8)
        .position(loupeCenter(size))
        .allowsHitTesting(false)
    }

    private func loupeCenter(_ size: CGSize) -> CGPoint {
        let w: CGFloat = 150, h: CGFloat = 210
        var x = cursor.x + 20 + w / 2
        var y = cursor.y + 20 + h / 2
        if x + w / 2 > size.width - 6 { x = cursor.x - 20 - w / 2 }
        if y + h / 2 > size.height - 6 { y = cursor.y - 20 - h / 2 }
        return CGPoint(x: max(w / 2 + 6, x), y: max(h / 2 + 6, y))
    }

    // MARK: - Gestures

    private func primaryDrag(_ size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .onChanged { v in
                cursor = SelectionGeometry.clamp(v.location, bounds: size)
                if case .idle = mode { beginDrag(v.startLocation, size) }
                updateDrag(v, size)
            }
            .onEnded { v in endDrag(v, size); mode = .idle }
    }

    private func beginDrag(_ start: CGPoint, _ size: CGSize) {
        if let sel = selection, let h = handleHit(start, sel) {
            mode = .resizing(sel, h)
            clearWindowCapture()
        } else if let sel = selection, let t = tool, sel.insetBy(dx: -4, dy: -4).contains(start) {
            mode = .annotating
            annoStart = start
            annoCurrent = start
            if t == .pen { penPoints = [start] }
        } else if let sel = selection, tool == nil, sel.contains(start) {
            mode = .moving(sel)
            clearWindowCapture()
        } else {
            mode = .drawing
            clearWindowCapture()
        }
    }

    private func updateDrag(_ v: DragGesture.Value, _ size: CGSize) {
        let start = SelectionGeometry.clamp(v.startLocation, bounds: size)
        let now = SelectionGeometry.clamp(v.location, bounds: size)
        switch mode {
        case .drawing:
            if let ratio = aspectLock {
                selection = Self.aspectConstrainedRect(from: start, to: now, ratio: ratio, bounds: size)
            } else {
                selection = SelectionGeometry.normalizedRect(from: start, to: now)
            }
        case .moving(let origin):
            selection = SelectionGeometry.move(origin, by: v.translation, bounds: size)
        case .resizing(let origin, let h):
            selection = resized(origin, handle: h, translation: v.translation, bounds: size)
        case .annotating:
            annoCurrent = now
            if tool == .pen { penPoints.append(now) }
        case .idle:
            break
        }
    }

    private func endDrag(_ v: DragGesture.Value, _ size: CGSize) {
        let start = SelectionGeometry.clamp(v.startLocation, bounds: size)
        let now = SelectionGeometry.clamp(v.location, bounds: size)
        if case .drawing = mode {
            let rect = SelectionGeometry.normalizedRect(from: start, to: now)
            if rect.width < 6, rect.height < 6 {
                // A click (not a drag): select the top-most window under the
                // cursor and grab its true, un-occluded content.
                if let item = windowItem(at: start) {
                    selection = item.rect
                    selectedWindowID = item.id
                    captureWindow(item.id)
                }
            } else if let ratio = aspectLock {
                let constrained = Self.aspectConstrainedRect(from: start, to: now, ratio: ratio, bounds: size)
                selection = SelectionGeometry.isValidSelection(constrained) ? constrained : nil
            } else {
                selection = SelectionGeometry.isValidSelection(rect) ? rect : nil
            }
        } else if case .annotating = mode, let t = tool {
            appendAnnotation(t, from: start, to: now)
        }
        annoStart = nil
        annoCurrent = nil
    }

    /// On-screen, normal-layer windows in front-to-back order (the order
    /// `CGWindowListCopyWindowInfo` returns with `.optionOnScreenOnly`). Only
    /// these — actually visible, top-level windows — are selectable.
    private func detectWindows() -> [WindowItem] {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
        var items: [WindowItem] = []
        for info in list {
            // Note: we DON'T exclude Atlas's own PID — its normal windows are
            // selectable too. The capture overlay itself sits above the normal
            // window layer (layer != 0), so the `layer == 0` filter drops it.
            guard let layer = info[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
            if let alpha = info[kCGWindowAlpha as String] as? Double, alpha < 0.1 { continue }
            guard let id = info[kCGWindowNumber as String] as? CGWindowID else { continue }
            guard let bounds = info[kCGWindowBounds as String] as? [String: CGFloat],
                  let x = bounds["X"], let y = bounds["Y"], let w = bounds["Width"], let h = bounds["Height"],
                  w >= 40, h >= 40 else { continue }
            items.append(WindowItem(id: id, rect: CGRect(x: x, y: y, width: w, height: h)))
        }
        return items
    }

    /// The top-most window under the point (first in front-to-back order), i.e.
    /// the one the user actually sees there.
    private func windowItem(at point: CGPoint) -> WindowItem? {
        windowItems.first { $0.rect.contains(point) }
    }

    private func windowRect(at point: CGPoint) -> CGRect? {
        windowItem(at: point)?.rect
    }

    /// Capture the real, un-occluded content of a specific window by its ID.
    /// `.optionIncludingWindow` composites ONLY that window, so the result is the
    /// window's own pixels — never the windows layered on top of it — regardless
    /// of z-order. Synchronous, so the selection shows the true content at once.
    private func captureWindow(_ id: CGWindowID) {
        let options: CGWindowImageOption = [.boundsIgnoreFraming, .bestResolution]
        guard let cg = CGWindowListCreateImage(.null, .optionIncludingWindow, id, options) else { return }
        windowCaptureData = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])
    }

    private func clearWindowCapture() {
        selectedWindowID = nil
        windowCaptureData = nil
    }

    /// Eraser: delete the top-most annotation under the point.
    private func eraseAnnotation(at point: CGPoint) {
        if let idx = annotations.lastIndex(where: { $0.bounds.insetBy(dx: -6, dy: -6).contains(point) }) {
            let removed = annotations.remove(at: idx)
            redoStack.append(removed)
            if activeAnnotationID == removed.id { activeAnnotationID = nil }
        }
    }

    private func buildAnnotation(_ t: ScreenshotTool, from start: CGPoint, to end: CGPoint, counterNumber: Int) -> ScreenshotAnnotation? {
        let color = selectedColor
        let width = lineWidth
        let rect = CGRect(x: min(start.x, end.x), y: min(start.y, end.y), width: abs(start.x - end.x), height: abs(start.y - end.y)).integral
        switch t {
        case .select, .eraser: return nil
        case .rectangle: return .rectangle(rect: rect, color: color, lineWidth: width)
        case .ellipse: return .ellipse(rect: rect, color: color, lineWidth: width)
        case .arrow:
            switch arrowStyle {
            case .arrow: return .arrow(from: start, to: end, color: color, lineWidth: width)
            case .line: return .line(from: start, to: end, color: color, lineWidth: width)
            case .doubleArrow: return .doubleArrow(from: start, to: end, color: color, lineWidth: width)
            }
        case .line: return .line(from: start, to: end, color: color, lineWidth: width)
        case .pen:
            let pts = penPoints.count >= 2 ? penPoints : [start, end]
            return .pen(points: pts, color: color, lineWidth: width)
        case .highlight: return .highlight(rect: rect, color: color, lineWidth: width)
        case .counter: return .counter(number: counterNumber, center: end, color: color)
        case .text: return .text(value: "Text", rect: rect.width > 8 ? rect : CGRect(x: start.x, y: start.y, width: 80, height: 26), color: color)
        case .pixelate: return .pixelate(rect: rect)
        case .solidFill: return .solidFill(rect: rect, color: color)
        case .blur: return .blur(rect: rect)
        case .measure: return .measure(from: start, to: end, color: color, lineWidth: width)
        case .spotlight: return .spotlight(rect: rect)
        case .magnifier:
            let side = max(60, min(rect.width, rect.height) > 8 ? min(rect.width, rect.height) : 120)
            return .magnifier(rect: CGRect(x: start.x, y: start.y, width: side, height: side), lineWidth: width)
        case .sticker:
            // The quick capture overlay doesn't offer the sticker tool; it's
            // available in the full editor.
            return nil
        case .pasteImage:
            return nil
        }
    }

    /// The annotation currently being dragged, for live preview.
    private var previewAnnotation: ScreenshotAnnotation? {
        guard case .annotating = mode, let t = tool, let s = annoStart, let c = annoCurrent else { return nil }
        return buildAnnotation(t, from: s, to: c, counterNumber: counter + 1)
    }

    private func appendAnnotation(_ t: ScreenshotTool, from start: CGPoint, to end: CGPoint) {
        if t == .eraser { eraseAnnotation(at: end); return }
        if t == .pasteImage { pasteClipboardImage(at: end); return }
        if t == .counter { counter += 1 }
        guard let anno = buildAnnotation(t, from: start, to: end, counterNumber: counter) else { penPoints = []; return }
        annotations.append(anno)
        activeAnnotationID = anno.id
        penPoints = []
        redoStack.removeAll()
    }

    private func pasteClipboardImage(at point: CGPoint) {
        guard let data = ScreenshotEditorView.clipboardImagePNG(), let rep = NSBitmapImageRep(data: data) else { return }
        let w = CGFloat(min(rep.pixelsWide, 320))
        let h = CGFloat(rep.pixelsHigh) * (w / CGFloat(max(1, rep.pixelsWide)))
        annotations.append(.image(data: data, rect: CGRect(x: point.x - w / 2, y: point.y - h / 2, width: w, height: h)))
        redoStack.removeAll()
    }

    private func addCapture() {
        SnipasteCaptureWindow.addCapture { data in
            guard let data, let rep = NSBitmapImageRep(data: data) else { return }
            let w = CGFloat(min(rep.pixelsWide, 320))
            let h = CGFloat(rep.pixelsHigh) * (w / CGFloat(max(1, rep.pixelsWide)))
            let center = selection.map { CGPoint(x: $0.midX, y: $0.midY) } ?? CGPoint(x: viewSize.width / 2, y: viewSize.height / 2)
            annotations.append(.image(data: data, rect: CGRect(x: center.x - w / 2, y: center.y - h / 2, width: w, height: h)))
            redoStack.removeAll()
        }
    }

    private func handleHit(_ point: CGPoint, _ sel: CGRect) -> Handle? {
        Handle.allCases.first { handlePoint($0, sel).distance(to: point) <= 10 }
    }

    private func handlePoint(_ h: Handle, _ r: CGRect) -> CGPoint {
        switch h {
        case .topLeft: return CGPoint(x: r.minX, y: r.minY)
        case .top: return CGPoint(x: r.midX, y: r.minY)
        case .topRight: return CGPoint(x: r.maxX, y: r.minY)
        case .right: return CGPoint(x: r.maxX, y: r.midY)
        case .bottomRight: return CGPoint(x: r.maxX, y: r.maxY)
        case .bottom: return CGPoint(x: r.midX, y: r.maxY)
        case .bottomLeft: return CGPoint(x: r.minX, y: r.maxY)
        case .left: return CGPoint(x: r.minX, y: r.midY)
        }
    }

    private func resized(_ r: CGRect, handle: Handle, translation: CGSize, bounds: CGSize) -> CGRect {
        var minX = r.minX, minY = r.minY, maxX = r.maxX, maxY = r.maxY
        let dx = translation.width, dy = translation.height
        switch handle {
        case .topLeft: minX += dx; minY += dy
        case .top: minY += dy
        case .topRight: maxX += dx; minY += dy
        case .right: maxX += dx
        case .bottomRight: maxX += dx; maxY += dy
        case .bottom: maxY += dy
        case .bottomLeft: minX += dx; maxY += dy
        case .left: minX += dx
        }
        let a = SelectionGeometry.clamp(CGPoint(x: minX, y: minY), bounds: bounds)
        let b = SelectionGeometry.clamp(CGPoint(x: maxX, y: maxY), bounds: bounds)
        let rect = SelectionGeometry.normalizedRect(from: a, to: b)
        return SelectionGeometry.isValidSelection(rect) ? rect : r
    }

    // MARK: - Keyboard + finish

    private func installKeyMonitor() {
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown]) { event in
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "c": copyColorValue(); return nil
            default: break
            }
            if event.keyCode == 56 { hexMode.toggle(); return nil } // shift (rare via keyDown)
            return event
        }
        // Toggle hex/RGB on Shift via flagsChanged.
        _ = NSEvent.addLocalMonitorForEvents(matching: [.flagsChanged]) { event in
            if event.modifierFlags.contains(.shift) { hexMode.toggle() }
            return event
        }
    }

    private func copyColorValue() {
        guard let bitmap = previewBitmap,
              let probe = SelectionPixelProbe.probe(bitmap: bitmap, point: cursor, viewSize: viewSize) else { return }
        let rgb = Self.rgb(fromHex: probe.hexColor)
        let value = hexMode ? probe.hexColor.uppercased() : "rgb(\(rgb.r), \(rgb.g), \(rgb.b))"
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(value, forType: .string)
    }

    private func handleKey(_ command: SelectionKeyboardCommand, _ size: CGSize) {
        switch command {
        case .capture: finish(.copy)
        case .cancel: cancel()
        case let .nudge(direction, large):
            guard let sel = selection else { return }
            selection = SelectionGeometry.move(sel, by: SelectionGeometry.nudgeDelta(direction, isLargeStep: large), bounds: size)
        case .selectFullScreen:
            clearWindowCapture()
            selection = CGRect(origin: .zero, size: size)
            mode = .idle
        case .cycleAspectLock:
            let cycle: [CGFloat?] = [nil, 1, 4.0 / 3.0, 16.0 / 9.0]
            let currentIndex = cycle.firstIndex(where: { $0 == aspectLock }) ?? 0
            aspectLock = cycle[(currentIndex + 1) % cycle.count]
        }
    }

    /// Drag rect constrained to `ratio` (w/h), anchored at the drag start and
    /// following the drag direction; width drives height.
    static func aspectConstrainedRect(from start: CGPoint, to now: CGPoint, ratio: CGFloat, bounds: CGSize) -> CGRect {
        let signX: CGFloat = now.x >= start.x ? 1 : -1
        let signY: CGFloat = now.y >= start.y ? 1 : -1
        let width = abs(now.x - start.x)
        let height = width / ratio
        let rect = CGRect(x: start.x, y: start.y, width: width * signX, height: height * signY).standardized
        return rect.intersection(CGRect(origin: .zero, size: bounds))
    }

    private enum FinishAction { case copy, save, pin }

    private func finish(_ action: FinishAction) {
        guard let data = renderRegion() else { cancel(); return }
        func copyToPasteboard() {
            NSPasteboard.general.clearContents()
            if let image = NSImage(data: data) { NSPasteboard.general.writeObjects([image]) }
        }
        switch action {
        case .copy:
            copyToPasteboard()
        case .save:
            try? data.write(to: settings.saveURL())
            if settings.autoCopyOnFinish { copyToPasteboard() }
        case .pin:
            PinnedScreenshotWindow.show(data: data)
            if settings.autoCopyOnFinish { copyToPasteboard() }
        }
        settings.record(data)
        onClose()
    }

    private func cancel() { onClose() }

    private func renderRegion() -> Data? {
        guard let sel = selection, viewSize.width > 0 else { return nil }

        let basePNG: Data
        let pixelRect: CGRect
        if let winData = windowCaptureData, let rep = NSBitmapImageRep(data: winData) {
            // A window was selected: use its real, un-occluded content directly.
            basePNG = winData
            pixelRect = CGRect(x: 0, y: 0, width: rep.pixelsWide, height: rep.pixelsHigh)
        } else {
            guard let bitmap = previewBitmap, let cg = bitmap.cgImage else { return nil }
            let scaleX = CGFloat(bitmap.pixelsWide) / viewSize.width
            let scaleY = CGFloat(bitmap.pixelsHigh) / viewSize.height
            let pr = CGRect(x: sel.minX * scaleX, y: sel.minY * scaleY, width: sel.width * scaleX, height: sel.height * scaleY).integral
            guard let cropped = cg.cropping(to: pr),
                  let croppedPNG = NSBitmapImageRep(cgImage: cropped).representation(using: .png, properties: [:]) else { return nil }
            basePNG = croppedPNG
            pixelRect = pr
        }

        let translated = annotations.map { translate($0, by: CGPoint(x: -sel.minX, y: -sel.minY)) }
        let shot = CapturedScreenshot(pngData: basePNG, rect: pixelRect)
        let rendered = ScreenshotEditorRenderer.renderedPNGData(screenshot: shot, annotations: translated, canvasSize: sel.size)
        return backdropOn ? ScreenshotEditorRenderer.applyBackdrop(rendered) : rendered
    }

    private func translate(_ a: ScreenshotAnnotation, by d: CGPoint) -> ScreenshotAnnotation {
        ScreenshotAnnotation(
            id: a.id, kind: a.kind,
            bounds: a.bounds.offsetBy(dx: d.x, dy: d.y),
            color: a.color, lineWidth: a.lineWidth,
            points: a.points.map { CGPoint(x: $0.x + d.x, y: $0.y + d.y) }
        )
    }

    private static func rgb(fromHex hex: String) -> (r: Int, g: Int, b: Int) {
        let s = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        guard s.count == 6, let v = Int(s, radix: 16) else { return (0, 0, 0) }
        return ((v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff)
    }
}

private struct ArrowShape: Shape {
    let points: [CGPoint]
    var doubleHeaded: Bool = false
    func path(in rect: CGRect) -> Path {
        var path = Path()
        guard points.count == 2 else { return path }
        let start = points[0], end = points[1]
        path.move(to: start); path.addLine(to: end)
        let len: CGFloat = 14, spread = CGFloat.pi / 7
        func head(at tip: CGPoint, from origin: CGPoint) {
            let angle = atan2(tip.y - origin.y, tip.x - origin.x)
            path.move(to: tip)
            path.addLine(to: CGPoint(x: tip.x - len * cos(angle - spread), y: tip.y - len * sin(angle - spread)))
            path.move(to: tip)
            path.addLine(to: CGPoint(x: tip.x - len * cos(angle + spread), y: tip.y - len * sin(angle + spread)))
        }
        head(at: end, from: start)
        if doubleHeaded { head(at: start, from: end) }
        return path
    }
}

private struct Loupe: View {
    let image: NSImage
    let bounds: CGSize
    let cursor: CGPoint

    var body: some View {
        let border = RoundedRectangle(cornerRadius: 8)
        Image(nsImage: image)
            .resizable().scaledToFill()
            .frame(width: bounds.width, height: bounds.height)
            .scaleEffect(4, anchor: .topLeading)
            .offset(x: -cursor.x * 4 + 67, y: -cursor.y * 4 + 67)
            .frame(width: 134, height: 134)
            .clipShape(border)
            .overlay(border.stroke(.white.opacity(0.9), lineWidth: 1))
            .overlay(LoupeCross().stroke(.white.opacity(0.85), lineWidth: 1))
    }
}

private struct LoupeCross: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY)); path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
        path.move(to: CGPoint(x: rect.minX, y: rect.midY)); path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return path
    }
}

private extension CGPoint {
    func distance(to other: CGPoint) -> CGFloat { hypot(x - other.x, y - other.y) }
}
