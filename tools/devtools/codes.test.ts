import { expect, test } from "nsh/test";
import { convert, readJwt, toBase64 } from "./codes";

const of = (text: string, zh: string, all = false) => convert(text, all).find((c) => c.zh === zh)?.title;

test("解码", () => {
  expect(of("5L2g5aW977yMQXRsYXM=", "Base64 解码")).toBe("你好，Atlas");
  expect(of("5L2g5aW977yMQXRsYXM", "Base64 解码")).toBe("你好，Atlas");
  expect(of("%E4%BD%A0+%E5%A5%BD", "网址解码")).toBe("你+好");
  expect(of("%E4%BD%A0+%E5%A5%BD", "表单解码，加号视为空格")).toBe("你 好");
  expect(of("a &lt;b&gt; &#20320;&#x597d; &nope;", "HTML 解码")).toBe("a <b> 你好 &nope;");
  expect(of("\\u4f60\\u597d \\ud83d\\ude00", "Unicode 转义解码")).toBe("你好 😀");
  expect(of("e4 bd a0", "十六进制解码")).toBe("你");
  expect(convert("https://a.com/x?q=%E4%BD%A0&b=1", false).slice(0, 2).map((c) => c.title)).toEqual(["q = 你", "b = 1"]);
});

test("普通文字不当成编码", () => {
  for (const text of ["hello", "documentation", "你好", "100%", "%zz", "1234"]) expect(convert(text, false)).toEqual([]);
});

test("编码再解码不变", () => {
  const text = "你好 <a href='x'>&😀 1+1=2";
  expect(of(of(text, "Base64", true)!, "Base64 解码")).toBe(text);
  expect(of(of(text, "网址编码，用于参数", true)!, "网址解码")).toBe(text);
  expect(of(of(text, "HTML 编码", true)!, "HTML 解码")).toBe(text);
  expect(of(of(text, "Unicode 转义", true)!, "Unicode 转义解码")).toBe(text);
  const long = "字".repeat(30_000);
  expect(new TextDecoder().decode(Uint8Array.from(atob(toBase64(new TextEncoder().encode(long))), (c) => c.charCodeAt(0)))).toBe(long);
});

test("JWT：不改大数字，说明没验证签名", () => {
  const part = (text: string) => toBase64(new TextEncoder().encode(text)).replace(/=+$/, "");
  const token = readJwt(`Bearer ${part('{"alg":"HS256"}')}.${part('{"id":12345678901234567890,"exp":1700000000}')}.x`)!;
  expect(token.payload).toContain("12345678901234567890");
  expect(token.expires).toBe(1_700_000_000_000);
  expect(readJwt("a.b.c")).toBe(null);
});
