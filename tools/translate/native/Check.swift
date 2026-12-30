// 自检：`translate check`。不联网，不碰系统翻译，对方的回答都是编的。
import Foundation

func check() -> Never {
    var failed = 0
    func same<T: Equatable>(_ got: T, _ want: T, _ what: String) {
        if got == want { return print("好  \(what)") }
        failed += 1
        print("错  \(what)：得到 \(got)，应该是 \(want)")
    }
    let good = Data(#"{"translations":[{"text":"hi"}]}"#.utf8)
    /// 按顺序回这几个，返回：成没成、等了几次、一共问了几次。
    func asked(_ answers: [(Int, String?)]) async -> (String, [Double], Int) {
        var (count, waits) = (0, [Double]())
        do {
            _ = try await web(URLRequest(url: URL(string: "https://example.invalid")!), send: { _ in
                defer { count += 1 }
                let (code, after) = answers[min(count, answers.count - 1)]
                return (code == 200 ? good : Data("{}".utf8), code, after)
            }, rest: { waits.append($0) })
            return ("ok", waits, count)
        } catch { return (whyOf(error), waits, count) }
    }
    Task {
        var got = await asked([(429, "3"), (429, nil), (200, nil)])
        same(got.0, "ok", "429 等一会儿自己再试，好了就好了")
        same(got.1.first ?? 0, 3, "对方说等 3 秒就等 3 秒")
        got = await asked([(429, nil)])
        same("\(got.0) \(got.2)", "busy 5", "一直 429，再试四次才说太快")
        same(zip(got.1, got.1.dropFirst()).allSatisfy { $0 < $1 }, true, "一次比一次等得久")
        got = await asked([(456, nil)])
        same("\(got.0) \(got.2)", "quota 1", "456 是额度用完，不再试")
        got = await asked([(403, nil)])
        same("\(got.0) \(got.2)", "key 1", "403 是密钥不对，不再试")
        got = await asked([(503, nil), (200, nil)])
        same(got.0, "ok", "对方忙一下也再试")
        same(refusal(429, Data()).text == refusal(456, Data()).text, false, "429 和 456 说的话不一样")

        let body = { (ask: Ask) in (try? question(ask).httpBody.flatMap { try JSONSerialization.jsonObject(with: $0) as? [String: Any] }) ?? [:] }
        let one = body(Ask(text: "你好", to: "en", key: "k", from: "zh-Hans", context: "前文"))
        same([one["target_lang"], one["source_lang"], one["context"]].map { $0 as? String }, ["EN-US", "ZH", "前文"], "DeepL 的语言写法和前后文")
        same(body(Ask(text: "你好", to: "ja", key: "k"))["source_lang"] == nil, true, "没定原文语言就让它自己认")

        let to = { (d: [String: Any]) in let w = way(d.merging(["mine": "zh-Hans", "other": "en"]) { a, _ in a }); return "\(w.from ?? "-") \(w.to)" }
        same(to(["texts": ["今天天气很好，我们去散步吧"]]), "zh-Hans en", "中文翻成英文")
        same(to(["texts": ["The weather is lovely today, let’s go out"]]), "en zh-Hans", "英文翻成中文")
        same(to(["texts": ["chat"], "from": "fr"]), "fr zh-Hans", "用户定了原文语言就不认")
        same(to(["text": "手紙", "from": "ja", "to": "ko"]), "ja ko", "两头都定了就照着")

        same(blocked(.missing, from: "en", to: "zh-Hans", download: false)?.why, "download", "没下载语言包先问，不自己弹窗")
        same(blocked(.missing, from: "en", to: "zh-Hans", download: true)?.why, nil, "用户点了下载才弹")
        same(blocked(nil, from: nil, to: "en", download: true)?.why, "unknown", "认不出语言时不去问系统")
        same(blocked(.ready, from: "en", to: "en", download: false)?.why, "same", "两边是同一种语言")
        same(blocked(.ready, from: "zh-Hans", to: "zh-Hant", download: false)?.why, nil, "简体繁体能互翻")
        same(blocked(.never, from: "en", to: "hi", download: false)?.why, "never", "系统不会翻的")

        let file = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-translate-\(UUID().uuidString).txt")
        defer { try? FileManager.default.removeItem(at: file) }
        try? Data([0xC4, 0xE3, 0xBA, 0xC3]).write(to: file)
        same((try? read(file.path)) as? String, "你好", "老的中文编码也读得出")
        try? Data([0x89, 0x50, 0, 0]).write(to: file)
        same((try? read(file.path)) is NSNull, true, "不是文字的不读")
        try? FileManager.default.removeItem(at: file)
        print(failed == 0 ? "都好" : "\(failed) 处不对")
        exit(failed == 0 ? 0 : 1)
    }
    dispatchMain()
}
