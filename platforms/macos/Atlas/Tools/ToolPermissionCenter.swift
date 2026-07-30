import ApplicationServices
import AVFoundation
import Combine
import CoreGraphics
import EventKit
import Foundation
import Speech

enum ToolPermissionStatus: String, Codable, Equatable {
    case notDetermined
    case granted
    case denied
    case restricted
    case unavailable
}

protocol ToolPermissionAuthorizing: AnyObject {
    func status(for permission: ToolPermission) -> ToolPermissionStatus
    func request(_ permission: ToolPermission) async -> ToolPermissionStatus
    func settingsURL(for permission: ToolPermission) -> URL
}

@MainActor
final class ToolPermissionCenter: ObservableObject {
    @Published private(set) var statuses: [ToolPermission: ToolPermissionStatus] = [:]

    private let authorizer: ToolPermissionAuthorizing

    init(authorizer: ToolPermissionAuthorizing = LiveToolPermissionAuthorizer()) {
        self.authorizer = authorizer
        refresh()
    }

    func status(for permission: ToolPermission) -> ToolPermissionStatus {
        statuses[permission] ?? authorizer.status(for: permission)
    }

    func refresh() {
        statuses = Dictionary(
            uniqueKeysWithValues: ToolPermission.allCases.map {
                ($0, authorizer.status(for: $0))
            }
        )
    }

    func ensure(
        _ permissions: [ToolPermission]
    ) async -> [ToolPermission: ToolPermissionStatus] {
        var result: [ToolPermission: ToolPermissionStatus] = [:]
        for permission in permissions {
            let current = authorizer.status(for: permission)
            if current == .notDetermined {
                result[permission] = await authorizer.request(permission)
            } else {
                result[permission] = current
            }
        }
        refresh()
        return result
    }

    func settingsURL(for permission: ToolPermission) -> URL {
        authorizer.settingsURL(for: permission)
    }
}

final class LiveToolPermissionAuthorizer: ToolPermissionAuthorizing {
    private let eventStore = EKEventStore()

    func status(for permission: ToolPermission) -> ToolPermissionStatus {
        switch permission {
        case .accessibility:
            AXIsProcessTrusted() ? .granted : .notDetermined
        case .screenRecording:
            CGPreflightScreenCaptureAccess() ? .granted : .notDetermined
        case .microphone:
            map(AVCaptureDevice.authorizationStatus(for: .audio))
        case .speechRecognition:
            map(SFSpeechRecognizer.authorizationStatus())
        case .calendar:
            map(EKEventStore.authorizationStatus(for: .event))
        }
    }

    func request(_ permission: ToolPermission) async -> ToolPermissionStatus {
        switch permission {
        case .accessibility:
            let options = [
                kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true,
            ] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(options)
        case .screenRecording:
            _ = CGRequestScreenCaptureAccess()
        case .microphone:
            _ = await AVCaptureDevice.requestAccess(for: .audio)
        case .speechRecognition:
            await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { _ in
                    continuation.resume()
                }
            }
        case .calendar:
            do {
                _ = try await eventStore.requestFullAccessToEvents()
            } catch {
                return .denied
            }
        }
        return status(for: permission)
    }

    func settingsURL(for permission: ToolPermission) -> URL {
        permission.settingsURL
    }

    private func map(_ status: AVAuthorizationStatus) -> ToolPermissionStatus {
        switch status {
        case .notDetermined: .notDetermined
        case .authorized: .granted
        case .denied: .denied
        case .restricted: .restricted
        @unknown default: .unavailable
        }
    }

    private func map(_ status: SFSpeechRecognizerAuthorizationStatus) -> ToolPermissionStatus {
        switch status {
        case .notDetermined: .notDetermined
        case .authorized: .granted
        case .denied: .denied
        case .restricted: .restricted
        @unknown default: .unavailable
        }
    }

    private func map(_ status: EKAuthorizationStatus) -> ToolPermissionStatus {
        switch status {
        case .notDetermined: .notDetermined
        case .fullAccess, .authorized, .writeOnly: .granted
        case .denied: .denied
        case .restricted: .restricted
        @unknown default: .unavailable
        }
    }
}
