import XCTest
@testable import Atlas

final class ToolDataCleanerTests: XCTestCase {
    private var root: URL!
    private var defaults: UserDefaults!
    private let suite = "ToolDataCleanerTests"

    override func setUpWithError() throws {
        try super.setUpWithError()
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
        defaults.removePersistentDomain(forName: suite)
        try super.tearDownWithError()
    }

    private func makeCleaner() -> ToolDataCleaner {
        ToolDataCleaner(root: root, defaults: defaults)
    }

    func testClearsDefaultsByPrefixAndLeavesOthers() {
        defaults.set(1, forKey: "Atlas.Demo.a")
        defaults.set(2, forKey: "Atlas.Demo.b")
        defaults.set(3, forKey: "Atlas.Other.keep")

        let report = makeCleaner().clear([.defaultsPrefix("Atlas.Demo")])

        XCTAssertTrue(report.isClean)
        XCTAssertNil(defaults.object(forKey: "Atlas.Demo.a"))
        XCTAssertNil(defaults.object(forKey: "Atlas.Demo.b"))
        XCTAssertNotNil(defaults.object(forKey: "Atlas.Other.keep"))
    }

    func testClearsDefaultsByExactKeys() {
        defaults.set(1, forKey: "one")
        defaults.set(2, forKey: "two")

        XCTAssertTrue(makeCleaner().clear([.defaults(keys: ["one"])]).isClean)

        XCTAssertNil(defaults.object(forKey: "one"))
        XCTAssertNotNil(defaults.object(forKey: "two"))
    }

    func testRefusesEmptyPrefixThatWouldWipeEverything() {
        defaults.set(1, forKey: "survivor")

        let report = makeCleaner().clear([.defaultsPrefix("")])

        XCTAssertFalse(report.isClean)
        XCTAssertNotNil(defaults.object(forKey: "survivor"))
    }

    func testClearsDirectoryAndReportsItsSize() throws {
        let dir = root.appendingPathComponent("Demo", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data(repeating: 0, count: 2048).write(to: dir.appendingPathComponent("a.bin"))
        let cleaner = makeCleaner()
        let location = ToolDataLocation.directory(relativePath: "Demo")

        XCTAssertGreaterThanOrEqual(cleaner.estimatedSize(of: [location]), 2048)
        XCTAssertTrue(cleaner.clear([location]).isClean)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.path))
    }

    func testMissingPathIsNotAFailure() {
        XCTAssertTrue(makeCleaner().clear([.directory(relativePath: "never-existed")]).isClean)
    }

    func testRefusesPathEscape() throws {
        let outside = root.deletingLastPathComponent()
            .appendingPathComponent("must-survive-\(UUID().uuidString).txt")
        try Data("x".utf8).write(to: outside)
        defer { try? FileManager.default.removeItem(at: outside) }

        let report = makeCleaner()
            .clear([.file(relativePath: "../\(outside.lastPathComponent)")])

        XCTAssertFalse(report.isClean)
        XCTAssertTrue(FileManager.default.fileExists(atPath: outside.path))
    }

    func testRefusesAbsolutePath() {
        let report = makeCleaner().clear([.file(relativePath: "/etc/hosts")])
        XCTAssertFalse(report.isClean)
    }

    func testRefusesForeignKeychainService() {
        let report = makeCleaner().clear([.keychain(service: "com.apple.something")])
        XCTAssertFalse(report.isClean)
    }

    func testOneFailureDoesNotStopTheRest() {
        defaults.set(1, forKey: "Atlas.Demo.a")

        let report = makeCleaner().clear([
            .file(relativePath: "../escape.txt"),
            .defaults(keys: ["Atlas.Demo.a"]),
        ])

        XCTAssertEqual(report.failures.count, 1)
        XCTAssertNil(defaults.object(forKey: "Atlas.Demo.a"), "the second location still ran")
    }
}
