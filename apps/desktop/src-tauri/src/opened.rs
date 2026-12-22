//! Paths handed to MINT from outside the window: double-clicking a document
//! (file association), `mint notes.md` on the command line, or a second launch
//! that forwards its arguments to the running app. They wait here until a
//! window takes them, so none is lost while the page is still loading.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;

/// A path to open, and whether it is a folder or a document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedPath {
    pub path: PathBuf,
    pub kind: crate::folder::EntryKind,
}

impl OpenedPath {
    /// `None` for a path that does not exist, or that is not Unicode: the page
    /// could not name it.
    pub fn of(path: PathBuf) -> Option<Self> {
        if path.to_str().is_none() {
            eprintln!("MINT: cannot open {path:?}: its name is not Unicode text");
            return None;
        }
        let metadata = std::fs::metadata(&path)
            .inspect_err(|e| eprintln!("MINT: cannot open {}: {e}", path.display()))
            .ok()?;
        let kind = if metadata.is_dir() {
            crate::folder::EntryKind::Directory
        } else {
            crate::folder::EntryKind::File
        };
        Some(Self { path, kind })
    }
}

/// The paths named by command-line arguments (without the program itself),
/// made absolute against `cwd`. Options (`-x`, `--flag`, macOS's `-psn_…`)
/// and `file:` URLs that are not local are skipped.
pub fn paths_from_args<I, S>(args: I, cwd: &Path) -> Vec<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    args.into_iter()
        .filter_map(|arg| match arg.as_ref().to_str() {
            Some(option) if option.is_empty() || option.starts_with('-') => None,
            Some(url) if url.starts_with("file://") => {
                tauri::Url::parse(url).ok()?.to_file_path().ok()
            }
            _ => Some(cwd.join(arg.as_ref())),
        })
        .collect()
}

/// Paths waiting for a window to open them, and the window that will.
#[derive(Default)]
pub struct Pending(Mutex<Waiting>);

#[derive(Default)]
struct Waiting {
    paths: Vec<OpenedPath>,
    window: String,
}

impl Pending {
    /// Hold `paths` for `window`, which gets everything that is still waiting.
    pub fn push(&self, paths: impl IntoIterator<Item = OpenedPath>, window: String) {
        let mut waiting = crate::lock(&self.0);
        for path in paths {
            if !waiting.paths.contains(&path) {
                waiting.paths.push(path);
            }
        }
        waiting.window = window;
    }

    /// Everything that waits for `window`, oldest first; afterwards nothing does.
    pub fn take(&self, window: &str) -> Vec<OpenedPath> {
        let mut waiting = crate::lock(&self.0);
        if waiting.window == window {
            std::mem::take(&mut waiting.paths)
        } else {
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::folder::EntryKind;

    #[test]
    fn arguments_become_absolute_paths_and_options_are_skipped() {
        let cwd = Path::new("/home/me/notes");
        let paths = paths_from_args(
            [
                "a.md",
                "-psn_0_12345",
                "--verbose",
                "/tmp/b.markdown",
                "sub/c.md",
                "",
            ],
            cwd,
        );

        assert_eq!(
            paths,
            vec![
                PathBuf::from("/home/me/notes/a.md"),
                PathBuf::from("/tmp/b.markdown"),
                PathBuf::from("/home/me/notes/sub/c.md"),
            ]
        );
    }

    #[test]
    fn local_file_urls_are_decoded() {
        let root = if cfg!(windows) { "C:/" } else { "" };
        let url = format!("file:///{root}tmp/my%20notes.md");
        let paths = paths_from_args([url], Path::new("/"));

        assert_eq!(
            paths,
            vec![Path::new("/").join(root).join("tmp/my notes.md")]
        );
    }

    #[test]
    fn existing_paths_are_classified_and_missing_ones_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("a.md");
        std::fs::write(&doc, "# A").unwrap();

        assert_eq!(
            OpenedPath::of(doc.clone()).map(|p| p.kind),
            Some(EntryKind::File)
        );
        assert_eq!(
            OpenedPath::of(dir.path().to_path_buf()).map(|p| p.kind),
            Some(EntryKind::Directory)
        );
        assert_eq!(OpenedPath::of(dir.path().join("missing.md")), None);
    }

    #[test]
    fn waiting_paths_go_to_one_window_once_without_duplicates() {
        let dir = tempfile::tempdir().unwrap();
        let doc = OpenedPath::of(dir.path().to_path_buf()).unwrap();
        let pending = Pending::default();

        pending.push([doc.clone(), doc.clone()], "main".into());

        assert!(pending.take("window-2").is_empty());
        assert_eq!(pending.take("main"), vec![doc.clone()]);
        assert!(pending.take("main").is_empty());

        // The window closed before it took them.
        pending.push([doc.clone()], "main".into());
        pending.push([], "window-2".into());
        assert_eq!(pending.take("window-2"), vec![doc]);
    }

    #[test]
    fn file_urls_may_name_this_computer() {
        let paths = paths_from_args(["file://localhost/tmp/a.md"], Path::new("/"));

        #[cfg(not(windows))]
        assert_eq!(paths, vec![PathBuf::from("/tmp/a.md")]);
        #[cfg(windows)]
        assert!(paths.is_empty(), "{paths:?} has no drive");
    }
}
