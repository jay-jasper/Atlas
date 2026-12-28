//! 认出图片里的文字，全在本机做。系统没有现成的二维码识别，所以不认二维码。

use windows::{
    Graphics::Imaging::{BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat},
    Media::Ocr::OcrEngine,
    Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
    Win32::{
        System::SystemInformation::GetTickCount,
        UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
    },
};

/// 多少秒没人碰键盘和鼠标。
pub fn idle() -> f64 {
    let mut last = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    unsafe {
        _ = GetLastInputInfo(&mut last);
        // 这个计数四十九天转一圈
        f64::from(GetTickCount().wrapping_sub(last.dwTime)) / 1000.0
    }
}

/// 文字，一行一行。认哪些语言，看用户在系统里装了哪些。
pub fn recognize(image: &[u8]) -> Result<(String, Vec<String>), String> {
    crate::images::com();
    read(image).map(|text| (text, vec![])).map_err(|e| e.message())
}

fn read(image: &[u8]) -> windows::core::Result<String> {
    let most = OcrEngine::MaxImageDimension()?;
    let smaller = crate::images::pixels(image).filter(|(w, h)| w.max(h) > &(most as isize)).and_then(|_| crate::images::thumbnail(image, most.into()));
    let stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&stream)?;
    writer.WriteBytes(smaller.as_deref().unwrap_or(image))?;
    writer.StoreAsync()?.join()?;
    writer.DetachStream()?;
    stream.Seek(0)?;
    let picture = BitmapDecoder::CreateAsync(&stream)?.join()?;
    let picture = picture.GetSoftwareBitmapConvertedAsync(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Premultiplied)?.join()?;
    let found = OcrEngine::TryCreateFromUserProfileLanguages()?.RecognizeAsync(&picture)?.join()?;
    let lines: Vec<String> = found.Lines()?.into_iter().filter_map(|line| Some(line.Text().ok()?.to_string())).collect();
    Ok(lines.join("\n"))
}
