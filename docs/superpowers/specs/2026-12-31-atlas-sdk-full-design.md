# Atlas SDK 扩展：设计稿

2026-12-31。状态：**用户同意了，用做法乙。2026-12-31 工具都搬完了，等真机试。** 函数、参数和权限以生成的 [SDK.md](../../SDK.md) 为准，第 4 到 8 节是动手前的设计，和做出来不一样的列在第 16 节。

标记：**[用户]** 用户说的；**[提议]** 我的建议；**[实测]** 在这台电脑上试过；**[查过]** 读过代码或官方原文；**[没核实]** 动手前要先试。

## 1. 要做成什么样

- **[用户]** 把 SDK 的能力全部扩展，尽可能都弄进来，让插件尽量只用 SDK。
- **[用户]** 插件仍然可以自带程序。
- **[用户]** 先不让安全问题挡路，有问题的点列出来（第 12 节）。

现在 79 个官方工具自带 Swift 或 Rust 程序。目标是 71 个去掉，8 个留着：录屏、截图各留一块，显示器、桌面切换、按键音、抓包、大表格、局域网传文件整个留 **[查过]**。

做完以后，写工具的人多数时候只写一个 `App.tsx`，不用会 Swift、Rust，也不用管签名和两个系统的编译。

## 2. 几种做法

| | 做法 | 好处 | 坏处 |
|---|---|---|---|
| 甲 | 能力全写进主程序 `atlas-native` | 最简单，没有来回传话 | 一处崩溃，整个 Atlas 退出；主程序越来越大；苹果有些新接口只给 Swift 用（听写、翻译），主程序是 Rust，还得另接 |
| **乙** | **主程序只留轻的和要当场判断的，重活放进两个 Atlas 自带的能力程序** | 崩了只重启那一个；现有的 Swift 公用代码能直接搬过来；不用时不占内存 | 多一层传话，多两个程序要打包签名 |
| 丙 | 工具照旧带程序，但程序由官方做成公用零件包，按需下载 | 主程序最小 | 每个工具还是要懂程序怎么用；权限管不住；等于没有 SDK |
| 丁 | 给一座万能桥，让脚本直接调系统的任何接口 | 一次就“什么都能做” | 写错一个参数整个引擎就崩；没法按能力授权；两个系统各写一遍，跨平台没了 |

**[提议] 用乙。** 从丙借一点：体积大的零件（例如以后要 FFmpeg、离线语音模型）第一次用时才下载。丁不做。

WASM 留到以后：现在的工具引擎里没有 `WebAssembly`，也没有后台线程 **[实测]**，要用得在 Atlas 里另接一个解释器。官方工具用不到，等有第三方作者需要再做。

## 3. 怎么搭

```
工具的 App.tsx
   │  atlas-sdk（带类型的函数、现成组件）
   ├─────────────► NSH 引擎：画界面、窗口、放声音、联网
   │  host.call
   ▼
主程序 atlas-native：查权限 → 分派
   ├─ 自己做：应用、窗口、悬浮窗位置、剪贴板、按键规则、权限
   ├─► atlas-work  （Rust，两个系统同一份）：文件、扫描、哈希、压缩、上传下载、图片、表格数据
   └─► atlas-senses（Mac 用 Swift，Windows 用 Rust）：屏幕、声音、摄像头、识别、听写、翻译、PDF、转码、日历
```

### 3.1 哪些走 NSH，哪些走 Atlas

NSH 的授权要重新加载引擎才生效 **[查过]**，走 `host.call` 的每次都现查。所以：

| 走 NSH | 走 Atlas |
|---|---|
| 悬浮窗（界面要由工具画）、网页视图、视频、放声音、连网站 | 其余全部，包括文件和运行命令 |

文件不直接开 NSH 的 `fs`，理由有三个：

- 用户选一个文件夹后要马上能用，不能重启工具。
- 脚本遍历 2 万个文件要 2.1 秒，Rust 约 0.06 秒 **[实测]**，本来就要另写。
- 引擎不认 GBK 和日文编码 **[实测]**，得由 Atlas 转好。

唯一例外是图片：给引擎开它自己 `held/` 文件夹的只读，`Image` 才能直接显示大图 **[没核实]**。

### 3.2 两个能力程序

- 照 `atlas-ai` 的做法：有人用才启动，5 分钟没人用就退出；标准输入输出一行一个 JSON。
- 所有工具共用一份。每条消息带工具编号，Atlas 停掉工具时，它的活也一起停。
- 崩了自动重启。没做完的一次性活报 `failed:restarted`；一直在听的（监视文件、音量）由 Atlas 重新登记，工具不用管。
- 用 Atlas 的名义要系统权限，用户只允许一次。每个工具仍要单独得到用户同意。
- `atlas-senses` 直接搬 `tools/shared/` 里现有的 Swift（约 5000 行），不重写。

### 3.3 出错、占用、手感：每一批都要过

**[用户]** 工具崩溃和主程序怎么处理、性能和占用、接近原生的体验，这三样每批都要顾到。没发布过，不写迁移代码。

**谁坏了，谁重来，别的不受影响：**

| 坏的是 | 怎么发现 | 怎么办 | 用户看到 |
|---|---|---|---|
| 工具的脚本出错 | 引擎报错 | 这一次操作失败，工具照常 | 一句说明 |
| 工具死循环、内存超了 | 一次调用超过 2 秒，或超过 128 MB，引擎自己停，但不会通知 Atlas **[查过]**。正看着的每 5 秒问一声，后台的每分钟问一声，5 秒不答就算停了 | 在后台跑的自动重启，10 分钟内最多 3 次；更新后连坏两次退回上一版 | 正看着它时，原处写“停了”和“重新启动” |
| 工具拿着的东西 | 工具一停 | 悬浮窗、按键规则、别睡、录音、`Held`、没做完的活，由 Atlas 一次收干净 | 屏幕上不留东西，键盘照常 |
| 能力程序崩了 | 管道断开 | 马上重启；做一次的报 `failed:restarted`，一直听的重新登记。同一件活连着弄崩两次就不再重试 | 多数时候没感觉 |
| 能力程序卡住 | 每件活有时限；10 秒不答一次询问 | 停掉重启 | 同上 |
| 主程序的回调出错 | `guard.rs` 接住 | 只丢这一件事，写日志。**[查过]** 以前 Mac 上没接，一处出错整个 Atlas 就退出 | 没感觉 |
| 主程序整个退出 | 能力程序和自带程序发现输入断了 | 自己退出，先还原改过的系统设置。下次打开如果是刚启动就崩过两次，先不自动运行工具（现有） | 重新打开后问要不要恢复 |

**占用的上限**，超了就不算做完：

| 量什么 | 上限 |
|---|---|
| 没人用时的能力程序 | 0，5 分钟没人用就退出；一直在听的除外 |
| `atlas-work` 开着不干活 | 15 MB |
| `atlas-senses` 开着不干活 | 40 MB |
| 第一次用时的启动 | 0.15 秒内能开始干活 |
| 一次轻的调用来回 | 5 毫秒内 |
| Atlas 加全部后台工具，闲着 | 处理器 1% 以下；内存比搬以前少 |

同一样东西几个工具都在听（前台应用、音量、文件夹），只听一份再分给大家。频繁的消息先合并：没人看的界面不送。每批搬以前、搬以后在同一台电脑上各量一次，写进这份设计稿。

**接近原生：**

- 按下去 0.1 秒内有反应；超过 0.3 秒的给进度，能取消。
- 跟着指针走的（框选、取色、悬浮窗）由能力程序或主程序画，不经过脚本。
- 能用系统自己的就用：打开保存、分享、拖放、右键菜单、撤销、打印。
- 键盘全程能走通，旁白读得出，跟着“减弱动态效果”“增强对比度”和深浅色变。
- 切换桌面、插拔屏幕、睡醒以后，窗口还在该在的地方。
- 搬的时候和原来的 Swift 版并排对。哪一样变差了，那个工具先不搬，写明差在哪。

## 4. 通用约定

所有模块都照这几条，学会一个就会全部。

**做一次的**返回 `Promise`。**一直听的**叫 `onXxx(done)` 或 `watch(…, done)`，返回停下的函数。**做得久的**返回活：

```ts
interface Job<T, P = number> { done: Promise<T>; stop(): void; onProgress(f: (p: P) => void): Job<T, P> }
```

**大东西不进脚本。** 截图、录音、大文件只给一个凭据，像素和声音不给：

```ts
interface Held { ref: string; kind: "image" | "audio" | "video" | "file"; size: number; width?: number; height?: number; seconds?: number;
  src: string;          // 直接给 <Image src> 用
}
type From = Held | string;   // 凡是收文件的地方，路径和凭据都行
keep(held, to: string)       // 存成文件
release(held)                // 不用了；工具停下时也会自动清
```

**先问能不能用：**

```ts
can("speech.listen")  // { ok: true } 或 { ok: false, why: "platform" | "version" | "denied" | "system" | "download" }
```

**出错**沿用 `AtlasError`，`code` 在 `denied`、`system`、`failed` 之外加三个：`unsupported`（这个系统没有）、`limit`（太多太大）、`gone`（文件或窗口已经不在）。缺权限一定抛错，不返回空值。

**坐标**一律是点，主屏左上角为原点，和现在的 `windows` 一样。**键名**用 `mod`、`alt`，和现在的快捷键写法一样。

**会弹到用户面前的**沿用现在的规矩：用户刚用过才行。

## 5. 模块

批次见第 11 节。Windows 一栏：✓ 有公开接口，◐ 只有一部分，✗ 没有。这一栏多数是凭通用知识写的，动手前逐个试 **[没核实]**。

### 5.1 文件和程序（第 1 批）

**`files`**（扩充现有的）

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `read(path, { as: "text" \| "json" \| "plist" \| "bytes", encoding?, from?, length? })` | 读；自动认 UTF-8、GBK、UTF-16；最多 16 MB，更大的分段读。写 `mask: true` 时，像密钥的值由 Atlas 先换成圆点 | `files.read:夹` | ✓ |
| `write(path, data, { append? })` | 写。先写临时文件再换上去，写一半断电不会坏 | `files.write:夹` | ✓ |
| `list(path)`、`info(paths[])` | 列一层；一次问一批的大小、时间、是不是文件夹 | 读 | ✓ |
| `copy`、`move(plan[])`、`makeDir` | 一批一起做，返回撤销编号 | 写 | ✓ |
| `undo(id)` | 撤销上面那一批；Atlas 记日志，崩了也能撤 | 写 | ✓ |
| `trash(paths[])`、`putBack(id)` | 移到废纸篓、放回 | 写 | ◐ 放回难 |
| `watch(paths[], done)` | 有变化就说，合并 0.3 秒内的 | 读 | ✓ |
| `scan(root, { hidden?, stay? })` | 量整棵树，返回 `Tree`：`top(n)`、`inside(id)`、`same()` 找重复。树留在 Atlas 里，只给要看的 | `files.scan` | ✓ |
| `search(words, { kinds?, in? })` | 用系统索引搜 | `files.scan` | ✓ |
| `lines(path, { pick: string[], from? })` | 逐行读很大的 JSON 记录，只回点名的字段 | 读 | ✓ |
| `query(path, sql, args)` | 只读别的应用的 SQLite，先抄一份再读 | 读 | ✓ |
| `hash(from, kinds[])` | MD5、SHA-1、SHA-256 等 | 读 | ✓ |
| `thumb(from, side)`、`icon(path)` | 第一页的样子、图标 | 读 | ✓ |
| `open(path, app?)` | 用应用打开 | `files.open` | ✓ |
| `pick(…, { keep: true })` | 用户选过的，以后一直能读写，不再另要权限 | 不用 | ✓ |

**`archive`**：`list(from)`、`unpack(from, to, { password?, only? })`、`pack(paths, to, { kind, password?, split? })`，都是 `Job`。防止解到外面去的检查在 Atlas 里做。Win ✓

**`apps`**

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `running()`、`installed()`、`front()` | 列应用。`info(app)` 给版本、签名、大小、装在哪 | `apps.read` | ✓ |
| `onFront`、`onOpened`、`onQuit` | 换了最前的、开了、退了 | `apps.read` | ✓ |
| `open(app, { files?, hidden? })`、`quit(app, { force? })`、`hide(app)` | 开、退、藏 | `apps.control` | ✓ |
| `verify(path)` | 查签名和公证 | `apps.read` | ✓ |
| `mount(dmg)`、`install(from)` | 装应用。装以前必须由 Atlas 验过签名 | `apps.install` | ◐ |
| `focusTerminal(tty)` | 跳到某个终端标签页 | `apps.control` | ✗ |

**`shell`**：运行电脑上已有的命令。

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `run(name, values)`、`start(name, values, on)` | 只能跑清单 `runs` 里写好的，见 8.2 | `shell:命令` | ✓ |
| `script(text, { with: "sh" \| "applescript" \| "powershell" \| "python" \| "node" })` | 跑用户自己写的脚本 | `shell.script` | ✓ |
| `shortcut(name, input?)` | 跑“快捷指令” | `shell.script` | ✗ |
| `env()` | 读登录后的环境变量；像密钥的只给名字 | `shell.env` | ✓ |

**`processes`**：`list()`（带父子关系、占用）、`ports()`、`end(pid, force?)`。系统要紧的进程由 Atlas 拦住不让结束。权限 `processes.read`、`processes.end`。Win ✓

**`net`**（普通网站照旧用 `fetch`）

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `download(url, to)`、`upload(url, from, options)` | 大文件，断了能续，有进度 | 同网站权限 | ✓ |
| `page(url)` | 抓网页，取正文，转成 Markdown；认老编码 | `network.any` | ✓ |
| `probe(host, port)`、`ping(host)` | 通不通、多快 | `network.any` | ✓ |
| `serve({ port?, routes })` | 在局域网开一个小网站，关掉工具就停 | `network.serve` | ✓ |
| `nearby(kind, done)` | 找局域网里的设备 | `network.serve` | ✓ |

**`secrets`**：`set(name, value)`、`has(name)`、`remove(name)`。**没有读。** 用的时候在请求头里写 `{ secret: "token" }`，由 Atlas 填进去再发，密钥不进脚本。填的那一刻要查地址是不是登记这个密钥时写的那一家。Win ✓

**`system`**（第 1 批的部分）

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `battery()`、`onBattery` | 电量、充电、温度 | 不用 | ✓ |
| `awake({ screen?, until? })` | 别睡，返回停下的函数。工具停了自动恢复 | `system.awake` | ✓ |
| `devices()` | USB、雷雳、蓝牙设备和线材能跑多快 | `system.read` | ◐ |
| `setHosts(lines)`、`setProxy(…)` | 改 Hosts、改代理。系统会要管理员密码；只改自己标记的那一段 | `system.hosts`、`system.proxy` | ✓ |
| `sensors(done)` | 哪个应用正在用摄像头、麦克风、录屏 | `system.read` | ◐ |

**`browser`**：`tab()` 现在开着的网页的名字和网址；`history(words)`、`bookmarks(words)` 只回搜到的。权限 `browser.tab`、`browser.history`。Win ✓

**`messages.codes(done)`**：新短信里的验证码，只给验证码和发件人，不给短信原文。权限 `messages.codes`。Win ✗

**`clipboard.write`** 加 `image`、`files`。**`menus.install(items)`** 往访达右键菜单放几项（`menus.finder`，Win ◐）。

**`schedule`** **[提议]**：`every(id, { minutes })`、`at(id, time)`，用 `schedule.on(id, run)` 收。最短一分钟一次。到点由 Atlas 叫醒工具，工具平时不用开着。现在 38 个工具写着一直运行 **[查过]**，有一部分只是为了定时，能省下来。权限 `schedule`，安装时写明“会自己在后台运行”。Win ✓

### 5.2 屏幕和界面（第 2 批）

**`overlay`**：工具自己画的悬浮窗。

```ts
const one = overlay.open(() => <Tip />, {
  at: "top" | "bottom" | "center" | "notch" | "caret" | "pointer" | Rect | { under: windowId } | "cover" | "desktop",
  screens: "one" | "all",
  through: true | "gaps",     // 鼠标穿过去；"gaps" 是只穿过空的地方
  shy: true,                  // 截屏录屏里看不到
  follow: "pointer",          // 位置由 Atlas 带着走，不经过脚本
});
one.move(place); one.close();
```

- `cover` 盖满屏幕，`desktop` 垫在桌面图标下面，`{ under }` 垫在某个窗口后面。
- 盖满屏幕的，连按三下 `Esc` 一定能关，工具关不掉这一条。
- 权限 `overlay`；盖满屏幕另要 `overlay.cover`。Win ✓，刘海没有。

**`screen`**

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `list()`、`onChanged` | 有哪些屏、刘海在哪、刷新率 | 不用 | ✓ |
| `shot({ screen \| window \| area, hide? })` | 拍一张，给 `Held`。默认不拍自己的窗口 | `screen.capture` | ✓ |
| `pick("area" \| "window" \| "color" \| "point")` | 用户在屏幕上框一块、点一个窗口、取一个颜色。界面由 Atlas 画 | 框图片要 `screen.capture`，取色不用 | ✓ |
| `measure(from, point)` | 从一点往四边量到哪里变色，给标尺用 | 同上 | ✓ |

**`image`**：`info(from)`、`colors(from, n)`、`make(from, steps[], { as, quality })`、`join(froms[], how)`、`cutout(from)`。`steps` 是一串操作：`crop`、`resize`、`turn`、`blur`、`mosaic`、`text`、`mark`、`frame`、`strip`（去掉拍摄信息）。Win ✓，抠图 ◐。权限不用，收到的都是工具已经能读的图。

**`vision`**：`text(from, { fix? })` 认字，带每段的位置；`codes(from)`；`makeCode(text, { size, logo? })`；`faces(from)`。Win ✓，人脸 ◐。同上，不用权限。

**`elements`**：读和点别的应用的界面。

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `menus(app?)`、`press(id)` | 列菜单、替用户点一项。先列到的先给 | `elements.read`、`elements.press` | ◐ |
| `at(point)`、`focused()` | 这里是什么控件、多大 | `elements.read` | ✓ |
| `trays()` | 菜单栏右边的图标 | `elements.read` | ◐ |

一个应用 0.3 秒不回应就跳过它，免得全都卡住。

**`input`**（第 2 批的部分）：`sources()`、`setSource(id)`、`onSource` 管输入法；`show(done)` 给“显示按键”用，只来组合键，输密码时不来。权限 `input.sources`、`input.show`。Win ✓

**`system`**（第 2 批的部分）

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `idle()`、`onIdle(seconds, done)` | 多久没动 | 不用 | ✓ |
| `busy()`、`onBusy` | 是不是在开会、放视频、演示、全屏，返回是哪一种 | 不用 | ◐ |
| `onSleep`、`onWake`、`onLock`、`onUnlock`、`onNetwork` | 睡醒、锁屏、换网络 | 不用 | ✓ |
| `switches()`、`set(id, on)` | 深色、静音、Wi-Fi、蓝牙、夜览、专注、隐藏桌面图标…… | `system.switches` | ◐ |
| `power.lock()`、`.sleep()`、`.restart()`、`.shutDown()` | 锁屏、睡眠、关机。关机重启前 Atlas 再问一次 | `system.power` | ✓ |
| `volumes()`、`onVolumes`、`eject(volume)` | 插着哪些盘；推出，推不掉时说是谁占着 | 不用 | ✓ |

**`audio.play(from \| 系统提示音, { volume?, loop? })`**、**`share(froms[])`**（系统分享菜单）、**`drag`**：`out(items)` 拖到别的应用，`onShake` 拖着东西晃一下。拖进来 NSH 已经有。都不用权限。Win ✓，晃动 ◐

组件 **`<Camera mirror shape />`**：摄像头画面，权限 `camera`，用着的时候 Atlas 显示。Win ✓

### 5.3 声音、媒体、日历（第 3 批）

**`audio`**

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `devices()`、`setDefault(id)`、`onDevices` | 扬声器和麦克风，换默认的 | `audio.control` | ◐ 换默认没有公开接口 |
| `volume(id, to?)` | 看和改音量 | `audio.control` | ✓ |
| `mixer.list()`、`mixer.set(app, { volume, to })` | 每个应用各自的音量和从哪放 | `audio.mix` | ◐ |
| `record({ mic?, system?, apps?, to })` | 录音，几路对齐，断电能找回。返回录音活 | `microphone`、`audio.system` | ✓ |
| `levels(source, done)` | 只要音量，每秒最多 30 次 | 同上 | ✓ |

**`speech`**：`listen({ from: "mic" \| "system" \| 文件, language, words? }, done)` 边听边给字，分“还会变的”和“定了的”，带时间；`say(text, { voice, rate, to? })`、`voices()`。听麦克风要 `microphone`，听系统声音要 `audio.system`，听文件和朗读不用。`listen` 要 macOS 26。Win ◐

**`language`**：`translate(texts[], { from?, to })`、`detect(text)`、`define(word)` 查系统词典。不用权限，在本机做。Win ✗ 翻译和词典要改用别的来源

**`media`**

| 函数 | 做什么 | 权限 | Win |
|---|---|---|---|
| `info(from)`、`frames(from, times[])` | 时长、大小；取几张画面 | 不用 | ✓ |
| `convert(from, { as, width?, quality?, cut?, sound? })` | 压缩、转 GIF、只留声音、剪一段 | 不用 | ◐ |
| `clean(from)` | 去噪声 | 不用 | ◐ |
| `now()`、`onNow`、`press("play" \| "next" \| …)` | 正在放什么、切歌。**这一行放第 1 批做**，`nowplaying` 只差它 | `media.control` | ✓ Mac 靠没公开的办法，可能失效 |

**`pdf`**：`info`、`page(from, n, side)`、`text(from)`、`make(steps[])`：合并、拆开、转方向、挑页、加密解密、压小、图片变 PDF、加水印。不用权限。Win ◐，可能要带 PDFium

**`calendar`、`reminders`**：`lists()`、`between(from, to)`、`save(item)`、`remove(id)`、`undo(id)`、`onChanged`。权限 `calendar.read`、`calendar.write`、`reminders.read`、`reminders.write`。Win ✗，以后接 Outlook 或 CalDAV

**`links.handle(done)`**：当默认浏览器，收用户点的网址。权限 `links.handle`；工具停掉前由 Atlas 把默认浏览器换回去。Win ◐，要用户自己在设置里选

**`system.stats(kinds[], { every }, done)`**：处理器、内存、网速、磁盘、显卡、温度、谁占得多。不到一秒一次的不给。权限 `system.read`。Win ◐ 温度和风扇难

组件 **`<WebPage url />`**：网页，配 `overlay` 的 `desktop` 就是网页壁纸。只能打开清单里写的网站或用户自己填的。Win ✓

### 5.4 按键和窗口（第 4 批）

**`input.rules(rules)`**：见第 6 节。**`input.send(steps[])`** 替用户按键、点鼠标，权限 `input.send`。**`input.block({ until })`** 擦键盘时吃掉输入，最长 5 分钟，长按 `Esc` 3 秒一定能解开，权限 `input.block`。**`input.device(id, { speed?, natural?, capsAs? })`** 改指针速度、把大写锁定换成别的键，工具停了还原。

**`windows`**（扩充现有的）：`list({ hidden: true })` 带上别的桌面和最小化的、按最近用过排；`close(id)`；`thumbs(ids[], side)` 小图；`onChanged`；`dock.onHover`、`dock.onPress` 指着和点了程序坞哪个图标。小图要 `screen.capture`，其余 `windows.control`。Win ✓，任务栏 ✗

### 5.5 大组件（第 5 批）

给现成的，因为要跟手、要同时顾多块屏，每个工具各写一遍都写不好。

| 组件 | 是什么 | 谁先用 |
|---|---|---|
| `screen.pick` 的完整版 | 吸附窗口和控件、放大镜、键盘微调、改大小、记住上次 | 截图、录屏 |
| `<Annotator from tools onDone />` | 标注：画、箭头、字、马赛克、编号、裁剪、撤销。放哪些工具由插件定 | 截图、贴图、AI 对话 |
| `<LiveText from />` | 在图上直接选字 | 截图、二维码 |
| `screen.record({ area \| window \| screen, mic, system, camera, path? })` | 录屏，返回录屏活：暂停、丢掉、重来；`path` 是同时记下光标和按键的位置 | 录屏 |
| `<Player from marks onSeek />` | 看片、拖时间轴 | 录屏、转录、会议 |

## 6. 按键规则

脚本不能参与“这个键要不要放过去”：macOS 会停掉慢的监听，Windows 会悄悄移除 **[查过]**。所以工具只交规则，Atlas 当场判断，事后告诉工具。

```ts
input.rules([
  // 单按右 ⌘ 打开什么，和别的键一起按就还是 ⌘
  { id: "tap",  when: { key: "cmd-right", tap: true }, then: { tell: true } },
  // ⌘Q 按住半秒才退出
  { id: "quit", when: { keys: "mod+q", apps: { not: ["com.apple.Terminal"] } }, then: { needs: { hold: 0.5 } } },
  // 鼠标侧键切桌面
  { id: "back", when: { button: 4, drag: "left" }, then: { do: "desktop-left" } },
  // 平滑滚动
  { id: "wheel", when: { wheel: "mouse" }, then: { scroll: { smooth: 0.6, flip: true } } },
  // 按住 ⌥ 期间，方向键和 Tab 都归我，松手告诉我
  { id: "switch", when: { hold: "alt", then: "tab" }, then: { take: ["tab", "arrows", "escape", "letters"] } },
]);
input.onRule((id, what) => …);
```

| 部分 | 能写什么 |
|---|---|
| `when` 条件 | 键、组合、单按、双按、按住多久、鼠标键、滚轮、拖动方向；在哪些应用；正在打字还是在选文件 |
| `then` 动作 | `tell` 告诉工具；`send` 换成别的键；`block` 吃掉；`needs` 要按住或再按一次；`do` 系统动作；`scroll`；`take` 收走一段时间内的键 |

- 工具收到的只有规则编号，没有别的按键。只有 `take` 期间会收到它写明的那几类键。
- 几个工具的规则冲突时，照快捷键现在的办法：先登记的有效，后来的显示原因。
- 能用系统快捷键做到的，Atlas 自动用系统快捷键，不去听键盘。
- `⌃⌥⌘⎋` 停掉全部规则，这一条由 Atlas 保底，谁也占不了。
- 正在输密码时全部规则停下。
- Windows 上滚轮分不清是哪只鼠标 **[没核实]**，按全局处理。

现有的 `text.triggers`、`windows.snap` 不动，它们已经是这种做法。

## 7. 三个例子

**休息提醒**，现在 156 行 Swift，改成只用 SDK（只写主干，提前 20 秒的预告和“推迟”没写）：

```tsx
schedule.every("tick", { minutes: 1 });
schedule.on("tick", async () => {
  if ((await system.idle()) > 120) return rested();
  if (worked() < every() || (await system.busy())) return;
  const cover = overlay.open(() => <Rest end={() => cover.close()} />, { at: "cover", screens: "all" });
  setTimeout(() => { cover.close(); audio.play("Glass"); }, length() * 1000);
});
```

**下载整理**：

```tsx
files.watch(["~/Downloads"], async () => rows.set(await files.list("~/Downloads")));
const { undo } = await files.move(chosen().map((f) => ({ from: f.path, to: `~/Downloads/${f.kind}/` })));
```

**截图翻译**：

```tsx
const shot = await screen.pick("area");
if (!shot) return;
const lines = await vision.text(shot);
const done = await language.translate(lines.map((l) => l.text), { to: "zh" });
```

## 8. 权限

### 8.1 新的权限

现在的写法不变：名字对应理由。能限定范围的写在冒号后面。

| 权限 | 问用户 |
|---|---|
| `overlay`、`schedule`、`files.open`、`system.awake`、`system.read`、`audio.control`、`input.sources` | 安装时列出，不另外问 |
| `files.read:夹`、`files.write:夹`、`files.scan` | 第一次用时问，写明是哪个文件夹。`files.scan` 只看名字和大小，不看内容 |
| `apps.read`、`apps.control`、`apps.install`、`processes.read`、`processes.end` | 第一次用时问 |
| `shell:命令`、`shell.script`、`shell.env` | 第一次用时问，`shell.script` 写明“能做你能做的任何事” |
| `network.any`、`network.serve` | 第一次用时问 |
| `screen.capture`、`screen.record`、`camera`、`microphone`、`audio.system`、`audio.mix` | 第一次用时问，用着时 Atlas 有显示 |
| `elements.read`、`elements.press`、`input.rules`、`input.show`、`input.send`、`input.block`、`overlay.cover` | 第一次用时问 |
| `browser.tab`、`browser.history`、`messages.codes`、`media.control`、`links.handle`、`calendar.*`、`reminders.*`、`menus.finder` | 第一次用时问 |
| `system.switches`、`system.power`、`system.hosts`、`system.proxy` | 第一次用时问 |

权限变多，一个一个弹会很烦。**[提议]** 第一次打开工具时，把它马上要用的几项合成一页一起问，照现在后台工具的做法。

### 8.2 运行命令怎么限定

命令写死在清单里，工具只能填空：

```json
"runs": {
  "upgrade": { "program": "brew", "args": ["upgrade", { "name": "app", "like": "^[a-z0-9@.+-]{1,60}$" }] }
},
"permissions": { "shell:brew": { "zh": "更新你用 Homebrew 装的应用", "en": "Updates apps you installed with Homebrew" } }
```

```ts
await shell.run("upgrade", { app: "firefox" });
```

安装页能照着写出“会运行 `brew upgrade …`”。填的内容对不上就不跑，也不经过 shell，没法夹带别的命令。

## 9. 自带程序怎么办

**[用户]** 保留。照旧用 `program.run`、`program.start`，照旧要 `program` 权限。另外改三处 **[提议]**：

1. **好写一点：** 模板里给 Rust 和 Swift 两份样板，函数上写一个标记，自动生成 TS 的函数和类型，不用手写 JSON。Raycast 就是这样做的 **[查过]**。
2. **看得见：** 市场和工具页给只用 SDK 的写“不带本地程序”，带了的照旧写明“Atlas 无法限制它”。
3. **能混着用：** 程序也能收 `Held`，Atlas 给它真实的文件位置。例如截图用 SDK，自己的算法用程序。

## 10. 每个工具怎么搬

「批」是最后一样用到的能力在哪一批，也就是那一批做完以后能去掉自带程序。

| 批 | 工具 | 换成 |
|---|---|---|
| 0 | `codenotify` 代码通知 | `fetch`、`openLink` |
| 0 | `emoji` 表情 | 自带一份表 |
| 1 | `agents` AI 会话状态 | `files.watch`、`files.write`、`processes.list`、`apps.focusTerminal`、`system.awake` |
| 1 | `aiload` 本地 AI 负载 | `fetch`、`shell.run` |
| 1 | `apps` 应用管理 | `files.scan`、`files.trash`、`apps.info`、`apps.quit`、`apps.verify`、`shell.run`、`net.download` |
| 1 | `awake` 保持唤醒 | `system.awake`、`system.battery`、`files.watch` |
| 1 | `bookmarks` 书签 | `browser.history`、`browser.bookmarks`、`apps.open` |
| 1 | `cable` 线缆诊断 | `system.devices` |
| 1 | `cleanup` 空间清理 | `files.scan`、`files.trash`、`apps.quit`、`shell.run` |
| 1 | `contextmenu` 右键菜单 | `menus.install`、`files.write` |
| 1 | `devtools` 开发小工具 | `files.hash` |
| 1 | `diskuse` 磁盘占用 | `files.scan`、`files.trash`、`files.open` |
| 1 | `downloads` 最近下载 | `files.watch`、`files.move`、`files.trash`、`files.search`、`clipboard.write` |
| 1 | `envvars` 环境变量 | `shell.env`、`files.write` |
| 1 | `hosts` Hosts | `system.setHosts` |
| 1 | `nowplaying` 正在播放 | `media.now`、`media.press` |
| 1 | `obs` OBS 控制 | `WebSocket`、`secrets` |
| 1 | `ports` 端口与进程 | `processes.ports`、`processes.end` |
| 1 | `privacy` 隐私脉冲 | `system.sensors` |
| 1 | `proxy` 代理切换 | `system.setProxy`、`net.probe` |
| 1 | `rss` RSS 阅读 | `net.page`、`schedule.every` |
| 1 | `scripts` 脚本 | `shell.script`、`files.watch` |
| 1 | `skills` 编程助手的技能 | `files.read`、`files.list`、`files.open` |
| 1 | `smscode` 短信验证码 | `messages.codes` |
| 1 | `upload` 云上传 | `net.upload`、`files.hash`、`secrets` |
| 1 | `usage` AI 用量 | `files.lines`、`files.write`、`fetch`、`secrets` |
| 2 | `breaks` 休息提醒 | `overlay`、`system.idle`、`system.busy`、`audio.play`、`schedule.every` |
| 2 | `chat` AI 对话 | `screen.pick`、`files.copy` |
| 2 | `color` 颜色 | `screen.pick`、`image.colors` |
| 2 | `cutout` 抠图 | `screen.pick`、`image.cutout`、`clipboard.write` |
| 2 | `dimmer` 专注压暗 | `overlay`、`apps.onFront`、`windows.list` |
| 2 | `inputsource` 输入法自动切换 | `input.sources`、`apps.onFront`、`overlay` |
| 2 | `installer` 双击就装好 | `apps.mount`、`apps.verify`、`apps.install`、`files.trash`、`system.onVolumes` |
| 2 | `island` 刘海岛 | `overlay`、`screen.list`、`system.busy` |
| 2 | `menusearch` 菜单栏项目搜索 | `elements.menus`、`elements.trays`、`elements.press` |
| 2 | `mirror` 手镜 | `<Camera>` |
| 2 | `present` 演示 | `system.awake`、`system.set`、`overlay`、`input.show`、`screen.shot` |
| 2 | `qrcode` 二维码 | `screen.pick`、`vision.codes`、`vision.makeCode`、`clipboard.write` |
| 2 | `rename` 批量改名 | `files.move`、`files.undo`、`image.info` |
| 2 | `ruler` 屏幕标尺 | `screen.shot`、`screen.measure`、`overlay` |
| 2 | `shelf` 暂存架 | `overlay`、`drag.out`、`drag.onShake`、`files.thumb`、`share` |
| 2 | `soundfx` 声音反馈 | `audio.play`、`system.switches` |
| 2 | `syscmd` 系统命令 | `system.switches`、`system.power.*`、`system.volumes`、`apps.quit`、`system.eject`、`shell.script` |
| 2 | `totp` 验证码 | `screen.pick`、`vision.codes`、`vision.makeCode` |
| 3 | `archive` 压缩包 | `archive.list`、`archive.unpack`、`archive.pack` |
| 3 | `automation` 自动化 | `system.on*`、`files.watch`、`shell.script`、`shell.shortcut`、`calendar.onChanged`、`audio.onDevices`、`schedule.at` |
| 3 | `browser` 浏览器分流 | `links.handle`、`apps.open` |
| 3 | `calendar` 日历 | `calendar.*`、`reminders.*`、`overlay`、`system.busy` |
| 3 | `denoise` 去噪 | `media.clean` |
| 3 | `images` 图片处理 | `image.make`、`pdf.make`、`files.trash` |
| 3 | `levels` 电平表 | `audio.levels` |
| 3 | `livecaption` 实时字幕 | `speech.listen`、`language.translate`、`overlay` |
| 3 | `meeting` 会议记录 | `audio.record`、`speech.listen` |
| 3 | `pdf` PDF 工具 | `pdf.*` |
| 3 | `prompter` 提词器 | `overlay`、`speech.listen` |
| 3 | `scanshare` 扫码快传 | `net.serve`、`vision.makeCode` |
| 3 | `soundhub` 声音中心 | `audio.devices`、`audio.mixer.*`、`audio.play` |
| 3 | `speak` 朗读 | `speech.say`、`speech.voices`、`language.detect` |
| 3 | `sysmon` 系统监控 | `system.stats`、`processes.end`、`net.ping`、`system.devices` |
| 3 | `todo` 待办 | `reminders.*`、`calendar.*`、`browser.tab`、`apps.front` |
| 3 | `transcribe` 转写和字幕 | `speech.listen`、`language.translate`、`files.write` |
| 3 | `translate` 翻译 | `language.*`、`screen.pick`、`vision.text`、`image.make`、`speech.say`、`secrets` |
| 3 | `video` 视频处理 | `media.convert`、`media.info` |
| 3 | `voicerec` 录音 | `audio.record` |
| 3 | `webwall` 网页壁纸 | `overlay`、`<WebPage>`、`system.battery` |
| 4 | `dictation` 语音输入 | `input.rules`、`speech.listen`、`insert` |
| 4 | `keyclean` 键盘清洁锁 | `input.block`、`overlay` |
| 4 | `keyhints` 快捷键速查 | `input.rules`、`elements.menus`、`overlay` |
| 4 | `keymap` 键盘 | `input.rules`、`input.device`、`overlay` |
| 4 | `mouse` 鼠标 | `input.rules`、`input.device` |
| 4 | `switcher` 窗口切换器 | `input.rules`、`windows.list`、`windows.thumbs`、`windows.dock`、`overlay` |

### 留着自带程序的 8 个

| 工具 | 留下什么 | 为什么 |
|---|---|---|
| `record` | 剪辑合成 | 每帧叠好几层画面，预览和导出共用，只有它用 |
| `capture` | 滚动截图的拼接 | 要逐行比对连续的画面，只有它用 |
| `displays` | 全部 | 靠没公开的亮度接口；意外退出要把画面还原 |
| `spaces` | 全部 | 靠没公开的桌面接口，跟着系统版本变 |
| `keysound` | 全部 | 声音要在几毫秒内响，绕一圈会慢 |
| `packets` | 全部 | 数据量大，还要管理员身份一直开着 |
| `json` | 全部 | 要开几百 MB 的表，超过引擎的 128 MB；已经是 Rust，两个系统都能跑 |
| `lan` | 全部 | 有自己的一整套传输协议，只有它用；已经是 Rust |

## 11. 分批

一批接一批做，每批做完过第 3.3 节的标准再做下一批。没发布过，旧数据和旧接口不留兼容。第 0、1 批一起算 1.6，以后每批加一，旧工具不受影响。

| 批 | 接口 | 做什么 | 做完能去掉几个 | 怎么算做完 |
|---|---|---|---|---|
| 0 底子 | 1.6 | 第 4 节的约定、`Held`、`can`、带范围的权限、两个能力程序的壳、合成一页的授权 | 2（`codenotify`、`emoji`，不靠新能力） | 能力程序崩掉再起来，工具不用管；越权检查照样全拒 |
| 1 文件和程序 | 1.6 | 5.1 | 24，共 26 | 26 个工具没有 `native/`、`rust/`，原来的测试照过 |
| 2 屏幕和界面 | 1.7 | 5.2 | 18，共 44 | 同上，另在真屏上看跟手和多屏 |
| 3 声音、媒体、日历 | 1.8 | 5.3 | 21，共 65 | 同上，录 30 分钟不断 |
| 4 按键和窗口 | 1.9 | 5.4、第 6 节 | 6，共 71 | 同上，外加急停键、输密码、权限收走三种情况都不锁键盘 |
| 5 大组件 | 1.10 | 5.5 | 截图、录屏只剩各自那一块 | 和现在的截图、录屏逐项对过，没有退步 |

第 1 批里的顺序：`files`、`apps`、`shell` 先做，用 `skills`、`downloads`、`scripts` 试；再做扫描和 `secrets`，用 `diskuse`、`upload` 试；其余跟上。

搬一个工具的步骤固定：先给现在的行为补测试，换成 SDK，跑测试，在真机上对一遍，删掉自带程序和 `program` 权限。

**搬以前要先改的两处 [查过]：** 截图和录屏靠程序名认出 Atlas 自己的窗口（`tools/record/native/main.swift:70`、`tools/capture/native/main.swift:30`）。窗口改由 Atlas 画以后认不出来，要换成 `shy`。`spaces` 和 `record` 自己画了菜单栏图标，换成 `menuBar`。

Windows 跟着每批一起写。能力程序是新代码，一开始就两边都编译，但**没在真机上跑过以前，不把工具标成支持 Windows**。

## 12. 安全问题

现在的自带程序没有沙盒，用户一允许就什么都能读，所以搬进 SDK 总体更好管。但有这些点：

| 问题 | 怎么办 |
|---|---|
| Atlas 拿着全部系统权限，SDK 有洞就等于每个工具都有 | 查权限只写在一处（`calls.rs`），能力程序只收 Atlas 的话；每加一个函数，越权检查加一条 |
| 用 `..` 或替身绕出允许的文件夹 | 先解析成真实位置再比对，打开以后再查一次。Tauri 在这里出过几次漏洞 **[查过]** |
| 放行 `~` 就能读到登录文件 | `~/.ssh`、各家的凭据、浏览器密码、Atlas 自己的数据，写在一张不给名单里，授权了上层也不给 |
| `shell.script` 等于什么都能做 | 单独一项；市场里用它的由官方看过才收 |
| 运行解释器绕过限定，例如 `sh -c` | `shell:` 不收 `sh`、`python`、`osascript` 这类，要用就申请 `shell.script` |
| 又能看屏幕、又能联网 | 安装页放在一起写明，照现在对隐私加联网的做法 |
| 悬浮窗冒充系统密码框 | 盖满屏幕另要权限；悬浮窗里的密码框不收输入，除非用户点过它 |
| 规则写错锁死键盘 | 急停键、输密码时停下、权限一变就松手，三条都由 Atlas 保底 |
| 拿 `Held` 编号去猜别人的图 | 编号随机，并且认工具 |
| 密钥 | 只能放、不能读，只发给登记时写明的那一家 |
| AI 或网页内容里夹带的指令 | 能改东西的函数都要用户点过，或者用户开了自动 |

## 13. 测试

- **对得上：** 加一条测试，`CALLS`、`sdk/src/`、文档三边的函数和权限要一样，漏了哪边都不过。
- **越权：** `sdk/escape/` 每个新函数一条。现在断言拿不到悬浮窗和文件，跟着改成“没申请就拿不到”。
- **规则：** 判断的部分写成纯函数，用录好的按键序列测，不用真按键盘。
- **作者写测试：** `atlas-sdk/test` 给一套假的回答，写工具的人不用自己列 `handlers`。
- **跟手：** 第 2 批做完量悬浮窗跟指针差几帧；超过两帧就由主程序带着走。

## 14. 不做的

- 不给“每个按键都告诉我”的接口，不给直接调系统接口的桥。
- 通讯录、位置、完整短信、邮件：现在没有工具要，有了再加。
- 读钥匙串、读别的应用的密码。
- 管理员身份运行任意命令。只做 `setHosts`、`setProxy` 这种专用的。

## 15. 动手前要先试的

| 要试 | 不成怎么办 |
|---|---|
| 引擎里的 `Image` 能不能直接显示 `held/` 里的大图 | 缩小后用 `data:` 传，照剪贴板现在的做法 |
| 工具自己的引擎能不能开 `overlay`，几块屏各开一个 | 由主程序开窗，工具的画面放进去 |
| `overlay` 垫在别人窗口后面 | 由主程序调窗口次序 |
| 能力程序是不是真的沿用 Atlas 的系统权限 | 官方工具的程序已经是这样 **[实测]**，正式签名后再试一次 |
| `Held` 从 `atlas-senses` 传到界面要多久 | 小图先到，大图随后 |

NSH 0.12（2026-12-30 发布）：2026-12-31 已经升了。代码没有要改的；打包会丢掉主程序自己没用到的部分，所以 `nsh.json` 里写了 `features`。

## 16. 做出来和设计不一样的

| 设计 | 做成 | 为什么 |
|---|---|---|
| 1.6 到 1.10 分五版 | 全部是 1.6 | 还没发布过，分版没有意义 |
| `can(…)` 先问能不能用 | 不做，直接调，抓 `AtlasError` 的 `code` | 问和做之间会变，问了还是要处理出错 |
| `Job` 有 `done` 和 `onProgress(f)` | `Job` 自己就能 `await`，进度写在选项的 `onProgress` 里 | 少一层 |
| `Held` 有 `ref`、`src` | 只有 `path`，能显示、能读、能 `keep`，写不进去 | 引擎能直接显示那个文件夹里的图 |
| `files.open`、`files.search` | `files.launch`、`files.find` | 原来的 `files` 已经占了名字 |
| `net.serve` 任意路由 | `share`，只做“手机扫码收发” | 只有 `scanshare` 要，开一个通用的服务器多一堆漏洞 |
| `schedule` 只管定时 | 做了。第一次登记和每次打开 Atlas 时先做一次；做完马上停，不等 5 分钟。`rss`、`codenotify`、`usage` 不再一直开着 | 工具每次启动都会重新登记，所以不用存进硬盘 |
| `overlay` 都由工具画 | 提示、压暗、标尺、画笔、字幕、提词器、刘海、暂存架由能力程序画，工具只给设置 | 经过脚本就不跟手 |
| `input.rules` 加脚本拼出语音输入 | 一整块 `speech.dictate` | 按键、收音、打字要连在一起，中间隔着脚本会慢，也会打错地方 |
| 两个能力程序共用一份 | 录音、听写、键盘这几类，每个工具单独一个 `atlas-senses`，做完就退 | 别的活崩了不断录音，也不拖慢按键 |
| 合成一页的授权 | 一次调用要几项就一起问，列在同一个小窗里；有一项不给，那次调用马上回 `denied` | 小窗本来就能列几项，缺的是一次问全 |
| 用户没在用时开网址 | 另立 `links.visit` | `openLink` 只在用户刚用过时才行，自动化用不了 |

## 17. 搬完以后

- 72 个工具去掉了自带程序（`quicklinks` 带的是脚本，动手前漏数了）。还带着的 8 个：`record`、`capture`、`displays`、`spaces`、`keysound`、`packets`、`json`、`lan`。
- 工具用 `openCommand` 打开自己时写的文件，和 `atlas://` 链接里带的文件，不算用户交来的：不然它写哪里就能读哪里。
- 市场机器人的权限名单由 `sdk/list.py` 从 `permissions.rs` 生成到 `market/atlas-plugins/permissions.json`。
- `processes.end` 和 `processes.quit` 都不动系统的和 Atlas 自己的程序。
- **闲置占用和启动 [实测，2026-12-31，这台 Mac]：** Atlas 加全部后台工具，闲着一分钟用 0.38 秒处理器，是 0.63%（目标 1%）。`atlas-senses` 从启动到答话中位数 65 毫秒、最慢 75 毫秒（目标 150）；刚编译好的第一次是 375 毫秒，那是系统在验签名。
- 没量的：开着的 Atlas 里真的弄崩能力程序、搬之前和之后整体的占用。打包以后做。
- **打包以后量的 [实测，这台 Mac，90 个工具都在包里]：** 启动原来要 17 秒处理器时间，内存最高 1.4–2 GB。原因是每查一个随应用来的工具，就把 90 个清单都重读一遍，还查了两轮。改成只看文件夹位置、一轮、一个个来以后，是 2 秒、最高 424 MB，一分钟后稳在约 200 MB。应用包 91 MB，压缩后 42 MB。
