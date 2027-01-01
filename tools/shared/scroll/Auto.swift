// 自动滚动：滚一点，等画面停稳，再滚一点。到底了、接不上了自己停。这里只拿主意，发滚轮在 main.swift。
import Foundation

struct Auto {
    enum End { case bottom, stuck, lost(Why) }
    enum Do { case wait, scroll(Int), stop(End) }
    /// 一次滚多少，点。
    private(set) var step: Int
    /// 从上次滚了以后：看了几眼，动了没有，又试了几次。
    private var (looks, moving, tries) = (0, false, 0)
    /// 一次都没滚动过，说明这里不能滚。
    private var ever = false
    private var started = false
    /// 一共退回去几次。不清零，不然会在同一处来回滚。
    private var backs = 0
    init(_ height: Int) { step = max(40, height * 2 / 5) }

    /// 每看一眼问一次。
    mutating func next(_ seen: Match) -> Do {
        guard started else { started = true; return .scroll(step) }
        looks += 1
        switch seen {
        case .moved:
            (looks, moving, ever, tries) = (0, true, true, 0)
            return .wait
        case .same where moving:
            (looks, moving) = (0, false)
            return .scroll(step)
        case .same:
            // 有的页面到底才接着载入，多等一会儿再试一次
            guard looks >= (tries == 0 ? 5 : 8) else { return .wait }
            if tries > 0 { return .stop(ever ? .bottom : .stuck) }
            (looks, tries) = (0, 1)
            return .scroll(step)
        case .lost(let why):
            guard looks >= 4 else { return .wait }
            if backs > 5 { return .stop(.lost(why)) }
            // 往回退一点，接上以后每次少滚些
            let back = step
            (looks, backs, step) = (0, backs + 1, max(40, step / 2))
            return .scroll(-back / 2)
        }
    }
}
