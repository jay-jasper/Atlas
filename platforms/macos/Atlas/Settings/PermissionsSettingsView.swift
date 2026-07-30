import SwiftUI

struct PermissionsSettingsView: View {
    @ObservedObject var permissionCenter: ToolPermissionCenter

    var body: some View {
        Form {
            ForEach(ToolPermission.allCases, id: \.self) { permission in
                Section(permission.title) {
                    PermissionStatusSection(
                        permissions: [permission],
                        center: permissionCenter
                    )
                    let tools = OfficialToolCatalog.all.filter {
                        $0.permissions.contains(permission)
                    }
                    Text(tools.map(\.title).joined(separator: ", "))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
    }
}
