import { expect, test } from "nsh/test";
import { echoes, overlap, sifter } from "./echo";

test("字大半一样才算同一句，太短的不判断", () => {
  expect([echoes("我们下周三把新版发出去", "那我们下周三把新版发出去吧。"), echoes("Let’s ship it on Friday", "let's ship it on friday then")]).toEqual([true, true]);
  expect([echoes("好的", "好的好的"), echoes("我觉得还要再测两天", "那我们下周三把新版发出去吧")]).toEqual([false, false]);
  const one = (from: number, to: number) => ({ from: from * 1000, to: to * 1000 });
  expect([overlap(one(10, 12), one(13, 15)), overlap(one(10, 12), one(15, 18))]).toEqual([true, false]);
});
test("回声先到后到都只留对方那句；各说各的都留", () => {
  const said = (id: string, from: number, text: string) => ({ id, from: from * 1000, to: (from + 3) * 1000, text });
  const sift = sifter();
  expect(sift("them", said("1", 0, "那我们下周三把新版发出去吧"))).toEqual({ keep: true, drop: [] });
  expect(sift("me", said("2", 0.4, "我们下周三把新版发出去"))).toEqual({ keep: false, drop: [] });
  expect(sift("me", said("3", 20, "设计稿今天晚上能给你们"))).toEqual({ keep: true, drop: [] });
  expect(sift("them", said("4", 20.3, "设计稿今天晚上能给你们"))).toEqual({ keep: true, drop: ["3"] });
  // 过了很久再说一样的话，不是回声
  expect(sift("me", said("5", 40, "设计稿今天晚上能给你们"))).toEqual({ keep: true, drop: [] });
});
