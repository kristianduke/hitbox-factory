//! One app at a time per data folder.
//!
//! At startup the app settles runs a previous session left `running`, and its
//! scheduler starts queued cards. A second copy on the same data folder (a
//! `tauri dev` build next to the installed app, say) must do neither: the
//! runs it would settle are still alive in the first copy, and it would move
//! their cards to Needs input mid-run.

use std::fs::{File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};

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

/// This copy's claim on its data folder, kept for the life of the process.
///
/// Who owns the folder isn't settled for good at startup: a copy that starts
/// while another still holds it (one still closing down, or a dev build)
/// takes the claim once the other lets go. Until then it starts no queued
/// cards; without the retry it never would.
pub struct Ownership {
    data_dir: PathBuf,
    held: Option<File>,
}

impl Ownership {
    pub fn new(data_dir: &Path) -> std::io::Result<Self> {
        Ok(Self { data_dir: data_dir.to_path_buf(), held: claim(data_dir)? })
    }

    pub fn is_owner(&self) -> bool {
        self.held.is_some()
    }

    /// Whether this copy owns the folder now, claiming it if it has come free.
    pub fn check(&mut self) -> bool {
        if self.held.is_none() {
            self.held = claim(&self.data_dir).ok().flatten();
        }
        self.held.is_some()
    }
}
