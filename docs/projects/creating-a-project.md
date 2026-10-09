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

Right click a project on the Projects screen to open or delete it. Deleting removes its cards and checkpoints. The repository is untouched.

## Where it lives

`src/pages/NewProjectDialog.tsx`, `ProjectsPage.tsx`; `src-tauri/src/git.rs` (`inspect_repo`, `init_repo`).
