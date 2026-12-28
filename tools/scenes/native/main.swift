import AppKit
import AudioToolbox
import CoreAudio

struct Condition: Codable { var kind: String; var apps: [String]?; var on: Bool?; var network: String?; var networkName: String?; var from: String?; var to: String?; var days: String? }
struct Scene: Codable { var id: String; var name: String; var on: Bool; var any: Bool; var conditions: [Condition]; var set: [String: String]; var open: [String]; var close: Bool }
/// 现在的场景改了什么，原来是什么。写在硬盘上，Atlas 中途没了也还原得了。
struct State: Codable { var scene = "", was: [String: String] = [:], put: [String: String] = [:], opened: [String] = [], close = false, asked: [String: String] = [:] }

// MARK: 能改的东西，值都写成文字

func speaker() -> Property? {
    let device = Property(audioSystem, kAudioHardwarePropertyDefaultOutputDevice).read(AudioObjectID(0)) ?? 0
    let volume = Property(device, AudioObjectPropertySelector(kAudioHardwareServiceDeviceProperty_VirtualMainVolume), kAudioObjectPropertyScopeOutput)
    return volume.writable ? volume : nil
}
func read(_ key: String) -> String? {
    if key == "volume" { return speaker()?.read(Float32(0)).map { "\(Int(($0 * 100).rounded()))" } }
    if key == "wallpaper" {
        let all = NSScreen.screens.compactMap { NSWorkspace.shared.desktopImageURL(for: $0)?.path }
        // 动态墙纸、每天换的，换掉以后就回不去了，当成读不到
        var folder: ObjCBool = false
        guard all.count == NSScreen.screens.count, all.allSatisfy({ FileManager.default.fileExists(atPath: $0, isDirectory: &folder) && !folder.boolValue && !$0.hasSuffix(".madesktop") && !$0.hasPrefix("/System/Library/CoreServices/") }) else { return nil }
        return all.joined(separator: "\n")
    }
    return switches.first { $0.id == key }?.read().map { $0 ? "on" : "off" }
}
func write(_ key: String, _ value: String) throws {
    if key == "volume" { speaker()?.write(Float32(min(max(Int(value) ?? 50, 0), 100)) / 100); return }
    if key == "wallpaper" {
        let all = value.split(separator: "\n").map(String.init)
        for (n, screen) in NSScreen.screens.enumerated() { if let path = all.indices.contains(n) ? all[n] : all.first { try NSWorkspace.shared.setDesktopImageURL(URL(fileURLWithPath: path), for: screen) } }
        return
    }
    try change(try one(key), to: value == "on")
}
func title(_ key: String) -> String { key == "volume" ? say("音量", "Volume") : key == "wallpaper" ? say("墙纸", "Wallpaper") : switches.first { $0.id == key }.map { say($0.zh, $0.en) } ?? key }
func same(_ key: String, _ a: String?, _ b: String?) -> Bool { key == "volume" ? abs((a.flatMap(Int.init) ?? -9) - (b.flatMap(Int.init) ?? -99)) <= 1 : a == b }

/// 从一个场景到下一个（没有就是空的）要改什么。只还原没被人动过的：现在的值还是我们设的那个。
func plan(_ state: State, _ next: [String: String], now: (String) -> String?) -> (change: [String: String], was: [String: String], skipped: [String]) {
    var (change, was, skipped): ([String: String], [String: String], [String]) = ([:], [:], [])
    for (key, old) in state.was where next[key] == nil {
        if same(key, now(key), state.put[key]) { if !same(key, old, state.put[key]) { change[key] = old } } else { skipped.append(key) }
    }
    for (key, value) in next {
        guard let current = now(key) else { skipped.append(key); continue }
        // 上个场景也改了这一项、没被动过，原来的样子就接着传下去
        was[key] = state.was[key].flatMap { same(key, current, state.put[key]) ? $0 : nil } ?? current
        if !same(key, current, value) { change[key] = value }
    }
    return (change, was, skipped)
}

let file = dataFolder.appendingPathComponent("state.json")
final class Director {
    var scenes: [Scene] = []
    /// 空的是自动；`none` 是不要场景；别的是用户挑的那个。
    var manual = ""
    private var state = (try? JSONDecoder().decode(State.self, from: Data(contentsOf: file))) ?? State()
    private var (net, wait): (String?, DispatchWorkItem?) = (nil, nil)
    private var said = Data()
    private var watch: Watch?
    init() {
        watch = Watch { [weak self] what, _ in if what == "network" { self?.findNetwork() } else { self?.soon() } }
        Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in self?.soon(0) }
        findNetwork()
    }
    private func findNetwork() { DispatchQueue.global().async { let now = network(); DispatchQueue.main.async { self.net = now; self.soon() } } }
    /// 等两秒稳下来再换，切应用时不来回跳。
    func soon(_ seconds: Double = 2) {
        wait?.cancel()
        let job = DispatchWorkItem { [weak self] in self?.look() }
        wait = job
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: job)
    }
    /// 对上了就说为什么。
    private func why(_ c: Condition) -> String? {
        let name = { (id: String) in NSWorkspace.shared.urlForApplication(withBundleIdentifier: id).map(appTitle) ?? id }
        switch c.kind {
        case "front": return c.apps?.first { $0 == front.id }.map { say("正在用 \(name($0))", "\(name($0)) is in front") }
        case "running": return c.apps?.first { !NSRunningApplication.runningApplications(withBundleIdentifier: $0).isEmpty }.map { say("\(name($0)) 开着", "\(name($0)) is running") }
        case "display": let on = externalDisplays() > 0; return on == (c.on ?? true) ? on ? say("接着外接显示器", "an external display is connected") : say("没接外接显示器", "no external display is connected") : nil
        case "power": let on = power().plugged; return on == (c.on ?? true) ? on ? say("插着电源", "power is plugged in") : say("用着电池", "running on battery") : nil
        case "network": return net != nil && net == c.network ? say("连着 \(c.networkName ?? "")", "on \(c.networkName ?? "this network")") : nil
        case "time": return fits(c.days ?? "all", from: c.from ?? "", to: c.to ?? "", Date()) ? say("现在在 \(c.from!) 到 \(c.to!) 之间", "it’s between \(c.from!) and \(c.to!)") : nil
        default: return nil
        }
    }
    private func pick() -> (Scene, [String])? {
        if manual == "none" { return nil }
        if !manual.isEmpty, let one = scenes.first(where: { $0.id == manual }) { return (one, [say("你自己选的", "you chose it")]) }
        for scene in scenes where scene.on && !scene.conditions.isEmpty {
            let reasons = scene.conditions.map(why)
            if scene.any ? reasons.contains(where: { $0 != nil }) : reasons.allSatisfy({ $0 != nil }) { return (scene, reasons.compactMap { $0 }) }
        }
        return nil
    }
    func look() {
        let found = pick()
        let id = found?.0.id ?? ""
        var (did, failed): ([String], [String]) = ([], [])
        if id != state.scene || !same(found?.0) { (did, failed) = move(to: found?.0) }
        let message: [String: Any] = ["now": ["id": id, "why": found?.1 ?? [], "manual": manual] as [String: Any]]
        if !did.isEmpty || !failed.isEmpty { tell(["did": did, "failed": failed, "scene": id]) }
        let data = (try? JSONSerialization.data(withJSONObject: message, options: .sortedKeys)) ?? Data()
        if data != said { said = data; tell(message) }
    }
    /// 场景没换，但是内容改过了。
    private func same(_ scene: Scene?) -> Bool { scene.map { $0.set == state.asked } ?? true }
    private func move(to scene: Scene?) -> ([String], [String]) {
        let (change, was, skipped) = plan(state, scene?.set ?? [:], now: read)
        var (did, failed): ([String], [String]) = ([], [])
        var next = State(scene: scene?.id ?? "", was: was, put: scene?.set.filter { was[$0.key] != nil } ?? [:], opened: [], close: scene?.close ?? false, asked: scene?.set ?? [:])
        // 先记下来再动手：中途断了也知道原来是什么
        save(next)
        for (key, value) in change.sorted(by: { $0.key < $1.key }) {
            do { try write(key, value); did.append(title(key)) } catch { failed.append(explain(error)); next.was[key] = nil; next.put[key] = nil }
        }
        for key in skipped where scene?.set[key] != nil { failed.append(key == "wallpaper" ? say("现在用的是动态墙纸，换了就回不去，所以没换", "Your wallpaper is dynamic and couldn’t be restored later, so it was left alone") : say("读不到“\(title(key))”，没动它", "Couldn’t read \(title(key)), so it was left alone")) }
        if state.close { for app in state.opened where !(scene?.open.contains(app) ?? false) { NSRunningApplication.runningApplications(withBundleIdentifier: app).forEach { $0.terminate() } } }
        for app in scene?.open ?? [] {
            // 本来就开着的不算我们打开的，离开时不关它
            guard NSRunningApplication.runningApplications(withBundleIdentifier: app).isEmpty else { if state.opened.contains(app) { next.opened.append(app) }; continue }
            guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: app) else { failed.append(say("没装 \(app)", "\(app) isn’t installed")); continue }
            let quietly = NSWorkspace.OpenConfiguration()
            quietly.activates = false
            NSWorkspace.shared.openApplication(at: url, configuration: quietly)
            next.opened.append(app)
        }
        save(next)
        return (did, failed)
    }
    private func save(_ next: State) { state = next; do { try JSONEncoder().encode(next).write(to: file, options: .atomic) } catch { tell(["problem": explain(error)]) } }
}

if CommandLine.arguments.dropFirst().first == "stay" {
    let director = Director()
    listen { d in
        if let all = d["scenes"], let data = try? JSONSerialization.data(withJSONObject: all), let scenes = try? JSONDecoder().decode([Scene].self, from: data) { director.scenes = scenes }
        if let manual = d["manual"] as? String { director.manual = manual }
        director.look()
        if d["bye"] != nil { tell(["bye": true]) }
    }
    stay()
}
once([
    "apps": { _ in appList() },
    "network": { _ in network() ?? "" },
    "keys": { _ in switches.filter { !["wifi", "bluetooth"].contains($0.id) }.compactMap { s in s.read().map { _ in ["id": s.id, "name": say(s.zh, s.en)] } } },
    "check": { _ in
        // 原来浅色、音量 50。工作场景设深色和音量 20；期间用户把音量改成 35；再到夜里场景设深色和台前调度；最后离开
        var now = ["dark": "off", "volume": "50", "stage": "off"]
        var state = State()
        var out: [[String: String]] = []
        for next in [["dark": "on", "volume": "20"], ["dark": "on", "stage": "on"], [:]] as [[String: String]] {
            if next["stage"] != nil { now["volume"] = "35" }
            let made = plan(state, next) { now[$0] }
            now.merge(made.change) { $1 }
            state = State(scene: "x", was: made.was, put: next)
            out.append(now)
        }
        return out
    },
])
