// 一条记录画成什么样，搜索面板和三种窗口共用。
import { clipboard, colors, say } from "atlas-sdk";
import { Image, resource, Scroll, Text, View } from "nsh";
import fileIcon from "./assets/kind-file.svg";
import imageIcon from "./assets/kind-image.svg";
import linkIcon from "./assets/kind-link.svg";
import textIcon from "./assets/kind-text.svg";
import { ago, bytes, type Filter, fullText, type Item, type Kind, type When } from "./history";
import { shown } from "./secret";

export const KIND_NAMES: Record<Filter, () => string> = {
  all: () => say("全部", "All"), pinned: () => say("置顶", "Pinned"), text: () => say("文字", "Text"), link: () => say("链接", "Links"), color: () => say("颜色", "Colors"),
  image: () => say("图片", "Images"), file: () => say("文件", "Files"),
};
export const WHEN_NAMES: Record<When, () => string> = {
  today: () => say("今天", "Today"), week: () => say("最近 7 天", "Last 7 days"), month: () => say("最近 30 天", "Last 30 days"), older: () => say("更早", "Older"),
};
export const titleOf = (item: Item) => {
  if (item.name) return item.name;
  if (item.kind === "image") return say(`图片 ${item.width ?? "?"} × ${item.height ?? "?"}`, `Image ${item.width ?? "?"} × ${item.height ?? "?"}`);
  if (item.kind === "file") {
    const names = item.text.split("\n").map((path) => path.split("/").pop() ?? path);
    return names.length > 1 ? say(`${names[0]} 等 ${names.length} 个文件`, `${names[0]} and ${names.length - 1} more`) : names[0]!;
  }
  return shown(item.id, item.text).trim().replace(/\s+/g, " ");
};
export const hasText = (item: Item) => item.kind !== "image" && item.kind !== "file";

/** 能给小图的：图片，和文件的第一页或者图标。 */
export const seen = (item: Item) => item.kind === "image" || item.kind === "file";

const thumbnails = new Map<string, string>();
/** 最长边 `size` 个像素的小图。 */
export async function thumbnail(id: string, size = 56): Promise<string | null> {
  const key = `${id} ${size}`;
  const found = thumbnails.get(key) ?? (await clipboard.image(id, size));
  if (found) thumbnails.set(key, found);
  if (thumbnails.size > 120) thumbnails.delete(thumbnails.keys().next().value!);
  return found;
}
const KIND_ICONS = { text: textIcon, link: linkIcon, image: imageIcon, file: fileIcon };
/** 一类记录的线条图标。 */
export const KindIcon = (props: { kind: Exclude<Kind, "color">; color?: string }) =>
  <Image src={KIND_ICONS[props.kind]} style={{ width: 20, height: 20, tintColor: props.color ?? colors().sub }} />;

export function Icon(props: { item: Item }) {
  const { item } = props;
  if (item.kind === "color") return <View style={{ width: 28, height: 28, borderRadius: 7, borderWidth: 1, borderColor: colors().selected, backgroundColor: item.text.trim() }} />;
  const picture = resource(async () => {
    if (!seen(item)) return null;
    // 文件的小图拿不到就还是线条图标，不算出错
    return thumbnail(item.id).catch(() => null);
  });
  const kind = item.kind;
  return (
    <View style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}>
      <If when={picture()} else={<KindIcon kind={kind} />}>
        {(src) => <Image src={src()} style={{ width: 28, height: 28, borderRadius: 5, objectFit: kind === "file" ? "contain" : "cover" }} />}
      </If>
    </View>
  );
}

const SHOWN = 20_000;
export function Preview(props: { item: Item }) {
  const { item } = props;
  // 图片是认出来的字
  const text = resource(() => (item.kind === "file" ? "" : fullText(item.id)));
  const picture = resource(() => (seen(item) ? clipboard.image(item.id, 1200).catch(() => null) : null));
  const files = resource(() => (item.kind === "file" ? clipboard.files(item.id) : []));
  const facts = () => {
    const length = text()?.length ?? 0;
    const size = hasText(item) ? say(`${length} 个字符`, `${length} characters`) : bytes(item.size);
    return [item.pinned ? say("置顶", "Pinned") : "", item.sourceName, ago(item.at), size].filter(Boolean).join("，");
  };
  return (
    <View style={{ flex: 1, gap: 12 }}>
      <Scroll style={{ flex: 1 }}>
        <If when={item.kind === "color"}>
          <View style={{ height: 120, marginBottom: 12, borderRadius: 12, borderWidth: 1, borderColor: colors().selected, backgroundColor: item.text.trim() }} />
        </If>
        <If when={picture()}>{(src) => <Image src={src()} style={{ width: 388, height: item.kind === "file" ? 200 : 300, objectFit: "scale-down" }} />}</If>
        <Each of={files() ?? []} key={(f) => f.path}>
          {(file) => (
            <View style={{ paddingVertical: 4 }}>
              <Text style={{ fontSize: 13, color: colors().text }}>{file().path}</Text>
              <If when={!file().exists}><Text style={{ fontSize: 12, color: colors().sub }}>{say("原文件已不存在", "The file is gone")}</Text></If>
            </View>
          )}
        </Each>
        <Text style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{shown(item.id, (text() ?? "").slice(0, SHOWN))}</Text>
      </Scroll>
      <Text style={{ numberOfLines: 1, fontSize: 12, color: colors().sub }}>{facts()}</Text>
    </View>
  );
}
