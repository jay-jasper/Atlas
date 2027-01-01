# 开发包里的函数

给写工具的人查的，从头学看[写一个工具](PLUGIN_DEVELOPMENT.md)。这一页由 `sdk/list.py` 生成，不要手改；参数的类型看 `sdk/src/` 里的注释。

“要的权限”写进 `atlas.json` 的 `permissions`；**粗体**的第一次用时问用户，别的安装时列出。空着是不用写。
“文件夹”“网站”“命令”换成真的，例如 `files.read:~/Downloads`。用户亲手选的文件、`Held` 里的图不用写，能写的文件夹就能读。

[文件和硬盘](#文件和硬盘) · [图、声音和屏幕](#图声音和屏幕) · [上网和密钥](#上网和密钥) · [命令和脚本](#命令和脚本) · [应用和进程](#应用和进程) · [这台电脑](#这台电脑) · [窗口和屏幕上的东西](#窗口和屏幕上的东西) · [剪贴板和文字](#剪贴板和文字) · [AI 和编程助手](#ai-和编程助手) · [浏览器、信息、访达菜单](#浏览器信息访达菜单) · [告诉用户](#告诉用户) · [存东西](#存东西) · [命令和别的工具](#命令和别的工具)

## 文件和硬盘

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `files.open(types)` | 弹窗选一个文件来读；取消是 `null`。`types` 是扩展名。 |  |
| `files.pick({ types, many, folders, files }?)` | 弹窗选文件或文件夹，返回在哪；取消是空的。选过的以后都能读写。 |  |
| `files.remember(paths)` | 用户选中、拖进来的文件平时只在这次开着时能用；要一直记着的（例如收进待办的），用这个留下，重开以后也能打开。别的路径不理。 |  |
| `files.save(name, text)` | 弹窗选个位置存；取消是 `null`。 |  |
| `files.reveal(path)` | 在访达里显示。都不在了是 `false`。只有用户刚用过这个工具才行。 |  |
| `files.launch(path, app?)` | 用默认的应用打开，或者用 `app`（应用的编号或位置，`text-editor` 是默认的文字编辑器）。没有 `app` 时不打开程序和脚本。只有用户刚用过这个工具才行。 | **`files.read:文件夹`** |
| `files.print(path)` | 打开系统的打印窗口，由用户按打印；交给打印机了是 `true`，取消是 `false`。认 PDF、图片、文字，别的抛 `unsupported`。只有 Mac，而且用户刚用过这个工具才行。 | **`files.read:文件夹`** |
| `files.tags(paths)` | 访达的标签，和 `paths` 一一对应；文件没有了的是 `null`。只有 Mac。 | **`files.read:文件夹`** |
| `files.setTags(path, tags)` | 整个换成这几个标签，空的是全去掉；返回写进去的。颜色由访达按名字配。要能写这个文件。只有 Mac。 | **`files.write:文件夹`** |
| `files.read(path, { as, mask }?)` | 文字文件，自动认 UTF-8、UTF-16、GBK。最多 16 MB，再大的用 `lines` 或者 `part`。 读成现成的数据，空文件是 `null`，写坏了抛 `failed`、`detail` 是 `line 3`。 编程助手那些夹着密钥的设置（`~/.claude.json`、`.mcp.json`、`~/.codex/config.toml` 等）只有写了 `mask` 才能读： 认得的几处照样给，密钥换成 `••••••`，不给看的写成 `…`。 | **`files.read:文件夹`** |
| `files.header(path)` | Markdown 和它开头用 `---` 夹着的那段。`wrong` 是那段写坏了，在第几行；没有那段时 `fields` 是 `null`。 | **`files.read:文件夹`** |
| `files.readSeen(path)` | 读文字，并给出这一份的 SHA-256：以后要确认“还是用户看过的那一版”就用它。 | **`files.read:文件夹`** |
| `files.part(path, from, length)` | 从第 `from` 个字节起读 `length` 个，返回 base64。 | **`files.read:文件夹`** |
| `files.lines(path, pick, from?, { has, most }?)` | 一行一个 JSON 的大文件，只拿 `pick` 里的几项（`a.b` 是里面一层）。下次把 `next` 当 `from`，接着读新加的。 `has` 是行里要有其中一段字才看，能快很多；`most` 是一次最多几行，`more` 是后面还有。 | **`files.read:文件夹`** |
| `files.json(path, pick)` | 别的软件的 JSON 设置，只看最外层的几项。没有这个文件是空的，连文件夹都没有抛 `gone`。 | **`files.read:文件夹`** |
| `files.setJson(path, at, value, sha256, { preview }?)` | 只改 JSON 设置里的一项，别的一个字符都不动，先备份。`at` 是一层层的名字，`value` 不写是去掉这一项。 `sha256` 是 `json` 给的，看过以后别人改过就不写。`preview` 只说会改哪几行、备份会放在哪个文件夹。 | **`files.write:文件夹`** |
| `files.hash(path, kinds, options?)` | 算指纹。 | **`files.read:文件夹`** |
| `files.list(path, { hidden, deep, types, since }?)` | 文件夹里有什么，不进里面一层。平时不给藏起来的。写了 `deep` 是里面每一层的文件，只要 `types` 这几种扩展名、`since`（毫秒）以后变过的。 | **`files.read:文件夹`** |
| `files.bundles(path, { main, skip })` | 一个文件夹算一份的东西：找出里面有 `main`（例如 `SKILL.md`）的文件夹，分类文件夹里的也找。只写 `end` 是一个文件算一份。 | **`files.read:文件夹`** |
| `files.skim(paths, find?, options?)` | 每份（文件夹或文件）算一个指纹，顺便找几种写法在第几行，内容不用读过来。和 `paths` 一一对应，不在了是 `null`。 | **`files.read:文件夹`** |
| `files.info(paths, { taken }?)` | 和 `paths` 一一对应。`taken` 是顺便看照片哪天拍的，要打开每个文件，慢一点。 | **`files.read:文件夹`** |
| `files.icons(paths, size?)` | 文件的图标，能直接当图片地址，和 `paths` 一一对应；没有就是 `null`。同一种文件问一次就够。 | **`files.read:文件夹`** |
| `files.find(text, { within, folders, types, limit }?)` | 用系统的索引按名字找，不翻硬盘。`within` 默认是个人文件夹，要能读它。跳过程序自己放东西的地方。 | **`files.read:文件夹`** |
| `files.watch(paths, changed, onEnd?, { deep }?)` | 变了就告诉你，返回停下用的。变得太多只说 `many`，自己重新读一遍。`deep` 是 `false` 就不看里面一层层的。 | **`files.read:文件夹`** |
| `files.write(path, text, { append, fresh }?)` | 写整个文件，写到一半断电也不会坏。`append` 是接在后面，`fresh` 是有同名的就加编号。返回真正写在哪。 | **`files.write:文件夹`** |
| `files.beside(file, text, { end, add })` | 把文字存在用户亲手交来的文件旁边，不用另要权限：名字是它的加上 `add`，扩展名是 `end`（txt、md、srt、ass、vtt、csv、json）。有同名的加编号。返回存在哪，接着能读。 |  |
| `files.makeDir(path)` | 建文件夹，上面缺的几层一起建；已经有了也行。返回它真正在哪。 | **`files.write:文件夹`** |
| `files.move(plan, options?)` | 搬，或者改名。绝不盖掉已有的，互相换名字也行。 | **`files.write:文件夹`** |
| `files.copy(plan, options?)` | 抄一份，写法和 `move` 一样。 | **`files.write:文件夹`** |
| `files.trash(paths)` | 移到废纸篓。 | **`files.write:文件夹`** |
| `files.undo(id)` | 撤销一次搬、抄、删。工具重开以后也行，留最近 50 次。`missed` 是没放回去的。 |  |
| `files.unfinished()` | 搬、抄、删到一半断了电、崩了或者被叫停的那一批，没有就是 `null`；`undo` 交给 `files.undo` 就放回去，`count` 是动过几个。 工具一开就问一次，告诉用户；同一批只说一次。 |  |
| `files.rename({ from, name })` | 一批一起改名，都留在原来的文件夹里。用户亲手交来的文件不用另要权限。互相换名字、只改大小写都行； 绝不盖掉别的，有一个不成就全部退回。返回改完以后各在哪。 | **`files.write:文件夹`** |
| `files.undoRename()` | 撤销这个工具最近一次 `rename`，返回几个。改到一半断电、重开以后也行。 |  |
| `files.showTrash()` | 打开废纸篓。这两个都只有用户刚用过这个工具才行。 |  |
| `files.askAccess()` | 打开系统设置里“完全磁盘访问权限”那一页。Windows 上没有。 |  |
| `files.scan(path, heard, end)` | 扫一个文件夹，`/` 是整个磁盘。`heard` 每 0.4 秒说一次扫到哪了，这时再问要看的那一层。返回的 `tidy` 能移走几项，只有它要 `files.tidy`。 | **`files.scan`**、**`files.tidy`** |
| `files.same(path, on)` | 找内容一模一样的，1 MB 以下的不看。大小一样的才比内容，比的结果只有是不是一样，内容不给工具。 | **`files.read:文件夹`** |
| `files.large(path, on)` | 找 100 MB 以上的文件，和上次什么时候用过。 | **`files.scan`** |
| `files.weigh({ places, sweep }, { start, some })` | 几处地方各多大，量好几处说几处。`places` 一项可以有好几处，一项里面归别项的不重复算；`cache:编号` 是 Atlas 认得的一种缓存。 `sweep` 是一个文件夹里每一样各算各的，编号是 `at.` 加位置。`start` 说有几处、单子的指纹、有没有“完全磁盘访问”。 | **`files.scan`** |
| `files.space(path?, { system }?)` | 磁盘一共多大、还剩多少（和访达说的一样）。`system` 加上系统单独放的几个卷和有几个本机快照，要多等一会儿。 | **`files.scan`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `table.open(from, options?)` | 打开一张表：文件的位置，或者现成的一段文字。读好了才返回，大的要等几秒，`stop()` 是不等了。编码、分隔符自动认，也能在 `options` 里写明。 Excel 文件抛 `failed: table.excel`，要先另存成 CSV。返回的 `view`、`rows`、`find`、`cell`、`text`、`copy`、`export` 见 `TableSheet`，导出要能写那个文件夹。用完要 `close()`。 | **`files.read:文件夹`** |

能自动重建的缓存。有哪几种、在哪由 Atlas 定，工具只说编号。Windows 上还没有。

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `caches.look(some)` | 各占多少，这台电脑上没有的不说。 | **`files.scan`** |
| `caches.clear(ids, options?)` | 移到废纸篓。正在用的不动。 | **`caches.clear`** |

## 图、声音和屏幕

处理图片，不动原来的。Windows 上 HEIC、AVIF 和相机原片要用户装微软商店里的扩展，没装抛 `failed: needsCodec HEIC` 这样的。

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `image.cutout(from, options?)` | 主体留下，背景透明，裁到刚好。没找到主体抛 `failed`。 Windows 上第一次要下载约 117 MB 的模型：没写 `download` 就抛 `failed`、`detail` 是 `cutout.download`，用户点了下载再带着它来一次，`onProgress` 是下到哪了。 | **`files.read:文件夹`** |
| `image.info(from)` | 多少像素，已经算上转正；`count` 是动图有几张。 | **`files.read:文件夹`** |
| `image.colors(from, count?)` | 主要的几种颜色，写成 `oklab(…)`，`part` 是各占多少。 | **`files.read:文件夹`** |
| `image.write(from, { x, y, width, height, line, text })` | 把图上的字换掉，写在原来的位置。`x`、`y`、`width`、`height` 是占图的比例，`line` 是原来一行占图高的多少。 | **`files.read:文件夹`** |
| `image.thumb(from, size?)` | 用户选的图片不能直接显示，用这个要一张小的，长边最多 `size`。 | **`files.read:文件夹`** |
| `image.view(from, { longest })` | 给 `<Image src>` 看的一张：整张缩到长边 `longest`，或者按原来的像素切一块，`part` 用占图片的比例写。 | **`files.read:文件夹`** |
| `image.make(from, steps?, options?)` | 改尺寸、换格式、压小、加水印、去掉拍摄信息，可以一次做几样。 | **`files.write:文件夹`** |

认图里的东西，都在本机做。

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `vision.codes(from)` | 二维码和条码里的内容。 | **`files.read:文件夹`** |
| `vision.text(from)` | 图上的字，一行一行的。Windows 上要系统装了那种语言的“光学字符识别”，一种都没有抛 `failed: ocr.none`。 | **`files.read:文件夹`** |
| `vision.makeCode(text, size?)` | 画二维码，边长大约 `size` 个像素。内容太长抛 `limit`。 |  |
| `vision.showCode(text, size?)` | 同上，给 `<Image src>` 直接显示，不写进硬盘。密钥这类内容用它。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `screen.pick()` | 框一块。要 `screen.capture`。 | **`screen.capture`** |
| `screen.access()` | 系统让不让 Atlas 录屏。没让的话，换窗口的面板里只有图标，没有小图。Windows 上总是 `true`。 |  |
| `screen.allow()` | 请系统问用户，让不让 Atlas 录屏。返回现在让不让；用户打开以后要重新打开 Atlas 才算。只有用户刚用过这个工具才行。Windows 上不问，总是 `true`。 |  |
| `screen.pickColor()` | 取一个颜色，写成 `color(display-p3 …)`。只给颜色不给画面，不用权限。 |  |
| `screen.measure({ unit }?)` | 用户在定住的屏幕上量间距、框大小，能连着量几段，按 `P` 换单位。画面不给工具，只给量出来的。 要 `screen.capture`。 | **`screen.capture`** |
| `screen.guides(options, onEnd?)` | 在指针所在的屏上画一个比例框，框外压暗；鼠标穿得过去，截屏录屏里没有它（Windows 10 2004 以前的录得到）。用 `set` 换样子。要 `overlay`。 | `overlay` |
| `screen.zoom(onClose?)` | 定住屏幕，用户自己放大、在上面画，按 `Esc` 收起。画面不给工具。`onClose` 没有 `why` 就是用户收起的。要 `screen.capture`。 | **`screen.capture`** |
| `screen.shot(options?)` | 拍一张，`Held` 由 Atlas 拿着，要留着用 `keep`。Atlas 自己的窗口不拍进去（Windows 上只有录屏标记做得到）。要 `screen.capture`。 | **`screen.capture`** |
| `screen.scroll({ area }?)` | 滚动截图：用户框一块，再往下滚（也能点“自动滚”），拼成一张长图；不要了是 `null`。顶栏、侧栏这些不跟着滚的只留一份。 已经知道是哪块的写 `area`，就不用再框；长和宽都不到 60 点的抛 `failed: area`。只有用户刚用过这个工具才行。要 `screen.capture`。 | **`screen.capture`** |
| `screen.record(options, { onState }?)` | 录屏，存成 MP4，长边最多 3840。录的时候那块屏的角上一直有一个标记：哪个工具在录、录了多久、“停止”。工具关不掉也挪不走它，录像里没有它（Windows 10 2004 以前的录得到）。 边录边写进硬盘，断电、Atlas 关了、程序崩了，用 `recover` 找回，最多少最后几秒。录屏单独在一个程序里做，别的工具出错不影响它。 太小的一块抛 `failed: area`，盘快满了抛 `limit: disk`。要 `screen.capture`，录声音另要 `audio.system`、`microphone`。 | **`files.write:文件夹`**、**`screen.capture`** |
| `screen.recover({ folder })` | 上次没录完的存好，返回存在哪；没有是空的。只找这个工具自己录在这个文件夹里的。工具打开时叫一次，录到一半断了也叫一次。要 `screen.capture`。 | **`files.write:文件夹`**、**`screen.capture`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `audio.mics()` | 有哪些麦克风。 |  |
| `audio.apps()` | 正在用声音的应用，`playing` 是真的在出声。要 `apps.read`。 | `apps.read` |
| `audio.allowMic()` | 先把麦克风的权限要好，用户和系统都答应了才是 `true`。Windows 上系统不问，只看设置里的开关。要 `microphone`。 | **`microphone`** |
| `audio.record(options)` | 录音。边录边写进硬盘，断电、Atlas 关了、程序崩了，已经录的都在，下次用 `recover` 找回。 录音单独在一个程序里做，别的工具出错不影响它。 | **`files.write:文件夹`** |
| `audio.recover(to)` | 上次没录完的存好，返回存在哪；没有是空的。工具打开时叫一次，录到一半断了也叫一次。 | **`files.write:文件夹`** |
| `audio.levels(from, heard, { mic, onEnd }?)` | 一直说有多响，一秒二十次：左右声道的真峰值和平均，分贝，最小 -90。不留声音。返回停下用的。 |  |
| `audio.onDevices(heard, rules?, { onLock, onEnd }?)` | 设备有变化就说一遍，开着的时候照 `rules` 换。`onLock` 是用户亲手换了麦克风，固定的跟着换了。 | `audio.control` |
| `audio.setDevice(way, id, { use, volume, mute })` | 换成用它、调音量（0 到 1）、静音。 | `audio.control` |
| `audio.volume()` | 现在这个喇叭的音量，百分之几；调不了的（多半是显示器）是 `null`。要 `audio.control`。 | `audio.control` |
| `audio.setVolume(percent)` | 调这个喇叭的音量，0 到 100；返回真的调到了多少。调不了会报错。要 `audio.control`。 | `audio.control` |
| `audio.muteMics()` | 全部麦克风一起静音；已经都静音了就全部打开。`some` 是有的设备不让关。 | `audio.control` |
| `audio.mixer(heard, { wants, looking }?, onEnd?)` | 每个应用各自的音量。没写进 `wants` 的完全不碰；工具停了，声音马上还原。 `looking` 是用户正看着：看着的时候才勤快地查谁在出声。`old` 是系统太旧，看不到。 | **`audio.mix`** |
| `audio.openSettings()` | 打开系统设置里“麦克风”那一页。只有用户刚用过这个工具才行。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `speech.say(what, options?)` | 念出来，用系统自带的声音。一个工具同时只念一段，再叫就换掉前一段。 念完了才答；`stop()` 马上停。要一句一句跳、换快慢，就停掉再从那一句念起。 |  |
| `speech.languages()` | 能听懂的语言，名字跟着用户的语言。 |  |
| `speech.ready({ language, text })` | 准备得怎么样了，只问，不下载、不弹窗。没写 `language` 就看 `text` 是哪种。`pack` 是识别包，`mic` 是系统许没许麦克风，`ask` 是还没问过。 |  |
| `speech.fetch(language, options?)` | 下载识别包。 |  |
| `speech.listen(options)` | 听。给 `from` 是边听边给字，要 `microphone` 或 `audio.system`；给 `file` 是听完一个声音或视频文件，要能读它。 单独在一个程序里做，别的工具出错不影响它。 | **`files.read:文件夹`** |
| `speech.dictate(look, options)` | 语音输入：按住一个键说，松开就打到光标处，按键和识别都在本机当场做。密码框里不听；说话时换了应用就不打，放进剪贴板。 工具只收到说完的话。要 `microphone` 和 `text.insert`，叫它就停。 Windows 上没下载过识别包时不会自己下载，开始说时给 `onTrouble`；先看 `speech.ready`，让用户点了再用 `speech.fetch` 下载。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `language.translate(texts, options)` | 翻译，和 `texts` 一一对应，没有字的几段照原样。Mac 上要 macOS 15。`stop()` 停下，已经给的还在。 没成的 `detail`：`translate.unknown` 不知道原文是哪种，`translate.same` 两边一样，`translate.pair` 系统不会翻，`translate.download` 要先下载。 |  |
| `language.detect(text)` | 是哪种语言，例如 `zh-Hans`、`en`；认不出是 `null`。 |  |
| `language.sentences(text)` | 切成一句一句，给 `speech.say`。PDF 里断开的行接上，网址念成“链接”，中文里夹着的整句英文用英文的声音。 |  |
| `language.define(word)` | 系统词典里的释义，一整段没有换行；没有这个词是 `null`。 |  |
| `language.look(word)` | 在“词典”里打开这个词。只有用户刚用过这个工具才行。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `sounds.names()` | 有哪些，例如 `Glass`；Windows 上是另一批，例如 `Windows Notify`。 |  |
| `sounds.play(name, { quiet }?)` | 响一下。`system` 是用户自己选的那个；`quiet` 是开着专注模式就不响。返回响了没有。Mac 上等响完才答，Windows 上开始响就答。 |  |
| `sounds.keys(options, onEnd?)` | 打字时有声音，按住不放只响一声。全电脑同时只有一份，后来的工具换掉先来的，先来的 `onEnd` 收到 `failed:replaced`。 系统要给“辅助功能”权限，没给会带用户去开，开了自己接上。文件打不开也从 `onEnd` 说，用 `why` 写成话。 | **`files.read:文件夹`**、**`input.sound`** |

前三样要 `media.control`；处理文件的不用权限，只动工具已经能读的，都在本机做。Windows 上 HEVC 视频要用户装微软商店里的扩展，没装抛 `failed: needsCodec`。

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `media.onNow(heard, onEnd?)` | 正在放什么；换歌、暂停了就说，一开始先说一次。 | **`media.control`** |
| `media.press(what)` | 替用户按：播放和暂停、下一首、上一首。 | **`media.control`** |
| `media.seek(at)` | 跳到第几秒。 | **`media.control`** |
| `media.info(from)` | 多长、多大、有没有声音。没有画面的没有 `width`。 | **`files.read:文件夹`** |
| `media.convert(from, options)` | 视频压小成 MP4、只留声音、剪一段做成动图，放在旁边。一次只做一个，多的排队。压 MP4 没变小就不写，返回 `null`。 | **`files.read:文件夹`** |
| `media.guess(from, look)` | 做成动图大约多大、几帧，和第一帧的样子（给 `<Image src>`）。 | **`files.read:文件夹`** |
| `media.clean(from, options?)` | 去掉噪声只留人声，录音和视频都行，视频的画面一点不动。放在旁边。 | **`files.read:文件夹`** |
| `media.compare(from, noise, ready, onEnd?)` | 试听 12 秒，反复放；准备好了叫 `ready`。用 `set({ which: 0 })` 换成原来的，1 是去噪的，两边对得上。叫返回的就停。 | **`files.read:文件夹`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `keep(held, to)` | 存成文件，返回真正存在哪：有同名的会加编号。写完整的位置要能写那个文件夹； `beside` 是放在用户亲手交来的文件旁边，名字后面加 `add`，这样不用另要权限。 | **`files.read:文件夹`** |
| `release(...all)` | 不用了。不叫也行，工具停下时会清；一次做很多张时叫一下，少占硬盘。 |  |

## 上网和密钥

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `net.send(url, request?)` | 发一个请求，收文字，最多 8 MB。跳到别家时密钥不带过去。 | `network:网站` |
| `net.upload(url, from, options?)` | 传一个文件，多大都行：有进度，能 `stop()`。`from` 是路径（用户选过的，或者有文件夹权限的），或者直接给内容，`bytes` 是 base64。不跟跳转。 | **`files.read:文件夹`**、`network:网站` |
| `net.download(url, to, options?)` | 下载一个文件，多大都行：有进度，能 `stop()`。没下完的是旁边的 `.part`，断了自己接着下；停了、Atlas 关了，再调用一次同样的网址和 `to` 就接着下。 要 `to` 那里的写权限。跳转以后的网站也要是能去的。同名的不盖掉，返回真正放在哪。 | **`files.write:文件夹`**、`network:网站` |
| `net.page(url, options?)` | 抓一个网页，自动认 GBK 这类老编码，最多 8 MB。`as: "feed"` 读订阅源，`as: "article"` 取正文。不是 200 就抛错。 | `network:网站` |
| `net.onCheck(heard, onEnd?)` | 网络好不好，四秒量一次：信号、到路由器、到外面。 | `system.read` |
| `net.speed()` | 测速，最多 15 秒：Mac 用系统自带的，Windows 连苹果的测速服务器。能 `stop()`。快的网会用掉几百兆甚至上 GB，只有用户刚用过这个工具才行。 | `system.read` |
| `net.onUsage(heard, onEnd?)` | 每个应用用了多少网，五秒说一次。只有 Mac。 | `system.read` |
| `net.hosts(app)` | 这个应用现在连着哪些地址，`app` 是 `onUsage` 里的名字。 | `system.read` |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `signIn.start(name, options)` | 开始登录，等用户在浏览器里弄完，最多五分钟；`stop()` 不等了。`scope` 是网站说给了哪些权限。只有用户刚用过这个工具才行。 没成的 `detail`：`signIn.refused` 用户没同意，`signIn.late` 等太久，`signIn.port` 端口被占了，`signIn.lost` 网站没给令牌。 以后发请求这样写：`headers: { Authorization: { secret: name, before: "Bearer " } }`。快过期时 Atlas 自己换新；换不了的抛 `denied`、`detail` 是 `signIn`，要重新登录。 | `network:网站` |
| `signIn.has(name)` | 登录过没有。 |  |
| `signIn.end(name)` | 退出：把令牌删掉。网站那边的授权要用户自己去取消。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `share.open(news, { address }?)` | 打开网页。`address` 是用哪个地址，不写挑最像的。用完要 `close()`。 | **`files.read:文件夹`**、**`network.share`** |

密钥。只能放，不能读：用的时候在 `net` 的请求里写名字，由 Atlas 填，只填给 `for` 写的那一家。 不进数据库、备份和同步。换了地址要让用户重填。

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `secrets.set(name, value, { for })` | `for` 是用在哪个地址；写的是 `https://` 就不会在没加密的连接上发。同名的盖掉。 |  |
| `secrets.has(name, { for }?)` | 存过没有；写了 `for`，还要是给这一家的。 |  |
| `secrets.remove(name)` | 丢掉这个密钥。 |  |
| `secrets.answer(name, { for, salt, challenge })` | OBS 那种登录：对方给两段随机的字，用密码算出答案，密码不出来。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `rates.now()` | 现在的汇率。最多 6 小时下载一次，所以可以常问；连不上时给上次的，最久等 20 秒。从没拿到过是 `null`。 | `rates.read` |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `allowAddress(url)` | 让 `net` 能去用户自己填的地址，例如自建的服务器；已经加过的不再问。要 `network.custom`。工具自己用 `fetch` 去的，用 `addAddress`。 | `network.custom` |
| `addAddress(url)` | 连用户自己填的地址，例如自建服务器。第一次会问用户，答应以后工具会重新启动。要 `network.custom`。 | `network.custom` |
| `openLink(url)` | 用浏览器打开网址，也收 `mailto:` 和 App Store 的 `macappstore://`。要 `links.open`，只有用户刚用过这个工具才行。 | `links.open` |
| `probe(host, port, seconds?)` | 一个端口通不通，最多等 `seconds` 秒。 | **`network.any`** |

## 命令和脚本

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `shell.run(run, values?, options?)` | 跑清单 `runs` 里的一条，`values` 是要填的空。要 `shell:命令`。没装这个命令抛 `gone`。 | **`shell:命令`** |
| `shell.has(run)` | 清单 `runs` 里这一条的命令装在哪；没装是 `null`。 | **`shell:命令`** |
| `shell.script(script, options?)` | 跑用户自己的脚本，能做用户能做的任何事。要 `shell.script`；是文件的，还要能读它。 | **`files.read:文件夹`**、**`shell.script`** |
| `shell.env()` | 新开一个终端会有的环境变量。Mac 上要把启动文件跑一遍，可能要一两秒。要 `shell.env`，下面几个也是。 | **`shell.env`** |
| `shell.setEnv(change)` | 只写自己的那一段，先试跑、先备份。新开的终端才生效。 | **`shell.env`** |
| `shell.showEnv(name)` | 像密钥的，由 Atlas 在自己的小窗里给用户看。工具拿不到。 | **`shell.env`** |
| `shell.copyEnv(name)` | 由 Atlas 放进剪贴板，剪贴板历史不记。 | **`shell.env`** |

用户在“快捷指令”里做好的。只有 Mac。要 `shortcuts.run`。

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `shortcuts.list()` | 全部列出来，照“快捷指令”里的顺序。 | **`shortcuts.run`** |
| `shortcuts.run(id, { text, files, seconds }?)` | 跑一个，可以交给它一段字或者几个文件。它给的是字才有 `text`。没有这个了抛 `gone`。 | **`files.read:文件夹`**、**`shortcuts.run`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `program.run(name, args?, options?)` | 跑一次，等它做完。 | **`program`** |
| `program.json(name, args?, options?)` | 跑一次，结果是 JSON。没成功就抛错，内容是它写在标准错误里的话。 |  |
| `program.start(name, args, { message, end, keep, first })` | 一直开着，每行一个 JSON。`keep` 是意外退出就重新启动，一分钟内最多三次。重启后的程序什么都不记得：`first` 是每次启动先对它说的，例如现在的设置。 | **`program`** |

## 应用和进程

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `apps.inTerminal(place)` | 用户是不是正看着它：`tab` 是，`app` 是只知道那个终端在最前，空的是没在看。不弹窗。要 `apps.terminal`。 | **`apps.terminal`** |
| `apps.focusTerminal(place)` | 切到它在的标签页。`tab` 是 `false` 时只打开了应用，分不清是哪个标签。Mac 第一次会问用户准不准控制那个终端。要 `apps.terminal`。 | **`apps.terminal`** |
| `apps.running({ icons, all, mayQuit }?)` | 有窗口的应用。`icons` 是图标边长，`all` 连只在菜单栏里的也算（Windows 上没有这种），`mayQuit` 只要能请它退出的（不算访达和 Atlas），按名字排。 | `apps.read` |
| `apps.onChange(heard)` | 换了最前面的、开了、退了。一开始先说一次最前面的是谁。 | `apps.read` |
| `apps.open(id, { quiet }?)` | 打开，已经开着的切到最前。给编号，或者应用的位置。`quiet` 是在后面打开，不抢用户正在用的窗口，只收编号。 | `apps.open` |
| `apps.all()` | 给用户挑应用用的：装了的全部，连系统自带的，正在运行的排前面。 | `apps.read` |
| `apps.installed()` | 自己装了哪些，马上就回来。大小和图标慢，用 `details`。Windows 上的 `path` 不一定是文件，只能再交给这里的函数。 | `apps.read` |
| `apps.details(paths, { icon, size }, heard)` | 一个个量大小、画图标（`icon` 是边长），好一批说一批。 | `apps.read` |
| `apps.info(path)` | 一个应用的编号、版本、谁签的名。 | `apps.read` |
| `apps.updates({ start, found })` | 有没有新版本，一批一批说；先说一共问几个、有没有装 Homebrew。只问，不装。要 `apps.updates`。Windows 上问 `winget`，没装抛 `unsupported: winget`；对不上哪个应用的，`path` 写成 `winget:编号`。 | **`apps.updates`** |
| `apps.leftovers(app, { list }?)` | 它和它留下的东西，每一项写明凭什么。`list` 是先下载 Homebrew 的公开清单，认得更准，只有 Mac 有。Windows 上还找注册表项。要 `apps.remove`，下面两个也是。 | **`apps.remove`** |
| `apps.remove(app, paths, heard?)` | 移到废纸篓，开着就先请它退出；`paths` 只能是 `leftovers` 找出来的，只写应用自己不用先找。返回应用是不是没了。 Windows 上，应用自己由它自带的卸载程序卸，等用户点完，放不回去；没卸掉的话别的都不动。 它留下的文件进回收站，注册表项先导出一份再删，这些能放回去。装它的文件夹和快捷方式要和应用一起写；要管理员的动不了。 | **`apps.remove`** |
| `apps.putBack(id)` | 放回原来的地方：放回几项、几项不在废纸篓里了、几项原处有了新的、几项没动成。Windows 上只放回应用留下的，应用要重新装。 | **`apps.remove`** |
| `apps.removed()` | 这个工具卸过、还能放回东西的，新的在前。要 `apps.read`。 | `apps.read` |
| `apps.verify(path)` | 签名和公证都对就给出是谁做的，不对就抛错，写明为什么。从这里到 `install` 都只有 Mac。 | `apps.read` |
| `apps.mount(path)` | 打开一个 `.dmg`，不弹窗；已经接着的，给它挂在哪也行。要 `apps.install`，下面两个也是。 | **`apps.install`** |
| `apps.onImage(heard, onEnd?)` | 用户打开了一个安装包就说一次，以前打开的不说。平时不占什么。 | **`apps.install`** |
| `apps.eject(place, { trash }?)` | 推出安装包，`trash` 是顺便把文件移到废纸篓。返回推出了没有。 | **`apps.install`** |
| `apps.install(from)` | 把一个应用放进“应用程序”；装着旧版的换成新的，旧的进废纸篓。Atlas 先验签名和公证，开发者要和旧的是同一个，不对就不装。 | **`apps.install`** |
| `apps.quit(what, { force }?)` | 请它退出，最多等五秒，返回退了没有。没保存的由应用自己问。Windows 上窗口都关了就算退了。   一次请几个，认准 `running` 给的那一个（进程号会给别的程序重用）。返回还没退的。 | **`apps.control`** |
| `apps.hideOthers()` | 除了最前面的，都藏起来，Windows 上是最小化。要 `apps.control`。 | **`apps.control`** |
| `apps.hide(id)` | 藏起这个应用，写编号；Windows 上是最小化。没开着是 `false`。要 `apps.control`。 | **`apps.control`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `processes.list({ near, named, folders }?)` | 正在运行的程序和谁开了谁。命令行里可能有密钥，所以不给。 `near` 是只要这几个、它们上面的每一级和直接开的那些；`named` 是名字里有这个词的；都不写是全部，有好几百个。 `folders` 连在哪个文件夹里运行也要。 | `processes.read` |
| `processes.ports()` | 谁在监听端口。 | `processes.read` |
| `processes.end({ pid, started }, force?)` | 先客气地说，最多等三秒；还在就是 `false`，可以再用 `force`。 | **`processes.end`** |
| `processes.quit` | 请它退出，最多等三秒，还在就是 `false`。写了 `app` 是退整个应用，和按 ⌘Q 一样。系统和 Atlas 的不给动。 |  |
| `processes.slow(all, on)` | 让这几个进程让着别的程序跑，或者放回来；它们自己退了也就没了。返回动了几个。要 `processes.end`。 | **`processes.end`** |

## 这台电脑

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `system.about()` | 哪个系统、哪一版、哪种处理器。 |  |
| `system.guide(what)` | 打开系统设置里的一页，让用户给 Atlas 权限：`disk` 是“完全磁盘访问权限”；`calendar`、`reminders` 是那两页；`shortcut` 是在“快捷指令”里新建一个。只有用户刚用过这个工具才行。 |  |
| `system.stage({ icons, focus }, onEnd?)` | 演示时藏起桌面图标、打开勿扰。先记下来再改，只还原改过的：工具停了、能力程序崩了、断电了，Atlas 都会还原。 用户本来就藏着图标是 `iconsAlready`；没设好快捷指令是 `focusSetup`，见 `stageReady`。Windows 不让程序开关勿扰，总是 `focusSetup`。要 `system.stage`。 | **`system.stage`** |
| `system.stageReady()` | 开、关勿扰的两个快捷指令建好没有：名字是“Atlas 勿扰开”“Atlas 勿扰关”，或者 “Atlas Focus On”“Atlas Focus Off”。Windows 上都是 `false`。 | **`system.stage`** |
| `system.connected()` | 接着哪些显示器、连着哪个网络、有哪些出声音的设备。要 `system.read`。 | `system.read` |
| `system.onConnected(heard, onEnd?)` | 上面几样有变化就说一次全部，一开始先说一次。 | `system.read` |
| `system.onWake(heard, onEnd?)` | 用户回来了：睡醒或者解锁，锁着的等解锁，连着来的只说一次。 |  |
| `system.wallpaper()` | 每块屏幕的墙纸在哪。动态的、每天换的，换掉就回不去，所以是 `null`；Windows 上的幻灯片、聚焦、纯色也是。要 `system.switches`，下面一个也是。 | **`system.switches`** |
| `system.setWallpaper(paths)` | 换墙纸。屏幕比图多时，多出来的用第一张。 | **`system.switches`** |
| `system.idle()` | 多少秒没碰键盘和鼠标。 |  |
| `system.busy()` | 现在不该打断：在开会或录音、在看视频或演示、在全屏。都不是就是 `null`。Windows 上“在看视频”是推断的：最前面的应用在出声音，又有程序不让屏幕变黑。 |  |
| `system.focus()` | 开着专注模式没有。看不到是 `null`：Mac 上要给 Atlas“完全磁盘访问权限”，Windows 要 11。 |  |
| `system.battery()` | 没有电池是 `null`。 |  |
| `system.onBattery(heard)` | 电量、插拔电源有变化就说，一开始先说一次。返回停下用的。 |  |
| `system.awake({ screen }?, onEnd?)` | 别睡，返回放开用的。工具停了会自动放开。`onEnd` 是没办法接着保持了。 | `system.awake` |
| `system.onPorts(heard, onEnd?)` | 插拔时说一次全部接口。Windows 上没有。 | `system.read` |
| `system.onSensors(heard, onEnd?)` | 谁在用麦克风、摄像头、录屏、定位；变了就说一次全部，Windows 上一开始也先说一次。Windows 上录屏看不全，用老办法录的看不到。 | `system.read` |
| `system.power` | 都要 `system.power`。后三样只有用户刚用过这个工具才行；没保存的内容由各个应用自己问。 | **`system.power`** |
| `system.volumes()` | 能推出的磁盘，不算启动盘。要 `system.disks`，下面两个也是。 | **`system.disks`** |
| `system.onVolumes(heard, onEnd?)` | 接上、推出、改名时说一次全部，一开始先说一次。 | **`system.disks`** |
| `system.eject(paths?)` | 推出这几块，不写就是全部。一块推不出来不影响别的。 | **`system.disks`** |
| `system.switches()` | 系统的开关和真实的状态，这台电脑上没有的不列；两边有的不一样。要 `system.switches`。 | **`system.switches`** |
| `system.setSwitch(id, on?)` | 不写 `on` 就换成相反的。返回改完以后真实的状态。 | **`system.switches`** |
| `system.pages()` | 系统设置有哪些页、哪些小项，按工具的语言。 |  |
| `system.openPage(id, anchor?)` | 打开系统设置的一页，`anchor` 是里面的哪一项。只有用户刚用过这个工具才行。 |  |
| `system.trashCount()` | 废纸篓里有几项。要 `system.trash`；Mac 上第一次系统会问用户准不准控制访达。 | **`system.trash`** |
| `system.emptyTrash()` | 永久删掉废纸篓里的全部，先问用户。只有用户刚用过这个工具才行。 | **`system.trash`** |
| `system.stats(kinds, { every, slower }, heard, onEnd?)` | 一直听电脑现在怎样，返回停下用的。`every` 是几秒一次，最快 1；`slower` 是其中几样不用那么勤，几秒才重读一次。 几个工具同时听只量一份。屏幕黑着、锁着、半天没人碰时，Atlas 会自己放慢，也不列程序。 | `system.read` |
| `system.kinds()` | 这台电脑读得到哪几样，例如台式机没有 `battery`。 | `system.read` |
| `system.batteryHealth()` | 电池还剩多少容量，和系统说的状态：`normal` 或 `service`。没有电池是空的。读一次要一会儿，别常读。 | `system.read` |
| `system.devices()` | 蓝牙的耳机、键盘、鼠标还剩多少电，最多等 6 秒。第一次用时系统会问能不能用蓝牙。 | `system.read` |
| `system.proxy()` | 系统现在用的代理。Windows 上管的是全部网络，VPN 和拨号自己的不动；`skip` 会换成星号写法。 | **`system.proxy`** |
| `system.setProxy({ host, http, socks, pac, skip })` | 换成这样；空的 `{}` 是全部关掉。公司管着的电脑会要管理员密码。 | **`system.proxy`** |
| `system.hosts()` | Hosts 现在的内容，和有哪些备份。 | **`system.hosts`** |
| `system.setHosts({ name, text }, base?)` | 只换工具自己那一段，先备份，再请系统要密码。`base` 不写就保留原文。 | **`system.hosts`** |
| `system.restoreHosts(name)` | 换回这一份备份，`name` 是 `hosts` 给的。 | **`system.hosts`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `displays.list()` | 接着哪几块，各自现在怎样。要去问显示器，慢的要几秒。 | `displays.control` |
| `displays.set(key, values)` | 调一块屏，真的写进去了才答，返回现在的样子。拖滑块用 `open` 给的 `adjust`。亮度、对比度、音量工具停了也留着，压暗不留。 | `displays.control` |
| `displays.onChanged(heard, onEnd?)` | 一开始说一遍，接上、拔掉、别处调过时再说。返回停下用的。 | `displays.control` |
| `displays.open(options?, on?)` | 一直管着：记住的、按键、跟着变，和拖滑块。都不写就只是看着，一样能 `adjust`。 | `displays.control` |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `input.sources()` | 能换的有哪些。 | `input.sources` |
| `input.use(id, { in }?)` | 换成这个。`in` 是只在这个应用还在最前面时才换，走开了返回 `null`。 `changed` 是真的换了，本来就是它的话是 `false`；`ok` 是 `false` 就是系统没换成。 | `input.sources` |
| `input.onSource(heard)` | 换了就说，一开始先说一次现在的。 | `input.sources` |
| `input.show(look, { ready, end }?)` | 把用户按的键画在屏幕上，输密码时不画。按了什么不告诉工具。用 `set` 换样子。 系统还没给 Atlas“辅助功能”权限时会带用户去开，开了就接着；`ready` 是第一次能用了。 | **`input.show`** |
| `input.rules(rules, on?)` | 登记一批按键规则，对得上的第一条算。要 `input.keyboard`；有鼠标键的要 `input.mouse`。返回停下用的，要改就停下再登记。 `rule` 说哪一条到了；`hold` 的松开时再说一次，`up` 是 `true`。用户在输密码时全部停下，按 ⌃⌥⌘⎋ 马上停掉你的全部规则，这两条谁也改不了。 |  |
| `input.keyboard(options, on?)` | 大写锁定当别的键、滤重复的字、访达里的键，开了哪样才听哪样。一个工具只有一份，用 `set` 换。`key` 是按住大写锁定按了 `caps.keys` 里的哪个。 | **`input.keyboard`** |
| `input.fnKeys()` | 最上面一排是不是 F1 到 F12；`false` 是调亮度和音量。要 `input.keyboard`，下面一个也是，都只有 Mac。 | **`input.keyboard`** |
| `input.setFnKeys(on)` | 换最上面一排的作用，和系统设置里改一样，工具停了也不还原。返回改完以后的。 | **`input.keyboard`** |
| `input.mouse(options, on?)` | 普通鼠标的键、滚轮、指针速度，要哪样才听哪样；触控板和妙控鼠标不受影响。一个工具只有一份，用 `set` 换。`button` 是按了 `tell` 的哪个键，`learned` 是用户按了哪个新键。 | **`input.mouse`** |
| `input.mice()` | 接着哪几只普通鼠标。`key` 拔了再插也不变。要 `input.mouse`。 | **`input.mouse`** |
| `input.lock({ seconds }?)` | 擦键盘用：屏幕变黑，键盘和触控板的输入全吃掉。到 `seconds` 秒（10 到 600，默认 60）、用户按住鼠标键 3 秒、`stop()`、工具停了都会解开，解开了才算做完。 要 `input.lock`，只有用户刚用过这个工具才行。Windows 上拦不住 Ctrl+Alt+Del、Win+L 和电源键。 | **`input.lock`** |

## 窗口和屏幕上的东西

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `windows.switcher(options, onEnd?)` | 按住 `⌥` 或 `⌘` 按 Tab 换窗口：列窗口、小图、打字筛选、关掉，都由 Atlas 做。窗口叫什么、用户打了什么都不告诉工具，还记得上次打这几个字选了谁。 叫它就停，`set` 换设置。系统没给“辅助功能”权限时会带用户去开，开了就接着。小图要系统让 Atlas 录屏，见 `screen.access`。 要 `windows.switcher`，同时只有一份。Windows 上最前面是管理员身份的窗口时，出来的是系统自己的。 | **`windows.switcher`** |
| `windows.dock(options, onEnd?)` | 鼠标停在程序坞图标上列出它的窗口、再点一次就隐藏，两样各自开。指着谁不告诉工具。叫它就停，`set` 换设置。要 `windows.dock`，只有 Mac。 | **`windows.dock`** |
| `windows.all({ ignore, away, bare }?)` | 列一次全部窗口，最近用过的在前，给自己画单子用。最多等 1.5 秒，没回话的应用先跳过。要 `windows.control`。 | **`windows.control`** |
| `windows.go(id)` | 切到 `all` 里的一个，在别的桌面就换过去。先收起自己的面板。要 `windows.control`。 | **`windows.control`** |
| `windows.close(id)` | 关掉 `all` 里的一个。没存的应用会自己问；别的桌面上的关不了，抛错。要 `windows.control`。 | **`windows.control`** |
| `windows.front()` | 用户正在用的窗口。 | **`windows.control`** |
| `windows.move(id, to)` | 挪一个窗口。 | **`windows.control`** |
| `windows.list()` | 所有屏幕上能看到的普通窗口。 | **`windows.control`** |
| `windows.screens()` | 接着的屏幕，顺序和 `front().screens` 一样。`id` 拔了再插也不变。 | **`windows.control`** |
| `windows.onScreens(done)` | 屏幕插拔、换了排列，停下来 2 秒以后说一次。先叫过一次 `screens` 才会来。 | **`windows.control`** |
| `windows.open(app)` | 按应用的编号在后台打开，不抢到前面；已经开着就什么都不做。没装返回 `false`。Windows 上总是 `false`。 | **`windows.control`** |
| `windows.icons(apps)` | 应用的图标，能直接当图片地址用。没找到的不在里面。 | **`windows.control`** |
| `windows.fullScreen(id)` | 进入或退出全屏。 | **`windows.control`** |
| `windows.raise(id)` | 放到最前面。 | **`windows.control`** |
| `windows.minimize(id)` | 最小化。 | **`windows.control`** |
| `windows.onTop(id, on?)` | 一直浮在别的窗口上面；不写 `on` 就换成相反的。返回现在是不是。只有 Windows 有。 | **`windows.control`** |
| `windows.stash(id, left?)` | 收到屏幕边外，只露一条；已经收起的就放回来。不写 `left` 就收到近的那边。 | **`windows.control`** |
| `windows.unstash()` | 全部放回来，返回放回了几个。 | **`windows.control`** |
| `windows.grid(area, columns, rows)` | 在 `area` 里画出格子让用户拖一块，返回占 `area` 的比例；没选是 `null`。 | **`windows.control`** |
| `windows.assist(id, area)` | 在 `area` 里列出同一块屏上的其他窗口（不算 `id`），返回用户选的；没选是 `null`。 | **`windows.control`** |
| `windows.snap(rules)` | 拖到屏幕边缘时贴靠。Atlas 画预览、移动，结果交给 `onSnapped`。 | **`windows.control`** |
| `windows.onSnapped(done)` | 用户拖着窗口贴了边，放到了哪。 |  |
| `windows.onHold(done)` | `snap` 里写了 `hold` 才有：按住 `⌃⌥` 0.8 秒没动是 `true`，松开、动了指针、按了别的键是 `false`。 |  |
| `windows.status()` | `systemSnap` 是 macOS 自己的贴靠开着没有；开着时 Atlas 的不动。 | **`windows.control`** |
| `windows.openTiling()` | 打开系统设置里管贴靠的那一页。 | **`windows.control`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `spaces.list()` | 鼠标所在的那块屏上有哪几个。 | **`windows.control`** |
| `spaces.go(to)` | 切过去，几乎没有动画，到了才答，返回切完的样子。写 `id`，或者 `left`、`right` 旁边的、`back` 上一个；到头了、已经在那里就不动。 系统要给“辅助功能”权限。切不动会退回系统自己的快捷键，用户把它关了就抛 `failed`。 | **`windows.control`** |
| `spaces.onChanged(heard, onEnd?)` | 一开始说一遍，切了、多了、少了再说。返回停下用的。 | **`windows.control`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `overlay.open(view, options)` | 在屏幕上放一块自己画的，不抢键盘。返回的能换地方、能关。 | `overlay` |
| `overlay.hint(text, { at, size, seconds }?)` | 一小条提示，不收点击，过一会儿自己没。再说一句就换掉上一句，不会叠起来。 | `overlay` |
| `overlay.dim(dark, onEnd?)` | 只让最前面的窗口亮着，别的压暗；`dark` 是 0 到 1。返回关掉用的。 | `overlay` |
| `overlay.pointer(look, onEnd?)` | 指针边上一圈光、点一下荡开一圈、指针以外压暗。由 Atlas 跟着指针画，不经过脚本。用 `set` 换样子。 | `overlay` |
| `overlay.shortcuts(options, onEnd?)` | 按住 `⌘`（Windows 上是 `Ctrl`）等一下，列出当前应用和系统的全部快捷键，点一条就执行。用户按了什么、菜单里有什么都不告诉工具。 叫它就停，`set` 换设置。系统没给“辅助功能”权限时会带用户去开。要 `overlay.shortcuts`，同时只有一份。 | **`overlay.shortcuts`** |
| `overlay.draw(onClose?)` | 盖一层，用户直接在屏幕上画，按 `Esc` 收起，什么都不存。`onClose` 没有 `why` 就是用户收起的。要 `overlay.cover`，只有用户刚用过这个工具才行。 | `overlay.cover` |
| `overlay.wall(pick, { battery, onProblem }?, onEnd?)` | 桌面最底层放网页或视频，图标还在上面。`pick` 说每块屏放什么，插拔屏幕时会再问一次。返回关掉用的。 `battery` 是用电池时停住；被窗口整个盖住时总会停。`onProblem` 是网页打不开或视频放不了，好了给 `null`。有网页的还要 `network.any`。 | **`files.read:文件夹`**、`overlay` |
| `overlay.spot(what)` | 正在打字的光标，或者指针在哪；取不到光标给最前面的窗口。 | `overlay` |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `closePanel()` | 收起面板。 |  |

## 剪贴板和文字

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `clipboard.watch(rules)` | 开始记，或者换规则。密码管理器标了"别记"的，Atlas 不会交给工具。要 `clipboard.read`。 | **`clipboard.read`** |
| `clipboard.onChanged(done)` | 复制了新的。先用 `watch` 打开。 |  |
| `clipboard.onTooBig(done)` | 复制的太大，没有记。`size` 是多少字节。 |  |
| `clipboard.onFailed(done)` | 没有记下来，和原因。 |  |
| `clipboard.skipNext()` | 下一次复制的不记。 | **`clipboard.read`** |
| `clipboard.status()` | 系统让不让读剪贴板。 | **`clipboard.read`** |
| `clipboard.image(id, size)` | 图片缩小到最长边 `size`，返回能直接显示的地址；文件是它第一页的样子或者图标。都没有就是 `null`。 | **`clipboard.read`** |
| `clipboard.icons(apps)` | 几个应用的图标，能直接当图片地址，编号是 `Copied` 里的 `source`。找不到的不在里面。 | **`clipboard.read`** |
| `clipboard.files(id)` | 记下的一条里有哪些文件，还在不在。 | **`clipboard.read`** |
| `clipboard.text(id)` | 记下的一条的全文。 | **`clipboard.read`** |
| `clipboard.html(id)` | 记下的一条带格式的写法，没有是 `null`。 | **`clipboard.read`** |
| `clipboard.recognize(id)` | 认出图片里的文字和二维码，在本机做。只在没人用电脑时做，有人在用就返回 `null`，过会儿再试。 | **`clipboard.read`** |
| `clipboard.save(id, name)` | 让用户选位置，把图片存成文件。取消是 `null`。 | **`clipboard.read`** |
| `clipboard.current()` | 现在剪贴板里的文字。 | **`clipboard.read`** |
| `clipboard.currentImage()` | 现在剪贴板里的图片，或者复制的图片文件；没有是 `null`。要 `clipboard.read`。 | **`clipboard.read`** |
| `clipboard.drag(ids)` | 用户刚按住这几条时调用（`onTouchStart`）：指针拖出窗口，就能放进别的应用。只有 Mac 有。 | **`clipboard.read`** |
| `clipboard.forget(ids)` | 删掉存着的内容。 | **`clipboard.read`** |
| `clipboard.keepOnly(ids)` | 只留这些，别的都删。 | **`clipboard.read`** |
| `clipboard.write(content)` | 放进剪贴板。要 `clipboard.write`。 | `clipboard.write` |

粘贴队列：用户每按一次 `⌘V` 粘下一条。Atlas 在屏幕下方写还剩几条。要 `text.insert`。

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `queue.start(items, collect?)` | `collect` 是新复制的也排进来，要先 `clipboard.watch`。已经在排的会换掉。 | **`text.insert`** |
| `queue.next()` | 粘下一条，给收不到 `⌘V` 的地方用，例如开了安全输入的终端。没在排队就抛错。 | **`text.insert`** |
| `queue.stop()` | 不排了。 | **`text.insert`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `triggers.set(rules)` | 登记全部缩写，换掉上一次的。要 `text.triggers`。 | **`text.triggers`** |
| `triggers.onTriggered(done)` | 用户打完了一个缩写。3 秒内用 `expand` 给出内容；要先问用户就先 `hold`。 |  |
| `triggers.onState(done)` | 缩写能不能用：系统给没给权限、是不是在输密码。 |  |
| `triggers.hold(id)` | 等用户填完再展开，不限时间。 | **`text.triggers`** |
| `triggers.expand(id, { text, html, cursor })` | 把刚打的缩写换成 `text`，光标放在 `cursor`。用户又打了别的字就不换。 | **`text.triggers`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `selection.read()` | 用户现在选中的内容。先收起面板再读，有的应用要替用户按一次 `⌘C`，剪贴板会还原。要 `selection.read`。 | **`selection.read`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `insert(content)` | 收起面板，放进用户正在用的应用。要 `text.insert`。 `restore` 用完把剪贴板还原，`cursor` 是插入以后光标停在第几个字符。系统没让 Atlas 控制其他应用，或者插入前用户换了应用，就只放进剪贴板，返回 `copied: true`。 | **`text.insert`** |
| `copyText(text)` | 复制，然后说一声。 |  |
| `results(find)` | 给出答案，最多 6 条；算不出就给空的。在文件最外层登记。不要在这里联网。 | **`selection.read`** |

## AI 和编程助手

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `ai.ask(question, more?)` | 问一次。`more` 是陆续到的字。叫停以后已经到的还在，不算出错。要固定格式的写 `shape`，例如 `ai.ask<{ title: string }>({ shape, turns })`。 | **`ai.ask`** |
| `ai.now()` | 现在用的是哪家；一家都没接是 `null`。 | **`ai.ask`** |
| `ai.links()` | 用户接好的几家。 | **`ai.ask`** |
| `ai.models(link)` | 这一家有哪些模型。 | **`ai.ask`** |
| `ai.choose(link)` | 以后都用哪家，`null` 是跟着默认的。只在用户自己选了的时候用。 | **`ai.ask`** |
| `ai.connect(usage?)` | 打开 Atlas 的“AI”页让用户去接；`usage` 是去看还剩多少。 |  |
| `ai.changed()` | 用户换了、接了新的就加一。在 `resource` 里读它，就会跟着重读。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `agents.look(who)` | 接上没有，和会改哪个文件。 | **`agents.hooks`** |
| `agents.connect(who)` | 加上钩子，先备份。新开的会话才会用上；Codex 会问用户信不信任。 | **`agents.hooks`** |
| `agents.disconnect(who?)` | 去掉自己加的那几行，别的一个字符都不动。不写 `who` 是两家都去掉。停用工具以前要做，见 `beforeLeaving`。 |  |
| `agents.onSessions(heard, onEnd?)` | 有变化马上说一次全部，新的在前；一开始先说一次。结束了的不在里面。 | **`agents.hooks`** |
| `agents.forget(id)` | 进程已经没了，不用再列它。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `abilities(all, other?)` | 登记清单 `abilities` 里的每一项怎么做，和 `tool(…)` 写在一起，只调用一次。用了 `abilities.set` 的再给 `other`。 做的时候不算用户在用你的工具：不能弹窗、问用户、打开窗口、用 `ai.ask`，没给的权限也不会弹出来问。 |  |
| `abilities.set(all)` | 清单以外再加几项，例如用户自己的一条脚本。每次给全部，换掉上次加的；Atlas 会记住，重开不用再加。 只有用户刚用过你的工具才行，返回加上了没有。加上也还是关着的，要用户在“AI”页打开。连清单里的一共最多 12 项。 |  |

## 浏览器、信息、访达菜单

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `browser.tab()` | 最前面的浏览器正开着哪一页。最前面的不是浏览器就是 `null`；Mac 上的火狐不给问，也是。Mac 上第一次问每个浏览器时，系统会问用户准不准。要 `browser.tab`。 | **`browser.tab`** |
| `browser.bookmarks(words, options?)` | 搜书签：名字、网址、文件夹、拼音，每个词都要对上。空的给最前面一些。要 `browser.bookmarks`。 | **`browser.bookmarks`** |
| `browser.history(words, options?)` | 搜浏览历史，每个浏览器看最近 5000 条。要 `browser.history`。 | **`browser.history`** |
| `browser.open(url, name?)` | 用某个浏览器打开，没装就用默认的。`chrome://` 这类只有写了浏览器才行。要 `links.open`，只有用户刚用过这个工具才行。 | `links.open` |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `links.look()` | 现在是不是在分流，规则，和装了哪些浏览器。用户在小窗里勾了“以后都用它”，规则会多一条。 | **`links.handle`** |
| `links.save(rules)` | 换成这些规则，马上生效。 | **`links.handle`** |
| `links.handle()` | 开始分流。Mac 会问用户换不换默认浏览器；Windows 只能打开系统设置，等用户自己选。没换抛 `failed`。只有用户刚用过这个工具才行。 | **`links.handle`** |
| `links.release()` | 换回原来的浏览器。清单里写 `leave`，在 `beforeLeaving` 里叫它。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `messages.codes(minutes?)` | 过去这么多分钟里的，新的在前，最多七天。系统没让读时抛 `system`、`detail` 是 `disk`，用 `system.guide("disk")` 带用户去开。要 `messages.codes`。 | **`messages.codes`** |
| `messages.onCode(heard, onLocked?, onEnd?)` | 新来一个就说。返回停下用的。`onLocked` 是系统让不让读：一开始说一次，变了再说，给了以后自己会接着听。要 `messages.codes`。 | **`messages.codes`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `menus.list()` | 自己放着的，按编号。用户在系统设置里删掉的就不在了。 |  |
| `menus.install(items)` | 右键菜单里自己的那几项换成这些：没有的加上，变了的重写，没写在里面的去掉。返回真的放着的编号，应用没装的那条不放。 要 `menus.finder`。系统要过几秒才显示。 | **`menus.finder`** |
| `menus.clear()` | 全部去掉。不用权限。停用工具以前要做，见 `beforeLeaving`。 |  |

## 告诉用户

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `activity.set(one)` | 正在忙什么。同一个 `id` 再说一次是更新。 |  |
| `activity.end(id)` | 这件事做完了。 |  |
| `activity.onButton(handle)` | 用户按了自己哪件事上的哪个按钮。工具一加载就登记，只登记一次。 |  |
| `activity.watch(handle)` | 看所有工具正在忙什么，有变化就再说一次。要 `activity.read`。 | `activity.read` |
| `activity.outcomes(handle)` | 别的工具说"好了"或"没成"时叫一次。只知道成没成，不知道是什么事。要 `activity.read`。 | `activity.read` |
| `activity.press(one)` | 用户点了其中一个，替他打开。 | `activity.read` |
| `activity.pressButton(one, button)` | 用户按了其中一个上的按钮，交回给原来的工具。要 `activity.read`。 | `activity.read` |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `notify(notice)` | 返回有没有显示出来；系统不让发时，Atlas 会改成屏幕下方的一句话。 | `notifications` |
| `notify.close(id)` | 收回一条。 | `notifications` |

定时做事，不用一直开着：清单里写 `schedule` 权限，不写 `background`。写在 `tool(…)` 的 `start` 里，每次启动都登记一遍，原来的时间不会变。 到点时电脑睡着，醒来补一次。

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `schedule.every(id, { minutes })` | 每隔几分钟一次，最短一分钟。第一次登记时、每次打开 Atlas 时马上做一次。 | `schedule` |
| `schedule.at(id, time)` | 到那一刻做一次。已经过了的不算：那时 Atlas 没开就错过了，要补的话启动时自己看一眼。 | `schedule` |
| `schedule.cancel(id)` | 不要了。 | `schedule` |
| `schedule.on(id, run)` | 到点做什么。要等的都 `await` 完再返回：返回以后，用户又没在用，工具就停了，下次重新启动，内存里什么都不留。 最多做十五分钟。 |  |

直接用是主图标，别的用 `menuBar.icon(编号)`，用法一样。

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `menuBar.on()` | 用户把它放出来了没有。没放就不用算内容。 |  |
| `menuBar.place(on)` | 放出来或者收起来。放出来只在用户刚用过这个工具时有效，例如他点了你界面里的开关。 |  |
| `menuBar.set(content)` | 换掉图标里的内容。工具停了会回到只有图标，写了 `keep` 的除外。 |  |
| `menuBar.menu(items)` | 换掉右键菜单里自己的那一段。没事停下时留着，点了会再启动你；用户停用、工具出错了才回到清单里写的 `menu`。 |  |
| `menuBar.panel(view, { width }?)` | 左键点开的小窗，高度跟着内容走。清单里没写 `command` 的才用。 |  |
| `menuBar.open()` | 小窗开着没有。开着才需要勤快地更新。 |  |
| `menuBar.close()` | 收起小窗，例如点了里面的“打开大窗口”。 |  |
| `menuBar.onPress(run)` | 左键点了。有 `panel` 或者清单里写了 `command` 的不用。 |  |
| `menuBar.onDrag(run)` | 按住图标往下拖：`down` 是拖了多少点，`done` 是松手了。边拖边用 `set` 把会得到什么写在图标旁。只有 Mac 有。 |  |
| `menuBar.onScroll(run)` | 在图标上滚：往上是正的，一格是 1。清单 `hears` 里要有 `scroll`。 |  |
| `menuBar.onMiddle(run)` | 中键点了。清单 `hears` 里要有 `middle`。 |  |
| `menuBar.onDrop(run)` | 文件拖到图标上松手了，给的位置马上就能读。清单 `hears` 里要有 `drop`。只有 Mac 有。 |  |
| `menuBar.show()` | 拖完松手以后打开小窗，例如问一句名字。别的时候让用户自己点。 |  |
| `menuBar.onItem(run)` | 用户点了右键菜单里你写了 `id` 的一项。 |  |
| `menuBar.icon(which)` | 清单 `menuBar.more` 里写的、或者 `more` 加的一个图标。 |  |
| `menuBar.more(icons)` | 运行时加图标，例如用户挑的每样一个。给的是全部，没再列的会拿掉；放不放还是由用户定，或者用 `place`。 |  |
| `menuBar.can(what)` | 这台电脑的菜单栏做不做得到：`wide` 是图标旁能写字、排好几样，`drag` 是按住往下拖，`drop` 是收文件。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `widget.set({ rows, note, empty })` | 换掉卡片里的内容，最多显示 5 行。`note` 写在卡片右上角，`empty` 是没有内容时写的话。 |  |
| `widget.onPick(run)` | 用户点了哪一行。这时面板已经收起。在文件最外层登记，不要等读完数据。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `toast(text, failed?)` | 屏幕下方的一句话。 |  |
| `ask(text, options)` | 弹一个小窗让用户选。返回选了第几个，关掉是 `null`。 只在刚装好，或用户刚运行过命令时能用。 |  |
| `setProblem(text)` | 工具现在有什么用不了，写在它的工具卡最上面和自己的大窗口里；`null` 是好了。 |  |
| `working(text, job, cancel?)` | 等 `job` 做完。`cancel` 是用户点了取消时做什么，不写就没有取消按钮。 |  |

## 存东西

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `db.query(sql, params?)` | 一句 SQL，返回查到的行。`pinyin(文字)` 给出全拼和首字母，用来找中文。 |  |
| `db.run(steps)` | 几句一起做，要么都成，要么都不做。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `sync.follow(options)` | 开始跟着同步，在 `start` 里调用一次。 |  |
| `sync.put(items)` | 用户改了或删了这些。没开同步时什么都不做。 |  |
| `sync.forget(keys)` | 只在本机清掉的，例如到期：别的电脑不动，以后也不会再拿回来。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `setting(id)` | 一项设置现在的值。用户改了，这里跟着变。 |  |
| `changeSetting(id, value)` | 改一项设置，和用户自己改一样。只在用户点了开关之类的时候用；设置页里用 `saveSetting`，没存上会说。 |  |
| `saveSetting(id, value)` | 改一项设置，没存上就告诉用户。 |  |

## 命令和别的工具

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `commands.save(command)` | 编号相同就换掉。存不了返回 `false`，一个工具最多 100 条。 |  |
| `commands.delete(id)` | 去掉一条用 `save` 建的。 |  |
| `commands.setHotkeys(keys)` | 换掉几条命令的快捷键，例如导入别的软件的设置。Atlas 会先问用户，不答应返回 `false`。 |  |
| `commands.hotkeys()` | 这个工具的命令和它们的快捷键。 |  |
| `commands.setHotkey(id, keys)` | 用户在你的界面里录了一个键就调它，`""` 是去掉。要带 ⌘、⌥ 或 ⌃；不是官方的工具，Atlas 会先问用户。没换成返回 `false`。 |  |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `tools.can(commands)` | 这些命令里，哪些现在装着、能打开。 | `tools.open` |
| `tools.open(command, { text, files })` | 打开一条。没装是 `false`。 | `tools.open` |
| `tools.list()` | 别的工具里不用打开界面的命令，给用户挑。要 `tools.run`。 | **`tools.run`** |
| `tools.run(command)` | 运行用户挑好的一条，不打开面板。没装、停用了或者要打开界面的是 `false`。要 `tools.run`。 | **`tools.run`** |

| 写法 | 做什么 | 要的权限 |
|---|---|---|
| `openCommand(command, input?)` | 打开自己的一条命令。只在用户刚运行过命令、或刚打了缩写以后能用。 |  |
| `openWindow(command, input?)` | 打开自己的一个大窗口。用户点了工具自己的小窗（例如一直开着的桌面小条）时用它： 那时 Atlas 不知道用户刚用过这个工具，`openCommand` 会被挡下。只在用户点了以后用，不要自己弹出来。 |  |
