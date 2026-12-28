# 写一个工具

从 `market/template/` 开始，更多写法看 `sdk/example/` 和 `tools/`。一个工具是一个文件夹：

- `atlas.json`：编号、名字、命令、设置，以及要用的权限和理由。编号写成 `主人.名字`，不能以 `atlas.` 开头。
- `App.tsx`：用 `atlas-sdk` 的 `tool({ … })` 登记命令。
- `nsh.json`：依赖。

工具在自己的引擎里运行，读不到文件和别的工具的数据，只能访问清单里写明的网站，只能调用 `atlas-sdk` 里的函数。需要权限的函数会先问用户。

## 清单

`atlas.json` 除了编号、名字和简介，还能写：

| 写法 | 意思 |
|---|---|
| `commands[].mode` | `view` 在面板里显示界面，`action` 只执行 |
| `commands[].accepts` | 别的工具能把 `text`、`files` 转交给它。写了就要在界面里处理 `input.text`、`input.files` |
| `commands[].hidden` | 只由工具自己打开，搜索和设置里不列 |
| `commands[].window` | 界面有自己的窗口，值是一项设置的编号 |
| `results` | 选中文字后打开 Atlas 时，工具能先给答案，见 `results` |
| `widget` | 首页卡片：`"list"` 由工具填内容，或者列几条命令。用户能把卡片放到桌面上 |
| `background` | 一直运行。不写的，不用时会停掉 |
| `leave` | 停用或删除前要先把系统还原。配合 `beforeLeaving` |

### 权限

`permissions` 是权限和理由。理由直接给用户看，写清楚拿来做什么。

| 权限 | 能做什么 | 问用户 |
|---|---|---|
| `clipboard.write` | 写剪贴板 | 不问 |
| `notifications` | 发系统通知 | 不问 |
| `network:主机名` | 连这一个网站 | 不问，安装时列出 |
| `network.custom` | 连用户自己填的地址，用 `addAddress` 登记，会再问一次 | 不问 |
| `tools.open` | 把结果交给别的工具 | 不问 |
| `activity.read` | 看别的工具正在忙什么、做成没有 | 不问 |
| `clipboard.read` | 读剪贴板 | 第一次用时问 |
| `selection.read` | 读用户选中的内容 | 第一次用时问 |
| `text.insert` | 往用户正在用的应用里放文字 | 第一次用时问 |
| `text.triggers` | 用户打缩写时换成内容 | 第一次用时问 |
| `windows.control` | 移动窗口 | 第一次用时问 |
| `tools.run` | 替用户运行别的工具的命令 | 第一次用时问 |
| `program` | 运行包里自带的本地程序 | 第一次用时问 |

## 开发包

函数的说明都写在 `sdk/src/` 的注释里。常用的：

- **界面：** `List`、`Grid`（一格一张图，方向键上下左右都能走）、`Form` 和里面的 `TextField`（`secret` 是密码）、`Choices`、`Toggle`、`Button`，看图用 `Floating`。`List` 要写 `selectFirst`：只有用户在搜索时才预选第一条。
- **面板：** `setChrome` 写标题、动作和没存的内容；`handleBack` 处理退一层；`handleKeys` 接管方向键这类键；`ask` 问一句，返回选了第几个。
- **输入：** `input.text`、`input.files`、`input.id`，`selection.read()` 读选中的内容，`files.pick`、`files.open`、`files.save` 让用户选文件。
- **结果：** `insert`、`copyText`、`toast`、`notify`、`working`（正在做，能取消），`activity.set` 让刘海岛显示进度，`activity.outcomes` 知道别的工具做成没有。
- **别的工具：** `tools.can` 看装没装，`tools.open` 把文字或文件交过去，`tools.list` 和 `tools.run` 运行用户挑好的命令。
- **自己的命令：** `commands.save` 把用户建的东西变成命令，能搜到、能设快捷键。`tool(commands, start, custom)` 的第三个参数执行它们。
- **存东西：** `db` 是加密的数据库，`sync` 跟着用户选的文件夹同步。
- **停用和删除：** 改了系统设置的，在清单里写 `leave`，用 `beforeLeaving(async () => { … })` 还原。最多等 60 秒。

网页能用 `atlas://run/<工具编号>/<命令编号>?text=…` 打开工具的界面。只能打开，不能替用户执行。

会弹到用户面前的事，例如 `ask`、`openCommand`，只有用户刚用过这个工具才做得成。

## 自带本地程序

开发包做不到的，可以在包里带自己的程序：放在 `bin/<系统>-<架构>/`，例如 `bin/macos-aarch64/`；脚本放 `bin/any/`。要 `program` 权限。

工具默认在 macOS 和 Windows 上都能装。只能在一个系统上用的，在 `atlas.json` 写 `"platforms": ["macos"]` 或 `["windows"]`。同时支持两边时：

- 文案按 Mac 写，`say()` 和清单里的 `⌘ ⌃ ⌥` 在 Windows 上会换成那边的叫法；不经过 `say()` 的用 `words()`。
- 快捷键写 `mod+…`：工具界面里是 ⌘ 或 Ctrl；清单里建议的全局快捷键是 ⌘ 或 Windows 键。
- Windows 的程序放 `bin/windows-x86_64/名字.exe`，脚本放 `bin/any/名字.cmd`，调用时不写后缀。

- `program.run`、`program.json` 跑一次；`program.start` 一直开着，双方每行一个 JSON，`keep` 是意外退出就重新启动。
- 程序在工具的数据文件夹里运行，位置也在环境变量 `ATLAS_DATA` 里；界面语言在 `ATLAS_LANGUAGE` 里。
- 程序开着，工具就不算空闲，不会被停掉。
- 停止时先发 `SIGTERM`，3 秒后还没退出就强制结束。**标准输入关了也要退出**，不然 Atlas 崩了以后它还在。
- 缺"辅助功能"权限时，在标准错误里只写 `access` 再以非零退出，或者发 `{"access": false}`，Atlas 会带用户去开。

`tools/build.sh` 会把 `native/*.swift` 和 `tools/shared/native/` 一起编译；还要用别的共用源文件时，写进 `native/flags`，一行，空格隔开。这是官方工具的做法，你可以用任何语言。

## 试

`./build.sh` 构建到 `dist/`。打开 Atlas 设置里的开发者模式，选 `dist` 文件夹。之后每次构建，Atlas 都会重新加载。

开发者模式还能装 `.atlasplugin` 安装包，或者贴一个 GitHub 仓库的链接，从它最新的 Release 里下载。Atlas 不替用户构建源码。

## 发布

推 `v1.2.3` 这样的标签，模板里的 Actions 会构建安装包、附上构建证明、放进 Release。

安装包是 zip，扩展名 `.atlasplugin`，名字是 `<编号>-<版本>.atlasplugin`；自带本地程序的，每个系统一份，例如 `alice.tool-1.0.0-macos-aarch64.atlasplugin`。最外层要有 `atlas.json` 和 `bundle.js`，`bundle.js` 要是源码，不收字节码。

## 进市场

到 `atlas-plugins` 仓库开 PR，加一个 `plugins/<编号>.json`，写明在哪个仓库。规则和检查项在 `market/atlas-plugins/README.md`。以后发新版不用再来。

规则的来由见 [平台设计稿](superpowers/specs/2026-12-24-atlas-plugin-platform-design.md)。
