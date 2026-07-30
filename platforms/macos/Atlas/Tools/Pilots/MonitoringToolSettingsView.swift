import SwiftUI

struct MonitoringToolSettingsView: View {
    private let store: MonitoringToolSettingsStore
    @State private var settings: MonitoringToolSettings
    @State private var statusMessage: String?

    init(store: MonitoringToolSettingsStore = MonitoringToolSettingsStore()) {
        self.store = store
        _settings = State(initialValue: (try? store.load()) ?? MonitoringToolSettings())
    }

    var body: some View {
        Form {
            Section(OfficialToolCatalog.tool(for: "monitoring")!.title) {
                Picker(settingsText(.refreshInterval), selection: $settings.intervalMilliseconds) {
                    Text(settingsText(.twoHundredFiftyMilliseconds)).tag(UInt32(250))
                    Text(settingsText(.fiveHundredMilliseconds)).tag(UInt32(500))
                    Text(settingsText(.oneSecond)).tag(UInt32(1_000))
                    Text(settingsText(.twoSeconds)).tag(UInt32(2_000))
                    Text(settingsText(.fiveSeconds)).tag(UInt32(5_000))
                }
                Toggle(settingsText(.cpu), isOn: $settings.showCPU)
                Toggle(settingsText(.memory), isOn: $settings.showMemory)
                Toggle(settingsText(.network), isOn: $settings.showNetwork)
            }

            HStack {
                Button(settingsText(.save)) {
                    do {
                        try store.save(settings)
                        statusMessage = settingsText(.saved)
                    } catch {
                        statusMessage = error.localizedDescription
                    }
                }
                if let statusMessage {
                    Text(statusMessage)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
    }
}
