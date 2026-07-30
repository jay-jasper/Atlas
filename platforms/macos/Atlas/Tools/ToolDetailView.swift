import SwiftUI

/// A single tool: install, enable, configure, uninstall. Reached from a store
/// card; the store owns the navigation so the sidebar stays at three rows.
struct ToolDetailView: View {
    let tool: OfficialTool
    @ObservedObject var installStore: ToolInstallStore
    let isEnabled: ToolEnabledLookup
    let setEnabled: ToolEnabledSetter
    let install: ToolInstaller
    let uninstall: ToolUninstaller
    let settingsPage: ToolSettingsPageBuilder
    var settingsRegistry: ToolSettingsRegistry? = nil
    /// Nil when the page is reached from the sidebar, where a back button has
    /// nowhere to go.
    var onBack: (() -> Void)?

    @State private var showUninstall = false
    @State private var cleanupFailures: [String] = []
    @State private var selectedTab: ToolDetailTab = .overview

    private var installed: Bool { installStore.isInstalled(tool.id) }
    private var enabled: Bool { installed && isEnabled(tool.id) }
    private var detailModel: ToolDetailModel {
        ToolDetailModel(
            installed: installed,
            phase: installed ? (enabled ? .running : .installedDisabled) : .notInstalled
        )
    }

    private var visibleTabs: [ToolDetailTab] {
        ToolDetailTab.allCases.filter { tab in
            tab != .settings || (
                detailModel.showsSettings
                    && (settingsRegistry?.descriptor(for: tool.id) != nil
                        || tool.settingsSection != nil)
            )
        }
    }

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

                Picker("Tool detail", selection: $selectedTab) {
                    ForEach(visibleTabs) { tab in
                        Text(tab.title).tag(tab)
                    }
                }
                .pickerStyle(.segmented)

                switch selectedTab {
                case .overview:
                    overview
                case .settings:
                    settingsBlock
                case .permissionsAndDiagnostics:
                    permissionsAndDiagnostics
                }
            }
            .padding(16)
            .frame(maxWidth: 760, alignment: .leading)
        }
        .sheet(isPresented: $showUninstall) {
            ToolUninstallSheet(
                tool: tool,
                onConfirm: { alsoDeleteData in
                    Task {
                        let report = await uninstall(tool, alsoDeleteData)
                        cleanupFailures = report.failures
                        showUninstall = false
                        if report.isClean { onBack?() }
                    }
                },
                onCancel: { showUninstall = false }
            )
        }
        .onChange(of: installed) { _, _ in
            if !visibleTabs.contains(selectedTab) {
                selectedTab = .overview
            }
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
                    set: { enabled in
                        Task { await setEnabled(tool.id, enabled) }
                    }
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
                Task { try? await install(tool.id) }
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

    private var overview: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(
                installed ? (enabled ? "Running" : "Installed, disabled") : "Not installed",
                systemImage: enabled ? "checkmark.circle.fill" : "circle"
            )
            if let limitations = tool.knownLimitations {
                Text(limitations)
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var settingsBlock: some View {
        if let descriptor = settingsRegistry?.descriptor(for: tool.id) {
            descriptor.makeView()
        } else if let section = tool.settingsSection {
            settingsPage(section)
        } else {
            Text("This tool has no configurable settings.")
                .foregroundColor(.secondary)
        }
    }

    private var permissionsAndDiagnostics: some View {
        VStack(alignment: .leading, spacing: 6) {
            if tool.permissions.isEmpty {
                Label("No system permissions required", systemImage: "checkmark.shield")
            } else {
                PermissionStatusSection(permissions: tool.permissions)
            }
            if tool.resourceIDs.isEmpty {
                Label("No downloadable resources", systemImage: "internaldrive")
                    .font(.caption)
                    .foregroundColor(.secondary)
            } else {
                ForEach(tool.resourceIDs, id: \.self) { resourceID in
                    Label(resourceID, systemImage: "arrow.down.circle")
                        .font(.caption)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
