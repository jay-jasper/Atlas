import { expect, open, test } from "nsh/test";
import { EMPTY, filled, homeOf, keyOf, ready, type Store } from "./hosts";
import { bucket, linkIn, placeOf, refusal } from "./send";

const web = (host: Store["host"], more = {}): Store => ({ ...EMPTY, kind: "web", host, webs: { [host]: { url: "", field: "", auth: "bearer", name: "", more: "", pick: "", ...more } } });
const s3 = (more = {}): Store => ({ ...EMPTY, end: "https://s3.amazonaws.com", bucket: "examplebucket", key: "AK", ...more });

test("认识的图床只填域名就行；写全了的不动", () => {
  const url = (typed: string) => filled(web("lsky", { url: typed })).url;
  expect([url("img.a.com"), url("https://img.a.com/"), url("https://img.a.com/pic/api/v1/upload")]).toEqual(["img.a.com/api/v1/upload", "https://img.a.com/api/v1/upload", "https://img.a.com/pic/api/v1/upload"]);
  expect(filled(web("smms"))).toMatchObject({ url: "https://sm.ms/api/v2/upload", field: "smfile", name: "Authorization" });
  expect(filled(web("own", { url: "https://a.com" })).url).toBe("https://a.com");
});

test("每家的密钥各存各的，只用在填的那个地址", () => {
  expect([keyOf(s3()), keyOf(web("lsky")), keyOf(web("imgbb"))]).toEqual(["s3", "web.lsky", "web.imgbb"]);
  expect([homeOf(s3({ end: "a.r2.test" })), homeOf(web("imgbb")), homeOf(EMPTY)]).toEqual(["https://a.r2.test", "https://api.imgbb.com/1/upload", ""]);
});

test("没填够就先去填", () => {
  expect([ready(EMPTY, false), ready(s3(), false), ready(web("lsky"), true), ready(web("lsky", { url: "a.com" }), true), ready(web("imgbb"), true), ready(web("imgbb"), false), ready(web("own", { url: "a.com", auth: "none" }), false)]).toEqual([false, true, false, true, true, false, true]);
});

test("网址、链接和文件名", () => {
  const link = (store: Store, name: string) => bucket(store).link({ status: 200, url: "", headers: {}, text: "" }, name);
  expect(link(s3({ inHost: true }), "a/我 b.png")).toBe("https://examplebucket.s3.amazonaws.com/a/%E6%88%91%20b.png");
  expect(link(s3({ end: "http://nas.local:9000/base/" }), "a(1)'!*~.png")).toBe("http://nas.local:9000/base/examplebucket/a%281%29%27%21%2A~.png");
  expect(link(s3({ base: "https://img.a.com/" }), "a b.png")).toBe("https://img.a.com/a%20b.png");
  expect(() => link(s3(), "a/../b")).toThrow();
  expect(() => bucket(s3({ end: "" }))).toThrow();
  expect(placeOf("/{year}/{month}/{day}/{name}.{ext}", "/a/我的 图.PNG", new Date(2013, 4, 4))).toBe("2013/05/04/我的-图.png");
  expect(/^\d{4}\/\d\d\/[\da-f]{10}\.png$/.test(placeOf("", "/a.png"))).toBe(true);
});

test("服务器说的错换成人话", () => {
  expect(refusal(403, "<Error><Code>AccessDenied</Code></Error>")).toBe("这个密钥没有权限（AccessDenied）");
  expect([refusal(400, "<Error><Code>X</Code><Region>eu</Region></Error>"), refusal(500, "")]).toEqual(["区域错误（X）", "服务器返回：500"]);
});

test("从各种回答里取链接，取不到说为什么，不把用户填的写出来", () => {
  const link = (pick: string, text: string, status = 200) => linkIn(status, text, pick, new URL("https://a.test/up?key=tok-123456"));
  expect(link("", "https://a.test/1.png\n")).toBe("https://a.test/1.png");
  expect(link("", '[{"url":"//b.test/2.png"}]')).toBe("https://b.test/2.png");
  expect(link("files[0].src", '{"files":[{"src":"3.png"}]}')).toBe("https://a.test/3.png");
  // SM.MS 传过同一张时，链接在另一个地方
  expect(link("data.url, images", '{"success":false,"message":"repeated","images":"https://s.test/4.png"}')).toBe("https://s.test/4.png");
  // 只给后半截时，网址里的密钥不跟着出去
  expect(link("", '{"url":"#5"}')).toBe("https://a.test/up#5");
  const told = (...args: Parameters<typeof link>) => { try { return link(...args); } catch (error) { return (error as Error).message; } };
  expect(told("data.url", '{"status":false,"message":"相册满了"}')).toBe("未获取到链接。服务器返回：相册满了（200）。");
  for (const bad of ["<html>hi</html>", "", '{"url":"javascript:alert(1)"}']) expect(told("", bad)).toBe("未获取到链接（200）");
  expect([told("", "", 307), told("", "", 413)]).toEqual(["图床网址已更改，请填写新网址（307）", "文件太大，超出图床限制（413）"]);
});

async function run(store: Store, answers: Record<string, unknown> = {}) {
  const did: Record<string, any[]> = {};
  const note = (name: string, answer: unknown = null) => async (data: unknown) => ((did[name] ??= []).push(data), typeof answer === "function" ? answer(data) : answer);
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 700, height: 700, host: { handlers: {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.close": null, "ui.window": null, "ui.query": null, "ui.progress": null, "job.stop": null, "settings.all": {}, "ui.open": note("open"),
    "activity.set": note("activity"), "ui.toast": note("toast"), "clipboard.write": note("copy"), "network.add": note("address", true), "secrets.has": note("has", true), "secrets.set": note("set"),
    "db.run": async (steps: { sql: string }[]) => ((did.db ??= []).push(steps), steps.map(({ sql }) => (sql.startsWith("SELECT value") ? [{ value: JSON.stringify(store) }] : []))),
    ...Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, note(name, answer)])),
  } } } as never);
  return { app, did };
}

test("传完复制链接；密钥只写名字，另外带的不进提示", async () => {
  const { app, did } = await run(web("own", { url: "https://img.a.com/up", more: "X-Other: another-secret\nalbum=3\nalbum=4" }), {
    "net.upload": (data: any) => (data.path === "/a/图.png" ? { status: 200, url: "", headers: {}, text: '{"data":{"links":{"url":"https://img.a.com/i/1.png"}}}' } : { status: 401, url: "", headers: {}, text: '{"message":"bad another-secret"}' }),
  });
  await app.host.send("run", { command: "send", input: { files: ["/a/图.png", "/a/坏.png"] } } as never);
  await app.waitUntil(() => did.toast !== undefined);
  expect(did.address).toEqual([{ url: "https://img.a.com/up", only: "net" }]);
  expect(did["net.upload"]![0]).toMatchObject({ url: "https://img.a.com/up", path: "/a/图.png", headers: { Authorization: { secret: "web.own", before: "Bearer " }, "X-Other": "another-secret" }, form: { album: ["3", "4"] }, file: { field: "file", name: "图.png" } });
  expect(did.copy).toEqual([{ text: "https://img.a.com/i/1.png" }]);
  expect(did.toast![0].text).toBe("已上传 1 个。坏.png：密钥错误或没有权限。服务器返回：bad ••••（401）。");
});

test("云存储：签名也只写密钥的名字；试一试会删掉测试文件", async () => {
  const { app, did } = await run(s3({ region: "us-east-1" }), { "net.upload": { status: 200, url: "", headers: {}, text: "" }, "net.send": { status: 204, url: "", headers: {}, text: "" } });
  await app.host.send("run", { command: "setup", input: null } as never);
  await app.wait(200);
  await app.type("id:secret", "very-secret-key");
  await app.press("role:button[测试]");
  await app.wait(300);
  expect(app.shows("text:连接正常，可以上传")).toBe(true);
  expect(did.set).toEqual([{ name: "s3", value: "very-secret-key", for: "https://s3.amazonaws.com" }]);
  const sign = { kind: "s3", key: "AK", secret: "s3", region: "us-east-1" };
  expect(did["net.upload"]![0]).toMatchObject({ text: "Atlas", type: "text/plain", sign });
  expect(did["net.send"]![0]).toMatchObject({ method: "DELETE", url: did["net.upload"]![0].url, sign });
  expect(JSON.stringify([did.db, did["net.upload"], did["net.send"], did.toast])).not.toContain("very-secret-key");
});
