# Review and merge

A card in Review has an agent's finished work on its own branch. Nothing is in your base branch until you approve.

## Reading the work

Open the card. The agent's report gives a summary and testing notes: what to open, what to try. The Changes section counts files and lines, and notes if some changes are not committed yet. **View changes** opens every changed file as a diff, with the commits behind it. You can also try the work without switching branches by using a [run profile](../run-profiles.md).

## AI review

The **AI review** section on a card in Review runs an independent agent over the card's changes. It is not the card's own agent: it starts fresh, reads the diff against the base branch, and lists problems such as obvious bugs, missing error handling, dead code, duplication, leftover debug output, unclear naming and code that doesn't match the surrounding style. Each finding names the file, the line and the problem, and serious ones (a bug, data loss, a security hole, a crash) are marked **Blocking**. If it finds nothing, it says so.

It also judges each of the card's acceptance criteria against the changes: passed or failed, with a short reason. Unsure counts as failed. Blank criteria are skipped.

- **Run review** starts it; it takes a minute or so. **Cancel** stops it.
- The reviewer only reads. It can't edit, commit, stash or switch branches, and it leaves the card's agent session alone.
- It runs on Sonnet, in the card's worktree, or in the project folder with the card's branch checked out when the project doesn't use worktrees.
- **Add to request** copies the findings into the Request changes box, to edit and send.
- The latest review stays on the card, across closing it and restarting the app. **Review again** replaces what's shown.
- Its cost counts toward the project's spend and budget, and shows in [Usage](../tabs/usage.md).
- **Run review** is advice only. Approve & merge and Request changes work the same whether or not a review ran.

### Auto-review

**Auto-review**, beside Run review and in a Review card's right click menu, runs the same review and then acts on it. There is no confirm: pressing it is the consent.

1. It ticks the acceptance criteria that passed. Failed ones are left as they were.
2. If the card has acceptance criteria, every one passed and no finding is Blocking, it approves the card exactly as Approve & merge does (see [Approving](#approving)). Findings that aren't Blocking, like style or dead code, don't stop it.
3. Otherwise the card stays in Review and the section says why, like "Not merged: 2 checks failed", with each criterion's verdict and the findings.

A card with no acceptance criteria never auto-merges: there is nothing to verify. Cancelling, a failed review, or closing the app while it runs never merges either. Uncommitted changes on main and merge conflicts are handled as for Approve & merge. Its cost counts toward spend like any review.

#### Auto-review every card

The **Auto-review** switch in the Review column's header does it for you. While it's on, every card whose run finishes and lands in Review is Auto-reviewed straight away, with no click, in the background. It is per project, saved with the project, and off by default.

Switching it on while cards are already waiting in Review asks whether to Auto-review them too (**Review them too**) or only cards that land from now on (**Just new ones**).

What it does is the same as pressing Auto-review: a card that passes merges to Done, one that doesn't stays in Review and its AI review section says why. If the review passes but the merge can't go ahead, say on uncommitted changes in the project folder, nothing opens to fix it: the section says "Not merged." with the reason, and the card waits. Clear the folder and press Auto-review or Approve & merge yourself. If it can't start at all (no budget left, say), the reason goes in the card's thread. Merges from Auto-reviews go one at a time.

Add your own checks, like "Flag any new dependency", in **AI review** in [Project settings](../projects/settings.md). They are added to the reviewer's prompt.

## Approving

Use **Approve & merge** from the card editor or its right click menu, or drag the card from Review onto Done. Factory asks to confirm. Choices: Not yet, Review first, Approve & merge. A passing [Auto-review](#auto-review) approves the same way, without the confirm.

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

Starting a card in the project folder uses the same dialog, with new files included. See [Agent runs](agent-runs.md#uncommitted-changes-in-the-folder).

## Reverting

A Done card whose merge Factory remembers offers **Revert** in the card editor and its right click menu. Cards with nothing merged do not. Factory asks to confirm, then in your project folder:

1. checks the folder is on the base branch with no uncommitted changes (the same Uncommitted changes dialog as approving; once clean, Revert in the dialog finishes it),
2. adds a commit to the base branch that undoes the card's merge, named like `Revert HF-12: Title`, as you if git knows you, else as Factory,
3. moves the card back to Backlog, so it can be run again, and forgets its merge commit,
4. pushes the base branch if **Push after approving** is on.

History is never rewritten: the merge stays and the revert is a new commit. If the revert conflicts with later work, it is aborted, the folder is left as it was, and the error names the files. Undo those edits by hand.

Leaving Done works like moving a card to Backlog by hand: cards that depend on it wait again before starting, and a checkpoint it completed is open again (unless marked complete by hand), so cards behind that gate wait too. Cards that already ran are not touched.

## Where it lives

`src/pages/CardEditor.tsx`, `BoardPage.tsx` (the Review column's Auto-review switch), `MainChangesDialog.tsx`, `RevertDialog.tsx`, `AiReviewSection.tsx`; `src/components/agent/DiffView.tsx`; `src-tauri/src/runner.rs` (`approve`, `finalize`, which starts the background Auto-review, `finish_approval`, `revert`, `revert_merged`), `git.rs` (`merge_into_base`, `revert_merge`, `main_is_clean`, `stash_main`, `discard_main`), `diff.rs`, `reviewer.rs` (the AI review and Auto-review: `auto_review`, `auto_review_in_background`, `parse_checks`, `not_merged`), `prompt.rs` (`reviewer_rules`, `reviewer_prompt`), `run_store.rs` (saved reviews).
