// 界面文字。文案按 Mac 写，别的系统在这里换叫法。
import { t as translate } from "nsh/i18n";
import { words } from "../../sdk/src/words";

const plain = translate as (key: string, options?: object) => string;
export const t = ((key: string, options?: object) => words(plain(key, options))) as typeof translate;
export { words };
