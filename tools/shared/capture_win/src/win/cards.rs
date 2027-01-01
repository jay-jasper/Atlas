//! 做完以后在屏幕角上留一张小图：能拖进别的应用；鼠标停上去，按上面写的键就能复制、标注、贴住。
//! 从不抢键盘：键是鼠标停着时临时登记的，一离开就还回去。

use std::{cell::RefCell, fs, path::PathBuf, rc::{Rc, Weak}};

use serde_json::{Value, json};
use tool::{Problem, Result, data_folder, open_file, say};
use windows::{
    Win32::{System::{Com::IDataObject, Ole::{DROPEFFECT_COPY, DROPEFFECT_NONE}}, UI::{Input::KeyboardAndMouse::*, Shell::*, WindowsAndMessaging::{IDC_ARROW, IDC_HAND}}},
    core::{HSTRING, PCWSTR},
};

use super::{Did, Monitor, board, here, monitors, mouse, paint::{Color, WHITE, gray, sheet, white}, show_files, ui::{self, Event, Look, View, Win, after}};
use crate::{geo::{Point, Rect, Size, card_places, pt, rect, size}, marks::measure, pixels::{self, Pixels}, shots::Shelf};

#[derive(Clone)]
pub struct Shot {
    pub file: PathBuf,
    /// 已经留在库里了；不是的话只是一张临时图。
    pub kept: bool,
    /// 原来在屏幕上的位置，交给贴图用。
    pub frame: Vec<f64>,
    /// 角上写的一句话，例如“已复制”。
    pub said: String,
    /// 录像的封面。有它就是录像：标注换成剪辑，看大图换成播放。
    pub film: Option<Pixels>,
    /// 跟着它的文件，例如录像旁边记着按键的那份，删的时候一起走。
    pub partners: Vec<PathBuf>,
}
struct Card {
    win: Win,
    shot: Shot,
    small: Pixels,
    screen: Monitor,
    wrong: bool,
    /// 刚放出来、刚说了新的话：字亮一会儿就收。
    fresh: bool,
    said: String,
    aimed: bool,
    hovered: Option<usize>,
    from: Option<Point>,
    pressing: Option<char>,
    /// 放出来时鼠标在哪：没动过就不算停在上面，用户正在打的字不能被抢走。
    seen: Point,
}
const WIDE: f64 = 224.0;
const HIDE: usize = 1;
const WATCH: usize = 2;
const FADE: usize = 3;

pub struct Cards {
    me: Weak<RefCell<Cards>>,
    pub shelf: Shelf,
    pub corner: String,
    pub seconds: f64,
    pub buttons: String,
    /// 要工具去做的：标注、贴住、上传。
    ask: Box<dyn Fn(char, &Shot)>,
    /// 新的在前。
    all: Vec<Card>,
    /// 收成一条时，角上只留这个。
    strip: Option<Win>,
    /// 按空格看的大图。
    big: Option<Win>,
}
/// 卡片宽度固定，高度跟着图走，太长太扁的留边。点。
fn card_size(image: &Pixels) -> Size {
    size(WIDE, (WIDE * image.h as f64 / image.w.max(1) as f64).clamp(112.0, 168.0).round())
}
fn last_file() -> PathBuf {
    data_folder().join("last-card.json")
}
impl Cards {
    pub fn new(shelf: Shelf, ask: impl Fn(char, &Shot) + 'static) -> Rc<RefCell<Cards>> {
        Rc::new_cyclic(|me| RefCell::new(Cards { me: me.clone(), shelf, corner: "br".into(), seconds: 5.0, buttons: "aps".into(), ask: Box::new(ask), all: vec![], strip: None, big: None }))
    }
    pub fn follow(&mut self, m: &Value) {
        self.shelf.follow(m);
        if let Some(corner) = m["corner"].as_str() { self.corner = corner.into() }
        if let Some(seconds) = m["seconds"].as_f64() { self.seconds = seconds }
        if let Some(buttons) = m["buttons"].as_str() { self.buttons = buttons.into() }
    }
    fn window(&self, look: Look) -> Result<Win> {
        let me = self.me.upgrade().ok_or_else(|| Problem("gone".into()))?;
        Win::open(me, "", rect(0.0, 0.0, 1.0, 1.0), Look { layered: true, top: true, shy: true, hidden: true, ..look }).ok_or_else(|| Problem::new("无法打开窗口", "Couldn’t open a window"))
    }
    pub fn add(&mut self, shot: Shot) -> Result<()> {
        let small = match &shot.film { Some(film) => film.within(640), None => pixels::open(&shot.file)?.0.within(640) };
        let screen = here().ok_or_else(|| Problem("screen".into()))?;
        let win = self.window(Look::default())?;
        self.unfold();
        if shot.film.is_none() { let _ = fs::write(last_file(), json!({ "file": shot.file, "kept": shot.kept, "frame": shot.frame }).to_string()); }
        self.all.insert(0, Card { win, said: shot.said.clone(), shot, small, screen, wrong: false, fresh: true, aimed: false, hovered: None, from: None, pressing: None, seen: mouse() });
        win.timer(FADE, 2000);
        self.arrange();
        self.count(win);
        Ok(())
    }
    /// 刚才那张再放出来；还在就让它多留一会儿。
    pub fn back(&mut self) -> Result<()> {
        if !self.all.is_empty() {
            self.unfold();
            for win in self.all.iter().map(|c| c.win).collect::<Vec<_>>() { self.count(win) }
            return Ok(());
        }
        let last: Option<Value> = fs::read(last_file()).ok().and_then(|d| serde_json::from_slice(&d).ok());
        let file = last.as_ref().and_then(|l| l["file"].as_str()).map(PathBuf::from).filter(|f| f.exists());
        let (Some(last), Some(file)) = (last, file) else { return Err(Problem::new("上次的截图已不存在", "The last capture no longer exists")) };
        self.add(Shot { file, kept: last["kept"] == true, frame: last["frame"].as_array().into_iter().flatten().filter_map(Value::as_f64).collect(), said: String::new(), film: None, partners: vec![] })
    }
    fn at(&self, win: Win) -> Option<usize> {
        self.all.iter().position(|c| c.win == win)
    }
    /// 小图上的按钮和它们在哪，点。
    fn row(&self, card: &Card) -> Vec<(char, &'static str, String, Rect)> {
        let all = card_size(&card.small);
        let tight = self.buttons.chars().count() > 4;
        let (wide, gap) = if tight { (23.0, 3.0) } else { (30.0, 6.0) };
        let mut some: Vec<(char, &'static str, String, f64)> = self.buttons.chars().filter_map(|key| known(card, key).map(|(icon, name)| (key, icon, name, wide))).collect();
        // 接着画、接着剪的写着字，别的只有图标
        for one in &mut some { if one.0 == 'a' { one.3 = measure(&one.2, 12.5, true).w.ceil() + 24.0 } }
        some.push(('.', "more", say("更多", "More"), wide));
        let long: f64 = some.iter().map(|b| b.3 + gap).sum::<f64>() - gap;
        let mut x = (all.w - long) / 2.0;
        let mut out = vec![('x', "close", say("收起", "Dismiss"), rect(all.w - 30.0, 6.0, 24.0, 24.0))];
        out.extend(some.into_iter().map(|(key, icon, name, w)| { let b = rect(x, all.h - 40.0, w, 30.0); x += w + gap; (key, icon, name, b) }));
        out
    }
    /// 画出来放到 `at`，整个桌面的像素。
    fn draw(&self, card: &Card, at: Point) {
        let (k, all, whole) = (card.screen.dpi, card_size(&card.small), rect(0.0, 0.0, WIDE, card_size(&card.small).h));
        let buttons = self.row(card);
        let made = sheet((all.w * k) as usize, (all.h * k) as usize, k, None, |on| {
            on.masked(whole, Some(12.0), 1.0, || {
                on.fill(whole, gray(0.15, 1.0));
                let by = (all.w / card.small.w as f64).min(all.h / card.small.h as f64);
                let (w, h) = (card.small.w as f64 * by, card.small.h as f64 * by);
                on.image(&card.small, rect((all.w - w) / 2.0, (all.h - h) / 2.0, w, h), true);
                if !card.aimed { return }
                on.fill(whole, gray(0.0, 0.34));
                on.blend(rect(0.0, all.h - 76.0, all.w, 76.0), 0.0, gray(0.0, 0.0), gray(0.0, 0.72), true);
                on.blend(rect(0.0, 0.0, all.w, 52.0), 0.0, gray(0.0, 0.6), gray(0.0, 0.0), true);
                for (n, (key, icon, name, b)) in buttons.iter().enumerate() {
                    let over = card.hovered == Some(n);
                    let main = *key == 'a';
                    on.round(*b, 8.0, if main { gray(if over { 0.88 } else { 1.0 }, 1.0) } else { white(if over { 0.36 } else { 0.24 }) });
                    if main { on.centered(name, *b, 12.5, true, gray(0.0, 1.0)) } else { on.icon(icon, b.mid(), 14.0, WHITE) }
                }
            });
            on.ring(whole.inset(0.5, 0.5), 11.5, 1.0, white(0.22));
            // 停在按钮上就说它的名字和键，不然说刚才做了什么
            let over = card.hovered.and_then(|n| buttons.get(n)).map(|(key, _, name, _)| match key { '.' | 'x' => name.clone(), 'd' => format!("{name}  Backspace"), _ => format!("{name}  {}", key.to_ascii_uppercase()) });
            let words = over.unwrap_or_else(|| card.said.clone());
            if !words.is_empty() && (card.aimed || card.fresh || card.wrong) {
                let chip: Color = if card.wrong { [0.7, 0.1, 0.1, 0.95] } else { gray(0.08, 0.82) };
                let one = measure(&words, 11.0, false);
                let lines = card.wrong && one.w > all.w - 60.0;
                let wide = one.w.min(all.w - 60.0);
                let tall = if lines { all.h - 60.0 } else { 20.0 };
                on.round(rect(8.0, 8.0, wide + 16.0, tall), 10.0, chip);
                on.within(rect(16.0, 8.0, wide + 1.0, tall), |on| { on.words(&words, pt(16.0, 10.0), 11.0, false, lines.then_some(wide), WHITE); });
            }
        });
        if let Ok(image) = made { card.win.layer(&image, at, 1.0) }
    }
    fn redraw(&self, win: Win) {
        if let Some(card) = self.at(win).map(|n| &self.all[n]) { self.draw(card, win.frame().at()) }
    }
    /// 新的一来，旧的往里让；屏幕放不下的收掉最旧的。
    fn arrange(&mut self) {
        let screens = monitors();
        for card in &mut self.all {
            // 那块屏幕拔了，或者换了缩放
            if let Some(now) = screens.iter().find(|m| m.name == card.screen.name).or(screens.first()) { card.screen = now.clone() }
        }
        for screen in &screens {
            let mine: Vec<Win> = self.all.iter().filter(|c| c.screen.name == screen.name).map(|c| c.win).collect();
            let sizes: Vec<Size> = self.all.iter().filter(|c| c.screen.name == screen.name).map(|c| { let s = card_size(&c.small); size((s.w * screen.dpi).floor(), (s.h * screen.dpi).floor()) }).collect();
            let places = card_places(&sizes, &self.corner, screen.work, screen.dpi);
            for win in &mine[places.len()..] { self.drop(*win) }
            for (win, place) in mine.iter().zip(places) {
                let Some(n) = self.at(*win) else { continue };
                self.draw(&self.all[n], place.at());
                if self.strip.is_none() { win.show() }
            }
        }
    }
    fn drop(&mut self, win: Win) {
        let Some(n) = self.at(win) else { return };
        if self.all[n].aimed { self.aim(None) }
        self.all.remove(n);
        win.close();
        self.leave_soon();
    }
    fn close(&mut self, win: Win) {
        self.drop(win);
        self.arrange();
        if self.all.is_empty() { if let Some(strip) = self.strip.take() { strip.close() } }
    }
    /// 没有卡片了，程序也不用留着。
    pub fn leave_soon(&self) {
        let me = self.me.clone();
        after(20_000, move || if me.upgrade().is_none_or(|c| c.try_borrow().is_ok_and(|c| c.all.is_empty() && c.big.is_none())) { std::process::exit(0) });
    }
    fn count(&self, win: Win) {
        win.no_timer(HIDE);
        // 0 秒是一直留着
        if self.seconds > 0.0 && self.strip.is_none() && self.at(win).is_some_and(|n| !self.all[n].aimed) { win.timer(HIDE, (self.seconds * 1000.0) as u32) }
    }
    fn keys(&self) -> Vec<VIRTUAL_KEY> {
        self.buttons.chars().map(|c| if c == 'd' { VK_BACK } else { VIRTUAL_KEY(c.to_ascii_uppercase() as u16) }).chain([VK_SPACE]).collect()
    }
    fn aim(&mut self, win: Option<Win>) {
        let old = self.all.iter().position(|c| c.aimed);
        if old.map(|n| self.all[n].win) == win { return }
        if let Some(n) = old {
            let card = &mut self.all[n];
            (card.aimed, card.hovered) = (false, None);
            let win = card.win;
            win.release(self.buttons.len() + 1);
            win.no_timer(WATCH);
            self.redraw(win);
            self.count(win);
        }
        self.shrink();
        if let Some((win, n)) = win.and_then(|w| Some((w, self.at(w)?))) {
            win.no_timer(HIDE);
            (self.all[n].aimed, self.all[n].fresh) = (true, false);
            win.hold(&self.keys());
            // 离开的消息有时收不到，占着用户的键不行，自己再看一眼
            win.timer(WATCH, 200);
            self.redraw(win);
        }
    }
    /// 整叠收成角上的一条。点它就都回来。
    fn fold(&mut self) {
        if self.strip.is_some() || self.all.is_empty() { return }
        self.aim(None);
        let Ok(win) = self.window(Look::default()) else { return };
        let screen = self.all[0].screen.clone();
        let (k, count) = (screen.dpi, self.all.len());
        let words = say(format!("{count} 张截图"), if count == 1 { "1 capture".into() } else { format!("{count} captures") });
        if let Ok(image) = sheet((116.0 * k) as usize, (30.0 * k) as usize, k, None, |on| {
            on.round(rect(0.0, 0.0, 116.0, 30.0), 15.0, gray(0.15, 0.96));
            let one = measure(&words, 12.0, false);
            let x = (116.0 - one.w - 22.0) / 2.0;
            on.icon("photo", pt(x + 8.0, 15.0), 13.0, WHITE);
            on.text(&words, pt(x + 22.0, 15.0 - one.h / 2.0), 12.0, false, WHITE);
        }) {
            let place = card_places(&[size(image.w as f64, image.h as f64)], &self.corner, screen.work, k)[0];
            win.layer(&image, place.at(), 1.0);
        }
        for card in &self.all { card.win.no_timer(HIDE); card.win.hide() }
        win.show();
        self.strip = Some(win);
    }
    fn unfold(&mut self) {
        let Some(strip) = self.strip.take() else { return };
        strip.close();
        for win in self.all.iter().map(|c| c.win).collect::<Vec<_>>() { win.show(); self.count(win) }
    }
    /// 放大看一眼：离开小图、再按一次、点它一下，都没了。
    fn enlarge(&mut self, n: usize) -> Result<()> {
        let (image, scale) = pixels::open(&self.all[n].shot.file)?;
        let (room, k) = (self.all[n].screen.work, self.all[n].screen.dpi);
        let real = size(image.w as f64 / scale * k, image.h as f64 / scale * k);
        let fit = (room.w * 0.8 / real.w).min(room.h * 0.86 / real.h).min(1.0);
        let small = image.resized((real.w * fit) as usize, (real.h * fit) as usize, image::imageops::FilterType::Triangle);
        let win = self.window(Look::default())?;
        win.layer(&small, pt(room.mid().x - small.w as f64 / 2.0, room.mid().y - small.h as f64 / 2.0), 1.0);
        win.show();
        // 小图还在它上面，键还能按
        self.all[n].win.hide();
        self.all[n].win.show();
        self.big = Some(win);
        Ok(())
    }
    fn shrink(&mut self) {
        if let Some(big) = self.big.take() { big.close(); self.leave_soon() }
    }
    fn menu(&mut self, win: Win, at: Point) {
        let Some(n) = self.at(win) else { return };
        let card = &self.all[n];
        let film = card.shot.film.is_some();
        let mut all: Vec<(char, String)> = "csapu".chars().filter(|k| *k != 'u' || self.buttons.contains('u')).filter_map(|k| known(card, k).map(|b| (k, b.1))).collect();
        all.push(('v', if film { say("播放", "Play") } else { say("查看大图", "View larger") }));
        all.extend([(' ', String::new()), ('x', say("收起", "Dismiss")), ('*', say("全部收起", "Dismiss all")), ('_', say("折叠整组", "Collapse the stack")), (' ', String::new())]);
        all.extend(known(card, 'd').map(|b| ('d', b.1)));
        let picked = win.menu(&all.iter().map(|(_, name)| (name.clone(), false, true)).collect::<Vec<_>>(), at);
        if let Some(n) = picked { self.press(all[n].0, win) }
    }
    fn press(&mut self, key: char, win: Win) {
        let Some(n) = self.at(win) else { return };
        if let Err(problem) = self.act(key, n) { self.done(win, problem.0, true) }
    }
    fn done(&mut self, win: Win, text: String, wrong: bool) {
        let Some(n) = self.at(win) else { return };
        (self.all[n].said, self.all[n].wrong, self.all[n].fresh) = (text, wrong, true);
        win.timer(FADE, 2000);
        self.redraw(win);
    }
    fn act(&mut self, key: char, n: usize) -> Result<()> {
        let (win, shot) = (self.all[n].win, self.all[n].shot.clone());
        if self.big.is_some() { self.shrink(); if key == ' ' { return Ok(()) } }
        match key {
            ' ' | 'v' => if shot.film.is_none() { self.enlarge(n)? } else { open_file(&shot.file)?; },
            '*' => { for win in self.all.iter().map(|c| c.win).collect::<Vec<_>>() { self.close(win) } }
            '_' => self.fold(),
            '.' => { let f = win.frame(); self.menu(win, pt(f.mid().x, f.bottom() - 44.0 * win.dpi())) }
            'c' => {
                if shot.film.is_some() { board::files(&[shot.file])? } else { let (image, scale) = pixels::open(&shot.file)?; board::image(&image, scale, (!self.shelf.plain).then_some(&shot.file))? }
                self.done(win, say("已复制", "Copied"), false);
            }
            's' if shot.kept => show_files(&[shot.file]),
            's' => {
                let (image, scale) = pixels::open(&shot.file)?;
                let file = self.shelf.keep(&image, scale, None)?;
                let _ = fs::write(last_file(), json!({ "file": file, "kept": true, "frame": shot.frame }).to_string());
                (self.all[n].shot.file, self.all[n].shot.kept) = (file, true);
                self.done(win, say("已保存", "Saved"), false);
            }
            'a' | 'p' | 'u' => { self.close(win); (self.ask)(key, &shot) }
            'd' => {
                if shot.kept { tool::files::trash(&shot.file)?; } else { fs::remove_file(&shot.file)? }
                for one in shot.partners.iter().filter(|p| p.exists()) { tool::files::trash(one)?; }
                if shot.film.is_none() { let _ = fs::remove_file(last_file()); }
                self.close(win);
            }
            _ => self.close(win),
        }
        Ok(())
    }
    /// 拖出去：只给一份，库里的不搬走。返回有没有放下。
    fn carry(win: Win, file: &std::path::Path) -> bool {
        let go = || -> Did<bool> {
            // SAFETY: 数据由系统照文件做；等用户松手才回来
            unsafe {
                let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(file), None)?;
                let data: IDataObject = item.BindToHandler(None, &BHID_DataObject)?;
                Ok(SHDoDragDrop(Some(win.hwnd()), &data, None, DROPEFFECT_COPY)? != DROPEFFECT_NONE)
            }
        };
        go().unwrap_or(false)
    }
}
/// 每个键的图标和名字。录像没有贴住和上传。
fn known(card: &Card, key: char) -> Option<(&'static str, String)> {
    let film = card.shot.film.is_some();
    Some(match key {
        'c' => ("copy", say("复制", "Copy")),
        's' if card.shot.kept => ("folder", say("在文件资源管理器中显示", "Show in File Explorer")),
        's' => ("save", say("保存", "Save")),
        'a' if film => ("cut", say("剪辑", "Edit")),
        'a' => ("pen", say("标注", "Annotate")),
        'p' if !film => ("pin", say("贴在屏幕上", "Pin to screen")),
        'u' if !film => ("upload", say("上传", "Upload")),
        'd' => ("trash", say("移到回收站", "Move to Recycle Bin")),
        _ => return None,
    })
}
impl View for Cards {
    fn event(&mut self, me: Win, e: Event) {
        if self.big == Some(me) { if let Event::Up(..) = e { self.shrink() } return }
        if self.strip == Some(me) {
            match e {
                Event::Up(..) => { self.unfold(); self.arrange() }
                Event::Right(_) => match me.menu(&[(say("展开", "Expand"), false, true), (say("全部收起", "Dismiss all"), false, true)], mouse()) {
                    Some(0) => { self.unfold(); self.arrange() }
                    Some(_) => { self.unfold(); for win in self.all.iter().map(|c| c.win).collect::<Vec<_>>() { self.close(win) } }
                    None => {}
                },
                _ => {}
            }
            return;
        }
        let Some(n) = self.at(me) else { return };
        match e {
            Event::Move(p, _) => {
                // 拖远了就是要拖走
                if let Some(from) = self.all[n].from.filter(|f| f.far(p) > 4.0) {
                    _ = from;
                    self.all[n].from = None;
                    let file = self.all[n].shot.file.clone();
                    self.aim(None);
                    me.no_timer(HIDE);
                    if Cards::carry(me, &file) { self.close(me) } else { self.count(me) }
                    return;
                }
                // 卡片自己冒到鼠标下面也会来一条，没真的动就不算
                if !self.all[n].aimed { if mouse() == self.all[n].seen { return } self.aim(Some(me)) }
                let over = self.at(me).map(|n| self.row(&self.all[n]).iter().position(|b| b.3.has(p)));
                if let Some(over) = over && over != self.all[n].hovered { self.all[n].hovered = over; self.redraw(me) }
            }
            Event::Leave => if self.all[n].aimed { self.aim(None) },
            Event::Down(p, ..) => {
                let hit = self.row(&self.all[n]).iter().find(|b| b.3.has(p)).map(|b| b.0).filter(|_| self.all[n].aimed);
                let card = &mut self.all[n];
                (card.pressing, card.from) = (hit, hit.is_none().then_some(p));
            }
            Event::Up(p, _) => {
                let (hit, from) = (self.all[n].pressing.take(), self.all[n].from.take());
                if let Some(key) = hit { if self.row(&self.all[n]).iter().any(|b| b.0 == key && b.3.has(p)) { self.press(key, me) } }
                // 没拖走就是点了一下：接着画
                else if from.is_some() { self.press('a', me) }
            }
            Event::Right(_) => self.menu(me, mouse()),
            Event::Hotkey(k) => { let key = self.buttons.chars().nth(k).unwrap_or(' '); self.press(key, me) }
            Event::Timer(HIDE) => self.close(me),
            Event::Timer(WATCH) => if !me.frame().has(mouse()) { self.aim(None) },
            Event::Timer(FADE) => { me.no_timer(FADE); self.all[n].fresh = false; self.redraw(me) }
            Event::Screens => { let me = self.me.clone(); ui::after(300, move || if let Some(all) = me.upgrade() && let Ok(mut all) = all.try_borrow_mut() { all.arrange() }) }
            _ => {}
        }
    }
    fn cursor(&self, me: Win) -> PCWSTR {
        if self.strip == Some(me) { IDC_HAND } else { IDC_ARROW }
    }
}
