// 按键音里只管算的：哪个键放哪种声音、算不算新按的、声音文件怎么读。不听键盘，不出声。
import AVFoundation

enum KeySoundRules {
    /// 键盘上从上往下第几排，一排能有一种声音。
    private static let rows: [Set<Int64>] = [
        [53, 122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 50, 18, 19, 20, 21, 23, 22, 26, 28, 25, 29, 27, 24],
        [48, 12, 13, 14, 15, 17, 16, 32, 34, 31, 35, 33, 30, 42],
        [57, 0, 1, 2, 3, 5, 4, 38, 40, 37, 41, 39],
        [56, 6, 7, 8, 9, 11, 45, 46, 43, 47, 44, 60],
    ]
    static func kind(_ key: Int64) -> String {
        switch key {
        case 49: return "space"
        case 36, 76: return "enter"
        case 51, 117: return "backspace"
        default: return rows.firstIndex { $0.contains(key) }.map { "row\($0)" } ?? "usual"
        }
    }
    /// 这一套没有单独录的，用普通键的。
    static func pick<T>(_ all: [String: T], _ kind: String, down: Bool) -> T? {
        let part = down ? "press" : "release"
        return all["\(part)/\(kind)"] ?? all["\(part)/usual"]
    }

    /// 正按着哪几个，抬起就忘。按住不放只响一声。
    struct Presses {
        private var held = Set<Int64>()
        /// 按下是 `true`，抬起是 `false`，不用响的是 `nil`。
        mutating func take(_ type: CGEventType, _ key: Int64, again: Bool) -> Bool? {
            // 修饰键按下抬起是同一种消息；锁屏时漏了抬起的普通键，再按还是新的
            let down = type == .keyDown || type == .flagsChanged && !held.contains(key)
            if down { held.insert(key); return again ? nil : true }
            return held.remove(key) == nil ? nil : false
        }
        mutating func clear() { held = [] }
    }

    static let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 2)!
    /// 一个声音最长几秒。
    static let longest = 5.0
    /// MP3 开头有一小段空白，去掉才跟手。返回从第几个点开始。
    static func lead(_ one: UnsafeBufferPointer<Float>) -> Int { one.firstIndex { abs($0) > 0.01 }.map { max(0, $0 - 20) } ?? 0 }
    /// 读进来，换成同一种格式。
    static func read(_ path: String) throws -> AVAudioPCMBuffer {
        guard FileManager.default.fileExists(atPath: path) else { throw Trouble("gone:\(path)") }
        guard let file = try? AVAudioFile(forReading: URL(fileURLWithPath: path)), file.processingFormat.sampleRate > 0 else { throw Trouble("failed:sound.open") }
        guard file.length > 0 else { throw Trouble("failed:sound.none") }
        guard Double(file.length) / file.processingFormat.sampleRate <= longest else { throw Trouble("limit:sound") }
        guard let raw = whole(file), let same = resampled(raw) else { throw Trouble("failed:sound.open") }
        // 指针不算在用它，不留着可能抄到一半就放掉了
        return try withExtendedLifetime(same) { try trimmed(same) }
    }
    private static func trimmed(_ same: AVAudioPCMBuffer) throws -> AVAudioPCMBuffer {
        let from = same.floatChannelData!
        let start = lead(UnsafeBufferPointer(start: from[0], count: Int(same.frameLength)))
        let count = Int(same.frameLength) - start
        guard count > 0, let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)) else { throw Trouble("failed:sound.none") }
        out.frameLength = AVAudioFrameCount(count)
        // 只有一个声道的，两边放一样的
        for side in 0..<2 { out.floatChannelData![side].update(from: from[min(side, Int(same.format.channelCount) - 1)] + start, count: count) }
        return out
    }
    /// 系统一次不一定读完，少了的尾巴要接着读。
    private static func whole(_ file: AVAudioFile) -> AVAudioPCMBuffer? {
        guard let all = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)), let part = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 16384) else { return nil }
        while file.framePosition < file.length, all.frameLength < all.frameCapacity {
            // 有的 MP3 写着的比真有的长一点，读不出来就是到头了
            guard (try? file.read(into: part, frameCount: min(part.frameCapacity, all.frameCapacity - all.frameLength))) != nil, part.frameLength > 0 else { break }
            for side in 0..<Int(file.processingFormat.channelCount) { (all.floatChannelData![side] + Int(all.frameLength)).update(from: part.floatChannelData![side], count: Int(part.frameLength)) }
            all.frameLength += part.frameLength
        }
        return all.frameLength > 0 ? all : nil
    }
    private static func resampled(_ raw: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if raw.format.sampleRate == format.sampleRate { return raw }
        let room = AVAudioFrameCount(Double(raw.frameLength) * format.sampleRate / raw.format.sampleRate) + 64
        guard let wanted = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: format.sampleRate, channels: raw.format.channelCount, interleaved: false),
              let change = AVAudioConverter(from: raw.format, to: wanted), let out = AVAudioPCMBuffer(pcmFormat: wanted, frameCapacity: room) else { return nil }
        var given = false
        let done = change.convert(to: out, error: nil) { _, status in
            status.pointee = given ? .endOfStream : .haveData
            defer { given = true }
            return given ? nil : raw
        }
        return done == .error ? nil : out
    }
}
