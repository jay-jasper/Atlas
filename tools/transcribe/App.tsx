import { say, tool } from "atlas-sdk";
import { Room } from "./Room";
import { begin } from "./desk";

// 两条命令进同一个窗口，转好的字幕就在旁边那一页
tool({
  make: { run: ({ files }) => begin("make", files) },
  subtitles: { run: ({ files }) => begin("subtitles", files) },
  desk: { window: { title: () => say("转写和字幕", "Transcribe and subtitles"), width: 980, height: 680, minWidth: 780, minHeight: 500, view: () => <Room /> } },
});
