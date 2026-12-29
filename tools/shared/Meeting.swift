// 是不是在开会或录音：麦克风、摄像头有没有人在用。在 `native/flags` 里写上它才编进去。
import AVFoundation
import CoreAudio

func audio<T>(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector, _ first: T) -> T {
    var (address, size, value) = (AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain), UInt32(MemoryLayout<T>.size), first)
    AudioObjectGetPropertyData(id, &address, 0, nil, &size, &value)
    return value
}
func microphone() -> Bool {
    let id: AudioObjectID = audio(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultInputDevice, 0 as AudioObjectID)
    return id != 0 && audio(id, kAudioDevicePropertyDeviceIsRunningSomewhere, 0 as UInt32) != 0
}
func camera() -> Bool {
    AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .external], mediaType: .video, position: .unspecified).devices.contains { $0.isInUseByAnotherApplication }
}
