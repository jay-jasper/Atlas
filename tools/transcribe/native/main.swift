import AVFoundation

/// 太长的一句切开，字幕一条放得下。按字数分时间。
func short(_ lines: [Line]) -> [Line] {
    lines.flatMap { line -> [Line] in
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
            return Line(from: at, to: to, text: part.trimmingCharacters(in: .whitespaces))
        }
    }
}
func stamp(_ s: Double, _ dot: String) -> String { let ms = Int((s * 1000).rounded()); return String(format: "%02d:%02d:%02d%@%03d", ms / 3_600_000, ms / 60000 % 60, ms / 1000 % 60, dot, ms % 1000) }
func written(_ lines: [Line], as format: String, title: String) -> String {
    switch format {
    case "srt": return short(lines).enumerated().map { "\($0 + 1)\n\(stamp($1.from, ",")) --> \(stamp($1.to, ","))\n\($1.text)\n" }.joined(separator: "\n")
    case "md": return "# \(title)\n\n" + lines.map { line in "**\(String(stamp(line.from, ".").prefix(8)))** \(line.text.trimmingCharacters(in: .whitespacesAndNewlines))" }.joined(separator: "\n\n") + "\n"
    default:
        // 停得久一点就另起一段
        var out = ""
        for (n, line) in lines.enumerated() {
            let text = line.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if n > 0 { out += line.from - lines[n - 1].to > 1.5 ? "\n\n" : (out.last.map { $0.unicodeScalars.first!.value > 0x2E80 } ?? false) ? "" : " " }
            out += text
        }
        return out + "\n"
    }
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
    "check": { _ in
        let lines = [Line(from: 0, to: 6, text: "今天我们来看看这个新的工具，它可以把很长的录音变成文字，而且全部都在你自己的电脑上完成，不用联网。"), Line(from: 9, to: 10, text: " Done.")]
        return [written(lines, as: "srt", title: ""), written(lines, as: "txt", title: ""), written(lines, as: "md", title: "a")]
    },
]) { files, input in
    each(files, { url, input, step in
        let hints = input["hints"] as? [String] ?? []
        var language = input["language"] as? String ?? ""
        if language.isEmpty { language = try waiting { try await guessLanguage(url, among: readyLanguages()) } }
        let (lines, _) = try waiting { try await hear(url, language, hints: hints, step) }
        guard !lines.isEmpty else { throw Problem("没有听到说话", "No speech found") }
        let format = input["format"] as? String ?? "txt"
        let file = temporary(beside: url, format)
        try Data(written(lines, as: format, title: url.deletingPathExtension().lastPathComponent).utf8).write(to: file)
        return Made(out: try keep(file, as: url.deletingPathExtension().appendingPathExtension(format)), note: languageName(language))
    }, input)
}
