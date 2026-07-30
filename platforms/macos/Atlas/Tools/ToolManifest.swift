import Foundation

enum ToolReadiness: String, Codable, CaseIterable {
    case draft
    case functional
    case releaseCandidate
    case releaseReady
}

enum ToolCatalogAudience {
    case debug
    case release
}

enum ToolDataLocation: Equatable {
    case defaults(keys: [String])
    case defaultsPrefix(String)
    case directory(relativePath: String)
    case file(relativePath: String)
    case keychain(service: String)
}

struct ResourcePackDescriptor: Identifiable, Equatable, Sendable {
    let id: String
    let version: String
    let url: URL
    let fileName: String
    let sizeBytes: UInt64
    let sha256: String
}

struct OfficialTool: Identifiable {
    let module: AtlasModule
    let titleKey: String
    let titleZh: String
    let titleEn: String
    let summaryKey: String
    let summaryZh: String
    let summaryEn: String
    let category: ShellToolGroup
    let icon: String
    let permissions: [ToolPermission]
    let settingsSection: ToolSection?
    let resourceIDs: [String]
    let settingsLocations: [ToolDataLocation]
    let dataLocations: [ToolDataLocation]
    let readiness: ToolReadiness
    let runtimeBinding: String?
    let settingsBinding: String?
    let knownLimitationsKey: String?
    let knownLimitationsZh: String?
    let knownLimitationsEn: String?

    var id: String { module.rawValue }
    var title: String { localizedTitle(locale: .current) }
    var summary: String { localizedSummary(locale: .current) }
    var knownLimitations: String? {
        isChinese(.current) ? knownLimitationsZh : knownLimitationsEn
    }

    func localizedTitle(locale: Locale) -> String {
        isChinese(locale) ? titleZh : titleEn
    }

    func localizedSummary(locale: Locale) -> String {
        isChinese(locale) ? summaryZh : summaryEn
    }

    private func isChinese(_ locale: Locale) -> Bool {
        locale.language.languageCode?.identifier == "zh"
    }
}
