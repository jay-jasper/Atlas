import { expect, test } from "nsh/test";
import { wrong } from "./lines";

test("指出写错的那几行", () => {
  expect(wrong("127.0.0.1 a b\n# x\n\n999.1.1.1 c\n1.1.1.1\n::1 d # e\r\nfe80::1%lo0 f\n1.1.1.1 a$b")).toEqual([4, 5, 8]);
  expect(wrong("::ffff:1.2.3.4 a\n1:2:3:4:5:6:7:8 b\n1:2:3 c\n1::2::3 d\n:: e\n127.0.0.1 中文.test")).toEqual([3, 4]);
});
