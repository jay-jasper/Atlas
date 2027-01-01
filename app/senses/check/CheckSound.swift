// 声音这一块的判断：切句、切字幕、对时间、录音对齐和找回、压低外放。只用造出来的声音，不开麦克风，不出声。
import AVFoundation

private func same<T: Equatable>(_ what: String, _ got: T, _ want: T) { expect("\(what)：是 \(got)，该是 \(want)", got == want) }
/// 一块 0.1 秒的单音。
private func tone(_ rate: Double, _ volume: Float = 0.5) -> AVAudioPCMBuffer {
    let count = Int(rate / 10)
    let block = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1)!, frameCapacity: AVAudioFrameCount(count))!
    block.frameLength = AVAudioFrameCount(count)
    for n in 0..<count { block.floatChannelData![0][n] = volume * Float(sin(Double(n) * 2 * .pi * 440 / rate)) }
    return block
}
func checkSound() {
    let mixed = "今天很好。\nThis is a whole English sentence. 看 https://example.com/a?b=1 就行\n……"
    same("切句", sentences(mixed, link: "链接"), ["今天很好。", "This is a whole English sentence.", "看 链接 就行"])
    same("接上断行", sentences("一行没说\n完就换行了。the end of\nthe line.", link: "").first, "一行没说完就换行了。")
    same("整句英文换声音", sentences(mixed, link: "链接").map { tongue($0, "zh-Hans") }, ["zh-Hans", "en", "zh-Hans"])
    same("英文文章里的中文句子", ["今天很好。", "Hello.", "こんにちは。", "안녕하세요."].map { tongue($0, "en") }, ["zh-Hans", "en", "ja", "ko"])

    let long = "今天我们来看看这个新的工具，它可以把很长的录音变成文字，而且全部都在你自己的电脑上完成，不用联网。"
    let cut = pieces(Line(from: 0, to: 6, text: " \(long)"))
    expect("长句切开，接起来还是原来那句，时间首尾相接", cut.count > 1 && cut.map(\.text).joined() == long && cut.last?.to == 6 && zip(cut, cut.dropFirst()).allSatisfy { $0.to == $1.from })
    same("短句不切", pieces(Line(from: 9, to: 10, text: " Done.")).map(\.text), ["Done."])

    var clock = HeardClock()
    for n in 0..<10 { clock.add(1, at: 100 + Double(n)) } // 连着听十秒
    for n in 0..<5 { clock.add(1, at: 200 + Double(n)) } // 停了很久再听
    expect("停过以后时间照样对", abs(clock.at(4.5) - 104.5) < 0.001 && abs(clock.at(12) - 202) < 0.001)

    // 四分之一采样率、错开 45 度的正弦：采样最高只有 0.707，真的峰值是 1
    var meter = TruePeak()
    var (seen, real): (Float, Float) = (0, 0)
    for n in 0..<4800 { let x = Float(sin(Double(n) * .pi / 2 + .pi / 4)); seen = max(seen, abs(x)); let p = meter.push(x); if n > 100 { real = max(real, p) } }
    expect("真峰值抓得到采样之间的尖：\(decibels(seen)) \(decibels(real))", decibels(seen) < -2.9 && abs(decibels(real)) < 0.3)

    same("没下载先问，不自己弹窗", blocked(.missing, from: "en", to: "zh-Hans", download: false), "failed:translate.download")
    same("点了下载才弹", blocked(.missing, from: "en", to: "zh-Hans", download: true), nil)
    same("认不出语言", blocked(nil, from: nil, to: "en", download: true), "failed:translate.unknown")
    same("同一种语言", blocked(.ready, from: "en", to: "en", download: false), "failed:translate.same")
    same("简体繁体能互翻", blocked(.ready, from: "zh-Hans", to: "zh-Hant", download: false), nil)
    same("系统不会翻的", blocked(.never, from: "en", to: "hi", download: false), "unsupported:translate.pair")
    checkSofter()
}
private func checkSofter() {
    let (speaker_, ears_) = (UInt32(kAudioStreamTerminalTypeSpeaker), UInt32(kAudioStreamTerminalTypeHeadphones))
    same("哪些是耳机", [
        inEars("usb", name: "USB Audio Device", ends: [speaker_], mic: false), inEars("usb", name: "USB Audio Device", ends: [speaker_], mic: true),
        inEars("usb", name: "Pebble V3 Speaker", ends: [0], mic: true), inEars("usb", name: "USB DAC", ends: [ears_], mic: false), inEars("usb", name: "Some DAC", ends: [0], mic: false),
        inEars("bluetooth", name: "AirPods Pro", ends: [speaker_], mic: true), inEars("bluetooth", name: "客厅音箱", ends: [speaker_], mic: false), inEars("built-in", name: "MacBook Pro Speakers", ends: [speaker_], mic: false),
    ], [false, true, false, true, true, true, false, false])
    let (ear, speaker, jack) = (SoundSpot(uid: "耳机", own: true), SoundSpot(uid: "喇叭", own: false), SoundSpot(uid: "喇叭", own: true))
    func run(_ steps: [(SoundSpot, Set<String>, Double)]) -> [Bool] {
        var one = Softer()
        return steps.map { one.see($0.0, here: $0.1, at: $0.2) }
    }
    same("先换到喇叭，名单晚一点", run([(ear, ["耳机", "喇叭"], 0), (speaker, ["耳机", "喇叭"], 1), (speaker, ["喇叭"], 1.2)]), [false, false, true])
    same("名单先变", run([(ear, ["耳机", "喇叭"], 0), (ear, ["喇叭"], 1), (speaker, ["喇叭"], 1.2)]), [false, false, true])
    same("只压一次，之后自己调的不管", run([(ear, ["耳机", "喇叭"], 0), (speaker, ["喇叭"], 1), (speaker, ["喇叭"], 1.1), (speaker, ["喇叭"], 2), (speaker, ["喇叭"], 60)]), [false, true, false, false, false])
    same("自己换到喇叭，耳机还连着", run([(ear, ["耳机", "喇叭"], 0), (speaker, ["耳机", "喇叭"], 1), (speaker, ["喇叭"], 30)]), [false, false, false])
    same("一直用喇叭，别的设备拔了", run([(speaker, ["耳机", "喇叭"], 0), (speaker, ["喇叭"], 1)]), [false, false])
    same("耳机孔和喇叭是同一台", run([(jack, ["喇叭"], 0), (speaker, ["喇叭"], 1)]), [false, true])
    same("换到另一副耳机", run([(ear, ["耳机", "喇叭"], 0), (SoundSpot(uid: "耳麦", own: true), ["耳麦", "喇叭"], 1), (speaker, ["喇叭"], 2)]), [false, false, true])
    same("连上再断，再压一次", run([(ear, ["耳机", "喇叭"], 0), (speaker, ["喇叭"], 1), (ear, ["耳机", "喇叭"], 9), (speaker, ["喇叭"], 20)]), [false, true, false, true])
    same("刚启动不压", run([(speaker, ["喇叭"], 0)]), [false])
    same("压到多少", [softened(0.8, to: 0.3), softened(0.2, to: 0.3), softened(0.3, to: 0.3), softened(0.8, to: 0), softened(0.8, to: nil), softened(0.8, to: -1)], [0.3, nil, nil, 0, nil, nil])
}

private func seconds(_ path: String) -> Double { (try? AVAudioFile(forReading: URL(fileURLWithPath: path))).map { Double($0.length) / $0.fileFormat.sampleRate } ?? -1 }
/// 录、断、找回。`home` 是工具自己的文件夹，`place` 是存到哪。
func checkRecording(_ base: String) throws {
    let files = FileManager.default
    let (home, place) = (base + "/home", base + "/Music/Atlas")
    try files.createDirectory(atPath: home, withIntermediateDirectories: true)
    let sources = [["from": "system", "name": "电脑的声音"], ["from": "mic", "name": "麦克风/内建"]]
    func job(_ split: Bool) -> Job { Job(-1, ["tool": "check", "language": "zh", "data": ["home": home, "folder": place, "title": "录音 2026-01-01 08.00", "mixed": "合在一起", "split": split]]) }
    func raw() throws -> [URL] { try files.contentsOfDirectory(at: URL(fileURLWithPath: home), includingPropertiesForKeys: nil).filter { $0.lastPathComponent.hasPrefix("recording-") } }
    /// 录五秒：麦克风晚一秒才来，中间断两秒。
    func record(_ job: Job) throws -> [Track] {
        let tracks = try Recorder(job).ready(sources)
        for n in 0..<50 { tracks[0].put(tone(44100), at: Double(n) / 10); if n >= 10, !(20..<40).contains(n) { tracks[1].put(tone(16000), at: Double(n) / 10) } }
        return tracks
    }

    let first = job(false)
    let tracks = try record(first)
    expect("音量：\(tracks[0].level())", abs(tracks[0].level() + 60) < 0.1) // 上一行读过就清了
    tracks.forEach { $0.close(at: 5) }
    let folder = try raw()[0]
    let sizes = try [0, 1].map { try Data(contentsOf: folder.appendingPathComponent("\($0).pcm")).count / 2 / tracks[$0].channels }
    expect("两条一样长：\(sizes)", sizes.allSatisfy { abs($0 - 240_000) < 100 })
    let gap = try Data(contentsOf: folder.appendingPathComponent("1.pcm"))[(48000 * 5 / 2 * 2)..<(48000 * 3 * 2)]
    expect("断开的那段是安静的", gap.allSatisfy { $0 == 0 })
    // 还在录的不动
    same("正在录的不找回", try recoverSound(first) as? [String], [])
    first.stop()
    // 这一份的程序没了：编号给了别的程序，启动时间对不上
    let note = folder.appendingPathComponent("info.json")
    var info = try JSONDecoder().decode(Raw.self, from: Data(contentsOf: note))
    (info.pid, info.run) = (1, "1.1")
    try JSONEncoder().encode(info).write(to: note)
    let found = try recoverSound(first) as? [String] ?? []
    same("找回来", found, [place + "/录音 2026-01-01 08.00.m4a"])
    expect("有五秒：\(seconds(found[0]))", abs(seconds(found[0]) - 5) < 0.1)
    same("原始的收走了", try raw().count, 0)

    // 断电：最后半个采样没写完，也没有收尾
    let second = job(true)
    _ = try record(second)
    second.stop()
    let torn = try raw()[0].appendingPathComponent("1.pcm")
    try Data(contentsOf: torn).dropLast(1).write(to: torn)
    // 上次压到一半留下的
    try files.createDirectory(atPath: place + "/.atlas-" + torn.deletingLastPathComponent().lastPathComponent, withIntermediateDirectories: true)
    let split = try recoverSound(second) as? [String] ?? []
    same("分开存", split.map { ($0 as NSString).lastPathComponent }, ["合在一起.m4a", "电脑的声音.m4a", "麦克风-内建.m4a"])
    expect("三份一样长", split.allSatisfy { abs(seconds($0) - 5) < 0.1 })
    same("没有留下临时的", try files.contentsOfDirectory(atPath: place).filter { $0.hasPrefix(".") }, [])
    // 同名的加编号，不盖掉
    let third = job(false)
    _ = try record(third)
    third.stop()
    same("同名加编号", (try recoverSound(third) as? [String])?.first, place + "/录音 2026-01-01 08.00 2.m4a")
    // 什么都没录到
    let empty = job(false)
    _ = try Recorder(empty).ready(sources)
    empty.stop()
    same("空的不留文件", try recoverSound(empty) as? [String], [])
    same("也不留原始的", try raw().count, 0)
}
