import AppKit
import Foundation

guard CommandLine.arguments.dropFirst().first == "go", let d = try? JSONSerialization.jsonObject(with: given()) as? [String: Any] else { give(up: "go") }
let word = { (key: String) in d[key] as? String ?? "" }
var (from, to) = (languageOf(word("text")), word("to"))
if to.isEmpty { (from, to) = directions(word("text"), mine: word("mine"), other: word("other")) }
if word("engine") == "system" {
    translate(word("text").components(separatedBy: "\n"), from: from, to: to) { result in
        switch result {
        case .success(let lines): tell(["from": from ?? "", "to": to, "text": lines.joined(separator: "\n")]); exit(0)
        case .failure(let error): give(up: explain(error))
        }
    }
} else if word("engine") == "ai" {
    // 只认语言、定方向，字由 Atlas 交给 AI
    tell(["from": from ?? "", "to": to, "text": ""])
    exit(0)
} else {
    Task {
        do { tell(["from": from ?? "", "to": to, "text": try await go(Ask(text: word("text"), to: to, key: word("key")))]); exit(0) } catch { give(up: explain(error)) }
    }
}
stay()
