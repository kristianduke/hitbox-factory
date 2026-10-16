# Creating a project

On the Projects screen, choose New project. A project points at one git repository.

## Where the repository comes from

- **Local folder**: pick any folder inside a git repository. Factory finds the repository root and the local branches. If the repository looks like a Unity project, it shows a Unity badge.
- **Clone from GitHub**: sign in to GitHub first (see [GitHub](github.md)). Search your repositories, or paste `owner/name` or a GitHub URL. Choose the parent folder to clone into.

If the folder is not a git repository, Factory offers to create one. The folder's current contents become the first commit, because card branches need a commit to start from. A folder with no `.gitignore` gets one first (Unity's, or the usual build output).

## Fields

- **Name**: shown in the app.
- **Key**: a short prefix for card codes. A key of `HF` gives `HF-1`, `HF-2` and so on.
- **Base branch**: cards branch from here and merge back into it on approval.

The Projects screen lists each project as a row: its name, the repository path, and on the right a last modified time (the newest card or run change). A spinner shows an agent is running, a question mark that a card needs your input, an eye that cards are in review, and a pause that the project is paused. Hover an icon for the count. The star at the start of a row marks a favourite; favourites are listed first.

A small badge by the name shows the project type, found from files in the repository root: **Unity** if `ProjectSettings/ProjectVersion.txt` exists, **Web** if there is a `package.json`. Unity wins if both match. Other repositories show no badge. Subfolders aren't searched.

The 3-dot button at the end of a row, or a right click on it, opens a menu:

- **Open** the project.
- **Show in File Explorer** selects the repository folder.
- **Open in terminal** starts Windows Terminal (or a plain console) in the repository.
- **Rename** changes the name shown in Factory.
- **Settings** opens the project's settings.
- **Delete** removes its cards and checkpoints. The repository is untouched.

## Where it lives

`src/pages/NewProjectDialog.tsx`, `ProjectsPage.tsx`; `src-tauri/src/git.rs` (`inspect_repo`, `init_repo`).
