import Foundation

struct SettingsSearchResult: Identifiable, Equatable {
    let id: String
    let title: String
    let destination: SettingsDestination
    let score: Int
}

struct SettingsSearchIndex {
    private struct Entry {
        let id: String
        let title: String
        let destination: SettingsDestination
        let terms: [String]
    }

    private let entries: [Entry]

    @MainActor
    static func make(
        catalog: [OfficialTool] = OfficialToolCatalog.all,
        settingsRegistry: ToolSettingsRegistry
    ) -> SettingsSearchIndex {
        let global: [Entry] = [
            Entry(
                id: "global.general",
                title: settingsText(.navigationGeneral),
                destination: .general,
                terms: ["general", "startup", "language", "通用", "启动", "语言"]
            ),
            Entry(
                id: "global.appearance",
                title: settingsText(.navigationAppearance),
                destination: .appearance,
                terms: ["appearance", "theme", "menu bar", "dock", "外观", "主题", "菜单栏"]
            ),
            Entry(
                id: "global.launcher",
                title: settingsText(.navigationLauncher),
                destination: .launcher,
                terms: ["launcher", "commands", "hotkeys", "启动台", "命令", "快捷键"]
            ),
            Entry(
                id: "global.permissions",
                title: settingsText(.navigationPermissions),
                destination: .permissions,
                terms: ["permissions", "privacy", "access", "权限", "隐私", "授权"]
            ),
            Entry(
                id: "global.storage",
                title: settingsText(.navigationStorage),
                destination: .storage,
                terms: ["storage", "models", "resources", "存储", "模型", "资源"]
            ),
            Entry(
                id: "global.diagnostics",
                title: settingsText(.navigationDiagnostics),
                destination: .diagnostics,
                terms: ["diagnostics", "errors", "health", "诊断", "错误", "健康"]
            ),
            Entry(
                id: "global.about",
                title: settingsText(.navigationAbout),
                destination: .about,
                terms: ["about", "version", "updates", "关于", "版本", "更新"]
            ),
        ]

        let toolIndex = Dictionary(uniqueKeysWithValues: catalog.map { ($0.id, $0) })
        let tools = settingsRegistry.allSearchEntries.compactMap { entry -> Entry? in
            guard let tool = toolIndex[entry.toolID] else { return nil }
            return Entry(
                id: entry.id,
                title: entry.title,
                destination: .tool(entry.toolID),
                terms: [
                    entry.title,
                    tool.titleZh,
                    tool.titleEn,
                    tool.summaryZh,
                    tool.summaryEn,
                ] + entry.keywords
            )
        }
        return SettingsSearchIndex(entries: global + tools)
    }

    private init(entries: [Entry]) {
        self.entries = entries
    }

    func search(_ query: String) -> [SettingsSearchResult] {
        let query = Self.normalize(query)
        guard !query.isEmpty else { return [] }
        return entries.compactMap { entry in
            let terms = entry.terms.map(Self.normalize)
            var score: Int
            if terms.contains(query) {
                score = 300
            } else if terms.contains(where: { $0.hasPrefix(query) }) {
                score = 200
            } else if terms.contains(where: { $0.contains(query) }) {
                score = 100
            } else if query.split(separator: " ").allSatisfy({ token in
                terms.contains(where: { $0.contains(token) })
            }) {
                score = 50
            } else {
                return nil
            }
            if case .tool = entry.destination {
                score += 20
            }
            return SettingsSearchResult(
                id: entry.id,
                title: entry.title,
                destination: entry.destination,
                score: score
            )
        }
        .sorted {
            if $0.score != $1.score { return $0.score > $1.score }
            return $0.id < $1.id
        }
    }

    private static func normalize(_ value: String) -> String {
        value.folding(
            options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive],
            locale: Locale(identifier: "en_US_POSIX")
        )
        .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
