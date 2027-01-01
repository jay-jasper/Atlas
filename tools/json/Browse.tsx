// 大窗口：拖一个文件进来，数据铺满整个窗口。上面一条是找、筛选、导出，点一格在下面看全文。
import { accent, Act, AtlasError, clipboard, copyText, Desk, DeskBar, fade, files, inkOn, page, perform, say, SearchBox, Segments, Symbol, table, type TableAbout, type TableFilter, type TableFormat, type TableOptions, type TableSheet, type TableSort, toast } from "atlas-sdk";
import { cleanup, computed, effect, type InputRef, keymap, platform, resource, signal, Text, untracked, View } from "nsh";
import { DataTable, type DataTableRef, type DataTableSelection, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { here } from "../shared/paths";
import { HOWS, whyNot, widthOf } from "./sheet";
import { check, Tree } from "./Tree";

const TYPES = ["csv", "tsv", "tab", "txt", "json"];
/** 用户自己定的读法；没写的是自动认。 */
type Reading = Pick<TableOptions, "encoding" | "delimiter" | "headless">;
const ENCODINGS: NonNullable<Reading["encoding"]>[] = ["UTF-8", "GBK", "Big5", "Shift JIS", "Windows-1252", "UTF-16 LE", "UTF-16 BE"];
const DELIMITERS = [",", ";", "\t", "|"];
const markName = (mark: string) => ({ ",": say("逗号", "Comma"), ";": say("分号", "Semicolon"), "\t": "Tab", "|": say("竖线", "Pipe") })[mark] ?? mark;
const FORMATS: { value: TableFormat; title: () => string }[] = [
  { value: "csv", title: () => "CSV" }, { value: "excel", title: () => say("CSV（用于 Excel）", "CSV for Excel") }, { value: "tsv", title: () => say("TSV（以 Tab 分隔）", "TSV (tab separated)") },
  { value: "json", title: () => "JSON" }, { value: "markdown", title: () => say("Markdown 表格", "Markdown table") },
];
/** 看得见的上下各多拿这么多行。 */
const SPARE = 120;
const MOST_HITS = 10_000;
const MONO = "Menlo, ui-monospace";
const count = (n: number) => n.toLocaleString("en-US");

export function Browse(props: { path?: string; text?: string }) {
  /** 开着的表。`n` 换了就是另一张，从头画；没换只是重新读了一遍。 */
  const grid = signal<{ n: number; sheet: TableSheet; about: TableAbout } | null>(null);
  /** 排不成表的 JSON，或者写错了的。 */
  const tree = signal<{ name: string; text: string } | null>(null);
  const failed = signal("");
  const busy = signal("");
  const over = signal(false);
  const from = signal<{ path?: string; text?: string }>({});
  const reading = signal<Reading>({});
  /** 能排成表的 JSON 也能按层看。 */
  const layers = signal<string | null>(null);
  const note = signal<{ text: string; path: string } | null>(null);
  /** 第几次打开。又开了别的，路上的旧结果不要了。 */
  let last = 0;
  /** 放掉现在这张；还在读的就不等了。 */
  let drop = () => {};
  cleanup(() => drop());

  const open = async (what: { path?: string; text?: string }, how: Reading = {}) => {
    drop();
    const mine = ++last;
    from.set(what);
    reading.set(how);
    failed.set("");
    note.set(null);
    layers.set(null);
    busy.set(what.path ? here.nameOf(what.path) : say("粘贴的内容", "what you pasted"));
    grid.set(null);
    tree.set(null);
    const job = table.open(what.path ?? { text: what.text ?? "" }, {
      ...how,
      // 列没变就接着看，筛选和顺序都留着；变了的从头来
      onAgain: (about) => {
        const now = grid();
        if (!now) return;
        const same = about.kind === "table" && about.columns.length === now.about.columns.length && about.columns.every((column, i) => column.name === now.about.columns[i]!.name);
        if (same) grid.set({ ...now, about });
        else void open(what, how);
      },
      onEnd: () => { grid.set(null); tree.set(null); layers.set(null); failed.set(say("读取程序已停止，请重新打开文件", "The reader stopped. Open the file again")); },
    });
    drop = job.stop;
    try {
      const sheet = await job;
      const { about } = sheet;
      const text = about.kind === "tree" ? await sheet.text() : "";
      if (mine !== last) return;
      if (about.kind === "table") grid.set({ n: mine, sheet, about });
      else {
        tree.set({ name: about.name, text });
        sheet.close(); // 原文已经拿到，那边不用再留着
      }
    } catch (error) {
      if (mine === last) failed.set(whyNot(error));
    }
    if (mine === last) busy.set("");
  };
  const pick = () => perform(async () => { const [path] = await files.pick({ types: TYPES }); if (path) await open({ path }); });
  if (props.path) void open({ path: props.path });
  else if (props.text) void open({ text: props.text });
  keymap.bind("mod+o", () => void pick(), { when: "always", scope: "window" });

  /** 太长的从中间省，后缀留着。 */
  const brief = (text: string) => (text.length > 44 ? `${text.slice(0, 28)}…${text.slice(-14)}` : text);
  const name = () => brief((grid()?.about ?? tree())?.name || (grid() || tree() ? say("粘贴的内容", "Pasted") : say("表格和 JSON", "Tables and JSON")));
  const about = () => {
    const now = grid()?.about;
    if (!now) return "";
    return [say(`${count(now.rows)} 行，${count(now.columns.length)} 列`, `${count(now.rows)} ${now.rows === 1 ? "row" : "rows"}, ${count(now.columns.length)} ${now.columns.length === 1 ? "column" : "columns"}`), now.json ? now.base && say(`位于 ${now.base}`, `in ${now.base}`) : `${now.encoding}${say("，", ", ")}${markName(now.delimiter)}`].filter(Boolean).join(say("，", ", "));
  };
  const show = async (way: "table" | "tree") => { layers.set(way === "tree" ? await grid()!.sheet.text() : null); };
  return (
    <Desk>
      <View style={{ flex: 1 }} onFileDragEnter={() => over.set(true)} onFileDragLeave={() => over.set(false)} onFileDrop={({ uris }) => { over.set(false); if (uris[0]) void open({ path: here.pathOf(uris[0]) }); }}>
        <DeskBar clear title={name()} note={about()}>
          <If when={grid()?.about.tree}><Segments label={say("显示方式", "View as")} value={layers() === null ? "table" : "tree"} options={[{ value: "table", title: say("表格", "Table") }, { value: "tree", title: say("层级", "Tree") }]} onChange={(way) => void perform(() => show(way))} /></If>
          <If when={grid() || tree()}><Act symbol="folder" title={say("打开…", "Open…")} onPress={pick} /></If>
        </DeskBar>
        <If when={!busy()} else={<View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 13, color: page().sub }}>{say(`正在读取 ${busy()}`, `Reading ${busy()}`)}</Text></View>}>
          <If when={layers() ?? tree()?.text} else={
            <If when={grid()} else={<Welcome failed={failed()} over={over()} pick={pick} paste={(text) => void open({ text })} />}>
              {(now) => <Each of={[now()]} key={(one) => one.n}>{(one) => <Grid sheet={one().sheet} about={one().about} reading={reading()} read={(how) => void open(from(), how)} note={note()} tell={note.set} />}</Each>}
            </If>
          }>
            {(text) => <Layers text={text()} />}
          </If>
        </If>
        <If when={over() && (grid() || tree())}>
          <View style={{ position: "absolute", left: 12, right: 12, top: 56, bottom: 12, borderRadius: 14, alignItems: "center", justifyContent: "center", pointerEvents: "none", backgroundColor: fade(accent(), 0.9) }}>
            <Text style={{ fontSize: 17, fontWeight: 600, color: inkOn(accent()) }}>{say("松开以打开", "Drop to open")}</Text>
          </View>
        </If>
      </View>
    </Desk>
  );
}

function Welcome(props: { failed: string; over: boolean; pick: () => unknown; paste: (text: string) => void }) {
  return (
    <View style={{ flex: 1, paddingHorizontal: 24, paddingBottom: 24, gap: 14 }}>
      <View style={{ flex: 1, borderRadius: 18, borderWidth: 1.5, borderStyle: "dashed", borderColor: props.over ? accent() : fade(page().sub, 0.45), backgroundColor: props.over ? fade(accent(), 0.12) : "transparent", alignItems: "center", justifyContent: "center", gap: 8, padding: 24 }}>
        <View style={{ width: 64, height: 64, marginBottom: 8, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: fade(accent(), 0.14) }}><Symbol name="tablecells" size={28} color={accent()} /></View>
        <Text accessibilityLiveRegion="polite" style={{ maxWidth: 520, fontSize: props.failed ? 15 : 17, lineHeight: 24, fontWeight: 600, textAlign: "center", color: page().text }}>{props.failed || say("将文件拖到这里", "Drop a file here")}</Text>
        <If when={!props.failed}><Text style={{ maxWidth: 440, fontSize: 13, lineHeight: 20, textAlign: "center", color: page().sub }}>{say("支持 CSV、TSV 和 JSON，可打开数十万行的文件。仅供查看，不会更改原文件。", "Opens CSV, TSV and JSON, even with hundreds of thousands of rows. It only reads, so your file stays as it is.")}</Text></If>
        <View style={{ marginTop: 10 }}><Act strong symbol="doc.badge.plus" title={say("选择文件…", "Choose file…")} onPress={props.pick} /></View>
      </View>
      <Input
        testID="paste" multiline autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("粘贴内容", "Paste here")} placeholder={say("或在此粘贴 CSV 或 JSON 内容", "Or paste CSV or JSON here")} value=""
        onChange={({ value }) => value.trim() && props.paste(value)}
        style={{ height: 64, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14, fontSize: 13, lineHeight: 20, fontFamily: MONO, color: page().text, placeholderColor: page().sub, backgroundColor: page().water }}
      />
    </View>
  );
}

function Layers(props: { text: string }) {
  const search = signal("");
  let box: InputRef | undefined;
  const checked = computed(() => check(props.text));
  keymap.bind("mod+f", () => box?.focus(), { when: "always", scope: "window" });
  return (
    <If when={!checked().error} else={
      <View style={{ flex: 1, padding: 32, gap: 10, alignItems: "center", justifyContent: "center" }}>
        <Symbol name="exclamationmark.triangle" size={26} color={accent()} />
        <Text style={{ maxWidth: 520, fontSize: 15, lineHeight: 23, textAlign: "center", color: page().text }}>{checked().error}</Text>
      </View>
    }>
      <View style={{ flex: 1, paddingHorizontal: 20, paddingBottom: 12, gap: 8 }}>
        <View style={{ height: 36, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <SearchBox handle={(node) => (box = node)} label={say("查找键或值", "Find a key or value")} width={260} value={search()} onChange={search.set} />
          <Text style={{ fontSize: 12, color: page().sub }}>{say("点击一行可复制值", "Click a row to copy its value")}</Text>
        </View>
        <Tree rows={checked().rows} search={search()} ink={page()} />
      </View>
    </If>
  );
}

interface Spot { row: number; column: number }
/** 选中的一块，行和列都从小到大。 */
interface Block { top: number; bottom: number; left: number; right: number; at: Spot }

function Grid(props: { sheet: TableSheet; about: TableAbout; reading: Reading; read: (how: Reading) => void; note: { text: string; path: string } | null; tell: (note: { text: string; path: string } | null) => void }) {
  const { sheet } = props;
  /** 文件重新读过以后会变，列不会。 */
  const about = () => props.about;
  // 一次最多给 16 MB，列特别多的少拿几行
  const spare = Math.max(20, Math.min(SPARE, Math.floor(12_000 / about().columns.length)));
  const sort = signal<TableSort | null>(null);
  const filters = signal<TableFilter[]>([]);
  const total = signal(about().rows);
  const rows = signal<{ from: number; all: string[][] }>({ from: 0, all: [] });
  const widths = signal<number[] | null>(null);
  const search = signal("");
  const hits = signal<[number, number][]>([]);
  const hit = signal(0);
  const block = signal<Block | null>(null);
  let grid: DataTableRef | undefined;
  let box: InputRef | undefined;
  let seen = { start: 0, end: 40 };
  /** 排序、筛选换一次加一，路上的旧回答不要了。 */
  let round = 0;

  const load = async (force = false) => {
    const now = rows();
    const covers = now.from <= Math.max(0, seen.start - spare / 3) && now.from + now.all.length >= Math.min(total(), seen.end + spare / 3);
    if (covers && !force) return;
    const [mine, start] = [round, Math.max(0, seen.start - spare)];
    const all = await sheet.rows(start, seen.end + spare);
    if (mine !== round) return;
    if (!widths()) widths.set(about().columns.map((column, i) => widthOf(column.name, all, i + 1)));
    rows.set({ from: start, all });
  };
  /** `keep` 是文件重新读过，留在原来的地方，不跳到第一处。 */
  const look = async (keep = false) => {
    const text = search().trim();
    const mine = round;
    const found = text ? await sheet.find(text) : [];
    if (mine !== round || text !== search().trim()) return;
    hits.set(found);
    if (keep && hit() < found.length) return;
    hit.set(0);
    if (found.length) go(0);
  };
  const go = (n: number) => {
    const all = hits();
    if (!all.length) return;
    const at = (n + all.length) % all.length;
    hit.set(at);
    const [row, column] = all[at]!;
    grid?.scrollToRow(row, false);
    grid?.scrollToColumn(String(column + 1), false);
  };
  const view = (keep: boolean) => perform(async () => {
    const mine = ++round;
    const left = await sheet.view({ filters: filters(), sort: sort() });
    if (mine !== round) return;
    if (!keep) {
      block.set(null);
      grid?.select(null);
      seen = { start: 0, end: seen.end - seen.start };
    }
    total.set(left);
    await load(true);
    if (!keep) grid?.scrollToRow(0, false);
    await look(keep);
  });
  // 刚打开也问一次：从“按层看”回来时，那边还留着上次的筛选和顺序
  let read: TableAbout | undefined;
  effect(() => {
    filters();
    sort();
    const now = about();
    const again = read !== undefined && read !== now;
    read = now;
    untracked(() => void view(again));
  });
  let typing: ReturnType<typeof setTimeout> | undefined;
  const find = (text: string) => { search.set(text); clearTimeout(typing); typing = setTimeout(() => void perform(look), 200); };
  cleanup(() => clearTimeout(typing));

  const choose = (selection: DataTableSelection | null) => {
    const range = selection?.range;
    const [a, b] = range ? [range.start, range.end] : [selection, selection];
    // 第一列是行号，不算
    if (a?.row == null || b?.row == null) return block.set(null);
    const [left, right] = [Math.min(a.column ?? 1, b.column ?? about().columns.length) - 1, Math.max(a.column ?? 1, b.column ?? about().columns.length) - 1];
    const at = range?.active ?? a;
    block.set({ top: Math.min(a.row, b.row), bottom: Math.max(a.row, b.row), left: Math.max(0, left), right: Math.max(0, right), at: { row: at.row!, column: Math.max(0, (at.column ?? 1) - 1) } });
  };
  const single = () => { const b = block(); return b !== null && b.top === b.bottom && b.left === b.right; };
  const cell = resource(() => { const at = block()?.at; return at ? { ...at, about: about() } : null; }, ({ row, column }) => sheet.cell(row, column).catch(() => null));
  const span = (left: number, right: number) => Array.from({ length: right - left + 1 }, (_, i) => left + i);
  const said = (text: string) => toast(text);
  const copy = (what: Parameters<TableSheet["copy"]>[0]) => sheet.copy(what).catch((error: unknown) => {
    throw error instanceof AtlasError && error.code === "limit" ? new Error(say("所选内容过多，无法复制。请使用“导出”保存为文件", "That’s too much to copy. Use Export to save a file")) : error;
  });
  const copyBlock = async (as: TableFormat) => {
    const b = block();
    if (!b) return;
    if (single() && as === "tsv") {
      const one = await sheet.cell(b.at.row, b.at.column);
      await clipboard.write({ text: one?.text ?? "" });
      return said(say("已复制", "Copied"));
    }
    await clipboard.write({ text: await copy({ from: b.top, to: b.bottom + 1, columns: span(b.left, b.right), as, head: as !== "tsv" }) });
    said(say(`已复制 ${count(b.bottom - b.top + 1)} 行`, `Copied ${count(b.bottom - b.top + 1)} ${b.bottom === b.top ? "row" : "rows"}`));
  };
  const copyRow = async (as: TableFormat) => {
    const b = block();
    if (!b) return;
    let text = await copy({ from: b.at.row, to: b.at.row + 1, as });
    // 一行就给一个对象，不要外面的方括号
    if (as === "json") text = text.replace(/^\[\n {2}/, "").replace(/\n\]$/, "");
    await clipboard.write({ text });
    said(say("已复制此行", "Copied the row"));
  };
  const save = (as: TableFormat) => perform(async () => {
    const [folder] = await files.pick({ folders: true, files: false });
    if (!folder) return;
    const made = await sheet.export({ as, folder });
    props.tell({ text: say(`已保存：${made.name}`, `Saved ${made.name}`), path: made.path });
  });
  const addFilter = (filter: TableFilter) => filters.set([...filters(), filter]);
  const act = (label: string, run: () => unknown, more: object = {}) => ({ label, onSelect: () => void perform(run), ...more });
  const columnMenu = (column: number, at: { x: number; y: number }) => Menu.popup([
    act(say("升序排列", "Sort ascending"), () => sort.set({ column, down: false }), { checked: sort()?.column === column && !sort()!.down }),
    act(say("降序排列", "Sort descending"), () => sort.set({ column, down: true }), { checked: sort()?.column === column && sort()!.down }),
    ...(sort() ? [act(say("恢复原始顺序", "Restore original order"), () => sort.set(null))] : []),
    { type: "separator" },
    act(say("筛选此列", "Filter this column"), () => addFilter({ column, how: "has", text: "" })),
    act(say("复制列名", "Copy column name"), () => copyText(about().columns[column]!.name)),
  ], at);
  const cellMenu = async (spot: Spot, at: { x: number; y: number }) => {
    const b = block();
    const inside = b && spot.row >= b.top && spot.row <= b.bottom && spot.column >= b.left && spot.column <= b.right;
    if (!inside) {
      block.set({ top: spot.row, bottom: spot.row, left: spot.column, right: spot.column, at: spot });
      grid?.select({ row: spot.row, column: spot.column + 1 });
    }
    const one = await sheet.cell(spot.row, spot.column);
    if (!one) return;
    const brief = one.text.length > 16 ? `${one.text.slice(0, 16)}…` : one.text;
    await Menu.popup([
      act(single() ? say("复制单元格", "Copy cell") : say("复制所选内容", "Copy selection"), () => copyBlock("tsv")),
      ...(single() ? [] : [{ label: say("复制为", "Copy as"), submenu: (["csv", "json", "markdown"] as TableFormat[]).map((as) => act(FORMATS.find((f) => f.value === as)!.title(), () => copyBlock(as))) }]),
      act(say("复制整行", "Copy row"), () => copyRow("tsv")),
      act(say("将整行复制为 JSON", "Copy row as JSON"), () => copyRow("json")),
      ...(one.path ? [act(say("复制 JSON 路径", "Copy JSON path"), () => copyText(one.path))] : []),
      { type: "separator" },
      ...(one.text ? [
        act(say(`仅显示“${brief}”`, `Show only “${brief}”`), () => addFilter({ column: spot.column, how: "is", text: one.text })),
        act(say(`隐藏“${brief}”`, `Hide “${brief}”`), () => addFilter({ column: spot.column, how: "isnt", text: one.text })),
      ] : [act(say("隐藏空值", "Hide empty"), () => addFilter({ column: spot.column, how: "filled", text: "" }))]),
    ], at);
  };
  const readMenu = () => Menu.popup([
    { label: say("编码", "Encoding"), submenu: [undefined, ...ENCODINGS].map((encoding) => ({ label: encoding ?? say("自动", "Automatic"), checked: props.reading.encoding === encoding, onSelect: () => props.read({ ...props.reading, encoding }) })) },
    { label: say("分隔符", "Delimiter"), submenu: [undefined, ...DELIMITERS].map((delimiter) => ({ label: delimiter ? markName(delimiter) : say("自动", "Automatic"), checked: props.reading.delimiter === delimiter, onSelect: () => props.read({ ...props.reading, delimiter }) })) },
    { label: say("第一行是标题", "First row is a header"), checked: !props.reading.headless, onSelect: () => props.read({ ...props.reading, headless: !props.reading.headless }) },
  ]);
  const local = { scope: "window" } as const;
  keymap.bind("mod+f", () => box?.focus(), { when: "always", ...local });
  keymap.bind("mod+g", () => go(hit() + 1), { when: "always", ...local });
  keymap.bind("mod+shift+g", () => go(hit() - 1), { when: "always", ...local });
  // 表格自己的复制只有看得见的几行，还是截短过的，所以抢在它前面
  keymap.bind("mod+c", () => void perform(() => copyBlock("tsv")), { overFocused: true, ...local });

  const columns = () => [
    { key: "0", title: "", width: Math.max(44, String(about().rows).length * 7.5 + 20), fixed: true, align: "end" as const, selectable: false, resizable: false, sortable: false },
    ...about().columns.map((column, i) => ({ key: String(i + 1), title: column.name, width: widths()?.[i] ?? 120, minWidth: 48, sortable: true, align: column.number ? ("end" as const) : ("start" as const) })),
  ];
  const painted = () => {
    const [{ from, all }, now] = [rows(), hits()[hit()]];
    return [
      ...all.map((_, i) => ({ row: from + i, column: 0, class: "opacity-60" })),
      ...hits().filter(([row]) => row >= from && row < from + all.length).map(([row, column]) => ({ row, column: column + 1, class: now && row === now[0] && column === now[1] ? "bg-amber-400/60" : "bg-amber-400/25" })),
    ];
  };
  const warning = () => {
    const { openQuote, odd } = about();
    return openQuote !== null ? say(`第 ${count(openQuote)} 行的引号未成对，后续内容可能读取有误`, `A quote in row ${count(openQuote)} isn’t closed, so later rows may be wrong`) : odd ? say(`${count(odd)} 行的列数与标题不一致`, `${count(odd)} ${odd === 1 ? "row doesn’t" : "rows don’t"} match the header`) : "";
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ minHeight: 40, paddingLeft: 20, paddingRight: 16, paddingBottom: 8, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <SearchBox handle={(node) => (box = node)} label={say("在表格中查找", "Find in table")} width={210} value={search()} onChange={find} onSubmit={() => go(hit() + 1)} />
        <If when={search().trim()}>
          <Text accessibilityLiveRegion="polite" style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{hits().length ? `${count(hit() + 1)} / ${count(hits().length)}${hits().length === MOST_HITS ? "+" : ""}` : say("无结果", "None")}</Text>
          <If when={hits().length > 1}><View style={{ flexDirection: "row" }}><Act bare symbol="chevron.up" title={say("上一个", "Previous")} onPress={() => go(hit() - 1)} /><Act bare symbol="chevron.down" title={say("下一个", "Next")} onPress={() => go(hit() + 1)} /></View></If>
        </If>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{filters().length ? say(`${count(total())} 行符合条件`, `${count(total())} ${total() === 1 ? "row matches" : "rows match"}`) : warning()}</Text>
        <Act symbol="line.3.horizontal.decrease" title={say("筛选", "Filter")} onPress={() => addFilter({ column: block()?.at.column ?? 0, how: "has", text: "" })} />
        <If when={!about().json}><Act symbol="textformat" title={say("读取方式", "Format")} onPress={readMenu} /></If>
        <Act symbol="square.and.arrow.up" title={say("导出", "Export")} onPress={() => Menu.popup(FORMATS.map(({ value, title }) => ({ label: title(), onSelect: () => void save(value) })))} />
      </View>
      <If when={filters().length}>
        <View style={{ paddingHorizontal: 20, paddingBottom: 10, gap: 8, flexDirection: "row", flexWrap: "wrap" }}>
          <Each of={filters()} key="index">
            {(filter, i) => <Chip about={about()} filter={filter()} change={(next) => filters.set(filters().map((one, n) => (n === i() ? next : one)))} remove={() => filters.set(filters().filter((_, n) => n !== i()))} />}
          </Each>
        </View>
      </If>
      <DataTable
        ref={(node) => (grid = node)} testID="grid" accessibilityLabel={about().name || say("表格", "Table")}
        columns={columns()} data={rows().all} dataStart={rows().from} rowCount={total()}
        rowHeight={28} headerHeight={32} fontSize={13} rowHeader={false} movableColumns={false}
        cellSelectable cellRangeSelectable rowSelectable={false} columnSelectable={false} cellClasses={painted()}
        sort={sort() ? { key: String(sort()!.column + 1), direction: sort()!.down ? "descending" : "ascending" } : null}
        onSortChange={({ sort: next }) => sort.set(next ? { column: Number(next.key) - 1, down: next.direction === "descending" } : null)}
        onColumnPress={({ column }) => { if (column) sort.set(sort()?.column !== column - 1 ? { column: column - 1, down: false } : sort()!.down ? null : { column: column - 1, down: true }); }}
        onVisibleRowsChange={({ range }) => { seen = range; void perform(() => load()); }}
        onSelectionChange={({ selection }) => choose(selection)}
        onContextMenu={({ row, column, x, y }) => { if (!column) return; void perform(() => (row == null ? columnMenu(column - 1, { x, y }) : cellMenu({ row, column: column - 1 }, { x, y }))); }}
        empty={<Text style={{ padding: 40, fontSize: 13, textAlign: "center", color: page().sub }}>{filters().length ? say("没有符合条件的行", "No rows match") : say("仅有标题，没有内容", "There’s a header but no rows")}</Text>}
        style={{ flex: 1 }}
        styles={{
          root: { borderWidth: 0, borderRadius: 0, backgroundColor: page().water }, header: { backgroundColor: page().panel, borderColor: page().shore },
          headerCell: { paddingHorizontal: 10, fontSize: 12, fontWeight: 600, color: page().text, borderColor: page().shore }, headerCellSorted: { color: accent() },
          row: { borderBottomWidth: 1, borderColor: page().shore }, rowHover: { backgroundColor: page().selected }, cell: { paddingHorizontal: 10, color: page().text, borderColor: page().shore },
          cellSelected: { backgroundColor: fade(accent(), 0.2) }, selectionFill: { backgroundColor: fade(accent(), 0.16) }, selectionOutline: { borderColor: accent() }, fixedEdge: { backgroundColor: page().shore },
        }}
      />
      <If when={block() && cell()}>
        {(one) => (
          <View style={{ height: 104, paddingHorizontal: 20, paddingVertical: 10, gap: 6, borderTopWidth: 1, borderColor: page().shore }}>
            <View style={{ height: 24, gap: 6, flexDirection: "row", alignItems: "center" }}>
              <Text testID="where" style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{single() ? one().path || say(`第 ${count(one().row)} 行，${about().columns[block()!.at.column]!.name}`, `Row ${count(one().row)}, ${about().columns[block()!.at.column]!.name}`) : say(`已选择 ${count(block()!.bottom - block()!.top + 1)} 行，${block()!.right - block()!.left + 1} 列`, `${count(block()!.bottom - block()!.top + 1)} rows, ${block()!.right - block()!.left + 1} columns selected`)}</Text>
              <If when={one().path}><Act symbol="point.topleft.down.curvedto.point.bottomright.up" title={say("复制路径", "Copy path")} onPress={() => perform(() => copyText(one().path))} /></If>
              <Act symbol="rectangle.split.3x1" title={say("复制整行", "Copy row")} onPress={() => perform(() => copyRow(about().json ? "json" : "tsv"))} />
              <Act symbol="doc.on.doc" title={single() ? say("复制单元格", "Copy cell") : say("复制所选内容", "Copy selection")} onPress={() => perform(() => copyBlock("tsv"))} />
            </View>
            <Input multiline readonly accessibilityLabel={say("单元格全文", "Full text of the cell")} value={one().missing ? "" : one().text} placeholder={one().missing ? say("此行没有该项", "This row doesn’t have this field") : say("空", "Empty")} style={{ flex: 1, padding: 0, fontSize: 13, lineHeight: 20, fontFamily: MONO, color: page().text, placeholderColor: page().sub }} />
          </View>
        )}
      </If>
      <If when={props.note}>
        {(done) => (
          <View role="status" style={{ height: 44, paddingLeft: 20, paddingRight: 16, gap: 8, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
            <Symbol name="checkmark.circle.fill" size={14} color={accent()} />
            <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{done().text}</Text>
            <Act title={say("在访达中显示", "Show in Finder")} onPress={() => perform(() => files.reveal(done().path))} />
            <Act bare symbol="xmark" title={say("收起", "Dismiss")} onPress={() => props.tell(null)} />
          </View>
        )}
      </If>
    </View>
  );
}

/** 一条筛选：哪一列、怎么比、比什么。前两样点了选，第三样直接打。 */
function Chip(props: { about: TableAbout; filter: TableFilter; change: (next: TableFilter) => void; remove: () => void }) {
  const text = signal(props.filter.text ?? "");
  const how = () => HOWS.find((one) => one.value === props.filter.how)!;
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  const write = (next: string) => { text.set(next); clearTimeout(timer); timer = setTimeout(() => props.change({ ...props.filter, text: next }), 250); };
  const Part = (part: { label: string; title: string; strong?: boolean; onPress: () => unknown }) => (
    <View role="button" accessibilityLabel={`${part.label} ${part.title}`} onPress={() => void part.onPress()} hoverStyle={{ backgroundColor: page().shore }} style={{ height: 24, maxWidth: 160, paddingHorizontal: 8, borderRadius: 12, justifyContent: "center" }}>
      <Text style={{ fontSize: 12, numberOfLines: 1, fontWeight: part.strong ? 600 : 400, color: part.strong ? page().text : page().sub }}>{part.title}</Text>
    </View>
  );
  return (
    <View style={{ height: 30, paddingHorizontal: 4, borderRadius: 15, flexDirection: "row", alignItems: "center", backgroundColor: fade(accent(), 0.14) }}>
      <Part strong label={say("列", "Column")} title={props.about.columns[props.filter.column]!.name} onPress={() => Menu.popup(props.about.columns.map((column, i) => ({ label: column.name, checked: i === props.filter.column, onSelect: () => props.change({ ...props.filter, column: i }) })))} />
      <Part label={say("条件", "Condition")} title={how().title()} onPress={() => Menu.popup(HOWS.map(({ value, title }) => ({ label: title(), checked: value === props.filter.how, onSelect: () => props.change({ ...props.filter, how: value, text: text() }) })))} />
      <If when={!how().bare}>
        <Input testID="filter" autoFocus={!props.filter.text} autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("值", "Value")} placeholder={say("输入值", "Value")} value={text()} onChange={({ value }) => write(value)} style={{ width: 120, height: 24, paddingHorizontal: 8, borderRadius: 12, fontSize: 12, color: page().text, placeholderColor: page().sub, backgroundColor: page().water }} />
      </If>
      <Act bare symbol="xmark" title={say("移除筛选条件", "Remove filter")} onPress={props.remove} />
    </View>
  );
}
