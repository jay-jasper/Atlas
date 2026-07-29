import SwiftUI

/// 组件库:来源是已安装的工具。有专属组件的工具加专属卡片,其余加通用工具卡片;
/// 一个工具都没装时显示空状态,而不是一份写死的清单。
struct WidgetGalleryView: View {
    @ObservedObject var store: WidgetStore
    /// Tools that are not installed never reach the gallery.
    var isFeatureInstalled: (String) -> Bool = { _ in true }
    var onClose: () -> Void = {}

    private var installedTools: [OfficialTool] {
        OfficialToolCatalog.all
            .filter { isFeatureInstalled($0.id) }
            .sorted { $0.title < $1.title }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(loc("组件库", "Widget Gallery"))
                    .font(.headline)
                Spacer()
                Button(loc("完成", "Done"), action: onClose)
                    .buttonStyle(.plain)
                    .foregroundColor(.accentColor)
                    .focusable(false)
            }

            if installedTools.isEmpty {
                emptyState
            } else {
                ForEach(installedTools) { tool in
                    row(for: tool)
                }
            }
        }
        .padding(12)
        .background(
            RoundedRectangle(cornerRadius: 12)
                .fill(Color.primary.opacity(0.05))
        )
    }

    private var emptyState: some View {
        VStack(spacing: 6) {
            Image(systemName: "square.dashed")
                .font(.system(size: 20))
                .foregroundColor(.secondary)
            Text(loc("还没有已安装的工具。", "No tools installed yet."))
                .font(.callout)
                .foregroundColor(.secondary)
            Text(loc(
                "在 工具 → 商店 里安装后,这里就能添加它的组件。",
                "Install one under Tools → Store to add its widget here."
            ))
            .font(.caption)
            .foregroundColor(.secondary)
            .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 18)
    }

    private func row(for tool: OfficialTool) -> some View {
        let widget = MenuWidget.offered(forFeature: tool.id)
        let isAdded = store.isEnabled(widget)
        let hasDedicatedWidget = MenuWidget.builtinWidget(forFeature: tool.id) != nil

        return HStack(spacing: 10) {
            Image(systemName: tool.icon)
                .font(.system(size: 15))
                .frame(width: 26, height: 26)
                .background(Color.accentColor.opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 6))

            VStack(alignment: .leading, spacing: 1) {
                Text(tool.title)
                    .font(.callout)
                Text(hasDedicatedWidget
                     ? tool.summary
                     : loc("通用卡片:显示状态与快捷入口", "Generic card: status and a shortcut"))
                    .font(.caption2)
                    .foregroundColor(.secondary)
                    .lineLimit(1)
            }

            Spacer()

            Button(isAdded ? loc("移除", "Remove") : loc("添加", "Add")) {
                if isAdded {
                    store.remove(widget)
                } else {
                    store.add(widget)
                }
            }
            .buttonStyle(.plain)
            .foregroundColor(isAdded ? .secondary : .accentColor)
            .font(.callout)
            .focusable(false)
        }
        .padding(.vertical, 3)
    }
}
