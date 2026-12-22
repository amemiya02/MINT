use super::*;
use std::ffi::{CStr, CString};
use std::os::fd::{AsRawFd, FromRawFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Component;

/// An open directory. Its entries are reached through the handle, so replacing
/// one of its parents with a link cannot redirect a write.
pub(crate) struct Directory(File);

/// Reaching the entries of a directory takes less than listing it: a document can
/// be saved in a folder whose content the user may not see.
#[cfg(target_os = "macos")]
const REACH: libc::c_int = libc::O_SEARCH;
#[cfg(target_os = "linux")]
const REACH: libc::c_int = libc::O_PATH | libc::O_DIRECTORY;

impl Directory {
    /// Open the directory `path` names, following links in it.
    pub(crate) fn follow(path: &Path) -> io::Result<Self> {
        let mut options = fs::OpenOptions::new();
        options.read(true).custom_flags(REACH).open(path).map(Self)
    }

    /// Open a resolved path, refusing any link that has appeared in it since.
    pub(crate) fn open(path: &Path) -> io::Result<Self> {
        let mut directory = Self::follow(Path::new("/"))?;
        if !path.is_absolute() {
            return Err(link());
        }
        for component in path.components().skip(1) {
            let Component::Normal(name) = component else {
                return Err(link());
            };
            directory = directory.child(name, false)?;
        }
        Ok(directory)
    }

    pub(crate) fn duplicate(&self) -> io::Result<Self> {
        self.0.try_clone().map(Self)
    }

    pub(crate) fn child(&self, name: &OsStr, create: bool) -> io::Result<Self> {
        let name = cstring(name)?;
        let open = || self.open_at(&name, REACH | libc::O_NOFOLLOW, 0);
        match open() {
            Ok(file) => Ok(Self(file)),
            Err(error) if create && error.kind() == io::ErrorKind::NotFound => {
                if let Err(error) =
                    checked(unsafe { libc::mkdirat(self.fd(), name.as_ptr(), 0o777) })
                {
                    if error.kind() != io::ErrorKind::AlreadyExists {
                        return Err(error);
                    }
                }
                let child = open().map(Self)?;
                self.sync();
                Ok(child)
            }
            Err(error) => Err(error),
        }
    }

    /// Open the regular file `name`, not following a link.
    pub(crate) fn read(&self, name: &OsStr) -> io::Result<File> {
        self.open_file(name, libc::O_RDONLY)
    }

    fn open_file(&self, name: &OsStr, access: libc::c_int) -> io::Result<File> {
        let file = self.open_at(
            &cstring(name)?,
            access | libc::O_NOFOLLOW | libc::O_NONBLOCK,
            0,
        )?;
        if !file.metadata()?.is_file() {
            return Err(link());
        }
        Ok(file)
    }

    /// The regular file `name`, which must be writable, or `None` if nothing has that name.
    pub(crate) fn existing(&self, name: &OsStr) -> io::Result<Option<File>> {
        if_exists(self.open_file(name, libc::O_RDWR))
    }

    pub(crate) fn create(&self, name: &OsStr, private: bool) -> io::Result<File> {
        self.open_at(
            &cstring(name)?,
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
            if private { 0o600 } else { 0o666 },
        )
    }

    pub(crate) fn remove(&self, name: &OsStr) -> io::Result<()> {
        checked(unsafe { libc::unlinkat(self.fd(), cstring(name)?.as_ptr(), 0) })
    }

    /// Remove a file of MINT's own that is not needed after all.
    pub(crate) fn discard(&self, name: &OsStr) {
        #[cfg(target_os = "macos")]
        if self.remove(name).is_ok() {
            return;
        } else if let Ok(file) = self.read(name) {
            // It can have taken over a rule that nobody may delete the original.
            clear_access_rules(&file);
        }
        let _ = self.remove(name);
    }

    /// Move the file `name` to `target` in `destination`, never replacing anything there.
    pub(crate) fn move_to(
        &self,
        name: &OsStr,
        destination: &Self,
        target: &OsStr,
    ) -> io::Result<()> {
        let (from, to) = (cstring(name)?, cstring(target)?);
        match rename(self.fd(), &from, destination.fd(), &to, NO_REPLACE) {
            Err(error) if error.kind() == io::ErrorKind::Unsupported => {
                // Claim the name with an empty file of our own: another program's
                // file makes this fail, and only the claim can be replaced below.
                destination.create(target, true)?;
                self.rename_over(&from, destination, &to).inspect_err(|_| {
                    let _ = destination.remove(target);
                })
            }
            result => result,
        }
    }

    /// Move the file `name` over `target` in the same directory.
    pub(crate) fn replace(&self, name: &OsStr, target: &OsStr) -> io::Result<()> {
        self.rename_over(&cstring(name)?, self, &cstring(target)?)
    }

    fn rename_over(&self, name: &CString, destination: &Self, target: &CString) -> io::Result<()> {
        checked(unsafe {
            libc::renameat(self.fd(), name.as_ptr(), destination.fd(), target.as_ptr())
        })
    }

    /// Swap two files atomically. `Unsupported` where the volume cannot.
    pub(crate) fn exchange(&self, first: &OsStr, second: &OsStr) -> io::Result<()> {
        rename(
            self.fd(),
            &cstring(first)?,
            self.fd(),
            &cstring(second)?,
            EXCHANGE,
        )
    }

    /// Make renames in this directory durable. Best effort: not every volume allows it.
    pub(crate) fn sync(&self) {
        if let Ok(readable) = self.open_at(c".", libc::O_RDONLY | libc::O_DIRECTORY, 0) {
            let _ = readable.sync_all();
        }
    }

    fn fd(&self) -> RawFd {
        self.0.as_raw_fd()
    }

    fn open_at(&self, name: &CStr, flags: libc::c_int, mode: libc::c_uint) -> io::Result<File> {
        let fd = unsafe { libc::openat(self.fd(), name.as_ptr(), flags | libc::O_CLOEXEC, mode) };
        checked(fd)?;
        Ok(unsafe { File::from_raw_fd(fd) })
    }
}

fn cstring(name: &OsStr) -> io::Result<CString> {
    CString::new(name.as_bytes()).map_err(|_| link())
}

fn checked(result: libc::c_int) -> io::Result<()> {
    if result < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(target_os = "linux")]
const NO_REPLACE: libc::c_uint = libc::RENAME_NOREPLACE;
#[cfg(target_os = "linux")]
const EXCHANGE: libc::c_uint = libc::RENAME_EXCHANGE;
#[cfg(target_os = "macos")]
const NO_REPLACE: libc::c_uint = libc::RENAME_EXCL;
#[cfg(target_os = "macos")]
const EXCHANGE: libc::c_uint = libc::RENAME_SWAP;

/// Rename with `flags`. Volumes that lack them (exFAT, some network shares) fail as `Unsupported`.
fn rename(
    from: RawFd,
    name: &CString,
    to: RawFd,
    target: &CString,
    flags: libc::c_uint,
) -> io::Result<()> {
    #[cfg(target_os = "linux")]
    let result = unsafe { libc::renameat2(from, name.as_ptr(), to, target.as_ptr(), flags) };
    #[cfg(target_os = "macos")]
    let result = unsafe { libc::renameatx_np(from, name.as_ptr(), to, target.as_ptr(), flags) };
    checked(result).map_err(|error| {
        let lacking = [libc::ENOTSUP, libc::EOPNOTSUPP, libc::EINVAL, libc::ENOSYS];
        if error
            .raw_os_error()
            .is_some_and(|code| lacking.contains(&code))
        {
            io::Error::new(io::ErrorKind::Unsupported, error)
        } else {
            error
        }
    })
}

/// Give the new version of a file what belongs to the file rather than to its
/// text: permissions, access rules, owner, tags and other extended attributes,
/// and the creation date. A volume that cannot store some of it still gets the text.
#[cfg(target_os = "macos")]
pub(super) fn copy_metadata(from: &File, to: &File) -> io::Result<()> {
    use std::os::macos::fs::FileTimesExt;
    let metadata = from.metadata()?;
    let copied = unsafe {
        libc::fcopyfile(
            from.as_raw_fd(),
            to.as_raw_fd(),
            std::ptr::null_mut(),
            libc::COPYFILE_METADATA,
        )
    };
    if copied < 0 {
        to.set_permissions(metadata.permissions())?;
    }
    // The old modification time was copied too, and would hide this save from other programs.
    let now = std::time::SystemTime::now();
    let times = fs::FileTimes::new().set_modified(now);
    metadata
        .created()
        .and_then(|created| to.set_times(times.set_created(created)))
        .or_else(|_| to.set_times(times))
}

#[cfg(target_os = "macos")]
fn clear_access_rules(file: &File) {
    use std::ffi::{c_int, c_void};
    extern "C" {
        fn acl_init(count: c_int) -> *mut c_void;
        fn acl_set_fd(file: c_int, rules: *mut c_void) -> c_int;
        fn acl_free(rules: *mut c_void) -> c_int;
    }
    // SAFETY: the empty list comes from `acl_init` and is freed once.
    unsafe {
        let none = acl_init(0);
        if !none.is_null() {
            acl_set_fd(file.as_raw_fd(), none);
            acl_free(none);
        }
    }
}

#[cfg(target_os = "linux")]
pub(super) fn copy_metadata(from: &File, to: &File) -> io::Result<()> {
    use std::os::unix::fs::{fchown, MetadataExt};
    use xattr::FileExt;
    let metadata = from.metadata()?;
    let group = Some(metadata.gid());
    // Only root may give a file away, but its group is usually one of the user's.
    let _ = fchown(to, Some(metadata.uid()), group).or_else(|_| fchown(to, None, group));
    to.set_permissions(metadata.permissions())?;
    // Access control lists are extended attributes as well.
    for name in from.list_xattr().into_iter().flatten() {
        if let Ok(Some(value)) = from.get_xattr(&name) {
            let _ = to.set_xattr(&name, &value);
        }
    }
    Ok(())
}

/// Hand the file to the disk. On macOS this skips emptying the disk's own cache,
/// which is what makes `sync_all` slow there.
pub(super) fn flush(file: &File) -> io::Result<()> {
    #[cfg(target_os = "macos")]
    return checked(unsafe { libc::fsync(file.as_raw_fd()) });
    #[cfg(not(target_os = "macos"))]
    file.sync_data()
}

/// The error for a path or name that is not what it was when the user approved it.
fn link() -> io::Error {
    io::Error::other("expected a regular file or folder without links")
}
