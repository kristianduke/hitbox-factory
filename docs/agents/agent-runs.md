# Agent runs

A run is one headless Claude Code process working on a card.

## Starting

A card starts when you press **Start now** (card editor, right click menu, or a drop on Running), or on its own when it is Queued and the scheduler finds room.

The scheduler starts a Queued card only when:
- its checkpoint's gate is open (see [Checkpoints](../tabs/checkpoints.md)),
- every card it depends on is Done,
- the project is active and under its concurrent agent limit, and the app is under its own limit,
- for a card that works in the project folder, no other card holds the folder (see below).

A card in the project folder counts toward the project's concurrent limit like any other. Worktree cards keep starting while a folder card holds the folder.

Order is checkpoint priority first, then position in the Queued column. Start now checks the same rules and queues the card if it cannot start yet. The toast says why: it names the cards it waits on, names the card holding the project folder, or says the agent limit is reached. A run is refused once the project budget is used up.

## Worktree and branch

Each card works either in its own worktree or in the project folder. The card's **Works in** field picks; left on **Project default**, it follows **Use worktrees** in [Project settings](../projects/settings.md). So a project can mix both: for example, code changes in worktrees and gameplay changes to play test by hand in the folder the Unity editor has open.

A worktree card gets its own git worktree, created on first start from the project's base branch, on a branch named `factory/<code>-<suffix>`. The worktrees live in the app's data folder, so your project folder is never switched to its branch. A card keeps its worktree and branch while it moves between Running, Needs input and Review, so follow-up runs continue the same work.

### In the project folder

A card set to (or defaulting to) the project folder works in the folder itself. Starting it checks out its branch there (new from the base branch, or its existing one) and nothing is created under the data folder. Because the folder is shared:

- only one folder card runs at a time. Worktree cards in the same project run alongside it;
- the card stays on the folder until it is approved, moved to Done, discarded or deleted, even when it is stopped or shelved. Other folder cards wait in Queued; Start now on one queues it, and the toast names the holding card. The holding card shows `using project folder` on the board and "Using the project folder" in its editor;
- **Discard changes** frees the folder: it deletes the card's uncommitted changes, switches the folder back to the base branch and force deletes the card's branch, then sends the card to Backlog and the next queued folder card can start;
- a start is refused while the folder has uncommitted changes that aren't the card's own (see below);
- deleting the card commits anything left on its branch, then switches the folder back to the base branch. The branch stays unless it is merged.

A card keeps the place it started in: its **Works in** field is locked once it starts, and turning **Use worktrees** on or off leaves started cards where they are. After **Discard changes** it can be changed again, and the next start uses it.

Approving merges into the base branch in the project folder, which must be on the base branch. While a folder card holds the folder on its own branch, approving a worktree card fails with "The project folder has ... checked out": approve or discard the folder card first.

#### Uncommitted changes in the folder

Starting a card from the board (Start now, or a drop on Running) or from the card editor on a dirty folder opens the Uncommitted changes dialog, the same one approving uses (see [Review and merge](review-and-merge.md#uncommitted-changes-on-main)). For a start, new untracked files count too, and the folder can be on any branch, not just the base branch:

- **Commit** commits everything, new files included, on the branch that is checked out.
- **Stash** stashes everything, new files included.
- **Discard** throws away the changes and deletes new files. Ignored files stay. It asks first.
- **Resolve with AI** commits or stashes them, new files included, on the branch that is checked out. It never discards anything.

Once the folder is clean, Start in the dialog starts the card. Cards started automatically from Queued are not covered: they still stop with "Couldn't start automatically" and wait in Needs input.

## What the agent is told

- Its card: prompt, details, acceptance criteria and attachments.
- The project brief.
- Completed work in earlier checkpoints, and the cards it depends on.
- Working rules: stay in the worktree (or the project folder, for a folder card), do exactly what the card asks, commit on its branch, never push or switch branches, note unrelated problems as follow-ups. If the repository has a `docs/` folder, agents read the relevant pages and update them on the branch.

It finishes with a structured report: `complete` or `needs_input`, a summary, testing notes and follow-ups.

## How a run ends

| Result | Card goes to |
| --- | --- |
| Complete | Review |
| Needs input (questions) | Needs input |
| Failed (error, crash, budget) | Needs input, with the reason on the card |
| Stopped by you | Needs input; the work so far stays on the branch |

From Needs input or Review you can also **Discard changes**: the card's changes and branch are deleted (its worktree too, for a worktree card) and it goes back to Backlog with no session, so its next start is fresh from the prompt. Run history stays. See [Board and cards](../board/board-and-cards.md).

You get a desktop notification when a run is ready to test, has a question or stops with a problem. Stopping it yourself does not notify.

## Run history

Each card keeps every run. In the card editor, the **Runs** tab lists them newest first (the tab shows once a card has run; see [Board and cards](../board/board-and-cards.md#tabs)). Each run shows:

- its status, kind (First run, Answer, Fix or Rebase), model and effort, when it started, how long it took and what it cost;
- what it was asked: the card prompt for a first run, or the answer, the changes asked for, or the merge conflict note that started a follow-up. The prompt shown is the card's current one: runs don't store the exact prompt they were sent;
- the agent's report: summary, questions, how to test it, and what it left for later;
- the error, if it failed or was stopped;
- a Transcript link to the full run in the Agents tab.

## Talking to an agent

- **While it runs**: send a message from the Agents tab. It reaches the agent live. Once the run is wrapping up it cannot take messages.
- **Needs input**: the card editor's Agent tab shows the questions, with option buttons when the agent offered some. Answer to resume the same session as a new run. Start now also continues it without an answer.
- **Review**: if testing finds problems, use Request changes and describe them. The agent resumes with that.
- **Merge conflict on approve**: the agent is asked to rebase and resolve. See [Review and merge](review-and-merge.md).

## Stopping

Stop kills the agent and everything it started. The card goes to Needs input and keeps its branch (and, in the project folder, the folder). To throw the work away instead, use Discard changes; it stops a run that is still going first.

## Limits and permissions

Set per project: model, effort, concurrent agents, permissions, MCP config, budgets. See [Project settings](../projects/settings.md). A card's own model, effort and budget override the defaults.

## Where it lives

`src/pages/RunHistory.tsx` (the Runs tab); `src-tauri/src/runner.rs` (processes, finishing, approve), `scheduler.rs` (the start rules), `git.rs` (worktrees, merges), `prompt.rs` (what agents are told), `commands.rs` (`start_card`, `answer_card`, `request_changes`, `discard_card`).
