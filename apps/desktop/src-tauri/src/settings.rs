//! The settings file: one JSON object in the system configuration directory.
//!
//! The backend only reads, writes and watches the file. It reports JSON syntax
//! errors, but knows nothing about individual settings: the schema (defaults,
//! allowed values) lives in the shell, so adding a setting never touches Rust.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::{Map, Value};

use crate::folder::FolderWatcher;
use crate::fs;

pub const FILE_NAME: &str = "settings.json";

/// What the settings file currently holds, as seen by the shell.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum SettingsFile {
    /// No file yet: every setting has its default.
    Missing,
    /// A JSON object. Values are not validated here.
    Ok { values: Map<String, Value> },
    /// The file cannot be used; `message` says why (e.g. a syntax error with its line).
    Invalid { message: String },
}

/// Read and parse the settings file at `path`.
pub fn load(path: &Path) -> SettingsFile {
    let text = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return SettingsFile::Missing,
        Err(e) => {
            return SettingsFile::Invalid {
                message: e.to_string(),
            }
        }
    };
    // Notepad and some scripts start a file with a byte order mark.
    let json = text.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&text);
    match serde_json::from_slice::<Value>(json) {
        Ok(Value::Object(values)) => SettingsFile::Ok { values },
        Ok(_) => SettingsFile::Invalid {
            message: "the file must contain a JSON object".into(),
        },
        Err(e) => SettingsFile::Invalid {
            message: e.to_string(),
        },
    }
}

/// Set `key` to `value`, or remove it if that is `None`, and leave everything else
/// the file holds alone. A file that cannot be parsed is not touched: rewriting it
/// would lose what the user has in it.
pub fn patch(path: &Path, key: &str, value: Option<Value>) -> io::Result<()> {
    static PATCHING: Mutex<()> = Mutex::new(());
    let _patching = crate::lock(&PATCHING);
    let mut values = match load(path) {
        SettingsFile::Missing => Map::new(),
        SettingsFile::Ok { values } => values,
        SettingsFile::Invalid { message } => return Err(io::Error::other(message)),
    };
    match value {
        Some(value) => values.insert(key.to_owned(), value),
        None => values.remove(key),
    };
    let mut text = serde_json::to_string_pretty(&values).map_err(io::Error::other)?;
    text.push('\n');
    fs::write_private(path, text.as_bytes())
}

/// Call `on_change` with the reloaded file whenever `path` is created, changed,
/// replaced (as editors do with an atomic rename) or removed. It is watched like
/// any document (see [`FolderWatcher::document`]); its directory is created first
/// so the watch can start before the file exists. Dropping the watcher stops it.
pub fn watch(
    path: PathBuf,
    on_change: impl Fn(SettingsFile) + Send + 'static,
) -> io::Result<FolderWatcher> {
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::other("the settings path has no directory"))?;
    std::fs::create_dir_all(dir)?;
    let watched = path.clone();
    FolderWatcher::document(&path, move || on_change(load(&watched)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::mpsc;
    use std::time::Duration;

    fn object(value: Value) -> Map<String, Value> {
        match value {
            Value::Object(map) => map,
            _ => panic!("not an object"),
        }
    }

    #[test]
    fn load_reports_a_missing_file() {
        let dir = tempfile::tempdir().unwrap();

        assert_eq!(load(&dir.path().join(FILE_NAME)), SettingsFile::Missing);
    }

    #[test]
    fn load_returns_the_values_of_a_json_object() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        std::fs::write(&path, r#"{ "language": "zh-CN", "future": [1, 2] }"#).unwrap();

        assert_eq!(
            load(&path),
            SettingsFile::Ok {
                values: object(json!({ "language": "zh-CN", "future": [1, 2] }))
            }
        );
    }

    #[test]
    fn load_reports_a_syntax_error_with_its_position() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        std::fs::write(&path, "{\n  \"language\": \"en\"\n  \"x\": 1\n}").unwrap();

        let SettingsFile::Invalid { message } = load(&path) else {
            panic!("expected an invalid file");
        };
        assert!(message.contains("line 3"), "{message}");
    }

    #[test]
    fn load_rejects_json_that_is_not_an_object() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        std::fs::write(&path, "[1, 2]").unwrap();

        assert_eq!(
            load(&path),
            SettingsFile::Invalid {
                message: "the file must contain a JSON object".into()
            }
        );
    }

    #[test]
    fn a_change_creates_the_directory_and_writes_readable_json() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config").join(FILE_NAME);

        patch(&path, "language", Some(json!("en"))).unwrap();

        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "{\n  \"language\": \"en\"\n}\n"
        );
    }

    #[test]
    fn a_change_keeps_everything_else_in_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        std::fs::write(
            &path,
            "\u{feff}{ \"future\": [1, 2], \"language\": \"en\" }",
        )
        .unwrap();

        patch(&path, "autosave", Some(json!(false))).unwrap();
        patch(&path, "language", None).unwrap();

        let values = object(json!({ "autosave": false, "future": [1, 2] }));
        assert_eq!(load(&path), SettingsFile::Ok { values });
    }

    #[test]
    fn a_file_with_a_mistake_is_not_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        let typo = "{ \"language\": \"en\", }";
        std::fs::write(&path, typo).unwrap();

        assert!(patch(&path, "autosave", Some(json!(false))).is_err());

        assert_eq!(std::fs::read_to_string(&path).unwrap(), typo);
    }

    #[test]
    fn changes_made_at_once_are_all_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);

        std::thread::scope(|scope| {
            for i in 0..8 {
                let path = &path;
                scope.spawn(move || patch(path, &format!("key{i}"), Some(json!(i))).unwrap());
            }
        });

        let SettingsFile::Ok { values } = load(&path) else {
            panic!("unreadable");
        };
        assert_eq!(values.len(), 8);
    }

    #[test]
    fn serializes_for_the_shell_with_a_status_tag() {
        let ok = SettingsFile::Ok {
            values: object(json!({ "language": "en" })),
        };
        assert_eq!(
            serde_json::to_value(ok).unwrap(),
            json!({ "status": "ok", "values": { "language": "en" } })
        );
        assert_eq!(
            serde_json::to_value(SettingsFile::Missing).unwrap(),
            json!({ "status": "missing" })
        );
        assert_eq!(
            serde_json::to_value(SettingsFile::Invalid {
                message: "bad".into()
            })
            .unwrap(),
            json!({ "status": "invalid", "message": "bad" })
        );
    }

    /// Wait for the watcher to report a file matching `wanted`, skipping intermediate events.
    fn expect_event(rx: &mpsc::Receiver<SettingsFile>, wanted: &SettingsFile) {
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            let left = deadline.saturating_duration_since(std::time::Instant::now());
            match rx.recv_timeout(left) {
                Ok(file) if &file == wanted => return,
                Ok(_) => continue,
                Err(_) => panic!("no settings event matching {wanted:?}"),
            }
        }
    }

    fn start_watching(path: &Path) -> (FolderWatcher, mpsc::Receiver<SettingsFile>) {
        let (tx, rx) = mpsc::channel();
        let watcher = watch(path.to_path_buf(), move |file| {
            let _ = tx.send(file);
        })
        .unwrap();
        // Give the platform watcher (FSEvents on macOS) time to start.
        std::thread::sleep(Duration::from_millis(300));
        (watcher, rx)
    }

    #[test]
    fn watch_reports_edits_made_by_other_programs() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        std::fs::write(&path, r#"{ "language": "en" }"#).unwrap();
        let (_watcher, rx) = start_watching(&path);

        std::fs::write(&path, r#"{ "language": "zh-CN" }"#).unwrap();

        expect_event(
            &rx,
            &SettingsFile::Ok {
                values: object(json!({ "language": "zh-CN" })),
            },
        );
    }

    #[test]
    fn watch_follows_editors_that_save_by_renaming_a_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        std::fs::write(&path, r#"{ "language": "en" }"#).unwrap();
        let (_watcher, rx) = start_watching(&path);

        let values = object(json!({ "language": "zh-CN" }));
        patch(&path, "language", Some(json!("zh-CN"))).unwrap();
        expect_event(&rx, &SettingsFile::Ok { values });

        // The watch survives the rename: a second edit is reported too.
        std::fs::write(&path, "{ oops").unwrap();
        let broken = load(&path);
        assert!(matches!(broken, SettingsFile::Invalid { .. }));
        expect_event(&rx, &broken);
    }

    #[test]
    fn watch_reports_a_deleted_file_as_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        std::fs::write(&path, r#"{ "language": "en" }"#).unwrap();
        let (_watcher, rx) = start_watching(&path);

        std::fs::remove_file(&path).unwrap();

        expect_event(&rx, &SettingsFile::Missing);
    }

    #[test]
    fn watch_ignores_other_files_in_the_directory() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        let (_watcher, rx) = start_watching(&path);

        std::fs::write(dir.path().join("other.json"), "{}").unwrap();

        assert!(rx.recv_timeout(Duration::from_millis(1500)).is_err());
    }

    #[test]
    fn load_accepts_a_byte_order_mark() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        std::fs::write(&path, "\u{feff}{ \"language\": \"en\" }").unwrap();

        assert_eq!(
            load(&path),
            SettingsFile::Ok {
                values: object(json!({ "language": "en" }))
            }
        );
    }
}
