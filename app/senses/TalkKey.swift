/// 同一个键怎么按是什么意思：按住说，松开停；连按两下免手持，再按一下停；和别的键、鼠标一起按是在用修饰键，不听。
/// 只管判断，几点由外面给，不碰键盘和麦克风，好测。
struct TalkKey {
    enum Order: Equatable { case none, start(free: Bool), stayOn, stop, cancel }
    private enum State { case idle, pressed, spoiled, holding, free, leaving }
    /// 碰一下不算，按住这么久才开始听。
    static let long = 0.2
    /// 比这短的都算点了一下，手慢的人也连得上；两下之间最多隔这么久。
    static let tap = 0.35
    /// 开始听没多久又点了鼠标，是在用修饰键；说了一阵才点的，不能把说过的都扔了。
    static let early = 1.0

    private var state = State.idle
    private var since = 0.0
    private var tapped: Double?
    /// 键还按着。
    var isDown: Bool { [.pressed, .spoiled, .holding, .leaving].contains(state) }

    /// `alone` 是没有按着别的修饰键；`listening` 是现在真的在听，可能是命令开的，也可能早就停了。
    mutating func down(_ now: Double, alone: Bool, listening: Bool) {
        since = now
        if listening { state = alone ? .leaving : .free; return }
        state = alone ? .pressed : .spoiled
        if !alone { tapped = nil }
    }
    /// 按下以后过了 `long`。
    mutating func due(_ now: Double) -> Order {
        guard state == .pressed, now - since >= TalkKey.long - 0.01 else { return .none }
        state = .holding
        return .start(free: false)
    }
    mutating func up(_ now: Double) -> Order {
        let was = state
        state = .idle
        switch was {
        case .leaving: tapped = nil; return .stop
        case .pressed, .holding:
            guard now - since < TalkKey.tap else { tapped = nil; return was == .holding ? .stop : .none }
            if let last = tapped, since - last < TalkKey.tap {
                (state, tapped) = (.free, nil)
                return was == .holding ? .stayOn : .start(free: true)
            }
            tapped = now
            return was == .holding ? .cancel : .none
        default: tapped = nil; return .none
        }
    }
    /// 按了别的键，或者点了鼠标、碰了别的修饰键（`soft`）。
    mutating func other(_ now: Double, soft: Bool) -> Order {
        tapped = nil
        switch state {
        case .pressed: state = .spoiled
        case .leaving: state = .free
        case .holding where !soft || now - since < TalkKey.early: state = .spoiled; return .cancel
        default: break
        }
        return .none
    }
    /// 按 Esc 取消了。键可能还按着，松开时不能再当一回。
    mutating func ended() { (state, tapped) = (isDown ? .spoiled : .idle, nil) }
}
