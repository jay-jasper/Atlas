// 价格、涨跌、成交额怎么写。价格从几万到零点零几，位数跟着大小走，不用科学计数法。
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+$)/g, ",");
/** 小数点后留几位：大的两位，小的留四位有效数字。 */
function places(n: number): number {
  if (n >= 100) return 2;
  if (n >= 10) return 3;
  if (n >= 1) return 4;
  return Math.min(20, 3 - Math.floor(Math.log10(n)));
}
export function priceText(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n < 0) return "–";
  if (n === 0) return "0.00";
  const [whole = "0", part = ""] = n.toFixed(places(n)).split(".");
  // 特别小的，后面补的零没有意思
  return `${group(whole)}.${n < 0.001 ? part.replace(/0+$/, "") : part}`;
}
/** 用户自己定的价，末尾的零不写。 */
export const roundPrice = (n: number) => priceText(n).replace(/\.?0+$/, "");
/** 菜单栏里窄，上千的不写小数。 */
export const shortPrice = (n: number) => (n >= 1000 ? group(n.toFixed(0)) : n >= 1 ? n.toFixed(2) : priceText(n));
/** 复制出去的不带千分位，贴到表格里才是数。 */
export const plainPrice = (n: number) => priceText(n).replaceAll(",", "");
/** 正负号总写着，不靠颜色也分得出。四舍五入成零的不带号。 */
export function changeText(percent: number | null | undefined): string {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return "–";
  const size = Math.abs(percent).toFixed(2);
  return Number(size) === 0 ? "0.00%" : `${percent > 0 ? "+" : "−"}${size}%`;
}
export function amountText(n: number | null | undefined, chinese: boolean): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  const units: [number, string][] = chinese ? [[1e12, " 万亿"], [1e8, " 亿"], [1e4, " 万"]] : [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
  const [size, unit] = units.find(([least]) => n >= least) ?? [1, ""];
  const value = n / size;
  const [whole = "0", part] = value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2).split(".");
  return `${group(whole)}${part ? `.${part}` : ""}${unit}`;
}
/** 用户写的价：`50,000`、`$0.00001234`、`5万`。看不懂是 `null`，写了别的钱的符号也是，不能把美元当成人民币。 */
export function readPrice(text: string, sign = "$"): number | null {
  const [typed, own] = [text.replace(/[\s,，]/g, "").replace("＄", "$").replace("￥", "¥"), sign.trim()];
  const found = /^(\d+\.?\d*|\.\d+)(万|亿|k|m)?$/i.exec(typed.startsWith(own) ? typed.slice(own.length) : typed);
  if (!found) return null;
  const n = Number(found[1]) * ({ 万: 1e4, 亿: 1e8, k: 1e3, m: 1e6 }[found[2]?.toLowerCase() ?? ""] ?? 1);
  return n > 0 && Number.isFinite(n) ? n : null;
}
