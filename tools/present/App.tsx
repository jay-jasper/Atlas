// 演示：演示模式管这台电脑（不黑屏、藏图标、勿扰），另外几样画在屏幕上给人看，每样都能单独用。
import { beforeLeaving, openWindow, say, tool, widget } from "atlas-sdk";
import { type Aid, draw, flip, follow, restore, toggle } from "./aids";
import { keepBar } from "./bar";
import { Stage } from "./Stage";

widget.onPick((id) => (id === "stop" ? toggle() : flip(id as Aid)));
beforeLeaving(restore);
tool({
  toggle: { run: toggle },
  setup: { window: { title: () => say("演示", "Presenting"), width: 1060, height: 740, minWidth: 880, minHeight: 540, view: (input) => <Stage id={input.id} /> } },
  keys: { run: () => flip("keys") },
  halo: { run: () => flip("halo") },
  spot: { run: () => flip("spot") },
  draw: { run: () => draw("draw") },
  zoom: { run: () => draw("zoom") },
}, () => { follow(); keepBar(); }, undefined, () => openWindow("setup", { id: "shortcuts" }));
