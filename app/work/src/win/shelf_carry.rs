//! 暂存架的拖进拖出，用系统的 OLE。收什么、名字怎么写在 `shelf_rules.rs`。

use std::{
    cell::Cell,
    ffi::c_void,
    fs,
    io::Write,
    mem::ManuallyDrop,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::{Path, PathBuf},
    rc::{Rc, Weak},
    sync::atomic::{AtomicU64, Ordering},
    time::SystemTime,
};

use windows::{
    Win32::{
        Foundation::*,
        Storage::FileSystem::*,
        System::{
            Com::{StructuredStorage::StgCreateDocfile, *},
            DataExchange::RegisterClipboardFormatW,
            Memory::*,
            Ole::*,
            SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS},
        },
        UI::{
            Shell::{Common::ITEMIDLIST, *},
            WindowsAndMessaging::PostMessageW,
        },
    },
    core::{BOOL, HRESULT, HSTRING, PCWSTR, Ref, Result, implement},
};

use super::{shelf::{DRAGGED, Shelf}, shelf_rules::*};
use crate::{Trouble, Work};

/// 系统的说法照原样给用户看。
pub fn trouble(error: windows::core::Error) -> Trouble {
    match error.code() {
        E_ACCESSDENIED => Trouble("denied:system".into()),
        code if code == HRESULT::from_win32(ERROR_DISK_FULL.0) => Trouble("limit:disk".into()),
        code if code == HRESULT::from_win32(ERROR_FILE_NOT_FOUND.0) || code == HRESULT::from_win32(ERROR_PATH_NOT_FOUND.0) => Trouble("gone:".into()),
        _ => Trouble(format!("failed:said {}", error.message())),
    }
}
/// 不会重的编号。
pub fn fresh() -> String {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_nanos();
    format!("{now:x}-{:x}", COUNT.fetch_add(1, Ordering::Relaxed))
}

// 文件在哪

fn look(path: &Path) -> Option<OwnedHandle> {
    // SAFETY: 名字以零结尾；拿到的句柄交给 `OwnedHandle` 关
    unsafe {
        let share = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
        let file = CreateFileW(&HSTRING::from(path), FILE_READ_ATTRIBUTES.0, share, None, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, None).ok()?;
        Some(OwnedHandle::from_raw_handle(file.0))
    }
}
/// 盘的编号和文件的编号。
fn mark(file: &OwnedHandle) -> Option<(u32, u64)> {
    let mut about = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: 句柄开着，`about` 是自己的
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut about) }.ok()?;
    Some((about.dwVolumeSerialNumber, u64::from(about.nFileIndexHigh) << 32 | u64::from(about.nFileIndexLow)))
}
pub fn item_of(path: &Path) -> Item {
    let mark = look(path).and_then(|file| mark(&file)).map(|(disk, file)| format!("{disk:x}:{file:x}"));
    Item { id: fresh(), path: Some(usual(&path.to_string_lossy())), mark, ..Default::default() }
}
/// 现在在哪。挪了、改了名，同一块盘上还找得到；进了回收站的不算。
pub fn whereabouts(item: &Item) -> Option<PathBuf> {
    let path = PathBuf::from(item.path.as_ref()?);
    if path.exists() {
        return Some(path);
    }
    let (disk, file) = item.mark.as_ref()?.split_once(':')?;
    let (disk, file) = (u32::from_str_radix(disk, 16).ok()?, u64::from_str_radix(file, 16).ok()?);
    let root = look(path.ancestors().last()?).filter(|root| mark(root).is_some_and(|(now, _)| now == disk))?;
    // SAFETY: 大小照实写了；拿到的句柄交给 `OwnedHandle` 关；名字的长度由系统说
    let found = unsafe {
        let which = FILE_ID_DESCRIPTOR { dwSize: size_of::<FILE_ID_DESCRIPTOR>() as u32, Type: FileIdType, Anonymous: FILE_ID_DESCRIPTOR_0 { FileId: file as i64 } };
        let share = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
        let file = OpenFileById(HANDLE(root.as_raw_handle()), &which, FILE_READ_ATTRIBUTES.0, share, None, FILE_FLAG_BACKUP_SEMANTICS).ok()?;
        let file = OwnedHandle::from_raw_handle(file.0);
        let mut name = vec![0u16; 32768];
        let long = GetFinalPathNameByHandleW(HANDLE(file.as_raw_handle()), &mut name, GETFINALPATHNAMEBYHANDLE_FLAGS(0)) as usize;
        String::from_utf16_lossy(name.get(..long).filter(|name| !name.is_empty())?)
    };
    let found = usual(&found);
    (!found.to_lowercase().contains(r"\$recycle.bin\")).then(|| found.into())
}

// 数据对象里读一样、写一样

fn format(name: PCWSTR) -> u16 {
    // SAFETY: 名字都是写死的，以零结尾
    unsafe { RegisterClipboardFormatW(name) as u16 }
}
fn wanted(kind: u16, index: i32, how: TYMED) -> FORMATETC {
    FORMATETC { cfFormat: kind, ptd: std::ptr::null_mut(), dwAspect: DVASPECT_CONTENT.0, lindex: index, tymed: how.0 as u32 }
}
/// 用完自己放掉的一份。
struct Medium(STGMEDIUM);
impl Medium {
    fn of(object: &IDataObject, kind: u16, index: i32, how: TYMED) -> Result<Self> {
        // SAFETY: 要的样子写清楚了，给的由 `Drop` 放掉
        unsafe { object.GetData(&wanted(kind, index, how)) }.map(Self)
    }
}
impl Drop for Medium {
    fn drop(&mut self) {
        // SAFETY: 只放这一次
        unsafe { ReleaseStgMedium(&mut self.0) };
    }
}
fn bytes(memory: HGLOBAL) -> Vec<u8> {
    // SAFETY: 锁着的时候抄，长度由系统说
    unsafe {
        let from = GlobalLock(memory).cast::<u8>();
        if from.is_null() {
            return vec![];
        }
        let all = std::slice::from_raw_parts(from, GlobalSize(memory)).to_vec();
        _ = GlobalUnlock(memory);
        all
    }
}
fn read(object: &IDataObject, kind: u16) -> Option<Vec<u8>> {
    let medium = Medium::of(object, kind, -1, TYMED_HGLOBAL).ok()?;
    // SAFETY: 只要了 HGLOBAL，给的就是它
    Some(bytes(unsafe { medium.0.u.hGlobal }))
}
fn words(object: &IDataObject, kind: u16) -> Option<String> {
    let all: Vec<u16> = read(object, kind)?.chunks_exact(2).map(|two| u16::from_le_bytes([two[0], two[1]])).take_while(|c| *c != 0).collect();
    Some(String::from_utf16_lossy(&all)).filter(|text| !text.trim().is_empty())
}
fn write(object: &IDataObject, kind: u16, text: &str) -> Result<()> {
    let text: Vec<u16> = text.encode_utf16().chain([0]).collect();
    // SAFETY: 申请的大小就是抄进去的大小；交出去以后由对方放，没交成就自己放
    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, text.len() * 2)?;
        let to = GlobalLock(memory).cast::<u16>();
        if to.is_null() {
            _ = GlobalFree(Some(memory));
            return Err(E_OUTOFMEMORY.into());
        }
        to.copy_from_nonoverlapping(text.as_ptr(), text.len());
        _ = GlobalUnlock(memory);
        let medium = STGMEDIUM { tymed: TYMED_HGLOBAL.0 as u32, u: STGMEDIUM_0 { hGlobal: memory }, pUnkForRelease: ManuallyDrop::new(None) };
        object.SetData(&wanted(kind, -1, TYMED_HGLOBAL), &medium, true).inspect_err(|_| _ = GlobalFree(Some(memory)))
    }
}

// 拖进来

fn files(object: &IDataObject) -> Vec<PathBuf> {
    let Ok(medium) = Medium::of(object, CF_HDROP.0, -1, TYMED_HGLOBAL) else { return vec![] };
    // SAFETY: CF_HDROP 给的就是 HDROP；每个名字先问长度再拿
    unsafe {
        let drop = HDROP(medium.0.u.hGlobal.0);
        (0..DragQueryFileW(drop, u32::MAX, None)).map(|n| {
            let mut name = vec![0u16; DragQueryFileW(drop, n, None) as usize + 1];
            let long = DragQueryFileW(drop, n, Some(&mut name)) as usize;
            String::from_utf16_lossy(&name[..long]).into()
        }).collect()
    }
}
/// 对方现给的第 `n` 个文件，写进 `to`。
/// shortcut: 等它给完才松手，附件很大时对方会停一会儿；要不停得用 IDataObjectAsyncCapability
fn receive(object: &IDataObject, n: usize, to: &Path) -> std::result::Result<(), Trouble> {
    let medium = Medium::of(object, format(CFSTR_FILECONTENTS), n as i32, TYMED(TYMED_ISTREAM.0 | TYMED_HGLOBAL.0 | TYMED_ISTORAGE.0)).map_err(trouble)?;
    // SAFETY: 先看给的是哪种，再按那种用
    unsafe {
        match TYMED(medium.0.tymed as i32) {
            TYMED_HGLOBAL => fs::write(to, bytes(medium.0.u.hGlobal))?,
            TYMED_ISTREAM => {
                let stream = (*medium.0.u.pstm).as_ref().ok_or_else(|| Trouble("failed:unreadable".into()))?;
                let mut file = fs::File::create_new(to)?;
                // 有的程序写完没有倒回开头
                _ = stream.Seek(0, STREAM_SEEK_SET, None);
                let mut part = vec![0u8; 1 << 16];
                loop {
                    let mut got = 0;
                    stream.Read(part.as_mut_ptr().cast(), part.len() as u32, Some(&mut got)).ok().map_err(trouble)?;
                    if got == 0 {
                        break;
                    }
                    file.write_all(&part[..got as usize])?;
                }
            }
            // Outlook 拖出来的整封邮件
            TYMED_ISTORAGE => {
                let mail = (*medium.0.u.pstg).as_ref().ok_or_else(|| Trouble("failed:unreadable".into()))?;
                let file = StgCreateDocfile(&HSTRING::from(to), STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE, None).map_err(trouble)?;
                mail.CopyTo(None, None, &file).and_then(|()| file.Commit(STGC_DEFAULT.0 as u32)).map_err(trouble)?;
            }
            _ => return Err(Trouble("failed:unreadable".into())),
        }
    }
    Ok(())
}
/// 自己的文件夹里一个新位置，每件单独一层，名字不会撞。
fn room(own: &Path, name: &str) -> std::io::Result<PathBuf> {
    let folder = own.join(fresh());
    fs::create_dir_all(&folder)?;
    Ok(folder.join(name))
}
fn picture(object: &IDataObject, own: &Path) -> std::result::Result<Item, Trouble> {
    let bad = || Trouble("failed:notImage".into());
    let data = read(object, CF_DIB.0).and_then(|dib| bmp(&dib)).ok_or_else(bad)?;
    let picture = image::load_from_memory_with_format(&data, image::ImageFormat::Bmp).map_err(|_| bad())?;
    let to = room(own, "Image.png")?;
    picture.to_rgb8().save(&to).map_err(|_| Trouble("failed:notWritten".into()))?;
    Ok(item_of(&to))
}
/// 里面有没有这一样，不用真的拿。
fn has(object: &IDataObject, kind: u16, how: TYMED) -> bool {
    // SAFETY: 只问，不拿
    unsafe { object.QueryGetData(&wanted(kind, -1, how)) }.is_ok()
}
fn made(object: &IDataObject) -> Vec<Option<String>> {
    read(object, format(CFSTR_FILEDESCRIPTORW)).map(|data| made_names(&data)).unwrap_or_default()
}
fn choose(object: &IDataObject, names: &[Option<String>]) -> Option<Take> {
    let names: Vec<String> = names.iter().flatten().cloned().collect();
    let (link, text, dib) = (has(object, format(CFSTR_INETURLW), TYMED_HGLOBAL), has(object, CF_UNICODETEXT.0, TYMED_HGLOBAL), has(object, CF_DIB.0, TYMED_HGLOBAL));
    // 系统现成的数据对象（`SHCreateDataObject`）里一个文件都没有，也说自己有文件：还有别的可收时，真的看一眼
    let some = has(object, CF_HDROP.0, TYMED_HGLOBAL) && (names.is_empty() && !link && !text && !dib || !files(object).is_empty());
    take(some, &names, link, text, dib)
}
/// 放下了：收进架子。一件没成不影响别的。
fn receive_all(shelf: &Shelf, object: &IDataObject) {
    let names = made(object);
    let one = |link: Option<String>, text: Option<String>| (link.is_some() || text.is_some()).then(|| vec![Item { id: fresh(), link, text, ..Default::default() }]).unwrap_or_default();
    let new = match choose(object, &names) {
        Some(Take::Files) => files(object).iter().map(|path| item_of(path)).collect(),
        Some(Take::Made) => names.iter().enumerate().filter_map(|(n, name)| {
            let done = room(&shelf.own, name.as_ref()?).map_err(Trouble::from).and_then(|to| {
                receive(object, n, &to).inspect_err(|_| { _ = fs::remove_file(&to); _ = to.parent().map(fs::remove_dir); })?;
                Ok(item_of(&to))
            });
            done.map_err(|trouble| shelf.problem(&trouble)).ok()
        }).collect(),
        Some(Take::Link) => one(words(object, format(CFSTR_INETURLW)), None),
        Some(Take::Text) => one(None, words(object, CF_UNICODETEXT.0)),
        Some(Take::Picture) => picture(object, &shelf.own).map_err(|trouble| shelf.problem(&trouble)).into_iter().collect(),
        None => vec![],
    };
    if !new.is_empty() {
        shelf.add(new, true);
    }
}

/// 整个架子都能接东西。
#[implement(IDropTarget)]
struct Door {
    shelf: Weak<Shelf>,
    /// 拖动时跟着指针的那张小图，由系统画；没有也行。
    ghost: Option<IDropTargetHelper>,
    /// 这一次收不收。
    takes: Cell<bool>,
}
pub fn door(shelf: &Rc<Shelf>) -> IDropTarget {
    // SAFETY: 这条线程开着 OLE
    let ghost = unsafe { CoCreateInstance(&CLSID_DragDropHelper, None, CLSCTX_INPROC_SERVER) }.ok();
    Door { shelf: Rc::downgrade(shelf), ghost, takes: Cell::new(false) }.into()
}
impl Door_Impl {
    /// 只写对方允许的：不许复制就算链接，都不许就不收。
    fn effect(&self, to: *mut DROPEFFECT) -> DROPEFFECT {
        // SAFETY: 系统给的，在这次调用里有效
        let to = unsafe { &mut *to };
        let offered = *to;
        *to = if !self.takes.get() { DROPEFFECT_NONE } else if offered.contains(DROPEFFECT_COPY) { DROPEFFECT_COPY } else if offered.contains(DROPEFFECT_LINK) { DROPEFFECT_LINK } else { DROPEFFECT_NONE };
        *to
    }
}
impl IDropTarget_Impl for Door_Impl {
    fn DragEnter(&self, object: Ref<IDataObject>, _: MODIFIERKEYS_FLAGS, at: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        // 从自己身上拖起来的不收；别的工具的架子也在这个程序里，它们的要收
        let shelf = self.shelf.upgrade().filter(|shelf| !shelf.carrying.get());
        self.takes.set(shelf.is_some() && object.as_ref().is_some_and(|object| choose(object, &made(object)).is_some()));
        let effect = self.effect(effect);
        if let (Some(ghost), Some(shelf)) = (&self.ghost, self.shelf.upgrade()) {
            // SAFETY: 都是系统刚给的
            _ = unsafe { ghost.DragEnter(shelf.window.get(), object.as_ref(), &POINT { x: at.x, y: at.y }, effect) };
        }
        Ok(())
    }
    fn DragOver(&self, _: MODIFIERKEYS_FLAGS, at: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        let effect = self.effect(effect);
        if let Some(ghost) = &self.ghost {
            // SAFETY: 位置是自己的变量
            _ = unsafe { ghost.DragOver(&POINT { x: at.x, y: at.y }, effect) };
        }
        Ok(())
    }
    fn DragLeave(&self) -> Result<()> {
        if let Some(ghost) = &self.ghost {
            // SAFETY: 没有参数
            _ = unsafe { ghost.DragLeave() };
        }
        Ok(())
    }
    fn Drop(&self, object: Ref<IDataObject>, _: MODIFIERKEYS_FLAGS, at: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        let effect = self.effect(effect);
        if let Some(ghost) = &self.ghost {
            // SAFETY: 都是系统刚给的
            _ = unsafe { ghost.Drop(object.as_ref(), &POINT { x: at.x, y: at.y }, effect) };
        }
        if let (true, Some(shelf), Some(object)) = (effect != DROPEFFECT_NONE, self.shelf.upgrade(), object.as_ref()) {
            receive_all(&shelf, object);
        }
        Ok(())
    }
}

/// 放在指针下面的那一小块：系统来问它，就是真的拖着东西。什么都不收，说一声就行。
#[implement(IDropTarget)]
struct Probe(HWND);
pub fn probe(window: HWND) -> IDropTarget {
    Probe(window).into()
}
fn refuse(effect: *mut DROPEFFECT) -> Result<()> {
    // SAFETY: 系统给的，在这次调用里有效
    unsafe { *effect = DROPEFFECT_NONE };
    Ok(())
}
impl IDropTarget_Impl for Probe_Impl {
    fn DragEnter(&self, object: Ref<IDataObject>, _: MODIFIERKEYS_FLAGS, _: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        if object.as_ref().is_some_and(|object| choose(object, &made(object)).is_some()) {
            // SAFETY: 只发一个消息
            _ = unsafe { PostMessageW(Some(self.0), DRAGGED, WPARAM(0), LPARAM(0)) };
        }
        refuse(effect)
    }
    fn DragOver(&self, _: MODIFIERKEYS_FLAGS, _: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        refuse(effect)
    }
    fn DragLeave(&self) -> Result<()> {
        Ok(())
    }
    fn Drop(&self, _: Ref<IDataObject>, _: MODIFIERKEYS_FLAGS, _: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        refuse(effect)
    }
}

// 拖出去

/// 系统给的编号，用完放掉。
struct Id(*mut ITEMIDLIST);
impl Drop for Id {
    fn drop(&mut self) {
        // SAFETY: `SHParseDisplayName` 给的，只放这一次
        unsafe { CoTaskMemFree(Some(self.0 as *const c_void)) };
    }
}
/// 这几件写成系统的数据对象：文件和资源管理器里拖出来的一样，文字、网址是字。
pub fn object(all: &[Item]) -> std::result::Result<IDataObject, Trouble> {
    let mut ids = vec![];
    for path in all.iter().filter_map(|one| one.path.as_ref()) {
        let mut id = std::ptr::null_mut();
        // SAFETY: 名字以零结尾，给的由 `Id` 放掉
        unsafe { SHParseDisplayName(&HSTRING::from(path), None, &mut id, 0, None) }.map_err(|_| Trouble(format!("gone:{path}")))?;
        ids.push(Id(id));
    }
    let text: Vec<&str> = all.iter().filter_map(|one| one.link.as_deref().or(one.text.as_deref())).collect();
    if ids.is_empty() && text.is_empty() {
        return Err(Trouble("gone:".into()));
    }
    // SAFETY: 编号都还活着，系统自己另抄一份
    let made = unsafe {
        if ids.is_empty() {
            SHCreateDataObject::<_, IDataObject>(None, None, None)
        } else {
            let raw: Vec<*const ITEMIDLIST> = ids.iter().map(|id| id.0 as *const _).collect();
            SHCreateShellItemArrayFromIDLists(&raw).and_then(|items| items.BindToHandler::<_, IDataObject>(None, &BHID_DataObject))
        }
    };
    let made = made.map_err(trouble)?;
    if !text.is_empty() {
        write(&made, CF_UNICODETEXT.0, &text.join("\r\n")).map_err(trouble)?;
        if let [Item { link: Some(link), .. }] = all {
            write(&made, format(CFSTR_INETURLW), link).map_err(trouble)?;
        }
    }
    Ok(made)
}

#[implement(IDropSource)]
struct Source(Work);
impl IDropSource_Impl for Source_Impl {
    fn QueryContinueDrag(&self, escape: BOOL, held: MODIFIERKEYS_FLAGS) -> HRESULT {
        if escape.as_bool() || self.0.stopped() {
            DRAGDROP_S_CANCEL
        } else if !held.contains(MK_LBUTTON) {
            DRAGDROP_S_DROP
        } else {
            S_OK
        }
    }
    fn GiveFeedback(&self, _: DROPEFFECT) -> HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}
/// 拖出去，返回有没有人接。
pub fn out(window: HWND, all: &[Item], shift: bool, work: &Work) -> std::result::Result<bool, Trouble> {
    let object = object(all)?;
    let effects = DROPEFFECT(allowed(all.iter().any(|one| one.path.is_some()), shift));
    let source: IDropSource = Source(work.clone()).into();
    // SAFETY: 这条线程开着 OLE，对象都活到它返回
    let done = unsafe { SHDoDragDrop(Some(window), &object, &source, effects) }.map_err(trouble)?;
    // 移动时资源管理器自己搬走，回一个“没做”，做没做要看它写在对象里的这两样。
    // 别的程序说移动、却要我们来删原件的，不删：宁可多留一份
    let told = [CFSTR_PERFORMEDDROPEFFECT, CFSTR_LOGICALPERFORMEDDROPEFFECT].into_iter().any(|name| read(&object, format(name)).is_some_and(|data| data.first().is_some_and(|one| *one != 0)));
    Ok(done != DROPEFFECT_NONE || told)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 自己写的，自己读得回来：不碰剪贴板，也不真的拖。
    #[test]
    fn reads_back_what_it_writes() {
        // SAFETY: 测试自己的线程
        if unsafe { OleInitialize(None) }.is_err() {
            return;
        }
        let place = tool::Scratch::new("shelf-carry");
        let paths = ["甲 乙.txt", "b.txt"].map(|name| place.0.join(name));
        paths.iter().for_each(|path| fs::write(path, "x").unwrap());
        let made = object(&paths.each_ref().map(|path| item_of(path))).unwrap();
        assert_eq!((files(&made).len(), choose(&made, &[])), (2, Some(Take::Files)));
        let link = object(&[Item { link: Some("https://a.b/图".into()), ..Default::default() }]).unwrap();
        assert_eq!((choose(&link, &[]), words(&link, CF_UNICODETEXT.0).as_deref()), (Some(Take::Link), Some("https://a.b/图")));
        assert!(object(&[]).is_err() && object(&[Item { path: Some(place.0.join("没有").to_string_lossy().into()), ..Default::default() }]).is_err());
        drop((made, link));
        // SAFETY: 上面开的
        unsafe { OleUninitialize() };
    }
}
