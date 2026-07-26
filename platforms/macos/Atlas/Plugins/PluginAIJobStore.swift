import Foundation

struct PluginAIJobOwner: Hashable {
    let pluginID: String
    let sessionID: String
}

protocol PluginClock: AnyObject {
    var now: TimeInterval { get }
}

final class SystemPluginClock: PluginClock {
    var now: TimeInterval { Date().timeIntervalSince1970 }
}

enum PluginAIEventKind: String, Equatable {
    case content
    case reasoning
}

struct PluginAIEvent: Equatable {
    let sequence: Int
    let kind: PluginAIEventKind
    let text: String
}

enum PluginAIJobTerminal: Equatable {
    case completed
    case cancelled
    case failed(code: String, message: String)
}

struct PluginAIJobBatch: Equatable {
    let jobID: String
    let cursor: Int
    let events: [PluginAIEvent]
    let terminal: PluginAIJobTerminal?
}

enum PluginAIJobStoreError: LocalizedError, Equatable {
    case busy
    case jobNotFound
    case ownerMismatch
    case invalidCursor
    case requestAlreadyAttached
    case outputLimit
    case alreadyTerminal
    case conflictingTerminal

    var errorDescription: String? {
        switch self {
        case .busy: "ai-busy"
        case .jobNotFound: "ai-job-not-found"
        case .ownerMismatch: "ai-job-owner-mismatch"
        case .invalidCursor: "ai-invalid-cursor"
        case .requestAlreadyAttached: "ai-request-already-attached"
        case .outputLimit: "ai-output-limit"
        case .alreadyTerminal: "ai-job-terminal"
        case .conflictingTerminal: "ai-terminal-conflict"
        }
    }
}

@MainActor
final class PluginAIJobStore {
    private struct Job {
        let id: String
        let owner: PluginAIJobOwner
        let engineKind: String
        let engineName: String
        let createdAt: TimeInterval
        let deadline: TimeInterval
        var requestID: UInt64?
        var events: [PluginAIEvent] = []
        var totalBytes = 0
        var terminal: PluginAIJobTerminal?
        var terminalAt: TimeInterval?
    }

    private let clock: any PluginClock
    private let makeUUID: () -> UUID
    private var jobs: [String: Job] = [:]

    private let maxBatchBytes = 64 * 1_024
    private let maxTotalBytes = 2 * 1_024 * 1_024
    private let runningLifetime: TimeInterval = 10 * 60
    private let terminalLifetime: TimeInterval = 60

    init(
        clock: any PluginClock = SystemPluginClock(),
        makeUUID: @escaping () -> UUID = UUID.init
    ) {
        self.clock = clock
        self.makeUUID = makeUUID
    }

    func create(
        owner: PluginAIJobOwner,
        engineKind: String,
        engineName: String
    ) throws -> String {
        guard !jobs.values.contains(where: { $0.owner == owner && $0.terminal == nil }) else {
            throw PluginAIJobStoreError.busy
        }
        let id = makeUUID().uuidString.lowercased()
        jobs[id] = Job(
            id: id,
            owner: owner,
            engineKind: engineKind,
            engineName: engineName,
            createdAt: clock.now,
            deadline: clock.now + runningLifetime
        )
        return id
    }

    func attachRequestID(jobID: String, requestID: UInt64) throws {
        var job = try job(jobID)
        guard job.requestID == nil else {
            throw PluginAIJobStoreError.requestAlreadyAttached
        }
        job.requestID = requestID
        jobs[jobID] = job
    }

    func requestID(jobID: String, owner: PluginAIJobOwner) throws -> UInt64? {
        let job = try ownedJob(jobID, owner: owner)
        return job.requestID
    }

    func append(jobID: String, kind: PluginAIEventKind, text: String) throws {
        guard !text.isEmpty else { return }
        var job = try job(jobID)
        guard job.terminal == nil else {
            throw PluginAIJobStoreError.alreadyTerminal
        }
        let addedBytes = text.lengthOfBytes(using: .utf8)
        guard job.totalBytes + addedBytes <= maxTotalBytes else {
            throw PluginAIJobStoreError.outputLimit
        }
        for chunk in utf8Chunks(text, maxBytes: maxBatchBytes) {
            job.events.append(PluginAIEvent(
                sequence: job.events.count + 1,
                kind: kind,
                text: chunk
            ))
        }
        job.totalBytes += addedBytes
        jobs[jobID] = job
    }

    func batch(
        jobID: String,
        owner: PluginAIJobOwner,
        after cursor: Int
    ) throws -> PluginAIJobBatch {
        let job = try ownedJob(jobID, owner: owner)
        guard cursor >= 0, cursor <= job.events.count else {
            throw PluginAIJobStoreError.invalidCursor
        }
        var events: [PluginAIEvent] = []
        var returnedBytes = 0
        var returnedCursor = cursor
        for event in job.events where event.sequence > cursor {
            let eventBytes = event.text.lengthOfBytes(using: .utf8)
            if returnedBytes + eventBytes > maxBatchBytes {
                break
            }
            events.append(event)
            returnedBytes += eventBytes
            returnedCursor = event.sequence
        }
        return PluginAIJobBatch(
            jobID: job.id,
            cursor: returnedCursor,
            events: events,
            terminal: returnedCursor == job.events.count ? job.terminal : nil
        )
    }

    func markTerminal(jobID: String, terminal: PluginAIJobTerminal) throws {
        var job = try job(jobID)
        if let existing = job.terminal {
            guard existing == terminal else {
                throw PluginAIJobStoreError.conflictingTerminal
            }
            return
        }
        job.terminal = terminal
        job.terminalAt = clock.now
        jobs[jobID] = job
    }

    @discardableResult
    func cancel(jobID: String, owner: PluginAIJobOwner) throws -> UInt64? {
        let existing = try ownedJob(jobID, owner: owner)
        if existing.terminal == nil {
            try markTerminal(jobID: jobID, terminal: .cancelled)
            return existing.requestID
        }
        return existing.terminal == .cancelled ? existing.requestID : nil
    }

    func discard(jobID: String, owner: PluginAIJobOwner) throws {
        _ = try ownedJob(jobID, owner: owner)
        jobs.removeValue(forKey: jobID)
    }

    func cancel(owner: PluginAIJobOwner) -> [UInt64] {
        let owned = jobs.values.filter { $0.owner == owner }
        for job in owned {
            jobs.removeValue(forKey: job.id)
        }
        return owned.compactMap(\.requestID).sorted()
    }

    @discardableResult
    func reap() -> [UInt64] {
        var requestsToCancel: [UInt64] = []
        var expired: [String] = []
        for id in Array(jobs.keys) {
            guard var job = jobs[id] else { continue }
            if job.terminal == nil, clock.now >= job.deadline {
                job.terminal = .cancelled
                job.terminalAt = clock.now
                jobs[id] = job
                if let requestID = job.requestID {
                    requestsToCancel.append(requestID)
                }
            } else if let terminalAt = job.terminalAt,
                      clock.now - terminalAt >= terminalLifetime {
                expired.append(id)
            }
        }
        for id in expired {
            jobs.removeValue(forKey: id)
        }
        return requestsToCancel.sorted()
    }

    private func job(_ id: String) throws -> Job {
        guard let job = jobs[id] else {
            throw PluginAIJobStoreError.jobNotFound
        }
        return job
    }

    private func ownedJob(_ id: String, owner: PluginAIJobOwner) throws -> Job {
        let job = try job(id)
        guard job.owner == owner else {
            throw PluginAIJobStoreError.ownerMismatch
        }
        return job
    }

    private func utf8Chunks(_ text: String, maxBytes: Int) -> [String] {
        var chunks: [String] = []
        var current = ""
        var currentBytes = 0
        for scalar in text.unicodeScalars {
            let scalarBytes = scalar.utf8.count
            if currentBytes + scalarBytes > maxBytes, !current.isEmpty {
                chunks.append(current)
                current = ""
                currentBytes = 0
            }
            current.unicodeScalars.append(scalar)
            currentBytes += scalarBytes
        }
        if !current.isEmpty {
            chunks.append(current)
        }
        return chunks
    }
}
