// 行情板：一行一个币，点一下就地展开看大图、设提醒。搜索框里打字，下面换成能加的币。
import { accent, Act, copyText, Desk, DeskBar, fade, look, menuBar, Nothing, openLink, page, perform, say, SearchBox, Segments, toast } from "atlas-sdk";
import { type InputRef, keymap, PanResponder, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { catalog, type Coin, find, FIRST, freshCatalog, looking, nameOf } from "./catalog";
import { rateLine, rateTrouble, show, shown, timesNow } from "./exchange";
import { agoText, hurry, keepPath, liveOf, lost, pathFailed, pathOf, quoted, quoteOf, sources, trouble, watch } from "./market";
import { Change, Chart, Disc, hue, pointAt, Span, Trace } from "./parts";
import { type Money, moneyName, moneyText, plainMoney, signOf } from "./money";
import { amountText, changeText, readPrice, roundPrice } from "./prices";
import { PAPRIKA_HOME, type Range } from "./source";
import { add, aim, alertPrice, alerts, barCoins, coins, forget, gone, has, learn, MOST_BAR, move, pickBar, putBack, remind, remove, sayAlert } from "./store";

const ROW = 62;
/** 展开以后一行大约多高。 */
const OPEN = 520;
const title = (coin: Coin) => nameOf(coin, look().chinese) || coin.symbol;
export const copyPrice = (coin: Coin) => {
  const quote = liveOf(coin);
  if (!quote) return toast(say(`${coin.symbol} 暂无价格`, `No current price for ${coin.symbol}`), true);
  return copyText(plainMoney(quote.price, shown()));
};
/** CoinPaprika 要求的署名，字和链接都不能改。 */
export function Powered() {
  return (
    <View role="link" accessibilityLabel="Powered by CoinPaprika" onPress={() => void perform(() => openLink(PAPRIKA_HOME))} hoverStyle={{ opacity: 0.75 }} style={{ height: 24, justifyContent: "center" }}>
      <Text style={{ fontSize: 12, textDecorationLine: "underline", color: accent() }}>Powered by CoinPaprika</Text>
    </View>
  );
}
export const sourceLine = () => sources().length > 1 ? say("价格来自 Binance，USDT 按美元计算；其余来自 CoinPaprika，约 10 分钟更新一次", "Prices from Binance, counting USDT as US dollars, or CoinPaprika about every 10 minutes for the rest") : sources()[0] !== "paprika" ? say("价格来自 Binance，以 USDT 计价，约等于美元", "Prices from Binance in USDT, close to US dollars") : say("价格来自 CoinPaprika，以美元计价，约 10 分钟更新一次", "Prices from CoinPaprika in US dollars, updated about every 10 minutes");

export function Board(props: { id?: string }) {
  watch();
  const text = signal("");
  const open = signal<string | null>(untracked(() => props.id) ?? null);
  const drag = signal<{ from: number; dy: number } | null>(null);
  let box: InputRef | undefined;
  let scroll: ScrollRef | undefined;
  if (props.id) setTimeout(() => scroll?.scrollTo({ y: Math.max(0, coins().findIndex((one) => one.id === props.id)) * ROW, animated: false }), 0);

  let [top, tall] = [0, 0];
  /** 展开的在下面露不全时，把它挪到最上面。 */
  const toggle = (id: string, at: number) => {
    const opening = open() !== id;
    open.set(opening ? id : null);
    const y = at * ROW;
    if (opening && (y < top || y + OPEN > top + tall)) setTimeout(() => scroll?.scrollTo({ y, animated: true }), 0);
  };
  const over = () => { const d = drag(); return d ? Math.min(coins().length - 1, Math.max(0, d.from + Math.round(d.dy / ROW))) : -1; };
  /** 拖着的跟着手走，路过的让开一格。 */
  const shift = (at: number) => {
    const d = drag();
    if (!d) return 0;
    if (at === d.from) return d.dy;
    return at > d.from && at <= over() ? -ROW : at < d.from && at >= over() ? ROW : 0;
  };
  const type = (next: string) => {
    text.set(next);
    if (next.trim()) void perform(async () => { await freshCatalog(); await learn(); });
  };
  const nudge = (by: number) => { const at = coins().findIndex((one) => one.id === open()); if (at >= 0) void perform(() => move(at, at + by)); };
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("mod+r", hurry, here);
  keymap.bind("mod+z", () => void perform(putBack), { when: "notEditing", scope: "window" });
  keymap.bind("escape", () => (text() ? text.set("") : open.set(null)), here);
  keymap.bind("alt+up", () => nudge(-1), here);
  keymap.bind("alt+down", () => nudge(1), here);

  return (
    <Desk>
      <DeskBar clear title={say("币价", "Coin prices")}>
        <SearchBox width={236} handle={(node) => (box = node)} label={say("按代号或名称添加币种", "Add a coin by symbol or name")} value={text()} onChange={type} />
      </DeskBar>
      <If when={!text().trim()} else={<Found text={text()} />}>
        <If when={[trouble()?.text, rateTrouble()].filter(Boolean).join("\n")}>
          {(text) => (
            <View role="alert" style={{ marginHorizontal: 20, marginBottom: 10, paddingVertical: 9, paddingHorizontal: 14, borderRadius: 10, backgroundColor: fade(accent(), 0.14) }}>
              <Text style={{ fontSize: 13, lineHeight: 18, color: page().text }}>{text()}</Text>
            </View>
          )}
        </If>
        <If when={coins().length} else={
          <Nothing symbol="chart.line.uptrend.xyaxis" title={say("还没有自选", "Your list is empty")} note={say("在右上角搜索币种并添加", "Search for a coin at the top right to add it")}>
            <Act strong title={say("添加比特币和以太坊", "Add Bitcoin and Ethereum")} onPress={() => perform(async () => { for (const one of FIRST.slice(0, 2)) await add(one); })} />
          </Nothing>
        }>
          <Scroll ref={(node) => (scroll = node ?? undefined)} scrollable={!drag()} onScroll={(e) => void (top = e.offset.y)} onLayout={({ bounds }) => void (tall = bounds.size.height)} style={{ flex: 1 }}>
            <View role="group" style={{ paddingHorizontal: 12, paddingBottom: gone() ? 76 : 16 }}>
              <Each of={coins()} key={(one) => one.id}>
                {(coin, at) => (
                  <Row
                    coin={coin()} shift={shift(at())} held={drag()?.from === at()} moving={drag() !== null} open={open() === coin().id}
                    toggle={() => toggle(coin().id, at())}
                    grab={() => { open.set(null); drag.set({ from: at(), dy: 0 }); }}
                    pull={(dy) => drag.update((d) => d && { ...d, dy })}
                    drop={() => { const [d, to] = [drag(), over()]; drag.set(null); if (d) void perform(() => move(d.from, to)); }}
                    cancel={() => drag.set(null)}
                  />
                )}
              </Each>
            </View>
          </Scroll>
        </If>
      </If>
      <View style={{ minHeight: 38, paddingHorizontal: 22, gap: 12, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
        <View style={{ flex: 1, paddingVertical: 7, gap: 2 }}>
          <Text role="status" style={{ fontSize: 12, lineHeight: 16, numberOfLines: 2, color: page().sub }}>{quoted() || !coins().length ? sourceLine() : trouble() ? "" : say("正在获取价格…", "Getting prices…")}</Text>
          <If when={quoted() && rateLine()}>{(text) => <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 2, color: page().sub }}>{text()}</Text>}</If>
        </View>
        <Powered />
      </View>
      <If when={gone()}>
        {(one) => (
          <View style={{ position: "absolute", left: 0, right: 0, bottom: 52, alignItems: "center" }}>
            <View style={{ height: 44, paddingLeft: 18, paddingRight: 8, gap: 12, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${page().shore}, 0 8px 28px rgba(0, 0, 0, 0.24)` }}>
              <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, color: page().text }}>{has(one().coin) ? say(`已取消 ${one().coin.symbol} 的提醒`, `Canceled the ${one().coin.symbol} alert`) : one().alerts.length ? say(`已移除 ${one().coin.symbol} 及其提醒`, `Removed ${one().coin.symbol} and its alerts`) : say(`已移除 ${one().coin.symbol}`, `Removed ${one().coin.symbol}`)}</Text>
              <Act title={say("好", "OK")} onPress={() => gone.set(null)} />
              <Act strong title={say("撤销", "Undo")} onPress={() => perform(putBack)} />
            </View>
          </View>
        )}
      </If>
    </Desk>
  );
}

interface RowProps { coin: Coin; shift: number; held: boolean; moving: boolean; open: boolean; toggle: () => void; grab: () => void; pull: (dy: number) => void; drop: () => void; cancel: () => void }
function Row(props: RowProps) {
  const coin = () => props.coin;
  const quote = () => quoteOf(coin());
  const live = () => liveOf(coin());
  const waiting = () => alerts().find((one) => one.on && one.coin === coin().id);
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => props.grab(),
    onPanResponderMove: (_, { dy }) => props.pull(dy),
    onPanResponderRelease: () => props.drop(),
    onPanResponderTerminate: () => props.cancel(),
  });
  const note = () => waiting() ? say(`${sayAlert(waiting()!)}时提醒`, `Alert at ${alertPrice(waiting()!)}`) : coin().name ? title(coin()) : `${coin().symbol}/USDT`;
  const spoken = () => [coin().symbol, live() ? `${show(live()!.price)}，${changeText(live()!.change)}` : say("暂无价格", "no current price")].join(" ");
  return (
    <View style={{ borderRadius: 14, marginVertical: props.open ? 4 : 0, backgroundColor: props.open || props.held ? page().water : "transparent", zIndex: props.held ? 2 : 0, transform: [{ translateY: props.shift }], boxShadow: props.held ? "0 8px 24px rgba(0, 0, 0, 0.22)" : "none" }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <View {...pan.panHandlers} testID={`grip ${coin().symbol}`} accessibilityLabel={say(`拖动 ${coin().symbol} 排序，展开后也可以按 ⌥ 加上下方向键`, `Drag to reorder ${coin().symbol}, or press ⌥ with an arrow key while it’s open`)} hoverStyle={{ opacity: 1 }} style={{ width: 24, height: ROW, opacity: props.held ? 1 : 0.4, cursor: props.held ? "grabbing" : "grab", alignItems: "center", justifyContent: "center", gap: 3 }}>
          <Each of={[0, 1, 2]}>{() => <View style={{ flexDirection: "row", gap: 3 }}><View style={{ width: 2.5, height: 2.5, borderRadius: 2, backgroundColor: page().sub }} /><View style={{ width: 2.5, height: 2.5, borderRadius: 2, backgroundColor: page().sub }} /></View>}</Each>
        </View>
        <View role="button" accessibilityLabel={spoken()} accessibilityState={{ expanded: props.open }} onPress={props.toggle} hoverStyle={props.open || props.moving ? undefined : { backgroundColor: page().selected }} style={{ flex: 1, height: ROW, paddingLeft: 6, paddingRight: 14, gap: 12, borderRadius: 12, flexDirection: "row", alignItems: "center" }}>
          <Disc symbol={coin().symbol} size={34} />
          <View style={{ width: 148, gap: 2 }}>
            <Text style={{ fontSize: 15, lineHeight: 19, fontWeight: 600, numberOfLines: 1, color: page().text }}>{coin().symbol}</Text>
            <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: waiting() ? accent() : page().sub }}>{note()}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 40 }}><If when={!props.open}><Trace points={pathOf(coin(), "small")} faint={!live()} color={hue(quote()?.change)} height={34} label={say(`${coin().symbol} 24 小时走势`, `${coin().symbol} over 24 hours`)} /></If></View>
          <View style={{ width: shown().code === "USD" ? 210 : 248, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
            <Text style={{ flexShrink: 1, fontSize: show(quote()?.price).length > 13 ? 15 : 18, lineHeight: 23, fontWeight: 600, numberOfLines: 1, fontVariant: ["tabular-nums"], color: live() ? page().text : page().sub }}>{show(quote()?.price)}</Text>
            <View style={{ width: 84 }}>
              <If when={live()} else={<Text style={{ fontSize: 12, textAlign: "right", numberOfLines: 1, color: page().sub }}>{quote() ? agoText(quote()!.at) : lost(coin()) ? say("无价格", "No price") : ""}</Text>}>
                <Change value={live()?.change} />
              </If>
            </View>
          </View>
        </View>
      </View>
      <If when={props.open}><Detail coin={coin()} /></If>
    </View>
  );
}

const range = signal<Range>("day");
const two = (n: number) => String(n).padStart(2, "0");
function Detail(props: { coin: Coin }) {
  const coin = () => props.coin;
  const hover = signal<number | null>(null);
  keepPath(coin, range);
  const quote = () => quoteOf(coin());
  const live = () => liveOf(coin());
  const points = () => pathOf(coin(), range());
  const moved = () => { const all = points(); return all.length > 1 ? (all.at(-1)![1] / all[0]![1] - 1) * 100 : undefined; };
  const span = () => {
    const q = quote();
    if (q?.high !== undefined && q.low !== undefined) return { low: q.low, high: q.high };
    // CoinPaprika 不给，用它一小时一个的点看
    const all = range() === "day" ? points() : [];
    return all.length > 12 ? { low: Math.min(...all.map((p) => p[1])), high: Math.max(...all.map((p) => p[1])) } : undefined;
  };
  const read = () => {
    const near = hover() === null ? undefined : pointAt(points(), hover()!);
    if (!near) {
      if (moved() === undefined) return "";
      // 一天的最高最低下面有，久的写在这里
      const prices = points().map((p) => p[1]);
      const [low, high] = [show(Math.min(...prices)), show(Math.max(...prices))];
      return range() === "day" ? say(`这段时间 ${changeText(moved())}`, `${changeText(moved())} in this period`) : say(`最低 ${low}，最高 ${high}，${changeText(moved())}`, `Low ${low}, high ${high}, ${changeText(moved())}`);
    }
    const day = new Date(near[0]);
    return `${day.getMonth() + 1}/${day.getDate()} ${two(day.getHours())}:${two(day.getMinutes())}   ${show(near[1])}`;
  };
  const inBar = () => barCoins().some((one) => one.id === coin().id);
  return (
    <View style={{ paddingHorizontal: 20, paddingBottom: 16, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Segments label={say("时间范围", "Period")} value={range()} options={[{ value: "day", title: say("24 小时", "24 hours") }, { value: "week", title: say("7 天", "7 days") }, { value: "month", title: say("30 天", "30 days") }]} onChange={(next) => { hover.set(null); range.set(next); }} />
        <Text style={{ flex: 1, fontSize: 13, textAlign: "right", numberOfLines: 1, fontVariant: ["tabular-nums"], color: hover() === null ? hue(moved()) : page().text }}>{read()}</Text>
      </View>
      <View style={{ height: 176 }}>
        <If when={points().length > 1} else={<View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 13, color: page().sub }}>{pathFailed(coin(), range()) || lost(coin()) ? say("无法获取走势", "Couldn’t load this chart") : say("正在获取走势…", "Loading the chart…")}</Text></View>}>
          <Chart points={points()} color={hue(moved())} hover={hover()} onHover={hover.set} label={say(`${coin().symbol} 的走势，${changeText(moved())}`, `${coin().symbol} chart, ${changeText(moved())}`)} />
        </If>
      </View>
      <View style={{ flexDirection: "row", gap: 28, alignItems: "flex-start" }}>
        <View style={{ flex: 1 }}><If when={span()}>{(one) => <Span low={one().low} high={one().high} now={quote()!.price} />}</If></View>
        <View style={{ width: 176, gap: 1 }}>
          <Text style={{ fontSize: 11, color: page().sub }}>{quote()?.from === "paprika" ? say("24 小时成交额，所有交易所合计", "24 h volume, all exchanges") : say("24 小时成交额，Binance", "24 h volume on Binance")}</Text>
          <Text style={{ fontSize: 13, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{show(quote()?.volume, (n) => amountText(n, look().chinese))}</Text>
        </View>
      </View>
      <Remind coin={coin()} now={live()?.price} />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Act title={say("复制价格", "Copy price")} disabled={!live()} onPress={() => perform(() => copyPrice(coin()))} />
        <If when={menuBar.can("wide") && menuBar.on()}>
          <Act title={inBar() ? say("从菜单栏移除", "Remove from menu bar") : say("显示在菜单栏", "Show in menu bar")} disabled={inBar() ? barCoins().length === 1 : barCoins().length >= MOST_BAR} onPress={() => perform(() => pickBar(coin().id))} />
        </If>
        <View style={{ flex: 1 }} />
        <Act title={say("移除", "Remove")} onPress={() => perform(() => remove(coin().id))} />
      </View>
    </View>
  );
}

function Remind(props: { coin: Coin; now: number | undefined }) {
  const typed = signal("");
  const focused = signal(false);
  /** 开始写的时候是哪种钱就一直是，写到一半汇率才到，也不会把美元数当成人民币。 */
  const kept = signal<Money>(untracked(() => shown().code));
  const unit = () => (typed() ? kept() : shown().code);
  const now = () => { const times = timesNow(unit()); return props.now === undefined || times === null ? undefined : props.now * times; };
  const text = (n: number) => signOf(unit()) + roundPrice(n);
  const price = () => readPrice(typed(), signOf(unit()));
  const mine = () => alerts().filter((one) => one.coin === props.coin.id);
  const hint = () => {
    if (!typed().trim()) return say(`以${moneyName(unit())}计价，到价后通知一次`, `In ${moneyName(unit())}. Notifies you once`);
    const at = now();
    if (at === undefined) return say("暂无价格，无法设置提醒", "No current price, so an alert can’t be set yet");
    const n = price();
    return n === null ? say(`输入以${moneyName(unit())}计价的数字，例如 50,000`, `Enter a number in ${moneyName(unit())}, such as 50,000`) : aim(n, at) ? say(`涨到 ${text(n)} 时提醒`, `When it rises to ${text(n)}`) : say(`跌到 ${text(n)} 时提醒`, `When it falls to ${text(n)}`);
  };
  const set = () => {
    const [n, at, money] = [price(), now(), unit()];
    if (n === null || at === undefined) return;
    typed.set("");
    return remind(props.coin.id, n, at, money);
  };
  return (
    <View style={{ paddingVertical: 12, gap: 10, borderTopWidth: 1, borderBottomWidth: 1, borderColor: page().shore }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ fontSize: 13, color: page().text }}>{say("到价提醒", "Alert me at")}</Text>
        <Input
          testID="alert" accessibilityLabel={say("提醒价格", "Alert price")} placeholder={now() === undefined ? "" : moneyText(now(), { code: unit(), sign: signOf(unit()), times: 1 })} autoCorrect={false} value={typed()}
          onChange={({ value }) => { if (!typed()) kept.set(shown().code); typed.set(value); }} onSubmit={() => void perform(set)} onFocus={() => focused.set(true)} onBlur={() => focused.set(false)}
          style={{ width: 130, height: 28, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${fade(accent(), 0.55)}` : "none" }}
        />
        <Act title={say("设置提醒", "Set alert")} disabled={price() === null || now() === undefined} onPress={() => perform(set)} />
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{hint()}</Text>
      </View>
      <If when={mine().length}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Each of={mine()} key={(one) => one.id}>
            {(one) => (
              <View style={{ height: 28, paddingLeft: 11, paddingRight: 4, gap: 4, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: one().on ? fade(accent(), 0.16) : page().selected }}>
                <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: one().on ? page().text : page().sub }}>{one().on ? sayAlert(one()) : say(`${sayAlert(one())}，已提醒`, `${sayAlert(one())}, alerted`)}</Text>
                <View role="button" accessibilityLabel={say(`取消“${sayAlert(one())}”`, `Cancel “${sayAlert(one())}”`)} onPress={() => void perform(() => forget(one().id))} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ fontSize: 14, lineHeight: 16, color: page().sub }}>×</Text>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

/** 能加的。代号一样的都列出来，写清是哪一个。 */
function Found(props: { text: string }) {
  const all = () => find(catalog(), props.text);
  const twins = () => { const seen = new Map<string, number>(); for (const one of all()) seen.set(one.symbol, (seen.get(one.symbol) ?? 0) + 1); return seen; };
  const about = (coin: Coin) => [
    coin.name ? (coin.rank ? say(`市值第 ${coin.rank}`, `No. ${coin.rank} by market cap`) : "") : say("仅有代号，请确认是否为你要添加的币种", "Symbol only. Make sure it’s the one you want"),
    coin.pair ? say(`Binance 的 ${coin.symbol}/USDT`, `${coin.symbol}/USDT on Binance`) : say("价格来自 CoinPaprika，约 10 分钟更新一次", "Price from CoinPaprika, updated about every 10 minutes"),
  ].filter(Boolean).join(say("，", ", "));
  return (
    <If when={all().length} else={
      <Nothing
        symbol="magnifyingglass"
        title={looking() === "busy" ? say("正在获取币种列表…", "Getting the list of coins…") : looking() === "failed" ? say("无法获取币种列表", "Couldn’t get the list of coins") : say(`未找到“${props.text.trim()}”`, `No results for “${props.text.trim()}”`)}
        note={looking() === "busy" ? undefined : looking() === "failed" ? say("请检查网络，半分钟后重试", "Check your network and try again in half a minute") : say("请尝试代号（例如 BTC）或英文名称", "Try the symbol, such as BTC, or the full name")}
      />
    }>
      <Scroll style={{ flex: 1 }}>
        <View role="group" style={{ paddingHorizontal: 20, paddingBottom: 16 }}>
          <Each of={all()} key={(one) => one.id}>
            {(coin) => (
              <View style={{ height: 56, gap: 12, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: page().shore }}>
                <Disc symbol={coin().symbol} size={32} />
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ flexShrink: 0, fontSize: 14, fontWeight: 600, color: page().text }}>{coin().symbol}</Text>
                    <Text style={{ flexShrink: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{nameOf(coin(), look().chinese)}</Text>
                    <If when={(twins().get(coin().symbol) ?? 0) > 1}><Text style={{ flexShrink: 0, fontSize: 11, color: accent() }}>{say("代号重复", "Shared symbol")}</Text></If>
                  </View>
                  <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{about(coin())}</Text>
                </View>
                <Act title={has(coin()) ? say("已添加", "Added") : say("添加", "Add")} disabled={has(coin())} onPress={() => perform(() => add(coin()))} />
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </If>
  );
}
