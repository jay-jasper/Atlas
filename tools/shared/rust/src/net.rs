//! 上网。代理跟着系统设置走，证书也用系统信任的那些。

use std::{
    io::Read,
    sync::{LazyLock, Once},
    time::Duration,
};

pub use reqwest;
use reqwest::blocking::{Client, RequestBuilder, Response};

use crate::{Problem, Result, say};

/// 一次最多收这么多，免得对方一直发把内存占满。
const MOST: u64 = 64 << 20;
/// 自己建连接的程序先叫一下，选好加密用哪一套。
pub fn ready() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // shortcut: ring 没有抗量子算法；换 aws-lc 要多带一套 C 编译工具，程序也大一截，网站开始强制要求时再换
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}
static CLIENT: LazyLock<Client> = LazyLock::new(|| {
    ready();
    Client::builder().cookie_store(true).connect_timeout(Duration::from_secs(20)).timeout(Duration::from_secs(60)).build().expect("网络")
});
pub fn client() -> &'static Client {
    &CLIENT
}
pub fn send(request: RequestBuilder) -> Result<Response> {
    Ok(request.send()?)
}
pub fn body(answer: Response) -> Result<Vec<u8>> {
    let mut data = vec![];
    answer.take(MOST).read_to_end(&mut data).map_err(|_| Problem::new("下到一半断了", "The connection dropped partway"))?;
    Ok(data)
}
impl From<reqwest::Error> for Problem {
    fn from(error: reqwest::Error) -> Self {
        Self(if error.is_timeout() {
            say("等太久了，对方没有回应", "The server took too long to answer")
        } else if error.is_connect() {
            say("连不上。看看网络，或者网址对不对", "Couldn’t connect. Check your network and the address")
        } else if error.is_redirect() {
            say("对方一直在跳转", "The site keeps redirecting")
        } else {
            // 网址里可能有密钥，不写进报错
            error.without_url().to_string()
        })
    }
}
