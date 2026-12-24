# Atlas 第 1 阶段 D：窗口管理 ①

> 主会话直接做，少测多做：算位置用自动测试，真窗口的检查写好后做一遍。

**Goal:** 用快捷键、小地图或拖到边缘，把任何应用的窗口放准；放不进去就说清楚。

**Architecture:** `app/ext/atlas-native/src/windows/` 用 Rust 量屏幕、移动窗口、认拖拽、画预览框。`tools/windows/` 是官方工具，管循环、还原、忽略名单和提示。权限 `windows.control`。

**Spec:** 三工具稿第 5 节，界面稿 6.3、9.2

## 接口（都要 `windows.control`）

| 函数 | 参数 | 结果 |
|---|---|---|
| `windows.front` | 无 | `{ id, app, name, bounds, screen, screens }`，坐标是点，主屏左上角为原点 |
| `windows.move` | `{ id, frame, gap, margin, screen? }` 或 `{ id, bounds }` | `{ before, bounds, target }` |
| `windows.snap` | `{ zones: [{ at, frame }], gap, margin, ignore }`，`zones` 为空就是关 | 无；放好后发 `windows.snapped` |
| `windows.status` | 无 | `{ allowed: "all" / "some" / "none", systemSnap }` |
| `windows.openTiling` | 无 | 打开系统设置"桌面与程序坞" |

错误：`system:accessibility`、`system:partial`、`window:none`、`window:fullscreen`、`window:fixed`、`window:gone`。前两个 Atlas 会同时打开授权引导。

不用权限的 `ui.ask { text, options }`：弹小窗让用户选一个，返回选了第几个，关掉是 `null`。只在刚装好 10 分钟内或用户刚运行过命令 1 分钟内能用。

## Tasks

- [x] 1. 算位置：比例换成点、间距和边距、放不下时靠边、窗口在哪块屏（`geometry.rs`）
- [x] 2. 读和移动窗口，读回真实位置，不对再试一次（`ax.rs`）
- [x] 3. 拖到边缘：预览框、松手才移动、系统自己的开着就不动（`snap.rs`）
- [x] 4. 授权引导小窗
- [x] 5. 官方工具 `tools/windows`：19 条命令、循环、还原、换屏、设置
- [x] 6. 主面板右侧预览（B 计划第 9 项）
- [x] 7. 真机：两块屏、5 个应用、每个位置误差不超过 1 点
