import AVFoundation

/// 太长的一句切开，字幕一条放得下。按字数分时间。空格留着，接起来还是原来那句。
func pieces(_ line: Line) -> [Line] {
    let text = line.text.trimmingCharacters(in: .whitespacesAndNewlines)
    // 一个汉字算两格
    let wide = { (s: String) in s.unicodeScalars.reduce(0) { $0 + ($1.value > 0x2E80 ? 2 : 1) } }
    guard wide(text) > 60 else { return [Line(from: line.from, to: line.to, text: text)] }
    var (parts, now): ([String], String) = ([], "")
    // 先在标点断，断不了再在词中间断
    text.enumerateSubstrings(in: text.startIndex..., options: .byWords) { _, _, whole, _ in
        let piece = String(text[whole])
        let ended = now.last.map { "，。！？；,.!?;、".contains($0) } ?? false || now.hasSuffix(" ") && now.dropLast().last.map { ",.!?;".contains($0) } ?? false
        if wide(now + piece) > 60 || ended && wide(now) > 24 { parts.append(now); now = "" }
        now += piece
    }
    if !now.isEmpty { parts.append(now) }
    let all = Double(max(1, parts.map(wide).reduce(0, +)))
    var at = line.from
    return parts.map { part in
        let to = at + (line.to - line.from) * Double(wide(part)) / all
        defer { at = to }
        return Line(from: at, to: to, text: part)
    }
}
/// 听到的都交给界面，存成哪种格式、改哪些词由它定，不用再听一遍。每一句是切好的几条。
func report(_ lines: [Line], _ language: String) throws -> String {
    let all = lines.map { pieces($0).map { [($0.from * 1000).rounded() / 1000, ($0.to * 1000).rounded() / 1000, $0.text] as [Any] } }
    return String(decoding: try JSONSerialization.data(withJSONObject: ["language": language, "lines": all]), as: UTF8.self)
}
func waiting<T>(_ job: @escaping () async throws -> T) throws -> T {
    var out: Result<T, Error>!
    let done = DispatchSemaphore(value: 0)
    Task.detached { do { out = .success(try await job()) } catch { out = .failure(error) }; done.signal() }
    done.wait()
    return try out.get()
}
filesTool([
    "languages": { _ in try waiting { await hearable() } },
    // 标准输入是 `{"format": …, "texts": {录音: 写好的字}}`，存在录音旁边
    "write": { _ in
        guard let input = try JSONSerialization.jsonObject(with: given()) as? [String: Any], let format = input["format"] as? String, let texts = input["texts"] as? [String: String] else { throw Problem("input") }
        defer { clean() }
        return texts.map { path, text -> [String: String] in
            let url = URL(fileURLWithPath: path)
            do {
                let file = temporary(beside: url, format)
                try Data(text.utf8).write(to: file)
                return ["file": path, "out": try keep(file, as: url.deletingPathExtension().appendingPathExtension(format)).path]
            } catch { return ["file": path, "failed": say("“\(url.deletingLastPathComponent().lastPathComponent)”这个文件夹存不进去", "Couldn’t save in the folder “\(url.deletingLastPathComponent().lastPathComponent)”")] }
        }
    },
    "check": { _ in
        let long = "今天我们来看看这个新的工具，它可以把很长的录音变成文字，而且全部都在你自己的电脑上完成，不用联网。"
        let cut = pieces(Line(from: 0, to: 6, text: " \(long)"))
        return ["whole": cut.count > 1 && cut.map(\.text).joined() == long && cut.last?.to == 6 && zip(cut, cut.dropFirst()).allSatisfy { $0.to == $1.from }, "report": try report([Line(from: 9, to: 10, text: " Done.")], "x")] as [String: Any]
    },
]) { files, input in
    each(files, { url, input, step in
        let hints = input["hints"] as? [String] ?? []
        var language = input["language"] as? String ?? ""
        if language.isEmpty { language = try waiting { try await guessLanguage(url, among: readyLanguages()) } }
        let (lines, _) = try waiting { try await hear(url, language, hints: hints, step) }
        guard !lines.isEmpty else { throw Problem("没有听到说话", "No speech found") }
        return Made(note: try report(lines, languageName(language)))
    }, input)
}
