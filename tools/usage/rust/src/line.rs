//! Claude 的额度：Claude Code 每次把一段 JSON 交给状态行的命令，里面有 5 小时和 7 天各用了多少。
//! 官方文档：code.claude.com/docs/en/statusline 的 `rate_limits`。不碰登录信息，也不多发请求。
//! 改设置的每一步都由用户点；怎么改在 `line.ts` 里算，这里只管读、对一遍、备份、写。
use std::{
    fs,
    path::{Path, PathBuf},
};

use serde_json::{Value, json};
use tool::{Problem, Result, data_folder, given};

/// 只留四个数和时间，写进工具自己的文件夹。用户原来的状态行命令是第一个参数，拿到同样的内容，输出原样送回。
/// 几个会话轮着跑，闲着的那个手里是旧数：同一段时间里用量只会涨，变小的不收，除非半小时没人更新了。
const SCRIPT: &str = r#"#!/bin/sh
# Atlas：记下 Claude 的额度用了多少、几点重置，别的都不留。原来的状态行照样显示。
D=$(/bin/cat)
(
  F="$(/usr/bin/dirname "$0")/claude-limits"
  g() { printf %s "$D" | /usr/bin/plutil -extract "rate_limits.$1" raw -o - - 2>/dev/null; }
  w() {
    U=$(g "$2.used_percentage"); R=$(g "$2.resets_at"); O=$(/usr/bin/grep "^$1 " "$F" 2>/dev/null)
    printf '%s\n' "$O" | LC_ALL=C /usr/bin/awk -v m="$1" -v u="$U" -v r="$R" -v n="$(/bin/date +%s)" '
      NR == 1 {
        good = u ~ /^[0-9.]+$/ && r ~ /^[0-9.]+$/
        if (NF == 4 && (!good || $3 > r + 600 || ($3 > r - 600 && u + 0 < $2 + 0 && n - $4 < 1800))) print
        else if (good) printf "%s %s %d %d\n", m, u, r, n
      }'
  }
  { w 300 five_hour; w 10080 seven_day; } > "$F.$$" && if [ -s "$F.$$" ]; then /bin/mv -f "$F.$$" "$F"; else /bin/rm -f "$F.$$"; fi
) > /dev/null 2>&1 < /dev/null &
[ -n "$1" ] || exit 0
printf '%s\n' "$D" | /bin/sh -c "$1"
"#;

fn config() -> PathBuf {
    std::env::home_dir().unwrap_or_default().join(".claude/settings.json")
}
pub fn script() -> PathBuf {
    data_folder().join("claude-line.sh")
}
fn backup() -> PathBuf {
    data_folder().join("claude-settings.json.bak")
}
/// 用了多少、几点重置、什么时候记的。时间是毫秒。
pub fn limits(folder: &Path) -> Vec<Value> {
    let text = fs::read_to_string(folder.join("claude-limits")).unwrap_or_default();
    text.lines().filter_map(|line| {
        let all: Vec<f64> = line.split(' ').map_while(|one| one.parse().ok()).collect();
        let [minutes, used, resets, at] = all[..] else { return None };
        Some(json!({ "minutes": minutes, "used": used, "resets": resets * 1000.0, "at": at * 1000.0 }))
    }).collect()
}
/// 设置现在的样子。没有文件是空的；读不了要说，不能当成空的。
pub fn read(_: &[String]) -> Result<Value> {
    let file = config();
    let text = if file.exists() { fs::read_to_string(&file)? } else { String::new() };
    Ok(json!({ "text": text, "home": file.parent().is_some_and(Path::exists), "script": script(), "backup": backup() }))
}
/// `{was, now, on}`：写之前再对一遍，这中间别人改过就不写。
pub fn write(_: &[String]) -> Result<Value> {
    let wanted: Value = serde_json::from_str(&given()?)?;
    let (Some(was), Some(now), Some(on)) = (wanted["was"].as_str(), wanted["now"].as_str(), wanted["on"].as_bool()) else { return Err(Problem::new("没有给内容", "Nothing to write")) };
    let file = config();
    let have = file.exists();
    // 设置可能是快捷方式，改它指着的那个，不把快捷方式换掉
    let file = if have { fs::canonicalize(&file)? } else { file };
    if (if have { fs::read_to_string(&file)? } else { String::new() }) != was {
        return Err(Problem::new("设置文件刚刚被改过，再试一次", "The settings file just changed. Try again"));
    }
    if on {
        fs::create_dir_all(data_folder())?;
        fs::write(script(), SCRIPT)?;
        #[cfg(unix)]
        fs::set_permissions(script(), std::os::unix::fs::PermissionsExt::from_mode(0o755))?;
        if have {
            fs::copy(&file, backup())?;
        }
    }
    let half = tool::temporary(&file);
    fs::write(&half, now)?;
    if have {
        fs::set_permissions(&half, fs::metadata(&file)?.permissions())?;
    }
    fs::rename(&half, &file)?;
    if !on {
        // 已经不用了。备份留着
        let _ = fs::remove_file(script());
        let _ = fs::remove_file(data_folder().join("claude-limits"));
    }
    Ok(json!(true))
}
/// 工具更新了，已经连着的也用新的脚本。这是我们自己的文件，不是用户的设置。
pub fn refresh() {
    let file = script();
    if fs::read_to_string(&file).is_ok_and(|old| old != SCRIPT) {
        let _ = fs::write(file, SCRIPT);
    }
}
#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::{io::Write, process::{Command, Stdio}, thread, time::{Duration, SystemTime, UNIX_EPOCH}};

    use super::*;

    struct Line(tool::Scratch);
    impl Line {
        fn new(name: &str) -> Self {
            let place = tool::Scratch::new(name);
            fs::write(place.0.join("line.sh"), SCRIPT).unwrap();
            Self(place)
        }
        /// 像 Claude Code 那样叫一次，返回它显示的字和退出码；记数字在后台做，等它写完。
        fn show(&self, input: &str, original: Option<&str>) -> (String, i32) {
            let mut child = Command::new("/bin/sh").arg(self.0.0.join("line.sh")).args(original).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
            child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
            let done = child.wait_with_output().unwrap();
            thread::sleep(Duration::from_millis(400));
            (String::from_utf8(done.stdout).unwrap(), done.status.code().unwrap())
        }
        fn kept(&self) -> Vec<(f64, f64, f64)> {
            limits(&self.0.0).iter().map(|one| (one["minutes"].as_f64().unwrap(), one["used"].as_f64().unwrap(), one["resets"].as_f64().unwrap() / 1000.0)).collect()
        }
    }
    fn said(five: Option<(f64, i64)>, seven: Option<(f64, i64)>) -> String {
        let mut limits = json!({});
        for (key, one) in [("five_hour", five), ("seven_day", seven)] {
            if let Some((used, resets)) = one {
                limits[key] = json!({ "used_percentage": used, "resets_at": resets });
            }
        }
        json!({ "cwd": "/不该留下", "session_id": "不该留下", "cost": { "total_cost_usd": 9.87 }, "rate_limits": limits }).to_string()
    }

    #[test]
    fn keeps_only_the_numbers() {
        let line = Line::new("line-numbers");
        let shown = line.show(&said(Some((23.5, 2_000_000_000)), Some((41.0, 2_000_500_000))), None);
        assert_eq!(shown, (String::new(), 0));
        assert_eq!(line.kept(), [(300.0, 23.5, 2e9), (10080.0, 41.0, 2_000_500_000.0)]);
        let text = fs::read_to_string(line.0.0.join("claude-limits")).unwrap();
        assert!(text.chars().all(|one| one.is_ascii_digit() || " .\n".contains(one)), "{text}");
        assert_eq!(fs::read_dir(&line.0.0).unwrap().count(), 2);
    }
    #[test]
    fn older_sessions_do_not_win() {
        let line = Line::new("line-older");
        line.show(&said(Some((50.0, 2_000_000_000)), None), None);
        // 闲着的会话拿着旧数；缺了一样、整段没有、读不懂，都不丢原来的
        for input in [said(Some((30.0, 2_000_000_000)), None), said(Some((99.0, 1_999_980_000)), None), said(None, None), "{}".into(), "坏的".into()] {
            line.show(&input, None);
            assert_eq!(line.kept(), [(300.0, 50.0, 2e9)]);
        }
        line.show(&said(Some((60.0, 2_000_000_000)), None), None);
        assert_eq!(line.kept(), [(300.0, 60.0, 2e9)]);
        // 重置了，从头算
        line.show(&said(Some((2.0, 2_000_018_000)), None), None);
        assert_eq!(line.kept(), [(300.0, 2.0, 2_000_018_000.0)]);
        // 半小时没人更新，变小了也信
        fs::write(line.0.0.join("claude-limits"), format!("300 80 2000018000 {}\n", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() - 1900)).unwrap();
        line.show(&said(Some((40.0, 2_000_018_000)), None), None);
        assert_eq!(line.kept(), [(300.0, 40.0, 2_000_018_000.0)]);
    }
    #[test]
    fn shows_the_original_line() {
        let line = Line::new("line-original");
        let input = said(Some((1.0, 2_000_000_000)), None);
        let own = r#"printf '\033[32m%s\033[0m\n第二行' "$(/usr/bin/plutil -extract session_id raw -o - -)""#;
        assert_eq!(line.show(&input, Some(own)), ("\u{1b}[32m不该留下\u{1b}[0m\n第二行".into(), 0));
        // 原来的出错，还是那个错
        assert_eq!(line.show(&input, Some("exit 3")).1, 3);
        assert_eq!(line.kept().len(), 1);
    }
}
