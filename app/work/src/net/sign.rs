//! S3 的签名（AWS 第四版）。R2、MinIO、OSS、COS、B2 都认。

use chrono::{DateTime, Utc};
use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};
use tool::net::reqwest::Url;

use crate::read::hex;

/// 内容不算进签名：大文件不用先读一遍。
pub const UNSIGNED: &str = "UNSIGNED-PAYLOAD";

pub struct Signer<'a> {
    pub key: &'a str,
    pub secret: &'a str,
    pub region: &'a str,
}
fn mac(key: &[u8], text: &str) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("多长的钥匙都行");
    mac.update(text.as_bytes());
    mac.finalize().into_bytes().to_vec()
}
fn escape(text: &str) -> String {
    text.bytes().map(|byte| if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) { char::from(byte).to_string() } else { format!("%{byte:02X}") }).collect()
}
impl Signer<'_> {
    /// 要另外带上的请求头。`headers` 是也要算进去的，名字是小写。
    pub fn sign(&self, method: &str, url: &Url, headers: &[(&str, &str)], now: DateTime<Utc>, hash: &str) -> Vec<(&'static str, String)> {
        let time = now.format("%Y%m%dT%H%M%SZ").to_string();
        let day = &time[..8];
        let host = url.host_str().unwrap_or("").to_owned() + &url.port().map_or(String::new(), |port| format!(":{port}"));
        let mut all: Vec<(&str, &str)> = headers.iter().copied().chain([("host", host.as_str()), ("x-amz-date", &time), ("x-amz-content-sha256", hash)]).collect();
        all.sort_unstable();
        let names = all.iter().map(|one| one.0).collect::<Vec<_>>().join(";");
        let lines: String = all.iter().map(|(name, value)| format!("{name}:{}\n", value.trim())).collect();
        let mut query: Vec<String> = url.query_pairs().map(|(name, value)| format!("{}={}", escape(&name), escape(&value))).collect();
        query.sort_unstable();
        let canon = format!("{method}\n{}\n{}\n{lines}\n{names}\n{hash}", url.path(), query.join("&"));
        let scope = format!("{day}/{}/s3/aws4_request", self.region);
        let text = format!("AWS4-HMAC-SHA256\n{time}\n{scope}\n{}", hex(Sha256::digest(canon)));
        let step = [day, self.region, "s3", "aws4_request"].iter().fold(format!("AWS4{}", self.secret).into_bytes(), |key, part| mac(&key, part));
        let sign = format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={names}, Signature={}", self.key, hex(mac(&step, &text)));
        vec![("x-amz-content-sha256", hash.to_owned()), ("authorization", sign), ("x-amz-date", time)]
    }
}

/// AWS 文档里的两个算例。
#[test]
fn signs_like_the_docs() {
    let signer = Signer { key: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" };
    let at = DateTime::from_timestamp(1_369_353_600, 0).unwrap();
    let sign = |url: &str, headers: &[(&str, &str)]| signer.sign("GET", &Url::parse(url).unwrap(), headers, at, &hex(Sha256::digest("")))[1].1.clone();
    assert!(sign("https://examplebucket.s3.amazonaws.com/test.txt", &[("range", "bytes=0-9")]).ends_with("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"));
    assert!(sign("https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J", &[]).ends_with("Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"));
}
