import SwiftUI

/// 组件面板:按 WidgetStore 顺序渲染卡片,右键 移除/上移/下移,底部添加入口。
///
/// The gallery expands inline rather than in a sheet: a sheet presented from
/// the menu bar panel leaves the panel unresponsive once it closes.
struct WidgetBoardPanel: View {
    @ObservedObject var store: WidgetStore
    var isFeatureInstalled: (String) -> Bool = { _ in true }
    let content: (MenuWidget) -> AnyView

    @State private var isGalleryShown = false

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                ForEach(store.enabled) { widget in
                    content(widget)
                        .contextMenu {
                            Button(loc("上移", "Move Up")) { store.moveUp(widget) }
                                .disabled(store.enabled.first == widget)
                            Button(loc("下移", "Move Down")) { store.moveDown(widget) }
                                .disabled(store.enabled.last == widget)
                            Divider()
                            Button(loc("移除", "Remove"), role: .destructive) {
                                store.remove(widget)
                            }
                        }
                }

                if isGalleryShown {
                    WidgetGalleryView(
                        store: store,
                        isFeatureInstalled: isFeatureInstalled,
                        onClose: { withAnimation { isGalleryShown = false } }
                    )
                } else {
                    addButton
                }
            }
            .padding(.vertical, 2)
        }
    }

    private var addButton: some View {
        Button {
            withAnimation { isGalleryShown = true }
        } label: {
            Label(loc("添加组件", "Add Widget"), systemImage: "plus")
                .font(.callout)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
        }
        .buttonStyle(.plain)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [5]))
                .foregroundColor(.secondary.opacity(0.5))
        )
        .focusable(false)
    }
}
