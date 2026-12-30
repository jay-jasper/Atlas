import { expect, test } from "nsh/test";
import { across, batchesOf, blocksOf, HOLE, joins, pairsOf, rowsOf, spoken, textOf } from "./pages";

const texts = (text: string, join = true) => blocksOf(text, join).map((block) => block.text);

test("英文 PDF：半句话接上，断开的词接上，段落空行留着", () => {
  const pdf = [
    "The committee found that the new transla-",
    "tion system reduced waiting times by almost",
    "half. Most of the staff who took part in the",
    "trial said they would use it again.",
    "",
    "Further work is needed before the state-of-",
    "the-art model can be used in every hospital.",
  ].join("\n");
  expect(texts(pdf)).toEqual([
    "The committee found that the new translation system reduced waiting times by almost half. Most of the staff who took part in the trial said they would use it again.",
    "Further work is needed before the state-of-the-art model can be used in every hospital.",
  ]);
  expect(blocksOf(pdf).map((block) => block.gap)).toEqual([1, 0]);
  expect(joins(blocksOf(pdf))).toBe(4);
  expect(texts(pdf, false)).toEqual(pdf.split("\n").filter(Boolean));
});

test("中文 PDF：接上不加空格，往里缩的是新的一段", () => {
  const pdf = "　　委员会发现，新的翻译系统把等待的时间缩短了将近\n一半，参加试用的员工大多表示以后还会继续使用这套\n系统。\n　　在每家医院都用上以前，还有很多事情要做，其中最\n要紧的是培训。";
  expect(texts(pdf)).toEqual(["　　委员会发现，新的翻译系统把等待的时间缩短了将近一半，参加试用的员工大多表示以后还会继续使用这套系统。", "　　在每家医院都用上以前，还有很多事情要做，其中最要紧的是培训。"]);
  // 中文里夹着英文也不加空格，韩文要加
  expect(texts("这一段话里面夹着一些英文单词，例如这里写了一个 Swift\n编写的小程序，它可以在本机上运行。")[0]).toContain("Swift编写");
  expect(texts("위원회는 새로운 번역 시스템이 대기 시간을 절반 가까이\n줄였다고 밝혔다.")).toEqual(["위원회는 새로운 번역 시스템이 대기 시간을 절반 가까이 줄였다고 밝혔다."]);
});

test("不该接的不接：聊天、诗、列表、代码、标题、一句一行", () => {
  const same = [
    "会议改到下午三点\n二楼小会议室",
    "床前明月光，\n疑是地上霜。\n举头望明月，\n低头思故乡。",
    "山路走到一半，雾就散了。\n远处的村子露出屋顶，有人在晒被子。",
    "- Bring the printed copies of the report with you\n- ask the front desk for the key to the small room\n1. Then start the projector before everyone arrives",
    "const total = items.reduce((sum, item) => sum + item.price, 0);\nconst shown = format(total, { currency: \"EUR\", digits: 2 });",
    "```\nthis is a long line inside a code fence that goes on\nand another long line inside the same code fence here\n```",
    "Quarterly results\nRevenue grew by a third compared with the same period last year.",
    "apple\nbanana\ncherry",
  ];
  for (const text of same) expect(texts(text)).toEqual(text.split("\n"));
  // 列表里一条太长折下来的，还是那一条
  expect(texts("- Bring the printed copies of the report with\n  you and leave them at the front desk\n- Start the projector")).toEqual(["- Bring the printed copies of the report with you and leave them at the front desk", "- Start the projector"]);
});

test("按段分批：不超过上限，太长的一段在句子后面断，拼回去顺序不乱", () => {
  const text = `甲甲甲\n\n乙乙乙\n${"长句子。".repeat(5)}\n丙`;
  const blocks = blocksOf(text);
  const batches = batchesOf(blocks, 10);
  expect(batches.map((one) => [one.text, one.first, one.last])).toEqual([["甲甲甲\n\n乙乙乙", 0, 1], ["长句子。长句子。", 2, 2], ["长句子。长句子。", 2, 2], ["长句子。", 2, 2], ["丙", 3, 3]]);
  expect(textOf(rowsOf(blocks, batches, batches.map((one) => one.text), "zh-Hans"))).toBe(text);
  // 后面的先好了，前面的占着位置；最后面没好的什么都不写
  expect(textOf(rowsOf(blocks, batches, [undefined, "B1.", "B2.", undefined, undefined], "en"))).toBe(`${HOLE}\nB1. B2.`);
  expect(batchesOf(blocks, 0).length).toBe(4);
});

test("一段对一段；对不上时整批算一段", () => {
  const blocks = blocksOf("一\n\n二\n三");
  const batches = batchesOf(blocks, 100);
  expect(rowsOf(blocks, batches, ["one\n\ntwo\nthree"], "en").map((row) => [row.first, row.text, row.gap])).toEqual([[0, "one", 1], [1, "two", 0], [2, "three", 0]]);
  expect(rowsOf(blocks, batches, ["one\n\ntw"], "en").map((row) => row.first)).toEqual([0, 1]);
  expect(rowsOf(blocks, batches, ["a\nb\nc\nd"], "en")).toEqual([{ first: 0, last: 2, text: "a\nb\nc\nd", gap: 0 }]);
});

test("滤掉思考：说完的、说到一半的、只有收尾的；原文里自己写的不动", () => {
  expect(spoken("<think>先想想\n这句</think>\n\nGood morning", "早上好", true)).toBe("Good morning");
  expect(spoken("先想想</think>Good morning", "早上好", true)).toBe("Good morning");
  expect(["<th", "<think>先想", "<think>先想</thi", "<think>先想</think>\nGood"].map((one) => spoken(one, "早上好", false))).toEqual(["", "", "", "Good"]);
  expect(spoken("<thinking>没说完", "早上好", true)).toBe("");
  expect(spoken("a <b", "x", false)).toBe("a <b");
  expect(spoken("Use <think> tags", "用 <think> 标记", true)).toBe("Use <think> tags");
});

test("一起滚：按段对，段里按比例", () => {
  expect([0, 50, 100, 130].map((y) => across(y, [0, 100], [0, 200]))).toEqual([0, 100, 200, 230]);
  expect(across(40, [0, 100], [0])).toBe(40);
});

test("翻回来的和原文一段对一段；两边分得不一样就凑到对得上，没来的空着", () => {
  const blocks = blocksOf("一\n二\n\n三");
  const row = (first: number, text: string, last = first) => ({ first, last, text, gap: 0 });
  const rows = [row(0, "one"), row(1, "two"), row(2, "three")];
  expect(pairsOf(blocks, rows, [row(0, "壹"), row(1, "贰"), row(2, "叁")])).toEqual([{ source: "一", back: "壹" }, { source: "二", back: "贰" }, { source: "三", back: "叁" }]);
  expect(pairsOf(blocks, rows, [row(0, "壹")]).map((one) => one.back)).toEqual(["壹", "", ""]);
  expect(pairsOf(blocks, rows, [row(0, "壹贰", 1), row(2, "叁")])).toEqual([{ source: "一\n二", back: "壹贰" }, { source: "三", back: "叁" }]);
  // 译文把前两段并成了一段，写了三行
  expect(pairsOf(blocks, [row(0, "a\nb\n\nc", 1), row(2, "three")], [row(0, "甲"), row(1, "乙"), row(2, "丙"), row(3, "叁")])).toEqual([{ source: "一\n二", back: "甲\n乙\n丙" }, { source: "三", back: "叁" }]);
});
