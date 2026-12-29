# 写一个工具

## 从头到尾

| 步 | 做什么 | 结果 |
|---|---|---|
| 1 | 装 NSH 0.11，在 [模板](https://github.com/jay-jasper/atlas-tool-template) 上点 **Use this template** 建自己的仓库，加开源许可证 | 能构建的空工具 |
| 2 | 写 `atlas.json`：编号、名字、命令、快捷键、权限和理由 | Atlas 知道它是什么、要什么 |
| 3 | 写 `App.tsx`，只用 `atlas-sdk`；文字放 `locales/app.yml` | 界面 |
| 4 | 开发包做不到的，在 `rust/` 写一个本地程序，和界面用一行一个 JSON 说话 | 可以没有这一步 |
| 5 | `./build.sh`；Atlas 设置的“高级”里打开开发者模式，选 `dist` 文件夹 | 之后每次构建自动重新加载 |
| 6 | 把版本改大，推同样的标签，例如 `v1.0.0` | Actions 打包、附构建证明、放进 Release |
| 7 | 把仓库链接给别人，在开发者模式里就能装 | 不进市场也能用 |
| 8 | 到 [atlas-plugins](https://github.com/jay-jasper/atlas-plugins) 提一次 PR | 进市场。以后发新版不用再提 |

源码、打包和发布都归你；Atlas 只管安装、权限和运行。出了错，看 Atlas“工具”页里这个工具最上面写的原因，或者 `~/Library/Application Support/dev.atlas.app/logs/app.log`。

一个工具是一个文件夹，更多写法看 `sdk/example/` 和 `tools/`：

- `atlas.json`：编号、名字、命令、设置，以及要用的权限和理由。编号写成 `主人.名字`，不能以 `atlas.` 开头。
- `App.tsx`：用 `atlas-sdk` 的 `tool({ … })` 登记命令。
- `locales/app.yml`：界面上的字，每种语言一行。
- `nsh.json`：依赖。

工具在自己的引擎里运行，读不到文件和别的工具的数据，只能访问清单里写明的网站，只能调用 `atlas-sdk` 里的函数。需要权限的函数会先问用户。

## 清单

编号、名字和一句话介绍 `summary` 一定要写。其余的：

| 写法 | 意思 |
|---|---|
| `about` | 长一点的介绍，在应用市场的详情页里看，见下面“介绍” |
| `commands[].mode` | `view` 在面板里显示界面，`window` 打开工具自己的大窗口，`action` 只执行 |
| `commands[].accepts` | 别的工具能把 `text`、`files` 转交给它。写了就要在界面里处理 `input.text`、`input.files` |
| `commands[].arguments` | 选中命令时，搜索框右边直接出现的几格，最多三格：`id`、`title`，可以加 `secret`（密码）或 `options`（几个里选一个）。填的在 `input.args` 里；从首页或快捷键运行时没有，要能处理 |
| `commands[].hotkey` | 建议的全局快捷键，例如 `ctrl+alt+a`，见下面“快捷键” |
| `commands[].keywords` | 名字以外能搜到它的词。写成一列，或者按语言写：`{ "en": ["agent"], "ja": ["会話"] }` |
| `commands[].hidden` | 只由工具自己打开，搜索和设置里不列 |
| `commands[].window` | 界面有自己的窗口，值是一项设置的编号 |
| `results` | 选中文字后打开 Atlas 时，工具能先给答案，见 `results` |
| `widget` | 首页卡片：`"list"` 由工具填内容，或者列几条命令。用户能把卡片放到桌面上 |
| `looks` | 工具自己配的几套样子，见下面“样子” |
| `background` | 一直运行。不写的，不用时会停掉 |
| `leave` | 停用或删除前要先把系统还原。配合 `beforeLeaving` |

### 语言

**`name` 里写了哪几种语言，工具就支持哪几种。** 清单里给人看的字都能这样写：

```json
"name": { "zh-Hans": "打个招呼", "en": "Say hello", "ja": "あいさつ" }
```

- Atlas 按用户的语言顺序挑一种，整个工具都用它；没有就用英文。所以要进市场，必须有英文。
- 界面上的字放 `locales/app.yml`，用 `atlas-sdk` 的 `t("键")` 取，键和参数写错了构建不过。用户换语言，界面马上跟着换。只做中英文的，也可以直接写 `say("复制", "Copy")`。
- `look().language` 是现在用的语言，自带程序从环境变量 `ATLAS_LANGUAGE` 拿，写法和 `name` 里的一样。
- `zh`、`zh-CN` 当作 `zh-Hans`，`zh-TW`、`zh-HK` 当作 `zh-Hant`。
- `build.sh` 会查 `locales/` 和 `name` 的语言对不对得上，哪一句漏了哪种会提醒。
- `nsh.json` 的 `locales` 也写上这些语言，日期和数字才会按那种语言写。

### 介绍

应用市场里，用户装之前先看这些：

| 写法 | 在哪里看到 |
|---|---|
| `summary` | 列表里名字下面的一句话，最多 200 个字。**至少用一种语言写**，不写装不上，也进不了市场 |
| `about` | 详情页的介绍，每种语言最多 4000 个字，空一行就是另起一段。可以不写 |
| `commands` | 详情页右边，画成装好以后在搜索框里的样子，带上建议的快捷键 |
| `permissions` | 详情页的“会用到什么”，写的是你给的理由 |

```json
"summary": { "en": "One line about what it does", "ja": "何をするかを一行で" },
"about": { "en": "What problem it solves.\n\nHow you use it." }
```

想写几种语言都行，不用和 `name` 一样多。没有用户那种语言时，先给看英文，再没有就看第一种，并写明这是哪种语言的介绍。

### 快捷键

`commands[].hotkey` 写你建议的全局快捷键。**它不会自己生效：** 安装页先列给用户看，能改、能去掉，点了安装才算数。用户在“概览”和“快捷键”页随时能换。

- 要带两个修饰键，或者是 F 键。`cmd+c` 这类会抢走所有应用平时用的键，不收。同一个工具里不能重复。
- 写法是 `ctrl`、`alt`、`shift`、`mod`（Mac 上是 ⌘，Windows 上是 Windows 键）加一个键，例如 `ctrl+alt+left`、`mod+shift+2`、`f5`。
- 已经被别的工具用着的，安装时先空着，由用户决定。
- 新版加了键或换了键，用户现在的不动，“概览”里会提一次。
- 工具界面里的键，例如 `mod+r` 刷新，写在动作的 `shortcut` 里，不写在这里。

### 样子

工具的样子由工具自己定，Atlas 只借地方给它用。清单里写 `looks`，一套或几套（最多六套），第一套是默认的。不写就跟 Atlas 一样。

```json
"looks": [
  {
    "id": "paper",
    "name": { "zh": "稿纸", "en": "Paper" },
    "font": "serif",
    "light": { "panel": "#fff7ef", "text": "#3a2415", "sub": "#7a5a44", "selected": "#f6dfcb", "accent": "#b4480f" },
    "dark": { "panel": "#1d1511", "text": "#fbeee4", "sub": "#c3a28d", "selected": "#3a281e", "accent": "#ff9d5c" }
  }
]
```

- `light`、`dark` 至少写一版。只写一版的，系统换深浅时不变。
- `font` 是 `system`、`rounded`、`serif`、`mono` 之一，可以不写。
- 文字和底色的对比不够，Atlas 不装，会说是 `looks` 的问题。
- 界面里的颜色从 `colors()`（面板）、`page()`（大窗口）、`accent()` 拿，用户换了马上跟着变。
- 用户在工具自己的界面里换：`DeskBar` 右边自带一个按钮，能换样子、打开设置；自己画顶栏的，放一个 `<Tune />`。在面板里打开的，`⌘K` 里能换。

### 设置

Atlas 的“工具”页只管每个工具都有的：开关、快捷键一览、权限、更新、卸载。工具自己的设置在工具自己的窗口里，用户在那一页点“样子和设置”，或者点你窗口右上角的按钮，就会打开。

- 什么都不写，就有一个现成的设置窗口：样子、清单里的 `settings`、快捷键。
- 想要自己的样子，在 `tool(commands, start, custom, settings)` 的最后一项写怎么打开，例如 `() => openWindow("library", { id: "settings" })`，再照 `input.id` 画那一页。
- 自己画时用 `setting("编号")` 读、`saveSetting("编号", 值)` 存。现成的零件有 `Looks`（换样子）、`Shortcuts`（命令和键）、`AppsSetting`（选应用）、`SettingGroup` 和 `SettingRow`（一块、一行）、`openInAtlas`（去 Atlas 管权限和卸载）。
- 能画出来的就画出来，别只排一列开关。照着写：`tools/windows/Feel.tsx`、`tools/calendar/Prefs.tsx`、`tools/todo/Habits.tsx`、`tools/dictation/Booth.tsx`，布局都不一样。

### 权限

`permissions` 是权限和理由。理由直接给用户看，写清楚拿来做什么。

| 权限 | 能做什么 | 问用户 |
|---|---|---|
| `clipboard.write` | 写剪贴板 | 不问 |
| `notifications` | 发系统通知 | 不问 |
| `network:主机名` | 连这一个网站 | 不问，安装时列出 |
| `network.custom` | 连用户自己填的地址，用 `addAddress` 登记，会再问一次 | 不问 |
| `tools.open` | 把结果交给别的工具 | 不问 |
| `links.open` | 用浏览器打开网址 | 不问 |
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
- **大窗口：** 命令写 `window: { title, width, height, view }`，清单里 `mode` 写 `window`，`atlasApi` 写 `1.3` 以上，`nsh.json` 的 `capabilities` 加 `"windows": true`。现成的零件有 `Desk`（侧栏加内容）、`DeskBar`、`SideItem`、`Act`、`Segments`、`SearchBox`、`Sheet`、`Nothing`，不想用就自己画。窗口开着时工具不会被停掉，程序坞里有 Atlas 的图标，`⌘W` 关。在大窗口里 `insert` 会先回到窗口下面的那个应用，再放进去。
- **面板：** `setChrome` 写标题、动作和没存的内容；`handleBack` 处理退一层；`handleKeys` 接管方向键这类键；`ask` 问一句，返回选了第几个。
- **输入：** `input.text`、`input.files`、`input.id`，`selection.read()` 读选中的内容，`files.pick`、`files.open`、`files.save` 让用户选文件，`files.reveal` 在访达里显示，`openLink` 用浏览器打开网址（要 `links.open`）。
- **结果：** `insert`、`copyText`、`toast`、`notify`、`working`（正在做，能取消），`activity.set` 让刘海岛显示进度，`activity.outcomes` 知道别的工具做成没有。
- **缩写和窗口：** `triggers.set` 登记缩写，可以只在某些应用里展开（`apps`）、暂停（`paused`）、按一次退格换回来（`undo`）；`onTriggered` 的第二个参数是用户打的大小写。`windows` 移动窗口、放到最前（`raise`）。
- **别的工具：** `tools.can` 看装没装，`tools.open` 把文字或文件交过去，`tools.list` 和 `tools.run` 运行用户挑好的命令。
- **自己的命令：** `commands.save` 把用户建的东西变成命令，能搜到、能设快捷键。`tool(commands, start, custom)` 的第三个参数执行它们。
- **存东西：** `db` 是加密的数据库，`sync` 跟着用户选的文件夹同步。
- **菜单栏图标：** 见下面一节。
- **停用和删除：** 改了系统设置的，在清单里写 `leave`，用 `beforeLeaving(async () => { … })` 还原。最多等 60 秒。

### 自己的图标和菜单栏图标

- `"logo": "assets/logo.svg"` 是工具的彩色图标，SVG 或 PNG，不到 90 KB，自己画好圆角和底色。市场、工具页、搜索里都用它；没写就用类别的颜色配主命令的线条图标。
- `"pictures": ["assets/shot-1.png"]` 是市场里的截图，最多 6 张，PNG 或 JPEG，要提交在自己的仓库里。
- `"menuBar": { "note": {…}, "suggested": true }` 说明这个工具能在菜单栏放一个图标。放不放由用户定，`suggested` 只是安装页上先打开。加 `"command": "命令编号"` 时左键直接运行它，不写就开小窗。`icon` 不写用主命令的图标。

```tsx
menuBar.panel(() => <Glance />, { width: 320 });          // 左键点开的小窗，高度跟着内容走
effect(() => {
  if (!menuBar.on()) return;                               // 用户没放，就不用算
  menuBar.set({
    parts: [{ meter: 0.37 }, { text: "37%", wide: "100%", alert: hot() }, { lines: ["↑ 12 K", "↓ 3.4 M"], wide: "↓ 88.8 M" }],
    tip: say("处理器 37%", "CPU 37%"),
    items: [{ id: "pick", title: say("菜单栏显示什么", "Choose what to show") }],
  });
});
menuBar.onItem((id) => …);                                 // 右键里自己放的几项
```

会变的文字写上 `wide`（最宽会是什么），不然数字一变长，左边别人的图标就会跟着挪。写了 `drag: true` 就能按住图标往下拖，用 `menuBar.onDrag((down, done) => …)` 收：`down` 是往下拖了多少，松手时 `done` 是 `true`，这时要用户接着填什么，就用 `menuBar.show()` 打开小窗，照着写 `tools/timers/App.tsx`。右键里的命令、设置、移除由 Atlas 给。目前只有 Mac 有，Windows 上 `menuBar.on()` 一直是 `false`。

网页能用 `atlas://run/<工具编号>/<命令编号>?text=…` 打开工具的界面。只能打开，不能替用户执行。

会弹到用户面前的事，例如 `ask`、`openCommand`，只有用户刚用过这个工具才做得成：运行命令后一分钟内、工具的界面或大窗口正开着，或者用户开头的事（`activity.set`）刚做完。

工具自己开的小窗（`Window.open`，例如屏幕边上的一条），用户点了它，Atlas 并不知道。这时用 `openWindow("命令编号", input)` 打开自己的大窗口，不用 `openCommand`。只在用户点了的时候用，不要自己弹出来。工具自己的开关能用 `changeSetting("设置编号", 值)` 改，和用户在设置里改是同一份。

## 自带本地程序

开发包做不到的，可以在包里带自己的程序：放在 `bin/<系统>-<架构>/`，例如 `bin/macos-aarch64/`；脚本放 `bin/any/`。要 `program` 权限。

工具默认在 macOS 和 Windows 上都能装。只能在一个系统上用的，在 `atlas.json` 写 `"platforms": ["macos"]` 或 `["windows"]`。同时支持两边时：

- 文案按 Mac 写，`say()` 和清单里的 `⌘ ⌃ ⌥` 在 Windows 上会换成那边的叫法；不经过 `say()` 的用 `words()`。
- 用户在 Atlas 的“快捷键”页能给每条命令设快捷键和别名，工具自己的设置里也有。自己画快捷键设置的，用 `commands.hotkeys()` 列出来，用户录好后调 `commands.setHotkey(id, keys)`；不是官方的工具，Atlas 会先问用户。
- 快捷键写 `mod+…`：工具界面里是 ⌘ 或 Ctrl；清单里建议的全局快捷键是 ⌘ 或 Windows 键。
- Windows 的程序放 `bin/windows-x86_64/名字.exe`，脚本放 `bin/any/名字.cmd`，调用时不写后缀。

- `program.run`、`program.json` 跑一次；`program.start` 一直开着，双方每行一个 JSON，`keep` 是意外退出就重新启动。
- 程序在工具的数据文件夹里运行，位置也在环境变量 `ATLAS_DATA` 里；界面语言在 `ATLAS_LANGUAGE` 里。
- 程序开着，工具就不算空闲，不会被停掉。
- 停止时先发 `SIGTERM`，3 秒后还没退出就强制结束。**标准输入关了也要退出**，不然 Atlas 崩了以后它还在。
- 缺"辅助功能"权限时，在标准错误里只写 `access` 再以非零退出，或者发 `{"access": false}`，Atlas 会带用户去开。

用模板的：把 Rust 程序放 `rust/`，包名写成编号的后半（`alice.board` 就叫 `board`），`build.sh` 会编译、签名、按系统命名。发布时把 `release.yml` 的 `runs-on` 改成 `macos-latest`；也支持 Windows 的，两个系统各跑一次。

官方工具的 `tools/build.sh` 会把 `native/*.swift` 和 `tools/shared/native/` 一起编译；还要用别的共用源文件时，写进 `native/flags`，一行，空格隔开。有 `rust/` 的用 Cargo 编译，程序名和文件夹名一样，见 `tools/Cargo.toml`。两个都有时，Mac 用 `native/`，Windows 用 `rust/`。这是官方工具的做法，你可以用任何语言。

## 试

`./build.sh` 构建到 `dist/`。打开 Atlas 设置里的开发者模式，选 `dist` 文件夹。之后每次构建，Atlas 都会重新加载。

开发者模式还能装 `.atlasplugin` 安装包，或者贴一个 GitHub 仓库的链接，从它最新的 Release 里下载。Atlas 不替用户构建源码。

## 发布

推 `v1.2.3` 这样的标签，模板里的 Actions 会构建安装包、附上构建证明、放进 Release。

安装包是 zip，扩展名 `.atlasplugin`，名字是 `<编号>-<版本>.atlasplugin`；自带本地程序的，每个系统一份，例如 `alice.tool-1.0.0-macos-aarch64.atlasplugin`。最外层要有 `atlas.json` 和 `bundle.js`，`bundle.js` 要是源码，不收字节码。

## 进市场

到 `atlas-plugins` 仓库开 PR，加一个 `plugins/<编号>.json`，写明在哪个仓库。规则和检查项在 `market/atlas-plugins/README.md`。以后发新版不用再来。

规则的来由见 [平台设计稿](superpowers/specs/2026-12-24-atlas-plugin-platform-design.md)。
