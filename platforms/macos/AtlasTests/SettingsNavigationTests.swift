import XCTest
@testable import Atlas

final class SettingsNavigationTests: XCTestCase {
    func testSettingsDestinationsHaveStableOrder() {
        XCTAssertEqual(
            SettingsDestination.global,
            [
                .general,
                .appearance,
                .launcher,
                .permissions,
                .storage,
                .diagnostics,
                .about,
            ]
        )
    }
}
