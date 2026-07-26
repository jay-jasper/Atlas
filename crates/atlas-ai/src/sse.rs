//! Incremental parser for OpenAI-compatible SSE chat streams.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SseEvent {
    ContentDelta(String),
    ReasoningDelta(String),
    Done,
    Other,
}

#[derive(Default)]
pub struct SseParser {
    buf: Vec<u8>,
}

impl SseParser {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed a raw chunk; returns the events completed by this chunk.
    /// A partial trailing line is kept in the buffer for the next feed.
    pub fn feed(&mut self, chunk: &[u8]) -> Vec<SseEvent> {
        self.buf.extend_from_slice(chunk);
        let mut events = Vec::new();

        while let Some(newline) = self.buf.iter().position(|byte| *byte == b'\n') {
            let mut line: Vec<u8> = self.buf.drain(..=newline).collect();
            while matches!(line.last(), Some(b'\n' | b'\r')) {
                line.pop();
            }
            match std::str::from_utf8(&line) {
                Ok(line) => events.extend(Self::parse_line(line)),
                Err(_) => events.push(SseEvent::Other),
            }
        }
        events
    }

    fn parse_line(line: &str) -> Vec<SseEvent> {
        let Some(payload) = line.strip_prefix("data:").map(str::trim_start) else {
            return Vec::new();
        };
        if payload.is_empty() {
            return Vec::new();
        }
        if payload == "[DONE]" {
            return vec![SseEvent::Done];
        }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(payload) else {
            return vec![SseEvent::Other];
        };
        let delta = value.pointer("/choices/0/delta");
        let mut events = Vec::new();
        let reasoning = delta
            .and_then(|value| value.get("reasoning_content"))
            .or_else(|| delta.and_then(|value| value.get("reasoning")))
            .and_then(serde_json::Value::as_str);
        if let Some(text) = reasoning.filter(|text| !text.is_empty()) {
            events.push(SseEvent::ReasoningDelta(text.to_owned()));
        }
        if let Some(text) = delta
            .and_then(|value| value.get("content"))
            .and_then(serde_json::Value::as_str)
            .filter(|text| !text.is_empty())
        {
            events.push(SseEvent::ContentDelta(text.to_owned()));
        }
        if events.is_empty() {
            events.push(SseEvent::Other);
        }
        events
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_delta_stream() {
        let mut parser = SseParser::new();
        // First chunk ends mid-line.
        let first = parser.feed(b"data: {\"choices\":[{\"delta\":{\"content\":\"He\"}}]}\ndata: {\"choices\":[{\"delta\":{\"con");
        assert_eq!(first, vec![SseEvent::ContentDelta("He".into())]);

        let second = parser.feed(b"tent\":\"llo\"}}]}\n");
        assert_eq!(second, vec![SseEvent::ContentDelta("llo".into())]);
    }

    #[test]
    fn parses_reasoning_and_content_from_one_event() {
        let mut parser = SseParser::new();
        let events = parser.feed(
            concat!(
                "data: {\"choices\":[{\"delta\":{",
                "\"reasoning_content\":\"check\",",
                "\"content\":\"answer\"}}]}\n"
            )
            .as_bytes(),
        );
        assert_eq!(
            events,
            vec![
                SseEvent::ReasoningDelta("check".into()),
                SseEvent::ContentDelta("answer".into()),
            ]
        );
    }

    #[test]
    fn accepts_reasoning_compatibility_field() {
        let mut parser = SseParser::new();
        assert_eq!(
            parser.feed(b"data: {\"choices\":[{\"delta\":{\"reasoning\":\"why\"}}]}\n"),
            vec![SseEvent::ReasoningDelta("why".into())]
        );
    }

    #[test]
    fn preserves_split_utf8_event_data() {
        let mut parser = SseParser::new();
        let input = "data: {\"choices\":[{\"delta\":{\"content\":\"你好\"}}]}\n".as_bytes();
        let scalar = input
            .windows("好".len())
            .position(|window| window == "好".as_bytes())
            .unwrap();
        assert!(parser.feed(&input[..scalar + 1]).is_empty());
        assert_eq!(
            parser.feed(&input[scalar + 1..]),
            vec![SseEvent::ContentDelta("你好".into())]
        );
    }

    #[test]
    fn handles_done_marker() {
        let mut parser = SseParser::new();
        let events = parser.feed(b"data: [DONE]\n");
        assert_eq!(events, vec![SseEvent::Done]);
    }

    #[test]
    fn ignores_comments_and_unknown() {
        let mut parser = SseParser::new();
        let events = parser.feed(b": keepalive\ndata: not-json\ndata: {\"choices\":[]}\n\n");
        assert_eq!(events, vec![SseEvent::Other, SseEvent::Other]);
    }
}
