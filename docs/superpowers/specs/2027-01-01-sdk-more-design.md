# 开发包再补一轮：AI 动手、截图录屏、操作界面，和其余缺的

2027-01-01。接着 `2026-12-31-atlas-sdk-full-design.md` 做。用户定的：上一轮查出来缺的都补上，然后让官方工具用起来。

标记：**[实测]** 在这台 Mac 或代码里看过；**[要试]** 动手时先证实，不成就照写的退路走。

## 1. 定下来的几条

- 每样能力照旧：活在 `app/work` 或 `app/senses` 里做，登记进 `permissions.rs`、`works.rs`，写进 `sdk/src/`，`sdk/escape/` 加一条越权检查。
- 接口版本从 1.8 升到 1.9。没发布过，不写兼容代码。
- 通讯录、位置这次不加，等有工具要。
- 仍然不给“每个按键都告诉我”的接口。按键音由 Atlas 自己放，见第 8 节。
- 会弹到用户面前的，照旧只有用户刚用过那个工具才做。

## 2. AI：按格式回答，调用工具自己的函数

```ts
const { data } = await ai.ask({
  turns: [{ role: "user", text }],
  shape: { type: "object", properties: { title: { type: "string" }, due: { type: "string" } }, required: ["title"] },
}).done;

ai.ask({
  turns,
  tools: [{ name: "find_note", describe: "Search the user's notes", input: { … }, run: async ({ words }) => find(words) }],
});
```

- `shape` 是 JSON Schema 的一小部分：`object`、`array`、`string`、`number`、`integer`、`boolean`、`enum`、`required`、`description`。写了别的，调用时就报错。
- 官方接口用它自己的格式参数；别的兼容接口不一定支持，只写进要求里 **[要试]**。不管哪种，`atlas-ai` 都自己再核对一遍；不对就把错处告诉它，重答一次，还不对抛 `AiError` 的 `shape`。
- `tools` 最多 32 个。`run` 在工具自己的引擎里跑，它能做的事不超过工具已有的权限，所以不另问用户。结果最多 64 KB，超了截断并告诉 AI。
- 复用 `atlas-ai` 里“AI 对话用能力”那条路（`use_tool`、`answer`）**[实测]**，差别只在 `ai.rs`：名字是工具自己给的，就送回工具的引擎，不走 `door.rs`。
- 用过函数以后不换备用的那家，免得做两遍。这条现在就有。
- 本机命令（Claude、Codex 那几个）不许动手，`tools` 对它们抛 `AiError` 的 `tools`；`shape` 照样能用。`ai.now()` 多一项 `tools`，说现在这家行不行。
- 权限还是 `ai.ask`。

## 3. 截图和录屏

```ts
await screen.shot({ what: "screen" | "front" | { window: id }, cursor?: boolean }); // Held
await screen.scroll(); // 用户框一块再往下滚，拼成一张长图
const film = screen.record({ what, sound, mic, fps, to }, { onState });
film.pause(true); await film.end();
```

- 权限沿用 `screen.capture`。用户没在用这个工具时要截、要录，另要新权限 `screen.background`，授权小窗里写明“不用的时候也会截屏”。
- 录屏一直有标记：Atlas 在那块屏的角上放一个小条，写着哪个工具在录、录了多久，带“停止”。工具关不掉它，也挪不走；录像里没有它。
- 录屏单独占一个程序（`APART`），别的活崩了不断录。边录边写，断了用 `screen.recover` 找回，写法照 `audio.record`。
- Mac 把 `tools/record` 的写文件部分和 `tools/capture/native/scroll` 搬进 `app/senses`；Windows 用 `tools/shared/capture_win` 已有的实现接进 `app/work`。
- 不进开发包的：标注编辑器、录前的选区条、剪辑台、摄像头小窗。它们是“截图”“录屏”两个工具自己的界面。

## 4. 看和操作别的应用的界面

```ts
const page = await elements.look({ pid?, within?, deep? });
// { app, id, items: [{ ref, role, name, value, on, focused, secret, box, kids }] }
await elements.click(ref);
await elements.fill(ref, "文字");
await elements.scrollTo(ref);
```

- 新权限 `elements.control`，归在最敏感的一档。只看菜单的 `elements.read` 不包含它。
- **密码框**：只说有这么一个（`secret: true`），不给内容，也不许填。
- **碰不得的应用**：Atlas 自己、系统设置、钥匙串访问、密码、登录和授权窗口。一律 `denied`，名单写死在能力程序里。
- **点之前再认一遍**：`ref` 只在这次读到的里面有效；点之前核对种类、名字和位置，对不上抛 `gone: element`，不猜。
- **什么时候能做**：用户刚用过这个工具，或者是用户自己打开的“连着做”、自动化规则、给 AI 的能力。别的时候 `denied`。
- **看得见**：做的时候屏幕下方写“某某正在操作某应用”，按 `Esc` 马上停，后面的都不做。
- 一次最多读 2000 个、最深 40 层，超了把 `cut` 设成 `true`。
- Mac 用辅助功能，Windows 用 UI Automation（`menus.rs` 已经在用 **[实测]**）。

## 5. 写测试用的假回答：`atlas-sdk/test`

```ts
import { fake } from "atlas-sdk/test";
const atlas = fake({ "files.read": ({ path }) => "内容", permissions: ["files.read:~/Notes"] });
expect(atlas.calls("files.write")).toHaveLength(1);
```

- 没写到的调用给一份像样的默认回答；清单里没申请的权限，照真的那样抛 `denied`。
- `permissions.rs` 生成一份“哪个函数要哪项权限”给它用，由 `sdk/list.py` 写，两边不会走样。
- 做完以后把几个官方工具的测试换过来，证明够用。

## 6. 快捷指令和网站登录

**快捷指令**：`shortcuts.list()`、`shortcuts.run(id, { text, files })`，按编号跑，改了名字也找得到；用系统的 `/usr/bin/shortcuts`。新权限 `shortcuts.run`。只有 Mac。

**网站登录**：

```ts
await signIn.start("github", { authorize, token, client, scopes });
await net.send(url, { headers: { Authorization: { secret: "github", before: "Bearer " } } });
```

- 用浏览器登录，回到本机 `127.0.0.1` 的临时端口，带 PKCE 和 `state`。只支持设备码的网站（例如 GitHub 的公开应用）走设备码：给用户看一串码，等他在网页上填。
- 令牌直接进 `secrets`，工具只写名字，看不到内容；快过期时 Atlas 自己换新。
- 换令牌的主机要写在清单的 `network:` 里。登录只有用户刚用过工具时才开始。

## 7. 显示器和桌面空间

- `displays.list()`、`displays.set(key, { light, dark, contrast, volume })`、`displays.onChanged()`。新权限 `displays.control`。搬 `tools/displays` 的实现；Windows 用系统的显示器控制接口。工具停了，软件压暗马上还原。
- `spaces.list()`、`spaces.go(n)`、`spaces.onChanged()`。苹果没有公开接口，搬 `tools/spaces` 现在“每一步都核对、不行就退回快捷键”的做法。系统改了就抛 `unsupported`。只有 Mac。

## 8. 按键音

`sounds.keys({ pack, volume, up })`，返回停下用的。听键盘、挑声音、放声音都在能力程序里，工具只给一套声音文件和音量，**收不到任何按键**。密码框里不响。新权限 `input.sound`。

## 9. 大表格

```ts
const sheet = await table.open(path | { text });
sheet.about; // 行数、列名、哪几列是数字、编码
await sheet.view({ filters, sort }); await sheet.rows(from, to); await sheet.find(text);
await sheet.copy({ from, to, columns, as }); await sheet.export({ as, folder });
```

把 `tools/json/rust` 搬进 `app/work`，最多 300 MB，只读，两个系统一样。能读哪里照 `files.read` 的规矩。

## 10. 打印、标签

- `files.print(path)`：打开系统的打印窗口，由用户按打印。只有 Mac：Windows 没有给别的程序用的通用打印窗口。
- `files.tags(paths)`、`files.setTags(path, tags)`：访达的标签。Windows 没有这东西，抛 `unsupported`。
- **按意思找（不做）**：试过系统自带的句子模型和上下文模型，中英文混着的 12 个问题里最好的只有 4 个第一条就对。太不准，不放出来；以后要做，用本地模型另试。

## 11. Windows 上缺的

| 能力 | 做法 | 说明 |
|---|---|---|
| 检查应用更新 | `winget` | 没装的抛 `unsupported` |
| 清理应用残留 | 按卸载记录找文件夹和注册表项 | 先列出来，删的进回收站；注册表项先导出一份 |
| 语音识别、实时字幕 | 本地模型，第一次用时下载 | 下载前说清多大、从哪来 |
| 抠图、翻译 | 同上 | 模型的许可证要允许商用，查清再选 |
| 日历、提醒事项 | 这次不做 | 系统接口只给商店打包的应用用 **[要试]**；以后可以用第 6 节的登录接微软账号 |

没有 Windows 真机，这一节只能做到编译和计算部分的测试，文档里照实写。

## 12. 官方工具换过去

| 工具 | 换什么 |
|---|---|
| 显示器、桌面空间、按键音、JSON | 去掉自带程序，全用开发包 |
| 截图、录屏 | 截、滚、录用开发包；标注、选区、剪辑台留着自己的程序 |
| 自动化 | 动作多三种：点界面、填界面、运行快捷指令 |
| 翻译、订阅、AI 对话 | 要固定格式的改用 `shape` |
| 要贴密钥的 | 逐个看对方支不支持登录，支持的加上，贴密钥的留着 |
| 笔记、片段 | `language.embed` 试出来够准才加“按意思找” |

抓包、局域网传文件仍带自己的程序：一个要解析系统抓包的输出，一个是完整的传输协议，别的工具用不上。

**规矩**：换过去以后功能不能少、不能变慢。少了的先补开发包，补不了就不换，写明原因。

## 13. 分几批做

1. AI、`atlas-sdk/test`、大表格、快捷指令。互不相干，先做完先用。
2. 操作界面、截图录屏。要的权限最重，越权检查和真机试最多。
3. 显示器、桌面空间、按键音、网站登录、打印、标签。
4. Windows 补的几样。
5. 官方工具换过去，文档、市场权限名单一起更新。

每批做完都要过：`cargo test`、`nsh check`、界面测试、`sdk/escape/run.sh`、两个 crate 的 Windows 编译检查、`sdk/list.py --check`。

## 14. 要用户在场才能试的

真的截屏录屏、操作别的应用、切桌面、调亮度、打印、登录真账号。都留到最后一起请用户试，不自己偷偷做。
