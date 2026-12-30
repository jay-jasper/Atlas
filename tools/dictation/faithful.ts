// AI 整理过的字还是不是原来的意思。拿不准就算不是，照原话打总不会错。
const DIGITS = "零〇一二两三四五六七八九";
const digitOf = (c: string) => (c === "〇" ? 0 : c === "两" ? 2 : c === "零" ? 0 : "一二三四五六七八九".indexOf(c) + 1);
const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 1e4, 亿: 1e8, k: 1000, thousand: 1000, million: 1e6, billion: 1e9 };

/** `二零二六` 是一个一个念的，`两千零二十六`、`三万五` 是算出来的。 */
function chinese(text: string): string {
  if (![...text].some((c) => UNITS[c])) return [...text].map(digitOf).join("");
  let [total, section, digit, last] = [0, 0, 0, 1];
  for (const c of text) {
    const unit = UNITS[c];
    if (!unit) {
      digit = digitOf(c);
      if (!digit) last = 1; // “一百零二”的二就是二
    } else {
      if (unit < 1e4) section += (digit || 1) * unit;
      else if (unit === 1e4) total += (section + digit || 1) * unit;
      else total = (total + section + digit || 1) * unit;
      if (unit >= 1e4) section = 0;
      [digit, last] = [0, unit];
    }
  }
  // “三万五”是三万五千
  return String(total + section + (last > 10 ? (digit * last) / 10 : digit));
}

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const NUMBER = [...ONES, ...TENS].sort((a, b) => b.length - a.length).join("|");
const SAID = new RegExp(`\\b(?:a (?=(?:hundred|thousand|million|billion)\\b)|(?:${NUMBER})\\b)(?:[ -]?(?:and )?(?:${NUMBER}|hundred|thousand|million|billion)\\b)*`, "g");
function english(text: string): string {
  const words = text.split(/[ -]+/).filter((word) => word !== "a" && word !== "and");
  if (words.length === 1 && words[0] === "one") return "一"; // “one of them”不当数字，和中文的“一”一样
  if (words.length > 1 && words.every((word) => ONES.indexOf(word) >= 0 && ONES.indexOf(word) < 10)) return words.map((word) => ONES.indexOf(word)).join("");
  let [total, section] = [0, 0];
  for (const word of words) {
    if (word === "hundred") section = (section || 1) * 100;
    else if (UNITS[word]) [total, section] = [total + (section || 1) * UNITS[word]!, 0];
    else section += ONES.includes(word) ? ONES.indexOf(word) : (TENS.indexOf(word) + 2) * 10;
  }
  return String(total + section);
}

interface Num {
  value: string;
  /** 单独一个“一”多半不是数字，丢了不算。 */
  loose: boolean;
  at: number;
}
/** 里面的数字，写成中文、英文、阿拉伯数字都一样。小数和几点几分拆成两个。 */
export function numbers(raw: string): { text: string; all: Num[] } {
  const text = raw.normalize("NFKC").toLowerCase()
    .replace(SAID, english).replace(/(\d) point (\d)/g, "$1.$2")
    .replace(new RegExp(`百分之([${DIGITS}十百千万点\\d.]+)`, "g"), "$1%")
    .replace(/(零下|负|minus |negative |(?:^|\s)-)(?=[\d零〇一二两三四五六七八九十])/g, " −")
    .replace(/(点钟?)半/g, "点三十").replace(/点一刻/g, "点十五").replace(/点三刻/g, "点四十五")
    .replace(/(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g, "$1年$2月$3")
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    // 电话号码分不分段都一样
    .replace(/\d[\d -]{5,}\d/g, (one) => (one.replace(/\D/g, "").length >= 7 ? one.replace(/\D/g, "") : one));
  const all: Num[] = [];
  const find = new RegExp(`(−)?(?:(\\d+):(\\d\\d)|(\\d+)(?:\\.(\\d+))?\\s?(万亿|[万亿千百]|k\\b|thousand\\b|million\\b|billion\\b)?|([${DIGITS}十][${DIGITS}十百千万亿]*|百(?=%))(?:点([${DIGITS}十]+))?([万亿])?)\\s?(%|percent\\b)?`, "g");
  for (const m of text.matchAll(find)) {
    const [, minus, hour, minute, whole, part, unit, said, saidPart, saidUnit, percent] = m;
    if (said === "十" && text[m.index + 1] === "分") continue; // “十分好”
    const first = hour ?? whole ?? chinese(said!);
    const rest = minute ?? part ?? (saidPart && ([...saidPart].includes("十") ? chinese(saidPart) : [...saidPart].map(digitOf).join("")));
    const times = unit === "万亿" ? 1e12 : UNITS[unit ?? saidUnit ?? ""];
    const values = times ? [String(Math.round(Number(`${first}.${rest ?? 0}`) * times * 1000) / 1000)] : [first.replace(/^0+(?=\d)/, ""), ...(rest && /[1-9]/.test(rest) ? [rest] : [])];
    values.forEach((value, n) => all.push({ value: (minus && !n ? "-" : "") + value + (percent && n === values.length - 1 ? "%" : ""), loose: said === "一" && values.length === 1 && !percent && !minus, at: m.index }));
  }
  return { text, all };
}

const CORRECTED = /不对|不是|错了|说错|不不|应该是|改成|no,? wait|wait,? no|i mean|sorry|actually|scratch that|or rather|make that/;
/** 整理完的数字，原话里都要有，先后也一样；原话里的只有改口前的能少。 */
export function sameNumbers(raw: string, made: string): boolean {
  const [before, after] = [numbers(raw), numbers(made)];
  let at = 0;
  for (const one of after.all) {
    const found = before.all.findIndex((old, n) => n >= at && old.value === one.value);
    if (found >= 0) at = found + 1;
    else if (!one.loose) return false;
  }
  return before.all.every((old) => old.loose || after.all.some((one) => one.value === old.value) || CORRECTED.test(before.text.slice(old.at, old.at + 24)));
}

/** 是在说“不”，不是口头语、反问和改口。 */
function negative(text: string): boolean {
  const zh = text.replace(/(.)[不没]\1|有没有|可不可以|不对|不是(?=[，,。？?\s]|$)|不好意思|不过|不错|差不多|不同|不断|不仅|不但|不管|没错|没事|没问题|特别|别的|别人|区别|级别|分别|个别|类别|性别|无线|无论|未来|非常/g, " ");
  const en = text.toLowerCase().replace(/no,? wait|wait,? no\b|\bno,|not only|(?:isn|don|doesn|aren|didn|won)['’]t (?:it|you|they|we)\b/g, " ");
  return /[不没别勿无未非]/.test(zh) || /\b(?:no|not|never|none|nothing|nobody|without|cannot|nor)\b|n['’]t\b/.test(en);
}

/** 汉字、假名一个算一个，别的一个词算一个。 */
const units = (text: string) => text.normalize("NFKC").toLowerCase().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|\d+|[\p{L}\p{M}'’]+/gu) ?? [];
const FILLER = /嗯+|啊+|呃+|额+|哦+|那个|这个|就是说?|然后|\b(?:um+|uh+|er+|hmm+|like|you know|i mean|so|well)\b/gi;

/** 哪里变得不像原话了；没有就是 `null`，可以用。 */
export function strays(raw: string, made: string): "numbers" | "meaning" | null {
  if (!sameNumbers(raw, made)) return "numbers";
  if (negative(raw) !== negative(made)) return "meaning";
  const [before, after] = [units(raw), units(made)];
  const least = units(raw.replace(FILLER, " ")).length * (CORRECTED.test(raw.toLowerCase()) ? 0.25 : 0.45);
  if (after.length > before.length * 1.3 + 4 || after.length < least) return "meaning";
  // 没照着改，去回答、翻译或者另写了一段
  const words = after.filter((one) => !/^\d/.test(one));
  const known = new Set(before);
  return words.filter((one) => known.has(one)).length < words.length / 2 ? "meaning" : null;
}
