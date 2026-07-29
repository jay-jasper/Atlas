import Foundation

/// One card on the 组件面板. Either a purpose-built widget (gauges, calendar…)
/// or a generic card for an installed tool that has no widget of its own.
enum MenuWidget: Hashable, Identifiable {
    case builtin(WidgetKind)
    case tool(String)

    var id: String {
        switch self {
        case .builtin(let kind): return "builtin:\(kind.rawValue)"
        case .tool(let featureName): return "tool:\(featureName)"
        }
    }

    /// The feature this card renders, so uninstalling a tool drops its cards.
    var featureName: String {
        switch self {
        case .builtin(let kind): return WidgetStore.featureName(for: kind)
        case .tool(let featureName): return featureName
        }
    }

    /// The purpose-built widget for a tool, when it has one.
    static func builtinWidget(forFeature featureName: String) -> WidgetKind? {
        WidgetKind.allCases.first { WidgetStore.featureName(for: $0) == featureName }
    }

    /// What the gallery offers for an installed tool.
    static func offered(forFeature featureName: String) -> MenuWidget {
        if let kind = builtinWidget(forFeature: featureName) {
            return .builtin(kind)
        }
        return .tool(featureName)
    }
}

extension MenuWidget: Codable {
    private enum CodingKeys: String, CodingKey {
        case kind
        case value
    }

    init(from decoder: Decoder) throws {
        // Legacy boards stored a bare `[WidgetKind]`.
        if let single = try? decoder.singleValueContainer(),
           let kind = try? single.decode(WidgetKind.self) {
            self = .builtin(kind)
            return
        }
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try container.decode(String.self, forKey: .kind)
        let value = try container.decode(String.self, forKey: .value)
        switch kind {
        case "builtin":
            guard let widget = WidgetKind(rawValue: value) else {
                throw DecodingError.dataCorruptedError(
                    forKey: .value,
                    in: container,
                    debugDescription: "unknown widget kind \(value)"
                )
            }
            self = .builtin(widget)
        default:
            self = .tool(value)
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .builtin(let kind):
            try container.encode("builtin", forKey: .kind)
            try container.encode(kind.rawValue, forKey: .value)
        case .tool(let featureName):
            try container.encode("tool", forKey: .kind)
            try container.encode(featureName, forKey: .value)
        }
    }
}
