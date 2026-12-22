//! The document windows as a group: which one is in front, and closing all of
//! them to quit, restart or update.

use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_updater::Update;

use crate::lock;
use crate::model::is_document_window;

/// The document windows, the one focused last at the end.
#[derive(Default)]
pub struct Order(Mutex<Vec<String>>);

impl Order {
    pub fn focused(&self, label: &str) {
        if is_document_window(label) {
            self.closed(label);
            lock(&self.0).push(label.to_owned());
        }
    }

    pub fn closed(&self, label: &str) {
        lock(&self.0).retain(|other| other != label);
    }

    /// The document window the user worked in last.
    pub fn front(&self) -> String {
        // At launch no window has been focused yet.
        lock(&self.0).last().cloned().unwrap_or("main".into())
    }
}

/// Bring the window the user worked in last to the front, also when it is minimized.
pub fn raise(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(&app.state::<Order>().front()) {
        for result in [window.unminimize(), window.show(), window.set_focus()] {
            if let Err(e) = result {
                eprintln!("MINT: cannot bring the window to the front: {e}");
            }
        }
    }
}

type Finish = Box<dyn FnOnce(&AppHandle) + Send>;

/// What to do instead of exiting once the last window has closed.
#[derive(Default)]
pub struct Restart(Mutex<Option<Finish>>);

impl Restart {
    fn set(&self, finish: Option<Finish>) -> Option<Finish> {
        std::mem::replace(&mut *lock(&self.0), finish)
    }
}

/// Ask every window to close, as its close button does: each one saves its work
/// or asks about it. MINT exits with the last of them, so a window that stays
/// open keeps it running.
#[tauri::command]
pub fn quit(app: AppHandle) {
    for window in app.webview_windows().into_values() {
        if let Err(e) = window.close() {
            eprintln!("MINT: cannot close {}: {e}", window.label());
        }
    }
}

/// A window stays open after all, so MINT will not restart.
#[tauri::command]
pub fn keep_running(restart: State<'_, Restart>) {
    restart.set(None);
}

/// The last window has closed.
pub fn finish(app: &AppHandle) {
    if let Some(finish) = app.state::<Restart>().set(None) {
        finish(app);
    }
}

/// Install the update `check` found as resource `rid`, and restart into it once
/// every window has closed. Returns if one stays open.
#[tauri::command]
pub async fn install_update(window: WebviewWindow, rid: u32) -> Result<(), String> {
    let update: Arc<Update> = window
        .resources_table()
        .get(rid)
        .map_err(|e| e.to_string())?;
    let package = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    let (waiting, mut stopped) = tauri::async_runtime::channel::<()>(1);
    // The Windows installer ends MINT at once, so there it has to wait for the
    // windows. Elsewhere it can fail while there is still a window to say so.
    #[cfg(not(windows))]
    crate::blocking(move || update.install(package)).await?;
    let app = window.app_handle().clone();
    app.state::<Restart>().set(Some(Box::new(move |app| {
        #[cfg(windows)]
        if let Err(e) = update.install(package) {
            eprintln!("MINT: cannot install the update: {e}");
        }
        app.request_restart();
        drop(waiting);
    })));
    quit(app);
    let _ = stopped.recv().await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_focused_last_is_in_front_until_it_closes() {
        let order = Order::default();
        assert_eq!(order.front(), "main");

        for label in ["main", "window-1", "print-1", "main", "window-2"] {
            order.focused(label);
        }
        assert_eq!(order.front(), "window-2");
        order.closed("window-2");
        assert_eq!(order.front(), "main");
        order.closed("main");
        assert_eq!(order.front(), "window-1");
    }
}
