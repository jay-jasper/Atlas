# Atlas 第 1 阶段 F：文字片段

> 主会话直接做，少测多做。原来分两步的 F 和 I（同步除外）合在一起做：填表、嵌套、富文本、其他软件的导入都在这里。

**Goal:** 打缩写就插入片段；中文输入法没选完字时绝不触发，不多删一个字。

**Architecture:** `app/ext/atlas-native/src/expand.rs` 听按键、读光标前的字、比较缩写，对上了只把编号告诉工具；工具算好内容再交回来，Rust 复查一次才删字和插入。`typing.rs` 负责打字、粘贴、还原剪贴板、退回光标。`dialogs.rs` 让用户选文件。`tools/snippets/` 管片段、变量、Markdown、导入导出。

**Spec:** 三工具稿第 6 节

## 接口

- `text.triggers`：`text.triggers { triggers, wait, keep, inside, ignore }`、`text.hold { id }`、`text.expand { id, text, html?, cursor? }`；事件 `text.triggered { id }`、`text.state { listening, secure }`。
- 不用权限：`files.open { types }`、`files.save { name, text }`、`ui.open { command, input }`（只在用户刚叫过它之后）。
- `clipboard.read`：`clipboard.current`。

## 和设计稿不同的地方

- 富文本用 Markdown 写，不做所见即所得的编辑框：好同步、好导出。
- 缩写要全是刚打出来的才算：点鼠标、方向键、快捷键之后重新数。

## Tasks

- [x] 1. 比较缩写的规则和单元测试
- [x] 2. 听按键、复查、展开、还原剪贴板、安全输入提示
- [x] 3. 变量、嵌套、填表、Markdown
- [x] 4. 导入：Raycast、TextExpander、Alfred、Espanso、文本替换；导出
- [x] 5. 工具界面：列表、编辑、标签、最近删除
- [ ] 6. 真机：备忘录、Safari、Chrome，拼写途中不触发；图片在剪贴板里时展开后还原
