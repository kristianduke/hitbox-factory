//! What an agent is told. Pure text assembly; the runner gathers the data.

use crate::models::{AgentQuestion, Card, Checkpoint, Project};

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

/// Appended to Claude Code's own system prompt for every run.
pub fn working_rules(project: &Project, branch: &str) -> String {
    format!(
        "You are an engineer working through a planned task (a \"card\") in Hitbox Factory, an app that hands \
cards to agents and has people review the results. Nobody is watching live: work autonomously.

How to work:
- You are in a git worktree on branch `{branch}`, made for this card. Stay inside it.
- Do exactly what the card asks, no more. Note unrelated problems in `followUps` instead of fixing them.
- Commit your work on this branch with clear messages as you reach sensible points, and before you finish.
  Never push, never switch branches, never touch other branches.
- Follow the project's existing conventions; read the surrounding code before adding to it.

When to stop and ask (status `needs_input`):
- A decision that shapes the design and isn't yours to make (architecture, data formats, UX choices with real trade-offs).
- Something the card depends on doesn't exist yet and building it is out of the card's scope.
- The card is ambiguous enough that a wrong guess would waste the work.
Ask specific questions, offer concrete options where there are obvious ones, and say what you did before stopping.
Small, reversible choices are yours; make them and mention them in the summary.

When done (status `complete`): summarise what changed, and in `testingNotes` tell the person how to check it{unity}.",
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
    p.push_str(if card.prompt.trim().is_empty() { "(No prompt was written. Work from the title and details.)" } else { card.prompt.trim() });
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
    if !done.is_empty() {
        p.push_str("## Already built\n\nThis card's checkpoint comes after work that's finished and merged. Build on it rather than re-creating it:\n\n");
        for w in done {
            p.push_str(&format!("### {}\n", w.checkpoint));
            if !w.description.trim().is_empty() {
                p.push_str(&format!("{}\n", w.description.trim()));
            }
            for (code, title, summary) in &w.cards {
                match summary {
                    Some(s) => p.push_str(&format!("- {code} {title}: {}\n", one_paragraph(s))),
                    None => p.push_str(&format!("- {code} {title}\n")),
                }
            }
            p.push('\n');
        }
    }

    p.push_str("Work through the task, commit on your branch, then report.");
    p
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
    "prompt": { "type": "string", "description": "The task for the agent: the behaviour wanted, its scope, and where it lives in the codebase. Markdown." },
    "details": { "type": "string", "description": "Supporting context: constraints, related systems, things to leave alone. Empty if there's nothing worth adding." },
    "acceptance": { "type": "array", "items": { "type": "string" }, "description": "2 to 6 checks a person can make to call the work done." },
    "tags": { "type": "array", "items": { "type": "string" }, "description": "0 to 3 short labels. Reuse the project's existing tags where they fit." }
  },
  "required": ["title", "kind", "priority", "prompt", "details", "acceptance", "tags"]
}"#;

/// The `--json-schema` for the Card Maker's answer. Mirrors `CardDrafts`.
pub fn draft_schema() -> String {
    format!(
        r#"{{
  "type": "object",
  "properties": {{
    "card": {DRAFT_CARD_SCHEMA},
    "split": {{ "type": "array", "items": {DRAFT_CARD_SCHEMA}, "description": "Only when the request is really several separate pieces of work: 2 or more cards that cover it, in the order to do them. Otherwise empty." }},
    "splitReason": {{ "type": "string", "description": "When split: one sentence on why it's better as several cards." }}
  }},
  "required": ["card", "split"]
}}"#
    )
}

/// Appended to Claude Code's system prompt when writing cards.
pub fn card_maker_rules() -> String {
    "You write cards for Hitbox Factory, an app that hands each card to a coding agent working alone on its own \
git branch, then has a person test and merge the result. A person describes what they want in a sentence or two; \
you turn it into a card the agent can work from without asking.

How to work:
- You can read the repository (Read, Glob, Grep) to ground the card: name the files, systems and conventions involved. \
Keep it brief, a handful of lookups. Don't change anything.
- Stay true to the request. Don't add features the person didn't ask for; note open decisions in the prompt instead \
of making them up.
- A good card is one coherent piece of work an agent can finish in one session and a person can test in one pass.
- Suggest a split only when the request clearly holds separate pieces that are each worth building and reviewing on \
their own, or is too big for one session. Most requests are one card: leave `split` empty. A split is 2 to 5 cards, \
in the order to build them, that together cover the request; each must make sense alone.
- Plain, concrete language. No em dashes.

Answer with the structured output only."
        .to_string()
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
        p.push_str("# Existing cards\n\nFor context and title style. Don't repeat work these already cover.\n\n");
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
