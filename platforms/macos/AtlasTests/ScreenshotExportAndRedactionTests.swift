import AppKit
import ImageIO
import XCTest
@testable import Atlas

final class ScreenshotExportFormatTests: XCTestCase {
    private func samplePNG(width: Int = 40, height: Int = 20) -> Data {
        let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
        )!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        NSColor.systemTeal.setFill()
        NSBezierPath(rect: NSRect(x: 0, y: 0, width: width, height: height)).fill()
        NSGraphicsContext.restoreGraphicsState()
        return rep.representation(using: .png, properties: [:])!
    }

    private func pixelSize(of data: Data) -> CGSize? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
        return CGSize(width: image.width, height: image.height)
    }

    func testPNGIsAlwaysAvailableAndPassesThrough() {
        let png = samplePNG()
        XCTAssertTrue(ScreenshotExportFormat.png.isAvailable)
        XCTAssertEqual(ScreenshotExportFormat.png.encode(pngData: png, quality: 0.9), png)
    }

    func testAvailableFormatsAreEncodable() {
        let png = samplePNG()
        for format in ScreenshotExportFormat.available {
            XCTAssertNotNil(
                format.encode(pngData: png, quality: 0.9),
                "\(format.rawValue) reports available but cannot encode"
            )
        }
    }

    func testAvifIsOfferedOnlyWhenTheSystemCanWriteIt() {
        let identifiers = (CGImageDestinationCopyTypeIdentifiers() as? [String]) ?? []
        let expected = identifiers.contains(ScreenshotExportFormat.avif.contentType.identifier)
        XCTAssertEqual(ScreenshotExportFormat.avif.isAvailable, expected)
        XCTAssertEqual(ScreenshotExportFormat.available.contains(.avif), expected)
    }

    func testFileExtensionsAreDistinct() {
        let extensions = ScreenshotExportFormat.allCases.map(\.fileExtension)
        XCTAssertEqual(Set(extensions).count, extensions.count)
    }

    func testPointSizeDownscaleHalvesARetinaCapture() throws {
        let png = samplePNG(width: 40, height: 20)
        let scaled = try XCTUnwrap(ScreenshotExportFormat.downscale(pngData: png, by: 2))
        XCTAssertEqual(pixelSize(of: scaled), CGSize(width: 20, height: 10))
    }

    func testDownscaleIsANoOpAtOneX() {
        XCTAssertNil(ScreenshotExportFormat.downscale(pngData: samplePNG(), by: 1))
        XCTAssertEqual(
            pixelSize(of: ScreenshotExportFormat.png.encode(pngData: samplePNG(), quality: 1, scale: 1)!),
            CGSize(width: 40, height: 20)
        )
    }
}

final class ScreenshotRedactionStyleTests: XCTestCase {
    private let rect = CGRect(x: 10, y: 12, width: 30, height: 14)

    func testEachStyleProducesItsOwnAnnotationKind() {
        XCTAssertEqual(ScreenshotRedactionStyle.pixelate.annotation(rect: rect).kind, .pixelate)
        XCTAssertEqual(ScreenshotRedactionStyle.blur.annotation(rect: rect).kind, .blur)
        XCTAssertEqual(ScreenshotRedactionStyle.solidFill.annotation(rect: rect).kind, .solidFill)
    }

    func testAnnotationKeepsTheRequestedBounds() {
        for style in ScreenshotRedactionStyle.allCases {
            XCTAssertEqual(style.annotation(rect: rect).bounds, rect)
            XCTAssertFalse(style.title.isEmpty)
        }
    }

    func testStyleRoundTripsThroughItsRawValue() {
        for style in ScreenshotRedactionStyle.allCases {
            XCTAssertEqual(ScreenshotRedactionStyle(rawValue: style.rawValue), style)
        }
        XCTAssertNil(ScreenshotRedactionStyle(rawValue: "smartErase"))
    }
}

final class KeystrokeOverlayDescriptionTests: XCTestCase {
    private func event(type: NSEvent.EventType, keyCode: UInt16, flags: NSEvent.ModifierFlags) -> NSEvent? {
        NSEvent.keyEvent(
            with: type,
            location: .zero,
            modifierFlags: flags,
            timestamp: 0,
            windowNumber: 0,
            context: nil,
            characters: "",
            charactersIgnoringModifiers: "",
            isARepeat: false,
            keyCode: keyCode
        )
    }

    func testModifiersPrefixTheKey() throws {
        let keyDown = try XCTUnwrap(event(type: .keyDown, keyCode: 49, flags: [.command, .shift]))
        let described = try XCTUnwrap(KeystrokeOverlay.describe(keyDown))
        XCTAssertTrue(described.contains("⌘"))
        XCTAssertTrue(described.contains("⇧"))
        XCTAssertTrue(described.hasSuffix("Space"))
    }

    func testBareModifierReleaseIsIgnored() throws {
        let release = try XCTUnwrap(event(type: .flagsChanged, keyCode: 55, flags: []))
        XCTAssertNil(KeystrokeOverlay.describe(release))
    }

    func testHeldModifierIsShownOnItsOwn() throws {
        let held = try XCTUnwrap(event(type: .flagsChanged, keyCode: 55, flags: [.command]))
        XCTAssertEqual(KeystrokeOverlay.describe(held), "⌘")
    }
}

final class ScreenRecordingPostActionTests: XCTestCase {
    func testEveryActionHasATitleAndRoundTrips() {
        for action in ScreenRecordingPostAction.allCases {
            XCTAssertFalse(action.title.isEmpty)
            XCTAssertEqual(ScreenRecordingPostAction(rawValue: action.rawValue), action)
        }
        XCTAssertNil(ScreenRecordingPostAction(rawValue: "upload"))
    }

    func testWindowScopeIsOffered() {
        XCTAssertTrue(ScreenRecordingScope.allCases.contains(.window))
    }
}
