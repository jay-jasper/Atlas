// 按下的键在访达里该当成什么。只判断，不碰系统，`check` 里能一条条验。
import Foundation

enum Does: Equatable { case cut, paste, rename, forget, nothing }

/// 键盘现在归谁：正在选文件，还是在打字、在回答问话。
struct Place {
    /// 键盘真的在访达里。搜索面板浮在访达上面时，最前的应用还是访达，字却打在面板里。
    var finder = true
    var role: String?
    var subrole: String?
    /// 它在哪种窗口里。桌面没有窗口，是空的。
    var top: String?
    var topKind: String?

    /// 读不出来就当不在选文件：宁可没反应，也不能在改名时抢键，更不能替用户按下问话里的按钮。
    var choosing: Bool {
        guard finder, let role else { return false }
        if ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(role) || subrole == "AXSearchField" { return false }
        if ["AXButton", "AXMenu", "AXMenuItem", "AXMenuBarItem", "AXPopUpButton", "AXSheet"].contains(role) { return false }
        return top != "AXSheet" && !["AXDialog", "AXSystemDialog"].contains(topKind ?? "")
    }
}

struct Wants: Equatable { var cut = false, rename = false }

/// `place` 要问访达，慢，所以先看键对不对再问。
func does(letter: Character?, f2: Bool, command: Bool, others: Bool, wants: Wants, holding: Bool, place: () -> Place) -> Does {
    if others { return .nothing }
    if f2 { return wants.rename && !command && place().choosing ? .rename : .nothing }
    guard command, wants.cut else { return .nothing }
    switch letter {
    case "x": return place().choosing ? .cut : .nothing
    case "v": return holding && place().choosing ? .paste : .nothing
    case "c": return .forget
    default: return .nothing
    }
}

/// 剪下的还算不算数。剪贴板每变一次，系统的编号就加，所以别处又复制了东西就能看出来。
struct Cut {
    private var before: (count: Int, at: Double)?
    private var count: Int?
    /// 等访达把文件放上剪贴板。
    var waiting: Bool { before != nil }
    mutating func start(_ now: Int, at: Double) { (before, count) = ((now, at), nil) }
    /// 放上去了返回 `true`。没选中文件时访达什么也不放，等一会儿就算了。
    mutating func look(_ now: Int, files: Bool, at: Double) -> Bool {
        guard let old = before else { return false }
        if now != old.count {
            before = nil
            count = files ? now : nil
            return files
        }
        if at - old.at > 1.5 { before = nil }
        return false
    }
    func holds(_ now: Int) -> Bool { count == now }
    mutating func clear() { (before, count) = (nil, nil) }
}

/// 对不上的写出来，全对是空的。
func checkRules() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ name: String, _ got: T, _ want: T) { if got != want { wrong.append("\(name)：是 \(got)，该是 \(want)") } }
    let list = Place(role: "AXOutline", top: "AXWindow", topKind: "AXStandardWindow")
    let both = Wants(cut: true, rename: true)
    func press(_ letter: Character?, f2: Bool = false, command: Bool = true, others: Bool = false, wants: Wants = both, holding: Bool = false, _ place: Place = list) -> Does {
        does(letter: letter, f2: f2, command: command, others: others, wants: wants, holding: holding) { place }
    }
    same("选着文件时剪切", press("x"), .cut)
    same("没剪过，⌘V 照旧是拷贝", press("v"), .nothing)
    same("剪过，⌘V 是移动", press("v", holding: true), .paste)
    same("⌘C 以后不算剪切", press("c", holding: true), .forget)
    same("F2 改名", press(nil, f2: true, command: false), .rename)
    same("带了别的键不管", [press("x", others: true), press("v", others: true, holding: true), press(nil, f2: true), press(nil, f2: true, command: false, others: true)], [.nothing, .nothing, .nothing, .nothing])
    same("没打开的不管", [press("x", wants: Wants(rename: true)), press("v", wants: Wants(rename: true), holding: true), press(nil, f2: true, command: false, wants: Wants(cut: true))], [.nothing, .nothing, .nothing])
    for (name, place) in [
        ("改名时", Place(role: "AXTextField", top: "AXWindow")), ("搜索时", Place(role: "AXTextField", subrole: "AXSearchField", top: "AXWindow")), ("写注释时", Place(role: "AXTextArea", top: "AXWindow")),
        ("问要不要删时", Place(role: "AXButton", top: "AXWindow", topKind: "AXDialog")), ("问话窗里的列表", Place(role: "AXOutline", top: "AXWindow", topKind: "AXDialog")), ("窗口上挂着问话", Place(role: "AXGroup", top: "AXSheet")),
        ("面板浮在访达上", Place(finder: false, role: "AXOutline")), ("读不出来", Place()),
    ] { same("\(name)不管", [press("x", place), press("v", holding: true, place), press(nil, f2: true, command: false, place)], [.nothing, .nothing, .nothing]) }
    same("桌面没有窗口也算", press("x", Place(role: "AXGroup")), .cut)
    var asked = 0
    _ = does(letter: "a", f2: false, command: true, others: false, wants: both, holding: true) { asked += 1; return list }
    _ = does(letter: "v", f2: false, command: true, others: false, wants: both, holding: false) { asked += 1; return list }
    same("不相干的键不去问访达", asked, 0)

    var cut = Cut()
    cut.start(10, at: 0)
    same("还没放上去", [cut.look(10, files: true, at: 0.1), cut.holds(10)], [false, false])
    same("放上去了", [cut.look(11, files: true, at: 0.2), cut.holds(11)], [true, true])
    same("别处又复制了", cut.holds(12), false)
    cut.clear()
    same("移过一次就不算了", cut.holds(11), false)
    cut.start(20, at: 0)
    _ = cut.look(20, files: true, at: 2)
    same("没选中东西，等不到就算了", [cut.waiting, cut.look(21, files: true, at: 3), cut.holds(21)], [false, false, false])
    cut.start(30, at: 0)
    same("放上去的不是文件", [cut.look(31, files: false, at: 0.1), cut.holds(31)], [false, false])
    return wrong
}
