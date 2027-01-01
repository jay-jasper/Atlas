// 开、关、换音色、试听，和停了以后怎么办。
import { expect, test } from "nsh/test";
import { filesOf, packs } from "./keys";
import { start } from "./keysound.stage";

const SAMPLE = { do: "sample" };

test("关着什么都不开；打开才开，再关就停下，开关记得住", async () => {
  const one = await start();
  expect(one.opened()).toEqual([]);
  await one.run("toggle");
  expect([one.opened().length, one.opened()[0].on, one.opened()[0].volume, one.opened()[0].up, one.options().on]).toEqual([1, true, 0.6, true, true]);
  await one.run("toggle");
  expect([one.stopped(), one.options().on, one.atlas.toasts()]).toEqual([1, false, ["键盘音效已打开", "键盘音效已关闭"]]);
});
test("上次开着的，启动就接着开，照存下的音色和音量", async () => {
  const one = await start({ on: true, pack: "topre", volume: 0.3, release: false });
  const [{ paths, volume, up }] = one.opened();
  expect([paths[0], volume, up, one.atlas.toasts()]).toEqual(["assets/sounds/topre/press/GENERIC_R4.mp3", 0.3, false, []]);
});
test("换音色停下重开再响一声，音量和松开只改设置；都不多开", async () => {
  const one = await start({ on: true });
  await one.run("setup");
  await one.send("barItem", { id: "pack mxblue" });
  expect([one.stopped(), one.opened().length, one.opened()[1].names, one.told()]).toEqual([1, 2, ["press/usual", "press/row0", "press/row1", "press/row2", "press/row3", "release/usual"], [SAMPLE]]);
  await one.app.press("role:switch[松开按键时也播放]");
  await one.app.wait(80);
  expect([one.opened().length, one.told().slice(1)]).toEqual([2, [{ volume: 0.6, up: false, on: true }, SAMPLE]]);
});
test("关着也能试听：不听键盘，响完才停；接着打开就不停了", async () => {
  const one = await start();
  await one.run("setup");
  await one.app.press("role:button[试听]");
  await one.app.wait(80);
  expect([one.opened()[0].on, one.told(), one.stopped(), one.options().on]).toEqual([false, [SAMPLE], 0, undefined]);
  await one.app.wait(1300);
  expect(one.stopped()).toBe(1);
  await one.app.press("role:button[试听]");
  await one.app.wait(80);
  await one.run("toggle");
  await one.app.wait(1300);
  expect([one.opened().length, one.told().at(-1), one.stopped()]).toEqual([2, { volume: 0.6, up: true, on: true }, 1]);
});
test("意外停了：说原因，不自己反复重开，点重试再开", async () => {
  const one = await start({ on: true });
  await one.run("setup");
  await one.ended("failed:restarted");
  expect([one.app.shows("操作中断，请重试"), one.opened().length, one.options().on ?? true]).toEqual([true, 1, true]);
  await one.app.press("role:button[重试]");
  await one.app.wait(80);
  expect([one.opened().length, one.app.shows("操作中断，请重试")]).toEqual([2, false]);
});
test("那份已经不在了，改设置时重开；被别的工具换掉、少了媒体功能包都说得清", async () => {
  const gone = await start({ on: true }, { "job.tell": ({ keep }: { keep: boolean }) => !keep });
  await gone.run("setup");
  await gone.app.press("role:switch[松开按键时也播放]");
  await gone.app.wait(80);
  expect([gone.opened().length, gone.opened()[1].up]).toEqual([2, false]);
  for (const [platform, code, said] of [["macos", "failed:replaced", "已由另一个工具接管"], ["windows", "failed:needsCodec Media", "这台电脑未安装媒体功能包。请在设置的“可选功能”中添加后重试"]] as const) {
    const one = await start({ on: true }, { platform });
    await one.run("setup");
    await one.ended(code);
    expect([one.app.shows(said), one.atlas.toasts()]).toEqual([true, [said]]);
  }
});
test("启动时没开成，不弹提示；用户点了才说", async () => {
  const one = await start({ on: true }, { "sounds.keys": () => { throw new Error("failed:sound.open"); } });
  expect(one.atlas.toasts()).toEqual([]);
  await one.run("toggle");
  await one.run("toggle");
  expect([one.atlas.toasts().length, one.atlas.toasts()[0]]).toEqual([2, "键盘音效已关闭"]);
});
test("每套音色：青轴只有普通键的，别的空格、回车、删除各有自己的", () => {
  const names = (pack: string) => { const { press, release } = filesOf(pack); return [press, release!].map(({ rows = [], ...files }) => Object.keys(files).length + rows.length); };
  expect(packs().map(({ value }) => [value, ...names(value)])).toEqual([["mxbrown", 8, 4], ["mxblue", 5, 1], ["holypanda", 8, 4], ["topre", 8, 4], ["buckling", 8, 4]]);
});
