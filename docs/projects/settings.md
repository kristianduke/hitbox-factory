# Project settings

The Settings tab inside a project. The settings are split over four tabs:

| Tab | Holds |
| --- | --- |
| **General** | [Project](#project), [Remote](#remote) |
| **Agents** | [Agents](#agents), [Billing](#billing), [Run profiles](#run-profiles) |
| **Prompts** | [Brief](#brief), [AI review](#ai-review) |
| **Danger zone** | [Delete the project](#danger-zone) |

The tab you are on is kept in the address (`?tab=agents`), so a save or a reload stays on it.

## Saving

The bar at the top, with the title, the tabs, **Revert** and **Save changes**, stays in view while the page scrolls. As soon as a field changes, it shows **Unsaved changes**, and each tab with an edit gets a dot. Edits on every tab are kept while you switch between them, and one **Save changes** saves them all. **Revert** puts every field back as saved.

Some things act straight away instead of waiting for Save: [run profiles](../run-profiles.md) (saved one at a time), Push and Publish under Remote, and deleting the project.

### Leaving with unsaved changes

With unsaved changes, leaving the page (a top bar link, another tab in the project bar, Back, the gear) asks first:

- **Save**: saves, then goes where you were headed. If the save fails, you stay.
- **Discard**: drops the edits and goes.
- **Stay**: closes the question and keeps the edits.

Switching tabs within settings never asks. Closing the window asks the same question when it would quit Factory; with **Keep in tray when closed** on, the window only hides and the edits are still there when you bring it back. A reload asks through the window's own prompt.

## Project

- **Name**, **Key** (changing the key renames every card code), **Repository folder**, **Base branch**.
- **Active**: a paused project starts no new agents.

## Brief

Free text added to every agent's prompt. Use it for the stack, where code lives and house rules.

## AI review

**Extra checks**: free text added to the [AI reviewer's](../agents/review-and-merge.md#ai-review) prompt, for checks beyond the usual ones. For example "Check for SQL injection" or "Flag any new dependency". Leave it empty for the usual checks only.

## Agents

- **Default model** and **Default effort**: used by cards that don't set their own. Models are Fable, Opus, Sonnet and Haiku.
- **Concurrent agents**: 1 to 16 at once in this project. There is also an app-wide limit in [App settings](../app/settings-and-updates.md). Only one of them works in the project folder at a time, and it counts toward this limit.
- **Use worktrees** (on by default): where new cards work unless they choose for themselves (the card's **Works in** field, see [Board and cards](../board/board-and-cards.md#the-card-editor)). On, each card gets its own git worktree in the app's data folder. Off, agents work in the repository folder itself, on the card's branch. For cards in the folder:
  - only one runs at a time; worktree cards still run alongside it, up to **Concurrent agents**;
  - the card whose branch is checked out in the folder keeps it until it is approved, moved to Done, discarded or deleted, and other folder cards wait in Queued;
  - a card won't start while the folder has uncommitted changes (tracked or untracked) that aren't its own. Starting it opens the Uncommitted changes dialog instead: commit, stash or discard them, or **Resolve with AI**, then Start in the dialog starts the card. See [Agent runs](../agents/agent-runs.md#in-the-project-folder).

  Changing it only affects cards that haven't started and don't choose for themselves: a card keeps the worktree, or the folder, it started in. See [Agent runs](../agents/agent-runs.md).
- **Card Maker can pick the project folder** (off by default): whether [Generate](../board/generate.md) may suggest the project folder as a card's place. Off, generated cards never suggest a place and follow **Use worktrees**. You can still set **Works in** by hand on any card.
- **Permissions**, how much agents may do without asking:
  - *Edits + allowlisted commands*: file edits are automatic, and only the commands in **Allowed commands** may run. Entries are Claude Code permission rules, such as `Bash(dotnet test:*)`. Anything else is refused.
  - *Automatic*: Claude Code decides. Anything needing approval is refused.
  - *Fully autonomous*: no checks. Agents can run any command on this machine.
- **MCP config**: optional path to an MCP servers JSON file.

## Billing

- **Claude subscription**: uses the CLI's own login. Costs shown are equivalents.
- **API key**: uses the key set in [App settings](../app/settings-and-updates.md). Costs are real spend.
- **Project budget (USD)**: a ceiling on what the project spends. Agent runs, AI reviews, Card Maker, Ask, Profile Maker and Resolve with AI all count. Nothing new starts once it is reached, and a running agent is capped at what is left.

## Remote

Shows the repository's origin and how many commits on the base branch are not pushed. Push sends them. **Push after approving** pushes after each merge. A local-only project can be published to GitHub from here. See [GitHub](github.md).

## Run profiles

See [Run profiles](../run-profiles.md). The top of the card shows whether the profiles are kept in the repository, in `.hitbox/run-profiles.json`, with Save to repository, Load from file, Reload and Stop keeping in repository; see [Keeping profiles in the repository](../run-profiles.md#keeping-profiles-in-the-repository).

## Danger zone

Delete the project. Cards and checkpoints go, the repository stays.

## Where it lives

`src/pages/ProjectSettingsPage.tsx`, with the tabbed layout in `src/pages/SettingsLayout.tsx` and the question on leaving in `src/app/leaveGuard.tsx`; limits and options are read in `src-tauri/src/runner.rs` and `scheduler.rs`.
