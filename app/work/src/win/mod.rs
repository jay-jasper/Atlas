//! Mac 上归 `app/senses` 的，Windows 上做得到的在这里做。函数名、数据的写法和 Swift 那边一样，工具不用分开写。
//! 加一个：写进自己那个文件的 `JOBS`，再写进 `ext/atlas-native/src/tools/works.rs` 的 `ON_WINDOWS`。

mod apps_rules;
mod camera;
mod camera_rules;
mod clean;
mod clean_rules;
mod context;
mod context_rules;
mod draw;
mod film;
mod front;
mod gadgets;
mod gauge;
mod image;
mod image_rules;
mod installed;
mod keys;
mod keys_rules;
mod language;
mod language_rules;
mod line;
mod links;
mod links_hand;
mod links_rules;
mod lock;
mod making;
mod media;
mod media_rules;
mod menu_keys;
mod menus;
mod menus_rules;
mod monitor_rules;
mod mouse;
mod mouse_rules;
mod movie_rules;
mod paint;
mod panes;
mod pdf;
mod pdf_rules;
mod playing;
mod pointer;
mod programs;
mod reach;
mod running;
mod screen;
mod screen_rules;
mod shelf;
mod shelf_carry;
mod shelf_rules;
mod shelf_share;
mod sound;
mod sound_devices;
mod sound_hear;
mod sound_mixer;
mod sound_play;
mod sound_record;
mod sound_rules;
mod sound_tape_rules;
mod sources;
mod switcher;
mod switcher_rules;
mod system;
mod system_pages_rules;
mod system_rules;
mod terminals;
mod vision;
mod vision_rules;
mod who;

use serde_json::Value;

use crate::{Done, Work};

pub struct Job {
    pub name: &'static str,
    /// 一直听的：到 `work.stopped()` 才返回。不占“同时最多做几件”的名额。
    pub stays: bool,
    pub run: fn(&Value, &Work) -> Done,
}
/// 做一次。
#[allow(dead_code)]
pub const fn once(name: &'static str, run: fn(&Value, &Work) -> Done) -> Job {
    Job { name, stays: false, run }
}
/// 一直听。
#[allow(dead_code)]
pub const fn stays(name: &'static str, run: fn(&Value, &Work) -> Done) -> Job {
    Job { name, stays: true, run }
}

const ALL: &[&[Job]] = &[system::JOBS, gadgets::JOBS, gauge::JOBS, installed::JOBS, links::JOBS, programs::JOBS, reach::JOBS, running::JOBS, terminals::JOBS, camera::JOBS, image::JOBS, language::JOBS, media::JOBS, pdf::JOBS, playing::JOBS, vision::JOBS, screen::JOBS, keys::JOBS, sources::JOBS, mouse::JOBS, lock::JOBS, panes::JOBS, switcher::JOBS, menus::JOBS, sound_devices::JOBS, sound_hear::JOBS, sound_mixer::JOBS, sound_play::JOBS, sound_record::JOBS, clean::JOBS, context::JOBS, shelf::JOBS];

/// 另开一个做的在哪里排队。`PEEKS` 是等着看的小活，不排在大的后面。
pub fn lane(name: &str) -> Option<&'static making::Lane> {
    static PICTURES: making::Lane = making::Lane::new(3);
    static PAPERS: making::Lane = making::Lane::new(2);
    static FILMS: making::Lane = making::Lane::new(1);
    static PEEKS: making::Lane = making::Lane::new(2);
    Some(match name.split_once('.')? {
        ("pdf" | "media", "info") | ("media", "guess" | "clip") => &PEEKS,
        ("image", _) => &PICTURES,
        ("pdf", _) => &PAPERS,
        ("media", _) => &FILMS,
        _ => return None,
    })
}

pub fn find(name: &str) -> Option<&'static Job> {
    ALL.iter().flat_map(|jobs| jobs.iter()).find(|job| job.name == name)
}
