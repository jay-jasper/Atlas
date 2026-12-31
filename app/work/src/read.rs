//! 读内容：整个读、逐行挑着读、算校验值。

use std::{
    fs::File,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    thread,
};

use md5::Md5;
use memchr::memmem::Finder;
use serde_json::{Map, Value, json};
use sha1::Sha1;
use sha2::{Digest, Sha256, Sha384, Sha512};

use crate::{Done, Trouble, Work, place::Roots};

/// 一次最多给工具这么多，再多它的内存装不下。
const MOST: u64 = 16 << 20;
/// 一行最长多少，再长的跳过。
const LINE: u64 = 8 << 20;

/// 认出是哪种编码，转成普通的字。返回字和编码的名字。
fn decode(bytes: &[u8], wanted: Option<&str>) -> Result<(String, &'static str), Trouble> {
    let named = wanted.map(|name| encoding_rs::Encoding::for_label(name.as_bytes()).ok_or_else(|| Trouble(format!("failed:encoding {name}")))).transpose()?;
    let encoding = match named.or_else(|| encoding_rs::Encoding::for_bom(bytes).map(|(found, _)| found)) {
        Some(found) => found,
        None if std::str::from_utf8(bytes).is_ok() => encoding_rs::UTF_8,
        // 有零的不是文字
        None if bytes.contains(&0) => return Err(Trouble("failed:notText".into())),
        None => {
            let mut guess = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Allow);
            guess.feed(bytes, true);
            guess.guess(None, chardetng::Utf8Detection::Allow)
        }
    };
    let (text, used, _) = encoding.decode(bytes);
    Ok((text.into_owned(), used.name()))
}

pub fn read(data: Value) -> Done {
    let path = Roots::of(&data).whole(data["path"].as_str().unwrap_or_default())?;
    let mut file = File::open(&path)?;
    let about = file.metadata()?;
    if about.is_dir() {
        return Err(Trouble("failed:isFolder".into()));
    }
    let from = data["from"].as_u64().unwrap_or_default();
    let length = data["length"].as_u64();
    if length.unwrap_or(about.len().saturating_sub(from)) > MOST {
        return Err(Trouble(format!("limit:{MOST}")));
    }
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = vec![];
    // 边读边变长的文件，也只读这么多
    file.take(length.unwrap_or(MOST)).read_to_end(&mut bytes)?;
    if data["as"] == "bytes" {
        return Ok(json!({ "bytes": tool::base64(&bytes), "size": about.len() }));
    }
    // 分段读的，头尾可能正好断在一个字中间，不能猜
    let part = from > 0 || length.is_some();
    let (text, encoding) = decode(&bytes, data["encoding"].as_str().or(part.then_some("utf-8")))?;
    let mut found = json!({ "text": text, "encoding": encoding, "size": about.len() });
    if data["seen"] == true {
        found["sha256"] = json!(hex(Sha256::digest(&bytes))); // 就是给看的这一份的，不另外再读一遍
    }
    Ok(found)
}

/// 按 `a.b.c` 找一个字段。
fn field<'a>(value: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.').try_fold(value, |at, name| at.get(name))
}

/// 逐行读很大的 JSON 记录，只回点名的字段；`next` 是下次从哪接着读。最后没写完的那行不算。
/// `has` 是行里要有其中一段字才解，绝大多数行一眼就能跳过；`most` 是一次最多回几行，`more` 是后面还有。
pub fn lines(data: Value, work: &Work) -> Done {
    let path = Roots::of(&data).whole(data["path"].as_str().unwrap_or_default())?;
    let pick: Vec<&str> = data["pick"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let has: Vec<Finder> = data["has"].as_array().into_iter().flatten().filter_map(Value::as_str).map(Finder::new).collect();
    let most = data["most"].as_u64().map_or(usize::MAX, |most| most.max(1) as usize);
    let mut file = File::open(path)?;
    let mut at = data["from"].as_u64().unwrap_or_default();
    // 比上次短了，就是换了一份，从头读
    if at > file.metadata()?.len() {
        at = 0;
    }
    file.seek(SeekFrom::Start(at))?;
    let (mut file, mut rows, mut size) = (BufReader::with_capacity(256 << 10, file), vec![], 0);
    let mut line = vec![];
    let mut more = true;
    while !work.stopped() && size < MOST as usize && rows.len() < most {
        line.clear();
        let count = file.by_ref().take(LINE).read_until(b'\n', &mut line)?;
        if count == 0 {
            more = false;
            break;
        }
        if line.last() != Some(&b'\n') {
            if (count as u64) < LINE {
                more = false;
                break;
            }
            at += (count + file.skip_until(b'\n')?) as u64;
            continue;
        }
        at += count as u64;
        if !has.is_empty() && !has.iter().any(|one| one.find(&line).is_some()) {
            continue;
        }
        let Ok(value) = serde_json::from_slice::<Value>(&line) else { continue };
        let row: Map<String, Value> = pick.iter().filter_map(|name| Some(((*name).to_owned(), field(&value, name)?.clone()))).collect();
        if !row.is_empty() {
            size += row.values().map(|one| one.as_str().map_or(16, str::len)).sum::<usize>();
            rows.push(Value::Object(row));
        }
    }
    Ok(json!({ "rows": rows, "next": at, "more": more }))
}

pub fn hex(bytes: impl AsRef<[u8]>) -> String {
    bytes.as_ref().iter().map(|byte| format!("{byte:02x}")).collect()
}
/// 一边读一边算，多大的文件都不占内存。
pub fn hash(data: Value, work: &Work) -> Done {
    let path = Roots::of(&data).whole(data["path"].as_str().unwrap_or_default())?;
    let wants = |name: &str| data["kinds"].as_array().is_some_and(|all| all.iter().any(|one| one == name));
    let mut md5 = wants("md5").then(Md5::new);
    let mut sha1 = wants("sha1").then(Sha1::new);
    let mut sha256 = wants("sha256").then(Sha256::new);
    let mut sha384 = wants("sha384").then(Sha384::new);
    let mut sha512 = wants("sha512").then(Sha512::new);
    let mut file = File::open(path)?;
    let whole = file.metadata()?.len().max(1);
    let (mut part, mut read, mut said) = (vec![0; 4 << 20], 0u64, 0u64);
    loop {
        if work.stopped() {
            return Err(Trouble("failed:stopped".into()));
        }
        let count = file.read(&mut part)?;
        if count == 0 {
            break;
        }
        let part = &part[..count];
        // 一种一条线，大文件才等得起；只要一种就不分
        thread::scope(|all| {
            md5.iter_mut().for_each(|one| _ = all.spawn(|| one.update(part)));
            sha1.iter_mut().for_each(|one| _ = all.spawn(|| one.update(part)));
            sha256.iter_mut().for_each(|one| _ = all.spawn(|| one.update(part)));
            sha384.iter_mut().for_each(|one| _ = all.spawn(|| one.update(part)));
            sha512.iter_mut().for_each(|one| _ = all.spawn(|| one.update(part)));
        });
        read += count as u64;
        if read - said > 64 << 20 {
            said = read;
            work.progress(json!(read as f64 / whole as f64));
        }
    }
    let all = [("md5", md5.map(|one| hex(one.finalize()))), ("sha1", sha1.map(|one| hex(one.finalize()))), ("sha256", sha256.map(|one| hex(one.finalize()))), ("sha384", sha384.map(|one| hex(one.finalize()))), ("sha512", sha512.map(|one| hex(one.finalize())))];
    Ok(Value::Object(all.into_iter().filter_map(|(name, sum)| Some((name.to_owned(), json!(sum?)))).collect()))
}

#[cfg(test)]
mod tests {
    use std::{fs, io::Write};

    use super::*;
    use crate::tests::{idle, scratch};

    #[test]
    fn reads_old_encodings() {
        let (_keep, base) = scratch("work-read");
        let get = |name: &str, bytes: &[u8]| {
            fs::write(base.join(name), bytes).unwrap();
            read(json!({ "roots": [base], "path": base.join(name) }))
        };
        let words = "中文写的说明，第一行。\n第二行也是中文，长一点才认得准。";
        assert_eq!(get("utf8", words.as_bytes()).unwrap()["text"], words);
        assert_eq!(get("gbk", &encoding_rs::GBK.encode(words).0).unwrap()["text"], words);
        let wide: Vec<u8> = [0xff, 0xfe].into_iter().chain(words.encode_utf16().flat_map(u16::to_le_bytes)).collect();
        assert_eq!(get("utf16", &wide).unwrap()["text"], words);
        assert_eq!(get("png", b"\x89PNG\r\n\x1a\n\0\0\0\r"), Err(Trouble("failed:notText".into())));
    }

    #[test]
    fn refuses_what_is_too_big_but_reads_a_part() {
        let (_keep, base) = scratch("work-big");
        let path = base.join("big");
        File::create(&path).unwrap().set_len(MOST + 1).unwrap();
        assert!(read(json!({ "roots": [base], "path": path })).unwrap_err().0.starts_with("limit:"));
        assert_eq!(read(json!({ "roots": [base], "path": path, "from": 5, "length": 3, "as": "bytes" })).unwrap()["bytes"], "AAAA");
    }

    #[test]
    fn picks_fields_and_goes_on_from_where_it_stopped() {
        let (_keep, base) = scratch("work-lines");
        let path = base.join("log.jsonl");
        fs::write(&path, "{\"a\":{\"b\":1},\"secret\":\"x\"}\nnot json\n{\"a\":{\"b\":2}}\n{\"a\":{\"b\":3").unwrap();
        let ask = |from: u64| lines(json!({ "roots": [base], "path": path, "pick": ["a.b"], "from": from }), &idle()).unwrap();
        let first = ask(0);
        assert_eq!(first["rows"], json!([{ "a.b": 1 }, { "a.b": 2 }]));
        // 没写完的那行补全以后，接着读得到
        fs::OpenOptions::new().append(true).open(&path).unwrap().write_all(b"}}\n").unwrap();
        assert_eq!(ask(first["next"].as_u64().unwrap())["rows"], json!([{ "a.b": 3 }]));
        fs::write(&path, "{\"a\":{\"b\":9}}\n").unwrap();
        assert_eq!(ask(9999)["rows"], json!([{ "a.b": 9 }]));
    }
    #[test]
    fn skips_other_lines_and_stops_after_enough() {
        let (_keep, base) = scratch("work-lines-has");
        let path = base.join("log.jsonl");
        fs::write(&path, "{\"n\":1}\n{\"n\":2,\"usage\":{}}\n{\"n\":3,\"usage\":{}}\n{\"n\":4}\n").unwrap();
        let ask = |from: &Value| lines(json!({ "roots": [base], "path": path, "pick": ["n"], "has": ["\"usage\""], "most": 1, "from": from }), &idle()).unwrap();
        let first = ask(&json!(0));
        assert_eq!((&first["rows"], &first["more"]), (&json!([{ "n": 2 }]), &json!(true)));
        let second = ask(&first["next"]);
        assert_eq!(second["rows"], json!([{ "n": 3 }]));
        let last = ask(&second["next"]);
        assert_eq!((&last["rows"], &last["more"]), (&json!([]), &json!(false)));
        assert_eq!(last["next"], fs::metadata(&path).unwrap().len());
    }

    #[test]
    fn known_sums() {
        let (_keep, base) = scratch("work-hash");
        fs::write(base.join("a"), "abc").unwrap();
        let sums = hash(json!({ "roots": [base], "path": base.join("a"), "kinds": ["md5", "sha1", "sha256"] }), &idle()).unwrap();
        assert_eq!(sums["md5"], "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(sums["sha1"], "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(sums["sha256"], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(sums.get("sha512").is_none());
    }
}
