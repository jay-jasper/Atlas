//! Windows 上没有系统那一套，用 Rust 的解码，认不出 HEIC。没在真机上跑过。

/// 图片重画成 PNG，长边最多 `longest`，只缩不放。原来的拍摄地点这些都不带。打不开就是 `None`。
pub fn redraw(path: &str, longest: u32) -> Option<Vec<u8>> {
    use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, imageops::FilterType};
    let mut from = ImageReader::open(path).ok()?.with_guessed_format().ok()?.into_decoder().ok()?;
    let turned = from.orientation().ok();
    let mut image = DynamicImage::from_decoder(from).ok()?;
    if let Some(turned) = turned {
        image.apply_orientation(turned);
    }
    if image.width().max(image.height()) > longest {
        image = image.resize(longest, longest, FilterType::CatmullRom);
    }
    let mut out = std::io::Cursor::new(vec![]);
    image.to_rgba8().write_to(&mut out, ImageFormat::Png).ok()?;
    Some(out.into_inner())
}
/// 应用或文件的图标，直接给界面显示。大小由系统定，是 32。
#[cfg(windows)]
pub fn icons(paths: &[&std::path::Path], _side: u32) -> Vec<Option<String>> {
    let all: Vec<_> = paths.iter().map(|path| crate::quoted(&path.to_string_lossy())).collect();
    // 文件夹自己取不出图标，资源管理器的图标就是文件夹
    let script = format!("Add-Type -AssemblyName System.Drawing; foreach ($p in @({})) {{ try {{ if (Test-Path -LiteralPath $p -PathType Container) {{ $p = \"$env:windir\\explorer.exe\" }}; $s = New-Object IO.MemoryStream; [Drawing.Icon]::ExtractAssociatedIcon($p).ToBitmap().Save($s, [Drawing.Imaging.ImageFormat]::Png); [Convert]::ToBase64String($s.ToArray()) }} catch {{ '' }} }}", all.join(","));
    let out = crate::run("powershell", &["-NoProfile", "-Command", &script]).map_or(String::new(), |done| done.out);
    let mut lines = out.lines().map(str::trim);
    paths.iter().map(|_| lines.next().filter(|line| !line.is_empty()).map(|line| format!("data:image/png;base64,{line}"))).collect()
}
