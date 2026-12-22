//! MINT's Rust backend. It stays thin (ADR-0005): only what the web layer
//! cannot do well lives here. Each IPC command is a small wrapper over a plain
//! function that is unit-tested with `cargo test`.

mod app_data;
mod assets;
mod document_edit;
mod external_agent;
mod folder;
mod folder_edit;
mod fs;
mod grants;
mod history;
mod mcp;
mod model;
mod model_connections;
mod opened;
mod printing;
mod recovery;
mod search;
mod settings;
mod updates;
mod walk;
mod windows;
mod writing_requests;
mod writing_tasks;
mod zotero;

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;

use serde_json::{Map, Value};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use grants::{Grant, Grants};

/// Run blocking work (disk IO, starting a watcher) on a worker thread. Sync
/// commands run on the main thread, so any IO there freezes the window; every
/// command that touches the disk is `async` and goes through this.
async fn blocking<T: Send + 'static, E: ToString>(
    work: impl FnOnce() -> Result<T, E> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || work().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// Blocking work on `path`, if it lies within a root the user granted.
async fn on_granted<T: Send + 'static>(
    app: AppHandle,
    path: PathBuf,
    work: impl FnOnce(&AppHandle, &Path) -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    blocking(move || {
        granted(&app, &path)?;
        work(&app, &path)
    })
    .await
}

/// `path`, resolved. Fails with a readable message unless it lies within a root the user granted.
fn granted(app: &AppHandle, path: &Path) -> io::Result<PathBuf> {
    app.state::<Grants>().check(path)
}

/// What `mutex` holds, even if a thread panicked with it: MINT only keeps lists and
/// markers behind locks, and those stay usable.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Let the page load images (through the asset protocol) from a newly granted root.
fn allow_assets(app: &AppHandle, grant: &Grant) {
    let scope = app.asset_protocol_scope();
    let result = match grant {
        Grant::Directory(dir) => scope.allow_directory(dir, true),
        Grant::File(file) => scope.allow_file(file),
    };
    if let Err(e) = result {
        eprintln!("MINT: cannot allow images from {grant:?}: {e}");
    }
}

/// Allows images from the roots of earlier runs in the background, because each
/// is looked up on disk. Commands that give the page a document wait for that.
struct RememberedAssets(Mutex<Option<JoinHandle<()>>>);

impl RememberedAssets {
    fn allow(app: &AppHandle, grants: Vec<Grant>) -> Self {
        let app = app.clone();
        Self(Mutex::new(Some(std::thread::spawn(move || {
            for grant in grants {
                allow_assets(&app, &grant);
            }
        }))))
    }

    fn wait(&self) {
        // Everyone else waits for the lock meanwhile.
        if let Some(thread) = lock(&self.0).take() {
            let _ = thread.join();
        }
    }
}

fn grant_document(app: &AppHandle, path: &Path) -> io::Result<()> {
    for grant in app.state::<Grants>().grant_document(path)? {
        allow_assets(app, &grant);
    }
    Ok(())
}

fn grant_folder(app: &AppHandle, path: &Path) -> io::Result<()> {
    allow_assets(app, &app.state::<Grants>().grant_folder(path)?);
    Ok(())
}

/// A file type filter of a file dialog.
#[derive(serde::Deserialize)]
struct DialogFilter {
    name: String,
    extensions: Vec<String>,
}

fn file_dialog(
    window: &WebviewWindow,
    title: String,
    filters: &[DialogFilter],
) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
    let mut dialog = window.dialog().file().set_title(title).set_parent(window);
    for filter in filters {
        let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(&filter.name, &extensions);
    }
    dialog
}

/// Ask the user for a path, which `grant` then lets MINT use.
async fn pick(
    app: &AppHandle,
    ask: impl FnOnce() -> Option<tauri_plugin_dialog::FilePath> + Send + 'static,
    grant: fn(&AppHandle, &Path) -> io::Result<()>,
) -> Result<Option<PathBuf>, String> {
    let app = app.clone();
    blocking(move || {
        let Some(path) = ask() else {
            return Ok(None);
        };
        let path = path.into_path().map_err(|e| e.to_string())?;
        grant(&app, &path).map_err(|e| e.to_string())?;
        Ok::<_, String>(Some(path))
    })
    .await
}

/// Ask the user to pick a document; the pick grants its directory.
#[tauri::command]
async fn show_open_dialog(
    app: AppHandle,
    window: WebviewWindow,
    title: String,
    filters: Vec<DialogFilter>,
) -> Result<Option<PathBuf>, String> {
    let dialog = file_dialog(&window, title, &filters);
    pick(&app, move || dialog.blocking_pick_file(), grant_document).await
}

/// Ask the user where to save a file; the choice grants its directory.
#[tauri::command]
async fn show_save_dialog(
    app: AppHandle,
    window: WebviewWindow,
    title: String,
    default_path: PathBuf,
    filters: Vec<DialogFilter>,
    known_paths: Option<Vec<PathBuf>>,
) -> Result<Option<PathBuf>, String> {
    let mut dialog = file_dialog(&window, title, &filters);
    if let Some(dir) = default_path.parent().filter(|d| d.is_absolute()) {
        dialog = dialog.set_directory(dir);
    }
    if let Some(name) = default_path.file_name() {
        dialog = dialog.set_file_name(name.to_string_lossy());
    }
    let path = pick(&app, move || dialog.blocking_save_file(), grant_document).await?;
    let Some(path) = path else {
        return Ok(None);
    };
    let known = known_paths
        .into_iter()
        .flatten()
        .find(|known| granted(&app, known).is_ok() && fs::same_entry(known, &path));
    Ok(known.or(Some(path)))
}

/// Ask the user to pick a folder; the pick grants it.
#[tauri::command]
async fn show_open_folder_dialog(
    app: AppHandle,
    window: WebviewWindow,
    title: String,
) -> Result<Option<PathBuf>, String> {
    let dialog = file_dialog(&window, title, &[]);
    pick(&app, move || dialog.blocking_pick_folder(), grant_folder).await
}

/// Event telling the windows that paths from outside wait in [`opened::Pending`].
const PATHS_OPENED: &str = "paths-opened";

/// Paths handed to MINT from outside (file association, command line, a second
/// launch): grant them, and have the window the user worked in last open them.
fn open_from_outside(app: &AppHandle, paths: Vec<PathBuf>) {
    let app = app.clone();
    // A path can be on a slow or sleeping disk.
    tauri::async_runtime::spawn_blocking(move || {
        let accepted = accept_from_outside(&app, paths);
        if !accepted.is_empty() {
            offer(&app, accepted);
            windows::raise(&app);
        }
    });
}

fn accept_from_outside(app: &AppHandle, paths: Vec<PathBuf>) -> Vec<opened::OpenedPath> {
    let mut accepted = Vec::new();
    for opened in paths.into_iter().filter_map(opened::OpenedPath::of) {
        let result = match opened.kind {
            folder::EntryKind::Directory => grant_folder(app, &opened.path),
            folder::EntryKind::File => grant_document(app, &opened.path),
        };
        match result {
            Ok(()) => accepted.push(opened),
            Err(e) => eprintln!("MINT: cannot open {}: {e}", opened.path.display()),
        }
    }
    accepted
}

/// Have the front window take `paths`, and any others that still wait.
fn offer(app: &AppHandle, paths: Vec<opened::OpenedPath>) {
    app.state::<opened::Pending>()
        .push(paths, app.state::<windows::Order>().front());
    if let Err(e) = app.emit(PATHS_OPENED, ()) {
        eprintln!("MINT: cannot tell the windows about opened paths: {e}");
    }
}

/// The paths from outside that wait for this window; only its first call gets them.
#[tauri::command]
fn take_opened_paths(
    window: WebviewWindow,
    pending: State<'_, opened::Pending>,
) -> Vec<opened::OpenedPath> {
    pending.take(window.label())
}

/// The path of a document or folder as the disk stores it, so that one document
/// has one path however it was named. This grants nothing.
#[tauri::command]
async fn resolve_document_path(app: AppHandle, path: PathBuf) -> Result<PathBuf, String> {
    on_granted(app, path, |_, path| Ok(fs::stored_path(path))).await
}

/// Read a document as UTF-8 text, keeping a BOM and line endings as they are.
#[tauri::command]
async fn read_text_file(app: AppHandle, path: PathBuf) -> Result<String, String> {
    on_granted(app, path, |app, path| {
        app.state::<RememberedAssets>().wait();
        fs::read_text(path)
    })
    .await
}

/// Write a document atomically (temporary file + rename).
#[tauri::command]
async fn write_text_file(app: AppHandle, path: PathBuf, text: String) -> Result<(), String> {
    on_granted(app, path, move |_, path| {
        fs::write_atomic(path, text.as_bytes())
    })
    .await
}

/// Save a document, unless `expected` is given and the file holds anything else by now.
#[tauri::command]
async fn save_document(
    app: AppHandle,
    path: PathBuf,
    text: String,
    expected: Option<String>,
) -> Result<&'static str, String> {
    on_granted(app, path, move |_, path| {
        let saved = match expected {
            Some(expected) => fs::save_document(path, text.as_bytes(), expected.as_bytes())?,
            None => fs::write_atomic(path, text.as_bytes()).map(|()| true)?,
        };
        Ok(if saved { "saved" } else { "conflict" })
    })
    .await
}

#[tauri::command]
async fn read_binary_file(app: AppHandle, path: PathBuf) -> Result<tauri::ipc::Response, String> {
    blocking(move || std::fs::read(granted(&app, &path)?).map(tauri::ipc::Response::new)).await
}

/// The bytes the page sent as base64.
fn decoded(data: &str) -> io::Result<Vec<u8>> {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(io::Error::other)
}

#[tauri::command]
async fn write_binary_file(app: AppHandle, path: PathBuf, data: String) -> Result<(), String> {
    on_granted(app, path, move |_, path| {
        fs::write_atomic(path, &decoded(&data)?)
    })
    .await
}

/// Blocking work in the directory with the history of the document at `path`.
async fn in_history<T: Send + 'static>(
    app: AppHandle,
    path: PathBuf,
    work: impl FnOnce(&Path) -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    blocking(move || {
        let document = granted(&app, &path)?;
        work(&history::directory(&app_data_dir(&app)?, &document))
    })
    .await
}

#[tauri::command]
async fn record_version(app: AppHandle, path: PathBuf, text: String) -> Result<(), String> {
    in_history(app, path, move |dir| history::record(dir, &text)).await
}

#[tauri::command]
async fn list_versions(app: AppHandle, path: PathBuf) -> Result<Vec<u64>, String> {
    in_history(app, path, history::versions).await
}

#[tauri::command]
async fn read_version(app: AppHandle, path: PathBuf, id: u64) -> Result<String, String> {
    in_history(app, path, move |dir| history::read(dir, id)).await
}

#[tauri::command]
async fn read_annotations(app: AppHandle, path: PathBuf) -> Result<Map<String, Value>, String> {
    in_history(app, path, history::read_annotations).await
}

#[tauri::command]
async fn update_annotations(
    app: AppHandle,
    path: PathBuf,
    changes: Map<String, Value>,
) -> Result<(), String> {
    in_history(app, path, move |dir| {
        history::update_annotations(dir, changes)
    })
    .await
}

/// Save a pasted or dropped asset (base64 `data`) under a name that is not
/// taken yet in `directory`; returns the new file's path.
#[tauri::command]
async fn save_asset(
    app: AppHandle,
    directory: PathBuf,
    file_name: String,
    data: String,
) -> Result<PathBuf, String> {
    on_granted(app, directory, move |_, directory| {
        assets::save(directory, &file_name, &decoded(&data)?)
    })
    .await
}

/// Where the settings file lives, plus the watcher that keeps it alive.
struct SettingsState {
    path: PathBuf,
    watcher: Mutex<Option<folder::FolderWatcher>>,
}

/// Tell every window when settings.json changes. Starting the platform watcher
/// takes long enough to hold up the first window, so this runs beside the setup.
fn watch_settings(app: &AppHandle) {
    let state = app.state::<SettingsState>();
    let announce = {
        let app = app.clone();
        move |file| {
            if let Err(e) = app.emit(SETTINGS_CHANGED, file) {
                eprintln!("MINT: cannot send the changed settings: {e}");
            }
        }
    };
    let before = settings::load(&state.path);
    match settings::watch(state.path.clone(), announce.clone()) {
        Ok(watcher) => *lock(&state.watcher) = Some(watcher),
        Err(e) => eprintln!("MINT: cannot watch the settings file: {e}"),
    }
    let now = settings::load(&state.path);
    if now != before {
        announce(now);
    }
}

#[tauri::command]
fn settings_path(state: State<'_, SettingsState>) -> PathBuf {
    state.path.clone()
}

#[tauri::command]
async fn read_settings(state: State<'_, SettingsState>) -> Result<settings::SettingsFile, String> {
    let path = state.path.clone();
    blocking(move || Ok::<_, String>(settings::load(&path))).await
}

#[tauri::command]
async fn patch_settings(
    state: State<'_, SettingsState>,
    key: String,
    value: Option<Value>,
) -> Result<(), String> {
    let path = state.path.clone();
    blocking(move || settings::patch(&path, &key, value)).await
}

/// Snapshots of unsaved work left by an earlier run; only the first caller gets them.
#[tauri::command]
async fn take_recovery_snapshots(app: AppHandle) -> Result<Vec<recovery::Snapshot>, String> {
    blocking(move || {
        app.state::<RememberedAssets>().wait();
        Ok::<_, String>(app.state::<recovery::RecoveryArea>().take_left_over())
    })
    .await
}

#[tauri::command]
async fn write_recovery_snapshot(
    app: AppHandle,
    id: String,
    contents: String,
) -> Result<(), String> {
    blocking(move || app.state::<recovery::RecoveryArea>().write(&id, &contents)).await
}

#[tauri::command]
async fn delete_recovery_snapshot(app: AppHandle, id: String) -> Result<(), String> {
    blocking(move || app.state::<recovery::RecoveryArea>().remove(&id)).await
}

/// Whether this copy of MINT can check for and install new versions itself.
#[tauri::command]
fn updates_supported(app: tauri::AppHandle) -> bool {
    updates::supported(
        app.config().plugins.0.get("updater"),
        updates::Build::current(),
    )
}

/// Event sent to every window with the reloaded `SettingsFile` whenever the file changes on disk.
const SETTINGS_CHANGED: &str = "settings-changed";

#[tauri::command]
async fn read_directory(app: AppHandle, path: PathBuf) -> Result<Vec<folder::Entry>, String> {
    on_granted(app, path, |_, path| folder::list_dir(path)).await
}

#[tauri::command]
async fn ensure_document(
    app: AppHandle,
    path: PathBuf,
    initial_text: String,
) -> Result<(), String> {
    on_granted(app, path, move |_, path| {
        fs::ensure_document(path, initial_text.as_bytes())
    })
    .await
}

#[tauri::command]
async fn create_file(app: AppHandle, path: PathBuf) -> Result<(), String> {
    on_granted(app, path, |_, path| folder::create_file(path)).await
}

#[tauri::command]
async fn create_directory(app: AppHandle, path: PathBuf) -> Result<(), String> {
    on_granted(app, path, |_, path| folder::create_dir(path)).await
}

/// Move what MINT keeps about a document or folder along with it, and back again if
/// `commit` fails. Writing tasks go by the paths the page uses, histories by the
/// resolved ones.
fn relocate(
    app: &AppHandle,
    (from, to): (&Path, &Path),
    (old, new): (&Path, &Path),
    commit: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    if from == to {
        return commit();
    }
    let data = app_data_dir(app)?;
    writing_tasks::relocate(app, from, to, || history::relocate(&data, old, new, commit))
}

fn relocate_entry(
    app: &AppHandle,
    from: &Path,
    to: &Path,
    commit: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let old = granted(app, from)?;
    granted(app, to)?;
    // A symlink names its target's history. Renaming the link leaves that target intact.
    if from.is_symlink() {
        return commit();
    }
    let (Some(parent), Some(name)) = (to.parent(), to.file_name()) else {
        return Err(io::Error::other("missing file name"));
    };
    // Keep a case-only rename's requested leaf spelling on case-insensitive volumes.
    let new = grants::resolve(parent)?.join(name);
    relocate(app, (from, to), (&old, &new), commit)
}

#[tauri::command]
async fn apply_document_edit(
    app: AppHandle,
    from: PathBuf,
    to: PathBuf,
    before: Option<String>,
    after: Option<String>,
    root: Option<PathBuf>,
) -> Result<(), String> {
    blocking(move || {
        let before = before.as_deref().map(str::as_bytes);
        let after = after.as_deref().map(str::as_bytes);
        let missing = |what| io::Error::other(format!("missing document {what}"));
        let apply = || {
            let Some(root) = root else {
                let before = before.ok_or_else(|| missing("baseline"))?;
                let after = after.ok_or_else(|| missing("result"))?;
                return relocate_entry(&app, &from, &to, || {
                    document_edit::apply(&from, &to, before, after)
                });
            };
            let resolved = granted(&app, &root)?;
            let old = from.strip_prefix(&root).map_err(io::Error::other)?;
            let new = to.strip_prefix(&root).map_err(io::Error::other)?;
            if before.is_none() && from != to {
                return Err(missing("baseline"));
            }
            let edit = folder_edit::Edit::prepare(&resolved, old, new, after.is_some())?;
            let (old, new) = (resolved.join(old), resolved.join(new));
            relocate(&app, (&from, &to), (&old, &new), || {
                edit.commit(before, after)
            })
        };
        apply().map_err(|error| format!("{} → {}: {error}", from.display(), to.display()))
    })
    .await
}

#[tauri::command]
async fn rename_path(app: AppHandle, from: PathBuf, to: PathBuf) -> Result<(), String> {
    blocking(move || relocate_entry(&app, &from, &to, || folder::rename(&from, &to))).await
}

#[tauri::command]
async fn move_to_trash(app: AppHandle, path: PathBuf) -> Result<(), String> {
    on_granted(app, path, |_, path| folder::move_to_trash(path)).await
}

/// Every file of a folder, recursively, except entries ignored by `.gitignore`
/// and hidden ones; only those with one of `extensions` unless it is empty.
#[tauri::command]
async fn list_folder_files(
    app: AppHandle,
    path: PathBuf,
    extensions: Vec<String>,
) -> Result<Vec<PathBuf>, String> {
    on_granted(app, path, move |_, path| {
        Ok(walk::list_files(path, &extensions))
    })
    .await
}

/// Match the live editor's headings using the same query syntax as the folder search.
#[tauri::command]
async fn match_search_labels(
    query: search::SearchQuery,
    labels: Vec<String>,
) -> Result<Vec<usize>, String> {
    let compiled = search::Search::new(&query)?;
    Ok(labels
        .iter()
        .enumerate()
        .filter_map(|(i, label)| compiled.matches_label(label).then_some(i))
        .collect())
}

/// Running global searches, by id, each with its cancel flag.
#[derive(Default)]
struct Searches {
    next_id: AtomicU32,
    running: Arc<Mutex<HashMap<u32, Arc<AtomicBool>>>>,
}

/// What a running search sends on its channel: each file with matches, then `done`.
#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum SearchEvent {
    File(search::FileMatches),
    Done(search::SearchSummary),
}

/// Start searching the documents of a folder in the background. Results stream
/// on `on_event`; resolves to an id for `cancel_search`. Rejects at once if the
/// regular expression is invalid.
#[tauri::command]
async fn search_folder(
    app: AppHandle,
    path: PathBuf,
    query: search::SearchQuery,
    extensions: Vec<String>,
    on_event: Channel<SearchEvent>,
    searches: State<'_, Searches>,
) -> Result<u32, String> {
    granted(&app, &path).map_err(|e| e.to_string())?;
    let compiled = search::Search::new(&query)?;
    let id = searches.next_id.fetch_add(1, Ordering::Relaxed);
    let cancelled = Arc::new(AtomicBool::new(false));
    let running = searches.running.clone();
    lock(&running).insert(id, cancelled.clone());
    std::thread::spawn(move || {
        let summary = compiled.run(&path, &extensions, &cancelled, |file| {
            if on_event.send(SearchEvent::File(file)).is_err() {
                cancelled.store(true, Ordering::Relaxed);
            }
        });
        lock(&running).remove(&id);
        let _ = on_event.send(SearchEvent::Done(summary));
    });
    Ok(id)
}

/// Stop a running search; nothing more is sent for it except `done`.
#[tauri::command]
async fn cancel_search(id: u32, searches: State<'_, Searches>) -> Result<(), String> {
    if let Some(cancelled) = lock(&searches.running).remove(&id) {
        cancelled.store(true, Ordering::Relaxed);
    }
    Ok(())
}

/// Live folder and document watchers, by id, with the window each one reports to.
/// Dropping a watcher stops it.
#[derive(Default)]
struct Watchers {
    next_id: AtomicU32,
    active: Mutex<HashMap<u32, (String, folder::FolderWatcher)>>,
}

impl Watchers {
    /// Keep `watcher` running; returns its id for `unwatch_folder`.
    fn add(&self, window: &WebviewWindow, watcher: folder::FolderWatcher) -> u32 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        lock(&self.active).insert(id, (window.label().to_owned(), watcher));
        id
    }

    /// Stop the watchers of a window that has closed: its page cannot do that any more.
    fn remove_window(&self, label: &str) {
        let mut active = lock(&self.active);
        let (gone, kept) = std::mem::take(&mut *active)
            .into_iter()
            .partition::<HashMap<_, _>, _>(|(_, (window, _))| window == label);
        *active = kept;
        // Stopping a platform watcher waits for its thread, and this is the main one.
        std::thread::spawn(move || drop(gone));
    }
}

/// Watch a folder recursively; each debounced batch of changed paths is sent on `on_change`.
#[tauri::command]
async fn watch_folder(
    app: AppHandle,
    window: WebviewWindow,
    path: PathBuf,
    on_change: Channel<Vec<PathBuf>>,
) -> Result<u32, String> {
    on_granted(app, path, move |app, path| {
        let watcher = folder::FolderWatcher::new(path, move |paths| {
            let _ = on_change.send(paths);
        })?;
        Ok(app.state::<Watchers>().add(&window, watcher))
    })
    .await
}

/// Watch one document for changes on disk; `on_change` is signalled after each debounced batch.
/// Stop with `unwatch_folder`, which ends any watcher by id.
#[tauri::command]
async fn watch_file(
    app: AppHandle,
    window: WebviewWindow,
    path: PathBuf,
    on_change: Channel<()>,
) -> Result<u32, String> {
    on_granted(app, path, move |app, path| {
        let watcher = folder::FolderWatcher::document(path, move || {
            let _ = on_change.send(());
        })?;
        Ok(app.state::<Watchers>().add(&window, watcher))
    })
    .await
}

#[tauri::command]
async fn unwatch_folder(app: AppHandle, id: u32) -> Result<(), String> {
    // Stopping a platform watcher waits for its thread, so not on the main thread either.
    blocking(move || {
        let watcher = lock(&app.state::<Watchers>().active).remove(&id);
        drop(watcher);
        Ok::<_, String>(())
    })
    .await
}

fn app_data_dir(app: &AppHandle) -> io::Result<PathBuf> {
    app.path().app_data_dir().map_err(io::Error::other)
}

#[tauri::command]
async fn read_app_data(app: AppHandle, name: String) -> Result<Option<String>, String> {
    blocking(move || app_data::read(&app_data_dir(&app)?, &name)).await
}

#[tauri::command]
async fn write_app_data(app: AppHandle, name: String, text: String) -> Result<(), String> {
    blocking(move || app_data::write(&app_data_dir(&app)?, &name, &text)).await
}

#[tauri::command]
async fn compare_and_write_app_data(
    app: AppHandle,
    name: String,
    expected: Option<String>,
    text: String,
) -> Result<bool, String> {
    blocking(move || {
        app_data::compare_and_write(&app_data_dir(&app)?, &name, expected.as_deref(), &text)
    })
    .await
}

/// The theme folder, created if missing.
#[tauri::command]
async fn themes_path(app: AppHandle) -> Result<PathBuf, String> {
    blocking(move || {
        let dir = app_data_dir(&app)?.join("themes");
        std::fs::create_dir_all(&dir)?;
        allow_assets(&app, &app.state::<Grants>().grant_own(&dir, true)?);
        io::Result::Ok(dir)
    })
    .await
}

/// Where the user's grants are remembered: a folder of its own in the app data
/// directory, which no granted root covers (see [`grants`]).
const GRANTS_FILE: [&str; 2] = ["access", "granted-roots.json"];

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Install the crypto provider before any native command builds an HTTP client.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    {
        // Must come first: a second launch hands its arguments to this one and exits.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let paths = opened::paths_from_args(args.iter().skip(1), Path::new(&cwd));
            open_from_outside(app, paths);
            windows::raise(app);
        }));
    }
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .manage(Watchers::default())
        .manage(Searches::default())
        .manage(opened::Pending::default())
        .manage(windows::Order::default())
        .manage(windows::Restart::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            let data_dir = app.path().app_data_dir()?;
            if let Err(error) = writing_tasks::discard_abandoned_temporary_tasks(app.handle()) {
                eprintln!("MINT: cannot discard abandoned temporary writing tasks: {error}");
            }
            app.manage(model_connections::Connections::new(&data_dir));
            let grants = Grants::load(GRANTS_FILE.iter().fold(data_dir.clone(), |p, n| p.join(n)));
            let path = app.path().app_config_dir()?.join(settings::FILE_NAME);
            // settings.json can be opened as a document from the settings window.
            if let Err(e) = grants.grant_own(&path, false) {
                eprintln!("MINT: cannot open settings.json as a document: {e}");
            }
            app.manage(RememberedAssets::allow(app.handle(), grants.all()));
            app.manage(grants);
            app.manage(SettingsState {
                path,
                watcher: Mutex::default(),
            });
            let handle = app.handle().clone();
            std::thread::spawn(move || watch_settings(&handle));
            let recovery_dir = data_dir.join(recovery::DIR_NAME);
            app.manage(recovery::RecoveryArea::open(recovery_dir));
            // `mint notes.md` (Windows and Linux file associations launch MINT this way too).
            let cwd = std::env::current_dir().unwrap_or_default();
            open_from_outside(
                app.handle(),
                opened::paths_from_args(std::env::args_os().skip(1), &cwd),
            );
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                tauri::WindowEvent::Focused(true) => {
                    app.state::<windows::Order>().focused(window.label());
                }
                tauri::WindowEvent::Destroyed => {
                    writing_requests::cancel_window_requests(window.label());
                    app.state::<Watchers>().remove_window(window.label());
                    app.state::<windows::Order>().closed(window.label());
                    // It may have closed before it took the paths meant for it.
                    offer(app, Vec::new());
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            writing_requests::stop_writing_request,
            external_agent::discover_external_agents,
            external_agent::saved_external_agents,
            external_agent::inspect_external_agent,
            external_agent::approve_external_agent,
            external_agent::forget_external_agent,
            external_agent::send_external_agent,
            writing_tasks::list_writing_tasks,
            writing_tasks::has_writing_tasks,
            writing_tasks::list_writing_reviews_in_folder,
            writing_tasks::create_writing_task,
            writing_tasks::update_writing_task,
            writing_tasks::delete_writing_task,
            writing_tasks::create_temporary_writing_task,
            writing_tasks::delete_temporary_writing_task,
            model::send_model_request,
            model::send_connected_model_request,
            model_connections::list_model_connections,
            model_connections::save_model_connection,
            model_connections::disconnect_model_connection,
            mcp::send_mcp_request,
            zotero::list_zotero_items,
            printing::print_pages,
            read_text_file,
            write_text_file,
            save_document,
            resolve_document_path,
            read_binary_file,
            write_binary_file,
            record_version,
            list_versions,
            read_version,
            read_annotations,
            update_annotations,
            save_asset,
            show_open_dialog,
            show_save_dialog,
            show_open_folder_dialog,
            take_opened_paths,
            settings_path,
            read_settings,
            patch_settings,
            windows::quit,
            windows::keep_running,
            windows::install_update,
            updates_supported,
            read_directory,
            ensure_document,
            create_file,
            create_directory,
            rename_path,
            apply_document_edit,
            move_to_trash,
            list_folder_files,
            search_folder,
            match_search_labels,
            cancel_search,
            watch_folder,
            watch_file,
            unwatch_folder,
            read_app_data,
            write_app_data,
            compare_and_write_app_data,
            take_recovery_snapshots,
            write_recovery_snapshot,
            delete_recovery_snapshot,
            themes_path
        ])
        .build(tauri::generate_context!())
        .expect("error while building MINT");
    // Finder can send Opened before Tauri runs setup and registers the file grants.
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let mut startup_paths = Some(Vec::new());
    app.run(move |handle, event| match event {
        tauri::RunEvent::ExitRequested { code: None, .. } => windows::finish(handle),
        tauri::RunEvent::Exit => external_agent::stop_all(),
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        tauri::RunEvent::Opened { urls } => {
            let paths = urls.into_iter().filter_map(|url| url.to_file_path().ok());
            if let Some(pending) = &mut startup_paths {
                pending.extend(paths);
            } else {
                open_from_outside(handle, paths.collect());
            }
        }
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        tauri::RunEvent::Ready => {
            if let Some(paths) = startup_paths.take() {
                open_from_outside(handle, paths);
            }
        }
        _ => {}
    });
}
