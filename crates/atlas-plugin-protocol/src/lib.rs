use atlas_ui_schema::{UiEvent, UiNode, UiPatch};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};

pub const PROTOCOL_VERSION: u16 = 1;
pub const MAX_FRAME_BYTES: usize = 1024 * 1024;
const FRAME_PREFIX_BYTES: usize = size_of::<u32>();

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Envelope {
    pub protocol_version: u16,
    pub plugin_id: String,
    pub command_id: String,
    pub instance_id: String,
    pub request_id: String,
    pub message: MessageKind,
}

impl Envelope {
    pub fn new(
        plugin_id: impl Into<String>,
        command_id: impl Into<String>,
        instance_id: impl Into<String>,
        request_id: impl Into<String>,
        message: MessageKind,
    ) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            plugin_id: plugin_id.into(),
            command_id: command_id.into(),
            instance_id: instance_id.into(),
            request_id: request_id.into(),
            message,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "payload", rename_all = "kebab-case")]
pub enum MessageKind {
    Hello(Hello),
    HelloAck(HelloAck),
    Start(CommandStart),
    Cancel,
    Shutdown,
    Health,
    UiOpen(UiOpen),
    UiPatch(UiPatch),
    UiClose,
    UiEvent(UiEvent),
    CapabilityRequest(CapabilityRequest),
    CapabilityResponse(CapabilityResponse),
    Log(DiagnosticEvent),
    Metric(ResourceMetric),
    RuntimeError(RuntimeFailure),
    DispatchComplete,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hello {
    pub nonce: [u8; 32],
    pub package_root: [u8; 32],
    pub min_version: u16,
    pub max_version: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HelloAck {
    pub nonce: [u8; 32],
    pub package_root: [u8; 32],
    pub selected_version: u16,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CommandStart {
    pub arguments: Vec<String>,
    pub environment: Vec<(String, String)>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UiOpen {
    pub title: String,
    pub root: UiNode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CapabilityRequest {
    #[serde(default)]
    pub request_id: Option<String>,
    pub capability: String,
    pub operation: String,
    pub resource: Option<String>,
    pub payload: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CapabilityResponse {
    pub granted: bool,
    pub payload: Vec<u8>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiagnosticEvent {
    pub level: DiagnosticLevel,
    pub target: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DiagnosticLevel {
    Trace,
    Debug,
    Info,
    Warn,
    Error,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResourceMetric {
    pub cpu_time_millis: u64,
    pub resident_memory_bytes: u64,
    pub emitted_at_unix_millis: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuntimeFailure {
    pub code: String,
    pub message: String,
    pub recoverable: bool,
}

pub const MAX_WEBVIEW_AUTOMATION_STEPS: usize = 32;
pub const MAX_WEBVIEW_SELECTORS: usize = 16;
pub const MAX_WEBVIEW_SELECTOR_BYTES: usize = 2_048;
pub const MAX_WEBVIEW_VALUE_BYTES: usize = 256 * 1_024;
pub const MAX_WEBVIEW_TIMEOUT_MS: u64 = 30_000;
pub const MAX_WEBVIEW_TEXT_FILTERS: usize = 16;
pub const MAX_WEBVIEW_TEXT_FILTER_BYTES: usize = 512;
pub const MAX_WEBVIEW_DELAY_MS: u64 = 2_000;
pub const MAX_WEBVIEW_FILE_HANDLE_BYTES: usize = 128;
pub const MAX_WEBVIEW_FILE_NAME_BYTES: usize = 255;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebViewAutomationRequest {
    pub node_id: String,
    pub expected_host: String,
    pub timeout_ms: u64,
    pub steps: Vec<WebViewAutomationStep>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebViewAutomationStep {
    pub kind: WebViewAutomationStepKind,
    pub selectors: Vec<String>,
    pub value: Option<String>,
    #[serde(default)]
    pub match_policy: SelectorMatch,
    pub format: Option<ExtractionFormat>,
    pub stable_ms: Option<u64>,
    #[serde(default)]
    pub texts: Vec<String>,
    #[serde(default)]
    pub exclude_texts: Vec<String>,
    #[serde(default)]
    pub exact_text: bool,
    #[serde(default)]
    pub optional: bool,
    pub delay_ms: Option<u64>,
    pub file_handle: Option<String>,
    pub suggested_name: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WebViewAutomationStepKind {
    Wait,
    ReplaceText,
    Click,
    Hover,
    WaitForStableContent,
    Extract,
    UploadFile,
    DownloadImage,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SelectorMatch {
    #[default]
    FirstVisible,
    LastVisible,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExtractionFormat {
    Text,
    SanitizedHtml,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebViewAutomationResponse {
    pub node_id: String,
    pub completed_steps: usize,
    pub output: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WebViewAutomationError {
    EmptyNodeId,
    InvalidHost,
    InvalidTimeout,
    EmptySteps,
    TooManySteps,
    EmptySelectors,
    TooManySelectors,
    SelectorTooLong,
    ValueTooLong,
    TooManyTextFilters,
    TextFilterTooLong,
    FileHandleTooLong,
    FileNameTooLong,
    InvalidFileName,
    InvalidStep,
}

impl WebViewAutomationRequest {
    pub fn validate(&self) -> Result<(), WebViewAutomationError> {
        if self.node_id.trim().is_empty() {
            return Err(WebViewAutomationError::EmptyNodeId);
        }

        let expected_host = self.expected_host.trim().trim_end_matches('.');
        if self.expected_host.contains("://")
            || expected_host.is_empty()
            || url::Host::parse(expected_host).is_err()
        {
            return Err(WebViewAutomationError::InvalidHost);
        }

        if self.timeout_ms == 0 || self.timeout_ms > MAX_WEBVIEW_TIMEOUT_MS {
            return Err(WebViewAutomationError::InvalidTimeout);
        }
        if self.steps.is_empty() {
            return Err(WebViewAutomationError::EmptySteps);
        }
        if self.steps.len() > MAX_WEBVIEW_AUTOMATION_STEPS {
            return Err(WebViewAutomationError::TooManySteps);
        }

        for step in &self.steps {
            if step.selectors.is_empty() {
                return Err(WebViewAutomationError::EmptySelectors);
            }
            if step.selectors.len() > MAX_WEBVIEW_SELECTORS {
                return Err(WebViewAutomationError::TooManySelectors);
            }
            if step
                .selectors
                .iter()
                .any(|selector| selector.trim().is_empty())
            {
                return Err(WebViewAutomationError::EmptySelectors);
            }
            if step
                .selectors
                .iter()
                .any(|selector| selector.len() > MAX_WEBVIEW_SELECTOR_BYTES)
            {
                return Err(WebViewAutomationError::SelectorTooLong);
            }
            if step
                .value
                .as_ref()
                .is_some_and(|value| value.len() > MAX_WEBVIEW_VALUE_BYTES)
            {
                return Err(WebViewAutomationError::ValueTooLong);
            }
            if step.texts.len() > MAX_WEBVIEW_TEXT_FILTERS
                || step.exclude_texts.len() > MAX_WEBVIEW_TEXT_FILTERS
            {
                return Err(WebViewAutomationError::TooManyTextFilters);
            }
            if step
                .texts
                .iter()
                .chain(&step.exclude_texts)
                .any(|text| text.trim().is_empty() || text.len() > MAX_WEBVIEW_TEXT_FILTER_BYTES)
            {
                return Err(WebViewAutomationError::TextFilterTooLong);
            }
            if step
                .file_handle
                .as_ref()
                .is_some_and(|handle| handle.len() > MAX_WEBVIEW_FILE_HANDLE_BYTES)
            {
                return Err(WebViewAutomationError::FileHandleTooLong);
            }
            if step
                .suggested_name
                .as_ref()
                .is_some_and(|name| name.len() > MAX_WEBVIEW_FILE_NAME_BYTES)
            {
                return Err(WebViewAutomationError::FileNameTooLong);
            }
            if step
                .delay_ms
                .is_some_and(|delay| delay > MAX_WEBVIEW_DELAY_MS)
            {
                return Err(WebViewAutomationError::InvalidStep);
            }

            let valid = match step.kind {
                WebViewAutomationStepKind::ReplaceText => {
                    step.value.is_some() && step.has_no_advanced_fields()
                }
                WebViewAutomationStepKind::Extract => {
                    step.format.is_some() && step.has_no_advanced_fields()
                }
                WebViewAutomationStepKind::WaitForStableContent => {
                    step.stable_ms
                        .is_some_and(|value| value > 0 && value <= 10_000)
                        && step.has_no_advanced_fields()
                }
                WebViewAutomationStepKind::Wait => step.has_no_advanced_fields(),
                WebViewAutomationStepKind::Click | WebViewAutomationStepKind::Hover => {
                    step.value.is_none()
                        && step.format.is_none()
                        && step.stable_ms.is_none()
                        && step.file_handle.is_none()
                        && step.suggested_name.is_none()
                }
                WebViewAutomationStepKind::UploadFile => {
                    step.file_handle.as_deref().is_some_and(valid_file_handle)
                        && step.value.is_none()
                        && step.format.is_none()
                        && step.stable_ms.is_none()
                        && step.texts.is_empty()
                        && step.exclude_texts.is_empty()
                        && !step.exact_text
                        && !step.optional
                        && step.delay_ms.is_none()
                        && step.suggested_name.is_none()
                }
                WebViewAutomationStepKind::DownloadImage => {
                    step.suggested_name
                        .as_deref()
                        .is_some_and(valid_image_file_name)
                        && step.value.is_none()
                        && step.format.is_none()
                        && step.stable_ms.is_none()
                        && step.file_handle.is_none()
                        && step.texts.is_empty()
                        && step.exclude_texts.is_empty()
                        && !step.exact_text
                        && !step.optional
                }
            };
            if !valid {
                if step.kind == WebViewAutomationStepKind::DownloadImage
                    && step
                        .suggested_name
                        .as_deref()
                        .is_some_and(|name| !valid_image_file_name(name))
                {
                    return Err(WebViewAutomationError::InvalidFileName);
                }
                return Err(WebViewAutomationError::InvalidStep);
            }
        }

        Ok(())
    }
}

impl WebViewAutomationStep {
    fn has_no_advanced_fields(&self) -> bool {
        self.texts.is_empty()
            && self.exclude_texts.is_empty()
            && !self.exact_text
            && !self.optional
            && self.delay_ms.is_none()
            && self.file_handle.is_none()
            && self.suggested_name.is_none()
    }
}

fn valid_file_handle(handle: &str) -> bool {
    let bytes = handle.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => *byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

fn valid_image_file_name(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed != name
        || name.contains('/')
        || name.contains('\\')
        || name == "."
        || name == ".."
    {
        return false;
    }
    let extension = name
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase());
    matches!(
        extension.as_deref(),
        Some("png" | "jpg" | "jpeg" | "gif" | "webp")
    )
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum FrameError {
    #[error("frame is missing its 4-byte length prefix")]
    MissingLengthPrefix,
    #[error("frame body is {0} bytes, exceeding the {MAX_FRAME_BYTES}-byte limit")]
    FrameTooLarge(usize),
    #[error("frame declares {declared} body bytes but contains {actual}")]
    LengthMismatch { declared: usize, actual: usize },
    #[error("protocol version {0} is unsupported")]
    UnsupportedProtocolVersion(u16),
    #[error("failed to encode protocol frame: {0}")]
    Encode(String),
    #[error("failed to decode protocol frame: {0}")]
    Decode(String),
    #[error("protocol I/O failed: {0}")]
    Io(String),
}

pub fn encode_frame(envelope: &Envelope) -> Result<Vec<u8>, FrameError> {
    validate_protocol_version(envelope.protocol_version)?;
    let body =
        serde_cbor::to_vec(envelope).map_err(|error| FrameError::Encode(error.to_string()))?;
    if body.len() > MAX_FRAME_BYTES {
        return Err(FrameError::FrameTooLarge(body.len()));
    }

    let body_len = u32::try_from(body.len()).map_err(|_| FrameError::FrameTooLarge(body.len()))?;
    let mut frame = Vec::with_capacity(FRAME_PREFIX_BYTES + body.len());
    frame.extend_from_slice(&body_len.to_be_bytes());
    frame.extend_from_slice(&body);
    Ok(frame)
}

pub fn decode_frame(frame: &[u8]) -> Result<Envelope, FrameError> {
    if frame.len() < FRAME_PREFIX_BYTES {
        return Err(FrameError::MissingLengthPrefix);
    }

    let declared = u32::from_be_bytes(
        frame[..FRAME_PREFIX_BYTES]
            .try_into()
            .expect("length prefix size was checked"),
    ) as usize;
    if declared > MAX_FRAME_BYTES {
        return Err(FrameError::FrameTooLarge(declared));
    }

    let body = &frame[FRAME_PREFIX_BYTES..];
    if body.len() > MAX_FRAME_BYTES {
        return Err(FrameError::FrameTooLarge(body.len()));
    }
    if body.len() != declared {
        return Err(FrameError::LengthMismatch {
            declared,
            actual: body.len(),
        });
    }

    let envelope: Envelope =
        serde_cbor::from_slice(body).map_err(|error| FrameError::Decode(error.to_string()))?;
    validate_protocol_version(envelope.protocol_version)?;
    Ok(envelope)
}

pub fn read_frame(reader: &mut impl Read) -> Result<Envelope, FrameError> {
    let mut prefix = [0_u8; FRAME_PREFIX_BYTES];
    reader
        .read_exact(&mut prefix)
        .map_err(|error| FrameError::Io(error.to_string()))?;
    let declared = u32::from_be_bytes(prefix) as usize;
    if declared > MAX_FRAME_BYTES {
        return Err(FrameError::FrameTooLarge(declared));
    }
    let mut frame = Vec::with_capacity(FRAME_PREFIX_BYTES + declared);
    frame.extend_from_slice(&prefix);
    frame.resize(FRAME_PREFIX_BYTES + declared, 0);
    reader
        .read_exact(&mut frame[FRAME_PREFIX_BYTES..])
        .map_err(|error| FrameError::Io(error.to_string()))?;
    decode_frame(&frame)
}

pub fn write_frame(writer: &mut impl Write, envelope: &Envelope) -> Result<(), FrameError> {
    let frame = encode_frame(envelope)?;
    writer
        .write_all(&frame)
        .map_err(|error| FrameError::Io(error.to_string()))?;
    writer
        .flush()
        .map_err(|error| FrameError::Io(error.to_string()))
}

fn validate_protocol_version(version: u16) -> Result<(), FrameError> {
    if version == 0 {
        Err(FrameError::UnsupportedProtocolVersion(version))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_webview_automation_step() -> WebViewAutomationStep {
        WebViewAutomationStep {
            kind: WebViewAutomationStepKind::Wait,
            selectors: vec!["textarea".into()],
            value: None,
            match_policy: SelectorMatch::FirstVisible,
            format: None,
            stable_ms: None,
            texts: Vec::new(),
            exclude_texts: Vec::new(),
            exact_text: false,
            optional: false,
            delay_ms: None,
            file_handle: None,
            suggested_name: None,
        }
    }

    fn valid_webview_automation_request() -> WebViewAutomationRequest {
        WebViewAutomationRequest {
            node_id: "chatgpt-pane".into(),
            expected_host: "chatgpt.com".into(),
            timeout_ms: 15_000,
            steps: vec![
                valid_webview_automation_step(),
                WebViewAutomationStep {
                    kind: WebViewAutomationStepKind::Extract,
                    selectors: vec!["[data-message-author-role=assistant]".into()],
                    value: None,
                    match_policy: SelectorMatch::LastVisible,
                    format: Some(ExtractionFormat::SanitizedHtml),
                    stable_ms: None,
                    texts: Vec::new(),
                    exclude_texts: Vec::new(),
                    exact_text: false,
                    optional: false,
                    delay_ms: None,
                    file_handle: None,
                    suggested_name: None,
                },
            ],
        }
    }

    #[test]
    fn validates_webview_automation_plan() {
        assert_eq!(valid_webview_automation_request().validate(), Ok(()));
    }

    #[test]
    fn rejects_unbounded_webview_automation() {
        let mut request = valid_webview_automation_request();
        request.expected_host = "http://evil.example".into();
        assert_eq!(request.validate(), Err(WebViewAutomationError::InvalidHost));

        request.expected_host = "example.com".into();
        request.steps.clear();
        assert_eq!(request.validate(), Err(WebViewAutomationError::EmptySteps));

        request.steps = vec![valid_webview_automation_step(); MAX_WEBVIEW_AUTOMATION_STEPS + 1];
        assert_eq!(
            request.validate(),
            Err(WebViewAutomationError::TooManySteps)
        );

        request.steps = vec![WebViewAutomationStep {
            kind: WebViewAutomationStepKind::ReplaceText,
            selectors: vec![],
            value: Some("hello".into()),
            match_policy: SelectorMatch::FirstVisible,
            format: None,
            stable_ms: None,
            texts: Vec::new(),
            exclude_texts: Vec::new(),
            exact_text: false,
            optional: false,
            delay_ms: None,
            file_handle: None,
            suggested_name: None,
        }];
        assert_eq!(
            request.validate(),
            Err(WebViewAutomationError::EmptySelectors)
        );

        request.steps[0].selectors = vec!["textarea".into()];
        request.steps[0].value = Some("x".repeat(MAX_WEBVIEW_VALUE_BYTES + 1));
        assert_eq!(
            request.validate(),
            Err(WebViewAutomationError::ValueTooLong)
        );
    }

    #[test]
    fn validates_advanced_webview_automation_steps() {
        let mut request = valid_webview_automation_request();
        request.steps = vec![
            WebViewAutomationStep {
                kind: WebViewAutomationStepKind::Click,
                selectors: vec!["button".into()],
                value: None,
                match_policy: SelectorMatch::FirstVisible,
                format: None,
                stable_ms: None,
                texts: vec!["Deep Research".into(), "深度研究".into()],
                exclude_texts: vec!["Search".into()],
                exact_text: false,
                optional: true,
                delay_ms: Some(500),
                file_handle: None,
                suggested_name: None,
            },
            WebViewAutomationStep {
                kind: WebViewAutomationStepKind::Hover,
                selectors: vec!["generated-image".into()],
                value: None,
                match_policy: SelectorMatch::LastVisible,
                format: None,
                stable_ms: None,
                texts: Vec::new(),
                exclude_texts: Vec::new(),
                exact_text: false,
                optional: false,
                delay_ms: Some(50),
                file_handle: None,
                suggested_name: None,
            },
            WebViewAutomationStep {
                kind: WebViewAutomationStepKind::UploadFile,
                selectors: vec!["input[type=file]".into()],
                value: None,
                match_policy: SelectorMatch::FirstVisible,
                format: None,
                stable_ms: None,
                texts: Vec::new(),
                exclude_texts: Vec::new(),
                exact_text: false,
                optional: false,
                delay_ms: None,
                file_handle: Some("550e8400-e29b-41d4-a716-446655440000".into()),
                suggested_name: None,
            },
            WebViewAutomationStep {
                kind: WebViewAutomationStepKind::DownloadImage,
                selectors: vec!["img.generated".into()],
                value: None,
                match_policy: SelectorMatch::LastVisible,
                format: None,
                stable_ms: None,
                texts: Vec::new(),
                exclude_texts: Vec::new(),
                exact_text: false,
                optional: false,
                delay_ms: None,
                file_handle: None,
                suggested_name: Some("generated-image.png".into()),
            },
        ];
        assert_eq!(request.validate(), Ok(()));

        let encoded = serde_cbor::to_vec(&request).unwrap();
        let decoded: WebViewAutomationRequest = serde_cbor::from_slice(&encoded).unwrap();
        assert_eq!(decoded, request);
    }

    #[test]
    fn rejects_invalid_advanced_webview_automation_fields() {
        let mut request = valid_webview_automation_request();
        request.steps[0].delay_ms = Some(MAX_WEBVIEW_DELAY_MS + 1);
        assert_eq!(request.validate(), Err(WebViewAutomationError::InvalidStep));

        request.steps[0].delay_ms = None;
        request.steps[0].texts = vec!["x".repeat(MAX_WEBVIEW_TEXT_FILTER_BYTES + 1)];
        assert_eq!(
            request.validate(),
            Err(WebViewAutomationError::TextFilterTooLong)
        );

        request.steps[0].texts = vec!["x".into(); MAX_WEBVIEW_TEXT_FILTERS + 1];
        assert_eq!(
            request.validate(),
            Err(WebViewAutomationError::TooManyTextFilters)
        );

        request.steps[0] = valid_webview_automation_step();
        request.steps[0].kind = WebViewAutomationStepKind::UploadFile;
        assert_eq!(request.validate(), Err(WebViewAutomationError::InvalidStep));

        request.steps[0].file_handle = Some("x".repeat(MAX_WEBVIEW_FILE_HANDLE_BYTES + 1));
        assert_eq!(
            request.validate(),
            Err(WebViewAutomationError::FileHandleTooLong)
        );

        request.steps[0] = valid_webview_automation_step();
        request.steps[0].kind = WebViewAutomationStepKind::DownloadImage;
        request.steps[0].suggested_name = Some("../secret.png".into());
        assert_eq!(
            request.validate(),
            Err(WebViewAutomationError::InvalidFileName)
        );

        request.steps[0].suggested_name = Some("generated.svg".into());
        assert_eq!(
            request.validate(),
            Err(WebViewAutomationError::InvalidFileName)
        );

        request.steps[0].suggested_name =
            Some(format!("{}.png", "x".repeat(MAX_WEBVIEW_FILE_NAME_BYTES)));
        assert_eq!(
            request.validate(),
            Err(WebViewAutomationError::FileNameTooLong)
        );
    }
}
