// 看和操作别的应用的界面：谁碰不得、种类、收成小树、编号、Esc、填没填进去。全用假的，不看任何应用。
import Foundation

/// 假的界面上的一个。
private final class Fake {
    let (piece, kids): (Piece, [Fake])
    init(_ role: String, _ name: String = "", _ kids: [Fake] = [], _ change: (inout Piece) -> Void = { _ in }) {
        var piece = Piece()
        (piece.role, piece.name) = (role, name)
        change(&piece)
        (self.piece, self.kids) = (piece, kids)
    }
}
private func climb(_ deep: Int = 40, over: @escaping () -> Bool = { false }) -> Climb<Fake> { Climb("x", deep: deep, over: over) { ($0.piece, $0.kids) } }
private func outline(_ items: [[String: Any]]) -> String {
    items.map { one in "\(one["role"]!)\((one["name"] as? String).map { ":" + $0 } ?? "")" + ((one["kids"] as? [[String: Any]]).map { "(\(outline($0)))" } ?? "") }.joined(separator: " ")
}

func checkReading() {
    let app = { (id: String, path: String) in Untouchable.holds([id], path) }
    let barred = [
        "dev.atlas.app", "com.apple.systempreferences", "com.apple.systempreferences.GeneralSettings", "com.apple.Touch-ID-Settings.extension", "com.apple.settings.PrivacySecurity.extension", "com.apple.keychainaccess",
        "com.apple.Passwords", "com.apple.Passwords.MenuBarExtra", "com.apple.loginwindow", "com.apple.SecurityAgent", "com.apple.LocalAuthentication.UIAgent", "com.apple.LocalAuthenticationRemoteService",
        "com.apple.UserNotificationCenter", "com.apple.tcc.AuthorizationPromptService", "com.apple.coreservices.uiagent", "com.1password.1password", "com.agilebits.onepassword7", "com.bitwarden.desktop",
        "org.keepassxc.keepassxc", "com.dashlane.Dashlane", "com.lastpass.LastPass", "in.sinew.Enpass-Desktop", "com.apple.Terminal", "com.apple.ScriptEditor2", "com.googlecode.iterm2", "dev.warp.Warp-Stable", "com.mitchellh.ghostty",
    ]
    expect("碰不得的编号", barred.allSatisfy { app($0, "/x") && app($0.uppercased(), "/x") })
    expect("别的能碰", !["com.apple.TextEdit", "com.apple.finder", "com.apple.Safari", "com.google.Chrome", "com.example.passwords", ""].contains { app($0, "/Applications/Some.app/Contents/MacOS/Some") })
    expect("编号换了，看真正的位置", app("com.example.x", "/System/Applications/System Settings.app/Contents/MacOS/System Settings") && app("", "/Applications/1Password 7.app/Contents/MacOS/1Password 7") && app("", "/Users/a/KeePassXC.app/Contents/MacOS/KeePassXC"))
    expect("文件夹叫这个名字不算", !app("com.example.x", "/Users/a/1password/Some.app/Contents/MacOS/Some"))
    expect("问不出是谁的不碰", Untouchable.holds(["", ""], ""))
    expect("外面的每一层", Untouchable.homes("/Applications/A.app/Contents/Library/LoginItems/B.app/Contents/MacOS/B") == ["/Applications/A.app", "/Applications/A.app/Contents/Library/LoginItems/B.app"] && Untouchable.homes("/usr/bin/x").isEmpty)
    expect("里面的小助手跟着外面的", Untouchable.holds(["com.example.helper", "com.bitwarden.desktop"], "/x"))

    let roles = ["AXButton": "button", "AXPopUpButton": "button", "AXStaticText": "text", "AXTextArea": "field", "AXComboBox": "field", "AXCheckBox": "checkbox", "AXRadioButton": "radio", "AXMenu": "menu", "AXMenuItem": "item", "AXLink": "link", "AXOutline": "list", "AXRow": "row", "AXCell": "cell", "AXImage": "image", "AXSlider": "slider", "AXScrollArea": "group", "AXSheet": "window", "AXWebArea": "web", "AXSomethingNew": "other"]
    expect("种类", roles.allSatisfy { Piece.role($0.key) == $0.value })
    expect("同一种里再分", Piece.role("AXRadioButton", "AXTabButton") == "tab" && Piece.role("AXCheckBox", "AXSwitch") == "checkbox" && Piece.role("AXTextField", "AXSecureTextField") == "field" && Piece.role("AXWindow", "AXStandardWindow") == "window")
    expect("勾没勾", [0, 1, 2].map(Piece.ticked) == ["off", "on", "mixed"])

    // 小树
    var one = climb()
    let plain = one.items([Fake("group", "", [Fake("other", "", [Fake("button", "好")])]), Fake("group", "工具栏", [Fake("button", "存")]), Fake("group", "", [Fake("text", "甲"), Fake("text", "乙")]), Fake("group", "", [Fake("field")]) ])
    expect("压扁没用的中间层", outline(plain) == "button:好 group:工具栏(button:存) group(text:甲 text:乙) field" && !one.cut)
    expect("编号接着数", one.all.count == 7 && plain[0]["ref"] as? String == "x.0" && (plain[1]["kids"] as? [[String: Any]])?[0]["ref"] as? String == "x.2")
    expect("光标在里面的不压", climb().hollowKept)
    var many = climb()
    _ = many.items((0..<2500).map { Fake("text", "\($0)") })
    expect("最多两千个", many.cut && many.all.count == 2000)
    let tower = (0..<60).reduce(Fake("button", "底")) { below, n in Fake("group", "\(n)", [below]) }
    var deep = climb()
    _ = deep.items([tower])
    expect("最深四十层", deep.cut && deep.all.count == 40)
    let hollow = (0..<100).reduce(Fake("button", "底")) { below, _ in Fake("group", "", [below]) }
    var thin = climb()
    expect("压扁的不算层数", outline(thin.items([hollow])) == "button:底" && !thin.cut)
    var shallow = climb(1)
    expect("只看一层", outline(shallow.items([Fake("list", "单", [Fake("row")])])) == "list:单" && shallow.cut)
    var asked = 0
    var late = climb(over: { asked += 1; return asked > 3 })
    _ = late.items((0..<9).map { Fake("text", "\($0)") })
    expect("到点就停", late.cut && late.all.count == 3)
    var gone = Climb<Fake>("x") { $0.piece.name == "没了" ? nil : ($0.piece, $0.kids) }
    expect("不该看的跳过", outline(gone.items([Fake("button", "没了", [Fake("text", "里面")]), Fake("text", "还在")])) == "text:还在" && !gone.cut)

    // 给工具的样子
    var secret = Piece()
    (secret.role, secret.value, secret.secret, secret.on) = ("field", "不能给", true, false)
    secret.box = CGRect(x: 1.4, y: 2.6, width: 30, height: 20)
    let said = secret.said
    expect("密码框不给内容", said["value"] == nil && said["secret"] as? Bool == true && said["on"] as? Bool == false)
    expect("框是整数，空的省掉", said["box"] as? [String: Int] == ["x": 1, "y": 3, "width": 30, "height": 20] && said["name"] == nil && said["focused"] == nil)
    expect("太长的截掉", Piece.short(String(repeating: "长", count: 3000)).count == 2000)

    // 再认一遍
    var was = Piece()
    (was.role, was.name, was.box) = ("button", "存", CGRect(x: 100, y: 100, width: 80, height: 20))
    let changed = { (change: (inout Piece) -> Void) in var now = was; change(&now); return was.same(now) }
    expect("挪了一点还是它", changed { _ in } && changed { $0.box = CGRect(x: 120, y: 105, width: 80, height: 20) })
    expect("差一行、换了名字、换了种类都不是", !changed { $0.box?.origin.y += 20 } && !changed { $0.name = "删" } && !changed { $0.role = "link" } && !changed { $0.box = nil } && !changed { $0.secret = true })

    // 编号
    let looks = Looks<Int>()
    let page = { (id: String, tool: String) in Looks<Int>.Page(id: id, tool: tool, pid: 1, born: "1", app: "某", all: [(7, was)]) }
    looks.keep(page("a", "one"))
    expect("自己的认得", looks.find("a.0", "one")?.page.all[0].element == 7)
    expect("别的工具的、编的都不认", [("a.0", "two"), ("a.1", "one"), ("a.-1", "one"), ("b.0", "one"), ("a", "one"), ("a.0.0", "one"), ("", "one")].allSatisfy { looks.find($0.0, $0.1) == nil })
    looks.moved("a", 0, CGRect(x: 1, y: 2, width: 3, height: 4))
    expect("滚过以后照新的地方认", looks.find("a.0", "one")?.page.all[0].piece.box?.minY == 2)
    (0..<6).forEach { looks.keep(page("n\($0)", "one")) }
    expect("旧的扔掉", looks.find("a.0", "one") == nil && looks.find("n0.0", "one") != nil)
    (0..<40).forEach { looks.keep(page("m\($0)", "tool\($0)")) }
    expect("一共也有上限", looks.find("m16.0", "tool16") != nil && looks.find("m15.0", "tool15") == nil && looks.find("n5.0", "one") == nil)
    expect("编号猜不着", Set((0..<50).map { _ in Looks<Int>.fresh() }).count == 50)

    // Esc
    var reins = Reins()
    reins.began("one")
    reins.escape(100)
    expect("正在做的停下，十秒里都不行", reins.stopped("one", 100) && reins.stopped("one", 109.9) && !reins.stopped("one", 110) && !reins.stopped("two", 100))
    reins.ended("one", 101)
    reins.ended("two", 90)
    reins.escape(102)
    expect("刚做完的也停，早做完的不管", reins.stopped("one", 111.9) && !reins.stopped("two", 102))
    expect("两秒以后收掉", !reins.quiet(102) && reins.quiet(103.1))
    reins.began("one")
    expect("还在做就不收", !reins.quiet(200))

    // 填
    expect("填进去了", FillRules.took("a\r\nb", "a\nb") && FillRules.took("字", "字\n") && FillRules.took("13800138000", "138 0013 8000") && FillRules.took("", ""))
    expect("没填进去", !FillRules.took("abc", "") && !FillRules.took("abc", "ab") && !FillRules.took("", "旧的") && !FillRules.took("!!", "") && !FillRules.took("a.b", "ab") && !FillRules.took("abc", "xabc"))
    expect("一个字一个字按", FillRules.strokes("a👨‍👩‍👧\r\n\tb\u{7}", lines: true) == ["a", "👨‍👩‍👧", "\n", " ", "b"])
    expect("一行的框里换行不提交", FillRules.strokes("a\nb", lines: false) == ["a", " ", "b"])
    let view = (from: 100.0, size: 200.0)
    expect("看得见就不滚", FillRules.rolled(150, 20, view: view, all: (0, 1000)) == nil && FillRules.rolled(500, 20, view: view, all: (100, 200)) == nil)
    expect("滚到中间", FillRules.rolled(590, 20, view: view, all: (100, 1000)) == 0.5 && FillRules.rolled(1080, 20, view: view, all: (100, 1000)) == 1 && FillRules.rolled(-300, 20, view: view, all: (-300, 1000)) == 0)
    expect("提示条上的话", FillRules.notice("翻译", "备忘录", chinese: true) == "翻译正在操作备忘录，按 Esc 停" && FillRules.notice("", "Notes", chinese: false) == "A tool is controlling Notes. Press Esc to stop" && FillRules.notice("a\nb", "", chinese: true) == "a b正在操作别的应用，按 Esc 停")
}
private extension Climb where E == Fake {
    /// 有光标的中间层要留着，不然不知道键盘在哪。
    var hollowKept: Bool {
        var copy = self
        return outline(copy.items([Fake("group", "", [Fake("text", "甲")]) { $0.focused = true }])) == "group(text:甲)"
    }
}
