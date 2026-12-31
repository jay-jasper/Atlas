//! 一个文件夹是哪个应用的：拿装着的应用的编号和名字去对。
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

use objc2_foundation::{NSDictionary, NSFileManager, NSString};

/// 名字对不上装着的应用，但看得出是谁的。
const MAKERS: [(&str, &str); 9] = [("google", "Google Chrome"), ("bravesoftware", "Brave"), ("firefox", "Firefox"), ("mozilla", "Firefox"), ("microsoft edge", "Microsoft Edge"), ("code", "VS Code"), ("microsoft", "Microsoft"), ("adobe", "Adobe"), ("arc", "Arc")];

#[derive(Default)]
pub struct Owners {
    ids: HashMap<String, String>,
    titles: HashMap<String, String>,
}
impl Owners {
    pub fn here(home: &Path) -> Self {
        Self::among(&["/Applications".into(), "/Applications/Utilities".into(), home.join("Applications")])
    }
    fn among(folders: &[PathBuf]) -> Self {
        let inside = |folder: &Path| fs::read_dir(folder).into_iter().flatten().flatten().map(|one| one.path()).collect::<Vec<_>>();
        let is_app = |path: &Path| path.extension().is_some_and(|end| end == "app");
        let mut all = Self::default();
        // 有的应用放在自己的文件夹里
        for path in folders.iter().flat_map(|folder| inside(folder)).flat_map(|path| if is_app(&path) { vec![path] } else { inside(&path).into_iter().filter(|path| is_app(path)).collect() }) {
            objc2::rc::autoreleasepool(|_| all.add(&path));
        }
        all
    }
    fn add(&mut self, path: &Path) {
        let file = NSString::from_str(&path.join("Contents/Info.plist").to_string_lossy());
        // SAFETY: 属性表的键都是字符串，值在用以前看是不是字符串
        #[allow(deprecated)]
        let Some(info) = (unsafe { NSDictionary::<NSString, objc2::runtime::AnyObject>::dictionaryWithContentsOfFile(&file) }) else { return };
        let text = |key: &str| Some(info.objectForKey(&NSString::from_str(key))?.downcast_ref::<NSString>()?.to_string());
        let title = NSFileManager::defaultManager().displayNameAtPath(&NSString::from_str(&path.to_string_lossy())).to_string().trim_end_matches(".app").to_owned();
        if let Some(id) = text("CFBundleIdentifier") {
            self.ids.insert(id.to_lowercase(), title.clone());
        }
        for name in [Some(title.clone()), path.file_stem().map(|name| name.to_string_lossy().into_owned()), text("CFBundleName")].into_iter().flatten().filter(|name| name.chars().count() > 2) {
            self.titles.insert(name.to_lowercase(), title.clone());
        }
    }
    /// 系统自己的写 `macOS`；认不出是空的。
    pub fn of(&self, folder: &str) -> Option<String> {
        let low = folder.to_lowercase();
        let low = low.strip_prefix('.').unwrap_or(&low);
        let maker = || MAKERS.iter().find(|(name, _)| *name == low).map(|(_, title)| (*title).to_owned());
        // 共用的文件夹前面带着开发者编号或 group.，扩展的后面多一截
        let near = || self.ids.iter().find(|(id, _)| low.starts_with(&format!("{id}.")) || low.ends_with(&format!(".{id}")) || low.contains(&format!(".{id}."))).map(|(_, title)| title.clone());
        self.ids.get(low).or_else(|| self.titles.get(low)).cloned().or_else(maker).or_else(near).or_else(|| (low.starts_with("com.apple.") || low.contains(".com.apple.")).then(|| "macOS".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::scratch;

    #[test]
    fn knows_whose_folder_it_is() {
        let (_keep, base) = scratch("owners");
        let app = base.join("一套/Paint.app/Contents");
        fs::create_dir_all(&app).unwrap();
        fs::write(app.join("Info.plist"), "<plist version=\"1.0\"><dict><key>CFBundleIdentifier</key><string>com.Sample.paint</string><key>CFBundleName</key><string>画图板</string></dict></plist>").unwrap();
        let all = Owners::among(&[base]);
        for name in ["com.sample.paint", "Paint", "画图板", "group.com.sample.paint", "ABC123.com.sample.paint.share", ".paint"] {
            assert_eq!(all.of(name).as_deref(), Some("Paint"), "{name}");
        }
        assert_eq!((all.of("com.apple.bird"), all.of("Google"), all.of("Mystery")), (Some("macOS".into()), Some("Google Chrome".into()), None));
    }
}
