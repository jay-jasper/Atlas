import AppKit
import AVFoundation

/// 真峰值：ITU-R BS.1770 的四倍插值，抓得到两个采样之间冒出来的尖。
struct TruePeak {
    private static let a: [Float] = [0.001708984375, 0.010986328125, -0.0196533203125, 0.033203125, -0.0594482421875, 0.1373291015625, 0.97216796875, -0.102294921875, 0.047607421875, -0.026611328125, 0.014892578125, -0.00830078125]
    private static let b: [Float] = [-0.0291748046875, 0.029296875, -0.0517578125, 0.089111328125, -0.16650390625, 0.465087890625, 0.77978515625, -0.2003173828125, 0.1015625, -0.0582275390625, 0.0330810546875, -0.0189208984375]
    private static let phases = [a, b, Array(b.reversed()), Array(a.reversed())]
    private var past = [Float](repeating: 0, count: 12)
    private var at = 0
    mutating func push(_ x: Float) -> Float {
        at = (at + 1) % 12
        past[at] = x
        var top = abs(x)
        for phase in TruePeak.phases { var sum: Float = 0; for n in 0..<12 { sum += phase[n] * past[(at + 12 - n) % 12] }; top = max(top, abs(sum)) }
        return top
    }
}
let line = DispatchQueue(label: "levels")
var peaks = [TruePeak(), TruePeak()]
var (top, power, count): ([Float], [Float], Int) = ([0, 0], [0, 0], 0)
func take(_ buffer: AVAudioPCMBuffer) {
    guard let first = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList).first, first.mNumberChannels > 0 else { return }
    let all = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
    let (wide, whole) = (Int(first.mNumberChannels), buffer.format.commonFormat == .pcmFormatInt16)
    let bytes = whole ? 2 : 4
    guard whole || buffer.format.commonFormat == .pcmFormatFloat32 else { return }
    let frames = Int(first.mDataByteSize) / bytes / wide
    for c in 0..<2 {
        let part = all.count > 1 ? all[min(c, all.count - 1)] : first
        guard let data = part.mData else { continue }
        let (step, start) = all.count > 1 ? (1, 0) : (wide, min(c, wide - 1))
        for n in 0..<frames {
            let x = whole ? Float(data.assumingMemoryBound(to: Int16.self)[n * step + start]) / 32768 : data.assumingMemoryBound(to: Float.self)[n * step + start]
            top[c] = max(top[c], peaks[c].push(x))
            power[c] += x * x
        }
    }
    count += frames
}
let decibels = { (x: Float) -> Double in x > 0 ? max(-90, Double(20 * log10(x))) : -90 }
if CommandLine.arguments.dropFirst().first == "check" {
    // 四分之一采样率、错开 45 度的正弦：采样最高只有 0.707，真的峰值是 1
    var meter = TruePeak()
    var (seen, real): (Float, Float) = (0, 0)
    for n in 0..<4800 { let x = Float(sin(Double(n) * .pi / 2 + .pi / 4)); seen = max(seen, abs(x)); let p = meter.push(x); if n > 100 { real = max(real, p) } }
    tell([decibels(seen), decibels(real)])
    exit(0)
}
if CommandLine.arguments.dropFirst().first == "sources" { tell(Mic.list); exit(0) }
var quiet: () -> Void = {}
func start(_ source: String) {
    quiet()
    quiet = {}
    line.sync { (peaks, top, power, count) = ([TruePeak(), TruePeak()], [0, 0], [0, 0], 0) }
    if source.hasPrefix("mic") {
        needMic { problem in
            if let problem { tell(["problem": problem.text]); return }
            do {
                let mic = try Mic(source == "mic" ? nil : String(source.dropFirst(4))) { buffer, _, _ in line.sync { take(buffer) } }
                DispatchQueue.global().async { mic.start() }
                quiet = mic.stop
                tell(["on": mic.name])
            } catch { tell(["problem": explain(error)]) }
        }
        return
    }
    guard #available(macOS 14.2, *) else { return tell(["problem": say("听系统声音要 macOS 14.2 或更新", "Hearing system audio needs macOS 14.2 or later")]) }
    do {
        let tap = try SoundTap(only: nil) { buffer, _, _ in line.sync { take(buffer) } }
        quiet = tap.stop
        tell(["on": say("电脑的声音", "System audio")])
    } catch { tell(["problem": explain(error)]) }
}
Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in
    let (p, r, n) = line.sync { () -> ([Float], [Float], Int) in defer { (top, power, count) = ([0, 0], [0, 0], 0) }; return (top, power, count) }
    if n > 0 { tell(["peak": p.map(decibels), "rms": r.map { decibels(sqrt($0 / Float(n))) }]) }
}
onLeave { quiet() }
listen { d in if let source = d["source"] as? String { start(source) } }
stay()
