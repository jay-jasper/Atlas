import SwiftUI

#if DEBUG
private let defaultToolCatalogAudience: ToolCatalogAudience = .debug
#else
private let defaultToolCatalogAudience: ToolCatalogAudience = .release
#endif

typealias ToolEnabledLookup = (String) -> Bool
typealias ToolEnabledSetter = (String, Bool) async -> Void
typealias ToolInstaller = (String) async throws -> Void
/// `(tool, alsoDeleteData) -> report`. Runs the whole uninstall transaction.
typealias ToolUninstaller = (OfficialTool, Bool) async -> ToolCleanupReport
typealias ToolSettingsPageBuilder = (ToolSection) -> AnyView

/// The store: every built-in tool, installed or not. Callbacks keep the view
/// independent of `ContentView`'s state so it can be previewed and reasoned
/// about on its own.
struct ToolStoreView: View {
    @ObservedObject var installStore: ToolInstallStore
    let isEnabled: ToolEnabledLookup
    let setEnabled: ToolEnabledSetter
    let install: ToolInstaller
    let uninstall: ToolUninstaller
    let settingsPage: ToolSettingsPageBuilder
    var settingsRegistry: ToolSettingsRegistry? = nil
    var audience: ToolCatalogAudience = defaultToolCatalogAudience

    @State private var query = ""
    @State private var category: ShellToolGroup?
    @State private var sort: ToolStoreSort = .uninstalledFirst
    @State private var selectedToolID: String?
    @AppStorage("tools.store.layout") private var layoutRaw = ToolStoreLayout.list.rawValue

    private var layout: ToolStoreLayout {
        ToolStoreLayout(rawValue: layoutRaw) ?? .list
    }

    private var visible: [OfficialTool] {
        ToolStoreFilter.apply(
            tools: catalogTools,
            query: query,
            category: category,
            sort: sort,
            isInstalled: { installStore.isInstalled($0) }
        )
    }

    private var catalogTools: [OfficialTool] {
        OfficialToolCatalog.tools(for: audience)
    }

    private var installedVisibleCount: Int {
        catalogTools.filter { installStore.isInstalled($0.id) }.count
    }

    var body: some View {
        Group {
            if let selectedToolID, let tool = OfficialToolCatalog.tool(for: selectedToolID) {
                ToolDetailView(
                    tool: tool,
                    installStore: installStore,
                    isEnabled: isEnabled,
                    setEnabled: setEnabled,
                    install: install,
                    uninstall: uninstall,
                    settingsPage: settingsPage,
                    settingsRegistry: settingsRegistry,
                    onBack: { self.selectedToolID = nil }
                )
            } else {
                storeList
            }
        }
    }

    private var storeList: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                header
                switch layout {
                case .grid:
                    LazyVGrid(
                        columns: [GridItem(.adaptive(minimum: 240), spacing: 12)],
                        alignment: .leading,
                        spacing: 12
                    ) {
                        ForEach(visible) { tool in
                            card(tool)
                        }
                    }
                case .list:
                    LazyVStack(spacing: 6) {
                        ForEach(visible) { tool in
                            listRow(tool)
                        }
                    }
                }
                if visible.isEmpty {
                    Text("没有匹配的工具。")
                        .font(.caption)
                        .foregroundColor(.secondary)
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.vertical, 30)
                }
            }
            .padding(14)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("商店").font(.title3.weight(.semibold))
                    Text("已安装 \(installedVisibleCount) / 共 \(catalogTools.count)")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
                Spacer()
                Picker("", selection: Binding(
                    get: { layout },
                    set: { layoutRaw = $0.rawValue }
                )) {
                    ForEach(ToolStoreLayout.allCases) { option in
                        Image(systemName: option.icon)
                            .help(option.title)
                            .tag(option)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 80)
                .focusable(false)

                Picker("", selection: $sort) {
                    ForEach(ToolStoreSort.allCases) { option in
                        Text(option.title).tag(option)
                    }
                }
                .labelsHidden()
                .frame(width: 140)
                .focusable(false)
            }

            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundColor(.secondary)
                TextField("搜索工具", text: $query).textFieldStyle(.plain)
                if !query.isEmpty {
                    Button {
                        query = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill").foregroundColor(.secondary)
                    }
                    .buttonStyle(.plain)
                    .focusable(false)
                }
            }
            .padding(.horizontal, 8)
            .frame(height: 26)
            .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 7))
            .frame(maxWidth: 300)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    chip(nil, label: "全部")
                    ForEach(ShellToolGroup.allCases) { group in
                        chip(group, label: group.title)
                    }
                }
            }
        }
    }

    private func chip(_ group: ShellToolGroup?, label: String) -> some View {
        Button {
            category = group
        } label: {
            Text(label)
                .font(.caption)
                .padding(.horizontal, 10)
                .padding(.vertical, 4)
                .background(
                    Capsule().fill(
                        category == group
                            ? Color.accentColor.opacity(0.2)
                            : Color.primary.opacity(0.06)
                    )
                )
        }
        .buttonStyle(.plain)
        .focusable(false)
    }

    private func card(_ tool: OfficialTool) -> some View {
        let installed = installStore.isInstalled(tool.id)
        let running = installed && isEnabled(tool.id)
        return Button {
            selectedToolID = tool.id
        } label: {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Image(systemName: tool.icon)
                        .font(.system(size: 14, weight: .medium))
                        .frame(width: 18)
                    Text(tool.title)
                        .font(.system(size: 13, weight: .semibold))
                        .lineLimit(1)
                    Spacer()
                    Text("官方")
                        .font(.system(size: 9, weight: .semibold))
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Color.accentColor.opacity(0.16)))
                }
                Text(tool.summary)
                    .font(.caption)
                    .foregroundColor(.secondary)
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, minHeight: 30, alignment: .topLeading)
                HStack(spacing: 6) {
                    Text(tool.category.title)
                        .font(.caption2)
                        .foregroundColor(.secondary)
                    Spacer()
                    Circle()
                        .fill(running ? Color.green.opacity(0.9) : Color.secondary.opacity(0.3))
                        .frame(width: 6, height: 6)
                    Text(running ? "运行中" : (installed ? "已安装" : "未安装"))
                        .font(.caption2)
                        .foregroundColor(installed ? .secondary : .accentColor)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(GlassPressButtonStyle())
        .glassCard(cornerRadius: 14, padding: 14)
    }

    /// One tool per line: icon, title over summary, then category and the
    /// primary action. Denser than the cards when scanning the whole catalog.
    private func listRow(_ tool: OfficialTool) -> some View {
        let installed = installStore.isInstalled(tool.id)
        let running = installed && isEnabled(tool.id)
        return Button {
            selectedToolID = tool.id
        } label: {
            HStack(spacing: 12) {
                Image(systemName: tool.icon)
                    .font(.system(size: 16, weight: .medium))
                    .frame(width: 34, height: 34)
                    .background(Color.accentColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(tool.title)
                            .font(.system(size: 14, weight: .semibold))
                            .lineLimit(1)
                        Text("官方")
                            .font(.system(size: 9, weight: .semibold))
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1)
                            .background(Capsule().fill(Color.accentColor.opacity(0.16)))
                    }
                    Text(tool.summary)
                        .font(.system(size: 12))
                        .foregroundColor(.secondary)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                Text(tool.category.title)
                    .font(.caption)
                    .foregroundColor(.secondary)

                if installed {
                    HStack(spacing: 5) {
                        Circle()
                            .fill(running ? Color.green.opacity(0.9) : Color.secondary.opacity(0.35))
                            .frame(width: 6, height: 6)
                        Text(running ? "运行中" : "已安装")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                    .frame(width: 68, alignment: .trailing)
                } else {
                    Button("安装") {
                        Task { try? await install(tool.id) }
                    }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                        .focusable(false)
                        .frame(width: 68, alignment: .trailing)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .focusable(false)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(Color.primary.opacity(0.04))
        )
    }
}
