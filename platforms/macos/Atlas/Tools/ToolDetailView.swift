import SwiftUI

/// A single tool: install, enable, configure, uninstall. Reached from a store
/// card; the store owns the navigation so the sidebar stays at three rows.
struct ToolDetailView: View {
    let tool: OfficialTool
    @ObservedObject var installStore: ToolInstallStore
    let isEnabled: ToolEnabledLookup
    let setEnabled: ToolEnabledSetter
    let uninstall: ToolUninstaller
    let settingsPage: ToolSettingsPageBuilder
    /// Nil when the page is reached from the sidebar, where a back button has
    /// nowhere to go.
    var onBack: (() -> Void)?

    @State private var showUninstall = false
    @State private var cleanupFailures: [String] = []

    private var installed: Bool { installStore.isInstalled(tool.id) }
    private var enabled: Bool { installed && isEnabled(tool.id) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if onBack != nil {
                    backButton
                }
                heading
                Text(tool.summary)
                    .font(.callout)
                    .foregroundColor(.secondary)

                if !cleanupFailures.isEmpty {
                    failureList
                }

                if !tool.permissions.isEmpty {
                    PermissionStatusSection(permissions: tool.permissions)
                }

                if installed, let section = tool.settingsSection {
                    settingsBlock(section)
                }
            }
            .padding(16)
            .frame(maxWidth: 760, alignment: .leading)
        }
        .sheet(isPresented: $showUninstall) {
            ToolUninstallSheet(
                tool: tool,
                onConfirm: { alsoDeleteData in
                    let report = uninstall(tool, alsoDeleteData)
                    cleanupFailures = report.failures
                    showUninstall = false
                    if report.isClean { onBack?() }
                },
                onCancel: { showUninstall = false }
            )
        }
    }

    @ViewBuilder
    private var backButton: some View {
        Button { onBack?() } label: {
            Label("商店", systemImage: "chevron.left")
                .font(.system(size: 12, weight: .medium))
        }
        .buttonStyle(.plain)
        .focusable(false)
    }

    private var heading: some View {
        HStack(spacing: 12) {
            Image(systemName: tool.icon)
                .font(.system(size: 24))
                .frame(width: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(tool.title).font(.title3.weight(.semibold))
                Text("官方 · \(tool.category.title)")
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
            Spacer()
            actions
        }
    }

    @ViewBuilder
    private var actions: some View {
        if installed {
            HStack(spacing: 12) {
                Toggle("", isOn: Binding(
                    get: { enabled },
                    set: { setEnabled(tool.id, $0) }
                ))
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.small)
                .help(enabled ? "停用" : "启用")

                Button("卸载") { showUninstall = true }
                    .buttonStyle(.bordered)
                    .focusable(false)
            }
        } else {
            Button("安装") {
                cleanupFailures = []
                installStore.install(tool.id)
            }
            .buttonStyle(.borderedProminent)
            .focusable(false)
        }
    }

    private var failureList: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(cleanupFailures, id: \.self) { failure in
                Label(failure, systemImage: "exclamationmark.triangle.fill")
                    .font(.caption)
                    .foregroundColor(.orange)
            }
        }
    }

    private func settingsBlock(_ section: ToolSection) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if !enabled {
                Text("启用后可配置")
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
            settingsPage(section)
                .disabled(!enabled)
                .opacity(enabled ? 1 : 0.45)
        }
    }
}
