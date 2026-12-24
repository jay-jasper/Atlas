# Atlas 第 1 阶段 E：剪贴板历史 ①

> 主会话直接做，少测多做。

**Goal:** 复制过的都找得回来，回车粘贴到原来的应用；密码不记；存着的都加密。

**Architecture:** `app/ext/atlas-native/src/`：`data.rs`（SQLCipher，每个工具一个库）、`secrets.rs`（密钥在钥匙串，开发时在文件）、`clipboard/`（监听、读写、缩略图）、`typing.rs`（粘贴和还原）。`tools/clipboard/` 管列表、筛选、保留多久。原始内容由 Rust 直接存进库，工具只拿到编号和文字。

**Spec:** 三工具稿第 4、7.1 节

## 接口

- 不用权限：`db.run [{ sql, params }]`；`tool.problem { text }` 写在工具卡上；列表用 `ui.set` 的 `text` 把选中的文字交给 Atlas，`⌘K` 里出现能接收它的命令。
- `clipboard.read`：`clipboard.watch / skipNext / status / image / files / text / forget / keepOnly`，事件 `clipboard.changed / tooBig / failed`。
- `clipboard.write`：`clipboard.write`。`text.insert`：`text.insert { id 或 text, html?, plain?, restore? }`，没有系统权限时改成复制。

## Tasks

- [x] 1. 加密数据库：工具离不开自己的库；密钥不对报错不清空；一万条 50 毫秒内
- [x] 2. 监听：全部格式、来源、密码标记、远程、排除、暂停、跳过、太大
- [x] 3. 粘贴、纯文本、复制；没有权限时退到复制
- [x] 4. 工具：列表、筛选、预览、置顶、改名、编辑后粘贴、删除、清理、保留多久
- [x] 5. 暂停时菜单栏图标变；选应用的设置；转交给别的工具
- [x] 6. 真机：连续快速复制、图片、文件、富文本往返、库文件里搜不到明文
