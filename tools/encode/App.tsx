import { Answers, type Result, results, say, tool } from "atlas-sdk";
import { convert, readJwt } from "./codes";

function rows(text: string, all: boolean): Result[] {
  const found = convert(text, all).map(({ title, zh, en }): Result => ({ title, note: say(zh, en) }));
  const expires = readJwt(text)?.expires;
  if (expires === undefined) return found;
  const when = new Date(expires).toLocaleString();
  return [...found, { title: when, note: expires < Date.now() ? say("已过期", "Expired") : say("到这时过期", "Expires") }];
}

results((text) => rows(text, false));
tool({
  convert: {
    view: (input) => (
      <Answers
        find={(text) => rows(text, true)}
        text={input.text}
        placeholder={say("打一段文字，或粘贴编码过的", "Type text, or paste something encoded")}
        hint={say("能解 Base64、网址、HTML、Unicode、十六进制和 JWT，不用先选是哪种", "Decodes Base64, URLs, HTML, Unicode, hex and JWT without choosing which")}
        empty=""
      />
    ),
  },
});
