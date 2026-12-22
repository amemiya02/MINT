//! Immutable UTF-8 snapshots, kept outside the user's working folder.
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::ffi::OsStr;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::fs::{self, all_or_nothing, if_exists, Purpose};
use crate::lock;

static WRITER: Mutex<()> = Mutex::new(());

/// The name of the directory with the history of `document`.
fn key(document: &Path) -> String {
    format!(
        "{:x}",
        Sha256::digest(document.as_os_str().as_encoded_bytes())
    )
}

pub fn directory(data: &Path, document: &Path) -> PathBuf {
    data.join("history").join(key(document))
}

fn parse_version_id(path: &Path) -> Option<u64> {
    if path.extension().is_some_and(|ext| ext == "md") {
        path.file_stem()
            .and_then(|s| s.to_str())
            .and_then(|s| s.parse().ok())
    } else {
        None
    }
}

/// Millisecond timestamps also identify and order versions.
pub fn versions(dir: &Path) -> io::Result<Vec<u64>> {
    let mut ids = Vec::new();
    for entry in if_exists(std::fs::read_dir(dir))?.into_iter().flatten() {
        if let Some(id) = parse_version_id(&entry?.path()) {
            ids.push(id);
        }
    }
    ids.sort_unstable();
    Ok(ids)
}

pub fn read(dir: &Path, id: u64) -> io::Result<String> {
    fs::read_text(&dir.join(format!("{id}.md")))
}

pub fn record(dir: &Path, text: &str) -> io::Result<()> {
    // Windows of the same app can save simultaneously.
    let _guard = lock(&WRITER);
    std::fs::create_dir_all(dir)?;
    let mut id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_millis() as u64;
    if let Some(last) = versions(dir)?.pop() {
        let latest = std::fs::File::open(dir.join(format!("{last}.md")));
        if latest.is_ok_and(|file| fs::holds(file, text.as_bytes()).unwrap_or(false)) {
            return Ok(());
        }
        id = id.max(
            last.checked_add(1)
                .ok_or_else(|| io::Error::other("version id overflow"))?,
        );
    }
    let version = dir.join(format!("{id}.md"));
    fs::replace_entry(&version, text.as_bytes(), Purpose::Spare)
}

// Share the document's private data directory so a move carries the annotations
// along with the versions, without adding any files to the working folder.
const ANNOTATIONS: &str = "annotations.json";

pub fn read_annotations(dir: &Path) -> io::Result<Map<String, Value>> {
    match crate::app_data::read(dir, ANNOTATIONS)? {
        Some(text) => Ok(serde_json::from_str(&text)
            .inspect_err(|e| eprintln!("MINT: ignoring corrupted annotations: {e}"))
            .unwrap_or_default()),
        None => Ok(Map::new()),
    }
}

pub fn update_annotations(dir: &Path, changes: Map<String, Value>) -> io::Result<()> {
    let _guard = lock(&WRITER);
    let mut annotations = read_annotations(dir)?;
    annotations.extend(changes);
    crate::app_data::write(
        dir,
        ANNOTATIONS,
        &serde_json::to_string(&annotations).map_err(io::Error::other)?,
    )
}

/// The directories to rename, from and to, when `from`, a document or a folder, moves
/// to `to`. Leaves out documents without a history at either end: asking the disk
/// about every document of a large folder takes seconds.
fn renames(root: &Path, from: &Path, to: &Path) -> io::Result<Vec<(PathBuf, PathBuf)>> {
    let known = std::fs::read_dir(root)?
        .map(|entry| Ok(entry?.file_name()))
        .collect::<io::Result<HashSet<_>>>()?;
    let mut renames = Vec::new();
    let kind = std::fs::symlink_metadata(from)?.file_type();
    let mut pending = vec![(from.to_owned(), to.to_owned(), kind)];
    while let Some((old, new, kind)) = pending.pop() {
        if kind.is_file() {
            let (src, dest) = (key(&old), key(&new));
            if known.contains(OsStr::new(&src)) || known.contains(OsStr::new(&dest)) {
                renames.push((root.join(src), root.join(dest)));
            }
        } else if kind.is_dir() {
            let entries = std::fs::read_dir(&old).inspect_err(|e| {
                eprintln!("MINT: not moving any history in {}: {e}", old.display());
            });
            for entry in entries.into_iter().flatten().flatten() {
                if let Ok(kind) = entry.file_type() {
                    pending.push((entry.path(), new.join(entry.file_name()), kind));
                }
            }
        }
    }
    Ok(renames)
}

/// Transfer path-keyed snapshots under the same writer lock as saves.
/// Stage the history changes first so a failed move (including undo) can
/// restore the previous keys without having to rewrite the manuscript.
pub fn relocate(
    data: &Path,
    from: &Path,
    to: &Path,
    commit: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let _guard = lock(&WRITER);
    let root = data.join("history");
    if !root.try_exists()? {
        return commit();
    }
    let renames = renames(&root, from, to)?;
    let detached = root.join(format!("detached-{}", uuid::Uuid::new_v4()));
    let result = all_or_nothing("history", |done| {
        let mut rename = |from: PathBuf, to: PathBuf| -> io::Result<()> {
            std::fs::rename(&from, &to)?;
            done.push(Box::new(move || {
                std::fs::rename(&to, &from)
                    .map_err(|e| io::Error::other(format!("{}: {e}", to.display())))
            }));
            Ok(())
        };
        for (src, dest) in renames {
            if dest.try_exists()? {
                // A previously deleted document may have used the destination.
                // Retain its snapshots separately from the incoming document.
                std::fs::create_dir_all(&detached)?;
                rename(dest.clone(), detached.join(dest.file_name().unwrap()))?;
            }
            if src.try_exists()? {
                rename(src, dest)?;
            }
        }
        commit()
    });
    if result.is_err() {
        // It goes only if it is empty.
        let _ = std::fs::remove_dir(detached);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_move_transfers_existing_history_and_failed_undo_restores_its_keys() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().join("app-data");
        let from = temp.path().join("notes");
        let to = temp.path().join("archive");
        std::fs::create_dir(&from).unwrap();
        std::fs::write(from.join("draft.md"), "current").unwrap();
        let old = directory(&data, &from.join("draft.md"));
        let new = directory(&data, &to.join("draft.md"));
        record(&old, "first draft").unwrap();
        record(&new, "previous occupant").unwrap();
        let id = versions(&old).unwrap()[0];
        relocate(&data, &from, &to, || std::fs::rename(&from, &to)).unwrap();
        assert_eq!(read(&new, id).unwrap(), "first draft");
        assert_eq!(versions(&new).unwrap(), [id]);
        assert!(versions(&old).unwrap().is_empty());
        assert!(relocate(&data, &to, &from, || Err(io::Error::other("changed"))).is_err());
        assert_eq!(read(&new, id).unwrap(), "first draft");
        relocate(&data, &to, &from, || std::fs::rename(&to, &from)).unwrap();
        assert_eq!(read(&old, id).unwrap(), "first draft");
        assert!(versions(&new).unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_with_an_unreadable_subfolder_can_be_renamed() {
        use std::os::unix::fs::PermissionsExt;
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().join("app-data");
        let (from, to) = (temp.path().join("notes"), temp.path().join("archive"));
        std::fs::create_dir_all(from.join("private")).unwrap();
        std::fs::write(from.join("draft.md"), "current").unwrap();
        record(&directory(&data, &from.join("draft.md")), "first draft").unwrap();
        let lock = |folder: &Path, mode| {
            std::fs::set_permissions(
                folder.join("private"),
                std::fs::Permissions::from_mode(mode),
            )
            .unwrap()
        };
        lock(&from, 0o000);

        let result = relocate(&data, &from, &to, || std::fs::rename(&from, &to));

        lock(if to.exists() { &to } else { &from }, 0o700);
        result.unwrap();
        let moved = directory(&data, &to.join("draft.md"));
        assert_eq!(versions(&moved).unwrap().len(), 1);
    }

    #[test]
    fn a_folder_move_finds_the_histories_at_both_ends() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().join("app-data");
        let (from, to) = (temp.path().join("notes"), temp.path().join("archive"));
        std::fs::create_dir_all(from.join("part")).unwrap();
        // Joined piece by piece: a history is kept under the exact path, separators included.
        let draft = Path::new("part").join("draft.md");
        for file in [draft.as_path(), Path::new("new.md")] {
            std::fs::write(from.join(file), "current").unwrap();
        }
        let old = directory(&data, &from.join(&draft));
        record(&old, "draft").unwrap();
        // Somebody else's: a deleted document that had the name of one that arrives.
        let stranger = directory(&data, &to.join("new.md"));
        record(&stranger, "stranger").unwrap();

        relocate(&data, &from, &to, || std::fs::rename(&from, &to)).unwrap();

        let moved = directory(&data, &to.join(&draft));
        assert_eq!(versions(&moved).unwrap().len(), 1);
        assert!(versions(&old).unwrap().is_empty());
        assert!(versions(&stranger).unwrap().is_empty());
    }
}
