//! 认出图片里的文字和二维码，全在本机做。

use objc2::{AnyThread, rc::autoreleasepool};
use objc2_core_graphics::{CGEventSource, CGEventSourceStateID, CGEventType};
use objc2_foundation::{NSArray, NSData, NSDictionary, NSString};
use objc2_vision::{VNDetectBarcodesRequest, VNImageRequestHandler, VNRecognizeTextRequest, VNRequest};

/// 多少秒没人碰键盘和鼠标。
pub fn idle() -> f64 {
    CGEventSource::seconds_since_last_event_type(CGEventSourceStateID::CombinedSessionState, CGEventType(u32::MAX))
}

/// 文字，一行一行；和二维码、条码里的内容。
pub fn recognize(image: &[u8]) -> Result<(String, Vec<String>), String> {
    autoreleasepool(|_| {
        let texts = VNRecognizeTextRequest::new();
        let languages = ["zh-Hans", "zh-Hant", "en-US"].map(NSString::from_str);
        texts.setRecognitionLanguages(&NSArray::from_retained_slice(&languages));
        texts.setUsesLanguageCorrection(true);
        let codes = unsafe { VNDetectBarcodesRequest::new() };
        let requests: [&VNRequest; 2] = [&texts, &codes];
        let handler =
            VNImageRequestHandler::initWithData_options(VNImageRequestHandler::alloc(), &NSData::with_bytes(image), &NSDictionary::new());
        handler.performRequests_error(&NSArray::from_slice(&requests)).map_err(|e| e.localizedDescription().to_string())?;
        let lines = texts.results().into_iter().flatten().filter_map(|line| Some(line.topCandidates(1).firstObject()?.string().to_string()));
        let found = unsafe { codes.results() }.into_iter().flatten().filter_map(|code| Some(unsafe { code.payloadStringValue() }?.to_string()));
        Ok((lines.collect::<Vec<_>>().join("\n"), found.collect()))
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_nothing_from_an_empty_picture() {
        let blank = crate::clipboard::board::tests::picture();
        assert_eq!(super::recognize(&blank).unwrap(), (String::new(), vec![]));
        assert!(super::recognize(b"not an image").is_err());
    }
}
