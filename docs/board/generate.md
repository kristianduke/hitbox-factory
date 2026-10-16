# Generate

Generate turns a short request into a card, or several.

## How to use it

On the Board, use the Generate action next to the add button in Backlog (or Generate in a new card's editor). Describe what the card should do, for example "Pause the game on Escape, with Resume, Settings and Quit". Press Ctrl+Enter to write it.

An agent reads the project's repository and writes the card: title, kind, priority, model, prompt, details, acceptance criteria and tags. It only reads; it cannot change anything.

When the project's **Card Maker can pick the project folder** setting is on, it also suggests where the card works: **Project folder** when the work needs you to try it by hand in the running app or editor, **Worktree** when code, tests or a build can show it works. The suggestion is kept only when it differs from the project's **Use worktrees**, and the draft shows it next to the model. Change it in the card editor's **Works in** before the card starts.

## One card or a split

If the request looks like several pieces of work, the agent offers a split, shown first. Pick the split, or "Or one card", or neither. Suggested dependencies can be removed from a draft before the cards are created. Nothing is saved until you choose.

New cards go to Backlog, in the checkpoint selected in the board's filter if there is one. One new card opens in the editor so you can read it. Several are listed in a toast.

You can cancel while it writes.

## From follow-ups

A finished run can list follow-ups, related work it left alone. On a card, the follow-ups button offers Generate for each one, with the request pre-filled.

## Where it lives

`src/pages/GenerateDialog.tsx`; `src-tauri/src/card_maker.rs`; the prompt is in `src-tauri/src/prompt.rs`.
