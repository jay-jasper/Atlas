// Atlas 工具的开发包，对应接口 1.5。
export { ask, AtlasError, call, changeSetting, closePanel, colors, look, type Look, post, say, setProblem, setting, t, toast } from "./host";
export {
  beforeLeaving, handleKeys,
  type Action, type Chrome, type Command, type DeskWindow, handleBack, type Input, openCommand, openWindow, perform, searchText, setChrome, setSearchText, tool, Window,
} from "./tool";
export { type Access, clipboard, type Content, type Copied, insert, queue, type Watching } from "./clipboard";
export { db, type Step, type Value } from "./data";
export { files, openLink, type OpenedFile } from "./files";
export { Answers, type AnswersProps, Editor, type EditorProps } from "./Answers";
export { addAddress, copyText, type Result, results, type Selected, selection } from "./results";
export { type Notice, notify } from "./notify";
export { type OtherCommand, tools } from "./tools";
export { type Rates, rates } from "./rates";
export { type Activity, activity, type ActivityButton, type Shown } from "./activity";
export { type Ended, program, type Ran, type Running, type RunOptions } from "./program";
export { ai, type AiAnswer, AiError, type AiJob, type AiLink, type AiNow, type AiQuestion, type AiTurn, AiLine, AiTrouble } from "./ai";
export { widget, type WidgetRow } from "./widget";
export { type BarContent, type BarItem, type BarPart, menuBar } from "./menuBar";
export { working } from "./progress";
export { sync, type SyncChange, type SyncItem, type SyncRules } from "./sync";
export { type Triggers, triggers, type TriggerState } from "./text";
export { type Argument, type CustomCommand, commands } from "./commands";
export { type Direction, type Edge, type FrontWindow, type Moved, type OpenWindow, type Place, type Rect, type Snapped, type Snapping, windows } from "./windows";
export { Grid, type GridProps } from "./Grid";
export { List, type ListProps, type PickProps, usePick } from "./List";
export { Floating, type FloatingProps, type Frame, frame } from "./frame";
export { words } from "./words";
export { isSecret, mask } from "./secret";
export { accent, Act, type ActProps, BAR, Desk, DeskBar, fade, inkOn, Nothing, page, SearchBox, type SearchBoxProps, Segments, Sheet, SideHead, SideItem, type SideItemProps, Symbol } from "./Desk";
export { Tune } from "./Tune";
export { AppsSetting, Looks, openInAtlas, openSettings, saveSetting, SettingGroup, SettingRow, SettingsPage, Shortcuts } from "./Settings";
export { Button, Choices, Field, Form, TextField, Toggle, type TextFieldProps } from "./Form";
