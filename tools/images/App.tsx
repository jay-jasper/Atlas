import { say, tool } from "atlas-sdk";
import "./abilities";
import { keepBar } from "../shared/fileBar";
import { Bench } from "./Bench";
import { begin, dropped } from "./work";

keepBar(dropped);

// 三条命令进同一个窗口，换活不用重新选图
tool({
  convert: { run: ({ files }) => begin("convert", files) },
  shrink: { run: ({ files }) => begin("shrink", files) },
  watermark: { run: ({ files }) => begin("watermark", files) },
  desk: { window: { title: () => say("图片处理", "Image tools"), width: 1000, height: 720, minWidth: 760, minHeight: 560, view: () => <Bench /> } },
});
