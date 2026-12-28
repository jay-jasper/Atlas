import AppKit

let net: URLSession = { let c = URLSessionConfiguration.ephemeral; (c.timeoutIntervalForRequest, c.timeoutIntervalForResource) = (20, 60); c.httpAdditionalHeaders = ["User-Agent": "Mozilla/5.0 (Macintosh) FeedReader/1.0", "Accept": "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/html;q=0.8, */*;q=0.5"]; return URLSession(configuration: c) }()

struct Post { var (id, title, link, body, at) = ("", "", "", "", 0.0) }
struct Feed { var (title, site, entries) = ("", "", [Post]()) }

// MARK: 日期
let stamps: [DateFormatter] = ["EEE, d MMM yyyy HH:mm:ss Z", "EEE, d MMM yyyy HH:mm:ss zzz", "EEE, d MMM yyyy HH:mm Z", "d MMM yyyy HH:mm:ss Z", "yyyy-MM-dd'T'HH:mm:ssZZZZZ", "yyyy-MM-dd'T'HH:mm:ss.SSSZZZZZ", "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd"].map { let f = DateFormatter(); (f.locale, f.dateFormat) = (Locale(identifier: "en_US_POSIX"), $0); return f }
let dating = NSLock()
func when(_ text: String?) -> Double {
    guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return 0 }
    return dating.withLock { stamps.lazy.compactMap { $0.date(from: text) }.first.map { $0.timeIntervalSince1970 * 1000 } ?? 0 }
}

// MARK: HTML 变成 Markdown，在应用里看
func document(_ html: String) -> XMLDocument? { try? XMLDocument(xmlString: html, options: [.documentTidyHTML, .nodePreserveWhitespace]) }
func attribute(_ node: XMLNode, _ name: String) -> String { (node as? XMLElement)?.attribute(forName: name)?.stringValue ?? "" }
let skipped: Set<String> = ["script", "style", "noscript", "iframe", "svg", "nav", "form", "button", "footer", "aside", "head", "template", "video", "audio"]
func markdown(_ node: XMLNode, _ base: URL?, list: String = "") -> String {
    if node.kind == .text {
        let flat = (node.stringValue ?? "").replacingOccurrences(of: "[\\s\\u00a0]+", with: " ", options: .regularExpression)
        return flat.replacingOccurrences(of: "([\\\\`*_\\[\\]<>#|])", with: "\\\\$1", options: .regularExpression)
    }
    let name = node.name?.lowercased() ?? ""
    if skipped.contains(name) || attribute(node, "aria-hidden") == "true" { return "" }
    let kids = { (list: String) in (node.children ?? []).map { markdown($0, base, list: list) }.joined() }
    let around = { (mark: String) -> String in let t = kids(list); let clean = t.trimmingCharacters(in: .whitespacesAndNewlines); return clean.isEmpty ? t : "\(t.hasPrefix(" ") ? " " : "")\(mark)\(clean)\(mark)\(t.hasSuffix(" ") ? " " : "")" }
    switch name {
    case "h1", "h2", "h3", "h4", "h5", "h6": return "\n\n\(String(repeating: "#", count: Int(name.dropFirst())!)) \(kids(list).trimmingCharacters(in: .whitespacesAndNewlines))\n\n"
    case "p", "figure", "section", "article", "header": return "\n\n\(kids(list).trimmingCharacters(in: .whitespaces))\n\n"
    case "div": return "\n\(kids(list))\n"
    case "br": return "  \n"
    case "hr": return "\n\n---\n\n"
    case "strong", "b": return around("**")
    case "em", "i", "cite": return around("*")
    case "del", "s": return around("~~")
    case "code", "kbd", "samp": let t = node.stringValue ?? ""; return t.isEmpty ? "" : t.contains("`") ? "`` \(t) ``" : "`\(t)`"
    case "pre": return "\n\n```\n\((node.stringValue ?? "").trimmingCharacters(in: .newlines))\n```\n\n"
    case "a":
        let (text, to) = (kids(list), URL(string: attribute(node, "href"), relativeTo: base)?.absoluteString ?? "")
        guard ["http", "https"].contains(URL(string: to)?.scheme ?? ""), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !text.contains("\n\n") else { return text }
        return "[\(text.trimmingCharacters(in: .whitespacesAndNewlines))](\(to.replacingOccurrences(of: "(", with: "%28").replacingOccurrences(of: ")", with: "%29")))"
    case "img":
        // 图片不下载，只留说明；想看图就去原网页
        let alt = attribute(node, "alt").trimmingCharacters(in: .whitespacesAndNewlines)
        return alt.isEmpty ? "" : "*\(say("图：", "Image: "))\(alt.replacingOccurrences(of: "*", with: ""))*"
    case "blockquote": return "\n\n" + kids("").trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n").map { "> \($0)" }.joined(separator: "\n") + "\n\n"
    case "ul", "ol":
        let items = (node.children ?? []).filter { $0.name?.lowercased() == "li" }
        return "\n\n" + items.enumerated().map { n, li in
            let mark = name == "ol" ? "\(n + 1). " : "- "
            let text = (li.children ?? []).map { markdown($0, base, list: list) }.joined().trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n{2,}", with: "\n", options: .regularExpression)
            return mark + text.replacingOccurrences(of: "\n", with: "\n" + String(repeating: " ", count: mark.count))
        }.joined(separator: "\n") + "\n\n"
    case "tr": return "\n" + (node.children ?? []).filter { ["td", "th"].contains($0.name?.lowercased() ?? "") }.map { markdown($0, base).trimmingCharacters(in: .whitespacesAndNewlines) }.joined(separator: "  ") + "  "
    default: return kids(list)
    }
}
func tidy(_ text: String) -> String { text.replacingOccurrences(of: "[ \\t]+\\n[ \\t]*\\n", with: "\n\n", options: .regularExpression).replacingOccurrences(of: "\\n{3,}", with: "\n\n", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines) }
func article(html: String, base: URL?) -> String {
    let plain = !html.contains("<")
    if plain { return html.trimmingCharacters(in: .whitespacesAndNewlines) }
    return document(html)?.rootElement().map { tidy(markdown($0, base)) } ?? ""
}
/// 网页里哪块是正文：直接装着最多段落文字的那个。
func mainPart(_ page: XMLDocument) -> XMLNode? {
    if let one = try? page.nodes(forXPath: "//*[local-name()='article']"), one.count == 1, (one[0].stringValue ?? "").count > 400 { return one[0] }
    var score: [ObjectIdentifier: (XMLNode, Int)] = [:]
    for p in (try? page.nodes(forXPath: "//*[local-name()='p']")) ?? [] {
        let n = (p.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).count
        guard n > 25 else { continue }
        // 段落有时外面多包一层，上一层也算一半
        for (up, share) in [(p.parent, 2), (p.parent?.parent, 1)] { if let up { score[ObjectIdentifier(up), default: (up, 0)].1 += n * share } }
    }
    return score.values.max { $0.1 < $1.1 }?.0 ?? (try? page.nodes(forXPath: "//*[local-name()='main' or local-name()='body']"))?.first
}
func decode(_ data: Data, _ answer: URLResponse) -> String {
    var name = answer.textEncodingName
    if name == nil { let head = String(decoding: data.prefix(2048), as: UTF8.self); name = head.range(of: "(?<=charset=[\"']?)[A-Za-z0-9_-]+", options: .regularExpression).map { String(head[$0]) } }
    let code = name.map { CFStringConvertIANACharSetNameToEncoding($0 as CFString) } ?? kCFStringEncodingInvalidId
    return (code == kCFStringEncodingInvalidId ? nil : String(data: data, encoding: String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(code)))) ?? String(decoding: data, as: UTF8.self)
}

// MARK: 读源
func parse(_ data: Data, _ url: URL) -> Feed? {
    if let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let items = j["items"] as? [[String: Any]] {
        return Feed(title: j["title"] as? String ?? "", site: j["home_page_url"] as? String ?? "", entries: items.map { i in
            let link = i["url"] as? String ?? i["external_url"] as? String ?? ""
            return Post(id: "\(i["id"] ?? link)", title: i["title"] as? String ?? "", link: link, body: article(html: i["content_html"] as? String ?? i["content_text"] as? String ?? i["summary"] as? String ?? "", base: URL(string: link)), at: when(i["date_published"] as? String))
        })
    }
    guard let doc = try? XMLDocument(data: data, options: [.nodeLoadExternalEntitiesNever]), let root = doc.rootElement(), ["rss", "feed", "RDF"].contains(root.localName ?? "") else { return nil }
    let kids = { (node: XMLNode, name: String) in (node.children ?? []).filter { $0.localName == name } }
    let text = { (node: XMLNode, names: [String]) -> String in for name in names { if let t = kids(node, name).first(where: { !($0.stringValue ?? "").isEmpty })?.stringValue { return t.trimmingCharacters(in: .whitespacesAndNewlines) } }; return "" }
    let atom = root.localName == "feed"
    let channel = atom ? root : kids(root, "channel").first ?? root
    let link = { (node: XMLNode) -> String in
        let all = kids(node, "link")
        let best = all.first { ["", "alternate"].contains(attribute($0, "rel")) && !attribute($0, "href").isEmpty }.map { attribute($0, "href") } ?? all.first { !($0.stringValue ?? "").isEmpty }?.stringValue ?? ""
        return URL(string: best.trimmingCharacters(in: .whitespacesAndNewlines), relativeTo: url)?.absoluteString ?? ""
    }
    let plain = { (html: String) in html.contains("<") || html.contains("&") ? (document(html)?.rootElement()?.stringValue ?? html).trimmingCharacters(in: .whitespacesAndNewlines) : html }
    let nodes = atom ? kids(root, "entry") : kids(channel, "item") + (channel === root ? [] : kids(root, "item"))
    return Feed(title: plain(text(channel, ["title"])), site: link(channel), entries: nodes.map { n in
        let to = link(n)
        let content = kids(n, "encoded").first ?? kids(n, "content").first ?? kids(n, "description").first ?? kids(n, "summary").first
        // Atom 的 xhtml 正文直接写在里面，不是文字
        let html = content.map { c in attribute(c, "type") == "xhtml" ? (c.children ?? []).map(\.xmlString).joined() : c.stringValue ?? "" } ?? ""
        let id = text(n, ["guid", "id"])
        return Post(id: id.isEmpty ? to : id, title: plain(text(n, ["title"])), link: to, body: article(html: html, base: URL(string: to)), at: when(text(n, ["pubDate", "published", "updated", "date"])))
    })
}
func fetch(_ url: URL, _ marks: [String: String] = [:]) async throws -> (Data, HTTPURLResponse) {
    guard ["http", "https"].contains(url.scheme) else { throw Problem("网址要以 https:// 开头", "The address must start with https://") }
    var request = URLRequest(url: url)
    for (key, value) in marks where !value.isEmpty { request.setValue(value, forHTTPHeaderField: key) }
    let (data, answer) = try await net.data(for: request)
    let code = (answer as! HTTPURLResponse).statusCode
    guard code == 200 || code == 304 else { throw Problem("网站回了 \(code)", "The site answered \(code)") }
    return (data, answer as! HTTPURLResponse)
}
func pack(_ feed: Feed, _ url: URL, _ answer: HTTPURLResponse) -> [String: Any] {
    ["url": url.absoluteString, "title": feed.title.isEmpty ? url.host ?? "" : feed.title, "site": feed.site, "etag": answer.value(forHTTPHeaderField: "ETag") ?? "", "modified": answer.value(forHTTPHeaderField: "Last-Modified") ?? "",
     "entries": feed.entries.prefix(200).map { ["id": $0.id, "title": $0.title.isEmpty ? String($0.body.prefix(60)) : $0.title, "link": $0.link, "body": $0.body, "at": $0.at] }]
}
/// 贴的是网页就找它写的源，再试几个常见的地方。
func find(_ typed: String) async throws -> [String: Any] {
    let text = typed.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "^feed:(//)?", with: "", options: .regularExpression)
    guard let url = URL(string: text.contains("://") ? text : "https://\(text)"), url.host != nil else { throw Problem("这不像网址", "That doesn’t look like an address") }
    let (data, answer) = try await fetch(url)
    let real = answer.url ?? url
    if let feed = parse(data, real) { return pack(feed, real, answer) }
    let page = document(decode(data, answer))
    var tries = ((try? page?.nodes(forXPath: "//*[local-name()='link'][@rel='alternate']")) ?? []).filter { attribute($0, "type").range(of: "rss|atom|feed\\+json", options: .regularExpression) != nil }.map { attribute($0, "href") }
    tries += ["/feed", "/rss", "/feed.xml", "/rss.xml", "/atom.xml", "/index.xml"]
    for one in tries {
        guard let to = URL(string: one, relativeTo: real)?.absoluteURL, let (data, answer) = try? await fetch(to), let feed = parse(data, to) else { continue }
        return pack(feed, answer.url ?? to, answer)
    }
    throw Problem("这个网站没有提供订阅源", "This site doesn’t offer a feed")
}
func wait(_ job: @escaping () async throws -> Any) -> Never {
    Task { do { tell(try await job()); exit(0) } catch { give(up: explain(error)) } }
    RunLoop.main.run()
    exit(0)
}
let arguments = Array(CommandLine.arguments.dropFirst())
switch arguments.first {
case "find": wait { try await find(arguments[1]) }
case "load":
    // [{url, etag, modified}]：没变的不重下，一个失败不影响别的
    let list = (try? JSONSerialization.jsonObject(with: given()) as? [[String: String]]) ?? []
    wait {
        await withTaskGroup(of: Void.self) { group in
            var rest = list.makeIterator()
            func one() {
                guard let f = rest.next(), let address = f["url"] else { return }
                group.addTask {
                    do {
                        guard let url = URL(string: address) else { throw Problem("网址不对", "Bad address") }
                        let (data, answer) = try await fetch(url, ["If-None-Match": f["etag"] ?? "", "If-Modified-Since": f["modified"] ?? ""])
                        if answer.statusCode == 304 { tell(["of": address, "same": true]); return }
                        guard let feed = parse(data, url) else { throw Problem("内容不是订阅源了", "This is no longer a feed") }
                        tell(pack(feed, url, answer).merging(["of": address]) { $1 })
                    } catch { tell(["of": address, "failed": explain(error)]) }
                }
            }
            for _ in 0..<8 { one() }
            while await group.next() != nil { one() }
        }
        return ["over": true]
    }
case "full":
    wait {
        guard let url = URL(string: arguments[1]) else { throw Problem("网址不对", "Bad address") }
        let (data, answer) = try await fetch(url)
        guard let page = document(decode(data, answer)), let part = mainPart(page) else { throw Problem("没找到正文", "Couldn’t find the article") }
        let text = tidy(markdown(part, answer.url))
        guard text.count > 80 else { throw Problem("没找到正文，可能要登录或者靠脚本才显示", "Couldn’t find the article. It may need a sign-in or scripts") }
        return text
    }
case "opml":
    guard let doc = try? XMLDocument(data: given(), options: [.nodeLoadExternalEntitiesNever]) else { give(up: say("这不是 OPML 文件", "This isn’t an OPML file")) }
    tell(((try? doc.nodes(forXPath: "//outline[@xmlUrl]")) ?? []).map { ["url": attribute($0, "xmlUrl"), "title": attribute($0, "title").isEmpty ? attribute($0, "text") : attribute($0, "title")] })
case "open": if let url = URL(string: arguments[1]), ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }; tell(true)
case "check":
    let html = "<div><p>Hello <b>bold</b> and <a href='/x'>link</a> 1*2</p><ul><li>one</li><li>two <code>a_b</code></li></ul><pre>x\n  y</pre><script>bad()</script><img alt='猫'></div>"
    let rss = "<rss version='2.0' xmlns:content='http://purl.org/rss/1.0/modules/content/'><channel><title>T &amp; U</title><link>https://a.com</link><item><title>一</title><link>https://a.com/1</link><guid>g1</guid><pubDate>Fri, 25 Dec 2026 10:00:00 +0800</pubDate><description>short</description><content:encoded><![CDATA[<p>正文</p>]]></content:encoded></item></channel></rss>"
    let atom = "<feed xmlns='http://www.w3.org/2005/Atom'><title>A</title><link rel='self' href='https://b.com/f'/><link href='https://b.com/'/><entry><title>e</title><id>i</id><link href='/2'/><updated>2026-12-25T10:00:00Z</updated><content type='xhtml'><div xmlns='http://www.w3.org/1999/xhtml'><p>x<em>y</em></p></div></content></entry></feed>"
    let show = { (f: Feed?) in f.map { "\($0.title)|\($0.site)|" + $0.entries.map { "\($0.id)|\($0.title)|\($0.link)|\($0.body)|\(Int($0.at))" }.joined() } ?? "-" }
    tell([article(html: html, base: URL(string: "https://a.com")), show(parse(Data(rss.utf8), URL(string: "https://a.com/f")!)), show(parse(Data(atom.utf8), URL(string: "https://b.com/f")!)), show(parse(Data("<html></html>".utf8), URL(string: "https://b.com")!))])
default: give(up: "unknown")
}
