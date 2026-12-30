import { expect, test } from "nsh/test";
import { bodyText, DOTS, hasSecret, hide, isCurl, readCurl, type Request, words } from "./curl";
import { caveats, fullUrl, LANGUAGES, write } from "./request";

const read = (text: string): Request => readCurl(text)!;
const brief = (text: string) => { const r = read(text); return [r.method, fullUrl(r), r.headers.map((h) => h.join(": ")), bodyText(r)]; };

test("按 shell 的规矩拆词", () => {
  expect(words(`curl 'a b' "c \\"d\\" $X \\n" e\\ f g'h'"i" ''`)).toEqual(["curl", "a b", 'c "d" $X \\n', "e f", "ghi", ""]);
  expect(words("curl a \\\n  -H 'x: 1' \\  \n  -d b\necho 不是它的")).toEqual(["curl", "a", "-H", "x: 1", "-d", "b"]);
  expect(words("curl $'it\\'s\\n\\u4f60\\xe5\\xa5\\xbd' | jq . > out")).toEqual(["curl", "it's\n你好"]);
  expect([words("curl http://a.com/?x=1&y=2 && ls").at(-1), words("curl a & b"), words("curl a; b")]).toEqual(["http://a.com/?x=1&y=2", ["curl", "a"], ["curl", "a"]]);
  expect(words('curl ^"https://a.com/?x=1^&y=2^" ^\r\n  -H ^"accept: */*^" ^\r\n  --data-raw ^"^{^\\^"a^\\^":1^}^"')).toEqual(["curl", "https://a.com/?x=1&y=2", "-H", "accept: */*", "--data-raw", '{"a":1}']);
  expect(words("curl 'a' `\n -H 'b: 1'")).toEqual(["curl", "a", "-H", "b: 1"]);
  for (const bad of ["curl 'a", 'curl "a', "curl $'a"]) expect(() => words(bad)).toThrow("quote");
});
test("方法、网址、参数、头、正文", () => {
  expect(brief("curl https://a.com/x")).toEqual(["GET", "https://a.com/x", [], null]);
  expect(brief("$ curl -sSLXPUT a.com -H 'A: 1' -H 'A: 2' -H 'B;' -H 'Accept:' -dx=1 -d y=2")).toEqual(["PUT", "http://a.com", ["A: 1", "A: 2", "B: ", "Content-Type: application/x-www-form-urlencoded"], "x=1&y=2"]);
  expect(brief(`curl -X POST 'https://a.com/v1?q=%E4%BD%A0+b&q=2&flag' -H 'content-type: application/json' --data-raw '{"id":12345678901234567890}'`)).toEqual(["POST", "https://a.com/v1?q=%E4%BD%A0%20b&q=2&flag=", ["content-type: application/json"], '{"id":12345678901234567890}']);
  expect(read("curl 'https://a.com/?q=%E4%BD%A0+b&q=2'").params).toEqual([["q", "你 b"], ["q", "2"]]);
  expect(brief("curl -G a.com/s?x=1 --data-urlencode 'q=a b&c' -d n=2 -A me -e r.com")).toEqual(["GET", "http://a.com/s?x=1&q=a%20b%26c&n=2", ["User-Agent: me", "Referer: r.com"], null]);
  expect(brief(`curl --json '{"a":1}' a.com`)).toEqual(["POST", "http://a.com", ["Content-Type: application/json", "Accept: application/json"], '{"a":1}']);
  expect([read("curl -I a.com").method, read("curl -T f.bin a.com").method, read("curl a.com -d ''").method, read("curl -b 'a=1; b=2' a.com").headers]).toEqual(["HEAD", "PUT", "POST", [["Cookie", "a=1; b=2"]]]);
  expect([isCurl("curl x"), isCurl("curly x"), isCurl("看 curl x"), readCurl("curl -v"), readCurl("hello")]).toEqual([true, false, false, null, null]);
});
test("文件、表单、登录和别的选项", () => {
  expect(read("curl a.com -d @a.json").body).toEqual([{ file: "a.json", trim: true }]);
  expect(read("curl a.com --data-binary @a.bin -d x=1").body).toEqual([{ file: "a.bin" }, { text: "x=1" }]);
  expect(read("curl a.com --data-raw @me --data-urlencode n@f.txt --data-urlencode '=a b'").body).toEqual([{ text: "@me" }, { file: "f.txt", encode: true, name: "n" }, { text: "a%20b" }]);
  const form = read(`curl a.com -F 'n=1;2' -F 'f=@"/tmp/a b.png";type=image/png;filename=x.png'`);
  expect([form.method, form.form]).toEqual(["POST", [{ name: "n", value: "1;2" }, { name: "f", value: "/tmp/a b.png", file: true, type: "image/png", filename: "x.png" }]]);
  const more = read("curl -u me:p:w -kL -x proxy:80 -m 5 --retry 3 --connect-timeout 2 -o out.html --compressed https://a.com https://b.com");
  expect([more.url, more.user, more.insecure, more.follow, more.proxy, more.seconds, more.left]).toEqual(["https://a.com", ["me", "p:w"], true, true, "proxy:80", 5, ["--retry 3", "--connect-timeout 2", "https://b.com"]]);
  expect(read("curl https://me:pw@a.com/x")).toMatchObject({ url: "https://a.com/x", user: ["me", "pw"] });
  expect(read("curl a.com --next b.com").left).toEqual(["--next"]);
});
test("密钥默认遮住，网址、头、正文、表单里的都算；别的不动", () => {
  const secret = "s3cretValue99";
  const all = [
    `curl a.com -H 'Authorization: Bearer ${secret}'`, `curl a.com -H 'X-Api-Key: ${secret}'`, `curl a.com -b 'sid=${secret}'`, `curl -u me:${secret} a.com`, `curl https://me:${secret}@a.com`,
    `curl 'a.com?access_token=${secret}&page=2'`, `curl a.com -d '{"user":"me","password":"${secret}","n":1}'`, `curl a.com -d 'user=me&client_secret=${secret}'`, `curl a.com -F token=${secret}`, `curl a.com -x http://u:${secret}@p:1`,
    `curl a.com --proxy-user me:${secret}`, `curl https://api.telegram.org/bot123:${secret}/send`, `curl https://hooks.slack.com/services/T1/B1/${secret}`, `curl a.com -H 'apiKey: ${secret}'`, `curl a.com --oauth2-bearer ${secret}`,
  ];
  for (const text of all) {
    const [open, shut] = [read(text), hide(read(text))];
    expect([text, hasSecret(open), JSON.stringify(shut).includes(secret)]).toEqual([text, true, false]);
    // fetch 没有代理，那条本来就不带
    for (const { value } of LANGUAGES) if (value !== "fetch" || !text.includes(" -x ")) expect([text, value, write(shut, value).includes(secret), (write(open, value) + caveats(open, value).join()).includes(secret)]).toEqual([text, value, false, true]);
  }
  expect(hide(read(all[0]!)).headers).toEqual([["Authorization", `Bearer ${DOTS}`]]);
  expect(bodyText(hide(read(all[6]!)))).toBe(`{"user":"me","password":"${DOTS}","n":1}`);
  expect(hasSecret(read(`curl 'https://a.com/?page=2&sort=key' -H 'Accept: */*' -d '{"max_tokens":100,"monkey":"x"}'`))).toBe(false);
});
test("换成 curl 再拆开，还是同一个请求", () => {
  for (const text of [
    `curl 'https://a.com/x?q=a%20b' -H "it's: \\"ok\\"" --data-raw '{"a":"it'\\''s\\n"}' -L -k -m 3`, "curl a.com -X DELETE", "curl -I a.com", "curl a.com -d @a.json --data-binary @b --data-urlencode n@c",
    `curl a.com -F 'n=@literal' -F 'f=@a.png;type=image/png'`, "curl a.com -u me:pw -x p:1 -H 'Empty;'", "curl a.com -X POST",
  ]) {
    const first = read(text);
    expect(read(write(first, "curl"))).toEqual(first);
  }
});
test("换成的代码", () => {
  const post = read(`curl -L 'https://a.com/v1?q=1' -H 'Content-Type: application/json' -d '{"a":"你"}'`);
  expect(write(post, "fetch")).toBe(`const response = await fetch("https://a.com/v1?q=1", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",\n  },\n  body: '{"a":"你"}',\n});\nconsole.log(response.status, await response.text());`);
  expect(write(post, "python")).toBe(`import requests\n\nresponse = requests.post(\n    "https://a.com/v1",\n    params={\n        "q": "1",\n    },\n    headers={\n        "Content-Type": "application/json",\n    },\n    data='{"a":"你"}'.encode(),\n)\nprint(response.status_code, response.text)`);
  expect(write(post, "go")).toContain('http.NewRequest("POST", "https://a.com/v1?q=1", strings.NewReader(`{"a":"你"}`))');
  expect(write(read("curl a.com"), "fetch")).toContain('redirect: "manual"');
  expect(caveats(read("curl -k a.com -b a=1 -H \"X: $TOKEN\" --retry 2"), "fetch").length).toBe(4);
  expect(caveats(post, "python")).toEqual([]);
});
