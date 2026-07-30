import SwiftUI

struct TranscriptionToolSettingsView: View {
    private let store: TranscriptionToolSettingsStore
    @State private var settings: TranscriptionToolSettings
    @State private var statusMessage: String?

    init(store: TranscriptionToolSettingsStore = TranscriptionToolSettingsStore()) {
        self.store = store
        _settings = State(
            initialValue: (try? store.load()) ?? TranscriptionToolSettings()
        )
    }

    var body: some View {
        Form {
            Picker("Provider", selection: $settings.provider) {
                Text("Whisper (local)").tag(TranscriptionProvider.whisper)
                Text("Apple Speech").tag(TranscriptionProvider.appleSpeech)
            }
            if settings.provider == .whisper {
                Picker("Model", selection: $settings.model) {
                    ForEach(WhisperModel.allCases) { model in
                        Text("\(model.displayName) · \(model.sizeMB) MB").tag(model)
                    }
                }
            }
            Toggle("Generate SRT output", isOn: $settings.outputSRT)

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
