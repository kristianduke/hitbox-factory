# Run profiles

A run profile is a saved way to run the project, such as a dev server, the game or a test watcher. Use one to try a card's work from its worktree without switching branches in your project folder.

## Managing profiles

In project Settings, the Run profiles card lists them. Add profile opens the editor. Edit and delete are on each row or its right click menu. Deleting stops anything running from it. Each profile saves on its own, apart from the settings form's Save.

Fields:
- **Name**.
- **Working folder**: relative to the repository root. Default is the root.
- **URL**: opened in your browser once the run is up, for example `http://localhost:$PORT`.
- **Setup command**: runs once in each worktree before its first run, for example `npm install`.
- **Environment variables**: one `KEY=value` per line.
- **Local files to copy**: files git ignores, such as `.env.local`, copied from the main folder into the worktree. One per line.
- **Steps**: see below.

Every run gets a free port of its own as `$PORT`, so two cards can run the same profile side by side.

## Steps

A profile is an ordered list of steps. Each starts once the one before has finished well, and the queue stops at the first failure. Only the last step may keep running, like a dev server. A profile with one command step is shown as a plain Command field.

| Type | What it does |
| --- | --- |
| Command | Runs a command in the working folder. It must exit 0 for the next step to start. |
| Claude | Asks Claude Code a prompt. Its answer is the step's result. Pick Sonnet or Opus, an optional budget, and whether it may edit files. Either way it reads the code and git history (`git log`, `show`, `diff`, `status`, `describe`, `rev-parse`, one plain command per call) and runs no other commands. |
| Approve | Pauses for you. Check the result of the step before it, edit it if you like, then Continue or Cancel. |
| Choice | Pauses for you to pick one of a set of options, such as `patch` / `minor` / `major`. The option you pick is the step's result. |

Step names are letters, digits, `-` and `_`, starting with a letter, and unique in the profile.

### Choice steps

In the editor, type each option in its own field, with Add option for more and the arrows to reorder. Options are plain text, and the text is what later steps get. A Choice step needs at least two options and no repeats; the step shows what's wrong until it's fixed.

When a run reaches it, the run pauses with a button per option and Cancel. Picking one carries on, and the run log says what was picked (`bump: picked minor.`). Cancel ends the run cancelled; Stop ends it stopped, as at an Approve step.

For example, a Choice step `bump` with options `patch`, `minor` and `major`, then a Command step `npm version {{bump}}`, runs `npm version minor` when you pick minor.

### Step results

Each finished step has a result: what a command printed, a Claude step's answer, or the option picked at a Choice step. A later step can refer to it by name:
- `{{name}}` is the text.
- `{{name.file}}` is the path of a file holding it, safer inside a shell command.

Results live in the app's data folder and go when the run ends.

## Running a profile

- **Project bar**: pick the active profile and press Play to run it in the project folder itself. Play becomes Stop while it runs. A run paused at an Approve or Choice step says so, and Show output brings it up.
- **Card editor**: the Run button runs a profile in that card's worktree (for a project without worktrees, the project folder while the card's branch is checked out there; nothing is copied). You can re-run setup. Output appears in the card's Run section, with Stop, Open (the URL) and Run again.

Output is kept per step, the last few thousand lines, and is not saved once the app closes. Processes end when the run ends, on Stop, or when the app exits. Approving a card also stops its profile runs.

## Run Profile Maker

**Draft profile** asks an agent to read the repository and draft a profile, from a short hint or none. It only reads. The draft opens in the editor for you to check and add. Nothing is saved until you do.

## Where it lives

`src/pages/RunProfilesCard.tsx`, `ProfileRunPanel.tsx`, `ProfileMakerDialog.tsx`; `src/components/run/` (`StepEditor`, `RunControl`, `RunOutput`); `src-tauri/src/profile_runner.rs`, `profile_store.rs`, `profile_maker.rs`.
