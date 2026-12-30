// DeepL。翻文字、翻截图都用它。AI 由 Atlas 去问，见 engine.ts。
import Foundation

struct Ask { let text, to, key: String }
func web(_ request: URLRequest) async throws -> [String: Any] {
    var request = request
    request.timeoutInterval = 30
    let (data, answer) = try await URLSession(configuration: .ephemeral).data(for: request)
    let code = (answer as? HTTPURLResponse)?.statusCode ?? 0
    let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    guard code == 200, let body else {
        // 对方怎么说就怎么写
        let said = (body?["error"] as? [String: Any])?["message"] as? String ?? body?["message"] as? String ?? String(decoding: data.prefix(200), as: UTF8.self)
        throw Problem(code == 401 || code == 403 ? "密钥不对：\(said)" : code == 456 || code == 429 ? "额度用完了：\(said)" : "对方回了 \(code)：\(said)", code == 401 || code == 403 ? "The key was refused: \(said)" : code == 456 || code == 429 ? "Out of quota: \(said)" : "The server answered \(code): \(said)")
    }
    return body
}
func go(_ ask: Ask) async throws -> String {
    guard !ask.key.isEmpty else { throw Problem("还没填 DeepL 的密钥", "Add your DeepL key first") }
    var request = URLRequest(url: URL(string: ask.key.hasSuffix(":fx") ? "https://api-free.deepl.com/v2/translate" : "https://api.deepl.com/v2/translate")!)
    request.httpMethod = "POST"
    request.setValue("DeepL-Auth-Key \(ask.key)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    let to = ["en": "EN-US", "pt": "PT-BR", "zh-Hans": "ZH-HANS", "zh-Hant": "ZH-HANT"][ask.to] ?? ask.to.uppercased()
    request.httpBody = try JSONSerialization.data(withJSONObject: ["text": [ask.text], "target_lang": to])
    guard let out = (try await web(request)["translations"] as? [[String: Any]])?.first?["text"] as? String else { throw Problem("DeepL 没有给译文", "DeepL sent no translation") }
    return out
}
