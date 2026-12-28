import CryptoKit
import Foundation

filesTool { files, input in
    each(files, { url, _, step in
        guard let file = FileHandle(forReadingAtPath: url.path) else { throw Problem("读不了这个文件", "Can’t read this file") }
        var (md5, sha1, sha256, sha384, sha512) = (Insecure.MD5(), Insecure.SHA1(), SHA256(), SHA384(), SHA512())
        let whole = max(size(url), 1)
        var done = 0
        while let part = try file.read(upToCount: 1 << 22), !part.isEmpty {
            let group = DispatchGroup()
            for job in [{ md5.update(data: part) }, { sha1.update(data: part) }, { sha256.update(data: part) }, { sha384.update(data: part) }, { sha512.update(data: part) }] { DispatchQueue.global(qos: .userInitiated).async(group: group, execute: job) }
            group.wait()
            done += part.count
            step(Double(done) / Double(whole))
        }
        func hex<D: Sequence>(_ digest: D) -> String where D.Element == UInt8 { digest.map { String(format: "%02x", $0) }.joined() }
        return Made(note: [hex(md5.finalize()), hex(sha1.finalize()), hex(sha256.finalize()), hex(sha384.finalize()), hex(sha512.finalize())].joined(separator: " "))
    }, input)
}
