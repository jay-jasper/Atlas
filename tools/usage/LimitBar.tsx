// 一段额度：剩多少、一条横条、几时重置。面板和菜单栏小窗都用它。
import { fade, say } from "atlas-sdk";
import { Text, View } from "nsh";
import { long, now, resets, rest, stamp, window } from "./data";
import { level, type Limit, over, pace } from "./limits";

export const ORANGE = "#F08C2E", RED = "#E5484D";
/** 一段额度：剩多少、一条横条、几时重置、照这样够不够。颜色只是帮着看，要紧的旁边都有字。 */
export function LimitBar(props: { limit: Limit; /** 字的颜色：面板里给 `colors()`，小窗里给 `props.ink`。 */ ink: { text: string; sub: string } }) {
  const l = () => props.limit;
  const gone = () => over(l(), now());
  const how = () => (gone() ? "fine" : level(l()));
  const color = () => ({ fine: "#30A46C", low: ORANGE, last: RED, out: RED })[how()];
  const guess = () => {
    const p = pace(l(), now());
    return p === null ? "" : p === "lasts" ? say("按当前速度可用到重置", "at this pace it will last") : say(`按当前速度，约 ${long(p - now())}后用完`, `at this pace it runs out in about ${long(p - now())}`);
  };
  const old = () => now() - l().at > 30 * 60_000;
  const under = () => (gone() ? say("已重置，使用一次后更新剩余额度", "Has reset. Use it once to update what’s left") : [resets(l()), guess()].filter(Boolean).join(say("，", ", ")));
  const word = () => ({ fine: "", low: say("余量较少", "Getting low"), last: say("即将用完", "Almost gone"), out: "" })[how()];
  return (
    <View role="group" accessibilityLabel={[`${l().who} ${window(l().minutes)}`, gone() ? "" : rest(l()), word(), under()].filter(Boolean).join(say("，", ", "))} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 14, color: props.ink.text }}>{`${l().who} ${window(l().minutes)}`}</Text>
        <If when={word()}><Text style={{ fontSize: 12, fontWeight: 600, color: props.ink.text }}>{word()}</Text></If>
        <If when={!gone()}><Text style={{ fontSize: 14, fontWeight: 600, color: props.ink.text }}>{rest(l())}</Text></If>
      </View>
      <View style={{ height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: fade(props.ink.text, 0.12) }}>
        <View style={{ height: 6, borderRadius: 3, width: `${gone() ? 0 : Math.min(100, Math.max(1, l().used))}%`, backgroundColor: color() }} />
      </View>
      <Text style={{ fontSize: 12, lineHeight: 17, color: props.ink.sub }}>{`${under()}${old() && !gone() ? say(`。数据截至 ${stamp(l().at)}`, `. As of ${stamp(l().at)}`) : ""}`}</Text>
    </View>
  );
}
