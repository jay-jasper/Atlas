import AppKit
import CoreGraphics
import Foundation
import ScreenCaptureKit

enum ScreenCaptureKitSnapshotError: LocalizedError {
    case displayUnavailable
    case invalidRegion
    case windowUnavailable(CGWindowID)
    case missingResult

    var errorDescription: String? {
        switch self {
        case .displayUnavailable:
            return "No capturable display is available"
        case .invalidRegion:
            return "The requested capture region is invalid"
        case let .windowUnavailable(id):
            return "Window \(id) is no longer available"
        case .missingResult:
            return "ScreenCaptureKit did not return an image"
        }
    }
}

enum ScreenCaptureKitSnapshot {
    private final class BlockingResult: @unchecked Sendable {
        private let semaphore = DispatchSemaphore(value: 0)
        private let lock = NSLock()
        private var result: Result<CGImage, Error>?

        func complete(_ result: Result<CGImage, Error>) {
            lock.lock()
            self.result = result
            lock.unlock()
            semaphore.signal()
        }

        func wait() throws -> CGImage {
            semaphore.wait()
            lock.lock()
            defer { lock.unlock() }
            guard let result else {
                throw ScreenCaptureKitSnapshotError.missingResult
            }
            return try result.get()
        }
    }

    static func captureWindowSynchronously(id: CGWindowID) throws -> CGImage {
        try waitForCapture {
            let content = try await shareableContent()
            guard let window = content.windows.first(where: { $0.windowID == id }) else {
                throw ScreenCaptureKitSnapshotError.windowUnavailable(id)
            }

            let configuration = SCStreamConfiguration()
            configuration.width = max(2, Int(window.frame.width * 2))
            configuration.height = max(2, Int(window.frame.height * 2))
            configuration.showsCursor = false
            let filter = SCContentFilter(desktopIndependentWindow: window)
            return try await SCScreenshotManager.captureImage(
                contentFilter: filter,
                configuration: configuration
            )
        }
    }

    static func captureRegionSynchronously(
        _ region: CGRect,
        excludingWindowIDs: Set<CGWindowID> = []
    ) throws -> CGImage {
        guard region.width > 0, region.height > 0 else {
            throw ScreenCaptureKitSnapshotError.invalidRegion
        }

        return try waitForCapture {
            let content = try await shareableContent()
            guard let display = content.displays.first(where: { $0.frame.intersects(region) })
                ?? content.displays.first
            else {
                throw ScreenCaptureKitSnapshotError.displayUnavailable
            }

            let localRegion = CGRect(
                x: region.minX - display.frame.minX,
                y: region.minY - display.frame.minY,
                width: region.width,
                height: region.height
            ).intersection(CGRect(origin: .zero, size: display.frame.size))
            guard !localRegion.isNull, localRegion.width > 0, localRegion.height > 0 else {
                throw ScreenCaptureKitSnapshotError.invalidRegion
            }

            let excludedWindows = content.windows.filter {
                excludingWindowIDs.contains($0.windowID)
            }
            let filter = SCContentFilter(display: display, excludingWindows: excludedWindows)
            let configuration = SCStreamConfiguration()
            configuration.sourceRect = localRegion
            configuration.width = max(2, Int(localRegion.width * 2))
            configuration.height = max(2, Int(localRegion.height * 2))
            configuration.showsCursor = false
            return try await SCScreenshotManager.captureImage(
                contentFilter: filter,
                configuration: configuration
            )
        }
    }

    private static func shareableContent() async throws -> SCShareableContent {
        try await SCShareableContent.excludingDesktopWindows(
            false,
            onScreenWindowsOnly: true
        )
    }

    private static func waitForCapture(
        _ operation: @escaping @Sendable () async throws -> CGImage
    ) throws -> CGImage {
        let blockingResult = BlockingResult()
        Task.detached {
            do {
                blockingResult.complete(.success(try await operation()))
            } catch {
                blockingResult.complete(.failure(error))
            }
        }
        return try blockingResult.wait()
    }
}

struct CapturableWindow: Identifiable, Equatable {
    let id: CGWindowID
    let title: String
    let ownerName: String
    let bounds: CGRect
}

enum WindowCaptureError: LocalizedError, Equatable {
    case listFailed(String)
    case captureFailed(String)
    case imageEncodingFailed

    var errorDescription: String? {
        switch self {
        case .listFailed(let message), .captureFailed(let message):
            return message
        case .imageEncodingFailed:
            return "Captured window image could not be encoded"
        }
    }
}

protocol WindowCaptureProviding {
    func listWindows() throws -> [CapturableWindow]
    func captureWindow(id: CGWindowID) throws -> Data
}

struct LoggingWindowCaptureProvider: WindowCaptureProviding {
    private let wrapped: WindowCaptureProviding
    private let accessLogger: PrivacyPulseAccessLogging

    init(
        wrapped: WindowCaptureProviding = CoreGraphicsWindowCaptureProvider(),
        accessLogger: PrivacyPulseAccessLogging = NoopPrivacyPulseAccessLogger()
    ) {
        self.wrapped = wrapped
        self.accessLogger = accessLogger
    }

    func listWindows() throws -> [CapturableWindow] {
        try wrapped.listWindows()
    }

    func captureWindow(id: CGWindowID) throws -> Data {
        accessLogger.record(
            category: .screenRecording,
            title: "Window Capture",
            detail: "Atlas requested pixels for a selected window"
        )
        return try wrapped.captureWindow(id: id)
    }
}

struct CoreGraphicsWindowCaptureProvider: WindowCaptureProviding {
    func listWindows() throws -> [CapturableWindow] {
        guard
            let rawWindows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
                as? [[String: Any]]
        else {
            throw WindowCaptureError.listFailed("Window list could not be read")
        }

        return rawWindows.compactMap(Self.capturableWindow)
    }

    static func capturableWindow(from info: [String: Any]) -> CapturableWindow? {
        guard
            let number = info[kCGWindowNumber as String] as? UInt32,
            let layer = info[kCGWindowLayer as String] as? Int,
            let ownerName = info[kCGWindowOwnerName as String] as? String,
            let boundsDictionary = info[kCGWindowBounds as String] as? [String: Any],
            let bounds = CGRect(dictionaryRepresentation: boundsDictionary as CFDictionary)
        else {
            return nil
        }

        let title = (info[kCGWindowName as String] as? String) ?? ownerName
        guard layer == 0, bounds.width >= 32, bounds.height >= 32 else { return nil }

        return CapturableWindow(
            id: CGWindowID(number),
            title: title.isEmpty ? ownerName : title,
            ownerName: ownerName,
            bounds: bounds
        )
    }

    func captureWindow(id: CGWindowID) throws -> Data {
        let image: CGImage
        do {
            image = try ScreenCaptureKitSnapshot.captureWindowSynchronously(id: id)
        } catch {
            throw WindowCaptureError.captureFailed("Selected window could not be captured")
        }

        let bitmap = NSBitmapImageRep(cgImage: image)
        guard let data = bitmap.representation(using: .png, properties: [:]) else {
            throw WindowCaptureError.imageEncodingFailed
        }
        return data
    }
}
