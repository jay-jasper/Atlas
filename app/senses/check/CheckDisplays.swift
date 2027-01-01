// 显示器：亮度怎么算、两个工具一起压暗谁走了才恢复、断了以后恢不恢复。屏和颜色表都是假的，不碰真的亮度，也不听按键。
import AppKit

private let near = { (a: Double, b: Double) in abs(a - b) < 0.0001 }

func checkLight() {
    typealias Level = LightRules.Level
    typealias Pair = LightRules.Pair
    let pair = Pair(inside: 0.5, outside: 0.8)
    var out: [String: Bool] = [:]
    out["一起到头"] = near(pair.outside(when: 1), 1) && near(pair.outside(when: 0), 0) && near(pair.outside(when: 0.5), 0.8)
    out["走几成"] = near(pair.outside(when: 0.75), 0.9) && near(pair.outside(when: 0.25), 0.4)
    let (top, floor) = (Pair(inside: 1, outside: 0.6), Pair(inside: 0, outside: 0.3))
    out["本来就在头上"] = near(top.outside(when: 1), 0.6) && near(top.outside(when: 0.5), 0.3) && near(floor.outside(when: 0), 0.3) && near(floor.outside(when: 1), 1)
    let moves = { (a: Double, b: Double) in LightRules.worthMoving(from: a, to: b) }
    out["小动静不管"] = !moves(0.5, 0.51) && moves(0.5, 0.53) && moves(0.99, 1) && !moves(1, 1)
    out["一格"] = near(LightRules.stepped(0.5, up: true, fine: false), 0.5625) && LightRules.stepped(0.99, up: true, fine: false) == 1 && LightRules.stepped(0.01, up: false, fine: true) == 0

    let one = [(key: "a", name: "DELL U2723QE")], two = one + [(key: "b", name: "LG HDR 4K")], same = [(key: "a", name: "LG"), (key: "b", name: "LG")]
    let speaker = { (device: String, all: [(key: String, name: String)]) in LightRules.speaker(device: device, onDisplay: true, systemCan: false, all) }
    out["只有一块就是它"] = speaker("HDMI", one) == "a"
    out["按名字认"] = speaker("LG HDR 4K", two) == "b"
    out["分不清就不动"] = speaker("HDMI", two) == nil && speaker("LG", same) == nil && speaker("x", []) == nil
    out["该系统管的"] = LightRules.speaker(device: "DELL U2723QE", onDisplay: true, systemCan: true, one) == nil && LightRules.speaker(device: "MacBook Pro", onDisplay: false, systemCan: false, one) == nil

    let (ins, ext) = (LightRules.Ground.inside, LightRules.Ground.outside)
    let step = { (now: Level, up: Bool, ground: LightRules.Ground) in LightRules.stepped(now, up: up, fine: false, ground, soft: false) }
    var walk = [Level(light: 0.1, dark: 0)]
    for _ in 0..<12 { walk.append(step(walk.last!, false, ext)) }
    out["到底接着压"] = walk[1].light > 0 && walk[2] == Level(light: 0, dark: 0) && near(walk[3].dark, 0.125) && walk.last == Level(light: 0, dark: 1)
    for _ in 0..<8 { walk.append(step(walk.last!, true, ext)) }
    out["先收压暗再变亮"] = walk.last == Level(light: 0, dark: 0) && near(step(walk.last!, true, ext).light, 0.0625)
    out["内建屏不灭灯"] = near(step(Level(light: 0.12, dark: 0), false, ins).light, 0.0625) && step(Level(light: 0, dark: 0), false, ins) == Level(light: 0, dark: 0) && near(step(Level(light: 0.07, dark: 0), false, ins).dark, 0.125)
    let odd = [-9, 0, 0.5, 1, 9, Double.nan, .infinity]
    let (hard, soft) = ({ (dark: Double) in LightRules.shade(Level(light: 0, dark: dark), soft: false) }, { (light: Double) in LightRules.shade(Level(light: light, dark: 0), soft: true) })
    out["再低也看得见"] = odd.allSatisfy { hard($0) >= LightRules.deepest && soft($0) >= LightRules.softest } && hard(0) == 1 && soft(1) == 1
    out["亮了就不压"] = LightRules.settled(Level(light: 0.5, dark: 1), ext).dark == 0 && LightRules.settled(Level(light: 0, dark: 1), ext).dark == 1 && LightRules.settled(Level(light: 0.1, dark: 0.5), ins).dark == 0.5
    out["马上恢复"] = LightRules.rescued(Level(light: 0, dark: 1), soft: false) == Level(light: 0.25, dark: 0) && LightRules.rescued(Level(light: 0.1, dark: 0), soft: true) == Level(light: 1, dark: 0)
    out["没压过的不动"] = LightRules.rescued(Level(light: 0.1, dark: 0), soft: false) == Level(light: 0.1, dark: 0)
    out["少了屏"] = LightRules.lost(["a", "b"], ["a"]) && !LightRules.lost(["a"], ["a", "b"]) && !LightRules.lost(["a"], ["a"]) && LightRules.lost(["a"], ["b"])

    var reply: [UInt8] = [0x6E, 0x88, 0x02, 0, 0x10, 0, 0, 100, 0, 40]
    reply.append(reply.reduce(0x50) { $0 ^ $1 })
    let read = Channel.parse(reply, 0x10)
    out["显示器的回话"] = read?.now == 40 && read?.most == 100 && Channel.parse(reply, 0x12) == nil && Channel.parse(Array(reply.dropLast()) + [0], 0x10) == nil && Channel.parse([], 0x10) == nil
    for (name, ok) in out { expect("显示器：\(name)", ok) }
}

func checkDisplays(_ place: String) throws {
    let folder = URL(fileURLWithPath: place)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    /// 每块屏的画面乘上了多少；恢复过几次。
    var (parts, cleared, reads) = ([UInt32: Double](), 0, 0)
    Dim.levers = .init(read: { _ in reads += 1; return [[0, 1], [0, 1], [0, 1]] }, write: { parts[$0] = $2 }, clear: { parts = [:]; cleared += 1 })
    DisplayDesk.levers = ({ ["x", "y"].enumerated().map { Display(id: 900_001 + UInt32($0), key: $1, name: $1, inside: false) } }, { $0.values["light"] = 1 })
    let notes = { ((try? FileManager.default.contentsOfDirectory(atPath: place)) ?? []).sorted() }
    let wait = { (seconds: Double) in RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
    let job = { (id: Int, tool: String) in Job(id, ["tool": tool, "data": ["note": "\(place)/\(tool).dim"]]) }
    let light = { (job: Job, value: Double) in job.onTell?(["do": "change", "all": ["x": ["light": value]]]) }
    /// 做一次的在后面的线程上做，主线程不能停着等。
    let once = { (work: @escaping () throws -> Any) -> Result<Any, Error> in
        var done: Result<Any, Error>?
        DispatchQueue.global().async { let all = Result { try work() }; DispatchQueue.main.async { done = all } }
        while done == nil { wait(0.01) }
        return done!
    }
    let code = { (result: Result<Any, Error>) -> String in if case let .failure(error) = result { codeOf(error) } else { "" } }
    let set = { (tool: String, key: String, values: [String: Any]) in once { try DisplayDesk.set(Job(90, ["tool": tool, "data": values.merging(["key": key]) { $1 }])) } }

    // 能力程序说的话先接到文件里，顺便看说了什么
    let heard = folder.deletingLastPathComponent().appendingPathComponent("displays.txt")
    FileManager.default.createFile(atPath: heard.path, contents: nil)
    let (screen, file) = (dup(1), Darwin.open(heard.path, O_WRONLY | O_APPEND))
    dup2(file, 1)
    defer { dup2(screen, 1); close(screen); close(file) }
    let said = { (id: Int) -> [[String: Any]] in
        let lines = (try? String(contentsOf: heard, encoding: .utf8))?.split(separator: "\n") ?? []
        return lines.compactMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }.filter { $0["id"] as? Int == id }
    }
    let lights = { (id: Int) -> [Double] in
        let all = (said(id).last?["say"] as? [String: Any])?["displays"] as? [[String: Any]] ?? []
        return all.compactMap { ($0["values"] as? [String: Double])?["light"] }
    }

    // 上次断在压着的时候
    FileManager.default.createFile(atPath: "\(place)/old.dim", contents: nil)
    let (a, b) = (job(1, "a.b"), job(2, "c.d"))
    try DisplayDesk.open(a)
    expect("显示器：上次没恢复的先恢复", cleared == 1 && notes().isEmpty)
    wait(0.1)
    try DisplayDesk.open(b)
    wait(0.1)
    expect("显示器：一开始说一遍", lights(1) == [1, 1] && lights(2) == [1, 1])
    light(a, 0.5)
    expect("显示器：压暗，先留记号", near(parts[900_001] ?? 0, 0.54) && notes() == ["a.b.dim"])
    expect("显示器：别人也知道了，自己不重复说", lights(2) == [0.5, 1] && lights(1) == [1, 1])
    light(b, 0.25)
    expect("显示器：后说的算，颜色表只读一次", near(parts[900_001] ?? 0, 0.31) && reads == 1)
    a.stop()
    expect("显示器：还有人要，先不恢复", near(parts[900_001] ?? 0, 0.31) && cleared == 1)
    b.stop()
    expect("显示器：都走了就恢复", parts.isEmpty && cleared == 2 && notes().isEmpty && !Dim.on)

    let (c, d) = (job(3, "a.b"), job(4, "c.d"))
    try DisplayDesk.open(c)
    try DisplayDesk.open(d)
    wait(0.1)
    light(c, 0.5)
    // 重新找一遍屏，压着的接着压；别的程序来还原也不动正压着的
    c.onTell?(["do": "look"])
    wait(0.1)
    Dim.recover(folder)
    expect("显示器：重新找屏，压暗接着算", near(parts[900_001] ?? 0, 0.54) && cleared == 2 && notes() == ["a.b.dim"])
    c.stop()
    expect("显示器：只是看着的不算在用", parts.isEmpty && cleared == 3 && lights(4) == [1, 1])

    expect("显示器：没开着不能压暗", code(set("a.b", "x", ["light": 0.5])) == "failed:displays.open" && parts.isEmpty)
    expect("显示器：没有这块屏", code(set("c.d", "z", ["light": 0.5])) == "gone:display")
    expect("显示器：这块屏没有的", code(set("c.d", "x", ["contrast": 0.5])) == "unsupported:displays.contrast" && code(set("c.d", "x", [:])) == "failed:displays.values")
    let done = try set("c.d", "x", ["light": 0.5]).get() as? [String: Any]
    expect("显示器：开着就能压，答现在的样子", near((done?["values"] as? [String: Double])?["light"] ?? 0, 0.5) && near(parts[900_001] ?? 0, 0.54))
    d.stop()
    expect("显示器：做一次的也跟着恢复", parts.isEmpty && !Dim.on && notes().isEmpty)
    let list = try once { try DisplayDesk.list(Job(91, [:])) }.get() as? [[String: Any]]
    expect("显示器：没人开着也列得出", list?.count == 2 && list?.first?["how"] as? String == "soft")
    // 记不下来就不压
    let e = Job(5, ["tool": "a.b", "data": ["note": "/dev/null/x/a.dim"]])
    try DisplayDesk.open(e)
    wait(0.1)
    light(e, 0.5)
    expect("显示器：记不下来就不压", parts.isEmpty && !Dim.on)
    e.stop()
}
