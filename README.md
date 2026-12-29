# Atlas

一个 Mac 工具箱：主程序很小，只管搜索、快捷键、权限和设置；具体功能是一个个单独安装的工具。

**剪贴板历史**、**窗口管理**、**文字片段**随应用自带，可以用网盘文件夹在多台 Mac 之间加密同步。其他官方工具也在 `tools/` 里，单独安装。常看的工具能在菜单栏放自己的图标，放不放由你定。

## 运行

需要 macOS 14 以上、Xcode 命令行工具、稳定版 Rust 和 [NSH](https://nsh.dev) 0.11。

```bash
tools/build.sh      # 构建官方工具
cd app && nsh run . # 运行
```

想把全部官方工具都带上自己试用，用 `app/package.sh --all` 打包，再到主界面的“应用市场”里挑着装。

打包和发布见 [docs/BUILDING.md](docs/BUILDING.md)，写自己的工具见 [docs/PLUGIN_DEVELOPMENT.md](docs/PLUGIN_DEVELOPMENT.md)，数据怎么存见 [docs/PRIVACY.md](docs/PRIVACY.md)。

旧的 SwiftUI 版本存档在标签 `archive/swift-app`。
