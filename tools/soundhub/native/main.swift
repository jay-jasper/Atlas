import AppKit
import AVFoundation
import CoreAudio

struct Way { let scope: AudioObjectPropertyScope, usual: AudioObjectPropertySelector, name: String }
let ways = ["out": Way(scope: kAudioObjectPropertyScopeOutput, usual: kAudioHardwarePropertyDefaultOutputDevice, name: "out"), "in": Way(scope: kAudioObjectPropertyScopeInput, usual: kAudioHardwarePropertyDefaultInputDevice, name: "in")]
let loud = AudioObjectPropertySelector(kAudioHardwareServiceDeviceProperty_VirtualMainVolume)

func uid(_ id: AudioObjectID) -> String { Property(id, kAudioDevicePropertyDeviceUID).text ?? "" }
func devices(_ way: Way) -> [AudioObjectID] {
    Property(audioSystem, kAudioHardwarePropertyDevices).list(AudioObjectID(0)).filter { id in
        // 应用音量、录音临时拼出来的设备都叫 Atlas，不给用户看
        !Property(id, kAudioDevicePropertyStreams, way.scope).list(AudioObjectID(0)).isEmpty && Property(id, kAudioDevicePropertyIsHidden).read(UInt32(0)) != 1 && Property(id, kAudioObjectPropertyName).text != "Atlas"
    }
}
func usual(_ way: Way) -> AudioObjectID { Property(audioSystem, way.usual).read(AudioObjectID(0)) ?? 0 }
func kind(_ id: AudioObjectID) -> String {
    switch Property(id, kAudioDevicePropertyTransportType).read(UInt32(0)) ?? 0 {
    case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE: return "bluetooth"
    case kAudioDeviceTransportTypeBuiltIn: return "built-in"
    case kAudioDeviceTransportTypeUSB: return "usb"
    case kAudioDeviceTransportTypeHDMI, kAudioDeviceTransportTypeDisplayPort: return "display"
    case kAudioDeviceTransportTypeAirPlay: return "airplay"
    // 几台拼成的，不能再拿来单独放一个应用的声音
    case kAudioDeviceTransportTypeAggregate: return "aggregate"
    default: return "other"
    }
}
/// 没有静音开关的，把音量拧到 0，记下原来是多少。
var before: [String: Float32] = [:]
func muted(_ id: AudioObjectID, _ way: Way) -> Bool {
    if let m = Property(id, kAudioDevicePropertyMute, way.scope).read(UInt32(0)) { return m != 0 }
    return Property(id, loud, way.scope).read(Float32(0)) == 0
}
@discardableResult func mute(_ id: AudioObjectID, _ way: Way, _ on: Bool) -> Bool {
    let flag = Property(id, kAudioDevicePropertyMute, way.scope)
    if flag.exists, flag.writable { return flag.write(UInt32(on ? 1 : 0)) }
    let volume = Property(id, loud, way.scope)
    guard volume.writable, let now = volume.read(Float32(0)) else { return false }
    if on { if now > 0 { before[uid(id)] = now }; return volume.write(Float32(0)) }
    return now > 0 || volume.write(before[uid(id)] ?? 0.7)
}
func show() -> [String: Any] {
    var out: [String: Any] = [:]
    for way in ways.values {
        let now = usual(way)
        out[way.name] = devices(way).map { id -> [String: Any] in
            let volume = Property(id, loud, way.scope)
            var one: [String: Any] = ["id": uid(id), "name": Property(id, kAudioObjectPropertyName).text ?? "", "kind": kind(id), "now": id == now, "muted": muted(id, way), "canMute": Property(id, kAudioDevicePropertyMute, way.scope).writable || volume.writable]
            if volume.writable, let v = volume.read(Float32(0)) { one["volume"] = Double(v) }
            return one
        }
    }
    return out
}
if CommandLine.arguments.dropFirst().first == "show" { tell(show()); exit(0) }
if CommandLine.arguments.dropFirst().first == "check" { tell(checkSofter()); exit(0) }

var order: [String: [String]] = ["out": [], "in": []]
/// 不管谁来抢，输入一直用这个。
var lock = ""
/// 耳机断开时外放压到多少，不写就是不压。
var soft: Double?
var softer = Softer()
/// 设备或默认设备变了就看一眼。关着也看，打开时才知道原来从哪放。
func soften() {
    let way = ways["out"]!
    let id = usual(way)
    guard softer.see(spot(id), here: Set(devices(way).map(uid)), at: ProcessInfo.processInfo.systemUptime) else { return }
    let volume = Property(id, loud, way.scope)
    guard volume.writable, let now = volume.read(Float32(0)), let next = softened(now, to: soft) else { return }
    volume.write(next)
}
var (watched, waiting) = (Set<AudioObjectID>(), false)
var present: [String: Set<String>] = [:]
/// 我们自己刚换的，不当成用户换的。
func use(_ id: AudioObjectID, _ way: Way) { if usual(way) != id { Property(audioSystem, way.usual).write(id) } }
func find(_ uid: String, _ way: Way) -> AudioObjectID? { devices(way).first { Tool.uid($0) == uid } }
/// 设备多了或少了：按排好的顺序挑在的第一个。平时用户自己换的不动。
func arrange() {
    for way in ways.values {
        let here = Set(devices(way).map(uid))
        defer { present[way.name] = here }
        guard let was = present[way.name], was != here, let best = order[way.name]?.first(where: here.contains) else { continue }
        // 新来的比现在用的靠后，就还用现在的；现在用的拔掉了，换成排最前的
        if let id = find(best, way) { use(id, way) }
    }
    hold()
}
func hold() { if !lock.isEmpty, let id = find(lock, ways["in"]!) { use(id, ways["in"]!) } }
func refresh() {
    guard !waiting else { return }
    waiting = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { waiting = false; watch(); tell(["devices": show()]) }
}
func watch() {
    for way in ways.values { for id in devices(way) where watched.insert(id).inserted {
        for w in ways.values { for selector in [loud, kAudioDevicePropertyMute] { let p = Property(id, selector, w.scope); if p.exists { p.watch(refresh) } } }
        // 耳机孔和喇叭是同一台设备的，拔了只有它会变
        let source = Property(id, kAudioDevicePropertyDataSource, kAudioObjectPropertyScopeOutput)
        if source.exists { source.watch(soften) }
    } }
}
Property(audioSystem, kAudioHardwarePropertyDevices).watch {
    // 蓝牙耳机连上以后，系统隔一会儿才把默认换过去，换完再看一次
    arrange()
    soften()
    for wait in [0.6, 2.0] { DispatchQueue.main.asyncAfter(deadline: .now() + wait) { hold(); refresh() } }
}
for way in ways.values { Property(audioSystem, way.usual).watch { if way.name == "in" { hold() } else { soften() }; refresh() } }
startMixer()
soften()
watch()
listen { d in
    mixer(d)
    // 只说应用的事，设备没变
    if d["wants"] != nil && d.count == 1 { return }
    if let o = d["order"] as? [String: [String]] { order = o; if present.isEmpty { for way in ways.values { present[way.name] = Set(devices(way).map(uid)) } } }
    if let to = d["soft"] as? Double { soft = to < 0 ? nil : to }
    if let id = d["lock"] as? String { lock = id; hold() }
    if let name = d["way"] as? String, let way = ways[name], let id = find(d["id"] as? String ?? "", way) {
        if d["use"] != nil { if name == "in", !lock.isEmpty { lock = uid(id); tell(["lock": lock]) }; use(id, way) }
        if let v = d["volume"] as? Double { Property(id, loud, way.scope).write(Float32(min(max(v, 0), 1))); if v > 0 { mute(id, way, false) } }
        if let m = d["mute"] as? Bool { mute(id, way, m) }
    }
    if d["mic"] != nil {
        // 哪个应用用的都不一定是默认的，全部一起关
        let way = ways["in"]!
        let all = devices(way)
        let on = !all.allSatisfy { muted($0, way) || !(Property($0, kAudioDevicePropertyMute, way.scope).writable || Property($0, loud, way.scope).writable) }
        let done = all.filter { mute($0, way, on) }
        tell(["mic": on, "some": done.count < all.count])
        NSSound(named: on ? "Tink" : "Pop")?.play()
    }
    refresh()
}
// 意外退出、重新启动以后什么都不知道，让工具把设置再说一遍
tell(["ready": true])
stay()
