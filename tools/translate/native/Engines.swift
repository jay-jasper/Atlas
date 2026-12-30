// DeepL。翻文字、翻截图都用它。AI 由 Atlas 去问，见 engine.ts。
import Foundation

struct Ask {
    let text, to, key: String
    var from: String? = nil
    /// 前后几句，只帮它看懂，不翻，也不算额度。
    var context = ""
}
/// 没翻成。`why` 告诉界面放哪个按钮，不用去认文字。
struct Trouble: LocalizedError {
    let why, text: String
    init(_ why: String, _ zh: String, _ en: String) { (self.why, text) = (why, say(zh, en)) }
    var errorDescription: String? { text }
}
func whyOf(_ error: Error) -> String { (error as? Trouble)?.why ?? (error is URLError ? "network" : "other") }

/// 对方回的不是 200 时算哪一种。429 是问得太快，过一会儿就好；456 才是额度用完。
func refusal(_ code: Int, _ data: Data) -> Trouble {
    let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    let said = (body?["error"] as? [String: Any])?["message"] as? String ?? body?["message"] as? String ?? String(decoding: data.prefix(200), as: UTF8.self)
    let more = said.isEmpty ? ("", "") : ("：\(said)", ": \(said)")
    switch code {
    case 401, 403: return Trouble("key", "DeepL 不认这个密钥，看看有没有抄漏", "DeepL didn’t accept this key. Check that it’s complete")
    case 456: return Trouble("quota", "DeepL 这个月的额度用完了", "Your DeepL quota for this month is used up")
    case 429: return Trouble("busy", "DeepL 说问得太快了，等了几次还是不行。过一会儿再试", "DeepL is getting too many requests, even after a few waits. Try again in a moment")
    case 413: return Trouble("long", "这一段太长，DeepL 收不下", "That’s too long for DeepL")
    case 500...: return Trouble("busy", "DeepL 那边现在忙，过一会儿再试", "DeepL is busy right now. Try again in a moment")
    default: return Trouble("other", "DeepL 没有翻（\(code)）\(more.0)", "DeepL didn’t translate it (\(code))\(more.1)")
    }
}
typealias Send = (URLRequest) async throws -> (Data, Int, String?)
let overTheWeb: Send = { request in
    let (data, answer) = try await URLSession(configuration: .ephemeral).data(for: request)
    let http = answer as? HTTPURLResponse
    return (data, http?.statusCode ?? 0, http?.value(forHTTPHeaderField: "Retry-After"))
}
/// 太快了、对方忙、网断了一下，都等一等自己再试，一次比一次久，最多再试四次。
func web(_ request: URLRequest, send: Send = overTheWeb, rest: (Double) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }, waiting: (Double) -> Void = { _ in }) async throws -> [String: Any] {
    var request = request
    request.timeoutInterval = 30
    for turn in 0... {
        var (wait, wrong): (Double, Error)
        do {
            let (data, code, after) = try await send(request)
            if code == 200, let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { return body }
            guard code == 429 || code >= 500 else { throw refusal(code, data) }
            // 对方说了等多久就照它的
            (wait, wrong) = (after.flatMap(Double.init).map { min(max($0, 0.5), 30) } ?? pow(2, Double(turn)) * .random(in: 1...1.3), refusal(code, data))
        } catch let error as URLError where error.code == .networkConnectionLost || error.code == .timedOut {
            (wait, wrong) = (pow(2, Double(turn)), error)
        }
        guard turn < 4 else { throw wrong }
        waiting(wait)
        try await rest(wait)
    }
    fatalError()
}
func question(_ ask: Ask) throws -> URLRequest {
    guard !ask.key.isEmpty else { throw Trouble("key", "还没填 DeepL 的密钥", "Add your DeepL key first") }
    var request = URLRequest(url: URL(string: ask.key.hasSuffix(":fx") ? "https://api-free.deepl.com/v2/translate" : "https://api.deepl.com/v2/translate")!)
    request.httpMethod = "POST"
    request.setValue("DeepL-Auth-Key \(ask.key)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    let to = ["en": "EN-US", "pt": "PT-BR", "zh-Hans": "ZH-HANS", "zh-Hant": "ZH-HANT"][ask.to] ?? ask.to.uppercased()
    var body: [String: Any] = ["text": [ask.text], "target_lang": to]
    // 原文的语言不分地区
    if let from = ask.from, !from.isEmpty { body["source_lang"] = from.prefix { $0 != "-" }.uppercased() }
    if !ask.context.isEmpty { body["context"] = ask.context }
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    return request
}
func go(_ ask: Ask, waiting: (Double) -> Void = { _ in }) async throws -> String {
    guard let out = (try await web(question(ask), waiting: waiting)["translations"] as? [[String: Any]])?.first?["text"] as? String else { throw Trouble("other", "DeepL 没有给译文", "DeepL sent no translation") }
    return out
}
