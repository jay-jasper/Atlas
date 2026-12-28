# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 这是什么

Atlas 是一个 Mac 工具箱：主程序只有类似 Raycast 的核心（搜索、快捷键、首页、权限、设置），具体功能都是单独安装的**工具**。官方工具和第三方工具走同一套规则。框架是 [NSH](https://nsh.dev) 0.11（TSX + Rust）。

旧的 SwiftUI 应用已从 `main` 删除，存档在标签 `archive/swift-app`。旧版没有用户，不写兼容代码。

## 目录

| 位置 | 内容 |
|---|---|
| `app/` | 主程序。`App.tsx` 是入口，`src/` 是界面，`locales/app.yml` 是中英文案 |
| `app/ext/atlas-native/` | 主程序的 Rust：剪贴板、窗口、输入文字、同步、加密存储、运行工具 |
| `app/ext/atlas-native/src/win/` | 同一套功能的 Windows 实现，和 Mac 的文件一一对应，用 `cfg_attr(windows, path = …)` 选。没在真机上跑过 |
| `sdk/` | 工具用的开发包 `atlas-sdk`。`example/` 给作者照着写；`escape/` 检查工具能不能越权 |
| `tools/` | 官方工具，一个文件夹一个；`clipboard`、`snippets`、`windows` 随应用自带，`shared/` 是公用代码 |
| `market/` | 市场的清单机器人、工具模板、同步到四个公开仓库的 `publish.sh` |
| `docs/superpowers/specs/` | 设计稿。`2026-12-24-*` 是现行的，更早的只作历史 |

## 命令

```bash
cd app
nsh run .                                   # 开发时运行
nsh check                                   # 类型检查；tools/*、sdk/example 里也一样
nsh test src/ui/Panel.test.tsx              # 界面测试，只能传文件，不能传文件夹
./package.sh                                # 打包到 app/.nsh/out/Atlas.app
(cd ext/atlas-native && cargo test --lib)   # Rust 测试
../tools/build.sh                           # 构建官方工具到各自的 dist/
```

改了 `sdk/` 或 `tools/` 以后要重跑 `tools/build.sh`，Atlas 装的是 `dist/`。

## 约定

- 主程序是手和眼，工具是脑子：要系统权限的事在 `atlas-native` 里做，怎么用由工具决定。
- 每个工具在自己的引擎里运行，只能通过 `atlas-sdk` 调用 Atlas。新的调用要写进 `app/ext/atlas-native/src/tools/permissions.rs` 的 `CALLS`，并写明需要哪项权限。
- 工具要的权限写在自己的 `atlas.json` 里。`atlas.` 开头的编号只给官方工具。
- 会弹到用户面前的事，只有用户刚用过那个工具才做。
- 弹出面板不能有默认焦点环，也不能有像预选中的外观。
- 界面文字放 `locales/app.yml`，中英文都要有。按 Mac 写，Windows 的叫法由 `sdk/src/words.ts` 换；主程序从 `src/text.ts` 引 `t`，不要直接用 `nsh/i18n` 的。
- 数据库密钥：开发时放文件，正式版放钥匙串，见 `secrets.rs`。
