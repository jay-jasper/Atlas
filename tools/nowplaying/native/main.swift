import AppKit

/// 系统只把"正在播放"告诉苹果签名的程序，所以请系统自带的 osascript 去问。
let reader = #"""
ObjC.import('Foundation');
$.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/MediaRemote.framework/').load;
const out = $.NSFileHandle.fileHandleWithStandardOutput;
const write = (x) => out.writeData($(JSON.stringify(x) + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
const text = (x) => (x.isNil() ? null : ObjC.unwrap(x));
let last = '', art = '';
function look() {
  const R = $.NSClassFromString('MRNowPlayingRequest'), item = R.localNowPlayingItem;
  const info = item.isNil() ? null : item.nowPlayingInfo;
  if (!info || info.isNil()) return { none: true };
  const get = (k) => text(info.objectForKey('kMRMediaRemoteNowPlayingInfo' + k));
  const path = R.localNowPlayingPlayerPath, client = path.isNil() ? null : path.client;
  const when = info.objectForKey('kMRMediaRemoteNowPlayingInfoTimestamp');
  const one = { title: get('Title'), artist: get('Artist'), album: get('Album'), length: get('Duration'), at: get('ElapsedTime'), rate: get('PlaybackRate') || 0, when: when.isNil() ? null : when.timeIntervalSince1970,
    app: client ? text(client.parentApplicationBundleIdentifier) || text(client.bundleIdentifier) : null, name: client ? text(client.displayName) : null };
  const key = [one.title, one.artist, one.album, one.app].join('\n');
  const data = info.objectForKey('kMRMediaRemoteNowPlayingInfoArtworkData');
  const now = key + (data.isNil() ? 0 : data.length);
  if (now !== art) { art = now; one.cover = data.isNil() ? '' : text(data.base64EncodedStringWithOptions(0)); }
  return one;
}
function run(argv) {
  if (argv[0] === 'send') { ObjC.bindFunction('MRMediaRemoteSendCommand', ['bool', ['int', 'id']]); $.MRMediaRemoteSendCommand(parseInt(argv[1]), $()); delay(0.2); return ''; }
  if (argv[0] === 'seek') { ObjC.bindFunction('MRMediaRemoteSetElapsedTime', ['void', ['double']]); $.MRMediaRemoteSetElapsedTime(parseFloat(argv[1])); delay(0.2); return ''; }
  for (let n = 0; n < 3600; n++) {
    const one = look(), now = JSON.stringify(one);
    // 没变也写个空行：对方不在了，写不出去就结束
    if (now !== last && !(one.cover === undefined && now === last)) { write(one); delete one.cover; last = JSON.stringify(one); } else write(null);
    $.NSThread.sleepForTimeInterval(1);
  }
}
"""#
func ask(_ arguments: [String]) throws { try must("/usr/bin/osascript", ["-l", "JavaScript", "-e", reader] + arguments) }
/// 播放器在哪，图标是什么。网页播放时报的是浏览器。
func about(_ id: String) -> [String: Any] {
    guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { return [:] }
    return ["name": appTitle(url), "icon": picture(NSWorkspace.shared.icon(forFile: url.path), 48) ?? ""]
}
var child: Process?
var known: [String: [String: Any]] = [:]
func watch() {
    let (process, pipe) = (Process(), Pipe())
    process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
    process.arguments = ["-l", "JavaScript", "-e", reader]
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    child = process
    do { try process.run() } catch { return tell(["problem": explain(error)]) }
    let began = Date()
    Thread.detachNewThread {
        var rest = Data()
        while true {
            let part = pipe.fileHandleForReading.availableData
            guard !part.isEmpty else { break }
            rest.append(part)
            while let end = rest.firstIndex(of: 10) {
                let line = Data(rest[rest.startIndex..<end])
                rest = Data(rest[rest.index(after: end)...])
                guard var one = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { continue }
                if let cover = one["cover"] as? String { one["cover"] = cover.isEmpty ? "" : Data(base64Encoded: cover).flatMap(NSImage.init(data:)).flatMap { picture($0, 320) } ?? "" }
                if let id = one["app"] as? String { if known[id] == nil { known[id] = about(id) }; one["from"] = known[id] }
                tell(["now": one])
            }
        }
        // 一小时换一个新的，免得越用越占内存；刚开就停的说明读不了，慢慢再试
        DispatchQueue.main.asyncAfter(deadline: .now() + (Date().timeIntervalSince(began) < 10 ? 30 : 0.1)) { watch() }
    }
}
if CommandLine.arguments.dropFirst().first == "stay" {
    onLeave { child?.terminate() }
    listen({ d in
        DispatchQueue.global().async {
            do {
                if let n = d["send"] as? Int { try ask(["send", "\(n)"]) }
                if let at = d["seek"] as? Double { try ask(["seek", "\(at)"]) }
            } catch { tell(["problem": explain(error)]) }
        }
        if let id = d["open"] as? String { openApp(id) }
    }, end: { child?.terminate() })
    watch()
    stay()
}
once(["send": { args in try ask(["send", args[0]]); return true }])
