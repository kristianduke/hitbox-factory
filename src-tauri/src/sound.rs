//! The two attention sounds, played from Rust so they still sound when the
//! window is hidden to the tray (a hidden webview may not play audio).

use crate::models::{Settings, SoundKind};

#[cfg(windows)]
static REVIEW: &[u8] = include_bytes!("../sounds/review.wav");
#[cfg(windows)]
static INPUT: &[u8] = include_bytes!("../sounds/input.wav");

/// Whether the person has this sound switched on.
pub fn enabled(settings: &Settings, kind: SoundKind) -> bool {
    match kind {
        SoundKind::Review => settings.sound_on_review,
        SoundKind::Input => settings.sound_on_input,
    }
}

/// Play a sound without waiting for it. Does nothing off Windows.
pub fn play(kind: SoundKind) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};
        let data = match kind {
            SoundKind::Review => REVIEW,
            SoundKind::Input => INPUT,
        };
        // SAFETY: with SND_MEMORY the pointer is read as a WAV image; the
        // data is 'static, which SND_ASYNC needs as it plays after returning.
        unsafe {
            PlaySoundW(data.as_ptr() as *const u16, std::ptr::null_mut(), SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
        }
    }
    #[cfg(not(windows))]
    let _ = kind;
}
