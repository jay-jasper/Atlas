import AppKit
import AVFoundation

let folder = Bundle.main.executableURL!.resolvingSymlinksInPath().deletingLastPathComponent().appendingPathComponent("../../assets/sounds").standardizedFileURL
/// 键盘上从上往下第几排，录音是一排一种。
let rows: [Set<Int64>] = [
    [53, 122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 50, 18, 19, 20, 21, 23, 22, 26, 28, 25, 29, 27, 24],
    [48, 12, 13, 14, 15, 17, 16, 32, 34, 31, 35, 33, 30, 42],
    [57, 0, 1, 2, 3, 5, 4, 38, 40, 37, 41, 39],
    [56, 6, 7, 8, 9, 11, 45, 46, 43, 47, 44, 60],
]
func name(_ key: Int64, down: Bool) -> String {
    switch key {
    case 49: return "SPACE"
    case 36, 76: return "ENTER"
    case 51, 117: return "BACKSPACE"
    default: return down ? "GENERIC_R\(rows.firstIndex { $0.contains(key) } ?? 4)" : "GENERIC"
    }
}
final class Keyboard {
    private let engine = AVAudioEngine()
    private var players: [AVAudioPlayerNode] = []
    private var next = 0
    private var sounds: [String: AVAudioPCMBuffer] = [:]
    private var pack = ""
    private var last = Date()
    var (volume, release): (Float, Bool) = (0.6, true)
    init() {
        let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 2)!
        for _ in 0..<16 { let p = AVAudioPlayerNode(); engine.attach(p); engine.connect(p, to: engine.mainMixerNode, format: format); players.append(p) }
        // 换了耳机以后引擎会停，下次按键再开
        NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in self?.engine.stop() }
        Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
            // 一分钟没打字就放开声音设备，不费电
            if let self, engine.isRunning, Date().timeIntervalSince(last) > 60 { engine.stop() }
        }
    }
    func load(_ name: String) throws {
        guard name != pack else { return }
        var all: [String: AVAudioPCMBuffer] = [:]
        let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 2)!
        for part in ["press", "release"] {
            let place = folder.appendingPathComponent(name).appendingPathComponent(part)
            for url in try FileManager.default.contentsOfDirectory(at: place, includingPropertiesForKeys: nil) where url.pathExtension == "mp3" {
                let file = try AVAudioFile(forReading: url)
                guard let raw = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)) else { continue }
                try file.read(into: raw)
                let one = raw.floatChannelData![0]
                // MP3 开头有一小段空白，去掉才跟手
                let start = (0..<Int(raw.frameLength)).first { abs(one[$0]) > 0.01 }.map { max(0, $0 - 20) } ?? 0
                let count = Int(raw.frameLength) - start
                guard count > 0, let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)) else { continue }
                out.frameLength = AVAudioFrameCount(count)
                for c in 0..<2 { let from = raw.floatChannelData![min(c, Int(raw.format.channelCount) - 1)]; for n in 0..<count { out.floatChannelData![c][n] = from[start + n] } }
                all["\(part)/\(url.deletingPathExtension().lastPathComponent)"] = out
            }
        }
        (sounds, pack) = (all, name)
    }
    var ready: Int { sounds.count }
    func play(_ key: Int64, down: Bool) {
        guard down || release, let sound = sounds["\(down ? "press" : "release")/\(name(key, down: down))"] ?? sounds[down ? "press/GENERIC_R4" : "release/GENERIC"] else { return }
        last = Date()
        if !engine.isRunning {
            if let unit = engine.outputNode.audioUnit { var frames = UInt32(128); AudioUnitSetProperty(unit, kAudioDevicePropertyBufferFrameSize, kAudioUnitScope_Global, 0, &frames, 4) }
            guard (try? engine.start()) != nil else { return }
        }
        let player = players[next]
        next = (next + 1) % players.count
        // 每次大小差一点点，听着不像同一个录音
        player.volume = volume * Float.random(in: 0.85...1)
        player.scheduleBuffer(sound, at: nil, options: .interrupts)
        player.play()
    }
}
if CommandLine.arguments.dropFirst().first == "check" {
    let packs = try! FileManager.default.contentsOfDirectory(atPath: folder.path).filter { !$0.contains(".") }.sorted()
    tell(packs.map { pack in let k = Keyboard(); try! k.load(pack); return "\(pack) \(k.ready)" })
    exit(0)
}
let keyboard = Keyboard()
var held = Set<Int64>()
var tap: CFMachPort?
/// 只听不拦，所以只要"输入监控"。不记按了什么，密码框里系统也不会告诉我们。
func open() -> Bool {
    if tap != nil { return true }
    let mask = CGEventMask(1 << CGEventType.keyDown.rawValue | 1 << CGEventType.keyUp.rawValue | 1 << CGEventType.flagsChanged.rawValue)
    tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly, eventsOfInterest: mask, callback: { _, type, event, _ in
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { if let tap { CGEvent.tapEnable(tap: tap, enable: true) }; return nil }
        let key = event.getIntegerValueField(.keyboardEventKeycode)
        var down = type == .keyDown
        if type == .flagsChanged { down = !held.contains(key) }
        // 按住不放只响一声
        if down { if held.insert(key).inserted { keyboard.play(key, down: true) } } else if held.remove(key) != nil { keyboard.play(key, down: false) }
        return nil
    }, userInfo: nil)
    guard let tap else { return false }
    CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
    return true
}
var on = false
func allow() {
    guard on else { return }
    if CGPreflightListenEventAccess(), open() { if let tap { CGEvent.tapEnable(tap: tap, enable: true) }; return tell(["ready": true]) }
    CGRequestListenEventAccess()
    tell(["need": true])
    // 用户在系统设置里打开以后自己接上
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { if on, CGPreflightListenEventAccess() { allow() } else if on { waitForAccess() } }
}
func waitForAccess() { DispatchQueue.main.asyncAfter(deadline: .now() + 3) { if on { CGPreflightListenEventAccess() ? allow() : waitForAccess() } } }
listen { d in
    do { try keyboard.load(d["pack"] as? String ?? "mxbrown") } catch { tell(["problem": explain(error)]) }
    keyboard.volume = Float((d["volume"] as? NSNumber)?.doubleValue ?? 0.6)
    keyboard.release = d["release"] as? Bool ?? true
    let was = on
    on = d["on"] as? Bool ?? false
    if on, !was { allow() } else if !on, let tap { CGEvent.tapEnable(tap: tap, enable: false); held = [] }
    // 换了音色让他听一下
    if d["sample"] != nil { keyboard.play(0, down: true); DispatchQueue.main.asyncAfter(deadline: .now() + 0.09) { keyboard.play(0, down: false) } }
}
stay()
