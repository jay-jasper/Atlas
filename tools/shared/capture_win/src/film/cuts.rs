//! 镜头和光标怎么走：从点击算出哪里该放大，再把动作变平滑；留下哪几段。和 Mac 上 `shared/film/Path.swift` 一样。

use serde_json::{Value, json};

use crate::geo::{Point, hold, pt};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Zoom {
    pub from: f64,
    pub to: f64,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
}
impl Zoom {
    pub fn of(d: &Value) -> Option<Zoom> {
        let (from, to) = (d["from"].as_f64()?, d["to"].as_f64()?);
        (to > from).then(|| Zoom { from, to, x: d["x"].as_f64().unwrap_or(0.5), y: d["y"].as_f64().unwrap_or(0.5), scale: hold(d["scale"].as_f64().unwrap_or(1.8), 1.0, 5.0) })
    }
    pub fn json(&self) -> Value {
        json!({ "from": self.from, "to": self.to, "x": self.x, "y": self.y, "scale": self.scale })
    }
}
pub fn zooms(d: &Value) -> Vec<Zoom> {
    d.as_array().into_iter().flatten().filter_map(Zoom::of).collect()
}
/// `[[秒, x, y, …], …]`，不是数字的跳过。
pub fn rows(d: &Value) -> Vec<Vec<f64>> {
    d.as_array().into_iter().flatten().filter_map(|one| one.as_array()?.iter().map(Value::as_f64).collect()).collect()
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Part {
    pub from: f64,
    pub to: f64,
    pub speed: f64,
}
/// 留下哪几段、各放几倍速。片子里的时间和录像里的时间在这里换。
#[derive(Clone, Debug)]
pub struct Cuts {
    pub parts: Vec<Part>,
    /// 每段在片子里从哪开始。
    pub starts: Vec<f64>,
    pub total: f64,
}
impl Cuts {
    /// 没写、写错的就是整段。
    pub fn new(given: &Value, length: f64) -> Cuts {
        let mut end = 0.0;
        let mut parts: Vec<Part> = given.as_array().into_iter().flatten().filter_map(|d| {
            let part = Part { from: d["from"].as_f64()?.max(end), to: d["to"].as_f64()?.min(length), speed: hold(d["speed"].as_f64().unwrap_or(1.0), 0.25, 16.0) };
            if part.to - part.from <= 0.01 { return None }
            end = part.to;
            Some(part)
        }).collect();
        if parts.is_empty() { parts.push(Part { from: 0.0, to: length, speed: 1.0 }) }
        let mut total = 0.0;
        let starts = parts.iter().map(|p| { let at = total; total += (p.to - p.from) / p.speed; at }).collect();
        Cuts { parts, starts, total }
    }
    /// 片子第几秒，是录像里的第几秒。
    pub fn source(&self, out: f64) -> f64 {
        let n = self.starts.iter().position(|s| *s > out).unwrap_or(self.starts.len()).max(1) - 1;
        let p = self.parts[n];
        (p.from + (out - self.starts[n]).max(0.0) * p.speed).min(p.to)
    }
    /// 录像里的第几秒，在片子里是第几秒。剪掉的地方算到下一段开头。
    pub fn out(&self, source: f64) -> f64 {
        self.parts.iter().position(|p| source < p.to).map_or(self.total, |n| self.starts[n] + (source - self.parts[n].from).max(0.0) / self.parts[n].speed)
    }
    pub fn has(&self, source: f64) -> bool {
        self.parts.iter().any(|p| p.from <= source && source < p.to)
    }
}
/// 点击离得近的合成一段：第一下前半秒推近，最后一下过一秒半拉远。几秒里满屏都在点的不放大，不然镜头乱晃。
pub fn auto_zooms(clicks: &[Vec<f64>], length: f64) -> Vec<Zoom> {
    let scale = 1.8;
    let mut groups: Vec<Vec<&Vec<f64>>> = vec![];
    for click in clicks.iter().filter(|c| c.len() >= 3 && (0.0..=1.0).contains(&c[1]) && (0.0..=1.0).contains(&c[2]) && c[0] <= length) {
        match groups.last_mut() { Some(last) if click[0] - last[last.len() - 1][0] <= 2.5 => last.push(click), _ => groups.push(vec![click]) }
    }
    groups.into_iter().filter_map(|group| {
        let all = |at: usize| group.iter().map(move |c| c[at]);
        let spread = |at| all(at).fold(f64::MIN, f64::max) - all(at).fold(f64::MAX, f64::min);
        let n = group.len() as f64;
        (spread(1).max(spread(2)) < 1.0 / scale).then(|| Zoom { from: (group[0][0] - 0.5).max(0.0), to: length.min(group[group.len() - 1][0] + 1.5), x: all(1).sum::<f64>() / n, y: all(2).sum::<f64>() / n, scale })
    }).collect()
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shot {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
}
/// 每一格的镜头：中心和倍数。像弹簧一样过去，不越过头。
pub struct Camera {
    pub frames: Vec<Shot>,
}
const RATE: f64 = 60.0;
impl Camera {
    pub fn new(zooms: &[Zoom], cursor: &Track, length: f64, follow: bool) -> Camera {
        let (mut now, mut speed) = ([0.5, 0.5, 1.0], [0.0; 3]);
        let (pull, dt) = (6.5, 1.0 / RATE);
        let frames = (0..(length * RATE) as usize + 2).map(|n| {
            let t = n as f64 * dt;
            let mut to = [0.5, 0.5, 1.0];
            if let Some(zoom) = zooms.iter().find(|z| z.from <= t && t < z.to) {
                to = [zoom.x, zoom.y, zoom.scale];
                if let Some(p) = cursor.at(t).filter(|_| follow && t - zoom.from >= 0.6) {
                    // 光标快出画面了才跟过去，不然镜头一直晃
                    let reach = 0.5 / zoom.scale * 0.7;
                    (to[0], to[1]) = (hold(now[0], p.x - reach, p.x + reach), hold(now[1], p.y - reach, p.y + reach));
                }
            }
            for c in 0..3 {
                speed[c] += (pull * pull * (to[c] - now[c]) - 2.0 * pull * speed[c]) * dt;
                now[c] += speed[c] * dt;
            }
            // 不露出画面外面
            let scale = f64::max(now[2], 1.0);
            let half = 0.5 / scale;
            Shot { x: hold(now[0], half, 1.0 - half), y: hold(now[1], half, 1.0 - half), scale }
        }).collect();
        Camera { frames }
    }
    pub fn at(&self, t: f64) -> Shot {
        self.frames[((t * RATE).round().max(0.0) as usize).min(self.frames.len() - 1)]
    }
}
/// 光标走的路。先正着再倒着抹一遍，平滑但不拖后。
pub struct Track(Vec<(f64, f64, f64)>);
impl Track {
    pub fn new(moves: &[Vec<f64>], smooth: f64) -> Track {
        let mut all: Vec<_> = moves.iter().filter(|m| m.len() >= 3).map(|m| (m[0], m[1], m[2])).collect();
        if smooth > 0.0 && all.len() > 2 {
            let mut near = |n: usize, before: usize| {
                let b = all[before];
                let k = 1.0 - (-(all[n].0 - b.0).abs() / smooth).exp();
                (all[n].1, all[n].2) = (b.1 + (all[n].1 - b.1) * k, b.2 + (all[n].2 - b.2) * k);
            };
            let last = moves.iter().filter(|m| m.len() >= 3).count() - 1;
            (1..=last).for_each(|n| near(n, n - 1));
            (0..last).rev().for_each(|n| near(n, n + 1));
        }
        Track(all)
    }
    pub fn at(&self, t: f64) -> Option<Point> {
        let (first, last) = (self.0.first()?, self.0.last()?);
        if t <= first.0 { return Some(pt(first.1, first.2)) }
        if t >= last.0 { return Some(pt(last.1, last.2)) }
        let n = self.0.partition_point(|p| p.0 <= t);
        let (a, b) = (self.0[n - 1], self.0[n]);
        let k = (t - a.0) / (b.0 - a.0).max(0.0001);
        Some(pt(a.1 + (b.1 - a.1) * k, a.2 + (b.2 - a.2) * k))
    }
}
/// 每十分之一秒算一格。
pub const BEAT: f64 = 0.1;
/// 没动鼠标、没点、没按键、也没有声音，连着一秒半以上的地方。两头各留一点，剪了不突兀。
pub fn still_parts(trace: &Value, loud: &[f32], length: f64) -> Vec<[f64; 2]> {
    let moves = rows(&trace["moves"]);
    if moves.is_empty() { return vec![] }
    let mut busy: Vec<bool> = loud.iter().map(|l| *l > 0.02).collect();
    let mut mark = |t: f64| if let Some(one) = busy.get_mut((t / BEAT) as usize) { *one = true };
    for two in moves.windows(2) { if (two[0][1] - two[1][1]).abs() + (two[0][2] - two[1][2]).abs() > 0.001 { mark(two[1][0]) } }
    for one in ["clicks", "keys"].iter().flat_map(|k| trace[*k].as_array().into_iter().flatten()) { if let Some(t) = one[0].as_f64() { mark(t) } }
    let (mut out, mut from) = (vec![], None);
    for n in 0..=busy.len() {
        if n < busy.len() && !busy[n] { from.get_or_insert(n); continue }
        if let Some(start) = from.take().filter(|s| (n - s) as f64 * BEAT >= 1.5) { out.push([start as f64 * BEAT + 0.3, (n as f64 * BEAT).min(length) - 0.3]) }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn near(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-6, "{a} {b}");
    }

    #[test]
    fn time_maps_both_ways() {
        let cuts = Cuts::new(&json!([{ "from": 1.0, "to": 3.0, "speed": 1.0 }, { "from": 5.0, "to": 9.0, "speed": 2.0 }]), 8.0);
        for (got, want) in [(cuts.total, 3.5), (cuts.source(1.0), 2.0), (cuts.source(2.5), 6.0), (cuts.source(99.0), 8.0), (cuts.out(4.0), 2.0), (cuts.out(7.0), 3.0)] { near(got, want) }
        near(Cuts::new(&Value::Null, 8.0).total, 8.0);
        assert!(cuts.has(2.0) && !cuts.has(4.0));
    }
    #[test]
    fn zooms_where_clicks_gather() {
        let zooms = auto_zooms(&[vec![1.0, 0.2, 0.2, 0.0], vec![2.0, 0.3, 0.2, 0.0], vec![8.0, 0.9, 0.9, 0.0]], 12.0);
        assert_eq!(zooms.iter().map(|z| (z.from, z.to)).collect::<Vec<_>>(), [(0.5, 3.5), (7.5, 9.5)]);
        assert!(auto_zooms(&[vec![1.0, 0.1, 0.1, 0.0], vec![2.0, 0.9, 0.9, 0.0]], 12.0).is_empty(), "满屏都在点的不放大");
        let camera = Camera::new(&zooms, &Track::new(&[], 0.0), 12.0, false);
        let most = camera.frames.iter().map(|f| f.scale).fold(0.0, f64::max);
        assert!(most > 1.7 && most <= 1.8001);
        assert!(camera.frames.iter().all(|f| f.x - 0.5 / f.scale >= -1e-4 && f.x + 0.5 / f.scale <= 1.0001 && f.y + 0.5 / f.scale <= 1.0001));
        near(camera.at(0.0).scale, 1.0);
        assert!(camera.at(12.0).scale < 1.01);
    }
    #[test]
    fn the_camera_follows_the_pointer_when_it_leaves() {
        let zoom = Zoom { from: 0.0, to: 10.0, x: 0.3, y: 0.5, scale: 2.0 };
        let track = Track::new(&[vec![0.0, 0.3, 0.5], vec![4.0, 0.3, 0.5], vec![5.0, 0.9, 0.5], vec![10.0, 0.9, 0.5]], 0.0);
        let camera = Camera::new(&[zoom], &track, 10.0, true);
        assert!((camera.at(3.0).x - 0.3).abs() < 0.05, "光标没出去就不动");
        let late = camera.at(9.0);
        assert!((late.x - 0.725).abs() < 0.01, "{late:?}");
    }
    #[test]
    fn smoothing_does_not_lag() {
        let moves: Vec<Vec<f64>> = (0..=100).map(|n| vec![f64::from(n) / 60.0, if n < 50 { 0.2 } else { 0.8 }, 0.5]).collect();
        let mid = Track::new(&moves, 0.06).at(49.5 / 60.0).unwrap().x;
        assert!((mid - 0.5).abs() < 0.05, "{mid}");
    }
    #[test]
    fn finds_quiet_parts() {
        let trace = json!({ "moves": [[0.0, 0.5, 0.5], [1.0, 0.6, 0.5], [6.0, 0.6, 0.5], [6.1, 0.9, 0.5]], "keys": [[4.0, "Ctrl+S"]] });
        let still = still_parts(&trace, &[0.0; 80], 8.0);
        assert_eq!(still.len(), 3, "{still:?}");
        near(still[0][0], 1.4);
        near(still[0][1], 3.7);
        assert!(still_parts(&trace, &[1.0; 80], 8.0).is_empty());
    }
}
