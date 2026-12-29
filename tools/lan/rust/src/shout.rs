//! 在局域网里喊一声，谁在就回一声。

use std::{collections::HashSet, io, net::{Ipv4Addr, SocketAddr}, sync::{Mutex, MutexGuard}};

use serde_json::{Value, json};
use socket2::{Domain, Protocol, SockRef, Socket, Type};
use tokio::net::UdpSocket;

use crate::{USUAL, VOICE, addresses, info, meet, send::call};

const GROUP: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 167);

pub struct Voice {
    udp: UdpSocket,
    joined: Mutex<HashSet<Ipv4Addr>>,
}
impl Voice {
    /// 端口和这台电脑上的 LocalSend 一起用。
    pub fn new(port: u16) -> Option<Self> {
        (|| {
            let udp = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
            udp.set_reuse_address(true)?;
            #[cfg(unix)]
            udp.set_reuse_port(true)?;
            udp.set_nonblocking(true)?;
            udp.bind(&SocketAddr::from((Ipv4Addr::UNSPECIFIED, port)).into())?;
            io::Result::Ok(Self { udp: UdpSocket::from_std(udp.into())?, joined: Mutex::default() })
        })().ok()
    }
    /// 换了网络就有新的地址，每次喊之前都看一眼。
    fn join(&self, places: &[Ipv4Addr]) -> MutexGuard<'_, HashSet<Ipv4Addr>> {
        let mut joined = self.joined.lock().unwrap();
        for one in places {
            if !joined.contains(one) && self.udp.join_multicast_v4(GROUP, *one).is_ok() {
                joined.insert(*one);
            }
        }
        joined
    }
    fn shout(&self, places: &[Ipv4Addr], to: u16, words: &Value) {
        let _one_at_a_time = self.join(places);
        let words = words.to_string();
        for one in places {
            // 锁着直接发，中间不让别的插进来改了从哪发
            let udp = SockRef::from(&self.udp);
            if udp.set_multicast_if_v4(one).is_ok() {
                let _ = udp.send_to(words.as_bytes(), &SocketAddr::from((GROUP, to)).into());
            }
        }
    }
    /// 听到的下一句，和是谁说的。
    async fn next(&self) -> io::Result<(Value, String)> {
        let mut words = [0; 8192];
        let (size, from) = self.udp.recv_from(&mut words).await?;
        Ok((serde_json::from_slice(&words[..size]).unwrap_or_default(), from.ip().to_string()))
    }
}
/// `asking` 是要别人回话。
pub fn shout(asking: bool) {
    let Some(voice) = VOICE.get() else { return };
    let mut words = info();
    (words["announce"], words["announcement"]) = (json!(asking), json!(asking));
    voice.shout(&addresses(), USUAL, &words);
}
pub async fn hear() {
    let Some(voice) = VOICE.get() else { return };
    drop(voice.join(&addresses()));
    loop {
        let Ok((d, from)) = voice.next().await else {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            continue;
        };
        let Some(peer) = meet(&d, &from, None, None) else { continue };
        // 对方在喊人，回一声；连不上它的端口就用同样的办法喊回去
        if d["announce"] == true || d["announcement"] == true {
            tokio::spawn(async move {
                if call(&peer, "register", &[], Some(&info()), 5).await.is_err() {
                    shout(false);
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 只在这台电脑里面喊，不出去。
    #[tokio::test]
    async fn hears_a_shout() {
        let (one, two) = (Voice::new(0).unwrap(), Voice::new(0).unwrap());
        let here = [Ipv4Addr::LOCALHOST];
        drop(two.join(&here));
        one.shout(&here, two.udp.local_addr().unwrap().port(), &json!({ "alias": "甲" }));
        let (words, from) = tokio::time::timeout(std::time::Duration::from_secs(5), two.next()).await.expect("没听到").unwrap();
        assert_eq!((words["alias"].as_str(), from.as_str()), (Some("甲"), "127.0.0.1"));
    }
}
