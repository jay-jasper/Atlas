// 备份页：导出、导入、自动留的几份、恢复默认。
import { readFile, writeFile } from "fs/promises";
import { signal } from "nsh";
import { FileDialog } from "nsh/desktop";
import { type Backup, backups, isForeign, read, resetAll, restore, take } from "../backup";
import { pageColors } from "../state";
import { t } from "../text";
import { Button, Line } from "./parts";
import { Sure } from "./Pref";
import { Section } from "./Settings";

const FILTERS = [{ name: "Atlas", extensions: ["json"] }];
const dateOf = (at: number) => new Date(at).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function Backups() {
  const c = pageColors;
  const said = signal("");
  const wrong = signal("");
  const opened = signal<Backup | null>(null);
  const save = async () => {
    said.set("");
    const path = await FileDialog.saveFile({ fileName: `Atlas ${new Date().toISOString().slice(0, 10)}.json`, filters: FILTERS });
    if (!path) return;
    try {
      await writeFile(path, JSON.stringify(await take(), null, 2));
      said.set(t("backup.saved"));
    } catch (error) {
      said.set(t("backup.failed", { reason: (error as Error).message }));
    }
  };
  const open = async () => {
    wrong.set("");
    const path = await FileDialog.openFile({ filters: FILTERS });
    if (!path) return;
    const found = await readFile(path, "utf8").then(read, () => null);
    opened.set(found);
    if (!found) wrong.set(t("backup.wrong"));
  };
  return (
    <>
      <Section>
        <Line colors={c()} find="backup.export" title={t("backup.export")} note={said() || t("backup.exportNote")}>
          <Button colors={c()} title={t("backup.save")} onPress={() => void save()} />
        </Line>
        <Line colors={c()} find="backup.import" title={t("backup.import")} note={wrong() || (opened() ? t(isForeign(opened()!) ? "backup.foreign" : "backup.from", { date: dateOf(opened()!.at) }) : t("backup.importNote"))}>
          <Button colors={c()} title={t("backup.choose")} onPress={() => void open()} />
          <If when={opened()}>{(one) => <Button colors={c()} primary title={t("backup.use")} onPress={() => void restore(one())} />}</If>
        </Line>
      </Section>
      <Section title={t("backup.recent")}>
        <Each of={backups()} key={(one) => one.at}>
          {(one) => (
            <Line colors={c()} title={dateOf(one().at)}>
              <Sure title={t("backup.back")} label={`${t("backup.back")}，${dateOf(one().at)}`} ask={t("backup.sure")} run={() => restore(one())} />
            </Line>
          )}
        </Each>
        <If when={!backups().length}><Line colors={c()} title={t("backup.none")} /></If>
      </Section>
      <Section>
        <Line colors={c()} find="backup.reset" title={t("backup.reset")} note={t("backup.resetNote")}>
          <Sure title={t("home.reset")} label={t("backup.reset")} ask={t("backup.resetSure")} run={() => resetAll()} />
        </Line>
      </Section>
    </>
  );
}
