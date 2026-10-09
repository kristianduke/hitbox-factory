# GitHub

Factory uses the GitHub CLI (`gh`). It never holds a GitHub token itself.

## Signing in

In App settings, the GitHub card shows who you are signed in as, or a Sign in button. Signing in runs `gh auth login --web` for you: Factory shows a one-time code, you enter it at github.com/login/device, and the card updates when `gh` finishes. Sign out is on the same card. It is the same login your agents' own `gh` calls use.

## What it is used for

- Cloning a repository when [creating a project](creating-a-project.md).
- Publishing a local-only project: in project Settings, under Remote, give a repository name and choose Private or not. It is created as `login/name` and the base branch is pushed.
- Pushing the base branch, by hand or after each approval. See [Project settings](settings.md).

## Where it lives

`src/pages/GithubAccount.tsx`; `src-tauri/src/github.rs`.
