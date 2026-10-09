# Ask

The Ask tab answers questions about a project. An agent reads the repository and replies in markdown. It cannot change anything.

Type a question, for example "How does the runner pick a worktree?", and send it. It takes tens of seconds. You can cancel one with Stop.

It is a chat. Each project has its own thread, kept until you quit the app. Leaving the tab or switching projects does not stop a question in flight: its answer lands in that project's thread. Coming back, the thread, your unsent draft and any pending question are still there. Quitting the app clears every thread.

The agent remembers the thread. Each question resumes the same Claude Code session, so "what else does that file do?" works after "which file handles X?". A cancelled or failed question is skipped: the next one carries on from the last answer.

One question at a time per project. New chat clears the thread and makes the agent forget it.

## Where it lives

`src/pages/AskPage.tsx`, `src/pages/askThreads.tsx` (the per-project threads); `src-tauri/src/ask.rs`, `card_maker.rs`.
