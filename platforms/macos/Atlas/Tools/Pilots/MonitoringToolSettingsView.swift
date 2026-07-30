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
            Section("Monitoring") {
                Picker("Refresh interval", selection: $settings.intervalMilliseconds) {
                    Text("250 ms").tag(UInt32(250))
                    Text("500 ms").tag(UInt32(500))
                    Text("1 second").tag(UInt32(1_000))
                    Text("2 seconds").tag(UInt32(2_000))
                    Text("5 seconds").tag(UInt32(5_000))
                }
                Toggle("CPU", isOn: $settings.showCPU)
                Toggle("Memory", isOn: $settings.showMemory)
                Toggle("Network", isOn: $settings.showNetwork)
            }

            HStack {
                Button("Save") {
                    do {
                        try store.save(settings)
                        statusMessage = "Saved"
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
