// 麦克风：选一个，拿到声音和音量。
import AVFoundation
import CoreAudio

final class Mic: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate {
    private let session = AVCaptureSession()
    private let got: (AVAudioPCMBuffer, Float, CMTime) -> Void
    let name: String
    /// `got` 在后面的线程上叫：声音、音量（分贝，0 最响）、什么时候。
    init(_ id: String?, _ got: @escaping (AVAudioPCMBuffer, Float, CMTime) -> Void) throws {
        self.got = got
        let all = Mic.all
        guard let device = all.first(where: { $0.uniqueID == id }) ?? Mic.usual else { throw Problem("没有找到麦克风", "No microphone found", code: "gone:microphone") }
        name = device.localizedName
        super.init()
        let output = AVCaptureAudioDataOutput()
        let input: AVCaptureDeviceInput
        do { input = try AVCaptureDeviceInput(device: device) } catch { throw Problem("“\(name)”打不开：\(error.localizedDescription)", "Couldn’t open “\(name)”: \(error.localizedDescription)", code: "failed:microphone \(name)") }
        guard session.canAddInput(input), session.canAddOutput(output) else { throw Problem("“\(name)”现在用不了", "“\(name)” isn’t available right now", code: "failed:microphone \(name)") }
        session.addInput(input)
        output.setSampleBufferDelegate(self, queue: DispatchQueue(label: "mic", qos: .userInteractive))
        session.addOutput(output)
    }
    static var all: [AVCaptureDevice] { AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified).devices }
    /// 没选的话：平时用系统选的；系统选的是蓝牙耳机，就用电脑自己的，不然耳机里的声音会变差。
    static var usual: AVCaptureDevice? {
        let now = AVCaptureDevice.default(for: .audio)
        let wireless = [kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE].map { Int32(bitPattern: $0) }
        guard let now, wireless.contains(now.transportType) else { return now }
        return all.first { $0.transportType == Int32(bitPattern: kAudioDeviceTransportTypeBuiltIn) } ?? now
    }
    static var list: [[String: String]] { all.map { ["id": $0.uniqueID, "name": $0.localizedName] } }
    func start() { session.startRunning() }
    func stop() { session.stopRunning() }
    func captureOutput(_: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let part = pcm(buffer) else { return }
        got(part, connection.audioChannels.map(\.averagePowerLevel).max() ?? -160, CMSampleBufferGetPresentationTimeStamp(buffer))
    }
}
/// 先问系统要权限。
func needMic(_ then: @escaping (Problem?) -> Void) {
    AVCaptureDevice.requestAccess(for: .audio) { yes in
        DispatchQueue.main.async { then(yes ? nil : Problem("系统没让 Atlas 用麦克风。到“系统设置 › 隐私与安全性 › 麦克风”里打开", "macOS isn’t letting Atlas use the microphone. Turn it on in System Settings › Privacy & Security › Microphone", code: "system:microphone")) }
    }
}
/// 声音采样变成能用的一块。
func pcm(_ buffer: CMSampleBuffer) -> AVAudioPCMBuffer? {
    guard let description = CMSampleBufferGetFormatDescription(buffer), let format = AVAudioFormat(cmAudioFormatDescription: description) as AVAudioFormat?, CMSampleBufferGetNumSamples(buffer) > 0 else { return nil }
    let count = AVAudioFrameCount(CMSampleBufferGetNumSamples(buffer))
    guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: count) else { return nil }
    out.frameLength = count
    return CMSampleBufferCopyPCMDataIntoAudioBufferList(buffer, at: 0, frameCount: Int32(count), into: out.mutableAudioBufferList) == noErr ? out : nil
}
