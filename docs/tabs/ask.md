# Ask

The Ask tab answers questions about a project. An agent reads the repository and replies in markdown. It cannot change anything.

Type a question, for example "How does the runner pick a worktree?", and send it. It takes tens of seconds. Leaving the tab stops a question in flight, and you can cancel one.

It looks like a chat, but each question is answered on its own: the agent does not see earlier turns, and nothing is saved. One question at a time.

## Where it lives

`src/pages/AskPage.tsx`; `src-tauri/src/ask.rs`, `card_maker.rs`.
