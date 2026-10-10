# Review and merge

A card in Review has an agent's finished work on its own branch. Nothing is in your base branch until you approve.

## Reading the work

Open the card. The agent's report gives a summary and testing notes: what to open, what to try. The Changes section counts files and lines, and notes if some changes are not committed yet. **View changes** opens every changed file as a diff, with the commits behind it. You can also try the work without switching branches by using a [run profile](../run-profiles.md).

## AI review

The **AI review** section on a card in Review runs an independent agent over the card's changes. It is not the card's own agent: it starts fresh, reads the diff against the base branch, and lists problems such as obvious bugs, missing error handling, dead code, duplication, leftover debug output, unclear naming and code that doesn't match the surrounding style. Each finding names the file, the line and the problem. If it finds nothing, it says so.

- **Run review** starts it; it takes a minute or so. **Cancel** stops it.
- The reviewer only reads. It can't edit, commit, stash or switch branches, and it leaves the card's agent session alone.
- It runs on Sonnet, in the card's worktree, or in the project folder with the card's branch checked out when the project doesn't use worktrees.
- **Add to request** copies the findings into the Request changes box, to edit and send.
- The latest review stays on the card, across closing it and restarting the app. **Review again** replaces what's shown.
- Its cost counts toward the project's spend and budget, and shows in [Usage](../tabs/usage.md).
- It is advice only. Approve & merge and Request changes work the same whether or not a review ran.

Add your own checks, like "Flag any new dependency", in **AI review** in [Project settings](../projects/settings.md). They are added to the reviewer's prompt.

## Approving

Use **Approve & merge** from the card editor or its right click menu, or drag the card from Review onto Done. Factory asks to confirm. Choices: Not yet, Review first, Approve & merge.

Approving:
1. stops any run profile running from the card's worktree,
2. commits anything the agent left uncommitted,
3. merges the card's branch into the base branch in your project folder,
4. deletes the worktree and branch, and moves the card to Done,
5. pushes the base branch if **Push after approving** is on.

For a card that ran without a worktree (see [Agent runs](agent-runs.md)), step 2 commits on the card's branch in the project folder and then switches the folder back to the base branch for the merge. Step 4 deletes only the branch: the project folder stays. The next queued card can then start.

The merge commit is remembered, so Changes still works on a Done card. Done can also complete a checkpoint, which opens the gate for cards after it.

## Requesting changes

If testing finds problems, use Request changes on the card and describe them. The agent resumes the same session and the card goes back to Running.

## Merge conflicts

If the merge conflicts, the card gets a note naming the files and the agent is asked to rebase onto the base branch and resolve them. The card returns to Review when it is done. Approve again.

## Uncommitted changes on main

A merge changes your project folder, so it must be on the base branch with no uncommitted changes to tracked files. Untracked files do not count. If there are changes, approving stops and the Uncommitted changes dialog lists them. Choose:

- **Commit**: commit them to the base branch with a message you write.
- **Stash**: set them aside on the git stash, under a message that says Factory did it.
- **Discard**: throw them away. This asks first and cannot be undone.
- **Resolve with AI**: an agent commits or stashes them and says what it did. Cancel keeps anything it already did.

Once the folder is clean, Approve & merge in the dialog finishes the approval.

## Where it lives

`src/pages/CardEditor.tsx`, `MainChangesDialog.tsx`, `AiReviewSection.tsx`; `src/components/agent/DiffView.tsx`; `src-tauri/src/runner.rs` (`approve`, `finish_approval`), `git.rs` (`merge_into_base`, `main_is_clean`, `stash_main`, `discard_main`), `diff.rs`, `reviewer.rs` (the AI review), `prompt.rs` (`reviewer_rules`, `reviewer_prompt`), `run_store.rs` (saved reviews).
