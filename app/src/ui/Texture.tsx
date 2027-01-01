// 主题的花纹，和首页上慢慢移动的光。只是底，不改位置、不挡点击，旁白也读不到。
import { Canvas, type CanvasRenderingContext2D, createMotion, effect, reduceMotion, View } from "nsh";
import { pref } from "../prefs";
import { Skinned } from "../state";
import { alpha, LIGHT, type ThemeId } from "../theme";

/** 照最高的面板画，矮的时候只露出上面一截，这样变高变矮不用重画。 */
const WIDTH = 800;
const HEIGHT = 640;
type Draw = (cx: CanvasRenderingContext2D, ink: (strength: number) => string) => void;

/** 每次都一样的随机数，花纹不会自己跳。 */
function dice(seed: number): () => number {
  let at = seed;
  return () => ((at = (at * 16807) % 2147483647) / 2147483647);
}
/** 撒一些点，互相离得开。 */
function scatter(count: number, seed: number, draw: (x: number, y: number, turn: number, size: number) => void): void {
  const next = dice(seed);
  const columns = Math.ceil(Math.sqrt((count * WIDTH) / HEIGHT));
  const rows = Math.ceil(count / columns);
  for (let i = 0; i < columns * rows; i++) {
    draw((((i % columns) + 0.2 + next() * 0.6) * WIDTH) / columns, ((Math.floor(i / columns) + 0.2 + next() * 0.6) * HEIGHT) / rows, next() * Math.PI * 2, 0.6 + next() * 0.8);
  }
}
function wave(cx: CanvasRenderingContext2D, y: number, height: number, length: number, phase: number): void {
  cx.beginPath();
  cx.moveTo(0, y + Math.sin(phase) * height);
  for (let x = 8; x <= WIDTH; x += 8) cx.lineTo(x, y + (Math.sin((x / length) * Math.PI * 2 + phase) + 0.4 * Math.sin((x / length) * Math.PI * 4.6 + phase * 2)) * height);
}
function fillDown(cx: CanvasRenderingContext2D): void {
  cx.lineTo(WIDTH, HEIGHT);
  cx.lineTo(0, HEIGHT);
  cx.closePath();
  cx.fill();
}

const DRAWINGS: Partial<Record<ThemeId | "own", Draw>> = {
  // 等高线
  atlas(cx, ink) {
    cx.lineWidth = 1;
    for (const [x, y, seed, rings] of [[120, 90, 1.3, 9], [640, 210, 2.1, 12], [260, 470, 4.2, 10]] as const) {
      for (let ring = 1; ring <= rings; ring++) {
        cx.strokeStyle = ink(ring % 4 === 0 ? 1 : 0.55);
        cx.beginPath();
        for (let step = 0; step <= 90; step++) {
          const turn = (step / 90) * Math.PI * 2;
          const r = ring * 21 * (1 + 0.16 * Math.sin(turn * 2 + seed) + 0.1 * Math.sin(turn * 3 + seed * 2 + ring * 0.12));
          const [px, py] = [x + Math.cos(turn) * r * 1.25, y + Math.sin(turn) * r];
          if (step) cx.lineTo(px, py);
          else cx.moveTo(px, py);
        }
        cx.closePath();
        cx.stroke();
      }
    }
  },
  aurora(cx, ink) {
    cx.fillStyle = ink(1);
    scatter(70, 11, (x, y, _turn, size) => {
      cx.beginPath();
      cx.arc(x, y, size, 0, Math.PI * 2);
      cx.fill();
    });
  },
  // 往远处去的地面
  elements3d(cx, ink) {
    cx.strokeStyle = ink(0.8);
    cx.lineWidth = 1;
    const far = 190;
    for (let i = -14; i <= 14; i++) {
      cx.beginPath();
      cx.moveTo(WIDTH / 2 + i * 26, far);
      cx.lineTo(WIDTH / 2 + i * 130, HEIGHT);
      cx.stroke();
    }
    for (let i = 0; i < 13; i++) {
      const y = far + (HEIGHT - far) * (i / 12) ** 2.2;
      cx.beginPath();
      cx.moveTo(0, y);
      cx.lineTo(WIDTH, y);
      cx.stroke();
    }
  },
  // 叶子
  biophilic(cx, ink) {
    scatter(26, 7, (x, y, turn, size) => {
      const long = 34 * size;
      cx.save();
      cx.translate(x, y);
      cx.rotate(turn);
      cx.fillStyle = ink(0.55);
      cx.beginPath();
      cx.moveTo(0, 0);
      cx.quadraticCurveTo(long * 0.5, -long * 0.42, long, 0);
      cx.quadraticCurveTo(long * 0.5, long * 0.42, 0, 0);
      cx.fill();
      cx.strokeStyle = ink(1);
      cx.lineWidth = 1;
      cx.beginPath();
      cx.moveTo(-long * 0.25, 0);
      cx.lineTo(long * 0.85, 0);
      cx.stroke();
      cx.restore();
    });
  },
  // 捏出来的泥团
  clay(cx, ink) {
    scatter(12, 5, (x, y, turn, size) => {
      cx.fillStyle = ink(0.5);
      cx.beginPath();
      cx.ellipse(x, y, 62 * size, 48 * size, turn, 0, Math.PI * 2);
      cx.fill();
    });
  },
  // 织线
  fabric(cx, ink) {
    cx.lineWidth = 1;
    for (let x = 2; x < WIDTH; x += 5) {
      cx.strokeStyle = ink(x % 3 === 0 ? 0.9 : 0.45);
      cx.beginPath();
      cx.moveTo(x, 0);
      cx.lineTo(x, HEIGHT);
      cx.stroke();
    }
    cx.setLineDash([5, 5]);
    for (let y = 2, row = 0; y < HEIGHT; y += 5, row++) {
      cx.strokeStyle = ink(0.8);
      cx.lineDashOffset = row % 2 ? 5 : 0;
      cx.beginPath();
      cx.moveTo(0, y);
      cx.lineTo(WIDTH, y);
      cx.stroke();
    }
  },
  // 远山，一层比一层淡
  inkWash(cx, ink) {
    for (const [y, height, length, phase, strength] of [[180, 34, 520, 0.4, 0.4], [290, 44, 430, 2.2, 0.6], [430, 52, 610, 4.1, 1]] as const) {
      const wash = cx.createLinearGradient(0, y - height, 0, y + 150);
      wash.addColorStop(0, ink(strength));
      wash.addColorStop(1, ink(0));
      cx.fillStyle = wash;
      wave(cx, y, height, length, phase);
      fillDown(cx);
    }
  },
  // 爱心和圆点
  kawaii(cx, ink) {
    let n = 0;
    scatter(40, 3, (x, y, turn, size) => {
      cx.save();
      cx.translate(x, y);
      cx.rotate(Math.sin(turn) * 0.4);
      cx.fillStyle = ink(0.85);
      cx.beginPath();
      if (n++ % 2) cx.arc(0, 0, 4 * size, 0, Math.PI * 2);
      else {
        const s = 9 * size;
        cx.moveTo(0, s);
        cx.bezierCurveTo(-s * 1.7, -s * 0.2, -s * 0.8, -s * 1.3, 0, -s * 0.45);
        cx.bezierCurveTo(s * 0.8, -s * 1.3, s * 1.7, -s * 0.2, 0, s);
      }
      cx.fill();
      cx.restore();
    });
  },
  // 丘陵
  nature(cx, ink) {
    for (const [y, height, length, phase, strength] of [[170, 22, 700, 0.6, 0.3], [280, 28, 560, 2.4, 0.35], [390, 32, 760, 4.4, 0.4], [510, 28, 600, 1.1, 0.4]] as const) {
      cx.fillStyle = ink(strength);
      wave(cx, y, height, length, phase);
      fillDown(cx);
    }
  },
  // 一层层剪纸
  papercraft(cx, ink) {
    for (const [y, phase] of [[120, 0.3], [235, 1.9], [350, 3.3], [470, 5]] as const) {
      const shade = cx.createLinearGradient(0, y - 24, 0, y + 90);
      shade.addColorStop(0, ink(1));
      shade.addColorStop(0.55, ink(0.15));
      shade.addColorStop(1, ink(0));
      cx.fillStyle = shade;
      wave(cx, y, 15, 210, phase);
      fillDown(cx);
    }
  },
  // 窗花：对折再剪，所以八个方向一样；刻掉的地方露出底下的纸
  papercut(cx, ink) {
    const petal = (from: number, to: number, wide: number) => {
      const middle = (from + to) / 2;
      cx.moveTo(from, 0);
      cx.bezierCurveTo(middle - (to - from) * 0.1, -wide, to - (to - from) * 0.12, -wide * 0.7, to, 0);
      cx.bezierCurveTo(to - (to - from) * 0.12, wide * 0.7, middle - (to - from) * 0.1, wide, from, 0);
    };
    const flower = (x: number, y: number, r: number, turn: number) => {
      cx.save();
      cx.translate(x, y);
      cx.rotate(turn);
      cx.fillStyle = ink(1);
      for (let i = 0; i < 8; i++) {
        cx.beginPath();
        petal(r * 0.24, r, r * 0.3); // 花瓣
        petal(r * 0.42, r * 0.84, r * 0.13); // 瓣里刻掉的
        for (const side of [-1, 1]) { // 瓣边的锯齿纹
          for (let n = 0; n < 3; n++) {
            const at = r * (0.52 + n * 0.12);
            cx.moveTo(at, side * r * 0.155);
            cx.lineTo(at + r * 0.05, side * r * 0.205);
            cx.lineTo(at + r * 0.07, side * r * 0.15);
            cx.closePath();
          }
        }
        cx.fill("evenodd");
        cx.rotate(Math.PI / 8);
        cx.beginPath(); // 两瓣之间一个月牙、一个圆点
        cx.arc(r * 0.8, 0, r * 0.1, -Math.PI / 2, Math.PI / 2);
        cx.quadraticCurveTo(r * 0.86, 0, r * 0.8, -r * 0.1);
        cx.fill();
        cx.beginPath();
        cx.arc(r * 0.99, 0, r * 0.035, 0, Math.PI * 2);
        cx.fill();
        cx.rotate(Math.PI / 8);
      }
      cx.beginPath();
      cx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
      cx.arc(0, 0, r * 0.13, 0, Math.PI * 2);
      cx.arc(0, 0, r * 0.06, 0, Math.PI * 2);
      cx.fill("evenodd");
      cx.restore();
    };
    flower(652, 132, 122, 0.2);
    flower(96, 486, 158, 0);
    flower(470, 420, 74, 0.35);
    flower(250, 170, 46, 0.1);
    flower(716, 520, 56, 0.3);
  },
  // 几片叠着的圆玻璃，左上亮，边上一圈反光
  glass(cx, ink) {
    for (const [x, y, r] of [[640, 130, 118], [500, 250, 72], [120, 430, 150], [300, 90, 46], [700, 500, 88]] as const) {
      const shine = cx.createLinearGradient(x - r, y - r, x + r, y + r);
      shine.addColorStop(0, ink(0.7));
      shine.addColorStop(0.6, ink(0.12));
      shine.addColorStop(1, ink(0.3));
      cx.beginPath();
      cx.arc(x, y, r, 0, Math.PI * 2);
      cx.fillStyle = shine;
      cx.fill();
      cx.strokeStyle = ink(1);
      cx.lineWidth = 1.5;
      cx.stroke();
    }
  },
  // 小十字
  scandi(cx, ink) {
    cx.strokeStyle = ink(1);
    cx.lineWidth = 1.5;
    cx.lineCap = "round";
    for (let row = 0; row * 48 < HEIGHT; row++) {
      for (let x = row % 2 ? 48 : 24; x < WIDTH; x += 48) {
        const y = 24 + row * 48;
        cx.beginPath();
        cx.moveTo(x - 4, y);
        cx.lineTo(x + 4, y);
        cx.moveTo(x, y - 4);
        cx.lineTo(x, y + 4);
        cx.stroke();
      }
    }
  },
  // 左上来的光
  softUI(cx, ink) {
    const glow = cx.createRadialGradient(120, 40, 0, 120, 40, 620);
    glow.addColorStop(0, ink(1));
    glow.addColorStop(1, ink(0));
    cx.fillStyle = glow;
    cx.fillRect(0, 0, WIDTH, HEIGHT);
  },
  // 灯管
  neonGlow(cx, ink) {
    cx.lineWidth = 1.5;
    for (let i = -8; i < 16; i++) {
      cx.strokeStyle = ink(i % 3 === 0 ? 1 : 0.4);
      cx.beginPath();
      cx.moveTo(i * 72, HEIGHT);
      cx.lineTo(i * 72 + HEIGHT * 0.7, 0);
      cx.stroke();
    }
  },
  // 斜着的光带
  holographic(cx, ink) {
    for (let i = -4; i < 10; i++) {
      cx.fillStyle = ink(i % 2 ? 1 : 0.35);
      cx.beginPath();
      cx.moveTo(i * 110, HEIGHT);
      cx.lineTo(i * 110 + 380, 0);
      cx.lineTo(i * 110 + 430, 0);
      cx.lineTo(i * 110 + 50, HEIGHT);
      cx.closePath();
      cx.fill();
    }
  },
  // 金属拉丝
  foil(cx, ink) {
    const next = dice(9);
    cx.lineWidth = 1;
    for (let y = 1; y < HEIGHT; y += 3) {
      const from = next() * WIDTH * 0.6;
      cx.strokeStyle = ink(0.3 + next() * 0.7);
      cx.beginPath();
      cx.moveTo(from, y);
      cx.lineTo(from + WIDTH * (0.2 + next() * 0.6), y);
      cx.stroke();
    }
  },
};

/** 盖在面板底色上、内容下面。`moving` 时光才动，看不见面板时一定要是 `false`，不白耗电。`scale` 小于 1 是缩略图。`page` 是主界面右边：淡一些，左右反过来，不和侧栏重复。 */
export function Texture(props: { moving?: boolean; scale?: number; page?: boolean }) {
  const skin = Skinned();
  const scale = props.scale ?? 1;
  return (
    <Each of={skin().texture ? [`${skin().theme} ${skin().dark}`] : []} key={(id) => id}>
      {() => {
        const look = skin().texture!;
        const draw = DRAWINGS[skin().theme];
        return (
          <View accessible={false} style={{ pointerEvents: "none", position: "absolute", left: 0, top: 0, right: 0, bottom: 0, overflow: "hidden" }}>
            <Each of={look.lights ?? []}>{(color, i) => <Light color={color()} at={i()} scale={scale} moving={props.moving === true && pref("motion") && !reduceMotion()} />}</Each>
            <If when={draw}>
              {(paint) => <Canvas style={{ position: "absolute", left: 0, top: 0, width: WIDTH * scale + (props.page ? 100 : 0), height: HEIGHT * scale }} draw={(cx) => { if (props.page) { cx.translate(WIDTH, 0); cx.scale(-1, 1); } else cx.scale(scale, scale); paint()(cx, (strength) => alpha(look.ink, look.strength * strength * (props.page ? (look.page ?? 1) : 1))); }} />}
            </If>
          </View>
        );
      }}
    </Each>
  );
}

const SPOTS = [
  { x: -120, y: -200, to: [150, 90], ms: 26_000 },
  { x: 360, y: -140, to: [-170, 120], ms: 33_000 },
  { x: 120, y: 160, to: [160, -110], ms: 39_000 },
] as const;
const SIDE = 560;
function Light(props: { color: string; at: number; scale: number; moving: boolean }) {
  const side = SIDE * props.scale;
  const spot = SPOTS[props.at % SPOTS.length]!;
  const motion = createMotion();
  effect(() => {
    if (!props.moving) return motion.stop();
    void motion.play({ duration: spot.ms, iterations: "infinite", direction: "alternate", easing: "easeInOut", keyframes: { translateX: [0, spot.to[0]], translateY: [0, spot.to[1]] } });
  });
  return (
    <View style={{ position: "absolute", left: spot.x * props.scale, top: spot.y * props.scale, width: side, height: side, ...motion.style }}>
      <Canvas
        style={{ width: side, height: side }}
        draw={(cx) => {
          const glow = cx.createRadialGradient(side / 2, side / 2, 0, side / 2, side / 2, side / 2);
          glow.addColorStop(0, alpha(props.color, LIGHT));
          glow.addColorStop(1, alpha(props.color, 0));
          cx.fillStyle = glow;
          cx.fillRect(0, 0, side, side);
        }}
      />
    </View>
  );
}
