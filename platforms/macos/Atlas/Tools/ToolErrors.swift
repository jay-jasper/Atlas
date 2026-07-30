import Foundation

enum ToolErrorKind: String, Codable {
    case configuration
    case permission
    case resource
    case compatibility
    case externalService
    case internalFailure
}

enum ToolRecoveryDestination: Equatable {
    case retry
    case toolSettings(String)
    case systemSettings(URL)
    case resource(String)
    case none
}

struct ToolUserError: LocalizedError, Equatable {
    let code: String
    let kind: ToolErrorKind
    let message: String
    let recoverySuggestion: String
    let isRetryable: Bool
    let destination: ToolRecoveryDestination

    var errorDescription: String? { message }
}

enum SensitiveValueRedactor {
    private static let sensitivePatterns = [
        #"(?i)(authorization\s*:\s*bearer\s+)[^\s,;]+"#,
        #"(?i)((?:api[-_]?key|token|secret|password)\s*[=:]\s*)[^\s,;]+"#,
    ]

    static func redact(
        _ input: String,
        secrets: [String] = [],
        userPaths: [String] = []
    ) -> String {
        var output = input
        for pattern in sensitivePatterns {
            guard let expression = try? NSRegularExpression(pattern: pattern) else { continue }
            let range = NSRange(output.startIndex..., in: output)
            output = expression.stringByReplacingMatches(
                in: output,
                range: range,
                withTemplate: "$1<redacted>"
            )
        }
        for sensitiveValue in secrets + userPaths where !sensitiveValue.isEmpty {
            output = output.replacingOccurrences(of: sensitiveValue, with: "<redacted>")
        }
        return output
    }
}
