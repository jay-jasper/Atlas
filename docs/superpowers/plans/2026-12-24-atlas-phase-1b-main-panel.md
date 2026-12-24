# Atlas 第 1 阶段 B：主面板

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. 用户已选主会话直接做，并要求少测多做：规则用自动测试，占键盘和窗口的检查只在功能写好后做一遍。

**Goal:** `⌥ 空格` 打开面板，能搜应用和文件、能算，能看到小地图，设置窗口能换主题和快捷键。

**Architecture:** 仓库 `app/` 是新的 NSH 0.11.0 应用。界面是 TSX；搜索、计算、应用列表、图标在 `app/ext/atlas-native`（Rust），能单独 `cargo test`。面板是一个常驻的 `popup` 窗口，只显示和隐藏。

**Tech Stack:** NSH 0.11.0、Rust 2024、`nucleo-matcher`、`pinyin`、`objc2`。

**Spec:** `docs/superpowers/specs/2026-12-24-atlas-main-ui-design.md`

## Global Constraints

- 刚打开、清空后、进入里层页面时没有选中项，也没有焦点环。
- 面板宽 800，最高 540；上边缘在可用高度的 15% 处，变高时不动。
- 唤出用 `show()`，不用 `focus()`。
- 界面文字写在 `app/locales/app.yml`，中英文都要有。界面上叫"工具"，不叫"插件"。
- 不提交，除非用户同意。旧 Swift 代码先留着，删之前先问。

## Review Focus

- 输入法拼写时按回车：不执行。
- 应用在打开前被删掉：说清楚打不开，不当成功。
- 鼠标在副屏时打开：面板在副屏。
- 文件结果晚到：选中的那条不变。
- 快捷键被占用：告诉用户，菜单栏图标仍能打开。

## Tasks

- [x] 1. 计算、单位换算、拼音搜索、常用程度（`calc.rs`、`search.rs`）
- [x] 2. 应用扫描、中文名、图标、按名字找文件（`apps.rs`、`files.rs`）
- [x] 3. 17 套主题的颜色和对比度检查（`src/theme.ts`）
- [x] 4. 面板：输入、结果、按键、底部状态（`src/ui/Panel.tsx`）
- [x] 5. 外壳：窗口、`⌥ 空格`、菜单栏图标、提示条（`App.tsx`、`src/ui/Toast.tsx`）
- [ ] 6. 在真的 Mac 上走一遍：前台不变、拼写时回车、副屏、100 次唤出的耗时
- [x] 7. 小地图：岛、图标、收起、挪动、键盘移动（`src/map.ts` 的规则已写，还没有界面）
- [x] 8. `⌘K` 菜单；按住 `⌘` 显示数字
- [x] 9. 右侧预览：图片文件、窗口会落到的位置
- [x] 10. 设置窗口：通用、快捷键、主题。权限页归 C 计划，那时才有真权限可管
- [x] 11. 首次启动的第一步（试快捷键）；装三个工具那一步归 C 计划
