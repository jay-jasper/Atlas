import Foundation

/// How the store lays out its results. Cards read well when browsing a
/// category; the list packs more per screen when scanning all 62.
enum ToolStoreLayout: String, CaseIterable, Identifiable {
    case grid
    case list

    var id: String { rawValue }

    var icon: String {
        switch self {
        case .grid: return "square.grid.2x2"
        case .list: return "list.bullet"
        }
    }

    var title: String {
        switch self {
        case .grid: return "网格"
        case .list: return "列表"
        }
    }
}

enum ToolStoreSort: String, CaseIterable, Identifiable {
    case uninstalledFirst
    case installedFirst
    case name

    var id: String { rawValue }

    var title: String {
        switch self {
        case .uninstalledFirst: return "未安装优先"
        case .installedFirst: return "已安装优先"
        case .name: return "名称"
        }
    }
}

/// Store list assembly, kept pure so it can be tested without the view.
enum ToolStoreFilter {
    static func apply(
        tools: [OfficialTool],
        query: String,
        category: ShellToolGroup?,
        sort: ToolStoreSort,
        isInstalled: (String) -> Bool
    ) -> [OfficialTool] {
        let trimmed = query.trimmingCharacters(in: .whitespaces)
        let matched = tools.filter { tool in
            guard category == nil || tool.category == category else { return false }
            guard !trimmed.isEmpty else { return true }
            return tool.title.localizedCaseInsensitiveContains(trimmed)
                || tool.summary.localizedCaseInsensitiveContains(trimmed)
                || tool.module.title.localizedCaseInsensitiveContains(trimmed)
                || tool.id.localizedCaseInsensitiveContains(trimmed)
        }
        switch sort {
        case .name:
            return matched.sorted { $0.title < $1.title }
        case .uninstalledFirst:
            return matched.sorted { lhs, rhs in
                let left = isInstalled(lhs.id), right = isInstalled(rhs.id)
                return left == right ? lhs.title < rhs.title : (!left && right)
            }
        case .installedFirst:
            return matched.sorted { lhs, rhs in
                let left = isInstalled(lhs.id), right = isInstalled(rhs.id)
                return left == right ? lhs.title < rhs.title : (left && !right)
            }
        }
    }
}
