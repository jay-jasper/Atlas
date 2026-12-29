//! 系统的打开和存储对话框，Mac 上的写法。

use std::{cell::Cell, path::PathBuf};

use block2::RcBlock;
use objc2::{msg_send, rc::Retained};
use objc2_app_kit::{NSApplication, NSModalResponse, NSModalResponseOK, NSOpenPanel, NSSavePanel};
use objc2_foundation::{NSArray, NSString, NSURL};

use super::{Wanted, done};
use crate::tools::{calls::Reply, runner::on_main};

pub fn ask(wanted: Wanted, reply: Reply) {
    on_main(move |mtm| {
        let open = wanted.save.is_none().then(|| NSOpenPanel::openPanel(mtm));
        if let Some(open) = open.as_ref().filter(|_| wanted.pick) {
            open.setAllowsMultipleSelection(wanted.many);
            open.setCanChooseDirectories(wanted.folders);
            open.setCanChooseFiles(wanted.files);
        }
        let panel: Retained<NSSavePanel> = open.clone().map_or_else(|| NSSavePanel::savePanel(mtm), Retained::into_super);
        if wanted.save.is_some() {
            panel.setNameFieldStringValue(&NSString::from_str(&wanted.name));
        } else if !wanted.types.is_empty() {
            let types: Vec<_> = wanted.types.iter().map(|t| NSString::from_str(t)).collect();
            // 换成新的写法要多一个库，这个写法系统仍然支持
            let _: () = unsafe { msg_send![&panel, setAllowedFileTypes: &*NSArray::from_retained_slice(&types)] };
        }
        if let Some(from) = wanted.from.as_ref().and_then(|from| from.to_str()) {
            panel.setDirectoryURL(Some(&NSURL::fileURLWithPath(&NSString::from_str(from))));
        }
        // Atlas 平时不在最前面，不先激活，对话框会被别的窗口盖住
        #[allow(deprecated)]
        NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
        let waiting = Cell::new(Some((wanted, reply)));
        let shown = panel.clone();
        let finished = RcBlock::new(move |response: NSModalResponse| {
            let Some((wanted, reply)) = waiting.take() else { return };
            let urls = match &open {
                _ if response != NSModalResponseOK => vec![],
                Some(open) => open.URLs().to_vec(),
                None => shown.URL().into_iter().collect(),
            };
            done(wanted, urls.iter().filter_map(|u| u.path()).map(|p| PathBuf::from(p.to_string())).collect(), reply);
        });
        panel.beginWithCompletionHandler(&finished);
    });
}
