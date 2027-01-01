// 菜单里的一项：图标在前，点了就做。macOS 27 起系统默认藏掉菜单里的图标，这里说明留着。
import AppKit

final class Choice: NSMenuItem {
    private let run: () -> Void
    init(_ name: String, _ symbol: String, key: String = "", on: Bool = false, _ run: @escaping () -> Void) {
        self.run = run
        super.init(title: name, action: #selector(go), keyEquivalent: key)
        target = self
        state = on ? .on : .off
        picture(self, symbol)
    }
    required init(coder: NSCoder) { fatalError() }
    @objc private func go() { run() }
}
func picture(_ item: NSMenuItem, _ symbol: String) {
    item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
    // 用名字找，macOS 26 的开发工具也编译得了；1 是一直显示
    if item.responds(to: NSSelectorFromString("setPreferredImageVisibility:")) { item.setValue(1, forKey: "preferredImageVisibility") }
}
