// 整个工具跑一遍：什么时候联网、换来源、提醒只响一次。网络和 Atlas 都是假的，时间由测试拨。
import { expect, open, test } from "nsh/test";

type Sent = { url: string };
const M = 60_000;
/** `price` 是 BTC 现在多少钱，`binance`、`paprika` 是那一家回什么。 */
async function shown(kept: Record<string, unknown> = {}, more: { bar?: boolean; english?: boolean } = {}) {
  const now = { price: 48000, binance: 200, paprika: 200, retry: "", offline: false, rates: null as object | null };
  const asked: string[] = [];
  const did: Record<string, any[]> = {};
  const box = new Map(Object.entries(kept).map(([name, value]) => [name, JSON.stringify(value)]));
  const note = (name: string) => (data: unknown) => { (did[name] ??= []).push(data); return name === "notify.show" ? true : null; };
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.window", "ui.open", "ui.toast", "ui.key", "notify.show", "menuBar.set", "menuBar.menu", "clipboard.write", "links.open", "ui.close"].map((name) => [name, note(name)]));
  let app: Awaited<ReturnType<typeof open>>;
  const time = () => Date.parse("2026-12-30T08:00:00Z") + spent;
  let spent = 0;
  const reply = (from: "binance" | "paprika", body: (url: string) => unknown) => ({ url }: Sent) => {
    asked.push(`${from} ${url.split("?")[0]!.split("/").slice(4).join("/")}`);
    if (now.offline) return { error: "offline" };
    const headers = { date: new Date(time()).toUTCString(), ...(now.retry ? { "retry-after": now.retry } : {}) };
    return now[from] === 200 ? { headers, body: body(url) } : { status: now[from], headers, body: {} };
  };
  const pairs = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
  const coin = (id: string, symbol: string, name: string, rank: number, price: number) => ({ id, symbol, name, rank, last_updated: new Date(time() - 4 * M).toISOString(), quotes: { USD: { price, volume_24h: 1e9, percent_change_30m: 0, percent_change_1h: 0, percent_change_6h: 1, percent_change_12h: 1, percent_change_24h: 2 } } });
  const all = () => [coin("btc-bitcoin", "BTC", "Bitcoin", 1, now.price), coin("eth-ethereum", "ETH", "Ethereum", 2, 1500), coin("sol-solana", "SOL", "Solana", 7, 60), coin("pepe-pepe", "PEPE", "Pepe", 52, 0.00000384), coin("pepe-other", "PEPE", "Pepe Two", 900, 0.5)];
  app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN", width: 900, height: 700, clock: { time: time() },
    network: {
      "https://data-api.binance.vision/api/v3/ticker/24hr*": reply("binance", (url) => (JSON.parse(decodeURIComponent(url.split("symbols=")[1]!)) as string[]).map((symbol) => ({ symbol, lastPrice: String(symbol === "BTCUSDT" ? now.price : 60), priceChangePercent: "1.5", highPrice: "49000", lowPrice: "47000", quoteVolume: "942587835", closeTime: time() }))),
      "https://data-api.binance.vision/api/v3/klines*": reply("binance", () => Array.from({ length: 24 }, (_, i) => [time() - (24 - i) * 60 * M, "1", "3", "1", String(47000 + i * 40), "9", time() - (23 - i) * 60 * M])),
      "https://data-api.binance.vision/api/v3/ticker/price*": reply("binance", () => [...pairs, "PEPEUSDT"].map((symbol, i) => ({ symbol, price: String([now.price, 1500, 60, 0.00000384][i]) }))),
      "https://api.coinpaprika.com/v1/tickers*": reply("paprika", (url) => (url.includes("/tickers?") ? all() : all().find((one) => url.includes(`/tickers/${one.id}`)))),
    },
    host: { handlers: {
      ...quiet, "settings.all": {}, "settings.list": [], "commands.hotkeyList": [], "rates.now": () => { asked.push("rates"); return now.rates; },
      "db.run": (steps: unknown) => (steps as { sql: string; params?: any[] }[]).map(({ sql, params = [] }) => {
        if (sql.startsWith("INSERT")) box.set(params[0], params[1]);
        return sql.startsWith("SELECT value") && box.has(params[0]) ? [{ value: box.get(params[0]) }] : [];
      }),
    } as never },
  } as never);
  await app.host.send("look", { chinese: !more.english, bar: more.bar === true } as never);
  const go = async (ms: number, sleep = false) => { spent += ms; await (sleep ? app.clock!.fastForward(ms) : app.clock!.runFor(ms)); };
  await go(100);
  const run = async (command: string, input: object | null = null) => { await app.host.send("run", { command, input } as never); await go(300); };
  const told = () => (did["notify.show"] ?? []) as { title: string; body: string }[];
  return { app, now, asked, did, go, run, told, saved: (name: string) => JSON.parse(box.get(name) ?? "null"), quotes: () => asked.filter((one) => one.includes("24hr")).length };
}
const alert = (id: string, price: number, above: boolean, coin = "btc-bitcoin") => ({ id, coin, price, above, since: 0, on: true });

test("没人看、菜单栏没放、没有提醒：一次都不问；关掉窗口也停", async () => {
  const { app, asked, go, run, quotes } = await shown();
  await go(10 * M);
  expect(asked).toEqual([]);
  await run("board");
  expect([quotes(), app.shows("48,000.00"), app.shows("+1.50%")]).toEqual([1, true, true]);
  await go(M);
  expect(quotes() >= 5 && quotes() <= 7).toBe(true);
  await app.window("desk-board").pressClose();
  await go(1000);
  const before = asked.length;
  await go(10 * M);
  expect(asked.length).toBe(before);
});
test("搜索面板：复制价格；放着不动两分钟就不再问", async () => {
  const { app, did, asked, go, run } = await shown();
  await run("list");
  await app.host.send("query", { text: "比特" } as never);
  await go(200);
  await app.host.send("key", { key: "enter" } as never);
  await go(200);
  expect(did["clipboard.write"]![0]).toEqual({ text: "48000.00" });
  await go(3 * M);
  const before = asked.length;
  await go(10 * M);
  expect(asked.length).toBe(before);
});
test("菜单栏：写着价就慢慢问，只留图标就不问；断网两分钟后写横线", async () => {
  const { app, now, did, go, quotes } = await shown({}, { bar: true });
  const text = () => did["menuBar.set"]!.at(-1).parts.slice(1).map((one: { text?: string }) => one.text).join(" ");
  await go(M);
  expect([text(), quotes() <= 3]).toEqual(["BTC 48,000", true]);
  await app.host.send("barItem", { id: "beside both" } as never);
  await go(1000);
  expect(text()).toBe("BTC 48,000 +1.50%");
  await app.host.send("barItem", { id: "beside price" } as never);
  await go(1000);
  now.offline = true;
  await go(3 * M);
  expect([text(), did["menuBar.set"]!.at(-1).tip.includes("网络已断开")]).toEqual(["BTC –", true]);
  now.offline = false;
  await go(6 * M);
  expect(text()).toBe("BTC 48,000");
  await app.host.send("barItem", { id: "bare" } as never);
  await go(1000);
  const before = quotes();
  await go(5 * M);
  expect([quotes(), did["menuBar.set"]!.at(-1).parts]).toEqual([before, [{ icon: "assets/bar.svg" }]]);
});
test("提醒：只有它在等也会问；响一次就关掉，不再问；睡醒几个一起到只发一条", async () => {
  const { now, told, go, saved, quotes } = await shown({ alerts: [alert("a", 50000, true), alert("b", 51000, true), alert("c", 40000, false)] });
  await go(M);
  expect([told().length, quotes() > 0]).toEqual([0, true]);
  now.price = 52000;
  await go(8 * 60 * M, true);
  await go(10_000);
  expect(told().map((one) => [one.title, one.body])).toEqual([["2 个到价提醒", "BTC $52,000.00"]]);
  expect(saved("alerts").map((one: { on: boolean }) => one.on)).toEqual([false, false, true]);
  now.price = 39000;
  await go(M);
  expect([told().length, told()[1]!.title, told()[1]!.body]).toEqual([2, "BTC 已跌到 $40,000", "当前价格 $39,000.00"]);
  const before = quotes();
  await go(10 * M);
  expect([told().length, quotes()]).toEqual([2, before]);
});
test("Binance 说地区不能用：换 CoinPaprika，不再敲 Binance，写清来源和署名", async () => {
  const { app, now, asked, did, go, run, quotes } = await shown();
  now.binance = 451;
  await run("board");
  await go(20_000);
  expect([quotes(), app.shows("48,000.00"), app.shows("text:Powered by CoinPaprika"), app.shows("text:Binance 在你所在的地区不可用，暂用 CoinPaprika 的价格，约 10 分钟更新一次，提醒可能延迟")]).toEqual([1, true, true, true]);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await go(1000);
  expect(did["menuBar.set"]!.at(-1).tip.endsWith("Powered by CoinPaprika")).toBe(true);
  const before = asked.length;
  await go(9 * M);
  expect(asked.length).toBe(before);
  await go(2 * M);
  expect([asked.length > before, quotes()]).toEqual([true, 1]);
});
test("刚换来源时，写着的还是 Binance 的价就说是 Binance", async () => {
  const { app, now, go, run } = await shown();
  await run("board");
  now.binance = 451;
  await go(30_000);
  expect(app.shows("text:价格来自 Binance，以 USDT 计价，约等于美元")).toBe(true);
  await go(3 * M);
  expect(app.shows("text:价格来自 CoinPaprika，以美元计价，约 10 分钟更新一次")).toBe(true);
});
test("Binance 让等：等够它说的时间再问", async () => {
  const { now, go, run, quotes } = await shown();
  now.binance = 429;
  now.retry = "90";
  await run("board");
  await go(80_000);
  expect(quotes()).toBe(1);
  now.binance = 200;
  await go(14_000);
  expect(quotes()).toBe(2);
});
test("删掉能放回原来的位置，提醒也回来；搜到同代号的写清楚，加得上", async () => {
  const { app, go, run, saved } = await shown({ alerts: [alert("a", 90000, true, "eth-ethereum")] });
  await run("board", { id: "eth-ethereum" });
  await app.press("role:button[移除]");
  await go(300);
  expect([saved("coins").length, saved("alerts").length]).toEqual([2, 0]);
  await app.press("role:button[撤销]");
  await go(300);
  expect([saved("coins").map((one: { symbol: string }) => one.symbol), saved("alerts").length]).toEqual([["BTC", "ETH", "SOL"], 1]);
  await app.type("label:按代号或名称添加币种", "pepe");
  await go(1000);
  expect([app.shows("text:市值第 52，Binance 的 PEPE/USDT"), app.shows("text:市值第 900，价格来自 CoinPaprika，约 10 分钟更新一次")]).toEqual([true, true]);
  await app.press("role:button[添加] >> nth=0");
  await go(300);
  expect(saved("coins").at(-1)).toMatchObject({ id: "pepe-pepe", pair: "PEPEUSDT" });
});
test("拖动排序；写一个价就设好提醒，方向自己认", async () => {
  const { app, go, run, saved } = await shown();
  await run("board");
  await app.drag("id:grip BTC", { x: 0, y: 130 } as never);
  await go(300);
  expect(saved("coins").map((one: { symbol: string }) => one.symbol)).toEqual(["ETH", "SOL", "BTC"]);
  await run("board", { id: "btc-bitcoin" });
  await app.type("id:alert", "4.5万");
  await go(100);
  expect(app.shows("text:跌到 $45,000 时提醒")).toBe(true);
  await app.press("role:button[设置提醒]");
  await go(300);
  expect(saved("alerts")).toMatchObject([{ coin: "btc-bitcoin", price: 45000, above: false, on: true }]);
  await app.press("role:button[取消“跌到 $45,000”]");
  await go(300);
  expect([saved("alerts"), app.shows("text:已取消 BTC 的提醒")]).toEqual([[], true]);
  await app.press("role:button[撤销]");
  await go(300);
  expect([saved("alerts").length, saved("coins").length]).toEqual([1, 3]);
});
const TABLE = { base: "EUR", date: "2026-12-29", of: { EUR: 1, USD: 1.25, CNY: 8.5 }, checked: 0, old: false };
test("显示人民币：没汇率先写美元并说明，到了就换；提醒按人民币记，原来按美元设的不误响", async () => {
  const { app, now, did, go, run, saved, told } = await shown({ prefs: { bar: [], bare: false, money: "CNY" }, alerts: [alert("a", 50000, true)] }, { bar: true });
  const bar = () => did["menuBar.set"]!.at(-1);
  await run("board", { id: "btc-bitcoin" });
  expect([app.shows("text:$48,000.00"), app.shows("text:无法获取人民币的汇率，暂时显示美元"), bar().parts[1].text]).toEqual([true, true, "BTC $48,000"]);
  // 写到一半汇率才到：还是美元
  await app.type("id:alert", "49000");
  now.rates = TABLE;
  await go(61_000);
  expect([app.shows("text:¥326,400"), app.shows("text:涨到 $49,000 时提醒"), bar().parts[1].text, bar().tip.includes("12 月 29 日")]).toEqual([true, true, "BTC ¥326,400", true]);
  expect([app.shows("text:按欧洲央行 12 月 29 日的参考汇率换算，并非交易所价格"), app.shows("text:+1.50%")]).toEqual([true, true]);
  await app.press("role:button[设置提醒]");
  await go(300);
  await app.type("id:alert", "33万");
  await go(100);
  await app.press("role:button[设置提醒]");
  await go(300);
  expect(saved("alerts")).toMatchObject([{ id: "a", price: 50000 }, { price: 49000, money: "USD" }, { price: 330000, money: "CNY", above: true }]);
  await go(M);
  expect(told()).toEqual([]);
  now.price = 48600; // 330,480 元，还不到 50,000 美元
  await go(M);
  expect(told().map((one) => [one.title, one.body])).toEqual([["BTC 已涨到 ¥330,000", "当前价格 ¥330,480，按 12 月 29 日的参考汇率计算"]]);
  expect(saved("alerts").map((one: { on: boolean }) => one.on)).toEqual([true, true, false]);
});
test("只用美元不问汇率；有按人民币设的提醒才问，没汇率不响", async () => {
  const plain = await shown({ alerts: [alert("a", 50000, true)] });
  await plain.run("board");
  await plain.go(2 * M);
  expect(plain.asked.includes("rates")).toBe(false);
  const { now, told, go, asked } = await shown({ alerts: [{ ...alert("a", 300000, true), money: "CNY" }] });
  await go(2 * M);
  expect([asked.includes("rates"), told().length]).toEqual([true, 0]);
  now.rates = TABLE;
  await go(2 * M);
  expect(told().length).toBe(1);
});
test("菜单栏小窗打开时没有选中的，也没有焦点", async () => {
  const { app, go } = await shown({}, { bar: true });
  await app.host.send("bar", { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } } as never);
  await go(500);
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  expect([app.shows("role:button[打开币价窗口]"), flat(app.accessibility()).filter((n) => n.selected || (n as { focused?: boolean }).focused).length]).toEqual([true, 0]);
});
