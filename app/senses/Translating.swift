// 系统自带的离线翻译，翻好一段给一段；认语言、查词典。
import AppKit
import CoreServices
import SwiftUI
import Translation

enum Languages { case ready, missing, never }
/// 能不能直接翻。没下载语言包时不自己弹系统的窗口，等用户点了“下载”（`download`）再弹。
func blocked(_ pack: Languages?, from: String?, to: String, download: Bool) -> String? {
    guard let from, let pack else { return "failed:translate.unknown" }
    if from == to || from.prefix(2) == to.prefix(2) && !from.hasPrefix("zh") { return "failed:translate.same" }
    switch pack {
    case .never: return "unsupported:translate.pair"
    case .missing where !download: return "failed:translate.download"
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
/// 一次翻译，几个工具可以同时各翻各的。只在主线程上用；`one` 和 `done` 也在主线程上叫，`done` 只叫一次。
final class Translating {
    private var window: NSWindow?
    private var done: ((Error?) -> Void)?
    init(_ texts: [String], from: String?, to: String, download: Bool, one: @escaping (Int, String) -> Void, done: @escaping (Error?) -> Void) {
        self.done = done
        guard #available(macOS 15.0, *) else { end(Trouble("unsupported:translate.old")); return }
        // 没有字的几段照原样，送去它会报错
        var real: [(Int, String)] = []
        for (n, text) in texts.enumerated() { if text.contains(where: \.isLetter) { real.append((n, text)) } else { one(n, text) } }
        guard !real.isEmpty else { end(nil); return }
        Task { @MainActor in
            var pack: Languages?
            if let from {
                switch await LanguageAvailability().status(from: Locale.Language(identifier: from), to: Locale.Language(identifier: to)) {
                case .installed: pack = .ready
                case .supported: pack = .missing
                default: pack = .never
                }
            }
            guard self.done != nil else { return }
            if let wrong = blocked(pack, from: from, to: to, download: download) { return end(Trouble(wrong)) }
            // 系统的翻译和下载窗口都要长在一个窗口上
            let window = NSWindow(contentRect: CGRect(x: mouseScreen.visibleFrame.midX, y: mouseScreen.visibleFrame.midY, width: 1, height: 1), styleMask: .borderless, backing: .buffered, defer: false)
            (window.isReleasedWhenClosed, window.backgroundColor, window.isOpaque) = (false, .clear, false)
            window.contentView = NSHostingView(rootView: Host(from: from!, to: to, texts: real, one: { n, text in DispatchQueue.main.async { if self.done != nil { one(n, text) } } }) { error in
                DispatchQueue.main.async { self.end((error as? CocoaError)?.code == .userCancelled ? Trouble("failed:translate.canceled") : error) }
            })
            self.window = window
            if pack == .missing { NSApp.activate() }
            window.orderFrontRegardless()
        }
    }
    private func end(_ error: Error?) {
        let told = done
        stop()
        told?(error)
    }
    func stop() {
        done = nil
        window?.orderOut(nil)
        window?.contentView = nil
        window = nil
    }
}
func translateLines(_ job: Job) throws {
    guard let texts = job.data["texts"] as? [String] else { throw Trouble("failed:texts") }
    var made = texts
    let one = Translating(texts, from: job.data["from"] as? String, to: try job.text("to"), download: job.data["download"] as? Bool ?? false) { n, text in
        made[n] = text
        job.say(["n": n, "text": text])
    } done: { error in
        if let error { job.fail(codeOf(error)) } else { job.finish(made) }
    }
    if !job.stopped { job.onStop = { one.stop() } }
}

/// 查系统词典。查不到是空的。
func defined(_ word: String) -> String? {
    let word = word.trimmingCharacters(in: .whitespacesAndNewlines)
    let look = { (word: String) in DCSCopyTextDefinition(nil, word as CFString, CFRange(location: 0, length: (word as NSString).length))?.takeRetainedValue() as String? }
    if word.isEmpty { return nil }
    if let found = look(word) { return found }
    // 系统词典刚醒来时，头一次会说什么都没有。拿一定有的词试，它也没有就等一下
    for _ in 0..<5 where look("a") == nil { usleep(100_000) }
    return look(word)
}
