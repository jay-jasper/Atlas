//! 画在屏幕上的：提示、压暗、光圈、参考框、画笔、量距离、取色、按键显示、快捷键单子、提词窗、小图窗、网页壁纸。
//! 对应 `app/senses` 里的 Dimming、Glowing、Guiding、Drawing、Measuring、Picking、Typing、ShortcutHints、Prompt*、Relabel、Walls。

mod aim;
mod captions;
mod cheat;
pub(super) mod desk;
mod draw;
mod ears;
mod film;
mod frozen;
mod hint;
pub(super) mod ink;
mod light;
mod mark;
mod mic;
mod picture;
mod prompt;
mod scroll;
mod typed;
mod wall;

use super::{Job, once, staging, stays};

pub const JOBS: &[Job] = &[
    once("overlay.hint", hint::hint),
    stays("overlay.dim", light::dim),
    stays("overlay.pointer", light::pointer),
    stays("overlay.shortcuts", cheat::open),
    once("elements.shortcuts", cheat::shortcuts),
    once("elements.pressShortcut", cheat::press_shortcut),
    stays("system.stage", staging::open),
    once("system.unstage", staging::close),
    once("system.stageReady", staging::ready),
    stays("overlay.prompter", prompt::open),
    stays("overlay.captions", captions::open),
    stays("overlay.picture", picture::open),
    stays("overlay.wall", wall::open),
    stays("input.show", typed::show),
    stays("overlay.draw", draw::draw),
    stays("screen.zoom", draw::zoom),
    stays("screen.guides", light::guides),
    once("screen.measure", frozen::measure),
    once("screen.pickColor", frozen::color),
    once("screen.pick", frozen::pick),
    once("screen.shot", aim::shot),
    stays("screen.scroll", scroll::scroll),
    stays("screen.record", film::record),
    stays("screen.recover", film::recover),
];
