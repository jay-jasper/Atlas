// 点菜单栏图标开的小窗：封面、歌名、进度和三个按钮。
import { Act, page, say } from "atlas-sdk";
import { cleanup, Image, platform, Text, View } from "nsh";
import { Slide } from "../shared/Controls";
import { clock } from "../shared/units";
import { appName, connect, now, playing, position, press, seek, tick, trouble } from "./player";

/** 系统符号只有 Mac 有，Windows 上写字。 */
const bare = platform.os === "macos";
export function Glance() {
  void connect();
  tick.set(Date.now());
  const timer = setInterval(() => tick.set(Date.now()), 500);
  cleanup(() => clearInterval(timer));
  const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;
  return (
    <View style={{ padding: 14, gap: 12 }}>
      <If when={now()?.title} else={<Text style={{ ...small(), paddingVertical: 14, textAlign: "center" }}>{trouble() || say("没有正在播放的内容。播放歌曲或视频后会显示在这里", "Nothing is playing. Start a song or video and it appears here")}</Text>}>
        <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
          <If when={now()?.cover || now()?.from?.icon}>{(src) => <Image src={src()} accessibilityLabel={say("封面", "Cover")} style={{ width: 64, height: 64, borderRadius: 8 }} />}</If>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 14, lineHeight: 19, fontWeight: 600, numberOfLines: 2, color: page().text }}>{now()?.title ?? ""}</Text>
            <If when={now()?.artist}>{(artist) => <Text style={{ ...small(), numberOfLines: 1 }}>{artist()}</Text>}</If>
            <Text style={{ ...small(), numberOfLines: 1 }}>{say(`来自${now()?.from?.name ? ` ${appName()}` : appName()}`, `From ${appName()}`)}</Text>
          </View>
        </View>
        <If when={now()?.length}>
          {(length) => (
            <View style={{ gap: 2 }}>
              <Slide value={position() / length()} label={say("进度", "Position")} onChange={(v) => seek(v * length())} />
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ ...small(), fontVariant: ["tabular-nums"] }}>{clock(position())}</Text>
                <Text style={{ ...small(), fontVariant: ["tabular-nums"] }}>{clock(length())}</Text>
              </View>
            </View>
          )}
        </If>
        <View style={{ flexDirection: "row", gap: 8, justifyContent: "center" }}>
          <Act bare={bare} symbol="backward.fill" title={say("上一首", "Previous track")} onPress={press("previous")} />
          <Act bare={bare} symbol={playing() ? "pause.fill" : "play.fill"} title={playing() ? say("暂停", "Pause") : say("播放", "Play")} onPress={press("toggle")} />
          <Act bare={bare} symbol="forward.fill" title={say("下一首", "Next track")} onPress={press("next")} />
        </View>
      </If>
    </View>
  );
}
