import Foundation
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
    }

    enum Kind: String, Decodable, Sendable {
        case wait
        case replaceText
        case click
        case waitForStableContent
        case extract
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

            switch step.kind {
            case .replaceText:
                guard let value = step.value,
                      value.lengthOfBytes(using: .utf8) <= 256 * 1_024
                else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            case .waitForStableContent:
                guard let stableMs = step.stableMs, (1...10_000).contains(stableMs) else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            case .extract:
                guard step.format != nil else {
                    throw PluginWebViewAutomationError.invalidPayload
                }
            case .wait, .click:
                break
            }
        }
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

    private let registry: PluginWebViewRegistry

    init(registry: PluginWebViewRegistry) {
        self.registry = registry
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
            output = try await execute(
                step,
                key: key,
                generation: generation,
                expectedHost: plan.expectedHost,
                deadline: deadline,
                cancelled: { cancelled }
            ) ?? output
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
                matchPolicy: step.matchPolicy ?? .firstVisible
            )
            guard clicked else { throw PluginWebViewAutomationError.selectorMissing }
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

    private func pause() async throws {
        do {
            try await Task.sleep(nanoseconds: 50_000_000)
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
        matchPolicy: PluginWebViewAutomationRequest.MatchPolicy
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
            ],
            in: nil,
            contentWorld: .page
        )
        return result as? Bool ?? false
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
    const isVisible = element => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none"
        && style.visibility !== "hidden"
        && rect.width > 0
        && rect.height > 0;
    };
    const pick = () => {
      const matches = [];
      for (const selector of selectors) {
        try {
          for (const element of document.querySelectorAll(selector)) {
            if (isVisible(element)) matches.push(element);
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
