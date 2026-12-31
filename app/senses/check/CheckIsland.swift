// 刘海岛什么时候开合、怎么排、放得下放不下；暂存架认不认得出晃；图标是不是先答的先给。都不开窗口。
import AppKit

func checkIsland() {
    var door = IslandRules.Door()
    door.enter(0); door.leave(0.1); door.look(0.3, inside: false)
    expect("路过不开", !door.open && door.due == nil)
    door.enter(1); door.look(1.2, inside: true)
    expect("没到时候不开", !door.open)
    door.look(1.3, inside: true)
    expect("停一下就开", door.state == .hover)
    door.leave(2); door.look(2.1, inside: false)
    expect("移开不马上收", door.open)
    door.enter(2.2); door.look(2.45, inside: true)
    expect("回来就不收", door.open)
    door.leave(3); door.look(3.45, inside: true)
    expect("消息说走了、其实还在，不收", door.open)
    door.leave(4); door.look(4.45, inside: false)
    expect("移开一会儿收", !door.open)
    door.enter(5); door.look(5.3, inside: false)
    expect("到时候已经不在了，不开", !door.open)
    door.toggle(); door.leave(6); door.look(9, inside: false)
    expect("快捷键打开的不因移开而收", door.state == .held)
    door.toggle()
    expect("再按收起", !door.open)
    door.wait = nil; door.enter(10); door.look(99, inside: true)
    expect("设成点了才开，停着不开", !door.open)
    door.tap()
    expect("点了开", door.open)

    let sort = { (next: [String], old: [String]) in IslandRules.arrange(next, after: old, key: { String($0.dropFirst()) }, rank: { Int(String($0.first!))! }) }
    expect("更新了不换位置", sort(["1b", "1a"], ["1a", "1b"]) == ["1a", "1b"])
    expect("在等的最前，歌最后，新的在后", sort(["2song", "1a", "1new", "0w"], ["2song", "1a", "1w"]) == ["0w", "1a", "1new", "2song"])
    expect("合着时：在等的", IslandRules.lead([0, 1, 2]) == 0)
    expect("合着时：最新的，歌让开", IslandRules.lead([1, 1, 2]) == 1)
    expect("合着时：只有歌", IslandRules.lead([2]) == 0 && IslandRules.lead([]) == nil)

    for width in [410, 480] as [CGFloat] {
        let rows = IslandRules.place([(true, true, [32, 32, 32]), (false, true, [72, 58]), (false, false, []), (false, true, [76, 76, 76])], width: width, top: 40)
        for (n, row) in rows.enumerated() {
            let parts = ([row.mark, row.words, row.side] + row.buttons).filter { $0.width > 0 }
            expect("第 \(n) 行不压住 \(width)", !parts.indices.contains { i in parts.indices.contains { $0 > i && parts[i].intersects(parts[$0]) } })
            expect("第 \(n) 行不出边 \(width)", parts.allSatisfy { row.box.contains($0) })
        }
        expect("行接着行", rows[1].box.minY == rows[0].box.maxY && rows[0].box.minY == 40)
    }

    let screen = CGRect(x: 0, y: 0, width: 2056, height: 1329)
    expect("全屏的空间", IslandRules.covered(space: 4, windows: [], screen: screen))
    expect("铺满但没全屏，不躲", !IslandRules.covered(space: 0, windows: [CGRect(x: 0, y: 40, width: 2056, height: 1289)], screen: screen))
    expect("游戏盖满整块屏", IslandRules.covered(space: 0, windows: [screen], screen: screen))
    let displays: [[String: Any]] = [["Display Identifier": "A", "Current Space": ["type": 0]], ["Display Identifier": "B", "Current Space": ["type": 4]]]
    expect("只看这块屏", IslandRules.kind(displays, of: "A") == 0 && IslandRules.kind(displays, of: "B") == 4 && IslandRules.kind(displays, of: "C") == nil)
    expect("空间不分屏时看那一行", IslandRules.kind([["Display Identifier": "Main", "Current Space": ["type": 4]]], of: "A") == 4)
}

func checkShelf() {
    var s = DropShelf.Shake()
    s.start(100)
    var found = false
    for (n, x) in [100, 140, 180, 140, 100, 140, 180, 140, 100, 140, 180].enumerated() { found = s.move(CGFloat(x), Double(n) * 0.04) || found }
    expect("来回晃认得出", found)
    s.start(0)
    expect("一直往前拖不算", !(0..<100).contains { s.move(CGFloat($0) * 20, Double($0) * 0.01) })
    s.start(0)
    expect("慢慢来回不算", ![0, 60, 0, 60, 0, 60, 0].enumerated().contains { s.move(CGFloat($1), Double($0) * 0.5) })
    expect("文件默认只给复制", DropShelf.allowed(files: true, command: false) == .copy)
    expect("按着 ⌘ 才能移动", DropShelf.allowed(files: true, command: true) == [.move, .generic] && !DropShelf.allowed(files: false, command: true).contains(.move))
}

func checkElements() {
    var said: [[[String: Any]]] = []
    let from = Date()
    // 0.4 秒那个是卡住的，2 号答得慢，3 号说自己没反应
    let silent = Elements.askAll([0, 1, 2, 3, 4], within: 0.25, ask: { n in
        usleep([1000, 400_000, 80_000, 1000, 1000][n])
        return n == 3 ? nil : n == 4 ? [] : [["n": n]]
    }, say: { said.append($0) })
    let took = Date().timeIntervalSince(from)
    usleep(300_000)
    expect("先答的先出，说完就不再说", said.compactMap { $0.first?["n"] as? Int } == [0, 2])
    expect("没回答的说出来", silent == [1, 3])
    expect("不等卡住的", took < 0.35)
    expect("多音字", Elements.findable("重做").hasSuffix("\nchongzuo\ncz") && Elements.findable("还原").hasSuffix("\nhy") && Elements.findable("New Folder").hasSuffix("\nnf"))
}

/// `check <空文件夹> draw <放图的文件夹>`：编的内容，画在浅色和深色的假桌面上。
func drawIsland(_ folder: URL, _ language: String) throws {
    let say = { (zh: String, en: String) in language == "zh" ? zh : en }
    let now = Date().timeIntervalSince1970 * 1000
    let art = NSImage(size: CGSize(width: 96, height: 96), flipped: false) { box in
        NSGradient(colors: [.systemPink, .systemIndigo])!.draw(in: box, angle: 60)
        NSColor(white: 1, alpha: 0.85).setFill()
        NSBezierPath(ovalIn: box.insetBy(dx: 30, dy: 30)).fill()
        return true
    }
    let song: [String: Any] = ["id": "song", "label": say("正在播放", "Now playing"), "title": say("晚风经过的那条街", "The Street the Evening Wind Took"), "note": say("示例乐队", "Example Band"), "since": now - 83_000, "quiet": true, "image": picture(art, 96)!,
                                "buttons": [["id": "previous", "title": say("上一首", "Previous"), "symbol": "backward.fill"], ["id": "toggle", "title": say("暂停", "Pause"), "symbol": "pause.fill"], ["id": "next", "title": say("下一首", "Next"), "symbol": "forward.fill"]]]
    let rang: [String: Any] = ["id": "t", "label": say("计时", "Timers"), "title": say("泡面", "Noodles"), "note": say("18:30 到的", "Was due 18:30"), "since": now - 42_000, "waiting": true,
                               "buttons": [["id": "more", "title": say("再一分钟", "1 more min")], ["id": "done", "title": say("知道了", "Done")]]]
    let record: [String: Any] = ["id": "r", "label": say("录屏", "Record"), "title": say("正在录屏", "Recording the screen"), "since": now - 754_000]
    let send: [String: Any] = ["id": "s", "label": say("上传", "Upload"), "title": say("一个特别特别长的文件名，看看右边放不放得下，会不会压住数字.zip", "A very very long file name to see whether it runs into the number.zip"), "progress": 0.42]
    var paused = song
    paused["since"] = nil
    paused["note"] = say("暂停了", "Paused") + "  " + say("示例乐队", "Example Band")
    let sets: [(String, [[String: Any]], Bool)] = [("song-bar", [song], false), ("song-open", [song], true), ("paused-bar", [paused], false), ("rang-bar", [song, record, rang], false), ("all-open", [song, record, send, rang], true), ("plain-open", [record, send], true), ("keys-open", [rang, song], true)]
    for dark in [false, true] {
        for notch in [true, false] {
            for (name, items, open) in sets {
                let view = Island(Job(0, ["language": language]))
                view.notch = notch ? CGRect(x: 0, y: 0, width: 200, height: 38) : nil
                view.set(["items": items])
                if open { view.change { $0.tap() } }
                view.frame = CGRect(origin: .zero, size: view.size)
                if name == "keys-open" { for code in [125, 124] as [UInt16] { view.keyDown(with: NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, characters: "", charactersIgnoringModifiers: "", isARepeat: false, keyCode: code)!) } }
                let shot = NSImage(size: view.bounds.size, flipped: true) { view.draw($0); return true }
                let whole = NSImage(size: CGSize(width: 480, height: view.bounds.height + 34), flipped: false) { box in
                    NSGradient(colors: dark ? [NSColor(white: 0.12, alpha: 1), NSColor(white: 0.24, alpha: 1)] : [NSColor(white: 0.97, alpha: 1), NSColor(white: 0.84, alpha: 1)])!.draw(in: box, angle: 90)
                    let y = box.maxY - view.bounds.height - (notch ? 0 : 12)
                    shot.draw(in: CGRect(x: (box.width - view.bounds.width) / 2, y: y, width: view.bounds.width, height: view.bounds.height))
                    return true
                }
                let out = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(whole.size.width) * 2, pixelsHigh: Int(whole.size.height) * 2, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
                out.size = whole.size
                NSGraphicsContext.saveGraphicsState()
                NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: out)
                whole.draw(in: CGRect(origin: .zero, size: whole.size))
                NSGraphicsContext.restoreGraphicsState()
                try out.representation(using: .png, properties: [:])!.write(to: folder.appendingPathComponent("island-\(name)\(notch ? "" : "-plain")\(dark ? "-dark" : "").png"))
            }
        }
    }
}
