// 按键音：打字时放工具给的声音。听键盘、挑声音、放声音都在这里。
// 工具收不到任何按键：按了哪个、什么时候按的、按了几下，都不说，出错了也不说，不写日志。密码框里不响。
// 会告诉工具的只有两样：系统让不让听，和声音文件打不打得开（开始时就说完，和按键无关）。
import AVFoundation
import AppKit
import Carbon

final class KeySounds {
    private static var now: KeySounds?
    private let job: Job
    private let player: KeyPlayer
    private var on = true
    private lazy var trust = Trust { [weak self] may in self?.job.say(["access": may]); self?.tune() }

    /// 同时只有一份，后来的换掉先来的，不然每个键响两声。
    static func open(_ job: Job) throws {
        let (paths, names) = (job.data["paths"] as? [String] ?? [], job.data["names"] as? [String] ?? [])
        guard paths.count == names.count, (1...24).contains(names.count), names.contains("press/usual") else { throw Trouble("failed:sounds.pack") }
        now?.job.fail("failed:replaced")
        let one = KeySounds(job)
        now = one
        job.onTell = { one.take($0) }
        job.onStop = { one.close() }
        one.player.load(Dictionary(zip(names, paths)) { $1 }) { code in DispatchQueue.main.async { job.fail(code) } }
        // 崩了重开的，一开始就照最后的来
        one.take(job.data.merging(job.data["now"] as? [String: Any] ?? [:]) { $1 })
    }
    private init(_ job: Job) { (self.job, player) = (job, KeyPlayer()) }
    /// 换哪一套要重新开：能不能读那些文件，开始时才问。
    private func take(_ next: [String: Any]) {
        player.set(volume: next["volume"] as? Double, up: next["up"] as? Bool)
        if next["do"] as? String == "sample" { player.sample() }
        if let on = next["on"] as? Bool { self.on = on }
        if on, !trust.on { trust.on = true; if !trust.may { job.say(["access": false]) } } // 有权限就不用说
        if !on { trust.on = false }
        tune()
    }
    private func tune() {
        let hears = on && trust.may
        KeySounds.lock.withLock {
            guard hears != (KeySounds.playing != nil) else { return }
            (KeySounds.playing, KeySounds.presses) = (hears ? player : nil, .init())
        }
        KeySounds.tap.on = hears
    }
    private func close() {
        on = false
        trust.on = false
        tune()
        player.stop()
        if KeySounds.now === self { KeySounds.now = nil }
    }

    // MARK: 在听按键的线程上

    private static let lock = NSLock()
    private static var (presses, playing) = (KeySoundRules.Presses(), KeyPlayer?.none)
    private static let tap = SideTap([.keyDown, .keyUp, .flagsChanged], listens: true) { type, event in
        let secret = IsSecureEventInputEnabled()
        lock.withLock {
            guard let playing, !secret else { return presses.clear() }
            let key = event.getIntegerValueField(.keyboardEventKeycode)
            guard let down = presses.take(type, key, again: event.getIntegerValueField(.keyboardEventAutorepeat) != 0) else { return }
            playing.play(KeySoundRules.kind(key), down: down)
        }
        return false
    }
}

/// 放声音。都在自己的队里做，不占着听按键的线程。放不出来就算了，不说：说了就等于告诉工具刚才按了键。
private final class KeyPlayer {
    private let line = DispatchQueue(label: "keysounds", qos: .userInteractive)
    private var sounds: [String: AVAudioPCMBuffer] = [:]
    private var (volume, up): (Float, Bool) = (0.6, true)
    private var engine: AVAudioEngine?
    private var players: [AVAudioPlayerNode] = []
    private var next = 0
    private var last = Date()
    private var resting: DispatchSourceTimer?
    private var changed: NSObjectProtocol?
    private var stopped = false

    func load(_ files: [String: String], failed: @escaping (String) -> Void) {
        line.async { do { self.sounds = try files.mapValues(KeySoundRules.read) } catch { failed(codeOf(error)) } }
    }
    func set(volume: Double?, up: Bool?) {
        line.async {
            if let volume, volume.isFinite { self.volume = Float(min(max(volume, 0), 1)) }
            if let up { self.up = up }
        }
    }
    func play(_ kind: String, down: Bool) { line.async { self.sound(kind, down: down) } }
    /// 换了音色让用户听一下。
    func sample() {
        play("row2", down: true)
        line.asyncAfter(deadline: .now() + 0.09) { self.sound("row2", down: false) }
    }
    func stop() {
        line.async {
            self.stopped = true
            self.sounds = [:]
            self.rest()
            self.changed.map(NotificationCenter.default.removeObserver)
            self.changed = nil
        }
    }

    private func sound(_ kind: String, down: Bool) {
        guard !stopped, down || up, let sound = KeySoundRules.pick(sounds, kind, down: down), wake() else { return }
        last = Date()
        let player = players[next]
        next = (next + 1) % players.count
        // 每次大小差一点点，听着不像同一个录音
        player.volume = volume * Float.random(in: 0.85...1)
        player.scheduleBuffer(sound, at: nil, options: .interrupts)
        player.play()
    }
    /// 第一次响才打开声音设备。
    private func wake() -> Bool {
        let engine = self.engine ?? make()
        if engine.isRunning { return true }
        // 一次只攒一点点，一按就响
        if let unit = engine.outputNode.audioUnit {
            var frames = UInt32(128)
            AudioUnitSetProperty(unit, kAudioDevicePropertyBufferFrameSize, kAudioUnitScope_Global, 0, &frames, 4)
        }
        guard (try? engine.start()) != nil else { return false }
        let timer = DispatchSource.makeTimerSource(queue: line)
        timer.schedule(deadline: .now() + 10, repeating: 10, leeway: .seconds(2))
        // 一分钟没打字就放开声音设备，不费电
        timer.setEventHandler { [weak self] in if let self, Date().timeIntervalSince(last) > 60 { rest() } }
        timer.resume()
        resting?.cancel()
        resting = timer
        return true
    }
    private func make() -> AVAudioEngine {
        let engine = AVAudioEngine()
        players = (0..<16).map { _ in
            let player = AVAudioPlayerNode()
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: KeySoundRules.format)
            return player
        }
        // 换了耳机以后引擎会停，下次按键再开
        changed = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
            guard let self else { return }
            line.async { self.rest() }
        }
        self.engine = engine
        return engine
    }
    private func rest() {
        engine?.stop()
        resting?.cancel()
        resting = nil
    }
}
