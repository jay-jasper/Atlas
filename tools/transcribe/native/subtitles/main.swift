// 字幕：认编码、读 SRT / ASS / VTT、挪时间、换格式、加译文。
import AppKit

struct Cue { var from: Double, to: Double, text: String; var ass: [String] = [] }
struct Doc { var format: String, cues: [Cue], head: [String] = [], bad: [Int] = [], style = "" }

/// 先看记号，再试 UTF-8，再让系统按内容猜，中日韩的都认。
func text(_ data: Data) throws -> String {
    if data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]) { if let s = String(data: data, encoding: .utf16) { return s } }
    if let s = String(data: data, encoding: .utf8) { return s.hasPrefix("\u{FEFF}") ? String(s.dropFirst()) : s }
    let ids: [CFStringEncodings] = [.GB_18030_2000, .big5, .shiftJIS, .EUC_KR]
    let tries = ids.map { NSNumber(value: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding($0.rawValue))) } + [NSNumber(value: String.Encoding.windowsCP1252.rawValue)]
    var (out, lossy): (NSString?, ObjCBool) = (nil, false)
    let found = NSString.stringEncoding(for: data, encodingOptions: [.suggestedEncodingsKey: tries, .useOnlySuggestedEncodingsKey: true, .allowLossyKey: false], convertedString: &out, usedLossyConversion: &lossy)
    guard found != 0, let out else { throw Problem("认不出这个文件的文字编码", "Couldn’t tell this file’s text encoding") }
    return out as String
}
/// `01:02:03,456`、`02:03.45`、`0:00:01.23` 都行。
func seconds(_ s: Substring) -> Double? {
    let parts = s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".").split(separator: ":", omittingEmptySubsequences: false)
    guard (2...3).contains(parts.count), let last = Double(parts.last!), last >= 0, last < 60 else { return nil }
    let whole = parts.dropLast().map { Int($0) }
    guard whole.allSatisfy({ $0 != nil && $0! >= 0 }) else { return nil }
    return whole.reduce(0.0) { $0 * 60 + Double($1!) } * 60 + last
}
func parse(_ raw: String) throws -> Doc {
    // 几个文件拼起来的，中间也会有 BOM
    let all = String(String.UnicodeScalarView(raw.unicodeScalars.filter { $0 != "\u{FEFF}" })).replacingOccurrences(of: "\r+\n", with: "\n", options: .regularExpression).replacingOccurrences(of: "\r", with: "\n")
    if all.contains("[Events]") || all.contains("[Script Info]") {
        var (doc, columns, count) = (Doc(format: "ass", cues: []), 10, 0)
        for line in all.components(separatedBy: "\n") {
            if line.hasPrefix("Format:"), doc.head.last == "[Events]" { columns = line.split(separator: ",").count }
            guard line.hasPrefix("Dialogue:") else { doc.head.append(line); continue }
            count += 1
            var parts = line.dropFirst(9).split(separator: ",", maxSplits: columns - 1, omittingEmptySubsequences: false).map(String.init)
            guard parts.count == columns, columns >= 4, let from = seconds(parts[1][...]), let to = seconds(parts[2][...]) else { doc.bad.append(count); continue }
            parts[0] = parts[0].trimmingCharacters(in: .whitespaces)
            doc.cues.append(Cue(from: from, to: to, text: parts.last!, ass: parts))
        }
        guard !doc.cues.isEmpty else { throw Problem("里面没有字幕", "There are no subtitles in it") }
        return doc
    }
    var doc = Doc(format: all.hasPrefix("WEBVTT") ? "vtt" : "srt", cues: [])
    let lines = all.components(separatedBy: "\n")
    let srt = doc.format == "srt"
    let blank = { (n: Int) in lines[n].trimmingCharacters(in: .whitespaces).isEmpty }
    let number = { (n: Int) in Int(lines[n].trimmingCharacters(in: .whitespaces)) }
    let timed = { (n: Int) in n < lines.count && lines[n].range(of: "\\d:\\d.*-->|-->.*\\d:\\d", options: .regularExpression) != nil }
    var (n, count, last, numbered) = (0, 0, Int?.none, false)
    /// 这一行是不是下一条的编号。字里也会有单独一行的数字，所以隔着空行的、后面没有时间的，要正好接着上一条才算。
    func opens(_ n: Int) -> Bool {
        guard let id = number(n) else { return false }
        if timed(n + 1) { return true }
        guard srt, n == 0 || blank(n - 1), last.map({ id == $0 + 1 }) ?? (count == 0) else { return false }
        return n + 1 < lines.count
    }
    while n < lines.count {
        guard timed(n) else {
            if opens(n) {
                (last, numbered) = (number(n), true)
                // 编号和时间中间隔着空行也行；有编号却没有时间，就是坏的一条
                var next = n + 1
                while next < lines.count, blank(next) { next += 1 }
                if next < lines.count, !timed(next), srt { count += 1; doc.bad.append(count) }
            }
            n += 1
            continue
        }
        count += 1
        if !numbered { last = last.map { $0 + 1 } }
        numbered = false
        let sides = lines[n].components(separatedBy: "-->")
        var body: [String] = []
        n += 1
        // SRT 的一条到下一条开头才算完，中间有空行也接着收；VTT 规定空行就是完了。少了空行的，下一条的编号和时间不算这一条的字
        while n < lines.count, !timed(n), !opens(n), srt || !blank(n) {
            // 空行不留，写回去会把这一条截断
            if !blank(n) { body.append(lines[n]) }
            n += 1
        }
        guard let from = seconds(sides[0][...]), let to = sides[1].trimmingCharacters(in: .whitespaces).split(separator: " ").first.flatMap({ seconds($0) }), to >= from else { doc.bad.append(count); continue }
        doc.cues.append(Cue(from: from, to: to, text: body.joined(separator: "\n")))
    }
    guard !doc.cues.isEmpty else { throw Problem("里面没有字幕", "There are no subtitles in it") }
    return doc
}
/// VTT 里 `<`、`&` 要写成代号。
func unescaped(_ text: String) -> String { text.replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">").replacingOccurrences(of: "&amp;", with: "&") }
/// 只剩字：去掉样式记号。
func plain(_ cue: Cue, from format: String) -> String {
    if format == "ass" { return cue.text.replacingOccurrences(of: "\\{[^}]*\\}", with: "", options: .regularExpression).replacingOccurrences(of: "\\N", with: "\n").replacingOccurrences(of: "\\n", with: "\n").replacingOccurrences(of: "\\h", with: " ") }
    let bare = cue.text.replacingOccurrences(of: "</?[a-zA-Z][^>]*>|<\\d[^>]*>|\\{\\\\[^}]*\\}", with: "", options: .regularExpression)
    return format == "vtt" ? unescaped(bare) : bare
}
func stamp(_ s: Double, _ format: String) -> String {
    if format == "ass" { let c = Int((s * 100).rounded()); return String(format: "%d:%02d:%02d.%02d", c / 360_000, c / 6000 % 60, c / 100 % 60, c % 100) }
    let m = Int((s * 1000).rounded())
    return String(format: "%02d:%02d:%02d%@%03d", m / 3_600_000, m / 60000 % 60, m / 1000 % 60, format == "vtt" ? "." : ",", m % 1000)
}
let assHead = """
[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,PingFang SC,64,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,3,1,2,60,60,50,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
/// `more` 是每条下面加的译文。
func write(_ doc: Doc, as format: String, more: [String]? = nil) -> String {
    let below = { (n: Int) in more.map { $0[n] }.flatMap { $0.isEmpty ? nil : $0 } }
    switch format {
    case "txt": return doc.cues.indices.map { ([plain(doc.cues[$0], from: doc.format)] + [below($0)].compactMap { $0 }).joined(separator: "\n") }.joined(separator: "\n") + "\n"
    case "ass":
        // 原来就是 ASS：样式、注释都原样留着，只改时间
        if doc.format == "ass" {
            let lines = doc.cues.enumerated().map { n, cue in
                var parts = cue.ass
                (parts[1], parts[2], parts[parts.count - 1]) = (stamp(cue.from, "ass"), stamp(cue.to, "ass"), cue.text + (below(n).map { "\\N" + $0.replacingOccurrences(of: "\n", with: "\\N") } ?? ""))
                return "Dialogue: " + parts.joined(separator: ",")
            }
            var head = doc.head
            while head.last?.isEmpty == true { head.removeLast() }
            // 字幕那一段后面还有别的段时，插回原处
            let at = head.firstIndex(of: "[Events]").flatMap { start in head[(start + 1)...].firstIndex { $0.hasPrefix("[") } } ?? head.count
            return (head[..<at] + lines + (at < head.count ? [""] + head[at...] : [])).joined(separator: "\n") + "\n"
        }
        return assHead + "\n" + doc.cues.enumerated().map { n, cue in "Dialogue: 0,\(stamp(cue.from, "ass")),\(stamp(cue.to, "ass")),Default,,0,0,0,,\(([plain(cue, from: doc.format)] + [below(n)].compactMap { $0 }).joined(separator: "\n").replacingOccurrences(of: "\n", with: "\\N"))" }.joined(separator: "\n") + "\n"
    default:
        let same = doc.format != "ass"
        return (format == "vtt" ? "WEBVTT\n\n" : "") + doc.cues.enumerated().map { n, cue in
            "\(n + 1)\n\(stamp(cue.from, format)) --> \(stamp(cue.to, format))\n" + ([!same ? plain(cue, from: doc.format) : doc.format == "vtt" && format != "vtt" ? unescaped(cue.text) : cue.text] + [below(n)].compactMap { $0 }).joined(separator: "\n") + "\n"
        }.joined(separator: "\n")
    }
}
func moved(_ doc: Doc, shift: Double, speed: Double) -> Doc {
    var out = doc
    // 提前太多、整条都到开头之前的，就不要了
    out.cues = doc.cues.map { var c = $0; (c.from, c.to) = (c.from * speed + shift, c.to * speed + shift); return c }.filter { $0.to > 0 }.map { var c = $0; c.from = max(0, c.from); return c }
    return out
}
func badNote(_ doc: Doc) -> String { doc.bad.isEmpty ? "" : say("第 \(doc.bad.prefix(8).map(String.init).joined(separator: "、")) 条\(doc.bad.count > 8 ? "等 \(doc.bad.count) 条" : "")看不懂，跳过了", "Skipped \(doc.bad.count) that couldn’t be read: \(doc.bad.prefix(8).map { "#\($0)" }.joined(separator: ", "))") }
func waitTranslate(_ lines: [String], _ to: String) throws -> [String] {
    var out: Result<[String], Error>!
    let done = DispatchSemaphore(value: 0)
    DispatchQueue.main.async {
        // 逐条里的换行先并起来，回来才对得上
        translate(lines.map { $0.replacingOccurrences(of: "\n", with: " ") }, from: languageOf(lines.prefix(40).joined(separator: "\n")), to: to) { out = $0; done.signal() }
    }
    done.wait()
    return try out.get()
}
/// 自检：少见的写法一条都不能丢字。
func wrongs() throws -> [String] {
    var wrong: [String] = []
    func same(_ name: String, _ raw: String, _ want: [String], bad: [Int] = []) throws {
        for (end, how) in [("\n", ""), ("\r\n", " CRLF"), ("\r", " CR"), ("\r\r\n", " 多一个 CR")] {
            let doc = try parse(raw.replacingOccurrences(of: "\n", with: end))
            let got = doc.cues.map { "\(Int($0.from)) \($0.text.replacingOccurrences(of: "\n", with: "/"))" }
            if got != want || doc.bad != bad { wrong.append("\(name)\(how)：\(got) \(doc.bad)") }
            // 写回去再读一遍也一样
            let again = try parse(write(doc, as: "srt")).cues.map(\.text)
            if again != doc.cues.map(\.text) { wrong.append("\(name)\(how) 写回去：\(again)") }
        }
    }
    let time = { (n: Int) in "00:00:0\(n),000 --> 00:00:0\(n),900" }
    try same("空行后面还有字", "1\n\(time(1))\n上\n\n下\n\n\n再下\n\n2\n\(time(2))\n乙\n", ["1 上/下/再下", "2 乙"])
    try same("时间后面先空一行", "1\n\(time(1))\n\n甲\n\n2\n\(time(2))\n乙", ["1 甲", "2 乙"])
    try same("字里单独一行数字", "1\n\(time(1))\n一共是\n\n42\n\n很多\n\n2\n\(time(2))\n乙", ["1 一共是/42/很多", "2 乙"])
    try same("没有编号", "\(time(1))\n甲\n\n还有\n\n\(time(2))\n2012\n\n\(time(3))\n丙", ["1 甲/还有", "2 2012", "3 丙"])
    try same("有的缺编号", "1\n\(time(1))\n甲\n\n\(time(2))\n乙\n\n3\n\(time(3))\n丙", ["1 甲", "2 乙", "3 丙"])
    try same("编号后面空一行", "1\n\n\(time(1))\n甲\n\n2\n\n\(time(2))\n乙", ["1 甲", "2 乙"])
    try same("少了空行", "1\n\(time(1))\n甲\n2\n\(time(2))\n乙", ["1 甲", "2 乙"])
    try same("坏的一条", "1\n\(time(1))\n甲\n\n2\n坏的时间\n字\n\n3\n\(time(3))\n丙", ["1 甲", "3 丙"], bad: [2])
    try same("字里有箭头", "1\n\(time(1))\nA --> B\n\n2\n\(time(2))\n乙", ["1 A --> B", "2 乙"])
    try same("BOM 在开头和中间", "\u{FEFF}1\n\(time(1))\n甲\n\n\u{FEFF}1\n\(time(2))\n乙", ["1 甲", "2 乙"])
    let vtt = try parse("\u{FEFF}WEBVTT\n\n00:01.000 --> 00:02.000\n<b>A&amp;B</b>\n\nNOTE 说明\n\n00:03.000 --> 00:04.000\n乙\n")
    if vtt.format != "vtt" || vtt.cues.map({ plain($0, from: "vtt") }) != ["A&B", "乙"] { wrong.append("VTT：\(vtt.cues.map(\.text))") }
    for data in ["\u{FEFF}甲".data(using: .utf8)!, "甲".data(using: .utf16)!] where try text(data) != "甲" { wrong.append("BOM 编码") }
    return wrong
}
filesTool([
    "open": { args in
        let doc = try parse(try text(try Data(contentsOf: URL(fileURLWithPath: args[0]))))
        return ["format": doc.format, "note": badNote(doc), "cues": doc.cues.map { [$0.from, $0.to, plain($0, from: doc.format).trimmingCharacters(in: .whitespacesAndNewlines)] as [Any] }]
    },
    // 转好的文字给界面看
    "read": { args in try text(try Data(contentsOf: URL(fileURLWithPath: args[0]))) },
    "check": { _ in
        let srt = "1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>你好</i>\r\n世界\r\n\r\n2\r\n坏的时间\r\n字\r\n\r\n3\r\n00:00:03,000 --> 00:00:04,000\r\nB\r\n4\r\n00:00:05,000 --> 00:00:06,000\r\nC\r\n"
        let ass = "[Script Info]\nTitle: x\n\n[V4+ Styles]\nStyle: Default\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\b1}Hi, there\\Nyou\nDialogue: 0,0:00:bad,0:00:02.00,Default,,0,0,0,,x\n"
        let (a, b) = (try parse(srt), try parse(ass))
        let gbk = "字幕测试，简体中文的内容".data(using: String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue))))!
        return ["wrong": try wrongs(), "bad": [a.bad, b.bad], "srt": write(moved(a, shift: 0.5, speed: 1), as: "srt"), "toAss": String(write(a, as: "ass").suffix(200)), "ass": write(moved(b, shift: 1, speed: 1), as: "ass", more: ["嗨"]), "assToSrt": write(b, as: "srt"), "gbk": try text(gbk)] as [String: Any]
    },
]) { files, input in
    each(files, { url, input, _ in
        let doc = try parse(try text(try Data(contentsOf: url)))
        let next = moved(doc, shift: input["shift"] as? Double ?? 0, speed: input["speed"] as? Double ?? 1)
        guard !next.cues.isEmpty else { throw Problem("提前得太多，一条都不剩了", "That shift leaves nothing") }
        let to = input["to"] as? String ?? ""
        let more = to.isEmpty ? nil : try waitTranslate(next.cues.map { plain($0, from: doc.format) }, to)
        let format = (input["format"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? doc.format
        let file = temporary(beside: url, format)
        try Data(write(next, as: format, more: more).utf8).write(to: file)
        let name = url.deletingPathExtension().lastPathComponent + (format == url.pathExtension.lowercased() ? say(" 改过", " edited") : "")
        return Made(out: try keep(file, as: url.deletingLastPathComponent().appendingPathComponent(name).appendingPathExtension(format)), note: badNote(doc))
    }, input)
}
