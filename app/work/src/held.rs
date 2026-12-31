//! 替工具拿着的东西：大图、录音不进脚本，只给它一个路径。放在哪由 Atlas 说（`held`），工具停了 Atlas 会清。

use std::{fs, path::PathBuf, sync::atomic::{AtomicU64, Ordering}, time::SystemTime};

use serde_json::{Value, json};

use crate::{Done, Trouble, place::Roots};

/// 新起一个名字，猜不到也不会重。
pub fn fresh(data: &Value, end: &str) -> Result<PathBuf, Trouble> {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let folder = PathBuf::from(data["held"].as_str().ok_or_else(|| Trouble("failed:held".into()))?);
    fs::create_dir_all(&folder)?;
    let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_nanos();
    Ok(folder.join(format!("{now:x}-{:x}-{}.{end}", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed))))
}

/// 在 `beside` 旁边存一份，名字是它的加上 `add`；有同名的加编号，不盖掉别人的。
pub fn keep(data: &Value) -> Done {
    let roots = Roots::of(data);
    let from = roots.whole(data["path"].as_str().unwrap_or_default())?;
    let beside = roots.whole(data["beside"].as_str().unwrap_or_default())?;
    // 只能是名字的一部分，不能绕到别的文件夹
    let add: String = data["add"].as_str().unwrap_or_default().chars().filter(|c| !matches!(c, '/' | '\\' | ':') && !c.is_control()).take(60).collect();
    let end = from.extension().unwrap_or_default().to_string_lossy().into_owned();
    let wanted = beside.with_file_name(format!("{}{add}.{end}", beside.file_stem().unwrap_or_default().to_string_lossy()));
    let draft = tool::temporary(&wanted);
    let done = fs::copy(&from, &draft).map_err(Trouble::from).and_then(|_| Ok(tool::keep(&draft, &wanted)?));
    if done.is_err() {
        _ = fs::remove_file(&draft);
    }
    Ok(json!(done?))
}

/// 长久留着（`kept`）：抄一份进来，返回新的位置，和 `paths` 一一对应。已经在里面的不再抄；有一个没成就都不留。
/// 替它拿着的（`held`）抄好就清掉，不占两份。
pub fn store(data: &Value) -> Done {
    let roots = Roots::of(data);
    let folder = PathBuf::from(data["kept"].as_str().ok_or_else(|| Trouble("failed:kept".into()))?);
    fs::create_dir_all(&folder)?;
    let mut made: Vec<PathBuf> = vec![];
    let mut one = |path: &str| -> Result<PathBuf, Trouble> {
        let from = roots.whole(path)?;
        if from.parent() == Some(&folder) {
            return Ok(from);
        }
        let end = from.extension().unwrap_or_default().to_string_lossy().into_owned();
        let to = fresh(&json!({ "held": folder }), &end)?;
        let draft = tool::temporary(&to);
        made.extend([draft.clone(), to.clone()]);
        fs::copy(&from, &draft).map_err(|error| if error.kind() == std::io::ErrorKind::NotFound { Trouble(format!("gone:{path}")) } else { error.into() })?;
        Ok(tool::keep(&draft, &to)?)
    };
    let done: Result<Vec<_>, _> = data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).map(&mut one).collect();
    if done.is_err() {
        made.iter().for_each(|path| _ = fs::remove_file(path));
    } else {
        release(&json!({ "held": data["held"], "paths": data["paths"] }))?;
    }
    Ok(json!(done?))
}

/// 不用了的先清掉，不等工具停。只清替它拿着的、留着的。
pub fn release(data: &Value) -> Done {
    let folders = ["held", "kept"].map(|name| PathBuf::from(data[name].as_str().unwrap_or_default()));
    for path in data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).map(PathBuf::from) {
        if path.parent().is_some_and(|at| !at.as_os_str().is_empty() && folders.iter().any(|folder| folder == at)) && !path.ends_with("..") {
            _ = fs::remove_file(path);
        }
    }
    Ok(json!(null))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kept_beside_without_covering_anything() {
        let (_kept, base) = crate::tests::scratch("held-keep");
        let (made, photo) = (base.join("held/x.png"), base.join("照片.jpg"));
        fs::create_dir(base.join("held")).unwrap();
        fs::write(&made, "new").unwrap();
        fs::write(&photo, "old").unwrap();
        // 只给了这一个文件，不是整个文件夹
        let ask = |add: &str| keep(&json!({ "path": made, "beside": photo, "add": add, "roots": [base.join("held"), photo] }));
        assert_eq!(ask(" 抠图"), Ok(json!(base.join("照片 抠图.png"))));
        assert_eq!(ask(" 抠图"), Ok(json!(base.join("照片 抠图 2.png"))));
        assert_eq!(ask("/../x"), Ok(json!(base.join("照片..x.png"))));
        assert_eq!(fs::read_to_string(&photo).unwrap(), "old");
        assert!(keep(&json!({ "path": photo, "beside": made, "roots": [photo] })).is_err());
    }
    #[test]
    fn stored_for_good_and_only_its_own_deleted() {
        let (_kept, base) = crate::tests::scratch("held-store");
        let mine = base.join("用户的.PNG");
        fs::write(&mine, "x").unwrap();
        let ask = |paths: &[&PathBuf]| store(&json!({ "kept": base.join("kept"), "paths": paths, "roots": [base] })).map(|all| serde_json::from_value::<Vec<PathBuf>>(all).unwrap());
        let all = ask(&[&mine, &mine]).unwrap();
        assert!(all.len() == 2 && all[0] != all[1] && all.iter().all(|one| one.parent() == Some(&base.join("kept")) && one.extension().unwrap() == "PNG" && one.exists()));
        assert_eq!(ask(&[&all[0]]).unwrap(), all[..1], "已经在里面了");
        // 替它拿着的抄好就清掉，用户自己的不动
        let shot = base.join("held/截图.png");
        fs::create_dir(base.join("held")).unwrap();
        fs::write(&shot, "x").unwrap();
        let moved = store(&json!({ "held": base.join("held"), "kept": base.join("kept"), "paths": [shot, shot, mine], "roots": [base] })).unwrap();
        assert!(moved.as_array().unwrap().len() == 3 && !shot.exists() && mine.exists());
        release(&json!({ "kept": base.join("kept"), "paths": moved })).unwrap();
        // 有一个没了：前面抄好的也不留
        assert!(ask(&[&mine, &base.join("没有.png")]).unwrap_err().0.starts_with("gone:"));
        assert_eq!(fs::read_dir(base.join("kept")).unwrap().count(), 2);
        assert!(store(&json!({ "kept": base.join("kept"), "paths": [mine], "roots": [base.join("kept")] })).is_err(), "没让读的不抄");
        release(&json!({ "held": base.join("held"), "kept": base.join("kept"), "paths": [all[0], mine, base.join("kept/../用户的.PNG")] })).unwrap();
        assert!(!all[0].exists() && all[1].exists() && mine.exists());
    }
    #[test]
    fn only_its_own_are_released() {
        let (_kept, base) = crate::tests::scratch("held");
        let data = json!({ "held": base.join("held") });
        let (one, two) = (fresh(&data, "png").unwrap(), fresh(&data, "png").unwrap());
        assert_ne!(one, two);
        let other = base.join("other");
        for path in [&one, &two, &other] {
            fs::write(path, "x").unwrap();
        }
        release(&json!({ "held": base.join("held"), "paths": [one, other, base.join("held/../other"), base.join("held/..")] })).unwrap();
        assert!(!one.exists() && two.exists() && other.exists());
    }
}
