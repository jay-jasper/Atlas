// 点菜单栏图标开的小窗：自选一行一个，点哪个就去大窗口里看哪个。
import { Act, menuBar, openWindow, page, say } from "atlas-sdk";
import { Scroll, Text, View } from "nsh";
import { Powered } from "./Board";
import type { Coin } from "./catalog";
import { rateLine, rateTrouble, show, shown } from "./exchange";
import { agoText, liveOf, paprikaShown, pathOf, quoteOf, trouble } from "./market";
import { Change, hue, Trace } from "./parts";
import { coins } from "./store";

const ROW = 42;
const MOST = 11;
export function Glance() {
  const go = (coin?: Coin) => { openWindow("board", coin ? { id: coin.id } : {}); menuBar.close(); };
  return (
    <View style={{ padding: 8, gap: 6 }}>
      <If when={trouble()}>{(one) => <Text role="alert" style={{ paddingHorizontal: 10, paddingTop: 6, fontSize: 12, lineHeight: 17, color: page().text }}>{one().text}</Text>}</If>
      <If when={rateTrouble()}>{(text) => <Text role="alert" style={{ paddingHorizontal: 10, paddingTop: 6, fontSize: 12, lineHeight: 17, color: page().text }}>{text()}</Text>}</If>
      <Scroll style={{ height: Math.min(coins().length, MOST) * ROW }}>
        <Each of={coins()} key={(one) => one.id}>
          {(coin) => {
            const [quote, live] = [() => quoteOf(coin()), () => liveOf(coin())];
            return (
              <View role="button" accessibilityLabel={`${coin().symbol} ${live() ? show(live()!.price) : say("暂无价格", "no current price")}`} onPress={() => go(coin())} hoverStyle={{ backgroundColor: page().selected }} style={{ height: ROW, paddingHorizontal: 10, gap: 10, borderRadius: 8, flexDirection: "row", alignItems: "center" }}>
                <Text style={{ width: 62, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{coin().symbol}</Text>
                <View style={{ flex: 1 }}><Trace points={pathOf(coin(), "small")} faint={!live()} color={hue(quote()?.change)} height={22} label={say("24 小时走势", "24 hours")} /></View>
                <Text style={{ minWidth: shown().code === "USD" ? 92 : 108, textAlign: "right", fontSize: 13, fontWeight: 600, numberOfLines: 1, fontVariant: ["tabular-nums"], color: live() ? page().text : page().sub }}>{show(quote()?.price)}</Text>
                <View style={{ width: 66 }}>
                  <If when={live()} else={<Text style={{ fontSize: 11, textAlign: "right", numberOfLines: 1, color: page().sub }}>{quote() ? agoText(quote()!.at) : ""}</Text>}><Change value={live()?.change} size={12} /></If>
                </View>
              </View>
            );
          }}
        </Each>
      </Scroll>
      <If when={!coins().length}><Text style={{ padding: 16, fontSize: 13, textAlign: "center", color: page().sub }}>{say("还没有自选，可在币价窗口中添加", "Your list is empty. Add coins in the window")}</Text></If>
      <If when={coins().length && !rateTrouble() && rateLine()}>{(text) => <Text style={{ paddingHorizontal: 10, fontSize: 11, lineHeight: 15, color: page().sub }}>{text()}</Text>}</If>
      <View style={{ paddingLeft: 10, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1 }}><If when={paprikaShown()} else={<Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{say("价格来自 Binance", "Prices from Binance")}</Text>}><Powered /></If></View>
        <Act title={say("打开币价窗口", "Open window")} onPress={() => go()} />
      </View>
    </View>
  );
}
