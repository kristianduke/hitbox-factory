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
