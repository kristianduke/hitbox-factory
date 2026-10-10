//! Claude Code's `--output-format stream-json`, line by line, into
//! `TranscriptItem`s.
//!
//! Shapes confirmed against real recordings (see `fixtures/stream-json/`):
//! - `system/init` carries the session id, resolved model and cwd.
//! - `assistant` events carry one content block each (thinking, text,
//!   tool_use); several share a message id, and each repeats that message's
//!   usage, so usage is never summed from here; only taken from `result`.
//! - `user` events carry tool results, plus the CLI's own
//!   `[structured-output-enforce]` nudge, which isn't ours to show.
//! - The `--json-schema` report arrives as a `StructuredOutput` tool call and
//!   again, parsed, as `result.structured_output`; the transcript shows it once,
//!   in `Finished`.
//! - `rate_limit_event` reports subscription usage windows.

use serde_json::Value;
use std::collections::HashSet;

use crate::models::{AgentReport, RateLimit, RunUsage, TranscriptItem, UsageWindow};

/// Tool results longer than this are cut: enough to read, not a whole file.
const MAX_RESULT_CHARS: usize = 4000;
const STRUCTURED_TOOL: &str = "StructuredOutput";

#[derive(Default)]
pub struct StreamParser {
    /// Paths in summaries are shown relative to this (the worktree).
    cwd: Option<String>,
    /// tool_use ids of the report call, whose results we hide.
    structured_ids: HashSet<String>,
}

impl StreamParser {
    pub fn new() -> Self {
        Self::default()
    }

    /// Parse one stdout line. Most lines become zero or one item; an
    /// unparseable one becomes a notice rather than being dropped silently.
    pub fn parse_line(&mut self, line: &str) -> Vec<TranscriptItem> {
        let line = line.trim();
        if line.is_empty() {
            return vec![];
        }
        let Ok(event) = serde_json::from_str::<Value>(line) else {
            return vec![TranscriptItem::Notice { text: truncate(line, 500), is_error: false }];
        };
        match event["type"].as_str().unwrap_or_default() {
            "system" if event["subtype"] == "init" => {
                self.cwd = event["cwd"].as_str().map(str::to_string);
                vec![TranscriptItem::Started {
                    session_id: str_of(&event["session_id"]),
                    model: str_of(&event["model"]),
                    cwd: str_of(&event["cwd"]),
                }]
            }
            "assistant" => blocks(&event).filter_map(|b| self.assistant_block(b)).collect(),
            "user" => blocks(&event).filter_map(|b| self.user_block(b)).collect(),
            "rate_limit_event" => rate_limit(&event["rate_limit_info"])
                .map(|limit| vec![TranscriptItem::RateLimit { limit }])
                .unwrap_or_default(),
            "result" => vec![finished(&event)],
            _ => vec![],
        }
    }

    fn assistant_block(&mut self, b: &Value) -> Option<TranscriptItem> {
        match b["type"].as_str()? {
            "text" => {
                let text = b["text"].as_str()?.trim();
                (!text.is_empty()).then(|| TranscriptItem::Text { text: text.to_string() })
            }
            "tool_use" => {
                let id = str_of(&b["id"]);
                let name = str_of(&b["name"]);
                if name == STRUCTURED_TOOL {
                    self.structured_ids.insert(id);
                    return None;
                }
                let input = &b["input"];
                Some(TranscriptItem::ToolUse {
                    summary: self.summarise(&name, input),
                    input: serde_json::to_string_pretty(input).unwrap_or_default(),
                    id,
                    name,
                })
            }
            // Thinking blocks arrive redacted (empty text + signature): nothing to show.
            _ => None,
        }
    }

    fn user_block(&mut self, b: &Value) -> Option<TranscriptItem> {
        match b["type"].as_str()? {
            "tool_result" => {
                let tool_use_id = str_of(&b["tool_use_id"]);
                if self.structured_ids.contains(&tool_use_id) {
                    return None;
                }
                Some(TranscriptItem::ToolResult {
                    tool_use_id,
                    content: truncate(&result_text(&b["content"]), MAX_RESULT_CHARS),
                    is_error: b["is_error"].as_bool().unwrap_or(false),
                })
            }
            // The CLI's own nudges ("[structured-output-enforce] …"); messages
            // we send are recorded by the runner when it sends them.
            _ => None,
        }
    }

    /// One line for a tool call's collapsed row.
    fn summarise(&self, name: &str, input: &Value) -> String {
        let s = |k: &str| input[k].as_str().unwrap_or_default();
        let path = |k: &str| self.relative(s(k));
        let text = match name {
            "Read" | "Write" | "Edit" | "MultiEdit" => format!("{name} {}", path("file_path")),
            "NotebookEdit" => format!("{name} {}", path("notebook_path")),
            "Bash" | "PowerShell" => format!("{name}: {}", first_line(s("command"))),
            "Glob" => format!("Glob {}", s("pattern")),
            "Grep" => match s("path") {
                "" => format!("Grep \"{}\"", s("pattern")),
                p => format!("Grep \"{}\" in {}", s("pattern"), self.relative(p)),
            },
            "WebFetch" => format!("Fetch {}", s("url")),
            "WebSearch" => format!("Search \"{}\"", s("query")),
            "Task" | "Agent" => format!("Subagent: {}", s("description")),
            "TodoWrite" => "Update the to-do list".to_string(),
            n if n.starts_with("mcp__") => {
                // mcp__unity-editor__create_gameobject → unity-editor: create_gameobject
                let mut parts = n.splitn(3, "__").skip(1);
                format!("{}: {}", parts.next().unwrap_or(""), parts.next().unwrap_or(""))
            }
            n => n.to_string(),
        };
        truncate(&text, 160)
    }

    fn relative(&self, path: &str) -> String {
        let Some(cwd) = &self.cwd else { return path.to_string() };
        let norm = |p: &str| p.replace('\\', "/");
        let (p, c) = (norm(path), norm(cwd));
        p.strip_prefix(&c)
            .map(|rest| rest.trim_start_matches('/').to_string())
            .filter(|rest| !rest.is_empty())
            .unwrap_or(p)
    }
}

/// What a `result` event says the call cost and used.
pub fn usage_of(e: &Value) -> RunUsage {
    let u = &e["usage"];
    let n = |v: &Value| v.as_u64().unwrap_or(0).min(i32::MAX as u64) as i32;
    RunUsage {
        cost_usd: e["total_cost_usd"].as_f64().unwrap_or(0.0),
        input_tokens: n(&u["input_tokens"]),
        output_tokens: n(&u["output_tokens"]),
        cache_read_tokens: n(&u["cache_read_input_tokens"]),
        cache_write_tokens: n(&u["cache_creation_input_tokens"]),
        num_turns: n(&e["num_turns"]),
        duration_ms: e["duration_ms"].as_f64().unwrap_or(0.0),
    }
}

fn finished(e: &Value) -> TranscriptItem {
    TranscriptItem::Finished {
        outcome: str_of(&e["subtype"]),
        is_error: e["is_error"].as_bool().unwrap_or(false),
        usage: usage_of(e),
        report: normalise_report(&e["structured_output"]).and_then(|v| serde_json::from_value::<AgentReport>(v).ok()),
        errors: e["errors"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
            .unwrap_or_default(),
        permission_denials: e["permission_denials"]
            .as_array()
            .map(|a| a.iter().map(denial).collect())
            .unwrap_or_default(),
    }
}

/// The report as the agent sent it, with optional parts filled in: the
/// schema only requires status, summary and questions, and agents also
/// sometimes write snake_case keys.
fn normalise_report(v: &Value) -> Option<Value> {
    let obj = v.as_object()?;
    let pick = |a: &str, b: &str| obj.get(a).or_else(|| obj.get(b)).cloned();
    let questions: Vec<Value> = obj
        .get("questions")
        .and_then(Value::as_array)
        .map(|qs| {
            qs.iter()
                .map(|q| match q {
                    // A bare string is a question with no options.
                    Value::String(s) => serde_json::json!({ "question": s, "options": [] }),
                    _ => serde_json::json!({
                        "question": q["question"].as_str().unwrap_or_default(),
                        "options": q["options"].as_array().cloned().unwrap_or_default(),
                    }),
                })
                .collect()
        })
        .unwrap_or_default();
    Some(serde_json::json!({
        "status": obj.get("status")?,
        "summary": obj.get("summary").cloned().unwrap_or(Value::String(String::new())),
        "questions": questions,
        "testingNotes": pick("testingNotes", "testing_notes").filter(|v| v.is_string()),
        "followUps": pick("followUps", "follow_ups").filter(|v| v.is_array()).unwrap_or(Value::Array(vec![])),
    }))
}

/// "Bash: rm -rf build" from a denial record.
fn denial(d: &Value) -> String {
    let tool = d["tool_name"].as_str().unwrap_or("A tool");
    match d["tool_input"]["command"].as_str().or(d["tool_input"]["file_path"].as_str()) {
        Some(detail) => format!("{tool}: {}", first_line(detail)),
        None => tool.to_string(),
    }
}

fn rate_limit(info: &Value) -> Option<RateLimit> {
    if !info.is_object() {
        return None;
    }
    let window = |w: &Value| {
        Some(UsageWindow { utilization: w["utilization"].as_f64()?, resets_at: w["resetsAt"].as_f64().unwrap_or(0.0) })
    };
    Some(RateLimit {
        status: str_of(&info["status"]),
        five_hour: window(&info["unifiedWindows"]["five_hour"]),
        seven_day: window(&info["unifiedWindows"]["seven_day"]),
    })
}

fn blocks(event: &Value) -> impl Iterator<Item = &Value> {
    event["message"]["content"].as_array().into_iter().flatten()
}

/// Tool result content is a string, or a list of blocks (text, images…).
fn result_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .map(|p| match p["type"].as_str() {
                Some("text") => p["text"].as_str().unwrap_or_default().to_string(),
                Some(other) => format!("[{other}]"),
                None => String::new(),
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn str_of(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

fn first_line(s: &str) -> String {
    let line = s.lines().next().unwrap_or_default();
    if s.lines().nth(1).is_some() { format!("{line} …") } else { line.to_string() }
}

pub fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let cut: String = s.chars().take(max).collect();
    format!("{cut}… [{} more characters]", s.chars().count() - max)
}
