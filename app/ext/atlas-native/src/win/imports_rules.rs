//! 程序文件载进内存以后，从里面找某个系统函数的地址记在哪一格。改掉那一格，程序里再叫这个函数就先到我们这里。只认 64 位的。

/// `image` 是整个载进来的程序，给的是从头数第几个字节。写得不对的当没有，不越界。
pub fn cell(image: &[u8], library: &str, function: &str) -> Option<usize> {
    let u32_at = |at: usize| Some(u32::from_le_bytes(image.get(at..at.checked_add(4)?)?.try_into().ok()?) as usize);
    let u64_at = |at: usize| Some(u64::from_le_bytes(image.get(at..at.checked_add(8)?)?.try_into().ok()?));
    let named = |at: usize, name: &str| image.get(at..at.checked_add(name.len() + 1)?).map(|found| found[..name.len()].eq_ignore_ascii_case(name.as_bytes()) && found[name.len()] == 0);
    let head = u32_at(0x3c)?;
    if image.get(..2)? != b"MZ" || image.get(head..head.checked_add(4)?)? != b"PE\0\0" {
        return None;
    }
    // 文件头 24 字节，后面那段开头是 0x20b 的是 64 位；第二张表是引进来的函数
    let more = head + 24;
    if image.get(more..more + 2)? != [0x0b, 0x02] {
        return None;
    }
    let first = u32_at(more + 112 + 8)?;
    if first == 0 {
        return None;
    }
    for n in 0.. {
        let one = first.checked_add(n * 20)?;
        let (names, library_at, cells) = (u32_at(one)?, u32_at(one + 12)?, u32_at(one + 16)?);
        if library_at == 0 {
            return None;
        }
        if names == 0 || named(library_at, library) != Some(true) {
            continue;
        }
        for k in 0.. {
            let name = u64_at(names.checked_add(k * 8)?)?;
            if name == 0 {
                break;
            }
            // 最高位是 1 的按编号引，没有名字；名字前面有两个字节的提示
            if name >> 63 == 0 && named(name as usize + 2, function) == Some(true) {
                return Some(cells + k * 8);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(image: &mut [u8], at: usize, bytes: &[u8]) {
        image[at..at + bytes.len()].copy_from_slice(bytes);
    }
    fn program() -> Vec<u8> {
        let mut image = vec![0; 0x600];
        put(&mut image, 0, b"MZ");
        put(&mut image, 0x3c, &0x80u32.to_le_bytes());
        put(&mut image, 0x80, b"PE\0\0");
        put(&mut image, 0x98, &[0x0b, 0x02]);
        put(&mut image, 0x98 + 120, &0x200u32.to_le_bytes());
        // 两个库，后一个才是要找的
        for (n, (names, library, cells)) in [(0x300u32, 0x400u32, 0x500u32), (0x320, 0x410, 0x520)].into_iter().enumerate() {
            put(&mut image, 0x200 + n * 20, &names.to_le_bytes());
            put(&mut image, 0x200 + n * 20 + 12, &library.to_le_bytes());
            put(&mut image, 0x200 + n * 20 + 16, &cells.to_le_bytes());
        }
        put(&mut image, 0x400, b"USER32.dll\0");
        put(&mut image, 0x410, b"OLE32.dll\0");
        put(&mut image, 0x300, &0x420u64.to_le_bytes());
        put(&mut image, 0x320, &(1u64 << 63 | 7).to_le_bytes());
        put(&mut image, 0x328, &0x440u64.to_le_bytes());
        put(&mut image, 0x330, &0x420u64.to_le_bytes());
        put(&mut image, 0x422, b"RegisterDragDrop\0");
        put(&mut image, 0x442, b"RegisterDragDropMore\0");
        image
    }

    #[test]
    fn finds_the_cell_of_one_function() {
        let image = program();
        assert_eq!(cell(&image, "ole32.dll", "RegisterDragDrop"), Some(0x520 + 16));
        assert_eq!(cell(&image, "user32.dll", "RegisterDragDrop"), Some(0x500));
        assert_eq!((cell(&image, "ole32.dll", "RevokeDragDrop"), cell(&image, "shell32.dll", "RegisterDragDrop")), (None, None));
    }
    #[test]
    fn never_reads_past_the_end() {
        let image = program();
        for end in 0..image.len() {
            _ = cell(&image[..end], "ole32.dll", "RegisterDragDrop");
        }
        let mut old = program();
        put(&mut old, 0x98, &[0x0b, 0x01]);
        assert_eq!(cell(&old, "ole32.dll", "RegisterDragDrop"), None, "32 位的不认");
    }
}
