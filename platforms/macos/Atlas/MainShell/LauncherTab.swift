import SwiftUI

/// 启动台 tab: everything that shapes the ⌥Space panel — activation, appearance,
/// root-search sources, and fallback commands.
struct LauncherTab: View {
    @ObservedObject var paletteState: CommandPaletteState
    /// Jumps to the shortcuts table, which lives under the Tools tab.
    let onOpenCommands: () -> Void

    @AppStorage("launcher.rootSearch.includeFiles") private var includeFiles = true
    @AppStorage("launcher.rootSearch.includeMenuBarItems") private var includeMenuBarItems = true
    @AppStorage("launcher.rootSearch.includeQuicklinks") private var includeQuicklinks = true

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                activationSection
                appearanceSection
                rootSearchSection
                fallbackSection
            }
            .padding(.vertical, 6)
            .frame(maxWidth: 720, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }

    // MARK: 唤起

    private var activationSection: some View {
        SettingsSection(title: loc("唤起", "Activation")) {
            SettingsRow(
                icon: "command",
                tint: .orange,
                title: loc("全局热键", "Global Hotkey"),
                description: loc("唤起启动台的快捷键,编辑后立即生效。", "Shortcut that opens the launcher. Applied immediately.")
            ) {
                KeyRecorderView { [weak controller = paletteState.controller] config in
                    controller?.updateHotkey(config)
                }
                .frame(width: 180)
            }

            SettingsRowDivider()

            SettingsRow(
                icon: "keyboard",
                tint: .green,
                title: loc("命令管理", "Commands"),
                description: loc("为启动台命令设置 Alias 与独立热键。", "Set aliases and per-command hotkeys.")
            ) {
                Button(loc("打开", "Open")) { onOpenCommands() }
                    .buttonStyle(.plain)
                    .foregroundColor(.accentColor)
                    .font(.callout)
            }
        }
    }

    // MARK: 外观

    private var appearanceSection: some View {
        SettingsSection(title: loc("外观", "Appearance")) {
            LauncherSettingsPanel(
                styleStore: paletteState.launcherStyleStore,
                quicklinks: paletteState.launcherQuicklinks,
                fallbacks: paletteState.launcherFallbacks,
                aliases: paletteState.launcherAliases,
                hotkeys: paletteState.launcherCommandHotkeys,
                hotkeyConflicts: paletteState.commandHotkeyConflicts,
                rootItems: { [weak controller = paletteState.controller] in
                    controller?.allRootItems() ?? []
                }
            )
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
        }
    }

    // MARK: 根搜索

    private var rootSearchSection: some View {
        SettingsSection(title: loc("根搜索", "Root Search")) {
            searchToggle(
                icon: "doc.text.magnifyingglass",
                tint: .blue,
                title: loc("包含文件", "Include Files"),
                description: loc("在根搜索结果里显示文件。", "Show files in root search results."),
                isOn: $includeFiles
            )

            SettingsRowDivider()

            searchToggle(
                icon: "menubar.rectangle",
                tint: .purple,
                title: loc("包含菜单栏项目", "Include Menu Bar Items"),
                description: loc("搜索当前应用的菜单项。", "Search the frontmost app's menu items."),
                isOn: $includeMenuBarItems
            )

            SettingsRowDivider()

            searchToggle(
                icon: "link",
                tint: .teal,
                title: loc("包含快链", "Include Quicklinks"),
                description: loc("在根搜索里显示已保存的快链。", "Show saved quicklinks in root search."),
                isOn: $includeQuicklinks
            )
        }
    }

    private func searchToggle(
        icon: String,
        tint: Color,
        title: String,
        description: String,
        isOn: Binding<Bool>
    ) -> some View {
        SettingsRow(icon: icon, tint: tint, title: title, description: description) {
            Toggle("", isOn: isOn)
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.small)
                .focusable(false)
        }
    }

    // MARK: 回退命令

    private var fallbackSection: some View {
        SettingsSection(title: loc("回退命令", "Fallback Commands")) {
            LauncherFallbackList(store: paletteState.launcherFallbacks)
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
        }
    }
}

/// Fallback commands run when nothing matches the query. Order is the order
/// they appear at the bottom of the launcher.
struct LauncherFallbackList: View {
    @ObservedObject var store: FallbackStore

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if store.commands.isEmpty {
                Text(loc("暂无回退命令。", "No fallback commands yet."))
                    .font(.caption)
                    .foregroundColor(.secondary)
            }

            ForEach(store.commands) { command in
                HStack(spacing: 10) {
                    Image(systemName: "arrow.turn.down.right")
                        .font(.system(size: 12))
                        .foregroundColor(.secondary)
                        .frame(width: 18)

                    VStack(alignment: .leading, spacing: 2) {
                        Text(command.name)
                            .font(.system(size: 13))
                        Text(command.template)
                            .font(.caption.monospaced())
                            .foregroundColor(.secondary)
                            .lineLimit(1)
                    }

                    Spacer()

                    Toggle("", isOn: Binding(
                        get: { command.enabled },
                        set: { store.setEnabled($0, id: command.id) }
                    ))
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .controlSize(.small)
                    .focusable(false)
                }
                .padding(.vertical, 4)
            }
        }
    }
}
