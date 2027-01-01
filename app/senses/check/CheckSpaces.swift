// 桌面空间怎么读、往哪边走，和按键音挑哪一种、文件怎么读。不切桌面，不听键盘，不出声。
import AVFoundation

func checkSpaces() {
    let desk = { (id: Int, uuid: String) in ["id64": id, "uuid": uuid, "type": 0] as [String: Any] }
    let film: [String: Any] = ["id64": 5, "uuid": "x", "type": 4, "pid": 9]
    let first: [String: Any] = ["Display Identifier": "A", "Current Space": ["id64": 7], "Spaces": [desk(1, ""), film, desk(7, "b")]]
    let second: [String: Any] = ["Display Identifier": "B", "Spaces": [desk(8, "c"), desk(9, "")]]
    let rows = SpaceRules.parse([first, second]) { "app\($0)" }
    expect("桌面：编号连着数，全屏的不算", rows[0].spaces.map(\.number) == [1, 0, 2] && rows[1].spaces.map(\.number) == [3, 4])
    expect("桌面：全屏的写是哪个应用", rows[0].spaces.map(\.app) == ["", "app9", ""] && rows[0].spaces.map(\.full) == [false, true, false])
    expect("桌面：每块屏的第一个不重", rows[0].spaces[0].key == "firstA" && rows[1].spaces[1].key == "firstB" && rows[0].spaces[2].key == "b")
    expect("桌面：走几步", SpaceRules.way(rows[0], to: 1) == -2 && SpaceRules.way(rows[0], to: 7) == 0 && SpaceRules.way(rows[0], to: 8) == nil && SpaceRules.way(rows[1], to: 8) == nil)
    expect("桌面：旁边的", SpaceRules.beside(rows[0], right: false) == 5 && SpaceRules.beside(rows[0], right: true) == nil && SpaceRules.beside(rows[1], right: true) == nil)
    expect("桌面：看不懂的清单", SpaceRules.parse([[:], ["Spaces": [["id64": "x"]]]]) { _ in "" }.allSatisfy { $0.spaces.isEmpty && $0.now == 0 })
    let (begin, end) = (SpaceRules.payload(time: 1, phase: 1, progress: 0, speed: 0), SpaceRules.payload(time: 1, phase: 4, progress: -0.000016, speed: 1))
    expect("桌面：轻扫的数据", begin.count == 68 && end.count == 96 && [UInt8](end[64..<68]) == [255, 255, 255, 255] && [UInt8](end[84..<88]) == [0, 0, 1, 0])
}

func checkKeySounds(_ place: String) throws {
    let kinds = { (all: [Int64]) in Set(all.map(KeySoundRules.kind)) }
    expect("按键音：一排一种", kinds([53, 122, 18, 24]) == ["row0"] && kinds([48, 12, 42]) == ["row1"] && kinds([57, 0, 39]) == ["row2"] && kinds([56, 6, 60]) == ["row3"])
    expect("按键音：单独的几个", KeySoundRules.kind(49) == "space" && kinds([36, 76]) == ["enter"] && kinds([51, 117]) == ["backspace"] && kinds([55, 123, 82, 999]) == ["usual"])
    let pack = ["press/usual": 1, "press/space": 2, "press/row2": 3, "release/usual": 4]
    let pick = { (kind: String, down: Bool) in KeySoundRules.pick(pack, kind, down: down) }
    expect("按键音：没录的用普通的", pick("space", true) == 2 && pick("row2", true) == 3 && pick("row0", true) == 1 && pick("space", false) == 4)
    expect("按键音：没有抬起的就不响", KeySoundRules.pick(["press/usual": 1], "space", down: false) == nil)

    var keys = KeySoundRules.Presses()
    expect("按键音：按住只响一声", keys.take(.keyDown, 0, again: false) == true && keys.take(.keyDown, 0, again: true) == nil && keys.take(.keyUp, 0, again: false) == false && keys.take(.keyUp, 0, again: false) == nil)
    expect("按键音：修饰键", keys.take(.flagsChanged, 56, again: false) == true && keys.take(.flagsChanged, 56, again: false) == false)
    _ = keys.take(.keyDown, 1, again: false)
    expect("按键音：漏了抬起，再按还响", keys.take(.keyDown, 1, again: false) == true)
    keys.clear()
    expect("按键音：输过密码以后，从前的抬起不响", keys.take(.keyUp, 1, again: false) == nil)

    // 编几个文件：开头空 0.1 秒，后面一直响
    let folder = URL(fileURLWithPath: place)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let write = { (name: String, rate: Double, channels: UInt32, seconds: Double) throws -> String in
        let url = folder.appendingPathComponent(name)
        let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: channels)!
        let count = AVAudioFrameCount(rate * seconds)
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: max(count, 1))!
        buffer.frameLength = count
        for side in 0..<Int(channels) { for n in 0..<Int(count) { buffer.floatChannelData![side][n] = Double(n) < rate * 0.1 ? 0 : 0.5 } }
        let file = try AVAudioFile(forWriting: url, settings: format.settings)
        if count > 0 { try file.write(from: buffer) }
        return url.path
    }
    for (rate, channels) in [(44100.0, UInt32(1)), (44100.0, 2), (48000.0, 2), (22050.0, 1)] {
        let sound = try KeySoundRules.read(write("\(Int(rate))-\(channels).wav", rate, channels, 0.3))
        let (left, right) = (sound.floatChannelData![0], sound.floatChannelData![1])
        // 空白去掉了，剩 0.2 秒，两边一样
        let whole = abs(Int(sound.frameLength) - 8820) < 120 && abs(left[2000] - 0.5) < 0.02 && abs(right[2000] - 0.5) < 0.02
        expect("按键音：读成一种格式 \(rate) \(channels)", whole && sound.format == KeySoundRules.format)
    }
    let code = { (path: String) -> String in do { _ = try KeySoundRules.read(path); return "" } catch { return codeOf(error) } }
    let text = folder.appendingPathComponent("a.mp3")
    try Data("不是声音".utf8).write(to: text)
    expect("按键音：打不开的说清楚", code("\(place)/none.wav") == "gone:\(place)/none.wav" && code(text.path) == "failed:sound.open")
    expect("按键音：太长的不要", code(try write("long.wav", 44100, 1, 6)) == "limit:sound")
}
