// 每页有哪些设置。主界面的侧栏和搜索面板都从这里找，开关能当场切。
import { signal } from "nsh";
import { glows, inMenuBar, openAtLogin, opensAtLogin, setGlow, showInMenuBar } from "./settings";
import { type FlagName, isFlag, pref, type PrefName, setPref } from "./prefs";
import { t } from "./text";

export const FINDABLE = {
  overview: [], tools: [], store: [],
  general: ["settings.login", "settings.language", "shortcut.open", "pref.screen", "pref.spot", "pref.toastAt", "pref.toastStay", "pref.sounds", "pref.degrees", "pref.currency", "pref.city", "picks.title", "market.auto"],
  launcher: ["launcher.shows", "launcher.height", "launcher.width", "launcher.cards", "launcher.commands", "launcher.sources", "pref.order", "pref.hidden", "files.folders", "launcher.elsewhere", "pref.always", "pref.engine", "pref.care", "pref.pinyin", "pref.learn", "pref.history", "pref.selection", "pref.rows", "pref.density", "pref.side", "pref.preview"],
  keyboard: ["pref.escape", "pref.home", "pref.moves", "pref.keyboard", "pref.twice"],
  shortcuts: ["pref.offerKeys", "shortcut.tools", "alias.title", "shortcut.others"],
  bar: ["settings.menuBar", "pref.barShows", "pref.barQuick", "bar.tools", "bar.others"],
  ai: ["ai.main", "ai.spare", "ai.veil", "pref.askTab", "ai.linked", "ai.more", "ai.byKey", "ai.who", "ai.usage", "ai.door"],
  chains: [],
  widgets: ["widgets.desktop"],
  themes: ["theme.title", "pref.darkTheme", "theme.mine", "pref.accent", "pref.size", "pref.cover", "pref.radius", "pref.font", "pref.texture", "pref.motion"],
  notices: ["notices.tools", "pref.hush", "settings.glow"],
  sync: ["sync.title", "sync.tools"],
  backup: ["backup.export", "backup.import", "backup.recent", "backup.reset"],
  permissions: ["permission.system"],
  advanced: ["advanced.usage", "advanced.cache", "advanced.log", "developer.mode", "developer.folder", "developer.file", "developer.github"],
  about: ["settings.version", "welcome.title"],
} as const satisfies Record<string, readonly string[]>;
export type Page = keyof typeof FINDABLE;
export type Findable = (typeof FINDABLE)[Page][number];
export const PAGE_IDS = Object.keys(FINDABLE) as Page[];

/** 别的叫法，中英文都认：用户记得的常常是别的软件里的说法。写的是意思一样的词，不写沾边的，免得搜别的东西时冒出来。 */
const ALSO: Partial<Record<Page | Findable, string>> = {
  overview: "总览,仪表盘,dashboard,home", tools: "插件,扩展,plugins,extensions,add-ons", store: "插件市场,商店,store,plugin store,extensions store",
  general: "常规,基本设置,preferences,options", launcher: "搜索框,搜索设置,搜索面板,spotlight,search bar", keyboard: "按键,键位,keys", shortcuts: "热键,快捷方式,按键绑定,hotkeys,hot keys,keybindings,key bindings",
  ai: "人工智能,大模型,模型,密钥,artificial intelligence,llm,api key,chatgpt,claude", chains: "工作流,宏,流程,一键执行,workflow,macro,sequence", widgets: "桌面组件,挂件,卡片,desktop widgets",
  themes: "主题,皮肤,配色,界面,theme,skin,style", notices: "提醒,消息,alerts,reminders", sync: "云同步,多台电脑,icloud,cloud", backup: "备份设置,迁移,换电脑,migrate,transfer",
  permissions: "授权,隐私,privacy,access", advanced: "开发者,调试,developer,debug", about: "版本,帮助,help,version",
  "settings.login": "开机启动,开机自启,自启动,自动启动,startup,launch at login,autostart", "settings.menuBar": "状态栏,任务栏图标,托盘,status bar,tray", "bar.tools": "状态栏图标,托盘图标,status bar icons", bar: "状态栏,托盘,任务栏,status bar,tray,menubar", "pref.barQuick": "常用,收藏,favorites", "bar.others": "隐藏的图标,刘海,bartender,ice,hidden icons,notch", "settings.language": "中文,英文,切换语言,locale,chinese,english",
  "shortcut.open": "呼出,唤起,唤醒,启动键,summon,activation,launch key", "pref.screen": "显示器,多屏,副屏,monitor,display", "pref.spot": "窗口位置,居中,window position,center", "pref.toastAt": "通知位置,气泡,toast position", "pref.toastStay": "通知时长,气泡时长,toast duration",
  "pref.sounds": "声音,音效,静音,sound effects,mute", "pref.degrees": "摄氏度,华氏度,celsius,fahrenheit", "pref.currency": "汇率,货币,币种,exchange rate,currency", "pref.city": "时区,位置,time zone,location", "picks.title": "划词,选词,浮动工具条,popup,selection toolbar", "market.auto": "自动升级,插件更新,auto update,upgrade",
  "launcher.shows": "首页,主屏,紧凑模式,home screen,compact mode", "launcher.height": "搜索栏高度,search bar height", "launcher.width": "搜索栏宽度,搜索框宽度,search bar width", "launcher.sources": "搜索范围,搜索结果,search scope,indexing", "pref.order": "排序,结果顺序,ranking,sort order", "pref.hidden": "屏蔽,排除,忽略,黑名单,exclude,ignore,blocklist",
  "files.folders": "文件搜索,搜索目录,索引目录,file search,search scope", "launcher.elsewhere": "备用搜索,网页搜索,fallback,web search", "pref.engine": "谷歌,必应,百度,google,bing,baidu", "pref.care": "模糊搜索,模糊匹配,精确匹配,fuzzy,exact match", "pref.pinyin": "首字母,全拼,chinese input",
  "pref.learn": "智能排序,使用习惯,个性化,personalize,frequency", "pref.history": "搜索历史,历史记录,search history,recent searches", "pref.selection": "选中文字,selected text", "pref.rows": "结果数量,显示几条,number of results", "pref.density": "行距,紧凑,间距,compact,spacing", "pref.preview": "预览窗格,快速查看,preview pane",
  "pref.escape": "退出键,返回键,escape,close", "pref.home": "自动返回,重置,auto reset,pop to root", "pref.moves": "vim,emacs,导航键,navigation keys", "pref.keyboard": "自动切换输入法,英文键盘,input method,keyboard layout", "pref.twice": "双击修饰键,双击 command,double tap,double click",
  "pref.offerKeys": "热键建议,推荐快捷键,suggested hotkeys,recommend shortcuts", "alias.title": "缩写,简称,关键字,keyword,nickname", "ai.main": "默认模型,default model", "ai.byKey": "api key,token,令牌", "ai.usage": "额度,花费,token,cost,quota", "ai.door": "mcp,模型上下文协议,model context protocol,claude code,codex,agent,智能体",
  "theme.title": "主题,皮肤,配色,深色模式,浅色模式,theme,dark mode,light mode", "pref.darkTheme": "夜间模式,暗色,黑暗模式,dark mode,night mode", "theme.mine": "自定义主题,custom theme", "pref.accent": "主题色,高亮色,highlight color", "pref.size": "字号,字体大小,缩放,font size,zoom,scale", "pref.cover": "透明度,毛玻璃,模糊,transparency,blur", "pref.radius": "边角,rounded corners", "pref.font": "字型,typeface", "pref.motion": "动效,减弱动态效果,过渡,reduce motion,transitions",
  "pref.hush": "免打扰,静音,专注模式,do not disturb,dnd,focus", "notices.tools": "通知设置,alerts", "sync.title": "网盘,云盘,dropbox,cloud folder",
  "backup.reset": "重置,还原,恢复出厂,restore defaults,factory reset", "backup.recent": "历史备份,自动备份,automatic backups", "permission.system": "辅助功能,无障碍,accessibility", "advanced.usage": "内存,占用,memory,cpu", "advanced.log": "错误报告,诊断,logs,diagnostics", "developer.mode": "侧载,本地插件,sideload,dev mode", "settings.version": "更新,升级,版本号,check for updates", "welcome.title": "引导,教程,入门,onboarding,tutorial,tour",
};
/** 一页或一项的别的叫法。 */
export const alsoOf = (key: Page | Findable) => ALSO[key]?.split(",") ?? [];
/** 每页都有的词，靠它找到的不用再写出来。 */
export const PLAIN = ["设置", "Settings"];

interface Switch { on: () => boolean; set: (on: boolean) => unknown }
const SWITCHES: Partial<Record<Findable, Switch>> = {
  "settings.login": { on: opensAtLogin, set: openAtLogin },
  "settings.menuBar": { on: inMenuBar, set: showInMenuBar },
  "settings.glow": { on: glows, set: setGlow },
};
const flagOf = (key: string): FlagName | undefined => {
  const name = key.slice(5) as PrefName;
  return key.startsWith("pref.") && isFlag(name) ? name : undefined;
};
/** 只有开和关的，给出怎么切。 */
export function switchOf(key: string): Switch | undefined {
  const flag = flagOf(key);
  return flag ? { on: () => pref(flag), set: (on) => setPref(flag, on) } : SWITCHES[key as Findable];
}

/** 从搜索里点过来，要找的那一项：那一行亮一下，收着的“更多”打开。 */
const sought = signal("");
export const isSought = (key: string) => sought() === key;
export const seek = (key: string) => sought.set(key);

const HEAD = "atlas:";
export const isSetting = (id: string) => id.startsWith(HEAD);
/** `atlas:launcher/pref.rows` 是哪一页的哪一项；光有页名的没有 `key`。 */
export function settingAt(id: string): { page: Page; key: string } {
  const [page = "general", key = ""] = id.slice(HEAD.length).split("/");
  return { page: page as Page, key };
}
/** 一项设置现在叫什么。 */
export function settingTitle(id: string): string {
  const { page, key } = settingAt(id);
  return t((key || `main.${page}`) as Findable);
}
/** 交给搜索的：每页，和每页里的每一项。 */
export const settingNames = () =>
  PAGE_IDS.flatMap((page) => {
    const name = t(`main.${page}`);
    return [
      { id: `${HEAD}${page}`, title: name, alias: "", names: [] as string[], keywords: [...PLAIN, ...alsoOf(page)], tool: "" },
      ...FINDABLE[page].map((key) => ({ id: `${HEAD}${page}/${key}`, title: t(key), alias: "", names: [] as string[], keywords: alsoOf(key), tool: name })),
    ];
  });
