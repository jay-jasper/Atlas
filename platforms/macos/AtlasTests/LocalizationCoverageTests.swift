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

    func testEverySettingsLocalizationKeyExistsInChineseAndEnglish() {
        let chinese = Locale(identifier: "zh-Hans")
        let english = Locale(identifier: "en")

        for key in SettingsLocalizationKey.allCases {
            let chineseValue = key.localized(locale: chinese)
            let englishValue = key.localized(locale: english)
            XCTAssertFalse(chineseValue.isEmpty, key.rawValue)
            XCTAssertFalse(englishValue.isEmpty, key.rawValue)
            XCTAssertNotEqual(chineseValue, key.rawValue, key.rawValue)
            XCTAssertNotEqual(englishValue, key.rawValue, key.rawValue)
        }
    }
}
