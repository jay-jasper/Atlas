// Atlas 自己更新：查到就下载，退出时换上。不打断用户，想马上用新版可以自己点重启。
import { signal } from "nsh";
import { checkForUpdate, downloadUpdate, installAndRestart, installOnQuit } from "nsh/updater";

export type UpdateState = "idle" | "checking" | "latest" | "loading" | "ready" | "manual" | "failed";

const state = signal<UpdateState>("idle");
const found = signal<{ version: string; url: string } | null>(null);
export const updateState = () => state();
export const newVersion = () => found()?.version ?? "";
/** 自己换不了的（例如放在没有写入权限的文件夹里），给下载地址。 */
export const updateUrl = () => found()?.url ?? "";

export async function lookForUpdate(): Promise<void> {
  if (["checking", "loading", "ready"].includes(state())) return;
  state.set("checking");
  try {
    const update = await checkForUpdate();
    if (!update) return state.set("latest");
    found.set({ version: update.version, url: update.url });
    if (!update.canInstall) return state.set("manual");
    state.set("loading");
    await downloadUpdate();
    await installOnQuit();
    state.set("ready");
  } catch (error) {
    console.warn(`更新 Atlas：${String(error)}`);
    state.set("failed");
  }
}

export const restartToUpdate = () => installAndRestart();
