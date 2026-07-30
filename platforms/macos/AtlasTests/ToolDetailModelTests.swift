import XCTest
@testable import Atlas

final class ToolDetailModelTests: XCTestCase {
    func testDisabledInstalledToolKeepsSettingsEditable() {
        let model = ToolDetailModel(
            installed: true,
            phase: .installedDisabled
        )

        XCTAssertTrue(model.showsSettings)
        XCTAssertTrue(model.settingsAreEditable)
    }

    func testUninstalledToolHidesSettings() {
        let model = ToolDetailModel(
            installed: false,
            phase: .notInstalled
        )

        XCTAssertFalse(model.showsSettings)
        XCTAssertFalse(model.settingsAreEditable)
    }
}
