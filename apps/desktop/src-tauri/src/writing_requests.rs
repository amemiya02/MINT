//! Cancellation is scoped to each authorized document window and running request.
use crate::lock;
use futures_util::future::abortable;
use std::collections::HashMap;
use std::future::Future;
use std::sync::{LazyLock, Mutex};
use tauri::WebviewWindow;

type Cancel = Box<dyn Fn() + Send>;
type Requests = HashMap<(String, String), Cancel>;
static REQUESTS: LazyLock<Mutex<Requests>> = LazyLock::new(Mutex::default);

pub(crate) struct Registration((String, String));

impl Registration {
    pub(crate) fn start(
        window: &WebviewWindow,
        id: String,
        cancel: impl Fn() + Send + 'static,
    ) -> Result<Self, &'static str> {
        let key = (window.label().to_owned(), id);
        let mut requests = lock(&REQUESTS);
        if requests.contains_key(&key) {
            return Err("invalidRequest");
        }
        requests.insert(key.clone(), Box::new(cancel));
        Ok(Self(key))
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        lock(&REQUESTS).remove(&self.0);
    }
}

/// Do `work` until it ends or the request `id` is stopped, which drops it midway.
/// A stop can only arrive once `started` has told the page that it may send one.
pub(crate) async fn until_stopped<T, E: From<&'static str>>(
    window: &WebviewWindow,
    id: Option<String>,
    started: impl FnOnce(),
    work: impl Future<Output = Result<T, E>>,
) -> Result<T, E> {
    let Some(id) = id else {
        return work.await;
    };
    let (work, stop) = abortable(work);
    let _registration = Registration::start(window, id, move || stop.abort())?;
    started();
    work.await.unwrap_or_else(|_| Err("stopped".into()))
}

#[tauri::command]
pub(crate) fn stop_writing_request(window: WebviewWindow, request_id: String) {
    let key = (window.label().to_owned(), request_id);
    if let Some(cancel) = lock(&REQUESTS).get(&key) {
        cancel();
    }
}

pub(crate) fn cancel_window_requests(label: &str) {
    lock(&REQUESTS).retain(|(window, _), cancel| {
        if window != label {
            return true;
        }
        cancel();
        false
    });
}
