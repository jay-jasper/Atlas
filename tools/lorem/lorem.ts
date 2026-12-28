// 占位文本。句子是自己写的，没有意义，也不会被当成真话。
const ZH = ["窗外的光慢慢移过桌面", "他把没写完的那一页翻了过去", "风从走廊的另一头吹来", "杯子里的水还剩一半", "这条路走到头是一片空地", "她记得那天的云很低", "时钟响过以后又安静下来", "纸上的线条弯成了一座山", "远处有人在搬一张旧椅子", "雨停之前没有人说话", "钥匙放在进门右手边", "树影落在台阶上", "一封信在路上走了很久", "他们约好在车站见面", "颜色比记忆里的淡一些", "没有人注意到门开着", "地图的边角已经卷了起来", "灯一盏一盏亮了", "河水绕过石头继续往前", "最后一班车刚刚开走"];
const EN = ["the light moved slowly across the table", "he turned the unfinished page", "a breeze came from the far end of the hall", "half a glass of water was left", "the road ended at an open field", "she remembered how low the clouds were", "the clock struck and then it was quiet", "the lines on the paper bent into a hill", "someone far away was moving an old chair", "nobody spoke until the rain stopped", "the key is on the right as you enter", "shadows of trees fell on the steps", "a letter spent a long time on the road", "they agreed to meet at the station", "the color was paler than memory", "no one noticed the open door", "the corners of the map had curled", "one by one the lamps came on", "the river went around the stone", "the last bus had just left"];
const LATIN = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse cillum eu fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum".split(" ");
export type Kind = "zh" | "en" | "latin";

/** 同样的种子给同样的文字，界面重画时才不会一直变。 */
function dice(seed: number) {
  let s = seed >>> 0;
  return (below: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * below);
  };
}
const upFirst = (text: string) => text[0]!.toUpperCase() + text.slice(1);

function sentence(kind: Kind, roll: (below: number) => number): string {
  if (kind === "zh") return `${Array.from({ length: 1 + roll(3) }, () => ZH[roll(ZH.length)]!).join("，")}。`;
  if (kind === "en") return `${upFirst(Array.from({ length: 1 + roll(2) }, () => EN[roll(EN.length)]!).join(", and "))}.`;
  return `${upFirst(Array.from({ length: 6 + roll(9) }, () => LATIN[roll(LATIN.length)]!).join(" "))}.`;
}
/** 几段，每段 3 到 5 句。 */
export function paragraphs(kind: Kind, count: number, seed: number): string {
  const roll = dice(seed);
  return Array.from({ length: count }, () => Array.from({ length: 3 + roll(3) }, () => sentence(kind, roll)).join(kind === "zh" ? "" : " ")).join("\n\n");
}
/** 中文正好这么多字，含标点；外文正好这么多个词。 */
export function exactly(kind: Kind, count: number, seed: number): string {
  const roll = dice(seed);
  if (kind === "zh") {
    let text = "";
    while (text.length < count) text += sentence(kind, roll);
    return count < 2 ? text.slice(0, count) : `${text.slice(0, count - 1).replace(/[，。]$/, "了")}。`;
  }
  const words: string[] = [];
  while (words.length < count) words.push(...sentence(kind, roll).split(" "));
  return `${words.slice(0, count).join(" ").replace(/[.,]$/, "")}.`;
}
