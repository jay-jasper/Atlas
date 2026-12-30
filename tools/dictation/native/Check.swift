// 自检：按键怎么判断、粘贴前认不认得出换了应用、V 在哪。不开麦克风，不按键，不碰剪贴板。
import Carbon
import Foundation

func check() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ got: T, _ want: T, _ what: String) { if got != want { wrong.append("\(what)：是 \(got)，该是 \(want)") } }

    /// 照着做一遍，返回下过哪些命令。`d` 按下、`u` 松开、`k` 别的键、`m` 鼠标、`e` Esc、`D` 按着别的修饰键时按下。
    func play(_ steps: [(Character, Double)], listening first: Bool = false) -> [Gate.Order] {
        var (gate, listening, orders, due) = (Gate(), first, [Gate.Order](), Double?.none)
        func take(_ order: Gate.Order) {
            guard order != .none else { return }
            orders.append(order)
            switch order { case .start: listening = true; case .stop, .cancel: listening = false; default: break }
        }
        for (what, at) in steps + [(" ", 99)] {
            if let time = due, time <= at { take(gate.due(time)); due = nil }
            switch what {
            case "d", "D": gate.down(at, alone: what == "d", listening: listening); due = at + Gate.long
            case "u": due = nil; take(gate.up(at))
            case "k", "m": take(gate.other(at, soft: what == "m"))
            case "e": gate.ended(); listening = false
            default: break
            }
        }
        return orders
    }
    same(play([("d", 0), ("u", 2)]), [.start(free: false), .stop], "按住说")
    same(play([("d", 0), ("u", 0.1)]), [], "碰一下")
    same(play([("d", 0), ("u", 0.1), ("d", 0.25), ("u", 0.35)]), [.start(free: true)], "连按两下")
    same(play([("d", 0), ("u", 0.1), ("d", 0.25), ("u", 0.35), ("k", 1), ("m", 2), ("d", 5), ("u", 5.1)]), [.start(free: true), .stop], "免手持时打字点鼠标不停，再按一下停")
    same(play([("d", 0), ("u", 0.1), ("d", 0.25), ("u", 0.35), ("d", 5), ("k", 5.1), ("u", 5.2)]), [.start(free: true)], "免手持时用它按快捷键不停")
    same(play([("d", 0), ("u", 0.3), ("d", 0.5), ("u", 0.8)]), [.start(free: false), .cancel, .start(free: false), .stayOn], "按得慢的两下")
    same(play([("d", 0), ("u", 0.1), ("d", 0.9), ("u", 1)]), [], "隔太久的两下")
    same(play([("d", 0), ("u", 0.1), ("d", 0.25), ("u", 2)]), [.start(free: false), .stop], "点一下再按住，是按住说")
    same(play([("d", 0), ("m", 0.1), ("u", 1)]), [], "按着点鼠标")
    same(play([("d", 0), ("k", 0.1), ("u", 1)]), [], "按着按别的键")
    same(play([("d", 0), ("u", 0.1), ("k", 0.15), ("d", 0.25), ("u", 0.35)]), [], "两下中间按了别的")
    same(play([("D", 0), ("u", 1)]), [], "先按着别的修饰键")
    same(play([("d", 0), ("m", 0.5), ("u", 1)]), [.start(free: false), .cancel], "刚开始就点鼠标")
    same(play([("d", 0), ("m", 5), ("u", 6)]), [.start(free: false), .stop], "说了一阵才点鼠标，不丢")
    same(play([("d", 0), ("k", 5), ("u", 6)]), [.start(free: false), .cancel], "按着按别的键，取消")
    same(play([("d", 0), ("e", 1), ("u", 2), ("d", 3), ("u", 5)]), [.start(free: false), .start(free: false), .stop], "Esc 以后松开不算")
    same(play([("d", 0), ("u", 0.1)], listening: true), [.stop], "命令开的也能按一下停")

    let (here, other) = (Place(front: 7, focus: 7), Place(front: 8, focus: 8))
    same(here.same(here), true, "没换应用")
    same(here.same(other), false, "换了应用")
    same(here.same(Place(front: 7, focus: 9)), false, "别的面板收着键盘")
    same(here.same(Place(front: 7, focus: nil)), true, "问不出谁收着键盘")
    same(Place(front: nil, focus: nil).same(Place(front: nil, focus: nil)), false, "不知道原来是谁")
    same(Place(front: 7, focus: 1).past(1).same(here), true, "从 Atlas 面板里结束")
    same(Place(front: 1, focus: 1).past(1).same(here), false, "本来就在 Atlas 里")
    // 刚要换回来，等一下就到；一直不回来就不放
    var (seen, answers) = ([other, other, here], [Bool]())
    arrive(here, look: { seen.count > 1 ? seen.removeFirst() : seen[0] }) { answers.append($0) }
    arrive(here, tries: 3, look: { other }) { answers.append($0) }
    RunLoop.main.run(until: Date().addingTimeInterval(0.6))
    same(answers.sorted { !$0 && $1 }, [false, true], "等应用换回来")

    // 系统自带的布局，不用装上也能查
    let all = TISCreateInputSourceList(nil, true).takeRetainedValue() as! [TISInputSource]
    for (id, code) in [("US", 9), ("Dvorak", 47), ("DVORAK-QWERTYCMD", 9), ("Russian", 9)] as [(String, CGKeyCode)] {
        let layout = all.first { one in TISGetInputSourceProperty(one, kTISPropertyInputSourceID).map { Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue() as String } == "com.apple.keylayout.\(id)" }
        same(layout.flatMap { key("v", on: $0) }, code, "\(id) 上的 V")
    }
    return wrong
}
