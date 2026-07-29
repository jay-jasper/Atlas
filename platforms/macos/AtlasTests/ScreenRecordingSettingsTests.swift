import AppKit
import XCTest
@testable import Atlas

final class ScreenRecordingScopeTests: XCTestCase {
    func testScopeRoundTripsThroughItsRawValue() {
        for scope in ScreenRecordingScope.allCases {
            XCTAssertEqual(ScreenRecordingScope(rawValue: scope.rawValue), scope)
            XCTAssertFalse(scope.title.isEmpty)
        }
        XCTAssertNil(ScreenRecordingScope(rawValue: "application"))
    }

    func testExplicitDisplayIndexWins() {
        let screens = NSScreen.screens
        try? XCTSkipIf(screens.isEmpty)
        XCTAssertEqual(
            ScreenRecordingDisplays.resolveScreen(index: 0, screens: screens),
            screens.first
        )
    }

    func testOutOfRangeIndexFallsBack() {
        let screens = NSScreen.screens
        try? XCTSkipIf(screens.isEmpty)
        XCTAssertNotNil(ScreenRecordingDisplays.resolveScreen(index: 99, screens: screens))
        XCTAssertNotNil(ScreenRecordingDisplays.resolveScreen(index: -1, screens: screens))
    }

    func testDisplayTitlesMatchScreenCount() {
        XCTAssertEqual(ScreenRecordingDisplays.displayTitles().count, NSScreen.screens.count)
    }
}

@MainActor
final class ScreenshotRecordingPreferenceTests: XCTestCase {
    private let keys = [
        "ss.recordingFrameRate", "ss.recordingSystemAudio", "ss.recordingMicrophone",
        "ss.recordingClickHighlights", "ss.recordingScope", "ss.recordingDisplayIndex",
        "ss.redactEmail", "ss.redactPhone", "ss.redactCardNumber",
        "ss.redactAPIKey", "ss.redactIPAddress", "ss.redactFaces",
    ]

    override func tearDown() {
        keys.forEach { UserDefaults.standard.removeObject(forKey: $0) }
        super.tearDown()
    }

    func testOptionsMirrorThePreferences() {
        let settings = ScreenshotSettings.shared
        settings.recordingFrameRate = 60
        settings.recordingSystemAudio = false
        settings.recordingMicrophone = true
        settings.recordingClickHighlights = false

        let options = settings.screenRecordingOptions

        XCTAssertEqual(options.frameRate, 60)
        XCTAssertFalse(options.captureSystemAudio)
        XCTAssertTrue(options.captureMicrophone)
        XCTAssertFalse(options.showsClickHighlights)
    }

    func testBitrateTracksFrameRate() {
        let thirty = ScreenRecordingOptions(frameRate: 30)
        let sixty = ScreenRecordingOptions(frameRate: 60)
        XCTAssertLessThan(
            thirty.videoBitrate(width: 1920, height: 1080),
            sixty.videoBitrate(width: 1920, height: 1080)
        )
    }

    func testRedactionSettingsMirrorTheCategoryToggles() {
        let settings = ScreenshotSettings.shared
        settings.redactEmail = false
        settings.redactPhone = true
        settings.redactCardNumber = false
        settings.redactAPIKey = true
        settings.redactIPAddress = false
        settings.redactFaces = false

        let redaction = settings.redactionSettings

        XCTAssertFalse(redaction.pii.email)
        XCTAssertTrue(redaction.pii.phone)
        XCTAssertFalse(redaction.pii.cardNumber)
        XCTAssertTrue(redaction.pii.apiKey)
        XCTAssertFalse(redaction.pii.ipAddress)
        XCTAssertFalse(redaction.faces)
    }

    func testScopePersists() {
        let settings = ScreenshotSettings.shared
        settings.recordingScope = .fullScreen
        XCTAssertEqual(UserDefaults.standard.string(forKey: "ss.recordingScope"), "fullScreen")
        XCTAssertEqual(settings.recordingScope, .fullScreen)
    }
}
