//! Windows 设置有哪些页。系统不给清单，照微软写的 `ms-settings:` 列；只打得开这里有的。
//! Windows 没有“一页里的某一项”，小项是它下面更细的页，`anchor` 是那一页的编号。

use serde_json::{Value, json};

/// 哪几版有。
#[derive(Clone, Copy, PartialEq)]
enum On {
    All,
    /// 只有 Windows 11。
    New,
    /// 只有 Windows 10。
    Old,
}
use On::{All, New, Old};
struct Item(&'static str, &'static str, &'static str, &'static str, On);
/// 编号、中文、英文、“Segoe MDL2 Assets”里的图标、小项。
struct Page(&'static str, &'static str, &'static str, u16, On, &'static [Item]);

const PAGES: &[Page] = &[
    Page("display", "屏幕", "Display", 0xe7f4, All, &[
        Item("display-advanced", "高级显示", "Advanced display", "刷新率 refresh rate 赫兹 hz", All),
        Item("nightlight", "夜间模式", "Night light", "蓝光 护眼 夜览 blue light warm", All),
        Item("display-advancedgraphics", "图形", "Graphics", "显卡 gpu 游戏 performance", All),
        Item("screenrotation", "屏幕方向", "Display orientation", "旋转 竖屏 rotate portrait", All),
    ]),
    Page("sound", "声音", "Sound", 0xe767, All, &[
        Item("apps-volume", "音量合成器", "Volume mixer", "各应用音量 app volume", All),
        Item("sound-devices", "所有声音设备", "All sound devices", "扬声器 麦克风 耳机 speaker microphone output input", All),
    ]),
    Page("notifications", "通知", "Notifications", 0xea8f, All, &[]),
    Page("quiethours", "专注", "Focus", 0xe708, All, &[]),
    Page("powersleep", "电源", "Power", 0xe7e8, All, &[
        Item("batterysaver", "节电模式", "Battery saver", "电池 电量 省电 battery", All),
    ]),
    Page("storagesense", "存储", "Storage", 0xeda2, All, &[
        Item("storagepolicies", "存储感知", "Storage Sense", "清理 临时文件 空间 clean temporary files", All),
        Item("savelocations", "新内容的保存位置", "Where new content is saved", "默认位置 save location", All),
    ]),
    Page("multitasking", "多任务处理", "Multitasking", 0xe7c4, All, &[]),
    Page("clipboard", "剪贴板", "Clipboard", 0xf0e3, All, &[]),
    Page("project", "投影到此电脑", "Projecting to this PC", 0xebc6, All, &[]),
    Page("remotedesktop", "远程桌面", "Remote Desktop", 0xe8af, All, &[]),
    Page("about", "系统信息", "About", 0xe946, All, &[
        Item("activation", "激活", "Activation", "产品密钥 product key license", All),
        Item("deviceencryption", "设备加密", "Device encryption", "bitlocker", All),
    ]),
    Page("bluetooth", "蓝牙和设备", "Bluetooth & devices", 0xe702, All, &[
        Item("connecteddevices", "设备", "Devices", "配对 耳机 pair headphones", All),
        Item("usb", "USB", "USB", "接口 充电 port", All),
        Item("autoplay", "自动播放", "AutoPlay", "U盘 光盘 drive", All),
    ]),
    Page("printers", "打印机和扫描仪", "Printers & scanners", 0xe749, All, &[]),
    Page("mousetouchpad", "鼠标", "Mouse", 0xe962, All, &[]),
    Page("devices-touchpad", "触摸板", "Touchpad", 0xefa5, All, &[]),
    Page("typing", "输入", "Typing", 0xe765, All, &[
        Item("personalization-textinput", "文本输入", "Text input", "触摸键盘 touch keyboard", New),
    ]),
    Page("pen", "笔和 Windows Ink", "Pen & Windows Ink", 0xedc6, All, &[]),
    Page("camera", "摄像头", "Cameras", 0xe722, New, &[]),
    Page("network-status", "网络和 Internet", "Network & internet", 0xe774, All, &[
        Item("network-ethernet", "以太网", "Ethernet", "有线 网线 ip dns wired", All),
        Item("network-airplanemode", "飞行模式", "Airplane mode", "", All),
        Item("network-mobilehotspot", "移动热点", "Mobile hotspot", "共享网络 share", All),
        Item("network-advancedsettings", "高级网络设置", "Advanced network settings", "适配器 重置 adapter reset", New),
    ]),
    Page("network-wifi", "Wi-Fi", "Wi-Fi", 0xe701, All, &[
        Item("network-wifisettings", "管理已知网络", "Manage known networks", "无线 密码 wireless password", All),
    ]),
    Page("network-vpn", "VPN", "VPN", 0xe705, All, &[]),
    Page("network-proxy", "代理", "Proxy", 0xe968, All, &[]),
    Page("personalization-background", "背景", "Background", 0xe771, All, &[]),
    Page("colors", "颜色", "Colors", 0xe790, All, &[]),
    Page("themes", "主题", "Themes", 0xe771, All, &[]),
    Page("lockscreen", "锁屏界面", "Lock screen", 0xee3f, All, &[]),
    Page("personalization-start", "开始", "Start", 0xe782, All, &[]),
    Page("taskbar", "任务栏", "Taskbar", 0xe90e, All, &[]),
    Page("fonts", "字体", "Fonts", 0xe8d2, All, &[]),
    Page("appsfeatures", "安装的应用", "Installed apps", 0xe71d, All, &[
        Item("optionalfeatures", "可选功能", "Optional features", "语言包 组件 components", All),
        Item("appsforwebsites", "网站用的应用", "Apps for websites", "链接 link", All),
        Item("videoplayback", "视频播放", "Video playback", "hdr", All),
    ]),
    Page("defaultapps", "默认应用", "Default apps", 0xe7ac, All, &[]),
    Page("startupapps", "启动", "Startup", 0xe768, All, &[]),
    Page("yourinfo", "帐户信息", "Your info", 0xe77b, All, &[
        Item("emailandaccounts", "电子邮件和帐户", "Email & accounts", "邮箱 mail", All),
        Item("otherusers", "其他用户", "Other users", "家人 添加用户 family add user", All),
        Item("workplace", "连接工作或学校帐户", "Access work or school", "公司 域 domain", All),
        Item("sync", "同步和备份", "Sync and backup", "onedrive", All),
    ]),
    Page("signinoptions", "登录选项", "Sign-in options", 0xe8d7, All, &[
        Item("signinoptions-launchfaceenrollment", "人脸识别", "Facial recognition", "windows hello face", All),
    ]),
    Page("dateandtime", "日期和时间", "Date & time", 0xec92, All, &[]),
    Page("regionlanguage", "语言和区域", "Language & region", 0xe775, All, &[
        Item("regionformatting", "区域格式", "Regional format", "日期 数字 一周第一天 date number", All),
        Item("speech", "语音", "Speech", "朗读 识别 voice", All),
    ]),
    Page("gaming-gamebar", "游戏", "Gaming", 0xe7fc, All, &[
        Item("gaming-gamedvr", "屏幕截图和录制", "Captures", "录屏 record", All),
        Item("gaming-gamemode", "游戏模式", "Game Mode", "", All),
    ]),
    Page("easeofaccess", "辅助功能", "Accessibility", 0xe776, All, &[
        Item("easeofaccess-display", "文本大小", "Text size", "字号 大字 font size", All),
        Item("easeofaccess-visualeffects", "视觉效果", "Visual effects", "动画 透明 滚动条 animation transparency", New),
        Item("easeofaccess-mousepointer", "鼠标指针和触控", "Mouse pointer & touch", "光标 大小 cursor", All),
        Item("easeofaccess-cursor", "文本光标", "Text cursor", "插入点 caret", All),
        Item("easeofaccess-magnifier", "放大镜", "Magnifier", "zoom", All),
        Item("easeofaccess-colorfilter", "颜色滤镜", "Color filters", "色盲 灰度 color blind grayscale", All),
        Item("easeofaccess-highcontrast", "对比度主题", "Contrast themes", "高对比度 high contrast", All),
        Item("easeofaccess-narrator", "讲述人", "Narrator", "旁白 读屏 screen reader", All),
        Item("easeofaccess-audio", "音频", "Audio", "单声道 mono", All),
        Item("easeofaccess-closedcaptioning", "字幕", "Captions", "实时字幕 live captions subtitles", All),
        Item("easeofaccess-keyboard", "键盘", "Keyboard", "粘滞键 截图键 sticky keys print screen", All),
    ]),
    Page("privacy", "隐私和安全性", "Privacy & security", 0xe72e, All, &[
        Item("privacy-microphone", "麦克风", "Microphone", "权限 录音 permission record", All),
        Item("privacy-webcam", "摄像头", "Camera", "权限 permission webcam", All),
        Item("privacy-location", "位置", "Location", "定位 权限 gps permission", All),
        Item("privacy-graphicscaptureprogrammatic", "屏幕截图和应用", "Screenshots and apps", "录屏 截屏 权限 screen recording permission", New),
        Item("privacy-broadfilesystemaccess", "文件系统", "File system", "文件 权限 permission", All),
        Item("privacy-notifications", "通知权限", "Notification access", "", All),
        Item("privacy-contacts", "联系人", "Contacts", "通讯录", All),
        Item("privacy-calendar", "日历", "Calendar", "", All),
        Item("privacy-backgroundapps", "后台应用", "Background apps", "", Old),
        Item("privacy-feedback", "诊断和反馈", "Diagnostics & feedback", "隐私 telemetry", All),
        Item("privacy-general", "常规", "General", "广告 ads", All),
    ]),
    Page("windowsdefender", "Windows 安全中心", "Windows Security", 0xea18, All, &[]),
    Page("findmydevice", "查找我的设备", "Find my device", 0xe707, All, &[]),
    Page("developers", "开发者选项", "For developers", 0xec7a, All, &[]),
    Page("windowsupdate", "Windows 更新", "Windows Update", 0xe895, All, &[
        Item("windowsupdate-history", "更新历史记录", "Update history", "卸载更新 uninstall", All),
        Item("windowsupdate-activehours", "使用时段", "Active hours", "自动重启 restart", All),
        Item("windowsupdate-optionalupdates", "可选更新", "Optional updates", "驱动 driver", All),
        Item("delivery-optimization", "传递优化", "Delivery Optimization", "带宽 bandwidth", All),
        Item("windowsinsider", "Windows 预览体验计划", "Windows Insider Program", "测试版 beta", All),
    ]),
    Page("recovery", "恢复", "Recovery", 0xe777, All, &[]),
    Page("troubleshoot", "疑难解答", "Troubleshoot", 0xe90f, All, &[]),
];

/// `new` 是 Windows 11。`icon` 把图标画成能直接显示的。
pub fn pages(zh: bool, new: bool, icon: impl Fn(u16) -> String) -> Vec<Value> {
    let here = |on: On| on == All || (on == New) == new;
    PAGES
        .iter()
        .filter(|page| here(page.4))
        .map(|Page(id, cn, en, glyph, _, items)| {
            // 另一种语言的名字也放进关键词，打哪种都找得到
            let items: Vec<_> = items.iter().filter(|item| here(item.4)).map(|Item(anchor, cn, en, words, _)| json!({ "anchor": anchor, "title": if zh { cn } else { en }, "words": format!("{} {words}", if zh { en } else { cn }).trim_end() })).collect();
            json!({ "id": id, "name": if zh { cn } else { en }, "en": en, "icon": icon(*glyph), "items": items })
        })
        .collect()
}
/// 全部图标。
pub fn glyphs() -> impl Iterator<Item = u16> {
    PAGES.iter().map(|page| page.3)
}
/// 清单里没有的不开。
pub fn link(id: &str, anchor: &str) -> Option<String> {
    let page = PAGES.iter().find(|page| page.0 == id)?;
    let to = if anchor.is_empty() { page.0 } else { page.5.iter().find(|item| item.0 == anchor)?.0 };
    Some(format!("ms-settings:{to}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn lists_each_page_once_in_both_languages() {
        let mut seen = HashSet::new();
        for page in PAGES {
            assert!(seen.insert(page.0) && !page.1.is_empty() && !page.2.is_empty(), "{}", page.0);
            for item in page.5 {
                assert!(seen.insert(item.0) && !item.1.is_empty() && !item.2.is_empty(), "{}", item.0);
            }
        }
        assert!(glyphs().all(|glyph| (0xe700..0xf800).contains(&glyph)));
        assert!(seen.iter().all(|id| id.chars().all(|c| c.is_ascii_lowercase() || c == '-')));
        let of = |zh, new| pages(zh, new, |glyph| format!("{glyph:x}"));
        let find = |all: &[Value], id: &str| all.iter().find(|one| one["id"] == id).cloned();
        let sound = find(&of(true, true), "sound").unwrap();
        assert_eq!((&sound["name"], &sound["en"], &sound["icon"]), (&json!("声音"), &json!("Sound"), &json!("e767")));
        assert_eq!(sound["items"][0], json!({ "anchor": "apps-volume", "title": "音量合成器", "words": "Volume mixer 各应用音量 app volume" }));
        assert_eq!(find(&of(false, true), "sound").unwrap()["name"], "Sound");
        assert!(find(&of(true, true), "camera").is_some() && find(&of(true, false), "camera").is_none(), "Windows 10 没有这一页");
        let privacy = |new| find(&of(true, new), "privacy").unwrap()["items"].to_string();
        assert!(privacy(false).contains("backgroundapps") && !privacy(true).contains("backgroundapps"));
    }

    #[test]
    fn opens_only_what_is_on_the_list() {
        assert_eq!(link("display", "").as_deref(), Some("ms-settings:display"));
        assert_eq!(link("privacy", "privacy-webcam").as_deref(), Some("ms-settings:privacy-webcam"));
        for (id, anchor) in [("", ""), ("calc:", ""), ("display", "privacy-webcam"), ("com.apple.Battery-Settings.extension", ""), ("display", "x&y")] {
            assert_eq!(link(id, anchor), None);
        }
    }
}
