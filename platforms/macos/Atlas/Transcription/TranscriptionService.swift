import AppKit
import Foundation

@MainActor
final class TranscriptionService: ObservableObject {
    @Published var provider: TranscriptionProvider = .whisper
    @Published var model: WhisperModel = .base
    @Published private(set) var segments: [TranscriptSegment] = []
    @Published private(set) var isTranscribing = false
    @Published private(set) var statusMessage = ""
    @Published private(set) var isDownloadingModel = false

    private let whisperTranscriber: Transcribing
    private let appleSpeechTranscriber: Transcribing
    private let modelStore: WhisperModelStore
    private let resourceManager: ResourcePackManager
    private var transcriptionTask: Task<Void, Never>?

    init(
        whisperTranscriber: Transcribing = WhisperCLITranscriber(),
        appleSpeechTranscriber: Transcribing = SpeechFileTranscriber(),
        resourceManager: ResourcePackManager? = nil
    ) {
        let resourceManager = resourceManager ?? ResourcePackManager(
            root: ToolDataCleaner.applicationSupportRoot()
                .appendingPathComponent("Resources", isDirectory: true)
        )
        self.whisperTranscriber = whisperTranscriber
        self.appleSpeechTranscriber = appleSpeechTranscriber
        self.resourceManager = resourceManager
        self.modelStore = WhisperModelStore(resourceManager: resourceManager)
    }

    var isSelectedModelInstalled: Bool {
        provider == .appleSpeech || modelStore.isInstalled(model)
    }

    func downloadSelectedModel() {
        guard provider == .whisper else { return }
        let selectedModel = model
        isDownloadingModel = true
        statusMessage = "Downloading \(selectedModel.displayName) model…"
        Task {
            await resourceManager.download(resourceID: selectedModel.resourceID)
            isDownloadingModel = false
            if resourceManager.isInstalled(selectedModel.resourceID) {
                statusMessage = "\(selectedModel.displayName) model is ready."
            } else if case let .failed(code) = resourceManager.state(for: selectedModel.resourceID) {
                statusMessage = code
            } else {
                statusMessage = "Model download was cancelled."
            }
        }
    }

    func transcribe(url: URL) {
        guard !isTranscribing else { return }
        isTranscribing = true
        statusMessage = ""
        let transcriber = provider == .whisper
            ? whisperTranscriber
            : appleSpeechTranscriber
        let model = self.model
        let modelURL = provider == .whisper ? try? modelStore.url(for: model) : nil
        transcriptionTask = Task {
            do {
                let result = try await Task.detached(priority: .userInitiated) {
                    try transcriber.transcribe(
                        fileURL: url,
                        model: model,
                        modelURL: modelURL
                    )
                }.value
                try Task.checkCancellation()
                segments = result
                isTranscribing = false
                statusMessage = result.isEmpty ? "No speech detected." : ""
            } catch is CancellationError {
                isTranscribing = false
                statusMessage = ""
            } catch {
                isTranscribing = false
                statusMessage = error.localizedDescription
            }
        }
    }

    func cancel() {
        transcriptionTask?.cancel()
        transcriptionTask = nil
        isTranscribing = false
        statusMessage = ""
    }

    func exportSRT() -> String { TranscriptionFormatter.srt(segments) }
    func plainText() -> String { TranscriptionFormatter.plainText(segments) }

    func copySRT() {
        guard !segments.isEmpty else { return }
        _ = NSPasteboard.general.clearContents()
        _ = NSPasteboard.general.setString(exportSRT(), forType: .string)
    }
}
