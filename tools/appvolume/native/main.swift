import AppKit
import AVFoundation
import CoreAudio

/// 一个应用想要的样子。`device` 空着就跟着系统。
struct Want: Equatable { var volume: Float = 1; var muted = false; var device = ""; var plain: Bool { volume == 1 && !muted && device.isEmpty } }
/// 调过的应用：接过它的声音，乘上音量，从选的设备放出来。程序一退出系统就还原，不会一直没声音。
final class Line {
    var gain: Float
    private var now: Float
    let objects: Set<AudioObjectID>
    let device: String
    private var stopTap: (() -> Void)?
    private(set) var level: Float = 0
    init(_ objects: Set<AudioObjectID>, _ want: Want) throws {
        (self.objects, device, gain) = (objects, want.device, want.muted ? 0 : want.volume)
        now = gain
        guard #available(macOS 14.2, *) else { throw Problem("要 macOS 14.2 或更新的系统", "Needs macOS 14.2 or later") }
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
        var (channel, top): (Int, Float) = (0, 0)
        let step = (gain - now) / Float(max(frames, 1))
        for part in out {
            guard let data = part.mData?.assumingMemoryBound(to: Float.self) else { continue }
            let wide = Int(part.mNumberChannels)
            let count = min(frames, Int(part.mDataByteSize) / 4 / max(wide, 1))
            for c in 0..<wide where channel + c < 2 {
                for n in 0..<count {
                    // 音量慢慢变，不会有"啪"的一声；放大过头的压圆，不破音
                    let v = read(channel + c, n) * (now + step * Float(n))
                    let soft = abs(v) > 0.9 ? (v > 0 ? 1 : -1) * (0.9 + 0.1 * tanh((abs(v) - 0.9) * 10)) : v
                    data[n * wide + c] = soft
                    top = max(top, abs(soft))
                }
            }
            channel += wide
        }
        now = gain
        level = top
    }
    func stop() { stopTap?(); stopTap = nil }
}
if #unavailable(macOS 14.2) { give(up: say("要 macOS 14.2 或更新的系统", "Needs macOS 14.2 or later")) }

var wants: [String: Want] = [:]
var lines: [String: Line] = [:]
var failed: [String: String] = [:]
/// 正在用声音的应用，和它的那些进程。
func sounding() -> [String: (NSRunningApplication, Set<AudioObjectID>, Bool)] {
    var all: [String: (NSRunningApplication, Set<AudioObjectID>, Bool)] = [:]
    for one in soundings() {
        guard let app = owner(of: one), let id = app.bundleIdentifier else { continue }
        let old = all[id] ?? (app, [], false)
        all[id] = (app, old.1.union([one.object]), old.2 || one.out)
    }
    return all
}
var said = Data()
func refresh() {
    let all = sounding()
    for (id, line) in lines where wants[id]?.plain ?? true || all[id] == nil { line.stop(); lines[id] = nil }
    for (id, want) in wants where !want.plain {
        guard let (_, objects, _) = all[id] else { continue }
        if let line = lines[id], line.objects == objects, line.device == want.device { line.gain = want.muted ? 0 : want.volume; continue }
        lines[id]?.stop()
        lines[id] = nil
        do { lines[id] = try Line(objects, want); failed[id] = nil } catch { failed[id] = explain(error) }
    }
    let devices = Property(audioSystem, kAudioHardwarePropertyDevices).list(AudioObjectID(0)).filter { !Property($0, kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput).list(AudioObjectID(0)).isEmpty && Property($0, kAudioDevicePropertyTransportType).read(UInt32(0)) != kAudioDeviceTransportTypeAggregate }
    let message: [String: Any] = [
        "apps": all.map { id, one -> [String: Any] in var row: [String: Any] = ["id": id, "name": one.0.localizedName ?? id, "icon": picture(one.0.icon, 32) ?? "", "playing": one.2]; if let f = failed[id] { row["failed"] = f }; return row }.sorted { ($0["name"] as! String) < ($1["name"] as! String) },
        "devices": devices.map { ["id": Property($0, kAudioDevicePropertyDeviceUID).text ?? "", "name": Property($0, kAudioObjectPropertyName).text ?? ""] },
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: message, options: .sortedKeys), data != said else { return }
    said = data
    tell(message)
}
if CommandLine.arguments.dropFirst().first == "show" { tell(sounding().map { ["playing": $0.value.2, "count": $0.value.1.count] as [String: Any] }); exit(0) }
var later: DispatchWorkItem?
func soon() {
    later?.cancel()
    let job = DispatchWorkItem(block: refresh)
    later = job
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2, execute: job)
}
Property(audioSystem, kAudioHardwarePropertyProcessObjectList).watch(soon)
Property(audioSystem, kAudioHardwarePropertyDevices).watch(soon)
// 默认设备换了，跟着系统的要重新接
Property(audioSystem, kAudioHardwarePropertyDefaultOutputDevice).watch { for (id, line) in lines where line.device.isEmpty { line.stop(); lines[id] = nil }; soon() }
Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { _ in refresh() }
onLeave { lines.values.forEach { $0.stop() } }
listen { d in
    if let all = d["wants"] as? [String: [String: Any]] {
        wants = all.mapValues { Want(volume: Float(min(max(($0["volume"] as? NSNumber)?.doubleValue ?? 1, 0), 2)), muted: $0["muted"] as? Bool ?? false, device: $0["device"] as? String ?? "") }
        refresh()
    }
    if d["look"] != nil { said = Data(); refresh() }
}
stay()
