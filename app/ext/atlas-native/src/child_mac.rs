//! 启动和停掉工具自带的程序，Mac 上的写法。

use std::{
    ffi::{CString, OsStr},
    os::unix::process::CommandExt,
    process::{Child, Command},
    thread,
    time::Duration,
};

type Text = *const std::ffi::c_char;
unsafe extern "C" {
    fn kill(pid: i32, signal: i32) -> i32;
    fn getrlimit(what: i32, limit: *mut [u64; 2]) -> i32;
    fn setrlimit(what: i32, limit: *const [u64; 2]) -> i32;
    fn posix_spawnattr_init(attributes: *mut *mut std::ffi::c_void) -> i32;
    fn posix_spawnattr_setflags(attributes: *mut *mut std::ffi::c_void, flags: i16) -> i32;
    fn posix_spawn(pid: *mut i32, path: Text, actions: *const std::ffi::c_void, attributes: *const *mut std::ffi::c_void, args: *const Text, env: *const Text) -> i32;
    /// 苹果没有公开的接口：不用 Atlas 的系统权限，自己去申请。
    fn responsibility_spawnattrs_setdisclaim(attributes: *mut *mut std::ffi::c_void, disclaim: i32) -> i32;
}

/// 系统只让应用同时开 256 个文件，工具装多了，启动那一下不够用。
pub fn allow_more_files() {
    const OPEN_FILES: i32 = 8;
    const WANTED: u64 = 4096;
    let mut limit = [0u64; 2]; // 现在的、最多能到的
    unsafe {
        if getrlimit(OPEN_FILES, &mut limit) == 0 && limit[0] < WANTED {
            limit[0] = WANTED.min(limit[1]);
            setrlimit(OPEN_FILES, &limit);
        }
    }
}

#[cfg(test)]
#[test]
fn raises_the_open_file_limit() {
    let mut limit = [0u64; 2];
    unsafe {
        assert_eq!(getrlimit(8, &mut limit), 0);
        setrlimit(8, &[1024, limit[1]]);
        allow_more_files();
        assert_eq!(getrlimit(8, &mut limit), 0);
    }
    assert!(limit[0] >= 4096.min(limit[1]));
}

/// 换成目标程序时要的东西，都在分叉以前备好；分叉以后不能再申请内存。
struct Alone {
    attributes: *mut std::ffi::c_void,
    path: CString,
    args: Vec<CString>,
    env: Vec<CString>,
}
unsafe impl Send for Alone {}
unsafe impl Sync for Alone {}

/// 让程序用自己的名义申请系统权限，不沾 Atlas 的。
pub fn disclaim(command: &mut Command) -> Result<(), String> {
    const SETEXEC: i16 = 0x40;
    let c = |text: &OsStr| CString::new(text.as_encoded_bytes()).map_err(|_| "program:args".to_string());
    let path = c(command.get_program())?;
    let args = std::iter::once(Ok(path.clone())).chain(command.get_args().map(c)).collect::<Result<Vec<_>, _>>()?;
    let env = command.get_envs().filter_map(|(name, value)| {
        let mut both = name.to_owned();
        both.push("=");
        both.push(value?);
        Some(c(&both))
    });
    let mut alone = Alone { attributes: std::ptr::null_mut(), path, args, env: env.collect::<Result<_, _>>()? };
    let ready = unsafe {
        posix_spawnattr_init(&mut alone.attributes) == 0
            && posix_spawnattr_setflags(&mut alone.attributes, SETEXEC) == 0
            && responsibility_spawnattrs_setdisclaim(&mut alone.attributes, 1) == 0
    };
    // 做不到就不启动，不能让第三方程序白用 Atlas 的权限
    if !ready {
        return Err("program:alone".into());
    }
    let list = |all: &[CString]| all.iter().map(|text| text.as_ptr() as usize).chain([0]).collect::<Vec<_>>();
    let (argv, envp) = (list(&alone.args), list(&alone.env));
    let become_it = move || {
        let alone = &alone;
        let failed = unsafe {
            posix_spawn(std::ptr::null_mut(), alone.path.as_ptr(), std::ptr::null(), &alone.attributes, argv.as_ptr().cast(), envp.as_ptr().cast())
        };
        Err(std::io::Error::from_raw_os_error(failed)) // 成功就不会回来
    };
    unsafe { command.pre_exec(become_it) };
    Ok(())
}

/// 从 Atlas 的环境里带过去的。
pub const KEEP: [&str; 4] = ["HOME", "USER", "TMPDIR", "SHELL"];

/// 不是官方的，用它自己的名义运行。
pub fn prepare(command: &mut Command, official: bool) -> Result<(), String> {
    command.env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin").env("LANG", "en_US.UTF-8").process_group(0);
    if official { Ok(()) } else { disclaim(command) }
}

/// 程序，连它自己开的。
#[derive(Clone)]
pub struct Group(i32);

impl Group {
    pub fn of(child: &Child) -> Group {
        Group(child.id() as i32)
    }
    /// Mac 上打开应用是系统去开的，本来就不在这一组里。
    pub fn alone(child: &Child) -> Group {
        Group::of(child)
    }
}

/// 一起停。先客气地说，给三秒收尾（录像要写完），还在就强停。
pub fn end(group: &Group) {
    let pid = group.0;
    unsafe { kill(-pid, 15) };
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(3));
        unsafe { kill(-pid, 9) };
    });
}
