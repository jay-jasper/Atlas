//! 证书：别人靠它的指纹认出是同一台电脑，所以做一次就一直用。

use std::{fs, io::Write, path::Path, sync::Arc};

use rustls::{
    ClientConfig, DigitallySignedStruct, Error, ServerConfig, SignatureScheme,
    client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    crypto::{CryptoProvider, ring, verify_tls13_signature_with_raw_key},
    pki_types::{CertificateDer, PrivateKeyDer, ServerName, SubjectPublicKeyInfoDer, UnixTime, pem::PemObject},
    sign::{CertifiedKey, SingleCertAndKey},
};
use sha2::{Digest, Sha256};
use tool::{Problem, Result};

use crate::token;

pub struct Me {
    /// 有证书就是它的指纹，没有就是一串随机的字。
    pub print: String,
    pub tls: Option<Arc<ServerConfig>>,
}
/// 数据文件夹里有什么就用什么；都没有才做新的。
pub fn me(folder: &Path) -> Me {
    let made = (|| {
        let own = folder.join("identity.pem");
        if let Some(found) = fs::read(&own).ok().and_then(|text| server(&text)) {
            return Some(found);
        }
        let text = if folder.join("lan.p12").exists() {
            older(&folder.join("lan.p12"))?
        } else if folder.join("id").exists() {
            // 一直用没有证书的办法，换了别人就认不出来
            return None;
        } else {
            fresh()?
        };
        let found = server(text.as_bytes())?;
        let _ = keep(&own, &text);
        Some(found)
    })();
    if let Some((print, config)) = made {
        return Me { print, tls: Some(Arc::new(config)) };
    }
    let file = folder.join("id");
    let print = fs::read_to_string(&file).unwrap_or_else(|_| {
        let made = token();
        let _ = fs::write(&file, &made);
        made
    });
    Me { print, tls: None }
}
/// 里面有私钥，只让自己读。
fn keep(path: &Path, text: &str) -> Result<()> {
    let half = tool::temporary(path);
    let mut open = fs::OpenOptions::new();
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    open.write(true).create_new(true).open(&half)?.write_all(text.as_bytes())?;
    fs::rename(half, path)?;
    Ok(())
}
/// 以前用 Swift 写的那版存成了 p12，密码是固定的。做它的是系统自带的 openssl，读也用它。
#[cfg(target_os = "macos")]
fn older(path: &Path) -> Option<String> {
    tool::run("/usr/bin/openssl", &["pkcs12", "-in", path.to_str()?, "-nodes", "-passin", "pass:atlas"]).ok().filter(|done| done.ok).map(|done| done.out)
}
#[cfg(not(target_os = "macos"))]
fn older(_: &Path) -> Option<String> {
    None
}
fn fresh() -> Option<String> {
    let mut about = rcgen::CertificateParams::default();
    about.distinguished_name.push(rcgen::DnType::CommonName, "LocalSend User");
    let key = rcgen::KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256).ok()?;
    Some(format!("{}{}", about.self_signed(&key).ok()?.pem(), key.serialize_pem()))
}
/// 证书的指纹，和拿着它当主人的设置。
fn server(text: &[u8]) -> Option<(String, ServerConfig)> {
    let (cert, key) = (CertificateDer::from_pem_slice(text).ok()?, PrivateKeyDer::from_pem_slice(text).ok()?);
    let print = print_of(&cert);
    // 不用 `with_single_cert`：openssl 做的是第一版的证书，它不认
    let both = CertifiedKey::new(vec![cert], ring::sign::any_supported_type(&key).ok()?);
    let config = ServerConfig::builder_with_provider(provider()).with_safe_default_protocol_versions().ok()?.with_no_client_auth().with_cert_resolver(Arc::new(SingleCertAndKey::from(both)));
    Some((print, config))
}
/// 为什么用 ring，见 `tool::net`。
#[allow(deprecated)]
fn provider() -> Arc<CryptoProvider> {
    Arc::new(ring::default_provider())
}
pub fn print_of(cert: &[u8]) -> String {
    Sha256::digest(cert).iter().map(|byte| format!("{byte:02X}")).collect()
}

/// 证书是自己签的，只认指纹：和它喊出来的一样才连。没写就都行，手输地址时用。
#[derive(Debug)]
struct Only {
    print: Option<String>,
    provider: Arc<CryptoProvider>,
}
pub fn client(print: Option<String>) -> Result<ClientConfig> {
    let provider = provider();
    let config = ClientConfig::builder_with_provider(provider.clone()).with_safe_default_protocol_versions().map_err(|error| Problem(error.to_string()))?;
    Ok(config.dangerous().with_custom_certificate_verifier(Arc::new(Only { print, provider })).with_no_client_auth())
}
impl ServerCertVerifier for Only {
    fn verify_server_cert(&self, cert: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> std::result::Result<ServerCertVerified, Error> {
        if self.print.as_ref().is_none_or(|print| print.eq_ignore_ascii_case(&print_of(cert))) { Ok(ServerCertVerified::assertion()) } else { Err(Error::General("fingerprint".into())) }
    }
    // 光有证书不算，还要证明它有私钥。
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, signed: &DigitallySignedStruct) -> std::result::Result<HandshakeSignatureValid, Error> {
        let wrong = || Error::InvalidCertificate(rustls::CertificateError::BadSignature);
        let key = SubjectPublicKeyInfoDer::from(key_of(cert).ok_or_else(wrong)?);
        let key = webpki::RawPublicKeyEntity::try_from(&key).map_err(|_| wrong())?;
        let ways = self.provider.signature_verification_algorithms.mapping.iter().find(|one| one.0 == signed.scheme).map_or(&[][..], |one| one.1);
        if ways.iter().any(|way| key.verify_signature(*way, message, signed.signature()).is_ok()) { Ok(HandshakeSignatureValid::assertion()) } else { Err(wrong()) }
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, signed: &DigitallySignedStruct) -> std::result::Result<HandshakeSignatureValid, Error> {
        let key = key_of(cert).ok_or(Error::InvalidCertificate(rustls::CertificateError::BadEncoding))?;
        verify_tls13_signature_with_raw_key(message, &SubjectPublicKeyInfoDer::from(key), signed, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}
/// 证书里的公钥。rustls 自己只看第三版的证书，别的 Mac 上的 Atlas 用的可能是第一版。
fn key_of(cert: &[u8]) -> Option<&[u8]> {
    /// 拆出一段：整段、里面的、后面剩下的。
    fn part(from: &[u8]) -> Option<(&[u8], &[u8], &[u8])> {
        let first = usize::from(*from.get(1)?);
        let (head, size) = if first < 0x80 { (2, first) } else {
            let count = first & 0x7f;
            (2 + count, from.get(2..2 + count).filter(|_| (1..=3).contains(&count))?.iter().fold(0, |sum, byte| sum << 8 | usize::from(*byte)))
        };
        Some((from.get(..head + size)?, &from[head..head + size], &from[head + size..]))
    }
    let mut rest = part(part(cert)?.1)?.1;
    if rest.first() == Some(&0xa0) {
        rest = part(rest)?.2;
    }
    // 编号、签名办法、谁签的、有效期、是谁
    for _ in 0..5 {
        rest = part(rest)?.2;
    }
    Some(part(rest)?.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tool::Scratch;

    #[test]
    fn stays_the_same_computer() {
        let place = Scratch::new("lan-identity");
        let first = me(&place.0);
        assert!(first.tls.is_some() && first.print.len() == 64);
        assert_eq!(me(&place.0).print, first.print);
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&fs::metadata(place.0.join("identity.pem")).unwrap().permissions()) & 0o777, 0o600);
    }
    #[test]
    fn keeps_an_id_without_a_certificate() {
        let place = Scratch::new("lan-id");
        fs::write(place.0.join("id"), "旧的编号").unwrap();
        let me = me(&place.0);
        assert!(me.tls.is_none() && me.print == "旧的编号");
    }
    /// 以前那版怎么做的证书，这里就怎么做一份。
    #[cfg(target_os = "macos")]
    #[test]
    fn keeps_the_certificate_from_before() {
        let place = Scratch::new("lan-p12");
        let at = |name: &str| place.0.join(name).to_str().unwrap().to_owned();
        let openssl = |args: &[&str]| assert!(tool::run("/usr/bin/openssl", args).unwrap().ok);
        openssl(&["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650", "-subj", "/CN=LocalSend User", "-keyout", &at("key"), "-out", &at("cert")]);
        openssl(&["pkcs12", "-export", "-inkey", &at("key"), "-in", &at("cert"), "-out", &at("lan.p12"), "-passout", "pass:atlas"]);
        let cert = CertificateDer::from_pem_slice(&fs::read(at("cert")).unwrap()).unwrap();
        let me = me(&place.0);
        assert!(me.tls.is_some() && me.print == print_of(&cert));
        openssl(&["pkey", "-in", &at("key"), "-pubout", "-outform", "DER", "-out", &at("pub")]);
        assert_eq!(key_of(&cert).unwrap(), fs::read(at("pub")).unwrap());
        assert!((0..cert.len()).all(|n| key_of(&cert[..n]).is_none()), "不完整的不会越界");
    }
}
