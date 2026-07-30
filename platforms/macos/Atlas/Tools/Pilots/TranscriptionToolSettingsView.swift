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
            Picker(settingsText(.provider), selection: $settings.provider) {
                Text(settingsText(.whisperLocal)).tag(TranscriptionProvider.whisper)
                Text(settingsText(.appleSpeech)).tag(TranscriptionProvider.appleSpeech)
            }
            if settings.provider == .whisper {
                Picker(settingsText(.model), selection: $settings.model) {
                    ForEach(WhisperModel.allCases) { model in
                        Text("\(model.displayName) · \(model.sizeMB) MB").tag(model)
                    }
                }
            }
            Toggle(settingsText(.generateSRT), isOn: $settings.outputSRT)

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
