//! What an agent is told. Pure text assembly; the runner gathers the data.

use crate::docs::DOCS_DIR;
use crate::models::{AgentQuestion, Card, CardDiff, Checkpoint, ChecklistItem, CleanFor, FileChange, ProfileStep, Project, RunProfile};

/// The `--json-schema` for the agent's final report. Mirrors `AgentReport`.
pub const REPORT_SCHEMA: &str = r#"{
  "type": "object",
  "properties": {
    "status": {
      "type": "string",
      "enum": ["complete", "needs_input"],
      "description": "complete: the card's work is done and committed. needs_input: you stopped because a decision or missing piece is beyond this card."
    },
    "summary": { "type": "string", "description": "What you did (or why you stopped), for the person reviewing. Markdown." },
    "questions": {
      "type": "array",
      "description": "When needs_input: the specific questions to answer before you can continue.",
      "items": {
        "type": "object",
        "properties": {
          "question": { "type": "string" },
          "options": { "type": "array", "items": { "type": "string" }, "description": "Concrete options to choose from, if there are obvious ones." }
        },
        "required": ["question"]
      }
    },
    "testingNotes": { "type": "string", "description": "When complete: how a person should test this: what to open, what to try, what to look for." },
    "followUps": { "type": "array", "items": { "type": "string" }, "description": "Related work you noticed but deliberately left alone." }
  },
  "required": ["status", "summary", "questions"]
}"#;

/// Appended to Claude Code's own system prompt for every run. `in_worktree`:
/// the run has its own worktree, not the project folder. `has_docs`: the
/// folder it runs in has a docs folder.
pub fn working_rules(project: &Project, branch: &str, in_worktree: bool, has_docs: bool) -> String {
    format!(
        "You are an engineer working through a planned task (a \"card\") in Hitbox Factory, an app that hands \
cards to agents and has people review the results. Nobody is watching live: work autonomously.

How to work:
- {place}
- Do exactly what the card asks, no more. Note unrelated problems in `followUps` instead of fixing them.
- Commit your work on this branch with clear messages as you reach sensible points, and before you finish.
  Never push, never switch branches, never touch other branches.
- Follow the project's existing conventions; read the surrounding code before adding to it.
{docs}

When to stop and ask (status `needs_input`):
- A decision that shapes the design and isn't yours to make (architecture, data formats, UX choices with real trade-offs).
- Something the card depends on doesn't exist yet and building it is out of the card's scope.
- The card is ambiguous enough that a wrong guess would waste the work.
Ask specific questions, offer concrete options where there are obvious ones, and say what you did before stopping.
Small, reversible choices are yours; make them and mention them in the summary.

When done (status `complete`): summarise what changed, and in `testingNotes` tell the person how to check it{unity}.",
        place = if in_worktree {
            format!("You are in a git worktree on branch `{branch}`, made for this card. Stay inside it.")
        } else {
            format!(
                "You are in the project's own folder, on branch `{branch}`, made for this card. Stay inside it, and stay on this branch."
            )
        },
        docs = if has_docs {
            format!(
                "- The project's docs are markdown pages in `{DOCS_DIR}/` (the app shows them in its Docs tab). Read the \
pages relevant to your card for context. When your change makes a page wrong, or adds something worth documenting \
that no page covers, update or add pages there on this branch. Subfolders group pages; start each page with a `# Title`."
            )
        } else {
            format!(
                "- If the card asks for docs, write them as markdown pages in `{DOCS_DIR}/` at the repository root (the \
app shows them in its Docs tab), each starting with a `# Title`."
            )
        },
        unity = if project.brief.to_lowercase().contains("unity") || project.allowed_tools.iter().any(|t| t.contains("dotnet")) {
            " (for Unity: which scene or prefab to open, what to press, what should happen)"
        } else {
            ""
        }
    )
}

/// Completed work in the checkpoints this card's checkpoint waits on, so the
/// agent knows what already exists.
pub struct PriorWork {
    pub checkpoint: String,
    pub description: String,
    /// (code, title, the agent's summary)
    pub cards: Vec<(String, String, Option<String>)>,
}

pub fn initial_prompt(
    project: &Project,
    card: &Card,
    checkpoint: Option<&Checkpoint>,
    prior: &[PriorWork],
    // Done cards this one depends on: (code, title, the agent's summary).
    deps: &[(String, String, Option<String>)],
    attachments_dir: Option<&str>,
) -> String {
    let mut p = String::new();

    if !project.brief.trim().is_empty() {
        p.push_str("# Project\n\n");
        p.push_str(project.brief.trim());
        p.push_str("\n\n");
    }

    p.push_str(&format!("# Card {}: {}\n\n", card.code, card.title));
    p.push_str(&format!("Kind: {}\n", kind_label(card)));
    if let Some(cp) = checkpoint {
        p.push_str(&format!("Checkpoint: {}", cp.name));
        if !cp.description.trim().is_empty() {
            p.push_str(&format!(": {}", cp.description.trim()));
        }
        p.push('\n');
    }
    p.push('\n');

    p.push_str("## Task\n\n");
    p.push_str(if card.prompt.trim().is_empty() {
        "(No prompt was written. Work from the title and details.)"
    } else {
        card.prompt.trim()
    });
    p.push_str("\n\n");

    if !card.details.trim().is_empty() {
        p.push_str("## Details\n\n");
        p.push_str(card.details.trim());
        p.push_str("\n\n");
    }

    if !card.acceptance.is_empty() {
        p.push_str("## Acceptance criteria\n\nThe work is done when all of these hold:\n\n");
        for item in &card.acceptance {
            p.push_str(&format!("- {}\n", item.text.trim()));
        }
        p.push('\n');
    }

    if !card.attachments.is_empty() {
        p.push_str("## Attachments\n\nRead these (designs, screenshots, notes):\n\n");
        for a in &card.attachments {
            p.push_str(&format!("- {}\n", a.stored_path));
        }
        if let Some(dir) = attachments_dir {
            p.push_str(&format!("\n(They live in {dir}, outside the repository. Don't copy them in unless the task says to.)\n"));
        }
        p.push('\n');
    }

    let done: Vec<&PriorWork> = prior.iter().filter(|w| !w.cards.is_empty()).collect();
    if !done.is_empty() || !deps.is_empty() {
        p.push_str("## Already built\n\n");
    }
    if !done.is_empty() {
        p.push_str(
            "This card's checkpoint comes after work that's finished and merged. Build on it rather than re-creating it:\n\n",
        );
        for w in done {
            p.push_str(&format!("### {}\n", w.checkpoint));
            if !w.description.trim().is_empty() {
                p.push_str(&format!("{}\n", w.description.trim()));
            }
            push_cards(&mut p, &w.cards);
            p.push('\n');
        }
    }
    if !deps.is_empty() {
        p.push_str(
            "This card depends on these cards, which are finished and merged. Build on them rather than re-creating them:\n\n",
        );
        push_cards(&mut p, deps);
        p.push('\n');
    }

    p.push_str("Work through the task, commit on your branch, then report.");
    p
}

/// `- CODE Title: first paragraph of its summary`, one line per card.
fn push_cards(p: &mut String, cards: &[(String, String, Option<String>)]) {
    for (code, title, summary) in cards {
        match summary {
            Some(s) => p.push_str(&format!("- {code} {title}: {}\n", one_paragraph(s))),
            None => p.push_str(&format!("- {code} {title}\n")),
        }
    }
}

pub fn answer_prompt(questions: &[AgentQuestion], answers: &str) -> String {
    let mut p = String::from("Here are answers to your questions. Continue the card with them, then report again.\n\n");
    if !questions.is_empty() {
        p.push_str("You asked:\n");
        for (i, q) in questions.iter().enumerate() {
            p.push_str(&format!("{}. {}\n", i + 1, q.question));
        }
        p.push('\n');
    }
    p.push_str("Answers:\n\n");
    p.push_str(answers.trim());
    p
}

pub fn fix_prompt(issues: &str) -> String {
    format!(
        "A person tested your work and found issues. Fix them on your branch, commit, and report again \
(update testingNotes for what changed).\n\nIssues:\n\n{}",
        issues.trim()
    )
}

pub fn rebase_prompt(base: &str, files: &[String]) -> String {
    format!(
        "Your branch can't merge into `{base}` cleanly: `{base}` has moved on since you started. Rebase your \
branch onto `{base}` (`git rebase {base}`), resolve the conflicts so both your changes and theirs survive, make sure \
everything still builds, and report again.\n\nConflicting files:\n{}",
        files.iter().map(|f| format!("- {f}")).collect::<Vec<_>>().join("\n")
    )
}

// ------------------------------------------------------------- card maker

/// One card, in the Card Maker's answer. Mirrors `DraftCard`.
const DRAFT_CARD_SCHEMA: &str = r#"{
  "type": "object",
  "properties": {
    "title": { "type": "string", "description": "Short and specific, under 60 characters, in the style of the project's existing card titles." },
    "kind": { "type": "string", "enum": ["feature", "system", "bug", "task", "research"] },
    "priority": { "type": "string", "enum": ["low", "normal", "high", "urgent"], "description": "normal unless the request says otherwise." },
    "model": { "type": "string", "enum": ["sonnet", "opus", "haiku"], "description": "The model the agent runs on. haiku for copy and text changes and very small, clear, single-spot tasks. sonnet for well-scoped, everyday work. opus for hard, wide or subtle work: cross-cutting changes, tricky bugs, design-heavy systems." },
    "place": { "type": "string", "enum": ["worktree", "folder"], "description": "Where the agent works. folder (the project folder the person has open, one card at a time) when checking the work needs a person to try it by hand in the running app or editor. worktree (its own copy, alongside other cards) when it can be checked from the code, tests or a build." },
    "prompt": { "type": "string", "description": "The task for the agent: the behaviour wanted, its scope, and where it lives in the codebase. Markdown." },
    "details": { "type": "string", "description": "Supporting context: constraints, related systems, things to leave alone. Empty if there's nothing worth adding." },
    "acceptance": { "type": "array", "items": { "type": "string" }, "description": "2 to 6 checks a person can make to call the work done." },
    "tags": { "type": "array", "items": { "type": "string" }, "description": "0 to 3 short labels. Reuse the project's existing tags where they fit." },
    "dependsOn": { "type": "array", "items": { "type": "string" }, "description": "Codes of existing cards (like \"HB-12\") whose work this card truly needs first. Usually empty." },
    "dependsOnSplit": { "type": "array", "items": { "type": "integer" }, "description": "Only for cards in `split`: the positions in the split, counting from 1, of earlier cards in the split this one needs first. Always empty for `card`." }
  },
  "required": ["title", "kind", "priority", "model", "place", "prompt", "details", "acceptance", "tags", "dependsOn", "dependsOnSplit"]
}"#;

/// One card's schema; without `allow_folder` it has no `place`.
fn draft_card_schema(allow_folder: bool) -> String {
    if allow_folder {
        return DRAFT_CARD_SCHEMA.to_string();
    }
    let mut v: serde_json::Value = serde_json::from_str(DRAFT_CARD_SCHEMA).expect("card schema is JSON");
    v["properties"].as_object_mut().map(|p| p.remove("place"));
    v["required"].as_array_mut().map(|r| r.retain(|k| k != "place"));
    v.to_string()
}

/// The `--json-schema` for the Card Maker's answer. Mirrors `CardDrafts`.
/// `allow_folder`: the project lets the Card Maker pick a card's place.
pub fn draft_schema(allow_folder: bool) -> String {
    let card = draft_card_schema(allow_folder);
    format!(
        r#"{{
  "type": "object",
  "properties": {{
    "card": {card},
    "split": {{ "type": "array", "items": {card}, "description": "Only when the request is really several separate pieces of work: 2 or more cards that cover it, in the order to do them. Otherwise empty." }},
    "splitReason": {{ "type": "string", "description": "When split: one sentence on why it's better as several cards." }}
  }},
  "required": ["card", "split"]
}}"#
    )
}

/// Appended to Claude Code's system prompt when writing cards.
/// `allow_folder`: the project lets the Card Maker pick a card's place.
pub fn card_maker_rules(allow_folder: bool) -> String {
    let rules = "You write cards for Hitbox Factory, an app that hands each card to a coding agent working alone on its own \
git branch, then has a person test and merge the result. A person describes what they want in a sentence or two; \
you turn it into a card the agent can work from without asking.

How to work:
- You can read the repository (Read, Glob, Grep) to ground the card: name the files, systems and conventions involved. \
Keep it brief, a handful of lookups. Don't change anything.
- If there's a `docs/` folder, its markdown pages describe the project: check the relevant ones. When the request \
changes something a page documents, say in the card which page to update.
- Stay true to the request. Don't add features the person didn't ask for; note open decisions in the prompt instead \
of making them up.
- A good card is one coherent piece of work an agent can finish in one session and a person can test in one pass.
- Suggest a split only when the request clearly holds separate pieces that are each worth building and reviewing on \
their own, or is too big for one session. Most requests are one card: leave `split` empty. A split is 2 to 5 cards, \
in the order to build them, that together cover the request; each must make sense alone.
- Pick each card's model: Haiku, Sonnet or Opus, nothing else. Haiku for copy or text tweaks (a label, a message, a \
string) and very small, clear changes in a single spot. Sonnet is the default, and the pick whenever you're unsure. \
Opus when the work is hard, wide or subtle.
__PLACE__- A card can wait on other cards: a card starts only once every card it depends on is Done. Set `dependsOn` (codes from the existing cards list) only when the card truly needs that card's work first, such as code or data it builds on. Related or similar is not enough. Don't invent codes. In a split, set `dependsOnSplit` (positions counting from 1, only earlier ones) where the order matters, so the cards chain: each card depends on the card whose work it builds on, usually the one just before. Cards in a split that don't need each other have none.
- Plain, concrete language. No em dashes.

Answer with the structured output only.";
    let place = if allow_folder {
        "- Pick each card's place. `folder` when the person has to check the work by hand in the running app or editor (play testing, feel, visuals, anything that needs the project they have open). `worktree` when the code, tests or a build can show it works. The person can change it before the card starts.\n"
    } else {
        ""
    };
    rules.replace("__PLACE__", place)
}

/// What the Card Maker is asked: the request, with enough of the project
/// around it to write a card that fits.
pub fn draft_prompt(project: &Project, cards: &[Card], checkpoint: Option<&Checkpoint>, request: &str) -> String {
    let mut p = String::new();

    if !project.brief.trim().is_empty() {
        p.push_str("# Project\n\n");
        p.push_str(project.brief.trim());
        p.push_str("\n\n");
    }

    if let Some(cp) = checkpoint {
        p.push_str(&format!("# Checkpoint\n\nThe card goes in checkpoint \"{}\"", cp.name));
        if !cp.description.trim().is_empty() {
            p.push_str(&format!(": {}", cp.description.trim()));
        }
        p.push_str("\n\n");
    }

    if !cards.is_empty() {
        // The newest are the most relevant, and the list shouldn't swamp the request.
        let mut recent: Vec<&Card> = cards.iter().collect();
        recent.sort_by(|a, b| b.number.cmp(&a.number));
        p.push_str("# Existing cards\n\nFor context and title style. Don't repeat work these already cover. Their codes can go in `dependsOn`.\n\n");
        for c in recent.iter().take(40) {
            p.push_str(&format!("- {} {} ({})\n", c.code, c.title, status_word(c.status)));
        }
        if recent.len() > 40 {
            p.push_str(&format!("- and {} older\n", recent.len() - 40));
        }
        p.push('\n');

        let mut tags: Vec<&str> = cards.iter().flat_map(|c| c.tags.iter().map(|t| t.label.as_str())).collect();
        tags.sort_unstable();
        tags.dedup();
        if !tags.is_empty() {
            p.push_str(&format!("Tags in use: {}\n\n", tags.join(", ")));
        }
    }

    p.push_str("# Request\n\n");
    p.push_str(request.trim());
    p.push_str("\n\nWrite the card.");
    p
}

// ---------------------------------------------------------- profile maker

/// The `--json-schema` for the Profile Maker's answer. Mirrors `RunProfileInput`.
pub const PROFILE_SCHEMA: &str = r#"{
  "type": "object",
  "properties": {
    "name": { "type": "string", "description": "Short, saying what it runs: \"Dev server\", \"Game\", \"Tests\"." },
    "steps": {
      "type": "array",
      "description": "What it does, in order. Usually one command. Each must succeed before the next starts; only the last may keep running.",
      "items": {
        "type": "object",
        "properties": {
          "kind": { "type": "string", "enum": ["command", "approve", "choice", "claude"], "description": "command runs a command line; approve pauses for the person to check (and maybe edit) the step before; choice pauses for the person to pick one of options, and the pick is the step's result; claude asks Claude Code a prompt, and its answer is the step's result." },
          "name": { "type": "string", "description": "Short and lowercase: letters, digits and dashes, like \"build\" or \"dev\". Later steps refer to it." },
          "command": { "type": "string", "description": "For a command step: the command line, from the working folder. $PORT wherever it takes a port. Empty otherwise." },
          "prompt": { "type": "string", "description": "For a claude step: what to ask. Empty otherwise." },
          "options": { "type": "array", "items": { "type": "string" }, "description": "For a choice step: what the person picks from, at least two, like [\"patch\", \"minor\", \"major\"]. Empty otherwise." }
        },
        "required": ["kind", "name", "command", "prompt", "options"]
      }
    },
    "workingDir": { "type": "string", "description": "The folder to run it in, relative to the repository root, with forward slashes. Empty for the root." },
    "env": {
      "type": "array",
      "description": "Environment variables it needs that the command doesn't set. Values may use $PORT. Never PORT itself. Usually empty.",
      "items": {
        "type": "object",
        "properties": { "key": { "type": "string" }, "value": { "type": "string" } },
        "required": ["key", "value"]
      }
    },
    "url": { "type": "string", "description": "Where to see it once it's up, like http://localhost:$PORT. Empty when there's nothing to open in a browser." },
    "setupCommand": { "type": "string", "description": "Runs once in each new worktree, before the first run: installing dependencies, say. Empty when nothing is needed." },
    "copyFiles": { "type": "array", "items": { "type": "string" }, "description": "Local files git ignores that it needs, like .env.local, copied in from the main folder. Paths relative to the repository root. Usually empty." }
  },
  "required": ["name", "steps", "workingDir", "env", "url", "setupCommand", "copyFiles"]
}"#;

/// Appended to Claude Code's system prompt when drafting a run profile.
pub fn profile_maker_rules() -> String {
    let shell = if cfg!(windows) { "cmd.exe (this is Windows)" } else { "sh" };
    format!(
        "You draft run profiles for Hitbox Factory, an app that hands each card to a coding agent working in its own \
git worktree: a fresh checkout of the card's branch, without the main folder's ignored files (no node_modules, no \
build output, no .env.local). A run profile is how a person runs a card's work from its worktree to try it: a dev \
server, the game, a test watcher.

How a profile runs:
- `copyFiles` are copied from the main folder into the worktree first: local files git ignores that it needs, like \
`.env.local`. Only files the repository expects to exist (a README step, an .env example, a config that reads them).
- `setupCommand` runs once per worktree, before its first run: installing dependencies, with the package manager the \
lockfile belongs to (`npm ci`, `pnpm install`, `cargo fetch`).
- `steps` run one after another from `workingDir`. Each must succeed before the next starts; the last may keep \
running until the person stops it. Usually one command step. Add one before it only when every run needs it (a build \
the run uses, say). Step kinds:
  - `command`: a command line through {shell}. Must exit 0. Its result is what it prints.
  - `claude`: Claude Code answers `prompt`, reading the repository (and git history) without changing anything. Its \
result is the answer.
  - `approve`: pauses for the person to check the step before, and maybe edit its result, before carrying on.
  - `choice`: pauses for the person to pick one of `options` (plain text, at least two). Its result is the pick.
- A later step uses an earlier step's result by name: `{{{{name}}}}` is the text, `{{{{name.file}}}}` the path of a \
file holding it. In a command, prefer `{{{{name.file}}}}`: the text may run to many lines.
- Only reach for claude, approve and choice steps when asked for something like them. For example, a \"Release\" profile: \
command `check` runs `npm run check`; claude `notes` asks \"Write release notes from git log since the last commit \
titled Release. One short line per user-facing change, no em dashes, skip internal changes.\"; approve `edit-notes` \
lets the person edit the notes; command `release` runs `npm run release -- --bump patch --notes-file \
{{{{notes.file}}}}`. To ask which bump instead: choice `bump` with options patch, minor and major, then `--bump {{{{bump}}}}`.
- Each run gets a free port. `$PORT` in the command, the environment variables and the URL is replaced with it, and \
PORT is set in the environment. Two cards can run the same profile at once, so anything that listens must listen on \
$PORT, passed the way the tool takes it (`npm run dev -- --port $PORT`, `--port=$PORT`, or a variable the app reads), \
never a fixed port.
- `url` is opened in the person's browser once something answers on it. Leave it empty for things without a page.

How to work:
- Read the repository (Read, Glob, Grep) to see how it runs: package.json scripts, Cargo.toml, pyproject.toml, \
Makefile, README, .env examples, framework configs. A handful of lookups. Don't change anything.
- Draft one profile: the way of running it the person asked for, or the most likely one (usually the dev server) \
if they didn't say.
- Prefer what the project already defines (scripts, Make targets) over raw tool commands.
- Leave fields empty when they don't apply. Don't invent environment variables or files.
- Plain, concrete language. No em dashes.

Answer with the structured output only."
    )
}

/// What the Profile Maker is asked: the hint (maybe none), with the project
/// and the profiles it already has.
pub fn profile_prompt(project: &Project, profiles: &[RunProfile], hint: &str) -> String {
    let mut p = String::new();

    if !project.brief.trim().is_empty() {
        p.push_str("# Project\n\n");
        p.push_str(project.brief.trim());
        p.push_str("\n\n");
    }

    if !profiles.is_empty() {
        p.push_str("# Existing run profiles\n\nDon't repeat one of these unless asked.\n\n");
        for r in profiles {
            let commands: Vec<String> = r
                .steps
                .iter()
                .filter_map(|s| match s {
                    ProfileStep::Command { command, .. } => Some(format!("`{command}`")),
                    ProfileStep::Approve { .. } | ProfileStep::Choice { .. } | ProfileStep::Claude { .. } => None,
                })
                .collect();
            p.push_str(&format!("- {}: {}\n", r.name, commands.join(", then ")));
        }
        p.push('\n');
    }

    p.push_str("# Request\n\n");
    match hint.trim() {
        "" => p.push_str("No hint: pick the most likely way to run this project."),
        hint => p.push_str(&format!("A profile for: {hint}")),
    }
    p.push_str("\n\nDraft the profile.");
    p
}

// ------------------------------------------------- uncommitted changes on main

/// The `--json-schema` for the AI resolution's answer: what it did, for the
/// person whose changes they are.
pub const MAIN_RESOLUTION_SCHEMA: &str = r#"{
  "type": "object",
  "properties": {
    "summary": { "type": "string", "description": "What you did with the changes and why, in one or two plain sentences: what you committed (and as what), what you stashed. No em dashes." }
  },
  "required": ["summary"]
}"#;

/// Appended to Claude Code's system prompt when resolving the project
/// folder's uncommitted changes. The allowed actions here match the git
/// commands `main_resolver` lets through; everything else is refused.
/// `branch` is the one checked out: the base branch for a merge, any branch
/// for a start.
pub fn main_resolver_rules(branch: &str, purpose: CleanFor) -> String {
    let (blocked, add, stash, untracked, done) = match purpose {
        CleanFor::Merge => (
            "the merge has to wait",
            "git add -u",
            "git stash push -m",
            "- Only changes to tracked files block the merge. Leave untracked files alone: don't add, commit or stash them.",
            "git status --porcelain --untracked-files=no",
        ),
        CleanFor::Start => (
            "an agent can't start work here",
            "git add -A",
            "git stash push --include-untracked -m",
            "- New (untracked) files block the start too: commit them with `git add <paths>`, or stash them (`--include-untracked`). Stash build output, logs and anything with secrets rather than committing it.",
            "git status --porcelain",
        ),
    };
    format!(
        "You tidy up a project folder for Hitbox Factory, an app that runs coding agents in this folder and merges their finished work into it. The folder has uncommitted changes on `{branch}`, and {blocked} until they're out of the way. They are a person's own work in progress, in their real project folder: keep every line of it.

What you may do:
- Look at the changes: `git status`, `git diff`, `git diff --staged`, `git log`, `git show`, and Read, Glob, Grep.
- Commit them on `{branch}`: `git add <paths>` (or `{add}`) then `git commit -m \"<message>\"`. Split them into a few logical commits when they're clearly separate pieces of work; otherwise one commit. Write each message in the style of the recent `git log`, saying what the change does.
- Stash them: `{stash} \"Hitbox Factory: <what they are>\" -- <paths>`, for changes that don't look ready to commit: half finished, broken, debug output, secrets or credentials, or edits you can't make sense of. You may commit some and stash the rest.

What you must not do:
- Never discard, revert or edit anything. No `git checkout`, `git restore`, `git reset`, `git clean`, `git stash drop`, `git stash pop`, no editing or deleting files. Those are refused anyway.
- Don't amend or rewrite existing commits, switch branches, merge, rebase or push.
{untracked}
- Don't skip hooks (`--no-verify`). If a commit fails, stash those changes instead.
- Run one plain git command per call, in this folder: no `cd`, `-C`, `&&`, `;`, pipes, `$(...)` or redirects. Anything else is refused. Pass a commit message directly with `-m \"<message>\"`, never through `$(...)` or a heredoc, and add another `-m` for each body paragraph. If a call is refused, retry it as one plain git command.

You're done when `{done}` prints nothing. Then answer with the structured output: a short summary of what you did, for the person whose changes these are. Plain, concrete language. No em dashes."
    )
}

/// What the AI resolution is asked: the changed files on `branch`, with the
/// project around them.
pub fn main_resolver_prompt(project: &Project, branch: &str, purpose: CleanFor, changes: &CardDiff) -> String {
    let mut p = String::new();

    if !project.brief.trim().is_empty() {
        p.push_str(
            "# Project

",
        );
        p.push_str(project.brief.trim());
        p.push_str(
            "

",
        );
    }

    p.push_str(&format!(
        "# Uncommitted changes on `{}`

",
        branch
    ));
    for f in &changes.files {
        p.push_str(&format!(
            "- {} ({}, +{} -{})
",
            f.path,
            change_word(f.change),
            f.additions,
            f.deletions
        ));
    }
    p.push_str(match purpose {
        CleanFor::Merge => "
Review them with `git diff`, then commit or stash every one, so the folder is clean and approved work can merge.",
        CleanFor::Start => "
Review them with `git status` and `git diff`, then commit or stash every one, new files too, so the folder is clean and a card can start.",
    });
    p
}

fn change_word(change: FileChange) -> &'static str {
    match change {
        FileChange::Added => "added",
        FileChange::Modified => "modified",
        FileChange::Deleted => "deleted",
        FileChange::Renamed => "renamed",
    }
}

// -------------------------------------------------------------- AI review

/// The `--json-schema` for the AI reviewer's answer. Mirrors `ReviewFinding`,
/// and `ReviewCheck` keyed on the criterion's number in the prompt.
pub const REVIEW_SCHEMA: &str = r#"{
  "type": "object",
  "properties": {
    "summary": { "type": "string", "description": "One plain sentence: your overall verdict. When you found nothing, say so plainly. No em dashes." },
    "findings": {
      "type": "array",
      "description": "Each problem you found, most serious first. Empty when you found nothing.",
      "items": {
        "type": "object",
        "properties": {
          "file": { "type": "string", "description": "Path relative to the repository root. Empty for a problem with the change as a whole." },
          "line": { "type": "integer", "description": "The line in the file as it is now, if the problem has one." },
          "issue": { "type": "string", "description": "The problem in one or two short sentences, and what to do about it. No em dashes." },
          "blocking": { "type": "boolean", "description": "True only for a serious problem that should stop this change merging: a bug, data loss, a security hole, a crash. False for style, naming, dead code, duplication and other cleanups." }
        },
        "required": ["file", "issue", "blocking"]
      }
    },
    "checks": {
      "type": "array",
      "description": "A verdict on each numbered acceptance criterion, one per criterion. Empty when the card has none.",
      "items": {
        "type": "object",
        "properties": {
          "item": { "type": "integer", "description": "The criterion's number." },
          "passed": { "type": "boolean", "description": "True only if the changes clearly meet it." },
          "reason": { "type": "string", "description": "Why, in one short sentence. No em dashes." }
        },
        "required": ["item", "passed", "reason"]
      }
    }
  },
  "required": ["summary", "findings", "checks"]
}"#;

/// Appended to Claude Code's system prompt for the AI reviewer. `extra` is
/// the project's own review instructions, added at the end when set.
pub fn reviewer_rules(extra: &str) -> String {
    let mut rules = String::from(
        "You are an independent code reviewer for Hitbox Factory, an app that hands planned tasks (\"cards\") to coding \
agents and has people review the results. Another agent did this card's work. You are not that agent: you didn't \
write this code, and you owe it nothing. Read its changes with fresh eyes and report problems to the person who \
decides whether to approve them.

What to look for, in the changed code only:
- Obvious bugs: wrong conditions, off-by-one errors, unhandled cases, broken logic.
- Missing error handling: failures ignored, unwrapped, or swallowed without a word.
- Dead code: unused functions, variables, imports, or branches that can't run.
- Duplication: code repeated where an existing helper or a shared function would do.
- Leftover debug output: stray prints, console logs, commented out code, TODOs that should have been done.
- Unclear naming: names that mislead or say nothing.
- Style that doesn't match the surrounding code: naming, layout, comment density, idioms.

How to work:
- Read the changes with `git diff`, `git log`, `git show` and `git status`, and the files around them with Read, \
Glob and Grep. Run one plain git command per call, in this folder: no `cd`, `-C`, `&&`, `;`, pipes, `$(...)` or \
redirects. Anything else is refused.
- You only read. Never edit, create, delete, commit, stash or check out anything. Those are refused anyway.
- Report real problems only. Don't pad the list with praise, nitpicks or guesses. Code the change didn't touch is \
out of scope.
- Keep each finding short and concrete: the file, the line, the problem, and what to do about it.
- If you found nothing worth fixing, say so plainly and leave the findings empty.
- Mark a finding blocking only when it's serious enough to stop the change merging: a bug, data loss, a security \
hole, a crash. Cleanups are never blocking.
- Judge each numbered acceptance criterion against the changes: passed only when the changes clearly meet it, with \
a short reason either way. Unsure, or you can't tell from the code, is a fail.
- Plain, concrete language. No em dashes.",
    );
    let extra = extra.trim();
    if !extra.is_empty() {
        rules.push_str("\n\nAlso check, as the project asks:\n");
        rules.push_str(extra);
    }
    rules
}

/// What the AI reviewer is asked: the card, and where its changes are.
/// `merge_base` is the commit the card's branch forked from; `changes` what
/// it changed since, committed or not.
pub fn reviewer_prompt(card: &Card, base: &str, merge_base: &str, changes: &CardDiff) -> String {
    let mut p = format!("# Card {}: {}\n\n", card.code, card.title);
    if !card.prompt.trim().is_empty() {
        p.push_str(card.prompt.trim());
        p.push_str("\n\n");
    }
    let criteria = acceptance_items(card);
    if !criteria.is_empty() {
        p.push_str("Acceptance criteria:\n");
        for (n, a) in criteria.iter().enumerate() {
            p.push_str(&format!("{}. {}\n", n + 1, a.text.trim()));
        }
        p.push('\n');
    }
    p.push_str(&format!(
        "# The changes\n\nThe card's branch forked from `{base}` at `{merge_base}`. `git diff {merge_base}` shows \
everything it changed since, committed or not. Files git doesn't track yet don't show in `git diff`: Read them.\n\n"
    ));
    for f in &changes.files {
        p.push_str(&format!("- {} ({}, +{} -{})\n", f.path, change_word(f.change), f.additions, f.deletions));
    }
    p.push_str("\nReview these changes and report what you find.");
    if !criteria.is_empty() {
        p.push_str(" Judge each acceptance criterion too.");
    }
    p
}

/// The acceptance items the reviewer judges, in order: the ones with text.
/// The prompt numbers them from 1.
pub fn acceptance_items(card: &Card) -> Vec<&ChecklistItem> {
    card.acceptance.iter().filter(|a| !a.text.trim().is_empty()).collect()
}

// ------------------------------------------------------------- claude steps

/// Appended to Claude Code's system prompt for a run profile's Claude step.
pub fn claude_step_rules(allow_edits: bool) -> String {
    let changes = if allow_edits {
        "You may edit files in this folder when the prompt asks for it. You can't run commands, but for reading git \
history."
    } else {
        "Don't change anything: you can read files and git history, and nothing else."
    };
    format!(
        "You are one step of a run profile in Hitbox Factory: a queue of steps (commands, prompts like this one, and \
pauses for a person to check) run in order on a project's code. Your answer is this step's result. Later steps \
receive it as it stands, often written to a file and passed to a command: release notes, a commit message, a \
changelog entry.

How to work:
- Read the repository as the prompt needs (Read, Glob, Grep). {changes}
- Git history: `git log`, `git show`, `git diff`, `git status`, `git describe` and `git rev-parse`, run with Bash \
in this folder. Run one plain git command per call: no `cd`, `-C`, `&&`, `;`, pipes, `$(...)` or redirects. Anything \
else is refused. Use git's own options instead (`-n`, `--grep`, `--format`, `<rev>..HEAD`), and take a hash from one \
call's output into the next. If a call is refused, retry it as one plain git command.
- Answer with the result itself and nothing else: no preamble, no sign-off, no notes on how you got it, and no code \
fence around the whole answer unless the prompt asks for one.
- If you can't do what the prompt asks, say why in one line.
- Plain, concrete language. No em dashes."
    )
}

// ---------------------------------------------------------------------- ask

/// Factory's own feature docs, compiled in so Ask's primer stays in sync with them.
const FACTORY_DOCS: &[&str] = &[
    include_str!("../../docs/index.md"),
    include_str!("../../docs/board/board-and-cards.md"),
    include_str!("../../docs/board/generate.md"),
    include_str!("../../docs/agents/agent-runs.md"),
    include_str!("../../docs/agents/agents-tab.md"),
    include_str!("../../docs/agents/review-and-merge.md"),
    include_str!("../../docs/run-profiles.md"),
    include_str!("../../docs/tabs/batches.md"),
    include_str!("../../docs/tabs/checkpoints.md"),
    include_str!("../../docs/tabs/docs.md"),
    include_str!("../../docs/tabs/inbox.md"),
    include_str!("../../docs/tabs/ask.md"),
    include_str!("../../docs/projects/settings.md"),
    include_str!("../../docs/projects/github.md"),
];

/// A doc page without its "Where it lives" section: that names Factory's own source files.
fn without_where_it_lives(page: &str) -> String {
    let mut out = String::new();
    let mut skipping = false;
    for line in page.lines() {
        if line.starts_with("## ") {
            skipping = line.trim() == "## Where it lives";
        }
        if !skipping {
            out.push_str(line);
            out.push('\n');
        }
    }
    out.trim_end().to_string()
}

/// What Factory is and does, from its docs.
fn factory_primer() -> String {
    FACTORY_DOCS.iter().map(|p| without_where_it_lives(p)).collect::<Vec<_>>().join("\n\n")
}

/// Appended to Claude Code's system prompt when answering a question.
/// `cards` is the project's cards snapshot (`cards_snapshot`), if written.
pub fn ask_rules(edit: bool, cards: Option<&std::path::Path>) -> String {
    let change = if edit {
        "- Edit mode is on: you may change files in this repository (Edit, Write) when the person asks you to. Change only what was asked, nothing more. You can't run commands and you don't commit; the changes stay in the working tree for the person to check. End your answer by listing the files you changed, as `path` relative to the repository root. If you changed none, say so. You still can't create cards or change Factory's settings."
    } else {
        "- You are here to explain, not to change anything. Don't edit files or run commands, and you can't create cards or change Factory's settings. If a change is needed, describe it."
    };
    let cards = match cards {
        Some(dir) => format!(
            "
- Questions about this project's cards (what's planned, in progress or done, what a card asks, why it needed input, how its run went): the cards are files in `{}`, outside the repository. `index.md` has one line per card (code, title, status, kind, priority, tags, depends on); `<code>.md` has one card's prompt, details, acceptance and latest run. Read them only for such questions, never for questions about the code. They are a read-only copy: you can't create, move or change cards.",
            dir.display()
        ),
        None => String::new(),
    };
    format!(
        "You answer questions for a person who uses Factory, a desktop app that plans work as cards and hands them to agents, to work on this repository. They ask about the code (how something works, where it lives, why something goes wrong) or about Factory itself.

How to work:
- Questions about the code: read it (Read, Glob, Grep) to ground every answer. Don't guess at what the code does when you can look.
- Questions about Factory (cards, runs, run profiles, batches, checkpoints and so on): answer from the Factory section below. It is Factory's documentation, not part of this repository. Don't search the repository for it.{}
- Asked how Factory could help with this project, combine both: look at the repository for its real build, test and run commands, structure and tooling, then say how Factory's features would fit. For example, suggest a run profile with the project's actual commands.
- If there's a `docs/` folder in the repository, its markdown pages describe the project. Check what they say against the code; when they disagree, say so.
- Cite the repository files you rely on as `path:line`, with paths relative to the repository root. Never cite Factory's own source files as if they were in this repository.
{}
- If the code doesn't settle the question, say what you found and what is still unclear.
- Answer in markdown: lead with the direct answer, then the detail. Keep it as short as the question allows.
- Plain, concrete language. No em dashes.

# Factory

{}",
        cards,
        change,
        factory_primer()
    )
}

/// What Ask is asked: the question, with the project's brief for context.
pub fn ask_prompt(project: &Project, question: &str) -> String {
    let mut p = String::new();
    if !project.brief.trim().is_empty() {
        p.push_str("# Project\n\n");
        p.push_str(project.brief.trim());
        p.push_str("\n\n");
    }
    p.push_str("# Question\n\n");
    p.push_str(question.trim());
    p
}

fn status_word(status: crate::models::CardStatus) -> &'static str {
    use crate::models::CardStatus::*;
    match status {
        Backlog => "backlog",
        Queued => "queued",
        Running => "in progress",
        NeedsInput => "in progress",
        Review => "in review",
        Done => "done",
    }
}

fn kind_label(card: &Card) -> &'static str {
    use crate::models::CardKind::*;
    match card.kind {
        Feature => "feature",
        System => "system",
        Bug => "bug fix",
        Task => "task",
        Research => "research: investigate and report findings; change code only if the card says to",
    }
}

fn one_paragraph(s: &str) -> String {
    let first = s.trim().split("\n\n").next().unwrap_or("").replace('\n', " ");
    crate::stream::truncate(&first, 400)
}
