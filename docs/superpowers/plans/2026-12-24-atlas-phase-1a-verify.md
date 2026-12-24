# Atlas 第 1 阶段 A：先验证 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用一次性代码弄清三个官方工具依赖的五件系统层面的事，以及主面板依赖的三件 NSH 的事，成立才开始写产品代码。

**Architecture:** 一个 Objective-C 写的小应用 `Probe.app` 做五项系统验证，每项一个按钮，结果逐行写进日志。另一个很小的 NSH 应用验证主面板。结论写回设计稿，代码用完删掉。

**Tech Stack:** clang、Objective-C、codesign；NSH 0.11.0（TSX）。

**Spec:** `docs/superpowers/specs/2026-12-24-atlas-first-three-tools-design.md` 第 10 节的表；`docs/superpowers/specs/2026-12-24-atlas-main-ui-design.md` 第 4.1、4.4、9.2、18 节

## 第 1 阶段怎么拆

每份计划做完都有能用的东西。后一份等前一份做完再写，因为要用到它的结果。

| 计划 | 做完后有什么 | 依赖 |
|---|---|---|
| **A 先验证**（本计划） | 知道哪些做法可行 | 无 |
| B 主面板 | 旧代码打标签后移除；NSH 应用能打开面板、搜应用和文件、计算、设快捷键、换主题 | A 的任务 7 |
| C 工具运行器 | 清单、独立引擎、权限、安装页、小地图、工具卡、开发者模式选文件夹、开发包的列表 | B |
| D 窗口管理 ① | 授权引导，窗口能放到位 | C，A 的任务 2 |
| E 剪贴板历史 ① | 加密数据库，历史能用 | C，A 的任务 3、4 |
| F 文字片段 ① | 缩写能展开。**从这里起用户每天用** | E，A 的任务 5 |
| G 窗口管理 ② | 甩窗口、圆环、网格、贴边收起等 | D |
| H 剪贴板历史 ② | 粘贴队列、图片搜字、转换、按应用规则 | E，A 的任务 6 |
| I 文字片段 ② 和同步 | 填表、富文本、其余导入、文件夹同步 | F、H |
| J 收尾 | 首次启动、旁白、全部主题对比度、新账号走通、三份设计稿的验收项 | 全部 |

A 需要用户在场操作。等用户的时候可以先写 B，因为 B 只依赖任务 7。

**执行方式：** 用户 2026-12-24 同意由主会话直接做，并且一份接一份，做到第 1 阶段全部功能完成。

## Global Constraints

- 不写产品代码。实验文件只放 `/private/tmp/claude-502/s/869254435710/scratchpad/phase1a/`，下文写作 `$P`。给新系统账号用的成品放 `/Users/Shared/atlas-phase1a/`，下文写作 `$S`，做完删掉。
- 仓库里只改设计稿和本计划。不提交、不推送，要提交先问用户。
- 应用标识固定为 `dev.atlas.phase1a.probe` 和 `dev.atlas.phase1a.panel`。
- 日志只记测试用的固定文字、长度、类型和时间，**不记用户真实的剪贴板内容和按键**。实验五只在 Probe 指定的测试文字里比较。
- 所有监听只在按下"开始"之后运行，10 分钟自动停。
- 要用户点什么、会弹什么，先说清楚再开始。
- 不关用户正在运行的应用，包括 Raycast。只停自己启动的程序。
- NSH 用 0.11.0。开始时再查一次最新正式版，有更新就用新的并记下。

## Review Focus

1. 用户在"控制其他应用"里只允许了部分应用。预期：能分辨"全部允许""部分允许""没允许"，不把部分当成全部。（任务 2，步骤 5）
2. Raycast 这类剪贴板软件同时在运行，它会先读走我们放上去的内容，让"目标应用已取走"的判断提前成立。预期：还原仍然正确。（任务 4，步骤 4）
3. 用户打拼音打到一半，用鼠标点到别处或切换应用。预期：不展开，也不删字。（任务 5，步骤 5）
4. 电脑很忙时，系统会停掉反应慢的按键监听。预期：能发现并重新打开，不会从此失灵。（任务 6，步骤 4）
5. 密码框或密码管理器占用"安全输入"。预期：能说出是哪个应用，不误以为自己坏了。（任务 5，步骤 6）

---

### Task 1: 测试应用和固定签名

**Files:**
- Create: `$P/probe/main.m`、`$P/probe/Info.plist`、`$P/build.sh`

**Interfaces:**
- Produces: `Probe.app`，一个窗口，五个区，每区"开始""停止"。用 `open` 启动，直接运行会把权限算到终端名下。
- Produces: `void logline(NSString *test, NSDictionary *fields)`，往 `$S/log-<用户名>.jsonl` 追加一行，带毫秒时间。
- Produces: `./build.sh`，编译、签名、复制到 `$S`；签名身份叫 `Atlas Local Dev`。

- [ ] **Step 1: 建一个本机自签的代码签名证书**

放进单独的钥匙串 `$P/dev.keychain-db`，不动用户的登录钥匙串。做完删掉这个钥匙串。
用处：重新编译后系统仍认作同一个应用，授权不用重来。
Run: `security find-identity -p codesigning $P/dev.keychain-db`
Expected: 有一条 `Atlas Local Dev`。系统可能标成不受信任，能签名就行。

- [ ] **Step 2: 写空的 `Probe.app` 和 `build.sh`，编译两次，中间改一个字**

Run: 两次 `codesign -d -r- $S/Probe.app`
Expected: 两次输出的 designated requirement 相同，并且不含 `cdhash`。不同就说明固定签名没成功，先解决再往下。

### Task 2: "控制其他应用"的授权

**Files:** Modify: `$P/probe/main.m`

**Interfaces:**
- Produces: `AXState ax_state(void)`，返回 `None`、`Some`、`All`。`All` 用 `AXIsProcessTrustedWithOptions` 加 `kAXTrustedCheckOptionTargetBundleIdentifier: kAXTrustedCheckTargetAllApplications` 判断；`Some` 是 `AXIsProcessTrusted()` 为真但不是 `All`。
- Produces: `AXError move_front_window(NSString *bundleID, CGRect target, CGRect *actual)`，设大小、位置、再设大小，然后读回。

- [ ] **Step 1: 找出能直达设置页的链接**

逐个 `open`，记下哪一条真的停在"系统与 App 保护覆盖"：
- `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility`
- `x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility`
- 在"隐私与安全性"设置扩展的程序文件里用 `strings` 找出的其他 `Privacy_` 名字

- [ ] **Step 2: 请用户授权一次，记下每一步**

窗口里放一个能拖的 Atlas 图标，拖出的是 `Probe.app` 的文件地址。先试拖进列表；不行再用加号。
记录：拖拽行不行；共点了几下；每一步系统写的原文。

- [ ] **Step 3: 授权后不重启，看状态是否变化**

每秒调一次 `ax_state()`。
Expected: 用户点完后 2 秒内从 `None` 变成 `All`。要重启应用才变，也算成立，但要写进界面稿。

- [ ] **Step 4: 真的移动窗口**

打开文本编辑，`move_front_window` 到两块屏幕各自的左半屏。坐标按主屏高度换算。
Expected: 两次 `actual` 和 `target` 每边相差不超过 1 点。

- [ ] **Step 5: 改成只允许部分应用，再测**

请用户只勾选文本编辑。
Expected: `ax_state()` 返回 `Some`；移动文本编辑成功；移动访达返回 `kAXErrorAPIDisabled`。同时记下按键监听还能不能收到事件，以及 `CGPreflightListenEventAccess()` 的结果，从而知道文字片段是否另外需要"输入监控"。

- [ ] **Step 6: 在新系统账号里重做步骤 1 到 4**

请用户新建一个名叫 `atlas-test` 的普通账号并登录，打开 `$S/Probe.app`。
Expected: 和本账号一致。不一致的以新账号为准。

**判断：** 步骤 4 和 6 都成功才算成立。不成立就停下整个计划，和用户重新商量。

### Task 3: 后台读剪贴板会不会弹窗

**Files:** Modify: `$P/probe/main.m`

**Interfaces:**
- Produces: `void clip_watch(NSTimeInterval interval)`，按间隔看 `changeCount`，变了就读全部格式，只记类型和字节数。

- [ ] **Step 1: 开始前记下 `NSPasteboard.generalPasteboard.accessBehavior`**

- [ ] **Step 2: Probe 在后台，请用户在别的应用里复制 10 次，含文字、图片、文件**

Expected: 没有弹窗，10 条都有记录。弹了就截下原文，记下 `accessBehavior` 变成什么。

- [ ] **Step 3: 只有弹过窗才做：选"允许"，再复制 10 次；然后到系统设置改成"始终允许"，再复制 10 次**

Expected: 改成"始终允许"后不再弹。

- [ ] **Step 4: 查多久看一次才不漏**

用脚本在 1 秒内往剪贴板写 5 条不同的测试文字，间隔 500、250、100 毫秒各试 20 轮，记下漏掉几条，以及 Probe 占用的处理器。
Expected: 找到一个 20 轮一条不漏的间隔，并且处理器占用不超过 1%。

- [ ] **Step 5: 在新系统账号里重做步骤 1 到 3**

**判断：** 两个账号都不弹，或允许一次后不再弹，算成立。否则停下整个计划，和用户重新商量。

### Task 4: 取走内容后再还原剪贴板

**Files:** Modify: `$P/probe/main.m`

**Interfaces:**
- Consumes: 任务 2 的授权
- Produces: `NSArray *pb_backup(void)`、`void pb_restore(NSArray *items)`，按条目和格式完整保存、还原
- Produces: `void paste_text(NSString *text, BOOL lazy)`。`lazy` 为真时用 `NSPasteboardItemDataProvider` 放内容，等 `pasteboard:item:provideDataForType:` 被调用后再还原；为假时等固定时间。两种都带 `org.nspasteboard.TransientType` 标记，都发送 `⌘V`

- [ ] **Step 1: 单独测保存和还原**

剪贴板里依次放：一张图片、一段富文本、三个文件。每次 `pb_backup`，写入别的文字，`pb_restore`。
Expected: 三次还原后，每种格式的字节都和原来相同。

- [ ] **Step 2: `lazy` 方式，剪贴板里先放图片，往每个应用各粘贴 50 次**

文字是 `atlas-0001` 到 `atlas-0050`，每次一行。应用：备忘录、Safari 的输入框、Chrome 的输入框、VS Code、终端。终端先运行 `cat > $S/term.txt`。
Expected: 每个应用里 50 行齐全、顺序对、没有混进旧内容；每次还原后图片字节都相同。

- [ ] **Step 3: 有应用不通过时，对它改用固定等待，从 200 毫秒起加倍，直到 50 次全对**

记下每个应用需要的时间。

- [ ] **Step 4: 确认测的时候 Raycast 在运行，记下取内容的回调来了几次**

回调多于一次，说明别的软件也在读。这时规则改成"第一次回调后再等 150 毫秒"，重做步骤 2。
Expected: 仍然全对。另外请用户看一眼 Raycast 的剪贴板历史，里面不应出现 `atlas-` 开头的内容。

**判断：** 用任一方式，五个应用各 50 次全对，算成立。

### Task 5: 知道别的应用正在拼写

**Files:** Modify: `$P/probe/main.m`；Create: `$P/ime-score.py`

**Interfaces:**
- Consumes: 任务 2 的授权
- Produces: 每次按键一行日志，字段是下面四种信号
- Produces: `BOOL should_expand(Signals now, NSString *trigger)`，最终规则
- Produces: `ime-score.py <日志>`，按"输入法 × 应用"列出误触发次数和漏展开次数

四种可用的信号：

| 信号 | 怎么取 |
|---|---|
| 当前输入法 | `TISCopyCurrentKeyboardInputSource` |
| 光标前的文字 | 焦点元素的 `AXSelectedTextRange` 加 `AXStringForRange`，只取登记过的最长缩写那么长 |
| 正在拼写的范围 | 列出焦点元素的全部属性，找名字里带 `Marked` 的。公开头文件里没有，Safari 和 Chrome 可能有 |
| 候选框在不在 | `CGWindowListCopyWindowInfo` 里有没有属于输入法的窗口，只看所属程序，不看内容 |

- [ ] **Step 1: 试能不能自动打拼音**

用 `CGEventPost` 往备忘录发 `n i h a o 空格`。
Expected: 出现"你好"。能，就用脚本打后面的测试；不能，就请用户照着单子打。

- [ ] **Step 2: 先只记信号，不展开**

系统拼音，五个应用（同任务 4），每个应用打这 8 组：

| 打什么 | 应该 |
|---|---|
| 英文状态 `;dz` | 展开 |
| 中文状态 `；dz` 后按回车 | 上屏后展开 |
| 中文状态 `；dz` 后按 `Esc` | 不展开 |
| 中文状态 `；dizhi` 选"地址"，缩写是 `;地址` | 上屏后展开 |
| 先打"请寄到"，再打 `；dz` 按回车 | 展开 |
| 拼 `dz` 时停 3 秒再选"电子" | 不展开 |
| 英文状态 `json`，缩写是 `js` | 不展开 |
| 英文状态 `;dx` 退格改成 `;dz` | 展开 |

- [ ] **Step 3: 从日志定出 `should_expand`**

优先用能直接说明"正在拼写"的信号；拿不到的应用，要求光标前的文字正好等于缩写，并且候选框不在。都拿不到就返回 `NO`。

- [ ] **Step 4: 按规则真的展开，每组重复 10 次，用 `ime-score.py` 计分**

展开成固定文字 `【ATLAS】`。
Expected: 备忘录、Safari、Chrome 误触发 0 次、漏展开 0 次。另两个应用误触发 0 次，漏展开照实记。

- [ ] **Step 5: 打断测试，每个应用各 5 次**

拼到一半用鼠标点到别处；拼到一半切到别的应用再回来。
Expected: 不展开，一个字都不少。

- [ ] **Step 6: 安全输入**

在 Safari 里点进一个密码框，不用打真密码。
Expected: `IsSecureEventInputEnabled()` 为真，并且能查出占用它的应用名字。查不出名字就只写"有应用占用"。

其他输入法不测 **[用户]**，写"没测"。

**判断：** 系统拼音在备忘录、Safari、Chrome 里全部达标，算成立。否则停下来告诉用户差在哪。

### Task 6: 只在排队时接管 `⌘V`

**Files:** Modify: `$P/probe/main.m`

**Interfaces:**
- Consumes: 任务 4 的 `pb_backup`、`pb_restore`
- Produces: `void queue_start(NSArray<NSString *> *items)`、`void queue_stop(void)`

做法：开始时建一个能修改事件的按键监听。收到 `⌘V` 按下，先把下一条放上剪贴板，**再把这次按键原样放行**，不自己伪造按键。停止时移除监听并还原剪贴板。

- [ ] **Step 1: 排 5 条，在备忘录、VS Code、Chrome、终端里各按 5 次 `⌘V`**

Expected: 五条按顺序出现，一条不重复、不遗漏。

- [ ] **Step 2: 连续快按，每次间隔约 100 毫秒，各应用 5 轮**

Expected: 顺序仍然对。不对就记下最短的可用间隔。

- [ ] **Step 3: 停止后按 `⌘V`**

Expected: 粘出来的是排队之前剪贴板里的内容；监听已经移除。

- [ ] **Step 4: 让监听故意慢 2 秒，逼系统停掉它**

Expected: 收到 `kCGEventTapDisabledByTimeout`，重新打开后继续正常。

**判断：** 步骤 1 和 3 都对，算成立。不成立就改用单独的快捷键"粘贴下一条"，不停工。

### Task 7: 主面板在 NSH 上行不行

**Files:** Create: `$P/panel/`（`nsh` 的最小应用，`App.tsx` 一个文件）

- [ ] **Step 1: 做一个 `kind="popup"` 的窗口，宽 800**

一个输入框，一个按输入内容变长的列表，一个全局快捷键 `⌃⌥⌘ 空格`，免得和 Raycast 冲突。`closeOnBlur={false}`，自己监听失焦后隐藏。

- [ ] **Step 2: 唤出时原来的应用不能失去激活状态**

在备忘录打字，唤出，打字，`Esc`，继续打字。
Expected: 面板能打字；关掉后不用点鼠标，文字接着进备忘录；`NSWorkspace` 的最前应用一直是备忘录。

- [ ] **Step 3: 中文拼写**

系统拼音打 `zbp`，不选字，记下 `onChange` 和 `onCompositionChange` 给的内容。
Expected: 每打一个字母都有回调。记下字母之间有没有空格或撇号，B 计划据此去掉。再按回车，确认字母留在输入框，列表没有执行。

- [ ] **Step 4: 高度变化**

两种做法各做一次：`sizeToContent`，和透明大窗口加 `pointerEvents: "box-none"`。结果从 1 条变 8 条再变回来，录屏逐帧看。
Expected: 至少一种做法上边缘不动、不闪。选它。

- [ ] **Step 5: 唤出耗时，连续 100 次**

从快捷键回调到第一帧画出。
Expected: 95% 不超过 100 毫秒。

**判断：** 步骤 2 不成立就停下来告诉用户，因为"唤出时不抢应用"是启动器的根本。其余几项不成立，把实际情况写进界面稿并换做法。

### Task 8: 写回结论，清理

- [ ] **Step 1: 把结论写进设计稿**

三个工具稿第 10 节的表加一列"结果"；界面稿 9.2 写上真实的步骤、能用的链接、能不能拖；4.4 写拼写的真实情况；18 节写选了哪种窗口做法。每条标 **[实测]**，没测的写"没测"。

- [ ] **Step 2: 本计划末尾加"结果"一节**

- [ ] **Step 3: 清理**

停掉 Probe；`tccutil reset All dev.atlas.phase1a.probe`；从钥匙串搜索列表移除并删除 `$P/dev.keychain-db`；删 `$S`。保留 `should_expand` 和 `paste_text` 两小段源码到 `$P/keep/`，E、F 两份计划要用。
Run: `ls /Users/Shared/atlas-phase1a; security list-keychains | grep -c dev.keychain-db`
Expected: 目录不存在；计数为 0。`atlas-test` 账号由用户决定删不删，J 计划还会用到。

- [ ] **Step 4: 告诉用户每项成立还是不成立，差别在哪，下一步写哪份计划**

## 执行结果（2026-12-24）

用户要求停止单独测试，直接开发。**没做完的不再单独测，等对应功能写好，在真的 Atlas 里验证。**

| 任务 | 结果 |
|---|---|
| 1 固定签名 | 成立，重新编译后授权还在 |
| 2 授权 | 成立。**没做：** 新账号 |
| 3 后台读剪贴板 | 成立。**没做：** 新账号 |
| 4 还原剪贴板 | 成立，至少等 400 毫秒 |
| 5 正在拼写 | 两种搭配成立。**没做：** 备忘录、另外两种搭配、打断测试、密码框（归 F 计划） |
| 6 接管 `⌘V` | 成立。终端开着安全键盘输入时不行，改用单独快捷键 |
| 7 主面板 | 唤出时原应用不失去激活，成立（一次）。**没做：** 拼写时回车、100 次耗时（归 B 计划） |
| 8 写回和清理 | 结论已写回两份设计稿；测试程序已停，它的系统权限已撤销 |
