import AppKit
import Foundation

// MARK: - Source protocol

enum SourceSearchMode {
    /// 命令类:引擎拉全量后统一 模糊+拼音 匹配。
    case commandList
    /// 查询驱动:query 原样传给源(计算器/quicklink/文件搜索等)。
    case queryDriven
}

protocol LauncherItemSource {
    var sourceID: String { get }
    func items(for query: String) -> [LauncherItem]
    var searchMode: SourceSearchMode { get }
    /// 慢源(文件搜索/菜单项):走后台防抖,不阻塞输入。
    var isSlow: Bool { get }
}

/// Optional async path for sources that can provide real cooperative
/// cancellation (Spotlight, Accessibility, network-backed providers).
protocol AsyncLauncherItemSource {
    func itemsAsync(for query: String) async -> [LauncherItem]
}

protocol AsyncCommandProviding {
    func resultsAsync(for query: String) async -> [PaletteCommand]
}

extension LauncherItemSource {
    var searchMode: SourceSearchMode { .commandList }
    var isSlow: Bool { false }
}

/// Providers may adopt this to contribute extra ⌘K actions per command.
protocol LauncherActionEnriching {
    func extraActions(for command: PaletteCommand) -> [LauncherAction]
}

/// Wraps a closure (e.g. QuicklinkStore.makeItems) as a source.
struct ClosureItemSource: LauncherItemSource {
    let sourceID: String
    var searchMode: SourceSearchMode = .queryDriven
    let makeItems: (String) -> [LauncherItem]

    func items(for query: String) -> [LauncherItem] {
        makeItems(query)
    }
}

/// Root item "Search Emoji" that pushes a grid page over the emoji catalog.
struct EmojiGridSource: LauncherItemSource {
    let sourceID = "emoji-grid"
    private let copy: PasteboardWriting

    init(copy: @escaping PasteboardWriting = Pasteboard.system) {
        self.copy = copy
    }

    func items(for query: String) -> [LauncherItem] {
        let trimmed = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard trimmed.isEmpty || "emoji".hasPrefix(trimmed) || trimmed.hasPrefix("emoji") else { return [] }

        let gridItems = { gridEmojiItems() }
        return [
            LauncherItem(
                id: "Emoji|Search Emoji",
                title: "Search Emoji",
                subtitle: "Browse the emoji grid",
                icon: .sfSymbol("face.smiling"),
                keywords: ["emoji", "grid"],
                category: "Emoji",
                actions: [
                    LauncherAction(id: "open", title: "Open", systemImage: "square.grid.3x3", shortcutHint: "↵") {
                        .push(.grid(title: "Emoji", columns: 8, items: gridItems))
                    },
                ]
            ),
        ]
    }

    private func gridEmojiItems() -> [LauncherItem] {
        EmojiProvider.catalog.map { emoji in
            LauncherItem(
                id: "Emoji|\(emoji.name)",
                title: emoji.glyph,
                subtitle: emoji.name,
                icon: .sfSymbol("face.smiling"),
                keywords: [emoji.name] + emoji.keywords,
                category: "Emoji",
                actions: [
                    LauncherAction(id: "copy", title: "Copy", systemImage: "doc.on.doc", shortcutHint: "↵") { [copy] in
                        copy(emoji.glyph)
                        return .dismiss
                    },
                ]
            )
        }
    }
}

// MARK: - Adapter over legacy CommandProviding

struct CommandProviderAdapter: LauncherItemSource {
    let sourceID: String
    let searchMode: SourceSearchMode
    let isSlow: Bool
    private let provider: CommandProviding
    private let onLegacyPush: (PaletteDestination) -> LauncherPage
    /// The built-in tool backing this provider, when it has one. Providers
    /// without a feature (calculator, emoji, encoding) are launcher-native and
    /// always available.
    let featureName: String?
    /// Extra gate for sources the user can switch off in 启动台 settings.
    private let isAvailable: () -> Bool

    init(
        provider: CommandProviding,
        sourceID: String,
        searchMode: SourceSearchMode = .commandList,
        isSlow: Bool = false,
        featureName: String? = nil,
        isAvailable: @escaping () -> Bool = { true },
        onLegacyPush: @escaping (PaletteDestination) -> LauncherPage = { .legacy($0) }
    ) {
        self.provider = provider
        self.sourceID = sourceID
        self.searchMode = searchMode
        self.isSlow = isSlow
        self.featureName = featureName
        self.isAvailable = isAvailable
        self.onLegacyPush = onLegacyPush
    }

    func items(for query: String) -> [LauncherItem] {
        guard isAvailable() else { return [] }
        if let featureName, !InstalledToolSnapshot.shared.isInstalled(featureName) {
            return []
        }
        return provider.results(for: query).map { makeItem(from: $0) }
    }

    fileprivate func makeItem(from command: PaletteCommand) -> LauncherItem {
        let isAnswer = command.category == "Calculator" || command.category == "Conversion"
        var actions = [primaryAction(for: command)]

        if isAnswer {
            let answer = command.subtitle ?? command.title
            actions.append(copyAction(id: "copy-answer", title: "Copy Answer", text: answer))
        }

        var detail: LauncherDetail?
        if command.category == "Files" {
            let path = command.subtitle ?? ""
            detail = LauncherDetail.forFile(path: path)
            actions.append(
                LauncherAction(
                    id: "reveal",
                    title: "Reveal in Finder",
                    systemImage: "folder",
                    shortcutHint: "⌘F"
                ) {
                    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
                    return .dismiss
                }
            )
            actions.append(copyAction(id: "copy-path", title: "Copy Path", text: path, hint: "⌘P"))
        } else if command.category == "Clipboard" {
            detail = LauncherDetail(previewText: command.title)
        }

        if !isAnswer {
            actions.append(copyAction(id: "copy-title", title: "Copy Title", text: command.title, hint: "⌘C"))
        }

        if let enriching = provider as? LauncherActionEnriching {
            actions.append(contentsOf: enriching.extraActions(for: command))
        }

        return LauncherItem(
            id: CommandUsageStore.commandKey(for: command),
            title: command.title,
            subtitle: command.subtitle,
            icon: command.icon,
            keywords: command.keywords,
            category: command.category,
            actions: actions,
            detail: detail,
            isAnswer: isAnswer
        )
    }

    private func primaryAction(for command: PaletteCommand) -> LauncherAction {
        switch command.action {
        case .execute(let fn):
            return LauncherAction(id: "run", title: "Run", systemImage: "return", shortcutHint: "↵") {
                fn()
                return .dismiss
            }
        case .push(let destination):
            let page = onLegacyPush(destination)
            return LauncherAction(id: "open", title: "Open", systemImage: "arrow.right", shortcutHint: "↵") {
                .push(page)
            }
        }
    }

    private func copyAction(id: String, title: String, text: String, hint: String? = nil) -> LauncherAction {
        LauncherAction(id: id, title: title, systemImage: "doc.on.doc", shortcutHint: hint) {
            let pasteboard = NSPasteboard.general
            pasteboard.clearContents()
            pasteboard.setString(text, forType: .string)
            return .dismiss
        }
    }
}

extension CommandProviderAdapter: AsyncLauncherItemSource {
    func itemsAsync(for query: String) async -> [LauncherItem] {
        if let asynchronous = provider as? AsyncCommandProviding {
            return await asynchronous.resultsAsync(for: query).map { makeItem(from: $0) }
        }

        let provider = UnsafeSendable(value: provider)
        return await Task.detached(priority: .userInitiated) {
            provider.value.results(for: query)
        }.value.map { makeItem(from: $0) }
    }
}

/// Swift 5 compatibility wrapper used only at explicit background boundaries.
/// Search results are immutable value snapshots before they return to MainActor.
struct UnsafeSendable<Value>: @unchecked Sendable {
    let value: Value
}
