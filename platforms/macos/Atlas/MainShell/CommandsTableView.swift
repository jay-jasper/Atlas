import AppKit
import SwiftUI

/// 快捷命令:按分类折叠的命令表(名称 / Alias / 热键 / 启用),
/// 右上角搜索 + 分类与修改状态筛选。Raycast Shortcuts 面板同构。
struct CommandsTableView: View {
    @ObservedObject var aliases: AliasStore
    @ObservedObject var hotkeys: CommandHotkeyStore
    @ObservedObject var favorites: FavoritesStore
    @ObservedObject var enabled: CommandEnabledStore
    let hotkeyConflicts: [String: String]
    let rootItems: () -> [LauncherItem]

    /// 修改状态筛选。多选时取交集。
    enum Modification: String, CaseIterable, Identifiable {
        case hotkeySet
        case aliasSet
        case enabled
        case disabled

        var id: String { rawValue }

        var title: String {
            switch self {
            case .hotkeySet: return "已设热键"
            case .aliasSet: return "已设 Alias"
            case .enabled: return "已启用"
            case .disabled: return "已禁用"
            }
        }

        var icon: String {
            switch self {
            case .hotkeySet: return "keyboard"
            case .aliasSet: return "textformat"
            case .enabled: return "checkmark.circle"
            case .disabled: return "xmark.circle"
            }
        }
    }

    @State private var query = ""
    @State private var isSearching = false
    @State private var selectedCategory: String?
    @State private var modifications: Set<Modification> = []
    @State private var collapsedCategories: Set<String> = []
    @State private var items: [LauncherItem] = []

    private var categories: [String] {
        var seen = Set<String>()
        return items.map(\.category).filter { seen.insert($0).inserted }
    }

    private var filtered: [LauncherItem] {
        items.filter { item in
            guard selectedCategory == nil || item.category == selectedCategory else { return false }
            guard matchesModifications(item) else { return false }
            guard !query.isEmpty else { return true }
            return item.title.localizedCaseInsensitiveContains(query)
                || item.category.localizedCaseInsensitiveContains(query)
                || (aliases.alias(for: item.id)?.localizedCaseInsensitiveContains(query) ?? false)
        }
    }

    private var groups: [(category: String, items: [LauncherItem])] {
        var order: [String] = []
        var buckets: [String: [LauncherItem]] = [:]
        for item in filtered {
            if buckets[item.category] == nil { order.append(item.category) }
            buckets[item.category, default: []].append(item)
        }
        return order.map { ($0, buckets[$0] ?? []) }
    }

    private func matchesModifications(_ item: LauncherItem) -> Bool {
        for modification in modifications {
            switch modification {
            case .hotkeySet where hotkeys.hotkeys[item.id] == nil: return false
            case .aliasSet where (aliases.alias(for: item.id) ?? "").isEmpty: return false
            case .enabled where !enabled.isEnabled(item.id): return false
            case .disabled where enabled.isEnabled(item.id): return false
            default: continue
            }
        }
        return true
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            header
            columnHeader
            Divider().opacity(0.4)

            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(groups, id: \.category) { group in
                        groupHeader(group.category, items: group.items)
                        if !collapsedCategories.contains(group.category) {
                            ForEach(group.items) { item in
                                CommandShortcutRow(
                                    item: item,
                                    aliases: aliases,
                                    hotkeys: hotkeys,
                                    favorites: favorites,
                                    enabled: enabled,
                                    conflict: conflictMessage(for: item.id),
                                    validate: { candidate in validateHotkey(candidate, for: item.id) }
                                )
                                Divider().opacity(0.25)
                            }
                        }
                    }
                    if groups.isEmpty {
                        Text("没有匹配的命令。")
                            .font(.caption)
                            .foregroundColor(.secondary)
                            .frame(maxWidth: .infinity, alignment: .center)
                            .padding(.vertical, 24)
                    }
                }
            }
        }
        .padding(14)
        .onAppear { items = rootItems() }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("快捷命令")
                    .font(.title3.weight(.semibold))
                Text("为启动台命令设置 Alias 与全局热键,或关闭不需要的命令。")
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
            Spacer()
            searchField
            filterMenu
        }
    }

    @ViewBuilder
    private var searchField: some View {
        if isSearching || !query.isEmpty {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass")
                    .foregroundColor(.secondary)
                TextField("搜索命令、分类或 Alias", text: $query)
                    .textFieldStyle(.plain)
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
            .frame(width: 240, height: 26)
            .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 7))
        } else {
            Button {
                isSearching = true
            } label: {
                Image(systemName: "magnifyingglass")
                    .frame(width: 26, height: 26)
                    .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 7))
            }
            .buttonStyle(.plain)
            .focusable(false)
        }
    }

    private var filterMenu: some View {
        Menu {
            Section("修改状态") {
                ForEach(Modification.allCases) { modification in
                    Button {
                        toggle(modification)
                    } label: {
                        Label(
                            modification.title,
                            systemImage: modifications.contains(modification)
                                ? "checkmark.square" : modification.icon
                        )
                    }
                }
            }
            Section("分类") {
                Button {
                    selectedCategory = nil
                } label: {
                    Label("全部分类", systemImage: selectedCategory == nil ? "checkmark" : "list.bullet")
                }
                ForEach(categories, id: \.self) { category in
                    Button {
                        selectedCategory = category
                    } label: {
                        Label(category, systemImage: selectedCategory == category ? "checkmark" : "square.grid.2x2")
                    }
                }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "line.3.horizontal.decrease")
                Text(filterLabel)
                    .lineLimit(1)
            }
            .font(.system(size: 12))
            .padding(.horizontal, 10)
            .frame(height: 26)
        }
        .menuStyle(.borderlessButton)
        .fixedSize()
        .focusable(false)
    }

    private var filterLabel: String {
        let base = selectedCategory ?? "全部分类"
        return modifications.isEmpty ? base : "\(base) · \(modifications.count)"
    }

    private func toggle(_ modification: Modification) {
        if modifications.contains(modification) {
            modifications.remove(modification)
        } else {
            // 已启用 / 已禁用互斥,同时选中会得到空集。
            switch modification {
            case .enabled: modifications.remove(.disabled)
            case .disabled: modifications.remove(.enabled)
            default: break
            }
            modifications.insert(modification)
        }
    }

    private var columnHeader: some View {
        HStack(spacing: 8) {
            Text("名称").frame(maxWidth: .infinity, alignment: .leading)
            Text("Alias").frame(width: 120, alignment: .leading)
            Text("热键").frame(width: 150, alignment: .leading)
            Text("收藏").frame(width: 34, alignment: .center)
            Text("启用").frame(width: 34, alignment: .center)
        }
        .font(.caption.weight(.semibold))
        .foregroundColor(.secondary)
        .padding(.top, 2)
    }

    private func groupHeader(_ category: String, items: [LauncherItem]) -> some View {
        let keys = items.map(\.id)
        let enabledCount = keys.filter { enabled.isEnabled($0) }.count
        let state: GroupToggleState = enabledCount == 0
            ? .off
            : (enabledCount == keys.count ? .on : .mixed)
        let isCollapsed = collapsedCategories.contains(category)

        return HStack(spacing: 8) {
            Button {
                if isCollapsed {
                    collapsedCategories.remove(category)
                } else {
                    collapsedCategories.insert(category)
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: isCollapsed ? "chevron.right" : "chevron.down")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundColor(.secondary)
                    Text(category)
                        .font(.system(size: 12.5, weight: .semibold))
                    Text("\(items.count)")
                        .font(.caption2)
                        .foregroundColor(.secondary)
                    Spacer()
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .focusable(false)

            GroupToggle(state: state) {
                enabled.setEnabled(state != .on, for: keys)
            }
            .frame(width: 34)
        }
        .padding(.vertical, 6)
        .padding(.horizontal, 2)
        .background(Color.primary.opacity(0.04))
    }

    // MARK: 冲突

    private func conflictMessage(for key: String) -> String? {
        if let reported = hotkeyConflicts[key] { return reported }
        guard let config = hotkeys.hotkeys[key] else { return nil }
        return staticConflict(for: config, excluding: key)
    }

    /// 录制前校验。返回 nil 表示可用,否则是冲突原因。
    private func validateHotkey(_ config: HotkeyConfig, for key: String) -> String? {
        guard HotkeyConfig.isValid(modifiers: NSEvent.ModifierFlags(rawValue: config.modifiers)) else {
            return "至少需要一个修饰键"
        }
        return staticConflict(for: config, excluding: key)
    }

    private func staticConflict(for config: HotkeyConfig, excluding key: String) -> String? {
        let main = HotkeyConfig.load()
        if config.keyCode == main.keyCode && config.modifiers == main.modifiers {
            return "与启动台热键冲突"
        }
        if config.conflictsWithAreaCapture {
            return "与区域截图 (⌃⇧4) 冲突"
        }
        for (other, existing) in hotkeys.hotkeys where other != key {
            if existing.keyCode == config.keyCode && existing.modifiers == config.modifiers {
                let name = items.first(where: { $0.id == other })?.title ?? other
                return "与「\(name)」冲突"
            }
        }
        return nil
    }
}

private enum GroupToggleState {
    case on, off, mixed
}

private struct GroupToggle: View {
    let state: GroupToggleState
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 13))
                .foregroundColor(state == .off ? .secondary : .accentColor)
        }
        .buttonStyle(.plain)
        .focusable(false)
        .help(state == .on ? "全部关闭" : "全部启用")
    }

    private var symbol: String {
        switch state {
        case .on: return "checkmark.square.fill"
        case .mixed: return "minus.square.fill"
        case .off: return "square"
        }
    }
}

private struct CommandShortcutRow: View {
    let item: LauncherItem
    @ObservedObject var aliases: AliasStore
    @ObservedObject var hotkeys: CommandHotkeyStore
    @ObservedObject var favorites: FavoritesStore
    @ObservedObject var enabled: CommandEnabledStore
    let conflict: String?
    /// 返回冲突原因;nil 表示接受。
    let validate: (HotkeyConfig) -> String?

    @State private var aliasDraft: String = ""
    @State private var recordingError: String?

    private var isEnabled: Bool { enabled.isEnabled(item.id) }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                HStack(spacing: 8) {
                    LauncherIconView(icon: item.icon, size: 22, accent: .accentColor)
                    Text(item.title)
                        .font(.system(size: 12.5))
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                TextField("添加 Alias", text: $aliasDraft, onCommit: {
                    aliases.setAlias(aliasDraft, for: item.id)
                    aliasDraft = aliases.alias(for: item.id) ?? ""
                })
                .textFieldStyle(.plain)
                .font(.caption.monospaced())
                .frame(width: 120, alignment: .leading)
                .onAppear { aliasDraft = aliases.alias(for: item.id) ?? "" }

                HotkeyRecorderCell(
                    config: hotkeys.hotkeys[item.id],
                    hasConflict: conflict != nil,
                    onCapture: { captured in
                        if let reason = validate(captured) {
                            recordingError = reason
                        } else {
                            recordingError = nil
                            hotkeys.set(captured, for: item.id)
                        }
                    },
                    onClear: {
                        recordingError = nil
                        hotkeys.set(nil, for: item.id)
                    }
                )
                .frame(width: 150, alignment: .leading)

                Button {
                    favorites.toggle(item.id)
                } label: {
                    Image(systemName: favorites.isPinned(item.id) ? "star.fill" : "star")
                        .foregroundColor(favorites.isPinned(item.id) ? .yellow : .secondary)
                }
                .buttonStyle(.plain)
                .focusable(false)
                .frame(width: 34, alignment: .center)

                Button {
                    enabled.setEnabled(!isEnabled, for: item.id)
                } label: {
                    Image(systemName: isEnabled ? "checkmark.square.fill" : "square")
                        .font(.system(size: 13))
                        .foregroundColor(isEnabled ? .accentColor : .secondary)
                }
                .buttonStyle(.plain)
                .focusable(false)
                .frame(width: 34, alignment: .center)
            }

            if let message = recordingError ?? conflict {
                Label(message, systemImage: "exclamationmark.triangle.fill")
                    .font(.caption2)
                    .foregroundColor(.orange)
                    .padding(.leading, 30)
            }
        }
        .padding(.vertical, 5)
        .opacity(isEnabled ? 1 : 0.5)
        .focusable(false)
    }
}

/// 单个命令的热键录制格。点击进入录制,Esc/再次点击退出。
private struct HotkeyRecorderCell: View {
    let config: HotkeyConfig?
    let hasConflict: Bool
    let onCapture: (HotkeyConfig) -> Void
    let onClear: () -> Void

    @State private var isRecording = false

    var body: some View {
        HStack(spacing: 4) {
            Button {
                isRecording.toggle()
            } label: {
                Text(label)
                    .font(.caption.monospaced())
                    .foregroundColor(labelColor)
                    .padding(.horizontal, 6)
                    .frame(height: 20)
                    .background(
                        RoundedRectangle(cornerRadius: 5)
                            .fill(isRecording ? Color.accentColor.opacity(0.15) : Color.primary.opacity(0.05))
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 5)
                            .strokeBorder(
                                isRecording ? Color.accentColor
                                    : (hasConflict ? Color.orange : Color.clear),
                                lineWidth: 1
                            )
                    )
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .focusable(false)
            .background(HotkeyCaptureView(isActive: isRecording) { keyCode, modifiers in
                isRecording = false
                onCapture(HotkeyConfig(keyCode: keyCode, modifiers: modifiers.rawValue))
            })

            if config != nil {
                Button(action: onClear) {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 10))
                        .foregroundColor(.secondary)
                }
                .buttonStyle(.plain)
                .focusable(false)
                .help("清除热键")
            }
        }
    }

    private var label: String {
        if isRecording { return "按下快捷键…" }
        guard let config else { return "录制热键" }
        return atlasHotkeyDisplay(keyCode: config.keyCode, modifiers: config.modifiers)
    }

    private var labelColor: Color {
        if isRecording { return .accentColor }
        return config == nil ? .secondary : .primary
    }
}
