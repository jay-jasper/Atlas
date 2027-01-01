# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 这是什么

Atlas 是一个 Mac 工具箱：主程序只有类似 Raycast 的核心（搜索、快捷键、首页、权限、设置），具体功能都是单独安装的**工具**。官方工具和第三方工具走同一套规则。框架是 [NSH](https://nsh.dev) 0.12（TSX + Rust）。

旧的 SwiftUI 应用已从 `main` 删除，最后一版是提交 `d0e67ae`。旧版没有用户，不写兼容代码。

## 目录

| 位置 | 内容 |
|---|---|
| `app/` | 主程序。`App.tsx` 是入口，`src/` 是界面，`locales/app.yml` 是中英文案 |
| `app/ext/atlas-native/` | 主程序的 Rust：剪贴板、窗口、输入文字、同步、加密存储、运行工具 |
| `app/ext/atlas-native/src/win/` | 同一套功能的 Windows 实现，和 Mac 的文件一一对应，用 `cfg_attr(windows, path = …)` 选。没在真机上跑过 |
| `app/ai/` | 问 AI 的小程序 `atlas-ai`：各家的接口、登录、本机命令。由 `ext/atlas-native/src/ai.rs` 启动，空闲就退出 |
| `app/mcp/` | 传话程序 `atlas-mcp`：外面的 AI 应用启动它，它把 MCP 转给开着的 Atlas。不存东西、不做判断；准不准在 `tools/door.rs` |
| `app/work/`、`app/senses/` | 两个能力程序：替工具干重活的 `atlas-work`（Rust），和靠苹果自带能力的 `atlas-senses`（Swift）。有活才由 `helper.rs` 启动，5 分钟没活就退；哪个函数归谁写在 `works.rs` |
| `app/work/src/win/` | `atlas-work` 在 Windows 上的实现，连 Mac 上归 `atlas-senses` 的也在这里。纯计算放 `*_rules.rs`，Mac 上也跑测试。AI 会话的钩子是 `hook_main.rs`，和 `agents.rs` 里 Mac 的脚本一样，改一边要改另一边。没在真机上跑过 |
| `sdk/` | 工具用的开发包 `atlas-sdk`。`example/` 给作者照着写；`escape/` 检查工具能不能越权，里面的 `allowed/` 检查答应了的真做得成 |
| `tools/` | 官方工具，一个文件夹一个；`clipboard`、`snippets`、`windows` 随应用自带，`shared/` 是公用代码 |
| `market/` | 市场的清单机器人、工具模板、同步到四个公开仓库的 `publish.sh` |
| `docs/` | `USER_GUIDE.md` 给用户看，`PLUGIN_DEVELOPMENT.md` 给第三方作者看，功能变了要一起改；`TOOLS.md`、`SDK.md` 是生成的 |
| `docs/superpowers/specs/` | 设计稿。`2026-12-24-*` 是现行的，更早的只作历史 |

## 命令

```bash
cd app
nsh run .                                   # 开发时运行；要用 AI 先 (cd ai && cargo build)
nsh check                                   # 类型检查；tools/*、sdk/example 里也一样
nsh test src/ui/Panel.test.tsx              # 界面测试，只能传文件，不能传文件夹
./package.sh                                # 打包到 app/.nsh/out/Atlas.app
./package.sh --all                          # 同上，把全部官方工具也带上，自己试用
(cd ext/atlas-native && cargo test --lib)   # Rust 测试
(cd ai && cargo test)                       # 问 AI 的小程序
(cd mcp && cargo test) # 传话程序 atlas-mcp
(cd work && cargo test)                     # 能力程序 atlas-work
../sdk/escape/run.sh # 真引擎里的检查：越权的做不成，答应了的做得成
senses/check.sh                             # 能力程序 atlas-senses 的自检，不碰真的应用、键盘和麦克风
(cd ../tools && cargo test)                 # 工具自带的 Rust 程序
../tools/build.sh                           # 构建官方工具到各自的 dist/
../tools/list.py                            # 加了、删了、改名了工具以后，重新生成 docs/TOOLS.md
```

改了 `sdk/` 或 `tools/` 以后要重跑 `tools/build.sh`，Atlas 装的是 `dist/`。

## 约定

- 主程序是手和眼，工具是脑子：要系统权限的事在 `atlas-native` 里做，怎么用由工具决定。
- 每个工具在自己的引擎里运行，只能通过 `atlas-sdk` 调用 Atlas。新的调用要写进 `app/ext/atlas-native/src/tools/permissions.rs` 的 `CALLS`，并写明需要哪项权限；动路径的还要写进 `works.rs` 的 `TOUCHES`；再加进 `sdk/src/`，写上注释。能清的缓存只在 `caches.rs` 里加。
- 官方工具先用开发包，不带本地程序；开发包缺的，先想能不能加进 `app/work` 或 `app/senses` 给大家用。只有自带编解码、一直处理画面声音这类才带。
- 工具自带的本地程序默认用 Rust，放 `tools/<名>/rust/`，公用的在 `tools/shared/rust/`，两边共用。只有靠苹果自带能力的（录屏、认字、日历、朗读等）才用 Swift，放 `native/`；一个工具要好几个 Swift 程序，别的放 `native/<名>/`。
- 一直开着的本地程序会意外重启，重启后什么都不记得：设置写在 `program.start` 的 `first` 里，不要只在启动后发一次。
- 加新工具以前，先看能不能放进现有的。合并要让只用其中一样的人不多给权限、不多跑后台、不丢掉另一个系统，见 `docs/superpowers/specs/2026-12-29-atlas-core-tools-design.md` 第 7.1 节。
- AI 只在主程序的“AI”页接，工具用 `atlas-sdk` 的 `ai.ask`，不要自己收密钥。密钥、令牌不能进工具、备份、同步、日志和报错。本机命令要真的试过拦得住动手，才加进 `app/src/ai.ts` 的 `CHECKED`；不借用别家命令存下的登录，不做 Claude 订阅的登录。默认的用不了时换一家，只在用户自己定了备用的才换。
- 工具要的权限写在自己的 `atlas.json` 里。`atlas.` 开头的编号只给官方工具。
- 主程序的偏好都在 `app/src/prefs.ts`，一项一行；能搜到的设置登记在 `app/src/find.ts`，对应的 `Line` 写上 `find`。设置行用 `ui/Pref.tsx` 的零件，不常改的放 `More`。新的偏好要不要进备份，看 `backup.ts` 的 `KEYS`。
- Mac 的文件名不分大小写，加文件前先 `ls` 看有没有只差大小写的。
- 会弹到用户面前的事，只有用户刚用过那个工具才做。只有一个例外：用户连接过的 AI 要做他打开过、但要确认的能力，由 Atlas 自己弹（`ui/DoorAsk.tsx`），工具不能借机弹；AI 用过也不算用户刚用过。
- 给 AI 和“连着做”用的功能写成能力：清单 `abilities` 加工具里的 `abilities.ts`。`effect` 照实写，会给出私人内容的写 `private`，`describe` 用英文。外面的 AI、“连着做”、“AI 对话”都走 `tools/doing.rs`，准不准只在 `abilities.rs` 的 `verdict` 和 `door.rs` 里判断。
- `with_store` 里面不能再碰会用到工具库的东西（例如开能力的数据库），会锁死；先读好再进去，见 `door.rs` 的 `load_more`。
- 弹出面板不能有默认焦点环，也不能有像预选中的外观。
- 要用户拿主意的小窗（授权、提问、安装）没有系统标题栏，零件在 `app/src/ui/Dialog.tsx`；高度跟着内容走（`sizeToContent`），位置用 `place.ts` 的 `opensAt`，不用 NSH 的 `"center"`：它照藏着的搜索面板在哪块屏算，会跑到副屏。
- 工具尽量独立，Atlas 只管安装、权限和运行。用得多的工具在清单 `looks` 里带自己配的几套样子，第一套是默认的，用户在工具自己的窗口里换（`Tune`），设置也在那里：`tool(…)` 最后一项写怎么打开自己的设置页，没写的用现成的 `SettingsPage`（`sdk/src/Settings.tsx`）。Atlas 的“工具”页只放每个工具都有的（开关、放在哪、快捷键、权限、更新、卸载），分栏在 `ToolCard.tsx` 的 `SECTIONS`、能露面的地方在 `PLACES`，多一样加一项；不要再往里加某个工具的设置；不要让用户在 Atlas 里给工具挑 Atlas 的主题。没带 `looks` 的才跟 Atlas 一样，见 `state.ts` 的 `skinOf`。
- 工具支持哪几种语言，看清单 `name` 里写了哪几种；挑哪种只在 `manifest.rs` 的 `closest` 里决定。官方工具只做中英文，用 `say`；三种以上用 `locales/` 加 `atlas-sdk` 的 `t`。Atlas 自己只有中英文。
- 支持哪几个系统只看清单的 `platforms`，安装包名字里没有系统不等于哪都能装，见 `market.rs` 的 `systems`、`lacks`。推荐、分类、计数用 `market.ts` 的 `offers`（这台能装的），搜索和详情用 `everyOffer`，装不了的写原因 `whyNot`。只有 Mac 有的函数和权限由 `works.rs` 的 `only_mac` 算，不用另记。自带程序的 Windows 包用 `tools/pack.ps1` 打。
- Windows 上做得到的函数：实现登记进 `app/work/src/win/` 里各文件的 `JOBS` 和 `win/mod.rs` 的 `ALL`，名字写进 `works.rs` 的 `ON_WINDOWS`，权限和“只有 Mac 有”会自动跟着变。两边不同的命令和设置，在清单的 `commands[].platforms`、`settings[].platforms` 里分开写。`MF` 开头的系统函数不要直接调用，没装媒体功能包的 Windows 会打不开整个程序，见 `win/film.rs` 和 `tools/shared/capture_win/src/win/late.rs`。
- 清单里的 `hotkey` 只是建议，用户在安装页看过才生效，见 `store.rs` 的 `suggestion`。
- 快捷键在主界面的“快捷键”页集中管，“工具”页的“快捷键”一栏和工具自己的设置里也能设，都是同一份；“概览”不放快捷键。搜索面板打开时默认只有搜索框，见 `app/src/launcher.ts`。
- 主程序自己的界面跟用户选的主题。主界面和普通窗口用 `pageColors`（不透明），面板用 `colors`，两处都用的零件从 `Look()` 拿颜色。
- 系统符号都写 Mac 的名字，Windows 上照 `sdk/src/signs.json` 换成系统图标字体里的，`Symbol`、`Act` 和菜单共用一份；用了新的符号要加进去，`bar_rules.rs` 的测试会查。
- 工具有自己的彩色图标（清单 `logo`，SVG 自带圆角和底色），市场、工具页、搜索都用它；没写就用类别颜色配线条图标，见 `icons.ts` 和 `tools.ts` 的 `iconOf`。
- 菜单栏图标由工具在清单 `menuBar` 里声明，放不放由用户定，默认不放；内容用 `sdk/src/menuBar.tsx` 的 `menuBar` 写，两边共用的在 `bar.rs`，画在 `bar_mac.rs` 和 `win/bar.rs`（一个小方块，画哪一样由 `square` 挑，用到的系统符号要在 `sdk/src/signs.json` 里）；一个工具能放几个，主图标以外的写在 `menuBar.more` 或运行时加，每个单独放；右键菜单也由工具排（清单 `menuBar.menu` 或运行时 `menuBar.menu(…)`），没排的列前 8 条命令。菜单栏图标单独画成 `assets/bar.svg`（18×18，线宽 1.4，只有一块实心），菜单里每一项都要有图标。全部图标在主界面的“菜单栏图标”页（`ui/Bars.tsx`）管，别的应用的图标用 `src/trays.ts` 读和点，不做藏起来。NSH 的 `Tray` 只有一个，留给 Atlas；工具不要自己用 Swift 另画一个。
- 市场首页推荐哪几组看清单仓库的 `picks.json`，空着用 `app/src/picks.ts` 自带的。
- 用得多的工具有自己的大窗口：清单里命令写 `"mode": "window"`，零件在 `sdk/src/Desk.tsx`，照 `tools/clipboard/Library.tsx` 写。每个窗口的布局由内容决定，不要都长一样。
- 界面文字放 `locales/app.yml`，中英文都要有。按 Mac 写，Windows 的叫法由 `sdk/src/words.ts` 换；主程序从 `src/text.ts` 引 `t`，不要直接用 `nsh/i18n` 的。
- 数据库密钥：开发版和只做本机签名的试用包放文件，有正式签名的放钥匙串，见 `secrets.rs`。
- 打包时 NSH 会丢掉主程序自己没用到的部分，工具要用的写在 `app/nsh.json` 的 `features`（例如 `websocket`），`package.sh` 会查。升 NSH 时 `ext/atlas-native/Cargo.toml` 里的版本要一起改，不然开发时找不到能力程序。
- `resource` 只写一个函数的，只读一次：里面用到的信号变了不会重读。要跟着变就写成两段，`resource(() => ({ n: round(), word: searchText() }), (now) => …)`；第一段是空的、`false` 时不读。
