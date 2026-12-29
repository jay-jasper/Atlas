import { say, tool } from "atlas-sdk";
import { Library } from "./Library";
import { live, pause, start, stop } from "./session";

tool({
  desk: { window: { title: () => say("会议记录", "Meeting notes"), width: 1080, height: 720, minWidth: 780, minHeight: 480, view: (input) => <Library id={input.id} /> } },
  toggle: { run: () => (live() ? stop() : start()) },
  pause: { run: pause },
});
