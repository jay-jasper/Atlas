import Foundation

enum PluginAIEngineStatus: Equatable {
    case unconfigured(recovery: String)
    case configured(kind: String, name: String, reasoning: Bool)
}

struct PluginAIInputMessage: Decodable, Equatable {
    let role: String
    let content: String
}

@MainActor
protocol PluginAIEngine: AnyObject {
    func status() -> PluginAIEngineStatus
    func start(
        systemPrompt: String,
        messages: [PluginAIInputMessage],
        sink: any AiChatStreamDelegate
    ) throws -> UInt64
    func cancel(requestID: UInt64)
}

@MainActor
final class LivePluginAIEngine: PluginAIEngine {
    private enum ResolvedEngine {
        case cli(id: String, path: String, model: String?, name: String)
        case byok(provider: AiProviderConfig, apiKey: String)
    }

    private let engineStore: AIEngineStore
    private let keyVault: AIKeyVault

    init(
        engineStore: AIEngineStore? = nil,
        keyVault: AIKeyVault = AIKeyVault(),
        storageDirectory: URL = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Atlas/ai", isDirectory: true)
    ) {
        self.engineStore = engineStore ?? AIEngineStore()
        self.keyVault = keyVault
        aiSetStorageDir(path: storageDirectory.path)
    }

    func status() -> PluginAIEngineStatus {
        guard let engine = try? resolve() else {
            return .unconfigured(recovery: "Configure an AI engine in Atlas settings.")
        }
        switch engine {
        case .cli(_, _, _, let name):
            return .configured(kind: "cli", name: name, reasoning: false)
        case .byok(let provider, _):
            return .configured(kind: "byok", name: provider.name, reasoning: true)
        }
    }

    func start(
        systemPrompt: String,
        messages: [PluginAIInputMessage],
        sink: any AiChatStreamDelegate
    ) throws -> UInt64 {
        let ffiMessages = messages.map {
            AiGenerateMessage(role: $0.role, content: $0.content)
        }
        switch try resolve() {
        case .cli(let id, let path, let model, _):
            return try aiGenerateViaCli(
                cliId: id,
                cliPath: path,
                model: model,
                systemPrompt: systemPrompt,
                messages: ffiMessages,
                delegate: sink
            )
        case .byok(let provider, let apiKey):
            return try aiGenerateMessage(
                provider: provider,
                apiKey: apiKey,
                systemPrompt: systemPrompt,
                messages: ffiMessages,
                delegate: sink
            )
        }
    }

    func cancel(requestID: UInt64) {
        aiCancel(requestId: requestID)
    }

    private func resolve() throws -> ResolvedEngine {
        guard let selected = engineStore.engine else {
            throw PluginAIAdapterError.notConfigured
        }
        switch selected {
        case .cli(let id, let path, let model):
            guard !id.isEmpty, !path.isEmpty else {
                throw PluginAIAdapterError.notConfigured
            }
            return .cli(id: id, path: path, model: model, name: selected.label)
        case .byok(let providerID):
            guard let provider = try aiListProviders().first(where: { $0.id == providerID }),
                  let apiKey = keyVault.key(providerID: providerID),
                  !apiKey.isEmpty
            else {
                throw PluginAIAdapterError.notConfigured
            }
            return .byok(provider: provider, apiKey: apiKey)
        }
    }
}

enum PluginAIAdapterError: LocalizedError {
    case invalidPayload
    case unsupportedOperation
    case notConfigured

    var errorDescription: String? {
        switch self {
        case .invalidPayload: "invalid-argument"
        case .unsupportedOperation: "unsupported-operation"
        case .notConfigured: "ai-not-configured"
        }
    }
}

@MainActor
final class PluginAIAdapter: PlatformCapabilityAdapter {
    private struct Payload: Decodable {
        let action: String
        let systemPrompt: String?
        let messages: [PluginAIInputMessage]?
        let jobId: String?
        let cursor: Int?
    }

    let capabilities: Set<String> = ["ai.generate"]

    private let engine: any PluginAIEngine
    private let jobs: PluginAIJobStore
    private let pollInterval: Duration
    private let maxPollAttempts: Int
    private let sleep: @MainActor (Duration) async -> Void
    private var sinks: [String: PluginAIStreamSink] = [:]

    init(
        engine: (any PluginAIEngine)? = nil,
        jobs: PluginAIJobStore? = nil,
        pollInterval: Duration = .milliseconds(50),
        maxPollAttempts: Int = 300,
        sleep: @escaping @MainActor (Duration) async -> Void = {
            try? await Task.sleep(for: $0)
        }
    ) {
        self.engine = engine ?? LivePluginAIEngine()
        self.jobs = jobs ?? PluginAIJobStore()
        self.pollInterval = pollInterval
        self.maxPollAttempts = max(0, maxPollAttempts)
        self.sleep = sleep
    }

    func perform(
        context: PluginCapabilityContext,
        request: PluginHostRequestPayload
    ) async throws -> Any {
        guard request.capability == "ai.generate", request.operation == "generate" else {
            throw PluginAIAdapterError.unsupportedOperation
        }
        let payload: Payload
        do {
            payload = try JSONDecoder().decode(Payload.self, from: Data(request.payload))
        } catch {
            throw PluginAIAdapterError.invalidPayload
        }
        switch payload.action {
        case "status":
            return statusResponse()
        case "start":
            return try start(context: context, requestBytes: request.payload.count, payload: payload)
        case "next":
            return try await next(context: context, payload: payload)
        case "cancel":
            return try cancel(context: context, payload: payload)
        default:
            throw PluginAIAdapterError.unsupportedOperation
        }
    }

    func cancelSession(pluginID: String, sessionID: String) {
        let owner = PluginAIJobOwner(pluginID: pluginID, sessionID: sessionID)
        for requestID in jobs.cancel(owner: owner) {
            engine.cancel(requestID: requestID)
        }
        sinks = sinks.filter { $0.value.owner != owner }
    }

    fileprivate func append(jobID: String, kind: PluginAIEventKind, text: String) {
        do {
            try jobs.append(jobID: jobID, kind: kind, text: text)
        } catch {
            if let owner = sinks[jobID]?.owner,
               let requestID = try? jobs.requestID(jobID: jobID, owner: owner) {
                engine.cancel(requestID: requestID)
            }
            try? jobs.markTerminal(
                jobID: jobID,
                terminal: .failed(
                    code: "ai-output-limit",
                    message: "Atlas AI output exceeded the plugin limit."
                )
            )
            sinks.removeValue(forKey: jobID)
        }
    }

    fileprivate func finish(jobID: String, terminal: PluginAIJobTerminal) {
        try? jobs.markTerminal(jobID: jobID, terminal: terminal)
        sinks.removeValue(forKey: jobID)
    }

    private func statusResponse() -> [String: Any] {
        switch engine.status() {
        case .unconfigured(let recovery):
            return [
                "configured": false,
                "reasoningAvailable": false,
                "recovery": recovery,
            ]
        case .configured(let kind, let name, let reasoning):
            return [
                "configured": true,
                "engineKind": kind,
                "engineName": name,
                "reasoningAvailable": reasoning,
            ]
        }
    }

    private func start(
        context: PluginCapabilityContext,
        requestBytes: Int,
        payload: Payload
    ) throws -> [String: Any] {
        guard case .configured(let kind, let name, _) = engine.status() else {
            throw PluginAIAdapterError.notConfigured
        }
        guard requestBytes <= 192 * 1_024,
              let systemPrompt = payload.systemPrompt,
              systemPrompt.lengthOfBytes(using: .utf8) <= 64 * 1_024,
              let messages = payload.messages,
              (1...64).contains(messages.count),
              messages.allSatisfy({
                  ($0.role == "user" || $0.role == "assistant")
                      && $0.content.lengthOfBytes(using: .utf8) <= 128 * 1_024
              })
        else {
            throw PluginAIAdapterError.invalidPayload
        }
        let owner = PluginAIJobOwner(pluginID: context.pluginID, sessionID: context.sessionID)
        let jobID = try jobs.create(owner: owner, engineKind: kind, engineName: name)
        let sink = PluginAIStreamSink(adapter: self, jobID: jobID, owner: owner)
        sinks[jobID] = sink
        do {
            let requestID = try engine.start(
                systemPrompt: systemPrompt,
                messages: messages,
                sink: sink
            )
            try jobs.attachRequestID(jobID: jobID, requestID: requestID)
        } catch {
            sinks.removeValue(forKey: jobID)
            try? jobs.discard(jobID: jobID, owner: owner)
            throw error
        }
        return [
            "jobId": jobID,
            "cursor": 0,
            "engineKind": kind,
            "engineName": name,
        ]
    }

    private func next(
        context: PluginCapabilityContext,
        payload: Payload
    ) async throws -> [String: Any] {
        guard let jobID = payload.jobId,
              !jobID.isEmpty,
              let cursor = payload.cursor,
              cursor >= 0
        else {
            throw PluginAIAdapterError.invalidPayload
        }
        let owner = PluginAIJobOwner(pluginID: context.pluginID, sessionID: context.sessionID)
        cancelExpiredRequests()
        var batch = try jobs.batch(jobID: jobID, owner: owner, after: cursor)
        if !batch.events.isEmpty || batch.terminal != nil {
            return response(batch)
        }
        for _ in 0..<maxPollAttempts {
            await sleep(pollInterval)
            cancelExpiredRequests()
            batch = try jobs.batch(jobID: jobID, owner: owner, after: cursor)
            if !batch.events.isEmpty || batch.terminal != nil {
                break
            }
        }
        return response(batch)
    }

    private func cancel(
        context: PluginCapabilityContext,
        payload: Payload
    ) throws -> Any {
        guard let jobID = payload.jobId, !jobID.isEmpty else {
            throw PluginAIAdapterError.invalidPayload
        }
        let owner = PluginAIJobOwner(pluginID: context.pluginID, sessionID: context.sessionID)
        if let requestID = try jobs.cancel(jobID: jobID, owner: owner) {
            engine.cancel(requestID: requestID)
        }
        sinks.removeValue(forKey: jobID)
        return NSNull()
    }

    private func cancelExpiredRequests() {
        for requestID in jobs.reap() {
            engine.cancel(requestID: requestID)
        }
    }

    private func response(_ batch: PluginAIJobBatch) -> [String: Any] {
        [
            "jobId": batch.jobID,
            "cursor": batch.cursor,
            "events": batch.events.map {
                ["sequence": $0.sequence, "kind": $0.kind.rawValue, "text": $0.text]
            },
            "terminal": terminalResponse(batch.terminal),
        ]
    }

    private func terminalResponse(_ terminal: PluginAIJobTerminal?) -> Any {
        guard let terminal else { return NSNull() }
        switch terminal {
        case .completed:
            return ["state": "completed"]
        case .cancelled:
            return ["state": "cancelled"]
        case .failed(let code, let message):
            return ["state": "failed", "errorCode": code, "message": message]
        }
    }
}

private final class PluginAIStreamSink: AiChatStreamDelegate, @unchecked Sendable {
    weak var adapter: PluginAIAdapter?
    let jobID: String
    let owner: PluginAIJobOwner

    init(adapter: PluginAIAdapter, jobID: String, owner: PluginAIJobOwner) {
        self.adapter = adapter
        self.jobID = jobID
        self.owner = owner
    }

    func onDelta(requestId _: UInt64, text: String) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            adapter?.append(jobID: jobID, kind: .content, text: text)
        }
    }

    func onReasoningDelta(requestId _: UInt64, text: String) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            adapter?.append(jobID: jobID, kind: .reasoning, text: text)
        }
    }

    func onDone(requestId _: UInt64) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            adapter?.finish(jobID: jobID, terminal: .completed)
        }
    }

    func onError(requestId _: UInt64, message _: String) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            adapter?.finish(
                jobID: jobID,
                terminal: .failed(
                    code: "ai-generation-failed",
                    message: "Atlas AI generation failed."
                )
            )
        }
    }
}
