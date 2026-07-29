import { describe, expect, it } from "vitest";
import {
  Clipboard,
  atlasFetch,
  files,
  installHost,
  Urls,
  type AtlasHost,
} from "../src/index.js";
describe("capability mapping", () => {
  it("routes urls.open through the host", async () => {
    const calls: Array<{ capability: string; payload: unknown }> = [];
    installHost({
      async request<T>(capability: string, payload: unknown): Promise<T> {
        calls.push({ capability, payload });
        return true as T;
      },
    });

    await Urls.open("https://example.com/docs");

    expect(calls).toEqual([
      { capability: "urls.open", payload: { resource: "https://example.com/docs" } },
    ]);
  });

  it("maps clipboard and https requests", async () => {
    const capabilities: string[] = [];
    const fake: AtlasHost = { async request<T>(capability: string): Promise<T> {
      capabilities.push(capability);
      return (capability === "network.https" ? { status: 200, headers: {}, body: "[]" } : undefined) as T;
    }};
    installHost(fake);
    await Clipboard.readText();
    await atlasFetch("https://api.example.com/items");
    expect(capabilities).toEqual(["clipboard.read", "network.https"]);
  });

  it("maps bounded user-selected file picks", async () => {
    const calls: Array<{ capability: string; payload: unknown }> = [];
    installHost({
      async request<T>(capability: string, payload: unknown): Promise<T> {
        calls.push({ capability, payload });
        return {
          handle: "550e8400-e29b-41d4-a716-446655440000",
          name: "brief.pdf",
          contentType: "application/pdf",
          size: 42,
        } as T;
      },
    });

    await expect(files.pick({
      allowedContentTypes: ["image/*", "application/pdf"],
      maxBytes: 16 * 1024 * 1024,
    })).resolves.toMatchObject({ name: "brief.pdf", size: 42 });
    expect(calls).toEqual([{
      capability: "files.user-selected",
      payload: {
        action: "pick",
        allowedContentTypes: ["image/*", "application/pdf"],
        maxBytes: 16 * 1024 * 1024,
      },
    }]);
  });

  it("rejects unsafe advanced file requests before host dispatch", async () => {
    await expect(files.pick({
      allowedContentTypes: ["text/html"],
      maxBytes: 1024,
    })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(files.pick({
      allowedContentTypes: ["image/*"],
      maxBytes: 16 * 1024 * 1024 + 1,
    })).rejects.toMatchObject({ code: "invalid-argument" });
  });
});
