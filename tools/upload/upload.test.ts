import { expect, open, test } from "nsh/test";
import { EMPTY, filled, ready, type Store, wanted } from "./hosts";

const web = (host: Store["host"], more = {}): Store => ({ ...EMPTY, kind: "web", host, webs: { [host]: { url: "", field: "", auth: "bearer", name: "", token: "tok-123456", more: "", pick: "", ...more } } });

test("认识的图床只填域名就行；写全了的不动", () => {
  const url = (typed: string) => filled(web("lsky", { url: typed })).url;
  expect([url("img.a.com"), url("https://img.a.com/"), url("https://img.a.com/pic/api/v1/upload")]).toEqual(["img.a.com/api/v1/upload", "https://img.a.com/api/v1/upload", "https://img.a.com/pic/api/v1/upload"]);
  expect(filled(web("smms"))).toMatchObject({ url: "https://sm.ms/api/v2/upload", field: "smfile", name: "Authorization" });
  expect(filled(web("own", { url: "https://a.com" })).url).toBe("https://a.com");
});

test("只交出现在用的那一处，别处的密钥不带", () => {
  const all: Store = { ...web("lsky", { url: "https://a.com", token: "lsky-token" }), secret: "s3-secret", key: "s3-key" };
  all.webs.imgbb = { ...all.webs.lsky!, token: "imgbb-token" };
  const given = JSON.stringify(wanted(all));
  expect([given.includes("lsky-token"), given.includes("s3-secret"), given.includes("s3-key"), given.includes("imgbb-token")]).toEqual([true, false, false, false]);
  expect(JSON.stringify(wanted({ ...all, kind: "s3" }))).not.toContain("token");
});

test("没填够就先去填；以前存的没有这几样，还是传到云存储", () => {
  expect([ready(EMPTY), ready({ ...EMPTY, bucket: "b" }), ready(web("lsky")), ready(web("lsky", { url: "a.com" })), ready(web("imgbb")), ready(web("imgbb", { token: "" })), ready(web("own", { url: "a.com", token: "", auth: "none" }))]).toEqual([false, true, false, true, true, false, true]);
});

test("传完复制链接；密钥只从标准输入给，不在参数、提示和传过的记录里", async () => {
  const token = "tok-abcdef123456";
  const did: Record<string, unknown[]> = {};
  const note = (name: string, answer: unknown = null) => async (data: unknown) => ((did[name] ??= []).push(data), answer);
  const app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN",
    host: { handlers: {
      "tool.ready": null, "ui.set": null, "ui.close": null, "ui.progress": null, "activity.set": note("activity"), "ui.toast": note("toast"), "settings.all": {}, "clipboard.write": note("copy"),
      "program.start": note("start", 1), "program.write": note("write", true), "program.stop": null,
      "db.run": async (steps: unknown) => ((did.db ??= []).push(steps), (steps as { sql: string }[]).map(({ sql }) => (sql.startsWith("SELECT value") ? [{ value: JSON.stringify(web("lsky", { url: "https://img.a.com", token })) }] : []))),
    } },
  } as never);
  await app.host.send("run", { command: "send", input: { files: ["/a/图.png"] } } as never);
  await app.waitUntil(() => did.write !== undefined);
  await app.host.send("program.line", { id: 1, line: JSON.stringify({ done: [{ file: "/a/图.png", note: "https://img.a.com/i/1.png" }] }) } as never);
  await app.waitUntil(() => did.toast !== undefined);
  expect(did.copy).toEqual([{ text: "https://img.a.com/i/1.png" }]);
  expect(JSON.stringify(did.write)).toContain(token);
  expect(JSON.stringify([did.start, did.toast, did.copy, did.activity, did.db])).not.toContain(token);
});
