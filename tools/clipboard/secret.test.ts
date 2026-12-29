import { expect, test } from "nsh/test";
import { isSecret, mask } from "./secret";

// 拼起来写，免得代码仓库的检查把它们当成真的
const long = "a1B2c3D4e5F6g7H8i9J0a1B2c3D4e5F6g7H8i9J0";
test("常见的私钥和令牌打码，开头留着给人认", () => {
  const all = [
    `-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----`, `AK${"IA"}ABCDEFGHIJKLMNOP`, `gh${"p_"}${long}`, `sk-${"ant-"}${long}`, `xox${"b-"}1234567890-abc`,
    `ey${"J"}hbGciOiJIUzI1NiJ9.ey${"J"}zdWIiOiIxMjM0NTY3ODkwIn0.abc`, "postgres://me:hunter2@db.local/app", `MY_API_KEY="${long}"`, `密码：${long}`,
  ];
  expect(all.filter((one) => !isSecret(one))).toEqual([]);
  expect(mask(all[1]!)).toBe("AKIA••••••••");
  expect(mask(all[6]!)).toBe("postgres://me:••••••••@db.local/app");
  expect(mask(`先看这个 ${all[2]} 再说`)).toBe("先看这个 ghp_•••••••• 再说");
  // 列表里只有开头 300 个字，私钥没有结尾也要盖住
  expect(mask("-----BEGIN PRIVATE KEY-----\nMIIEvQ")).toBe("-----BEGIN PRIVATE KEY-----••••••••");
});

test("普通的长文字、网址、编号和代码不动", () => {
  const plain = [
    "周五前把新版界面的截图发给大家，顺便写清楚哪些还没做完，别让人猜。".repeat(20), "https://github.com/jay-jasper/Atlas/issues?q=is%3Aopen+token&page=2", "https://example.com:8080/@me", "https://example.com/list?page_token=CAUQAA1234567890abcd",
    "550e8400-e29b-41d4-a716-446655440000", "8a2c6c3f0d9b1e7a4c5d6e7f8a9b0c1d2e3f4a5b", "const token = await readTokenFromKeychain2(account);", "sk-learn-is-a-python-library-for-machine-learning",
    "密码：忘了的话找小满要", "password: at least 16 characters", "mailto:someone@example.com", "Agenda: token refresh, secret santa, api keys", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA",
  ];
  expect(plain.filter(isSecret)).toEqual([]);
});
