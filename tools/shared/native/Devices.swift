// 鼠标、键盘这些设备：有哪些、改它们的属性、事件是哪个设备发的。
import AppKit
import IOKit.hid
import IOKit.hidsystem

@_silgen_name("CGEventCopyIOHIDEvent") private func hidEvent(_: CGEvent) -> Unmanaged<CFTypeRef>?
@_silgen_name("IOHIDEventGetSenderID") private func senderID(_: CFTypeRef) -> UInt64

struct Device {
    let service: IOHIDServiceClient
    var id: UInt64 { (IOHIDServiceClientGetRegistryID(service) as? NSNumber)?.uint64Value ?? 0 }
    func read(_ name: String) -> Any? { IOHIDServiceClientCopyProperty(service, name as CFString) }
    @discardableResult func set(_ name: String, _ value: CFTypeRef) -> Bool { IOHIDServiceClientSetProperty(service, name as CFString, value) }
    var name: String { read(kIOHIDProductKey) as? String ?? say("鼠标", "Mouse") }
    /// 拔了再插也不变。
    var key: String { "\(read(kIOHIDVendorIDKey) ?? 0):\(read(kIOHIDProductIDKey) ?? 0)" }
}
let hidClient = IOHIDEventSystemClientCreateSimpleClient(kCFAllocatorDefault)
/// 普通鼠标，不算触控板和妙控鼠标。
func mice() -> [Device] {
    let all = IOHIDEventSystemClientCopyServices(hidClient) as? [IOHIDServiceClient] ?? []
    return all.filter { IOHIDServiceClientConformsTo($0, UInt32(kHIDPage_GenericDesktop), UInt32(kHIDUsage_GD_Mouse)) != 0 }.map(Device.init).filter { device in
        guard let name = device.read(kIOHIDProductKey) as? String else { return false }
        return !name.contains("Trackpad") && !name.contains("Magic Mouse") && !name.hasPrefix("Apple Internal")
    }
}
func sender(_ event: CGEvent) -> UInt64 {
    guard let hid = hidEvent(event)?.takeRetainedValue() else { return 0 }
    return senderID(hid)
}
/// 键盘的总设置，例如功能键、大写锁定灯。
func withKeyboard<T>(_ use: (io_connect_t) -> T?) -> T? {
    let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching(kIOHIDSystemClass))
    var connect = io_connect_t()
    guard service != 0, IOServiceOpen(service, mach_task_self_, UInt32(kIOHIDParamConnectType), &connect) == KERN_SUCCESS else { return nil }
    defer { IOServiceClose(connect); IOObjectRelease(service) }
    return use(connect)
}
