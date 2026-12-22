//! Saved writing reviews and private Agent task directories.

use crate::fs::{all_or_nothing, if_exists, replace_entry, stored_path, Purpose};
use crate::{app_data_dir, blocking, lock};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;
use tauri::AppHandle;

const RECORD: &str = "review.json";
const SAVED_TASKS: &str = "tasks";
const TEMPORARY_TASKS: &str = "temporary-tasks";
const AGENT_RUNS: &str = "agent-runs";
const DISCARDED: &str = "discarded";
const INDEX: &str = "index.json";
// Serialize task directory changes and record which directories have an Agent using them.
static TASKS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WritingTask {
    version: u32,
    id: String,
    path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    folder: Option<String>,
    updated_at: u64,
    #[serde(flatten)]
    review: serde_json::Map<String, Value>,
}

fn root(app: &AppHandle, kind: &str) -> io::Result<PathBuf> {
    let ai = app_data_dir(app)?.join("ai");
    let tasks = ai.join(kind);
    for directory in [&ai, &tasks] {
        if if_exists(fs::symlink_metadata(directory))?.is_some_and(|info| !info.is_dir()) {
            return Err(io::Error::other("invalid writing tasks directory"));
        }
    }
    Ok(tasks)
}

fn valid_id(id: &str) -> bool {
    uuid::Uuid::try_parse(id).is_ok_and(|uuid| uuid.hyphenated().to_string() == id)
}

fn task_directory(root: &Path, id: &str) -> io::Result<PathBuf> {
    if !valid_id(id) {
        return Err(io::Error::other("invalid writing task ID"));
    }
    Ok(root.join(id))
}

fn is_task_directory(directory: &Path) -> bool {
    fs::symlink_metadata(directory).is_ok_and(|metadata| metadata.is_dir())
}

fn is_task_record(record: &Path) -> bool {
    fs::symlink_metadata(record).is_ok_and(|metadata| metadata.is_file())
}

fn read_record(record: &Path) -> io::Result<Option<WritingTask>> {
    if !is_task_record(record) {
        return Ok(None);
    }
    let json = if_exists(fs::read_to_string(record))?;
    Ok(json.and_then(|json| serde_json::from_str(&json).ok()))
}

/// What listing needs to know about a saved task. A record holds the whole
/// conversation with its materials, so reading all of them takes seconds.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Summary {
    // The state of the record this describes.
    size: u64,
    modified: SystemTime,
    /// Both paths as the record has them. Where a link in them leads can change
    /// at any time, so `summaries` looks that up and the index does not keep it.
    path: Option<PathBuf>,
    folder: Option<PathBuf>,
    title: String,
    has_edits: bool,
}

impl Summary {
    fn read(record: &Path, id: &str, metadata: &fs::Metadata) -> io::Result<Self> {
        let task = read_record(record)?
            .filter(|task| task.version == 1 && task.id == id)
            .ok_or_else(|| io::Error::other("not a writing task"))?;
        let turns = task.review.get("turns").and_then(Value::as_array);
        let has_edits = turns.into_iter().flatten().any(|turn| {
            turn.get("suggestions")
                .and_then(Value::as_array)
                .is_some_and(|suggestions| !suggestions.is_empty())
        });
        Ok(Self {
            size: metadata.len(),
            modified: metadata.modified()?,
            path: task.path.map(PathBuf::from),
            folder: task.folder.map(PathBuf::from),
            title: task
                .review
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            has_edits,
        })
    }

    fn describes(&self, metadata: &fs::Metadata) -> bool {
        self.size == metadata.len()
            && metadata
                .modified()
                .is_ok_and(|modified| modified == self.modified)
    }
}

/// The saved tasks by ID. An index file keeps what was read before; a record that
/// has changed since, or that is new, is read again. A record that cannot be read
/// is left out rather than hiding the others. The paths are as the disk stores them.
fn summaries(root: &Path) -> io::Result<BTreeMap<String, Summary>> {
    let index = root.join(INDEX);
    let mut known: BTreeMap<String, Summary> = fs::read(&index)
        .ok()
        .and_then(|json| serde_json::from_slice(&json).ok())
        .unwrap_or_default();
    let mut summaries = BTreeMap::new();
    let mut changed = false;
    for entry in if_exists(fs::read_dir(root))?.into_iter().flatten() {
        let directory = entry?;
        let record = directory.path().join(RECORD);
        let (Ok(id), Ok(metadata)) = (
            directory.file_name().into_string(),
            fs::symlink_metadata(&record),
        ) else {
            continue;
        };
        if !valid_id(&id) || !is_task_directory(&directory.path()) {
            continue;
        }
        let summary = match known.remove(&id) {
            Some(summary) if summary.describes(&metadata) => Ok(summary),
            _ => Summary::read(&record, &id, &metadata).inspect(|_| changed = true),
        };
        match summary {
            Ok(summary) => drop(summaries.insert(id, summary)),
            Err(error) => eprintln!("MINT: skipping {}: {error}", record.display()),
        }
    }
    if changed || !known.is_empty() {
        let saved = serde_json::to_vec(&summaries)
            .map_err(io::Error::other)
            .and_then(|json| replace_entry(&index, &json, Purpose::Spare));
        if let Err(error) = saved {
            eprintln!("MINT: cannot save the index of writing tasks: {error}");
        }
    }
    // Most tasks share a few paths, and asking the disk takes a moment.
    let mut stored = HashMap::<PathBuf, PathBuf>::new();
    for summary in summaries.values_mut() {
        for path in [&mut summary.path, &mut summary.folder]
            .into_iter()
            .flatten()
        {
            *path = stored
                .entry(path.clone())
                .or_insert_with_key(|path| stored_path(path))
                .clone();
        }
    }
    Ok(summaries)
}

/// Whether a task belongs to the document at `path`, or for `None` to one never saved.
fn is_about(summary: &Summary, path: Option<&Path>) -> bool {
    summary.folder.is_none() && summary.path.as_deref() == path
}

/// The tasks of the document at `path`, or every task if `all`.
fn list(root: &Path, path: Option<&str>, all: bool) -> io::Result<Vec<WritingTask>> {
    let document = path.map(|path| stored_path(Path::new(path)));
    let text = |path: Option<PathBuf>| path.map(|path| path.to_string_lossy().into_owned());
    let mut tasks = Vec::new();
    for (id, summary) in summaries(root)? {
        let requested = is_about(&summary, document.as_deref());
        if !all && !requested {
            continue;
        }
        if let Some(mut task) = read_record(&root.join(id).join(RECORD))? {
            // The caller compares paths with the ones it uses itself.
            task.path = path
                .filter(|_| requested)
                .map(str::to_owned)
                .or_else(|| text(summary.path));
            task.folder = text(summary.folder);
            tasks.push(task);
        }
    }
    Ok(tasks)
}

fn save(root: &Path, mut task: WritingTask, expected_updated_at: Option<u64>) -> io::Result<()> {
    let directory = task_directory(root, &task.id)?;
    let record = directory.join(RECORD);
    let _guard = lock(&TASKS);
    if let Some(expected) = expected_updated_at {
        let gone = || io::Error::other("writing task no longer exists");
        if !is_task_directory(&directory) {
            return Err(gone());
        }
        let previous = read_record(&record)?.ok_or_else(gone)?;
        if previous.updated_at != expected || task.updated_at <= expected {
            return Err(io::Error::other("writing task changed"));
        }
        // The file move owns changes to a saved path. A queued checkpoint can
        // still refer to the old path. Untitled tasks acquire a path on save.
        task.path = previous.path.or(task.path);
        task.folder = previous.folder;
    }
    let json = serde_json::to_vec(&task)?;
    let create = expected_updated_at.is_none();
    if create {
        fs::create_dir_all(root)?;
        fs::create_dir(&directory)?;
    }
    replace_entry(&record, &json, Purpose::Private).inspect_err(|_| {
        if create {
            let _ = fs::remove_dir(&directory);
        }
    })
}

pub fn relocate(
    app: &AppHandle,
    from: &Path,
    to: &Path,
    commit: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let root = root(app, SAVED_TASKS)?;
    let _guard = lock(&TASKS);
    relocate_records(&root, from, to, commit)
}

fn relocate_records(
    root: &Path,
    from: &Path,
    to: &Path,
    commit: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let from = stored_path(from);
    let to = match (to.parent(), to.file_name()) {
        (Some(parent), Some(name)) => stored_path(parent).join(name),
        _ => to.to_owned(),
    };
    let relocate = |path: Option<&PathBuf>| {
        path?.strip_prefix(&from).ok().map(|relative| {
            // Joining an empty path would add a separator.
            let moved: PathBuf = to.components().chain(relative.components()).collect();
            moved.to_string_lossy().into_owned()
        })
    };
    all_or_nothing("writing tasks", |done| {
        for (id, summary) in summaries(root)? {
            let path = relocate(summary.path.as_ref());
            let folder = relocate(summary.folder.as_ref());
            if path.is_none() && folder.is_none() {
                continue;
            }
            let record = root.join(id).join(RECORD);
            let Some(mut task) = read_record(&record)? else {
                continue;
            };
            let original = serde_json::to_vec(&task)?;
            task.path = path.or(task.path);
            task.folder = folder.or(task.folder);
            replace_entry(&record, &serde_json::to_vec(&task)?, Purpose::Private)?;
            done.push(Box::new(move || {
                replace_entry(&record, &original, Purpose::Private)
            }));
        }
        commit()
    })
}

fn private_agent_directory(prefix: &'static str) -> tempfile::Builder<'static, 'static> {
    let mut builder = tempfile::Builder::new();
    builder.prefix(prefix);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    builder
}

pub struct AgentScratch {
    scratch: Option<tempfile::TempDir>,
    task: Option<PathBuf>,
    temporary: bool,
}

impl AgentScratch {
    pub fn path(&self) -> &Path {
        self.scratch.as_ref().expect("Agent scratch is live").path()
    }

    pub fn private_spool(&self, task_copy: bool) -> io::Result<tempfile::TempDir> {
        if task_copy {
            return private_agent_directory(".agent-private-").tempdir_in(
                self.path()
                    .parent()
                    .ok_or_else(|| io::Error::other("missing task directory"))?,
            );
        }
        // Keep input and output outside the working directory. The temporary task
        // owns them so closing it can also clear files left by an interrupted run.
        match self.task.as_ref().filter(|_| self.temporary) {
            Some(directory) => private_agent_directory(".agent-private-").tempdir_in(directory),
            None => private_agent_directory(".agent-").tempdir(),
        }
    }
}

impl Drop for AgentScratch {
    fn drop(&mut self) {
        drop(self.scratch.take());
        if let Some(task) = &self.task {
            lock(&TASKS).retain(|directory| directory != task);
        }
    }
}

pub fn agent_scratch(
    app: &AppHandle,
    id: Option<&str>,
    task_copy: bool,
) -> io::Result<AgentScratch> {
    let Some(id) = id else {
        let scratch = if task_copy {
            let directory = root(app, AGENT_RUNS)?;
            fs::create_dir_all(&directory)?;
            private_agent_directory(".agent-").tempdir_in(directory)?
        } else {
            private_agent_directory(".agent-").tempdir()?
        };
        return Ok(AgentScratch {
            scratch: Some(scratch),
            task: None,
            temporary: false,
        });
    };
    let saved = task_directory(&root(app, SAVED_TASKS)?, id)?;
    let mut active = lock(&TASKS);
    let temporary = !is_task_directory(&saved);
    let directory = if temporary {
        task_directory(&root(app, TEMPORARY_TASKS)?, id)?
    } else {
        saved
    };
    if !is_task_directory(&directory)
        || (!temporary && !is_task_record(&directory.join(RECORD)))
        || active.contains(&directory)
    {
        return Err(io::Error::other("writing task cannot start an Agent run"));
    }
    let scratch = private_agent_directory(".agent-").tempdir_in(&directory)?;
    active.push(directory.clone());
    Ok(AgentScratch {
        scratch: Some(scratch),
        task: Some(directory),
        temporary,
    })
}

fn delete(root: &Path, id: &str) -> io::Result<()> {
    let directory = task_directory(root, id)?;
    let active = lock(&TASKS);
    if active.contains(&directory) {
        return Err(io::Error::other(
            "writing task still has an active Agent run",
        ));
    }
    match if_exists(fs::symlink_metadata(&directory))? {
        None => return Ok(()),
        Some(info) if info.is_dir() => {}
        Some(_) => return Err(io::Error::other("invalid writing task directory")),
    }

    // Keep the record available for another deletion attempt if a copy cannot be removed.
    for entry in fs::read_dir(&directory)? {
        let entry = entry?;
        if entry.file_name() == RECORD {
            continue;
        }
        if entry.file_type()?.is_dir() {
            fs::remove_dir_all(entry.path())?;
        } else {
            fs::remove_file(entry.path())?;
        }
    }
    fs::remove_dir_all(directory)
}

/// On launch there are no live temporary reviews. Clear directories left by an interrupted exit.
pub fn discard_abandoned_temporary_tasks(app: &AppHandle) -> io::Result<()> {
    let discarded = root(app, DISCARDED)?;
    // Settings and the draft composer may have started a run before there was a task record.
    for kind in [AGENT_RUNS, TEMPORARY_TASKS] {
        let abandoned = root(app, kind)?;
        if is_task_directory(&abandoned) {
            fs::create_dir_all(&discarded)?;
            fs::rename(abandoned, discarded.join(uuid::Uuid::new_v4().to_string()))?;
        }
    }
    // A task copy can hold a whole folder, so only setting it aside holds up the start.
    std::thread::spawn(move || {
        if let Err(error) = if_exists(fs::remove_dir_all(discarded)) {
            eprintln!("MINT: cannot delete abandoned temporary writing tasks: {error}");
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn list_writing_tasks(
    app: AppHandle,
    path: Option<String>,
    all: Option<bool>,
) -> Result<Vec<WritingTask>, String> {
    blocking(move || {
        let root = root(&app, SAVED_TASKS)?;
        let _guard = lock(&TASKS);
        list(&root, path.as_deref(), all == Some(true))
    })
    .await
}

/// Whether `list_writing_tasks` has anything for the document, without reading the tasks.
#[tauri::command]
pub async fn has_writing_tasks(app: AppHandle, path: PathBuf) -> Result<bool, String> {
    blocking(move || {
        let root = root(&app, SAVED_TASKS)?;
        let _guard = lock(&TASKS);
        let path = stored_path(&path);
        let about = |summary: &Summary| is_about(summary, Some(&path));
        summaries(&root).map(|tasks| tasks.values().any(about))
    })
    .await
}

#[derive(Serialize)]
pub struct ReviewLink {
    id: String,
    path: PathBuf,
    title: String,
}

fn reviews_in(root: &Path, folder: &Path) -> io::Result<Vec<ReviewLink>> {
    let stored = stored_path(folder);
    Ok(summaries(root)?
        .into_iter()
        .filter(|(_, summary)| summary.has_edits)
        .filter_map(|(id, summary)| {
            let path = summary.path?;
            Some(ReviewLink {
                id,
                path: folder.join(path.strip_prefix(&stored).ok()?),
                title: summary.title,
            })
        })
        .collect())
}

#[tauri::command]
pub async fn list_writing_reviews_in_folder(
    app: AppHandle,
    folder: PathBuf,
) -> Result<Vec<ReviewLink>, String> {
    blocking(move || {
        let root = root(&app, SAVED_TASKS)?;
        let _guard = lock(&TASKS);
        reviews_in(&root, &folder)
    })
    .await
}

#[tauri::command]
pub async fn create_writing_task(app: AppHandle, task: WritingTask) -> Result<(), String> {
    blocking(move || save(&root(&app, SAVED_TASKS)?, task, None)).await
}

#[tauri::command]
pub async fn update_writing_task(
    app: AppHandle,
    task: WritingTask,
    expected_updated_at: u64,
) -> Result<(), String> {
    blocking(move || save(&root(&app, SAVED_TASKS)?, task, Some(expected_updated_at))).await
}

#[tauri::command]
pub async fn delete_writing_task(app: AppHandle, id: String) -> Result<(), String> {
    blocking(move || delete(&root(&app, SAVED_TASKS)?, &id)).await
}

#[tauri::command]
pub async fn create_temporary_writing_task(app: AppHandle, id: String) -> Result<(), String> {
    blocking(move || {
        let root = root(&app, TEMPORARY_TASKS)?;
        let directory = task_directory(&root, &id)?;
        let _guard = lock(&TASKS);
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder.create(&directory)?;
        if !is_task_directory(&directory) {
            return Err(io::Error::other("invalid temporary task directory"));
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn delete_temporary_writing_task(app: AppHandle, id: String) -> Result<(), String> {
    blocking(move || delete(&root(&app, TEMPORARY_TASKS)?, &id)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Save a task of the document at `path`; returns its ID.
    fn task(root: &Path, path: &Path, suggestions: Value) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        let task = json!({
            "version": 1, "id": id, "path": path, "updatedAt": 1, "title": "A title",
            "turns": [{ "instruction": "Shorten", "suggestions": suggestions }],
        });
        save(root, serde_json::from_value(task).unwrap(), None).unwrap();
        id
    }

    fn ids(root: &Path, path: &Path) -> Vec<String> {
        let tasks = list(root, path.to_str(), false).unwrap();
        tasks.into_iter().map(|task| task.id).collect()
    }

    fn folder() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = stored_path(dir.path());
        (dir, root.join("tasks"), root.join("notes"))
    }

    #[test]
    fn listing_does_not_read_the_tasks_of_other_documents_again() {
        let (_dir, root, notes) = folder();
        let mine = task(&root, &notes.join("a.md"), json!([]));
        let other = task(&root, &notes.join("b.md"), json!([]));
        assert_eq!(ids(&root, &notes.join("a.md")), [mine.as_str()]);

        // The index knows this record, so what is in it does not matter.
        let record = root.join(&other).join(RECORD);
        let file = fs::File::options().write(true).open(&record).unwrap();
        let modified = file.metadata().unwrap().modified().unwrap();
        let size = file.metadata().unwrap().len();
        fs::write(&record, "?".repeat(size as usize)).unwrap();
        file.set_modified(modified).unwrap();
        assert!(summaries(&root).unwrap().contains_key(&other));

        // Without an index, or with a broken one, everything is found again.
        fs::write(root.join(INDEX), "{").unwrap();
        assert_eq!(ids(&root, &notes.join("a.md")), [mine]);
        assert!(!summaries(&root).unwrap().contains_key(&other));
    }

    #[test]
    fn an_updated_or_deleted_task_is_noticed() {
        let (_dir, root, notes) = folder();
        let path = notes.join("a.md");
        let id = task(&root, &path, json!([]));
        assert!(reviews_in(&root, &notes).unwrap().is_empty());

        let mut updated = list(&root, path.to_str(), false).unwrap().remove(0);
        updated.updated_at = 2;
        updated.review.insert(
            "turns".into(),
            json!([{ "suggestions": [{ "text": "Shorter" }] }]),
        );
        save(&root, updated, Some(1)).unwrap();
        let reviews = reviews_in(&root, &notes).unwrap();
        assert_eq!(reviews.len(), 1);
        assert_eq!(reviews[0].path, path);

        delete(&root, &id).unwrap();
        assert!(ids(&root, &path).is_empty());
    }

    #[test]
    fn an_unreadable_task_does_not_hide_the_others() {
        let (_dir, root, notes) = folder();
        let broken = task(&root, &notes.join("a.md"), json!([]));
        let mine = task(&root, &notes.join("a.md"), json!([]));
        fs::write(root.join(broken).join(RECORD), b"\xff not UTF-8").unwrap();

        assert_eq!(ids(&root, &notes.join("a.md")), [mine]);
    }

    #[test]
    fn tasks_move_with_their_folder_or_stay_when_that_fails() {
        let (_dir, root, notes) = folder();
        let archive = notes.with_file_name("archive");
        let id = task(&root, &notes.join("part/a.md"), json!([]));
        let other = task(&root, &notes.with_file_name("notes-2"), json!([]));

        let failed = relocate_records(&root, &notes, &archive, || Err(io::Error::other("no")));
        assert!(failed.is_err());
        assert_eq!(ids(&root, &notes.join("part/a.md")), [id.as_str()]);

        relocate_records(&root, &notes, &archive, || Ok(())).unwrap();
        assert_eq!(ids(&root, &archive.join("part/a.md")), [id]);
        assert!(ids(&root, &notes.join("part/a.md")).is_empty());
        assert_eq!(ids(&root, &notes.with_file_name("notes-2")), [other]);
    }

    #[cfg(unix)]
    #[test]
    fn a_task_started_through_a_link_belongs_to_the_document_itself() {
        let (_dir, root, notes) = folder();
        fs::create_dir(&notes).unwrap();
        fs::write(notes.join("a.md"), "").unwrap();
        let link = notes.with_file_name("link");
        std::os::unix::fs::symlink(&notes, &link).unwrap();
        let id = task(&root, &link.join("a.md"), json!([{}]));

        for path in [notes.join("a.md"), link.join("a.md")] {
            let tasks = list(&root, path.to_str(), false).unwrap();
            assert_eq!(tasks.len(), 1);
            assert_eq!(tasks[0].id, id);
            assert_eq!(tasks[0].path.as_deref(), path.to_str());
        }
        assert_eq!(reviews_in(&root, &link).unwrap()[0].path, link.join("a.md"));
    }

    #[cfg(unix)]
    #[test]
    fn a_task_is_found_again_when_the_folder_its_link_leads_to_comes_back() {
        let (_dir, root, notes) = folder();
        let (away, link) = (notes.with_file_name("away"), notes.with_file_name("link"));
        fs::create_dir(&notes).unwrap();
        fs::write(notes.join("a.md"), "").unwrap();
        std::os::unix::fs::symlink(&notes, &link).unwrap();
        let id = task(&root, &link.join("a.md"), json!([]));

        // The tasks are indexed for the first time while the drive is unplugged.
        fs::rename(&notes, &away).unwrap();
        assert_eq!(ids(&root, &link.join("a.md")), [id.as_str()]);
        fs::rename(&away, &notes).unwrap();
        assert_eq!(ids(&root, &notes.join("a.md")), [id.as_str()]);

        // The link leads somewhere else now.
        fs::rename(&notes, &away).unwrap();
        fs::remove_file(&link).unwrap();
        std::os::unix::fs::symlink(&away, &link).unwrap();
        assert_eq!(ids(&root, &away.join("a.md")), [id.as_str()]);
        relocate_records(&root, &away.join("a.md"), &away.join("b.md"), || Ok(())).unwrap();
        assert_eq!(ids(&root, &away.join("b.md")), [id]);
    }

    #[test]
    fn only_ids_mint_writes_name_a_task() {
        assert!(valid_id("0b7c1d1e-6f0a-4c43-9d43-3d1c1f4a7b10"));
        for id in [
            "",
            "..",
            "0B7C1D1E-6F0A-4C43-9D43-3D1C1F4A7B10",
            "0b7c1d1e6f0a4c439d433d1c1f4a7b10",
            "{0b7c1d1e-6f0a-4c43-9d43-3d1c1f4a7b10}",
        ] {
            assert!(!valid_id(id), "{id}");
        }
    }
}
