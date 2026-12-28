import { expect, test } from "nsh/test";
import { account, base32, bytesOf, code, link, lock, read, readFile, unlock } from "./codes";

const key = (n: number) => base32(new TextEncoder().encode("1234567890".repeat(7).slice(0, n)));
test("RFC 6238 的例子", async () => {
  const at = async (algorithm: "SHA1" | "SHA256" | "SHA512", n: number, s: number) => code(account({ secret: key(n), algorithm, digits: 8 }), s * 1000);
  expect(await at("SHA1", 20, 59)).toBe("94287082");
  expect(await at("SHA1", 20, 20_000_000_000)).toBe("65353130");
  expect(await at("SHA256", 32, 1_111_111_109)).toBe("68084774");
  expect(await at("SHA512", 64, 1_234_567_890)).toBe("93441116");
  expect(await code(account({ secret: key(20), period: 0, counter: 9 }), 0)).toBe("520489");
});
test("链接来回一样，坏的参数换成常用的", () => {
  const a = account({ issuer: "A&B 公司", name: "me@x.com", secret: "jbsw y3dp-ehpk3pxp", digits: 8 });
  expect(read(link(a)).accounts).toEqual([a]);
  const odd = read("otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&period=0&digits=99").accounts[0]!;
  expect([odd.issuer, odd.name, odd.period, odd.digits]).toEqual(["GitHub", "me", 30, 6]);
  expect(() => read("otpauth://totp/x?secret=1810")).toThrow();
  expect(() => read("https://a.com")).toThrow();
  expect(base32(bytesOf("JBSWY3DPEHPK3PXP"))).toBe("JBSWY3DPEHPK3PXP");
});
test("谷歌验证器批量导出", () => {
  const got = read(`otpauth-migration://offline?data=${encodeURIComponent(sample())}`);
  expect(got.accounts).toEqual([account({ issuer: "Example", name: "alice", secret: "JBSWY3DPEHPK3PXP" })]);
  expect([got.part, got.parts]).toEqual([1, 2]);
});
function sample(): string {
  const text = (s: string) => [...new TextEncoder().encode(s)];
  const field = (id: number, bytes: number[]) => [(id << 3) | 2, bytes.length, ...bytes];
  const one = [...field(1, [...bytesOf("JBSWY3DPEHPK3PXP")]), ...field(2, text("Example:alice")), ...field(3, text("Example")), 32, 1, 40, 1, 48, 2];
  return btoa(String.fromCharCode(...field(1, one), 16, 1, 24, 2, 32, 1));
}
test("加密备份", async () => {
  const all = [account({ issuer: "A", name: "b", secret: "JBSWY3DPEHPK3PXP" })];
  const file = await lock(all, "密码 1");
  expect(file.includes("JBSW")).toBe(false);
  expect(await unlock(file, "密码 1")).toEqual(all);
  await expect(unlock(file, "x")).rejects.toThrow();
});
test("Aegis 和 2FAS 的备份", () => {
  expect(readFile('{"db":{"entries":[{"type":"totp","name":"n","issuer":"i","info":{"secret":"JBSWY3DPEHPK3PXP","algo":"SHA256","digits":6,"period":30}},{"type":"steam"}]}}')[0]!.algorithm).toBe("SHA256");
  expect(readFile('{"services":[{"name":"S","secret":"JBSWY3DPEHPK3PXP","otp":{"account":"n","digits":6,"period":30}}]}')[0]!.issuer).toBe("S");
});
