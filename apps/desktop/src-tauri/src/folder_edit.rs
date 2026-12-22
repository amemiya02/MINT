//! Checked moves and edits of documents. A reviewed working-folder task never
//! reopens a validated Unix parent by name. On Windows, every parent stays locked
//! against rename and reparse points are refused while the write is in flight.
use std::ffi::{OsStr, OsString};
use std::io;
use std::path::{Component, Path};

use crate::fs::{holds, locate, Directory, Purpose, Staged};

pub(crate) struct Edit<'a> {
    source: Entry<'a>,
    destination: Entry<'a>,
    in_place: bool,
}

struct Entry<'a> {
    parent: Directory,
    name: &'a OsStr,
}

impl<'a> Entry<'a> {
    fn open(root: &Directory, relative: &'a Path, create_parents: bool) -> io::Result<Self> {
        let parent = relative.parent().ok_or_else(outside)?;
        let name = relative.file_name().ok_or_else(outside)?;
        let mut directory = root.duplicate()?;
        for part in parent.components() {
            let Component::Normal(name) = part else {
                return Err(outside());
            };
            directory = directory.child(name, create_parents)?;
        }
        Ok(Self {
            parent: directory,
            name,
        })
    }

    fn matches(&self, name: &OsStr, expected: &[u8]) -> io::Result<()> {
        if holds(self.parent.read(name)?, expected)? {
            Ok(())
        } else {
            Err(conflict())
        }
    }

    /// Stage `text` in `parent` as the next version of this document.
    fn stage<'b>(&self, parent: &'b Directory, text: &[u8]) -> io::Result<Staged<'b>> {
        let original = self.parent.existing(self.name)?.ok_or_else(conflict)?;
        Staged::write(parent, text, Some(&original), Purpose::Document)
    }

    fn restore(&self, backup: &OsStr, reason: io::Error) -> io::Error {
        if let Err(error) = self.parent.move_to(backup, &self.parent, self.name) {
            io::Error::other(format!(
                "{reason}; could not restore ({error}); saved as {backup:?} beside the document"
            ))
        } else {
            reason
        }
    }

    /// Claim the entry being removed, so a newer document is preserved even
    /// if another editor replaced it after our last comparison.
    fn remove_checked(&self, expected: &[u8]) -> io::Result<()> {
        self.matches(self.name, expected)?;
        let backup = scratch_name();
        self.parent.move_to(self.name, &self.parent, &backup)?;
        if let Err(error) = self
            .matches(&backup, expected)
            .and_then(|()| self.parent.remove(&backup))
        {
            return Err(self.restore(&backup, error));
        }
        self.parent.sync();
        Ok(())
    }

    fn rewrite(&self, staged: Staged, before: &[u8], after: &[u8]) -> io::Result<()> {
        match self.parent.exchange(staged.name(), self.name) {
            Err(error) if error.kind() == io::ErrorKind::Unsupported => {
                return self.claim_and_publish(staged, before);
            }
            result => result?,
        }
        // `staged` now names the entry our write displaced.
        if let Err(error) = self.matches(staged.name(), before) {
            // If another writer has already replaced our published bytes, leave
            // their path alone and keep the displaced entry for manual recovery.
            if self.matches(self.name, after).is_ok()
                && self.parent.exchange(staged.name(), self.name).is_ok()
                && self.matches(staged.name(), after).is_ok()
            {
                drop(staged);
                self.parent.sync();
                return Err(error);
            }
            let saved = staged.keep();
            self.parent.sync();
            return Err(io::Error::other(format!(
                "{error}; concurrent contents saved as {saved:?} beside the document"
            )));
        }
        drop(staged);
        self.parent.sync();
        Ok(())
    }

    /// Without an exchange, claim the directory entry before comparing it, then
    /// publish without replacing any intervening save. The recovery name remains
    /// on disk if another writer claims the original name in the meantime.
    fn claim_and_publish(&self, mut staged: Staged, before: &[u8]) -> io::Result<()> {
        let backup = scratch_name();
        self.parent.move_to(self.name, &self.parent, &backup)?;
        if let Err(error) = self
            .matches(&backup, before)
            .and_then(|()| staged.publish_new(self.name))
        {
            return Err(self.restore(&backup, error));
        }
        if let Err(error) = self.parent.remove(&backup) {
            // Publication already succeeded. Keep its undo entry even if the
            // redundant backup had to remain beside the document.
            eprintln!("MINT: could not remove folder edit backup {backup:?}: {error}");
        }
        self.parent.sync();
        Ok(())
    }

    /// Move this document, unless it stops holding `expected` on the way.
    fn move_checked(&self, destination: &Self, expected: &[u8]) -> io::Result<()> {
        self.parent
            .move_to(self.name, &destination.parent, destination.name)?;
        if let Err(error) = destination.matches(destination.name, expected) {
            return Err(
                match destination
                    .parent
                    .move_to(destination.name, &self.parent, self.name)
                {
                    Ok(()) => error,
                    Err(restore) => io::Error::other(format!(
                        "{error}; could not restore source ({restore}); document preserved at {:?}",
                        destination.name
                    )),
                },
            );
        }
        self.parent.sync();
        destination.parent.sync();
        Ok(())
    }
}

impl<'a> Edit<'a> {
    pub(crate) fn prepare(
        root: &Path,
        from: &'a Path,
        to: &'a Path,
        create: bool,
    ) -> io::Result<Self> {
        for path in [from, to] {
            let relative = path.to_str().ok_or_else(outside)?;
            if !crate::document_edit::valid_folder_document(
                &relative.replace(std::path::MAIN_SEPARATOR, "/"),
            ) {
                return Err(outside());
            }
        }
        let root = Directory::open(root)?;
        let in_place = from == to;
        let source = Entry::open(&root, from, in_place && create)?;
        let destination = if in_place {
            Entry {
                parent: source.parent.duplicate()?,
                name: source.name,
            }
        } else {
            Entry::open(&root, to, create)?
        };
        Ok(Self {
            source,
            destination,
            in_place,
        })
    }

    /// Move a document the user chose, wherever it is.
    pub(crate) fn between(from: &'a Path, to: &'a Path) -> io::Result<Self> {
        let entry = |path| locate(path).map(|(parent, name)| Entry { parent, name });
        Ok(Self {
            source: entry(from)?,
            destination: entry(to)?,
            in_place: false,
        })
    }

    pub(crate) fn commit(self, before: Option<&[u8]>, after: Option<&[u8]>) -> io::Result<()> {
        let Self {
            source,
            destination,
            in_place,
        } = self;
        if let Some(before) = before {
            source.matches(source.name, before)?;
        }
        match (before, after) {
            (Some(before), None) if in_place => source.remove_checked(before),
            (Some(before), Some(after)) if before == after => {
                if in_place {
                    return Ok(());
                }
                source.move_checked(&destination, before)
            }
            (Some(before), Some(after)) if in_place => {
                let staged = source.stage(&destination.parent, after)?;
                destination.rewrite(staged, before, after)
            }
            (Some(before), Some(after)) => {
                // Publish the rewritten document before removing the old name. Even a
                // crash during a cross-directory move leaves a complete, visible copy.
                source
                    .stage(&destination.parent, after)?
                    .publish_new(destination.name)?;
                if let Err(error) = source.remove_checked(before) {
                    if let Err(rollback) = destination.remove_checked(after) {
                        return Err(io::Error::other(format!(
                            "{error}; destination rollback failed: {rollback}"
                        )));
                    }
                    return Err(error);
                }
                Ok(())
            }
            (None, Some(after)) => {
                Staged::write(&destination.parent, after, None, Purpose::Document)?
                    .publish_new(destination.name)
            }
            _ => Err(outside()),
        }
    }
}

fn outside() -> io::Error {
    io::Error::other("document is outside the working folder or uses a link")
}

pub(crate) fn conflict() -> io::Error {
    io::Error::other("file changed since preview")
}

fn scratch_name() -> OsString {
    format!(".mint-recovery-{}", uuid::Uuid::new_v4()).into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn rewrite_preserves_a_save_between_comparison_and_publication() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().canonicalize().unwrap();
        let file = root.join("chapter.md");
        fs::write(&file, b"original").unwrap();
        let directory = Directory::open(&root).unwrap();
        let entry = Entry::open(&directory, Path::new("chapter.md"), false).unwrap();
        entry.matches(entry.name, b"original").unwrap();
        let staged = entry.stage(&entry.parent, b"revision").unwrap();
        // A completed atomic save from another editor arrives during staging.
        let newer = folder.path().join("saving");
        fs::write(&newer, b"author's newer version").unwrap();
        fs::rename(newer, &file).unwrap();
        assert!(entry.rewrite(staged, b"original", b"revision").is_err());
        assert_eq!(fs::read(&file).unwrap(), b"author's newer version");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn replacing_a_validated_parent_with_a_link_does_not_redirect_writes() {
        use std::os::unix::fs::symlink;
        let folder = tempfile::tempdir().unwrap();
        let sandbox = folder.path().canonicalize().unwrap();
        let root = sandbox.join("root");
        let outside = sandbox.join("outside");
        fs::create_dir_all(root.join("chapter")).unwrap();
        fs::create_dir(&outside).unwrap();
        fs::write(root.join("chapter/note.md"), b"baseline").unwrap();
        fs::write(outside.join("note.md"), b"outside").unwrap();
        let relative = Path::new("chapter/note.md");

        let edit = Edit::prepare(&root, relative, relative, false).unwrap();
        fs::rename(root.join("chapter"), root.join("relocated")).unwrap();
        symlink(&outside, root.join("chapter")).unwrap();
        edit.commit(Some(b"baseline"), Some(b"revision")).unwrap();
        assert_eq!(
            fs::read(root.join("relocated/note.md")).unwrap(),
            b"revision"
        );
        assert_eq!(fs::read(outside.join("note.md")).unwrap(), b"outside");
        assert!(Edit::prepare(&root, relative, relative, false).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_created_document_gets_the_permissions_the_users_new_files_have() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().canonicalize().unwrap();
        let relative = Path::new("chapter.md");
        fs::write(root.join("other.md"), b"x").unwrap();

        Edit::prepare(&root, relative, relative, true)
            .unwrap()
            .commit(None, Some(b"new"))
            .unwrap();

        let mode = |name| fs::metadata(root.join(name)).unwrap().permissions().mode();
        assert_eq!(mode("chapter.md"), mode("other.md"));
    }

    /// exFAT can neither rename exclusively nor exchange two files. Give it a
    /// folder on such a volume (`hdiutil create -fs ExFAT -size 20m …`):
    /// `MINT_EXFAT_DIR=/Volumes/… cargo test -- --ignored exfat`.
    #[test]
    #[ignore]
    fn every_document_write_works_on_exfat() {
        let volume = std::env::var("MINT_EXFAT_DIR").expect("MINT_EXFAT_DIR");
        let folder = tempfile::tempdir_in(volume).unwrap();
        let root = folder.path().canonicalize().unwrap();
        let read = |name: &str| fs::read_to_string(root.join(name)).unwrap();
        let mut failures = Vec::new();
        let mut attempt = |what: &str, result: io::Result<()>| {
            if let Err(error) = result {
                failures.push(format!("{what}: {error}"));
            }
        };

        let (a, b, c) = (root.join("a.md"), root.join("b.md"), root.join("c.md"));
        attempt("save", crate::fs::write_atomic(&a, b"one"));
        attempt(
            "journal",
            crate::fs::ensure_document(&root.join("j.md"), b"j"),
        );
        attempt("move", crate::document_edit::apply(&a, &b, b"one", b"one"));
        attempt(
            "move and relink",
            crate::document_edit::apply(&b, &c, b"one", b"two"),
        );
        let edit = |before: Option<&[u8]>, after: &[u8], name: &str| {
            Edit::prepare(&root, Path::new(name), Path::new(name), before.is_none())?
                .commit(before, Some(after))
        };
        attempt("agent rewrite", edit(Some(b"two"), b"three", "c.md"));
        attempt("agent create", edit(None, b"four", "d.md"));

        assert!(failures.is_empty(), "{failures:#?}");
        assert_eq!(
            (read("c.md"), read("d.md")),
            ("three".into(), "four".into())
        );
        let mut names: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(names, ["c.md", "d.md", "j.md"]);
        // Nothing is replaced: the names are taken now.
        assert!(edit(None, b"clobber", "d.md").is_err());
        assert!(crate::document_edit::apply(&c, &root.join("j.md"), b"three", b"three").is_err());
        assert_eq!((read("j.md"), read("d.md")), ("j".into(), "four".into()));
    }
}
