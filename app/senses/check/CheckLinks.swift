// 分流链接的规则。
import Foundation

func checkLinks(_ folder: String) throws {
    let u = { URL(string: $0)! }
    let rules = Rules(rules: [Rule(match: "github.com", to: "a"), Rule(match: "*.corp.com", to: "b", profile: "Work"), Rule(from: "slack", to: "c"), Rule(match: "x.com/docs*", to: "d"), Rule(to: "never")], fallback: "z")
    for (link, from, want) in [
        ("https://github.com/x", nil, "a"), ("https://notgithub.com", nil, "z"), ("https://www.github.com", nil, "a"), ("https://github.com.evil.com", nil, "z"), ("https://a.b.corp.com", nil, "b"),
        ("https://corp.com", nil, "b"), ("https://q.com", "slack", "c"), ("https://x.com/docs/1", nil, "d"), ("https://x.com/other", nil, "z"),
    ] as [(String, String?, String)] { expect("分流 \(link)", target(rules, u(link), from: from).app == want) }
    let place = URL(fileURLWithPath: folder)
    try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
    let file = place.appendingPathComponent("links.json")
    expect("没设过是空的", try readRules(file).rules.isEmpty)
    try writeRules(rules, file)
    expect("存了能读回来", try readRules(file).rules.count == 5)
    try Data("{".utf8).write(to: file)
    expect("坏了要说", (try? readRules(file)) == nil)
}
