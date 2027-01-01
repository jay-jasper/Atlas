// 让用户用浏览器登录网站，不用自己去找密钥来贴。令牌只放在 Atlas 里，工具拿名字去用，写法和 `secrets` 存的一样。
import { secrets } from "./net";
import { type Job, job } from "./job";

export interface SignInOptions {
  /** 在网站那边登记应用得到的编号，和它给的“密钥”。桌面应用的密钥藏不住，网站要才写。 */
  client: string;
  clientSecret?: string;
  /** 让用户登录、同意的网页。 */
  authorize?: string;
  /** 换令牌的网址。它的主机要写在清单的 `network:` 里。 */
  token: string;
  /** 网站支持“输一串码”的写这个，`authorize` 就不用写。要码的网址，主机也要在清单里。 */
  device?: string;
  scopes?: string[];
  /** 令牌能发给哪些主机，例如 `https://api.github.com`。别的主机一律不给。 */
  for: string | string[];
  /** 网站另外要的几项，例如 `{ access_type: "offline" }`。 */
  params?: Record<string, string>;
  /** 网站只认登记过的地址时写，例如 `http://localhost:47653/callback`；不写就临时开一个端口。只能是这台电脑。 */
  redirect?: string;
  /** 走“输一串码”时：把 `code` 给用户看，再让他打开 `page` 去填。 */
  onCode?: (shown: { code: string; page: string }) => void;
}
export const signIn = {
  /**
   * 开始登录，等用户在浏览器里弄完，最多五分钟；`stop()` 不等了。`scope` 是网站说给了哪些权限。只有用户刚用过这个工具才行。
   * 没成的 `detail`：`signIn.refused` 用户没同意，`signIn.late` 等太久，`signIn.port` 端口被占了，`signIn.lost` 网站没给令牌。
   * 以后发请求这样写：`headers: { Authorization: { secret: name, before: "Bearer " } }`。快过期时 Atlas 自己换新；换不了的抛 `denied`、`detail` 是 `signIn`，要重新登录。
   */
  start(name: string, { token, onCode, ...options }: SignInOptions): Job<{ scope: string | null }> {
    return job<{ scope: string | null }>("net.signIn", { name, url: token, ...options }, { onSay: (said) => onCode?.(said as { code: string; page: string }) });
  },
  /** 登录过没有。 */
  has: (name: string) => secrets.has(name),
  /** 退出：把令牌删掉。网站那边的授权要用户自己去取消。 */
  end: (name: string) => secrets.remove(name),
};
