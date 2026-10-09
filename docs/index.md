# Factory

Factory is a Windows desktop app for planning a project as kanban cards and handing each card to a headless Claude Code agent. Each card gets its own git worktree and branch. You review what the agent did, then approve it to merge into your base branch.

## The loop

1. Create a project from a git repository.
2. Add cards to the Backlog by hand, or [Generate](board/generate.md) them from a sentence.
3. Start a card. An agent works on it in its own worktree.
4. The card lands in Review (done) or Needs input (a question or a failure).
5. Test it, then approve to merge. See [Review and merge](agents/review-and-merge.md).

## Pages

Projects
- [Creating a project](projects/creating-a-project.md)
- [Project settings](projects/settings.md)
- [GitHub](projects/github.md)

Board
- [Board and cards](board/board-and-cards.md)
- [Generate](board/generate.md)

Agents
- [Agent runs](agents/agent-runs.md)
- [Agents tab and grid](agents/agents-tab.md)
- [Review and merge](agents/review-and-merge.md)

Project tabs
- [Inbox](tabs/inbox.md)
- [Checkpoints](tabs/checkpoints.md)
- [Batches](tabs/batches.md)
- [Usage](tabs/usage.md)
- [Ask](tabs/ask.md)
- [Docs](tabs/docs.md)

Other
- [Run profiles](run-profiles.md)
- [App settings, updates and tray](app/settings-and-updates.md)

## Where the tabs are

The top bar has Projects, Agents, Usage, Inbox and Settings. Inside a project the sub-bar has Board, Checkpoints, Batches, Docs, Ask and Settings, plus the run control for [run profiles](run-profiles.md).

## Where it lives

- `src/pages/`: one file per screen.
- `src-tauri/src/`: the Rust backend. `commands.rs` holds the Tauri commands, `runner.rs` the agent processes, `scheduler.rs` auto-starting, `git.rs` branches and merges.
