//! 等 AI 来连，和认出是谁，Mac 上的写法。
//! 同一个用户下的恶意程序本来就能读他的文件，这里防不住它；防的是误连和冒名。

use std::{
    ffi::c_void,
    fs,
    os::{fd::AsRawFd, unix::{fs::{DirBuilderExt, PermissionsExt}, net::{UnixListener, UnixStream}}},
    path::{Path, PathBuf},
    thread,
};

use security_framework::os::macos::code_signing::{Flags, GuestAttributes, SecCode, SecRequirement};

use super::{DEEPEST, name_of, talk};
use crate::guard::guard;

/// 签名里的编号和团队，2026-12-31 在本机看的。
const SIGNED: [(&str, &str, &str); 2] = [("claude", "com.anthropic.claude-code", "Q6L2SF6YDW"), ("codex", "codex", "2DC432GLL2")];

unsafe extern "C" {
    fn getsockopt(socket: i32, level: i32, name: i32, value: *mut c_void, length: *mut u32) -> i32;
    fn proc_pidinfo(pid: i32, flavor: i32, arg: u64, buffer: *mut c_void, size: i32) -> i32;
    fn proc_pidpath(pid: i32, buffer: *mut c_void, size: u32) -> i32;
}

pub fn listen(at: &Path) -> Result<(), String> {
    let text = |error: std::io::Error| error.to_string();
    let folder = at.parent().ok_or("door")?;
    // 先有只让本人进的文件夹，再在里面开，中间没有空当
    if !folder.is_dir() {
        fs::DirBuilder::new().recursive(true).mode(0o700).create(folder).map_err(text)?;
    }
    fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).map_err(text)?;
    // 上次没收拾的
    _ = fs::remove_file(at);
    let listener = UnixListener::bind(at).map_err(text)?;
    thread::spawn(move || {
        for stream in listener.incoming() {
            match stream {
                Ok(stream) => _ = thread::spawn(move || _ = guard("AI 的一条连接", || serve(stream))),
                Err(error) => {
                    eprintln!("接不了 AI 的连接：{error}");
                    thread::sleep(std::time::Duration::from_secs(1));
                }
            }
        }
    });
    Ok(())
}

fn serve(stream: UnixStream) {
    let Some(pid) = peer(&stream) else { return };
    let Ok(out) = stream.try_clone() else { return };
    let above: Vec<i32> = std::iter::successors(parent(pid), |pid| parent(*pid)).take(DEEPEST).collect();
    talk(stream, out, above.contains(&std::process::id().cast_signed()), || who(&above));
}

/// 连过来的是哪个进程。
fn peer(stream: &UnixStream) -> Option<i32> {
    const LEVEL: i32 = 0;
    const PEER_PID: i32 = 2;
    let (mut pid, mut length) = (0i32, 4u32);
    // SAFETY: 写进去的是一个整数，长度照实说
    let done = unsafe { getsockopt(stream.as_raw_fd(), LEVEL, PEER_PID, (&raw mut pid).cast(), &raw mut length) };
    (done == 0 && pid > 0).then_some(pid)
}

/// 谁启动的它。
fn parent(pid: i32) -> Option<i32> {
    const BASIC: i32 = 3;
    // `proc_bsdinfo` 一共 136 字节，第五个数是上级
    let mut about = [0u32; 34];
    let size = size_of_val(&about) as i32;
    // SAFETY: 给它的正好是它要的大小
    let got = unsafe { proc_pidinfo(pid, BASIC, 0, about.as_mut_ptr().cast(), size) };
    (got == size && about[4] > 1).then_some(about[4].cast_signed())
}
fn path_of(pid: i32) -> Option<PathBuf> {
    let mut path = vec![0u8; 4096];
    // SAFETY: 长度照实说，返回的是写了多少
    let length = unsafe { proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
    path.truncate(usize::try_from(length).ok().filter(|n| *n > 0)?);
    Some(String::from_utf8_lossy(&path).into_owned().into())
}

/// 正在跑的这个，签名是不是这一家的。
fn signed(pid: i32, id: &str, team: &str) -> bool {
    let wanted = format!("anchor apple generic and identifier \"{id}\" and certificate leaf[subject.OU] = \"{team}\"");
    let Ok(wanted) = wanted.parse::<SecRequirement>() else { return false };
    let mut which = GuestAttributes::new();
    which.set_pid(pid);
    SecCode::copy_guest_with_attribues(None, &which, Flags::NONE).is_ok_and(|code| code.check_validity(Flags::NONE, &wanted).is_ok())
}

/// 往上找，对得上签名的才用它的名字；都对不上，按启动它的那个程序在哪记。
fn who(above: &[i32]) -> (String, String) {
    for pid in above {
        if let Some((id, ..)) = SIGNED.iter().find(|(_, id, team)| signed(*pid, id, team)) {
            return ((*id).into(), name_of(id));
        }
    }
    let paths: Vec<PathBuf> = above.iter().filter_map(|pid| path_of(*pid)).collect();
    named(&paths)
}
/// 最近的那个应用；不在应用里的，用启动它的那个程序。
fn named(paths: &[PathBuf]) -> (String, String) {
    let app = |path: &PathBuf| path.ancestors().filter(|one| one.extension().is_some_and(|end| end == "app")).last().map(Path::to_owned);
    let Some(place) = paths.iter().find_map(app).or_else(|| paths.first().cloned()) else { return ("path:?".into(), "?".into()) };
    let name = if place.extension().is_some_and(|end| end == "app") { place.file_stem() } else { place.file_name() };
    (format!("path:{}", place.display()), name.unwrap_or_default().to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_who_is_on_the_other_end() {
        let (one, _other) = UnixStream::pair().unwrap();
        let me = std::process::id().cast_signed();
        assert_eq!(peer(&one), Some(me));
        assert_eq!(path_of(me).unwrap().canonicalize().unwrap(), std::env::current_exe().unwrap().canonicalize().unwrap());
        assert!(parent(me).is_some());
        assert!(!signed(me, "com.anthropic.claude-code", "Q6L2SF6YDW"), "没签名的冒不了名");
    }

    #[test]
    fn a_stranger_goes_by_its_app() {
        let all = ["/bin/zsh", "/Applications/Cursor.app/Contents/Frameworks/Cursor Helper.app/Contents/MacOS/Cursor Helper"].map(PathBuf::from);
        assert_eq!(named(&all), ("path:/Applications/Cursor.app".into(), "Cursor".into()));
        assert_eq!(named(&all[..1]), ("path:/bin/zsh".into(), "zsh".into()));
    }

    #[test]
    fn only_the_owner_can_reach_it() {
        let folder = PathBuf::from(format!("/tmp/atlas-door-{}", std::process::id()));
        listen(&folder.join("s")).unwrap();
        assert_eq!(fs::metadata(&folder).unwrap().permissions().mode() & 0o777, 0o700);
        fs::remove_dir_all(folder).unwrap();
    }
}
