import AppKit

func ask(_ address: String, _ body: [String: Any]? = nil) -> Any? {
    var request = URLRequest(url: URL(string: address)!, timeoutInterval: 3)
    if let body {
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
    }
    let (done, box) = (DispatchSemaphore(value: 0), NSMutableArray())
    URLSession.shared.dataTask(with: request) { data, response, _ in
        if let data, (response as? HTTPURLResponse)?.statusCode == 200 { box.add(data) }
        done.signal()
    }.resume()
    done.wait()
    return (box.firstObject as? Data).flatMap { try? JSONSerialization.jsonObject(with: $0) }
}
let ollama = "http://127.0.0.1:11434"
let studio = "http://127.0.0.1:1234"
let lms = NSHomeDirectory() + "/.lmstudio/bin/lms"

once([
    "models": { _ in
        var (models, open) = ([[String: Any]](), [String]())
        if let all = (ask("\(ollama)/api/ps") as? [String: Any])?["models"] as? [[String: Any]] {
            open.append("Ollama")
            models += all.map { ["from": "Ollama", "id": $0["name"] ?? "", "size": $0["size"] ?? 0, "gpu": $0["size_vram"] ?? 0, "until": $0["expires_at"] ?? "", "can": true] }
        }
        if let all = (ask("\(studio)/api/v0/models") as? [String: Any])?["data"] as? [[String: Any]] {
            open.append("LM Studio")
            // 它不说占多少内存，就不写
            models += all.filter { $0["state"] as? String == "loaded" }.map { ["from": "LM Studio", "id": $0["id"] ?? "", "size": 0, "gpu": 0, "until": "", "can": FileManager.default.isExecutableFile(atPath: lms)] }
        }
        return ["models": models, "open": open]
    },
    "unload": { args in
        guard args.count == 2 else { throw Problem("没有这个模型", "No such model") }
        if args[0] == "Ollama" {
            guard ask("\(ollama)/api/generate", ["model": args[1], "keep_alive": 0]) != nil else { throw Problem("Ollama 没有答应卸载", "Ollama refused to unload it") }
        } else { try must(lms, ["unload", args[1]]) }
        return true
    },
])
