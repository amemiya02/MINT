//! Small named files in MINT's app data directory (recently opened list, and
//! later recovery data). This is where MINT keeps its own state, never in a
//! folder the user opened.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::fs::if_exists;

static WRITES: Mutex<()> = Mutex::new(());

/// Whether `name` is a plain file name, which cannot reach outside a directory.
pub fn is_plain_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

/// Resolve a name inside the app data directory.
fn resolve(dir: &Path, name: &str) -> io::Result<PathBuf> {
    if !is_plain_name(name) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("invalid app data name: {name:?}"),
        ));
    }
    Ok(dir.join(name))
}

/// Read a named file, or `None` if it does not exist yet.
pub fn read(dir: &Path, name: &str) -> io::Result<Option<String>> {
    if_exists(crate::fs::read_text(&resolve(dir, name)?))
}

/// Write a named file atomically, creating the app data directory if needed.
pub fn write(dir: &Path, name: &str, text: &str) -> io::Result<()> {
    let _write = crate::lock(&WRITES);
    write_locked(dir, name, text)
}

pub fn compare_and_write(
    dir: &Path,
    name: &str,
    expected: Option<&str>,
    text: &str,
) -> io::Result<bool> {
    let _write = crate::lock(&WRITES);
    if read(dir, name)?.as_deref() != expected {
        return Ok(false);
    }
    write_locked(dir, name, text)?;
    Ok(true)
}

fn write_locked(dir: &Path, name: &str, text: &str) -> io::Result<()> {
    crate::fs::write_private(&resolve(dir, name)?, text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reading_a_missing_file_gives_none() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read(dir.path(), "recent.json").unwrap(), None);
    }

    #[test]
    fn write_then_read_round_trips_and_creates_the_directory() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("io.github.amemiya02.mint");

        write(&dir, "recent.json", "{\"documents\":[]}").unwrap();

        assert_eq!(
            read(&dir, "recent.json").unwrap().as_deref(),
            Some("{\"documents\":[]}")
        );
    }

    #[test]
    fn names_that_could_escape_the_directory_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["../evil.json", "a/b.json", "..", ".hidden", "", "c:\\x"] {
            assert!(write(dir.path(), name, "x").is_err(), "{name}");
            assert!(read(dir.path(), name).is_err(), "{name}");
        }
    }
}
