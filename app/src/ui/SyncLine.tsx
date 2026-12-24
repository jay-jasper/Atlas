// 设置窗口里的同步文件夹：选文件夹、设密码、看上次什么时候同步的。
import { Tools } from "atlas-native";
import { cleanup, signal, View } from "nsh";
import { Input } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { t } from "nsh/i18n";
import { windowColors } from "../state";
import { Button, Line } from "./parts";

interface Status {
  folder: string;
  last: number | null;
  error: string | null;
}

const KNOWN = ["password", "folder", "header", "newer", "notReady"] as const;
const reason = (error: string) => {
  const known = KNOWN.find((name) => error.includes(`sync:${name}`));
  return known ? t(`sync.${known}`) : t("sync.failed", { reason: error });
};

const ago = (at: number) => {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return t("sync.now");
  return minutes < 60 ? t("sync.minutes", { count: minutes }) : t("sync.hours", { count: Math.floor(minutes / 60) });
};

export function SyncLine() {
  const status = signal<Status | null>(null, { equals: false });
  const refresh = async () => status.set((await Tools.syncStatus()) as unknown as Status | null);
  void refresh();
  const timer = setInterval(() => void refresh(), 2000);
  cleanup(() => clearInterval(timer));
  /** 选好了、还没给密码的文件夹。 */
  const chosen = signal<string | null>(null);
  const password = signal("");
  const wrong = signal("");
  const busy = signal(false);

  const choose = async () => {
    const folder = await FileDialog.openFolder({ title: t("sync.choose") });
    if (folder) ask(folder);
  };
  const ask = (folder: string) => {
    chosen.set(folder);
    password.set("");
    wrong.set("");
  };
  const begin = async (renew: boolean) => {
    const folder = chosen();
    if (!folder || !password() || busy()) return;
    busy.set(true);
    try {
      await Tools.syncStart(folder, password(), renew);
      chosen.set(null);
      password.set("");
      await refresh();
    } catch (error) {
      wrong.set((error as Error).message);
    } finally {
      busy.set(false);
    }
  };
  const stop = () => {
    Tools.syncStop();
    void refresh();
  };
  const note = () => {
    const now = status();
    if (!now) return t("sync.about");
    if (now.error) return `${now.folder}\n${reason(now.error)}`;
    return `${now.folder}\n${now.last ? t("sync.last", { ago: ago(now.last) }) : t("sync.waiting")}`;
  };
  return (
    <View style={{ gap: 8 }}>
      <Line colors={windowColors()} title={t("sync.title")} note={note()}>
        <If when={status()?.error?.includes("sync:password")}>
          <Button colors={windowColors()} title={t("sync.again")} onPress={() => ask(status()!.folder)} />
        </If>
        <Button colors={windowColors()} title={t(status() ? "sync.change" : "sync.choose")} onPress={() => void choose()} />
        <If when={status()}><Button colors={windowColors()} title={t("sync.stop")} onPress={stop} /></If>
      </Line>
      <If when={chosen()}>
        {(folder) => (
          <Line
            colors={windowColors()}
            title={t(Tools.syncUsed(folder()) ? "sync.enter" : "sync.set")}
            note={wrong() ? `${reason(wrong())}${wrong().includes("sync:password") ? `\n${t("sync.renewNote")}` : ""}` : `${folder()}\n${t("sync.forgotten")}`}
          >
            <Input
              masked
              accessibilityLabel={t("sync.passwordLabel")}
              value={password()}
              onChange={({ value }) => password.set(value)}
              onSubmit={() => void begin(false)}
              style={{ width: 180, height: 30, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: windowColors().text, backgroundColor: windowColors().shore }}
            />
            <If when={wrong().includes("sync:password")}>
              <Button colors={windowColors()} title={t("sync.renew")} onPress={() => void begin(true)} />
            </If>
            <Button colors={windowColors()} title={t("sync.start")} onPress={() => void begin(false)} />
            <Button colors={windowColors()} title={t("card.cancel")} onPress={() => chosen.set(null)} />
          </Line>
        )}
      </If>
    </View>
  );
}
