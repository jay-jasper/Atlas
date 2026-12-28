import { expect, test } from "nsh/test";
import { pickAsset, repoOf } from "./market";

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
});
