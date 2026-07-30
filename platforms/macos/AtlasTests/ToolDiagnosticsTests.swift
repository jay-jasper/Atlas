import Combine
import XCTest
@testable import Atlas

@MainActor
final class ToolDiagnosticsTests: XCTestCase {
    func testDiagnosticSnapshotUsesStableCodes() {
        let issue = ToolDiagnosticIssue(
            severity: .error,
            code: "resource.sha256_mismatch",
            message: "Resource verification failed",
            recovery: .retry
        )
        let snapshot = ToolDiagnosticSnapshot(
            toolID: "transcription",
            issues: [issue]
        )

        XCTAssertEqual(snapshot.health, .unavailable)
        XCTAssertEqual(snapshot.issues.map(\.code), ["resource.sha256_mismatch"])
    }

    func testCenterPublishesOnlyChangedSnapshots() {
        let center = ToolDiagnosticsCenter()
        let snapshot = ToolDiagnosticSnapshot(
            toolID: "monitoring",
            issues: [],
            updatedAt: Date(timeIntervalSince1970: 1)
        )
        var emissions = 0
        let cancellable = center.$snapshots.dropFirst().sink { _ in emissions += 1 }

        center.publish(snapshot)
        center.publish(snapshot)

        XCTAssertEqual(emissions, 1)
        withExtendedLifetime(cancellable) {}
    }

    func testUnderlyingErrorsAreRedactedBeforeMapping() {
        let center = ToolDiagnosticsCenter()
        center.publish(
            toolID: "transcription",
            underlyingError: NSError(
                domain: "test",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "token=secret-value"]
            ),
            mapper: {
                ToolDiagnosticIssue(
                    severity: .error,
                    code: "external.failed",
                    message: $0,
                    recovery: .retry
                )
            },
            secrets: ["secret-value"]
        )

        XCTAssertFalse(center.snapshot(for: "transcription").issues[0].message.contains("secret-value"))
    }
}
