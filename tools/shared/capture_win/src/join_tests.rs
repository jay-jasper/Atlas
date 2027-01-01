//! 编出来的页面滚着拍，接好以后和原来的一个点一个点比。照 Mac 上 `scroll/Check.swift` 搬的。
use super::*;

const WIDE: usize = 480;
const TALL: usize = 360;
type Dress = Box<dyn Fn(&mut Pixels, usize, usize)>;
/// 一张长页面，和每一帧上盖的东西：第几个点、第几帧。
struct Fake {
    page: Pixels,
    dress: Dress,
}
fn dot(image: &mut Pixels, x: usize, y: usize, v: usize, part: f64) {
    let at = (y * WIDE + x) * 4;
    for c in 0..3 { image.data[at + c] = (f64::from(image.data[at + c]) * (1.0 - part) + v as f64 * part) as u8 }
}
impl Fake {
    fn new(tall: usize, ink: impl Fn(usize, usize) -> Option<usize>) -> Fake {
        let mut page = Pixels::filled(WIDE, tall, [255; 3]);
        for y in (0..tall).filter(|y| y % 22 < 9) {
            for x in (15..466).filter(|x| x % 6 < 5 && (x / 6 + y) % 7 != 0) { if let Some(v) = ink(y / 22, x / 6) { dot(&mut page, x, y, v, 1.0) } }
        }
        Fake { page, dress: Box::new(|_, _, _| {}) }
    }
    fn with(self, dress: impl Fn(&mut Pixels, usize, usize) + 'static) -> Fake {
        Fake { dress: Box::new(dress), ..self }
    }
    fn frame(&self, at: usize, tick: usize) -> Pixels {
        let mut out = self.page.crop(rect(0.0, at as f64, WIDE as f64, TALL as f64)).unwrap();
        (self.dress)(&mut out, at, tick);
        out
    }
}
/// 编的字：每行长短不一，有词有空。
fn words(seed: usize) -> impl Fn(usize, usize) -> Option<usize> + Clone {
    move |row, x| {
        let mut n = (row as u64).wrapping_mul(7919).wrapping_add((x as u64 / 2).wrapping_mul(104_729)).wrapping_add(seed as u64 * 31);
        n = (n ^ (n >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        n = (n ^ (n >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        n ^= n >> 31;
        (!n.is_multiple_of(4) && x < 40 + row * 37 % 38 && row % 7 != 6).then(|| 20 + (n >> 8) as usize % 150)
    }
}
fn plain() -> Fake {
    Fake::new(2600, words(1))
}
fn steady() -> Vec<usize> {
    (0..=1500).step_by(75).collect()
}
/// 滚过 `stops`，接好，和原来的页面比。`lost` 是该有几次接不上。
fn run(fake: &Fake, stops: &[usize], rows: std::ops::Range<usize>, columns: std::ops::Range<usize>, lost: usize, far: usize) -> (Joiner, Pixels) {
    let mut joiner = Joiner::default();
    let mut misses = 0;
    for (n, at) in stops.iter().enumerate() {
        joiner.add(fake.frame(*at, n));
        misses += usize::from(joiner.why().is_some());
    }
    let made = joiner.image().unwrap();
    assert_eq!((made.h, misses), (far + TALL, lost), "多高、接不上几次；{:?}", joiner.fixed());
    let off = rows.flat_map(|y| columns.clone().step_by(3).map(move |x| (x as i64, y as i64))).filter(|(x, y)| made.rgb(*x, *y)[0].abs_diff(fake.page.rgb(*x, *y)[0]) > 8).count();
    assert_eq!(off, 0, "和原来不一样的点；{:?}", joiner.fixed());
    (joiner, made)
}
fn side(out: &mut Pixels, wide: usize, right: bool) {
    let ink = words(5);
    for y in 0..TALL { for x in 0..wide {
        let v = if y % 30 < 10 && y > 12 && x > 10 && x + 14 < wide { ink(y / 30, x / 6).unwrap_or(236) } else { 236 };
        dot(out, if right { WIDE - 1 - x } else { x }, y, v, 1.0);
    } }
}
fn bar(out: &mut Pixels, rows: std::ops::Range<usize>, part: f64) {
    for y in rows.clone() { for x in 0..WIDE { dot(out, x, y, if (15..26).contains(&(y - rows.start)) && x % 40 < 18 { 30 } else { 225 }, part) } }
}

#[test]
fn joins_plain_scrolling_and_going_back() {
    let page = plain();
    run(&page, &[0, 60, 60, 170, 120, 260, 400, 330, 480], 0..840, 0..WIDE, 0, 480);
    // 一下跳太远接不上，回来就好；停下以后滚回很上面的，也认得
    run(&page, &[0, 100, 200, 1400, 1400, 260, 330], 0..690, 0..WIDE, 2, 330);
    let back = run(&page, &[0, 200, 400, 600, 800, 1000, 1200, 150, 150, 300, 500, 700, 900, 1100, 1300], 0..1660, 0..WIDE, 1, 1300).0;
    assert_eq!(back.why(), None);
    // 滚得很慢，留下的帧也不多
    let slow = run(&page, &(0..=900).step_by(9).collect::<Vec<_>>(), 0..1260, 0..WIDE, 0, 900).0;
    assert!(slow.keys.len() < 12, "{}", slow.keys.len());
}
#[test]
fn keeps_side_bars_once() {
    for wide in [48, 96, 144, 192] {
        let page = plain().with(move |out, _, _| side(out, wide, false));
        let made = run(&page, &steady(), 0..1860, wide + 6..WIDE, 0, 1500).1;
        assert!((380..1800).step_by(7).all(|y| made.rgb(20, y)[0] == 236), "{wide} 又出现了侧栏");
    }
    run(&plain().with(|out, _, _| side(out, 110, true)), &steady(), 0..1860, 0..360, 0, 1500);
}
#[test]
fn keeps_top_and_bottom_bars_once() {
    for part in [1.0, 0.7] {
        run(&plain().with(move |out, _, _| bar(out, 0..44, part)), &steady(), 44..1860, 0..WIDE, 0, 1500);
        run(&plain().with(move |out, _, _| bar(out, 320..360, part)), &steady(), 0..1820, 0..WIDE, 0, 1500);
    }
    let float = plain().with(|out, _, _| for y in 290..330usize { for x in 410..450usize { if (y as f64 - 310.0).hypot(x as f64 - 430.0) < 20.0 { dot(out, x, y, if y.abs_diff(310) < 4 { 250 } else { 90 }, 1.0) } } });
    run(&float, &steady(), 0..1780, 0..WIDE, 0, 1500);
    let full = plain().with(|out, _, _| { side(out, 96, false); bar(out, 0..44, 0.75); bar(out, 330..360, 1.0) });
    run(&full, &steady(), 44..1820, 104..WIDE, 0, 1500);
}
#[test]
fn tells_repeated_rows_apart() {
    // 每行都差不多，只有编号不同；完全一样的，照刚才的快慢猜
    let (three, four) = (words(3), words(4));
    run(&Fake::new(2600, move |row, x| if x < 10 { three(row, x) } else { four(0, x) }), &steady(), 0..1860, 0..WIDE, 0, 1500);
    let four = words(4);
    run(&Fake::new(2600, move |_, x| four(0, x)), &(0..=200).step_by(10).collect::<Vec<_>>(), 0..560, 0..WIDE, 0, 200);
}
#[test]
fn never_cuts_a_moving_picture_in_half() {
    let gif = plain().with(|out, at, tick| for y in 700..860usize { if (at..at + TALL).contains(&y) { for x in 100..340 { dot(out, x, y - at, 60 + tick * 37 % 160 + (x / 20 + y / 20 + tick) % 2 * 20, 1.0) } } });
    let made = run(&gif, &steady(), 0..690, 0..WIDE, 0, 1500).1;
    let tones: std::collections::HashSet<u8> = (705..855).step_by(5).flat_map(|y| (105..335).step_by(20).map(move |x| (x, y))).map(|(x, y)| made.rgb(x, y)[0]).collect();
    assert!(tones.len() <= 2, "动图被切开了：{tones:?}");
}
#[test]
fn says_why_it_got_lost() {
    let why = |stops: &[(&Fake, usize)]| { let mut j = Joiner::default(); for (n, (fake, at)) in stops.iter().enumerate() { j.add(fake.frame(*at, n)); } j.why() };
    let page = plain();
    assert_eq!(why(&[(&page, 0), (&page, 80), (&page, 1500), (&page, 1500)]), Some(Why::Fast));
    let one = words(1);
    let gap = Fake::new(2600, move |row, x| if (20..60).contains(&row) { None } else { one(row, x) });
    assert_eq!(why(&[(&gap, 0), (&gap, 200), (&gap, 420), (&gap, 700), (&gap, 1300), (&gap, 1300)]), Some(Why::Blank));
    let film: Vec<Fake> = (0..9).map(|n| Fake::new(400, words(100 + n))).collect();
    assert_eq!(why(&film.iter().map(|f| (f, 0)).collect::<Vec<_>>()), Some(Why::Restless));
    // 一角在动，没有滚：不算接不上
    let corner = plain().with(|out, _, tick| for y in 200..300 { for x in 300..440 { dot(out, x, y, (x / 10 + y / 10 + tick) % 2 * 200, 1.0) } });
    assert_eq!(why(&[(&corner, 0); 6]), None);
}
#[test]
fn scrolls_by_itself_until_the_end() {
    let page = plain();
    let auto = |limit: i64, times: i64| {
        let (mut joiner, mut robot, mut at, mut goal) = (Joiner::default(), Auto::new(TALL as i64), 0i64, 0i64);
        for n in 0..900 {
            at += (goal - at + i64::from(goal > at)) / 2; // 页面有自己的惯性，几帧才停
            joiner.add(page.frame(at as usize, n));
            match robot.next(joiner.seen.unwrap()) {
                Do::Wait => {}
                Do::Scroll(by) => goal = (goal + by * times).clamp(0, limit),
                Do::Stop(end) => return (Some(end), joiner.height()),
            }
        }
        (None, joiner.height())
    };
    assert_eq!(auto(2000, 1), (Some(End::Bottom), 2360));
    assert_eq!(auto(0, 1).0, Some(End::Stuck));
    assert_eq!(auto(2000, 5), (Some(End::Bottom), 2360), "滚得太多的退回来");
}
#[test]
fn wheel_notches_add_up() {
    let rest = Cell::new(0);
    assert_eq!([notches(144, &rest, 100), notches(144, &rest, 100), notches(-20, &rest, 100)], [1, 2, 0]);
    assert_eq!(rest.get(), 144 + 144 - 20 - 300);
}
