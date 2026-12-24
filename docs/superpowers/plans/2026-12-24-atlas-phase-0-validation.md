# Atlas 第 0 阶段验证 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用一次性代码回答设计稿第 17 节第 0 阶段剩下的两个问题：插件自带的本地程序能不能启动、授权弹窗写谁的名字；插件界面打开要多久。

**Architecture:** 两个互不依赖的实验。实验一是一个很小的假 Atlas（Objective-C 写的 `.app`），它下载并启动一个假的本地程序。实验二沿用之前的 NSH 隔离实验，只加计时。结果写回设计稿，代码用完删掉。

**Tech Stack:** clang、Objective-C、codesign；NSH 0.11.0（TSX + Rust）。

**Spec:** `docs/superpowers/specs/2026-12-24-atlas-plugin-platform-design.md`，第 8、10、11、17 节

## Global Constraints

- 不写产品代码。实验文件只放 `/private/tmp/claude-502/s/869254435710/scratchpad/phase0/`，下文写作 `$P`。仓库里只改设计稿和本计划。
- NSH 用最新正式版，现在是 0.11.0。开始时再查一次 `gh api repos/longbridge/nsh/releases/latest`，有更新就用新的并记下版本。
- 不提交、不推送。要提交先问用户。
- 编译 NSH 放后台跑。只停自己启动的程序。
- 假程序不读取、不保存屏幕内容和声音，只打印授权状态。
- 假程序的标识固定为 `dev.atlas.phase0.host` 和 `dev.atlas.phase0.helper`，方便事后清掉授权记录。
- 弹窗前先告诉用户会弹什么，一律请用户点"不允许"。
- 这台 Mac 是 M3 Pro，没有任何开发者证书（`security find-identity` 为 0 个）。所以正式证书签名和公证本阶段测不了，照实写"没测"。

## Review Focus

1. 用户用浏览器下载 `.atlasplugin`，再从本地选它安装：带着系统的隔离标记。预期：要么能启动，要么给出说得清的错误，不能没反应。（任务 1，情况 C、D）
2. 本地程序申请麦克风，但没写用途说明：macOS 可能直接杀掉它。预期：知道会不会被杀，插件包要不要强制写说明。（任务 2，步骤 4）
3. 系统里找不到 `responsibility_spawnattrs_setdisclaim`。预期：第三方程序不启动，不能悄悄继承 Atlas 的权限。（任务 1，步骤 3）
4. 插件脚本很大。只收源码，每次启动都要重新解析。预期：约 500 KB 的脚本也在 150 毫秒内。（任务 3，"大插件"）
5. 插件闲置 5 分钟被停掉后再打开。预期：和第一次打开一样在 150 毫秒内。（任务 3，"停掉后再开"）

---

### Task 1: 下载来的本地程序能否启动

**Files:**
- Create: `$P/helper/helper.m`、`$P/helper/Info.plist`
- Create: `$P/host/host.m`、`$P/host/Info.plist`
- Create: `$P/build.sh`、`$P/launch.sh`

**Interfaces:**
- Produces: `Phase0Host.app`，用 `open -n -W Phase0Host.app --args <log> <动作> …` 启动。必须用 `open`，直接运行会把权限算到终端名下。动作有两个：
  - `fetch <url> <保存路径>`：用 `NSURLSession` 下载
  - `run <程序路径> <inherit|disclaim> <helper 参数>`：启动并等待结束
- Produces: `helper <hello|ax|screen|mic|mic-status>`，打印一行 `<参数> <结果>`
- Produces: `int spawn_helper(const char *path, const char *arg, bool disclaim, int out_fd)`，返回 `waitpid` 的状态；要求 disclaim 而函数找不到时返回 `-2`，不启动任何东西

- [x] **Step 1: 写 `helper.m` 和 `host.m`**

helper 各参数做的事：`hello` 打印 `ok`；`ax` 调 `AXIsProcessTrustedWithOptions`，带弹窗选项；`screen` 调 `CGRequestScreenCaptureAccess`；`mic` 调 `AVCaptureDevice requestAccessForMediaType:`，等回调后打印；`mic-status` 只查状态，不弹窗。host 把每个动作的结果追加到 `<log>`：`fetch` 记下文件有没有 `com.apple.quarantine`，`run` 记下退出码或信号。

- [x] **Step 2: 写 `build.sh`，做出四个成品，全部临时签名**

| 成品 | 说明 |
|---|---|
| `Phase0Host.app` | 显示名"假 Atlas"，带 `NSMicrophoneUsageDescription` |
| `helper-bare` | 单个可执行文件，没有 `Info.plist`，用 `codesign -i dev.atlas.phase0.helper` |
| `Helper.app` | 同一程序，显示名"假插件程序"，带 `NSMicrophoneUsageDescription` |
| `helper-unsigned` | 用 `codesign --remove-signature` 去掉签名 |

Run: `$P/build.sh && codesign -dv $P/out/Phase0Host.app`
Expected: 四个成品都在 `$P/out/`，签名显示 `adhoc`

- [x] **Step 3: 确认找不到 disclaim 时拒绝启动**

host 加一个隐藏参数 `--no-disclaim-symbol`，让查找函数的结果当作空。
Run: `open -n -W … --args $P/a.log run $P/out/helper-bare disclaim hello --no-disclaim-symbol`
Expected: 日志有 `refused`，没有 `hello ok`

- [x] **Step 4: 跑 `launch.sh`，每种情况都用 `inherit` 和 `disclaim` 各启动一次 `hello`**

| 情况 | 怎么准备 |
|---|---|
| A 普通安装 | `python3 -m http.server --bind 127.0.0.1` 提供 zip，host 自己下载，用 `ditto -x -k` 解压 |
| B 没签名 | `helper-unsigned`，同 A |
| C 浏览器下载，由 Atlas 解压 | zip 上写隔离标记，再由 host 解压 |
| D 隔离标记落在程序上 | 直接给 `helper-bare` 和 `Helper.app` 写隔离标记 |

隔离标记：`xattr -w com.apple.quarantine "0083;$(printf %x $(date +%s));Safari;" <文件>`

D 可能弹出系统的"无法打开"窗口，跑之前先告诉用户，点"完成"即可。

Expected: A 打印 `hello ok`，且下载的文件没有隔离标记。B、C、D 只记录实际结果：能启动、被杀（哪个信号）、还是弹窗。

- [x] **Step 5: 判断**

- A 成立：第 8 节的做法可行。
- A 不成立：停下，回设计稿改第 8 节。
- B 被杀：插件规则加一条"本地程序至少要临时签名"，机器人检查。
- C 解压后程序仍带标记，且 D 启动不了：设计稿要写明本地选包安装时怎么处理。**不要默认由 Atlas 去掉标记**，那等于替用户绕过系统检查，要用户定。

### Task 2: 授权弹窗写谁的名字

**Files:**
- Create: `$P/prompt.sh`

**Interfaces:**
- Consumes: 任务 1 的 `Phase0Host.app`、`helper-bare`、`Helper.app`

需要用户在电脑前，全程点"不允许"。

- [x] **Step 1: 告诉用户接下来最多有 8 个弹窗、都点"不允许"，等用户说可以**

- [x] **Step 2: 写 `prompt.sh <程序> <inherit|disclaim> <ax|screen|mic>`**

启动 host，然后只截取系统弹窗那一个窗口：用 `CGWindowListCopyWindowInfo` 对比启动前后，找出新出现的、属于系统授权进程的窗口，再 `screencapture -l <窗口号>`。不截整个屏幕。截不到就请用户念出弹窗上的名字。

- [x] **Step 3: 逐个跑，一次一个弹窗**

| 程序 | 方式 | 权限 | 预期写的名字 |
|---|---|---|---|
| `helper-bare` | inherit（官方） | ax、screen、mic | 假 Atlas |
| `Helper.app` 里的程序 | disclaim（第三方） | ax、screen、mic | 假插件程序 |
| `helper-bare` | disclaim（第三方） | ax | 文件名，或别的，照实记 |

- [x] **Step 4: `helper-bare` 用 disclaim 申请 `mic`**

它没有用途说明。Expected: 被系统杀掉，或直接被拒；记下信号和 `mic-status`。

- [x] **Step 5: 判断**

- 第三方弹窗写的是"假 Atlas"：不成立，用户会以为在给 Atlas 授权。停下改设计。
- 只有 `.app` 形式能显示正常名字，或只有它能申请麦克风：插件规则改为"需要系统权限的本地程序必须做成 `.app`"，写进第 6.1 和第 8 节。
- 官方程序的麦克风弹窗用的是假 Atlas 的用途说明：第 8 节写明主程序要预先带上这些说明。

- [x] **Step 6: 清掉授权记录**

Run: `tccutil reset All dev.atlas.phase0.host; tccutil reset All dev.atlas.phase0.helper`
`helper-bare` 的条目可能清不掉。请用户到"系统设置 › 隐私与安全性 › 辅助功能"看一眼，有就用减号删除。

### Task 3: 从按回车到插件界面出现

**Files:**
- Create: `$P/latency/`，从 `scratchpad/isolation-spike/` 复制 `host/`、`plugin/`，删掉用不到的模式
- Modify: `$P/latency/host/src/main.rs`、`$P/latency/plugin/App.tsx`

**Interfaces:**
- Produces: `latency <small|large> <first|reopen|warm> <次数>`，每次一行毫秒数，最后一行 `p50 <n> p95 <n> max <n>`

- [x] **Step 1: 写两个插件**

- 小插件：一个输入框加 500 行列表，像剪贴板历史。底部有一块 20×20 的纯色 `#FF00FF`，和列表同一次画出来。
- 大插件：同一份代码，加上生成的约 500 KB 互不相同的函数，并真的调用其中一个，防止被打包工具删掉。

输入框不能自动获得焦点。

- [x] **Step 2: 写计时**

- 起点：往应用的事件队列放一个回车键 `NSEvent`，主窗口收到它的那一刻开始计时。随后新建 `AppView`、读脚本文件、加载、放进窗口。
- 终点：每 5 毫秒用 `cacheDisplayInRect:toBitmapImageRep:` 画出插件视图，在那块位置读到 `#FF00FF` 时停止。
- 误差：最多 5 毫秒，另加屏幕刷新一次，60 Hz 下约 17 毫秒。报结果时统一加 17 毫秒。

三种情形：`first` 是进程刚启动后第一次打开，每次重开进程；`reopen` 是停掉 `AppView` 再重新打开；`warm` 是引擎还在，只把视图放回窗口。

- [x] **Step 3: 先证明计时可信**

插件加载前同步空转 200 毫秒，再测一次 `reopen`。
Expected: 结果比不加时多 200 毫秒左右（190 到 230）。对不上就先修计时，不往下走。

- [x] **Step 4: 后台编译 release，然后每种组合测 30 次**

Run: `cargo build --release`，再依次跑 6 种组合
Expected: 窗口真实可见，有完整的 6 行 p50、p95、max。不要和编译或别的重活同时跑。

- [x] **Step 5: 判断，看 p95**

- 小插件的 `first` 和 `reopen` 不超过 150 毫秒：成立。
- 只有大插件超：成立，同时给机器人加一条脚本大小提醒，阈值按实测定。
- 小插件也超：停下改设计。备选是提前备好一个空引擎，或先用清单里的名字和图标画出外框、再填内容。
- 这台是 M3 Pro，较慢的 Mac 会更久，写进结果。

### Task 4: 写回结果并清理

**Files:**
- Modify: `docs/superpowers/specs/2026-12-24-atlas-plugin-platform-design.md` 第 6.1、8、11、17 节
- Modify: 本计划，末尾加"结果"

- [x] **Step 1: 把结果写进设计稿，标 [实测]；没测的照实写没测**

第 17 节第 0 阶段两项改为结论。按各任务"判断"里的规则改正文。需要用户定的，列出来问，不自己定。

- [x] **Step 2: 清理**

删除 `$P`。先看再删自己产生的 `~/Library/Caches`、`~/Library/HTTPStorages`、`~/Library/Application Support` 下带 `phase0` 和 `isolation-spike` 的目录，以及上次打包实验留下的 `~/Library/Application Support/com.example.atlas`（里面有别的东西就先问）。

Run: `pgrep -fl "Phase0Host|latency"; git status --short`
Expected: 没有残留进程；仓库里没有实验文件

- [x] **Step 3: 告诉用户结论**

两项都成立：下一步写第 1 阶段要用的界面稿和三个官方插件稿（设计稿第 20 节）。有一项不成立：先谈怎么改设计。

## 本阶段不验证

正式证书签名和公证、Windows、较慢的 Mac、NSH 本身崩溃。

## 结果（2026-12-24，macOS 27.3，M3 Pro，NSH 0.11.0）

**任务 1**

| 情况 | 结果 |
|---|---|
| A Atlas 下载并解压 | 能启动，文件没有隔离标记 |
| B 没签名 | 被杀，信号 9 |
| C 浏览器下载的 zip，由假 Atlas 用 `ditto` 解压 | 隔离标记带到了解压出的文件上。没再启动，结果看 D |
| D 程序带隔离标记 | 四次都被杀，信号 9，系统弹窗 |
| 找不到 disclaim 函数 | 拒绝启动 |

**任务 2**

| 程序 | 录屏 | 麦克风 | 控制其他应用 |
|---|---|---|---|
| 官方方式启动 | 弹窗写假 Atlas | 弹窗写假 Atlas，用它的说明 | 不弹窗，系统日志里算在假 Atlas 名下 |
| 第三方 `.app` | 弹窗写它自己 | 弹窗写它自己，用它的说明 | 不弹窗，日志里算在它自己名下 |
| 第三方单个文件 | 没测 | 弹窗写文件名，没有说明，不会被杀 | 不弹窗，日志里算在它自己名下 |

弹窗里用的是应用的文件名，不是显示名。假 Atlas 自己申请"控制其他应用"也不弹窗。

**任务 3**，毫秒，各 30 次，已加 17 毫秒屏幕刷新：

| | p50 | p95 | 最长 |
|---|---|---|---|
| 小插件，首次 | 58 | 64 | 72 |
| 小插件，停掉后再开 | 32 | 38 | 50 |
| 小插件，引擎还在 | 22 | 24 | 52 |
| 大插件（520 KB），首次 | 84 | 95 | 182 |
| 大插件，停掉后再开 | 62 | 71 | 83 |
| 大插件，引擎还在 | 22 | 24 | 24 |

故意加 200 毫秒，中位数多了 214 毫秒，计时可信。测的时候电脑负载 24 到 33，数字偏大。

"停掉后再开"那几组只隔 0.4 秒。真闲置 5 分钟后再开各测一次：小插件 57，大插件 89（两个窗口叠在一起，其中一个被挡住）。计时从应用收到按键算起，不含 Atlas 搜索命令的时间。

**没测：** 真的用浏览器下载（隔离标记是手工加的）、有开发者证书的程序带隔离标记、手动加上"控制其他应用"授权之后的情况、正式证书签名和公证、Windows、较慢的 Mac。
