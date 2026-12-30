import AppKit

/// 菜单的名字能用拼音和首字母找。系统把多音字一律念成最常见的那个音，菜单里常见的几个先换成同音字，
/// 不然“重做”只能用 zhongzuo 找到。菜单栏项目搜索也用这个文件，见它的 flags。
private let sounds: [(NSRegularExpression, String)] = [
    ("重(?=[做新命复置启载排试设组绘])", "虫"), ("长(?=[截度按宽边])", "常"), ("(?<=[延加])长", "常"), ("调(?=[整大小节高低暗亮])", "条"),
    ("行(?=[距高号首尾数间])", "航"), ("(?<=[换多单整空每银])行", "航"), ("还(?=原)", "环"),
].map { (try! NSRegularExpression(pattern: $0.0), $0.1) }
private let doubtful = CharacterSet(charactersIn: "重长调行还")
func findable(_ name: String) -> String {
    guard name.rangeOfCharacter(from: doubtful) != nil else { return searchable(name) }
    let said = sounds.reduce(name) { text, one in one.0.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: one.1) }
    // 第一行是原文，换过字的那份只取读音
    return ([name.lowercased()] + searchable(said).split(separator: "\n", omittingEmptySubsequences: false).dropFirst().map(String.init)).joined(separator: "\n")
}
/// 菜单一条条的，父级的名字反复出现，算过就记着。
struct Finder {
    private var known: [String: String] = [:]
    mutating func names(_ titles: [String]) -> [String] {
        titles.map { title in
            if let old = known[title] { return old }
            let new = findable(title)
            known[title] = new
            return new
        }
    }
}
/// 读菜单，每一条多给一份用来找的字。应用没反应就直说，不让人以为它没有菜单。
func findableMenus(_ args: [String]) throws -> Any {
    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1)
    let from = Date()
    guard var story = try menuJobs["menus"]!(args) as? [String: Any], var items = story["items"] as? [[String: Any]] else { return [:] as [String: Any] }
    if items.isEmpty, Date().timeIntervalSince(from) > 0.9 { throw Problem("\(story["app"] ?? "这个应用")没反应，等它缓过来再试", "\(story["app"] ?? "This app") isn’t responding. Try again in a moment") }
    var finder = Finder()
    for n in items.indices { items[n]["find"] = finder.names(items[n]["titles"] as? [String] ?? []) }
    story["items"] = items
    return story
}
