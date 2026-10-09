//! One app at a time per data folder.
//!
//! At startup the app settles runs a previous session left `running`, and its
//! scheduler starts queued cards. A second copy on the same data folder (a
//! `tauri dev` build next to the installed app, say) must do neither: the
//! runs it would settle are still alive in the first copy, and it would move
//! their cards to Needs input mid-run.

use std::fs::{File, OpenOptions, TryLockError};
use std::path::Path;

/// Claim `data_dir` for this process. `Some` holds the claim until dropped;
/// `None` means another running copy of the app already has it.
pub fn claim(data_dir: &Path) -> std::io::Result<Option<File>> {
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(data_dir.join("factory.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(e)) => Err(e),
    }
}
