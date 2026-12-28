import CryptoKit
import Foundation

/// OBS 自带的 WebSocket 接口，第 5 版。
final class Link: NSObject, URLSessionWebSocketDelegate {
    private var socket: URLSessionWebSocketTask?
    private lazy var session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: .main)
    private var (host, port, password) = ("", 4455, "")
    private var (scenes, current): ([String], String) = ([], "")
    private var (record, stream): ([String: Any], [String: Any]) = ([:], [:])
    private var (ready, refused, turn) = (false, false, 0)
    private var timer: Timer?

    func open(_ host: String, _ port: Int, _ password: String) {
        (self.host, self.port, self.password, refused) = (host, port, password, false)
        connect()
        timer = timer ?? .scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.poll() }
    }
    private func connect() {
        turn += 1
        ready = false
        socket?.cancel()
        // IPv6 地址要加方括号
        guard let url = URL(string: "ws://\(host.contains(":") ? "[\(host)]" : host):\(port)") else { return tell(["state": "address"]) }
        let next = session.webSocketTask(with: url)
        socket = next
        tell(["state": "connecting"])
        next.resume()
        hear(next)
    }
    private func hear(_ from: URLSessionWebSocketTask) {
        from.receive { [weak self] result in
            DispatchQueue.main.async {
                guard let self, from === self.socket else { return }
                switch result {
                case .success(let message):
                    var data: Data?
                    if case .string(let text) = message { data = Data(text.utf8) } else if case .data(let d) = message { data = d }
                    if let data, let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { self.take(d["op"] as? Int ?? -1, d["d"] as? [String: Any] ?? [:]) }
                    self.hear(from)
                case .failure: self.lost(from)
                }
            }
        }
    }
    /// 断了就隔三秒再连；密码不对不再试，等用户改。
    private func lost(_ from: URLSessionWebSocketTask) {
        guard from === socket, !refused else { return }
        ready = false
        socket = nil
        if from.closeCode.rawValue == 4009 { refused = true; return tell(["state": "password"]) }
        tell(["state": "none"])
        let mine = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { if mine == self.turn { self.connect() } }
    }
    private func hash(_ text: String) -> String { Data(SHA256.hash(data: Data(text.utf8))).base64EncodedString() }
    private func send(_ op: Int, _ d: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["op": op, "d": d]) else { return }
        socket?.send(.string(String(decoding: data, as: UTF8.self))) { _ in }
    }
    func ask(_ type: String, _ data: [String: Any] = [:]) { send(6, ["requestType": type, "requestId": type, "requestData": data]) }
    private func take(_ op: Int, _ d: [String: Any]) {
        switch op {
        case 0:
            // 场景、录制和直播的变化
            var hello: [String: Any] = ["rpcVersion": 1, "eventSubscriptions": 1 | 4 | 64]
            if let auth = d["authentication"] as? [String: String], let salt = auth["salt"], let challenge = auth["challenge"] {
                guard !password.isEmpty else { refused = true; socket?.cancel(); return tell(["state": "password"]) }
                hello["authentication"] = hash(hash(password + salt) + challenge)
            }
            send(1, hello)
        case 2:
            ready = true
            poll()
            ask("GetSceneList")
        case 5:
            let type = d["eventType"] as? String ?? ""
            if type.contains("Scene") { ask("GetSceneList") } else { poll() }
        case 7:
            let status = d["requestStatus"] as? [String: Any] ?? [:]
            guard status["result"] as? Bool == true else { return tell(["problem": say("OBS 没有照做：", "OBS refused: ") + (status["comment"] as? String ?? "\(status["code"] ?? "")")]) }
            let back = d["responseData"] as? [String: Any] ?? [:]
            switch d["requestType"] as? String {
            case "GetSceneList":
                // OBS 给的顺序是倒的
                scenes = (back["scenes"] as? [[String: Any]] ?? []).compactMap { $0["sceneName"] as? String }.reversed()
                current = back["currentProgramSceneName"] as? String ?? ""
            case "GetRecordStatus": record = back
            case "GetStreamStatus": stream = back
            default: poll(); return
            }
            show()
        default: break
        }
    }
    private func poll() {
        guard ready else { return }
        ask("GetRecordStatus")
        ask("GetStreamStatus")
    }
    private func show() {
        let seconds = { (d: [String: Any]) in ((d["outputDuration"] as? Double) ?? 0) / 1000 }
        tell(["state": "connected", "scenes": scenes, "current": current, "record": ["on": record["outputActive"] ?? false, "paused": record["outputPaused"] ?? false, "seconds": seconds(record)],
              "stream": ["on": stream["outputActive"] ?? false, "paused": stream["outputReconnecting"] ?? false, "seconds": seconds(stream)]])
    }
}
let link = Link()
listen { message in
    switch message["do"] as? String {
    case "open": link.open(message["host"] as? String ?? "127.0.0.1", message["port"] as? Int ?? 4455, message["password"] as? String ?? "")
    case "scene": link.ask("SetCurrentProgramScene", ["sceneName": message["name"] ?? ""])
    case "record": link.ask("ToggleRecord")
    case "pause": link.ask("ToggleRecordPause")
    case "stream": link.ask("ToggleStream")
    default: break
    }
}
RunLoop.main.run()
