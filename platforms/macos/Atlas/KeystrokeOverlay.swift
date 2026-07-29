import AppKit

/// Shows the keys being pressed while a recording runs — the "keystroke
/// overlay" Snapzy provides for tutorials and demos.
///
/// Needs Accessibility, like the click highlighter: without it a global key
/// monitor receives nothing, so `start()` reports failure and the caller
/// degrades silently.
@MainActor
final class KeystrokeOverlay {
    private var monitor: Any?
    private var panel: NSPanel?
    private var label: NSTextField?
    private var clearWorkItem: DispatchWorkItem?

    func start() -> Bool {
        guard AXIsProcessTrusted() else { return false }
        monitor = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown, .flagsChanged]) { [weak self] event in
            Task { @MainActor in
                self?.show(KeystrokeOverlay.describe(event))
            }
        }
        return monitor != nil
    }

    func stop() {
        if let monitor {
            NSEvent.removeMonitor(monitor)
        }
        monitor = nil
        clearWorkItem?.cancel()
        clearWorkItem = nil
        panel?.orderOut(nil)
        panel = nil
        label = nil
    }

    /// Human-readable form of a key event: modifiers plus the key itself.
    /// Returns nil for a bare modifier release, which should not flash the HUD.
    nonisolated static func describe(_ event: NSEvent) -> String? {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        var parts = ""
        if flags.contains(.control) { parts += "⌃" }
        if flags.contains(.option) { parts += "⌥" }
        if flags.contains(.shift) { parts += "⇧" }
        if flags.contains(.command) { parts += "⌘" }

        if event.type == .flagsChanged {
            return parts.isEmpty ? nil : parts
        }

        let key = atlasKeyChar(forKeyCode: Int(event.keyCode))
        return parts + key
    }

    private func show(_ text: String?) {
        guard let text, !text.isEmpty else { return }
        ensurePanel()
        label?.stringValue = text
        panel?.orderFrontRegardless()

        clearWorkItem?.cancel()
        let work = DispatchWorkItem { [weak self] in
            self?.panel?.orderOut(nil)
        }
        clearWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: work)
    }

    private func ensurePanel() {
        guard panel == nil else { return }
        guard let screen = NSScreen.main else { return }

        let size = NSSize(width: 220, height: 56)
        let origin = NSPoint(
            x: screen.frame.midX - size.width / 2,
            y: screen.visibleFrame.minY + 80
        )
        let newPanel = NSPanel(
            contentRect: NSRect(origin: origin, size: size),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        newPanel.level = .screenSaver
        newPanel.backgroundColor = .clear
        newPanel.isOpaque = false
        newPanel.hasShadow = false
        newPanel.ignoresMouseEvents = true
        newPanel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]

        let background = NSView(frame: NSRect(origin: .zero, size: size))
        background.wantsLayer = true
        background.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.72).cgColor
        background.layer?.cornerRadius = 14

        let field = NSTextField(labelWithString: "")
        field.font = .systemFont(ofSize: 26, weight: .semibold)
        field.textColor = .white
        field.alignment = .center
        field.frame = NSRect(x: 0, y: 10, width: size.width, height: 36)
        background.addSubview(field)

        newPanel.contentView = background
        panel = newPanel
        label = field
    }
}
