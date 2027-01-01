// Atlas 工具的开发包，对应接口 1.8。
export { ask, AtlasError, call, changeSetting, closePanel, colors, look, type Look, post, say, setProblem, setting, t, toast, why } from "./host";
export {
  beforeLeaving, handleKeys,
  type Action, type Chrome, type Command, type DeskWindow, handleBack, type Input, openCommand, openWindow, perform, searchText, setChrome, setSearchText, tool, Window,
} from "./tool";
export { type Access, clipboard, type Content, type Copied, insert, queue, type Watching } from "./clipboard";
export { db, type Step, type Value } from "./data";
export { type Bundle, type Carried, type CarryOptions, type FileInfo, files, type FileStep, type Finding, openLink, type OpenedFile, type Skimmed, visit } from "./files";
export { Answers, type AnswersProps, Editor, type EditorProps } from "./Answers";
export { addAddress, copyText, type Result, results, type Selected, selection } from "./results";
export { type Notice, notify } from "./notify";
export { type OtherCommand, tools } from "./tools";
export { type Rates, rates } from "./rates";
export { type Activity, activity, type ActivityButton, type Shown } from "./activity";
export type { Job, JobOptions, Showing } from "./job";
export { type Cache, caches, type Cleared, type Copies, type FoundFile, type Level, type Looked, type Looking, type Scanned, type Tidied, type Tree, type TreeState, type Weighed } from "./scan";
export { type AgentKind, type AgentLink, type AgentNote, agents } from "./agents";
export { type MenuAction, type MenuItem, menus, type MenuTarget } from "./menus";
export { type About, type Battery, type Connected, type Hosts, type Port, type Proxy, type ProxyPart, type Sensor, type SettingsPageInfo, type Stage, type StuckVolume, type Switch, system, type Volume } from "./system";
export {
  type AppInfo, apps, type AppUpdate, type DiskImage, type ImageInside, type InstalledApp, type InstalledNow, type Inner, type Leftover, type Leftovers, type Listening, probe, type Process, processes, type Removed, type Removing, type RunningApp, type Signer, type TerminalPlace,
} from "./apps";
export { type GifLook, media, type Noise, type NowPlaying, type Shrink } from "./media";
export { archive, type Packed } from "./archive";
export { type MadePdf, pdf, type PdfOptions } from "./pdf";
export type { MadeFile, MakeOptions } from "./making";
export { browser, type FindPages, type WebPage, type WebPages } from "./browser";
export { messages, type TextCode } from "./messages";
export { allowAddress, type DownloadOptions, type FeedPost, type Filled, net, type NetAnswer, type NetRequest, type Page, type S3Sign, secrets, type UploadOptions } from "./net";
export { type From, type Guides, type Held, image, type ImageMake, type ImageStep, type MadeImage, keep, kept, type Measures, release, screen, type SeenLine, vision } from "./held";
export { camera, type CameraLook } from "./camera";
export { type ButtonDoes, type InApps, input, type InputEvents, type InputSource, type KeyboardOptions, type KeyRule, type Keys, type KeysLook, type Modifier, type MouseOptions, type Refused } from "./input";
export { type Combo, parseKeys, showKeys } from "./keys";
export { type Browser, type LinkRule, type LinkRules, links } from "./links";
export { type Offered, share, type Share, type Shared, type ShareNews } from "./share";
export { sounds } from "./sounds";
export { type AppVolume, audio, type DeviceRules, type HearFrom, type MixedApp, type Recorded, type Recording, type RecordOptions, type SoundDevice, type Track, type Way } from "./audio";
export { type DictateEvents, type DictateLook, type Dictating, type Heard, type HearFile, type Listening as Hearing, type ListenOptions, type SayOptions, speech, type Spoken } from "./speech";
export { language, type TranslateOptions } from "./language";
export { type CaptionLook, captions, type PictureOptions, prompter, type Prompting, type PromptLook, showPicture } from "./strips";
export { type CalendarAccess, type CalendarEvent, type CalendarList, calendar, type EventFields, type EventRepeat, type Reminder, type ReminderFields, reminders } from "./calendar";
export type { BatteryStats, BusyApp, BusyProgram, Gadget, NetCheck, NetSpeed, NetUsage, StatKind, Stats } from "./stats";
export { type Island, type IslandContent, type IslandItem, openIsland, openShelf, type Shelf, type ShelfNews, type ShelfSettings } from "./panels";
export { type AppMenuItem, type AppMenus, elements, type SystemShortcut, type Tray } from "./elements";
export { type Box, type Overlay, overlay, type OverlayOptions, type OverlayPlace, type PointerLook, type ShortcutOptions, Tip, type Wallpaper } from "./overlay";
export { type EnvChange, type EnvFolder, type EnvNow, type EnvVar, type Script, shell, type ShellDone, type ShellOptions } from "./shell";
export { type Ended, program, type Ran, type Running, type RunOptions } from "./program";
export { ai, type AiAnswer, AiError, type AiJob, type AiLink, type AiNow, type AiQuestion, type AiTurn, AiLine, AiTrouble } from "./ai";
export { schedule } from "./schedule";
export { widget, type WidgetRow } from "./widget";
export { type BarColor, type BarContent, type BarIcon, type BarItem, type BarPart, menuBar } from "./menuBar";
export { working } from "./progress";
export { sync, type SyncChange, type SyncItem, type SyncRules } from "./sync";
export { type Triggers, triggers, type TriggerState } from "./text";
export { type Argument, type CustomCommand, commands } from "./commands";
export { type Direction, type Edge, type FrontWindow, type Moved, type OpenWindow, type Place, type Rect, type Snapped, type Snapping, type SomeWindow, type SwitcherOptions, type PanelSkin, type DockOptions, windows } from "./windows";
export { Grid, type GridProps } from "./Grid";
export { List, type ListProps, type PickProps, usePick } from "./List";
export { Floating, type FloatingProps, type Frame, frame } from "./frame";
export { words } from "./words";
export { isSecret, mask } from "./secret";
export { accent, Act, type ActProps, BAR, Desk, DeskBar, fade, inkOn, Nothing, page, SearchBox, type SearchBoxProps, Segments, Sheet, SideHead, SideItem, type SideItemProps, Symbol } from "./Desk";
export { Tune } from "./Tune";
export { AppsSetting, Looks, openInAtlas, openSettings, saveSetting, SettingGroup, SettingRow, SettingsPage, Shortcuts } from "./Settings";
export { Button, Choices, Field, Form, TextField, Toggle, type TextFieldProps } from "./Form";
