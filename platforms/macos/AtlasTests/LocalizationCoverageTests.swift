import XCTest
@testable import Atlas

final class LocalizationCoverageTests: XCTestCase {
    func testEveryManifestLocalizationExistsInChineseAndEnglish() {
        let chinese = Locale(identifier: "zh-Hans")
        let english = Locale(identifier: "en")

        for tool in OfficialToolCatalog.all {
            XCTAssertFalse(tool.localizedTitle(locale: chinese).isEmpty, tool.id)
            XCTAssertFalse(tool.localizedTitle(locale: english).isEmpty, tool.id)
            XCTAssertFalse(tool.localizedSummary(locale: chinese).isEmpty, tool.id)
            XCTAssertFalse(tool.localizedSummary(locale: english).isEmpty, tool.id)
        }
    }
}
