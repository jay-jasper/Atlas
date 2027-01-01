# 让 AI 用 Atlas：能力、MCP 和流程

2026-12-31。状态：**用户同意，四批都做完了；和稿子不一样的见第 13 节。**

标记：**[用户]** 用户说的；**[提议]** 我的建议；**[查过]** 读过官方原文；**[实测]** 在这台电脑上看过；**[没核实]** 动手前要先试。

## 1. 要做成什么样

- **[用户]** 主程序增加配合 AI 的功能、工作流和 MCP，方便 AI 使用。
- **[用户]** 插件也能注册 MCP 功能。
- **[提议]** 工具在清单里声明“能力”。写一次，三处能用：外面的 AI（经 MCP）、“连着做”、以后的“AI 对话”。官方和第三方同一套规则。

现在缺的 **[实测]**：命令只能启动，没有返回值（`runner.ts` 的 `run` 发出去就完了）。所以 AI 拿不到剪贴板搜索的结果，“连着做”也传不了上一步的东西。

`2026-12-30-atlas-ai-access-design.md` 第 1 节写过“这一版 AI 不替用户操作，以后另写一份设计”，这就是那一份。那边的规矩不变：本机命令替工具回答问题时，仍然不许动手。

### 不做的

- 不让 AI 点屏幕、按键盘、运行任意脚本。
- 不在 Atlas 里接别人的 MCP 服务，Claude Code、Codex 自己就能接。
- 不把现有命令自动变成能力。命令是给人看的，没有说明、参数和返回。
- 不开网络端口，不做远程访问。

### 和别家比 **[查过]**

| | Raycast 2.13 | Droppy | Atlas |
|---|---|---|---|
| 第三方扩展的能力给外面的 AI | 能，默认关 | 装的 Droplet 也会出现 | 能，默认关 |
| 谁来确认 | 对方应用 | 自己弹窗 | 自己弹窗 |
| 连接方式 | 本机端口加令牌 | 本机私有连接 | 本机私有连接 |
| 做过的存成流程，以后不用 AI | 没看到 | 没看到 | 第 7 节 |

## 2. 能力

### 2.1 清单

```json
"abilities": [
  {
    "id": "search",
    "title": { "zh": "搜剪贴板历史", "en": "Search clipboard history" },
    "describe": "Search the user's clipboard history. Returns newest first. Use `read` to get the full text of one item.",
    "effect": "read",
    "private": true,
    "input": {
      "text": { "type": "text", "describe": "Words to look for. Empty lists the most recent." },
      "limit": { "type": "number", "min": 1, "max": 50, "default": 20 }
    },
    "output": { "items": { "type": "list" } }
  }
]
```

| 项 | 说明 |
|---|---|
| `title` | 给用户看，要有中英文 |
| `describe` | 给 AI 看，用英文，最多 600 字 |
| `effect` | `read` 只看；`add` 只新增；`change` 改或删；`send` 会离开这台电脑 |
| `private` | 会返回用户的私人内容 |
| `input` 的类型 | `text`、`number`、`switch`、`choice`、`file`、`files`、`list`。Atlas 转成 JSON Schema |
| `platforms` | 同命令 |

- 不写 `effect` 装不上。写轻了的，Atlas 按工具要的权限兜底：工具有联网、`links.open`、`shell` 一类权限时，写着 `read` 也显示“这个工具能联网”。
- 一个工具最多 12 项：AI 看到的越多越容易选错。
- 接口版本从 1.6 升到 1.7。

### 2.2 写法

```ts
import { abilities } from "atlas-sdk";

abilities({
  search: async ({ text, limit }) => ({ items: await find(text, limit) }),
});
```

- 收到的参数已经由 Atlas 按清单查过。返回的要能写成 JSON，最多 256 KB，超了报错，让它分页。
- 出错就抛，AI 看到那句话。默认最多做 60 秒。
- 能力里不能打开窗口、弹提示、问用户，也不能用 `ai.ask`：免得 AI 套 AI，花掉用户的额度。
- **工具照样只有自己那几项权限**。没给的不弹窗问，返回“用户还没允许，请他去 Atlas 打开”。

### 2.3 插件怎么注册 **[用户]**

1. **写在清单里**（第一版）：装上就登记好，用户打开后，连着的 AI 马上能看到。
2. **运行时增减**（第三批）：`abilities.set(…)`，给“脚本”这类工具用，把用户自己的一条脚本变成能力。只有用户刚用过它才能加，每一条单独打开。
3. **插件自带 MCP 服务**：不直接转发。那样 Atlas 看不到它做什么，也拦不住。作者用 `program` 启动自己的程序，外面包一层 `abilities`。

防插件使坏：

- `describe` 会进 AI 的眼睛，可能夹带指令。用户打开前能看到全文，第三方的标上“别人写的”。
- 更新后某项的 `describe`、`input`、`effect` 变了，这一项自动关掉，写明哪里变了，由用户重新打开。
- 市场机器人把能力列进报告，`send` 和 `change` 单独标出。
- 交给 AI 的名字带工具名：官方的 `clipboard_search`，第三方的 `alice_notes_search`。换算后重名的装不上。

## 3. 怎么连

```
Claude Code ── 标准输入输出 ── atlas-mcp ── 本机私有连接 ── Atlas ── 工具的引擎
```

- `atlas-mcp` 是新的 Rust 小程序，放 `app/mcp/`，打包进 `Contents/Helpers`。它只传话，不存东西，不做判断；由 AI 应用启动和关掉。
- Mac 用数据文件夹里只有本人能读写的 socket，Windows 也用（见第 13 节）。
- 不用本机端口：不用管令牌和端口占用，网页也碰不到。
- 同时支持旧版协议（先 `initialize`）和 2026-07-28 版（没有握手，用 `server/discover`）**[查过]**。Claude Code 2.1.358、Codex 0.172 实际说哪一版 **[没核实]**：试过，`claude mcp list` 在没信任的文件夹里不连，要在真的会话里看。
- Atlas 没开着时返回“请先打开 Atlas”，不自己启动。打开后通知对方重取列表。

### 登记

用它们自己的命令，不直接改设置文件。两条在临时配置文件夹里试过，能加能删 **[实测]**：

```bash
claude mcp add -s user atlas -- <atlas-mcp 的位置> --as claude
codex mcp add atlas -- <atlas-mcp 的位置> --as codex
```

其他支持 MCP 的应用，给一个“复制设置”。应用挪了位置，登记的路径会失效，“AI”页要能看出来并提供“重新连接”。

### 认出是谁

- 沿着 `atlas-mcp` 的上级进程看签名。`claude`、`codex` 都有正式签名 **[实测]**，对得上才显示它的名字，对不上写“没认出来的程序”。
- 第一次连接要用户同意。从“AI”页点“连接”的，算已经同意。
- **边界**：同一个用户下的恶意程序本来就能读他的文件，这里防不住，只防误连和冒名。

## 4. 准不准

三道，都过了才做：

1. 这个 AI 连上了没有。
2. 这项能力对它打开了没有。**默认全关**，每个 AI 单独定。
3. 这一次要不要问。

| `effect` | 打开以后 |
|---|---|
| `read` | 直接做 |
| `add` | 问，可以选“这项以后不问” |
| `change`、`send` | 每次都问，没有“以后不问” |

### 确认小窗

```
Claude Code 想在“待办”里做完一件事

  寄合同给王律师        今天 15:00

        不允许                允许
```

- 用 `ui/Dialog.tsx` 的零件，两个按钮都不预选，开在用户那块屏。
- 写的是真的内容，由 Atlas 照参数写，不用 AI 给的说法。工具可以把编号换成看得懂的标题，太长的能展开看全。
- 出现后 0.6 秒内点了不算，免得连点。
- 两分钟没回答算不允许。对方先取消，小窗就关掉，也不做。
- 对方等待工具的时间可能不到两分钟 **[没核实]**，等的时候要发进度。
- **约定要加一条例外 [提议]**：现在“只有用户刚用过那个工具才能弹”。改成再加一种：用户连接过的 AI，要做它打开过的、需要确认的能力。只有 Atlas 能弹，工具不能借机弹。AI 调用也不算“用户刚用过”。

### 文件

工具只能碰用户交来的文件。AI 写的路径不能算用户交的，所以：

- 每个 AI 可以定几个“能用的文件夹”，默认没有。在里面的直接交给工具，只交这一次、这一个文件。
- 不在里面的，弹窗写出完整路径来问。
- 先把软链接换成真位置再判断。`scopes.rs` 里从来不给的那些，问也不给。

### 私人内容往外走

- 一次会话读过 `private` 的能力，之后的 `send` 在小窗里多写一句：“它刚读过你的剪贴板”。
- **拦不住的要写明**：AI 用自己的终端、浏览器发出去，Atlas 看不到。打开 `private` 时写“内容会交给 Claude Code，再发给它用的 AI 公司”。
- 剪贴板里认出是密钥、密码的，照 `secret.ts` 打码，不给原文。

## 5. 界面

“AI”页加第五栏“让 AI 用 Atlas”：

```
让 AI 用 Atlas
打开的功能，连着的 AI 就能用。它读到的内容会发给它用的 AI 公司。

  Claude Code     连着，打开了 6 项                 断开
  Codex           这台电脑上有                      连接
  其他应用                                          复制设置

Claude Code 能用什么
  剪贴板历史
    搜剪贴板历史        看     会给出私人内容       ○
    看一条的全文        看     会给出私人内容       ○
  待办
    加一件事            新增   每次问               ●

能用的文件夹    ~/Projects/site                     加上
最近            14:02  搜剪贴板历史   做成了        存成连着做
```

- 每项点开能看到交给 AI 的原文。
- 工具页的“权限”一栏列出它有哪些能力、谁在用。安装页也写，但不在那里打开。
- 主界面和菜单栏在 AI 正用时，沿用“正在忙的事”显示。
- **记录**：时间、哪个 AI、哪项、成没成。不记参数和内容，留 90 天，可清空，不进同步和备份。

## 6. 第一批的能力

| 工具 | 能力 | 效果 | 现成的函数 |
|---|---|---|---|
| 剪贴板 | `search`、`read` | 看，私人 | `history.ts` 的 `find`、`fullText` |
| 剪贴板 | `put` 放到剪贴板 | 改 | 开发包的 `clipboard.write` |
| 待办 | `list` | 看，私人 | `store.ts` |
| 待办 | `add` | 新增 | `add` |
| 待办 | `finish` 做完一件 | 改 | `plan.ts` 的 `finish` |
| 文字片段 | `search` | 看，私人 | `store.ts` |
| 文字片段 | `save` 存新的 | 新增 | `save` |
| 图片处理 | `convert`、`shrink` | 新增，在原图旁边存新文件 | `work.ts` 的 `make`，要先改成从参数拿选项 |

- 共 10 项。图片处理只有 Mac 有。`shrink` 不给“替换原图”。
- 这一批没有 `send`，第 4 节“私人内容往外走”的加话要到有了才用得上，但“读过私人内容”从第一批就记着。

## 7. 存成“连着做”

用户看着 AI 做成一次，点“存成连着做”，以后按快捷键就行，不用 AI。

1. 列出这次会话里做成的几步，用户去掉不要的。
2. Atlas 找出“这一步的参数就是前面某一步给的”，自动连上。只认完全一样的，不猜。
3. 剩下的写死，或改成“每次问我”“用选中的文字”“用选中的文件”。
4. 当场试一遍，成了才存。

- 参数和结果只留在内存里，每次会话最多 50 步，会话结束 30 分钟后或 Atlas 退出时清掉。所以记录里仍然没有内容。
- 存下的固定文字会跟着偏好进备份，保存时写明。
- `prefs.ts` 的 `Step` 加两种：`ability`（能力加参数从哪来）和 `ai`（一句要求，拿前面的文字，得到文字）。
- 用户自己按的，不再逐步确认；流程里有 `change`、`send` 的，编辑页标出来。
- 一步不成就停，写第几步、为什么，不自己换做法。工具更新后参数对不上的，运行前就说。
- `ai` 那一步用用户默认的那家，编辑页写出会发给谁。

## 8. 分几批

1. **能用**：清单、开发包、`atlas-mcp`、第 6 节 10 项、“AI”页那一栏、确认、文件、记录、作者文档。第三方插件从这一批起就能声明。
2. **存成流程**：`ability` 步骤、上下步传内容、第 7 节。
3. **AI 步骤和更多能力**：`ai` 步骤、运行时注册、日历、笔记、截图认字等。
4. **以后再定**：把一条“连着做”交给 AI 当能力；“AI 对话”里用能力。

## 9. 要改的地方（第一批）

- 新增：`app/mcp/`、`ext/atlas-native/src/tools/abilities.rs`（清单检查、Schema、准不准）、`src/door.rs`（私有连接、认人）、`app/src/abilities.ts`、`ui/AiDoor.tsx`、`sdk/src/abilities.ts`。
- 改：`manifest.rs`、`permissions.rs`、`works.rs`（只交一次的文件）、`runner.ts`、`AiPage.tsx`、`ToolCard.tsx`、`Install.tsx`、`find.ts`、`app.yml`、`package.sh`、市场机器人、`sdk/list.py`。
- 文档：`PLUGIN_DEVELOPMENT.md` 加一节“让 AI 用你的工具”，`USER_GUIDE.md`、`PRIVACY.md`、`CLAUDE.md` 和 `AGENTS.md` 的弹窗约定。
- **先后**：`manifest.rs`、`permissions.rs`、`works.rs`、`runner.ts`、文字片段现在都有别的任务没提交的改动 **[实测]**。先做新文件，再改这几个，每次改前重看一遍，不覆盖别人的。

## 10. 怎么检查

- 假的 MCP 客户端走两版协议：列出、调用、取消、断开、Atlas 没开、结果太大。
- 越权（加进 `sdk/escape/`）：没打开的调不了；写成 `read` 的能力仍受工具权限限制；软链接出不了文件夹；能力里弹不了窗；更新改了说明会自动关。
- 确认：没回答、连点、对方先取消，三样都不做。
- 搜一遍日志、备份、同步包，没有参数和内容。
- 真的 Claude Code、Codex 各走一遍，会用到用户的额度，先问再跑。
- 没人用时不多占内存：不连 AI 就没有新进程。

## 11. 没核实的

- 两家实际用的协议版本、等工具的最长时间、列表变了会不会马上重取。
- 从 `atlas-mcp` 往上找签名，隔着编辑器或终端插件时准不准。
- 试用包没有正式签名，每次打包后已登记的还认不认。

## 12. 依据

- Raycast 的 MCP：<https://manual.raycast.com/ai/model-context-protocol>；能力写法：<https://developers.raycast.com/api-reference/tool>
- Droppy 的 MCP：<https://getdroppy.app/docs/mcp>
- MCP 2026-07-28 的变化：<https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx>
- 工具多了容易选错：<https://code.claude.com/docs/en/agent-sdk/tool-search>

## 13. 做出来和稿子不一样的

- Windows 没用命名管道，用 Windows 10 1803 起系统自带的本机 socket，和 Mac 共用一套，见 `door_win.rs`。系统太旧时 `Door.begin` 返回 `false`，“AI”页写明不能连。只做了编译检查，没在真机上跑过。
- 登记的命令多了 `--door <位置>`，免得 `atlas-mcp` 自己猜 Atlas 的数据放在哪。
- 签名对不上的，按应用的位置记，第一次来连要用户答应。
- `door.rs` 在 `src/tools/` 里。
- 图片处理的能力不能存成 WebP。
- 第三批加的：日历 `list`、`add`；笔记 `search`、`read`、`add`；截图 `text`（认字）、`search`；脚本由用户一条一条给，都算 `change`。不给 AI 截屏的能力。
- “连着做”当能力：有 `ai` 步骤的、文件来自别的步骤的不能给，也不能套另一条。最多做 15 分钟。
- “AI 对话”用能力：只有接口接的能用，一次提问最多来回 12 次；已经用过能力的，出错也不换备用那家重做，免得做两遍。
- 真引擎里用假客户端走过两版协议 **[实测]**。第 11 节几条仍没核实，要用真的 Claude Code、Codex 会话试。
