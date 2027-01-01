// AI 的回答，按 Markdown 排。面板和大窗口共用，颜色由它们给。
import { openLink, perform } from "atlas-sdk";
import { TextView } from "nsh/base";

export function Reply(props: { text: string; live: boolean; ink: { text: string; land: string } }) {
  return (
    <TextView
      markdown={props.text}
      options={{ streaming: props.live, html: false }}
      selectable
      styles={{
        root: { fontSize: 14, lineHeight: 21, color: props.ink.text }, heading: { fontWeight: 600, color: props.ink.text }, link: { color: props.ink.text, textDecorationLine: "underline" },
        codeBlock: { backgroundColor: props.ink.land, borderRadius: 8, padding: 10, fontSize: 12 }, code: { fontFamily: "Menlo, ui-monospace", fontSize: 12.5 },
      }}
      onLinkPress={({ url }) => void perform(() => openLink(url))}
    />
  );
}
