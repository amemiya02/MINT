use super::*;
use std::fs::OpenOptions;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::{FileTimesExt, MetadataExt, OpenOptionsExt};
use std::path::Component;
use std::sync::Arc;
use windows_sys::Win32::Storage::FileSystem::{
    MoveFileExW, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE,
    MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MOVE_FILE_FLAGS,
};

/// A directory, by path. One opened with [`Directory::open`] keeps every parent
/// locked against renames, and refuses links.
pub(crate) struct Directory {
    path: PathBuf,
    handles: Vec<Arc<File>>,
}

impl Directory {
    /// The directory `path` names, following links in it.
    pub(crate) fn follow(path: &Path) -> io::Result<Self> {
        Ok(Self {
            path: path.to_owned(),
            handles: Vec::new(),
        })
    }

    /// Open a resolved path, refusing any link that has appeared in it since.
    pub(crate) fn open(path: &Path) -> io::Result<Self> {
        let mut directory = Self {
            path: PathBuf::new(),
            handles: Vec::new(),
        };
        let mut components = path.components();
        match (components.next(), components.next()) {
            (Some(Component::Prefix(prefix)), Some(Component::RootDir)) => {
                directory.path.push(prefix.as_os_str());
                directory.path.push(Path::new("\\"));
                directory.lock()?;
            }
            _ => return Err(link()),
        }
        for component in components {
            let Component::Normal(name) = component else {
                return Err(link());
            };
            directory = directory.child(name, false)?;
        }
        Ok(directory)
    }

    pub(crate) fn duplicate(&self) -> io::Result<Self> {
        Ok(Self {
            path: self.path.clone(),
            handles: self.handles.clone(),
        })
    }

    pub(crate) fn child(&self, name: &OsStr, create: bool) -> io::Result<Self> {
        let mut child = self.duplicate()?;
        child.path.push(name);
        match child.lock() {
            Err(error) if create && error.kind() == io::ErrorKind::NotFound => {
                match fs::create_dir(&child.path) {
                    Ok(()) => {}
                    Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                    Err(error) => return Err(error),
                }
                child.lock()?;
            }
            other => other?,
        }
        Ok(child)
    }

    fn lock(&mut self) -> io::Result<()> {
        let directory = OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(&self.path)?;
        let metadata = directory.metadata()?;
        // False for a link, but not for a folder that OneDrive keeps in the cloud.
        if !metadata.is_dir() {
            return Err(link());
        }
        self.handles.push(Arc::new(directory));
        Ok(())
    }

    pub(crate) fn read(&self, name: &OsStr) -> io::Result<File> {
        let path = self.path.join(name);
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(&path)?;
        let metadata = file.metadata()?;
        if !metadata.is_file() {
            return Err(link());
        }
        // OneDrive and others mark files this way that are no links. Only a file
        // opened in the ordinary way is sure to give its text.
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return File::open(path);
        }
        Ok(file)
    }

    /// The regular file `name`, which must be writable, or `None` if nothing has that name.
    pub(crate) fn existing(&self, name: &OsStr) -> io::Result<Option<File>> {
        let path = self.path.join(name);
        let open = || OpenOptions::new().read(true).write(true).open(&path);
        let file = if_exists(retry_while_busy(open))?;
        match &file {
            Some(file) if !file.metadata()?.is_file() => Err(link()),
            _ => Ok(file),
        }
    }

    /// New files get the access rules of the directory, whoever they are for.
    pub(crate) fn create(&self, name: &OsStr, _private: bool) -> io::Result<File> {
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(self.path.join(name))
    }

    pub(crate) fn remove(&self, name: &OsStr) -> io::Result<()> {
        fs::remove_file(self.path.join(name))
    }

    /// Remove a file of MINT's own that is not needed after all.
    pub(crate) fn discard(&self, name: &OsStr) {
        let _ = self.remove(name);
    }

    /// Move the file `name` to `target` in `destination`, never replacing anything there.
    pub(crate) fn move_to(
        &self,
        name: &OsStr,
        destination: &Self,
        target: &OsStr,
    ) -> io::Result<()> {
        retry_while_busy(|| self.rename(name, destination, target, 0))
    }

    /// Move the file `name` over `target` in the same directory.
    pub(crate) fn replace(&self, name: &OsStr, target: &OsStr) -> io::Result<()> {
        self.rename(name, self, target, MOVEFILE_REPLACE_EXISTING)
    }

    fn rename(
        &self,
        name: &OsStr,
        destination: &Self,
        target: &OsStr,
        flags: MOVE_FILE_FLAGS,
    ) -> io::Result<()> {
        let from = wide(&self.path.join(name));
        let to = wide(&destination.path.join(target));
        let flags = flags | MOVEFILE_WRITE_THROUGH;
        if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), flags) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// Windows cannot swap two files atomically.
    pub(crate) fn exchange(&self, _first: &OsStr, _second: &OsStr) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    /// `MOVEFILE_WRITE_THROUGH` has made the renames durable already.
    pub(crate) fn sync(&self) {}
}

/// Keep the creation date, where the volume has one. Access rules set on the file itself and alternate
/// data streams do not carry over; the file gets the rules of its directory.
pub(super) fn copy_metadata(from: &File, to: &File) -> io::Result<()> {
    if let Ok(created) = from.metadata().and_then(|metadata| metadata.created()) {
        let _ = to.set_times(fs::FileTimes::new().set_created(created));
    }
    Ok(())
}

pub(super) fn flush(file: &File) -> io::Result<()> {
    file.sync_data()
}

/// The error for a path or name that is not what it was when the user approved it.
fn link() -> io::Error {
    io::Error::other("expected a regular file or folder without links")
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}
