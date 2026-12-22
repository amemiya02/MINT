//! Checked edits used by the move preview, its rollback, and undo.
use std::fs;
use std::io;
use std::path::Path;

use crate::folder_edit::{conflict, Edit};

pub(crate) fn valid_folder_path(path: &str) -> bool {
    path.split('/').all(|part| {
        !part.is_empty()
            && !part.starts_with('.')
            && !part.ends_with(['.', ' '])
            && !part
                .chars()
                .any(|c| c.is_control() || "<>:\"\\|?*".contains(c))
    })
}

pub(crate) fn valid_folder_document(path: &str) -> bool {
    valid_folder_path(path)
        && Path::new(path)
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| {
                ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown")
            })
}

/// Replace the text of a document that still holds `before`. Readers see
/// either text at any moment, also on Windows.
fn rewrite(path: &Path, before: &[u8], after: &[u8]) -> io::Result<()> {
    let (directory, name) = crate::fs::locate(path)?;
    if crate::fs::replace_expected(&directory, name, after, before)? {
        Ok(())
    } else {
        Err(conflict())
    }
}

pub fn apply(from: &Path, to: &Path, before: &[u8], after: &[u8]) -> io::Result<()> {
    if from == to {
        return rewrite(from, before, after);
    }
    if fs::symlink_metadata(to).is_ok_and(|m| m.is_file()) && crate::fs::same_entry(from, to) {
        // On a case-insensitive volume the new spelling already names the source.
        fs::rename(from, to)?;
        return rewrite(to, before, after).map_err(|error| match fs::rename(to, from) {
            Ok(()) => error,
            Err(restore) => io::Error::other(format!(
                "{error}; could not restore {}: {restore}",
                from.display()
            )),
        });
    }
    Edit::between(from, to)?.commit(Some(before), Some(after))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn in_place_reference_is_always_readable_during_rewrites() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("reference.md");
        fs::write(&path, b"old").unwrap();
        std::thread::scope(|scope| {
            let writer = scope.spawn(|| {
                for _ in 0..16 {
                    apply(&path, &path, b"old", b"new").unwrap();
                    apply(&path, &path, b"new", b"old").unwrap();
                }
            });
            while !writer.is_finished() {
                let bytes = fs::read(&path).unwrap();
                assert!(bytes == b"old" || bytes == b"new");
            }
        });
    }

    #[test]
    fn case_only_moves_keep_the_requested_spelling() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("note.md");
        let new = dir.path().join("Note.md");
        fs::write(&old, b"link").unwrap();
        apply(&old, &new, b"link", b"updated").unwrap();
        assert_eq!(
            fs::read_dir(dir.path())
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .file_name(),
            "Note.md"
        );
        apply(&new, &old, b"updated", b"updated").unwrap();
        assert_eq!(
            fs::read_dir(dir.path())
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .file_name(),
            "note.md"
        );
    }

    #[test]
    fn rewritten_move_and_undo_keep_source_permissions_and_never_clobber_a_destination() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("old.md");
        let new = dir.path().join("new.md");
        fs::write(&old, b"link").unwrap();
        fs::write(&new, b"external").unwrap();
        assert!(apply(&old, &new, b"link", b"updated").is_err());
        assert_eq!(fs::read(&old).unwrap(), b"link");
        assert_eq!(fs::read(&new).unwrap(), b"external");
        fs::remove_file(&new).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&old, fs::Permissions::from_mode(0o640)).unwrap();
        }
        apply(&old, &new, b"link", b"updated").unwrap();
        assert_eq!(fs::read(&new).unwrap(), b"updated");
        assert!(!old.exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&new).unwrap().permissions().mode() & 0o777,
                0o640
            );
        }
        apply(&new, &old, b"updated", b"link").unwrap();
        assert_eq!(fs::read(&old).unwrap(), b"link");
        assert!(!new.exists());
    }

    #[test]
    fn move_and_undo_preserve_real_file_bytes_and_refuse_stale_content() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("old.md");
        let target = dir.path().join("new.md");
        let reference = dir.path().join("ref.md");
        let old = "\u{feff}[see](old.md#one)\r\n\nline\r".as_bytes();
        let new = "\u{feff}[see](new.md#one)\r\n\nline\r".as_bytes();
        fs::write(&source, b"body\r\n").unwrap();
        fs::write(&reference, old).unwrap();
        apply(&source, &target, b"body\r\n", b"body\r\n").unwrap();
        apply(&reference, &reference, old, new).unwrap();
        assert_eq!(fs::read(&reference).unwrap(), new);
        assert!(!source.exists());
        fs::write(&source, b"external").unwrap();
        assert!(apply(&target, &source, b"body\r\n", b"body\r\n").is_err());
        assert_eq!(fs::read(&source).unwrap(), b"external");
        assert_eq!(fs::read(&target).unwrap(), b"body\r\n");
        fs::remove_file(&source).unwrap();
        apply(&target, &source, b"body\r\n", b"body\r\n").unwrap();
        apply(&reference, &reference, new, old).unwrap();
        assert_eq!(fs::read(&source).unwrap(), b"body\r\n");
        assert_eq!(fs::read(&reference).unwrap(), old);
        fs::write(&reference, b"external").unwrap();
        assert!(apply(&reference, &reference, old, new).is_err());
        assert_eq!(fs::read(&reference).unwrap(), b"external");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }
}
