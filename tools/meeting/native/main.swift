// 会议记录：话筒是“我”，电脑里的声音是“对方”，两路各自变成字。声音听完就没了，不存。
import AppKit
import AVFoundation
import CoreAudio

/// 识别只知道“听到的第几秒”，中间断过、暂停过就和钟对不上。这里记着每一段从几点开始。
struct Wall {
    private var marks: [(heard: Double, at: Double)] = []
    private(set) var heard = 0.0
    /// 又听了一块，`at` 是它从几点开始。
    mutating func add(_ seconds: Double, at: Double) {
        if marks.isEmpty || abs(at - self.at(heard)) > 0.3 { marks.append((heard, at)) }
        heard += seconds
    }
    func at(_ second: Double) -> Double {
        guard let mark = marks.last(where: { $0.heard <= second + 0.01 }) ?? marks.first else { return 0 }
        return mark.at + second - mark.heard
    }
}
struct Said { let id: String, from: Double, to: Double, text: String }
/// 外放的时候，话筒会把对方的话再听一遍。字大半一样就是同一句；太短的不判断，两个人都会说“好的”。
func echoes(_ mine: String, _ theirs: String) -> Bool {
    let pairs = { (text: String) -> [String] in
        let all = text.lowercased().filter { $0.isLetter || $0.isNumber }.map(String.init)
        return zip(all, all.dropFirst()).map { $0 + $1 }
    }
    let (a, b) = (pairs(mine), Set(pairs(theirs)))
    return a.count >= 4 && Double(a.filter(b.contains).count) / Double(a.count) >= 0.7
}
func overlap(_ a: Said, _ b: Said) -> Bool { a.from < b.to + 2 && b.from < a.to + 2 }

/// 一路声音。
final class Side {
    let who: String
    private(set) var ears: Ears!
    private var wall = Wall()
    private let line: DispatchQueue
    private var top: Float = -160
    var held = false
    var stop: () -> Void = {}
    init(_ who: String, _ language: String, _ hints: [String], _ heard: @escaping (Side, Line, Bool) -> Void) {
        self.who = who
        line = DispatchQueue(label: who, qos: .userInitiated)
        ears = Ears(language, hints: hints) { [weak self] one, sure in if let self { heard(self, one, sure) } }
    }
    /// 声音线程上叫，要抄一份带走。`host` 是电脑的钟，换成几点。
    func feed(_ buffer: AVAudioPCMBuffer, _ host: Double) {
        guard let mine = copied(buffer) else { return }
        let at = Date().timeIntervalSince1970 - (CMClockGetTime(CMClockGetHostTimeClock()).seconds - host)
        line.async { [self] in
            guard !held else { return }
            top = max(top, loudness(mine))
            wall.add(Double(mine.frameLength) / mine.format.sampleRate, at: at)
            ears.feed(mine)
        }
    }
    func hold(_ yes: Bool) { line.sync { held = yes } }
    func at(_ second: Double) -> Double { line.sync { wall.at(second) } }
    func level() -> Double { line.sync { defer { top = -160 }; return Double(max(-60, top)) } }
}

final class Meeting {
    private var sides: [Side] = []
    private var (mine, theirs): ([Said], [Said]) = ([], [])
    private var (count, held, ended) = (0, false, false)
    private var last = Date()
    private var timer: Timer?
    private func heard(_ side: Side, _ one: Line, _ sure: Bool) {
        let text = one.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        last = Date()
        guard sure else { return tell(["part": ["who": side.who, "text": text]]) }
        count += 1
        let said = Said(id: "\(count)", from: side.at(one.from), to: side.at(one.to), text: text)
        tell(["part": ["who": side.who, "text": ""]])
        // 只留近一分钟的，够认回声
        mine.removeAll { $0.to < said.from - 60 }
        theirs.removeAll { $0.to < said.from - 60 }
        let near = { (one: Said) in self.theirs.filter { overlap($0, one) }.map(\.text).joined() }
        if side.who == "me" {
            if echoes(text, near(said)) { return }
            mine.append(said)
        } else {
            theirs.append(said)
            // 话筒那句先到了，补着去掉
            for old in mine where overlap(old, said) && echoes(old.text, near(old)) { tell(["drop": old.id]); mine.removeAll { $0.id == old.id } }
        }
        tell(["line": ["id": said.id, "who": side.who, "at": said.from * 1000, "text": text]])
    }
    /// `app`：空的是整个系统，`none` 不听。`mic`：空的是系统现在用的，`none` 不听。
    func start(_ language: String, _ hints: [String], app: String, mic: String) async throws {
        let got: (Side, Line, Bool) -> Void = { [weak self] in self?.heard($0, $1, $2) }
        if app != "none" { sides.append(Side("them", language, hints, got)) }
        if mic != "none" { sides.append(Side("me", language, hints, got)) }
        for side in sides { try await side.ears.start { part in DispatchQueue.main.async { tell(["loading": part]) } } }
        try await MainActor.run {
            for side in sides {
                if side.who == "them" {
                    guard #available(macOS 14.2, *) else { throw Problem("听电脑的声音要 macOS 14.2 或更新", "Hearing computer audio needs macOS 14.2 or later") }
                    let ear = try Following(app.isEmpty ? nil : app) { [weak side] buffer, at in side?.feed(buffer, at) }
                    side.stop = ear.stop
                } else {
                    let ear = try Mic(mic.isEmpty ? nil : mic) { [weak side] buffer, _, at in side?.feed(buffer, at.seconds) }
                    DispatchQueue.global().async { ear.start() }
                    side.stop = ear.stop
                }
            }
            last = Date()
            tell(["began": true])
            timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
                guard let self, !held else { return }
                tell(["levels": Dictionary(uniqueKeysWithValues: sides.map { ($0.who, $0.level()) })])
                // 忘了关的不能一直听着
                if Date().timeIntervalSince(last) > 20 * 60 { stop(because: say("20 分钟没有人说话", "nobody has spoken for 20 minutes")) }
            }
        }
    }
    func pause() {
        held.toggle()
        last = Date()
        sides.forEach { $0.hold(held) }
        tell(["paused": held])
    }
    func quit() { sides.forEach { $0.stop() } }
    func stop(because: String = "") {
        guard !ended else { return }
        ended = true
        timer?.invalidate()
        quit()
        tell(["stopping": true])
        Task { @MainActor in
            var problem = ""
            // 最后半句也要定下来
            for side in sides { do { try await side.ears.finish() } catch { problem = explain(error) } }
            try? await Task.sleep(for: .milliseconds(100))
            tell(["stopped": true, "because": because, "problem": problem])
            exit(0)
        }
    }
}

switch CommandLine.arguments.dropFirst().first {
case "languages": Task { tell(await hearable()); exit(0) }; dispatchMain()
case "listen":
    var meeting: Meeting?
    listen({ d in
        switch d["do"] as? String {
        case "start":
            // 旧系统的识别要等全部说完才给字，会议里用不了
            guard #available(macOS 26.0, *) else { give(up: say("会议记录要 macOS 26 或更新", "Meeting notes need macOS 26 or later")) }
            let (app, mic) = (d["app"] as? String ?? "", d["mic"] as? String ?? "")
            let go = {
                let one = Meeting()
                meeting = one
                Task { @MainActor in do { try await one.start(d["language"] as? String ?? "zh-CN", d["hints"] as? [String] ?? [], app: app, mic: mic) } catch { one.quit(); give(up: explain(error)) } }
            }
            if mic == "none" { go() } else { needMic { problem in if let problem { give(up: problem.text) } else { go() } } }
        case "pause": meeting?.pause()
        case "stop": meeting?.stop()
        default: break
        }
    }, end: { meeting?.quit() })
    stay()
case "both":
    // 测试用：两个声音文件当成两路一起听，看两路能不能同时识别
    let files = CommandLine.arguments.dropFirst(3).map { URL(fileURLWithPath: $0) }
    let language = CommandLine.arguments[2]
    Task {
        do {
            async let a = hear(files[0], language)
            async let b = hear(files[1], language)
            let (x, y) = try await (a, b)
            tell([x.lines.map(\.text).joined(), y.lines.map(\.text).joined()]); exit(0)
        } catch { give(up: explain(error)) }
    }
    dispatchMain()
default: break
}
once([
    "sources": { _ in
        var apps: [String: String] = [:]
        for one in soundings() { if let app = owner(of: one), let id = app.bundleIdentifier { apps[id] = app.localizedName ?? id } }
        return ["mics": Mic.list, "apps": apps.map { ["id": $0.key, "name": $0.value] }.sorted { $0["name"]! < $1["name"]! }]
    },
    "check": { _ in
        var wall = Wall()
        for n in 0..<10 { wall.add(1, at: 100 + Double(n)) }   // 连着听十秒
        for n in 0..<5 { wall.add(1, at: 200 + Double(n)) }    // 停了很久再听
        let one = { (a: Double, b: Double) in Said(id: "", from: a, to: b, text: "") }
        return [
            abs(wall.at(4.5) - 104.5) < 0.001, abs(wall.at(12) - 202) < 0.001,
            echoes("我们下周三把新版发出去", "那我们下周三把新版发出去吧。"), echoes("Let’s ship it on Friday", "let's ship it on friday then"),
            !echoes("好的", "好的好的"), !echoes("我觉得还要再测两天", "那我们下周三把新版发出去吧"),
            overlap(one(10, 12), one(13, 15)), !overlap(one(10, 12), one(15, 18)),
        ]
    },
])
