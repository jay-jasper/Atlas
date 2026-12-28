import { closePanel, program, type Running, toast, tool } from "atlas-sdk";

let now: Running | undefined;
/** 再按一次就收起来。 */
const open = (what: string) => async () => {
  if (now) return now.stop();
  closePanel();
  now = await program.start("screendraw", [what], {
    message() {},
    end({ err }) {
      now = undefined;
      if (err.trim()) toast(err.trim(), true);
    },
  });
};
tool({ draw: { run: open("draw") }, zoom: { run: open("zoom") } });
