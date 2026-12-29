# 先补十个小缺口，再磨现有工具的手感

**先做十个：最近项目、访达小修补、网络诊断、朗读、计时器、提醒事项、最近下载、Homebrew 装卸、窗口小窗、拖文件出动作圈。** 选它们有三个理由。一，118 个现有工具里确实没有，我逐个搜过代码。二，它们都有真实使用数据，最高的“打开最近项目”在 Raycast 商店累计装了 [469,965 次](https://www.raycast.com/thomas/visual-studio-code)。三，十个里只有“访达小修补”离不开 macOS 27.3 那项很重的“系统与 App 保护覆盖”权限，其余九个不给它也能用，只是“取选中的文字”“直接粘贴”这类步骤要多按一下。

新工具之外，更划算的一半是补现有工具。最该先补的是：日历整屏提醒、录屏编辑器能播放、截图放大镜、录单个窗口、语音输入“轻点和按住共用一个键”。这几处用户每天碰到，别家已经做成习惯，我们代码里没有。

会议记录、视频下载、菜单栏整理、读 Claude 额度、替用户批准 AI 请求，这些不能直接排期，要你先拍板，见“要你拍板的九件事”。

## 怎么读这份报告

资料查于 2026-12-28，来自九份调研笔记，合起来看过一千多个候选，去重后留下这里的。所有软件都**没有安装、没有上手**，讲“手感”的地方都是照官网和说明文件写的。

**路号。** “几路提到”是说几份笔记各自列出了它：

| 路号 | 查的是哪里 |
|---|---|
| 01 | GitHub 开源项目 |
| 02 | Raycast、PopClip、uTools、Quicker、PowerToys 等插件市场 |
| 03 | 独立开发者的冷门小工具（Hacker News、Setapp、r/macapps 转存） |
| 04 | 中文社区（V2EX、少数派等） |
| 05 | 截图、录屏、剪贴板的交互 |
| 06 | 窗口、桌面、键鼠的交互 |
| 07 | AI、语音、自动化 |
| 08 | 系统、文件、开发者工具 |
| 09 | 效率、生活、无障碍、Windows 和 Linux 上的同类 |

九份笔记分工不同，又都会引到同几款名产品，所以“几路”只说明多少人从不同方向碰到它，不是投票。

**数字口径。** 下面几种数字**不能相加，也不能互相比大小**：

| 写法 | 是什么 | 偏差 |
|---|---|---|
| Raycast 装机 | 商店累计安装，不扣卸载 | 偏程序员 |
| HB | [Homebrew 近 365 天安装次数](https://formulae.brew.sh/api/analytics/cask-install/365d.json)（2025-12-28 到 2026-12-28） | 偏开发者，含重装，不含官网下载 |
| ★ | GitHub 星数，2026-12-28 | 是关注，不是使用 |
| Setapp | 会员好评率和评分人数 | 只代表它的会员 |
| HN | Hacker News 得分 | 只说明当天有人感兴趣 |
| 票 | r/macapps 月度汇总帖里的票数 | 二手，原帖打不开 |

**工作量是我的判断。** 小：一个界面加一小段原生代码。中：要新的系统能力，或者要适配好几家。大：接近一个独立产品，或者要长期跟着系统改。

**“已核对”** 是说 2026-12-28 我用关键词搜过 `tools/`、`app/src/`、`app/ext/atlas-native/src/`，关键的还读了代码。搜不到不等于百分之百没有。

## 第一档的十个工具：有数据、权限轻、代码里确实没有

全部已核对，没有同类。

| # | 叫什么，做什么 | 几路 | 需求证据 | 最值得学的一点 | 权限和难点 | 工作量 |
|---|---|---|---|---|---|---|
| 1 | **最近项目**：列出编辑器最近开过的项目和本机 Git 仓库，回车用对应编辑器打开 | 2 路：02 08 | Raycast 装机 [469,965](https://www.raycast.com/thomas/visual-studio-code)，全站第三；同类 [Git Repos](https://www.raycast.com/moored/git-repos) 33,209 | 自己扫出本机仓库，不用一个个加；能给每个项目指定用谁打开 | 不要特别权限。各编辑器存记录的位置不同，要逐家适配。先做 VS Code、Cursor、JetBrains、Zed | 中 |
| 2 | **访达小修补**：⌘X 剪切文件、双击安装包就装好、图片按 ⌘V 存成文件、关掉最后一个窗口就退出。每条一个开关 | 7 路：01 02 03 04 06 08 09 | [Supercharge](https://setapp.com/apps/supercharge) Setapp 100%、870 个评分，[卖 $20、官网写 1.3 万次以上下载](https://sindresorhus.com/supercharge)；[Swift Quit](https://github.com/onebadidea/swiftquit) HB 3,246 | [FinderCut 的做法](https://www.v2ex.com/t/1260702)：只在选中文件时接管 ⌘X；⌘V 时替你按访达自己的 ⌥⌘V，所以进度条、重名提示、撤销都还在 | 要“系统与 App 保护覆盖”。关窗退出容易误退：别的桌面还有窗口时不能退。装安装包时签名检查不能跳 | 中 |
| 3 | **网络诊断**：一键测速，再用一句话说清坏在 Wi-Fi、路由器还是宽带；顺带看本机 IP、查域名 | 5 路：01 02 03 04 08 | Raycast [测速](https://www.raycast.com/tonka3000/speedtest) 205,319、[看 IP](https://www.raycast.com/Kang/myip) 55,702 | [WhyFi](https://whyfi.network/)：分层显示，绿橙红三色，并给出该怎么办；能认出酒店的登录页 | 用系统自带的 `networkQuality`。读 Wi-Fi 名字要定位权限。测速跑流量，只在用户点了才测 | 中 |
| 4 | **朗读**：选中文字就念，能排队 | 5 路：01 02 03 07 09 | PopClip 官方扩展[热度第 9](https://www.popclip.app/extensions/)；Quicker“划词朗读”[274 赞](https://getquicker.net/Share/Recommended)；Raycast [Say](https://www.raycast.com/litomore/say) 只有 3,617 | [Orate](https://orate.to/)：⌥⌘L 把选中的加进队列，一篇接一篇念 | 用系统声音，不联网。取选中文字走现有的权限；没给就念剪贴板。系统自带 ⌥Esc 朗读，所以要靠“排队、调速、跳句”取胜 | 小 |
| 5 | **计时器**：打“25 分钟 泡面”就开始，能同时开几个，另有秒表 | 3 路：02 03 09 | Raycast [Timers](https://www.raycast.com/ThatNerd/timers) 136,691 | [Gestimer](https://maddin.io/gestimer/)：按住菜单栏图标往外拖，拖得越远时间越长，松手起个名字 | 只要通知权限。现有 `pomodoro` 只有专注和休息。倒计时可以直接显示在 `island` | 小 |
| 6 | **提醒事项**：看、建、勾系统的提醒事项 | 4 路：01 02 04 09 | Raycast [Apple Reminders](https://www.raycast.com/thomaslombart/apple-reminders) 134,937；[reminders-menubar](https://github.com/DamascenoRafael/reminders-menubar) 4,044★、HB 2,588 | 写一句话就建好，日期、列表、标签一起认。数据存在系统里，手机上也看得到 | 提醒事项权限，公开接口。`calendar` 认时间的代码可以搬过来 | 中 |
| 7 | **最近下载**：一个命令打开、复制、粘贴或删掉最新下载的文件；把选中的文件送进搜到的文件夹 | 3 路：01 02 08 | Raycast [Downloads Manager](https://www.raycast.com/thomas/downloads-manager) 94,136、[Folder Search](https://www.raycast.com/GastroGeek/folder-search) 56,466 | “粘贴最新下载”一步到位；再按一次就贴前一个 | 下载文件夹权限。同名文件要先问 | 小 |
| 8 | **Homebrew 装卸**：搜、装、升、卸，开关后台服务 | 2 路：02 08 | Raycast [Brew](https://www.raycast.com/nhojb/brew) 328,900；官方界面 [BrewUI](https://github.com/Homebrew/BrewUI) HB 26,597（登记名 homebrew-app） | 每一步都显示真正运行的命令，用户看得懂，也学得会 | 要先装 Homebrew；个别软件要管理员密码。`updates` 现在只把升级命令复制给你 | 中 |
| 9 | **窗口小窗**：把任意窗口或其中一块缩成浮窗，画面不动了就提醒 | 4 路：02 03 06 09 | [PiP](https://github.com/amitv87/PiP) 865★、HB 649；[Pipiri](https://lowtechguys.com/pipiri/) 卖 €12 | Pipiri：fn+P 缩当前窗口，fn+⇧+P 框一块；“不动了就叫我”正好用来等编译、等 AI | 录屏权限，公开接口。小窗里不能点。使用数据是十个里最弱的，进这一档靠的是权限轻、底子现成 | 中 |
| 10 | **拖文件出动作圈**：拖着文件按住一个键，光标边出一圈动作：转格式、压缩、抠图、打码、上传、暂存 | 6 路：01 03 04 05 06 08 | [Tangerine](https://t.me/s/macappsbackup/23260) 440 票，当月第一；[Filee](https://github.com/KnifeLemon/Filee) 40,138★ | 不开窗口、不选菜单，拖到哪格就做哪件事 | [OpenShelf 说明文件](https://github.com/Manan-Santoki/OpenShelf)称全系统可用且不要辅助功能权限，没有实测。要让每格调用已装的工具 | 中 |

**Filee 的星数要打折看。** 它 2026-09-29 才建库，三个月 4 万星，来源无法核实。我从它的公开接口算出，发布包累计下载约 233 万次，其中文件名带 Mac 字样的只有约 7.3 万次，Mac 版还标着“预览”。

**动作圈该做成新工具，还是补进现有工具，笔记意见相反。** 01 主张新工具，04 主张补进转换类工具。我建议做成一个只管“圈”的新工具，格子里放用户已装的 `imgconvert`、`imgsmall`、`vidsmall`、`pdf`、`archive`、`cutout`、`redact`、`upload`、`shelf`。放进任何一个转换工具里，别的工具就用不上。

**这一档翻了旧报告一条案：Homebrew。** 旧报告没有把它单列成工具，这次单列，凭的是 Raycast 约 32.9 万装机，和 Homebrew 官方自己出了界面。

## 第二档的三十四个：值得做，但证据、权限或做法差一截

标“已核对”的搜过代码。这一档按我建议的先后排。

| # | 叫什么，做什么 | 几路 | 需求证据 | 最值得学的一点 | 权限和难点 | 工作量 |
|---|---|---|---|---|---|---|
| 1 | **键盘点屏幕**：按一下，按钮上出字母，打字母就是点（已核对） | 4 路：01 06 07 09 | [Homerow](https://www.homerow.app/) HB 3,120，$25 买断；[Neru](https://github.com/y3owk1n/neru) MIT、1,056★、HB 1,374 | Neru 能只用格子一层层缩小来点，不依赖应用报出按钮 | 保护覆盖权限。先做格子，再做字母 | 中 |
| 2 | **离开一会儿**：一键盖住屏幕，后台照跑；可选“合盖就关指纹” | 6 路：01 03 04 07 08 09 | [PanicLock](https://news.ycombinator.com/item?id=47807809) HN 265；[Someone Was Here](https://news.ycombinator.com/item?id=50429812) HN 116 | [Lockpaw](https://github.com/sorkila/lockpaw)：盖住但不睡，AI 任务继续 | 必须写明“盖住不等于锁”。关指纹要管理员权限。拍照留底默认关 | 中 |
| 3 | **磁盘管家**：单个推出、看谁占着、睡前卸下醒来挂回 | 6 路：01 02 03 04 08 09 | Raycast [Single Disk Eject](https://www.raycast.com/johndturn/single-disk-eject) 10,684；[MountMate](https://github.com/homielab/mountmate) 549★、HB 1,006 | 推不出时直接列出是哪个程序占着 | 自动挂回要后台常驻。最小的一步先补进 `syscmd` | 中 |
| 4 | **启动项总表**：只列出开机和后台会跑的东西，新增时提醒（已核对，只有 `appclean` 会清残留） | 5 路：01 02 04 07 08 | [KnockKnock](https://objective-see.org/products/knockknock.html) HB 6,525；[birth](https://github.com/iAmCorey/birth) 636★ | 每一条说清是哪个应用留下的、签名是谁 | 改系统级的要管理员。只看和提醒，不拦截 | 中 |
| 5 | **鼠标旁动作面板**：按中键或按住一个键，光标边出一组动作，跟着当前应用变 | 4 路：02 03 04 09 | [Quicker](https://getquicker.net/)（官网称动作安装 500 万次以上，只有 Windows 版）；Opie [329 票](https://t.me/s/macappsbackup/23260)；[Kando](https://github.com/kando-menu/kando) 6,901★、HB 848 | 按住、甩、松手，不用看；上半固定，下半跟应用走 | 保护覆盖权限。`windows` 已有画圆环的代码可借 | 中 |
| 6 | **选中弹条**：选中文字，旁边出一排动作 | 5 路：01 02 04 05 07 | [PopClip](https://www.popclip.app/guide/basics) HB 3,091 | 动作只在用得上时出现；按住 ⇧ 换一种做法 | 保护覆盖权限。默认关，或“按住 ⌥ 选才出现”。和旧报告一致，不翻案 | 中 |
| 7 | **重复和相似文件**（已核对） | 2 路：01 08 | [Gemini 2](https://macpaw.com/gemini) HB 20,189；[Czkawka](https://github.com/qarmin/czkawka) 36,737★ | 指定一个“永远不删”的参考文件夹；删之前逐字节比对 | 误删是大事，只进废纸篓。照片图库不碰 | 中 |
| 8 | **剪和转**：不重新编码地剪视频，转格式，看媒体信息 | 4 路：01 02 05 08 | [LosslessCut](https://github.com/mifi/lossless-cut) HB 6,459、47,702★；[HandBrake](https://handbrake.fr/) HB 29,466；Raycast [Media Converter](https://www.raycast.com/leandro.maia/media-converter) 31,937 | 先看文件信息再转；预设能重复用 | MKV、WebM 要 FFmpeg，许可证要先查清。`vidsmall` 已能取出声音 | 中 |
| 9 | **专注拦截**：专注时拦住网站和应用（已核对） | 3 路：01 02 09 | [SelfControl](https://selfcontrolapp.com/) HB 1,053、4,449★；Raycast [Website Blocker](https://www.raycast.com/gersomvg/website-blocker) 836 | [one sec](https://one-sec.app/)：不封死，先等几秒再问还要不要进 | 改 hosts 要密码，浏览器加密 DNS 会绕开。接在 `pomodoro` 上 | 中 |
| 10 | **AI 对话搜索**：搜本机 Claude Code、Codex 的旧对话，回到那一条 | 2 路：02 07 | [agentsview](https://github.com/kenn-io/agentsview) HB 8,543、6,808★；Raycast [ClaudeCast](https://www.raycast.com/qazi0/claudecast) 3,687 | 搜到就能接着那次对话做下去 | 对话里可能有密钥，只在本机，不同步。和 `agents`“不看内容”的承诺分开写 | 中 |
| 11 | **文件夹图标**：换颜色、换表情、按名字自动配（已核对） | 4 路：01 02 03 08 | Flairy [766 票](https://t.me/s/macappsbackup/21852)，8 月第一；Raycast [Custom Folder](https://www.raycast.com/phlo/custom-folder) 只有 3,334 | 叫“发票”的自动变成发票图标 | 公开接口。能一键还原 | 小 |
| 12 | **贴成 Word 或公众号格式**：复制 Markdown，粘出来带样式 | 2 路：02 04 | [PasteMD](https://github.com/RICHQAQ/PasteMD) 5,493★；[doocs/md](https://github.com/doocs/md) 13,681★ | 从 AI 那里复制，直接贴进 Word，公式和表格都在 | 不要新权限。PasteMD 是 AGPL，只看做法。最小一步是给 `clipboard` 加“贴成带格式” | 小到中 |
| 13 | **默认打开方式**：一张表看每种后缀归谁开，被抢走能改回来 | 4 路：01 02 03 04 | [Infat](https://github.com/philocalyst/infat) 481★、[HN 94 分](https://news.ycombinator.com/item?id=43785350) | 存成一份清单，换电脑一次恢复 | 公开接口；改网页类要用户点确认 | 小 |
| 14 | **打开和存储框跳文件夹**：在保存框里一键跳到访达开着的文件夹 | 4 路：01 02 08 09 | [Default Folder X](https://www.stclairsoft.com/DefaultFolderX/) HB 652，老牌 | 点一下后面的访达窗口，保存框就跳过去 | 保护覆盖权限；要在别家的对话框上动手，容易坏 | 大 |
| 15 | **权限和安全体检**：谁拿了哪些权限，防火墙、磁盘加密开没开，应用是谁签的名 | 3 路：01 03 08 | [Pareto Security](https://paretosecurity.com/) HB 421 | 一项一句话，不合格的给出去哪改 | 读权限表要完全磁盘访问；没给就只做能查的那半 | 中 |
| 16 | **空格预览补全**：空格看文件夹内容、代码、MKV、压缩包 | 5 路：01 02 03 04 08 | [QuickLookVideo](https://github.com/Marginal/QuickLookVideo) 3,705★、HB 9,289；QLMarkdown HB 36,609 | 不多开窗口，直接让系统的空格能用 | 要主程序带系统扩展，NSH 能不能打包没验证。Markdown 已被 27.3 收走 | 中 |
| 17 | **圈给 AI 看**：框一块屏幕，边圈边说，一起交给 AI | 2 路：04 07 | [blurt](https://github.com/AGIHunt/blurt) 577★；[Aqua Voice](https://aquavoice.com/changelog) HB 1,366 | 图和话变成一张卡片，拖进终端 | 录屏和麦克风。截图里的私密内容要先给人看一眼 | 中 |
| 18 | **AI 配置**：几家 AI 助手的 MCP 和技能放一张表里开关 | 2 路：02 07 | [cc-switch](https://github.com/farion1231/cc-switch) HB 151,517、164,531★；Raycast [Skills](https://www.raycast.com/keito4/skills) 10,811 | 一处改，几家一起生效 | cc-switch 的装机主要来自换供应商，我们不做那块，所以数字不能照搬。改前备份 | 中 |
| 19 | **发票整理**：读出金额和抬头、查重、拼版打印、出表 | 2 路：02 04 | uTools [“发票处理”](https://www.u-tools.cn/plugins/) 14 人评；[ofdrw](https://github.com/ofdrw/ofdrw) 1,915★ | 识别、改名、合并在一处做完 | 要读 OFD。没有直接的使用数据，国内报销是刚需这一点是判断 | 中到大 |
| 20 | **证件照和证件复印件**：换底色、裁尺寸，身份证正反面拼一页 | 1 路：04 | [HivisionIDPhotos](https://github.com/Zeyi-Lin/HivisionIDPhotos) 21,994★、Apache-2.0 | 选“一寸、白底”就出图 | 底子是 `cutout`。证件图不留底、不进截图库 | 中 |
| 21 | **步骤说明**：点一遍，自动出带圈的图文步骤 | 2 路：03 05 | 只有[求替代品的帖子](https://t.me/s/macappsbackup/18506)，没有数据 | 每点一下截一张，圈出点的地方 | 录屏加听鼠标。`record` 和截图标注的代码能借 | 中 |
| 22 | **发出去之前看一眼**：列出文件里的批注、修订、作者、定位、黑条底下的字，出一份干净的 | 1 路：03 | [Leakless](https://setapp.com/apps/leakless) $9.99，没有评分 | 和 `redact` 是两件事：那个遮看得见的，这个查看不见的 | 各种文件格式要认全，漏报最伤信任 | 中 |
| 23 | **谁响了**：刚才那一声是谁发的；收起全部通知 | 3 路：01 02 03 | [What Just Pinged Me?](https://whatjustpingedme.com) [HN 25](https://news.ycombinator.com/item?id=49689178)；[PingPlace](https://github.com/NotWadeGrimridge/PingPlace) HB 1,248 | 点菜单栏就看到是谁，还能重放那一声 | 认声音来源的办法没查清；动通知横幅靠保护覆盖，系统一改就坏 | 中 |
| 24 | **时间去哪了**：每个应用用了多久，本机记录 | 5 路：01 02 03 04 09 | [ActivityWatch](https://github.com/ActivityWatch/activitywatch) HB 4,965、20,247★；[Dayflow](https://news.ycombinator.com/item?id=45361268) HN 480 | [Daily](https://dailytimetracking.com/)：反过来，隔一阵问一句“你在做什么”，不要任何权限 | 先做 Daily 那种。一直录屏的做法不碰 | 中 |
| 25 | **屏幕滤镜**：纸感、变灰，按时间或按应用开 | 3 路：02 03 09 | [Paperman](https://setapp.com/apps/paperman) Setapp 100%、67 个评分 | 看视频和修图时自动去掉 | 变灰可能要私有接口。不能出现在截图里 | 小到中 |
| 26 | **SSH 连接簿**：搜主机名回车就连，隧道一键开关（已核对） | 4 路：01 02 03 08 | Raycast [SSH Manager](https://www.raycast.com/dimagrossman/ssh-manager) 12,748；[RelayBar](https://news.ycombinator.com/item?id=49022302) HN 45 | 直接读现有配置，不用重填；断了自己重连 | 只读配置最稳 | 小到中 |
| 27 | **字体**：打一行字，看它在每种字体下的样子 | 5 路：02 03 04 08 09 | Raycast [Google Fonts](https://www.raycast.com/GastroGeek/google-fonts) 32,891 | 拿自己的标题比字体，装之前先看 | 装到用户自己的字体文件夹，不用管理员 | 小到中 |
| 28 | **命令速查**：终端命令、状态码、快捷键，离线查 | 2 路：02 08 | Raycast [Cheatsheets](https://www.raycast.com/destiner/cheatsheets) 46,159、[HTTP 状态码](https://www.raycast.com/Alex_/http-status-codes) 23,422 | 选一条例子就复制 | 内容来自别人，每份许可证都要查 | 小 |
| 29 | **图标搜索**：品牌标志和开源图标，复制成 SVG 或文件 | 2 路：02 08 | Raycast [Svgl](https://www.raycast.com/1weiho/svgl) 47,547、[Iconify](https://www.raycast.com/destiner/iconify) 32,118 | 一个图标四种复制法 | 要联网；图标许可证各不相同 | 小 |
| 30 | **大字显示**：把选中的字铺满屏幕 | 2 路：02 09 | Raycast [Large Type](https://www.raycast.com/gbarba/large-type) 4,517 | 念电话、抄密码时用；按任意键关 | 无 | 小 |
| 31 | **环境音**：雨声、海浪，能混着放 | 4 路：01 02 07 09 | [Blankie](https://github.com/codybrom/Blankie) HB 708；Raycast [Background Sounds](https://www.raycast.com/sebdanielsson/background-sounds) 3,107 | 混好的能存；专注开始时自动放 | 声音素材要有授权 | 小 |
| 32 | **系统隐藏设置**：访达、程序坞、截图的隐藏开关，附“一键修小毛病” | 3 路：02 04 08 | Raycast [Dock Tinker](https://www.raycast.com/koinzhang/dock-tinker) 7,639 | “我改过的”单独一页，能逐条还原 | 每个系统版本要重新核对哪些还有效 | 中 |
| 33 | **容器和模拟器面板**：开关 Docker 容器、iOS 和安卓模拟器 | 3 路：01 02 08 | Raycast [Docker](https://www.raycast.com/priithaamer/docker) 58,642；[MiniSim](https://github.com/okwasniewski/MiniSim) HB 1,621 | 不用开 Docker 或 Xcode 的窗口 | 要先装对应软件。[Xcode 27 换掉了模拟器](https://github.com/okwasniewski/MiniSim/issues/158) | 中 |
| 34 | **桌面空间助手**：给桌面起名、直达、带着窗口过去 | 6 路：01 02 03 04 06 09 | [WhichSpace](https://github.com/gechr/WhichSpace) HB 1,815、[Spaceman](https://github.com/Jaysce/Spaceman) HB 1,784、[InstantSpaceSwitcher](https://github.com/jurplel/InstantSpaceSwitcher) HB 2,901 | 切过去时闪一下名字；没有动画 | 靠私有接口，27.0 已经改过一次手势写法。需求排得进前十，因为接口风险才放到这里，见“要拍板的”第 6 条 | 中 |

**这一档翻了旧报告三条案：**

- **键盘点屏幕**，旧结论是暂缓，理由是免费的 Neru 更新快、追不上。现在有两点不同：Neru 证明只用格子也能点，第一版不必追平；四路独立提到它。
- **桌面空间**，旧结论是暂缓。需求证据变强了，三款装机都在一千七百以上，但接口风险没变。所以只翻一半：值得做，先试再定。
- **启动项**，旧结论是并入 `appclean`。KnockKnock 一款就有 HB 6,525，而且 27.0 起系统自己会[提醒后台运行](https://support.apple.com/en-us/125671)，用户会来问“这是谁”。单列成只看不改的表。

“键盘点屏幕”在笔记里也有矛盾：01 把它写成补进 `keymap`，06 和 09 写成新工具。我搜了代码，没有任何这类功能，应当单独做。

## 第三档的三十六个：冷门，但有意思

这些多数一两个人就能做完，适合当节日彩蛋、放给第三方，或者等有人要再做。这一档**多数没核对代码**，核对过的写明。

| # | 叫什么，做什么 | 几路 | 需求证据 | 最值得学的一点 | 权限和难点 | 工作量 |
|---|---|---|---|---|---|---|
| 1 | **谁抢了焦点**：打字打到一半跳走，告诉你是谁干的 | 1 路：01 | [who-stole-my-focus](https://github.com/stanczykwyatt/who-stole-my-focus) 5★ | 一条时间线，写清哪个程序 | 不要权限 | 小 |
| 2 | **硬盘目录**：硬盘没插也能搜里面有什么 | 1 路：03 | [RCHIVE](https://news.ycombinator.com/item?id=50624684) HN 58，$39.99 | 搜到就说“在蓝色那块盘” | 扫大盘要快 | 中 |
| 3 | **弹窗收件箱**：自动按掉“允许访问本地网络”，留一条能反悔 | 1 路：03 | [dontallow](https://news.ycombinator.com/item?id=50294506) HN 155 | 先拒绝，再给你后悔的机会 | 替人点按钮，只能拒绝，不能替人允许 | 中 |
| 4 | **应用分身**：同一个应用开两份，各登各的号 | 1 路：03 | [Parall](https://parall.app) [290 票](https://t.me/s/macappsbackup/21852)，$10.99 | 每份有自己的图标 | 签名和自动更新的坑多。微信不做，会封号 | 大 |
| 5 | **文件后悔药**：任何程序改了文件都留一版 | 1 路：03 | [HN 137](https://news.ycombinator.com/item?id=47172238) | AI 写坏了能回到五分钟前 | 占空间；要排除依赖文件夹 | 中 |
| 6 | **说一句话处理文件** | 1 路：03 | [Substage](https://setapp.com/apps/substage) Setapp 85%、98 个评分 | 先把要跑的命令给你看 | 用自己的 AI；命令要确认 | 中 |
| 7 | **小框放大写**：小输入框旁边弹出大编辑器 | 1 路：03 | [FocusText](https://setapp.com/apps/focustext) $5，没有评分 | 只把改过的字写回去 | 保护覆盖；各应用脾气不同 | 中 |
| 8 | **买过的东西**：序列号、保修期、退货期限、订阅扣款日 | 3 路：02 03 09 | [Wallos](https://github.com/ellite/Wallos) 9,070★；Raycast [订阅管理](https://www.raycast.com/shivraj-roy/subscription-manager) 163 | 把应用拖进来就填好名字 | 手工填，靠人坚持 | 小 |
| 9 | **冻住应用**：不退出，先暂停，省电 | 2 路：02 03 | [App Tamer](https://setapp.com/apps/app-tamer) Setapp 95%、688 个评分 | 切走就慢下来，切回来马上恢复 | 冻错系统进程会卡死，要挡住 | 小到中 |
| 10 | **合并和对比文件夹** | 3 路：01 04 08 | [FreeFileSync](https://freefilesync.org/) HB 3,510 | 访达“替换”会抹掉整个文件夹，它逐个合并 | 动手前先列出会改什么 | 中 |
| 11 | **色盲取景框**：窗口盖住哪儿，就看到色盲眼里的样子（已核对没有） | 2 路：08 09 | [Sim Daltonism](https://michelf.ca/projects/sim-daltonism/) 326★ | 不截图，拖着看 | 录屏权限。也可以放进 `contrast` | 小 |
| 12 | **阅读尺**：只亮正在读的那几行 | 1 路：09 | [Overdys](https://apps.apple.com/us/app/overdys-dyslexia-adhd-ruler/id1605668815)，没有数据 | 给读字吃力的人 | 无 | 小 |
| 13 | **菜单栏小字**：今天剩多少、倒数日、一件要紧的事、今天挣了多少 | 5 路：01 02 03 04 09 | Raycast [Year in Progress](https://www.raycast.com/thomas/year-in-progress) 12,765、[One Thing](https://www.raycast.com/pernielsentikaer/one-thing) 11,079 | 没有列表，只写一句 | 菜单栏位置紧张 | 小 |
| 14 | **背单词**：查过的词隔几天弹出来考你 | 3 路：02 03 09 | [ToastFish](https://github.com/Uahh/ToastFish) 6,635★，停更且没有 Mac 版；Raycast [Anki](https://www.raycast.com/anton-suprun/anki) 7,550 | 查词和做卡是同一个动作 | 词库有版权。可以从 `dict` 长出来 | 中 |
| 15 | **桌宠**：住在屏幕边，替你传话 | 5 路：01 03 04 07 09 | [BongoCat](https://github.com/ayangweb/BongoCat) 25,384★ | 通知换成宠物走过来 | 用户刚用过那个工具，才许它弹 | 中 |
| 16 | **桌面下雪** | 4 路：01 03 04 09 | Weatherling [410 票、474 条评论](https://t.me/s/macappsbackup/23260) | 节日传播好 | 费电，用电池时停 | 小 |
| 17 | **盖子和眼睛**：开合盖子吱呀响，菜单栏一双眼睛跟着鼠标 | 1 路：03 | [Crack](https://news.ycombinator.com/item?id=47477491) HN 11 | 做得快，好玩 | 盖子角度靠非公开的传感器 | 小 |
| 18 | **触控板边缘调音量，每格“嗒”一下** | 4 路：01 03 04 06 | EdgeBar [420 票](https://t.me/s/macappsbackup/23260)；[MiddleClick](https://github.com/artginzburg/MiddleClick) HB 9,940 | 不看屏幕也知道调了几格 | 读触点靠私有接口，见“要拍板的”第 6 条 | 中 |
| 19 | **坐姿提醒** | 3 路：01 04 09 | [Dorso](https://github.com/tldev/dorso) HB 964、2,673★ | 驼背时屏幕变糊，坐直就清楚；有一款用 AirPods，不开摄像头 | 误判惹人烦 | 中 |
| 20 | **一行小说**：菜单栏里看 TXT | 2 路：04 09 | [Thief](https://github.com/cteamx/Thief) 6,167★ | 鼠标移开就藏 | 无 | 小 |
| 21 | **打字和鼠标统计** | 4 路：01 03 04 09 | [keyStats](https://github.com/debugtheworldbot/keyStats) 1,536★ | “今天的鼠标走了一座大桥” | 只记次数，不记内容 | 小 |
| 22 | **智能家居开关** | 3 路：01 04 09 | [MenuBarHome](https://github.com/jryang2026-code/MenuBarHome) 124★；Raycast [Home Assistant](https://www.raycast.com/tonka3000/homeassistant) 33,442 | 常用的灯放进菜单栏 | 要用户自己有服务器或设备 | 中 |
| 23 | **Apple TV 遥控** | 1 路：01 | [itsytv](https://github.com/nickustinov/itsytv-macos) HB 1,813 | 在电脑上打字给电视 | 协议不公开 | 中 |
| 24 | **安卓传文件** | 5 路：01 02 04 08 09 | [OpenMTP](https://github.com/ganeshrvel/openmtp) HB 36,479；[KDE Connect](https://news.ycombinator.com/item?id=45557599) HN 476 | 左右两栏，一边手机一边电脑 | 数据很强，但 `lan` 配 LocalSend 已覆盖无线传。08 说有线不适合做，09 排得靠前，两边没有定论 | 大 |
| 25 | **共享用虚拟屏**：共享会议时只露一块假屏幕 | 2 路：01 06 | [DeskPad](https://github.com/Stengo/DeskPad) HB 3,743、[HN 1,097](https://news.ycombinator.com/item?id=41800602) | 大屏用户共享时，对方也看得清字 | 私有接口，见“要拍板的”第 6 条 | 中 |
| 26 | **图片放大** | 2 路：01 08 | [Upscayl](https://github.com/upscayl/upscayl) HB 15,174、55,093★ | 拖进去，选倍数 | 装机高，但模型大；Upscayl 是 AGPL，要另找模型 | 大 |
| 27 | **接着写**：打字时用灰字提示下一句，Tab 接受 | 3 路：01 03 07 | [Cotypist](https://cotypist.app/) HB 926 | 全在本机 | 各应用都要适配，最难的一个 | 大 |
| 28 | **均衡器**：全系统调音，不装驱动 | 1 路：03 | CoreEQ [117 票](https://t.me/s/macappsbackup/21856) | 不动系统的声音设备 | 系统音频权限 | 中 |
| 29 | **微信文件**：按时间平铺收到的文件 | 2 路：01 04 | [KoiFiles 的介绍](https://sspai.com/post/115776)，只看了摘要 | 不用管微信那堆文件夹 | 27.0 起默认读不到别家的数据，见后面讲 27.0 的那张表 | 中 |
| 30 | **照片日期修正**：按时间差整批改 | 1 路：08 | [ExifCleaner](https://github.com/szTheory/exifcleaner) 2,987★ | 选一张写对的，其他跟着挪 | `imgconvert` 只能去掉信息，不能改 | 小到中 |
| 31 | **看 SQLite 和 CSV** | 2 路：01 08 | [DB Browser](https://sqlitebrowser.org/) HB 46,365 | 像看表格一样，只读 | 只看不改；大客户端不做 | 中 |
| 32 | **看视频记笔记**：一个键，暂停、截帧、记时间 | 1 路：02 | Raycast [Video Notes](https://www.raycast.com/mikeozornin/video-notes) 10 | 写完接着放，最后导出一张表 | 要认得播放器 | 中 |
| 33 | **滑着清照片**：左扔右留 | 2 路：01 02 | Raycast [同类](https://www.raycast.com/nazarlysyi/swipe-photo-cleaner) 74 | 最后告诉你省了多少 | 照片权限 | 小到中 |
| 34 | **天气** | 2 路：02 09 | Raycast [Weather](https://www.raycast.com/tonka3000/weather) 48,140 | 常驻菜单栏或桌面卡片 | 数据要授权；系统自带，差别难做出来 | 小 |
| 35 | **节拍器和测拍** | 2 路：02 07 | Raycast [测拍](https://www.raycast.com/pernielsentikaer/beat-per-minute) 5,470 | 跟着歌敲回车就出拍数 | 无 | 小 |
| 36 | **字帖**：打一段字，出能打印的田字格 | 2 路：02 04 | uTools [同类](https://www.u-tools.cn/plugins/) 26 人评 5 分 | 给家长 | 楷体字体要授权 | 小 |

## 补现有工具：先补十五条，再按工具编号慢慢来

### 最先补的十五条

十五条全部**已核对，代码里没有**。

| # | 补到 | 按键和画面 | 来自 |
|---|---|---|---|
| 1 | `calendar` | 会议快到时整屏变色，中间只有会名、几点、“加入”大按钮；回车入会，Esc 推迟一分钟。现在只发普通通知 | [In Your Face](https://setapp.com/apps/in-your-face)，Setapp 99%、812 个评分 |
| 2 | `recedit` | 空格播放和暂停，←→ 一帧一帧走；在时间线上直接拖出一段来放大；中间一段能剪掉。现在只能看静止画面，只能剪头尾 | [Screen Studio](https://screen.studio/changelog) |
| 3 | `capture` | 光标边出放大镜和色号，⌘C 复制颜色；拖选区时按住空格整块挪；记住上次的颜色和粗细（现在每次回到红色、3 号）。放大镜从 `colorpick` 搬 | [Capso](https://github.com/lzhgus/Capso)、[Snipaste](https://zh.snipaste.com/) |
| 4 | `record` | 按空格切成“选窗口”，只录那个窗口，盖在上面的东西录不进去。现在只有区域和整屏 | [CleanShot X](https://cleanshot.com/changelog) |
| 5 | `dictation` | 同一个键：按住说话松手停，轻点一下开始、再点一下停；听的时候暂停音乐；历史里回车再贴一次（现在只能复制） | [Handy](https://github.com/cjpais/Handy) |
| 6 | 主程序 | 选中一条要填参数的命令，搜索框右边直接出小格，Tab 走过去填，回车就跑，不进新页面。现在进工具自己的表单页 | [Raycast 参数](https://developers.raycast.com/information/lifecycle/arguments.md) |
| 7 | `bookmarks` | 开着的标签页和书签混在一张表里，回车切过去 | Raycast [Arc](https://www.raycast.com/thomas/arc) 275,932、[Safari](https://www.raycast.com/loris/safari) 66,011 |
| 8 | `switcher` | 按住 ⌘Tab 时打字母就跳到那个应用，按 `/` 进搜索；M 最小化、H 隐藏。现在浮层里只有 Tab、方向键、W、Esc | [BetterCmdTab](https://bettercmdtab.app/) |
| 9 | `automation` | 条件加上文件多大、放了几天、从哪个网站下载；运行记录里每条有“放回去”；“开会时关音乐”补上“挂断后接着放”（现在那条只认 Zoom，而且是把“音乐”退掉） | [Hazel](https://www.noodlesoft.com/)、[AutoPause](https://news.ycombinator.com/item?id=44823938) |
| 10 | `btbattery` | 选中耳机按回车，连上或断开；常用的那副给一个快捷键 | Raycast [Toothpick](https://www.raycast.com/VladCuciureanu/toothpick) 65,322 |
| 11 | `inputsource` | 忘切输入法打出一串字母，选中后连按两下 ⇧，变回本来想打的 | [Boomkey](https://setapp.com/apps/boomkey)；拼音转汉字要词库，可行性没试 |
| 12 | `texttidy` | 简体转繁体、加一对引号或括号、去掉从 AI 终端复制来的竖线和框 | [PopClip 扩展热度第 16、21、31](https://www.popclip.app/extensions/)、[Clean Agent Text](https://www.raycast.com/rhuk/clean-agent-text)；简繁可用 [OpenCC](https://github.com/BYVoid/OpenCC) |
| 13 | `syscmd` | 只推出选中的那块盘（现在只能全推）；“重启卡住的程序坞、访达、声音”，按毛病选，不用知道进程名 | Raycast [同类](https://www.raycast.com/muzhen_gaming/restart-system-processes) |
| 14 | `present` | 发现你在共享屏幕，就问要不要开演示模式。现在要自己记得开 | [r/macapps 转存帖](https://t.me/s/macappsbackup/21882) |
| 15 | `displays` | 接上外接屏就关掉笔记本自己的屏，盖子不用合；⌃⌥⌘Esc 救急。再加存几套显示器排列 | [Blackout](https://blackoutapp.io/)；关屏没有公开接口，先试 |

### 主程序

| 补什么 | 按键和画面 | 核对 | 来自 |
|---|---|---|---|
| 市场排序 | 顶上三个选项：官方、新上架、最近更新。现在固定是官方在前、再按名字排（`app/src/market.ts` 第 59 到 65 行）。总表里**已经带发布时间** `published`，Rust 那边也读了，只差传到界面，不用统计任何人 | 已核对 | [Raycast 手册](https://manual.raycast.com/extensions.md) |
| 更新说明 | 更新完能看“改了什么” | 已核对没有 | 同上 |
| 缺设置就地补 | 命令要的设置没填，先出这一项的小表单，旁边写怎么拿，填完接着跑刚才那条 | 没看到通用做法；`scripts` 自己会拦 | [Raycast 设置](https://developers.raycast.com/api-reference/preferences.md) |
| 就地录快捷键 | ⌘K 里选“设快捷键”，直接按键录下来。现在跳去工具页 | 已核对 | [Raycast 动作面板](https://manual.raycast.com/action-panel.md) |
| 先选内容再选动作 | 选中文字打开面板，把能处理它的命令排到最前；选中的是文件，就只留能吃文件的 | 有一半：声明了的工具会自动给出结果，命令本身不筛 | [Alfred](https://www.alfredapp.com/help/features/universal-actions/) |
| 搜文件带条件 | `*.zip size:>100MB`；结果按时间或大小排 | 已核对没有，现在只按名字找 | [Cardinal](https://github.com/cardisoft/Cardinal) |
| 直接问 AI | 搜索框打完字按 Tab，这句话交给 `chat` | 已核对没有 | [Raycast](https://manual.raycast.com/search-bar.md) |
| 按顺序勾选 | 列表里 ⌥ 加数字勾选，⌘ 加数字勾完直接交 | 没核对 | [Keyboard Maestro 帖子](https://forum.keyboardmaestro.com/t/33166) |

### 截图、录屏和图片

| 工具 | 补什么 | 核对 | 来自 |
|---|---|---|---|
| `capture` | `R` 和 `⇧R` 在以前截过的区域间换（现在只记一个）；`[` `]` 调粗细；⌥ 拖复制一个标注；存过的标注能重新打开改 | 已核对没有 | [Snipaste](https://www.snipaste.com/download.html)、[Shottr](https://shottr.cc/newversion.html) |
| `capture` | 截单个窗口时，挡在上面的不要进去。现在是从整屏画面里裁。`tools/shared/native/Windows.swift` 已有单窗口的写法 | 已核对 | CleanShot X |
| `capture` | 截完角上留一张卡片；只有鼠标停在上面才认快捷键，不抢键盘 | 已核对没有 | [Snapzy](https://github.com/duongductrong/Snapzy) |
| `record` | 录的时候按键，在光标处打一个放大点 | 没看到。编辑器会按点击自动加，也能事后手动加 | [Recordly](https://github.com/webadderallorg/Recordly) |
| `scrollshot` | 自动往下滚；截完能裁掉几行 | 自动滚没有；裁行没核对 | [rsnap](https://github.com/acg-box/rsnap/releases) |
| `pin` | 双击缩成小块，再双击放回。现在双击是关掉，要改习惯；贴图上直接选字 | 双击已核对；选字没看到 | Snipaste、[Apus](https://github.com/hengistchan/apus) |
| `redact` | 顶上按类型开关：邮箱、电话、卡号、脸；能加自己的词。现在只能一处一处点 | 已核对没有 | [PixPin](https://pixpin.com/docs/official-log/3-1-4-0) |
| `ocr` | 表格认成表格，粘进 Excel 还是格子；公式变 LaTeX；顺手认二维码 | 已核对没有 | Quicker [公式识别 1,472 赞](https://getquicker.net/Share/Recommended)、[求表格识别的帖子](https://t.me/s/macappsbackup/20569) |
| `beautify` | 选中代码，直接出带配色的图；几张图拼一张 | 已核对没有 | Raycast [ray.so](https://www.raycast.com/garrett/ray-so) 57,451 |
| `contrast` | 屏幕上连点两下，直接出对比度；`X` 对调两个颜色 | 已核对没有 | 笔记 05 |
| `imgsmall` | 压完左右对比着看 | 没看到 | 笔记 08 |
| `vidsmall` | 剪一段不重新编码；看分辨率、帧率、编码 | 已核对没有 | LosslessCut、[少数派的快捷操作](https://sspai.com/post/108385) |
| `qrcode` | 扫过的留一份历史；Wi-Fi 变二维码给客人扫 | 没核对 | [SnipArc](https://www.v2ex.com/t/1268142)、Raycast [Wi-Fi 密码](https://www.raycast.com/louishuyng/wifi-password-reveal) 6,963 |

### 剪贴板、文字和片段

| 工具 | 补什么 | 核对 | 来自 |
|---|---|---|---|
| `clipboard` | 追加到剪贴板；选中的和剪贴板对调；Markdown 贴成带格式的 | 已核对没有 | [PopClip 扩展热度第 32](https://www.popclip.app/extensions/) |
| `clipboard` | 看着像密钥的不记，或只留几分钟。现在靠“不记这些应用” | 没看到按内容判断 | [Paste](https://pasteapp.io/updates) 等，见笔记 05 |
| `clipboard` 或 `chat` | 发给 AI 前把邮箱、电话换成 `[EMAIL_1]`，回答贴回来再换回去 | 已核对没有 | Raycast [Redactcast](https://www.raycast.com/tomokisan/redactcast)（只有 36 次安装，思路好） |
| `snippets` | 展开时跟随大小写；从系统“文本替换”直接同步 | 没核对 | 笔记 05、02 |
| `json` | 转 YAML、CSV、TypeScript 类型 | 已核对没有 | Raycast [JSON 转类型](https://www.raycast.com/gbarba/json2ts) 4,932 |
| `diff` | 比两个文件夹、两张图 | 已核对没有 | uTools [“万物皆可对比”](https://www.u-tools.cn/plugins/) 41 人评 |
| `emoji` | 颜文字、箭头和数学符号 | 已核对：没有这些内容，但命令的搜索词里写了“颜文字”，搜得到、打开却找不到 | Raycast [Unicode](https://www.raycast.com/mmazzarolo/unicode-symbols) 22,901、[颜文字](https://www.raycast.com/yalishanda/kaomoji-search) 10,086 |
| `lorem` | 假姓名、邮箱、地址 | 已核对没有 | Raycast [Random](https://www.raycast.com/loris/random) 39,851 |
| `notes` | 第一行写 math，下面每行自动算；贴在屏幕边露一角；每个应用一张 | 已核对没有 | [Antinote](https://antinote.io/) 343 票、Hold My Notes [419 票](https://t.me/s/macappsbackup/21852) |

### 窗口、键盘和鼠标

| 工具 | 补什么 | 核对 | 来自 |
|---|---|---|---|
| `windows` | 贴边时看邻居占了多少，正好填满剩下的；拖动中按 ⇧ 才出自己画的区域 | 没看到 | [Rectangle 2.0.6](https://github.com/rxhanson/Rectangle/releases.atom)、[BentoBox](https://bentoboxapp.com/) |
| `workspace` | 给布局起名、各配一个快捷键；解锁后自动再套一次 | 已核对没有起名 | [Moom](https://manytricks.com/moom/releasenotes/) |
| `dockpeek` | 预览图上有关闭按钮；再点一次程序坞图标就最小化 | 已核对没有 | BetterTouchTool [“Windows 式程序坞”](https://community.folivora.ai/c/setup-preset-sharing/5) |
| `keymap` | 按住右边的 ⌘ 再按首字母切应用，零配置。现在要先设大写锁定加字母 | 已核对 | [rcmd](https://lowtechguys.com/rcmd/) |
| `keyhints` | “按一下，看被谁吃掉了”；常用的几条钉在最上面（置顶已有） | 前一项没看到 | [HotkeyClash](https://github.com/Wunderlandmedia/HotkeyClash) |
| `menusearch` | 菜单在鼠标处弹出；⌘1 到 9 直接选；最近用过的在前 | 已核对没有 | [Menuwhere](https://manytricks.com/menuwhere/) |
| `mouse` 和 `scroll` | 按住侧键滚轮调音量；自动滚动；不动就藏光标；光标过屏幕边从对面出来 | 已核对没有 | [PowerToys](https://learn.microsoft.com/en-us/windows/powertoys/mouse-utilities) |
| `cursorhl` | 晃一晃放大找鼠标 | 已核对没有 | PowerToys |
| `keyclean` | 猫坐上键盘就锁 | 已核对没有 | [Furwall](https://olliewagner.com/furwall) |
| `dimmer` | 按住 fn 临时全亮；把四周糊掉而不是变暗 | 已核对没有 | [Monocle](https://monocle.heyiam.dk/) |

### 声音、AI 和语音

| 工具 | 补什么 | 核对 | 来自 |
|---|---|---|---|
| `dictation` | 说“不对，三点”只留三点；默认只轻轻改，永远留一份原话 | 已核对没有 | [Wispr Flow](https://wisprflow.ai) |
| `transcribe` | 点哪句，声音跳到哪句；分出谁在说 | 已核对没有 | 笔记 07 |
| `livecaption` | 关掉时能把整段字幕存下来。现在写明“不保存”，要改说明 | 已核对 | 笔记 07 |
| `translate` 和 `dict` | 翻的是一个词时，直接走词典并能念；查过的进生词本 | 已核对没有 | 笔记 07、09 |
| `soundhub` | 屏幕上浮一个静音按钮；按应用固定用哪个麦克风（有人求，没找到成品） | 按钮没有；按应用没有 | [Am I on Mute?](https://t.me/s/macappsbackup/19384)、[求助帖](https://t.me/s/macappsbackup/18507) |
| `appvolume` | 有人说话时，别的声音自己变小 | 已核对没有 | [Silenz](https://setapp.com/apps/silenz) |
| `nowplaying` | 按播放键时不再弹出“音乐” | 已核对没有 | [noTunes](https://github.com/tombonez/noTunes) HB 16,688 |
| `voicerec` | 留住刚才几分钟，默认关 | 已核对没有 | [Backtrack](https://setapp.com/apps/backtrack) Setapp 78%、516 个评分 |
| `chat` | 答之前显示这次带了哪些东西出去 | 已有“会一起发出去”，可以更细 | 笔记 07 |

### 系统、文件和其他

| 工具 | 补什么 | 核对 | 来自 |
|---|---|---|---|
| `contextmenu` | 从自己的模板新建文件；看谁占着这个文件。现在只能建 txt 和 md | 已核对 | [PowerToys New+](https://learn.microsoft.com/en-us/windows/powertoys/newplus)、[File Locksmith](https://learn.microsoft.com/en-us/windows/powertoys/file-locksmith) |
| `toggles` | 灰度、键盘背光、菜单栏自动隐藏、接力、重开 Wi-Fi。现在有 12 个开关 | 已核对没有 | Raycast [菜单栏开关](https://www.raycast.com/iamyeizi/toggle-menu-bar) 12,970 |
| `updates` | 忽略这个版本；Homebrew 的直接升，不只是复制命令 | 已核对没有 | 笔记 08 |
| `cleanup` | 按项目清 `node_modules`，先说多久没用了 | 已核对没有 | Raycast [同类](https://www.raycast.com/NicolasMontone/kill-node-modules) |
| `appclean` | 把应用拖进废纸篓时，问要不要连残留一起清 | 已核对没有 | Hazel |
| `awake` | 合盖也不睡，低于设定电量自动恢复 | 已核对没有 | Raycast [Doorstopper](https://www.raycast.com/roele/doorstopper)；要管理员，发热要写明 |
| `battery` | “退出它，能多用 23 分钟” | 已核对没有 | [转存帖](https://t.me/s/macappsbackup/21635) |
| `shelf` | 拖到屏幕边就滑出来，触控板也好触发 | 已核对没有 | [DropEdge 介绍](https://sspai.com/post/114608) |
| `ports` | 给端口起名、收藏；给一个没人用的端口 | 已核对没有 | Wox [同类](https://github.com/dragonish/Wox.Plugin.PortGenerator) |
| `breaks` | 正在打字时先等一等。开会、看视频、全屏时已经不弹 | 已核对 | [LookAway](https://lookaway.com/) |
| `calendar` | 挑空闲时间，复制成“周二 3–4 点有空” | 已核对没有 | [SlotPicker](https://t.me/s/macappsbackup/20653) |
| `timeconvert` | 几个城市排一行，拖滑杆一起走 | 已核对没有 | [Clocker](https://abhishekbanthia.com/clocker) HB 1,665 |
| `pdf` | 加水印。变成图片**已经有** | 水印没有 | Quicker [PDF 处理 1,239 赞](https://getquicker.net/Share/Recommended) |
| `rename` | 看内容起名字，先列新旧对照 | 已核对没有 | [Zush](https://zushapp.com/) |
| `webwall` | 临时能点网页；定时刷新 | 已核对没有 | 笔记 06 |
| `scripts` | 输出挂在菜单栏，隔几分钟刷新 | 没看到 | [SwiftBar](https://github.com/swiftbar/SwiftBar) HB 36,937 |

### 笔记说没有，其实已经有

写任务前请先看这张表，免得重做。

| 笔记怎么说 | 代码里是什么 |
|---|---|
| 02：`pdf` 不能转图片 | 有“每页变成图片” |
| 02：`vidsmall` 没有提取声音 | 有“取出声音” |
| 08：`contextmenu` 没看到新建文件 | 有新建文本、新建 Markdown、复制路径、在终端打开 |
| 03、09：`breaks` 要学会看场合 | 开会、录音、看视频、演示、全屏时都不弹；只差“正在打字” |
| 04：`imgsmall` 的 KB 按哪种算没核对 | 按 1000 算，和网站的限制一致 |
| 05：`clipboard` 要能按来源找 | 搜索会匹配来源应用的名字；只是没有单独的筛选按钮 |
| 02、05：`clipboard` 要能拆成几条、存成文件 | 有“按行拆开，一行一行粘贴”和“存成文件” |
| 05：`ocr` 要能去换行 | 结果窗口有“接成段落再复制”；只差记住选择 |
| 03：主程序有没有“最近的文件”没核对 | 文件页默认就列最近打开的 |
| 03：`webwall` 能拦网站 | 不能。它是网页壁纸，拦网站的功能目前哪里都没有 |

## 要你拍板的九件事，和不该碰的一批

### 要拍板的

**1. 在通知里直接批准 AI 的请求。** `agents` 现在的界面写着：只记会话编号、文件夹和状态，“不看你们说了什么，也不替你批准”。
- 做：少切一次窗口，Raycast 的 [ClaudeCast](https://www.raycast.com/qazi0/claudecast) 已经能在面板里回答授权问题。
- 不做：要批准就得读到它想干什么，承诺就变了。按错一次可能删文件。
- **建议：暂不做批准，只补“一键跳回那个终端”。** 真要做，就单独一个开关，默认关，显示完整命令，删除类的不给一键通过，并改写界面上的承诺。

**2. 会议记录。** 旧报告暂缓，笔记 07 主张翻案，理由是 2026 年语音产品纷纷加了它，而且录音、转写、聊天的零件我们都有。
- 做：[Granola](https://docs.granola.ai) HB 9,428，[Meetily](https://github.com/Zackriya-Solutions/meetily) 33,790★、HB 1,651。
- 不做：Granola 在加州北区被提起集体诉讼（[Chamberlain v. Granola](https://btlaw.com/en/insights/alerts/2026/what-the-granola-class-action-means-for-companies-building-and-deploying-conversation-capture-tools)，2026-07-30），指控它不告知其他人就录、默认拿数据训练。这些**都还是指控**，没有判决。
- **建议：我只同意翻一半。** 先把“录音、转写、出纪要”三步串好，由用户自己点开始。自动检测开会要等懂法律的人看过。底线是：默认关、录的时候一直有标志、递一句现成的告知文字、录音默认删、不拿去训练。

**3. 视频下载。** 旧报告定了不做，笔记 02 拿出更强的需求：Raycast [150,488](https://www.raycast.com/vimtor/video-downloader)，`yt-dlp` 在 Homebrew 一年 [766,029 次](https://formulae.brew.sh/api/analytics/install/365d.json)。
- 不做的理由更硬了：加州一位法官[没有驳回](https://torrentfreak.com/ripping-clips-for-youtube-reaction-videos-can-violate-the-dmca-court-rules/)“绕过 YouTube 防下载技术”的指控，视频能公开观看也不影响。这是初步阶段，不是最终判决。
- **建议：维持不做，不翻案。** 需求大和合不合法是两回事。留给第三方作者，官方市场也不要推荐。

**4. 读 Claude 额度。** `usage` 现在写着“Claude 的额度读不到”。
- 做：[CodexBar](https://github.com/steipete/CodexBar)（HB 54,546）证明技术上能读，[它的文档](https://raw.githubusercontent.com/steipete/CodexBar/main/docs/claude.md)写了三条路：登录令牌、命令行、浏览器登录信息。
- 不做：[Anthropic 的条款页](https://code.claude.com/docs/en/legal-and-compliance)写明，订阅登录是给 Claude Code 和自家应用用的，开发者不得收集、存放或转手 Claude.ai 的登录凭据。只读额度算不算违反，条款没有点名，我不能替律师下结论。
- **建议：不碰令牌和浏览器登录信息。** 可以研究让用户自己装的 Claude Code 去跑 `/usage`、我们只读它显示的结果，但上线前要问清楚。眼下先给 Codex 额度加“剩 20% 提醒”和“重置提醒”。

**5. 菜单栏整理。** 需求没有争议：[Ice](https://github.com/jordanbaird/Ice) HB 55,638、Hidden Bar 46,726、[Thaw](https://github.com/thaw-app/Thaw) 39,152。
- 做法有争议。[Hidden Bar 的贡献者](https://github.com/consolelabs/hidden/issues/646)在 27.4 测试版上实测，系统只认苹果自己的授权，第三方没有替代办法。[Thaw 的 12-27 发布说明](https://github.com/thaw-app/Thaw/releases)却写它旗下的 Punkto 在每个 27 版本上都默认用“Native”办法。两边说的可能不是同一条路，我没有查清。
- **建议：等 27.4 正式版再定。** 现在做，几周后可能全坏。

**6. 靠私有接口的四项：桌面空间、关笔记本屏、触控板边缘、虚拟屏。**
- 做：需求都不小，别家已经做到，也不用关系统保护。
- 不做：苹果随时能改。27.0 就让 [Mac Mouse Fix 的切桌面手势失效](https://github.com/noah-nuebling/mac-mouse-fix/issues/1871)过。
- **建议：先只试桌面空间一项。** 单独装、单独标“试验”，坏了不拖累别的工具。关笔记本屏必须先做好救急键。

**7. 从短信里取验证码。** Raycast [Messages](https://www.raycast.com/thomaslombart/messages) 57,756、[iMessage 2FA](https://www.raycast.com/yuercl/imessage-2fa) 43,420。
- 做：每天省一次切换。不做：读短信库要完全磁盘访问，这是最重的权限。
- **建议：做成 `totp` 里的可选项，默认关。** 27.3 起用户能[只给选定的文件夹](https://support.apple.com/en-us/149699)，让用户只给“信息”那一个，只看最近十分钟，不存、不联网。

**8. 双击安装包自动装好。** 省三步，但也替恶意软件省了三步。
- **建议：做，但签名没过就停下，说明原因，绝不替用户放行。** 笔记对“清除隔离标记”意见相反：01 说可以当小工具，08 说不适合。我站 08，不做。

**9. 歌词。** 笔记 07 列为新工具，01、04、09 都认为旧理由没变。[LyricsX](https://github.com/ddddxxx/LyricsX) HB 1,850。
- **建议：维持暂缓。** 歌词有版权，读“正在播放”的接口也在收窄，需求数据不足以翻案。

### 不适合做的

| 是什么 | 为什么 |
|---|---|
| NTFS 读写、虚拟声卡、键鼠共享 | 要驱动或长期维护；装错会丢文件、没声音。旧结论不变 |
| 风扇控制、绕过系统的充电控制 | 会伤硬件，27 上接口也收紧了。旧结论不变 |
| 应用防火墙、按应用限速、只让一个应用走 VPN | 要网络扩展，出错就断网。[LuLu](https://objective-see.org/products/lulu.html) 免费且够好 |
| 抓包、数据库、Git、接口调试的完整客户端 | 免费的专业软件很强。只做“看一眼” |
| 文件管理器、整条替换程序坞、自动平铺窗口 | 要改掉用户整套习惯 |
| 录制和回放键鼠、连点器 | 窗口挪一下就点错；游戏里会当外挂 |
| 微信多开、导聊天记录、去广告 | 可能封号，也可能碰到别人的隐私 |
| 刷脸解锁、替用户存登录密码 | 普通摄像头能被照片骗过 |
| 共享屏幕时隐身的 AI、假装在场的摄像头 | 帮人骗同事 |
| 打开付费墙、下载网页字体 | 版权 |
| 临时邮箱、热搜聚合、内网穿透 | 靠别人的服务，常被封，坏了怪我们 |
| 自己做输入法 | 另一个产品 |
| 网盘挂载 | 接口常变，还要保管账号 |
| 手机端应用、只管一个品牌的外设 | 体量不对 |
| 第三方服务的整套客户端（Notion、Slack、Linear 等） | Raycast 上装机很高，但每家都要账号和长期维护。留给第三方作者 |

## macOS 27.3 让权限更贵，27.0 让两条老路走不通

**27.3 把“控制别的应用”拆成两项。** 苹果的[开发者新闻](https://developer.apple.com/news?id=oqng0zjk)（2026-11-16）和[发布说明](https://developer.apple.com/documentation/macos-release-notes/macos-27_3-release-notes)写明：普通工具走“系统与 App 保护覆盖”，“辅助功能”留给辅助软件。用户可以只挑几个应用，也可以要求每次都问。已经给过的权限继续有效。

| 变化 | 影响谁 | 该做什么 |
|---|---|---|
| 新用户给权限更麻烦，还可能只给一部分 | 所有要控制别家应用的工具：`windows`、`snippets`、`menusearch`、`keymap`、`mouse`、`switcher`、`dictation`、`translate`；新工具里的访达小修补、键盘点屏幕、动作面板、弹条 | 只给了一部分也要能用，别整个罢工。主程序的引导文案**已经改成新名字**，已核对 |
| 控制别家应用时，菜单栏出现提示标志 | 同上 | 在引导页先说明，免得用户以为中毒。能不能关掉，说法相反：[LinearMouse 的讨论](https://github.com/linearmouse/linearmouse/issues/1562)说能逐个应用关，[Supercharge 官网](https://sindresorhus.com/supercharge)说关不掉。要在真机上看 |
| “输入监控”只够旁听，不能改按键 | `keymap`、`mouse`、`scroll` | 不能拿它当便宜的替代（[同一讨论](https://github.com/linearmouse/linearmouse/issues/1562)，是用户说法） |
| 完全磁盘访问[可以只给选定的文件夹](https://support.apple.com/en-us/149699) | `bookmarks` 读 Safari、`totp` 读短信、权限体检 | 按文件夹要，不要整盘 |
| 空格预览[自带 Markdown 排版](https://9to5mac.com/2026/11/03/macos-27-3-adds-native-markdown-rendering-to-quick-look/) | 空格预览补全 | 别再拿 Markdown 当卖点。旧报告在本机试缩略图时没看到排版效果，空格预览仍没验证 |

**27.0 的变化。**

| 变化 | 影响谁 | 该做什么 |
|---|---|---|
| 读别家应用的数据[默认拒绝，不再弹窗问](https://github.com/maxgoedjen/secretive/issues/839)（引自苹果 27 发布说明） | 微信文件、`cleanup`、`appclean`、备忘录搜索 | 读不到时说明去哪里打开，不要当成“没有内容” |
| 应用在后台跑，系统会[通知用户](https://support.apple.com/en-us/125671)，用户能在程序坞上停掉它 | Atlas 自己；所有常驻工具 | 被停掉以后要能认出来，并说清后果 |
| 整条菜单栏变成一个窗口 | 菜单栏整理、`menusearch` 找图标 | 旧的藏图标办法失效 |
| 模拟切桌面的手势[失效过](https://github.com/noah-nuebling/mac-mouse-fix/issues/1871) | `mouse` 的“按住拖动切换桌面”、桌面空间助手 | 在 27 上实测这个现有功能 |
| Xcode 27 [换掉模拟器应用](https://github.com/okwasniewski/MiniSim/issues/158) | 模拟器面板、`cleanup` 里模拟器那条 | 核对路径还对不对 |

**27.4** 的发布说明，我这次取到的内容里没有这些相关条目。菜单栏的变化只有第三方报告。

## 这些结论站得住多少

**没读到的地方。**
- Reddit 全站打不开。票数来自公开频道转存的月度汇总，看不到评论。
- Product Hunt 打不开。知乎、即刻、掘金、Linux.do、少数派多数只看了搜索摘要。
- V2EX 看过原帖，但送码帖回复虚高，没有当证据用。

**我亲自复查过的。** 第一档里的 Raycast 装机、HB 装机、星数和 HN 分数，都在 2026-12-28 重新取过，和笔记基本一致。苹果的权限说明、Granola 案的律所解读、YouTube 案的报道、Anthropic 条款页、Hidden Bar 的讨论也重新看过。

**没有复查、按笔记转述的。**
- 第二档和第三档里，部分 HB 数字、星数、Setapp 评分、uTools 和 Quicker 的数字。
- PopClip 和 Quicker 的名次。
- 中文产品的价格。Swift Quit 的官网这次证书出错，打不开；装机数取到了。

**笔记之间、笔记和旧报告之间对不上的。** 正文已经写了七处：动作圈放哪、键盘点屏幕归谁、安卓传文件做不做、隔离标记清不清、歌词做不做、菜单栏还能不能做、27.3 的提示标志能不能关。另外还有三处：
- 空格预览：01 把它当首选空白，08 说单靠 Markdown 不值得做。我按“去掉 Markdown 后还剩什么”放在第二档中段。
- 会议记录：07 说可以翻案，旧报告说暂缓。我取中间，见“要拍板的”第 2 条。
- Homerow 的价格：旧报告的 $50 来自第三方摘要，这次官网写 $25 买断，以这次为准。

**靠不住的数字。**
- 星数能看到总数，看不到来源。Filee 和 cc-switch 这类短期暴涨的，只当“有人关注”。
- Quicker 有几个动作写着上百万用户，点赞却只有几百，像是默认自带的，没有采用。
- Raycast 和 HB 都偏开发者。发票、证件照、朗读这类普通人的需求，在这些数字里一定偏低。

**没核对代码的。** 第三档多数没核对。补充表里写了“没核对”“没看到”的，动手前要再读一遍。Windows 那边的代码我没有查。

**没有试过、但会改变结论的。**
- NSH 能不能打包“快速查看”扩展。
- 拖文件时不要权限就能出动作圈，只有 OpenShelf 的说明文件这么说。
- 合盖不睡、关笔记本屏、换桌面这几样，在 27.3 上稳不稳。

## 建议的顺序

工具已经有 118 个，再加十个，用户更难发现它们。所以第一步不是写新工具，而是主程序的两处小改：**市场按“新上架、最近更新”排，搜索框里直接填参数**。发布时间已经在总表里，这一步最便宜，后面每个新工具都受益。

然后分两批。先做朗读、计时器、最近下载这三个小的，它们几乎不要权限，能马上看出有没有人用；同时补日历整屏提醒和截图放大镜。再做最近项目、提醒事项、Homebrew、网络诊断、窗口小窗、动作圈。访达小修补放最后：需求最稳，但它是第一批里唯一一个绕不开重权限的，应该等“只给一部分权限也能用”的做法定下来。
