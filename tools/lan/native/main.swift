import AppKit
import CryptoKit
import Network
import UniformTypeIdentifiers

// 用 LocalSend 的协议 2.1，手机、Windows、Linux 上的 LocalSend 都能互传。
let usual: UInt16 = 53317
let group = "224.0.0.167"
let line = DispatchQueue(label: "lan")

struct Peer { var id = "", alias = "", model = "", address = "", port = usual, tls = true, seen = Date() }
struct Piece { var id = "", name = "", size = Int64(0), type = ""; var preview: String?; var token = UUID().uuidString; var got: Int64 = 0; var file: URL?; var done = false }
/// 别人发来的一批。
final class Arrival { let id = UUID().uuidString; var from = Peer(); var pieces: [String: Piece] = [:]; var answer: ((Int, Any?) -> Void)?; var accepted = false; var last = Date(); var saved: [URL] = []; var folders: [String: String] = [:] }

var alias = Host.current().localizedName ?? "Mac"
var folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
var port = usual
var peers: [String: Peer] = [:]
var arrival: Arrival?
var sending: [String: Sender] = [:]

// MARK: 证书：别人靠它的指纹认出是同一台电脑
struct Proof { let identity: sec_identity_t; let print: String }
func proof() -> Proof? {
    guard #available(macOS 15, *) else { return nil }
    let (p12, key, cert) = (dataFolder.appendingPathComponent("lan.p12"), dataFolder.appendingPathComponent("lan.key"), dataFolder.appendingPathComponent("lan.pem"))
    if !FileManager.default.fileExists(atPath: p12.path) {
        defer { try? FileManager.default.removeItem(at: key); try? FileManager.default.removeItem(at: cert) }
        guard (try? must("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650", "-subj", "/CN=LocalSend User", "-keyout", key.path, "-out", cert.path])) != nil,
              (try? must("/usr/bin/openssl", ["pkcs12", "-export", "-inkey", key.path, "-in", cert.path, "-out", p12.path, "-passout", "pass:atlas"])) != nil else { return nil }
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: p12.path)
    }
    var items: CFArray?
    // 只放在内存里，不往用户的钥匙串里加东西
    guard let data = try? Data(contentsOf: p12), SecPKCS12Import(data as CFData, [kSecImportExportPassphrase: "atlas", kSecImportToMemoryOnly: true] as CFDictionary, &items) == errSecSuccess, let one = (items as? [[String: Any]])?.first else { return nil }
    let identity = one[kSecImportItemIdentity as String] as! SecIdentity
    var certificate: SecCertificate?
    SecIdentityCopyCertificate(identity, &certificate)
    guard let certificate, let made = sec_identity_create(identity) else { return nil }
    return Proof(identity: made, print: SHA256.hash(data: SecCertificateCopyData(certificate) as Data).map { String(format: "%02X", $0) }.joined())
}
let mine = proof()
let me = mine?.print ?? { let f = dataFolder.appendingPathComponent("id"); if let old = try? String(contentsOf: f, encoding: .utf8) { return old }; let new = UUID().uuidString; try? new.write(to: f, atomically: true, encoding: .utf8); return new }()
func info(announce: Bool? = nil) -> [String: Any] {
    var one: [String: Any] = ["alias": alias, "version": "2.1", "deviceModel": "Mac", "deviceType": "desktop", "fingerprint": me, "port": Int(port), "protocol": mine == nil ? "http" : "https", "download": false]
    if let announce { one["announce"] = announce; one["announcement"] = announce }
    return one
}
func json(_ value: Any) -> Data { (try? JSONSerialization.data(withJSONObject: value)) ?? Data() }
func show() { tell(["devices": peers.values.sorted { $0.alias < $1.alias }.map { ["id": $0.id, "alias": $0.alias, "model": $0.model, "address": $0.address] }]) }
@discardableResult func meet(_ d: [String: Any], at address: String, port seen: UInt16? = nil, tls: Bool? = nil) -> Peer? {
    guard let print = d["fingerprint"] as? String ?? d["alias"] as? String, print != me else { return nil }
    let one = Peer(id: print, alias: String((d["alias"] as? String ?? address).prefix(60)), model: d["deviceModel"] as? String ?? "", address: address, port: seen ?? (d["port"] as? Int).flatMap(UInt16.init(exactly:)) ?? usual, tls: tls ?? (d["protocol"] as? String != "http"), seen: Date())
    peers[print] = one
    show()
    return one
}

// MARK: 在局域网里喊一声
func addresses() -> [in_addr] {
    var (first, out): (UnsafeMutablePointer<ifaddrs>?, [in_addr]) = (nil, [])
    guard getifaddrs(&first) == 0 else { return [] }
    defer { freeifaddrs(first) }
    for one in sequence(first: first!, next: { $0.pointee.ifa_next }) {
        let flags = Int32(one.pointee.ifa_flags)
        guard let a = one.pointee.ifa_addr, a.pointee.sa_family == AF_INET, flags & IFF_UP != 0, flags & IFF_LOOPBACK == 0, flags & IFF_POINTOPOINT == 0, flags & IFF_MULTICAST != 0 else { continue }
        out.append(a.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr })
    }
    return out
}
func text(_ address: in_addr) -> String { String(cString: inet_ntoa(address)) }
let udp = socket(AF_INET, SOCK_DGRAM, 0)
var source: DispatchSourceRead?
var joined = Set<UInt32>()
func join() {
    for one in addresses() where !joined.contains(one.s_addr) {
        var ask = ip_mreq(imr_multiaddr: in_addr(s_addr: inet_addr(group)), imr_interface: one)
        if setsockopt(udp, IPPROTO_IP, IP_ADD_MEMBERSHIP, &ask, socklen_t(MemoryLayout<ip_mreq>.size)) == 0 { joined.insert(one.s_addr) }
    }
}
func hear() {
    var (yes, here) = (Int32(1), sockaddr_in())
    setsockopt(udp, SOL_SOCKET, SO_REUSEADDR, &yes, 4)
    setsockopt(udp, SOL_SOCKET, SO_REUSEPORT, &yes, 4)
    (here.sin_family, here.sin_port, here.sin_addr.s_addr) = (sa_family_t(AF_INET), usual.bigEndian, INADDR_ANY)
    guard withUnsafePointer(to: &here, { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(udp, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }) == 0 else { return }
    join()
    source = DispatchSource.makeReadSource(fileDescriptor: udp, queue: line)
    source?.setEventHandler {
        var (bytes, from, size) = ([UInt8](repeating: 0, count: 8192), sockaddr_in(), socklen_t(MemoryLayout<sockaddr_in>.size))
        let n = withUnsafeMutablePointer(to: &from) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { recvfrom(udp, &bytes, bytes.count, 0, $0, &size) } }
        guard n > 0, let d = try? JSONSerialization.jsonObject(with: Data(bytes[0..<n])) as? [String: Any], let peer = meet(d, at: text(from.sin_addr)) else { return }
        // 对方在喊人，回一声；连不上它的端口就用同样的办法喊回去
        if d["announce"] as? Bool == true || d["announcement"] as? Bool == true { Task { if (try? await call(peer, "register", body: json(info()))) == nil { line.async { shout(false) } } } }
    }
    source?.resume()
}
func shout(_ asking: Bool) {
    join()
    let data = json(info(announce: asking))
    var to = sockaddr_in()
    (to.sin_family, to.sin_port, to.sin_addr.s_addr) = (sa_family_t(AF_INET), usual.bigEndian, inet_addr(group))
    for var one in addresses() {
        setsockopt(udp, IPPROTO_IP, IP_MULTICAST_IF, &one, socklen_t(MemoryLayout<in_addr>.size))
        _ = data.withUnsafeBytes { raw in withUnsafePointer(to: &to) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { sendto(udp, raw.baseAddress, raw.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } } }
    }
}

// MARK: 当客户
/// 证书是自己签的，只认指纹：和它喊出来的一样才连。
final class Trust: NSObject, URLSessionTaskDelegate {
    let print: String?
    var sent: ((Int64) -> Void)?
    init(_ print: String?) { self.print = print }
    func urlSession(_: URLSession, didReceive challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        guard let trust = challenge.protectionSpace.serverTrust, let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first else { return (.performDefaultHandling, nil) }
        let found = SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map { String(format: "%02X", $0) }.joined()
        seen = found
        return print == nil || print!.uppercased() == found ? (.useCredential, URLCredential(trust: trust)) : (.cancelAuthenticationChallenge, nil)
    }
    var seen: String?
    func urlSession(_: URLSession, task _: URLSessionTask, didSendBodyData _: Int64, totalBytesSent: Int64, totalBytesExpectedToSend _: Int64) { sent?(totalBytesSent) }
}
func place(_ peer: Peer, _ path: String, _ query: [String: String] = [:]) -> URL {
    var parts = URLComponents()
    (parts.scheme, parts.host, parts.port, parts.path) = (peer.tls ? "https" : "http", peer.address, Int(peer.port), "/api/localsend/v2/\(path)")
    if !query.isEmpty { parts.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
    return parts.url!
}
func open(session trust: Trust, wait: Double) -> URLSession {
    let c = URLSessionConfiguration.ephemeral
    // 局域网里直接连，不走代理
    (c.timeoutIntervalForRequest, c.connectionProxyDictionary) = (wait, [:])
    return URLSession(configuration: c, delegate: trust, delegateQueue: nil)
}
func call(_ peer: Peer, _ path: String, _ query: [String: String] = [:], body: Data? = nil, wait: Double = 5) async throws -> (Int, Any?) {
    let trust = Trust(peer.tls && peer.id.count == 64 ? peer.id : nil)
    let net = open(session: trust, wait: wait)
    defer { net.finishTasksAndInvalidate() }
    var request = URLRequest(url: place(peer, path, query))
    if let body { (request.httpMethod, request.httpBody) = ("POST", body); request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
    let (data, answer) = try await net.data(for: request)
    return ((answer as? HTTPURLResponse)?.statusCode ?? 0, try? JSONSerialization.jsonObject(with: data))
}
/// 手输的地址：加密的、不加密的都试。
func visit(_ typed: String) async throws -> Peer {
    let clean = typed.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "^https?://", with: "", options: .regularExpression)
    let parts = clean.split(separator: ":")
    let host = String(parts.first ?? "")
    let to = parts.count > 1 ? UInt16(parts[1].prefix { $0.isNumber }) ?? usual : usual
    guard !host.isEmpty else { throw Problem("地址写得不对", "That address isn’t valid") }
    for tls in [true, false] {
        let trust = Trust(nil)
        let net = open(session: trust, wait: 4)
        defer { net.finishTasksAndInvalidate() }
        guard let (data, answer) = try? await net.data(from: place(Peer(address: host, port: to, tls: tls), "info")), (answer as? HTTPURLResponse)?.statusCode == 200, var d = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
        if let seen = trust.seen { d["fingerprint"] = seen }
        if let one = line.sync(execute: { meet(d, at: host, port: to, tls: tls) }) { return one }
        throw Problem("这是你自己这台电脑", "That’s this Mac")
    }
    throw Problem("连不上 \(host)。看看两边是不是在同一个网络，那边开着没有", "Couldn’t reach \(host). Check that both are on the same network and the other one is open")
}
final class Sender {
    let id: String
    var task: Task<Void, Never>?
    var remote: (Peer, String)?
    init(_ id: String) { self.id = id }
}
/// 文件夹拆成一个个文件，名字里带着在哪。
func unfold(_ paths: [String]) -> [(URL, String)] {
    paths.flatMap { path -> [(URL, String)] in
        let url = URL(fileURLWithPath: path)
        guard (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true else { return [(url, url.lastPathComponent)] }
        guard let all = FileManager.default.enumerator(at: url, includingPropertiesForKeys: [.isRegularFileKey]) else { return [] }
        return all.compactMap { $0 as? URL }.filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true && $0.lastPathComponent != ".DS_Store" }.map { ($0, url.lastPathComponent + "/" + $0.path.dropFirst(url.path.count + 1)) }
    }
}
func send(_ job: Sender, _ peer: Peer, _ paths: [String], _ words: String?) async throws {
    var files: [String: (URL?, Int64)] = [:]
    var listed: [String: Any] = [:]
    if let words {
        let id = UUID().uuidString
        files[id] = (nil, Int64(words.utf8.count))
        listed[id] = ["id": id, "fileName": "\(id).txt", "size": words.utf8.count, "fileType": "text/plain", "preview": words]
    }
    for (url, name) in unfold(paths) {
        guard let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize else { throw Problem("读不了 \(name)", "Can’t read \(name)") }
        let id = UUID().uuidString
        files[id] = (url, Int64(size))
        listed[id] = ["id": id, "fileName": name, "size": size, "fileType": UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"]
    }
    guard !files.isEmpty else { throw Problem("没有能发的文件", "There’s nothing to send") }
    tell(["progress": job.id, "at": 0, "text": say("等 \(peer.alias) 答应", "Waiting for \(peer.alias) to accept")])
    let (code, back) = try await call(peer, "prepare-upload", body: json(["info": info(), "files": listed]), wait: 300)
    switch code {
    case 200: break
    case 204: tell(["sent": job.id, "to": peer.alias]); return
    case 401: throw Problem("对方设了 PIN 码，先在那边关掉", "The other device requires a PIN. Turn it off there first")
    case 403: throw Problem("\(peer.alias) 没有接收", "\(peer.alias) declined")
    case 409: throw Problem("\(peer.alias) 正在收别的", "\(peer.alias) is busy with another transfer")
    default: throw Problem("对方回了 \(code)", "The other device answered \(code)")
    }
    guard let d = back as? [String: Any], let session = d["sessionId"] as? String, let tokens = d["files"] as? [String: String] else { throw Problem("看不懂对方的回答", "Couldn’t understand the other device") }
    line.sync { job.remote = (peer, session) }
    let total = max(1, tokens.keys.reduce(Int64(0)) { $0 + (files[$1]?.1 ?? 0) })
    var before = Int64(0)
    for (id, token) in tokens {
        try Task.checkCancellation()
        guard let (url, size) = files[id] else { continue }
        let trust = Trust(peer.tls && peer.id.count == 64 ? peer.id : nil)
        let net = open(session: trust, wait: 120)
        defer { net.finishTasksAndInvalidate() }
        var said = Date.distantPast
        let start = before
        trust.sent = { n in if Date().timeIntervalSince(said) > 0.15 { said = Date(); tell(["progress": job.id, "at": Double(start + n) / Double(total), "text": url?.lastPathComponent ?? ""]) } }
        var request = URLRequest(url: place(peer, "upload", ["sessionId": session, "fileId": id, "token": token]))
        request.httpMethod = "POST"
        request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        let (_, answer) = url == nil ? try await net.upload(for: request, from: Data((words ?? "").utf8)) : try await net.upload(for: request, fromFile: url!)
        let code = (answer as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else { throw Problem("发 \(url?.lastPathComponent ?? "") 时对方回了 \(code)", "The other device answered \(code) while sending \(url?.lastPathComponent ?? "")") }
        before += size
    }
    tell(["sent": job.id, "to": peer.alias])
}

// MARK: 当主人：一个只认这几条路的小服务器
final class Link {
    let socket: NWConnection
    let address: String
    private var buffer = Data()
    init(_ socket: NWConnection) {
        self.socket = socket
        if case let .hostPort(host, _) = socket.endpoint { address = "\(host)".replacingOccurrences(of: "::ffff:", with: "").split(separator: "%").first.map(String.init) ?? "" } else { address = "" }
    }
    func start() { socket.stateUpdateHandler = { [weak self] s in if case .failed = s { self?.gone?() } else if case .cancelled = s { self?.gone?() } }; socket.start(queue: line); head() }
    var gone: (() -> Void)?
    private func more(_ then: @escaping (Bool) -> Void) {
        socket.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { data, _, end, error in
            if let data { self.buffer.append(data) }
            then(error == nil && !(end && (data ?? Data()).isEmpty))
        }
    }
    private func head() {
        guard let end = buffer.range(of: Data("\r\n\r\n".utf8)) else {
            guard buffer.count < 65536 else { return socket.cancel() }
            return more { $0 ? self.head() : self.socket.cancel() }
        }
        let lines = String(decoding: buffer[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
        buffer = Data(buffer[end.upperBound...])
        let first = lines[0].split(separator: " ").map(String.init)
        guard first.count >= 2, let url = URLComponents(string: first[1]) else { return reply(400) }
        var headers: [String: String] = [:]
        for one in lines.dropFirst() { let p = one.split(separator: ":", maxSplits: 1).map(String.init); if p.count == 2 { headers[p[0].lowercased()] = p[1].trimmingCharacters(in: .whitespaces) } }
        if headers["expect"]?.lowercased() == "100-continue" { socket.send(content: Data("HTTP/1.1 100 Continue\r\n\r\n".utf8), completion: .contentProcessed { _ in }) }
        let query = Dictionary((url.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { $1 })
        route(first[0], url.path, query, headers)
    }
    /// 正文一段一段给，不整个放进内存。
    func body(_ headers: [String: String], _ each: @escaping (Data) -> Bool, _ done: @escaping (Bool) -> Void) {
        if headers["transfer-encoding"]?.lowercased().contains("chunked") == true { return chunk(each, done) }
        plain(Int64(headers["content-length"] ?? "") ?? 0, each) { ok in done(ok) }
    }
    private func plain(_ left: Int64, _ each: @escaping (Data) -> Bool, _ done: @escaping (Bool) -> Void) {
        guard left > 0 else { return done(true) }
        if buffer.isEmpty { return more { $0 ? self.plain(left, each, done) : done(false) } }
        let part = buffer.prefix(Int(min(left, Int64(buffer.count))))
        buffer = Data(buffer.dropFirst(part.count))
        guard each(Data(part)) else { return done(false) }
        plain(left - Int64(part.count), each, done)
    }
    private func chunk(_ each: @escaping (Data) -> Bool, _ done: @escaping (Bool) -> Void) {
        guard let end = buffer.range(of: Data("\r\n".utf8)) else { return more { $0 ? self.chunk(each, done) : done(false) } }
        guard let size = Int64(String(decoding: buffer[..<end.lowerBound], as: UTF8.self).split(separator: ";").first.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? "", radix: 16), size >= 0 else { return done(false) }
        buffer = Data(buffer[end.upperBound...])
        if size == 0 { return done(true) }
        plain(size, each) { ok in
            guard ok else { return done(false) }
            self.plain(2, { _ in true }) { $0 ? self.chunk(each, done) : done(false) }
        }
    }
    func reply(_ code: Int, _ value: Any? = nil) {
        let data = value.map(json) ?? Data()
        let head = "HTTP/1.1 \(code) \(code < 300 ? "OK" : "Error")\r\nContent-Type: application/json\r\nContent-Length: \(data.count)\r\nConnection: close\r\n\r\n"
        socket.send(content: Data(head.utf8) + data, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in line.asyncAfter(deadline: .now() + 1) { self.socket.cancel() } })
    }
    private func whole(_ headers: [String: String], _ then: @escaping ([String: Any]) -> Void) {
        var all = Data()
        body(headers, { all.append($0); return all.count < 8 << 20 }) { ok in
            guard ok, let d = try? JSONSerialization.jsonObject(with: all) as? [String: Any] else { return self.reply(400) }
            then(d)
        }
    }
    private func route(_ method: String, _ path: String, _ query: [String: String], _ headers: [String: String]) {
        switch (method, path) {
        case ("GET", "/api/localsend/v2/info"), ("GET", "/api/localsend/v1/info"): reply(200, info())
        case ("POST", "/api/localsend/v2/register"): whole(headers) { d in meet(d, at: self.address); self.reply(200, info()) }
        case ("POST", "/api/localsend/v2/prepare-upload"): whole(headers) { self.prepare($0) }
        case ("POST", "/api/localsend/v2/upload"): upload(query, headers)
        case ("POST", "/api/localsend/v2/cancel"): if let one = arrival, one.id == query["sessionId"], one.from.address == address { tell(["gone": one.id, "text": say("\(one.from.alias) 取消了", "\(one.from.alias) canceled")]); drop(one) }; reply(200)
        default: reply(404)
        }
    }
    private func prepare(_ d: [String: Any]) {
        if let old = arrival, Date().timeIntervalSince(old.last) < (old.accepted ? 60 : 300) { return reply(409, ["message": "busy"]) }
        let one = Arrival()
        let who = d["info"] as? [String: Any] ?? [:]
        one.from = Peer(id: who["fingerprint"] as? String ?? "", alias: String((who["alias"] as? String ?? address).prefix(60)), model: who["deviceModel"] as? String ?? "", address: address)
        for (id, value) in d["files"] as? [String: [String: Any]] ?? [:] { one.pieces[id] = Piece(id: id, name: value["fileName"] as? String ?? "file", size: (value["size"] as? NSNumber)?.int64Value ?? 0, type: value["fileType"] as? String ?? "", preview: value["preview"] as? String) }
        guard !one.pieces.isEmpty else { return reply(400) }
        arrival = one
        one.answer = { code, value in self.reply(code, value) }
        // 对方等不及走了
        gone = { if !one.accepted, arrival === one { arrival = nil; tell(["gone": one.id]) } }
        let words = one.pieces.count == 1 && one.pieces.values.first!.type.hasPrefix("text/plain") ? one.pieces.values.first!.preview : nil
        tell(["incoming": one.id, "from": one.from.alias, "count": one.pieces.count, "size": one.pieces.values.reduce(0) { $0 + $1.size }, "names": one.pieces.values.prefix(5).map(\.name).sorted(), "words": words as Any? ?? NSNull()])
        more { if !$0 { self.gone?() } }
    }
    private func upload(_ query: [String: String], _ headers: [String: String]) {
        guard let one = arrival, one.accepted, one.id == query["sessionId"], one.from.address == address, let id = query["fileId"], let piece = one.pieces[id], piece.token == query["token"], !piece.done, piece.file == nil else { return reply(403) }
        do {
            let place = try spot(piece.name, one)
            let half = place.deletingLastPathComponent().appendingPathComponent(".\(place.lastPathComponent).\(UUID().uuidString.prefix(6)).part")
            guard FileManager.default.createFile(atPath: half.path, contents: nil) else { throw Problem("写不进 \(place.deletingLastPathComponent().path)", "Can’t write to \(place.deletingLastPathComponent().path)") }
            let handle = try FileHandle(forWritingTo: half)
            one.pieces[id]!.file = half
            let total = max(1, one.pieces.values.reduce(0) { $0 + $1.size })
            var said = Date.distantPast
            body(headers, { data in
                guard arrival === one, (try? handle.write(contentsOf: data)) != nil else { return false }
                one.pieces[id]!.got += Int64(data.count)
                one.last = Date()
                if Date().timeIntervalSince(said) > 0.15 { said = Date(); tell(["progress": one.id, "at": min(1, Double(one.pieces.values.reduce(0) { $0 + $1.got }) / Double(total)), "text": piece.name]) }
                // 发得比说好的多，不收
                return one.pieces[id]!.got <= piece.size
            }) { ok in
                try? handle.close()
                let real = place.deletingLastPathComponent().appendingPathComponent(fresh(place).lastPathComponent)
                guard ok, one.pieces[id]!.got == piece.size, (try? FileManager.default.moveItem(at: half, to: real)) != nil else {
                    try? FileManager.default.removeItem(at: half)
                    one.pieces[id]!.file = nil
                    one.pieces[id]!.got = 0
                    tell(["failed": one.id, "text": say("\(piece.name) 没有收完整", "\(piece.name) didn’t arrive in full")])
                    return self.reply(500)
                }
                // 和浏览器下载的一样，打开程序时系统会先问
                try? (real as NSURL).setResourceValue([kLSQuarantineTypeKey: kLSQuarantineTypeOtherDownload, kLSQuarantineAgentNameKey: "Atlas"] as NSDictionary, forKey: .quarantinePropertiesKey)
                one.pieces[id]!.done = true
                one.saved.append(real)
                self.reply(200)
                if one.pieces.values.allSatisfy(\.done) { arrival = nil; tell(["received": one.id, "from": one.from.alias, "files": one.saved.map(\.path)]) }
            }
        } catch { reply(500, ["message": explain(error)]) }
    }
}
/// 存到哪。名字是对方给的，不让它跑出下载文件夹。
func spot(_ name: String, _ one: Arrival) throws -> URL {
    var parts = name.replacingOccurrences(of: "\\", with: "/").split(separator: "/").map { String($0).replacingOccurrences(of: ":", with: "-").trimmingCharacters(in: .controlCharacters) }.filter { !$0.isEmpty && $0 != "." && $0 != ".." }.map { $0.hasPrefix(".") ? "_" + $0.dropFirst() : $0 }
    guard let file = parts.popLast() else { throw Problem("文件名不对", "Bad file name") }
    var place = folder
    if let top = parts.first {
        // 同一批里的同一个文件夹放一起，和以前的不混
        let real = one.folders[top] ?? fresh(folder.appendingPathComponent(top)).lastPathComponent
        one.folders[top] = real
        place = ([real] + parts.dropFirst()).reduce(folder) { $0.appendingPathComponent($1) }
    }
    try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
    return place.appendingPathComponent(String(file.prefix(200)))
}
func drop(_ one: Arrival) {
    for piece in one.pieces.values where !piece.done { if let file = piece.file { try? FileManager.default.removeItem(at: file) } }
    if arrival === one { arrival = nil }
}
var listener: NWListener?
func open(_ at: UInt16) {
    let options: NWParameters
    if let mine {
        let tls = NWProtocolTLS.Options()
        sec_protocol_options_set_local_identity(tls.securityProtocolOptions, mine.identity)
        options = NWParameters(tls: tls)
    } else { options = .tcp }
    guard let made = try? NWListener(using: options, on: at == 0 ? .any : NWEndpoint.Port(rawValue: at)!) else { return }
    listener = made
    made.newConnectionHandler = { Link($0).start() }
    made.stateUpdateHandler = { state in
        switch state {
        case .ready: port = made.port?.rawValue ?? at; tell(["me": alias, "addresses": addresses().map(text), "port": Int(port)]); shout(true)
        // 端口被占了，多半是 LocalSend 开着，换一个
        case .failed where at != 0: made.cancel(); open(0)
        case let .failed(error): tell(["problem": explain(error)])
        default: break
        }
    }
    made.start(queue: line)
}

let arguments = CommandLine.arguments.dropFirst()
if arguments.first == "reveal" { NSWorkspace.shared.activateFileViewerSelecting(arguments.dropFirst().map { URL(fileURLWithPath: $0) }); tell(true); exit(0) }
let quiet = arguments.contains("quiet")
if !quiet { hear() }
line.async { open(arguments.contains("other") ? 0 : usual) }
let clock = DispatchSource.makeTimerSource(queue: line)
clock.schedule(deadline: .now() + 30, repeating: 30)
clock.setEventHandler {
    if !quiet { shout(true) }
    let old = peers.values.filter { Date().timeIntervalSince($0.seen) > 100 }
    if !old.isEmpty { old.forEach { peers[$0.id] = nil }; show() }
    if let one = arrival, one.accepted, Date().timeIntervalSince(one.last) > 120 { tell(["failed": one.id, "text": say("对方很久没有动静，停了", "The other device went quiet, so this stopped")]); drop(one) }
}
clock.resume()
onLeave { arrival.map(drop) }
listen { d in
    line.async {
        if let name = d["alias"] as? String, !name.trimmingCharacters(in: .whitespaces).isEmpty { alias = name }
        if let to = d["folder"] as? String, !to.isEmpty { folder = URL(fileURLWithPath: to) }
        if d["scan"] != nil { shout(true); show() }
        if let typed = d["address"] as? String { Task { do { let one = try await visit(typed); tell(["found": one.id]) } catch { tell(["problem": explain(error)]) } } }
        if let id = d["answer"] as? String, let one = arrival, one.id == id, !one.accepted {
            guard d["ok"] as? Bool == true else { one.answer?(403, ["message": "declined"]); arrival = nil; return }
            (one.accepted, one.last) = (true, Date())
            // 只是一段文字，内容已经在预告里了
            if one.pieces.count == 1, let only = one.pieces.values.first, only.type.hasPrefix("text/plain"), only.preview != nil { one.answer?(204, nil); arrival = nil } else { one.answer?(200, ["sessionId": one.id, "files": one.pieces.mapValues(\.token)]) }
            one.answer = nil
        }
        if let id = d["cancel"] as? String {
            if let job = sending[id] { job.task?.cancel(); if let (peer, session) = job.remote { Task { _ = try? await call(peer, "cancel", ["sessionId": session], body: Data("{}".utf8)) } } }
            if let one = arrival, one.id == id { drop(one); tell(["gone": id]) }
        }
        if let id = d["send"] as? String, let peer = peers[d["to"] as? String ?? ""] {
            let job = Sender(id)
            sending[id] = job
            job.task = Task {
                do { try await send(job, peer, d["files"] as? [String] ?? [], (d["text"] as? String).flatMap { $0.isEmpty ? nil : $0 }) } catch { tell(["failed": id, "text": Task.isCancelled ? say("已取消", "Canceled") : explain(error)]) }
                line.async { sending[id] = nil }
            }
        }
    }
}
dispatchMain()
