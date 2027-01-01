use super::*;

const ALL: Rect = rect(0.0, 0.0, 1000.0, 600.0);
const NO: Mods = Mods { ctrl: false, shift: false, alt: false };
const SHIFT: Mods = Mods { shift: true, ..NO };
const ALT: Mods = Mods { alt: true, ..NO };
const CTRL: Mods = Mods { ctrl: true, ..NO };

fn shared() -> Shared {
    Shared { allow: "cseptlxbuqw".into(), ..Shared::usual() }
}
fn screen(origin: Point) -> Editor {
    let mut image = Pixels::filled(2000, 1200, [255; 3]);
    image.fill(rect(400.0, 200.0, 200.0, 100.0), [255, 0, 0]);
    let mut e = Editor::new(Arc::new(image), ALL, 2.0, ALL.size(), false);
    e.origin = origin;
    e
}
fn desk() -> Desk {
    Desk::new(vec![screen(pt(0.0, 0.0))], shared())
}
fn bench(w: usize, h: usize) -> Desk {
    let mut e = Editor::new(Arc::new(Pixels::filled(w, h, [255; 3])), rect(0.0, 0.0, w as f64, h as f64), 1.0, size(900.0, 700.0), true);
    e.refit();
    Desk::new(vec![e], Shared { allow: "cs".into(), ..Shared::usual() })
}
impl Desk {
    fn pull(&mut self, a: (f64, f64), b: (f64, f64), mods: Mods) {
        self.moved(0, pt(a.0, a.1));
        self.down(0, pt(a.0, a.1), mods, 1);
        self.dragged(0, pt(b.0, b.1), mods);
        self.up(0, pt(b.0, b.1), mods);
    }
    fn click(&mut self, x: f64, y: f64) {
        self.moved(0, pt(x, y));
        self.down(0, pt(x, y), NO, 1);
        self.up(0, pt(x, y), NO);
    }
    fn button(&mut self, id: &str) {
        let at = self.all[0].buttons.iter().find(|b| b.id == id).unwrap_or_else(|| panic!("没有 {id}")).frame.mid();
        self.click(at.x, at.y);
    }
    fn typed(&mut self, keys: &str) {
        for c in keys.chars() { self.key(0, Key::Char(c), NO) }
    }
    fn chosen(&self) -> Option<Rect> {
        self.all[0].chosen
    }
    /// 除了换焦点、记颜色，还要外面做什么。
    fn asked(&mut self) -> Vec<Act> {
        self.acts().into_iter().filter(|a| !matches!(a, Act::Focus(_) | Act::SavePens)).collect()
    }
}

#[test]
fn selects_moves_and_stretches() {
    let mut d = desk();
    d.pull((100.0, 100.0), (300.2, 200.0), NO);
    assert_eq!(d.chosen(), Some(rect(100.0, 100.0, 200.0, 100.0)));
    d.pull((200.0, 150.0), (220.0, 160.0), NO);
    assert_eq!(d.chosen(), Some(rect(120.0, 110.0, 200.0, 100.0)));
    d.pull((200.0, 150.0), (-900.0, 9000.0), NO);
    assert_eq!(d.chosen(), Some(rect(0.0, 500.0, 200.0, 100.0)), "不出屏幕");
    d.pull((200.0, 500.0), (300.0, 400.0), NO);
    assert_eq!(d.chosen(), Some(rect(0.0, 400.0, 300.0, 200.0)), "拉右上角");
    d.key(0, Key::Right, Mods { shift: true, ..CTRL });
    d.key(0, Key::Up, NO);
    assert_eq!(d.chosen(), Some(rect(0.0, 399.5, 305.0, 200.0)), "宽十个像素，往上一个像素");
    d.pull((700.0, 50.0), (800.0, 90.0), SHIFT);
    assert_eq!(d.chosen(), Some(rect(700.0, 50.0, 100.0, 100.0)), "Shift 是正方形");
}
#[test]
fn space_moves_the_whole_selection_while_dragging() {
    let mut d = desk();
    d.down(0, pt(100.0, 100.0), NO, 1);
    d.dragged(0, pt(200.0, 200.0), NO);
    d.key(0, Key::Space, NO);
    d.dragged(0, pt(250.0, 220.0), NO);
    d.key_up(0, Key::Space);
    d.dragged(0, pt(300.0, 220.0), NO);
    assert_eq!(d.chosen(), Some(rect(150.0, 120.0, 150.0, 100.0)));
}
#[test]
fn a_click_takes_the_window_or_the_screen() {
    let mut d = desk();
    d.all[0].snaps = vec![(rect(-100.0, 100.0, 600.0, 400.0), 7), (rect(50.0, 50.0, 800.0, 500.0), 8)];
    d.click(300.0, 300.0);
    assert_eq!(d.chosen(), Some(rect(0.0, 100.0, 500.0, 400.0)));
    d.all[0].reset();
    d.click(950.0, 20.0);
    assert_eq!(d.chosen(), Some(ALL));
}
#[test]
fn a_covered_window_is_captured_by_itself_before_leaving() {
    let mut d = desk();
    d.all[0].snaps = vec![(rect(-100.0, 100.0, 600.0, 400.0), 7)];
    d.s.covered = vec![7];
    d.click(300.0, 300.0);
    d.typed("c");
    assert_eq!(d.asked(), [Act::Grab(7)], "没拍到以前先不交出去");
    d.all[0].grabbed(7, Some(Arc::new(Pixels::filled(1200, 800, [0, 0, 255]))), &mut d.s);
    assert_eq!(d.asked(), [Act::Finish('c')]);
    let made = d.all[0].compose();
    assert_eq!((made.image.w, made.crop, made.scale), (1200, rect(0.0, 0.0, 600.0, 400.0), 2.0), "整个窗口，不只屏幕里那截");
    // 框一动就不算那个窗口了
    d.pull((300.0, 300.0), (320.0, 300.0), NO);
    assert!(d.all[0].alone.is_none());
}
#[test]
fn quick_and_preset_leave_right_away() {
    let mut d = desk();
    d.s.quick = true;
    d.pull((100.0, 100.0), (300.0, 200.0), NO);
    assert_eq!(d.asked(), [Act::Finish('c')]);
    d.all[0].reset();
    d.pull((100.0, 100.0), (300.0, 200.0), ALT);
    assert_eq!(d.asked(), [], "按着 Alt 停下来标注");
    d.all[0].reset();
    d.s.preset = Some('w');
    d.pull((100.0, 100.0), (150.0, 130.0), NO);
    assert_eq!((d.asked(), d.chosen()), (vec![], None), "滚动截图太小的是手滑");
}
#[test]
fn the_strip_picks_a_goal_first() {
    let mut d = desk();
    (d.s.modes, d.s.strip, d.s.record, d.all[0].lift) = (true, true, true, Some(28.0));
    d.arrange();
    d.button("t");
    assert_eq!(d.s.preset, Some('t'));
    d.down(0, pt(100.0, 100.0), NO, 1);
    d.arrange();
    assert_eq!(d.all[0].strip, None, "一开始拖就收起来");
    d.dragged(0, pt(300.0, 200.0), NO);
    d.up(0, pt(300.0, 200.0), NO);
    assert_eq!(d.asked(), [Act::Finish('t')]);
    d.all[0].reset();
    d.right(0);
    assert_eq!((d.s.preset, d.asked()), (None, vec![]), "先放下挑好的去处，不关");
    d.typed("d");
    d.button("v");
    assert_eq!(d.asked(), [Act::Later, Act::Record]);
    d.button("a");
    assert_eq!(d.chosen(), Some(ALL));
}
#[test]
fn draws_undoes_and_keeps_the_draft() {
    let mut d = desk();
    d.pull((100.0, 100.0), (500.0, 400.0), NO);
    d.typed("2");
    d.pull((120.0, 120.0), (200.0, 180.0), NO);
    assert_eq!(d.all[0].marks.last().map(|m| m.kind), Some(Kind::Box), "按 2 是工具条上第二个");
    d.pull((300.0, 300.0), (301.0, 301.0), NO);
    assert_eq!(d.all[0].marks.len(), 1, "太小的是误点");
    d.key(0, Key::Esc, NO);
    d.right(0);
    d.recall(0, 1);
    assert_eq!(d.asked(), [], "先放下工具；画了东西，右键不关");
    d.key(0, Key::Esc, NO);
    assert_eq!(d.asked(), [Act::Draft]);
    d.key(0, Key::Char('z'), CTRL);
    assert_eq!(d.all[0].marks.len(), 0);
    d.key(0, Key::Char('z'), Mods { shift: true, ..CTRL });
    assert_eq!(d.all[0].marks.len(), 1, "重做");
    d.key(0, Key::Char('z'), CTRL);
    d.key(0, Key::Esc, NO);
    assert_eq!(d.asked(), [Act::Cancel], "什么都没剩就直接关");
}
#[test]
fn every_tool_remembers_its_own_pen() {
    let mut d = desk();
    d.pull((100.0, 100.0), (500.0, 400.0), NO);
    d.all[0].pressed("1", &mut d.s);
    d.all[0].pressed("ink3", &mut d.s);
    d.pull((120.0, 120.0), (160.0, 150.0), NO);
    d.all[0].pressed("6", &mut d.s);
    d.all[0].pressed("ink2", &mut d.s);
    d.all[0].pressed("1", &mut d.s);
    d.pull((180.0, 120.0), (220.0, 150.0), NO);
    assert_eq!(d.all[0].marks.iter().map(|m| m.color).collect::<Vec<_>>(), [INKS[3]; 2]);
    d.key(0, Key::Down, SHIFT);
    let tops = |d: &Desk| d.all[0].marks.iter().map(|m| m.rect().y).collect::<Vec<_>>();
    assert_eq!(tops(&d), [120.0, 130.0], "画完直接挪的是刚画的");
    d.key(0, Key::Tab, NO);
    d.key(0, Key::Down, NO);
    assert_eq!(tops(&d), [121.0, 130.0], "Tab 挑下一个");
    d.key(0, Key::Char(']'), NO);
    assert_eq!((d.all[0].marks[0].width, d.all[0].marks[1].width), (4.0, 3.0));
}
#[test]
fn numbers_stay_in_order() {
    let mut d = desk();
    d.pull((0.0, 0.0), (900.0, 500.0), NO);
    d.all[0].pressed("8", &mut d.s);
    for x in [100.0, 200.0, 300.0] { d.click(x, 100.0) }
    let numbers = |d: &Desk| d.all[0].marks.iter().map(|m| m.number).collect::<Vec<_>>();
    assert_eq!(numbers(&d), [1, 2, 3]);
    // 选着 1 再点“编号”，新的插在它后面
    d.all[0].pick(0);
    d.all[0].pressed("8", &mut d.s);
    d.click(150.0, 200.0);
    assert_eq!(numbers(&d), [1, 3, 4, 2]);
    d.all[0].pick(0);
    d.key(0, Key::Back, NO);
    assert_eq!(numbers(&d), [2, 3, 1]);
    d.key(0, Key::Char('z'), CTRL);
    assert_eq!(numbers(&d), [1, 3, 4, 2]);
}
#[test]
fn alt_dragging_copies_a_mark() {
    let mut d = desk();
    d.pull((0.0, 0.0), (900.0, 500.0), NO);
    d.all[0].pressed("9", &mut d.s);
    d.pull((100.0, 100.0), (200.0, 150.0), NO);
    d.key(0, Key::Esc, NO);
    d.pull((150.0, 120.0), (350.0, 120.0), ALT);
    assert_eq!(d.all[0].marks.iter().map(|m| m.rect().x).collect::<Vec<_>>(), [100.0, 300.0]);
}
#[test]
fn types_text_in_place() {
    let mut d = desk();
    d.pull((0.0, 0.0), (900.0, 500.0), NO);
    d.all[0].pressed("7", &mut d.s);
    d.click(200.0, 200.0);
    d.text(0, "你好c");
    d.key(0, Key::Back, NO);
    d.key(0, Key::Left, NO);
    d.text(0, "们");
    assert_eq!(d.asked(), [], "打字时字母不是去向");
    d.key(0, Key::Enter, NO);
    assert_eq!(d.all[0].marks.last().map(|m| m.text.as_str()), Some("你们好"));
    // 点空的不留下撤销
    d.click(600.0, 400.0);
    d.key(0, Key::Esc, NO);
    d.key(0, Key::Char('z'), CTRL);
    assert_eq!(d.all[0].marks.len(), 0);
    // 垫底色跟着刚打的字
    d.click(600.0, 400.0);
    d.text(0, "字");
    d.all[0].pressed("d", &mut d.s);
    assert!(d.all[0].marks[0].plate && d.s.plate());
}
#[test]
fn sizes_can_be_typed_and_locked() {
    let mut d = desk();
    d.pull((100.0, 200.0), (300.0, 300.0), NO);
    d.key(0, Key::Tab, NO);
    d.text(0, "600x");
    d.key(0, Key::Tab, NO);
    d.text(0, "500");
    d.key(0, Key::Enter, NO);
    assert_eq!(d.chosen(), Some(rect(100.0, 200.0, 300.0, 250.0)));
    d.button("wide");
    d.button("ratio1");
    assert_eq!(d.chosen(), Some(rect(100.0, 200.0, 300.0, 300.0)));
    d.pull((400.0, 350.0), (300.0, 350.0), NO);
    assert_eq!(d.chosen(), Some(rect(100.0, 200.0, 200.0, 200.0)), "拉右边也守着比例");
}
#[test]
fn tightens_and_reads_the_color() {
    let mut d = desk();
    d.moved(0, pt(250.0, 120.0));
    d.key(0, Key::Right, NO);
    d.key(0, Key::Char('c'), CTRL);
    assert_eq!(d.asked(), [Act::Warp(pt(501.0, 240.0)), Act::Color("#FF0000".into())]);
    d.pull((150.0, 50.0), (400.0, 300.0), NO);
    d.typed("g");
    assert_eq!(d.chosen(), Some(rect(200.0, 100.0, 100.0, 50.0)));
}
#[test]
fn finds_older_areas_on_any_screen() {
    // 第二块屏幕在主屏左边，坐标是负的
    let mut d = Desk::new(vec![screen(pt(0.0, 0.0)), screen(pt(-2000.0, -100.0))], shared());
    d.s.regions = vec![rect(20.0, 40.0, 200.0, 160.0), rect(-1900.0, 0.0, 120.0, 120.0)];
    d.recall(0, 1);
    assert_eq!(d.chosen(), Some(rect(10.0, 20.0, 100.0, 80.0)));
    d.recall(0, 1);
    assert_eq!((d.all[0].chosen, d.all[1].chosen), (None, Some(rect(50.0, 50.0, 60.0, 60.0))));
    assert_eq!(d.all[1].compose().frame, rect(-1900.0, 0.0, 120.0, 120.0));
    d.recall(1, -1);
    assert!(d.all[0].chosen.is_some() && d.all[1].chosen.is_none());
    // 一块屏幕上画着，点另一块不会清掉
    d.all[0].pressed("1", &mut d.s);
    d.pull((20.0, 30.0), (60.0, 60.0), NO);
    d.acts();
    d.down(1, pt(300.0, 300.0), NO, 1);
    assert_eq!((d.acts(), d.all[0].marks.len()), (vec![Act::Focus(0)], 1));
}
#[test]
fn snaps_to_parts_inside_a_window() {
    let mut d = desk();
    d.all[0].snaps = vec![(rect(100.0, 100.0, 600.0, 400.0), 7)];
    d.moved(0, pt(200.0, 200.0));
    d.key(0, Key::Tab, NO);
    assert_eq!(d.asked(), [Act::Probe(pt(400.0, 400.0), 7)]);
    let chain = [rect(380.0, 380.0, 60.0, 40.0), rect(300.0, 300.0, 400.0, 400.0)];
    d.all[0].probed(&chain, &mut d.s);
    assert_eq!(d.all[0].light(), Some(rect(190.0, 190.0, 30.0, 20.0)));
    d.wheel(0, pt(200.0, 200.0), 0.0, 1.0, NO);
    d.click(200.0, 200.0);
    assert_eq!(d.chosen(), Some(rect(150.0, 150.0, 200.0, 200.0)));
}
#[test]
fn covers_the_same_words_only_after_looking() {
    let mut d = desk();
    d.s.twins = true;
    d.pull((0.0, 0.0), (900.0, 500.0), NO);
    d.all[0].pressed("9", &mut d.s);
    d.pull((100.0, 100.0), (200.0, 150.0), NO);
    d.typed("v");
    assert_eq!(d.asked(), [Act::Twins(rect(200.0, 200.0, 200.0, 100.0))]);
    d.all[0].echoed(&[rect(600.0, 200.0, 100.0, 40.0), rect(800.0, 200.0, 100.0, 40.0), rect(210.0, 210.0, 20.0, 20.0)]);
    assert_eq!(d.all[0].twins.len(), 2, "已经遮着的不算");
    d.click(310.0, 110.0);
    d.key(0, Key::Enter, NO);
    assert_eq!(d.all[0].marks.iter().map(|m| m.rect().x).collect::<Vec<_>>(), [100.0, 400.0]);
}
#[test]
fn an_opened_picture_crops_zooms_and_grows() {
    let mut d = bench(400, 300);
    let p = d.all[0].place;
    assert_eq!((p.w, p.h, d.chosen()), (400.0, 300.0, Some(p)));
    // 点别处不会把图弄没；拉边是裁
    d.pull((p.x + 100.0, p.y + 100.0), (p.x + 200.0, p.y + 200.0), NO);
    assert_eq!(d.chosen(), Some(p));
    d.pull((p.right(), p.mid().y), (p.right() - 100.0, p.mid().y), NO);
    assert_eq!(d.chosen().map(|c| c.w), Some(300.0));
    assert!(d.all[0].cropped());
    d.pull((p.right() - 100.0, p.mid().y), (p.right() + 50.0, p.mid().y), NO);
    assert!(!d.all[0].cropped());
    // 箭头画到图外，那一边加宽
    d.all[0].pressed("3", &mut d.s);
    d.pull((p.x + 200.0, p.y + 100.0), (p.right() + 60.0, p.y + 100.0), NO);
    let made = d.all[0].compose();
    assert!(made.image.w > 460 && made.image.h == 300, "{}", made.image.w);
    assert_eq!(made.crop, rect(0.0, 0.0, made.image.w as f64, 300.0));
    // 放大以后标注跟着走，成品不变
    let before = d.all[0].compose().marks[0].points[0];
    d.all[0].magnify(2.0, pt(450.0, 350.0));
    let made = d.all[0].compose();
    let at = made.marks[0].points[0];
    assert!((at.x * made.dots - before.x).abs() < 1.5 && (made.marks[0].zoom - 2.0).abs() < 1e-9, "{at:?} {before:?}");
}
#[test]
fn a_long_picture_starts_at_the_top_and_scrolls() {
    let mut d = bench(800, 9000);
    let e = &d.all[0];
    assert!(e.place.w >= 780.0 && e.place.y > 60.0, "{:?}", e.place);
    d.wheel(0, pt(400.0, 300.0), 0.0, -5.0, NO);
    assert!(d.all[0].place.y < 0.0);
    d.key(0, Key::End, NO);
    let e = &d.all[0];
    assert!((e.place.bottom() - (e.bounds.h - 36.0)).abs() < 1.0);
    // 拖到底边上自己接着滚
    d.key(0, Key::Home, NO);
    d.all[0].pressed("1", &mut d.s);
    d.down(0, pt(200.0, 300.0), NO, 1);
    d.dragged(0, pt(300.0, 695.0), NO);
    assert!(d.tick(0));
    let tall = d.all[0].active.as_ref().unwrap().rect().h;
    d.tick(0);
    assert!(d.all[0].active.as_ref().unwrap().rect().h > tall);
    d.up(0, pt(300.0, 695.0), NO);
    assert!(!d.tick(0));
}
#[test]
fn bars_never_leave_the_screen() {
    let mut d = desk();
    for c in [ALL, rect(2.0, 2.0, 30.0, 20.0), rect(950.0, 560.0, 40.0, 30.0)] {
        d.all[0].chosen = Some(c);
        for more in ["", "tools", "goals", "7", "9"] {
            if !more.is_empty() { d.press(0, more) } else { d.arrange() }
            let e = &d.all[0];
            assert!(ALL.holds(e.bar.unwrap()) && ALL.holds(e.size_bar.unwrap()), "{c:?} {more} {:?}", e.bar);
            assert!(e.buttons.iter().all(|b| ALL.holds(b.frame)));
        }
        d.all[0].reset();
    }
}
