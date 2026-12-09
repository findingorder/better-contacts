//! Files in the app's data folder that only the signed-in computer user may read, such as sign-in tokens and API keys.

use std::fs;
use std::io::Write;
use std::path::Path;

/// Writes `bytes` to `path` atomically, readable by the owner only on Unix. The data folder is made owner-only too.
pub fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let directory = path.parent().expect("a private file has a folder");
    fs::create_dir_all(directory)?;
    let mut temporary = path.as_os_str().to_owned();
    temporary.push(".tmp");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        fs::set_permissions(directory, fs::Permissions::from_mode(0o700))?;
        options.mode(0o600);
    }
    options.open(&temporary)?.write_all(bytes)?;
    fs::rename(temporary, path)
}
