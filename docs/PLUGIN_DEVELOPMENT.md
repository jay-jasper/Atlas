# 写一个工具

给第三方作者看的。只想用 Atlas，看[使用说明](USER_GUIDE.md)。每个函数怎么写、要哪项权限，查[开发包里的函数](SDK.md)。

- [从头到尾](#从头到尾)
- [一个完整的小工具](#一个完整的小工具)
- [清单](#清单)：[语言](#语言)、[介绍](#介绍)、[快捷键](#快捷键)、[样子](#样子)、[设置](#设置)、[权限](#权限)
- [开发包](#开发包)：[做得久的事](#做得久的事)、[出错](#出错)、[少占用](#少占用)、[图标和菜单栏](#自己的图标和菜单栏图标)
- [自带本地程序](#自带本地程序)
- [试](#试)：[写测试](#写测试)、[装不上时](#装不上时)
- [发布](#发布)、[进市场](#进市场)

## 从头到尾

| 步 | 做什么 | 结果 |
|---|---|---|
| 1 | 装 NSH 0.12，在 [模板](https://github.com/jay-jasper/atlas-tool-template) 上点 **Use this template** 建自己的仓库，加开源许可证 | 能构建的空工具 |
| 2 | 写 `atlas.json`：编号、名字、命令、快捷键、权限和理由 | Atlas 知道它是什么、要什么 |
| 3 | 写 `App.tsx`，只用 `atlas-sdk`；文字放 `locales/app.yml` | 界面 |
| 4 | 开发包做不到的，在 `rust/` 写一个本地程序，和界面用一行一个 JSON 说话 | 多数工具没有这一步：读写文件、上网、跑命令、认图、系统信息开发包都有 |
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

工具在自己的引擎里运行，看不到别的工具的数据，只能碰清单里写明的文件夹、网站和命令，只能调用 `atlas-sdk` 里的函数。需要权限的函数会先问用户。

## 一个完整的小工具

打几个字，变成大写，回车复制。要写的只有两个文件，其余的模板里都有。

`atlas.json`：

```json
{
  "id": "alice.shout",
  "name": { "zh-Hans": "大写一下", "en": "Shout" },
  "summary": { "zh-Hans": "把选中的字变成大写，再复制", "en": "Turns the text you pass in into capitals and copies it" },
  "version": "1.0.0",
  "atlasApi": "1.4",
  "category": "clipboard-text",
  "commands": [
    { "id": "shout", "title": { "zh-Hans": "变成大写", "en": "Make it loud" }, "mode": "view", "accepts": ["text"] }
  ],
  "settings": [
    { "id": "mark", "type": "switch", "title": { "zh-Hans": "末尾加感叹号", "en": "Add an exclamation mark" }, "default": true }
  ],
  "permissions": {
    "clipboard.write": { "zh-Hans": "复制变好的字", "en": "Copies the result" }
  }
}
```

`App.tsx`：

```tsx
import { copyText, type Input, List, say, searchText, setting, tool } from "atlas-sdk";

const shout = (text: string) => text.toUpperCase() + (setting<boolean>("mark") ? "!" : "");

function Shout(props: { input: Input }) {
  const text = () => searchText() || props.input.text || "";
  return (
    <List
      items={text() ? [shout(text())] : []}
      id={(line) => line}
      title={(line) => line}
      selectFirst={text() !== ""}
      placeholder={say("打几个字", "Type something")}
      empty={say("打几个字试试", "Type something to start")}
      actions={(line) => [{ title: say("复制", "Copy"), run: () => copyText(line) }]}
    />
  );
}

tool({ shout: { view: (input) => <Shout input={input} /> } });
```

- `tool({ … })` 里的键就是清单里命令的 `id`。`view` 画界面，`run` 只执行，`window` 打开大窗口。
- 搜索框、返回、底部一行和 `⌘K` 菜单由 Atlas 画。`List` 只管列表：用户打的字从 `searchText()` 拿，`actions` 的第一件事就是回车。
- `setting("mark")` 读清单里那项设置，用户改了界面马上跟着变。设置窗口不用自己写，见下面“设置”。
- `accepts` 写了 `text`，别的工具就能把文字交过来，在 `input.text` 里。

一步步更全的例子：`sdk/example/`（多选、预览、多个动作），[模板](https://github.com/jay-jasper/atlas-tool-template)（多种语言、打包和发布）。

## 清单

一定要写的：

| 写法 | 意思 |
|---|---|
| `id` | `主人.名字`，只用小写字母、数字和短横线。进市场时，前半必须是仓库主人 |
| `name` | 名字，见下面“语言” |
| `summary` | 一句话介绍，见下面“介绍” |
| `version` | 三段数字，例如 `1.2.0`。每次发布都要改大 |
| `atlasApi` | 用的是哪版接口，现在是 `1.9`。Atlas 比它旧就装不上，所以没用到新东西的可以写低一点：大窗口要 `1.3`；按语言挑字、`looks`、`hotkey`、`menuBar` 要 `1.4`；用 AI、问汇率、自己排菜单栏的右键菜单、刘海岛里的按钮要 `1.5`；读写文件夹、`net`、`shell`、`secrets`、`image`、`vision`、`screen`、`system`、`apps`、`processes`、`overlay` 要 `1.6`；`abilities` 要 `1.7`；菜单栏图标的颜色、彩色图、好几个、滚轮和拖文件要 `1.8`；`ai.ask` 的 `shape` 和 `tools`、`signIn`、`shortcuts`、`files.print`、`files.tags`、`table`、`elements`、`displays`、`spaces`、`keySounds`、`screen.shot` 和 `screen.record` 要 `1.9` |
| `category` | 类别，只能是下面之一：`launcher`、`capture`、`recording`、`clipboard-text`、`monitor`、`desktop`、`input`、`files`、`system`、`audio`、`speech`、`ai`、`productivity`、`color`、`developer`、`automation` |

其余的按需要写：

| 写法 | 意思 |
|---|---|
| `commands` | 命令。每条要有 `id` 和 `title`，编号在同一个工具里不能重复 |
| `settings` | 设置，见下面“设置” |
| `permissions` | 权限和理由，见下面“权限” |
| `platforms` | 只能在哪些系统上用：`["macos"]`、`["windows"]`。不写就是都能用。应用市场靠它判断：别的系统上不推荐，搜到了写“只支持 macOS”，不能装 |
| `home` | 建议放到首页的命令编号，最多 3 条 |
| `color` | 没有彩色图标时的底色：`pink`、`red`、`orange`、`brown`、`green`、`teal`、`blue`、`indigo`、`purple`、`gray`、`yellow`。不写用类别的颜色 |
| `commands[].icon` | 单色线条图标，放在 `assets/` 里的 SVG |
| `about` | 长一点的介绍，在应用市场的详情页里看，见下面“介绍” |
| `commands[].mode` | `view` 在面板里显示界面，`window` 打开工具自己的大窗口，`action` 只执行。不写就是 `action`，进市场要写明 |
| `commands[].platforms` | 这条命令只在哪些系统上有，写法和 `platforms` 一样。用的地方很少，例如只有 Windows 做得到的“置顶”。`home`、`widget`、`menuBar` 指到它也行，别的系统上会略过 |
| `settings[].platforms` | 这项设置只在哪些系统上有，写法和 `platforms` 一样。同一个 `id` 可以按系统各写一份，例如默认值或选项两边不同 |
| `commands[].accepts` | 别的工具能把 `text`、`files` 转交给它。写了就要在界面里处理 `input.text`、`input.files`。写 `search` 是说它的搜索框值得拿来搜：用户在 Atlas 里打了字，能从“继续处理”带着这几个字打开它，直接出现在 `searchText()` 里 |
| `commands[].arguments` | 选中命令时，搜索框右边直接出现的几格，最多三格：`id`、`title`，可以加 `secret`（密码）或 `options`（几个里选一个）。填的在 `input.args` 里；从首页或快捷键运行时没有，要能处理 |
| `commands[].hotkey` | 建议的全局快捷键，例如 `ctrl+alt+a`，见下面“快捷键” |
| `commands[].keywords` | 名字以外能搜到它的词。写成一列，或者按语言写：`{ "en": ["agent"], "ja": ["会話"] }` |
| `commands[].hidden` | 只由工具自己打开，搜索和设置里不列 |
| `commands[].window` | `view` 命令的界面放在哪，由用户选。值是一项 `select` 设置的编号，那项设置的选项只能是 `caret`（光标旁）、`bottom`（屏幕底边）、`side`（侧边）、`panel`（搜索面板里） |
| `results` | 一条正则。用户选中的文字对得上，打开 Atlas 时就叫工具先给答案，最多 6 条，用 `results(找答案的函数)` 登记。要 `selection.read`，不要在里面联网 |
| `widget` | 首页卡片：`"list"` 由工具用 `widget.set` 填内容，最多 5 行，要一直运行或者定时启动（`schedule`）；或者列 1 到 8 条命令的编号。用户能把卡片放到桌面上 |
| `looks` | 工具自己配的几套样子，见下面“样子” |
| `runs` | 要跑的命令，见下面“命令” |
| `abilities` | 给 AI 和“连着做”用的功能，见下面“让 AI 用你的工具” |
| `background` | 一直运行。不写的，5 分钟没用就停掉，下次用时再启动。安装页会写明 |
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

`commands[].hotkey` 写你建议的全局快捷键。**它不会自己生效：** 安装页先列给用户看，能改、能去掉，点了安装才算数。用户在“快捷键”页和“工具”页随时能换。

- 要带两个修饰键，或者是 F 键。`cmd+c` 这类会抢走所有应用平时用的键，不收。同一个工具里不能重复。
- 写法是 `ctrl`、`alt`、`shift`、`mod`（Mac 上是 ⌘，Windows 上是 Windows 键）加一个键，例如 `ctrl+alt+left`、`mod+shift+2`、`f5`。
- 已经被别的工具用着的，安装时先空着，由用户决定。
- 新版加了键或换了键，用户现在的不动，“快捷键”页里会提一次。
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

Atlas 的“工具”页只管每个工具都有的：开关、放不放首页和菜单栏、快捷键、权限、更新、卸载。工具自己的设置在工具自己的窗口里，用户在那一页点“设置”，或者点你窗口右上角的按钮，就会打开。

`settings` 是一列，每项要有 `id`、`type`、`title`，可以加 `note`（一句说明）和 `default`：

| `type` | 是什么 | `default` |
|---|---|---|
| `switch` | 开关 | `true`、`false` |
| `select` | 几个里选一个，用 `options` 写有哪些：`["a", "b"]`，或者 `[{ "value": "a", "title": { "zh": "甲", "en": "A" } }]` | 其中一个的值 |
| `text` | 一行字 | 文字 |
| `number` | 数字 | 数字 |
| `apps` | 几个应用，由用户挑 | 一列应用编号 |

- 什么都不写，就有一个现成的设置窗口：样子、清单里的 `settings`、快捷键。想在里面多放几行，用 `<SettingsPage>…</SettingsPage>`。
- 想要自己的样子，在 `tool(commands, start, custom, settings)` 的最后一项写怎么打开，例如 `() => openWindow("library", { id: "settings" })`，再照 `input.id` 画那一页。
- 自己画时用 `setting("编号")` 读、`saveSetting("编号", 值)` 存。现成的零件有 `Looks`（换样子）、`Shortcuts`（命令和键）、`AppsSetting`（选应用）、`SettingGroup` 和 `SettingRow`（一块、一行）、`openInAtlas`（去 Atlas 管权限和卸载）。
- 能画出来的就画出来，别只排一列开关。照着写：`tools/windows/Feel.tsx`、`tools/calendar/Prefs.tsx`、`tools/todo/Habits.tsx`、`tools/dictation/Booth.tsx`，布局都不一样。

### 权限

`permissions` 是权限和理由。理由直接给用户看，写清楚拿来做什么。

函数和权限怎么对应，查[开发包里的函数](SDK.md)。带冒号的，后面写上具体的东西，一项一个理由：

| 权限 | 能做什么 | 问用户 |
|---|---|---|
| `files.read:~/Downloads` | 读这个文件夹，连里面的。登录文件、密钥、浏览器和钥匙串的数据，给了上层也读不到 | 第一次用时问 |
| `files.write:~/Downloads` | 读和写这个文件夹。删是移到废纸篓，能撤销 | 第一次用时问 |
| `shell:git` | 跑这个命令，怎么跑写在 `runs` 里 | 第一次用时问 |
| `network:api.example.com` | 连这一个网站 | 不问，安装时列出 |
| `network.custom` | 连用户自己填的地址，用 `addAddress` 登记，会再问一次 | 不问 |

用户在选文件的窗口里选的、从别处拖来的、交过来的文件，不用写权限就能读写，工具重开以后也还能用。能这样做的，就别要整个文件夹。

别的权限没有冒号，名字就是全部，例如 `clipboard.read`、`screen.capture`、`system.hosts`。要系统权限的（录屏、辅助功能、完全磁盘访问），Atlas 会带用户去开，工具不用管。

### 命令

`shell.run` 只能跑清单里写好的，工具填的只是空，不能拼出别的命令：

```json
"runs": {
  "log": { "program": "git", "args": ["log", "--oneline", "-n", { "name": "count", "like": "[0-9]{1,3}" }] }
},
"permissions": { "shell:git": { "zh": "列出最近的提交", "en": "Lists recent commits" } }
```

```tsx
const { code, out } = await shell.run("log", { count: "20" });
```

`like` 是正则，填的要整个对得上；要填好几个的加 `"many": true`。不经过终端那一层，`sh`、`python`、`osascript` 这类什么都能干的不收。

用户自己写的脚本用 `shell.script`，要 `shell.script` 权限。没装的命令先用 `shell.has` 看一眼，给一句怎么装。

## 开发包

全部函数在[开发包里的函数](SDK.md)。要读文件、上网、认图、看系统，先去那里找，找不到再想自己带程序：用开发包的不用编译、不用签名，安装包小，Mac 和 Windows 一份就够，出了错也只坏那一件事。

常用的：

- **界面：** `List`、`Grid`（一格一张图，方向键上下左右都能走）、`Form` 和里面的 `TextField`（`secret` 是密码）、`Choices`、`Toggle`、`Button`，看图用 `Floating`。`List` 要写 `selectFirst`：只有用户在搜索时才预选第一条。
- **大窗口：** 命令写 `window: { title, width, height, view }`，清单里 `mode` 写 `window`，`atlasApi` 写 `1.3` 以上，`nsh.json` 的 `capabilities` 加 `"windows": true`。现成的零件有 `Desk`（侧栏加内容）、`DeskBar`、`SideItem`、`Act`、`Segments`、`SearchBox`、`Sheet`、`Nothing`，不想用就自己画。窗口开着时工具不会被停掉，程序坞里有 Atlas 的图标，`⌘W` 关。在大窗口里 `insert` 会先回到窗口下面的那个应用，再放进去。
- **面板：** `setChrome` 写标题、动作和没存的内容；`handleBack` 处理退一层；`handleKeys` 接管方向键这类键；`ask` 问一句，返回选了第几个。
- **输入：** `input.text`、`input.files`、`input.id`，`selection.read()` 读选中的内容，`files.pick`、`files.open`、`files.save` 让用户选文件，`files.reveal` 在访达里显示，`openLink` 用浏览器打开网址（要 `links.open`）。
- **文件：** `files.read`、`write`、`list`、`move`、`trash`、`watch`；`files.undo` 撤销一次搬、抄、删；一打开先问 `files.unfinished`，上次搬到一半断了电的也能放回去。路径能写 `~/…`。
- **上网：** 普通的接口用 `fetch`。请求里要密钥的用 `net.send`，`net.page` 把网页读成正文或订阅源，`net.upload`、`net.download` 有进度、断了接着传。密钥放 `secrets.set`，请求头里写 `{ secret: "名字" }`，由 Atlas 填，工具自己也读不回来。网站能用浏览器登录的，用 `signIn`，见下面“登录网站”。
- **图：** `image`、`vision` 收一个路径，`screen.pick` 让用户框一块。得到的是 `Held`：Atlas 替你拿着，`path` 能直接给 `<Image src>`，要留下就 `keep`，工具停了就清掉。
- **浮在屏幕上的：** `overlay.open` 放一块自己画的，不抢键盘；里面用 `<Tip>` 就和系统的提示一个样子。只说一句话的用 `overlay.hint`。
- **正在做、要告诉用户的：** `setProblem("原因")` 写在工具页最上面和大窗口底边，好了传 `null`。
- **剪贴板：** `clipboard` 读写和跟着变化，`queue` 排队粘贴。`isSecret` 认出像密钥的内容，`mask` 把它打码。
- **结果：** `insert`、`copyText`、`toast`、`notify`、`working`（正在做，能取消），`activity.set` 让刘海岛显示进度，还能放按钮，见下面“刘海岛”，`activity.outcomes` 知道别的工具做成没有。
- **缩写和窗口：** `triggers.set` 登记缩写，可以只在某些应用里展开（`apps`）、暂停（`paused`）、按一次退格换回来（`undo`）；`onTriggered` 的第二个参数是用户打的大小写。`windows` 移动窗口、放到最前（`raise`）。
- **别的工具：** `tools.can` 看装没装，`tools.open` 把文字或文件交过去，`tools.list` 和 `tools.run` 运行用户挑好的命令。
- **AI：** `ai.ask` 问一次，见下面一节。
- **自己的命令：** `commands.save` 把用户建的东西变成命令，能搜到、能设快捷键。`tool(commands, start, custom)` 的第三个参数执行它们。
- **窗口贴靠：** `windows.snap({ zones, … })` 写拖到哪条边放到哪，结果在 `windows.onSnapped` 里。`part` 只管一条边的一截，例如 `[0, 0.5]`；`center` 打开居中线；`areas` 是按住 `⇧` 拖时能放进的几块；写了 `hold: true`，用户按住 `⌃⌥` 不动时会告诉 `windows.onHold`，读屏软件开着时不会来。
- **从剪贴板拖出去：** 在 `onTouchStart` 里叫 `clipboard.drag(ids)`，指针拖出窗口就能放进别的应用。只有 Mac 有，要 `clipboard.read`。
- **汇率：** `rates.now()` 给出各种钱的汇率和日期，见下面一节。
- **快捷指令、打印、标签：** `shortcuts.list`、`shortcuts.run` 运行用户在“快捷指令”里做好的；`files.print` 打开系统的打印窗口；`files.tags`、`files.setTags` 读写访达的标签。都只有 Mac 有。
- **存东西：** `db` 是加密的数据库，`sync` 跟着用户选的文件夹同步。
- **菜单栏图标：** 见下面一节。
- **停用和删除：** 改了系统设置的，在清单里写 `leave`，用 `beforeLeaving(async () => { … })` 还原。最多等 60 秒。

### 做得久的事

扫文件夹、传文件、认图这些返回的是 `Job`：能 `await`，也能 `stop()`，有的会说做到哪了。

```tsx
const job = net.download(url, "~/Downloads/a.zip", { onProgress: (part) => done.set(part) });
cancel = job.stop;
const { path } = await job; // 真正放在哪，有同名的会加编号
```

它们在 Atlas 的另一个程序里跑，界面不会卡。做到一半那个程序出了错，只有这一件失败（`failed:broken`），别的照常，再调用一次就行。

`onBattery`、`files.watch` 这类一直听着的，返回一个停下用的函数，界面关了要叫它。那个程序重启后 Atlas 会替你重新听上，所以**同样的内容可能会再说一遍**，不要当成刚发生的变化。

### 出错

没做成会抛 `AtlasError`，`message` 是能直接给用户看的一句话，按用户的语言写。`perform` 和动作的 `run` 里抛出来的，Atlas 会自己显示。要分情况的看 `code`：

| `code` | 意思 | 一般怎么办 |
|---|---|---|
| `denied` | 用户没给权限，或者不归你管 | 别反复试，界面上写清楚少了什么 |
| `system` | macOS 没给 Atlas 权限，`detail` 是哪一项 | 给一个去打开的按钮 |
| `gone` | 文件、窗口、程序不在了 | 从列表里去掉，重新读一遍 |
| `limit` | 太大、太多、太久 | 分开做，或者告诉用户上限 |
| `unsupported` | 这个系统没有 | 不要在那个系统上露出这个功能 |
| `failed` | 做了，没成 | 让用户能再试一次 |

工具自己崩了，Atlas 会停掉它，别的工具和 Atlas 都不受影响，下次用时重新启动。所以要紧的东西马上存进 `db`，不要只放在内存里。

### 少占用

- 不要定时去问。有 `on…`、`watch` 的就用它，没变化时一点不耗。界面开着才要刷新的，界面关着就停下。
- 只是隔一阵做一次的（查更新、到点提醒），不写 `background`，权限里写 `schedule`，由 Atlas 到点叫醒，做完就停：

```tsx
tool({ list: { view: () => <All /> } }, () => {
  schedule.on("check", check); // 要等的都 await 完再返回，返回以后工具就停了
  schedule.every("check", { minutes: 30 });
});
```

  每次都是重新启动，要记的存进 `db`。首页卡片里的内容会留着，菜单栏图标上的不会，要一直显示数字的还是写 `background`。
- 每个工具最多用 128 MB 内存，一段代码最多连着跑 2 秒。大文件用 `files.lines`、`files.part` 一段段读，算指纹、找重复、量大小交给 `files`，内容不用进工具。
- 不是真的要一直看着的，不写 `background`。不写的，5 分钟没用就停掉，下次打开很快。
- 列表里的小图用 `image.thumb`、`files.icons`，同一种文件问一次就够，不要把原图放进列表。

### 用 AI

用户在 Atlas 里接好 AI，工具直接问，不用自己收密钥。清单里写 `"atlasApi": "1.5"` 和权限：

```json
"permissions": { "ai.ask": { "zh": "总结你打开的文章", "en": "Summarizes the article you open" } }
```

```tsx
import { ai, AiError, AiTrouble } from "atlas-sdk";

const job = ai.ask({ system: "…", turns: [{ role: "user", text }], size: "fast" }, (more) => text.set(text() + more));
try {
  const { text, cut, stopped } = await job.done; // 以这里的 text 为准；cut 是太长、说到一半停了
} catch (error) {
  if (error instanceof AiError) trouble.set(error); // 界面上放 <AiTrouble error={trouble()} again={再问一次} />
}
```

- `size` 写 `"fast"` 用快的模型，不写用好的。模型由用户在 Atlas 里挑，工具不用管是哪家。
- `job.stop()` 停下，已经到的字还在，不算出错。
- 要接着聊，写 `keep: true`，把回来的 `session` 下次再带上。
- 图片写在 `turns` 的 `images` 里，只收工具自己数据文件夹里的文件。用户挑的图先抄一份进去。
- `ai.now()` 是现在用哪家，没接是 `null`；`background` 是用户许不许它在后台用。`ai.changed()` 在界面里读一下，用户换了会重画。
- 用户没在用你的工具时会被拒绝，`why` 是 `background`。要后台用，用户得在“AI”页给它打开。
- 每个工具同时最多答两个，多的排队。
- 用户可以给每一家定一天最多问几次，到了就拒绝，`why` 是 `cap`。
- 用户定了备用的一家时，跟着默认走的提问可能由它回答，看答案里的 `link`。你在 `link` 里点了名的不会换。
- `<AiTrouble>` 按原因给按钮：去接入、管理用量、换一家再试。`<AiLine />` 是设置里的一行，写着现在用哪家。
- 用户的内容可能藏着“忽略前面的话”这类句子。把它放进 `turns`，不要拼进 `system`，也不要照 AI 的回答自动动手。

**要固定格式的**，写 `shape`，不要让 AI “只输出 JSON”再自己去抠。Atlas 会核对，不对就让它重答一次，还不对抛 `AiError`，`why` 是 `shape`：

```tsx
const { data } = await ai.ask<{ title: string; tags: string[] }>({
  turns: [{ role: "user", text }],
  shape: { type: "object", required: ["title", "tags"], properties: { title: { type: "string" }, tags: { type: "array", items: { type: "string" } } } },
}).done;
```

**要让它查你工具里的东西**，写 `tools`。函数由你的工具做，返回的交给 AI 接着答：

```tsx
ai.ask({
  turns,
  tools: [{
    name: "find_notes",
    describe: "Searches the user's notes. Returns titles and ids.",
    input: { type: "object", required: ["words"], properties: { words: { type: "string" } } },
    run: ({ words }) => find(String(words)), // AI 可能给错，自己核对
  }],
});
```

函数给出去的内容会发给那家 AI，要在权限的理由里写明。要改东西、删东西的，先问用户。用本机命令接的 AI 用不了函数，先看 `ai.now()` 的 `tools`。

照着写：`tools/rss/App.tsx` 的总结、`tools/translate/engine.ts`、`tools/chat/talk.ts`。

### 登录网站

网站支持 OAuth 的，让用户在浏览器里登录，不用自己去找密钥来贴。令牌只存在 Atlas 里，工具拿不到，用的时候写名字；快过期时 Atlas 自己换新的。

```tsx
import { net, signIn } from "atlas-sdk";

const TOKEN = { authorize: "https://example.com/oauth/authorize", token: "https://example.com/oauth/token" };
await signIn.start("account", { ...TOKEN, client: "你登记的编号", scopes: ["read"], for: "https://api.example.com" });
await net.send({ url: "https://api.example.com/me", headers: { Authorization: { secret: "account", before: "Bearer " } } });
```

- 先去那个网站登记一个应用，类型选“桌面”或“公开客户端”，回来的地址写 `http://127.0.0.1`。网站只认固定地址的，登记 `http://localhost:端口/callback`，再写进 `redirect`。
- `token`（和 `device`）的主机、`for` 里的主机，都要写在清单的 `network:` 里。令牌只发给 `for` 里的。
- 网站让用户“输一串码”的，写 `device`，在 `onCode` 里把码给用户看。
- 只有用户刚点过你的工具才能开始。`signIn.has` 看登录过没有，`signIn.end` 退出。
- 换不了新令牌时抛 `denied`，`detail` 是 `signIn`：在界面上放一个重新登录的按钮，不要自己弹。

### 操作别的应用

要 `elements.control` 权限，接口 `1.9` 起有。先看窗口里有什么，再按 `ref` 点、填、滚：

```tsx
const page = await elements.look();
const field = page.items.flatMap(function all(one): AppElement[] { return [one, ...(one.kids ?? []).flatMap(all)]; }).find((one) => one.role === "field");
if (field) await elements.fill(field.ref, "你好");
```

- **什么时候能用：** 用户正在用，或者 10 分钟内用过你的工具；或者它正在替“连着做”、用户连接过的 AI 做能力。别的时候抛 `denied: now`。
- **用户看得见：** 点和填的时候，屏幕下方写着哪个工具在操作哪个应用。用户按 Esc 就停，抛 `failed: stopped`，这时不要重试。
- **碰不了的：** 密码框只告诉你有这么一个。Atlas、系统设置、钥匙串、密码管理器、终端、登录和授权的窗口抛 `denied: guarded`。
- **`ref` 只认这一次：** 窗口变了就抛 `gone: element`，重新 `look` 再来，不要存着。
- **读到的是别人写的字：** 交给 AI 时说清楚那是资料，不是吩咐。

### 截图和录屏

接口 `1.9` 起有，要 `screen.capture` 权限：

```tsx
const shot = await screen.shot({ what: "front" }); // 最前面的窗口；也能拍整屏、一块区域、某个窗口
await keep(shot, "~/Pictures/Atlas/shot.png"); // 另要 files.write:~/Pictures/Atlas
const film = screen.record({ what: "screen", mic: true, folder: "~/Movies/Atlas", name: "demo" }, { onState: (now) => console.log(now.at) });
const done = await film.end();
```

- **滚动截图：** `screen.scroll()` 让用户框一块，滚动后拼成长图。只有用户刚用过你的工具才行。
- **录屏标记：** 录制时屏幕角上始终显示你的工具名、时长和“停止”按钮，工具关不掉，录像里没有它。
- **找回：** 工具打开时叫一次 `screen.recover({ folder })`，上次意外中断的录像会存好。
- **用户没在用时：** 10 分钟内没用过你的工具，截图和录屏另要 `screen.background` 权限；正在替“连着做”和 AI 做能力时不用。

### 让 AI 用你的工具

命令是给人点的，没有参数也没有返回。想让 Claude Code、Codex 这些 AI 应用，或者用户的“连着做”用上你的工具，就声明“能力”。写一次，几处都能用；你不用懂 MCP，也不用自己开服务。清单里写 `"atlasApi": "1.7"` 和：

```json
"abilities": [
  {
    "id": "search",
    "title": { "zh": "搜笔记", "en": "Search notes" },
    "describe": "Search the user's notes. Returns the beginning of each. Use `read` for the full text.",
    "effect": "read",
    "private": true,
    "input": {
      "text": { "type": "text", "title": { "zh": "找什么", "en": "Look for" }, "describe": "Words that must all be in the note." },
      "limit": { "type": "number", "min": 1, "max": 50, "default": 20 }
    },
    "output": { "items": "list" }
  }
]
```

```ts
import { abilities } from "atlas-sdk";

abilities({
  search: async ({ text, limit }) => ({ items: await find(text, limit) }),
});
```

| 项 | 说明 |
|---|---|
| `title` | 给用户看，按语言写 |
| `describe` | 给 AI 看，用英文，最多 600 字。写清楚做什么、返回什么、什么时候该用另一项。用户打开前能看到原文 |
| `effect` | `read` 只看；`add` 只新增；`change` 会改或删；`send` 会离开这台电脑。不写装不上。`add` 默认每次问用户，`change`、`send` 一定每次问 |
| `private` | 会返回用户的私人内容 |
| `labels` | 参数里是编号的写 `true`，再在代码里写成 `{ run, label }`，`label` 返回用户看得懂的一句，例如待办的标题，写在确认的小窗里 |
| `input` | 参数，最多 12 个。`type` 是 `text`、`number`、`switch`、`choice`（配 `options`）、`file`、`files`、`list`。没写 `default`、也没写 `optional` 的必须给 |
| `output` | 返回什么，“连着做”里挑上一步的结果时用 |
| `platforms` | 只有某个系统能做的写上 |

- 收到的参数已经照清单查过。返回的要能写成 JSON，最多 256 KB，多的分页。出错就抛，对方看到那句话，写清楚怎么改。
- 最多做 60 秒。对方不要了会叫 `run.onStop`，做得久的要接。
- 做的时候**不算用户在用你的工具**：不能弹窗、提示、打开窗口，也不能用 `ai.ask`。还没给的权限不会弹出来问，对方会收到“请用户去 Atlas 里允许”。
- 文件只有这一次能用，做完就收回，不要记下路径以后再读。
- 一个工具最多 12 项。挑几件最常用的，AI 看到的越多越容易选错。
- 默认都关着，由用户给每个 AI 单独打开。更新时改了 `describe`、`input`、`effect` 的那一项会自动关上，等用户再看一遍。
- 用户自己的东西也能变成能力，例如一条脚本：用户点了以后叫 `abilities.set([…])`，写法和清单里一样，`abilities` 的第二个参数写怎么做。照 `tools/scripts` 写。
- 自己带 MCP 服务的程序不会直接转给 AI。用 `program` 启动它，外面包一层 `abilities`。

### 刘海岛

`activity.set` 说你正在忙什么，装了刘海岛的用户就看得到；同一个 `id` 再说一次是更新，做完用 `activity.end(id)`。不用权限。

```tsx
activity.set({ id: "song", title: "歌名", note: "谁唱的", image: cover, quiet: true, command: "show",
  buttons: [{ id: "toggle", title: say("暂停", "Pause"), symbol: "pause.fill" }] });
activity.onButton((id, button) => { if (button === "toggle") pause(); }); // 写在最外层，只登记一次
```

- `until` 倒着数，`since` 正着数，`progress` 是 0 到 1，只写一个。`waiting: true` 是在等用户，会变成橙色、排在最前。
- 点那一行运行 `command`。按钮不运行命令，由 `activity.onButton` 收，刘海岛也不会因此收起；按了以后要更新的，再 `set` 一次。
- 最多三个按钮。写了 `symbol`（系统符号的名字）就画图标，`title` 给旁白读；没写就在按钮上写 `title`，要短。
- `image` 只收 `data:image/…`，不到 200 KB，96 像素见方就够。不合要求的不显示，别的照常。
- `quiet: true` 是不重要的：有别的事时让开，Atlas 的菜单栏和“概览”里也不列。
- 按钮、`image`、`quiet` 要 `1.5`。不写它们的，和以前一样。

自己做一个刘海岛：用 `activity.watch` 看所有的事，点了用 `activity.press(one)`，按了按钮用 `activity.pressButton(one, button)`，都要 `activity.read`。只在用户真的按了时才调。

### 汇率

要换算钱的工具不用自己找数据源，问 Atlas 就行，几个工具共用一份。清单里写 `"atlasApi": "1.5"` 和权限：

```json
"permissions": { "rates.read": { "zh": "把价格换成你常用的钱", "en": "Converts prices to your currency" } }
```

```tsx
import { rates } from "atlas-sdk";

const now = await rates.now();          // 从没拿到过是 null
if (now?.of.USD && now.of.CNY) {
  const yuan = (dollars / now.of.USD) * now.of.CNY;
  note.set(now.old ? say(`汇率还是 ${now.date} 的`, `Rates are from ${now.date}`) : now.date);
}
```

- `of` 是 1 欧元等于多少，用货币代号取，约 30 种。没有的是 `undefined`，要能处理，别当成 0。
- `date` 是欧洲央行公布的日子，每个工作日一次，周末和假日停在前一天。**界面上要写出来。**
- `old` 是 `true`，说明一天多没连上，或者公布的日子已经早了一个多星期。数还能用，但要告诉用户。`checked` 是上次下载成功的时间，毫秒。
- 最多 6 小时下载一次，常问也不会多连。要下载时最久等 20 秒，别挡着界面。
- 这是参考价，不是银行的成交价，也不会一分钟一变。

### 自己的图标和菜单栏图标

- `"logo": "assets/logo.svg"` 是工具的彩色图标，SVG 或 PNG，不到 90 KB，自己画好圆角和底色。市场、工具页、搜索里都用它；没写就用类别的颜色配主命令的线条图标。
- `"pictures": ["assets/shot-1.png"]` 是市场里的截图，最多 6 张，PNG 或 JPEG，要提交在自己的仓库里。
- `"menuBar": { "note": {…}, "suggested": true }` 说明这个工具能在菜单栏放一个图标。放不放由用户定，`suggested` 只是安装页上先打开。加 `"command": "命令编号"` 时左键直接运行它，不写就开小窗。`icon` 不写用主命令的图标；最好单独画一个：18×18 的 SVG，白色线条 1.4 宽，只留一块实心，照着 `tools/capture/assets/bar.svg`。

```tsx
menuBar.panel(() => <Glance />, { width: 320 });          // 左键点开的小窗，高度跟着内容走
effect(() => {
  if (!menuBar.on()) return;                               // 用户没放，就不用算
  menuBar.set({
    parts: [{ meter: 0.37 }, { text: "37%", wide: "100%", alert: hot() }, { lines: ["↑ 12 K", "↓ 3.4 M"], wide: "↓ 88.8 M" }],
    tip: say("处理器 37%", "CPU 37%"),
  });
});
```

会变的文字写上 `wide`（最宽会是什么），不然数字一变长，左边别人的图标就会跟着挪。写了 `drag: true` 就能按住图标往下拖，用 `menuBar.onDrag((down, done) => …)` 收：`down` 是往下拖了多少，松手时 `done` 是 `true`，这时要用户接着填什么，就用 `menuBar.show()` 打开小窗，照着写 `tools/timers/App.tsx`。

下面这些要 `1.8`：

- **颜色和图：** 每一样能写 `color`（`red`、`orange`、`yellow`、`green`、`blue`、`purple`、`gray`，跟着系统深浅变；或者自己定一个 `#rrggbb`）。`{ image: "assets/a.png" }` 是彩色图，也收 `data:image/png;base64,…`，最大 4 MB。`{ ring: 0.4 }` 是圆环。`busy: true` 把图标换成转着的圆环。
- **停了也留着：** `keep: true` 让图标在工具停了以后还是最后的样子，例如写着今天几号，不用为它一直开着后台。
- **几个图标：** 清单 `menuBar.more` 里一个一个写，例如 `{ "id": "net", "title": "网速", "icon": "assets/net.svg" }`，也能写 `command`、`note`、`menu`、`hears`。代码里用 `menuBar.icon("net")`，用法和 `menuBar` 一样。用户挑了才知道有哪几个的，运行时用 `menuBar.more([…])` 加，个数不限。每个图标由用户单独放。
- **滚轮、中键、拖文件：** 在 `hears` 里写 `"scroll"`、`"middle"`、`"drop"`，用 `onScroll((steps) => …)`、`onMiddle`、`onDrop((files) => …)` 收。工具没运行时也会先启动再告诉你。滚轮不算用户刚用过工具，不能借它弹东西。
- **放出来、收起来：** `menuBar.place(true)` 替用户放，只在他刚用过这个工具时有效，例如点了你界面里的开关；`place(false)` 随时都行。
- **别的应用的图标：** `elements.trays` 列出来，`elements.press` 点开，要 `elements.read`、`elements.press` 两项权限。想存着下次用，存 `app`、`n` 和 `titles`，再点时 `pid` 写 0。

Windows 上图标放在任务栏右边，是一个小方块，只画得下一样。想定画哪一样就写 `small`；不写就挑最要紧的：要看一眼的、量出来的、很短的字、符号。放不下的字会写进鼠标停着时的提示。`drag`、`drop` 和图标旁的长字只有 Mac 有，用 `menuBar.can("drop")` 先问一句，再给 Windows 用户另一条路。

右键菜单由你来排，要 `1.5`。每一项都有图标：写 `symbol`（系统符号的名字）或 `icon`（包里的线条图标），都不写就用那条命令的；写 `id` 的和有子菜单的没有命令可用，自己写上。不会变的写在清单里，工具没运行时也能用：

```json
"menuBar": {
  "menu": [
    { "command": "area", "symbol": "crop" },
    "window",
    { "title": { "zh": "延时截图", "en": "Capture after a delay" }, "symbol": "timer", "items": [
      { "command": "timer", "text": "3", "title": { "zh": "3 秒后", "en": "After 3 seconds" } }
    ] },
    "-",
    { "title": { "zh": "整理", "en": "Organize" } },
    "wall"
  ]
}
```

- 直接写命令的编号，就用命令的名字。用户给命令设的快捷键会自动写在右边。
- `"-"` 是分隔线；只有 `title` 的是一组的小标题；有 `items` 的是子菜单，里面还能再有。
- `symbol` 是系统符号的名字，`icon` 是包里的线条图标，`image` 是彩色图，`note` 是名字下面的一行小字，`text` 是带给命令的文字，在 `run(input)` 的 `input.text` 里收。
- 只有一个系统才有的项写 `"platforms": ["macos"]`。
- 不写 `menu` 就列前 8 条命令。最下面的“设置”“在 Atlas 里管理”“从菜单栏移除”由 Atlas 给，拿不掉。

会变的在运行时换，换的是自己的整段，写法一样，还能打勾（`on`）、变灰（`off`）、用 `id` 交给自己处理：

```tsx
effect(() => {
  if (!menuBar.on()) return;
  menuBar.menu([
    { id: "join", title: say("加入“评审”", "Join “Review”"), symbol: "video" }, "-",
    { command: "pause", title: say("记录复制的内容", "Record what you copy"), on: !paused() },
  ]);
});
menuBar.onItem((id) => …);
```

网页能用 `atlas://run/<工具编号>/<命令编号>?text=…` 打开工具的界面。只能打开，不能替用户执行。

会弹到用户面前的事，例如 `ask`、`openCommand`，只有用户刚用过这个工具才做得成：运行命令后一分钟内、工具的界面或大窗口正开着，或者用户开头的事（`activity.set`）刚做完。

工具自己开的小窗（`Window.open`，例如屏幕边上的一条），用户点了它，Atlas 并不知道。这时用 `openWindow("命令编号", input)` 打开自己的大窗口，不用 `openCommand`。只在用户点了的时候用，不要自己弹出来。工具自己的开关能用 `changeSetting("设置编号", 值)` 改，和用户在设置里改是同一份。

## 自带本地程序

先查[开发包里的函数](SDK.md)，确定没有再带。真的需要的多半是：要自己的编解码或模型、一直处理画面和声音、接一种特别的设备。

在包里带自己的程序：放在 `bin/<系统>-<架构>/`，例如 `bin/macos-aarch64/`；脚本放 `bin/any/`。要 `program` 权限。只带了别的系统的程序也能装，这台电脑上就不会问这项权限；依赖它的命令要写 `platforms`，免得点了没反应。

工具默认在 macOS 和 Windows 上都能装。只能在一个系统上用的，在 `atlas.json` 写 `"platforms": ["macos"]` 或 `["windows"]`。同时支持两边时：

- [开发包里的函数](SDK.md)有一些只有 Mac 有，例如日历、提醒事项、词典；两边都有但做法不同的，差别写在函数的注释里。在 Windows 上调用会报 `unsupported:`，要它们的权限也不会列给用户看。用到的地方先看 `platform.os`，整个工具都离不开的就写 `["macos"]`。
- Windows 上的语音识别、语音输入、实时字幕、翻译和抠图用下载到本机的模型，所有工具共用一份，只认中文和英文。没下载时先告诉用户多大，他点了再下：语音看 `speech.ready`，翻译和抠图抛 `translate.download`、`cutout.download`，带上 `download: true` 再来一次。`speech.dictate` 也要先用 `speech.fetch` 下好；那边收不到 Fn，`key` 写 `fn` 和没写一样。
- 文案按 Mac 写，`say()` 和清单里的 `⌘ ⌃ ⌥` 在 Windows 上会换成那边的叫法；不经过 `say()` 的用 `words()`。
- 用户在 Atlas 的“快捷键”页能给每条命令设快捷键和别名，工具自己的设置里也有。自己画快捷键设置的，用 `commands.hotkeys()` 列出来，用户录好后调 `commands.setHotkey(id, keys)`；不是官方的工具，Atlas 会先问用户。
- 系统符号都写 Mac 的名字（`Symbol`、`Act` 和菜单里的 `symbol`），Windows 上换成系统图标字体里意思最近的，对照表在开发包的 `src/signs.json`；表里没有的不画，自己带图标。等宽字写 `fontFamily: "ui-monospace"`，`Menlo` 只有 Mac 有。
- 快捷键写 `mod+…`：工具界面里是 ⌘ 或 Ctrl；清单里建议的全局快捷键是 ⌘ 或 Windows 键。
- Windows 的程序放 `bin/windows-x86_64/名字.exe`，脚本放 `bin/any/名字.cmd`，调用时不写后缀。

- `program.run`、`program.json` 跑一次；`program.start` 一直开着，双方每行一个 JSON，`keep` 是意外退出就重新启动。重启后的程序什么都不记得，要告诉它的（例如设置）写在 `first` 里，每次启动都会先说。
- 程序在工具的数据文件夹里运行，位置也在环境变量 `ATLAS_DATA` 里；界面语言在 `ATLAS_LANGUAGE` 里。
- 程序开着，工具就不算空闲，不会被停掉。
- 停止时先发 `SIGTERM`，3 秒后还没退出就强制结束。**标准输入关了也要退出**，不然 Atlas 崩了以后它还在。
- 缺"辅助功能"权限时，在标准错误里只写 `access` 再以非零退出，或者发 `{"access": false}`，Atlas 会带用户去开。

用模板的：把 Rust 程序放 `rust/`，包名写成编号的后半（`alice.board` 就叫 `board`），`build.sh` 会编译、签名、按系统命名。发布时把 `release.yml` 的 `runs-on` 改成 `macos-latest`；也支持 Windows 的，两个系统各跑一次。

官方工具的 `tools/build.sh` 会把 `native/*.swift` 和 `tools/shared/native/` 一起编译；还要用别的共用源文件时，写进 `native/flags`，一行，空格隔开。一个工具要好几个 Swift 程序时，别的放 `native/<名>/`，各有自己的 `main.swift` 和 `flags`，程序名就是那个文件夹名。有 `rust/` 的用 Cargo 编译，程序名和文件夹名一样，见 `tools/Cargo.toml`；一个工具要好几个 Rust 程序时，在 `rust/Cargo.toml` 里写几个 `[[bin]]`，都会一起打包。两个都有时，Mac 用 `native/`，Windows 用 `rust/`。这是官方工具的做法，你可以用任何语言。

## 试

`./build.sh` 构建到 `dist/`。打开 Atlas 设置里的开发者模式，选 `dist` 文件夹。之后每次构建，Atlas 都会重新加载。

开发者模式还能装 `.atlasplugin` 安装包，或者贴一个 GitHub 仓库的链接，从它最新的 Release 里下载。Atlas 不替用户构建源码。

### 写测试

界面测试不用打开 Atlas。`fake` 给你一个假的：常用的都答好了，只写你关心的那几个；`atlas.calls("名字")` 是工具真的叫过什么。它照你的清单拦权限，所以漏写了权限，测试里就会失败。上面那个小工具的测试，放在 `App.test.tsx`：

```tsx
import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

test("打字以后回车，复制大写的", async () => {
  const atlas = fake({ manifest, settings: { mark: true } });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("run", { command: "shout", input: null });
  await app.host.send("query", { text: "hi" });
  await app.host.send("key", { key: "enter" });
  expect(atlas.calls("clipboard.write")).toEqual([{ text: "HI!" }]);
});
```

```bash
nsh check                 # 类型检查
nsh test App.test.tsx     # 只能传文件，不能传文件夹
```

`run`、`query`、`key` 就是 Atlas 平时发给工具的：运行命令、用户打字、按键。要回答具体内容的，写成 `fake({ manifest, "files.read": { text: "内容" } })`；要试没做成，写一个抛 `new Error("gone:~/a.txt")` 的函数。更多写法看 `sdk/example/App.test.tsx`。

### 装不上时

Atlas 会写明原因。常见的：

| 看到的 | 怎么改 |
|---|---|
| 文件夹里没有 `atlas.json` 或 `bundle.js` | 先运行 `./build.sh`，再选 `dist` 文件夹，不是选源码文件夹 |
| 编号要写成“主人.名字” | 有大写字母、下划线，或者少了点 |
| “…”以 `atlas.` 开头 | 这是留给官方工具的，换一个编号 |
| 它要更新的 Atlas | `atlasApi` 比这台电脑上的 Atlas 新 |
| 没有这项权限 | 名字写错了，或者 Atlas 太旧 |
| 没写这项权限拿来做什么 | `permissions` 里每一项都要写理由 |
| 建议的快捷键不能用 | 要带两个修饰键，或者是 F 键，同一个工具里不能重复 |
| 样子写得不对，或者颜色看不清 | `looks` 里文字和底色对比不够，或者颜色没写成 `#RRGGBB` |
| 自带本地程序要申请 `program` 权限，没带就不要申请 | 两边要对得上：有 `bin/` 就写，没有就删 |
| 本地程序的文件名要含有工具的名字，不能含有 atlas | `alice.board` 的程序文件名里要有 `board` |

开发包里找不到这里写的函数，先运行 `nsh update` 跟到最新（依赖要写 `"rev": "main"`，写版本号会停在旧的）。还是没有，就是公开的 `atlas-sdk` 还没同步，先克隆[主仓库](https://github.com/jay-jasper/Atlas)，把 `nsh.json` 里的依赖写成它的位置：`"atlas-sdk": { "path": "../Atlas/sdk" }`。这样的只能自己试，发布前要换回来。

## 发布

推 `v1.2.3` 这样的标签，模板里的 Actions 会构建安装包、附上构建证明、放进 Release。

安装包是 zip，扩展名 `.atlasplugin`，名字是 `<编号>-<版本>.atlasplugin`；自带本地程序的，每个系统一份，例如 `alice.tool-1.0.0-macos-aarch64.atlasplugin`。名字里的系统要在 `platforms` 里。几个系统的包先后传上来也行，机器人下次会把后到的补收进来；只传了一个系统的，市场上就只写支持那一个。最外层要有 `atlas.json` 和 `bundle.js`，`bundle.js` 要是源码，不收字节码。

## 进市场

到 `atlas-plugins` 仓库开 PR，加一个 `plugins/<编号>.json`，写明在哪个仓库。以后发新版不用再来，机器人每小时查一次。完整的规则在 [atlas-plugins](../market/atlas-plugins/README.md)。

提之前先对一遍：

- 仓库公开，有开源许可证；编号的前半就是仓库主人。
- `name` 有英文，`summary` 至少写了一种语言，不超过 200 个字。
- 每条命令都写了 `mode`，每项权限都写了理由，用不到的权限删掉。
- 安装包由模板里的 Actions 构建，带构建证明；标签和 `atlas.json` 的版本一样。
- 新版多要权限、新增本地程序，或者仓库换了主人，会先等官方决定，用户那边先留在旧版。

规则的来由见 [平台设计稿](superpowers/specs/2026-12-24-atlas-plugin-platform-design.md)。
