// 颜色：读懂 CSS Color 4 的写法，再写成各种格式。中间都用 sRGB，0 到 1，可以超出范围。
export interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}
type Three = [number, number, number];

const NAMES = "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32".split(" ");
const BY_NAME = new Map(NAMES.flatMap((name, i) => (i % 2 ? [] : [[name, NAMES[i + 1]!] as const])));

const clamp = (n: number, low = 0, high = 1) => Math.min(high, Math.max(low, n));
const toLinear = (c: number) => (Math.abs(c) <= 0.04045 ? c / 12.92 : Math.sign(c) * ((Math.abs(c) + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (Math.abs(c) <= 0.0031308 ? c * 12.92 : Math.sign(c) * (1.055 * Math.abs(c) ** (1 / 2.4) - 0.055));
const times = (m: number[], [x, y, z]: Three): Three => [m[0]! * x + m[1]! * y + m[2]! * z, m[3]! * x + m[4]! * y + m[5]! * z, m[6]! * x + m[7]! * y + m[8]! * z];
const map = (v: Three, f: (n: number) => number) => v.map(f) as Three;

// 矩阵都来自 CSS Color 4
const RGB_XYZ = [0.41239079926595934, 0.357584339383878, 0.1804807884018343, 0.21263900587151027, 0.715168678767756, 0.07219231536073371, 0.01933081871559182, 0.11919477979462598, 0.9505321522496607];
const XYZ_RGB = [3.2409699419045226, -1.537383177570094, -0.4986107602930034, -0.9692436362808796, 1.8759675015077202, 0.04155505740717559, 0.05563007969699366, -0.20397695888897652, 1.0569715142428786];
const P3_XYZ = [0.4865709486482162, 0.26566769316909306, 0.1982172852343625, 0.2289745640697488, 0.6917385218365064, 0.079286914093745, 0, 0.04511338185890264, 1.043944368900976];
const XYZ_P3 = [2.493496911941425, -0.9313836179191239, -0.40271078445071684, -0.8294889695615747, 1.7626640603183463, 0.023624685841943577, 0.03584583024378447, -0.07617238926804182, 0.9568845240076872];
const D65_D50 = [1.0479297925449969, 0.022946870601609652, -0.05019226628920524, 0.02962780877005599, 0.9904344267538799, -0.017073799063418826, -0.009243040646204504, 0.015055191490298152, 0.7518742814281371];
const D50_D65 = [0.955473421488075, -0.02309845494876471, 0.06325924320057072, -0.0283697093338637, 1.0099953980813041, 0.021041441191917323, 0.012314014864481998, -0.020507649298898964, 1.330365926242124];
const LRGB_LMS = [0.4122214694707629, 0.5363325372617349, 0.0514459932675022, 0.2119034958178251, 0.6806995506452344, 0.1073969535369405, 0.0883024591900564, 0.2817188391361215, 0.6299787016738222];
const LMS_LRGB = [4.0767416360759583, -3.3077115392580629, 0.2309699031821043, -1.2684379732850315, 2.6097573492876882, -0.341319376002657, -0.0041960761386756, -0.7034186179359362, 1.7076146940746117];
const LMS_LAB = [0.210454268309314, 0.7936177747023054, -0.0040720430116193, 1.9779985324311684, -2.4285922420485799, 0.450593709617411, 0.0259040424655478, 0.7827717124575296, -0.8086757549230774];
const LAB_LMS = [1, 0.3963377773761749, 0.2158037573099136, 1, -0.1055613458156586, -0.0638541728258133, 1, -0.0894841775298119, -1.2914855480194092];
const WHITE: Three = [0.9642956764295677, 1, 0.8251046025104602];

const rgb = (v: Three): Three => [v[0], v[1], v[2]];
const oklabToRgb = (lab: Three) => map(times(LMS_LRGB, map(times(LAB_LMS, lab), (c) => c ** 3)), toGamma);
const rgbToOklab = (c: Three) => times(LMS_LAB, map(times(LRGB_LMS, map(c, toLinear)), Math.cbrt));
const E = 216 / 24389, K = 24389 / 27;
function labToRgb([l, a, b]: Three): Three {
  const y = (l + 16) / 116, x = a / 500 + y, z = y - b / 200;
  const back = (f: number) => (f ** 3 > E ? f ** 3 : (116 * f - 16) / K);
  const xyz: Three = [back(x) * WHITE[0], (l > K * E ? y ** 3 : l / K) * WHITE[1], back(z) * WHITE[2]];
  return map(times(XYZ_RGB, times(D50_D65, xyz)), toGamma);
}
function rgbToLab(c: Three): Three {
  const xyz = times(D65_D50, times(RGB_XYZ, map(c, toLinear)));
  const [x, y, z] = xyz.map((v, i) => (v / WHITE[i]! > E ? Math.cbrt(v / WHITE[i]!) : (K * (v / WHITE[i]!) + 16) / 116)) as Three;
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const polar = ([l, a, b]: Three): Three => [l, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
const flat = ([l, c, h]: Three): Three => [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];

function hslToRgb([h, s, l]: Three): Three {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}
function hueOf([r, g, b]: Three): number {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (d < 1e-9) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** 看不懂就是 `null`。 */
export function parseColor(text: string): Color | null {
  const wanted = text.trim().replace(/;$/, "").trim().toLowerCase();
  if (wanted === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = BY_NAME.get(wanted) ?? /^(?:#|0x)?([0-9a-f]{3,8})$/.exec(wanted)?.[1];
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length < 5 ? [...hex].map((c) => c + c).join("") : hex;
    const at = (i: number) => parseInt(full.slice(i, i + 2), 16) / 255;
    return { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? at(6) : 1 };
  }
  const [, name, body] = /^([a-z]+)\((.*)\)$/s.exec(wanted) ?? [];
  if (!name || body === undefined) return null;
  const parts = body.replace(/\//g, " ").split(/[\s,]+/).filter(Boolean);
  const space = name === "color" ? parts.shift() : undefined;
  if (parts.length < 3 || parts.length > 4) return null;
  /** 百分号按 `whole` 换算，角度换成度。 */
  const number = (part: string, whole: number): number => {
    if (part === "none") return 0;
    const [, digits, unit] = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|rad|grad|turn)?$/.exec(part) ?? [];
    if (digits === undefined) return NaN;
    const n = Number(digits);
    return unit === "%" ? (n / 100) * whole : unit === "rad" ? (n * 180) / Math.PI : unit === "grad" ? n * 0.9 : unit === "turn" ? n * 360 : n;
  };
  const a = parts[3] === undefined ? 1 : clamp(number(parts[3], 1));
  const v = (...whole: Three): Three => whole.map((w, i) => number(parts[i]!, w)) as Three;
  const turn = (h: number) => ((h % 360) + 360) % 360;
  /** 没写百分号的 `50` 也当成 50%。 */
  const share = (part: string) => number(part, 1) / (part.endsWith("%") ? 1 : 100);
  let out: Three;
  switch (name) {
    case "rgb": case "rgba": out = map(v(255, 255, 255), (n) => n / 255); break;
    case "hsl": case "hsla": out = hslToRgb([turn(number(parts[0]!, 360)), clamp(share(parts[1]!)), clamp(share(parts[2]!))]); break;
    case "hwb": {
      const [h, w, k] = [turn(number(parts[0]!, 360)), share(parts[1]!), share(parts[2]!)];
      out = w + k >= 1 ? [w / (w + k), w / (w + k), w / (w + k)] : map(hslToRgb([h, 1, 0.5]), (c) => c * (1 - w - k) + w);
      break;
    }
    case "lab": out = labToRgb(v(100, 125, 125)); break;
    case "lch": out = labToRgb(flat(v(100, 150, 360))); break;
    case "oklab": out = oklabToRgb(v(1, 0.4, 0.4)); break;
    case "oklch": out = oklabToRgb(flat(v(1, 0.4, 360))); break;
    case "color":
      if (space === "srgb") out = v(1, 1, 1);
      else if (space === "display-p3") out = map(times(XYZ_RGB, times(P3_XYZ, map(v(1, 1, 1), toLinear))), toGamma);
      else return null;
      break;
    default: return null;
  }
  return [...out, a].every(Number.isFinite) ? { r: out[0], g: out[1], b: out[2], a } : null;
}

const vec = (c: Color): Three => rgb([c.r, c.g, c.b]);
/** 普通屏幕显示不了。 */
export const isWide = (c: Color) => vec(c).some((n) => n < -0.0005 || n > 1.0005);
const inside = (c: Color) => map(vec(c), (n) => clamp(n));
const short = (n: number, digits: number) => {
  const text = n.toFixed(digits).replace(/\.?0+$/, "");
  return text === "-0" || text === "" ? "0" : text;
};

export function toHex(c: Color): string {
  const two = (n: number) => Math.round(clamp(n) * 255).toString(16).padStart(2, "0");
  return `#${inside(c).map(two).join("")}${c.a < 1 ? two(c.a) : ""}`;
}

/** 全部写法。 */
export function formats(c: Color): { name: string; text: string }[] {
  const tail = c.a < 1 ? ` / ${short(c.a, 3)}` : "";
  const seen = inside(c);
  const [max, min] = [Math.max(...seen), Math.min(...seen)];
  const hue = short(hueOf(seen), 1);
  const l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  const percent = (n: number) => `${short(n * 100, 1)}%`;
  const [okl, okc, okh] = polar(rgbToOklab(vec(c)));
  const lab = rgbToLab(vec(c));
  const [, lchC, lchH] = polar(lab);
  const p3 = map(times(XYZ_P3, times(RGB_XYZ, map(vec(c), toLinear))), toGamma);
  const decimals = seen.map((n) => short(n, 3));
  const wideArgs = p3.map((n) => short(n, 4)).join(" ");
  const hex = toHex(c);
  const named = c.a === 1 ? [...BY_NAME].find(([, value]) => `#${value}` === hex)?.[0] : undefined;
  return [
    { name: "HEX", text: hex },
    { name: "RGB", text: `rgb(${seen.map((n) => Math.round(n * 255)).join(" ")}${tail})` },
    { name: "HSL", text: `hsl(${hue} ${percent(s)} ${percent(l)}${tail})` },
    { name: "OKLCH", text: `oklch(${percent(okl)} ${short(okc, 4)} ${okc < 0.0002 ? 0 : short(okh, 2)}${tail})` },
    { name: "Display P3", text: `color(display-p3 ${wideArgs}${tail})` },
    { name: "SwiftUI", text: isWide(c)
      ? `Color(.displayP3, red: ${short(p3[0], 3)}, green: ${short(p3[1], 3)}, blue: ${short(p3[2], 3)}, opacity: ${short(c.a, 3)})`
      : `Color(red: ${decimals.join(", ").replace(/^(\S+), (\S+), /, "$1, green: $2, blue: ")}${c.a < 1 ? `, opacity: ${short(c.a, 3)}` : ""})` },
    { name: "UIKit", text: `UIColor(red: ${decimals[0]}, green: ${decimals[1]}, blue: ${decimals[2]}, alpha: ${short(c.a, 3)})` },
    { name: "OKLab", text: `oklab(${percent(okl)} ${rgbToOklab(vec(c)).slice(1).map((n) => short(n, 4)).join(" ")}${tail})` },
    { name: "HWB", text: `hwb(${hue} ${percent(min)} ${percent(1 - max)}${tail})` },
    { name: "Lab", text: `lab(${lab.map((n) => short(n, 2)).join(" ")}${tail})` },
    { name: "LCH", text: `lch(${short(lab[0], 2)} ${short(lchC, 2)} ${lchC < 0.02 ? 0 : short(lchH, 2)}${tail})` },
    ...(named ? [{ name: "CSS", text: named }] : []),
  ];
}

const luminance = (c: Color) => {
  const [r, g, b] = map(inside(c), toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG 2 的对比度，1 到 21。两个颜色都要不透明。 */
export function contrast(a: Color, b: Color): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** 半透明的叠在底色上。 */
export const over = (top: Color, under: Color): Color => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });

/** 只改深浅，让 `text` 在 `back` 上够 `wanted`；最接近原来的那个。做不到是 `null`。 */
export function nearest(text: Color, back: Color, wanted: number): Color | null {
  const [l, c, h] = polar(rgbToOklab(inside(text)));
  const at = (light: number): Color => {
    // 太艳的颜色变深变浅以后会超出屏幕，先收一点颜色
    let chroma = c;
    let out = oklabToRgb(flat([light, chroma, h]));
    while (chroma > 0 && out.some((n) => n < -0.001 || n > 1.001)) out = oklabToRgb(flat([light, (chroma = Math.max(0, chroma - 0.005)), h]));
    const hex = toHex({ r: out[0], g: out[1], b: out[2], a: 1 });
    return parseColor(hex)!;
  };
  for (let step = 0; step <= 200; step++) {
    for (const light of [l - step / 200, l + step / 200]) {
      if (light < 0 || light > 1) continue;
      const tried = at(light);
      if (contrast(tried, back) >= wanted) return tried;
    }
  }
  return null;
}
