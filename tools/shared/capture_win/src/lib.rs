//! 截图和录屏在 Windows 上公用的。几何、标注、认字的排版、拼接、存文件、镜头怎么走，这些只算数的两边都编，在 Mac 上真的测；
//! 抓屏、画界面、编码在 `win/`，没在真机上跑过。Mac 上用的是 `tools/shared/capture`、`tools/shared/film` 里的 Swift。

pub mod bar;
pub mod bench;
pub mod collage;
pub mod dress;
pub mod editor;
pub mod film;
pub mod geo;
pub mod join;
pub mod marks;
pub mod notes;
pub mod pixels;
pub mod shots;
#[cfg(windows)]
pub mod win;
pub mod words;
