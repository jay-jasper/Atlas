// 系统的声音：设备、正在出声的应用、录下系统或某个应用的声音。
import AVFoundation
import AppKit
import CoreAudio

struct Property {
    let id: AudioObjectID
    var address: AudioObjectPropertyAddress
    init(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal, _ element: AudioObjectPropertyElement = kAudioObjectPropertyElementMain) { (self.id, address) = (id, AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: element)) }
    var exists: Bool { var a = address; return AudioObjectHasProperty(id, &a) }
    var writable: Bool { var (a, yes) = (address, DarwinBoolean(false)); return AudioObjectIsPropertySettable(id, &a, &yes) == noErr && yes.boolValue }
    func read<T>(_ first: T) -> T? {
        var (a, value, size) = (address, first, UInt32(MemoryLayout<T>.size))
        return withUnsafeMutablePointer(to: &value) { AudioObjectGetPropertyData(id, &a, 0, nil, &size, $0) } == noErr ? value : nil
    }
    func list<T>(_ first: T) -> [T] {
        var (a, size) = (address, UInt32(0))
        guard AudioObjectGetPropertyDataSize(id, &a, 0, nil, &size) == noErr, size > 0 else { return [] }
        var all = [T](repeating: first, count: Int(size) / MemoryLayout<T>.stride)
        return AudioObjectGetPropertyData(id, &a, 0, nil, &size, &all) == noErr ? Array(all.prefix(Int(size) / MemoryLayout<T>.stride)) : []
    }
    var text: String? {
        var (a, value, size) = (address, Unmanaged<CFString>?.none, UInt32(MemoryLayout<Unmanaged<CFString>?>.size))
        return AudioObjectGetPropertyData(id, &a, 0, nil, &size, &value) == noErr ? value?.takeRetainedValue() as String? : nil
    }
    @discardableResult func write<T>(_ value: T) -> Bool {
        var (a, value) = (address, value)
        return AudioObjectSetPropertyData(id, &a, 0, nil, UInt32(MemoryLayout<T>.size), &value) == noErr
    }
    /// 返回不听了用的。
    @discardableResult func watch(_ changed: @escaping () -> Void) -> () -> Void {
        var a = address
        let heard: AudioObjectPropertyListenerBlock = { _, _ in changed() }
        AudioObjectAddPropertyListenerBlock(id, &a, .main, heard)
        return { [id] in AudioObjectRemovePropertyListenerBlock(id, &a, .main, heard) }
    }
}
let audioSystem = AudioObjectID(kAudioObjectSystemObject)

/// 一个正在用声音的应用。小帮手进程算到主应用头上。
struct Sounding { let object: AudioObjectID, pid: pid_t, bundle: String, out: Bool, into: Bool }
func soundings() -> [Sounding] {
    Property(audioSystem, kAudioHardwarePropertyProcessObjectList).list(AudioObjectID(0)).compactMap { object in
        guard let pid = Property(object, kAudioProcessPropertyPID).read(pid_t(0)), pid != getpid() else { return nil }
        return Sounding(object: object, pid: pid, bundle: Property(object, kAudioProcessPropertyBundleID).text ?? "", out: Property(object, kAudioProcessPropertyIsRunningOutput).read(UInt32(0)) == 1, into: Property(object, kAudioProcessPropertyIsRunningInput).read(UInt32(0)) == 1)
    }
}
/// 浏览器、聊天软件的声音常由帮手进程发出，编号前面一段和主应用一样。
func owner(of one: Sounding) -> NSRunningApplication? {
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    if let app = apps.first(where: { $0.processIdentifier == one.pid }) { return app }
    if let app = apps.filter({ one.bundle.hasPrefix(($0.bundleIdentifier ?? "?") + ".") }).max(by: { $0.bundleIdentifier!.count < $1.bundleIdentifier!.count }) { return app }
    // 再看它装在哪个应用里面
    let place = path(one.pid)
    return apps.first { app in app.bundleURL.map { place.hasPrefix($0.path + "/") } ?? false }
}

/// 听系统里的声音，不装驱动。`only` 是只听这几个进程；`mute` 是听的时候原来的不出声。
@available(macOS 14.2, *)
final class SoundTap {
    private var (tap, device) = (AudioObjectID(kAudioObjectUnknown), AudioObjectID(kAudioObjectUnknown))
    private var proc: AudioDeviceIOProcID?
    let format: AVAudioFormat
    /// `got` 在声音线程上叫，里面不能等。第二个参数是要放出去的声音，只有 `mute` 时才用得着。
    init(only: [AudioObjectID]?, mute: Bool = false, output: String? = nil, _ got: @escaping (AVAudioPCMBuffer, UnsafeMutableAudioBufferListPointer, UnsafePointer<AudioTimeStamp>) -> Void) throws {
        let wanted = only.map { CATapDescription(stereoMixdownOfProcesses: $0) } ?? CATapDescription(stereoGlobalTapButExcludeProcesses: [Property(audioSystem, kAudioHardwarePropertyTranslatePIDToProcessObject).own].compactMap { $0 })
        (wanted.isPrivate, wanted.muteBehavior) = (true, mute ? .mutedWhenTapped : .unmuted)
        let failed = { (code: OSStatus) in Problem("Atlas 没有录制此声音的权限（\(code)）。请检查“系统设置 › 隐私与安全性 › 录屏与系统录音”", "macOS didn’t let Atlas record this audio (\(code)). Check System Settings › Privacy & Security › Screen & System Audio Recording", code: "system:audio") }
        var code = AudioHardwareCreateProcessTap(wanted, &tap)
        guard code == noErr else { throw failed(code) }
        guard var shape = Property(tap, kAudioTapPropertyFormat).read(AudioStreamBasicDescription()), let format = AVAudioFormat(streamDescription: &shape) else { AudioHardwareDestroyProcessTap(tap); throw failed(-1) }
        self.format = format
        let speaker = output ?? Property(audioSystem, kAudioHardwarePropertyDefaultOutputDevice).read(AudioObjectID(0)).flatMap { Property($0, kAudioDevicePropertyDeviceUID).text } ?? ""
        let whole: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Atlas", kAudioAggregateDeviceUIDKey: UUID().uuidString, kAudioAggregateDeviceIsPrivateKey: true, kAudioAggregateDeviceIsStackedKey: false, kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceMainSubDeviceKey: speaker, kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: speaker]],
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: wanted.uuid.uuidString, kAudioSubTapDriftCompensationKey: true]],
        ]
        code = AudioHardwareCreateAggregateDevice(whole as CFDictionary, &device)
        guard code == noErr else { AudioHardwareDestroyProcessTap(tap); throw failed(code) }
        code = AudioDeviceCreateIOProcIDWithBlock(&proc, device, DispatchQueue(label: "tap", qos: .userInteractive)) { _, input, time, output, _ in
            guard let buffer = AVAudioPCMBuffer(pcmFormat: format, bufferListNoCopy: input) else { return }
            got(buffer, UnsafeMutableAudioBufferListPointer(output), time)
        }
        if code == noErr { code = AudioDeviceStart(device, proc) }
        guard code == noErr else { stop(); throw failed(code) }
    }
    func stop() {
        if let proc { AudioDeviceStop(device, proc); AudioDeviceDestroyIOProcID(device, proc) }
        proc = nil
        if device != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(device); device = AudioObjectID(kAudioObjectUnknown) }
        if tap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tap); tap = AudioObjectID(kAudioObjectUnknown) }
    }
    deinit { stop() }
}
private extension Property {
    var own: AudioObjectID? {
        var (a, pid, object, size) = (address, getpid(), AudioObjectID(0), UInt32(MemoryLayout<AudioObjectID>.size))
        return AudioObjectGetPropertyData(id, &a, UInt32(MemoryLayout<pid_t>.size), &pid, &size, &object) == noErr && object != 0 ? object : nil
    }
}
/// 一直听着系统或一个应用。应用新开了出声的进程、换了耳机，都会重新接。
@available(macOS 14.2, *)
final class Following {
    private let app: String?
    private let got: (AVAudioPCMBuffer, Double) -> Void
    private var tap: SoundTap?
    private var now = Set<AudioObjectID>()
    private var ended = false
    private var watching: [() -> Void] = []
    /// `app` 不写就是整个系统。`got` 在声音线程上叫：声音、第几秒（和 `CMClock` 同一个钟）。
    init(_ app: String?, _ got: @escaping (AVAudioPCMBuffer, Double) -> Void) throws {
        (self.app, self.got) = (app, got)
        now = mine()
        try open()
        watching.append(Property(audioSystem, kAudioHardwarePropertyDefaultOutputDevice).watch { [weak self] in DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { try? self?.open() } })
        guard app != nil else { return }
        watching.append(Property(audioSystem, kAudioHardwarePropertyProcessObjectList).watch { [weak self] in
            guard let self else { return }
            let next = mine()
            if next != now { now = next; try? open() }
        })
    }
    private func mine() -> Set<AudioObjectID> { app == nil ? [] : Set(soundings().filter { owner(of: $0)?.bundleIdentifier == app }.map(\.object)) }
    private func open() throws {
        tap?.stop()
        tap = nil
        // 那个应用还没出声就等着
        if ended || app != nil && now.isEmpty { return }
        tap = try SoundTap(only: app == nil ? nil : Array(now)) { [got] buffer, _, time in got(buffer, AVAudioTime.seconds(forHostTime: time.pointee.mHostTime)) }
    }
    func stop() { ended = true; watching.forEach { $0() }; watching = []; tap?.stop(); tap = nil }
}
/// 声音有多响，分贝。
func loudness(_ buffer: AVAudioPCMBuffer) -> Float {
    let all = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
    var top: Float = 0
    for part in all { for n in 0..<Int(part.mDataByteSize) / 4 { top = max(top, abs(part.mData!.assumingMemoryBound(to: Float.self)[n])) } }
    return top > 0 ? 20 * log10(top) : -160
}
/// 声音线程给的只在当时有效，要带走就抄一份。
func copied(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    guard let out = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength) else { return nil }
    out.frameLength = buffer.frameLength
    let (from, to) = (UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList), UnsafeMutableAudioBufferListPointer(out.mutableAudioBufferList))
    for (a, b) in zip(from, to) { memcpy(b.mData, a.mData, Int(min(a.mDataByteSize, b.mDataByteSize))) }
    return out
}
