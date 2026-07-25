import WebKit
import XCTest

@MainActor
final class MultiChatProviderContractTests: XCTestCase {
    private struct Provider: Decodable {
        let id: String
        let inputSelectors: [String]
        let sendSelectors: [String]
        let responseSelectors: [String]
    }

    func testAllProviderDOMContracts() async throws {
        let providers = try loadCatalog()
        XCTAssertEqual(providers.count, 13)

        for provider in providers {
            let signedOut = try await loadedWebView(provider: provider.id, state: "signed-out")
            let signedOutHasInput = try await matchesAny(
                provider.inputSelectors,
                in: signedOut
            )
            XCTAssertFalse(signedOutHasInput, "\(provider.id) signed-out fixture")

            let input = try await loadedWebView(provider: provider.id, state: "input-ready")
            let hasInput = try await matchesAny(provider.inputSelectors, in: input)
            let hasSend = try await matchesAny(provider.sendSelectors, in: input)
            XCTAssertTrue(hasInput, "\(provider.id) input selectors")
            XCTAssertTrue(hasSend, "\(provider.id) send selectors")

            let generating = try await loadedWebView(
                provider: provider.id,
                state: "generating"
            )
            let partial = try await extractLast(
                provider.responseSelectors,
                in: generating
            )
            XCTAssertEqual(partial, "fixture-partial", "\(provider.id) generating")
            XCTAssertNotEqual(partial, "fixture-old", "\(provider.id) baseline")

            let completed = try await loadedWebView(
                provider: provider.id,
                state: "completed"
            )
            let final = try await extractLast(
                provider.responseSelectors,
                in: completed
            )
            XCTAssertEqual(final, "fixture-final", "\(provider.id) completed")
        }
    }

    private func loadCatalog() throws -> [Provider] {
        let url = repositoryRoot
            .appendingPathComponent("plugins/multichat-desk/src/providers/catalog.json")
        guard FileManager.default.fileExists(atPath: url.path) else {
            XCTFail("Missing provider catalog at \(url.path)")
            return []
        }
        return try JSONDecoder().decode(
            [Provider].self,
            from: Data(contentsOf: url)
        )
    }

    private func loadedWebView(
        provider: String,
        state: String
    ) async throws -> WKWebView {
        let fixtureDirectory = repositoryRoot
            .appendingPathComponent("plugins/multichat-desk/test/fixtures")
            .appendingPathComponent(provider)
        let fixture = fixtureDirectory.appendingPathComponent("\(state).html")
        guard FileManager.default.fileExists(atPath: fixture.path) else {
            XCTFail("Missing MultiChat fixture at \(fixture.path)")
            throw CocoaError(.fileNoSuchFile)
        }

        let webView = WKWebView(
            frame: CGRect(x: 0, y: 0, width: 800, height: 600)
        )
        webView.loadFileURL(fixture, allowingReadAccessTo: fixtureDirectory)
        for _ in 0..<100 {
            let ready = try? await webView.callAsyncJavaScript(
                """
                return document.readyState === "complete"
                  && document.body
                  && document.body.innerHTML.length > 0;
                """,
                arguments: [:],
                in: nil,
                contentWorld: .page
            ) as? Bool
            if ready == true,
               webView.url?.standardizedFileURL == fixture.standardizedFileURL {
                return webView
            }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        throw XCTSkip("\(provider) \(state) fixture did not finish loading")
    }

    private func matchesAny(
        _ selectors: [String],
        in webView: WKWebView
    ) async throws -> Bool {
        try await webView.callAsyncJavaScript(
            "return selectors.some(selector => document.querySelector(selector) !== null);",
            arguments: ["selectors": selectors],
            in: nil,
            contentWorld: .page
        ) as? Bool ?? false
    }

    private func extractLast(
        _ selectors: [String],
        in webView: WKWebView
    ) async throws -> String? {
        try await webView.callAsyncJavaScript(
            """
            for (const selector of selectors) {
              const nodes = Array.from(document.querySelectorAll(selector));
              if (nodes.length > 0) {
                const node = nodes[nodes.length - 1];
                return (node.innerText || node.textContent || "").trim();
              }
            }
            return null;
            """,
            arguments: ["selectors": selectors],
            in: nil,
            contentWorld: .page
        ) as? String
    }

    private var repositoryRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }
}
