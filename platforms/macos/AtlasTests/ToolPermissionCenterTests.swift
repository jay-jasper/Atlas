import XCTest
@testable import Atlas

@MainActor
final class ToolPermissionCenterTests: XCTestCase {
    func testRequestOnlyTouchesMissingPermissionsInDeclarationOrder() async {
        let fake = RecordingPermissionAuthorizer(statuses: [
            .screenRecording: .granted,
            .microphone: .denied,
            .speechRecognition: .notDetermined,
        ])
        let center = ToolPermissionCenter(authorizer: fake)

        let result = await center.ensure([
            .screenRecording,
            .microphone,
            .speechRecognition,
        ])

        XCTAssertEqual(fake.requested, [.speechRecognition])
        XCTAssertEqual(result[.screenRecording], .granted)
        XCTAssertEqual(result[.microphone], .denied)
        XCTAssertEqual(result[.speechRecognition], .granted)
    }

    func testRefreshPublishesLiveStatus() {
        let fake = RecordingPermissionAuthorizer(statuses: [.microphone: .notDetermined])
        let center = ToolPermissionCenter(authorizer: fake)
        fake.statuses[.microphone] = .granted

        center.refresh()

        XCTAssertEqual(center.status(for: .microphone), .granted)
    }
}

private final class RecordingPermissionAuthorizer: ToolPermissionAuthorizing {
    var statuses: [ToolPermission: ToolPermissionStatus]
    var requested: [ToolPermission] = []

    init(statuses: [ToolPermission: ToolPermissionStatus]) {
        self.statuses = statuses
    }

    func status(for permission: ToolPermission) -> ToolPermissionStatus {
        statuses[permission] ?? .unavailable
    }

    func request(_ permission: ToolPermission) async -> ToolPermissionStatus {
        requested.append(permission)
        statuses[permission] = .granted
        return .granted
    }

    func settingsURL(for permission: ToolPermission) -> URL {
        URL(string: "x-apple.systempreferences:test?\(permission.rawValue)")!
    }
}
