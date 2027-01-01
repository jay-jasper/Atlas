//! 授权登录：在系统浏览器里登录、同意，浏览器跳回这台电脑上临时开的端口。
//! 只做官方给第三方用的两家。密码只在对方的网页里输入，这里看不到。

use std::{collections::HashMap, sync::LazyLock, time::{Duration, SystemTime, UNIX_EPOCH}};

use ring::{digest, rand::{SecureRandom, SystemRandom}, signature};
use serde_json::{Value, json};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener, sync::Mutex, time::timeout};
use tool::{net::reqwest::Url, open_link, say, tell};

use crate::{Done, Link, Trouble, client, word};

const ISSUER: &str = "https://auth.openai.com";
const TOKEN: &str = "https://auth.openai.com/api/accounts/oauth/token";
const API: &str = "https://api.openai.com/v1";
/// 同意了用套餐才有这一项。只有它才能拿来问。
const PLAN: &str = "chatgpt.tokens.use.direct";
/// 第一次登录用这个名字登记，对方会发一个自己的编号回来。
const FIRST: &str = "dynamic_agent_client";
const WAIT: Duration = Duration::from_secs(5 * 60);

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |at| at.as_secs())
}
fn coded(bytes: &[u8]) -> String {
    tool::base64(bytes).trim_end_matches('=').replace('+', "-").replace('/', "_")
}
fn decoded(text: &str) -> Option<Vec<u8>> {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let (mut out, mut held, mut bits) = (vec![], 0u32, 0);
    for letter in text.trim_end_matches('=').bytes() {
        held = held << 6 | LETTERS.iter().position(|one| *one == letter)? as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((held >> bits) as u8);
            held &= (1 << bits) - 1;
        }
    }
    Some(out)
}
fn random() -> String {
    let mut bytes = [0; 32];
    SystemRandom::new().fill(&mut bytes).expect("随机数");
    coded(&bytes)
}
fn challenge(verifier: &str) -> String {
    coded(digest::digest(&digest::SHA256, verifier.as_bytes()).as_ref())
}
fn lost() -> Trouble {
    Trouble::new("signin", "登录未完成，请重试", "Sign-in didn’t finish. Try again")
}

/// 登录一家，做完给出要存的东西。`host` 是这台电脑的编号，`old` 是上次登录留下的。
pub async fn start(kind: &str, host: &str, old: &str) -> Done<Value> {
    let door = TcpListener::bind("127.0.0.1:0").await?;
    let port = door.local_addr()?.port();
    let (state, verifier) = (random(), random());
    match kind {
        "chatgpt" => {
            let old: Value = serde_json::from_str(old).unwrap_or_default();
            let (nonce, back) = (random(), format!("http://127.0.0.1:{port}/auth/callback"));
            let known = old["client_id"].as_str();
            let mut url = Url::parse(&format!("{ISSUER}/api/accounts/authorize")).expect("网址");
            url.query_pairs_mut().extend_pairs([
                ("client_id", known.unwrap_or(FIRST)), ("ext_agent_host_id", host), ("response_type", "code"), ("redirect_uri", &back),
                ("scope", &format!("openid profile email offline_access resource.invoke {PLAN}")), ("resource", API),
                ("state", &state), ("nonce", &nonce), ("code_challenge_method", "S256"), ("code_challenge", &challenge(&verifier)),
            ]);
            match (known, old["id_token"].as_str()) {
                (None, _) => _ = url.query_pairs_mut().append_pair("agent_name_hint", "Atlas"),
                (_, Some(hint)) => _ = url.query_pairs_mut().append_pair("id_token_hint", hint),
                _ => {}
            }
            let back_with = browse(door, &url, "/auth/callback", &state).await?;
            let issued = back_with.get("client_id").map(String::as_str);
            let mine = match (known, issued) {
                (Some(known), None) => known,
                (Some(known), Some(issued)) if known == issued => known,
                (None, Some(issued)) if issued != FIRST && !issued.is_empty() => issued,
                _ => return Err(lost()),
            };
            let code = back_with.get("code").ok_or_else(lost)?;
            let answer = trade(&[("grant_type", "authorization_code"), ("client_id", mine), ("code", code), ("code_verifier", &verifier), ("redirect_uri", &back), ("resource", API)]).await?;
            let who = checked(answer["id_token"].as_str().unwrap_or_default(), mine, &nonce).await?;
            if known.is_some() && who["sub"] != old["sub"] {
                return Err(Trouble::new("signin", "登录的账号与原账号不同。如需更换账号，请先退出登录", "That’s a different account. Sign out first to switch accounts"));
            }
            if !word(&answer, "scope").split(' ').any(|one| one == PLAN) {
                return Err(Trouble::new("signin", "已登录，但未授权使用套餐。请重新登录，并在网页上同意授权", "Signed in, but plan use wasn’t approved. Sign in again and approve it on the page"));
            }
            let mut kept = json!({ "client_id": mine, "sub": who["sub"]});
            renew(&mut kept, &answer);
            LATEST.lock().await.insert(mine.to_owned(), kept.clone());
            Ok(json!({ "secret": kept.to_string() }))
        }
        "openrouter" => {
            let mut url = Url::parse("https://openrouter.ai/auth").expect("网址");
            url.query_pairs_mut().extend_pairs([("callback_url", format!("http://localhost:{port}/callback").as_str()), ("code_challenge", &challenge(&verifier)), ("code_challenge_method", "S256"), ("state", &state), ("key_label", "Atlas")]);
            let back = browse(door, &url, "/callback", &state).await?;
            let body = json!({ "code": back.get("code").ok_or_else(lost)?, "code_verifier": verifier, "code_challenge_method": "S256" });
            let answer = client(false).post("https://openrouter.ai/api/v1/auth/keys").header("Content-Type", "application/json").body(body.to_string()).send().await?;
            let answer: Value = answer.json().await.map_err(|_| lost())?;
            Ok(json!({ "secret": answer["key"].as_str().filter(|key| !key.is_empty()).ok_or_else(lost)? }))
        }
        _ => Err(lost()),
    }
}

/// 打开浏览器，等它跳回来。别的网页也能访问这个端口，所以要对上 `state` 才算。
async fn browse(door: TcpListener, url: &Url, path: &str, state: &str) -> Done<HashMap<String, String>> {
    open_link(url.as_str())?;
    let came = timeout(WAIT, async {
        loop {
            let (mut line, _) = door.accept().await?;
            // 只连不说话的不能一直占着
            let mut asked = vec![0; 16 << 10];
            let mut size = 0;
            while !asked[..size].windows(2).any(|two| two == b"\r\n") {
                match timeout(Duration::from_secs(5), line.read(&mut asked[size..])).await {
                    Ok(Ok(more)) if more > 0 => size += more,
                    _ => break,
                }
            }
            let found = heard(&asked[..size], path, state);
            let (zh, en) = match &found {
                Some(found) if found.contains_key("code") => ("已连接。你可以关闭此页面，回到 Atlas。", "Connected. You can close this page and go back to Atlas."),
                Some(_) => ("未能连接。请关闭此页面，回到 Atlas 重试。", "Not connected. Close this page and try again in Atlas."),
                None => ("此页面没有内容。", "Nothing here."),
            };
            let page = format!("<!doctype html><meta charset=utf-8><title>Atlas</title><body style='font:17px -apple-system,sans-serif;display:grid;place-items:center;height:90vh'>{}", say(zh, en));
            let head = if found.is_some() { "200 OK" } else { "404 Not Found" };
            _ = line.write_all(format!("HTTP/1.1 {head}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{page}", page.len()).as_bytes()).await;
            _ = line.shutdown().await;
            if let Some(found) = found {
                return Ok::<_, std::io::Error>(found);
            }
        }
    });
    let found = came.await.map_err(|_| Trouble::new("signin", "五分钟内未完成登录，请重试", "Sign-in wasn’t finished within five minutes. Try again"))??;
    if found.contains_key("error") {
        return Err(Trouble::new("signin", "你没有在网页上同意授权，因此未连接", "You didn’t approve it on the page, so nothing was connected"));
    }
    Ok(found)
}
/// 浏览器问的第一行。不是来找我们的，或者对不上，就是空的。
fn heard(asked: &[u8], path: &str, state: &str) -> Option<HashMap<String, String>> {
    let line = std::str::from_utf8(asked).ok()?.lines().next()?;
    let target = line.strip_prefix("GET ")?.split(' ').next()?;
    let url = Url::parse(&format!("http://127.0.0.1{target}")).ok().filter(|url| url.path() == path)?;
    let all: HashMap<String, String> = url.query_pairs().into_owned().collect();
    (all.get("state").is_some_and(|got| got == state) && (all.contains_key("code") || all.contains_key("error"))).then_some(all)
}

async fn trade(form: &[(&str, &str)]) -> Done<Value> {
    let mut url = Url::parse("http://x").expect("网址");
    let body = url.query_pairs_mut().extend_pairs(form).finish().query().unwrap_or_default().to_owned();
    let answer = client(false).post(TOKEN).header("Content-Type", "application/x-www-form-urlencoded").body(body).send().await?;
    let code = answer.status().as_u16();
    let body: Value = answer.json().await.unwrap_or_default();
    match code {
        200 => Ok(body),
        400..=403 => Err(Trouble::new("signin", "需要重新登录 ChatGPT", "Sign in to ChatGPT again")),
        _ => Err(Trouble::new("busy", "ChatGPT 暂时没有响应，请稍后再试", "ChatGPT isn’t responding. Try again in a moment")),
    }
}
/// 换成新的一套。对方没给新的就留着旧的。
fn renew(kept: &mut Value, answer: &Value) {
    for name in ["access_token", "refresh_token", "id_token"] {
        if answer[name].is_string() {
            kept[name] = answer[name].clone();
        }
    }
    kept["until"] = json!(now() + answer["expires_in"].as_u64().unwrap_or(3600));
}

/// 每个账号最新的一套。旧的换过一次就作废，所以一次只许一个在换。
static LATEST: LazyLock<Mutex<HashMap<String, Value>>> = LazyLock::new(Mutex::default);

/// 现在能用的令牌。快过期就换，换了告诉 Atlas 存起来。
pub async fn token(id: &str, secret: &str) -> Done<String> {
    let given: Value = serde_json::from_str(secret).unwrap_or_default();
    let mine = word(&given, "client_id");
    let mut all = LATEST.lock().await;
    let kept = all.entry(mine.clone()).or_insert(given);
    if kept["until"].as_u64().unwrap_or_default() < now() + 120 {
        let answer = trade(&[("grant_type", "refresh_token"), ("client_id", &mine), ("refresh_token", &word(kept, "refresh_token")), ("resource", API)]).await?;
        renew(kept, &answer);
        tell(&json!({ "id": id, "secret": kept.to_string() }));
    }
    kept["access_token"].as_str().map(str::to_owned).ok_or_else(|| Trouble::new("signin", "需要重新登录 ChatGPT", "Sign in to ChatGPT again"))
}
/// 退出。`false` 是没能通知对方，用户要自己去对方网站断开。
pub async fn end(link: &Link) -> Done<Value> {
    if link.kind != "chatgpt" {
        return Ok(json!(true));
    }
    let given: Value = serde_json::from_str(&link.secret).unwrap_or_default();
    let kept = LATEST.lock().await.remove(&word(&given, "client_id")).unwrap_or(given);
    let told = async {
        let place = about().await.ok()?["revocation_endpoint"].as_str().filter(|url| url.starts_with("https://"))?.to_owned();
        let mut url = Url::parse("http://x").ok()?;
        let body = url.query_pairs_mut().extend_pairs([("token", word(&kept, "refresh_token").as_str()), ("token_type_hint", "refresh_token"), ("client_id", &word(&kept, "client_id"))]).finish().query()?.to_owned();
        let answer = client(false).post(place).header("Content-Type", "application/x-www-form-urlencoded").timeout(Duration::from_secs(15)).body(body).send().await.ok()?;
        answer.status().is_success().then_some(())
    };
    Ok(json!(told.await.is_some()))
}

async fn about() -> Done<Value> {
    Ok(client(false).get(format!("{ISSUER}/.well-known/openid-configuration")).timeout(Duration::from_secs(20)).send().await?.json().await?)
}
/// 身份令牌真是 OpenAI 签的、是给我们这次登录的，才认。
async fn checked(jwt: &str, mine: &str, nonce: &str) -> Done<Value> {
    let place = about().await?["jwks_uri"].as_str().filter(|url| url.starts_with("https://")).ok_or_else(lost)?.to_owned();
    let keys: Value = client(false).get(place).timeout(Duration::from_secs(20)).send().await?.json().await?;
    let who = signed(jwt, &keys).ok_or_else(lost)?;
    let for_us = who["aud"] == mine || who["aud"].as_array().is_some_and(|all| all.iter().any(|one| one == mine));
    let fresh = who["exp"].as_u64().is_some_and(|until| until > now());
    if for_us && fresh && who["iss"].as_str().is_some_and(|iss| iss.trim_end_matches('/') == ISSUER) && who["nonce"] == nonce && who["sub"].is_string() { Ok(who) } else { Err(lost()) }
}
/// 签名对得上，给出里面写的。
fn signed(jwt: &str, keys: &Value) -> Option<Value> {
    let (message, sign) = jwt.rsplit_once('.')?;
    let (head, body) = message.split_once('.')?;
    let head: Value = serde_json::from_slice(&decoded(head)?).ok()?;
    let key = keys["keys"].as_array()?.iter().find(|key| key["kid"] == head["kid"])?;
    let part = |name: &str| decoded(key[name].as_str()?);
    let sign = decoded(sign)?;
    match head["alg"].as_str()? {
        "RS256" => signature::RsaPublicKeyComponents { n: part("n")?, e: part("e")? }.verify(&signature::RSA_PKCS1_2048_8192_SHA256, message.as_bytes(), &sign).ok()?,
        "ES256" => {
            let point = [vec![4], part("x")?, part("y")?].concat();
            signature::UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_FIXED, point).verify(message.as_bytes(), &sign).ok()?;
        }
        _ => return None,
    }
    serde_json::from_slice(&decoded(body)?).ok()
}

#[cfg(test)]
mod tests {
    use ring::signature::KeyPair;

    use super::*;

    #[test]
    fn letters_go_both_ways() {
        for bytes in [&b""[..], b"a", b"ab", b"abc", &[255, 254, 253, 0]] {
            assert_eq!(decoded(&coded(bytes)).unwrap(), bytes);
        }
        assert!(decoded("a b").is_none());
        // RFC 7636 附录 B
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }
    #[test]
    fn only_our_own_visit_counts() {
        let hear = |line: &str| heard(line.as_bytes(), "/auth/callback", "s1");
        assert_eq!(hear("GET /auth/callback?code=c%2B1&state=s1 HTTP/1.1\r\n").unwrap()["code"], "c+1");
        assert!(hear("GET /auth/callback?error=access_denied&state=s1 HTTP/1.1\r\n").unwrap().contains_key("error"));
        for bad in ["GET /auth/callback?code=c&state=s2 HTTP/1.1", "GET /auth/callback?code=c HTTP/1.1", "GET /other?code=c&state=s1 HTTP/1.1", "POST /auth/callback?code=c&state=s1 HTTP/1.1", "GET /auth/callback?state=s1 HTTP/1.1", "\u{0}"] {
            assert!(hear(bad).is_none(), "{bad}");
        }
    }
    #[test]
    fn forged_identities_are_refused() {
        let random = SystemRandom::new();
        let kind = &signature::ECDSA_P256_SHA256_FIXED_SIGNING;
        let pair = signature::EcdsaKeyPair::from_pkcs8(kind, signature::EcdsaKeyPair::generate_pkcs8(kind, &random).unwrap().as_ref(), &random).unwrap();
        let point = pair.public_key().as_ref();
        let keys = json!({ "keys": [{ "kid": "k", "x": coded(&point[1..33]), "y": coded(&point[33..]) }] });
        let make = |head: Value, body: &str| {
            let message = format!("{}.{}", coded(head.to_string().as_bytes()), coded(body.as_bytes()));
            format!("{message}.{}", coded(pair.sign(&random, message.as_bytes()).unwrap().as_ref()))
        };
        let good = make(json!({ "alg": "ES256", "kid": "k" }), r#"{"sub":"u"}"#);
        assert_eq!(signed(&good, &keys).unwrap()["sub"], "u");
        let mut parts: Vec<&str> = good.split('.').collect();
        let other = coded(br#"{"sub":"v"}"#);
        parts[1] = &other;
        assert!(signed(&parts.join("."), &keys).is_none());
        assert!(signed(&make(json!({ "alg": "none", "kid": "k" }), "{}"), &keys).is_none());
        assert!(signed(&make(json!({ "alg": "ES256", "kid": "z" }), "{}"), &keys).is_none());
    }
}
