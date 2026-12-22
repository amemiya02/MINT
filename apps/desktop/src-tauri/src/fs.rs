//! File system primitives behind the platform interface. Every file MINT
//! replaces, and every document it creates, goes through [`Staged`].

use std::ffi::{OsStr, OsString};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

#[cfg(unix)]
#[path = "fs/unix.rs"]
mod platform;
#[cfg(windows)]
#[path = "fs/windows.rs"]
mod platform;

pub(crate) use platform::Directory;

pub fn same_entry(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// The path as the disk stores it, with links and letter case resolved. A
/// missing file keeps the path it was given.
pub fn stored_path(path: &Path) -> PathBuf {
    dunce::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Read a file as UTF-8 text. A byte order mark is kept as a leading U+FEFF and
/// line endings are untouched, so the front end sees the exact file content.
pub fn read_text(path: &Path) -> io::Result<String> {
    let bytes = fs::read(path)?;
    String::from_utf8(bytes).map_err(|_| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            "the file is not valid UTF-8 text",
        )
    })
}

/// `None` instead of an error for something that does not exist.
pub(crate) fn if_exists<T>(result: io::Result<T>) -> io::Result<Option<T>> {
    match result {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        result => result.map(Some),
    }
}

/// What a file MINT writes is for.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Purpose {
    /// A file of the user's. A new one gets the permissions their `umask` gives any new file.
    Document,
    /// MINT's own data, which only the user may read.
    Private,
    /// Private data that also exists elsewhere. It survives a crash of MINT, but
    /// does not wait for the disk to empty its cache, so a power cut can lose it.
    Spare,
}

/// A complete file beside its destination, waiting to take its place. Readers
/// see either the old or the new content, never a mix, and a crash mid-write
/// leaves the original intact. Dropping it unpublished removes it.
pub(crate) struct Staged<'a> {
    directory: &'a Directory,
    name: Option<OsString>,
    purpose: Purpose,
}

impl<'a> Staged<'a> {
    /// `original` is the file whose permissions, owner, tags and creation date carry over.
    pub(crate) fn write(
        directory: &'a Directory,
        contents: &[u8],
        original: Option<&File>,
        purpose: Purpose,
    ) -> io::Result<Self> {
        // Short, because Windows limits the length of the whole path.
        let random = uuid::Uuid::new_v4().simple().to_string();
        let name = OsString::from(format!(".mint-{}.tmp", &random[..6]));
        // Until it has the original's permissions, nobody else may read the copy.
        let private = original.is_some() || purpose != Purpose::Document;
        let mut file = directory.create(&name, private)?;
        let staged = Self {
            directory,
            name: Some(name),
            purpose,
        };
        file.write_all(contents)?;
        if let Some(original) = original {
            platform::copy_metadata(original, &file)?;
        }
        match purpose {
            Purpose::Spare => platform::flush(&file)?,
            _ => file.sync_all()?,
        }
        Ok(staged)
    }

    pub(crate) fn name(&self) -> &OsStr {
        self.name.as_deref().expect("still staged")
    }

    /// Leave the file under its temporary name, and return that.
    pub(crate) fn keep(mut self) -> OsString {
        self.name.take().expect("still staged")
    }

    /// Take the place of `target`.
    pub(crate) fn replace(mut self, target: &OsStr) -> io::Result<()> {
        let publishing = publishing();
        retry_while_busy(|| self.directory.replace(self.name(), target))?;
        drop(publishing);
        self.published();
        Ok(())
    }

    /// Appear as `target`. If something has that name already, it stays staged.
    pub(crate) fn publish_new(&mut self, target: &OsStr) -> io::Result<()> {
        self.directory
            .move_to(self.name(), self.directory, target)?;
        self.published();
        Ok(())
    }

    fn published(&mut self) {
        self.name = None;
        if self.purpose != Purpose::Spare {
            self.directory.sync();
        }
    }
}

impl Drop for Staged<'_> {
    fn drop(&mut self) {
        if let Some(name) = &self.name {
            self.directory.discard(name);
        }
    }
}

/// Two windows can save the same document. The one that saves second has to see
/// the first one's text, so nothing is replaced between a comparison and its rename.
fn publishing() -> MutexGuard<'static, ()> {
    static PUBLISHING: Mutex<()> = Mutex::new(());
    crate::lock(&PUBLISHING)
}

/// Windows briefly refuses to replace a file that an indexer or another reader holds open.
fn retry_while_busy<T>(mut publish: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut retries = 0;
    loop {
        match publish() {
            Err(error)
                if cfg!(windows)
                    && retries < 20
                    && matches!(error.raw_os_error(), Some(5 | 32 | 33)) =>
            {
                retries += 1;
                std::thread::sleep(std::time::Duration::from_millis(retries * 3));
            }
            result => return result,
        }
    }
}

/// Replace a document atomically (see [`Staged`]), or create it. Its permissions
/// and other metadata carry over, a read-only document is refused, and a symbolic
/// link is written through (its target is replaced, the link is kept).
pub fn write_atomic(path: &Path, contents: &[u8]) -> io::Result<()> {
    replace_entry(&resolve_link(path)?, contents, Purpose::Document)
}

/// Like [`write_atomic`], for a file of MINT's own, whose directory may not exist yet.
pub fn write_private(path: &Path, contents: &[u8]) -> io::Result<()> {
    if let Some(directory) = path.parent() {
        fs::create_dir_all(directory)?;
    }
    replace_entry(&resolve_link(path)?, contents, Purpose::Private)
}

/// Replace the directory entry `target`, which may not be a symbolic link.
pub(crate) fn replace_entry(target: &Path, contents: &[u8], purpose: Purpose) -> io::Result<()> {
    let (directory, name) = locate(target)?;
    let original = directory.existing(name)?;
    let staged = Staged::write(&directory, contents, original.as_ref(), purpose)?;
    // Windows does not replace a file that is open.
    drop(original);
    staged.replace(name)
}

/// Write a document like [`write_atomic`], but only if it still holds `expected`;
/// returns whether it did. A missing document is written again.
pub fn save_document(path: &Path, contents: &[u8], expected: &[u8]) -> io::Result<bool> {
    let path = resolve_link(path)?;
    let (directory, name) = locate(&path)?;
    match if_exists(replace_expected(&directory, name, contents, expected))? {
        Some(saved) => Ok(saved),
        None => create_document(&directory, name, contents),
    }
}

/// Create the document `name` unless something has that name; returns whether it did.
fn create_document(directory: &Directory, name: &OsStr, contents: &[u8]) -> io::Result<bool> {
    match Staged::write(directory, contents, None, Purpose::Document)?.publish_new(name) {
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(false),
        result => result.map(|()| true),
    }
}

/// Replace the document `name` if it holds `expected`; returns whether it did.
pub(crate) fn replace_expected(
    directory: &Directory,
    name: &OsStr,
    contents: &[u8],
    expected: &[u8],
) -> io::Result<bool> {
    let unchanged = || holds(directory.read(name)?, expected);
    let current = unchanged()?;
    if !current || contents == expected {
        return Ok(current);
    }
    let original = directory.existing(name)?;
    let mut staged = Staged::write(directory, contents, original.as_ref(), Purpose::Document)?;
    drop(original);
    // Staging waited for the disk. Compare again right before each attempt to publish.
    let publishing = publishing();
    let mut saved = false;
    retry_while_busy(|| {
        saved = unchanged()?;
        if saved {
            directory.replace(staged.name(), name)?;
        }
        Ok(())
    })?;
    drop(publishing);
    if saved {
        staged.published();
    }
    Ok(saved)
}

/// Whether `file` holds exactly `expected`.
pub(crate) fn holds(file: File, expected: &[u8]) -> io::Result<bool> {
    let mut bytes = Vec::with_capacity(expected.len() + 1);
    file.take(expected.len() as u64 + 1)
        .read_to_end(&mut bytes)?;
    Ok(bytes == expected)
}

/// Create a document with its complete first text, or keep the one that is
/// there, even when two windows open the same new journal.
pub fn ensure_document(path: &Path, contents: &[u8]) -> io::Result<()> {
    let (directory, name) = locate(path)?;
    if if_exists(directory.read(name))?.is_none() && !create_document(&directory, name, contents)? {
        directory.read(name)?;
    }
    Ok(())
}

/// How to take back one step of a change.
pub(crate) type Undo = Box<dyn FnOnce() -> io::Result<()>>;

/// Do `work`, which lists how to take back each step it has completed. If it fails,
/// they are taken back, the last one first. `what` names the files in the error if
/// that fails too.
pub(crate) fn all_or_nothing(
    what: &str,
    work: impl FnOnce(&mut Vec<Undo>) -> io::Result<()>,
) -> io::Result<()> {
    let mut done = Vec::new();
    let Err(error) = work(&mut done) else {
        return Ok(());
    };
    let failures: Vec<String> = done
        .into_iter()
        .rev()
        .filter_map(|undo| undo().err())
        .map(|failure| failure.to_string())
        .collect();
    if failures.is_empty() {
        return Err(error);
    }
    let failures = failures.join(", ");
    Err(io::Error::other(format!(
        "{error}; restoring {what}: {failures}"
    )))
}

/// The directory of `path`, and the name in it.
pub(crate) fn locate(path: &Path) -> io::Result<(Directory, &OsStr)> {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{} does not name a file", path.display()),
        ));
    };
    Ok((Directory::follow(parent)?, name))
}

fn resolve_link(path: &Path) -> io::Result<PathBuf> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => fs::canonicalize(path),
        _ => Ok(path.to_path_buf()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entries(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn ensure_document_publishes_one_complete_template_and_preserves_external_edits() {
        let dir = tempfile::tempdir().unwrap();
        let journal = dir.path().join("2026-11-28.md");
        let templates = ["# Daily journal\n", "# Field journal\n"];
        let start = std::sync::Barrier::new(templates.len());
        std::thread::scope(|scope| {
            for template in &templates {
                scope.spawn(|| {
                    start.wait();
                    ensure_document(&journal, template.as_bytes()).unwrap();
                    assert!(templates.contains(&fs::read_to_string(&journal).unwrap().as_str()));
                });
            }
        });
        let external = "\u{feff}# Field notes\r\n\r\n本文  \r\n".as_bytes();
        fs::write(&journal, external).unwrap();
        ensure_document(&journal, b"new template").unwrap();
        assert_eq!(fs::read(journal).unwrap(), external);
        assert_eq!(entries(dir.path()), ["2026-11-28.md"]);
    }

    #[test]
    fn write_atomic_creates_a_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new.md");

        write_atomic(&path, b"# New\n").unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"# New\n");
    }

    #[test]
    fn write_atomic_replaces_existing_content_exactly() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        fs::write(&path, "a much longer original body\r\n").unwrap();

        write_atomic(&path, "\u{feff}short\r\n".as_bytes()).unwrap();

        assert_eq!(fs::read(&path).unwrap(), "\u{feff}short\r\n".as_bytes());
    }

    #[test]
    fn write_atomic_leaves_no_temporary_files_behind() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        fs::write(&path, "old").unwrap();

        write_atomic(&path, b"new").unwrap();

        assert_eq!(entries(dir.path()), vec!["doc.md"]);
    }

    #[test]
    fn write_atomic_fails_cleanly_when_the_directory_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("missing").join("doc.md");

        assert!(write_atomic(&path, b"text").is_err());
        assert!(entries(dir.path()).is_empty());
    }

    #[test]
    fn write_atomic_keeps_the_original_when_the_rename_fails() {
        let dir = tempfile::tempdir().unwrap();
        // A non-empty directory cannot be replaced by a file.
        let path = dir.path().join("doc.md");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("child"), "keep").unwrap();

        assert!(write_atomic(&path, b"text").is_err());
        assert_eq!(fs::read(path.join("child")).unwrap(), b"keep");
        assert_eq!(entries(dir.path()), vec!["doc.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn write_atomic_preserves_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();

        write_atomic(&path, b"new").unwrap();

        let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o640);
    }

    #[cfg(unix)]
    #[test]
    fn write_atomic_writes_through_symbolic_links() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real.md");
        let link = dir.path().join("link.md");
        fs::write(&real, "old").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();

        write_atomic(&link, b"new").unwrap();

        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(fs::read(&real).unwrap(), b"new");
    }

    #[test]
    fn read_text_keeps_bom_and_line_endings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        fs::write(&path, "\u{feff}# Title\r\nbody\r\n").unwrap();

        assert_eq!(read_text(&path).unwrap(), "\u{feff}# Title\r\nbody\r\n");
    }

    #[test]
    fn read_text_rejects_invalid_utf8() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("latin1.md");
        fs::write(&path, [0x63, 0x61, 0x66, 0xe9]).unwrap();

        let error = read_text(&path).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
    }

    #[cfg(unix)]
    fn mode(path: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[cfg(unix)]
    #[test]
    fn new_documents_get_the_permissions_the_users_new_files_have() {
        let dir = tempfile::tempdir().unwrap();
        let other = dir.path().join("other.md");
        let saved = dir.path().join("saved.md");
        let journal = dir.path().join("journal.md");
        fs::write(&other, "x").unwrap();

        write_atomic(&saved, b"x").unwrap();
        ensure_document(&journal, b"x").unwrap();

        assert_eq!(mode(&saved), mode(&other));
        assert_eq!(mode(&journal), mode(&other));
    }

    #[test]
    fn a_read_only_document_is_refused_and_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        fs::write(&path, "protected").unwrap();
        let mut permissions = fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&path, permissions).unwrap();

        assert!(write_atomic(&path, b"new").is_err());

        assert_eq!(fs::read(&path).unwrap(), b"protected");
        assert_eq!(entries(dir.path()), vec!["doc.md"]);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn saving_keeps_tags_access_rules_and_the_creation_date() {
        use std::os::macos::fs::FileTimesExt;
        use std::time::{Duration, SystemTime, UNIX_EPOCH};
        fn run(program: &str, args: &[&str], path: &Path) -> String {
            let output = std::process::Command::new(program)
                .args(args)
                .arg(path)
                .output()
                .unwrap();
            assert!(output.status.success(), "{program}: {output:?}");
            String::from_utf8(output.stdout).unwrap()
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        fs::write(&path, "old").unwrap();
        let created = UNIX_EPOCH + Duration::from_secs(1_600_000_000);
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_created(created))
            .unwrap();
        run("/usr/bin/xattr", &["-w", "org.example.tag", "red"], &path);
        run("/bin/chmod", &["+a", "user:nobody allow read"], &path);
        let started = SystemTime::now();

        write_atomic(&path, b"new").unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(
            run("/usr/bin/xattr", &["-p", "org.example.tag"], &path).trim(),
            "red"
        );
        // On a busy machine `ls` may show the user's identifier instead of the name.
        let listing = run("/bin/ls", &["-le"], &path);
        assert!(listing.contains(" allow read"), "{listing}");
        let metadata = fs::metadata(&path).unwrap();
        assert_eq!(metadata.created().unwrap(), created);
        assert!(metadata.modified().unwrap() + Duration::from_secs(1) > started);
    }

    #[test]
    fn saving_over_a_version_nobody_has_seen_is_a_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        fs::write(&path, "theirs").unwrap();

        let saved = save_document(&path, b"mine", b"before").unwrap();
        assert!(!saved);
        assert_eq!(fs::read(&path).unwrap(), b"theirs");

        let saved = save_document(&path, b"mine", b"theirs").unwrap();
        assert!(saved);
        assert_eq!(fs::read(&path).unwrap(), b"mine");
        assert_eq!(entries(dir.path()), vec!["doc.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn saving_a_document_keeps_the_link_it_was_opened_through() {
        let dir = tempfile::tempdir().unwrap();
        let (real, link) = (dir.path().join("real.md"), dir.path().join("link.md"));
        fs::write(&real, "old").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();

        assert!(save_document(&link, b"new", b"old").unwrap());

        assert_eq!(fs::read(&real).unwrap(), b"new");
        assert!(link.is_symlink());
    }

    #[cfg(unix)]
    #[test]
    fn a_document_can_be_saved_in_a_folder_that_cannot_be_listed() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        fs::write(&path, "old").unwrap();
        let allow = |mode| fs::set_permissions(dir.path(), fs::Permissions::from_mode(mode));

        allow(0o300).unwrap();
        let saved = save_document(&path, b"new", b"old");
        allow(0o700).unwrap();

        assert!(saved.unwrap());
        assert_eq!(fs::read(&path).unwrap(), b"new");
    }

    /// Autosave tries again and again, so each attempt would add a copy.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_document_that_may_not_be_replaced_leaves_no_copy_behind() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        fs::write(&path, "old").unwrap();
        let chmod = std::process::Command::new("chmod")
            .args(["+a", "everyone deny delete"])
            .arg(&path)
            .status();
        assert!(chmod.unwrap().success());

        assert!(save_document(&path, b"new", b"old").is_err());
        assert_eq!(entries(dir.path()), ["doc.md"]);
        assert_eq!(fs::read(&path).unwrap(), b"old");
    }

    #[test]
    fn saving_a_document_that_was_removed_writes_it_again() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");

        let saved = save_document(&path, b"mine", b"before").unwrap();

        assert!(saved);
        assert_eq!(fs::read(&path).unwrap(), b"mine");
    }

    #[test]
    fn two_windows_saving_at_once_cannot_both_win() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        for _ in 0..20 {
            fs::write(&path, "before").unwrap();
            let start = std::sync::Barrier::new(2);
            let save = |text: &'static [u8]| {
                start.wait();
                save_document(&path, text, b"before").unwrap()
            };
            let (first, second) = std::thread::scope(|scope| {
                let first = scope.spawn(|| save(b"first"));
                let second = scope.spawn(|| save(b"second"));
                (first.join().unwrap(), second.join().unwrap())
            });

            assert_ne!(first, second);
            let winner: &[u8] = if first { b"first" } else { b"second" };
            assert_eq!(fs::read(&path).unwrap(), winner);
        }
    }

    #[test]
    fn a_stored_path_has_links_and_letter_case_resolved() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        let path = root.join("Report.md");
        fs::write(&path, "").unwrap();

        assert_eq!(stored_path(&dir.path().join("Report.md")), path);
        let missing = dir.path().join("missing.md");
        assert_eq!(stored_path(&missing), missing);
        let spelled = dir.path().join("report.md");
        if spelled.exists() {
            assert_eq!(stored_path(&spelled), path);
        }
        #[cfg(unix)]
        {
            let link = dir.path().join("link.md");
            std::os::unix::fs::symlink(&path, &link).unwrap();
            assert_eq!(stored_path(&link), path);
        }
    }
}
