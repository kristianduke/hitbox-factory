# Run profiles

A run profile is a saved way to run the project, such as a dev server, the game or a test watcher. Use one to try a card's work from its worktree without switching branches in your project folder.

## Managing profiles

In project Settings, the Run profiles card lists them. Add profile opens the editor. Edit and delete are on each row or its right click menu. Deleting stops anything running from it. Each profile saves on its own, apart from the settings form's Save. They can be kept in the repository too, see [Keeping profiles in the repository](#keeping-profiles-in-the-repository).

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
- **Card editor**: the Run button runs a profile in that card's worktree (for a card in the project folder, the folder while the card's branch is checked out there; nothing is copied). You can re-run setup. Output appears in the card's Run section, with Stop, Open (the URL) and Run again.

Output is kept per step, the last few thousand lines, and is not saved once the app closes. Processes end when the run ends, on Stop, or when the app exits. Approving a card also stops its profile runs.

## Keeping profiles in the repository

Profiles live in the app on each machine until you keep them in the repository. Then they live in `.hitbox/run-profiles.json` at the repository root, and travel with it: a fresh clone, or the same repository added as a project on another machine, brings them along.

The top of the Run profiles card says where the profiles stand and what you can do:

- **Only in this app**: **Save to repository** writes the file and keeps the profiles there from now on.
- **Kept in the repository**: every add, edit and delete in the app is written to the file straight away, and changes to the file (a hand edit, a pull, another branch) are loaded whenever the profiles are listed. **Reload** reads it again now. **Stop keeping in repository** goes back to the app's own profiles; they stay as they are and the file is left alone.
- **The repository has the file, but the profiles aren't kept there** (they were made before it arrived): **Load from file** replaces the app's profiles with the file's and keeps them there; **Save to file** writes the app's over it.
- **The file is missing** while profiles are kept there, say on a branch without it: the app keeps the profiles it loaded last, and **Save to file** writes them again.
- **The file can't be loaded**: the card shows the first problem and which profile it's in, for example `Profile 2 (“Tests”) in .hitbox/run-profiles.json: Step 1 needs a command.` The profiles loaded last stay usable, but can't be edited in the app until the file is fixed (so your edit isn't written over). Fix it and press Reload.

Adding a project whose repository already has the file keeps its profiles there from the start.

The app never commits or pushes the file. It shows up as a change in `git status` like any other; commit it with the rest of your work. A change to it also counts as an uncommitted change in the project folder (see [Agent runs](agents/agent-runs.md#in-the-project-folder)).

**Environment variables are written to the file and committed.** Keep secrets out of them: put them in a file git ignores, such as `.env.local`, and list it under Local files to copy.

### Matching

Profiles are matched to the file by name, ignoring case, so a profile keeps its identity across edits: which profile the project bar runs, and whether its setup has run, carry over. Renaming one in the file makes it a new profile (its setup runs again). Names must differ while profiles are kept in the repository.

There is no merging to do: while profiles are kept in the repository the file is the source of truth. An edit in the app loads the file first, then writes the result back.

### What stays on this machine

Only what describes the profiles goes in the file. These stay in the app: ids and timestamps, which worktrees and folders have run each profile's setup, the active profile in the project bar, and run output.

Runs in a card's worktree use the profiles the app has loaded, from the project folder's file, not the copy of the file on the card's branch. To try a card's change to the file, approve the card, or check its branch out in the project folder, and Reload.

### File format

Pretty-printed JSON, so diffs read well. `version` is `1`. Each profile has a `name` and `steps` (as in the app); the rest are left out when empty. Paths are relative to the repository root, with forward slashes. Order in the file is the order in the app.

```json
{
  "version": 1,
  "profiles": [
    {
      "name": "Dev server",
      "steps": [
        { "kind": "command", "name": "dev", "command": "npm run dev -- --port $PORT" }
      ],
      "workingDir": "web",
      "url": "http://localhost:$PORT",
      "setupCommand": "npm install",
      "env": [{ "key": "NODE_ENV", "value": "development" }],
      "copyFiles": ["web/.env.local"]
    },
    {
      "name": "Release",
      "steps": [
        { "kind": "choice", "name": "bump", "options": ["patch", "minor", "major"] },
        { "kind": "claude", "name": "notes", "prompt": "Write release notes.", "model": "sonnet", "budgetUsd": null, "allowEdits": false },
        { "kind": "approve", "name": "check" },
        { "kind": "command", "name": "tag", "command": "npm version {{bump}}" }
      ]
    }
  ]
}
```

Every profile is checked by the same rules as the editor's. Unknown fields are an error, so a typo such as `setupComand` is caught rather than ignored.

## Run Profile Maker

**Draft profile** asks an agent to read the repository and draft a profile, from a short hint or none. It only reads. The draft opens in the editor for you to check and add. Nothing is saved until you do.

## Where it lives

`src/pages/RunProfilesCard.tsx` (the repository file's state and actions too), `ProfileRunPanel.tsx`, `ProfileMakerDialog.tsx`; `src/components/run/` (`StepEditor`, `RunControl`, `RunOutput`); `src-tauri/src/profile_runner.rs`, `profile_store.rs` (the rules, and reading and writing `.hitbox/run-profiles.json`), `profile_maker.rs`.

The app keeps profiles in its database (`run_profiles`), setup state in `run_profile_setups` and `run_profile_main_setups`, and whether a project keeps its profiles in the repository in `projects.run_profiles_in_repo`. The active profile is kept in the browser's local storage.
