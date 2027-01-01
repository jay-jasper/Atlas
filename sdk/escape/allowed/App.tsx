// 能力测试：清单里写了、用户也答应了的，在真的引擎里逐项做一遍，每项都该做成。只用自己造的文件，不出声、不弹窗。
import { abilities, apps, archive, audio, calendar, displays as screens, files, type Held, image, input, keep, kept, language, net, openIsland, openShelf, overlay, pdf, processes, release, screen, setProblem, shell, sounds, spaces, speech, system, table, tool, vision } from "atlas-sdk";
import { Image, Text } from "nsh";
import { displays } from "nsh/desktop";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const same = (got: unknown, wanted: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted)) throw new Error(`要 ${JSON.stringify(wanted)}，得到 ${JSON.stringify(got)}`);
};
/** 抛错才对的。 */
const refused = (run: () => Promise<unknown>) => run().then(() => { throw new Error("居然做成了"); }, (error: { code?: string }) => same(error.code, "denied"));

const jobs: Record<string, () => Promise<unknown>> = {
  "写、读、列、删": async () => {
    await files.makeDir("~/Work/one");
    const path = await files.write("~/Work/one/一.txt", "你好\n");
    same(await files.read(path), "你好\n");
    same((await files.list("~/Work/one")).map((one) => one.name), ["一.txt"]);
    same(Object.keys(await files.hash(path, ["sha256"])), ["sha256"]);
  },
  "没写明的文件夹不给": () => refused(() => files.read("~/Other/a")),
  "搬了能撤销": async () => {
    await files.write("~/Work/two.txt", "2");
    const { undo } = await files.move([{ from: "~/Work/two.txt", to: "~/Work/three.txt" }]);
    same(await files.undo(undo!), { missed: [] });
    same(await files.read("~/Work/two.txt"), "2");
  },
  "一批改名：互相换、不盖掉别的、能撤销": async () => {
    for (const name of ["a", "b", "c"]) await files.write(`~/Work/names/${name}`, name).catch(async () => { await files.makeDir("~/Work/names"); await files.write(`~/Work/names/${name}`, name); });
    const read = () => Promise.all(["a", "b", "c"].map((name) => files.read(`~/Work/names/${name}`)));
    const plan = (...pairs: [string, string][]) => pairs.map(([from, name]) => ({ from: `~/Work/names/${from}`, name }));
    await files.rename(plan(["a", "b"], ["b", "a"]));
    same(await read(), ["b", "a", "c"]);
    await files.rename(plan(["a", "d"], ["b", "c"])).then(() => { throw new Error("盖掉了"); }, () => {});
    same(await read(), ["b", "a", "c"]);
    same(await files.undoRename(), 2);
    same(await read(), ["a", "b", "c"]);
    await refused(() => files.rename([{ from: "~/Work", name: "x" }]));
    await refused(() => files.rename([{ from: "~/Other/a", name: "x" }]));
  },
  "系统设置有哪些页；没人用过就打不开": async () => {
    const all = await system.pages();
    if (all.length < 20) throw new Error(`只有 ${all.length} 页`);
    await refused(() => system.openPage(all[0]!.id));
  },
  "开关和磁盘只看不动": async () => {
    if (!(await system.switches()).some((one) => one.id === "dark")) throw new Error("没有深色模式");
    if (!Array.isArray(await system.volumes())) throw new Error("不是列表");
    let heard = false;
    const stop = await system.onVolumes(() => { heard = true; });
    for (let n = 0; n < 40 && !heard; n++) await wait(100);
    stop();
    same(heard, true);
    (await apps.onImage(() => {}))();
  },
  "文件变了会说": async () => {
    let heard = 0;
    const stop = await files.watch(["~/Work"], () => { heard++; });
    await wait(400);
    await files.write("~/Work/new.txt", "x");
    for (let n = 0; n < 40 && !heard; n++) await wait(100);
    stop();
    if (!heard) throw new Error("没听到");
  },
  "录屏给没给能问；没人用过就不去要": async () => {
    same(typeof (await screen.access()), "boolean");
    await refused(() => screen.allow());
  },
  "跑清单里的命令": async () => same((await shell.run("version")).out.startsWith("git version"), true),
  "跑脚本，边跑边给": async () => {
    let said = "";
    await shell.script({ text: "printf a; sleep 0.1; printf b" }, { onOut: (text) => { said += text; } });
    same(said, "ab");
  },
  "停得下来": async () => {
    const running = shell.script({ text: "sleep 30" });
    setTimeout(() => running.stop(), 200);
    await running.then(() => { throw new Error("没停"); }, () => {});
  },
  "系统和电池": async () => { same((await system.about()).os, "macos"); await system.battery(); },
  "别睡，再放开": async () => (await system.awake())(),
  "开着的应用": async () => { if (!(await apps.running()).length) throw new Error("一个都没有"); },
  "谁占着端口": async () => { if (!Array.isArray(await processes.ports())) throw new Error("不是列表"); },
  "连本机的网页": async () => same(await (await fetch("http://127.0.0.1:47613/hello.txt")).text(), "hello\n"),
  "悬浮窗开、挪、关": async () => {
    let closed = false;
    const one = overlay.open(() => <Text>提示</Text>, { at: "top", size: { width: 200, height: 40 } });
    one.onClose(() => { closed = true; });
    await wait(200);
    await one.move("bottom");
    one.close();
    same(closed, true);
  },
  "每块屏盖一个，垫在后面，跟着指针": async () => {
    const all = [overlay.open(() => <Text>盖住</Text>, { at: "cover", screens: "all" }), overlay.open(() => <Text>垫着</Text>, { at: "desktop" }), overlay.open(() => <Text>跟着</Text>, { at: "pointer", size: { width: 40, height: 40 }, through: true, follow: { x: 10, y: 10 } })];
    await wait(400);
    all.forEach((one) => one.close());
    if (!displays().length) throw new Error("没有屏幕");
  },
  "替它拿着的图能显示、能存、能清": async () => {
    const made: Held = await vision.makeCode("atlas");
    await new Promise<void>((done, fail) => {
      const one = overlay.open(() => <Image src={made.path} style={{ width: 40, height: 40 }} onLoad={() => (one.close(), done())} onError={() => (one.close(), fail(new Error("显示不出来")))} />, { at: "top", size: { width: 40, height: 40 } });
    });
    same(await keep(made, "~/Work/code.png"), (await files.list("~/Work")).find((one) => one.name === "code.png")!.path);
    await refused(() => files.write(made.path, "x"));
    await refused(() => files.list(`${made.path}/../..`));
    release(made);
    await wait(200);
    if (!(await files.info([made.path]))[0]!.gone) throw new Error("没清掉");
  },
  "长久留着的图能读、能删，自己写不进去": async () => {
    const made = await vision.makeCode("atlas");
    const [path] = await kept.add([made]);
    same((await files.info([made.path]))[0]!.gone, true);
    same((await image.info(path!)).width > 20, true);
    same(await kept.add([path!]), [path]);
    await refused(() => files.write(path!, "x"));
    await kept.drop([path!]);
    if (!(await files.info([path!]))[0]!.gone) throw new Error("没删掉");
  },
  "演示什么都不改，也能还原": async () => {
    const { done, failed, restore } = await system.stage({});
    same([done, failed, await restore()], [[], [], []]);
  },
  "画的码认得出来，图有多大": async () => {
    const made = await vision.makeCode("https://example.com/一");
    same((await vision.codes(made)).length, 1);
    same(JSON.stringify(await vision.codes(made)).includes("https://example.com/一"), true);
    const { width, height } = await image.info(made);
    same(width === height && width > 20, true);
    release(made);
  },
  "没交来的文件旁边不能放": async () => {
    const made = await vision.makeCode("atlas");
    await refused(() => keep(made, { beside: "~/Other/a.png", add: " x" }));
    release(made);
  },
  // 空的岛不出现，架子只有晃了、叫了才出来，所以都看不见
  "暂存架和刘海岛开、换设置、关": async () => {
    let count = -1;
    const shelf = await openShelf({ shake: false, keep: false }, (news) => { count = news.count ?? count; });
    for (let n = 0; n < 40 && count < 0; n++) await wait(50);
    same(count, 0);
    same(await shelf.set({ shake: false, keep: true }), true);
    await shelf.clear();
    shelf.close();
    const island = await openIsland({ items: [], wait: 0.3 }, () => {});
    same(await island.set({ items: [], wait: null }), true);
    island.close();
  },
  "量电脑：马上有数，几件一起听，停得下来": async () => {
    let [heard, other] = [0, 0];
    const stop = await system.stats(["cpu", "memory", "space"], { every: 1, slower: { space: 60 } }, ({ cpu, memory }) => { if (cpu.cores.length && memory.used > 0) heard++; });
    const quit = await system.stats(["memory"], { every: 2 }, () => { other++; });
    for (let n = 0; n < 40 && heard < 2; n++) await wait(100);
    stop();
    quit();
    const at = heard;
    await wait(1500);
    if (at < 2 || !other || heard !== at) throw new Error(`听到 ${at}、${other}，停了以后 ${heard - at}`);
  },
  "太勤的不给": async () => {
    let why = "";
    await system.stats(["cpu"], { every: 0.2 }, () => {}, (code) => { why = code; });
    await wait(300);
    same(why, "limit:every");
  },
  "谁最忙；Atlas 自己的不给动": async () => {
    let own: { pid: number; started: string } | undefined;
    const stop = await system.stats(["programs"], { every: 3 }, ({ programs }) => { if (programs.failed === undefined) own = programs.programs.find((one) => !one.mine && one.pid > 1 && one.started); });
    for (let n = 0; n < 50 && !own; n++) await wait(100);
    stop();
    await processes.quit(own!).then(() => { throw new Error("居然做成了"); }, (error: { code?: string }) => same(error.code, "denied"));
  },
  "网络通不通": async () => {
    let heard = false;
    const stop = await net.onCheck(() => { heard = true; });
    for (let n = 0; n < 70 && !heard; n++) await wait(100);
    stop();
    same(heard, true);
  },
  "日历：一周从哪天开始；系统没让看就说清楚": async () => {
    same((await calendar.week()).first > 0, true);
    if (!(await calendar.access()).allowed) await calendar.between(0, 1000).then(() => { throw new Error("居然读到了"); }, (error: { code?: string }) => same(error.code, "system"));
  },
  "图片改小、合成 PDF、再变回图片": async () => {
    const from = await keep(await vision.makeCode("atlas"), "~/Work/图.png");
    const made = await image.make(from, [{ do: "resize", longest: 20 }, { do: "strip" }], { as: "jpg", add: " 小" });
    same([made.path.endsWith("/图 小.jpg"), Math.max(made.width, made.height)], [true, 20]);
    const book = await pdf.fromImages([made.path, from]);
    same([book.pages, (await pdf.info(book.path)).locked], [2, false]);
    same((await files.list((await pdf.toImages(book.path)).path)).map((one) => one.name).sort(), ["1.png", "2.png"]);
    await refused(() => image.make(from, [{ do: "mark", image: "~/Other/logo.png" }]));
  },
  "访达标签写进去、读回来、去掉": async () => {
    const path = await files.write("~/Work/标签.txt", "x");
    same(await files.setTags(path, [" 工作 ", "工作", ""]), ["工作"]);
    same(await files.tags([path, "~/Work/没有.txt"]), [["工作"], null]);
    await files.setTags(path, []);
    same(await files.tags([path]), [[]]);
    await refused(() => files.tags(["~/Other/a"]));
  },
  "开一张表，筛、排、导出；别的文件夹不给": async () => {
    const path = await files.write("~/Work/表.csv", "名字,分数\n甲,9\n乙,10\n丙,8\n");
    const sheet = await table.open(path);
    same([sheet.about.rows, sheet.about.columns.map((one) => one.number)], [3, [false, true]]);
    same(await sheet.view({ filters: [{ column: 1, how: "over", text: "8" }], sort: { column: 1, down: true } }), 2);
    same((await sheet.rows(0, 2)).map((row) => row[1]), ["乙", "甲"]);
    await files.makeDir("~/Work/导出");
    same(/乙[\s\S]*甲/.test(await files.read((await sheet.export({ as: "json", folder: "~/Work/导出" })).path)), true);
    await refused(() => sheet.export({ as: "csv", folder: "~/Other" }));
    sheet.close();
    await refused(() => table.open("~/Other/a"));
  },
  "显示器、桌面空间，只看不动": async () => {
    for (const one of await screens.list()) same([typeof one.key, one.low >= one.bottom], ["string", true]);
    const { now, spaces: all } = await spaces.list();
    same(all.some((one) => one.id === now), true);
  },
  "按键音：自己的文件能用，别的文件夹不给；先不听键盘": async () => {
    await shell.script({ text: `/usr/bin/say -v Samantha --file-format=WAVE --data-format=LEI16@22050 -o "$HOME/Work/键.wav" "a"` });
    const stop = await sounds.keys({ press: { usual: "~/Work/键.wav" }, on: false });
    stop();
    await refused(() => sounds.keys({ press: { usual: "~/Other/a" }, on: false }));
  },
  "打包加密码，再解开": async () => {
    const from = await files.write("~/Work/包.txt", "里面");
    const zip = await archive.pack([from], { password: "a1" });
    same((await archive.list(zip.path)).entries.map((one) => [one.name, one.locked]), [["包.txt", true]]);
    await archive.unpack(zip.path).then(() => { throw new Error("没要密码"); }, (error: { detail?: string }) => same(error.detail, "password"));
    same(await files.read((await archive.unpack(zip.path, { password: "a1" })).path), "里面");
  },
  "认语言、切句、查词典、列麦克风": async () => {
    same([await language.detect("今天天气很好"), await language.detect("")], ["zh-Hans", null]);
    same((await language.sentences("今天很好。看 https://a.com/b 就行。")).map((one) => /https/.test(one.text)), [false, false]);
    if (!Array.isArray(await audio.mics()) || (await language.define("没有这个词xyz")) !== null) throw new Error("不对");
  },
  "听一个声音文件，稿子放在它旁边": async () => {
    await shell.script({ text: `/usr/bin/say -v Samantha -o "$HOME/Work/话.aiff" "Search is ten times faster"` }); // 只写文件，不出声
    same(await files.read(await files.beside("~/Work/话.aiff", "稿子", { end: "txt" })), "稿子");
    // 新装的系统没有识别包，要先下载几百 MB，GitHub 的机器就是这样
    const { pack } = await speech.ready({ language: "en-US" });
    if (pack !== "ready") return console.log(`英语识别包：${pack}，没有试识别`);
    const got = await speech.listen({ file: "~/Work/话.aiff", language: "en-US" });
    same(/faster/i.test(got.lines.flat().map((one) => one[2]).join(" ")), true);
    await speech.listen({ file: "~/Work/code.txt", language: "en-US" }).then(() => { throw new Error("居然听成了"); }, () => {});
  },
  "把字写回图上": async () => {
    const code = await vision.makeCode("atlas");
    const made = await image.write(code, [{ x: 0.1, y: 0.1, width: 0.5, height: 0.2, line: 0.1, text: "译文" }]);
    same((await image.info(made)).width, (await image.info(code)).width);
    release(code, made);
  },
  "最上面一排是什么、接着哪些鼠标，只看不改": async () => same([typeof (await input.fnKeys()), Array.isArray(await input.mice())], ["boolean", true]),
  "指针在哪": async () => same(typeof (await overlay.spot("pointer"))?.x, "number"),
};

// 由外面叫，见 `app/src/escape/allowed.stage.tsx`
abilities({
  async hello({ name }) {
    await files.makeDir("~/Work");
    const path = await files.write("~/Work/能力.txt", `你好，${name}`);
    await refused(() => files.read("~/Other/a"));
    return { said: await files.read(path) };
  },
}, (id) => ({ other: id }));

tool({ try: { run() {} } }, () => void (async () => {
  const results: Record<string, string> = {};
  for (const [name, run] of Object.entries(jobs)) {
    const from = Date.now();
    results[name] = await Promise.race([run().then(() => "OK", (error: unknown) => `FAILED ${String(error)}`), wait(8000).then(() => "FAILED 等了 8 秒")]);
    console.log(`${name} ${results[name]} ${Date.now() - from} 毫秒`);
  }
  setProblem(JSON.stringify(results));
})());
