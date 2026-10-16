# Board and cards

The Board tab is a kanban board. A card's column is its status.

## Columns

| Column | Meaning |
| --- | --- |
| Backlog | Planned, not yet handed to an agent. New cards start here. |
| Queued | Waiting for a free agent, its checkpoint, or cards it depends on. |
| Running | An agent is working on it. |
| Needs input | The agent stopped with questions, or the run failed. |
| Review | The agent says it is done. Test it. |
| Done | Accepted and merged. |

## Moving cards

Drag cards between columns. By hand you can move cards between Backlog and Queued, and send Needs input, Review or Done back to Backlog. Other plain moves are refused. Two drops are actions instead:

- Backlog or Queued onto **Running** starts the card (same as Start now). At the agent limit it queues instead.
- Review onto **Done** asks to approve and merge. See [Review and merge](../agents/review-and-merge.md).

When you queue or start a card whose dependencies have not started, Factory asks whether to start them too.

Ctrl-click (or Ctrl+Space) selects several cards, outlined in green. A selection holds cards from one column only: selecting a card in another column starts a new selection there. Queue or Back to backlog moves them all. Escape clears the selection.

Drag a selected card to carry the whole selection: a ghost shows for each card, and a column only takes the drop if every card may go there. The cards land together at the drop point, in their order, by the same rules as one card (Queued asks about dependencies, Running starts or queues each). Dragging a card that isn't selected moves just that card.

Drop several Review cards on **Done** to approve them all. One confirm names how many and the branch they merge into; then each is approved and merged in turn, and a toast sums up what merged and what failed. If uncommitted changes in the project folder block one, it stops there and opens the resolver for that card.

The board header also has a checkpoint filter and a Compact or Detailed card size.

## Right click menu

Open, then what the status allows: Start now (Backlog, Queued), Approve & merge and [Auto-review](../agents/review-and-merge.md#auto-review) (Review), Stop run (Running), Add to batch and Revert (Done; Revert only once merged, see [Review and merge](../agents/review-and-merge.md)), Discard changes (a card that has started and isn't merged, see below). Then Move to each allowed column, Copy code and Delete.

## Discard changes

Throws a card's work away so it can start again from its prompt. Offered on Needs input and Review cards, and on a started card shelved back to Backlog or Queued. Not on Done cards: use Revert.

After a confirm (the changes and branch can't be recovered), it stops the card's agent if one is still going, deletes its uncommitted changes, commits and branch, and moves it to the end of Backlog. A card in the project folder sends the folder back to the base branch, so the next folder card can start. A card in a worktree has its worktree removed. Either way its **Works in** can be changed again before the next start. The prompt, details, acceptance criteria, attachments and run history stay.

## The card editor

Click a card to open it. The open card is in the URL as `?card=`, so other screens link straight to it.

- **Title and Prompt**: the prompt is what the agent is told to build.
- **Details**: supporting context, such as design notes and constraints.
- **Acceptance criteria**: a checklist the work must meet.
- **Kind**: Feature, System, Bug, Task or Research.
- **Priority**: Urgent, High, Normal or Low.
- **Tags**: free labels. Tags already used in the project are suggested.
- **Checkpoint**: see [Checkpoints](../tabs/checkpoints.md).
- **Depends on**: the card waits until these cards are Done. A card cannot depend on one that already waits on it.
- **Model** and **Effort**: override the project defaults. Models: Fable (most capable), Opus (deep reasoning), Sonnet (balanced default), Haiku (fast and cheap). Effort runs Low to Max.
- **Works in**: **Worktree** (its own copy, alongside other cards) or **Project folder** (the folder you have open, one card at a time), or **Project default** to follow **Use worktrees** in [Project settings](../projects/settings.md). Use the project folder for work you'll test by hand in the running app or editor. Locked once the card starts; **Discard changes** unlocks it. See [Agent runs](../agents/agent-runs.md#worktree-and-branch).
- **Budget (USD)**: a cap for each run. The agent stops when it is reached.
- **Attachments**: designs, screenshots and files. Create the card first, then add. Drop files anywhere on the window while the card is open. Agents can read them.

### Tabs

A card that has never run (a new card, or one in Backlog that hasn't started) has no tabs: the fields above, and an empty Agent section under the acceptance criteria. Once an agent has run on it, tabs show under the title:

- **Card**: the prompt, details, acceptance criteria and attachments. Nothing else.
- **Agent**: the conversation with the agent, split into a tab per turn (the first run, then each answer or Request changes round; it opens on the latest) with its answer or Request changes box, the [AI review](../agents/review-and-merge.md) (Review cards), the Changes summary with View changes, and the [run profile](../run-profiles.md) runs.
- **Runs**: the card's run history. See [Agent runs](../agents/agent-runs.md#run-history).

A card that is Running, Needs input or in Review opens on Agent, so you can answer or review straight away. Others open on Card. The side column and the footer buttons stay on every tab. Text typed in the answer box is kept while you look at another tab.

### Actions

A card in Review has Approve & merge. A running card has Watch live and Stop. A started card that isn't merged has Discard changes. The card holding the project folder says "Using the project folder" under its status. If the project has [run profiles](../run-profiles.md), a Run button tries the card's work from its worktree.

## Card badges

A queued card shows why it waits: `after <checkpoint>` or `waits on <codes>`. Running cards show a spinner. Needs input cards show a question mark and "asked" when the agent asked questions, or an alert and "stopped" when the run failed or was stopped, the same split as the [Inbox](../tabs/inbox.md). The card holding the project folder (stopped, in Review or shelved) shows `using project folder`. A paperclip counts attachments. A follow-ups button lists what the last run noticed and left alone, and can turn one into a card through [Generate](generate.md).

## Where it lives

`src/pages/BoardPage.tsx`, `CardEditor.tsx`, `AttachmentsSection.tsx`, `DiscardDialog.tsx`; `src/domain.ts` (columns, kinds, models, move rules, which mirror `manual_move_allowed` in `src-tauri/src/store.rs`).
