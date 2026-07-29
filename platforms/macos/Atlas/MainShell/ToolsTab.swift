import SwiftUI

/// 工具 tab:MacTools 式左侧栏 + 右详情。单个工具的设置页由商店卡片进入,
/// 侧栏只保留三个固定入口。
struct ToolsTab: View {
    struct ToolEntry: Identifiable {
        let id: String
        let title: String
        let icon: String
    }

    enum Selection: Hashable {
        case dashboard
        case commands
        case store
        case tool(String)
    }

    @Binding var selection: Selection
    /// Installed tools, in display order. Uninstalled tools live only in the store.
    let installedTools: [ToolEntry]
    let dashboardView: () -> AnyView
    let commandsView: () -> AnyView
    let storeView: () -> AnyView
    let toolView: (String) -> AnyView

    var body: some View {
        HStack(spacing: 0) {
            sidebar
                .frame(width: 210)
            Divider().opacity(0.35)
            detail
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    private var sidebar: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 2) {
                sidebarHeader(loc("工具", "Tools"))
                sidebarRow(.dashboard, title: loc("工具台", "Dashboard"), icon: "square.grid.2x2")
                sidebarRow(.commands, title: loc("快捷命令", "Shortcuts"), icon: "command")
                sidebarRow(.store, title: loc("商店", "Store"), icon: "shippingbox")

                if !installedTools.isEmpty {
                    sidebarHeader(loc("已安装工具", "Installed Tools"))
                        .padding(.top, 10)
                    ForEach(installedTools) { entry in
                        sidebarRow(.tool(entry.id), title: entry.title, icon: entry.icon)
                    }
                }
            }
            .padding(8)
        }
    }

    private func sidebarHeader(_ title: String) -> some View {
        Text(title)
            .font(.caption.weight(.semibold))
            .foregroundColor(.secondary)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
    }

    private func sidebarRow(_ target: Selection, title: String, icon: String) -> some View {
        Button {
            selection = target
        } label: {
            HStack(spacing: 8) {
                Image(systemName: icon)
                    .font(.system(size: 12))
                    .frame(width: 18)
                Text(title)
                    .font(.system(size: 13))
                    .lineLimit(1)
                Spacer()
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(
                RoundedRectangle(cornerRadius: 7)
                    .fill(selection == target ? Color.accentColor.opacity(0.16) : Color.clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .focusable(false)
    }

    @ViewBuilder
    private var detail: some View {
        switch selection {
        case .dashboard:
            dashboardView()
        case .commands:
            commandsView()
        case .store:
            storeView()
        case .tool(let featureName):
            toolView(featureName)
        }
    }
}
