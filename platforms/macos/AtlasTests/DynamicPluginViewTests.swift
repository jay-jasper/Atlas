import XCTest
import WebKit
@testable import Atlas

final class DynamicPluginViewTests: XCTestCase {
    func testDecodesDropdownAndSerializesChangeEvent() throws {
        let node = try decode(
            #"{"kind":"dropdown","id":"provider","value":"chatgpt","options":[{"value":"chatgpt","title":"ChatGPT"},{"value":"claude","title":"Claude","disabled":true}]}"#
        )

        XCTAssertEqual(node.kind, .dropdown)
        XCTAssertEqual(node.value, .string("chatgpt"))
        XCTAssertEqual(node.options.map(\.value), ["chatgpt", "claude"])
        XCTAssertTrue(node.options[1].disabled)
        XCTAssertEqual(
            DynamicPluginUIEvent.dropdown(id: "provider", value: "claude").json,
            #"{"id":"provider","kind":"dropdown-changed","value":"claude"}"#
        )
    }

    @MainActor
    func testWebViewRegistryRejectsStaleGenerationAndCancelsSession() {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "s1",
            nodeID: "chatgpt"
        )
        let first = WKWebView()
        let firstGeneration = registry.register(first, for: key)
        let second = WKWebView()
        let secondGeneration = registry.register(second, for: key)

        XCTAssertNotEqual(firstGeneration, secondGeneration)
        XCTAssertTrue(registry.resolve(key, generation: secondGeneration) === second)
        XCTAssertNil(registry.resolve(key, generation: firstGeneration))

        var cancelled = false
        registry.trackCancellation(for: key) { cancelled = true }
        registry.cancelSession(pluginID: key.pluginID, sessionID: key.sessionID)
        XCTAssertTrue(cancelled)
        XCTAssertNil(registry.resolve(key, generation: secondGeneration))
    }

    @MainActor
    func testWebViewRegistryIsolatesKeysAndDoesNotRetainWebViews() {
        let registry = PluginWebViewRegistry()
        let firstKey = PluginWebViewKey(pluginID: "plugin-a", sessionID: "s1", nodeID: "pane")
        let secondKey = PluginWebViewKey(pluginID: "plugin-a", sessionID: "s2", nodeID: "pane")
        let thirdKey = PluginWebViewKey(pluginID: "plugin-b", sessionID: "s1", nodeID: "pane")
        let fourthKey = PluginWebViewKey(pluginID: "plugin-a", sessionID: "s1", nodeID: "other")
        let second = WKWebView()
        let third = WKWebView()
        let fourth = WKWebView()
        registry.register(second, for: secondKey)
        registry.register(third, for: thirdKey)
        registry.register(fourth, for: fourthKey)

        weak var released: WKWebView?
        autoreleasepool {
            let first = WKWebView()
            released = first
            registry.register(first, for: firstKey)
            XCTAssertTrue(registry.resolve(firstKey) === first)
        }

        XCTAssertNil(released)
        XCTAssertNil(registry.resolve(firstKey))
        XCTAssertTrue(registry.resolve(secondKey) === second)
        XCTAssertTrue(registry.resolve(thirdKey) === third)
        XCTAssertTrue(registry.resolve(fourthKey) === fourth)
    }

    @MainActor
    func testPersistentWebViewProfilesUseStableIsolatedDataStores() throws {
        guard #available(macOS 14.0, *) else { throw XCTSkip("persistent stores require macOS 14") }
        let scope = "atlas-tests-\(UUID().uuidString)"
        let firstKey = "Atlas.PluginWebViewStore.\(scope).chatgpt"
        let secondKey = "Atlas.PluginWebViewStore.\(scope).claude"
        defer {
            UserDefaults.standard.removeObject(forKey: firstKey)
            UserDefaults.standard.removeObject(forKey: secondKey)
        }

        _ = PluginWebViewDataStores.store(scope: scope, profile: "chatgpt", persistent: true)
        let firstIdentifier = try XCTUnwrap(UserDefaults.standard.string(forKey: firstKey))
        _ = PluginWebViewDataStores.store(scope: scope, profile: "claude", persistent: true)
        let secondIdentifier = try XCTUnwrap(UserDefaults.standard.string(forKey: secondKey))
        _ = PluginWebViewDataStores.store(scope: scope, profile: "chatgpt", persistent: true)

        XCTAssertNotEqual(firstIdentifier, secondIdentifier)
        XCTAssertEqual(
            UserDefaults.standard.string(forKey: firstKey),
            firstIdentifier
        )
    }

    func testDecodesEveryNativeContainerAndControl() throws {
        let node = try decode("""
        {
          "kind":"navigation","id":"root","title":"Demo","children":[
            {"kind":"list","id":"list","children":[
              {"kind":"list-item","id":"item","title":"Item","subtitle":"Detail","action":"open"}
            ]},
            {"kind":"form","id":"form","children":[
              {"kind":"text-field","id":"name","placeholder":"Name"},
              {"kind":"toggle","id":"enabled","label":"Enabled","value":true},
              {"kind":"slider","id":"amount","value":2,"min":0,"max":10}
            ]},
            {"kind":"action-panel","id":"actions","children":[
              {"kind":"action","id":"run","title":"Run","action":"run"}
            ]}
          ]
        }
        """)

        XCTAssertEqual(node.kind, .navigation)
        XCTAssertEqual(node.children.map(\.id), ["list", "form", "actions"])
        XCTAssertEqual(node.children[1].children[1].value, .bool(true))
    }

    func testDecodesStyledStackAndControlledMultilineTextField() throws {
        let node = try decode("""
        {
          "kind":"stack",
          "id":"card",
          "axis":"horizontal",
          "alignment":"center",
          "spacing":12,
          "style":{
            "padding":14,
            "fill_width":true,
            "background":"surface",
            "corner_radius":18
          },
          "children":[
            {
              "kind":"text-field",
              "id":"prompt",
              "placeholder":"Ask…",
              "value":"draft",
              "multiline":true
            }
          ]
        }
        """)

        XCTAssertEqual(node.kind, .stack)
        XCTAssertEqual(node.axis, "horizontal")
        XCTAssertEqual(node.alignment, "center")
        XCTAssertEqual(node.spacing, 12)
        XCTAssertEqual(node.style?.padding, 14)
        XCTAssertEqual(node.style?.background, "surface")
        XCTAssertTrue(node.style?.fillWidth == true)
        XCTAssertEqual(node.children[0].value, .string("draft"))
        XCTAssertTrue(node.children[0].multiline)
    }

    func testPatchRejectsUnknownNodeWithoutMutatingTree() throws {
        var node = try decode(#"{"kind":"text","id":"root","value":"old"}"#)
        let original = node
        let patch = try JSONDecoder().decode(
            DynamicPluginPatch.self,
            from: Data(#"{"kind":"set-text","id":"missing","value":"new"}"#.utf8)
        )

        XCTAssertThrowsError(try node.apply(patch))
        XCTAssertEqual(node, original)
    }

    func testDecodesScopedPersistentWebView() throws {
        let node = try decode("""
        {
          "kind":"web-view",
          "id":"assistant",
          "url":"https://chatgpt.com/",
          "allowed_hosts":["chatgpt.com","openai.com"],
          "profile":"chatgpt",
          "persistent":true,
          "show_controls":false,
          "reload_token":3
        }
        """)

        XCTAssertEqual(node.kind, .webView)
        XCTAssertEqual(node.allowedHosts, ["chatgpt.com", "openai.com"])
        XCTAssertEqual(node.profile, "chatgpt")
        XCTAssertTrue(node.persistent)
        XCTAssertFalse(node.showControls)
        XCTAssertEqual(node.reloadToken, 3)
    }

    func testPatchPreservesStableNodeIdentity() throws {
        var node = try decode("""
        {"kind":"vstack","id":"root","children":[
          {"kind":"text","id":"status","value":"old"},
          {"kind":"text-field","id":"query","placeholder":"Query"}
        ]}
        """)
        let patch = try JSONDecoder().decode(
            DynamicPluginPatch.self,
            from: Data(#"{"kind":"set-text","id":"status","value":"new"}"#.utf8)
        )

        try node.apply(patch)

        XCTAssertEqual(node.children.map(\.id), ["status", "query"])
        XCTAssertEqual(node.children[0].value, .string("new"))
    }

    func testWebNavigationPolicyRestrictsTopLevelNavigationToAllowedHosts() throws {
        let allowedHosts: Set<String> = ["chatgpt.com", "openai.com"]

        XCTAssertTrue(PluginWebNavigationPolicy.permits(
            try XCTUnwrap(URL(string: "https://chatgpt.com/")),
            allowedHosts: allowedHosts,
            isMainFrame: true
        ))
        XCTAssertTrue(PluginWebNavigationPolicy.permits(
            try XCTUnwrap(URL(string: "https://auth.openai.com/")),
            allowedHosts: allowedHosts,
            isMainFrame: true
        ))
        XCTAssertFalse(PluginWebNavigationPolicy.permits(
            try XCTUnwrap(URL(string: "https://example.com/")),
            allowedHosts: allowedHosts,
            isMainFrame: true
        ))
        XCTAssertFalse(PluginWebNavigationPolicy.permits(
            try XCTUnwrap(URL(string: "data:text/html,blocked")),
            allowedHosts: allowedHosts,
            isMainFrame: true
        ))
    }

    func testWebViewUpdatePolicyPreservesInPageNavigationUntilExplicitReload() throws {
        let start = try XCTUnwrap(URL(string: "https://chatgpt.com/"))
        let nextStart = try XCTUnwrap(URL(string: "https://gemini.google.com/"))

        XCTAssertEqual(
            PluginWebViewUpdatePolicy.resolve(
                initialURL: start,
                previousInitialURL: start,
                reloadToken: 0,
                previousReloadToken: 0
            ),
            .none
        )
        XCTAssertEqual(
            PluginWebViewUpdatePolicy.resolve(
                initialURL: start,
                previousInitialURL: start,
                reloadToken: 1,
                previousReloadToken: 0
            ),
            .reload
        )
        XCTAssertEqual(
            PluginWebViewUpdatePolicy.resolve(
                initialURL: nextStart,
                previousInitialURL: start,
                reloadToken: 1,
                previousReloadToken: 0
            ),
            .navigate(nextStart)
        )
    }

    func testWebNavigationPolicyAllowsSafeProviderSubframes() throws {
        let allowedHosts: Set<String> = ["chatgpt.com"]

        for rawURL in [
            "https://challenges.cloudflare.com/widget",
            "about:srcdoc",
            "blob:https://chatgpt.com/8f7a5c6f",
            "data:text/html,embedded"
        ] {
            XCTAssertTrue(PluginWebNavigationPolicy.permits(
                try XCTUnwrap(URL(string: rawURL)),
                allowedHosts: allowedHosts,
                isMainFrame: false
            ), rawURL)
        }
        XCTAssertFalse(PluginWebNavigationPolicy.permits(
            try XCTUnwrap(URL(string: "file:///tmp/private")),
            allowedHosts: allowedHosts,
            isMainFrame: false
        ))
    }

    func testAutomationHostPolicyAndSanitization() {
        XCTAssertTrue(
            PluginWebViewAutomationPolicy.host("auth.chatgpt.com", isWithin: "chatgpt.com")
        )
        XCTAssertFalse(
            PluginWebViewAutomationPolicy.host("evilchatgpt.com", isWithin: "chatgpt.com")
        )
        let html = #"<p onclick="steal()">ok</p><script>steal()</script><iframe src="https://evil.example"></iframe>"#
        let sanitized = PluginWebViewHTMLSanitizer.sanitize(html)
        XCTAssertEqual(sanitized, "<p>ok</p>")
    }

    func testAutomationRequestRejectsRawScheme() throws {
        let payload = Data(#"""
        {
          "nodeId":"pane",
          "expectedHost":"https://chatgpt.com",
          "timeoutMs":5000,
          "steps":[{"kind":"wait","selectors":["textarea"],"matchPolicy":"firstVisible"}]
        }
        """#.utf8)

        XCTAssertThrowsError(try PluginWebViewAutomationRequest.decode(payload))
    }

    @MainActor
    func testAutomationExecutesFixedPlanAndReturnsSanitizedExtraction() async throws {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "instance-1",
            nodeID: "chatgpt"
        )
        let webView = try await loadedWebView(html: """
        <!doctype html>
        <html>
          <body>
            <div id="editor" contenteditable="true" style="width:300px;height:40px">seed</div>
            <button id="send" style="width:100px;height:30px">Send</button>
            <div id="answer" style="width:300px;min-height:40px"></div>
            <script>
              document.getElementById("send").addEventListener("click", () => {
                const answer = document.getElementById("answer");
                const text = document.getElementById("editor").textContent;
                answer.innerHTML = '<p onclick="steal()">' + text + '</p>';
                answer.appendChild(document.createElement("script"));
                const iframe = document.createElement("iframe");
                iframe.src = "https://evil.example";
                answer.appendChild(iframe);
              });
            </script>
          </body>
        </html>
        """)
        registry.register(webView, for: key)
        let adapter = PluginWebViewAutomationAdapter(registry: registry)
        let payload = #"""
        {
          "resource":"chatgpt.com",
          "nodeId":"chatgpt",
          "expectedHost":"chatgpt.com",
          "timeoutMs":5000,
          "steps":[
            {"kind":"wait","selectors":["#editor"],"matchPolicy":"firstVisible"},
            {"kind":"replaceText","selectors":["#editor"],"value":"hello","matchPolicy":"firstVisible"},
            {"kind":"click","selectors":["#send"],"matchPolicy":"firstVisible"},
            {"kind":"waitForStableContent","selectors":["#answer"],"stableMs":100,"matchPolicy":"firstVisible"},
            {"kind":"extract","selectors":["#answer"],"format":"sanitizedHtml","matchPolicy":"firstVisible"}
          ]
        }
        """#
        let result = try await adapter.perform(
            context: PluginCapabilityContext(
                pluginID: key.pluginID,
                sessionID: key.sessionID
            ),
            request: PluginHostRequestPayload(
                capability: "ui.webview.automation",
                operation: "automation",
                resource: "chatgpt.com",
                payload: Array(payload.utf8)
            )
        )
        let response = try XCTUnwrap(result as? [String: Any])

        XCTAssertEqual(response["nodeId"] as? String, "chatgpt")
        XCTAssertEqual(response["completedSteps"] as? Int, 5)
        XCTAssertEqual(response["output"] as? String, "<p>hello</p>")
    }

    @MainActor
    func testAutomationWritesControlledInputsAndExtractsValues() async throws {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "instance-controlled-input",
            nodeID: "chatgpt"
        )
        let webView = try await loadedWebView(html: """
        <!doctype html>
        <html>
          <body>
            <textarea id="react-input" style="width:300px;height:40px"></textarea>
            <script>
              window.atlasEvents = [];
              window.controlledSetterCalls = 0;
              const descriptor = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                "value"
              );
              const textarea = document.getElementById("react-input");
              Object.defineProperty(textarea, "value", {
                configurable: true,
                enumerable: true,
                get() {
                  return descriptor.get.call(this);
                },
                set(value) {
                  window.controlledSetterCalls += 1;
                }
              });
              for (const type of ["beforeinput", "input", "change", "compositionend"]) {
                textarea.addEventListener(
                  type,
                  () => window.atlasEvents.push("react-input:" + type)
                );
              }
            </script>
          </body>
        </html>
        """)
        registry.register(webView, for: key)
        let adapter = PluginWebViewAutomationAdapter(registry: registry)
        let payload = #"""
        {
          "nodeId":"chatgpt",
          "expectedHost":"chatgpt.com",
          "timeoutMs":5000,
          "steps":[
            {"kind":"replaceText","selectors":["#react-input"],"value":"textarea-value","matchPolicy":"firstVisible"},
            {"kind":"extract","selectors":["#react-input"],"format":"text","matchPolicy":"firstVisible"}
          ]
        }
        """#
        let result = try await adapter.perform(
            context: PluginCapabilityContext(
                pluginID: key.pluginID,
                sessionID: key.sessionID
            ),
            request: PluginHostRequestPayload(
                capability: "ui.webview.automation",
                operation: "automation",
                resource: "chatgpt.com",
                payload: Array(payload.utf8)
            )
        )
        let response = try XCTUnwrap(result as? [String: Any])
        let textareaValue = try XCTUnwrap(response["output"] as? String)
        XCTAssertEqual(textareaValue, "textarea-value")
        let evidence = try await webView.evaluateJavaScript(
            "JSON.stringify({events: window.atlasEvents, setterCalls: window.controlledSetterCalls})"
        ) as? String
        let evidenceData = try XCTUnwrap(evidence?.data(using: .utf8))
        let decoded = try XCTUnwrap(
            JSONSerialization.jsonObject(with: evidenceData) as? [String: Any]
        )
        let events = try XCTUnwrap(decoded["events"] as? [String])

        XCTAssertEqual(decoded["setterCalls"] as? Int, 0)
        XCTAssertTrue(events.contains("react-input:beforeinput"))
        XCTAssertTrue(events.contains("react-input:input"))
        XCTAssertTrue(events.contains("react-input:change"))
    }

    @MainActor
    func testAutomationFiltersOptionalClicksAndHoverEvents() async throws {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "instance-feature-steps",
            nodeID: "chatgpt"
        )
        let webView = try await loadedWebView(html: """
        <!doctype html>
        <html>
          <body>
            <button id="search" style="width:120px;height:30px">Deep Search</button>
            <button id="research" style="width:120px;height:30px">Deep Research</button>
            <div id="generated" style="width:120px;height:80px">Generated Image</div>
            <div id="state" style="width:120px;height:30px">idle</div>
            <script>
              window.featureEvidence = { clicked: "", hovered: false };
              for (const id of ["search", "research"]) {
                document.getElementById(id).addEventListener("click", () => {
                  window.featureEvidence.clicked = id;
                });
              }
              document.getElementById("generated").addEventListener("mouseenter", () => {
                window.featureEvidence.hovered = true;
              });
              const refresh = () => {
                document.getElementById("state").textContent =
                  JSON.stringify(window.featureEvidence);
              };
              document.addEventListener("click", refresh);
              document.getElementById("generated").addEventListener("mouseenter", refresh);
            </script>
          </body>
        </html>
        """)
        registry.register(webView, for: key)
        let adapter = PluginWebViewAutomationAdapter(registry: registry)
        let payload = #"""
        {
          "nodeId":"chatgpt",
          "expectedHost":"chatgpt.com",
          "timeoutMs":5000,
          "steps":[
            {
              "kind":"click",
              "selectors":["button"],
              "texts":["Deep Research","深度研究"],
              "excludeTexts":["Search"],
              "matchPolicy":"firstVisible",
              "delayMs":20
            },
            {
              "kind":"click",
              "selectors":["#not-present"],
              "texts":[],
              "optional":true,
              "matchPolicy":"firstVisible"
            },
            {
              "kind":"hover",
              "selectors":["#generated"],
              "matchPolicy":"firstVisible"
            },
            {
              "kind":"extract",
              "selectors":["#state"],
              "format":"text",
              "matchPolicy":"firstVisible"
            }
          ]
        }
        """#
        let result = try await adapter.perform(
            context: PluginCapabilityContext(
                pluginID: key.pluginID,
                sessionID: key.sessionID
            ),
            request: PluginHostRequestPayload(
                capability: "ui.webview.automation",
                operation: "automation",
                resource: "chatgpt.com",
                payload: Array(payload.utf8)
            )
        )
        let response = try XCTUnwrap(result as? [String: Any])
        let output = try XCTUnwrap(response["output"] as? String)
        let evidence = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(output.utf8)) as? [String: Any]
        )

        XCTAssertEqual(response["completedSteps"] as? Int, 4)
        XCTAssertEqual(evidence["clicked"] as? String, "research")
        XCTAssertEqual(evidence["hovered"] as? Bool, true)
    }

    @MainActor
    func testAutomationRejectsUnboundedFeatureStepFields() async throws {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "instance-invalid-feature-step",
            nodeID: "chatgpt"
        )
        let webView = try await loadedWebView(
            html: #"<button style="width:20px;height:20px">Research</button>"#
        )
        registry.register(webView, for: key)
        let adapter = PluginWebViewAutomationAdapter(registry: registry)
        let payload = #"""
        {
          "nodeId":"chatgpt",
          "expectedHost":"chatgpt.com",
          "timeoutMs":5000,
          "steps":[{
            "kind":"click",
            "selectors":["button"],
            "texts":["Research"],
            "delayMs":2001
          }]
        }
        """#

        do {
            _ = try await adapter.perform(
                context: PluginCapabilityContext(
                    pluginID: key.pluginID,
                    sessionID: key.sessionID
                ),
                request: PluginHostRequestPayload(
                    capability: "ui.webview.automation",
                    operation: "automation",
                    resource: "chatgpt.com",
                    payload: Array(payload.utf8)
                )
            )
            XCTFail("expected invalid payload")
        } catch {
            XCTAssertEqual(error as? PluginWebViewAutomationError, .invalidPayload)
        }
    }

    @MainActor
    func testAutomationUploadsPluginScopedFileToInputAndDropTarget() async throws {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "instance-upload",
            nodeID: "chatgpt"
        )
        let webView = try await loadedWebView(html: """
        <!doctype html>
        <html>
          <body>
            <input id="file-input" type="file" style="width:120px;height:30px">
            <div id="drop-target" style="width:120px;height:80px">Drop</div>
            <div id="state" style="width:300px;height:30px">idle</div>
            <script>
              const state = document.getElementById("state");
              document.getElementById("file-input").addEventListener("change", event => {
                const file = event.target.files[0];
                state.textContent = `input:${file.name}:${file.type}:${file.size}`;
              });
              document.getElementById("drop-target").addEventListener("drop", event => {
                event.preventDefault();
                const file = event.dataTransfer.files[0];
                state.textContent = `drop:${file.name}:${file.type}:${file.size}`;
              });
            </script>
          </body>
        </html>
        """)
        registry.register(webView, for: key)
        let file = FileManager.default.temporaryDirectory
            .appendingPathComponent("notes-\(UUID().uuidString).txt")
        try Data("hello".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let bookmarks = AutomationBookmarkStore()
        let handle = try bookmarks.issue(pluginID: key.pluginID, url: file)
        let adapter = PluginWebViewAutomationAdapter(
            registry: registry,
            bookmarkStore: bookmarks
        )

        let inputOutput = try await automationOutput(
            adapter: adapter,
            key: key,
            stepsJSON: """
            [
              {
                "kind":"uploadFile",
                "selectors":["#file-input"],
                "fileHandle":"\(handle)"
              },
              {
                "kind":"extract",
                "selectors":["#state"],
                "format":"text"
              }
            ]
            """
        )
        XCTAssertEqual(inputOutput, "input:\(file.lastPathComponent):text/plain:5")

        let dropOutput = try await automationOutput(
            adapter: adapter,
            key: key,
            stepsJSON: """
            [
              {
                "kind":"uploadFile",
                "selectors":["#drop-target"],
                "fileHandle":"\(handle)"
              },
              {
                "kind":"extract",
                "selectors":["#state"],
                "format":"text"
              }
            ]
            """
        )
        XCTAssertEqual(dropOutput, "drop:\(file.lastPathComponent):text/plain:5")

        let otherKey = PluginWebViewKey(
            pluginID: "com.atlas.other",
            sessionID: key.sessionID,
            nodeID: key.nodeID
        )
        registry.register(webView, for: otherKey)
        do {
            _ = try await adapter.perform(
                context: PluginCapabilityContext(
                    pluginID: otherKey.pluginID,
                    sessionID: otherKey.sessionID
                ),
                request: automationRequest(
                    key: otherKey,
                    stepsJSON: """
                    [{
                      "kind":"uploadFile",
                      "selectors":["#file-input"],
                      "fileHandle":"\(handle)"
                    }]
                    """
                )
            )
            XCTFail("expected plugin-scoped bookmark rejection")
        } catch {
            XCTAssertNotNil(error as? PluginPlatformAdapterError)
        }
    }

    @MainActor
    func testAutomationDownloadsValidatedRasterImageWithoutReturningBytes() async throws {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "instance-download",
            nodeID: "chatgpt"
        )
        let pngBase64 =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        let webView = try await loadedWebView(html: """
        <!doctype html>
        <html>
          <body>
            <img id="generated" style="width:80px;height:80px"
              src="data:image/png;base64,\(pngBase64)">
          </body>
        </html>
        """)
        registry.register(webView, for: key)
        let destination = FileManager.default.temporaryDirectory
            .appendingPathComponent("saved-\(UUID().uuidString).png")
        defer { try? FileManager.default.removeItem(at: destination) }
        let adapter = PluginWebViewAutomationAdapter(
            registry: registry,
            bookmarkStore: AutomationBookmarkStore(),
            saveImage: { _, _ in destination }
        )

        let output = try await automationOutput(
            adapter: adapter,
            key: key,
            stepsJSON: """
            [{
              "kind":"downloadImage",
              "selectors":["#generated"],
              "suggestedName":"generated-image.png",
              "matchPolicy":"lastVisible"
            }]
            """
        )
        XCTAssertEqual(output, destination.lastPathComponent)
        XCTAssertEqual(
            try Data(contentsOf: destination),
            try XCTUnwrap(Data(base64Encoded: pngBase64))
        )
    }

    @MainActor
    func testAutomationRejectsSvgDownloadAndTreatsSaveCancellationAsNoOutput() async throws {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "instance-invalid-download",
            nodeID: "chatgpt"
        )
        let svg = Data("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>".utf8)
            .base64EncodedString()
        let webView = try await loadedWebView(html: """
        <img id="generated" style="width:80px;height:80px"
          src="data:image/svg+xml;base64,\(svg)">
        """)
        registry.register(webView, for: key)
        let adapter = PluginWebViewAutomationAdapter(
            registry: registry,
            bookmarkStore: AutomationBookmarkStore(),
            saveImage: { _, _ in nil }
        )

        do {
            _ = try await automationOutput(
                adapter: adapter,
                key: key,
                stepsJSON: """
                [{
                  "kind":"downloadImage",
                  "selectors":["#generated"],
                  "suggestedName":"generated.png"
                }]
                """
            )
            XCTFail("expected SVG rejection before save")
        } catch {
            XCTAssertEqual(
                error as? PluginWebViewAutomationError,
                .invalidImageDownload
            )
        }

        let pngBase64 =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        _ = try await webView.callAsyncJavaScript(
            "document.getElementById('generated').src = source; return true;",
            arguments: ["source": "data:image/png;base64,\(pngBase64)"],
            in: nil,
            contentWorld: .page
        )
        let output = try await automationOutput(
            adapter: adapter,
            key: key,
            stepsJSON: """
            [{
              "kind":"downloadImage",
              "selectors":["#generated"],
              "suggestedName":"generated.png"
            }]
            """
        )
        XCTAssertNil(output)
    }

    @MainActor
    func testAutomationCancelsWhenRegistryGenerationChanges() async throws {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "instance-2",
            nodeID: "chatgpt"
        )
        let webView = try await loadedWebView(
            html: #"<div id="ready" style="width:10px;height:10px">ready</div>"#
        )
        registry.register(webView, for: key)
        let adapter = PluginWebViewAutomationAdapter(registry: registry)
        let payload = #"""
        {
          "nodeId":"chatgpt",
          "expectedHost":"chatgpt.com",
          "timeoutMs":5000,
          "steps":[{"kind":"wait","selectors":["#never"],"matchPolicy":"firstVisible"}]
        }
        """#
        let task = Task {
            try await adapter.perform(
                context: PluginCapabilityContext(
                    pluginID: key.pluginID,
                    sessionID: key.sessionID
                ),
                request: PluginHostRequestPayload(
                    capability: "ui.webview.automation",
                    operation: "automation",
                    resource: "chatgpt.com",
                    payload: Array(payload.utf8)
                )
            )
        }
        try await Task.sleep(nanoseconds: 100_000_000)
        registry.register(WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 600)), for: key)

        do {
            _ = try await task.value
            XCTFail("expected navigation generation cancellation")
        } catch {
            XCTAssertEqual(
                error as? PluginWebViewAutomationError,
                .navigationChanged
            )
        }
    }

    @MainActor
    func testAutomationWaitHonorsHardTimeout() async throws {
        let registry = PluginWebViewRegistry()
        let key = PluginWebViewKey(
            pluginID: "com.atlas.multichat",
            sessionID: "instance-timeout",
            nodeID: "chatgpt"
        )
        let webView = try await loadedWebView(
            html: #"<div id="ready" style="width:10px;height:10px">ready</div>"#
        )
        registry.register(webView, for: key)
        let adapter = PluginWebViewAutomationAdapter(registry: registry)
        let payload = #"""
        {
          "nodeId":"chatgpt",
          "expectedHost":"chatgpt.com",
          "timeoutMs":100,
          "steps":[{"kind":"wait","selectors":["#never"],"matchPolicy":"firstVisible"}]
        }
        """#

        do {
            _ = try await adapter.perform(
                context: PluginCapabilityContext(
                    pluginID: key.pluginID,
                    sessionID: key.sessionID
                ),
                request: PluginHostRequestPayload(
                    capability: "ui.webview.automation",
                    operation: "automation",
                    resource: "chatgpt.com",
                    payload: Array(payload.utf8)
                )
            )
            XCTFail("expected hard timeout")
        } catch {
            XCTAssertEqual(error as? PluginWebViewAutomationError, .timedOut)
        }
    }

    @MainActor
    private func loadedWebView(html: String) async throws -> WKWebView {
        let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 600))
        webView.loadHTMLString(
            html,
            baseURL: try XCTUnwrap(URL(string: "https://chatgpt.com/"))
        )
        for _ in 0..<100 {
            let state = try? await webView.callAsyncJavaScript(
                "return document.readyState;",
                arguments: [:],
                in: nil,
                contentWorld: .page
            ) as? String
            if state == "complete" {
                return webView
            }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        throw XCTSkip("WKWebView fixture did not finish loading")
    }

    @MainActor
    private func automationOutput(
        adapter: PluginWebViewAutomationAdapter,
        key: PluginWebViewKey,
        stepsJSON: String
    ) async throws -> String? {
        let result = try await adapter.perform(
            context: PluginCapabilityContext(
                pluginID: key.pluginID,
                sessionID: key.sessionID
            ),
            request: automationRequest(key: key, stepsJSON: stepsJSON)
        )
        return (result as? [String: Any])?["output"] as? String
    }

    private func automationRequest(
        key: PluginWebViewKey,
        stepsJSON: String
    ) -> PluginHostRequestPayload {
        let payload = """
        {
          "nodeId":"\(key.nodeID)",
          "expectedHost":"chatgpt.com",
          "timeoutMs":5000,
          "steps":\(stepsJSON)
        }
        """
        return PluginHostRequestPayload(
            capability: "ui.webview.automation",
            operation: "automation",
            resource: "chatgpt.com",
            payload: Array(payload.utf8)
        )
    }

    private func decode(_ json: String) throws -> DynamicPluginNode {
        try JSONDecoder().decode(DynamicPluginNode.self, from: Data(json.utf8))
    }
}

private final class AutomationBookmarkStore: PluginBookmarkStoring {
    private var records: [String: URL] = [:]

    func issue(pluginID: String, url: URL) throws -> String {
        let handle = UUID().uuidString.lowercased()
        records["\(pluginID):\(handle)"] = url
        return handle
    }

    func resolve(pluginID: String, handle: String) throws -> URL {
        guard let url = records["\(pluginID):\(handle)"] else {
            throw PluginPlatformAdapterError.invalidBookmark
        }
        return url
    }
}
