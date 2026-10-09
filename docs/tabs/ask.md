# Ask

The Ask tab answers questions about a project. An agent reads the repository and replies in markdown. It cannot change anything.

Ask also knows Factory's features. Ask what run profiles are, or how one could build and test the open project, and it answers from Factory's docs and the project's own code.

Type a question, for example "How does the runner pick a worktree?", and send it. It takes tens of seconds. You can cancel one with Stop.

It is a chat. The agent remembers the conversation: each question resumes the same Claude Code session, so "what else does that file do?" works after "which file handles X?". A cancelled or failed question is skipped: the next one carries on from the last answer. One question at a time per project.

## Saved conversations

Every conversation is saved per project, with each question and its answer, error or cancellation. They outlast the app.

The side panel lists the project's conversations, the one asked in last at the top. A conversation is labelled with its first question, cut short. It is saved, and listed, once its first question goes in.

- Opening the Ask tab shows the conversation asked in last. A project with none shows a fresh one.
- Click a conversation to open it. New questions continue it, and the agent still remembers it.
- **New conversation** starts an empty one with an agent that remembers nothing.
- Hover a conversation to show its delete button. Deleting removes it and its turns at once, with no confirmation. If it was open, the next newest opens, or a fresh one if none are left.

Opening a conversation only shows it: the order changes when a question is asked in one.

## Questions in flight

Leaving the tab or switching projects does not stop a question in flight: its answer lands in its conversation. Coming back, the open conversation, your unsent draft and any pending question are still there.

Opening another conversation, starting a new one or deleting the open one stops the question in flight, as Stop does. It is saved as cancelled.

## Where it lives

`src/pages/AskPage.tsx`, `src/pages/askThreads.tsx` (the open conversation per project); `src-tauri/src/ask.rs`, `card_maker.rs`; the `ask_conversations` and `ask_turns` tables, read and written in `store.rs`.
