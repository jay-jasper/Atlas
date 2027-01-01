//! 手镜里只算的：挑摄像头的哪种画面、窗口多大放哪、把一帧画成左右反过来的圆。

use serde_json::Value;

/// 工具要的样子。换了几项就只写几项。
#[derive(Clone, Debug, PartialEq)]
pub struct Look {
    /// 空着用系统默认的。
    pub camera: String,
    pub round: bool,
    /// 多宽，不管屏幕放大了几倍。
    pub size: f64,
}
impl Default for Look {
    fn default() -> Self {
        Self { camera: String::new(), round: true, size: 260.0 }
    }
}
impl Look {
    pub fn take(&mut self, data: &Value) {
        if let Some(camera) = data["camera"].as_str() {
            self.camera = camera.into();
        }
        if let Some(round) = data["round"].as_bool() {
            self.round = round;
        }
        if let Some(size) = data["size"].as_f64() {
            self.size = clamp(size);
        }
    }
    /// 窗口多大，像素。`scale` 是屏幕放大几倍。
    pub fn pixels(&self, scale: f64) -> (i32, i32) {
        let width = self.size * scale;
        (width.round() as i32, if self.round { width } else { width * 9.0 / 16.0 }.round() as i32)
    }
}
pub fn clamp(size: f64) -> f64 {
    size.clamp(100.0, 900.0)
}
/// 左、上、右、下。
pub type Edges = [i32; 4];
/// 刚打开放在右下角。
pub fn corner(area: Edges, (w, h): (i32, i32), scale: f64) -> (i32, i32) {
    let gap = (24.0 * scale).round() as i32;
    (area[2] - w - gap, area[3] - h - gap)
}
/// 改大小时中间不动。
pub fn around(old: Edges, (w, h): (i32, i32)) -> (i32, i32) {
    ((old[0] + old[2] - w).div_euclid(2), (old[1] + old[3] - h).div_euclid(2))
}
/// 摄像头给的几种画面里挑一种：高的最接近 720，每秒至少 24 帧。太大的白费电，太小的糊。返回第几种。
pub fn choose(all: &[(u32, u32, f64)]) -> Option<usize> {
    let cost = |(width, height, fps): (u32, u32, f64)| {
        let size = f64::from(height.max(1)) / 720.0;
        let slow = (24.0 - fps).max(0.0);
        // 小了比大了更不好看；4:3 的切掉的多一点
        let shape = (f64::from(width.max(1)) / f64::from(height.max(1)) - 16.0 / 9.0).abs() * 0.2;
        let wrong = if size < 1.0 { (1.0 / size - 1.0) * 2.0 } else { size - 1.0 };
        wrong + slow * 0.2 + shape + (fps - 30.0).max(0.0) * 0.002
    };
    (0..all.len()).filter(|n| all[*n].0 > 0 && all[*n].1 > 0).min_by(|a, b| cost(all[*a]).total_cmp(&cost(all[*b])))
}

/// 摄像头来的一帧，蓝绿红，每点四个字节，最上面一行在最前。
#[derive(Default)]
pub struct Shot {
    pub width: usize,
    pub height: usize,
    pub dots: Vec<u8>,
}
/// 画成窗口的内容：铺满、裁掉多的、左右反过来，边上抹平。颜色已经乘过透明度，系统要这样的。
/// 还没有画面时是黑的。
pub fn paint(shot: &Shot, (w, h): (usize, usize), round: bool, radius: f64) -> Vec<u8> {
    let mut out = vec![0u8; w * h * 4];
    let (fw, fh) = (w as f64, h as f64);
    let radius = if round { fw.min(fh) / 2.0 } else { radius };
    // 点中心到圆角里面的距离，盖住多少
    let covered = |x: f64, y: f64| {
        let (dx, dy) = ((x - fw / 2.0).abs() - (fw / 2.0 - radius), (y - fh / 2.0).abs() - (fh / 2.0 - radius));
        if dx <= 0.0 || dy <= 0.0 { 1.0 } else { (radius - dx.hypot(dy) + 0.5).clamp(0.0, 1.0) }
    };
    let empty = shot.width == 0 || shot.height == 0 || shot.dots.len() < shot.width * shot.height * 4;
    // 一个窗口的像素是画面的几个像素
    let step = if empty { 1.0 } else { (shot.width as f64 / fw).min(shot.height as f64 / fh) };
    let (left, top) = ((shot.width as f64 - fw * step) / 2.0, (shot.height as f64 - fh * step) / 2.0);
    // 每一列取哪两点、各占多少，整张只算一次
    let columns: Vec<(usize, usize, u32)> = (0..w).map(|x| {
        let at = (left + (fw - x as f64 - 0.5) * step - 0.5).clamp(0.0, shot.width.saturating_sub(1) as f64);
        (at as usize * 4, (at as usize + 1).min(shot.width.saturating_sub(1)) * 4, (at.fract() * 256.0) as u32)
    }).collect();
    for y in 0..h {
        let at = (top + (y as f64 + 0.5) * step - 0.5).clamp(0.0, shot.height.saturating_sub(1) as f64);
        let part = (at.fract() * 256.0) as u32;
        let rows = [at as usize, (at as usize + 1).min(shot.height.saturating_sub(1))].map(|row| if empty { &[][..] } else { &shot.dots[row * shot.width * 4..][..shot.width * 4] });
        for (x, &(a, b, side)) in columns.iter().enumerate() {
            let alpha = covered(x as f64 + 0.5, y as f64 + 0.5);
            if alpha <= 0.0 {
                continue;
            }
            let dot = &mut out[(y * w + x) * 4..][..4];
            dot[3] = (alpha * 255.0).round() as u8;
            if empty {
                continue;
            }
            for c in 0..3 {
                let mix = |row: &[u8]| u32::from(row[a + c]) * (256 - side) + u32::from(row[b + c]) * side;
                let color = (mix(rows[0]) * (256 - part) + mix(rows[1]) * part) >> 16;
                dot[c] = if alpha >= 1.0 { color as u8 } else { (f64::from(color) * alpha).round() as u8 };
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn takes_only_what_changed() {
        let mut look = Look::default();
        look.take(&json!({ "camera": "a", "size": 5000 }));
        look.take(&json!({ "round": false, "camera": null }));
        assert_eq!(look, Look { camera: "a".into(), round: false, size: 900.0 });
        assert_eq!((look.pixels(1.5), Look::default().pixels(2.0)), ((1350, 759), (520, 520)));
    }
    #[test]
    fn stays_where_it_should() {
        // 副屏在左边，坐标是负的
        assert_eq!(corner([-1920, 0, 0, 1040], (260, 260), 1.0), (-284, 756));
        assert_eq!(around([-300, 100, -200, 200], (200, 200)), (-350, 50));
    }
    #[test]
    fn picks_a_picture_size() {
        assert_eq!(choose(&[(640, 480, 30.0), (3840, 2160, 30.0), (1280, 720, 30.0), (1280, 720, 10.0), (1920, 1080, 30.0)]), Some(2));
        assert_eq!(choose(&[(640, 480, 30.0), (1920, 1080, 5.0)]), Some(0));
        assert_eq!(choose(&[(0, 0, 0.0)]), None);
    }
    #[test]
    fn paints_a_mirror() {
        // 左边一半蓝，右边一半红
        let dots = (0..4 * 8).flat_map(|n| if n % 8 < 4 { [255, 0, 0, 0] } else { [0, 0, 255, 0] }).collect();
        let shot = Shot { width: 8, height: 4, dots };
        let round = paint(&shot, (40, 40), true, 0.0);
        let at = |all: &[u8], x: usize, y: usize| <[u8; 4]>::try_from(&all[(y * 40 + x) * 4..][..4]).unwrap();
        assert_eq!((at(&round, 5, 20), at(&round, 35, 20)), ([0, 0, 255, 255], [255, 0, 0, 255]), "左右反过来");
        assert_eq!((at(&round, 0, 0), at(&round, 39, 39)), ([0; 4], [0; 4]), "圆外面是空的");
        // 边上是半透明的，颜色不超过透明度
        assert!(round.chunks(4).any(|p| p[3] > 0 && p[3] < 255) && round.chunks(4).all(|p| p[..3].iter().all(|c| *c <= p[3])));
        let wide = paint(&Shot::default(), (40, 40), false, 6.0);
        assert_eq!((at(&wide, 0, 0)[3], at(&wide, 0, 20), at(&wide, 20, 0)), (0, [0, 0, 0, 255], [0, 0, 0, 255]));
    }
}
