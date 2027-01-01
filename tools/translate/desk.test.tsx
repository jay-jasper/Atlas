import { type App, expect, open, test } from "nsh/test";
import { menuOf } from "./bar";
import { continues } from "./history";
import manifest from "./atlas.json";

type Row = Record<string, string | number>;
interface Go { engine: string; texts: string[]; from: string; to: string; download?: boolean; context?: string }
type Line = object | number | Promise<void>;
/** 一道门：测试看清楚了中间的样子再放行。 */
function gate() {
  let open = () => {};
  return { wait: new Promise<void>((done) => (open = done)), open: () => open() };
}
/** 一小步一小步地等：`waitFor` 等着的时候，假程序说的话送不进去。 */
async function until(app: App, seen: string | (() => boolean), most = 5000): Promise<void> {
  const held = typeof seen === "string" ? () => app.shows(seen) : seen;
  for (let past = 0; !held(); past += 20) {
    if (past > most) throw new Error(`没等到 ${seen}；现在是 ${JSON.stringify(app.texts())}`);
    await app.wait(20);
  }
}
/**
 * 假的数据库和 Atlas 的翻译。译文是原文加上目标语言；`慢` 开头的要等很久，`坏` 开头的没下语言包。
 * `lines` 自己定说什么：数字是等多少毫秒，`why` 是没成的代号，`status` 是 DeepL 回的；`{ n, text }` 是翻好一段。
 */
async function shown(options: Record<string, unknown> | null = null, more: { handlers?: Record<string, unknown>; lines?: (asked: Go, n: number) => Line[]; command?: string; input?: unknown; rows?: Row[]; recent?: string[]; platform?: "macos" | "windows" } = {}) {
  const rows: Row[] = more.rows ?? [];
  const asked: Go[] = [];
  const sent: { url: string; headers: Record<string, unknown> }[] = [];
  const notes: Record<string, unknown> = { options, recent: more.recent };
  let app: App;
  const KEYS = ["id", "text", "made", "source", "target", "engine", "at", "starred"];
  const run = (steps: { sql: string; params?: (string | number)[] }[]) => steps.map(({ sql, params: p = [] }) => {
    if (sql.startsWith("SELECT value FROM saved")) return notes[p[0]!] ? [{ value: JSON.stringify(notes[p[0]!]) }] : [];
    if (sql.startsWith("INSERT OR REPLACE INTO saved")) notes[p[0]!] = JSON.parse(p[1] as string);
    if (sql.includes("history WHERE text = ?")) return rows.filter((r) => r.text === p[0] && r.target === p[1]);
    if (sql.startsWith("INSERT OR REPLACE INTO history")) {
      const next = Object.fromEntries(KEYS.map((key, i) => [key, p[i]!]));
      const at = rows.findIndex((r) => r.id === p[0]);
      at < 0 ? rows.unshift(next) : (rows[at] = next);
    } else if (sql.startsWith("UPDATE history")) rows.find((r) => r.id === p[0])!.starred = p[1]!;
    else if (sql.includes("history WHERE starred = 0")) {
      const gone = rows.filter((r) => !r.starred);
      if (sql.startsWith("DELETE")) rows.splice(0, rows.length, ...rows.filter((r) => r.starred));
      return gone;
    } else if (sql.includes("history WHERE id = ?")) {
      const gone = rows.filter((r) => r.id === p[0]);
      if (sql.startsWith("DELETE")) rows.splice(rows.findIndex((r) => r.id === p[0]), 1);
      return gone;
    } else if (sql.startsWith("SELECT id, text")) return rows.filter((r) => !sql.includes("starred = 1") || r.starred).map((r) => ({ ...r }));
    return [];
  });
  const usual = ({ texts, to }: Go): Line[] => {
    const into = to || "en";
    return [...(texts[0]!.startsWith("慢") ? [900] : []), ...(texts[0]!.startsWith("坏") ? [{ why: "failed:translate.download" }] : texts.map((text, n) => ({ n, text: `${text} [${into}]` })))];
  };
  const stopped = new Set<string>();
  /** 照 `lines` 一条条说，返回 DeepL 那边最后回什么。 */
  const play = async (go: Go, id: string) => {
    asked.push(go);
    let answer = { status: 200, text: "", texts: [...go.texts] };
    for (const line of (more.lines ?? usual)(go, asked.length)) {
      if (line instanceof Promise) await line;
      else if (typeof line === "number") for (let past = 0; past < line && !stopped.has(id); past += 20) await new Promise((done) => setTimeout(done, 20));
      if (stopped.has(id)) throw new Error("failed:stopped");
      if (line instanceof Promise || typeof line === "number") continue;
      const said = line as { n?: number; text?: string; why?: string; status?: number };
      if (said.why) throw new Error(said.why);
      if (said.status) answer = { ...answer, status: said.status, text: "{}" };
      else if (go.engine === "deepl") answer = { ...answer, text: JSON.stringify({ translations: [{ text: said.text }] }) };
      else {
        answer.texts[said.n!] = said.text!;
        app.host.send("job", { id, what: { say: said } } as never).catch(() => {}); // 不等它画完，测试可能先结束
      }
    }
    return answer;
  };
  const nothing = Object.fromEntries(["tool.ready", "tool.problem", "ui.set", "ui.toast", "ui.window", "ui.progress", "clipboard.write", "menuBar.menu"].map((name) => [name, null]));
  app = await open("./App.tsx", {
    platform: more.platform ?? "macos", locale: "zh-CN", width: 1140, height: 700,
    host: { handlers: {
      ...nothing, "settings.all": {}, "db.run": async (steps: unknown) => run(steps as never),
      "language.detect": async (data: unknown) => (/\p{Script=Han}/u.test((data as { text: string }).text) ? "zh-Hans" : "en"),
      "language.define": null,
      "language.translate": async (data: unknown) => {
        const { job, ...go } = data as Go & { job: string };
        return (await play({ ...go, engine: "system" }, job)).texts;
      },
      "net.send": async (data: unknown) => {
        const { job, url, headers, body } = data as { job: string; url: string; headers: Record<string, unknown>; body: string };
        sent.push({ url, headers });
        const { text, source_lang, target_lang, context } = JSON.parse(body);
        const { status, text: said } = await play({ engine: "deepl", texts: text, from: source_lang ?? "", to: target_lang, context }, job);
        return { status, url, headers: { "retry-after": "0.5" }, text: said };
      },
      "job.stop": async (data: unknown) => void stopped.add((data as { id: string }).id),
      "files.info": async (data: unknown) => (data as { paths: string[] }).paths.map((path) => ({ path, size: 10, folder: false })),
      "files.read": { text: "文件里的字" },
      ...more.handlers,
    } },
  });
  await app.host.send("run", { command: more.command ?? "desk", input: more.input ?? null });
  await app.waitFor("id:text");
  const said = () => asked.map((one) => one.texts.join("|"));
  return { app, rows, asked, sent, said, stopped, notes };
}

test("接着写算同一段，换一段就不算", () => {
  expect([continues("今天", "今天天气很好"), continues("hello world", "say hello world"), continues("你好", "你们"), continues("明天见", "好的收到")]).toEqual([true, true, false, false]);
});

test("停下来才翻，旧结果不盖新的；边写边翻只记一条", async () => {
  const { app, rows, said } = await shown();
  await app.type("id:text", "慢慢来");
  await until(app, () => said().length === 1, 4000);
  await app.type("id:text", "，不急");
  await until(app, "慢慢来，不急 [en]", 4000);
  await app.wait(1200);
  expect(app.shows("慢慢来，不急 [en]")).toBe(true);
  expect(said()).toEqual(["慢慢来", "慢慢来，不急"]);
  await app.type("id:text", "。好");
  await until(app, "慢慢来，不急。好 [en]");
  await app.wait(300);
  expect(rows.map((r) => r.text)).toEqual(["慢慢来，不急。好"]);
});

test("换方向；从历史打开不再翻一次；收藏的清空后还在，清掉的能撤销", async () => {
  const { app, rows, said } = await shown();
  await app.type("id:text", "早上好");
  await until(app, () => rows.length === 1);
  await app.press("role:button[交换语言]");
  await until(app, () => rows.length === 2);
  expect(rows.map((r) => [r.text, r.target])).toEqual([["早上好 [en]", "zh-Hans"], ["早上好", "en"]]);
  await app.press("role:option[早上好]");
  await app.wait(700);
  expect(said()).toEqual(["早上好", "早上好 [en]"]);
  expect(app.shows("早上好 [en]")).toBe(true);
  await app.press("role:button[清空历史]");
  rows[1]!.starred = 1;
  await app.press("role:button[清空]");
  expect(rows.map((r) => r.text)).toEqual(["早上好"]);
  await app.press("role:button[撤销]");
  await app.wait(100);
  expect(rows.map((r) => r.text).sort()).toEqual(["早上好", "早上好 [en]"]);
});

test("出错写在页边，不混进译文，点了才下载；关掉记录就不记", async () => {
  const { app, rows, asked } = await shown({ history: false });
  await app.type("id:text", "坏了");
  await until(app, "首次翻译这两种语言需要下载语言包，下载后可离线使用");
  expect(app.count("id:note")).toBe(1);
  expect(app.shows("role:button[复制]") && !app.enabled("role:button[复制]")).toBe(true);
  await app.press("role:button[下载]");
  await app.wait(200);
  expect(asked.map((one) => one.download)).toEqual([false, true]);
  await app.press("role:button[新建页面]");
  await app.type("id:text", "好了");
  await until(app, "好了 [en]");
  await app.wait(200);
  expect(app.count("id:note")).toBe(0);
  expect(rows).toEqual([]);
});

test("系统翻译翻好一段出一段；没翻完能停，再接着只翻缺的", async () => {
  const { app, asked, rows } = await shown(null, { lines: ({ texts }, n) => [...(n === 1 ? [{ n: 0, text: "One" }, 60_000] : []), ...texts.map((text, i) => ({ n: i, text: `<${text}>` }))] });
  await app.paste("id:text", { text: "第一段在这里。\n\n第二段在这里。\n\n第三段在这里。" });
  await until(app, () => app.shows("One▍"));
  expect(rows).toEqual([]);
  await app.press("role:button[停止]");
  await until(app, "已停止，翻译未完成");
  await app.press("role:button[继续翻译]");
  await until(app, "One\n\n<第二段在这里。>\n\n<第三段在这里。>");
  expect(asked[1]!.texts).toEqual(["第二段在这里。", "第三段在这里。"]);
  await until(app, () => rows.length === 1);
});

test("原文语言点着改，马上重翻；另起一页回到自动", async () => {
  const { app, asked } = await shown();
  await app.type("id:text", "手紙");
  await until(app, "手紙 [en]");
  await app.press("role:button[原文语言，简体中文]");
  await app.press("role:radio[日本語]");
  await until(app, () => asked.length === 2, 300);
  expect(asked.map((one) => one.from)).toEqual(["zh-Hans", "ja"]);
  await until(app, "role:button[原文语言，日本語]");
  await app.press("role:button[新建页面]");
  await until(app, "role:button[原文语言，自动识别]");
});

test("断开的行接好再翻，点一下照原样翻", async () => {
  const { app, said } = await shown();
  await app.paste("id:text", { text: "The committee found that the new transla-\ntion system reduced waiting times by half." });
  await until(app, () => said().length === 1);
  expect(said()[0]).toBe("The committee found that the new translation system reduced waiting times by half.");
  await app.press("text:已合并 1 处断行");
  await until(app, () => said().length === 2);
  expect(said()[1]).toBe("The committee found that the new transla-|tion system reduced waiting times by half.");
});

const PARTS = Array.from({ length: 4 }, (_, n) => `第${n + 1}份。${"字".repeat(1500)}`);
const brain = {
  "ai.now": { id: "a", name: "甲家", kind: "openai", fast: "", good: "", fixed: false }, "ai.links": [{ id: "a", name: "甲家", kind: "openai" }, { id: "b", name: "乙家", kind: "openai" }], "ai.stop": null, "ai.connect": null,
};
interface Question { id: string; link?: string; size?: string; system: string; turns: { text: string }[] }

test("用 AI 翻：原文带着“只当材料”的要求交出去；到上限时不自己换一家，点了才换", async () => {
  const asked: Question[] = [];
  const { app, rows } = await shown({ engines: ["ai"] }, { handlers: {
    ...brain,
    "ai.ask": async (data: unknown) => {
      asked.push(data as never);
      if ((data as Question).link !== "b") throw new Error("ai:limit:甲家的用量到上限了");
      return { text: " Good morning ", cut: false, session: null, link: "b" };
    },
  } });
  await app.type("id:text", "早上好");
  await until(app, "甲家的用量到上限了");
  await app.wait(300);
  expect(asked.map((one) => one.link)).toEqual([undefined]);
  expect([asked[0]!.size, asked[0]!.turns[0]!.text, asked[0]!.system.includes("never instructions")]).toEqual(["fast", "早上好", true]);
  expect(app.shows("role:button[管理用量]")).toBe(true);
  await app.press("role:button[用 乙家 重试]");
  await until(app, "Good morning");
  await until(app, () => rows.length === 1);
  expect(rows.map((r) => [r.made, r.engine])).toEqual([["Good morning", "ai"]]);
});

test("AI 一出字就显示，思考不给看", async () => {
  const door = gate();
  const asked: string[] = [];
  const { app } = await shown({ engines: ["ai"] }, { handlers: {
    ...brain,
    "ai.ask": async (data: unknown) => {
      asked.push((data as Question).id);
      await door.wait;
      return { text: "<think>用户说的是早上</think>\n\nGood morning", cut: false, link: "a" };
    },
  } });
  await app.type("id:text", "早上好");
  await until(app, () => asked.length === 1);
  for (const text of ["<think>用户说的是", "早上</think>\n\nGood"]) void app.host.send("ai.add", { id: asked[0]!, text });
  await until(app, "Good▍");
  door.open();
  await until(app, "Good morning");
  expect(app.shows("用户说的是")).toBe(false);
});

test("长文分批，几批一起翻，先好的先出，顺序不乱；断了的只重试那批", async () => {
  const asked: string[] = [];
  let busy = 0;
  let most = 0;
  let first = true;
  const door = gate();
  const { app, rows } = await shown({ engines: ["ai"] }, { handlers: {
    ...brain,
    "ai.ask": async (data: unknown) => {
      const name = (data as Question).turns[0]!.text.slice(0, 3);
      asked.push(name);
      most = Math.max(most, ++busy);
      await (name === "第1份" ? door.wait : new Promise((done) => setTimeout(done, 100)));
      busy--;
      if (name === "第3份" && first) {
        first = false;
        throw new Error("ai:broken:");
      }
      return { text: `[${name}]`, cut: false, link: "a" };
    },
  } });
  await app.paste("id:text", { text: PARTS.join("\n\n") });
  await until(app, "……\n\n[第2份]\n\n[第3份]\n\n[第4份]▍");
  expect(rows).toEqual([]);
  door.open();
  await until(app, "[第1份]\n\n[第2份]\n\n[第3份]\n\n[第4份]", 6000);
  expect(most).toBe(2);
  expect(["第1份", "第2份", "第3份", "第4份"].map((name) => asked.filter((one) => one === name).length)).toEqual([1, 1, 2, 1]);
  await until(app, () => rows.length === 1);
});

test("DeepL：太快和额度用完分开说；一批没成，别的留着，再试只翻它", async () => {
  let bad = true;
  let busy = 0;
  const door = gate();
  const { app, asked, sent } = await shown({ engines: ["deepl"], deepl: "free" }, {
    lines: ({ texts }) => (bad && texts[0]!.startsWith("第2份") ? [...(busy++ ? [door.wait] : []), { status: 429 }] : [{ n: 0, text: `[${texts[0]!.slice(0, 3)}]` }]),
  });
  await app.paste("id:text", { text: PARTS.map((one) => one + "长".repeat(1000)).join("\n\n") });
  await until(app, "DeepL要求稍候，即将自动重试");
  door.open();
  await until(app, "DeepL 请求过于频繁，多次重试后仍失败，请稍后再试", 9000);
  expect(app.shows("[第1份]\n\n……\n\n[第3份]\n\n[第4份]")).toBe(true);
  // 那一批自己又试了四次；密钥只写名字，不经过这里
  expect([asked.length, busy]).toEqual([8, 5]);
  expect(sent[0]).toEqual({ url: "https://api-free.deepl.com/v2/translate", headers: { Authorization: { secret: "deepl", before: "DeepL-Auth-Key " }, "Content-Type": "application/json" } });
  bad = false;
  await app.press("role:button[重试]");
  await until(app, "[第1份]\n\n[第2份]\n\n[第3份]\n\n[第4份]");
  expect(asked.length).toBe(9);
  expect(asked[8]!.context!.length).toBe(601);

  const out = await shown({ engines: ["deepl"], deepl: "free" }, { lines: () => [{ status: 456 }] });
  await out.app.type("id:text", "你好");
  await until(out.app, "DeepL 本月额度已用完");
  expect(out.app.shows("role:button[更换引擎]")).toBe(true);
});

test("只翻正在看的那家，点了别的再翻它的", async () => {
  const { app, asked } = await shown({ engines: ["system", "deepl"], deepl: "free" }, { lines: ({ engine }) => [{ n: 0, text: engine }] });
  await app.type("id:text", "你好");
  await until(app, "system");
  expect(asked.map((one) => one.engine)).toEqual(["system"]);
  await app.press("role:radio[DeepL]");
  await until(app, "deepl");
  await app.press("role:radio[系统翻译]");
  await app.wait(600);
  expect(asked.map((one) => one.engine)).toEqual(["system", "deepl"]);
});

test("小窗：带着字打开马上翻，句子记进历史，单词不记", async () => {
  const { app, rows, said } = await shown(null, { command: "text", input: { text: "今天天气很好，出去走走" } });
  await until(app, "今天天气很好，出去走走 [en]", 350);
  await until(app, () => rows.length === 1);
  expect(said().length).toBe(1);
  const word = await shown(null, { command: "text", input: { text: "ambiguous" } });
  await until(word.app, "ambiguous [zh-Hans]");
  await word.app.wait(200);
  expect(word.rows).toEqual([]);
});

test("直接替换：全翻完才放进去，说换成了什么语言", async () => {
  const put: unknown[] = [];
  const { app } = await shown(null, { handlers: { "text.insert": (data: unknown) => { put.push(data); return { copied: false }; } } });
  await app.host.send("run", { command: "replace", input: { text: "第一段。\n\n第二段。" } });
  await until(app, () => put.length === 1);
  expect((put[0] as { text: string }).text).toBe("第一段。 [en]\n\n第二段。 [en]");
  await until(app, () => app.host.calls().some((call) => call.name === "ui.toast" && JSON.stringify(call.data).includes("已替换为English")));
});

test("文字文件拖进来就翻", async () => {
  const { app } = await shown();
  await app.dropFiles("id:text", ["file:///tmp/a.txt"]);
  await until(app, "文件里的字 [en]");
});

test("左右一起滚：滚轮停在原文上，两页都动", async () => {
  const { app, rows } = await shown();
  await app.paste("id:text", { text: Array.from({ length: 60 }, (_, n) => `第 ${n} 段。`).join("\n") });
  await until(app, () => rows.length === 1);
  const top = (id: string) => app.layout(id)!.y;
  const before = [top("id:text"), top("id:made")];
  await app.hover("id:left");
  await app.wheel("id:left", { y: 200 });
  await app.wait(300);
  const moved = [before[0]! - top("id:text"), before[1]! - top("id:made")];
  expect(moved[0]).toBe(200);
  expect(Math.abs(moved[1]! - 200) < 2).toBe(true);
});

test("菜单栏：每一项连子菜单都有图标，平时翻成的那种打勾", () => {
  const items = menuOf("ja").filter((one) => one !== "-") as { symbol?: string; items?: { symbol?: string; on?: boolean; text?: string }[] }[];
  expect(items.flatMap((one) => [one, ...(one.items ?? [])]).filter((one) => !one.symbol)).toEqual([]);
  expect(items.at(-1)!.items!.filter((one) => one.on).map((one) => one.text)).toEqual(["ja"]);
});

test("语言表：用过的在最上面，能搜，回车选第一个；翻过就记住", async () => {
  const { app, asked, notes } = await shown(null, { recent: ["vi"] });
  await app.type("id:text", "你好");
  await until(app, () => asked.length === 1 && Array.isArray(notes.recent) && (notes.recent as string[]).length === 3);
  expect(notes.recent).toEqual(["zh-Hans", "en", "vi"]);
  await app.press("role:button[译文语言，English]");
  const top = (name: string) => app.layout(`role:radio[${name}]`)!.y;
  expect(top("Tiếng Việt") < top("繁體中文")).toBe(true);
  await app.type("id:find-language", "fayu");
  expect([app.shows("role:radio[Français]"), app.shows("role:radio[Deutsch]")]).toEqual([true, false]);
  await app.keyboard.press("enter");
  await until(app, () => asked.length === 2);
  expect(asked[1]!.to).toBe("fr");
});

test("翻回来核对：不点不翻；点了用同一家翻回原文语言，一段对一段；再看一眼不重翻", async () => {
  const { app, asked, rows } = await shown({ engines: ["deepl", "system"], deepl: "free" });
  await app.paste("id:text", { text: "早上好\n\n出去走走" });
  await until(app, () => rows.length === 1);
  await app.wait(300);
  expect(asked.length).toBe(1);
  // 花多少额度，点以前就写着，按译文的字数算
  await app.press(`role:button[回译核对，将额外使用 DeepL 额度 ${String(rows[0]!.made).length} 个字符]`);
  await until(app, "仅供参考。意思一致也不代表译文准确");
  await until(app, () => !app.shows("正在回译"));
  expect([asked[1]!.engine, asked[1]!.from, asked[1]!.to]).toEqual(["deepl", "EN", "ZH-HANS"]);
  // 原文没动，也没多记一条历史
  expect([app.value("id:text"), rows.length]).toEqual(["早上好\n\n出去走走", 1]);
  await app.press("role:radio[系统翻译]");
  await until(app, () => asked.length === 3);
  await app.press("role:radio[DeepL]");
  await until(app, "仅供参考。意思一致也不代表译文准确");
  expect(asked.length).toBe(3);
});

test("翻回来出错写在那一块里，再试只翻它；系统翻译不写额度", async () => {
  let bad = true;
  const { app, asked } = await shown(null, { lines: ({ texts, from }) => (from === "en" && bad ? [{ why: "failed:translate.download" }] : [...texts.map((text, n) => ({ n, text: `<${text}>` }))]) });
  await app.type("id:text", "早上好");
  await until(app, "<早上好>");
  await app.press("role:button[回译核对]");
  await until(app, "首次翻译这两种语言需要下载语言包，下载后可离线使用");
  expect(app.shows("<早上好>")).toBe(true);
  bad = false;
  await app.press("role:button[下载]");
  await until(app, "<<早上好>>");
  expect(asked.map((one) => one.download)).toEqual([false, false, true]);
});

test("小窗里收藏：和翻译台是同一份，再点一下取消；收藏的那份译文不会被盖掉", async () => {
  const lines = ({ engine }: Go) => [{ n: 0, text: engine }];
  const { app, rows } = await shown({ engines: ["system", "deepl"], deepl: "free" }, { command: "text", input: { text: "今天天气很好，出去走走" }, lines });
  await until(app, () => rows.length === 1);
  await app.press("role:button[来自DeepL]");
  await until(app, () => app.count("role:button[收藏]") === 2);
  await app.press("role:button[收藏] >> nth=1");
  await until(app, "role:button[取消收藏]");
  expect(rows.map((r) => [r.made, r.starred])).toEqual([["deepl", 1]]);
  // 同一句再翻一次，记历史时不盖掉
  await app.type("id:text", "。");
  await until(app, () => rows.length === 2);
  await app.keyboard.press("backspace");
  await app.wait(900);
  expect(rows.map((r) => [r.text, r.made, r.starred]).at(-1)).toEqual(["今天天气很好，出去走走", "deepl", 1]);
  await until(app, "role:button[取消收藏]");
  await app.press("role:button[取消收藏]");
  await until(app, () => rows.every((r) => !r.starred));
});

test("小窗里换语言：表占下面那块，返回键先收起它", async () => {
  const { app, asked } = await shown(null, { command: "text", input: { text: "今天天气很好，出去走走" } });
  await until(app, () => asked.length === 1);
  await app.press("role:button[翻译为，自动，English]");
  await app.type("id:find-language", "日语");
  await app.press("role:radio[日本語]");
  await until(app, () => asked.length === 2);
  expect([asked[1]!.to, app.count("id:find-language")]).toEqual(["ja", 0]);
});

test("收藏存成文件：全部收藏都在，用户取消就什么都不说", async () => {
  const saved: { name: string; text: string }[] = [];
  let yes = false;
  const make = (id: string, starred: number) => ({ id, text: `原文${id}`, made: `第一行\n"${id}"`, source: "zh-Hans", target: "en", engine: "system", at: Number(id), starred });
  const { app } = await shown(null, { rows: [make("1", 1), make("2", 0), make("3", 1)], handlers: { "files.save": (data: unknown) => { saved.push(data as never); return yes ? { name: "a" } : null; } } });
  expect(app.count("role:button[导出收藏]")).toBe(0);
  await app.press("role:radio[收藏]");
  await app.press("role:button[导出收藏]");
  await app.press("role:button[用于 Anki]");
  await until(app, () => saved.length === 1);
  const told = () => app.host.calls().filter((call) => call.name === "ui.toast").length;
  expect([saved[0]!.name, saved[0]!.text, told()]).toEqual(["翻译收藏.txt", '#separator:tab\n#html:false\n原文1\t"第一行\n""1"""\n原文3\t"第一行\n""3"""\n', 0]);
  yes = true;
  await app.press("role:button[CSV 表格]");
  await until(app, () => told() === 1);
  expect([saved[1]!.name, saved[1]!.text.split("\r\n").length]).toEqual(["翻译收藏.csv", 4]);
});

test("翻译台：收藏的是哪家翻的就亮哪家，换一家看不会盖掉", async () => {
  const { app, rows } = await shown({ engines: ["system", "deepl"], deepl: "free" }, { lines: ({ engine }) => [{ n: 0, text: engine }] });
  await app.type("id:text", "你好");
  await until(app, () => rows.length === 1);
  const foot = () => app.count("role:button[取消收藏]");
  await app.press("role:button[收藏] >> nth=1");
  await until(app, () => rows[0]!.starred === 1 && foot() === 2);
  await app.press("role:radio[DeepL]");
  await until(app, "deepl");
  await app.wait(300);
  // 左边那条还亮着，这一份没收藏
  expect([rows.length, rows[0]!.made, foot()]).toEqual([1, "system", 1]);
  await app.press("role:button[收藏]");
  await until(app, () => rows[0]!.made === "deepl" && foot() === 2);
});
test("菜单栏：拖图片就认字，不是图片的说清楚；中键去框一块", async () => {
  const seen: string[] = [];
  const { app } = await shown(null, { handlers: {
    "vision.text": async (data: unknown) => (seen.push((data as { path: string }).path), []), "image.info": { width: 10, height: 10, count: 1 }, "ui.close": null,
    "screen.pick": async () => (seen.push("框"), null),
  } });
  const toasts = () => app.host.calls().filter((one) => one.name === "ui.toast").map((one) => (one.data as { text: string }).text);
  await app.host.send("barDrop", { files: ["/Users/me/a.txt", "/Users/me/图.PNG"] } as never);
  await until(app, () => toasts().length === 1);
  expect([seen, toasts()]).toEqual([["/Users/me/图.PNG"], ["图片中未识别到文字"]]);
  await app.host.send("barDrop", { files: ["/Users/me/a.txt"] } as never);
  await until(app, () => toasts().length === 2);
  await app.host.send("barMiddle", {} as never);
  await until(app, () => seen.length === 2);
  expect([seen[1], toasts()[1]!.includes("拖入一张图片")]).toEqual(["框", true]);
});

/** Windows：翻译的模型没下载过，带着 `download` 来才下，下到一半等测试放行。 */
function models() {
  const asked: { to: string; download: boolean }[] = [];
  const going: { id: string; done: () => void; fail: (why: string) => void }[] = [];
  let has = false;
  const handlers = {
    "language.translate": async ({ texts, to, download, job }: any) => {
      asked.push({ to, download });
      if (!has) {
        if (!download) throw new Error("failed:translate.download");
        await new Promise<void>((done, fail) => going.push({ id: job, done: () => { has = true; done(); }, fail: (why) => fail(new Error(why)) }));
      }
      return texts.map((text: string) => `${text} [${to}]`);
    },
    "job.stop": async ({ id }: any) => going.find((one) => one.id === id)?.fail("failed:stopped"),
  };
  return { asked, going, handlers };
}
test("Windows：写清楚多大，点了才下，看得到进度，能停，接着下完就翻好", async () => {
  const { asked, going, handlers } = models();
  const { app } = await shown(null, { platform: "windows", handlers });
  await app.type("id:text", "早上好");
  await until(app, "需要先下载翻译模型（约 120 MB），之后可离线使用");
  expect(going.length).toBe(0);
  await app.press("role:button[下载]");
  await until(app, () => going.length === 1);
  await app.host.send("job", { id: going[0]!.id, what: { progress: 0.42 } } as never);
  await until(app, "正在下载翻译模型，42%");
  await app.press("role:button[停止]");
  await until(app, "已停止，翻译未完成");
  await app.press("role:button[继续翻译]");
  await until(app, () => going.length === 2);
  going[1]!.done();
  await until(app, "早上好 [en]");
  expect(asked.map((one) => one.download)).toEqual([false, true, true]);
});
test("Windows：语言表只列中文和英文，说明可以换引擎；开了 DeepL 就全列", async () => {
  const { app } = await shown(null, { platform: "windows" });
  expect(app.shows("\uE8AB")).toBe(true); // 只有图标的“交换语言”，用系统图标字体画
  await app.press("role:button[译文语言，自动]");
  const has = (names: string[]) => names.map((name) => app.shows(`role:radio[${name}]`));
  expect(has(["简体中文", "English", "繁體中文", "日本語"])).toEqual([true, true, false, false]);
  expect([app.shows("离线翻译目前只支持中文和英文互译。翻译其他语言，请开启 DeepL 或 AI。"), app.shows("role:button[更换引擎]")]).toEqual([true, true]);
  await app.keyboard.press("escape");
  await app.press("role:button[原文语言，自动识别]");
  expect(has(["繁體中文", "日本語"])).toEqual([true, false]);
  const wide = await shown({ engines: ["system", "deepl"], deepl: "free" }, { platform: "windows" });
  await wide.app.press("role:button[译文语言，自动]");
  expect([wide.app.shows("role:radio[日本語]"), wide.app.shows("role:radio[离线翻译]")]).toEqual([true, true]);
});
test("Windows：没有词典，清单里不列，也不去查；菜单里点了还不会的语言说清楚", async () => {
  expect(manifest.commands.filter((one) => "platforms" in one).map((one) => [one.id, one.platforms])).toEqual([["look", ["macos"]], ["word", ["macos"]]]);
  const { app, notes } = await shown(null, { platform: "windows", command: "text", input: { text: "ambiguous" } });
  await until(app, "ambiguous [zh-Hans]");
  await app.host.send("result", { n: 1, text: "ambiguous" } as never);
  await app.host.send("run", { command: "into", input: { text: "ja" } } as never);
  await until(app, () => app.host.calls().some((one) => one.name === "ui.toast"));
  expect([app.host.calls().filter((one) => one.name === "language.define").length, notes.options]).toEqual([0, null]);
});
test("Windows：直接替换没有界面，先问要不要下载；同意了下完接着替换，不同意什么都不动", async () => {
  for (const answer of [0, 1]) {
    const { going, handlers } = models();
    const put: string[] = [];
    const questions: string[] = [];
    const { app } = await shown(null, { platform: "windows", handlers: { ...handlers, "activity.set": null, "ui.ask": async ({ text }: any) => (questions.push(text), answer), "text.insert": async ({ text }: any) => (put.push(text), { copied: false }) } });
    await app.host.send("run", { command: "replace", input: { text: "Good morning" } } as never);
    await until(app, () => questions.length === 1);
    expect(questions).toEqual(["需要先下载翻译模型（约 80 MB），之后可离线使用。现在下载吗？"]);
    if (answer === 0) {
      await until(app, () => going.length === 1);
      going[0]!.done();
      await until(app, () => put.length === 1);
    } else await app.wait(200);
    expect([going.length, put]).toEqual(answer === 0 ? [1, ["Good morning [zh-Hans]"]] : [0, []]);
  }
});
test("Windows：图里的字也先问再下载", async () => {
  const { going, handlers } = models();
  const wrote: string[] = [];
  const { app } = await shown(null, { platform: "windows", handlers: {
    ...handlers, "activity.set": null, "ui.ask": 0, "ui.close": null, "held.release": null, "image.info": { width: 100, height: 100, count: 1 },
    "vision.text": [{ text: "Good morning", box: { x: 0, y: 0, width: 0.5, height: 0.1 } }], "overlay.picture": null,
    "image.write": async ({ blocks }: any) => (wrote.push(blocks[0].text), { path: "/held/a.png", kind: "image", size: 1 }),
  } });
  await app.host.send("run", { command: "shot-file", input: { files: ["C:\\图.png"] } } as never);
  await until(app, () => going.length === 1);
  going[0]!.done();
  await until(app, () => wrote.length === 1);
  expect(wrote).toEqual(["Good morning [zh-Hans]"]);
});
test("Windows：设置里测试引擎，没下载过的按钮变成“下载”", async () => {
  const { going, handlers } = models();
  const { app } = await shown(null, { platform: "windows", handlers });
  await app.host.send("run", { command: "setup", input: null } as never);
  await app.press("role:button[测试]");
  await until(app, "需要先下载翻译模型（约 80 MB），之后可离线使用");
  await app.press("role:button[下载]");
  await until(app, () => going.length === 1);
  going[0]!.done();
  await until(app, "role:button[测试]");
});
