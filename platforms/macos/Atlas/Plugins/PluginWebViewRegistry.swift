import WebKit

struct PluginWebViewKey: Hashable, Sendable {
    let pluginID: String
    let sessionID: String
    let nodeID: String
}

@MainActor
final class PluginWebViewRegistry {
    private final class WeakWebView {
        weak var value: WKWebView?

        init(_ value: WKWebView) {
            self.value = value
        }
    }

    private struct Entry {
        let webView: WeakWebView
        let generation: UInt64
        var cancellations: [UUID: () -> Void]
    }

    private var entries: [PluginWebViewKey: Entry] = [:]
    private var nextGeneration: UInt64 = 0

    @discardableResult
    func register(_ webView: WKWebView, for key: PluginWebViewKey) -> UInt64 {
        entries[key]?.cancellations.values.forEach { $0() }
        nextGeneration &+= 1
        entries[key] = Entry(
            webView: WeakWebView(webView),
            generation: nextGeneration,
            cancellations: [:]
        )
        return nextGeneration
    }

    func resolve(_ key: PluginWebViewKey, generation: UInt64? = nil) -> WKWebView? {
        guard let entry = entries[key],
              generation == nil || entry.generation == generation,
              let webView = entry.webView.value
        else {
            return nil
        }
        return webView
    }

    func generation(for key: PluginWebViewKey) -> UInt64? {
        entries[key]?.generation
    }

    func unregister(_ key: PluginWebViewKey, generation: UInt64) {
        guard entries[key]?.generation == generation else { return }
        entries[key]?.cancellations.values.forEach { $0() }
        entries.removeValue(forKey: key)
    }

    @discardableResult
    func trackCancellation(for key: PluginWebViewKey, _ cancel: @escaping () -> Void) -> UUID? {
        guard var entry = entries[key] else { return nil }
        let id = UUID()
        entry.cancellations[id] = cancel
        entries[key] = entry
        return id
    }

    func removeCancellation(_ id: UUID, for key: PluginWebViewKey) {
        guard var entry = entries[key] else { return }
        entry.cancellations.removeValue(forKey: id)
        entries[key] = entry
    }

    func cancelSession(pluginID: String, sessionID: String) {
        let keys = entries.keys.filter {
            $0.pluginID == pluginID && $0.sessionID == sessionID
        }
        for key in keys {
            entries[key]?.cancellations.values.forEach { $0() }
            entries.removeValue(forKey: key)
        }
    }
}
