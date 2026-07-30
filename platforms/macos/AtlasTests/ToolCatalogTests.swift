import XCTest
@testable import Atlas

final class ToolCatalogTests: XCTestCase {
    func testCatalogCoversEveryModuleExactly() {
        let modules = Set(AtlasModule.allCases.map(\.featureName))
        let catalog = Set(OfficialToolCatalog.all.map(\.id))
        XCTAssertEqual(catalog, modules)
        XCTAssertEqual(OfficialToolCatalog.all.count, AtlasModule.allCases.count)
        XCTAssertEqual(catalog.count, 61)
        XCTAssertNil(AtlasModule(rawValue: "plugins"))
    }

    func testGeneratedCatalogMatchesRustRegistry() throws {
        let rust = Set(try AtlasBridge.listFeatures().map(\.name))
        let swift = Set(OfficialToolCatalog.all.map(\.id))
        XCTAssertEqual(swift, rust)
    }

    func testEverySettingsSectionIsClaimedByExactlyOneTool() {
        let sections = OfficialToolCatalog.all.compactMap(\.settingsSection)
        XCTAssertEqual(Set(sections).count, sections.count, "a settings page is claimed twice")
        XCTAssertEqual(Set(sections), Set(ToolSection.allCases))
    }

    func testLookupByFeatureName() {
        XCTAssertEqual(OfficialToolCatalog.tool(for: "screenshot")?.module, .screenshot)
        XCTAssertNil(OfficialToolCatalog.tool(for: "does-not-exist"))
    }

    func testEveryToolHasATitleAndSummary() {
        for tool in OfficialToolCatalog.all {
            XCTAssertFalse(tool.title.isEmpty, "\(tool.id) has no title")
            XCTAssertFalse(tool.summary.isEmpty, "\(tool.id) has no summary")
            XCTAssertFalse(tool.icon.isEmpty, "\(tool.id) has no icon")
        }
    }

    func testPilotMetadataIsBilingual() {
        for id in ["monitoring", "screenshot", "transcription"] {
            let tool = try! XCTUnwrap(OfficialToolCatalog.tool(for: id))
            XCTAssertNotEqual(
                tool.localizedTitle(locale: Locale(identifier: "zh-Hans")),
                tool.localizedTitle(locale: Locale(identifier: "en"))
            )
            XCTAssertFalse(tool.localizedSummary(locale: Locale(identifier: "zh-Hans")).isEmpty)
            XCTAssertFalse(tool.localizedSummary(locale: Locale(identifier: "en")).isEmpty)
        }
    }

    func testReleaseAudienceContainsOnlyPromotedPilots() {
        XCTAssertEqual(
            Set(OfficialToolCatalog.tools(for: .release).map(\.id)),
            Set(["monitoring", "screenshot", "transcription"])
        )
        XCTAssertEqual(OfficialToolCatalog.tools(for: .debug).count, 61)
    }

    func testDeclaredLocationsAreRelativeAndScoped() {
        for tool in OfficialToolCatalog.all {
            for location in tool.settingsLocations + tool.dataLocations {
                switch location {
                case .directory(let path), .file(let path):
                    XCTAssertFalse(path.hasPrefix("/"), "\(tool.id): absolute path")
                    XCTAssertFalse(path.contains(".."), "\(tool.id): traversal")
                    XCTAssertFalse(path.isEmpty, "\(tool.id): empty path")
                case .keychain(let service):
                    XCTAssertTrue(
                        service.hasPrefix("ai.atlas."),
                        "\(tool.id): foreign keychain service \(service)"
                    )
                case .defaults(let keys):
                    XCTAssertFalse(keys.isEmpty, "\(tool.id): empty defaults key list")
                case .defaultsPrefix(let prefix):
                    XCTAssertTrue(
                        prefix.hasPrefix("Atlas."),
                        "\(tool.id): prefix \(prefix) would clear unrelated defaults"
                    )
                }
            }
        }
    }
}
