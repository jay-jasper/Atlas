import SwiftUI

struct ScreenshotToolSettingsView: View {
    private let store: ScreenshotFeatureSettingsStore
    @State private var settings: ScreenshotFeatureSettings
    @State private var identity = UUID()

    init(store: ScreenshotFeatureSettingsStore = ScreenshotFeatureSettingsStore()) {
        self.store = store
        _settings = State(initialValue: (try? store.load()) ?? .defaultEnabled)
    }

    var body: some View {
        ScreenshotFeatureSettingsPanel(
            settings: settings,
            onSave: { updated in
                try? store.save(updated)
                settings = updated
                identity = UUID()
            }
        )
        .id(identity)
    }
}
