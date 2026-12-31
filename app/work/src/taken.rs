//! 照片是哪天拍的，读照片自己记着的。

use std::{fs, io::BufReader, path::Path};

/// `2026-12-25`。不是照片、没记着就没有。
pub fn day(path: &Path) -> Option<String> {
    let mut file = BufReader::new(fs::File::open(path).ok()?);
    let about = exif::Reader::new().read_from_container(&mut file).ok()?;
    let exif::Value::Ascii(lines) = &about.get_field(exif::Tag::DateTimeOriginal, exif::In::PRIMARY)?.value else { return None };
    let day = std::str::from_utf8(lines.first()?.get(..10)?).ok()?.replace(':', "-");
    // 有的相机没设时间，写的是空格或 0000
    (day.starts_with(['1', '2']) && day.bytes().all(|b| b.is_ascii_digit() || b == b'-')).then_some(day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_day_a_photo_was_taken() {
        let (_keep, base) = crate::tests::scratch("taken");
        let photo = |name: &str, date: &str| {
            let field = exif::Field { tag: exif::Tag::DateTimeOriginal, ifd_num: exif::In::PRIMARY, value: exif::Value::Ascii(vec![date.into()]) };
            let (mut writer, mut out) = (exif::experimental::Writer::new(), std::io::Cursor::new(vec![]));
            writer.push_field(&field);
            writer.write(&mut out, false).unwrap();
            fs::write(base.join(name), out.into_inner()).unwrap();
            day(&base.join(name))
        };
        assert_eq!(photo("a.tif", "2019:03:04 05:06:07").as_deref(), Some("2019-03-04"));
        assert_eq!(photo("b.tif", "    :  :     :  :  "), None);
        assert_eq!(photo("c.tif", "0000:00:00 00:00:00"), None);
        fs::write(base.join("plain.txt"), "x").unwrap();
        assert_eq!(day(&base.join("plain.txt")), None);
    }
}
