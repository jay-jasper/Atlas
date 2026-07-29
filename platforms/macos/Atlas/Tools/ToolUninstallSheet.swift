import SwiftUI

/// Uninstall confirmation. Settings always go; data goes only if the user asks,
/// and the checkbox appears only for tools that own data at all.
struct ToolUninstallSheet: View {
    let tool: OfficialTool
    let onConfirm: (Bool) -> Void
    let onCancel: () -> Void

    @State private var alsoDeleteData = false
    @State private var sizeText: String?

    private var hasData: Bool { !tool.dataLocations.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("卸载「\(tool.title)」？")
                .font(.headline)

            Text("将关闭该功能,并从工具台、快捷命令、菜单栏面板移除。设置项会被清除。")
                .font(.callout)
                .foregroundColor(.secondary)
                .fixedSize(horizontal: false, vertical: true)

            if hasData {
                Toggle(isOn: $alsoDeleteData) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("同时删除数据")
                        Text(sizeText ?? "计算中…")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                }
                .toggleStyle(.checkbox)
                .focusable(false)
            }

            HStack {
                Spacer()
                Button("取消", action: onCancel)
                    .keyboardShortcut(.cancelAction)
                Button("卸载") { onConfirm(alsoDeleteData) }
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(20)
        .frame(width: 430)
        .task { await computeSize() }
    }

    private func computeSize() async {
        guard hasData else { return }
        let locations = tool.dataLocations
        let bytes = await Task.detached(priority: .userInitiated) {
            ToolDataCleaner(root: ToolDataCleaner.applicationSupportRoot())
                .estimatedSize(of: locations)
        }.value
        sizeText = bytes > 0
            ? ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
            : "无本地数据"
    }
}
