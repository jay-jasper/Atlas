// 声音设备和各应用的音量。没调过的应用完全不碰；第一次真的去调，系统才会问要不要让 Atlas 听系统的声音。
// 每个工具在自己的 `atlas-senses` 里跑（`works.rs` 的 `APART`），它一没，系统自己把声音还原。
import AppKit
import AVFoundation
import CoreAudio

// MARK: 设备

struct Way {
    let scope: AudioObjectPropertyScope, usual: AudioObjectPropertySelector, name: String
    static let out = Way(scope: kAudioObjectPropertyScopeOutput, usual: kAudioHardwarePropertyDefaultOutputDevice, name: "out")
    static let into = Way(scope: kAudioObjectPropertyScopeInput, usual: kAudioHardwarePropertyDefaultInputDevice, name: "in")
    static let all = [out, into]
}
private let loud = AudioObjectPropertySelector(kAudioHardwareServiceDeviceProperty_VirtualMainVolume)

private func uid(_ id: AudioObjectID) -> String { Property(id, kAudioDevicePropertyDeviceUID).text ?? "" }
private func devices(_ way: Way) -> [AudioObjectID] {
    Property(audioSystem, kAudioHardwarePropertyDevices).list(AudioObjectID(0)).filter { id in
        // 应用音量、录音临时拼出来的设备都叫 Atlas，不给用户看
        !Property(id, kAudioDevicePropertyStreams, way.scope).list(AudioObjectID(0)).isEmpty && Property(id, kAudioDevicePropertyIsHidden).read(UInt32(0)) != 1 && Property(id, kAudioObjectPropertyName).text != "Atlas"
    }
}
private func usual(_ way: Way) -> AudioObjectID { Property(audioSystem, way.usual).read(AudioObjectID(0)) ?? 0 }
private func find(_ name: String, _ way: Way) -> AudioObjectID? { devices(way).first { uid($0) == name } }
/// 我们自己刚换的，不当成用户换的。
private func use(_ id: AudioObjectID, _ way: Way) { if usual(way) != id { Property(audioSystem, way.usual).write(id) } }
private func kind(_ id: AudioObjectID) -> String {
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
private var before: [String: Float32] = [:]
private func muted(_ id: AudioObjectID, _ way: Way) -> Bool {
    if let m = Property(id, kAudioDevicePropertyMute, way.scope).read(UInt32(0)) { return m != 0 }
    return Property(id, loud, way.scope).read(Float32(0)) == 0
}
private func canMute(_ id: AudioObjectID, _ way: Way) -> Bool { Property(id, kAudioDevicePropertyMute, way.scope).writable || Property(id, loud, way.scope).writable }
@discardableResult private func mute(_ id: AudioObjectID, _ way: Way, _ on: Bool) -> Bool {
    let flag = Property(id, kAudioDevicePropertyMute, way.scope)
    if flag.exists, flag.writable { return flag.write(UInt32(on ? 1 : 0)) }
    let volume = Property(id, loud, way.scope)
    guard volume.writable, let now = volume.read(Float32(0)) else { return false }
    if on { if now > 0 { before[uid(id)] = now }; return volume.write(Float32(0)) }
    return now > 0 || volume.write(before[uid(id)] ?? 0.7)
}
private func shown() -> [String: Any] {
    var out: [String: Any] = [:]
    for way in Way.all {
        let now = usual(way)
        out[way.name] = devices(way).map { id -> [String: Any] in
            let volume = Property(id, loud, way.scope)
            var one: [String: Any] = ["id": uid(id), "name": Property(id, kAudioObjectPropertyName).text ?? "", "kind": kind(id), "now": id == now, "muted": muted(id, way), "canMute": canMute(id, way)]
            if volume.writable, let v = volume.read(Float32(0)) { one["volume"] = Double(v) }
            return one
        }
    }
    return out
}
func setDevice(_ job: Job) throws -> Any {
    guard let way = Way.all.first(where: { $0.name == job.data["way"] as? String }) else { throw Trouble("failed:way") }
    let name = try job.text("id")
    return try DispatchQueue.main.sync {
        guard let id = find(name, way) else { throw Trouble("gone:\(name)") }
        if job.data["use"] as? Bool == true { DeviceWatch.moved(way, name); use(id, way) }
        if let v = job.data["volume"] as? Double { Property(id, loud, way.scope).write(Float32(min(max(v, 0), 1))); if v > 0 { mute(id, way, false) } }
        if let m = job.data["mute"] as? Bool { mute(id, way, m) }
        DeviceWatch.refresh()
        return true
    }
}
/// 哪个应用用的都不一定是默认的，全部一起关；都关着就全部打开。
func muteMics() -> Any {
    DispatchQueue.main.sync {
        let all = devices(.into)
        let on = !all.allSatisfy { muted($0, .into) || !canMute($0, .into) }
        let done = all.filter { mute($0, .into, on) }
        DeviceWatch.refresh()
        return ["muted": on, "some": done.count < all.count]
    }
}

/// 设备一有变化就说一遍；按用户排的先后换，固定用的麦克风抢回来，耳机断开时把外放压低。
final class DeviceWatch {
    private static var all: [DeviceWatch] = []
    private let job: Job
    private var order: [String: [String]] = [:]
    /// 不管谁来抢，输入一直用这个。
    private var lock = ""
    /// 耳机断开时外放压到多少，不写就是不压。
    private var soft: Double?
    private var softer = Softer()
    private var present: [String: Set<String>] = [:]
    private var watched = Set<AudioObjectID>()
    private var watching: [() -> Void] = []
    private var waiting = false

    static func open(_ job: Job) {
        let one = DeviceWatch(job)
        all.append(one)
        job.onTell = { one.take($0) }
        job.onStop = {
            all.removeAll { $0 === one }
            one.watching.forEach { $0() }
            one.watching = []
        }
        one.start()
    }
    static func refresh() { all.forEach { $0.refresh() } }
    /// 用户亲手换的麦克风：固定着别的，就改成固定它。
    static func moved(_ way: Way, _ name: String) {
        for one in all where way.name == "in" && !one.lock.isEmpty { one.lock = name; one.job.say(["lock": name]) }
    }
    private init(_ job: Job) { self.job = job }
    private func start() {
        for way in Way.all { present[way.name] = Set(devices(way).map(uid)) }
        watching.append(Property(audioSystem, kAudioHardwarePropertyDevices).watch { [weak self] in
            // 蓝牙耳机连上以后，系统隔一会儿才把默认换过去，换完再看一次
            self?.arrange()
            self?.soften()
            for wait in [0.6, 2.0] { DispatchQueue.main.asyncAfter(deadline: .now() + wait) { self?.hold(); self?.refresh() } }
        })
        for way in Way.all { watching.append(Property(audioSystem, way.usual).watch { [weak self] in if way.name == "in" { self?.hold() } else { self?.soften() }; self?.refresh() }) }
        soften()
        watch()
        job.say(["devices": shown()])
    }
    private func take(_ now: [String: Any]) {
        if let next = now["order"] as? [String: [String]] { order = next }
        if let next = now["soft"] as? Double { soft = next < 0 ? nil : next }
        if let next = now["lock"] as? String { lock = next; hold() }
        refresh()
    }
    /// 设备多了或少了：按排好的顺序挑在的第一个。平时用户自己换的不动。
    private func arrange() {
        for way in Way.all {
            let here = Set(devices(way).map(uid))
            defer { present[way.name] = here }
            guard let was = present[way.name], was != here, let best = order[way.name]?.first(where: here.contains) else { continue }
            // 新来的比现在用的靠后，就还用现在的；现在用的拔掉了，换成排最前的
            if let id = find(best, way) { use(id, way) }
        }
        hold()
    }
    private func hold() { if !job.stopped, !lock.isEmpty, let id = find(lock, .into) { use(id, .into) } }
    private func refresh() {
        guard !waiting, !job.stopped else { return }
        waiting = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { [weak self] in
            guard let self, !job.stopped else { return }
            waiting = false
            watch()
            job.say(["devices": shown()])
        }
    }
    private func watch() {
        let changed = { [weak self] in _ = self?.refresh() }
        for way in Way.all { for id in devices(way) where watched.insert(id).inserted {
            for w in Way.all { for selector in [loud, kAudioDevicePropertyMute] { let p = Property(id, selector, w.scope); if p.exists { watching.append(p.watch(changed)) } } }
            // 耳机孔和喇叭是同一台设备的，拔了只有它会变
            let source = Property(id, kAudioDevicePropertyDataSource, kAudioObjectPropertyScopeOutput)
            if source.exists { watching.append(source.watch { [weak self] in self?.soften() }) }
        } }
    }
    /// 设备或默认设备变了就看一眼。关着也看，打开时才知道原来从哪放。
    private func soften() {
        let id = usual(.out)
        guard softer.see(spot(id), here: Set(devices(.out).map(uid)), at: ProcessInfo.processInfo.systemUptime) else { return }
        let volume = Property(id, loud, Way.out.scope)
        guard volume.writable, let now = volume.read(Float32(0)), let next = softened(now, to: soft) else { return }
        volume.write(next)
    }
}

// MARK: 耳机一断，声音突然从喇叭出来：先压低。只判断该不该压，不碰设备，自检里能一条条验

/// 声音现在从哪出来。`own` 是只有自己听得见的，例如耳机。
struct SoundSpot: Equatable { var uid: String; var own: Bool }
/// 拔掉、没电、走远了才算断开；用户自己换到喇叭、耳机还连着的不算。断开一次只压一次，之后怎么调都不管。
struct Softer {
    private var last: SoundSpot?
    /// 刚从哪副耳机换到了外放。设备名单和默认设备谁先变不一定，等一会儿再定。
    private var left: (uid: String, at: Double)?
    /// `here` 是现在连着的。该压了返回 `true`。
    mutating func see(_ now: SoundSpot, here: Set<String>, at: Double) -> Bool {
        // 设备刚没，系统还没换好默认的
        guard !now.uid.isEmpty, here.contains(now.uid) else { return false }
        if now.own { left = nil } else if let last, last.own { left = (last.uid, at) }
        last = now
        guard let from = left else { return false }
        if at - from.at > 3 { left = nil; return false }
        // 有的电脑耳机孔和喇叭是同一台设备，拔了编号不变
        guard from.uid == now.uid || !here.contains(from.uid) else { return false }
        left = nil
        return true
    }
}
/// 压到多少。本来就更小的、关掉这一项的不动，是空的。
func softened(_ now: Float32, to limit: Double?) -> Float32? {
    guard let limit, limit >= 0, now > Float32(limit) + 0.005 else { return nil }
    return Float32(limit)
}
/// 是不是只有自己听得见。先听设备自己怎么说，再看名字；说不准的当耳机：当错了只是拔掉音箱时喇叭小一点，反过来会突然外放。
/// `ends` 是声音从什么口出去，`mic` 是同一台还带不带麦克风。
func inEars(_ kind: String, name: String, ends: [UInt32], mic: Bool) -> Bool {
    guard ["bluetooth", "usb"].contains(kind) else { return false }
    let low = name.lowercased(), has = { (words: [String]) in words.contains { low.contains($0) } }
    if ends.contains(kAudioStreamTerminalTypeHeadphones) || has(["headphone", "headset", "earphone", "earbud", "airpods", "buds", "耳机", "耳麦"]) { return true }
    if has(["speaker", "soundbar", "音箱", "音响", "扬声器", "回音壁"]) { return false }
    // 说自己是喇叭又没有麦克风的 USB 设备是音箱；带麦克风的多半是耳麦，很多耳麦也说自己是喇叭
    return !(kind == "usb" && !mic && ends.contains(kAudioStreamTerminalTypeSpeaker))
}
private func spot(_ id: AudioObjectID) -> SoundSpot {
    let (name, source) = (uid(id), Property(id, kAudioDevicePropertyDataSource, kAudioObjectPropertyScopeOutput).read(UInt32(0)))
    let streams = { (way: Way) in Property(id, kAudioDevicePropertyStreams, way.scope).list(AudioObjectID(0)) }
    let ears = inEars(kind(id), name: Property(id, kAudioObjectPropertyName).text ?? "", ends: streams(.out).compactMap { Property($0, kAudioStreamPropertyTerminalType).read(UInt32(0)) }, mic: !streams(.into).isEmpty)
    // 'hdpn' 是电脑上的耳机孔。自带喇叭、显示器、隔空播放的都算外放
    return SoundSpot(uid: name, own: ears || source == 0x6864_706E || name.contains("Headphone"))
}

// MARK: 各应用的音量

/// 一个应用想要的样子。`device` 空着就跟着系统。
private struct Want: Equatable { var volume: Float = 1; var muted = false; var device = ""; var plain: Bool { volume == 1 && !muted && device.isEmpty } }
/// 调过的应用：接过它的声音，乘上音量，从选的设备放出来。
private final class Fader {
    var gain: Float
    private var now: Float
    let objects: Set<AudioObjectID>
    let device: String
    private var stopTap: (() -> Void)?
    init(_ objects: Set<AudioObjectID>, _ want: Want) throws {
        (self.objects, device, gain) = (objects, want.device, want.muted ? 0 : want.volume)
        now = gain
        guard #available(macOS 14.2, *) else { throw Trouble("unsupported:macos 14.2") }
        let tap = try SoundTap(only: Array(objects), mute: true, output: want.device.isEmpty ? nil : want.device) { [weak self] buffer, out, _ in self?.pour(buffer, out) }
        stopTap = tap.stop
    }
    /// 声音线程：不分配内存，不等锁。
    private func pour(_ buffer: AVAudioPCMBuffer, _ out: UnsafeMutableAudioBufferListPointer) {
        let from = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
        guard let first = from.first, first.mNumberChannels > 0 else { return }
        let frames = Int(first.mDataByteSize) / 4 / Int(first.mNumberChannels)
        let read = { (channel: Int, frame: Int) -> Float in
            let wide = Int(first.mNumberChannels)
            if from.count > 1 { return from[min(channel, from.count - 1)].mData!.assumingMemoryBound(to: Float.self)[frame] }
            return first.mData!.assumingMemoryBound(to: Float.self)[frame * wide + min(channel, wide - 1)]
        }
        var channel = 0
        let step = (gain - now) / Float(max(frames, 1))
        for part in out {
            guard let data = part.mData?.assumingMemoryBound(to: Float.self) else { continue }
            let wide = Int(part.mNumberChannels)
            let count = min(frames, Int(part.mDataByteSize) / 4 / max(wide, 1))
            for c in 0..<wide where channel + c < 2 {
                for n in 0..<count {
                    // 音量慢慢变，不会有“啪”的一声；放大过头的压圆，不破音
                    let v = read(channel + c, n) * (now + step * Float(n))
                    data[n * wide + c] = abs(v) > 0.9 ? (v > 0 ? 1 : -1) * (0.9 + 0.1 * tanh((abs(v) - 0.9) * 10)) : v
                }
            }
            channel += wide
        }
        now = gain
    }
    func stop() { stopTap?(); stopTap = nil }
}
final class AppMixer {
    private let job: Job
    private var wants: [String: Want] = [:]
    private var faders: [String: Fader] = [:]
    private var failed: [String: String] = [:]
    /// 界面开着，用户在看。
    private var looking = false
    private var said = Data()
    private var later: DispatchWorkItem?
    private var timer: Timer?
    private var watching: [() -> Void] = []

    static func open(_ job: Job) {
        let one = AppMixer(job)
        let soon = { [weak one] in _ = one?.soon() }
        one.watching = [
            Property(audioSystem, kAudioHardwarePropertyProcessObjectList).watch(soon), Property(audioSystem, kAudioHardwarePropertyDevices).watch(soon),
            // 默认设备换了，跟着系统的要重新接
            Property(audioSystem, kAudioHardwarePropertyDefaultOutputDevice).watch { [weak one] in
                guard let one else { return }
                for (id, fader) in one.faders where fader.device.isEmpty { fader.stop(); one.faders[id] = nil }
                one.soon()
            },
        ]
        job.onTell = { one.take($0) }
        job.onStop = {
            one.watching.forEach { $0() }
            one.timer?.invalidate()
            one.later?.cancel()
            one.faders.values.forEach { $0.stop() }
            (one.watching, one.faders) = ([], [:])
        }
        one.mix()
    }
    private init(_ job: Job) { self.job = job }
    private func take(_ now: [String: Any]) {
        if let all = now["wants"] as? [String: [String: Any]] {
            wants = all.mapValues { Want(volume: Float(min(max(($0["volume"] as? NSNumber)?.doubleValue ?? 1, 0), 2)), muted: $0["muted"] as? Bool ?? false, device: $0["device"] as? String ?? "") }
        }
        if let look = now["looking"] as? Bool { looking = look; if look { said = Data() } }
        // 谁开始出声、谁停了，系统不一定说，所以有人看着或调过应用时隔几秒看一次；平时只等系统说
        let needed = looking || wants.contains { !$0.value.plain }
        if !needed { timer?.invalidate(); timer = nil } else if timer == nil { timer = .scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.mix() } }
        mix()
    }
    private func soon() {
        later?.cancel()
        let item = DispatchWorkItem { [weak self] in self?.mix() }
        later = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2, execute: item)
    }
    private func mix() {
        guard !job.stopped else { return }
        var all: [String: (app: NSRunningApplication, objects: Set<AudioObjectID>, playing: Bool)] = [:]
        for one in soundings() {
            guard let app = owner(of: one), let id = app.bundleIdentifier else { continue }
            let old = all[id] ?? (app, [], false)
            all[id] = (app, old.objects.union([one.object]), old.playing || one.out)
        }
        for (id, fader) in faders where wants[id]?.plain ?? true || all[id] == nil { fader.stop(); faders[id] = nil }
        failed = failed.filter { !(wants[$0.key]?.plain ?? true) }
        for (id, want) in wants where !want.plain {
            guard let objects = all[id]?.objects else { continue }
            if let fader = faders[id], fader.objects == objects, fader.device == want.device { fader.gain = want.muted ? 0 : want.volume; continue }
            faders[id]?.stop()
            faders[id] = nil
            do { faders[id] = try Fader(objects, want); failed[id] = nil } catch { failed[id] = codeOf(error) }
        }
        var message: [String: Any] = ["apps": all.map { id, one -> [String: Any] in
            var row: [String: Any] = ["id": id, "name": one.app.localizedName ?? id, "icon": picture(one.app.icon, 64) ?? "", "playing": one.playing]
            if let why = failed[id] { row["failed"] = why }
            return row
        }.sorted { ($0["name"] as! String) < ($1["name"] as! String) }]
        if #unavailable(macOS 14.2) { message["old"] = true }
        guard let data = try? JSONSerialization.data(withJSONObject: message, options: .sortedKeys), data != said else { return }
        said = data
        job.say(message)
    }
}
