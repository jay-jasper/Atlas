# Atlas 官方工具

[Atlas](https://github.com/jay-jasper/Atlas) 的官方工具，每个工具一个文件夹，在 `tools/` 里。

```bash
git clone --recurse-submodules https://github.com/jay-jasper/atlas-official-plugins
cd atlas-official-plugins
tools/build.sh clipboard   # 不写名字就构建全部
```

构建好的在 `tools/<名字>/dist`，在 Atlas 设置里打开开发者模式就能装。要 macOS 14 以上、Xcode 命令行工具和 [NSH](https://nsh.dev) 0.12。

代码从 Atlas 主仓库同步过来，问题和改动请提到[主仓库](https://github.com/jay-jasper/Atlas/issues)。
