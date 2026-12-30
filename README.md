# Atlas

一个 Mac 工具箱。主程序很小，只管搜索、快捷键、权限和设置；具体功能是一个个单独安装的工具，用到什么装什么。

![剪贴板历史：文字、链接、颜色和文件按天排成卡片](docs/images/clipboard.png)

## 能做什么

- **一个键打开：** 搜应用、文件和命令，也能直接算数、换算单位和汇率、问哪里几点。中文能用拼音搜。
- **90 个官方工具：** 截图、录屏、剪贴板、窗口管理、翻译、系统监控、应用卸载、待办、日历……全部列在[官方工具一览](docs/TOOLS.md)。
- **每个工具都像独立应用：** 用得多的有自己的窗口、样子和设置，还能在菜单栏放自己的图标，放不放由你定。
- **权限写明白：** 每个工具要什么、拿来做什么，装之前就看得到，用到才问，随时能收回。
- **用你自己的 AI：** 本机的 Claude Code、Codex 和 Ollama，自己的密钥，或者登录 ChatGPT 套餐，接一次，获准的工具都能用。
- **不用账号：** 内容加密存在本机，不收集使用情况。想在几台电脑之间同步，用你自己的网盘文件夹，加密后才放进去。
- **谁都能写工具：** 官方和第三方走同一套规则，源码和发布归作者自己。

| | |
|---|---|
| ![系统监控](docs/images/sysmon.png) | ![键盘：改大写锁定键，换快捷键](docs/images/keymap.png) |
| ![应用市场：用到什么装什么](docs/images/market.png) | ![图片处理：做之前先看到效果](docs/images/images.png) |

都是在 Mac 上运行时截的窗口。

## 现在到哪一步

还在开发，没有可以直接下载的正式版，要自己构建。Mac 是主要平台，要 macOS 14 以上。Windows 的代码和 Mac 一一对应，每次提交都会构建，但还没有在真机上用过。

## 运行

需要 Xcode 命令行工具、稳定版 Rust 和 [NSH](https://nsh.dev) 0.11。

```bash
tools/build.sh        # 构建官方工具
cd app/ai && cargo build   # 问 AI 的小程序，不用 AI 可以不编
cd .. && nsh run .    # 运行
```

想试全部官方工具，构建工具以后打包，再到主界面的“应用市场”里挑着装：

```bash
app/package.sh --all  # 结果在 app/.nsh/out/Atlas.app
```

**剪贴板历史**、**窗口管理**、**文字片段**随应用自带，第一次打开时就会推荐你装上。

## 文档

| 想做什么 | 看这里 |
|---|---|
| 学着用 | [使用说明](docs/USER_GUIDE.md) |
| 看有哪些工具 | [官方工具一览](docs/TOOLS.md) |
| 写自己的工具 | [写一个工具](docs/PLUGIN_DEVELOPMENT.md)，从[模板](https://github.com/jay-jasper/atlas-tool-template)开始 |
| 把工具放进市场 | [atlas-plugins](https://github.com/jay-jasper/atlas-plugins) |
| 知道数据存在哪、什么时候联网 | [隐私](docs/PRIVACY.md) |
| 构建、打包、发新版 | [构建和打包](docs/BUILDING.md) |
| 看用了哪些别人的东西 | [第三方声明](docs/NOTICES.md) |

## 目录

| 位置 | 内容 |
|---|---|
| `app/` | 主程序：界面用 TSX，系统部分在 `app/ext/atlas-native/`，用 Rust |
| `sdk/` | 写工具用的开发包 `atlas-sdk`，带例子 |
| `tools/` | 官方工具，一个文件夹一个 |
| `market/` | 市场的清单机器人和工具模板 |
| `docs/` | 文档，设计稿在 `docs/superpowers/specs/` |

问题和建议提到 [Issues](https://github.com/jay-jasper/Atlas/issues)。旧的 SwiftUI 版本存档在标签 `archive/swift-app`。
