//! 抠出图里的主体，背景透明，裁到刚好。认主体的在 `models/cutout.rs`。Mac 的在 `senses/Seeing.swift`。没在真机上跑过。

use std::fs;

use serde_json::{Value, json};

use super::{Job, image::Picture, image_rules as rules, making::{Com, failed, given}, stays};
use crate::{Done, Work, held, models::{self, cutout as model, fetch, packs}};

fn cutout(data: &Value, work: &Work) -> Done {
    let (path, home) = (given(data, "path")?, models::home(data)?);
    // 没下载过的先问用户，不自己下
    if !model::ready(&home) {
        if data["download"] != true {
            return Err(failed("cutout.download"));
        }
        fetch::fetch(&home, &[&packs::RUNTIME, &packs::CUTOUT], work, &mut |at| work.progress(json!(at)))?;
    }
    let _com = Com::open();
    let picture = Picture::open(&path)?;
    let image = picture.image(None)?;
    if work.stopped() {
        return Err(failed("stopped"));
    }
    let made = model::cutout(&home, image)?;
    if work.stopped() {
        return Err(failed("stopped"));
    }
    let file = rules::png(&made, &picture.along()).ok_or_else(|| failed("notWritten"))?;
    let path = held::fresh(data, "png")?;
    if let Err(error) = fs::write(&path, &file) {
        _ = fs::remove_file(&path);
        return Err(error.into());
    }
    Ok(json!({ "path": path, "kind": "image", "size": file.len(), "width": made.width(), "height": made.height() }))
}

/// 一次要几秒，还可能要下载，不占“同时最多做几件”的名额。几张一起来时在模型那里排队，见 `models::Shelf`。
pub const JOBS: &[Job] = &[stays("image.cutout", cutout)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    #[test]
    fn asks_before_downloading() {
        let (_kept, base) = scratch("win-cutout");
        let path = base.join("图.png");
        image::RgbaImage::new(8, 8).save(&path).unwrap();
        assert_eq!(cutout(&json!({ "path": path, "roots": [base], "held": base.join("held"), "models": base.join("models") }), &idle()), Err(failed("cutout.download")));
        assert!(!base.join("models").exists(), "只是问，什么都不留");
    }
}
