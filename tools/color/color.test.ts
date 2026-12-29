import { expect, test } from "nsh/test";
import { contrast, formats, isWide, nearest, parseColor, toHex } from "../shared/color";

const all = (text: string) => Object.fromEntries(formats(parseColor(text)!).map((f) => [f.name, f.text]));

test("各种写法认出来是同一个颜色", () => {
  for (const text of ["#ff8800", "F80", "0xFF8800", "rgb(255, 136, 0)", "rgb(100% 53.33% 0%)", "hsl(32deg 100% 50%)", "hwb(32 0% 0%)", all("#ff8800").OKLCH!, all("#ff8800").Lab!, all("#ff8800")["Display P3"]!])
    expect(toHex(parseColor(text)!)).toBe("#ff8800");
});

test("数字和标准里的例子一致", () => {
  // CSS Color 4：红色是 oklch(62.8% 0.2577 29.23)、lab(54.29 80.80 69.89)
  expect(all("red").OKLCH).toBe("oklch(62.8% 0.2577 29.23)");
  expect(all("red").Lab).toBe("lab(54.29 80.8 69.89)");
  expect(all("rebeccapurple").HSL).toBe("hsl(270 50% 40%)");
  expect(all("#ffffff").OKLCH).toBe("oklch(100% 0 0)");
  expect(all("#ff880080").RGB).toBe("rgb(255 136 0 / 0.502)");
  expect(all("red").SwiftUI).toBe("Color(red: 1, green: 0, blue: 0)");
});

test("超出普通屏幕的颜色认得出来", () => {
  const green = parseColor("color(display-p3 0 1 0)")!;
  expect(isWide(green)).toBe(true);
  expect(all("color(display-p3 0 1 0)")["Display P3"]).toBe("color(display-p3 0 1 0)");
  expect(isWide(parseColor("#00ff00")!)).toBe(false);
});

test("不是颜色的不认", () => {
  for (const text of ["", "hello", "#12", "#12345", "rgb(1,2)", "rgb(a b c)", "12345", "url(x)", "color(rec2020 1 1 1)"]) expect(parseColor(text)).toBe(null);
});

test("对比度，和最接近的合格色", () => {
  expect(contrast(parseColor("#000")!, parseColor("#fff")!)).toBe(21);
  expect(contrast(parseColor("#777")!, parseColor("#fff")!).toFixed(2)).toBe("4.48");
  const better = nearest(parseColor("#777")!, parseColor("#fff")!, 4.5)!;
  expect(contrast(better, parseColor("#fff")!) >= 4.5).toBe(true);
  expect(toHex(better) > "#707070").toBe(true);
  expect(nearest(parseColor("#777")!, parseColor("#777")!, 21)).toBe(null);
});
