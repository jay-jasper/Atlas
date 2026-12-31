//! 一个文件夹是哪个应用的。Windows 上还不认，都说不知道。
use std::path::Path;

#[derive(Default)]
pub struct Owners;
impl Owners {
    pub fn here(_: &Path) -> Self {
        Self
    }
    pub fn of(&self, _: &str) -> Option<String> {
        None
    }
}
