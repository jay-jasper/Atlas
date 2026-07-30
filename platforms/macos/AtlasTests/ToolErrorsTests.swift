import XCTest
@testable import Atlas

final class ToolErrorsTests: XCTestCase {
    func testRedactorRemovesSecretsPathsAndAuthorizationHeaders() {
        let input = """
        Authorization: Bearer bearer-value token=secret-123 \
        clipboard=private words file=/Users/lee/secret.txt
        """
        let output = SensitiveValueRedactor.redact(
            input,
            secrets: ["secret-123", "private words"],
            userPaths: ["/Users/lee/secret.txt"]
        )

        XCTAssertFalse(output.contains("bearer-value"))
        XCTAssertFalse(output.contains("secret-123"))
        XCTAssertFalse(output.contains("private words"))
        XCTAssertFalse(output.contains("/Users/lee/secret.txt"))
        XCTAssertTrue(output.contains("<redacted>"))
    }

    func testUserErrorExposesStableDescription() {
        let error = ToolUserError(
            code: "permission.screen_recording.denied",
            kind: .permission,
            message: "Screen Recording access is required",
            recoverySuggestion: "Open System Settings",
            isRetryable: true,
            destination: .toolSettings("screenshot")
        )

        XCTAssertEqual(error.errorDescription, "Screen Recording access is required")
        XCTAssertEqual(error.code, "permission.screen_recording.denied")
    }
}
