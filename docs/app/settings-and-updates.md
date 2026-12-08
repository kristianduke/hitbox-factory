# App settings, updates and tray

Settings is the gear in the top bar. These apply across all projects. Each project also has its own [settings](../projects/settings.md).

## Settings

Three tabs: **General** (Claude Code, Concurrent agents, Keep in tray when closed, Sounds), **Accounts** (API key, GitHub) and **Updates**. The tab you are on is kept in the address (`?tab=accounts`).

The bar at the top stays in view while the page scrolls. It shows **Unsaved changes** as soon as a field changes, and **Save changes** saves them. The API key's own Save key and Remove, GitHub sign in and out, and the update buttons act straight away and are not part of Save changes.

Leaving with unsaved changes asks first, as in [project settings](../projects/settings.md#leaving-with-unsaved-changes): **Save** saves and goes, **Discard** goes without saving, **Stay** keeps the edits. Switching tabs never asks.

- **Claude Code**: the executable. Leave it empty and Factory finds it. Browse to choose one. The card shows which one it will use, or why it cannot find one.
- **API key**: for projects billed to an API key. Stored in Windows Credential Manager. The screen only shows whether one is set and its last characters. Replace or clear it here.
- **GitHub**: sign in or out. See [GitHub](../projects/github.md).
- **Concurrent agents**: 1 to 32 across all projects. A project's own limit applies as well.
- **Keep in tray when closed**: see below.
- **Sounds**: a short sound when a card reaches Review (**Card ready for review**) and a different one when it needs input (**Card needs input**, which also covers a failed run). Both are on by default. Play previews each one. Stopping a run yourself plays nothing. Sounds play even when the window is hidden to the tray. The Windows notification still shows, with its own sound.
- **Updates**: see below.

## Tray

Factory always shows a tray icon. With **Keep in tray when closed** on, closing the window hides it and agents keep running. Click the icon, or choose Open, to bring it back. Choose Quit from the tray menu to exit. With it off, closing the window quits.

Only one copy of Factory runs at a time. Launching it again brings the running copy to the front, even from the tray.

If Factory starts while an earlier copy is still closing (or a dev build is open on the same data), the new copy waits to start Queued cards. It takes over within about 15 seconds of the other copy closing.

## Updates

Release builds check for a newer version a few seconds after launch and every six hours, then ask before installing. The prompt shows the release notes and warns if agents are working, because installing restarts the app. Later puts it off for that version.

Settings, under Updates, shows the version and has Check now, and Install when one is waiting. Development builds have no update feed and say so.

Updates are signed, and the app checks the signature before installing. They come from a feed the build is configured with.

## Where it lives

`src/pages/SettingsPage.tsx` (layout in `src/pages/SettingsLayout.tsx`, the question on leaving in `src/app/leaveGuard.tsx`), `src/app/Updates.tsx`; `src-tauri/src/updates.rs`, `tray.rs`, `secrets.rs`; the release script is `scripts/release.mjs`.
