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
    @AppStorage(LauncherBehavior.placementKey) private var placementRaw = LauncherBehavior.ScreenPlacement.mouse.rawValue
    @AppStorage(LauncherBehavior.popToRootKey) private var popToRootRaw = LauncherBehavior.PopToRoot.after90.rawValue
    @State private var isPickingFallback = false
    @State private var didResetRecents = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                activationSection
                behaviorSection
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

    // MARK: 行为

    private var behaviorSection: some View {
        SettingsSection(title: loc("行为", "Behavior")) {
            SettingsRow(
                icon: "display",
                tint: .blue,
                title: loc("显示位置", "Show Launcher On"),
                description: loc("多屏时启动台出现在哪块屏幕。", "Which screen the launcher opens on.")
            ) {
                Picker("", selection: $placementRaw) {
                    ForEach(LauncherBehavior.ScreenPlacement.allCases) { placement in
                        Text(placement.title).tag(placement.rawValue)
                    }
                }
                .labelsHidden()
                .frame(width: 170)
                .focusable(false)
            }

            SettingsRowDivider()

            SettingsRow(
                icon: "arrow.uturn.backward",
                tint: .orange,
                title: loc("弹回根搜索", "Pop to Root Search"),
                description: loc("关闭后经过多久,再次唤起会回到根搜索。", "How long after closing the launcher reopens at root search.")
            ) {
                Picker("", selection: $popToRootRaw) {
                    ForEach(LauncherBehavior.PopToRoot.allCases) { option in
                        Text(option.title).tag(option.rawValue)
                    }
                }
                .labelsHidden()
                .frame(width: 170)
                .focusable(false)
            }

            SettingsRowDivider()

            SettingsRow(
                icon: "dial.medium",
                tint: .gray,
                title: loc("搜索灵敏度", "Root Search Sensitivity"),
                description: loc("尚未实现,当前固定为标准。", "Not implemented yet; fixed at standard.")
            ) {
                Picker("", selection: .constant("standard")) {
                    Text(loc("标准", "Standard")).tag("standard")
                }
                .labelsHidden()
                .frame(width: 170)
                .disabled(true)
                .focusable(false)
            }

            SettingsRowDivider()

            SettingsRow(
                icon: "clock.arrow.circlepath",
                tint: .purple,
                title: loc("最近使用记录", "Recent Commands"),
                description: loc("清除命令使用频率,根搜索的“最近”分区会重置。", "Clears command frecency; the Recents section resets.")
            ) {
                Button(didResetRecents ? loc("已清除", "Cleared") : loc("重置", "Reset")) {
                    CommandUsageStore().clear()
                    didResetRecents = true
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(didResetRecents)
                .focusable(false)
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

            SettingsRowDivider()

            unavailableToggle(
                icon: "doc.text.magnifyingglass",
                title: loc("包含文件内容", "Include File Content"),
                description: loc("尚未实现:文件索引只覆盖文件名。", "Not implemented: the file index covers names only.")
            )

            SettingsRowDivider()

            unavailableToggle(
                icon: "person.crop.circle",
                title: loc("包含通讯录", "Include Contacts"),
                description: loc("尚未实现:没有通讯录数据源。", "Not implemented: there is no contacts source.")
            )
        }
    }

    /// A switch for something Atlas does not do yet. Off and non-interactive so
    /// the setting reads as unavailable rather than broken.
    private func unavailableToggle(
        icon: String,
        title: String,
        description: String
    ) -> some View {
        SettingsRow(icon: icon, tint: .gray, title: title, description: description) {
            Toggle("", isOn: .constant(false))
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.small)
                .disabled(true)
                .focusable(false)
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
            LauncherFallbackList(
                store: paletteState.launcherFallbacks,
                rootItems: { [weak controller = paletteState.controller] in
                    controller?.allRootItems() ?? []
                }
            )
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
        }
    }
}

/// Fallback commands run when nothing matches the query. They can be added
/// from any root command, reordered, toggled, and removed.
struct LauncherFallbackList: View {
    @ObservedObject var store: FallbackStore
    let rootItems: () -> [LauncherItem]

    @State private var isPicking = false
    @State private var pickerQuery = ""

    private var candidates: [LauncherItem] {
        let existing = Set(store.commands.map(\.name))
        let query = pickerQuery.trimmingCharacters(in: .whitespaces)
        return rootItems()
            .filter { !existing.contains($0.title) }
            .filter { query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) }
            .prefix(60)
            .map { $0 }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                pickerQuery = ""
                isPicking = true
            } label: {
                Label(loc("添加回退命令", "Add Fallback Command"), systemImage: "plus.circle")
                    .font(.callout)
            }
            .buttonStyle(.plain)
            .foregroundColor(.accentColor)
            .focusable(false)
            // Anchored to the button, not the section: attaching it to the
            // enclosing stack made macOS place the popover below the whole
            // list, off the window.
            .popover(isPresented: $isPicking, arrowEdge: .bottom) {
                fallbackPicker
            }

            if store.commands.isEmpty {
                Text(loc("暂无回退命令。", "No fallback commands yet."))
                    .font(.caption)
                    .foregroundColor(.secondary)
            }

            ForEach(Array(store.commands.enumerated()), id: \.element.id) { index, command in
                HStack(spacing: 10) {
                    VStack(spacing: 1) {
                        Button {
                            store.move(fromOffsets: IndexSet(integer: index), toOffset: index - 1)
                        } label: {
                            Image(systemName: "chevron.up").font(.system(size: 9))
                        }
                        .buttonStyle(.plain)
                        .disabled(index == 0)
                        .focusable(false)

                        Button {
                            store.move(fromOffsets: IndexSet(integer: index), toOffset: index + 2)
                        } label: {
                            Image(systemName: "chevron.down").font(.system(size: 9))
                        }
                        .buttonStyle(.plain)
                        .disabled(index == store.commands.count - 1)
                        .focusable(false)
                    }
                    .foregroundColor(.secondary)
                    .frame(width: 16)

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

                    Button {
                        store.remove(id: command.id)
                    } label: {
                        Image(systemName: "minus.circle")
                            .foregroundColor(.secondary)
                    }
                    .buttonStyle(.plain)
                    .focusable(false)
                    .help(loc("移除", "Remove"))
                }
                .padding(.vertical, 4)
            }
        }
    }

    private var fallbackPicker: some View {
        VStack(alignment: .leading, spacing: 6) {
            TextField(loc("搜索命令", "Search commands"), text: $pickerQuery)
                .textFieldStyle(.roundedBorder)

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(candidates) { item in
                        Button {
                            store.add(
                                FallbackCommand(
                                    id: item.id,
                                    name: item.title,
                                    template: item.subtitle ?? item.title,
                                    enabled: true
                                )
                            )
                            isPicking = false
                        } label: {
                            HStack(spacing: 8) {
                                LauncherIconView(icon: item.icon, size: 18, accent: .accentColor)
                                Text(item.title).font(.system(size: 12.5)).lineLimit(1)
                                Spacer()
                                Text(item.category)
                                    .font(.caption2)
                                    .foregroundColor(.secondary)
                            }
                            .padding(.vertical, 4)
                            .padding(.horizontal, 4)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .focusable(false)
                    }
                }
            }
            .frame(height: 240)
        }
        .padding(12)
        .frame(width: 340)
    }
}
