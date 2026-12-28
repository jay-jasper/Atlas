import { expect, test } from "nsh/test";
import { count, space, tidy, WAYS, wordsOf } from "./tidy";

const run = (id: string, text: string) => WAYS.find((w) => w.id === id)!.run(text);

test("命名风格互换", () => {
  expect(wordsOf("parseHTTPResponse_v2-final name")).toEqual(["parse", "HTTP", "Response", "v2", "final", "name"]);
  expect(run("camel", "user_first_name\nUser Last Name")).toBe("userFirstName\nuserLastName");
  expect(run("constant", "maxRetryCount")).toBe("MAX_RETRY_COUNT");
  expect(run("kebab", "  MyComponent")).toBe("  my-component");
});

test("按行整理", () => {
  expect(run("sort", "文件10\n文件2\n文件1")).toBe("文件1\n文件2\n文件10");
  expect(run("unique", "b\na\nb\r\na")).toBe("b\na");
  expect(run("blank", "a\n\n  \nb")).toBe("a\nb");
  expect(run("one", "从 PDF 复制的，\n断成了几行\nof text")).toBe("从 PDF 复制的，断成了几行 of text");
});

test("中英文之间、全角", () => {
  expect(space("用Atlas打开3个PDF文件")).toBe("用 Atlas 打开 3 个 PDF 文件");
  expect(run("half", "ＡＢＣ１２，（好）")).toBe("ABC12,(好)");
});

test("没变化的不列，正文不给命名风格", () => {
  expect(tidy("你好").map((t) => t.way.id)).toEqual(["number"]);
  expect(tidy("Hello, world.").some((t) => t.way.id === "camel")).toBe(false);
  expect(tidy("hello world").some((t) => t.way.id === "camel")).toBe(true);
});

test("数字数", () => {
  expect(count("你好 Atlas，don't stop\n第2行")).toEqual({ characters: 23, words: 8, lines: 2 });
  expect(count("")).toEqual({ characters: 0, words: 0, lines: 0 });
});
