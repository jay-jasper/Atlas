import Combine
import Foundation

enum SettingsDestination: Hashable, Identifiable {
    case general
    case appearance
    case launcher
    case permissions
    case storage
    case diagnostics
    case about
    case tool(String)

    static let global: [SettingsDestination] = [
        .general,
        .appearance,
        .launcher,
        .permissions,
        .storage,
        .diagnostics,
        .about,
    ]

    var id: String {
        switch self {
        case .general: "general"
        case .appearance: "appearance"
        case .launcher: "launcher"
        case .permissions: "permissions"
        case .storage: "storage"
        case .diagnostics: "diagnostics"
        case .about: "about"
        case let .tool(toolID): "tool.\(toolID)"
        }
    }

    var title: String {
        switch self {
        case .general: loc("通用", "General")
        case .appearance: loc("外观", "Appearance")
        case .launcher: loc("启动台", "Launcher")
        case .permissions: loc("权限", "Permissions")
        case .storage: loc("存储", "Storage")
        case .diagnostics: loc("诊断", "Diagnostics")
        case .about: loc("关于", "About")
        case let .tool(toolID):
            OfficialToolCatalog.tool(for: toolID)?.title ?? toolID
        }
    }

    var systemImage: String {
        switch self {
        case .general: "gearshape"
        case .appearance: "paintpalette"
        case .launcher: "command"
        case .permissions: "hand.raised"
        case .storage: "internaldrive"
        case .diagnostics: "stethoscope"
        case .about: "info.circle"
        case let .tool(toolID):
            OfficialToolCatalog.tool(for: toolID)?.icon ?? "wrench"
        }
    }
}

@MainActor
final class SettingsNavigation: ObservableObject {
    @Published var selection: SettingsDestination = .general

    func openTool(_ toolID: String) {
        selection = .tool(toolID)
    }
}
