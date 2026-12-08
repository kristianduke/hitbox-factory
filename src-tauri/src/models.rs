//! The shapes the UI sees. Each derives `specta::Type`, so `src/bindings.ts`
//! is generated from these; never hand-edit the TS side.
//!
//! Timestamps are `f64` milliseconds since the epoch (exact far past any real
//! date), and counts are `i32`: both export as a plain TS `number`. Specta
//! types a bare `f64` as `number | null` (serde writes NaN as null); ours are
//! never NaN, so those fields are pinned to `specta_typescript::Number`.

use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Billing {
    /// The CLI's own login (Pro / Max plan).
    Subscription,
    /// An Anthropic API key from the OS keychain.
    ApiKey,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
pub enum PermissionMode {
    /// Edits are automatic; shell commands only from `allowed_tools`.
    #[serde(rename = "acceptEdits")]
    AcceptEdits,
    /// Claude Code's classifier decides.
    #[serde(rename = "auto")]
    Auto,
    /// No checks at all. Only sensible inside a worktree.
    #[serde(rename = "bypassPermissions")]
    BypassPermissions,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CardKind {
    Feature,
    System,
    Bug,
    Task,
    Research,
}

/// How soon a card should run, relative to the others it waits with.
#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "snake_case")]
pub enum CardPriority {
    Low,
    Normal,
    High,
    Urgent,
}

/// Where a card is in its life. Also its board column.
#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum CardStatus {
    Backlog,
    /// Waiting for a free slot, or for its checkpoint's gate to open.
    Queued,
    Running,
    /// The agent stopped with questions, or the run failed.
    NeedsInput,
    /// The agent says it's done; waiting for a testing pass.
    Review,
    Done,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BadgeTone {
    Neutral,
    Accent,
    Warn,
    Danger,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
pub struct Tag {
    pub label: String,
    #[serde(default)]
    pub tone: Option<BadgeTone>,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub key: String,
    pub repo_path: String,
    pub base_branch: String,
    pub billing: Billing,
    pub permission_mode: PermissionMode,
    pub allowed_tools: Vec<String>,
    pub default_model: String,
    pub default_effort: String,
    pub max_concurrent: i32,
    pub mcp_config_path: Option<String>,
    pub brief: String,
    pub budget_usd: Option<f64>,
    pub active: bool,
    /// Push the base branch to `origin` after each approved merge.
    pub push_after_merge: bool,
    /// Each card gets its own worktree. Off: agents work in `repo_path`
    /// itself, on the card's branch, one at a time.
    pub use_worktrees: bool,
    /// Extra checks for the AI reviewer, appended to its prompt. Empty: none.
    pub review_instructions: String,
    /// Starred on the Projects screen.
    pub favourite: bool,
    /// The Card Maker may suggest the project folder as a card's place.
    /// Off: it only ever drafts cards for the project default.
    pub card_maker_folder: bool,
    /// A card whose run lands in Review is Auto-reviewed straight away: the
    /// AI review, then Approve & merge if it passes. Off: it waits.
    pub auto_review: bool,
    #[specta(type = specta_typescript::Number)]
    pub created_at: f64,
    #[specta(type = specta_typescript::Number)]
    pub updated_at: f64,
}

/// Everything needed to create a project. The rest takes defaults.
#[derive(Deserialize, Type, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NewProject {
    pub name: String,
    pub key: String,
    pub repo_path: String,
    pub base_branch: String,
}

/// A partial update: only the fields present change.
#[derive(Deserialize, Type, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPatch {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub repo_path: Option<String>,
    #[serde(default)]
    pub base_branch: Option<String>,
    #[serde(default)]
    pub billing: Option<Billing>,
    #[serde(default)]
    pub permission_mode: Option<PermissionMode>,
    #[serde(default)]
    pub allowed_tools: Option<Vec<String>>,
    #[serde(default)]
    pub default_model: Option<String>,
    #[serde(default)]
    pub default_effort: Option<String>,
    #[serde(default)]
    pub max_concurrent: Option<i32>,
    /// `Some(None)` clears it.
    #[serde(default, deserialize_with = "nullable")]
    #[specta(optional, type = Option<String>)]
    pub mcp_config_path: Option<Option<String>>,
    #[serde(default)]
    pub brief: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    #[specta(optional, type = Option<f64>)]
    pub budget_usd: Option<Option<f64>>,
    #[serde(default)]
    pub active: Option<bool>,
    #[serde(default)]
    pub push_after_merge: Option<bool>,
    #[serde(default)]
    pub use_worktrees: Option<bool>,
    #[serde(default)]
    pub review_instructions: Option<String>,
    #[serde(default)]
    pub favourite: Option<bool>,
    #[serde(default)]
    pub card_maker_folder: Option<bool>,
    #[serde(default)]
    pub auto_review: Option<bool>,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub description: String,
    pub sort_order: i32,
    pub after_checkpoint_id: Option<String>,
    pub completed_override: bool,
    #[specta(type = specta_typescript::Number)]
    pub created_at: f64,
}

#[derive(Deserialize, Type, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NewCheckpoint {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub after_checkpoint_id: Option<String>,
}

#[derive(Deserialize, Type, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointPatch {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    #[specta(optional, type = Option<String>)]
    pub after_checkpoint_id: Option<Option<String>>,
    #[serde(default)]
    pub completed_override: Option<bool>,
}

/// Finished cards grouped out of the Done column: a release, or just a tidy-up.
#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub notes: String,
    pub card_count: i32,
    #[specta(type = specta_typescript::Number)]
    pub created_at: f64,
}

#[derive(Deserialize, Type, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NewBatch {
    pub name: String,
    #[serde(default)]
    pub notes: Option<String>,
    /// Done cards to put in it straight away.
    #[serde(default)]
    pub card_ids: Vec<String>,
}

#[derive(Deserialize, Type, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BatchPatch {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: String,
    pub project_id: String,
    pub number: i32,
    /// `HB-12`: the project key and the card number.
    pub code: String,
    pub title: String,
    pub kind: CardKind,
    pub priority: CardPriority,
    pub prompt: String,
    pub details: String,
    pub acceptance: Vec<ChecklistItem>,
    pub tags: Vec<Tag>,
    pub checkpoint_id: Option<String>,
    /// Ids of cards in the same project that must be Done before this one starts.
    pub depends_on: Vec<String>,
    /// The batch it was put in, once Done. Batched cards stay Done but leave the board.
    pub batch_id: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    /// Where it works: true its own worktree, false the project folder, None
    /// the project's `use_worktrees`. Fixed once it starts (`worktree_path`).
    pub use_worktree: Option<bool>,
    pub budget_usd: Option<f64>,
    pub status: CardStatus,
    pub position: i32,
    pub branch: Option<String>,
    pub worktree_path: Option<String>,
    pub session_id: Option<String>,
    /// The merge commit on the base branch that brought its work in, once
    /// approved: what Revert undoes.
    pub merged_commit: Option<String>,
    pub attachments: Vec<Attachment>,
    #[specta(type = specta_typescript::Number)]
    pub created_at: f64,
    #[specta(type = specta_typescript::Number)]
    pub updated_at: f64,
}

#[derive(Deserialize, Type, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NewCard {
    pub title: String,
    #[serde(default)]
    pub kind: Option<CardKind>,
    /// Defaults to Normal.
    #[serde(default)]
    pub priority: Option<CardPriority>,
    #[serde(default)]
    pub prompt: Option<String>,
    #[serde(default)]
    pub details: Option<String>,
    #[serde(default)]
    pub acceptance: Option<Vec<ChecklistItem>>,
    #[serde(default)]
    pub tags: Option<Vec<Tag>>,
    #[serde(default)]
    pub checkpoint_id: Option<String>,
    /// Card ids this one waits on.
    #[serde(default)]
    pub depends_on: Option<Vec<String>>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    /// None follows the project's `use_worktrees`.
    #[serde(default)]
    pub use_worktree: Option<bool>,
    #[serde(default)]
    pub budget_usd: Option<f64>,
    /// Defaults to Backlog.
    #[serde(default)]
    pub status: Option<CardStatus>,
}

#[derive(Deserialize, Type, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct CardPatch {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub kind: Option<CardKind>,
    #[serde(default)]
    pub priority: Option<CardPriority>,
    #[serde(default)]
    pub prompt: Option<String>,
    #[serde(default)]
    pub details: Option<String>,
    #[serde(default)]
    pub acceptance: Option<Vec<ChecklistItem>>,
    #[serde(default)]
    pub tags: Option<Vec<Tag>>,
    #[serde(default, deserialize_with = "nullable")]
    #[specta(optional, type = Option<String>)]
    pub checkpoint_id: Option<Option<String>>,
    /// Replaces the whole list.
    #[serde(default)]
    pub depends_on: Option<Vec<String>>,
    #[serde(default, deserialize_with = "nullable")]
    #[specta(optional, type = Option<String>)]
    pub model: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    #[specta(optional, type = Option<String>)]
    pub effort: Option<Option<String>>,
    /// Refused once the card has started.
    #[serde(default, deserialize_with = "nullable")]
    #[specta(optional, type = Option<bool>)]
    pub use_worktree: Option<Option<bool>>,
    #[serde(default, deserialize_with = "nullable")]
    #[specta(optional, type = Option<f64>)]
    pub budget_usd: Option<Option<f64>>,
}

/// A card the Card Maker wrote from a person's request; not saved yet.
#[derive(Serialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DraftCard {
    pub title: String,
    pub kind: CardKind,
    pub priority: CardPriority,
    /// "sonnet", "opus" or "haiku"; None keeps the project default.
    pub model: Option<String>,
    /// Where it works, only when it differs from the project's default
    /// (true its own worktree, false the project folder); None keeps the default.
    pub use_worktree: Option<bool>,
    pub prompt: String,
    pub details: String,
    pub acceptance: Vec<String>,
    pub tags: Vec<String>,
    /// Existing cards it waits on.
    pub depends_on: Vec<DraftDependency>,
    /// Earlier cards of the same split it waits on, by position in the split (from 0).
    pub depends_on_split: Vec<i32>,
}

/// An existing card a draft waits on.
#[derive(Serialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DraftDependency {
    pub id: String,
    /// `HB-12`.
    pub code: String,
}

/// A saved Ask conversation, listed in the Ask tab's side panel.
#[derive(Serialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AskConversation {
    pub id: String,
    pub project_id: String,
    /// The first question, cut short.
    pub title: String,
    #[specta(type = specta_typescript::Number)]
    pub created_at: f64,
    /// When a question was last asked in it.
    #[specta(type = specta_typescript::Number)]
    pub updated_at: f64,
}

/// One question in an Ask conversation and what came of it: an answer, an
/// error, or neither when it was cancelled.
#[derive(Serialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AskTurn {
    pub id: String,
    pub question: String,
    pub answer: Option<String>,
    pub error: Option<String>,
    #[specta(type = specta_typescript::Number)]
    pub asked_at: f64,
}

/// What the Card Maker came back with: the request as one card, and, when it
/// thinks the request is really several pieces of work, those pieces.
#[derive(Serialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CardDrafts {
    pub card: DraftCard,
    /// Two or more cards, in the order to do them; empty when one card fits.
    pub split: Vec<DraftCard>,
    pub split_reason: Option<String>,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AttachmentKind {
    Image,
    Document,
    Other,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub card_id: String,
    pub file_name: String,
    pub stored_path: String,
    pub kind: AttachmentKind,
    #[specta(type = specta_typescript::Number)]
    pub size_bytes: f64,
    #[specta(type = specta_typescript::Number)]
    pub created_at: f64,
}

/// What a git repo looks like to the project form.
#[derive(Serialize, Type, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub path: String,
    pub branches: Vec<String>,
    pub current_branch: Option<String>,
    /// A `ProjectSettings` folder at the root: set up Unity defaults.
    pub is_unity: bool,
}

/// Distinguishes "field absent" (outer None: leave alone) from "field is
/// null" (Some(None): clear it) when deserialising a patch.
fn nullable<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

/// Card counts per status, for a project's tile.
#[derive(Serialize, Type, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StatusCounts {
    pub backlog: i32,
    pub queued: i32,
    pub running: i32,
    pub needs_input: i32,
    pub review: i32,
    pub done: i32,
}

#[derive(Serialize, Type, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub project_id: String,
    pub counts: StatusCounts,
    /// The newest card or run change, or the project's own `updated_at` if none is newer.
    #[specta(type = specta_typescript::Number)]
    pub last_activity: f64,
    /// Read from the repository folder each time; `None` if unrecognised or the folder is gone.
    pub project_type: Option<crate::project_type::ProjectType>,
}

// ------------------------------------------------------------------ runs

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RunKind {
    /// The first run on a card: the full card prompt.
    Initial,
    /// Resumed with answers to the agent's questions.
    Answer,
    /// Resumed with issues from a testing pass.
    Fix,
    /// Resumed to rebase onto the base branch after a merge conflict.
    Rebase,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    Running,
    /// The agent reported its work done.
    Complete,
    /// The agent stopped with questions.
    NeedsInput,
    /// The CLI reported an error (budget, API, max turns) or crashed.
    Failed,
    /// Stopped by a person.
    Stopped,
}

/// What a run cost and used, from the CLI's final `result`.
#[derive(Serialize, Deserialize, Type, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunUsage {
    #[specta(type = specta_typescript::Number)]
    pub cost_usd: f64,
    pub input_tokens: i32,
    pub output_tokens: i32,
    pub cache_read_tokens: i32,
    pub cache_write_tokens: i32,
    pub num_turns: i32,
    #[specta(type = specta_typescript::Number)]
    pub duration_ms: f64,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
pub struct AgentQuestion {
    pub question: String,
    pub options: Vec<String>,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ReportStatus {
    Complete,
    NeedsInput,
}

/// The agent's structured final report (the `--json-schema` output).
///
/// Every field is always present: the stream parser fills in what an agent
/// left out (see `stream::normalise_report`), so the type has one shape both
/// ways and the frontend gets a single TS type.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentReport {
    pub status: ReportStatus,
    pub summary: String,
    pub questions: Vec<AgentQuestion>,
    /// What a person should check in a testing pass.
    pub testing_notes: Option<String>,
    /// Work it noticed but left alone.
    pub follow_ups: Vec<String>,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub card_id: String,
    pub project_id: String,
    /// Denormalised for lists that span projects (the Agents screen).
    pub card_code: String,
    pub card_title: String,
    pub kind: RunKind,
    pub status: RunStatus,
    pub session_id: Option<String>,
    pub model: String,
    pub effort: String,
    #[specta(type = specta_typescript::Number)]
    pub started_at: f64,
    pub ended_at: Option<f64>,
    pub usage: Option<RunUsage>,
    pub report: Option<AgentReport>,
    /// Why it failed or stopped, in words.
    pub error: Option<String>,
}

/// What Start now did: started an agent, or queued the card because the
/// project or the app was at its agent limit, another card holds the project
/// folder, or cards it depends on aren't Done yet.
#[derive(Serialize, Type, Clone, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum StartOutcome {
    Started {
        run: Run,
    },
    Queued {
        /// Codes of the unfinished cards it waits on; empty when it's the agent limit.
        #[serde(rename = "waitingOn")]
        waiting_on: Vec<String>,
        /// Code of the card holding the project folder (no worktrees), when that's why.
        holder: Option<String>,
    },
}

/// A usage window from the CLI's rate-limit events (subscription plans).
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    /// 0–1.
    #[specta(type = specta_typescript::Number)]
    pub utilization: f64,
    /// Epoch seconds.
    #[specta(type = specta_typescript::Number)]
    pub resets_at: f64,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RateLimit {
    pub status: String,
    pub five_hour: Option<UsageWindow>,
    pub seven_day: Option<UsageWindow>,
}

/// One rendered step of a run's transcript. Parsed from the CLI's
/// stream-json by `stream.rs`; stored, replayed, and streamed to the UI.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum TranscriptItem {
    Started {
        session_id: String,
        model: String,
        cwd: String,
    },
    /// What the agent says.
    Text {
        text: String,
    },
    ToolUse {
        id: String,
        name: String,
        /// One line for the collapsed row: `Edit Assets/Player.cs`, `Bash: dotnet test`.
        summary: String,
        /// The full input, pretty JSON.
        input: String,
    },
    ToolResult {
        tool_use_id: String,
        /// Truncated: transcripts aren't the place for whole files.
        content: String,
        is_error: bool,
    },
    /// A message we (the person, via the app) sent into the run.
    UserMessage {
        text: String,
    },
    RateLimit {
        limit: RateLimit,
    },
    Finished {
        /// The CLI's result subtype: `success`, `error_max_budget_usd`, …
        outcome: String,
        is_error: bool,
        usage: RunUsage,
        report: Option<AgentReport>,
        errors: Vec<String>,
        /// Tool calls the permission profile refused.
        permission_denials: Vec<String>,
    },
    /// The process said something on stderr, or ended oddly.
    Notice {
        text: String,
        is_error: bool,
    },
}

#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RunEventRecord {
    pub run_id: String,
    pub seq: i32,
    #[specta(type = specta_typescript::Number)]
    pub at: f64,
    pub item: TranscriptItem,
}

// ---------------------------------------------------------------- threads

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ThreadKind {
    /// The agent's report: summary, questions, testing notes.
    Report,
    /// A person's answers to the agent's questions.
    Answer,
    /// Issues from a testing pass, sent back for a fix.
    Review,
    /// The app itself: run failed, stopped, merged…
    System,
}

/// The card's conversation: what agents reported and what people replied.
#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ThreadEntry {
    pub id: String,
    pub card_id: String,
    pub run_id: Option<String>,
    pub kind: ThreadKind,
    pub body: String,
    pub report: Option<AgentReport>,
    #[specta(type = specta_typescript::Number)]
    pub created_at: f64,
}

/// A card waiting on a person, for the Inbox.
#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AttentionCard {
    pub card: Card,
    /// In Needs input, what put it there: the agent's report with its
    /// questions, or the app's note on why the run ended.
    pub waiting: Option<ThreadEntry>,
}

/// App-wide settings.
#[derive(Serialize, Deserialize, Type, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// Path to the `claude` executable; empty = find it on PATH.
    pub claude_path: String,
    /// Agents across all projects at once.
    pub max_concurrent: i32,
    /// Closing the window hides it to the tray; agents keep running.
    pub close_to_tray: bool,
    /// Play a sound when a card reaches Review.
    pub sound_on_review: bool,
    /// Play a sound when a card needs input.
    pub sound_on_input: bool,
}

#[derive(Deserialize, Type, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    #[serde(default)]
    pub claude_path: Option<String>,
    #[serde(default)]
    pub max_concurrent: Option<i32>,
    #[serde(default)]
    pub close_to_tray: Option<bool>,
    #[serde(default)]
    pub sound_on_review: Option<bool>,
    #[serde(default)]
    pub sound_on_input: Option<bool>,
}

/// Which attention sound.
#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SoundKind {
    Review,
    Input,
}

// ----------------------------------------------------------------- events

/// A transcript step, live. The frontend appends it to the run's transcript.
#[derive(Serialize, Deserialize, Type, Clone, Debug, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct RunEvent {
    pub run_id: String,
    pub card_id: String,
    pub project_id: String,
    pub record: RunEventRecord,
}

/// Something about a card or its runs changed; refetch.
#[derive(Serialize, Deserialize, Type, Clone, Debug, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct CardChanged {
    pub project_id: String,
    pub card_id: String,
}

/// The latest plan usage, from any run.
#[derive(Serialize, Deserialize, Type, Clone, Debug, tauri_specta::Event)]
pub struct RateLimitChanged(pub RateLimit);

#[derive(Serialize, Type, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BulkMoveResult {
    pub moved: i32,
    /// Cards that can't make that move by hand (running, say).
    pub skipped: i32,
}

// ------------------------------------------------------------------ diffs

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FileChange {
    Added,
    Modified,
    Deleted,
    Renamed,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DiffLineKind {
    Context,
    Added,
    Removed,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: DiffLineKind,
    pub old_line: Option<i32>,
    pub new_line: Option<i32>,
    pub text: String,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    /// `@@ -12,7 +12,9 @@ void Update()`
    pub header: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    /// For renames: where it came from.
    pub old_path: Option<String>,
    pub change: FileChange,
    pub additions: i32,
    pub deletions: i32,
    pub binary: bool,
    /// Lines were cut to keep the view responsive; counts are still exact.
    pub truncated: bool,
    pub hunks: Vec<DiffHunk>,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiffCommit {
    pub sha: String,
    pub subject: String,
    pub author: String,
    /// Epoch milliseconds.
    #[specta(type = specta_typescript::Number)]
    pub at: f64,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DiffSource {
    /// Work in progress: the card's worktree against where its branch left the base.
    Worktree,
    /// Approved: the merge commit it became.
    Merged,
    /// Uncommitted changes in the project folder (the main checkout).
    Main,
    /// Nothing to show: never started, or merged before diffs were recorded.
    None,
}

/// Everything an agent changed on a card.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CardDiff {
    pub source: DiffSource,
    pub base: String,
    pub branch: Option<String>,
    pub commits: Vec<DiffCommit>,
    pub files: Vec<FileDiff>,
    pub additions: i32,
    pub deletions: i32,
    /// The worktree has changes not yet committed (included in `files`).
    pub uncommitted: bool,
}

/// What the project folder is being cleared for, which decides what counts
/// as in the way.
#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CleanFor {
    /// Approving or reverting: on the base branch, tracked changes only
    /// (untracked files don't trouble a merge).
    Merge,
    /// Starting a card in the project folder: on whatever branch is checked out,
    /// untracked files included (the agent must never start on them).
    Start,
}

/// What the AI resolution did with the project folder's uncommitted changes.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MainResolution {
    /// The agent's own account, in a sentence or two.
    pub summary: String,
    /// Commits it made on the checked out branch, newest first.
    pub commits: Vec<DiffCommit>,
    /// It set changes aside on the stash.
    pub stashed: bool,
    /// What's still uncommitted afterwards; no files: clean.
    pub left: CardDiff,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ReviewStatus {
    Running,
    Done,
    /// The reviewer errored, or the app closed while it ran.
    Failed,
    Cancelled,
}

/// One problem the AI reviewer found in a card's changes.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFinding {
    /// Relative to the repository root. Empty for a finding about the whole change.
    pub file: String,
    pub line: Option<i32>,
    pub issue: String,
    /// Serious enough to stop an Auto-review merging: a bug, data loss, a
    /// security hole. Cleanups (style, dead code) aren't.
    #[serde(default)]
    pub blocking: bool,
}

/// The AI reviewer's verdict on one of the card's acceptance items.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCheck {
    /// The `ChecklistItem` it judges.
    pub item_id: String,
    /// The item's text when it was judged.
    pub text: String,
    pub passed: bool,
    pub reason: String,
}

/// An AI review of a card's changes: advice for the person reviewing. A plain
/// review never gates approving; an Auto-review approves when it passes.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CardReview {
    pub id: String,
    pub card_id: String,
    pub status: ReviewStatus,
    /// The reviewer's one-line verdict.
    pub summary: String,
    /// Empty when done: nothing found.
    pub findings: Vec<ReviewFinding>,
    /// A verdict per acceptance item, in the card's order. Empty for a card
    /// without any, or a review that didn't finish.
    pub checks: Vec<ReviewCheck>,
    /// An Auto-review: it approves and merges the card when it passes.
    pub auto: bool,
    /// Why an Auto-review didn't merge, as a short line. None for a plain
    /// review, or one that passed.
    pub not_merged: Option<String>,
    pub model: String,
    pub usage: Option<RunUsage>,
    pub error: Option<String>,
    #[specta(type = specta_typescript::Number)]
    pub started_at: f64,
    pub ended_at: Option<f64>,
}

/// What an Auto-review did with the card once the review was in.
#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AutoReviewOutcome {
    /// Everything passed: approved, merged and Done.
    Merged,
    /// Everything passed, but the merge conflicted: the agent is rebasing,
    /// as after Approve & merge.
    Rebasing,
    /// It stays in Review: see the review's `not_merged`.
    NotMerged,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutoReview {
    pub review: CardReview,
    pub outcome: AutoReviewOutcome,
}

/// A step the AI resolution is taking (`Bash: git commit -m …`), as it goes.
#[derive(Serialize, Deserialize, Type, Clone, Debug, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct MainResolutionStep {
    pub request_id: String,
    pub step: String,
}

// ------------------------------------------------------------ run profiles

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq, Default)]
pub struct EnvVar {
    pub key: String,
    pub value: String,
}

/// One thing a run profile does. Steps run in order, each once the one
/// before has finished well. Each kind carries its own settings; `name` is
/// unique within the profile, so steps can be referred to by it: `{{name}}`
/// in a later step's command, environment or prompt is its result, and
/// `{{name.file}}` the path of a file holding it.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum ProfileStep {
    /// A shell command in the profile's working folder, with its environment
    /// and `$PORT`. Must exit 0 for the next step to start; the last may keep
    /// running (a dev server). Its result is what it printed (stdout).
    Command { name: String, command: String },
    /// Pause until a person has looked at the previous step's output and
    /// chosen Continue or Cancel. They may edit the previous step's result
    /// first.
    Approve { name: String },
    /// Pause until a person has picked one of `options` (plain text, at
    /// least two, no repeats). Its result is the picked option.
    Choice { name: String, options: Vec<String> },
    /// Headless Claude Code in the run's folder, answering `prompt`. Its
    /// result is the answer. Reads only, unless `allow_edits`.
    Claude {
        name: String,
        prompt: String,
        /// `sonnet` or `opus`.
        model: String,
        /// At most this much, and never more than the project's budget has left.
        budget_usd: Option<f64>,
        /// May edit files (never run commands).
        allow_edits: bool,
    },
}

impl ProfileStep {
    pub fn name(&self) -> &str {
        match self {
            ProfileStep::Command { name, .. }
            | ProfileStep::Approve { name }
            | ProfileStep::Choice { name, .. }
            | ProfileStep::Claude { name, .. } => name,
        }
    }

    /// A single command step: what every profile was before steps.
    pub fn command(command: impl Into<String>) -> Self {
        ProfileStep::Command { name: "run".into(), command: command.into() }
    }
}

/// A way to run a card's work from its worktree: a dev server, the game, a
/// test watcher. Each run gets a free port as `$PORT`.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunProfile {
    pub id: String,
    pub project_id: String,
    pub name: String,
    /// In order; at least one.
    pub steps: Vec<ProfileStep>,
    /// Relative to the repo root; empty = the root.
    pub working_dir: String,
    pub env: Vec<EnvVar>,
    /// Opened once something answers on it. `$PORT` is filled in.
    pub url: Option<String>,
    /// Run once per worktree, before its first run (`npm install`, say).
    pub setup_command: Option<String>,
    /// Local files (relative paths) copied in from the main folder: `.env.local`.
    pub copy_files: Vec<String>,
    pub sort_order: i32,
    #[specta(type = specta_typescript::Number)]
    pub created_at: f64,
    #[specta(type = specta_typescript::Number)]
    pub updated_at: f64,
}

/// A whole profile, as the editor sends it: create and update both replace
/// every field. Also the Profile Maker's draft, before anyone saves it.
#[derive(Serialize, Deserialize, Type, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunProfileInput {
    pub name: String,
    pub steps: Vec<ProfileStep>,
    #[serde(default)]
    pub working_dir: String,
    #[serde(default)]
    pub env: Vec<EnvVar>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub setup_command: Option<String>,
    #[serde(default)]
    pub copy_files: Vec<String>,
}

/// A project's run profiles file in its repository, and how it stands
/// against the app's profiles.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunProfilesFile {
    /// From the repository root: `.hitbox/run-profiles.json`.
    pub path: String,
    /// The project keeps its profiles in the file: it's read whenever they're
    /// listed, and every edit is written to it. Off: the app's own only.
    pub in_repo: bool,
    /// The file is in the project folder.
    pub exists: bool,
    /// How many profiles it holds, when it loads.
    pub count: Option<u32>,
    /// Why it doesn't load: the first problem, naming the profile.
    pub error: Option<String>,
    /// It holds exactly the app's profiles, in the same order.
    pub in_sync: bool,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProfileRunStatus {
    /// Running the setup command first.
    SettingUp,
    Running,
    /// Paused at an approve step, for Continue or Cancel, or a choice step,
    /// for an option or Cancel.
    AwaitingApproval,
    /// Ended on its own.
    Exited,
    /// Stopped by a person, or the app closing.
    Stopped,
    /// Cancelled at an approve or choice step.
    Cancelled,
    /// Couldn't start, or its setup or a step before the last failed.
    Failed,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StepStatus {
    /// Not reached yet.
    Waiting,
    Running,
    /// An approve step, waiting for Continue or Cancel; or a choice step,
    /// waiting for an option or Cancel.
    AwaitingApproval,
    /// Exited 0, approved, or picked.
    Done,
    /// Exited non-zero, or couldn't start.
    Failed,
    /// Never reached: a step before it failed, or the run was stopped.
    Skipped,
    /// Under way when the run was stopped.
    Stopped,
    /// An approve or choice step someone cancelled.
    Cancelled,
}

/// One step of a run, as it goes.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StepRun {
    pub step: ProfileStep,
    pub status: StepStatus,
    /// A command step's, once it has exited.
    pub exit_code: Option<i32>,
    /// Once it has finished: what a command printed, Claude's answer, or the option picked; as
    /// edited at an approve step after it.
    pub result: Option<String>,
    /// A Claude step's, when known.
    pub cost_usd: Option<f64>,
}

/// A profile running (or recently run) in a card's worktree, or in its
/// project's own folder. Lives in memory only: processes don't outlive the
/// app, so neither does this.
#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileRun {
    pub id: String,
    pub profile_id: String,
    pub profile_name: String,
    pub project_id: String,
    /// The card whose worktree it runs in; none in the project's own folder.
    pub card_id: Option<String>,
    pub card_code: Option<String>,
    /// `$PORT` in its command, environment and URL.
    pub port: i32,
    /// The profile's URL with the port filled in.
    pub url: Option<String>,
    /// Something answers on the URL.
    pub ready: bool,
    pub status: ProfileRunStatus,
    /// The profile's steps, in order, with how far each got.
    pub steps: Vec<StepRun>,
    /// The last command step's, once it has exited.
    pub exit_code: Option<i32>,
    /// Why it failed, in words.
    pub error: Option<String>,
    #[specta(type = specta_typescript::Number)]
    pub started_at: f64,
    pub ended_at: Option<f64>,
}

#[derive(Serialize, Deserialize, Type, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OutputStream {
    Stdout,
    Stderr,
    /// The app itself: files copied, setup starting, the exit code.
    System,
}

#[derive(Serialize, Deserialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OutputLine {
    pub seq: i32,
    pub stream: OutputStream,
    pub text: String,
    /// The step it belongs to (an index into the run's steps); none for the
    /// files and setup before them.
    pub step: Option<i32>,
}

/// A line of a profile run's output, live.
#[derive(Serialize, Deserialize, Type, Clone, Debug, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct ProfileOutput {
    pub run_id: String,
    pub card_id: Option<String>,
    pub line: OutputLine,
}

/// A profile run started, came up, or ended.
#[derive(Serialize, Deserialize, Type, Clone, Debug, tauri_specta::Event)]
pub struct ProfileRunChanged(pub ProfileRun);

/// One run's usage, for the Usage screen. The frontend aggregates (by day in
/// the viewer's own time zone, by project, card, model).
#[derive(Serialize, Type, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageRecord {
    pub run_id: String,
    pub project_id: String,
    pub card_id: String,
    pub card_code: String,
    pub card_title: String,
    pub model: String,
    pub status: RunStatus,
    #[specta(type = specta_typescript::Number)]
    pub started_at: f64,
    #[specta(type = specta_typescript::Number)]
    pub cost_usd: f64,
    /// Everything sent: fresh input plus cache reads and writes.
    pub input_tokens: i32,
    pub output_tokens: i32,
}
