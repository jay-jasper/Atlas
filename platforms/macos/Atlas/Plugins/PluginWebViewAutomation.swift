import Foundation
import UniformTypeIdentifiers
import WebKit

enum PluginWebViewAutomationError: String, LocalizedError {
    case invalidPayload = "invalid-automation-payload"
    case webViewMissing = "webview-missing"
    case hostMismatch = "webview-host-mismatch"
    case navigationChanged = "webview-navigation-changed"
    case selectorMissing = "webview-selector-missing"
    case timedOut = "webview-timeout"
    case cancelled = "webview-cancelled"
    case oversizedOutput = "webview-output-too-large"
    case invalidImageDownload = "webview-image-download-invalid"

    var errorDescription: String? { rawValue }
}

struct PluginWebViewAutomationRequest: Decodable, Sendable {
    let nodeId: String
    let expectedHost: String
    let timeoutMs: Int
    let steps: [Step]

    struct Step: Decodable, Sendable {
        let kind: Kind
        let selectors: [String]
        let value: String?
        let matchPolicy: MatchPolicy?
        let format: ExtractionFormat?
        let stableMs: Int?
        let texts: [String]?
        let excludeTexts: [String]?
        let exactText: Bool?
        let optional: Bool?
        let delayMs: Int?
        let fileHandle: String?
        let suggestedName: String?
    }

    enum Kind: String, Decodable, Sendable {
        case wait
        case replaceText
        case click
        case hover
        case waitForStableContent
        case extract
        case uploadFile
        case downloadImage
    }

    enum MatchPolicy: String, Decodable, Sendable {
        case firstVisible
        case lastVisible
    }

    enum ExtractionFormat: String, Decodable, Sendable {
        case text
        case sanitizedHtml
    }

    static func decode(_ data: Data) throws -> Self {
        do {
            let request = try JSONDecoder().decode(Self.self, from: data)
            try request.validate()
            return request
        } catch let error as PluginWebViewAutomationError {
            throw error
        } catch {
            throw PluginWebViewAutomationError.invalidPayload
        }
    }

    private func validate() throws {
        guard !nodeId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              PluginWebViewAutomationPolicy.normalizedHost(expectedHost) != nil,
              (1...30_000).contains(timeoutMs),
              (1...32).contains(steps.count)
        else {
            throw PluginWebViewAutomationError.invalidPayload
        }

        for step in steps {
            guard (1...16).contains(step.selectors.count),
                  step.selectors.allSatisfy({
                      !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                          && $0.lengthOfBytes(using: .utf8) <= 2_048
                  })
            else {
                throw PluginWebViewAutomationError.invalidPayload
            }
            let texts = step.texts ?? []
            let excludeTexts = step.excludeTexts ?? []
            guard texts.count <= 16,
                  excludeTexts.count <= 16,
                  texts.allSatisfy({
                      !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                          && $0.lengthOfBytes(using: .utf8) <= 512
                  }),
                  excludeTexts.allSatisfy({
                      !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                          && $0.lengthOfBytes(using: .utf8) <= 512
                  }),
                  step.delayMs.map({ (0...2_000).contains($0) }) ?? true
            else {
                throw PluginWebViewAutomationError.invalidPayload
            }

            switch step.kind {
            case .replaceText:
                guard let value = step.value,
                      value.lengthOfBytes(using: .utf8) <= 256 * 1_024,
                      step.hasNoAdvancedFields
                else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            case .waitForStableContent:
                guard let stableMs = step.stableMs,
                      (1...10_000).contains(stableMs),
                      step.hasNoAdvancedFields
                else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            case .extract:
                guard step.format != nil, step.hasNoAdvancedFields else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            case .wait:
                guard step.hasNoAdvancedFields else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            case .click, .hover:
                guard step.value == nil,
                      step.format == nil,
                      step.stableMs == nil,
                      step.fileHandle == nil,
                      step.suggestedName == nil
                else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            case .uploadFile:
                guard let fileHandle = step.fileHandle,
                      UUID(uuidString: fileHandle) != nil,
                      texts.isEmpty,
                      excludeTexts.isEmpty,
                      step.exactText != true,
                      step.optional != true,
                      step.delayMs == nil,
                      step.value == nil,
                      step.format == nil,
                      step.stableMs == nil,
                      step.suggestedName == nil
                else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            case .downloadImage:
                guard let suggestedName = step.suggestedName,
                      Self.validImageFileName(suggestedName),
                      texts.isEmpty,
                      excludeTexts.isEmpty,
                      step.exactText != true,
                      step.optional != true,
                      step.value == nil,
                      step.format == nil,
                      step.stableMs == nil,
                      step.fileHandle == nil
                else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            }
        }
    }

    private static func validImageFileName(_ value: String) -> Bool {
        guard value == value.trimmingCharacters(in: .whitespacesAndNewlines),
              !value.isEmpty,
              !value.contains("/"),
              !value.contains("\\"),
              value.lengthOfBytes(using: .utf8) <= 255
        else {
            return false
        }
        return ["png", "jpg", "jpeg", "gif", "webp"].contains(
            (value as NSString).pathExtension.lowercased()
        )
    }
}

private extension PluginWebViewAutomationRequest.Step {
    var hasNoAdvancedFields: Bool {
        (texts ?? []).isEmpty
            && (excludeTexts ?? []).isEmpty
            && exactText != true
            && optional != true
            && delayMs == nil
            && fileHandle == nil
            && suggestedName == nil
    }
}

enum PluginWebViewAutomationPolicy {
    static func normalizedHost(_ rawHost: String) -> String? {
        let host = rawHost
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "."))
            .lowercased()
        guard !host.isEmpty,
              !rawHost.contains("://"),
              !host.contains(where: { "/?#@:".contains($0) }),
              let parsed = URL(string: "https://\(host)")?.host?.lowercased(),
              parsed == host
        else {
            return nil
        }
        return host
    }

    static func host(_ candidate: String, isWithin expected: String) -> Bool {
        guard let candidate = normalizedHost(candidate),
              let expected = normalizedHost(expected)
        else {
            return false
        }
        return candidate == expected || candidate.hasSuffix(".\(expected)")
    }
}

enum PluginWebViewHTMLSanitizer {
    private static let forbiddenElements = [
        "script", "style", "iframe", "object", "embed",
        "form", "input", "textarea", "button",
    ]

    static func sanitize(_ html: String) -> String {
        var output = html
        for element in forbiddenElements {
            output = replacing(
                pattern: "(?is)<\(element)\\b[^>]*>.*?</\(element)\\s*>",
                in: output,
                with: ""
            )
            output = replacing(
                pattern: "(?is)<\(element)\\b[^>]*/?>",
                in: output,
                with: ""
            )
        }
        output = replacing(
            pattern: #"(?is)\s+on[a-z0-9:_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)"#,
            in: output,
            with: ""
        )
        return removingUnsafeResourceAttributes(from: output)
    }

    private static func removingUnsafeResourceAttributes(from html: String) -> String {
        guard let expression = try? NSRegularExpression(
            pattern: #"(?is)\s+(?:href|src)\s*=\s*(["'])(.*?)\1"#
        ) else {
            return html
        }
        let source = html as NSString
        var output = html
        let matches = expression.matches(
            in: html,
            range: NSRange(location: 0, length: source.length)
        )
        for match in matches.reversed() {
            let value = source.substring(with: match.range(at: 2))
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased()
            guard !value.hasPrefix("https:"),
                  !value.hasPrefix("data:image:"),
                  !value.hasPrefix("blob:")
            else {
                continue
            }
            if let range = Range(match.range, in: output) {
                output.removeSubrange(range)
            }
        }
        return output
    }

    private static func replacing(pattern: String, in input: String, with replacement: String) -> String {
        guard let expression = try? NSRegularExpression(pattern: pattern) else {
            return input
        }
        return expression.stringByReplacingMatches(
            in: input,
            range: NSRange(input.startIndex..., in: input),
            withTemplate: replacement
        )
    }
}

@MainActor
final class PluginWebViewAutomationAdapter: PlatformCapabilityAdapter {
    let capabilities: Set<String> = ["ui.webview.automation"]
    private static let maximumFileBytes = 16 * 1_024 * 1_024

    private let registry: PluginWebViewRegistry
    private let bookmarkStore: any PluginBookmarkStoring
    private let saveImage: (String, UTType) -> URL?

    init(
        registry: PluginWebViewRegistry,
        bookmarkStore: any PluginBookmarkStoring = KeychainPluginBookmarkStore(),
        saveImage: ((String, UTType) -> URL?)? = nil
    ) {
        self.registry = registry
        self.bookmarkStore = bookmarkStore
        self.saveImage = saveImage ?? { suggestedName, contentType in
            let panel = NSSavePanel()
            panel.nameFieldStringValue = suggestedName
            panel.allowedContentTypes = [contentType]
            panel.canCreateDirectories = true
            return panel.runModal() == .OK ? panel.url : nil
        }
    }

    func perform(
        context: PluginCapabilityContext,
        request: PluginHostRequestPayload
    ) async throws -> Any {
        let plan = try PluginWebViewAutomationRequest.decode(Data(request.payload))
        let key = PluginWebViewKey(
            pluginID: context.pluginID,
            sessionID: context.sessionID,
            nodeID: plan.nodeId
        )
        guard let generation = registry.generation(for: key),
              registry.resolve(key, generation: generation) != nil
        else {
            throw PluginWebViewAutomationError.webViewMissing
        }

        var cancelled = false
        guard let cancellationID = registry.trackCancellation(for: key, {
            cancelled = true
        }) else {
            throw PluginWebViewAutomationError.webViewMissing
        }
        defer {
            registry.removeCancellation(cancellationID, for: key)
        }

        let deadline = Date().addingTimeInterval(TimeInterval(plan.timeoutMs) / 1_000)
        var completedSteps = 0
        var output: String?

        for step in plan.steps {
            let stepOutput = try await execute(
                step,
                key: key,
                generation: generation,
                expectedHost: plan.expectedHost,
                deadline: deadline,
                cancelled: { cancelled }
            )
            output = stepOutput ?? output
            if let delayMs = step.delayMs, delayMs > 0 {
                try await pause(milliseconds: delayMs)
                _ = try activeWebView(
                    key: key,
                    generation: generation,
                    expectedHost: plan.expectedHost,
                    deadline: deadline,
                    cancelled: { cancelled }
                )
            }
            completedSteps += 1
        }

        var response: [String: Any] = [
            "nodeId": plan.nodeId,
            "completedSteps": completedSteps,
        ]
        if let output {
            response["output"] = output
        }
        return response
    }

    private func execute(
        _ step: PluginWebViewAutomationRequest.Step,
        key: PluginWebViewKey,
        generation: UInt64,
        expectedHost: String,
        deadline: Date,
        cancelled: () -> Bool
    ) async throws -> String? {
        switch step.kind {
        case .wait:
            try await waitForMatch(
                step,
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            return nil
        case .replaceText:
            let webView = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            let changed = try await replaceText(
                in: webView,
                selectors: step.selectors,
                matchPolicy: step.matchPolicy ?? .firstVisible,
                value: step.value ?? ""
            )
            guard changed else { throw PluginWebViewAutomationError.selectorMissing }
            _ = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            return nil
        case .click:
            let webView = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            let clicked = try await click(
                in: webView,
                selectors: step.selectors,
                matchPolicy: step.matchPolicy ?? .firstVisible,
                texts: step.texts ?? [],
                excludeTexts: step.excludeTexts ?? [],
                exactText: step.exactText ?? false
            )
            guard clicked || step.optional == true else {
                throw PluginWebViewAutomationError.selectorMissing
            }
            guard clicked else { return nil }
            _ = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            return nil
        case .hover:
            let webView = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            let hovered = try await hover(
                in: webView,
                selectors: step.selectors,
                matchPolicy: step.matchPolicy ?? .firstVisible,
                texts: step.texts ?? [],
                excludeTexts: step.excludeTexts ?? [],
                exactText: step.exactText ?? false
            )
            guard hovered || step.optional == true else {
                throw PluginWebViewAutomationError.selectorMissing
            }
            guard hovered else { return nil }
            _ = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            return nil
        case .waitForStableContent:
            try await waitForStableContent(
                step,
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            return nil
        case .extract:
            let webView = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            guard var output = try await extract(
                from: webView,
                selectors: step.selectors,
                matchPolicy: step.matchPolicy ?? .firstVisible,
                format: step.format ?? .text
            ) else {
                throw PluginWebViewAutomationError.selectorMissing
            }
            if step.format == .sanitizedHtml {
                output = PluginWebViewHTMLSanitizer.sanitize(output)
            }
            guard output.lengthOfBytes(using: .utf8) <= 1_024 * 1_024 else {
                throw PluginWebViewAutomationError.oversizedOutput
            }
            _ = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            return output
        case .uploadFile:
            let webView = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            try await uploadFile(
                handle: step.fileHandle ?? "",
                pluginID: key.pluginID,
                to: webView,
                selectors: step.selectors,
                matchPolicy: step.matchPolicy ?? .firstVisible
            )
            _ = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            return nil
        case .downloadImage:
            let webView = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            let fileName = try await downloadImage(
                from: webView,
                selectors: step.selectors,
                matchPolicy: step.matchPolicy ?? .firstVisible,
                suggestedName: step.suggestedName ?? "generated-image.png"
            )
            _ = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            return fileName
        }
    }

    private func waitForMatch(
        _ step: PluginWebViewAutomationRequest.Step,
        key: PluginWebViewKey,
        generation: UInt64,
        expectedHost: String,
        deadline: Date,
        cancelled: () -> Bool
    ) async throws {
        while true {
            let webView = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            if try await hasMatch(
                in: webView,
                selectors: step.selectors,
                matchPolicy: step.matchPolicy ?? .firstVisible
            ) {
                return
            }
            try await pause()
        }
    }

    private func waitForStableContent(
        _ step: PluginWebViewAutomationRequest.Step,
        key: PluginWebViewKey,
        generation: UInt64,
        expectedHost: String,
        deadline: Date,
        cancelled: () -> Bool
    ) async throws {
        let stableInterval = TimeInterval(step.stableMs ?? 1) / 1_000
        var previous: String?
        var stableSince: Date?

        while true {
            let webView = try activeWebView(
                key: key,
                generation: generation,
                expectedHost: expectedHost,
                deadline: deadline,
                cancelled: cancelled
            )
            let content = try await extract(
                from: webView,
                selectors: step.selectors,
                matchPolicy: step.matchPolicy ?? .firstVisible,
                format: .text
            )
            if let content, !content.isEmpty {
                if content == previous {
                    if let stableSince, Date().timeIntervalSince(stableSince) >= stableInterval {
                        return
                    }
                } else {
                    previous = content
                    stableSince = Date()
                }
            } else {
                previous = nil
                stableSince = nil
            }
            try await pause()
        }
    }

    private func activeWebView(
        key: PluginWebViewKey,
        generation: UInt64,
        expectedHost: String,
        deadline: Date,
        cancelled: () -> Bool
    ) throws -> WKWebView {
        guard Date() < deadline else {
            throw PluginWebViewAutomationError.timedOut
        }
        guard !Task.isCancelled else {
            throw PluginWebViewAutomationError.cancelled
        }
        guard let currentGeneration = registry.generation(for: key) else {
            throw cancelled()
                ? PluginWebViewAutomationError.cancelled
                : PluginWebViewAutomationError.webViewMissing
        }
        guard currentGeneration == generation else {
            throw PluginWebViewAutomationError.navigationChanged
        }
        guard !cancelled() else {
            throw PluginWebViewAutomationError.cancelled
        }
        guard let webView = registry.resolve(key, generation: generation) else {
            throw PluginWebViewAutomationError.webViewMissing
        }
        guard let url = webView.url,
              url.scheme?.lowercased() == "https",
              let currentHost = url.host,
              PluginWebViewAutomationPolicy.host(currentHost, isWithin: expectedHost)
        else {
            throw PluginWebViewAutomationError.hostMismatch
        }
        return webView
    }

    private func pause(milliseconds: Int = 50) async throws {
        do {
            try await Task.sleep(nanoseconds: UInt64(milliseconds) * 1_000_000)
        } catch {
            throw PluginWebViewAutomationError.cancelled
        }
    }

    private func hasMatch(
        in webView: WKWebView,
        selectors: [String],
        matchPolicy: PluginWebViewAutomationRequest.MatchPolicy
    ) async throws -> Bool {
        let result = try await webView.callAsyncJavaScript(
            Self.elementLookupScript + "return pick() !== null;",
            arguments: [
                "selectors": selectors,
                "matchPolicy": matchPolicy.rawValue,
            ],
            in: nil,
            contentWorld: .page
        )
        return result as? Bool ?? false
    }

    private func replaceText(
        in webView: WKWebView,
        selectors: [String],
        matchPolicy: PluginWebViewAutomationRequest.MatchPolicy,
        value: String
    ) async throws -> Bool {
        let result = try await webView.callAsyncJavaScript(
            Self.elementLookupScript + """
            const element = pick();
            if (!element) return false;
            element.focus();
            element.dispatchEvent(new InputEvent("beforeinput", {
              bubbles: true,
              cancelable: true,
              data: value,
              inputType: "insertText"
            }));
            if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
              const prototype = element instanceof HTMLTextAreaElement
                ? HTMLTextAreaElement.prototype
                : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
              if (setter) {
                setter.call(element, value);
              } else {
                element.value = value;
              }
            } else {
              element.textContent = value;
            }
            element.dispatchEvent(new InputEvent("input", {
              bubbles: true,
              data: value,
              inputType: "insertText"
            }));
            element.dispatchEvent(new Event("change", { bubbles: true }));
            element.dispatchEvent(new CompositionEvent("compositionend", {
              bubbles: true,
              data: value
            }));
            return true;
            """,
            arguments: [
                "selectors": selectors,
                "matchPolicy": matchPolicy.rawValue,
                "value": value,
            ],
            in: nil,
            contentWorld: .page
        )
        return result as? Bool ?? false
    }

    private func click(
        in webView: WKWebView,
        selectors: [String],
        matchPolicy: PluginWebViewAutomationRequest.MatchPolicy,
        texts: [String],
        excludeTexts: [String],
        exactText: Bool
    ) async throws -> Bool {
        let result = try await webView.callAsyncJavaScript(
            Self.elementLookupScript + """
            const element = pick();
            if (!element) return false;
            element.click();
            return true;
            """,
            arguments: [
                "selectors": selectors,
                "matchPolicy": matchPolicy.rawValue,
                "texts": texts,
                "excludeTexts": excludeTexts,
                "exactText": exactText,
            ],
            in: nil,
            contentWorld: .page
        )
        return result as? Bool ?? false
    }

    private func hover(
        in webView: WKWebView,
        selectors: [String],
        matchPolicy: PluginWebViewAutomationRequest.MatchPolicy,
        texts: [String],
        excludeTexts: [String],
        exactText: Bool
    ) async throws -> Bool {
        let result = try await webView.callAsyncJavaScript(
            Self.elementLookupScript + """
            const element = pick();
            if (!element) return false;
            for (const type of ["pointerenter", "pointerover", "pointermove"]) {
              element.dispatchEvent(new PointerEvent(type, { bubbles: true }));
            }
            for (const type of ["mouseenter", "mouseover", "mousemove"]) {
              element.dispatchEvent(new MouseEvent(type, { bubbles: true }));
            }
            return true;
            """,
            arguments: [
                "selectors": selectors,
                "matchPolicy": matchPolicy.rawValue,
                "texts": texts,
                "excludeTexts": excludeTexts,
                "exactText": exactText,
            ],
            in: nil,
            contentWorld: .page
        )
        return result as? Bool ?? false
    }

    private func uploadFile(
        handle: String,
        pluginID: String,
        to webView: WKWebView,
        selectors: [String],
        matchPolicy: PluginWebViewAutomationRequest.MatchPolicy
    ) async throws {
        let url = try bookmarkStore.resolve(pluginID: pluginID, handle: handle)
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        let values = try url.resourceValues(
            forKeys: [.isRegularFileKey, .fileSizeKey, .contentTypeKey]
        )
        guard values.isRegularFile == true,
              let declaredSize = values.fileSize,
              declaredSize <= Self.maximumFileBytes,
              let type = values.contentType
                ?? (url.pathExtension.isEmpty
                    ? nil
                    : UTType(filenameExtension: url.pathExtension)),
              let contentType = type.preferredMIMEType,
              Self.isUploadTypeAllowed(type, contentType: contentType),
              Self.isSafeFileName(url.lastPathComponent)
        else {
            throw PluginPlatformAdapterError.invalidFile
        }
        let data = try Data(contentsOf: url, options: [.mappedIfSafe])
        guard data.count <= Self.maximumFileBytes else {
            throw PluginPlatformAdapterError.fileTooLarge
        }
        let result = try await webView.callAsyncJavaScript(
            """
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) {
              bytes[index] = binary.charCodeAt(index);
            }
            const file = new File([bytes], fileName, { type: contentType });
            const transfer = new DataTransfer();
            transfer.items.add(file);
            const isVisible = element => {
              const style = getComputedStyle(element);
              const rect = element.getBoundingClientRect();
              return style.display !== "none"
                && style.visibility !== "hidden"
                && rect.width > 0
                && rect.height > 0;
            };
            const inputs = [];
            const targets = [];
            for (const selector of selectors) {
              try {
                for (const element of document.querySelectorAll(selector)) {
                  if (element instanceof HTMLInputElement && element.type === "file") {
                    inputs.push(element);
                  } else if (isVisible(element)) {
                    targets.push(element);
                  }
                }
              } catch {
                return false;
              }
            }
            const choose = values =>
              matchPolicy === "lastVisible" ? values[values.length - 1] : values[0];
            const input = choose(inputs);
            if (input) {
              const setter = Object.getOwnPropertyDescriptor(
                HTMLInputElement.prototype,
                "files"
              )?.set;
              if (setter) setter.call(input, transfer.files);
              else input.files = transfer.files;
              input.dispatchEvent(new Event("input", { bubbles: true }));
              input.dispatchEvent(new Event("change", { bubbles: true }));
              return true;
            }
            const target = choose(targets);
            if (!target) return false;
            for (const kind of ["dragenter", "dragover", "drop"]) {
              const event = new DragEvent(kind, {
                bubbles: true,
                cancelable: true,
                dataTransfer: transfer
              });
              target.dispatchEvent(event);
            }
            return true;
            """,
            arguments: [
                "base64": data.base64EncodedString(),
                "fileName": url.lastPathComponent,
                "contentType": contentType,
                "selectors": selectors,
                "matchPolicy": matchPolicy.rawValue,
            ],
            in: nil,
            contentWorld: .page
        )
        guard result as? Bool == true else {
            throw PluginWebViewAutomationError.selectorMissing
        }
    }

    private func downloadImage(
        from webView: WKWebView,
        selectors: [String],
        matchPolicy: PluginWebViewAutomationRequest.MatchPolicy,
        suggestedName: String
    ) async throws -> String? {
        let result = try await webView.callAsyncJavaScript(
            Self.elementLookupScript + """
            const selected = pick();
            if (!selected) return null;
            const image = selected instanceof HTMLImageElement
              ? selected
              : selected.querySelector("img");
            if (!image) return null;
            const source = image.currentSrc || image.src;
            if (!source) return null;
            const response = await fetch(source);
            if (!response.ok) throw new Error("image-fetch-failed");
            const blob = await response.blob();
            if (blob.size > maximumBytes) throw new Error("image-too-large");
            const bytes = new Uint8Array(await blob.arrayBuffer());
            let binary = "";
            const chunkSize = 32768;
            for (let offset = 0; offset < bytes.length; offset += chunkSize) {
              binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
            }
            return JSON.stringify({
              contentType: blob.type,
              base64: btoa(binary)
            });
            """,
            arguments: [
                "selectors": selectors,
                "matchPolicy": matchPolicy.rawValue,
                "maximumBytes": Self.maximumFileBytes,
            ],
            in: nil,
            contentWorld: .page
        )
        guard let encoded = result as? String,
              encoded.lengthOfBytes(using: .utf8) <= 23 * 1_024 * 1_024,
              let payload = try? JSONDecoder().decode(
                  ImageDownloadPayload.self,
                  from: Data(encoded.utf8)
              ),
              let data = Data(base64Encoded: payload.base64),
              data.count <= Self.maximumFileBytes,
              let imageType = Self.validatedImageType(
                  contentType: payload.contentType,
                  data: data
              )
        else {
            throw PluginWebViewAutomationError.invalidImageDownload
        }
        let extensionName = Self.imageExtension(for: imageType)
        let baseName = (suggestedName as NSString).deletingPathExtension
        let safeName = "\(baseName).\(extensionName)"
        guard let destination = saveImage(safeName, imageType) else { return nil }
        let accessed = destination.startAccessingSecurityScopedResource()
        defer { if accessed { destination.stopAccessingSecurityScopedResource() } }
        try data.write(to: destination, options: [.atomic])
        return destination.lastPathComponent
    }

    private struct ImageDownloadPayload: Decodable {
        let contentType: String
        let base64: String
    }

    private static func isUploadTypeAllowed(_ type: UTType, contentType: String) -> Bool {
        type.conforms(to: .image)
            || type.conforms(to: .pdf)
            || [
                "text/plain",
                "text/markdown",
                "application/json",
                "text/yaml",
                "application/yaml",
                "application/toml",
                "application/xml",
                "text/xml",
                "text/csv",
                "application/sql",
                "text/javascript",
                "text/typescript",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ].contains(contentType)
    }

    private static func isSafeFileName(_ name: String) -> Bool {
        !name.isEmpty
            && name != "."
            && name != ".."
            && !name.contains("/")
            && !name.contains("\\")
            && name.lengthOfBytes(using: .utf8) <= 255
    }

    private static func validatedImageType(contentType: String, data: Data) -> UTType? {
        let bytes = [UInt8](data.prefix(12))
        switch contentType.lowercased() {
        case "image/png"
        where bytes.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]):
            return .png
        case "image/jpeg"
        where bytes.starts(with: [0xFF, 0xD8, 0xFF]):
            return .jpeg
        case "image/gif"
        where data.starts(with: Data("GIF87a".utf8)) || data.starts(with: Data("GIF89a".utf8)):
            return .gif
        case "image/webp"
        where bytes.starts(with: Array("RIFF".utf8))
            && bytes.count >= 12
            && Array(bytes[8..<12]) == Array("WEBP".utf8):
            return UTType(mimeType: "image/webp")
        default:
            return nil
        }
    }

    private static func imageExtension(for type: UTType) -> String {
        if type == .jpeg { return "jpg" }
        return type.preferredFilenameExtension ?? "png"
    }

    private func extract(
        from webView: WKWebView,
        selectors: [String],
        matchPolicy: PluginWebViewAutomationRequest.MatchPolicy,
        format: PluginWebViewAutomationRequest.ExtractionFormat
    ) async throws -> String? {
        let result = try await webView.callAsyncJavaScript(
            Self.elementLookupScript + """
            const element = pick();
            if (!element) return null;
            if (format === "text") {
              if ("value" in element && typeof element.value === "string") {
                return element.value;
              }
              return element.innerText || element.textContent || "";
            }
            const clone = element.cloneNode(true);
            clone.querySelectorAll(
              "script,style,iframe,object,embed,form,input,textarea,button"
            ).forEach(node => node.remove());
            [clone, ...clone.querySelectorAll("*")].forEach(node => {
              for (const attribute of [...node.attributes]) {
                const name = attribute.name.toLowerCase();
                if (name.startsWith("on")) {
                  node.removeAttribute(attribute.name);
                  continue;
                }
                if (name === "href" || name === "src") {
                  const value = attribute.value.trim().toLowerCase();
                  if (
                    !value.startsWith("https:")
                    && !value.startsWith("data:image:")
                    && !value.startsWith("blob:")
                  ) {
                    node.removeAttribute(attribute.name);
                  }
                }
              }
            });
            return clone.innerHTML;
            """,
            arguments: [
                "selectors": selectors,
                "matchPolicy": matchPolicy.rawValue,
                "format": format.rawValue,
            ],
            in: nil,
            contentWorld: .page
        )
        return result as? String
    }

    private static let elementLookupScript = """
    const includedTexts = typeof texts === "undefined" ? [] : texts;
    const excludedTexts = typeof excludeTexts === "undefined" ? [] : excludeTexts;
    const useExactText = typeof exactText === "undefined" ? false : exactText;
    const normalizeText = value => (value || "").trim().toLocaleLowerCase();
    const containsLiteral = (value, candidate) => {
      const normalized = normalizeText(candidate);
      if (/^[\\p{L}\\p{N}]+$/u.test(normalized)) {
        return value.split(/[^\\p{L}\\p{N}]+/u).includes(normalized);
      }
      return value.includes(normalized);
    };
    const isVisible = element => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none"
        && style.visibility !== "hidden"
        && rect.width > 0
        && rect.height > 0;
    };
    const textMatches = element => {
      const value = normalizeText(element.innerText || element.textContent || "");
      const included = includedTexts.length === 0 || includedTexts.some(candidate => {
        const normalized = normalizeText(candidate);
        return useExactText ? value === normalized : containsLiteral(value, normalized);
      });
      return included && !excludedTexts.some(candidate =>
        containsLiteral(value, candidate)
      );
    };
    const pick = () => {
      const matches = [];
      for (const selector of selectors) {
        try {
          for (const element of document.querySelectorAll(selector)) {
            if (isVisible(element) && textMatches(element)) matches.push(element);
          }
        } catch {
          return null;
        }
      }
      if (matches.length === 0) return null;
      return matchPolicy === "lastVisible" ? matches[matches.length - 1] : matches[0];
    };
    """
}
