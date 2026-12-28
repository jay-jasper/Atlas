import AppKit
import CryptoKit
import UniformTypeIdentifiers

/// 用户自己的存储，凡是认 S3 写法的都行：R2、MinIO、OSS、COS、B2、AWS。
struct Store {
    let end: URL, region: String, bucket: String, key: String, secret: String, base: String, path: String, inHost: Bool
    init(_ d: [String: Any]) throws {
        let text = { (name: String) in (d[name] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        var address = text("end")
        if !address.isEmpty, !address.contains("://") { address = "https://" + address }
        guard let url = URL(string: address), url.host != nil else { throw Problem("服务地址写得不对", "The endpoint isn’t valid") }
        (end, region, bucket, key, secret, base, path, inHost) = (url, text("region").isEmpty ? "auto" : text("region"), text("bucket"), text("key"), text("secret"), text("base"), text("path"), d["inHost"] as? Bool ?? false)
        if bucket.isEmpty || key.isEmpty || secret.isEmpty { throw Problem("存储桶、访问编号和密钥都要填", "Fill in the bucket, access key and secret") }
    }
    func escape(_ text: String, slash: Bool = true) -> String {
        text.addingPercentEncoding(withAllowedCharacters: CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~" + (slash ? "/" : "")))!
    }
    func address(_ name: String, query: String = "") -> URL {
        var parts = URLComponents(url: end, resolvingAgainstBaseURL: false)!
        if inHost { parts.host = bucket + "." + parts.host! }
        let start = parts.percentEncodedPath.hasSuffix("/") ? String(parts.percentEncodedPath.dropLast()) : parts.percentEncodedPath
        parts.percentEncodedPath = start + (inHost ? "" : "/" + escape(bucket)) + "/" + escape(name)
        parts.percentEncodedQuery = query.isEmpty ? nil : query
        return parts.url!
    }
    /// 传完给别人看的链接。
    func link(_ name: String) -> String { base.isEmpty ? address(name).absoluteString : (base.hasSuffix("/") ? base : base + "/") + escape(name) }
    /// AWS 第四版签名。
    func signed(_ method: String, _ url: URL, headers: [String: String] = [:], at now: Date = Date(), hash: String = "UNSIGNED-PAYLOAD") -> URLRequest {
        let format = DateFormatter()
        (format.locale, format.timeZone, format.dateFormat) = (Locale(identifier: "en_US_POSIX"), TimeZone(identifier: "UTC"), "yyyyMMdd'T'HHmmss'Z'")
        let time = format.string(from: now)
        let day = String(time.prefix(8))
        var all = headers
        all["host"] = url.host! + (url.port.map { ":\($0)" } ?? "")
        (all["x-amz-date"], all["x-amz-content-sha256"]) = (time, hash)
        let names = all.keys.sorted()
        let parts = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        let query = (parts.percentEncodedQuery ?? "").split(separator: "&").map { $0.contains("=") ? String($0) : $0 + "=" }.sorted().joined(separator: "&")
        let canon = ([method, parts.percentEncodedPath.isEmpty ? "/" : parts.percentEncodedPath, query] + names.map { "\($0):\(all[$0]!)" } + ["", names.joined(separator: ";"), hash]).joined(separator: "\n")
        let scope = "\(day)/\(region)/s3/aws4_request"
        let hex = { (bytes: any Sequence<UInt8>) in bytes.map { String(format: "%02x", $0) }.joined() }
        let text = ["AWS4-HMAC-SHA256", time, scope, hex(SHA256.hash(data: Data(canon.utf8)))].joined(separator: "\n")
        let mac = { (key: Data, text: String) in Data(HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: SymmetricKey(data: key))) }
        let step = mac(mac(mac(mac(Data("AWS4\(secret)".utf8), day), region), "s3"), "aws4_request")
        var request = URLRequest(url: url)
        request.httpMethod = method
        for (name, value) in all where name != "host" { request.setValue(value, forHTTPHeaderField: name) }
        request.setValue("AWS4-HMAC-SHA256 Credential=\(key)/\(scope), SignedHeaders=\(names.joined(separator: ";")), Signature=\(hex(mac(step, text)))", forHTTPHeaderField: "Authorization")
        return request
    }
}
/// 服务器说的错，换成人话，留着原来的代号。
func reason(_ code: Int, _ body: Data) -> Problem {
    let text = String(decoding: body, as: UTF8.self)
    let name = text.range(of: #"(?<=<Code>)[^<]+"#, options: .regularExpression).map { String(text[$0]) } ?? "\(code)"
    switch name {
    case "SignatureDoesNotMatch": return Problem("密钥不对（SignatureDoesNotMatch）", "Wrong secret key (SignatureDoesNotMatch)")
    case "InvalidAccessKeyId": return Problem("访问编号不对（InvalidAccessKeyId）", "Unknown access key (InvalidAccessKeyId)")
    case "NoSuchBucket": return Problem("没有这个存储桶（NoSuchBucket）", "No such bucket (NoSuchBucket)")
    case "AccessDenied": return Problem("这个密钥没有权限（AccessDenied）", "This key isn’t allowed to do that (AccessDenied)")
    case "RequestTimeTooSkewed": return Problem("这台电脑的时间不准（RequestTimeTooSkewed）", "This Mac’s clock is off (RequestTimeTooSkewed)")
    default: return Problem(text.contains("<Region>") || name == "AuthorizationHeaderMalformed" ? say("区域填得不对（\(name)）", "Wrong region (\(name))") : say("服务器回答：\(name)", "The server said: \(name)"))
    }
}
final class Sender: NSObject, URLSessionTaskDelegate, URLSessionDataDelegate {
    var step: (Double) -> Void = { _ in }
    func urlSession(_: URLSession, task _: URLSessionTask, didSendBodyData _: Int64, totalBytesSent sent: Int64, totalBytesExpectedToSend all: Int64) { if all > 0 { step(Double(sent) / Double(all)) } }
}
func send(_ request: URLRequest, file: URL? = nil, _ step: @escaping (Double) -> Void = { _ in }) throws {
    let (sender, wait) = (Sender(), DispatchSemaphore(value: 0))
    sender.step = step
    let session = URLSession(configuration: .ephemeral, delegate: sender, delegateQueue: nil)
    var result: (Data?, URLResponse?, Error?) = (nil, nil, nil)
    let done = { (d: Data?, r: URLResponse?, e: Error?) in result = (d, r, e); _ = wait.signal() }
    (file.map { session.uploadTask(with: request, fromFile: $0, completionHandler: done) } ?? session.dataTask(with: request, completionHandler: done)).resume()
    wait.wait()
    session.finishTasksAndInvalidate()
    if let error = result.2 { throw error }
    let code = (result.1 as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(code) else { throw reason(code, result.0 ?? Data()) }
}
/// 网络断了一下，等等再来，最多三次；密钥不对这种不重来。
func patient(_ job: () throws -> Void) throws {
    for wait in [1.0, 3.0] {
        do { return try job() } catch let error as URLError where [.networkConnectionLost, .timedOut, .cannotConnectToHost, .notConnectedToInternet].contains(error.code) { Thread.sleep(forTimeInterval: wait) }
    }
    try job()
}
/// 存成什么名字：`{year}/{month}/{name}-{random}.{ext}`。
func place(_ template: String, _ url: URL, _ now: Date = Date()) -> String {
    let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: now)
    var name = template.isEmpty ? "{year}/{month}/{random}.{ext}" : template
    for (key, value) in ["year": "\(c.year!)", "month": String(format: "%02d", c.month!), "day": String(format: "%02d", c.day!), "name": url.deletingPathExtension().lastPathComponent.replacingOccurrences(of: " ", with: "-"), "random": String(UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "").prefix(10)), "ext": url.pathExtension.lowercased()] { name = name.replacingOccurrences(of: "{\(key)}", with: value) }
    return name.hasPrefix("/") ? String(name.dropFirst()) : name
}
filesTool([
    // 真的写一个小文件再删掉，读写都通才算通
    "test": { _ in
        let store = try Store(try JSONSerialization.jsonObject(with: given()) as? [String: Any] ?? [:])
        let name = place(store.path, URL(fileURLWithPath: "/atlas-test.txt"))
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("Atlas".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        try send(store.signed("PUT", store.address(name), headers: ["content-type": "text/plain"]), file: file)
        do { try send(store.signed("DELETE", store.address(name))) } catch { return say("能上传。删不掉测试文件 \(name)，这个密钥没有删除权限", "Uploads work. The test file \(name) couldn’t be deleted with this key") }
        return ""
    },
    // 官方文档里的算例，对签名
    "check": { _ in
        let store = try Store(["end": "https://s3.amazonaws.com", "region": "us-east-1", "bucket": "examplebucket", "key": "AKIAIOSFODNN7EXAMPLE", "secret": "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "inHost": true])
        let empty = SHA256.hash(data: Data()).map { String(format: "%02x", $0) }.joined()
        let request = store.signed("GET", store.address("test.txt"), headers: ["range": "bytes=0-9"], at: Date(timeIntervalSince1970: 1_369_353_600), hash: empty)
        return ["sign": request.value(forHTTPHeaderField: "Authorization")!.components(separatedBy: "Signature=")[1], "place": place("{year}/{name}.{ext}", URL(fileURLWithPath: "/a/我的 图.PNG"), Date(timeIntervalSince1970: 1_369_353_600)), "link": store.link("a/我 b.png")]
    },
]) { files, input in
    let store = try Store(input)
    return each(files, many: 2, { url, _, step in
        let name = place(store.path, url)
        let type = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        try patient { try send(store.signed("PUT", store.address(name), headers: ["content-type": type]), file: url, step) }
        return Made(note: store.link(name))
    }, input)
}
