import { expect, test } from "nsh/test";
import { byVersion, eachOf, featured, type Offer, pickAsset, repoOf, setBundled, sortOffers, everyOffer, offers, whyNot } from "./market";
import type { Tool } from "./tools";
import { shelves } from "./picks";

test("市场按官方、新上架、最近更新、大小排", () => {
  const offer = (name: string, official: boolean, added: number, published: number, size: number) => ({ name, official, added, published, size }) as Offer;
  const all = [offer("b", false, 3, 3, 5), offer("a", true, 1, 9, 9), offer("c", true, 2, 2, 1)];
  const names = (order: Parameters<typeof sortOffers>[1]) => sortOffers(all, order).map((one) => one.name).join("");
  expect([names("official"), names("added"), names("published"), names("size")]).toEqual(["acb", "bca", "abc", "cba"]);
});

test("认出 GitHub 仓库", () => {
  for (const text of ["https://github.com/alice/tool", "github.com/alice/tool.git", "https://github.com/alice/tool/releases/tag/v1", " alice/tool ", "http://www.github.com/alice/tool?tab=readme"])
    expect(repoOf(text)).toBe("alice/tool");
  for (const text of ["", "alice", "https://gitlab.com/alice/tool", "https://evil.com/github.com/alice/tool", "alice/tool/more"]) expect(repoOf(text)).toBe(null);
});

test("挑这台电脑能用的包", () => {
  const asset = (name: string) => ({ name, browser_download_url: name });
  const all = ["a.tool-1.0.0-windows-x86_64.atlasplugin", "a.tool-1.0.0.atlasplugin", "a.tool-1.0.0-macos-aarch64.atlasplugin", "readme.txt"].map(asset);
  expect(pickAsset(all, "macos-aarch64")?.name).toBe("a.tool-1.0.0-macos-aarch64.atlasplugin");
  expect(pickAsset(all, "macos-x86_64")?.name).toBe("a.tool-1.0.0.atlasplugin");
  expect(pickAsset([all[0]!, all[3]!], "macos-aarch64")).toBe(undefined);
  // 没写架构的也认得出是哪个系统的
  const plain = ["a.tool-1.0.0-windows.atlasplugin", "a.tool-1.0.0-macos.atlasplugin"].map(asset);
  expect(pickAsset(plain, "macos-aarch64")?.name).toBe("a.tool-1.0.0-macos.atlasplugin");
  expect(pickAsset([plain[0]!], "macos-aarch64")).toBe(undefined);
});

test("今天推荐：只推写了介绍、没装的官方工具，每天换一个，没有就不推", () => {
  const one = (id: string, more: Partial<Offer> = {}) => ({ id, official: true, about: "x", installed: false, ...more }) as Offer;
  const list = [one("b"), one("a"), one("c", { installed: true }), one("d", { official: false }), one("e", { about: "" })];
  expect([0, 1, 2].map((day) => featured(list, day * 86_400_000)?.id)).toEqual(["a", "b", "a"]);
  expect(featured([], 5)).toBe(undefined);
});

test("常用工具：总表里有就用官方新挑的，市场上没有的不摆，剩一个的整组不摆", () => {
  const all = ["atlas.clipboard", "atlas.windows", "atlas.json"].map((id) => ({ id }) as Offer);
  const own = shelves(undefined, all);
  expect(own.map((one) => one.offers.map((offer) => offer.id))).toEqual([["atlas.clipboard", "atlas.windows"]]);
  const given = [{ title: "新的", note: "", symbol: "", tools: ["atlas.json", "gone.tool", "atlas.windows"] }];
  expect(shelves(given, all)[0]!.offers.map((offer) => offer.id)).toEqual(["atlas.json", "atlas.windows"]);
});

test("版本号按数字比", () => {
  expect(["1.10.0", "1.9.0", "2.0.0", "1.9.1"].sort(byVersion)).toEqual(["1.9.0", "1.9.1", "1.10.0", "2.0.0"]);
});

test("装不了的说清楚原因", () => {
  const one = (more: Partial<Offer>) => ({ installed: false, platforms: ["windows"], ...more }) as Offer;
  expect(whyNot(one({}))).toBe("");
  expect(whyNot(one({ lacks: "system" }))).toBe("Only for Windows");
  expect(whyNot(one({ lacks: "chip", platforms: ["macos-x86_64"] }))).toBe("Only for macOS (Intel)");
  expect(whyNot(one({ lacks: "atlas" }))).toBe("Update Atlas first");
  expect(whyNot(one({ lacks: "system", installed: true }))).toBe("");
});

test("一批里一个做不成，别的照样做", async () => {
  const list = ["a", "b", "c"].map((id) => ({ id, name: id }) as Offer);
  const { done, lost } = await eachOf(list, async ({ id }) => { if (id === "b") throw new Error("断网了"); return id; });
  expect(done).toEqual(["a", "c"]);
  expect(lost).toContain("断网了");
});

test("随应用来的也写着支持哪些系统", () => {
  setBundled([{ id: "atlas.a", name: "a", commands: [], category: "files", version: "1.0.0", platforms: ["macos"], enabled: true } as unknown as Tool]);
  expect(everyOffer().map((one) => one.platforms)).toEqual([["macos"]]);
  expect(offers().length).toBe(1);
  setBundled([]);
});
