# Factory

A Windows desktop app for planning a project as kanban cards and handing each card to a headless [Claude Code](https://claude.com/claude-code) agent.

Each card gets its own git worktree and branch. Agents work in parallel. When one finishes, you review what it did, test it, and approve it to merge into your base branch.

![The board](docs/images/board.png)

## How it works

1. **Create a project** from a local git repository, or clone one from GitHub.
2. **Add cards** to the Backlog by hand, or **Generate** them from a sentence. Cards can depend on each other and be grouped into checkpoints.
3. **Start a card.** An agent works on it in its own worktree, so several cards can run at once without touching your working copy.
4. The card lands in **Review** when the agent is done, or in **Needs input** when it has a question or the run stopped.
5. **Test it and approve.** Factory merges the branch into your base branch. An optional AI review can check the change first.

## Screenshots

**Agents: every running agent at once**

![Agents grid](docs/images/agents-grid.png)

**Review a card: the agent's summary, how to test it, AI review findings and changed files**

![Card in review](docs/images/card-review.png)

**Needs input: the agent asks, you answer and it resumes**

![Card needing input](docs/images/card-needs-input.png)

<details>
<summary>More screens</summary>

**Projects**

![Projects](docs/images/projects.png)

**Agents: list view with the live transcript**

![Agents list](docs/images/agents-list.png)

**Inbox: questions to answer and work to test across all projects**

![Inbox](docs/images/inbox.png)

**Usage: spend and tokens by day, project and model**

![Usage](docs/images/usage.png)

**Light theme**

![Board in light theme](docs/images/board-light.png)

</details>

## Features

- **Kanban board** with Backlog, Queued, Running, Needs input, Review and Done columns, priorities, tags, dependencies and checkpoints.
- **Isolated runs**: one git worktree and branch per card, with a concurrency limit per project and across the app.
- **Review and merge**: diffs, request changes, AI review and auto-review, and approve to merge.
- **Run profiles**: saved ways to run the project (a dev server, the game, tests) from any card's worktree, each on its own port.
- **Ask**: question an agent about the codebase without making a card.
- **Docs**: browse the project's markdown docs in the app.
- **Usage**: spend and tokens by day, project and model, plus plan usage windows.
- **GitHub**: clone repositories and push after merging, through the GitHub CLI.
- **Tray and notifications**: agents keep running with the window closed; a sound and a Windows notification fire when a card needs you.

Full documentation is in [docs/](docs/index.md).

## Requirements

- Windows 10 or 11
- [Claude Code](https://claude.com/claude-code), signed in with a subscription or set up with an API key
- Git
- [GitHub CLI](https://cli.github.com/) (`gh`), optional, for GitHub features

## Development

Factory is built with [Tauri 2](https://tauri.app/) (Rust) and React + TypeScript (Vite, Tailwind).

You need Node.js, a Rust toolchain and the [Tauri prerequisites for Windows](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run desktop:dev     # run the app
npm run desktop:build   # build an installer
npm run storybook       # components and whole screens over a mock backend
npm run check           # typecheck, Storybook tests and Rust tests
```

Every screen has Storybook stories that run against an in-memory backend (`src/mocks`), so the UI can be developed without Claude Code or a real repository. The screenshots above come from those stories:

```sh
npm run build-storybook
npm run screenshots
```

Layout:

- `src/pages/`: one file per screen
- `src/components/`: shared UI
- `src-tauri/src/`: the Rust backend. `commands.rs` holds the Tauri commands, `runner.rs` the agent processes, `scheduler.rs` auto-starting, `git.rs` branches and merges.
- `docs/`: user documentation
- `STYLING.md`: the design system
