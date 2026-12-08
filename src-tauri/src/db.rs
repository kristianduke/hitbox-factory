//! The app's SQLite database: opening it and keeping its schema current.
//!
//! One file in the app data dir. Migrations are append-only: never edit one
//! that has shipped; add the next. `rusqlite_migration` tracks the applied
//! count in SQLite's `user_version`, so there's no bookkeeping table.

use rusqlite::Connection;
use rusqlite_migration::{Migrations, M};
use std::path::Path;

use crate::error::AppResult;

pub fn migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(
            r#"
        CREATE TABLE projects (
            id               TEXT PRIMARY KEY,
            name             TEXT NOT NULL,
            -- Card code prefix: HB → HB-1, HB-2…
            key              TEXT NOT NULL,
            repo_path        TEXT NOT NULL,
            base_branch      TEXT NOT NULL DEFAULT 'main',
            -- 'subscription' | 'api_key'
            billing          TEXT NOT NULL DEFAULT 'subscription',
            -- 'acceptEdits' (with allowed_tools) | 'auto' | 'bypassPermissions'
            permission_mode  TEXT NOT NULL DEFAULT 'acceptEdits',
            allowed_tools    TEXT NOT NULL DEFAULT '[]',
            default_model    TEXT NOT NULL DEFAULT 'sonnet',
            default_effort   TEXT NOT NULL DEFAULT 'high',
            max_concurrent   INTEGER NOT NULL DEFAULT 2,
            mcp_config_path  TEXT,
            -- Prepended to every prompt: what the project is, conventions, where things live.
            brief            TEXT NOT NULL DEFAULT '',
            budget_usd       REAL,
            active           INTEGER NOT NULL DEFAULT 1,
            next_card_number INTEGER NOT NULL DEFAULT 1,
            created_at       REAL NOT NULL,
            updated_at       REAL NOT NULL
        );

        CREATE TABLE checkpoints (
            id                  TEXT PRIMARY KEY,
            project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            name                TEXT NOT NULL,
            description         TEXT NOT NULL DEFAULT '',
            -- Priority across the whole project: lower runs first.
            sort_order          INTEGER NOT NULL,
            -- The checkpoint that must be complete before this one's cards can start.
            -- NULL = the head of its own chain (an independent queue).
            after_checkpoint_id TEXT REFERENCES checkpoints(id) ON DELETE SET NULL,
            completed_override  INTEGER NOT NULL DEFAULT 0,
            created_at          REAL NOT NULL
        );
        CREATE INDEX checkpoints_project ON checkpoints(project_id, sort_order);

        CREATE TABLE cards (
            id            TEXT PRIMARY KEY,
            project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            number        INTEGER NOT NULL,
            title         TEXT NOT NULL,
            -- 'feature' | 'system' | 'bug' | 'task' | 'research'
            kind          TEXT NOT NULL DEFAULT 'feature',
            -- What the agent is asked to do (markdown).
            prompt        TEXT NOT NULL DEFAULT '',
            -- Supporting context: design notes, references, constraints (markdown).
            details       TEXT NOT NULL DEFAULT '',
            -- JSON: [{ id, text, done }]
            acceptance    TEXT NOT NULL DEFAULT '[]',
            -- JSON: [{ label, tone }]
            tags          TEXT NOT NULL DEFAULT '[]',
            checkpoint_id TEXT REFERENCES checkpoints(id) ON DELETE SET NULL,
            -- NULL = the project's default.
            model         TEXT,
            effort        TEXT,
            budget_usd    REAL,
            -- 'backlog' | 'queued' | 'running' | 'needs_input' | 'review' | 'done'
            status        TEXT NOT NULL DEFAULT 'backlog',
            -- Order within its status column.
            position      INTEGER NOT NULL DEFAULT 0,
            -- Filled in once work starts (milestone 2).
            branch        TEXT,
            worktree_path TEXT,
            session_id    TEXT,
            created_at    REAL NOT NULL,
            updated_at    REAL NOT NULL,
            UNIQUE (project_id, number)
        );
        CREATE INDEX cards_project ON cards(project_id, status, position);

        CREATE TABLE attachments (
            id          TEXT PRIMARY KEY,
            card_id     TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            file_name   TEXT NOT NULL,
            -- Absolute path of our copy, under the app data dir.
            stored_path TEXT NOT NULL,
            -- 'image' | 'document' | 'other'
            kind        TEXT NOT NULL,
            size_bytes  REAL NOT NULL,
            created_at  REAL NOT NULL
        );
        CREATE INDEX attachments_card ON attachments(card_id);
        "#,
        ),
        // Milestone 2: agent runs, their transcripts, the card conversation, settings.
        M::up(
            r#"
        CREATE TABLE runs (
            id                 TEXT PRIMARY KEY,
            card_id            TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            -- 'initial' | 'answer' | 'fix' | 'rebase'
            kind               TEXT NOT NULL,
            -- 'running' | 'complete' | 'needs_input' | 'failed' | 'stopped'
            status             TEXT NOT NULL,
            session_id         TEXT,
            model              TEXT NOT NULL,
            effort             TEXT NOT NULL,
            -- The prompt as sent, for the record.
            prompt             TEXT NOT NULL,
            started_at         REAL NOT NULL,
            ended_at           REAL,
            -- JSON RunUsage / AgentReport, once known.
            usage              TEXT,
            report             TEXT,
            error              TEXT
        );
        CREATE INDEX runs_card ON runs(card_id, started_at);
        CREATE INDEX runs_recent ON runs(started_at);

        CREATE TABLE run_events (
            run_id  TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
            seq     INTEGER NOT NULL,
            at      REAL NOT NULL,
            -- JSON TranscriptItem.
            item    TEXT NOT NULL,
            PRIMARY KEY (run_id, seq)
        );

        CREATE TABLE card_thread (
            id         TEXT PRIMARY KEY,
            card_id    TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            run_id     TEXT REFERENCES runs(id) ON DELETE SET NULL,
            -- 'report' | 'answer' | 'review' | 'system'
            kind       TEXT NOT NULL,
            body       TEXT NOT NULL,
            report     TEXT,
            created_at REAL NOT NULL
        );
        CREATE INDEX card_thread_card ON card_thread(card_id, created_at);

        CREATE TABLE settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        -- A run that was mid-flight when the app last closed can't be resumed
        -- as a live process; the startup sweep marks those runs stopped.
        "#,
        ),
        // The merge commit an approved card became, so its changes stay viewable
        // after its branch and worktree are gone.
        M::up("ALTER TABLE cards ADD COLUMN merged_commit TEXT;"),
        // Push the base branch to `origin` after each approved merge.
        M::up("ALTER TABLE projects ADD COLUMN push_after_merge INTEGER NOT NULL DEFAULT 0;"),
        // 'low' | 'normal' | 'high' | 'urgent'
        M::up("ALTER TABLE cards ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';"),
        // Run profiles: commands that run a card's work from its worktree.
        M::up(
            r#"
        CREATE TABLE run_profiles (
            id            TEXT PRIMARY KEY,
            project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            name          TEXT NOT NULL,
            command       TEXT NOT NULL,
            -- Relative to the repo root (and so to every worktree); '' = the root.
            working_dir   TEXT NOT NULL DEFAULT '',
            -- JSON: [{ key, value }]
            env           TEXT NOT NULL DEFAULT '[]',
            -- Opened once it's up. May use $PORT.
            url           TEXT,
            -- Run once per worktree, before the first run (npm install, say).
            setup_command TEXT,
            -- JSON: ["relative/path"]: local files copied in from the main folder.
            copy_files    TEXT NOT NULL DEFAULT '[]',
            sort_order    INTEGER NOT NULL,
            created_at    REAL NOT NULL,
            updated_at    REAL NOT NULL
        );
        CREATE INDEX run_profiles_project ON run_profiles(project_id, sort_order);

        -- A profile's setup command has run in a card's worktree. Keyed on the
        -- path too: a worktree made again (a re-opened card) starts unset up.
        CREATE TABLE run_profile_setups (
            profile_id    TEXT NOT NULL REFERENCES run_profiles(id) ON DELETE CASCADE,
            card_id       TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            worktree_path TEXT NOT NULL,
            ran_at        REAL NOT NULL,
            PRIMARY KEY (profile_id, card_id)
        );
        "#,
        ),
        // A profile's setup command has run in its project's own folder (the run
        // control in the project bar). Keyed on the path, as above: a project
        // pointed at another folder sets up again.
        M::up(
            r#"
        CREATE TABLE run_profile_main_setups (
            profile_id  TEXT PRIMARY KEY REFERENCES run_profiles(id) ON DELETE CASCADE,
            folder_path TEXT NOT NULL,
            ran_at      REAL NOT NULL
        );
        "#,
        ),
        // Batches: finished cards grouped out of the Done column. A batched card
        // keeps its Done status (checkpoints, gates and prompts still count it);
        // the board just hides it.
        M::up(
            r#"
        CREATE TABLE batches (
            id         TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            name       TEXT NOT NULL,
            notes      TEXT NOT NULL DEFAULT '',
            created_at REAL NOT NULL
        );
        CREATE INDEX batches_project ON batches(project_id, created_at);

        ALTER TABLE cards ADD COLUMN batch_id TEXT REFERENCES batches(id) ON DELETE SET NULL;
        "#,
        ),
        // Card dependencies: a queued card starts only once every card it depends
        // on is Done. Same project only, and never in a loop (store.rs checks).
        M::up(
            r#"
        CREATE TABLE card_dependencies (
            card_id            TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            depends_on_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            PRIMARY KEY (card_id, depends_on_card_id)
        );
        CREATE INDEX card_dependencies_on ON card_dependencies(depends_on_card_id);
        "#,
        ),
        // Run profile steps: an ordered queue in place of the one command. Each
        // profile so far becomes a single command step holding its command.
        M::up(
            r#"
        -- JSON: [{ kind: 'command', name, command } | { kind: 'approve', name }]
        ALTER TABLE run_profiles ADD COLUMN steps TEXT NOT NULL DEFAULT '[]';
        UPDATE run_profiles SET steps = json_array(json_object('kind', 'command', 'name', 'run', 'command', command));
        ALTER TABLE run_profiles DROP COLUMN command;
        "#,
        ),
        // Ask conversations, saved per project, and their turns. A turn is saved
        // once it settles: answered, failed (error) or cancelled (neither).
        M::up(
            r#"
        CREATE TABLE ask_conversations (
            id         TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            -- The first question, cut short.
            title      TEXT NOT NULL,
            -- The Claude Code session the next question resumes.
            session_id TEXT,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );
        CREATE INDEX ask_conversations_project ON ask_conversations(project_id, updated_at);

        CREATE TABLE ask_turns (
            id              TEXT PRIMARY KEY,
            conversation_id TEXT NOT NULL REFERENCES ask_conversations(id) ON DELETE CASCADE,
            question        TEXT NOT NULL,
            answer          TEXT,
            error           TEXT,
            asked_at        REAL NOT NULL
        );
        CREATE INDEX ask_turns_conversation ON ask_turns(conversation_id, asked_at);
        "#,
        ),
        // Worktrees off: agents work in the project folder itself, one at a time.
        M::up("ALTER TABLE projects ADD COLUMN use_worktrees INTEGER NOT NULL DEFAULT 1;"),
        // AI reviews of cards in Review: every one kept, so their cost counts
        // toward spend; the card shows its latest. Plus the person's extra checks.
        M::up(
            r#"
        CREATE TABLE card_reviews (
            id         TEXT PRIMARY KEY,
            card_id    TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            -- 'running' | 'done' | 'failed' | 'cancelled'
            status     TEXT NOT NULL,
            summary    TEXT NOT NULL DEFAULT '',
            -- JSON: [{ file, line, issue }]
            findings   TEXT NOT NULL DEFAULT '[]',
            model      TEXT NOT NULL,
            -- JSON RunUsage, once known.
            usage      TEXT,
            error      TEXT,
            started_at REAL NOT NULL,
            ended_at   REAL
        );
        CREATE INDEX card_reviews_card ON card_reviews(card_id, started_at);

        ALTER TABLE projects ADD COLUMN review_instructions TEXT NOT NULL DEFAULT '';
        "#,
        ),
        // Claude calls that belong to a project but not to a card's run: each
        // one's cost counts toward spend, like runs and reviews.
        M::up(
            r#"
        CREATE TABLE spend_entries (
            id         TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            -- 'card_maker' | 'ask' | 'profile_maker' | 'resolve'
            source     TEXT NOT NULL,
            model      TEXT NOT NULL,
            -- JSON RunUsage.
            usage      TEXT NOT NULL,
            created_at REAL NOT NULL
        );
        CREATE INDEX spend_entries_project ON spend_entries(project_id, created_at);
        "#,
        ),
        // Where a card works: 1 its own worktree, 0 the project folder, NULL
        // the project's Use worktrees setting.
        M::up("ALTER TABLE cards ADD COLUMN use_worktree INTEGER;"),
        // Starred on the Projects screen; favourites list first.
        M::up("ALTER TABLE projects ADD COLUMN favourite INTEGER NOT NULL DEFAULT 0;"),
        // An AI review's verdict per acceptance item, and Auto-reviews: they
        // merge the card when it passes, or say why they didn't.
        M::up(
            r#"
        -- JSON: [{ itemId, text, passed, reason }]
        ALTER TABLE card_reviews ADD COLUMN checks TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE card_reviews ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE card_reviews ADD COLUMN not_merged TEXT;
        "#,
        ),
        // Whether the Card Maker may suggest the project folder as a card's place.
        M::up("ALTER TABLE projects ADD COLUMN card_maker_folder INTEGER NOT NULL DEFAULT 0;"),
        // Auto-review every card that lands in Review. Off: they wait for a person.
        M::up("ALTER TABLE projects ADD COLUMN auto_review INTEGER NOT NULL DEFAULT 0;"),
        // The project keeps its run profiles in its repository, in
        // `.hitbox/run-profiles.json` (profile_store.rs). Off: the app's own only.
        M::up("ALTER TABLE projects ADD COLUMN run_profiles_in_repo INTEGER NOT NULL DEFAULT 0;"),
    ])
}

/// Open (creating if needed) and migrate the database at `path`.
pub fn open(path: &Path) -> AppResult<Connection> {
    let mut conn = Connection::open(path)?;
    configure(&conn)?;
    migrations().to_latest(&mut conn)?;
    Ok(conn)
}

/// An in-memory database with the full schema, for tests.
#[doc(hidden)]
pub fn open_in_memory() -> AppResult<Connection> {
    let mut conn = Connection::open_in_memory()?;
    configure(&conn)?;
    migrations().to_latest(&mut conn)?;
    Ok(conn)
}

fn configure(conn: &Connection) -> AppResult<()> {
    // Foreign keys are off by default in SQLite; the cascades depend on them.
    // WAL keeps the UI's reads from waiting on a long write.
    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")?;
    Ok(())
}
