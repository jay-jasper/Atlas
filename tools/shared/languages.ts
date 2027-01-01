// 翻译用的语言。名字用它自己的写法。
import { platform } from "nsh";

export const LANGUAGES: { value: string; title: string }[] = [
  { value: "zh-Hans", title: "简体中文" }, { value: "zh-Hant", title: "繁體中文" }, { value: "en", title: "English" }, { value: "ja", title: "日本語" }, { value: "ko", title: "한국어" },
  { value: "fr", title: "Français" }, { value: "de", title: "Deutsch" }, { value: "es", title: "Español" }, { value: "pt", title: "Português" }, { value: "it", title: "Italiano" }, { value: "ru", title: "Русский" },
  { value: "ar", title: "العربية" }, { value: "nl", title: "Nederlands" }, { value: "pl", title: "Polski" }, { value: "tr", title: "Türkçe" }, { value: "uk", title: "Українська" }, { value: "id", title: "Bahasa Indonesia" }, { value: "th", title: "ไทย" }, { value: "vi", title: "Tiếng Việt" }, { value: "hi", title: "हिन्दी" },
];
/** 自带的离线翻译能翻成哪几种。Windows 上的模型只会中英互译，出不来繁体。 */
export const OFFLINE = platform.os === "windows" ? LANGUAGES.filter(({ value }) => ["zh-Hans", "en"].includes(value)) : LANGUAGES;
/** 和能从哪几种翻。 */
export const OFFLINE_FROM = platform.os === "windows" ? LANGUAGES.filter(({ value }) => ["zh-Hans", "zh-Hant", "en"].includes(value)) : LANGUAGES;
