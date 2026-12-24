// 提示条：面板关了以后，在屏幕下方说一句话。不抢焦点。
import { signal, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "nsh/i18n";
import { colors } from "../state";
import { Button } from "./parts";
import { activeArea } from "./place";

const DONE_MS = 2000;
const FAILED_MS = 8000;
const SIZE = { width: 560, height: 56 };

export interface ToastButton {
  title: string;
  run: () => void;
}

const message = signal("");
const button = signal<ToastButton | null>(null);
/** 正在做的事，做完才消失。 */
let working = false;
let toastWindow: WindowRef | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let stay = DONE_MS;

const hideLater = () => {
  clearTimeout(timer);
  if (!working) timer = setTimeout(() => toastWindow?.hide(), stay);
};

/** 写正在做什么；`null` 是做完了。 */
export function progress(text: string | null, cancel?: () => void): void {
  if (text !== null) {
    working = true;
    show(text, cancel ? { title: t("card.cancel"), run: cancel } : null);
  } else if (working) {
    working = false;
    toastWindow?.hide();
  }
}

export function notify(text: string, failed = false, action: ToastButton | null = null): void {
  working = false;
  stay = failed ? FAILED_MS : DONE_MS;
  show(text, action);
}

function show(text: string, action: ToastButton | null): void {
  message.set(text);
  button.set(action);
  toastWindow ??= Window.open(() => <Toast />, {
    id: "toast", kind: "popup", focusable: false, activate: false, closeOnBlur: false, closeOnEscape: false,
    transparent: true, shadow: false, defaultSize: SIZE,
  });
  const area = activeArea();
  if (area) {
    toastWindow.setBounds({
      origin: { x: area.origin.x + (area.size.width - SIZE.width) / 2, y: area.origin.y + area.size.height - SIZE.height - 40 },
      size: SIZE,
    });
  }
  toastWindow.show();
  hideLater();
}

function Toast() {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <View
        role="status"
        onMouseEnter={() => clearTimeout(timer)}
        onMouseLeave={hideLater}
        style={{ maxWidth: SIZE.width, paddingHorizontal: 20, paddingVertical: button() ? 7 : 12, borderRadius: 14, flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors().panel, borderWidth: 1, borderColor: colors().selected }}
      >
        <Text style={{ numberOfLines: 1, flexShrink: 1, fontSize: 13, color: colors().text }}>{message()}</Text>
        <If when={button()}>
          {(action) => (
            <Button
              colors={colors()}
              title={action().title}
              onPress={() => {
                working = false;
                toastWindow?.hide();
                action().run();
              }}
            />
          )}
        </If>
      </View>
    </View>
  );
}
