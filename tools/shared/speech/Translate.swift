// 系统自带的离线翻译。macOS 15 起才有；语言包没下载时，系统会弹窗问用户。
import AppKit
import NaturalLanguage
import SwiftUI
import Translation

/// 这段话是什么语言。太短认不准时用字来猜。
func languageOf(_ text: String) -> String? {
    let guess = NLLanguageRecognizer()
    guess.processString(String(text.prefix(2000)))
    guard let found = guess.dominantLanguage, found != .undetermined else { return nil }
    return found.rawValue
}
/// 自动判断方向：是目标语言就换成另一种。
func directions(_ text: String, mine: String, other: String) -> (from: String?, to: String) {
    let from = languageOf(text)
    let same = from.map { $0.prefix(2) == mine.prefix(2) } ?? false
    return (from, same ? other : mine)
}

@available(macOS 15.0, *)
private struct Host: View {
    let from: String?, to: String, lines: [String]
    let done: (Result<[String], Error>) -> Void
    @State private var wanted: TranslationSession.Configuration?
    var body: some View {
        Color.clear.frame(width: 1, height: 1)
            .onAppear { wanted = .init(source: from.map(Locale.Language.init(identifier:)), target: Locale.Language(identifier: to)) }
            .translationTask(wanted) { session in
                do {
                    let asked = lines.enumerated().map { TranslationSession.Request(sourceText: $1, clientIdentifier: "\($0)") }
                    var out = lines
                    for answer in try await session.translations(from: asked) { if let n = answer.clientIdentifier.flatMap({ Int($0) }) { out[n] = answer.targetText } }
                    done(.success(out))
                } catch { done(.failure(error)) }
            }
    }
}
private var holder: NSWindow?
/// 一次翻很多行，顺序不变。在主线程上叫，程序要开着事件循环。
func translate(_ lines: [String], from: String?, to: String, _ done: @escaping (Result<[String], Error>) -> Void) {
    guard #available(macOS 15.0, *) else { return done(.failure(Problem("系统自带的翻译要 macOS 15 以上", "The built-in translator needs macOS 15 or later"))) }
    // 空行不送，免得它报错
    let real = lines.indices.filter { lines[$0].contains(where: \.isLetter) }
    guard !real.isEmpty else { return done(.success(lines)) }
    Task { @MainActor in
        let status = from == nil ? nil : await LanguageAvailability().status(from: Locale.Language(identifier: from!), to: Locale.Language(identifier: to))
        if status == .unsupported { return done(.failure(Problem("系统不会翻这两种语言", "macOS can’t translate between these languages"))) }
        // 要下载语言包时，系统的窗口要有地方长出来
        let window = NSWindow(contentRect: CGRect(x: mouseScreen.visibleFrame.midX, y: mouseScreen.visibleFrame.midY, width: 1, height: 1), styleMask: .borderless, backing: .buffered, defer: false)
        (window.isReleasedWhenClosed, window.backgroundColor, window.isOpaque) = (false, .clear, false)
        window.contentView = NSHostingView(rootView: Host(from: from, to: to, lines: real.map { lines[$0] }) { result in
            DispatchQueue.main.async {
                holder?.orderOut(nil)
                holder = nil
                done(result.map { made in
                    var all = lines
                    for (n, text) in zip(real, made) { all[n] = text }
                    return all
                }.mapError { error in
                    (error as? CocoaError)?.code == .userCancelled ? Problem("已取消", "Canceled") : error
                })
            }
        })
        holder = window
        if status == .supported { NSApp.activate() }
        window.orderFrontRegardless()
    }
}
