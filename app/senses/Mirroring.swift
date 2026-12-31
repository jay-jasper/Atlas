// 摄像头画面的小窗，像照镜子。画面只在屏幕上，不给工具，也不存。
import AVFoundation
import AppKit

func listCameras() -> Any { cameras().map { ["id": $0.uniqueID, "name": $0.localizedName] } }

private final class Mirror {
    private let job: Job
    private var wanted: [String: Any]
    private var shown: CameraWindow?
    private var camera: String?
    /// 系统答应用摄像头了。
    private var may = false
    init(_ job: Job) { (self.job, wanted) = (job, job.data) }

    func set(_ data: [String: Any]) {
        wanted.merge(data) { $1 }
        if may { show() }
    }
    func allow(_ yes: Bool) {
        guard !job.stopped else { return }
        guard yes else { return job.fail("system:camera") }
        may = true
        show()
    }
    private func show() {
        let (id, round) = (wanted["camera"] as? String, wanted["round"] as? Bool ?? true)
        let size = min(max(wanted["size"] as? Double ?? 260, 100), 900)
        // 只换样子，摄像头不用重开。用户双击换过形状，所以看窗口现在是什么样
        if let shown, camera == id {
            if (shown.window.frame.width == shown.window.frame.height) != round { shown.toggleShape() }
            return shown.resize(size)
        }
        let all = cameras()
        guard let one = all.first(where: { $0.uniqueID == id }) ?? AVCaptureDevice.default(for: .video) ?? all.first else { return job.fail("failed:noCamera") }
        let place = shown?.window.frame.origin
        close()
        // 里面的话是照整个程序的语言写的，换成代号
        guard let made = try? CameraWindow(id: id, round: round, size: size) else { return job.fail("failed:cameraBusy \(one.localizedName)") }
        made.closed = { [weak self] in self?.job.fail("failed:closed") }
        if let place { made.window.setFrameOrigin(place) } else { made.window.makeKey() } // 拿到键盘，Esc 才关得掉
        (shown, camera) = (made, id)
    }
    /// 放开摄像头。
    func close() {
        shown?.closed = {}
        shown?.close()
        shown = nil
    }
}
func showCamera(_ job: Job) {
    let mirror = Mirror(job)
    (job.onTell, job.onStop) = ({ mirror.set($0) }, { mirror.close() })
    // 第一次由系统问用户，说明写在 Atlas 的 `Info.plist` 里
    AVCaptureDevice.requestAccess(for: .video) { yes in DispatchQueue.main.async { mirror.allow(yes) } }
}
