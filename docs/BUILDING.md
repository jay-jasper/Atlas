# 构建和打包

需要 macOS 14 以上、Xcode 命令行工具、稳定版 Rust 和 NSH 0.11。

```bash
app/package.sh                                   # 只能在本机用
app/package.sh "Developer ID Application: …"     # 给别人用，还要公证
```

脚本先构建 `tools/` 里的官方工具，再打包主程序，把工具放进 `Contents/Resources/tools/`，最后签名。结果在 `app/.nsh/out/Atlas.app`。

正式版把数据库密钥放在钥匙串里。本机签名每次打包都不同，所以重新打包后系统可能会再问一次密码。

同时会写出 `Atlas-<版本>-macos-<架构>.tar.gz`，Atlas 自己更新时下载的就是它。

## Windows

要在 Windows 10 以上、装了稳定版 Rust、Visual Studio 的 C++ 工具、Perl 和 NSH 0.11 的电脑上打包：

```powershell
app/package.ps1
```

结果在 `app/.nsh/out`：`Atlas` 文件夹和 `.zip`，装了 Inno Setup 6 还有 `Atlas-setup.exe`。签名用 `signtool`，先签 `Atlas.exe`，重新生成安装程序，再签安装程序。

在 Mac 上只能检查能不能编过：

```bash
brew install mingw-w64 && rustup target add x86_64-pc-windows-gnu
cd app/ext/atlas-native
BINDGEN_EXTRA_CLANG_ARGS_x86_64_pc_windows_gnu="-I$(brew --prefix mingw-w64)/toolchain-x86_64/x86_64-w64-mingw32/include" \
  cargo check --tests --target x86_64-pc-windows-gnu
```

系统部分在 `src/win/`，和 Mac 的 `*_mac.rs`、`windows/ax.rs` 等一一对应。Windows 上没有标题栏两指轻扫、快速查看和二维码识别，全屏用最大化代替，管理员身份运行的窗口动不了。自带 Swift 程序的工具只能在 Mac 上用，清单的 `platforms` 里写着。

## 发新版

1. 第一次发布前运行 `nsh keygen update`，把 `update.pub` 的内容写进 `app/nsh.json` 的 `updater.publicKey`。`update.secret` 自己保管，丢了以后老用户就收不到更新。
2. 改 `app/nsh.json` 的 `version`，运行 `package.sh "Developer ID Application: …"`，公证，重新压一次 `.tar.gz`。
3. `nsh update-manifest Atlas-*.tar.gz --key update.secret --base-url https://github.com/jay-jasper/Atlas/releases/download/<标签>`
4. 把压缩包、`latest.json`、`latest.json.sig` 放进 GitHub Release。

公证还没有脚本。证书和密钥不要提交到仓库。
