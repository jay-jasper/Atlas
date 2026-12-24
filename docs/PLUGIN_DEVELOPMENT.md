# 写一个工具

照着 `sdk/example/` 写。一个工具是一个文件夹：

- `atlas.json`：编号、名字、命令、设置，以及要用的权限和理由。编号不能以 `atlas.` 开头。
- `App.tsx`：用 `atlas-sdk` 的 `tool({ … })` 登记命令。
- `nsh.json`：依赖。

`tools/build.sh <文件夹>` 把它构建到 `dist/`。打开 Atlas 设置里的开发者模式，就能从本地文件夹安装。

工具在自己的引擎里运行，读不到文件和别的工具的数据，只能访问清单里写明的网站，只能调用 `atlas-sdk` 里的函数。需要权限的函数会先问用户。

插件市场还没有开放，规则见 [平台设计稿](superpowers/specs/2026-12-24-atlas-plugin-platform-design.md)。
