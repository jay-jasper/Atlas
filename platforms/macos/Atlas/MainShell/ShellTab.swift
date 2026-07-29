import Foundation

/// Top-level main-window tabs (⌘1-⌘5).
enum ShellTab: String, CaseIterable, Identifiable {
    case general
    case tools
    case launcher
    case ai
    case about

    var id: String { rawValue }

    var title: String {
        switch self {
        case .general: return loc("通用", "General")
        case .tools: return loc("工具", "Tools")
        case .launcher: return loc("启动台", "Launcher")
        case .ai: return "AI"
        case .about: return loc("关于", "About")
        }
    }

    var icon: String {
        switch self {
        case .general: return "gearshape"
        case .tools: return "wrench.and.screwdriver"
        case .launcher: return "command.square"
        case .ai: return "sparkles"
        case .about: return "info.circle"
        }
    }

    var shortcutDigit: Int {
        switch self {
        case .general: return 1
        case .tools: return 2
        case .launcher: return 3
        case .ai: return 4
        case .about: return 5
        }
    }
}
