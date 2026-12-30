// 耳机一断，声音突然从喇叭出来：先压低。只判断该不该压，不碰设备，`check` 里能一条条验。
import CoreAudio

/// 声音现在从哪出来。`own` 是只有自己听得见的，例如耳机。
struct Spot: Equatable { var uid: String; var own: Bool }

/// 拔掉、没电、走远了才算断开；用户自己换到喇叭、耳机还连着的不算。断开一次只压一次，之后怎么调都不管。
struct Softer {
    private var last: Spot?
    /// 刚从哪副耳机换到了外放。设备名单和默认设备谁先变不一定，等一会儿再定。
    private var left: (uid: String, at: Double)?
    /// `here` 是现在连着的。该压了返回 `true`。
    mutating func see(_ now: Spot, here: Set<String>, at: Double) -> Bool {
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
func spot(_ id: AudioObjectID) -> Spot {
    let (name, source) = (uid(id), Property(id, kAudioDevicePropertyDataSource, kAudioObjectPropertyScopeOutput).read(UInt32(0)))
    // 'hdpn' 是耳机孔。USB 的多半是耳麦；自带喇叭、显示器、隔空播放的都算外放
    return Spot(uid: name, own: ["bluetooth", "usb"].contains(kind(id)) || source == 0x6864_706E || name.contains("Headphone"))
}

/// 对不上的写出来，全对是空的。
func checkSofter() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ name: String, _ got: T, _ want: T) { if got != want { wrong.append("\(name)：是 \(got)，该是 \(want)") } }
    let (ear, speaker, jack) = (Spot(uid: "耳机", own: true), Spot(uid: "喇叭", own: false), Spot(uid: "喇叭", own: true))
    func run(_ steps: [(Spot, Set<String>, Double)]) -> [Bool] {
        var one = Softer()
        return steps.map { one.see($0.0, here: $0.1, at: $0.2) }
    }
    same("先换到喇叭，名单晚一点", run([(ear, ["耳机", "喇叭"], 0), (speaker, ["耳机", "喇叭"], 1), (speaker, ["喇叭"], 1.2)]), [false, false, true])
    same("名单先变", run([(ear, ["耳机", "喇叭"], 0), (ear, ["喇叭"], 1), (speaker, ["喇叭"], 1.2)]), [false, false, true])
    same("只压一次，之后自己调的不管", run([(ear, ["耳机", "喇叭"], 0), (speaker, ["喇叭"], 1), (speaker, ["喇叭"], 1.1), (speaker, ["喇叭"], 2), (speaker, ["喇叭"], 60)]), [false, true, false, false, false])
    same("自己换到喇叭，耳机还连着", run([(ear, ["耳机", "喇叭"], 0), (speaker, ["耳机", "喇叭"], 1), (speaker, ["喇叭"], 30)]), [false, false, false])
    same("一直用喇叭，别的设备拔了", run([(speaker, ["耳机", "喇叭"], 0), (speaker, ["喇叭"], 1)]), [false, false])
    same("耳机孔和喇叭是同一台", run([(jack, ["喇叭"], 0), (speaker, ["喇叭"], 1)]), [false, true])
    same("换到另一副耳机", run([(ear, ["耳机", "喇叭"], 0), (Spot(uid: "耳麦", own: true), ["耳麦", "喇叭"], 1), (speaker, ["喇叭"], 2)]), [false, false, true])
    same("连上再断，再压一次", run([(ear, ["耳机", "喇叭"], 0), (speaker, ["喇叭"], 1), (ear, ["耳机", "喇叭"], 9), (speaker, ["喇叭"], 20)]), [false, true, false, true])
    same("刚启动不压", run([(speaker, ["喇叭"], 0)]), [false])
    same("压到多少", [softened(0.8, to: 0.3), softened(0.2, to: 0.3), softened(0.3, to: 0.3), softened(0.8, to: 0), softened(0.8, to: nil), softened(0.8, to: -1)], [0.3, nil, nil, 0, nil, nil])
    return wrong
}
