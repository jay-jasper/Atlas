// 提词器的自检：用编的话跑一遍跟读，不碰麦克风。识别给的是越来越长的半句，定下来再从头给下一句，这里照样喂。
import Foundation

/// 一句一句喂，每次多两三个字。返回每一步念到第几个词。
@discardableResult
private func read(_ ear: inout PromptFollower, _ lines: [String], sure: Bool = true) -> [Int] {
    var steps: [Int] = []
    for line in lines {
        let all = Array(line)
        for end in stride(from: 2, to: all.count, by: line.contains(" ") ? 5 : 3) { ear.hear(String(all[..<end]), sure: false); steps.append(ear.at) }
        ear.hear(line, sure: sure)
        steps.append(ear.at)
    }
    return steps
}
private func same<T: Equatable>(_ got: T, _ want: T, _ what: String) { expect("提词器 \(what)：是 \(got)，该是 \(want)", got == want) }
private func yes(_ fine: Bool, _ what: String) { expect("提词器 " + what, fine) }
func checkPrompter() {
    /// 念到的地方后面跟着什么。
    func next(_ ear: PromptFollower) -> String { String((ear.script.text as NSString).substring(from: ear.script.offset(ear.at)).prefix(6)) }
    func at(_ script: PromptScript, _ words: String) -> Int { script.token(from: (script.text as NSString).range(of: words).location) }

    // 切词
    same(tokenise("Hello，世界 3 点").map(\.key), ["hello", "世", "界", "3", "点"], "切词")
    same(tokenise("二〇二六年").map(\.key), tokenise("2026年").map(\.key), "年份")
    same(tokenise("两千零二十六").map(\.key), tokenise("2,026").map(\.key), "算出来的数")
    same(tokenise("百分之二十").map(\.key), tokenise("20%").map(\.key), "百分数")
    same(tokenise("三万五千").map(\.key), tokenise("35000").map(\.key), "万")
    same(tokenise("3万").map(\.key), tokenise("三万").map(\.key), "3万")
    same(tokenise("twenty-six Don’t").map(\.key), ["2", "6", "dont"], "英文数字")
    same(tokenise("😀 a").map(\.range.location), [3], "表情占两格")
    let marked = PromptScript("你好【停】各位[看镜头]来宾")
    same(marked.tokens.count, 6, "方括号里的不念")
    same(marked.pauses, [2: 2], "停在哪")
    var hold = 0.0
    same(marked.advance(0, 0.75, pace: 1, hold: &hold), 2, "匀速到停的地方")
    same(marked.advance(2, 1.75, pace: 1, hold: &hold), 2, "停着")
    same(marked.advance(2, 0.5, pace: 2, hold: &hold), 6, "两倍速")
    same(marked.left[0], 3.5, "要讲多久")

    let chinese = PromptScript("""
    大家晚上好，欢迎来到新品发布会。今天我想和大家聊三件事。

    第一件，是我们重新做了搜索。以前要等两秒，现在只要 0.3 秒，快得几乎感觉不到。

    第二件，是离线也能用。飞机上、地铁里，没有网络的时候，你的资料一样都在。

    第三件，是价格。从 2026 年 1 月开始，所有人都可以免费使用，不需要注册账号。

    谢谢大家，下面请我的同事来演示。
    """)
    // 照着念，有同音错字、数字写法不同
    var ear = PromptFollower(chinese)
    var steps = read(&ear, ["大家晚上好欢迎来到新品发布会", "今天我想和大家聊三件事", "第一件是我们从新做了搜索", "以前要等2秒现在只要零点三秒快的几乎感觉不到"])
    same(next(ear), "第二件，是离", "照着念")
    same(steps, steps.sorted(), "照着念不往回跳")
    yes(steps[2] >= 6, "照着念要跟得紧，念了八个字才到 \(steps[2])")
    same(read(&ear, ["第二件是离线也能用飞机上地铁里没有网络的时候你的资料一样都在", "第三件是价格从二零二六年一月开始所有人都可以免费使用不需要注册帐号", "谢谢大家下面请我的同事来演示"]).last, chinese.tokens.count, "念完")
    // 停下来，识别把同一句再给一遍
    ear = PromptFollower(chinese)
    read(&ear, ["大家晚上好欢迎来到新品发布会"], sure: false)
    let stop = ear.at
    for _ in 0 ..< 5 { ear.hear("大家晚上好欢迎来到新品发布会", sure: false) }
    same(ear.at, stop, "停下就停")
    // 漏一句
    ear = PromptFollower(chinese)
    read(&ear, ["大家晚上好欢迎来到新品发布会", "第一件是我们重新做了搜索"])
    same(next(ear), "以前要等两秒", "漏一句")
    // 跳一段
    ear = PromptFollower(chinese)
    read(&ear, ["大家晚上好欢迎来到新品发布会", "从二零二六年一月开始所有人都可以免费使用"])
    same(next(ear), "不需要注册账", "跳一段")
    // 临场加话，原地等着，接上以后继续
    ear = PromptFollower(chinese)
    read(&ear, ["大家晚上好欢迎来到新品发布会"])
    let before = ear.at
    steps = read(&ear, ["哎前排的朋友能听清楚吗", "刚才路上堵车来晚了真不好意思"])
    yes(steps.allSatisfy { abs($0 - before) <= 3 }, "插话不带跑，从 \(before) 到了 \(steps)")
    read(&ear, ["今天我想和大家聊三件事"])
    same(next(ear), "第一件，是我", "插话以后接上")
    // 重念上一句
    ear = PromptFollower(chinese)
    read(&ear, ["第一件是我们重新做了搜索", "以前要等两秒现在只要零点三秒快得几乎感觉不到"])
    steps = read(&ear, ["以前要等两秒现在只要零点三秒"])
    yes(steps.dropLast().contains { $0 < at(chinese, "快得") }, "重念退回去要快，\(steps)")
    same(next(ear), "快得几乎感觉", "重念以后")
    // 结巴
    ear = PromptFollower(chinese)
    steps = read(&ear, ["大家晚上好欢迎欢迎来到来到新品发布会"])
    same(next(ear), "今天我想和大", "结巴")
    same(steps, steps.sorted(), "结巴不往回跳")
    // 用户点了别处，正说着的半句不再算
    ear = PromptFollower(chinese)
    ear.hear("大家晚上好欢迎来到", sure: false)
    ear.jump(at(chinese, "第三件"))
    ear.hear("大家晚上好欢迎来到新品发布会", sure: true)
    same(next(ear), "第三件，是价", "点了别处")
    read(&ear, ["第三件是价格"])
    same(next(ear), "从 2026", "点了以后接着念")
    // 识别隔一阵重新开头，不影响
    ear.hear("从二零二六年一月", sure: false)
    ear.hear("所有人都可以", sure: false)
    same(next(ear), "免费使用，不", "重新开头")

    let english = PromptScript("""
    Good evening, everyone. Tonight I want to show you three things.

    First, search is ten times faster. We rebuilt the whole index, so results appear before you finish typing.

    Second, everything works offline. On a plane or in the subway, your notes are right there.

    Finally, it's free for everyone, starting January 5th. Thank you for coming.
    """)
    ear = PromptFollower(english)
    steps = read(&ear, ["good evening everyone", "tonight i want to show you 3 things", "first search is 10 times faster", "we rebuild the whole index so result appear before you finish typing"])
    same(next(ear), "Second", "英文照着念")
    same(steps, steps.sorted(), "英文不往回跳")
    ear = PromptFollower(english)
    read(&ear, ["good evening everyone", "second everything works offline on a plane"])
    same(next(ear), "or in ", "英文跳一段")
    ear = PromptFollower(english)
    read(&ear, ["good evening everyone"])
    steps = read(&ear, ["wow what a great crowd we have in here by the way the coffee is over there"])
    yes(steps.allSatisfy { (3 ... 6).contains($0) }, "英文插话，\(steps)")
    read(&ear, ["tonight i want to show you three things"])
    same(next(ear), "First,", "英文插话以后接上")

    // 英文漏一句、重念
    ear = PromptFollower(english)
    read(&ear, ["good evening everyone tonight i want to show you three things", "we rebuilt the whole index"])
    same(next(ear), "so res", "英文漏一句")
    read(&ear, ["so results appear before you finish typing"])
    let far = ear.at
    steps = read(&ear, ["we rebuilt the whole index so results appear before"])
    yes(steps.contains { $0 < far }, "英文重念要退回去，从 \(far) 到了 \(steps)")
    same(next(ear), "you fi", "英文重念以后")

    let mixed = PromptScript("我们用 Swift 重写了 Atlas 的核心，launch time 从 800 毫秒降到 120 毫秒。[停] GitHub 上的 star 已经超过一万。")
    ear = PromptFollower(mixed)
    steps = read(&ear, ["我们用 swift 重写了 atlas 的核心 lunch time 从八百毫秒降到一百二十毫秒"])
    same(next(ear), "GitHub", "中英混")
    same(steps, steps.sorted(), "中英混不往回跳")
    read(&ear, ["github 上的 star 已经超过1万"])
    same(ear.at, mixed.tokens.count, "中英混念完")

    // 一万多字也要跟得上
    let long = PromptScript((0 ..< 400).map { "第\($0)段讲的是编号\($0)的事情，\(["春天来了", "夏天很热", "秋天凉快", "冬天下雪"][$0 % 4])，大家都知道。" }.joined(separator: "\n\n"))
    ear = PromptFollower(long, at: long.token(from: (long.text as NSString).length / 2))
    let began = Date()
    for n in 0 ..< 20 { ear.hear("夏天很热大家都知道\(n)", sure: false) }
    let each = Date().timeIntervalSince(began) / 20
    yes(each < 0.15, "\(long.tokens.count) 个词，一次要 \(each) 秒")

    var voice = PromptVoice()
    for _ in 0 ..< 40 { voice.hear(-62, 0.05) }
    yes(!voice.speaking, "安静")
    for n in 0 ..< 200 { voice.hear(n % 8 == 0 ? -58 : -28, 0.05) }
    yes(voice.speaking, "一直说着")
    for _ in 0 ..< 14 { voice.hear(-61, 0.05) }
    yes(!voice.speaking, "停了 0.7 秒")

    same([spoken("大家好，用 Swift 写"), spoken("Good evening everyone"), spoken("こんにちは、世界の皆さん"), spoken("안녕하세요 여러분"), spoken("Bonjour à tous, merci d’être venus ce soir")], ["zh-CN", "en-US", "ja-JP", "ko-KR", "fr-FR"], "看稿子是哪种语言")
    // 提词窗自己走：匀速、停在 [停]、暂停、退回、点着跳。没有窗口，用不到麦克风
    let silent = Job(-1, ["tool": "check", "language": "zh"])
    let strip = Prompt(silent)
    let view = strip.pose(["text": chinese.text], at: "第二件", size: CGSize(width: 560, height: 180), docked: true)
    let start = strip.at
    for _ in 0 ..< 60 { strip.step(1 / 30) }
    same(Int(strip.at - start), 8, "两秒走八个字")
    let fresh = Prompt(silent), top = (fresh.pose(["text": chinese.text], at: "", size: CGSize(width: 560, height: 180), docked: true) as! PromptRoot).page
    same(top.y, top.row(0).y, "刚开始时小三角指着第一行")
    strip.pause()
    let paused = strip.at
    strip.step(1)
    same(strip.at, paused, "暂停")
    strip.back()
    yes(strip.at < start - 8, "退回三行，从 \(start) 到 \(strip.at)")
    let page = (view as! PromptRoot).page
    yes(page.offset(at: CGPoint(x: 60, y: 60)) != nil, "点得到字")
    checkPlaces()
}
private func checkPlaces() {
    let out = PromptSpot(frame: CGRect(x: 1512, y: 0, width: 1920, height: 1080), top: 1055, notch: false), mac = PromptSpot(frame: CGRect(x: 0, y: 0, width: 1512, height: 982), top: 950, notch: true)
    var o = PromptOptions()
    (o.size, o.gap) = (30, 1)
    same(promptHome(o, [out, mac]).frame, CGRect(x: 476, y: 812, width: 560, height: 138), "贴着刘海")
    same(promptHome(o, [out]).frame.maxY, 1055, "外接屏贴着上边")
    o.place = [2000, 700, 500, 200]
    same(promptHome(o, [mac, out]).frame, CGRect(x: 2222, y: 855, width: 500, height: 200), "贴在上次那块屏")
    o.docked = false
    same(promptHome(o, [mac, out]).frame, CGRect(x: 1750, y: 500, width: 500, height: 200), "拖到别处的还在那里")
    same(promptHome(o, [mac]).docked, true, "那块屏拔了就贴回去")
    let box = CGRect(x: 100, y: 100, width: 400, height: 200), size = box.size, screen = mac.frame
    same([promptGrip(CGPoint(x: 200, y: 100), size), promptGrip(CGPoint(x: 3, y: 90), size), promptGrip(CGPoint(x: 390, y: 190), size), promptGrip(CGPoint(x: 200, y: 197), size)], [.zero, PromptGrip(x: -1, y: 0), PromptGrip(x: 1, y: 1), PromptGrip(x: 0, y: 1)], "按在哪")
    same(promptPulled(box, .zero, CGSize(width: 10, height: 20), docked: false, on: screen), CGRect(x: 110, y: 80, width: 400, height: 200), "拖着走")
    same(promptPulled(box, PromptGrip(x: 1, y: 1), CGSize(width: 10, height: 20), docked: true, on: screen), CGRect(x: 90, y: 80, width: 420, height: 220), "贴着时两边一起变")
    same(promptPulled(box, PromptGrip(x: -1, y: 0), CGSize(width: 900, height: 0), docked: false, on: screen), CGRect(x: 200, y: 100, width: 300, height: 200), "不小于最小")
    same(promptSettled(CGRect(x: 580, y: 740, width: 400, height: 200), [mac]).frame, CGRect(x: 556, y: 750, width: 400, height: 200), "靠近就贴上")
    same(promptSettled(box, [mac]).docked, false, "离得远不贴")
}
