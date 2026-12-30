// 展开以后的字：变量填进去的画成浅色小块，光标停的地方画一竖。
import { accent, fade } from "atlas-sdk";
import { Text } from "nsh";
import { glance, type Piece } from "./preview";
import type { Snippet } from "./store";
import { toShown } from "./tokens";
import { sample } from "./TryBox";

export function Pieces(props: { of: Piece[] }) {
  return (
    <Each of={props.of} key="index">
      {(piece) => {
        // 列表会拿旧的行接着用，底色和边距每次都要写明，不然上一条的小块会留下来
        const chip = () => piece().kind !== "plain" && piece().kind !== "cursor";
        return (
          <If when={piece().kind === "cursor"} else={<Text style={{ borderRadius: 4, paddingHorizontal: chip() ? 3 : 0, backgroundColor: chip() ? fade(accent(), 0.16) : "transparent" }}>{piece().text}</Text>}>
            <Text style={{ color: accent() }}>▏</Text>
          </If>
        );
      }}
    </Each>
  );
}

/** 一条片段会变成什么。互相套成圈的算不出来，写变量的名字。 */
export function piecesOf(s: Pick<Snippet, "body" | "rich">): Piece[] {
  try {
    return sample({ body: s.body, rich: s.rich === 1 }).pieces;
  } catch {
    return [{ kind: "plain", text: toShown(s.body) }];
  }
}
export const glimpse = (s: Pick<Snippet, "body" | "rich">) => glance(s.body, (body) => piecesOf({ body, rich: s.rich }));
