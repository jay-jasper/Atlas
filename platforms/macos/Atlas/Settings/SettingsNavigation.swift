import Combine
import Foundation

enum SettingsLocalizationKey: String, CaseIterable {
    case navigationAbout = "settings.navigation.about"
    case navigationAppearance = "settings.navigation.appearance"
    case navigationDiagnostics = "settings.navigation.diagnostics"
    case navigationGeneral = "settings.navigation.general"
    case navigationLauncher = "settings.navigation.launcher"
    case navigationPermissions = "settings.navigation.permissions"
    case navigationStorage = "settings.navigation.storage"
    case searchResults = "settings.search.results"
    case settingsSection = "settings.section.settings"
    case toolsSection = "settings.section.tools"
    case searchPrompt = "settings.search.prompt"
    case navigationAccessibility = "settings.navigation.accessibility"
    case unavailable = "settings.unavailable"
    case theme = "settings.appearance.theme"
    case menuBarIcon = "settings.appearance.menu-bar-icon"
    case icon = "settings.appearance.icon"
    case defaultChoice = "settings.common.default"
    case dockIcon = "settings.appearance.dock-icon"
    case noDiagnostics = "settings.diagnostics.empty"
    case startup = "settings.general.startup"
    case launchAtLogin = "settings.general.launch-at-login"
    case language = "settings.general.language"
    case appLanguage = "settings.general.app-language"
    case relaunchAfterLanguageChange = "settings.general.relaunch-after-language-change"
    case onDemandResources = "settings.storage.on-demand-resources"
    case installed = "settings.storage.installed"
    case notInstalled = "settings.storage.not-installed"
    case maximumDownloadSize = "settings.storage.maximum-download-size"
    case refreshInterval = "settings.monitoring.refresh-interval"
    case twoHundredFiftyMilliseconds = "settings.duration.250-milliseconds"
    case fiveHundredMilliseconds = "settings.duration.500-milliseconds"
    case oneSecond = "settings.duration.one-second"
    case twoSeconds = "settings.duration.two-seconds"
    case fiveSeconds = "settings.duration.five-seconds"
    case cpu = "settings.monitoring.cpu"
    case memory = "settings.monitoring.memory"
    case network = "settings.monitoring.network"
    case provider = "settings.transcription.provider"
    case whisperLocal = "settings.transcription.whisper-local"
    case appleSpeech = "settings.transcription.apple-speech"
    case model = "settings.transcription.model"
    case generateSRT = "settings.transcription.generate-srt"
    case save = "settings.common.save"
    case saved = "settings.common.saved"

    func localized(locale: Locale? = nil) -> String {
        let resolvedLocale = locale ?? Locale(
            identifier: AppLanguage.current == .en ? "en" : "zh-Hans"
        )
        return String(
            localized: String.LocalizationValue(rawValue),
            bundle: .main,
            locale: resolvedLocale
        )
    }
}

func settingsText(_ key: SettingsLocalizationKey) -> String {
    key.localized()
}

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
        case .general: settingsText(.navigationGeneral)
        case .appearance: settingsText(.navigationAppearance)
        case .launcher: settingsText(.navigationLauncher)
        case .permissions: settingsText(.navigationPermissions)
        case .storage: settingsText(.navigationStorage)
        case .diagnostics: settingsText(.navigationDiagnostics)
        case .about: settingsText(.navigationAbout)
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
