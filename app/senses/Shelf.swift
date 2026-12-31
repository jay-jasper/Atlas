// 暂存架：拖着东西晃一晃就出来的小窗，收文件、文字、图片，再拖出去。每个工具各有一个，内容记在那个工具自己的文件夹里。
import AppKit
import QuickLookThumbnailing

private let disk = FileManager.default

final class DropShelf: NSPanel, NSCollectionViewDataSource, NSCollectionViewDelegate, NSWindowDelegate {
    /// 架子上的一件东西。文件只记在哪，不复制；从网页拖来的图才存一份。
    struct Item: Codable, Equatable {
        var id = UUID().uuidString
        var path: String?
        /// 文件挪了地方、改了名，靠它还能找到。
        var mark: Data?
        var text: String?
        var link: String?
        init(file url: URL) { (path, mark) = (url.path, try? url.bookmarkData()) }
        init(link: String) { self.link = link }
        init(text: String) { self.text = text }
        var url: URL? {
            if let mark { var old = false; if let u = try? URL(resolvingBookmarkData: mark, options: .withoutUI, bookmarkDataIsStale: &old), disk.fileExists(atPath: u.path) { return u } }
            return path.flatMap { disk.fileExists(atPath: $0) ? URL(fileURLWithPath: $0) : nil }
        }
        var title: String { url?.lastPathComponent ?? path.map { ($0 as NSString).lastPathComponent } ?? link ?? String((text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(60)) }
        var writer: NSPasteboardWriting? { path != nil ? url as NSURL? : link.flatMap(URL.init(string:)) as NSURL? ?? text as NSString? }
    }
    private struct Kept: Codable { var items: [Item] = []; var frame: CGRect? }

    // MARK: 开和关
    private static var all: [String: DropShelf] = [:]
    static func open(_ job: Job) throws {
        all[job.tool]?.job.fail("failed:replaced")
        let shelf = DropShelf(job, URL(fileURLWithPath: try job.text("home")))
        all[job.tool] = shelf
        job.onStop = { [weak shelf] in shelf?.end() }
        job.onTell = { [weak shelf] in shelf?.set($0) }
        job.say(["count": shelf.store.items.count])
        if !shelf.readable { job.say(["problem": "failed:shelf"]) }
    }
    /// 工具说的话交给它自己的那一个。
    static func with(_ job: Job, _ use: (DropShelf) -> Void) throws -> Any? {
        try DispatchQueue.main.sync {
            guard let shelf = all[job.tool] else { throw Trouble("failed:restarted") }
            use(shelf)
            return true
        }
    }
    private func end() {
        shaking = false
        if waiting != nil { save() }
        orderOut(nil)
        if DropShelf.all[job.tool] === self { DropShelf.all[job.tool] = nil }
    }

    // MARK: 架子上有什么
    private let job: Job
    private let listFile: URL, ownFolder: URL
    private var store = Kept()
    /// 读坏了就不写，免得把原来的盖掉。
    private var readable = true
    private var keepAfter = false
    private func save() {
        waiting?.cancel()
        waiting = nil
        guard readable else { return }
        do {
            try disk.createDirectory(at: listFile.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(store).write(to: listFile, options: .atomic)
        } catch { job.say(["problem": codeOf(error)]) }
    }
    /// `handed` 是用户亲手拖进来的，Atlas 看到就算他交给了这个工具；工具自己放上来的不算。
    private func add(_ new: [Item], handed: Bool) {
        let have = Set(store.items.compactMap { $0.url?.path })
        store.items += new.filter { one in one.url.map { !have.contains($0.path) } ?? true }
        save()
        job.say(["count": store.items.count].merging(handed ? ["handed": new.compactMap(\.path)] : [:]) { $1 } as [String: Any])
        refresh()
    }
    private func remove(_ ids: Set<String>) {
        for one in store.items where ids.contains(one.id) { if let path = one.path, path.hasPrefix(ownFolder.path + "/") { try? disk.removeItem(atPath: path) } }
        forget(ids)
    }
    private func forget(_ ids: Set<String>) {
        store.items.removeAll { ids.contains($0.id) }
        save()
        job.say(["count": store.items.count])
        refresh()
    }

    // MARK: 工具说的
    private func set(_ data: [String: Any]) { (shaking, keepAfter) = (data["shake"] as? Bool ?? false, data["keep"] as? Bool ?? false) }
    func toggle() { isVisible ? orderOut(nil) : appear(near: false) }
    func put(_ data: [String: Any]) {
        let text = data["text"] as? String ?? ""
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let words = clean.isEmpty ? [] : [clean.range(of: "^https?://\\S+$", options: .regularExpression) != nil ? Item(link: clean) : Item(text: text)]
        let new = (data["paths"] as? [String] ?? []).map { Item(file: URL(fileURLWithPath: $0)) } + words
        if !new.isEmpty { add(new, handed: false); appear(near: false) }
    }
    @objc func clear() { remove(Set(store.items.map(\.id))) }

    // MARK: 拖着东西晃
    /// 拖着东西左右晃几下。只看鼠标，不需要额外权限。
    struct Shake {
        private var turns: [TimeInterval] = []
        private var (low, high, way): (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
        mutating func start(_ x: CGFloat) { (turns, low, high, way) = ([], x, x, 0) }
        /// 半秒多一点里来回三次，每次够远。
        mutating func move(_ x: CGFloat, _ at: TimeInterval) -> Bool {
            (low, high) = (min(low, x), max(high, x))
            if way >= 0, high - x > 30 { if way > 0 { turns.append(at) }; (way, low) = (-1, x) } else if way <= 0, x - low > 30 { if way < 0 { turns.append(at) }; (way, high) = (1, x) }
            if way > 0 { high = max(high, x); low = max(low, high - 31) } else if way < 0 { low = min(low, x); high = min(high, low + 31) }
            turns.removeAll { at - $0 > 0.7 }
            return turns.count >= 3
        }
    }
    private var ear: Any?
    /// 关着就不听鼠标。
    private var shaking = false {
        didSet {
            guard shaking != (ear != nil) else { return }
            if let old = ear { NSEvent.removeMonitor(old); ear = nil; return }
            let drags = NSPasteboard(name: .drag)
            var (before, shake) = (drags.changeCount, Shake())
            ear = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged]) { [weak self] event in
                let x = NSEvent.mouseLocation.x
                if event.type == .leftMouseDown { before = drags.changeCount; shake.start(x); return }
                // 拖动的剪贴板变了，才是真的拖着东西，不是在选字或者挪窗口
                if let self, !isVisible, shake.move(x, event.timestamp), drags.changeCount != before { appear(near: true) }
            }
        }
    }

    /// 拖出去能做什么。文件默认只给复制，不然拖到同一块盘上，访达会把原来的搬走；先按住 ⌘ 再拖才是移动。
    static func allowed(files: Bool, command: Bool) -> NSDragOperation { !files ? [.copy, .link, .generic] : command ? [.move, .generic] : .copy }
    private static var commandDown: Bool { NSEvent.modifierFlags.contains(.command) }

    // MARK: 零件
    /// 整个架子都能接东西。
    private final class Glass: NSVisualEffectView {
        weak var shelf: DropShelf?
        private let queue = OperationQueue()
        override init(frame: NSRect) {
            super.init(frame: frame)
            (material, state, blendingMode, wantsLayer) = (.popover, .active, .behindWindow, true)
            layer?.cornerRadius = 14
            layer?.masksToBounds = true
            registerForDraggedTypes([.fileURL, .URL, .string] + NSFilePromiseReceiver.readableDraggedTypes.map { NSPasteboard.PasteboardType($0) })
        }
        required init?(coder _: NSCoder) { nil }
        /// 从自己身上拖起来的不收；别的工具的架子也在这个程序里，它们的要收。
        private func mine(_ info: NSDraggingInfo) -> Bool { (info.draggingSource as? NSView)?.window.map { $0 === window } ?? false }
        override func draggingEntered(_ info: NSDraggingInfo) -> NSDragOperation { mine(info) ? [] : .copy }
        override func performDragOperation(_ info: NSDraggingInfo) -> Bool {
            guard let shelf else { return false }
            let board = info.draggingPasteboard
            if let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty { shelf.add(urls.map(Item.init(file:)), handed: true); return true }
            // 网页里的图、邮件附件：对方现写一个文件
            if let promises = board.readObjects(forClasses: [NSFilePromiseReceiver.self]) as? [NSFilePromiseReceiver], !promises.isEmpty {
                let folder = shelf.ownFolder.appendingPathComponent(UUID().uuidString)
                try? disk.createDirectory(at: folder, withIntermediateDirectories: true)
                for one in promises { one.receivePromisedFiles(atDestination: folder, options: [:], operationQueue: queue) { [weak shelf] url, error in DispatchQueue.main.async { if let error { shelf?.job.say(["problem": codeOf(error)]) } else { shelf?.add([Item(file: url)], handed: true) } } } }
                return true
            }
            if let url = (board.readObjects(forClasses: [NSURL.self]) as? [URL])?.first { shelf.add([Item(link: url.absoluteString)], handed: true); return true }
            if let text = board.string(forType: .string), !text.isEmpty { shelf.add([Item(text: text)], handed: true); return true }
            return false
        }
    }
    private final class Cell: NSCollectionViewItem {
        static let name = NSUserInterfaceItemIdentifier("cell")
        let picture = NSImageView()
        let words = NSTextField(labelWithString: "")
        override func loadView() {
            view = NSView()
            view.wantsLayer = true
            view.layer?.cornerRadius = 8
            (words.font, words.alignment, words.maximumNumberOfLines, words.lineBreakMode) = (.systemFont(ofSize: 11), .center, 2, .byTruncatingMiddle)
            picture.imageScaling = .scaleProportionallyDown
            // 图不收拖动，让整格去拖
            picture.unregisterDraggedTypes()
            for one in [picture, words] { one.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(one) }
            NSLayoutConstraint.activate([picture.topAnchor.constraint(equalTo: view.topAnchor, constant: 6), picture.centerXAnchor.constraint(equalTo: view.centerXAnchor), picture.widthAnchor.constraint(equalToConstant: 56), picture.heightAnchor.constraint(equalToConstant: 56), words.topAnchor.constraint(equalTo: picture.bottomAnchor, constant: 4), words.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 4), words.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -4)])
        }
        override var isSelected: Bool { didSet { paint() } }
        private func paint() { view.effectiveAppearance.performAsCurrentDrawingAppearance { view.layer?.backgroundColor = isSelected ? NSColor.unemphasizedSelectedContentBackgroundColor.cgColor : nil } }
        func show(_ item: Item, missing: String) {
            paint()
            let url = item.url
            let gone = item.path != nil && url == nil
            words.stringValue = gone ? missing + item.title : item.title
            view.toolTip = item.text ?? item.link ?? url?.path
            view.alphaValue = gone ? 0.5 : 1
            view.setAccessibilityLabel(words.stringValue)
            representedObject = item.id
            let symbol = { NSImage(systemSymbolName: $0, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 30, weight: .light)) }
            guard let url else { picture.image = symbol(item.link != nil ? "link" : item.text != nil ? "text.alignleft" : "questionmark.folder"); return }
            picture.image = NSWorkspace.shared.icon(forFile: url.path)
            let id = item.id
            let ask = QLThumbnailGenerator.Request(fileAt: url, size: CGSize(width: 56, height: 56), scale: 2, representationTypes: .thumbnail)
            QLThumbnailGenerator.shared.generateBestRepresentation(for: ask) { [weak self] made, _ in DispatchQueue.main.async { if let made, self?.representedObject as? String == id { self?.picture.image = made.nsImage } } }
        }
    }
    /// 按住它，一次把全部拖走。
    private final class Everything: NSTextField, NSDraggingSource {
        weak var shelf: DropShelf?
        private var dragged: Set<String> = []
        override func mouseDragged(with event: NSEvent) {
            let all = shelf?.store.items.compactMap { one in one.writer.map { (one, $0) } } ?? []
            guard !all.isEmpty else { return }
            dragged = Set(all.map(\.0.id))
            let at = convert(event.locationInWindow, from: nil)
            beginDraggingSession(with: all.enumerated().map { n, one in
                let drag = NSDraggingItem(pasteboardWriter: one.1)
                let shift = CGFloat(min(n, 4)) * 4
                drag.setDraggingFrame(CGRect(x: at.x - 20 + shift, y: at.y - 20 - shift, width: 40, height: 40), contents: one.0.url.map { NSWorkspace.shared.icon(forFile: $0.path) } ?? NSImage(systemSymbolName: "doc.text", accessibilityDescription: nil))
                return drag
            }, event: event, source: self)
        }
        override func mouseDown(with _: NSEvent) {}
        override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }
        func draggingSession(_: NSDraggingSession, sourceOperationMaskFor _: NSDraggingContext) -> NSDragOperation { DropShelf.allowed(files: shelf?.store.items.contains { $0.path != nil } ?? true, command: DropShelf.commandDown) }
        func draggingSession(_: NSDraggingSession, endedAt _: NSPoint, operation: NSDragOperation) { shelf?.left(dragged, operation) }
    }
    private final class Grid: NSCollectionView {
        weak var shelf: DropShelf?
        override func draggingSession(_: NSDraggingSession, sourceOperationMaskFor _: NSDraggingContext) -> NSDragOperation { shelf?.mask ?? .copy }
        override func menu(for event: NSEvent) -> NSMenu? {
            guard let path = indexPathForItem(at: convert(event.locationInWindow, from: nil)) else { return nil }
            if !selectionIndexPaths.contains(path) { selectionIndexPaths = [path] }
            return shelf?.menu()
        }
        override func mouseDown(with event: NSEvent) { super.mouseDown(with: event); if event.clickCount == 2 { shelf?.open() } }
        override func keyDown(with event: NSEvent) { [51, 117].contains(event.keyCode) ? shelf?.drop() : event.keyCode == 53 ? shelf?.orderOut(nil) : super.keyDown(with: event) }
    }

    // MARK: 窗口
    private let grid = Grid()
    private let count = Everything(labelWithString: "")
    private let hint = NSTextField(labelWithString: ""), foot = NSTextField(labelWithString: "")
    override var canBecomeKey: Bool { true }
    init(_ job: Job, _ home: URL) {
        (self.job, listFile, ownFolder) = (job, home.appendingPathComponent("shelf.json"), home.appendingPathComponent("shelf"))
        super.init(contentRect: CGRect(x: 0, y: 0, width: 300, height: 220), styleMask: [.borderless, .nonactivatingPanel, .resizable], backing: .buffered, defer: false)
        do { if disk.fileExists(atPath: listFile.path) { store = try JSONDecoder().decode(Kept.self, from: Data(contentsOf: listFile)) } } catch { readable = false }
        (level, isOpaque, backgroundColor, hasShadow, hidesOnDeactivate, isReleasedWhenClosed) = (.floating, false, .clear, true, false, false)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        (isMovableByWindowBackground, minSize, title, delegate) = (true, CGSize(width: 220, height: 160), job.words("暂存架", "Shelf"), self)
        let glass = Glass(frame: frame)
        contentView = glass
        (glass.shelf, grid.shelf, count.shelf) = (self, self, self)
        (hint.stringValue, foot.stringValue) = (job.words("把文件、图片、文字拖进来", "Drag files, images or text here"), job.words("拖走是复制，按住 ⌘ 拖是移动", "Drag out to copy, ⌘-drag to move"))
        let button = { (symbol: String, name: String, action: Selector) -> NSButton in
            let b = NSButton(image: NSImage(systemSymbolName: symbol, accessibilityDescription: name)!, target: self, action: action)
            (b.isBordered, b.toolTip, b.contentTintColor, b.refusesFirstResponder) = (false, name, .secondaryLabelColor, true)
            return b
        }
        let top = NSStackView(views: [count, NSView(), button("square.and.arrow.up", job.words("分享", "Share"), #selector(share(_:))), button("trash", job.words("清空架子，原来的文件不动", "Clear the shelf. Your files stay where they are"), #selector(clear)), button("xmark", job.words("收起", "Hide"), #selector(hide))])
        (top.spacing, count.font, count.textColor) = (10, .systemFont(ofSize: 12, weight: .medium), .secondaryLabelColor)
        count.toolTip = job.words("按住这里，把全部一起拖走", "Drag from here to take everything")
        let layout = NSCollectionViewFlowLayout()
        (layout.itemSize, layout.minimumInteritemSpacing, layout.minimumLineSpacing, layout.sectionInset) = (CGSize(width: 86, height: 100), 4, 4, NSEdgeInsets(top: 0, left: 8, bottom: 8, right: 8))
        (grid.collectionViewLayout, grid.dataSource, grid.delegate, grid.isSelectable, grid.allowsMultipleSelection, grid.backgroundColors) = (layout, self, self, true, true, [.clear])
        grid.register(Cell.self, forItemWithIdentifier: Cell.name)
        grid.focusRingType = .none
        let scroll = NSScrollView()
        (scroll.documentView, scroll.drawsBackground, scroll.hasVerticalScroller, scroll.autohidesScrollers) = (grid, false, true, true)
        (hint.textColor, hint.font) = (.secondaryLabelColor, .systemFont(ofSize: 13))
        (foot.textColor, foot.font, foot.lineBreakMode, foot.toolTip) = (.secondaryLabelColor, .systemFont(ofSize: 11), .byTruncatingTail, foot.stringValue)
        for one in [top, scroll, hint, foot] { one.translatesAutoresizingMaskIntoConstraints = false; glass.addSubview(one) }
        NSLayoutConstraint.activate([top.topAnchor.constraint(equalTo: glass.topAnchor, constant: 10), top.leadingAnchor.constraint(equalTo: glass.leadingAnchor, constant: 14), top.trailingAnchor.constraint(equalTo: glass.trailingAnchor, constant: -12), scroll.topAnchor.constraint(equalTo: top.bottomAnchor, constant: 8), scroll.leadingAnchor.constraint(equalTo: glass.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: glass.trailingAnchor), scroll.bottomAnchor.constraint(equalTo: foot.topAnchor, constant: -4), foot.leadingAnchor.constraint(equalTo: glass.leadingAnchor, constant: 14), foot.trailingAnchor.constraint(lessThanOrEqualTo: glass.trailingAnchor, constant: -14), foot.bottomAnchor.constraint(equalTo: glass.bottomAnchor, constant: -9), hint.centerXAnchor.constraint(equalTo: glass.centerXAnchor), hint.centerYAnchor.constraint(equalTo: glass.centerYAnchor)])
        refresh()
    }
    private func refresh() {
        grid.reloadData()
        count.stringValue = store.items.isEmpty ? job.words("暂存架", "Shelf") : job.words("全部 \(store.items.count) 件", "All \(store.items.count)")
        hint.isHidden = !store.items.isEmpty
        foot.isHidden = !store.items.contains { $0.path != nil }
    }
    /// 出现在指针旁，或者上次放的地方。
    private func appear(near: Bool) {
        let screen = mouseScreen.visibleFrame
        let mouse = NSEvent.mouseLocation
        var place = store.frame ?? CGRect(x: screen.maxX - 320, y: screen.midY - 110, width: 300, height: 220)
        if near { place.origin = CGPoint(x: mouse.x + 24, y: mouse.y - place.height / 2) }
        if near || !NSScreen.screens.contains(where: { $0.visibleFrame.intersects(place) }) {
            if place.maxX > screen.maxX, near { place.origin.x = mouse.x - place.width - 24 }
            place.origin = CGPoint(x: min(max(place.minX, screen.minX), screen.maxX - place.width), y: min(max(place.minY, screen.minY), screen.maxY - place.height))
        }
        setFrame(place, display: true)
        refresh()
        orderFrontRegardless()
    }
    func windowDidMove(_: Notification) { if isVisible { store.frame = frame; later() } }
    func windowDidResize(_: Notification) { if isVisible { store.frame = frame; later() } }
    private var waiting: DispatchWorkItem?
    private func later() {
        waiting?.cancel()
        let next = DispatchWorkItem { [weak self] in self?.save() }
        waiting = next
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: next)
    }
    /// 拖走以后。没人接就不动。
    private func left(_ ids: Set<String>, _ operation: NSDragOperation) {
        guard operation != [] else { return }
        if keepAfter { return refresh() }
        // 自己存的那份对方可能还在读，先不删文件
        forget(ids)
        if store.items.isEmpty { orderOut(nil) }
    }

    // MARK: 菜单和按钮
    private var picked: [Item] { grid.selectionIndexPaths.map(\.item).sorted().compactMap { store.items.indices.contains($0) ? store.items[$0] : nil } }
    private func menu() -> NSMenu {
        let menu = NSMenu()
        for (title, action) in [(job.words("打开", "Open"), #selector(open)), (job.words("在访达里显示", "Show in Finder"), #selector(show)), (job.words("复制", "Copy"), #selector(copyPicked)), (job.words("从架子上拿掉", "Remove from shelf"), #selector(drop))] { menu.addItem(withTitle: title, action: action, keyEquivalent: "").target = self }
        return menu
    }
    @objc private func open() { for one in picked { if let url = one.url ?? one.link.flatMap(URL.init(string:)) { NSWorkspace.shared.open(url) } } }
    @objc private func show() { NSWorkspace.shared.activateFileViewerSelecting(picked.compactMap(\.url)) }
    @objc private func copyPicked() { let all = picked.compactMap(\.writer); guard !all.isEmpty else { return }; NSPasteboard.general.clearContents(); NSPasteboard.general.writeObjects(all) }
    @objc private func drop() { remove(Set(picked.map(\.id))) }
    @objc private func hide() { orderOut(nil) }
    @objc private func share(_ sender: NSButton) {
        let all: [Any] = store.items.compactMap { $0.url ?? $0.link.flatMap(URL.init(string:)) ?? $0.text }
        if !all.isEmpty { NSSharingServicePicker(items: all).show(relativeTo: sender.bounds, of: sender, preferredEdge: .minY) }
    }

    // MARK: 格子
    func collectionView(_: NSCollectionView, numberOfItemsInSection _: Int) -> Int { store.items.count }
    func collectionView(_ view: NSCollectionView, itemForRepresentedObjectAt path: IndexPath) -> NSCollectionViewItem {
        let cell = view.makeItem(withIdentifier: Cell.name, for: path) as! Cell
        cell.show(store.items[path.item], missing: job.words("找不到了：", "Missing: "))
        return cell
    }
    func collectionView(_: NSCollectionView, canDragItemsAt _: Set<IndexPath>, with _: NSEvent) -> Bool { true }
    func collectionView(_: NSCollectionView, pasteboardWriterForItemAt path: IndexPath) -> NSPasteboardWriting? { store.items[path.item].writer }
    private var dragged: Set<String> = []
    /// 还不知道拖的是哪几件时，按有文件算，宁可少给。
    private var mask: NSDragOperation { DropShelf.allowed(files: dragged.isEmpty || store.items.contains { dragged.contains($0.id) && $0.path != nil }, command: DropShelf.commandDown) }
    func collectionView(_: NSCollectionView, draggingSession _: NSDraggingSession, willBeginAt _: NSPoint, forItemsAt paths: Set<IndexPath>) { dragged = Set(paths.map { store.items[$0.item].id }) }
    func collectionView(_: NSCollectionView, draggingSession _: NSDraggingSession, endedAt _: NSPoint, dragOperation operation: NSDragOperation) { left(dragged, operation); dragged = [] }
}
