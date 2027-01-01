// 币价自己的设置：涨跌用什么颜色，菜单栏里写什么。
import { accent, Choices, fade, menuBar, page, perform, say, Segments, SettingGroup, SettingRow, SettingsPage, Toggle } from "atlas-sdk";
import { Text, View } from "nsh";
import { BESIDES } from "./bar";
import { keepRates, rateLine, rateTrouble } from "./exchange";
import { type Money, MONEYS, moneyName } from "./money";
import { Change } from "./parts";
import { barCoins, beside, change, coins, MOST_BAR, pickBar, prefs, type Tint, tint } from "./store";

const TINTS: { value: Tint; title: () => string }[] = [
  { value: "red", title: () => say("红涨绿跌", "Red up, green down") }, { value: "green", title: () => say("绿涨红跌", "Green up, red down") }, { value: "none", title: () => say("不用颜色", "No color") },
];
export function Prefs() {
  keepRates(() => true);
  return (
    <SettingsPage>
      <View style={{ gap: 8 }}>
        <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("涨跌的颜色", "Colors for up and down")}</Text>
        <View role="radiogroup" accessibilityLabel={say("涨跌的颜色", "Colors for up and down")} style={{ flexDirection: "row", gap: 10 }}>
          <Each of={TINTS} key={(one) => one.value}>
            {(one) => {
              const on = () => tint() === one().value;
              return (
                <View role="radio" accessibilityLabel={one().title()} accessibilityState={{ checked: on() }} onPress={() => void perform(() => change({ tint: one().value }))} style={{ flex: 1, padding: 14, gap: 8, borderRadius: 14, alignItems: "center", backgroundColor: page().water, boxShadow: on() ? `0 0 0 2px ${accent()}` : `0 0 0 1px ${page().shore}` }}>
                  <View style={{ flexDirection: "row", gap: 12 }}><Change value={2.14} by={one().value} /><Change value={-1.08} by={one().value} /></View>
                  <Text style={{ fontSize: 12, textAlign: "center", color: page().text }}>{one().title()}</Text>
                </View>
              );
            }}
          </Each>
        </View>
      </View>
      <SettingGroup title={say("货币", "Currency")}>
        <SettingRow title={say("显示货币", "Show prices in")} note={rateTrouble() ?? rateLine() ?? say("已设置的提醒仍按原货币计算，涨跌幅不变", "Alerts you’ve set keep their own currency, and percentage changes stay the same")}>
          <Choices label={say("显示货币", "Show prices in")} value={prefs().money ?? "USD"} options={MONEYS.map((one) => ({ value: one.code as Money, title: `${moneyName(one.code)} ${one.code}` }))} onChange={(money) => void perform(() => change({ money }))} />
        </SettingRow>
        <SettingRow title={say("USDT 按美元计算", "USDT counts as US dollars")} note={say("Binance 以 USDT 计价，这里按 1 USDT = 1 美元计算。两者通常相差很小，但 USDT 脱锚时偏差会变大。", "Binance prices are in USDT, and 1 USDT is treated as 1 US dollar. The gap is usually tiny, but grows if USDT loses its peg.")} />
      </SettingGroup>
      <If when={menuBar.on()}>
        <SettingGroup title={say("菜单栏", "Menu bar")}>
          <SettingRow title={say("仅显示图标", "Icon only")} note={say("图标旁不显示文字。没有提醒时，不在后台获取价格。", "No text next to the icon. Prices aren’t fetched in the background unless you have alerts.")}><Toggle bare label={say("仅显示图标", "Icon only")} value={prefs().bare} onChange={(on) => change({ bare: on })} /></SettingRow>
          <If when={!prefs().bare}><SettingRow title={say("图标旁显示", "Show")}><Segments label={say("图标旁显示", "Show")} value={beside()} options={BESIDES.map((one) => ({ value: one.value, title: one.title() }))} onChange={(value) => void perform(() => change({ beside: value }))} /></SettingRow></If>
          <If when={!prefs().bare && coins().length}>
            <View style={{ paddingVertical: 11, gap: 9 }}>
              <Text style={{ fontSize: 13, color: page().text }}>{say(`图标旁显示的币种，最多 ${MOST_BAR} 个`, `Coins shown next to the icon, up to ${MOST_BAR}`)}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
                <Each of={coins()} key={(one) => one.id}>
                  {(one) => {
                    const on = () => barCoins().some((coin) => coin.id === one().id);
                    const stuck = () => (on() ? barCoins().length === 1 : barCoins().length >= MOST_BAR);
                    return (
                      <View role="checkbox" accessibilityLabel={one().symbol} accessibilityState={{ checked: on() }} disabled={stuck()} onPress={() => void perform(() => pickBar(one().id))} style={{ height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: "center", opacity: stuck() && !on() ? 0.45 : 1, backgroundColor: on() ? fade(accent(), 0.2) : page().selected }}>
                        <Text style={{ fontSize: 12, fontWeight: on() ? 600 : 400, color: page().text }}>{one().symbol}</Text>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </View>
          </If>
        </SettingGroup>
      </If>
    </SettingsPage>
  );
}
