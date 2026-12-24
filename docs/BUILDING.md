# 构建和打包

需要 macOS 14 以上、Xcode 命令行工具、稳定版 Rust 和 NSH 0.11。

```bash
app/package.sh                                   # 只能在本机用
app/package.sh "Developer ID Application: …"     # 给别人用，还要公证
```

脚本先构建 `tools/` 里的官方工具，再打包主程序，把工具放进 `Contents/Resources/tools/`，最后签名。结果在 `app/.nsh/out/Atlas.app`。

正式版把数据库密钥放在钥匙串里。本机签名每次打包都不同，所以重新打包后系统可能会再问一次密码。

公证还没有脚本。证书和密钥不要提交到仓库。
