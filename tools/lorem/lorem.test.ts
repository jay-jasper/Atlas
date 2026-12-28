import { expect, test } from "nsh/test";
import { exactly, paragraphs } from "./lorem";

test("要多少给多少", () => {
  for (const n of [1, 2, 10, 137, 500]) {
    expect(exactly("zh", n, n).length).toBe(n);
    expect(exactly("en", n, n).split(" ").length).toBe(n);
    expect(exactly("latin", n, n).split(" ").length).toBe(n);
  }
  expect(paragraphs("zh", 4, 1).split("\n\n").length).toBe(4);
  expect(paragraphs("en", 2, 7)).toBe(paragraphs("en", 2, 7));
});
