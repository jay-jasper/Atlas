import AppKit

/// 一个账号。`kind` 是 github 或 gitlab，`base` 是自建的地址，官方的空着。
struct Account { let id, kind, base, token: String }
let net: URLSession = { let c = URLSessionConfiguration.ephemeral; (c.timeoutIntervalForRequest, c.requestCachePolicy) = (20, .reloadIgnoringLocalCacheData); return URLSession(configuration: c) }()

func get(_ account: Account, _ path: String, _ query: [String: String] = [:]) async throws -> Any {
    let clean = account.base.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
    let hub = account.kind == "github"
    let root = hub ? (clean.isEmpty ? "https://api.github.com" : clean + "/api/v3") : (clean.isEmpty ? "https://gitlab.com" : clean) + "/api/v4"
    guard var parts = URLComponents(string: root + path), parts.host != nil, ["https", "http"].contains(parts.scheme) else { throw Problem("地址写得不对", "That address isn’t valid") }
    if !query.isEmpty { parts.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
    var request = URLRequest(url: parts.url!)
    if hub { request.setValue("Bearer \(account.token)", forHTTPHeaderField: "Authorization"); request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept") } else { request.setValue(account.token, forHTTPHeaderField: "PRIVATE-TOKEN") }
    let (data, answer) = try await net.data(for: request)
    let code = (answer as? HTTPURLResponse)?.statusCode ?? 0
    guard code == 200 else {
        if code == 401 { throw Problem("令牌不对，或者过期了", "The token is wrong or has expired") }
        if code == 403 { throw Problem("令牌的权限不够，或者问得太勤", "The token lacks access, or there were too many requests") }
        throw Problem("对方回了 \(code)", "The server answered \(code)")
    }
    return try JSONSerialization.jsonObject(with: data)
}
func row(_ account: Account, _ why: String, _ id: Any?, _ title: String, _ place: String, _ link: String, _ at: String) -> [String: Any] {
    ["id": "\(account.id) \(why) \(id ?? link)", "why": why, "title": title, "place": place, "link": link, "at": at]
}
func hub(_ account: Account) async throws -> [[String: Any]] {
    let since = ISO8601DateFormatter.string(from: Date().addingTimeInterval(-14 * 86400), timeZone: .gmt, formatOptions: .withFullDate)
    let asks = [("review", "is:open is:pr archived:false review-requested:@me"), ("failed", "is:open is:pr archived:false author:@me status:failure"), ("mention", "mentions:@me -author:@me archived:false updated:>\(since)")]
    var out: [[String: Any]] = []
    for (why, query) in asks {
        let d = try await get(account, "/search/issues", ["q": query, "sort": "updated", "per_page": "50"]) as? [String: Any]
        out += (d?["items"] as? [[String: Any]] ?? []).map { one in
            let repo = (one["repository_url"] as? String ?? "").split(separator: "/").suffix(2).joined(separator: "/")
            return row(account, why, one["id"], one["title"] as? String ?? "", "\(repo) #\(one["number"] as? Int ?? 0)", one["html_url"] as? String ?? "", one["updated_at"] as? String ?? "")
        }
    }
    return out
}
func lab(_ account: Account) async throws -> [[String: Any]] {
    let me = try await get(account, "/user") as? [String: Any]
    let name = { (one: [String: Any]) in (one["references"] as? [String: Any])?["full"] as? String ?? "" }
    let asked = try await get(account, "/merge_requests", ["scope": "all", "state": "opened", "reviewer_id": "\(me?["id"] as? Int ?? 0)", "per_page": "50"]) as? [[String: Any]] ?? []
    var out = asked.filter { $0["draft"] as? Bool != true }.map { row(account, "review", $0["id"], $0["title"] as? String ?? "", name($0), $0["web_url"] as? String ?? "", $0["updated_at"] as? String ?? "") }
    let todos = try await get(account, "/todos", ["state": "pending", "per_page": "100"]) as? [[String: Any]] ?? []
    out += todos.compactMap { one in
        let kinds = ["build_failed": "failed", "mentioned": "mention", "directly_addressed": "mention"]
        guard let why = kinds[one["action_name"] as? String ?? ""] else { return nil }
        let target = one["target"] as? [String: Any]
        return row(account, why, one["id"], target?["title"] as? String ?? one["body"] as? String ?? "", (one["project"] as? [String: Any])?["path_with_namespace"] as? String ?? "", one["target_url"] as? String ?? "", one["updated_at"] as? String ?? "")
    }
    return out
}
if CommandLine.arguments.dropFirst().first == "open" {
    if let url = URL(string: CommandLine.arguments.last ?? ""), ["https", "http"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    exit(0)
}
let list = ((try? JSONSerialization.jsonObject(with: given())) as? [[String: String]] ?? []).map { Account(id: $0["id"] ?? "", kind: $0["kind"] ?? "", base: $0["base"] ?? "", token: $0["token"] ?? "") }
Task {
    // 一个账号读不到，不影响别的，也不当成"没有"
    let all = await withTaskGroup(of: [String: Any].self) { group in
        for one in list { group.addTask { do { return ["id": one.id, "rows": try await one.kind == "github" ? hub(one) : lab(one)] } catch { return ["id": one.id, "failed": explain(error)] } } }
        return await group.reduce(into: [[String: Any]]()) { $0.append($1) }
    }
    tell(all)
    exit(0)
}
RunLoop.main.run()
