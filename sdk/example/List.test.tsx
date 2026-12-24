import { expect, open, test } from "nsh/test";

test("刚打开不选；条目变了，选中的不动；换了搜索才选第一条", async () => {
  const app = await open("./List.stage.tsx", { width: 600, height: 400, host: { handlers: { "tool.ready": null, "settings.all": {} } } });
  const key = (name: string) => app.host.send("key", { key: name });
  const did = () => app.texts("id:did")[0];
  await app.host.send("run", { command: "list", input: null });
  await key("enter");
  expect(did()).toBe("");
  await key("down");
  await key("down");
  // 这时来了一条新的
  await app.host.send("items", ["新", "甲", "乙", "丙"]);
  await key("enter");
  expect(did()).toBe("乙");
  await key("mod+down");
  await app.host.send("items", ["更新", "新", "甲", "乙", "丙"]);
  await key("enter");
  expect(did()).toBe("乙+丙");
  // 选中的没了，不自己挑一条
  await app.host.send("items", ["甲"]);
  await key("enter");
  expect(did()).toBe("乙+丙");
  await app.host.send("query", { text: "甲" });
  await app.host.send("items", ["甲", "甲2"]);
  await key("enter");
  expect(did()).toBe("甲");
});
