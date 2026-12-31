// 量电脑、看网络、动别的程序：只算，不碰网络；要动的只动自己启动的一个空转程序。
import AppKit

func checkGauge() throws {
    // 两次相减：各减各的，隔多久都准；倒退、隔太近、隔太久的不算
    let from = Date(timeIntervalSince1970: 1000)
    let raw = { (after: Double, busy: UInt32, idle: UInt32, bytes: Double) in Gauge.Raw(at: from.addingTimeInterval(after), cores: [[busy, 0, idle, 0], [0, 0, idle, 0]], disk: (bytes, 0), network: (bytes, bytes * 2)) }
    let all: Set<String> = ["cpu", "disk", "network"]
    let two = Gauge.spent(raw(0, 100, 100, 0), raw(2, 150, 150, 4000), all, most: 60)
    expect("处理器取两次之间的", (two?["cpu"] as? [String: Any])?["cores"] as? [Double] == [50, 0] && (two?["cpu"] as? [String: Any])?["all"] as? Double == 25)
    expect("网速按秒算", (two?["network"] as? [String: Double]) == ["down": 2000, "up": 4000] && (two?["disk"] as? [String: Double])?["read"] == 2000)
    expect("只给要的", Gauge.spent(raw(0, 0, 0, 0), raw(1, 1, 1, 1), ["cpu"], most: 60)?.keys.sorted() == ["cpu"])
    expect("计数倒退算没有", (Gauge.spent(raw(0, 0, 0, 9000), raw(1, 1, 1, 10), all, most: 60)?["network"] as? [String: Double])?["down"] == 0)
    expect("隔太近、睡醒的不算", Gauge.spent(raw(0, 0, 0, 0), raw(0.1, 1, 1, 1), all, most: 60) == nil && Gauge.spent(raw(0, 0, 0, 0), raw(61, 1, 1, 1), all, most: 60) == nil && Gauge.spent(raw(0, 0, 0, 0), raw(80, 1, 1, 1), all, most: 90) != nil)
    expect("多久一次", [Gauge.paced(1, dark: false, idle: false, saving: false), Gauge.paced(1, dark: true, idle: false, saving: false), Gauge.paced(2, dark: false, idle: true, saving: false), Gauge.paced(1, dark: false, idle: true, saving: true), Gauge.paced(2, dark: false, idle: false, saving: true), Gauge.paced(60, dark: true, idle: true, saving: true)] == [1, 10, 10, 1, 5, 60])

    // 每个应用的网速
    let used = Traffic.spent(["a.1": (100, 10), "b.2": (50, 50)], ["a.1": (300, 10), "b.2": (50, 50), "c.3": (7, 0)]).sorted { $0.key < $1.key }
    expect("这一轮减上一轮，刚联网的全算，没动的不说", used.map(\.key) == ["a.1", "c.3"] && used.map(\.down) == [200, 7])
    expect("耳机分左右盒", partsOf(["device_batteryLevelLeft": "60%", "device_batteryLevelCase": "5%"]).map { "\($0["part"]!)\($0["level"]!)" } == ["left60", "case5"])

    // 挑网卡、认回来的包
    expect("挑网卡", [Reach.physical(primary: "en0", services: [("en5", true), ("en0", true)]), Reach.physical(primary: "utun4", services: [("utun4", true), ("en0", true)]), Reach.physical(primary: nil, services: [("en0", false)]), Reach.physical(primary: "utun4", services: [])] == ["en0", "en0", nil, nil])
    let ask = Reach.echo(0x1234, 7)
    func ip(_ rest: [UInt8]) -> [UInt8] { [0x45] + [UInt8](repeating: 0, count: 19) + rest }
    var back = ask
    back[0] = 0
    expect("自己的校验和对得上", Reach.checksum(ask) == 0)
    expect("对方答了、路由器说过期了", Reach.answer(ip(back), 0x1234, 7) == .there && Reach.answer(ip([11, 0, 0, 0, 0, 0, 0, 0] + ip(ask)), 0x1234, 7) == .expired)
    expect("别人的、上一次的、残缺的不认", [Reach.answer(ip(back), 0x1235, 7), Reach.answer(ip(back), 0x1234, 6), Reach.answer(ip([11, 0, 0, 0, 0, 0, 0, 0]), 0x1234, 7), Reach.answer([], 0x1234, 7), Reach.answer(ip(ask), 0x1234, 7)].allSatisfy { $0 == nil })
    expect("外面通不通", [Reach.outer(page: "<BODY>Success</BODY>", code: 0, far: false), Reach.outer(page: "<a>登录</a>", code: 0, far: false), Reach.outer(page: nil, code: NSURLErrorCannotFindHost, far: true), Reach.outer(page: nil, code: NSURLErrorTimedOut, far: true), Reach.outer(page: nil, code: NSURLErrorCannotFindHost, far: false)] == [.ok, .login, .dns, .web, .down])
    let told = Reach.speeds(Data(#"{"dl_throughput":312000000,"ul_throughput":48000000,"base_rtt":18.5,"interface_name":"en0","dl_bytes_transferred":200,"ul_bytes_transferred":50}"#.utf8))
    expect("测速只拿这几样", told?.keys.sorted() == ["delay", "down", "up", "used"] && told?["used"] as? Double == 250)
    expect("没测成", Reach.speeds(Data(#"{"error_code":-1009,"dl_throughput":1,"ul_throughput":1}"#.utf8)) == nil && Reach.speeds(Data()) == nil)

    // 哪些不给动
    expect("自己和上一级不给动", Programs.guarded(getpid(), app: 0) && Programs.guarded(getppid(), app: 0) && Programs.guarded(1, app: 0))
    for path in ["/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder", "/usr/libexec/x", "/System/Volumes/Preboot/Cryptexes/OS/System/Library/Frameworks/x"] { expect("系统的：\(path)", Programs.systemPath(path)) }
    for path in ["/System/Applications/Notes.app/Contents/MacOS/Notes", "/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/x", "/Applications/A.app/x", "/usr/bin/x"] { expect("不是系统的：\(path)", !Programs.systemPath(path)) }
    let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first?.processIdentifier ?? 1
    expect("访达不给动", Programs.guarded(finder, app: finder))
    let mine = Process()
    mine.executableURL = URL(fileURLWithPath: "/bin/sleep")
    mine.arguments = ["30"]
    try mine.run()
    let pid = Int(mine.processIdentifier)
    let job = { (data: [String: Any]) in Job(0, ["tool": "a.b", "data": data]) }
    let code = { (work: () throws -> Any) -> String in do { return "\(try work())" } catch { return codeOf(error) } }
    // 自己启动的归自己这一家，所以该拦；换启动时间就是别人了
    expect("自己启动的也归 Atlas", code { try Programs.quit(job(["pid": pid, "started": started(Int32(pid))])) } == "denied:process.guarded" && mine.isRunning)
    expect("编号给了别的程序就不动", code { try Programs.slow(job(["all": [["pid": pid, "started": "0"]], "on": true])) } == "0" && code { try Programs.quit(job(["pid": pid, "started": "1.1"])) } == "true" && mine.isRunning)
    expect("放回来不拦", code { try Programs.slow(job(["all": [["pid": pid, "started": started(Int32(pid))]], "on": false])) } == "1")
    expect("没写哪一个的", code { try Programs.quit(job(["pid": 1, "started": "1.1"])) } == "gone:" && code { try Programs.quit(job(["pid": pid])) } == "gone:")
    mine.terminate()
    mine.waitUntilExit()

    expect("问得到网址的浏览器", pageScript("com.google.Chrome")?.contains("active tab") == true && pageScript("com.apple.Safari")?.contains("current tab") == true && pageScript("org.mozilla.firefox") == nil && pageScript("com.apple.Safari\" evil") == nil)
}
