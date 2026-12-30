// 系统翻译，翻好一段给一段。公用的 `translate` 要等全部翻完，截图和字幕用那个。
import AppKit
import SwiftUI
import Translation

/// 用户没定原文是什么语言时才去认。
func way(_ d: [String: Any]) -> (from: String?, to: String) {
    let word = { (key: String) in d[key] as? String ?? "" }
    let text = word("text").isEmpty ? (d["texts"] as? [String] ?? []).joined(separator: "\n") : word("text")
    let from = word("from").isEmpty ? languageOf(text) : word("from")
    if !word("to").isEmpty { return (from, word("to")) }
    return (from, from.map { $0.prefix(2) == word("mine").prefix(2) } ?? false ? word("other") : word("mine"))
}
enum Pack { case ready, missing, never }
/// 能不能直接翻。没下载语言包时不自己弹系统的窗口，等用户点了“下载”（`download`）再弹。
func blocked(_ pack: Pack?, from: String?, to: String, download: Bool) -> Trouble? {
    guard let from, let pack else { return Trouble("unknown", "认不出这是什么语言，点一下原文的语言告诉它", "Can’t tell which language this is. Click the original’s language to choose it") }
    if from == to || from.prefix(2) == to.prefix(2) && !from.hasPrefix("zh") { return Trouble("same", "原文已经是这种语言了，换一种来翻", "It’s already in that language. Pick another one") }
    switch pack {
    case .never: return Trouble("never", "系统翻译不会翻这两种语言，换一个引擎试试", "macOS can’t translate between these languages. Try another engine")
    case .missing where !download: return Trouble("download", "第一次翻这两种语言，要先下载语言包，下好以后不联网也能翻", "These languages need a one-time download. After that it works offline")
    default: return nil
    }
}

@available(macOS 15.0, *)
private struct Host: View {
    let from: String, to: String, texts: [(Int, String)]
    let one: (Int, String) -> Void
    let done: (Error?) -> Void
    @State private var wanted: TranslationSession.Configuration?
    var body: some View {
        Color.clear.frame(width: 1, height: 1)
            .onAppear { wanted = .init(source: Locale.Language(identifier: from), target: Locale.Language(identifier: to)) }
            .translationTask(wanted) { session in
                do {
                    let asked = texts.map { TranslationSession.Request(sourceText: $1, clientIdentifier: "\($0)") }
                    for try await answer in session.translate(batch: asked) {
                        if let n = answer.clientIdentifier.flatMap({ Int($0) }) { one(n, answer.targetText) }
                    }
                    done(nil)
                } catch { done(error) }
            }
    }
}
private var holder: NSWindow?
@MainActor
func stream(_ texts: [String], from: String?, to: String, download: Bool, one: @escaping (Int, String) -> Void) async throws {
    guard #available(macOS 15.0, *) else { throw Trouble("old", "系统自带的翻译要 macOS 15 以上，换一个引擎试试", "The built-in translator needs macOS 15 or later. Try another engine") }
    // 没有字的几段照原样，送去它会报错
    var real: [(Int, String)] = []
    for (n, text) in texts.enumerated() { if text.contains(where: \.isLetter) { real.append((n, text)) } else { one(n, text) } }
    guard !real.isEmpty else { return }
    var pack: Pack?
    if let from {
        switch await LanguageAvailability().status(from: Locale.Language(identifier: from), to: Locale.Language(identifier: to)) {
        case .installed: pack = .ready
        case .supported: pack = .missing
        default: pack = .never
        }
    }
    if let wrong = blocked(pack, from: from, to: to, download: download) { throw wrong }
    try await withCheckedThrowingContinuation { (back: CheckedContinuation<Void, Error>) in
        // 系统的翻译和下载窗口都要长在一个窗口上
        let window = NSWindow(contentRect: CGRect(x: mouseScreen.visibleFrame.midX, y: mouseScreen.visibleFrame.midY, width: 1, height: 1), styleMask: .borderless, backing: .buffered, defer: false)
        (window.isReleasedWhenClosed, window.backgroundColor, window.isOpaque) = (false, .clear, false)
        window.contentView = NSHostingView(rootView: Host(from: from!, to: to, texts: real, one: one) { error in
            DispatchQueue.main.async {
                guard holder != nil else { return }
                holder?.orderOut(nil)
                holder = nil
                guard let error else { return back.resume() }
                back.resume(throwing: (error as? CocoaError)?.code == .userCancelled ? Trouble("download", "语言包没有下载", "The languages weren’t downloaded") : error)
            }
        })
        holder = window
        if pack == .missing { NSApp.activate() }
        window.orderFrontRegardless()
    }
}
