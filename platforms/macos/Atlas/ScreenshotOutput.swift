import AppKit
import Foundation
import UniformTypeIdentifiers

/// Export container formats. All are ImageIO-native encoders; WebP is absent
/// because macOS ships a WebP *decoder* only — writing it would mean bundling
/// libwebp. `isAvailable` gates AVIF, which needs macOS 13+.
enum ScreenshotExportFormat: String, CaseIterable, Identifiable {
    case png
    case jpeg
    case heic
    case avif

    var id: String { rawValue }

    var localizedTitle: String {
        switch self {
        case .png: return "PNG"
        case .jpeg: return "JPEG"
        case .heic: return "HEIC"
        case .avif: return "AVIF"
        }
    }

    var fileExtension: String {
        switch self {
        case .png: return "png"
        case .jpeg: return "jpg"
        case .heic: return "heic"
        case .avif: return "avif"
        }
    }

    var contentType: UTType {
        switch self {
        case .png: return .png
        case .jpeg: return .jpeg
        case .heic: return .heic
        case .avif: return UTType("public.avif") ?? .heic
        }
    }

    var usesQuality: Bool { self != .png }

    /// Whether this system can actually write the format.
    var isAvailable: Bool {
        guard self != .png else { return true }
        let identifiers = (CGImageDestinationCopyTypeIdentifiers() as? [String]) ?? []
        return identifiers.contains(contentType.identifier)
    }

    static var available: [ScreenshotExportFormat] { allCases.filter(\.isAvailable) }

    /// Transcode PNG data to this format.
    ///
    /// - Parameters:
    ///   - quality: 0…1, honoured by the lossy formats.
    ///   - scale: divides the pixel dimensions before encoding. Pass the display
    ///     backing scale to export a Retina capture at its point size.
    func encode(pngData: Data, quality: Double, scale: Double = 1) -> Data? {
        let downscaled = scale > 1 ? Self.downscale(pngData: pngData, by: scale) ?? pngData : pngData
        guard self != .png else { return downscaled }
        guard let source = CGImageSourceCreateWithData(downscaled as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output as CFMutableData,
            contentType.identifier as CFString,
            1,
            nil
        ) else { return nil }
        let clamped = max(0.1, min(1.0, quality))
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: clamped] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return output as Data
    }

    /// Re-renders the PNG at 1/scale of its pixel size, keeping PNG encoding.
    static func downscale(pngData: Data, by scale: Double) -> Data? {
        guard scale > 1,
              let source = CGImageSourceCreateWithData(pngData as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
        let width = Int((Double(image.width) / scale).rounded())
        let height = Int((Double(image.height) / scale).rounded())
        guard width > 0, height > 0 else { return nil }
        let representation = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: width,
            pixelsHigh: height,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        )
        guard let representation else { return nil }
        representation.size = NSSize(width: width, height: height)
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        guard let context = NSGraphicsContext(bitmapImageRep: representation) else { return nil }
        NSGraphicsContext.current = context
        context.imageInterpolation = .high
        context.cgContext.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        context.flushGraphics()
        return representation.representation(using: .png, properties: [:])
    }
}

protocol ScreenshotPasteboardWriting {
    func clearContents() -> Int
    func setData(_ data: Data?, forType dataType: NSPasteboard.PasteboardType) -> Bool
}

extension NSPasteboard: ScreenshotPasteboardWriting {}

enum ScreenshotOutput {
    static func filename(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd HH.mm.ss"
        return "Atlas Screenshot \(formatter.string(from: date)).png"
    }

    static func copyPNGToClipboard(
        _ data: Data,
        pasteboard: ScreenshotPasteboardWriting = NSPasteboard.general,
        accessLogger: PrivacyPulseAccessLogging = NoopPrivacyPulseAccessLogger()
    ) {
        accessLogger.record(
            category: .clipboard,
            title: "Clipboard Write",
            detail: "Screenshot copied PNG data to the pasteboard"
        )
        _ = pasteboard.clearContents()
        _ = pasteboard.setData(data, forType: .png)
    }

    static func writePNG(_ data: Data, to directory: URL, date: Date = Date()) throws -> URL {
        let url = directory.appendingPathComponent(filename(for: date))
        try data.write(to: url, options: .atomic)
        return url
    }

    static func savePNGWithPanel(_ data: Data, suggestedDate: Date = Date()) -> URL? {
        let panel = NSSavePanel()
        panel.allowedContentTypes = ScreenshotExportFormat.available.map(\.contentType)
        panel.nameFieldStringValue = filename(for: suggestedDate)
        panel.canCreateDirectories = true

        guard panel.runModal() == .OK, let url = panel.url else {
            return nil
        }

        // Transcode when the user picked a non-PNG extension in the panel.
        let format = ScreenshotExportFormat.available.first {
            $0.fileExtension == url.pathExtension.lowercased()
                || ($0 == .jpeg && url.pathExtension.lowercased() == "jpeg")
        } ?? .png
        let settings = ScreenshotSettings.shared
        let scale = settings.exportAtPointSize ? Double(NSScreen.main?.backingScaleFactor ?? 1) : 1
        let output = format.encode(pngData: data, quality: 0.9, scale: scale) ?? data

        do {
            try output.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }
}
