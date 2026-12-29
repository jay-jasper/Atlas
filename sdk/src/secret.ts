// 像密钥的内容打码显示。只认写法固定的几种，宁可漏掉，也不把普通文字盖住。
const DOTS = "••••••••";
/** 每条第一组是留着给人认的开头，后面的盖住。 */
const KEYS: RegExp[] = [
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\b(gh[pousr]_|npm_|hf_)[A-Za-z0-9]{30,}/g,
  /\b(github_pat_|glpat-)[\w-]{20,}/g,
  /\b(sk-(?:[a-z]+-)?)(?=[\w-]*\d)(?=[\w-]*[A-Z])[\w-]{20,}/g,
  /\b((?:sk|rk|pk)_(?:live|test)_)[A-Za-z0-9]{16,}/g,
  /\b(xox[abeoprs]-)[A-Za-z0-9-]{10,}/g,
  /\b(AIza)[\w-]{35}/g,
  /\b(eyJ)[\w-]{10,}\.eyJ[\w-]{10,}(?:\.[\w-]*)?/g,
  // 网址里的密码
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+(?=@)/gi,
  // 配置文件里的一行。值要又有字母又有数字，后面不能接着别的，免得把代码当成密钥；网址里的参数不算
  /((?:^|[^?&\w-])[\w-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|密码|密钥)["']?\s*[:=：]\s*["']?)(?=[\w+/=.-]*\d)(?=[\w+/=.-]*[A-Za-z])[\w+/=-]{16,}(?=["';,\s]|$)/gi,
];
export const mask = (text: string) => KEYS.reduce((all, key) => all.replace(key, (_, head: string) => head + DOTS), text);
export const isSecret = (text: string) => mask(text) !== text;
