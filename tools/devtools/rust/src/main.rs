//! 算文件的哈希。五种一起算，文件只读一遍。

use std::{fs::File, io::Read, path::Path, thread};

use md5::{Digest, Md5};
use sha1::Sha1;
use sha2::{Sha256, Sha384, Sha512};
use tool::{Made, Result, each, files_tool};

fn hex(digest: impl AsRef<[u8]>) -> String {
    digest.as_ref().iter().map(|byte| format!("{byte:02x}")).collect()
}
/// 顺序和界面里的 `NAMES` 一样。
fn hashes(file: &Path, step: &mut dyn FnMut(f64)) -> Result<Made> {
    let mut input = File::open(file)?;
    let whole = input.metadata()?.len().max(1);
    let (mut md5, mut sha1, mut sha256, mut sha384, mut sha512) = (Md5::new(), Sha1::new(), Sha256::new(), Sha384::new(), Sha512::new());
    let (mut part, mut done) = (vec![0; 4 << 20], 0);
    loop {
        let count = input.read(&mut part)?;
        if count == 0 {
            break;
        }
        let data = &part[..count];
        thread::scope(|all| {
            all.spawn(|| md5.update(data));
            all.spawn(|| sha1.update(data));
            all.spawn(|| sha256.update(data));
            all.spawn(|| sha384.update(data));
            all.spawn(|| sha512.update(data));
        });
        done += count as u64;
        step(done as f64 / whole as f64);
    }
    let note = [hex(md5.finalize()), hex(sha1.finalize()), hex(sha256.finalize()), hex(sha384.finalize()), hex(sha512.finalize())].join(" ");
    Ok(Made { note, ..Made::default() })
}
fn main() {
    files_tool(&[], |files, _| Ok(each(files, hashes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_answers() {
        let place = tool::Scratch::new("devtools");
        let file = place.0.join("abc");
        std::fs::write(&file, "abc").unwrap();
        let made = hashes(&file, &mut |_| ()).unwrap().note;
        let all: Vec<&str> = made.split(' ').collect();
        assert_eq!(all[0], "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(all[1], "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(all[2], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(all[3].starts_with("cb00753f45a35e8bb5a03d699ac65007") && all[3].len() == 96);
        assert!(all[4].starts_with("ddaf35a193617abacc417349ae204131") && all[4].len() == 128);
        assert!(hashes(&place.0.join("none"), &mut |_| ()).is_err());
    }
}
